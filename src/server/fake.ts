import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Config } from "../config.js";
import { bookDir } from "../download.js";
import type { BookHooks, RunOptions } from "../session.js";
import type { Reporter } from "../reporter.js";

// Always a temp folder, never cfg.outputDir, so fake runs can't touch real books.
export const fakeBooksDir = join(tmpdir(), "bookphucker-fake", "books");
/** Rename a fake book to this to get the "already exists" question. */
const TAKEN = "taken";

interface Scenario {
  about: string;
  title?: string;
  authors?: string[];
  total?: number;
  /** Milliseconds per page. */
  delay?: number;
  /** Runs before any book starts, like the real login. Throwing stops the whole job. */
  login?: (rep: Reporter) => Promise<"declined" | void>;
  /** Runs before the book's title is known. */
  before?: (rep: Reporter) => void;
  /** Runs before each page is reported; throw to fail the job there. */
  onPage?: (n: number, rep: Reporter) => void;
}

const uuidFor = (n: number): string => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

const SCENARIOS: Record<string, Scenario> = {
  [uuidFor(0)]: { about: "normal download" },
  [uuidFor(1)]: {
    about: "fails partway through (other books carry on)",
    onPage: (n) => {
      if (n === 12) throw new Error(`Page ${n} stayed blank`);
    },
  },
  [uuidFor(2)]: {
    about: "login fails, stopping the whole job",
    login: async (rep) => {
      rep.log("Manual login required: log in in the browser window.");
      throw new Error("Cookies retrieval timeout");
    },
  },
  [uuidFor(3)]: {
    about: "CAPTCHA prompt (No cancels the job)",
    login: async (rep) => {
      const ok = await rep.confirm("Captcha required, but browser is headless. Continue with a visible browser?");
      if (!ok) return "declined";
    },
  },
  [uuidFor(4)]: {
    about: "error 998, then a successful retry",
    before: (rep) => rep.log("Error 998: logging out and retrying login", "warn"),
  },
  [uuidFor(5)]: {
    about: "repeated-page warnings in the log",
    onPage: (n, rep) => {
      if (n % 3 === 0) rep.log(`Potentially repeated page ${n}`, "warn");
    },
  },
  [uuidFor(6)]: {
    about: "very long title and many authors",
    title: "転生したら本棚だった件について語るときに僕の語ること ".repeat(3).trim() + "_" + "NoSpaces".repeat(6),
    authors: Array.from({ length: 12 }, (_, i) => `著者その${i + 1}`),
  },
  [uuidFor(7)]: { about: "slow, 307 pages (for cancel and queueing)", total: 307, delay: 1000 },
};

export function fakeHelp(): string {
  return [
    "FAKE MODE: nothing is downloaded. Paste one of these; any other UUID downloads normally:",
    ...Object.entries(SCENARIOS).map(([uuid, s]) => `  ${uuid}  ${s.about}`),
    `Name a book "${TAKEN}" to get the "already exists" question.`,
    `Fake books are saved in ${fakeBooksDir}`,
  ].join("\n");
}

/** Stands in for runDownloads: same contract, but no browser and no network. */
export async function fakeRunDownloads(
  _cfg: Config,
  opts: RunOptions,
  rep: Reporter,
  hooks: BookHooks,
): Promise<number> {
  const { signal } = opts;
  mkdirSync(join(fakeBooksDir, TAKEN), { recursive: true });
  const scenario = (uuid: string) => SCENARIOS[uuid] ?? SCENARIOS[uuidFor(0)];
  try {
    await sleep(500, undefined, { signal });
    for (const uuid of opts.uuids) {
      if ((await scenario(uuid).login?.(rep)) === "declined") return 2;
      signal?.throwIfAborted();
    }
    for (const uuid of opts.uuids) {
      const s = scenario(uuid);
      hooks.start?.(uuid);
      rep.log(`Downloading book ${uuid}`);
      await sleep(500, undefined, { signal });
      s.before?.(rep);

      const title = s.title ?? `Fake Book ${uuid.slice(-4)}`;
      const authors = s.authors ?? ["Fake Author"];
      const total = s.total ?? 30;
      rep.log(`Titled ${title} by ${authors.join(", ")}`);
      const dir = bookDir(fakeBooksDir, title, uuid);
      rep.book({ uuid, title, authors, dir });
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "meta.json"), JSON.stringify({ uuid, title, authors }, null, 2), "utf-8");
      rep.log(`Total spreads: ${total}`);

      try {
        for (let n = 1; n <= total; n++) {
          await sleep(s.delay ?? 100, undefined, { signal });
          s.onPage?.(n, rep);
          rep.progress({ uuid, n, total });
        }
      } catch (e) {
        if (signal?.aborted || !hooks.failed) throw e;
        rep.log(`${uuid} failed: ${(e as Error).message}`, "error");
        hooks.failed(uuid, (e as Error).message);
        continue;
      }
      await hooks.done(uuid, dir);
    }
    return 0;
  } catch (e) {
    if (signal?.aborted) throw new Error("Cancelled");
    rep.log("An error occurred (fake).", "error");
    throw e;
  }
}
