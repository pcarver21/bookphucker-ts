import { isFake } from "../config.js";
import { fakeHelp } from "../server/fake.js";
import { startServer } from "../server/index.js";
import { openUrl } from "./open.js";

export async function runWeb(port: number, open: boolean): Promise<void> {
  const { url } = await startServer(port);
  console.log(`Web UI running at ${url}  (Ctrl+C to quit)`);
  if (isFake) console.log(`\n${fakeHelp()}\n`);
  if (open) openUrl(url);
  await new Promise(() => {}); // run until killed
}
