import { confirm, input, password, select } from "@inquirer/prompts";
import { defaultConfig, readConfig, writeConfig, type Config } from "../config.js";
import { isUuid, nameFolder, parseUuid, runDownloads } from "../session.js";
import { consoleReporter } from "./reporter.js";
import { runWeb } from "./web.js";

async function downloadFlow(): Promise<void> {
  const raw = await input({
    message: "Book URLs or UUIDs (space or comma separated, blank to go back):",
  });
  const items = raw.split(/[\s,]+/).filter(Boolean);
  if (!items.length) return;
  const uuids = items.map(parseUuid);
  const bad = items.filter((_, i) => !isUuid(uuids[i]));
  if (bad.length) {
    console.log(`Not a book UUID or bookwalker.jp URL: ${bad.join(", ")}\n`);
    return;
  }
  const overwrite = await confirm({ message: "Overwrite existing pages?", default: false });
  try {
    const rep = consoleReporter();
    const code = await runDownloads(readConfig() ?? defaultConfig(), { uuids, overwrite }, rep, {
      done: (_uuid, dir) => nameFolder(dir, rep),
    });
    console.log(code === 0 ? "\nDone.\n" : "\nStopped.\n");
  } catch (e) {
    console.error(`\nFailed: ${e instanceof Error ? e.message : e}\n`);
  }
}

async function settingsFlow(): Promise<void> {
  const cfg: Config = readConfig() ?? defaultConfig();
  for (;;) {
    const choice = await select({
      message: "Settings",
      choices: [
        { name: `Username: ${cfg.username ?? "(manual login)"}`, value: "username" },
        { name: `Password: ${cfg.password ? "********" : "(none)"}`, value: "password" },
        { name: `Output folder: ${cfg.outputDir}`, value: "outputDir" },
        { name: `Headless browser: ${cfg.headless ? "yes" : "no"}`, value: "headless" },
        { name: "Back", value: "back" },
      ],
    });
    if (choice === "back") return;
    if (choice === "username") cfg.username = (await input({ message: "Username:", default: cfg.username ?? "" })) || null;
    if (choice === "password") cfg.password = (await password({ message: "Password:" })) || null;
    if (choice === "outputDir") cfg.outputDir = (await input({ message: "Output folder:", default: cfg.outputDir })) || cfg.outputDir;
    if (choice === "headless") cfg.headless = !cfg.headless;
    writeConfig(cfg);
  }
}

export async function runTui(): Promise<void> {
  console.log("bookphucker\n");
  for (;;) {
    const choice = await select({
      message: "What now?",
      choices: [
        { name: "Download books", value: "download" },
        { name: "Settings", value: "settings" },
        { name: "Open web UI", value: "web" },
        { name: "Quit", value: "quit" },
      ],
    });
    if (choice === "download") await downloadFlow();
    else if (choice === "settings") await settingsFlow();
    else if (choice === "web") return runWeb(0, true);
    else return;
  }
}
