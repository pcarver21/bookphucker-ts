import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { readConfig, defaultConfig, isFake } from "../config.js";
import { runDownloads, renameFolder, sameFile, sanitizeFolderName, parseUuid, isUuid } from "../session.js";
import type { BookHooks } from "../session.js";
import { fakeBooksDir, fakeRunDownloads } from "./fake.js";
import type { Reporter } from "../reporter.js";

export type JobStatus = "queued" | "running" | "done" | "error" | "cancelled";

export interface BookState {
  uuid: string;
  status: JobStatus;
  title: string | null;
  authors: string[];
  n: number;
  total: number;
  /** Folder name chosen by the user before the book finished; null means use the title. */
  name: string | null;
  /** The user agreed that `name` replaces an existing folder. */
  replace: boolean;
  /** Where the pages are, once known. */
  dir: string | null;
  /** Wanted folder name that is already taken, waiting for the user to decide. */
  conflict: string | null;
  error: string | null;
}

export interface Prompt {
  id: string;
  message: string;
}

export interface Job {
  id: string;
  status: JobStatus;
  overwrite: boolean;
  books: BookState[];
  logs: { level: string; message: string }[];
  prompt: Prompt | null;
  error: string | null;
}

const MAX_LOGS = 200;

/** An unfinished book keeps its title folder, so that downloading it again resumes. */
const NOT_RENAMED = { name: null, replace: false, conflict: null };

/** Runs download jobs one at a time (they share one browser profile). */
export class JobManager {
  readonly jobs: Job[] = [];
  private controllers = new Map<string, AbortController>();
  private answers = new Map<string, (answer: boolean) => void>();
  private running = false;
  private listeners = new Set<() => void>();

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  add(inputs: string[], overwrite: boolean): Job {
    const uuids = inputs.map(parseUuid);
    const bad = uuids.findIndex((u) => !isUuid(u));
    if (bad >= 0) throw new Error(`Not a book UUID or bookwalker.jp URL: ${inputs[bad]}`);
    const job: Job = {
      id: randomUUID(),
      status: "queued",
      overwrite,
      books: [...new Set(uuids.map((u) => u.toLowerCase()))].map((uuid) => ({
        uuid, status: "queued", title: null, authors: [], n: 0, total: 0,
        name: null, replace: false, dir: null, conflict: null, error: null,
      })),
      logs: [],
      prompt: null,
      error: null,
    };
    this.jobs.push(job);
    this.emit();
    void this.drain();
    return job;
  }

  cancel(id: string): boolean {
    const job = this.jobs.find((j) => j.id === id);
    if (!job) return false;
    if (job.status === "queued") {
      job.status = "cancelled";
      this.stopUnfinished(job, "cancelled");
    } else if (job.status === "running") {
      this.controllers.get(id)?.abort();
      this.answerPrompt(job.prompt?.id, false);
    } else {
      return false;
    }
    this.emit();
    return true;
  }

  answerPrompt(promptId: string | undefined, answer: boolean): boolean {
    const resolve = promptId ? this.answers.get(promptId) : undefined;
    if (!resolve) return false;
    resolve(answer);
    return true;
  }

  /**
   * Sets a book's folder name. A finished book is renamed now; an unfinished one when it finishes,
   * so its folder never moves while pages are being written. Returns false if there is no such book.
   */
  rename(jobId: string, uuid: string, rawName: string, replace: boolean): boolean {
    const book = this.jobs.find((j) => j.id === jobId)?.books.find((b) => b.uuid === uuid);
    if (!book) return false;
    const name = sanitizeFolderName(rawName);
    if (rawName.trim() && !name) throw new Error("That name can't be used for a folder");
    book.error = book.status === "done" ? null : book.error;
    if (book.status === "queued" || book.status === "running") {
      book.conflict = null;
      // Sending the current choice again only dismisses the question about another name.
      if (name !== (book.name ?? "")) {
        const exists = !!name && this.nameExists(book, name);
        if (exists && !replace) {
          book.conflict = name;
        } else {
          book.name = name || null;
          book.replace = exists;
        }
      }
    } else if (book.status === "done") {
      if (name) this.moveBook(book, name, replace);
    } else {
      throw new Error("This book wasn't fully downloaded, so it can't be renamed");
    }
    this.emit();
    return true;
  }

  /** Checks an unfinished book's new name now, so the user is asked while still at the keyboard. */
  private nameExists(book: BookState, name: string): boolean {
    this.assertNameFree(book, name);
    const parent = book.dir ? dirname(book.dir) : isFake ? fakeBooksDir : (readConfig() ?? defaultConfig()).outputDir;
    const target = join(parent, name);
    return existsSync(target) && !(book.dir && sameFile(book.dir, target));
  }

