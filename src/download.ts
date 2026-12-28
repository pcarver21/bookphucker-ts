import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BrowserContext, Page } from "patchright";
import type { Reporter } from "./reporter.js";

const domain = "bookwalker.jp";
const CANVAS = ".currentScreen canvas";

// The reader's internals are minified and change whenever BookWalker rebuilds it.
// If downloads start failing with a JS error, these names are the first suspects.
function menuExpr(): string {
  return `(() => {
    const init = NFBR.a6G.Initializer;
    for (const k in init) { if (init[k]['menu'] !== undefined) return init[k].menu; }
    throw new Error('reader menu not found');
  })()`;
}

// patchright runs evaluate() in an isolated JS world by default, where the page's own
// globals (NFBR) don't exist. The 4th argument (isolatedContext = false) selects the main world.
const inReader = <R>(p: Page, expr: string): Promise<R> =>
  p.evaluate<R>(expr, undefined, undefined, false);

const totalSpreads = (p: Page): Promise<number> =>
  inReader(p, `${menuExpr()}.model.attributes.a2u.r8q.length`);

const currentSpread = async (p: Page): Promise<number> =>
  1 + (await inReader<number>(p, `${menuExpr()}.model.attributes.viewera6e.getSpreadIndex()`));

async function goToSpread(p: Page, spread: number): Promise<void> {
  const pageIndex = await inReader<number>(
    p, `${menuExpr()}.model.attributes.a2u.r8q[${spread - 1}].pageIndex`,
  );
  await inReader(p, `${menuExpr()}.options.a6l.moveToPage(${pageIndex})`);
}

/**
 * Navigates to a spread and waits until the reader confirms it. The reader may ignore a jump
 * issued while it is still restoring the last-read position, so the jump is re-sent until it sticks.
 */
async function ensureSpread(p: Page, spread: number, timeout = 20_000): Promise<void> {
  const start = Date.now();
  for (;;) {
    await goToSpread(p, spread).catch(() => {}); // reader internals may not be ready yet
    const reached = Date.now() + 1_000;
    while (Date.now() < reached) {
      if ((await currentSpread(p).catch(() => -1)) === spread) return;
      await p.waitForTimeout(100);
    }
    if (Date.now() - start > timeout) throw new Error(`Could not navigate to page ${spread}`);
  }
}

async function waitForLoading(p: Page, timeout = 30_000): Promise<void> {
  await p.waitForFunction(
    () =>
      ![...document.getElementsByClassName("loading")].some((e) => {
        // Idle overlays stay display:block but are visibility:hidden and 0x0.
        const s = getComputedStyle(e);
        const r = e.getBoundingClientRect();
        return s.display !== "none" && s.visibility !== "hidden" && r.width > 0 && r.height > 0;
      }),
    undefined,
    { timeout },
  );
}

/** PNG bytes of the current canvas, or null if it is entirely blank. */
async function captureCanvas(p: Page): Promise<Buffer | null> {
  const dataUrl = await p.evaluate((sel) => {
    const canvas = document.querySelector(sel) as HTMLCanvasElement;
    const copy = document.createElement("canvas");
    copy.width = canvas.width;
    copy.height = canvas.height;
    const ctx = copy.getContext("2d")!;
    ctx.drawImage(canvas, 0, 0);
    const data = ctx.getImageData(0, 0, copy.width, copy.height).data;
    for (let i = 0; i < data.length; i++) if (data[i] !== 0) return copy.toDataURL("image/png");
    return null;
  }, CANVAS);
  return dataUrl ? Buffer.from(dataUrl.slice("data:image/png;base64,".length), "base64") : null;
}

function savedUuid(dir: string): string | undefined {
  try {
    return JSON.parse(readFileSync(join(dir, "meta.json"), "utf-8")).uuid;
  } catch {
    return undefined;
  }
}

