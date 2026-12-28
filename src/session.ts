import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { chromium, type Page } from "patchright";
import { dataDir, profileDir, type Config } from "./config.js";
import { login, logout, RequiresCaptcha } from "./login.js";
import { downloadBook } from "./download.js";
import type { InteractiveReporter, Reporter } from "./reporter.js";

export function parseUuid(arg: string): string {
  let raw = arg.trim();
  if (raw.includes("bookwalker")) {
    const url = new URL(raw.startsWith("http") ? raw : `https://${raw}`);
    raw = url.pathname;
  }
  return raw.replace(/\/+$/, "").slice(-36);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string): boolean => UUID_RE.test(s);

async function launch(headless: boolean, viewport: [number, number], userAgent: string | null) {
  mkdirSync(profileDir, { recursive: true });
  const context = await chromium.launchPersistentContext(profileDir, {
    channel: "chrome",
    headless,
    viewport: { width: viewport[0], height: viewport[1] },
    ...(userAgent ? { userAgent } : {}),
  });
  const page = context.pages()[0] ?? (await context.newPage());
  return { context, page };
}

/** Characters that are unsafe in a folder name on common filesystems. */
export const sanitizeFolderName = (name: string): string =>
  name.replace(/[/\\:*?"<>|\u0000-\u001f]/g, "_").trim().replace(/^\.+/, "");

/** Whether two paths are the same file, e.g. "Foo" and "foo" on a case-insensitive disk. */
export function sameFile(a: string, b: string): boolean {
  if (a === b) return true;
  const [x, y] = [a, b].map((p) => statSync(p, { bigint: true, throwIfNoEntry: false }));
  return !!x && !!y && x.dev === y.dev && x.ino === y.ino;
}

/**
 * Renames a book's folder and returns the new path, or null if the name is taken and `replace` is
 * not set. `beforeReplace` runs just before an existing folder is replaced; throw to stop it.
 */
export function renameFolder(
  dir: string,
  name: string,
  replace: boolean,
  beforeReplace?: (target: string) => void,
): string | null {
  const target = join(dirname(dir), name);
  if (!existsSync(target) || sameFile(dir, target)) {
    renameSync(dir, target);
    return target;
  }
  if (!replace) return null;
  beforeReplace?.(target);
  // Move the old folder aside first so it is only deleted once the rename has succeeded.
  const aside = `${target}.replaced-${Date.now()}`;
  renameSync(target, aside);
  try {
    renameSync(dir, target);
  } catch (e) {
    renameSync(aside, target);
    throw e;
  }
  rmSync(aside, { recursive: true, force: true });
  return target;
}

/** Terminal only: asks what to call the finished book's folder and renames it. */
export async function nameFolder(dir: string, rep: InteractiveReporter): Promise<void> {
  const current = basename(dir);
  for (;;) {
    const name = sanitizeFolderName(await rep.ask("Folder name for this volume (Enter to keep)", current));
    if (!name || name === current) return;
    let target = renameFolder(dir, name, false);
    if (!target) {
      if (!(await rep.confirm(`${join(dirname(dir), name)} already exists. Overwrite it?`))) continue;
      target = renameFolder(dir, name, true);
    }
    rep.log(`Saved to ${target}`);
    return;
  }
}

/** Called as each book starts and ends. */
export interface BookHooks {
  start?(uuid: string): void;
  done(uuid: string, dir: string): void | Promise<void>;
  /** If set, a book that fails is reported here and the next one starts. Otherwise the run stops. */
  failed?(uuid: string, message: string): void;
}

async function saveErrorPage(page: Page, rep: Reporter): Promise<void> {
  mkdirSync(dataDir, { recursive: true });
  const errHtml = join(dataDir, "error.html");
  const errPng = join(dataDir, "error.png");
  writeFileSync(errHtml, await page.content().catch(() => ""), "utf-8");
  await page.screenshot({ path: errPng }).catch(() => {});
  rep.log(`An error occurred. See ${errHtml} and ${errPng}.`, "error");
}

export interface RunOptions {
  uuids: string[];
  overwrite?: boolean;
  signal?: AbortSignal;
}

/** Returns 0 on success, 2 if the user declined a visible-browser fallback. */
export async function runDownloads(
  cfg: Config,
  opts: RunOptions,
  rep: Reporter,
  hooks: BookHooks,
): Promise<number> {
  const username = cfg.username ?? null;
  const pass = cfg.password ?? null;
  let headless = cfg.headless;
  let { context, page } = await launch(headless, cfg.viewerSize, cfg.userAgent);
  // Closing the browser is the only way to interrupt a long wait inside Playwright.
  const onAbort = () => void context.close().catch(() => {});
  opts.signal?.addEventListener("abort", onAbort);
  try {
    let retries = 0;
    let next = 0; // survives a re-login, so finished books are not downloaded again
    session: for (;;) {
      try {
        await login(context, page, username, pass, headless, rep);
      } catch (e) {
        if (!(e instanceof RequiresCaptcha)) throw e;
        const ok = await rep.confirm("Captcha required, but browser is headless. Continue with a visible browser?");
        if (!ok) return 2;
        opts.signal?.removeEventListener("abort", onAbort);
        await context.close();
        headless = false;
        ({ context, page } = await launch(false, cfg.viewerSize, cfg.userAgent));
        opts.signal?.addEventListener("abort", onAbort);
        await login(context, page, username, pass, false, rep);
      }
      for (; next < opts.uuids.length; next++) {
        const uuid = opts.uuids[next];
        hooks.start?.(uuid);
        let dir: string;
        try {
          dir = await downloadBook(context, page, uuid, cfg.outputDir, !!opts.overwrite, rep, opts.signal);
        } catch (e) {
          // With the browser gone, no other book can work either.
          if (opts.signal?.aborted || page.isClosed()) throw e;
          // ERROR998: the account is open in a reader on another device.
          if ((await page.content()).includes("ERROR998") && retries++ < 1) {
            rep.log("Error 998: logging out and retrying login", "warn");
            await logout(page);
            continue session;
          }
          if (!hooks.failed) throw e;
          const message = e instanceof Error ? e.message : String(e);
          rep.log(`${uuid} failed: ${message}`, "error");
          await saveErrorPage(page, rep);
          hooks.failed(uuid, message);
          continue;
        }
        await hooks.done(uuid, dir);
      }
      return 0;
    }
  } catch (e) {
    if (opts.signal?.aborted) throw new Error("Cancelled");
    await saveErrorPage(page, rep);
    throw e;
  } finally {
    opts.signal?.removeEventListener("abort", onAbort);
    await context.close().catch(() => {});
  }
}
