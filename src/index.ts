import { Command } from "commander";
import { loadConfig } from "./config.js";
import { nameFolder, parseUuid, runDownloads } from "./session.js";
import { consoleReporter } from "./cli/reporter.js";

async function main(): Promise<number> {
  const program = new Command()
    .argument("[books...]", "bookwalker.jp page URL or book UUID (omit for the interactive menu)")
    .option("--overwrite", "overwrite existing page images")
    // Without a root action, commander rejects a book UUID as an unknown subcommand.
    .action(() => {});

  program
    .command("web")
    .description("start the local web UI")
    .option("-p, --port <port>", "port to listen on (default: any free port)", "0")
    .option("--no-open", "don't open the browser")
    .action(async (o: { port: string; open: boolean }) => {
      const { runWeb } = await import("./cli/web.js");
      await runWeb(Number(o.port), o.open);
    });

  program.parse();
  if (program.args[0] === "web") return new Promise<number>(() => {}); // server keeps running

  const opts = program.opts<{ overwrite?: boolean }>();
  if (!program.args.length) {
    if (!process.stdin.isTTY) {
      program.help();
    }
    const { runTui } = await import("./cli/tui.js");
    await runTui();
    return 0;
  }

  const uuids = program.args.map(parseUuid);
  console.log(`Book UUIDs:\n${uuids.join("\n")}\n`);
  const cfg = await loadConfig();
  const rep = consoleReporter();
  return runDownloads(cfg, { uuids, overwrite: opts.overwrite }, rep, {
    done: (_uuid, dir) => nameFolder(dir, rep),
  });
}

main().then((code) => process.exit(code), (e) => {
  if (e instanceof Error && e.name === "ExitPromptError") process.exit(130); // Ctrl+C in a prompt
  console.error(e);
  process.exit(1);
});
