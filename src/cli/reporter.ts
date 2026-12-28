import { confirm, input } from "@inquirer/prompts";
import type { InteractiveReporter } from "../reporter.js";

/** Plain stdout reporter with a single-line progress bar. */
export function consoleReporter(): InteractiveReporter {
  let midLine = false;
  let title = "";
  const endLine = () => {
    if (midLine) process.stdout.write("\n");
    midLine = false;
  };
  return {
    log(message, level = "info") {
      endLine();
      (level === "info" ? console.log : level === "warn" ? console.warn : console.error)(message);
    },
    book(info) {
      title = info.title;
    },
    progress({ n, total }) {
      const width = 24;
      const filled = Math.round((n / total) * width);
      const bar = "#".repeat(filled) + "-".repeat(width - filled);
      process.stdout.write(`\r\x1b[2K[${bar}] ${n}/${total} ${title.slice(0, 40)}`);
      midLine = true;
      if (n === total) endLine();
    },
    confirm(message) {
      endLine();
      return confirm({ message, default: true });
    },
    async ask(message, defaultValue) {
      endLine();
      return (await input({ message, default: defaultValue })).trim() || defaultValue;
    },
  };
}