/** The book's folder. A different book with the same title gets "title (2)" instead of mixing pages. */
export function bookDir(outputDir: string, title: string, uuid: string): string {
  const base = join(outputDir, title.replace(/[/\\]/g, "_"));
  for (let i = 1; ; i++) {
    const dir = i === 1 ? base : `${base} (${i})`;
    // Folders from older versions have no uuid recorded; assume they are this book.
    if (!existsSync(dir) || (savedUuid(dir) ?? uuid) === uuid) return dir;
  }
}

export async function downloadBook(
  context: BrowserContext,
  page: Page,
  uuid: string,
  outputDir: string,
  overwrite: boolean,
  rep: Reporter,
  signal?: AbortSignal,
): Promise<string> {
  rep.log(`Downloading book ${uuid}`);
  await page.goto(`https://member.${domain}/app/03/webstore/cooperation?r=de${uuid}%2F`);
  const titleLoc = page.locator(".t-c-product-main-data__title");
  await titleLoc.waitFor({ timeout: 10_000 });
  const title = (await titleLoc.textContent())!.trim();
  const authors = (await page.locator(".t-c-product-main-data__authors dd").allTextContents())
    .map((a) => a.trim());
  rep.log(`Titled ${title} by ${authors.join(", ")}`);
  const saveDir = bookDir(outputDir, title, uuid);
  rep.book({ uuid, title, authors, dir: saveDir });

  const gdpr = page.locator(".gdpr-accept");
  if (await gdpr.waitFor({ timeout: 3000 }).then(() => true, () => false)) await gdpr.click();

  mkdirSync(saveDir, { recursive: true });
  writeFileSync(join(saveDir, "meta.json"), JSON.stringify({ uuid, title, authors }, null, 2), "utf-8");

  const readButton = page.locator(".t-c-read-button:visible").first();
  await readButton.waitFor({ timeout: 10_000 });
  const [reader] = await Promise.all([context.waitForEvent("page"), readButton.click()]);

  try {
    await reader.waitForSelector(CANVAS, { timeout: 30_000 });
    await reader.waitForSelector(".progressbar", { state: "hidden", timeout: 30_000 });

    const start = Date.now();
    let total: number;
    for (;;) {
      try {
        total = await totalSpreads(reader);
        break;
      } catch (e) {
        if (Date.now() - start > 10_000) throw new Error("Total spreads retrieval timeout", { cause: e });
        await reader.waitForTimeout(200);
      }
    }
    rep.log(`Total spreads: ${total}`);

    // The reader reopens at the last-read position; always start from the first page.
    await ensureSpread(reader, 1);
    await reader.waitForTimeout(2000);
    await ensureSpread(reader, 1); // in case the position was restored after the first jump

    const prev: Buffer[] = []; // last two captures, to detect a not-yet-redrawn canvas
    const maxRetries = 30;
    const width = String(total).length; // 307 pages -> 001, 002, ...
    for (let n = 1; n <= total; n++) {
      signal?.throwIfAborted();
      const file = join(saveDir, `${String(n).padStart(width, "0")}.png`);
      if (existsSync(file) && !overwrite) {
        rep.progress({ uuid, n, total });
        continue;
      }

      await ensureSpread(reader, n);
      await reader.waitForTimeout(100);
      await waitForLoading(reader);

      let img: Buffer | null = null;
      let retry = 0;
      for (; retry < maxRetries; retry++) {
        img = await captureCanvas(reader);
        if (img && !prev.some((p) => p.equals(img!))) {
          prev.push(img);
          if (prev.length > 2) prev.shift();
          break;
        }
        await reader.waitForTimeout(300);
      }
      if (retry === maxRetries) rep.log(`Potentially repeated page ${n}`, "warn");
      if (!img) throw new Error(`Page ${n} stayed blank`);
      writeFileSync(file, img);
      rep.progress({ uuid, n, total });
    }
  } finally {
    await reader.close().catch(() => {});
  }
  return saveDir;
}
