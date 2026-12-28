import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, sep } from "node:path";
import { input, password } from "@inquirer/prompts";

export interface Config {
  headless: boolean;
  username: string | null;
  password: string | null;
  viewerSize: [number, number];
  userAgent: string | null;
  /** Where page images are saved. */
  outputDir: string;
}

/** UI testing: downloads are simulated (see server/fake.ts). */
export const isFake = process.env.BOOKPHUCKER_FAKE === "1";

// Fixed locations so the app behaves the same wherever it is launched from.
// Fake mode gets its own, so saving settings there doesn't change the real config.
export const dataDir =
  process.env.BOOKPHUCKER_HOME ??
  (isFake
    ? join(tmpdir(), "bookphucker-fake")
    : join(homedir(), ".config", "bookphucker"));
export const configPath = join(dataDir, "config.json");
/** configPath for display, with the home folder shortened to ~. */
export const configPathLabel = configPath.startsWith(homedir() + sep)
  ? "~" + configPath.slice(homedir().length)
  : configPath;
// Persistent browser profile: holds cookies/session between runs.
export const profileDir = join(dataDir, "profile");

const defaults: Config = {
  // Headed by default: BookWalker's login may show a CAPTCHA.
  headless: false,
  username: null,
  password: null,
  viewerSize: [920, 1440],
  userAgent: null,
  outputDir: join(homedir(), "bookphucker"),
};

export function readConfig(): Config | null {
  if (!existsSync(configPath)) return null;
  return { ...defaults, ...JSON.parse(readFileSync(configPath, "utf-8")) };
}

export function writeConfig(cfg: Config): void {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(configPath, JSON.stringify(cfg, null, 2), "utf-8");
}

export const defaultConfig = (): Config => ({ ...defaults });

/** CLI only: reads the config, offering to create it when missing. */
export async function loadConfig(): Promise<Config> {
  const existing = readConfig();
  if (existing) {
    console.log(`Config file found at ${configPath}`);
    return existing;
  }
  const create = (
    await input({
      message: "Config file not found. Create one? (Y/n)",
      default: "y",
    })
  )
    .trim()
    .toLowerCase();
  if (create !== "y") return { ...defaults };
  const cfg: Config = {
    ...defaults,
    username: (await input({ message: "Enter your username:" })) || null,
    password: (await password({ message: "Enter your password:" })) || null,
  };
  writeConfig(cfg);
  console.log(`Config file created at ${configPath}`);
  return cfg;
}
