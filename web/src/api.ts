export interface BookState {
  uuid: string;
  status: "queued" | "running" | "done" | "error" | "cancelled";
  title: string | null;
  authors: string[];
  n: number;
  total: number;
  /** Folder name chosen before the book finished; null means use the title. */
  name: string | null;
  /** The chosen name will replace an existing folder. */
  replace: boolean;
  dir: string | null;
  /** Wanted folder name that is already taken. */
  conflict: string | null;
  error: string | null;
}

export interface Job {
  id: string;
  status: "queued" | "running" | "done" | "error" | "cancelled";
  overwrite: boolean;
  books: BookState[];
  logs: { level: string; message: string }[];
  prompt: { id: string; message: string } | null;
  error: string | null;
}

export interface PublicConfig {
  headless: boolean;
  username: string | null;
  hasPassword: boolean;
  outputDir: string;
  /** Where settings are saved, for display. */
  configPath: string;
}

export interface State {
  config: PublicConfig;
  jobs: Job[];
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? res.statusText);
  return data as T;
}
