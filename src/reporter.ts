export interface BookInfo {
  uuid: string;
  title: string;
  authors: string[];
  /** Folder the pages are saved in. */
  dir: string;
}

export interface Progress {
  uuid: string;
  n: number;
  total: number;
}

/** How the core talks to whichever UI is driving it. */
export interface Reporter {
  log(message: string, level?: "info" | "warn" | "error"): void;
  book(info: BookInfo): void;
  progress(p: Progress): void;
  /** Yes/no question to the user. */
  confirm(message: string): Promise<boolean>;
}

/** A UI that can stop and ask for text (the terminal; the web UI never blocks on naming). */
export interface InteractiveReporter extends Reporter {
  /** Free-text question; resolves to the entered text (the default if left empty). */
  ask(message: string, defaultValue: string): Promise<string>;
}