  /** Two different books in the list can never share a folder name, not even by replacing. */
  private assertNameFree(book: BookState, name: string): void {
    // macOS and Windows ignore case, and macOS also ignores how accents and kana are composed.
    const key = (s: string) => s.normalize("NFC").toLowerCase();
    const taken = this.jobs.flatMap((j) => j.books).some((b) => {
      if (b.uuid === book.uuid) return false;
      const pending = b.status === "queued" || b.status === "running" ? b.name : null;
      const folder = b.dir && (b.status === "running" || existsSync(b.dir)) ? basename(b.dir) : null;
      return [pending, folder].some((n) => n && key(n) === key(name));
    });
    if (taken) throw new Error(`"${name}" is already used by another book in the list. Choose a different name.`);
  }

  private moveBook(book: BookState, name: string, replace: boolean): void {
    const from = book.dir;
    if (!from || !existsSync(from)) throw new Error("The folder has been moved, replaced or deleted");
    book.conflict = null;
    if (name === basename(from)) return;
    this.assertNameFree(book, name);
    const all = this.jobs.flatMap((j) => j.books);
    const inUse = (dir: string) => all.some((b) => b.status === "running" && b.dir && sameFile(b.dir, dir));
    if (inUse(from)) throw new Error("This book is being downloaded again. Rename it when that finishes.");

    const result = renameFolder(from, name, replace, (target) => {
      if (inUse(target)) throw new Error(`"${name}" is being downloaded into right now`);
      // Rows for the folder being replaced must not end up pointing at this book.
      for (const b of all) if (b.dir && b.dir !== from && sameFile(b.dir, target)) b.dir = null;
    });
    if (result === null) {
      book.conflict = name;
      return;
    }
    // The same book may have been downloaded by more than one job.
    for (const b of all) if (b.dir === from) b.dir = result;
  }

  /** Shows a yes/no prompt on the job and waits for the page to answer it. */
  private confirm(job: Job, message: string): Promise<boolean> {
    return new Promise((resolve) => {
      const id = randomUUID();
      job.prompt = { id, message };
      this.answers.set(id, (answer) => {
        this.answers.delete(id);
        job.prompt = null;
        this.emit();
        resolve(answer);
      });
      this.emit();
    });
  }

  private log(job: Job, message: string, level = "info"): void {
    job.logs.push({ level, message });
    if (job.logs.length > MAX_LOGS) job.logs.shift();
    this.emit();
  }

  private update(job: Job, uuid: string, patch: Partial<BookState>): BookState | undefined {
    const b = job.books.find((x) => x.uuid === uuid);
    if (b) Object.assign(b, patch);
    this.emit();
    return b;
  }

  private reporter(job: Job): Reporter {
    return {
      log: (message, level) => this.log(job, message, level),
      book: ({ uuid, title, authors, dir }) => void this.update(job, uuid, { title, authors, dir }),
      progress: ({ uuid, n, total }) => void this.update(job, uuid, { n, total }),
      confirm: (message) => this.confirm(job, message),
    };
  }

  private hooks(job: Job): BookHooks {
    return {
      start: (uuid) => void this.update(job, uuid, { status: "running" }),
      done: (uuid, dir) => {
        const book = this.update(job, uuid, { status: "done", dir });
        if (!book?.name) return;
        const asked = book.conflict; // a question still open about a newer name
        try {
          this.moveBook(book, book.name, book.replace);
        } catch (e) {
          // The pages are saved, so a failed rename must not fail the book.
          book.error = `Not renamed: ${(e as Error).message}`;
          this.log(job, book.error, "warn");
        }
        book.conflict ??= asked;
        this.emit();
      },
      failed: (uuid, error) => void this.update(job, uuid, { status: "error", error, ...NOT_RENAMED }),
    };
  }

  /** Marks the books a stopped job never finished. */
  private stopUnfinished(job: Job, running: "cancelled" | "error"): void {
    for (const b of job.books) {
      if (b.status !== "running" && b.status !== "queued") continue;
      Object.assign(b, { status: b.status === "running" ? running : "cancelled", ...NOT_RENAMED });
    }
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (let job; (job = this.jobs.find((j) => j.status === "queued")); ) {
        const ctl = new AbortController();
        this.controllers.set(job.id, ctl);
        job.status = "running";
        this.emit();
        try {
          const cfg = readConfig() ?? defaultConfig();
          const code = await (isFake ? fakeRunDownloads : runDownloads)(
            cfg,
            { uuids: job.books.map((b) => b.uuid), overwrite: job.overwrite, signal: ctl.signal },
            this.reporter(job),
            this.hooks(job),
          );
          if (code !== 0) job.status = "cancelled";
          else job.status = job.books.some((b) => b.status === "error") ? "error" : "done";
        } catch (e) {
          if (ctl.signal.aborted) {
            job.status = "cancelled";
          } else {
            job.status = "error";
            job.error = e instanceof Error ? e.message : String(e);
          }
        } finally {
          this.stopUnfinished(job, job.status === "error" ? "error" : "cancelled");
          this.controllers.delete(job.id);
          this.emit();
        }
      }
    } finally {
      this.running = false;
    }
  }
}
