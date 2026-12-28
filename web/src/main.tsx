import { render } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { api, type BookState, type Job, type PublicConfig, type State } from "./api";
import "./style.css";

function useServerState(): { state: State | null; connected: boolean } {
  const [state, setState] = useState<State | null>(null);
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    const es = new EventSource("/api/events");
    es.onmessage = (e) => {
      setConnected(true);
      setState(JSON.parse(e.data));
    };
    es.onerror = () => setConnected(false);
    return () => es.close();
  }, []);
  return { state, connected };
}

function useAction() {
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return { error, run, clear: () => setError(null) };
}

function AddBooks() {
  const [text, setText] = useState("");
  const [overwrite, setOverwrite] = useState(false);
  const { error, run } = useAction();
  const submit = (e: Event) => {
    e.preventDefault();
    void run(async () => {
      await api("POST", "/api/jobs", { books: text.split(/[\s,]+/), overwrite });
      setText("");
    });
  };
  return (
    <form class="card" onSubmit={submit}>
      <h2>Add books</h2>
      <textarea
        value={text}
        onInput={(e) => setText(e.currentTarget.value)}
        placeholder="bookwalker.jp URLs or book UUIDs, one per line"
        rows={4}
      />
      <div class="row">
        <label>
          <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.currentTarget.checked)} />
          Overwrite existing pages
        </label>
        <button type="submit" class="primary" disabled={!text.trim()}>Download</button>
      </div>
      {error && <p class="error">{error}</p>}
    </form>
  );
}

/** A finished or stopped book goes by its real folder; before that, by the chosen name or title. */
function bookName(b: BookState): string | null {
  const active = b.status === "queued" || b.status === "running";
  const folder = active ? null : b.dir?.split(/[\\/]/).pop();
  return folder ?? b.name ?? b.title;
}

function NameField({ initial, onSave, onClose }: {
  initial: string;
  onSave: (name: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [text, setText] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const save = async () => {
    if (busy) return;
    setBusy(true);
    if (text.trim() === initial || (await onSave(text))) onClose();
    else setBusy(false);
  };
  return (
    <form class="name wide" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <input
        ref={ref}
        value={text}
        aria-label="Folder name"
        placeholder="Folder name (blank to use the title)"
        onInput={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          // Escape during Japanese input only closes the conversion list.
          if (e.key === "Escape" && !e.isComposing) onClose();
        }}
      />
      <button type="submit" class="primary" disabled={busy}>Save</button>
      <button type="button" onClick={onClose}>Cancel</button>
    </form>
  );
}

const ICONS = { queued: "○", running: "↓", done: "✓", error: "!", cancelled: "–" };

function Book({ jobId, b }: { jobId: string; b: BookState }) {
  const [editing, setEditing] = useState(false);
  const { error, run, clear } = useAction();
  const name = bookName(b);
  const label = name ?? b.uuid;
  const canRename = b.status === "queued" || b.status === "running" || (b.status === "done" && !!b.dir);
  const rename = async (to: string, replace = false) => {
    let ok = false;
    await run(async () => {
      await api("PUT", `/api/jobs/${jobId}/books/${b.uuid}/name`, { name: to, replace });
      ok = true;
    });
    return ok;
  };
  const detail = {
    queued: "queued",
    running: b.total ? `${b.n}/${b.total}` : "opening",
    done: `${b.total} pages`,
    error: "failed",
    cancelled: b.n ? `stopped at ${b.n}/${b.total}` : "not downloaded",
  }[b.status];
  const about = [b.title !== name && b.title, b.authors.join(", ")].filter(Boolean).join(" · ");
  return (
    <li class="book">
      <span class={`status ${b.status}`} role="img" aria-label={b.status}>{ICONS[b.status]}</span>
      {editing ? (
        <NameField initial={name ?? ""} onSave={rename} onClose={() => { setEditing(false); clear(); }} />
      ) : canRename ? (
        <button class="name" title="Rename folder" onClick={() => setEditing(true)}>
          <span>{label}</span>
          <span class="pencil" aria-hidden="true">✎</span>
        </button>
      ) : (
        <span class="name">{label}</span>
      )}
      {!editing && <span class="muted detail">{detail}</span>}
      {about && <div class="muted wide">{about}</div>}
      {b.status === "running" && (
        <progress class="wide" max={b.total || 1} value={b.n} aria-label={`${label} progress`} />
      )}
      {b.replace && b.status !== "done" && (
        <div class="muted wide">Will replace the existing “{b.name}” folder when finished</div>
      )}
      {b.conflict && !editing && (
        <div class="wide conflict" role="alert">
          <span>“{b.conflict}” already exists. Replace it?</span>
          <button onClick={() => rename(b.conflict!, true)}>Replace</button>
          <button onClick={() => rename(b.status === "done" ? name! : (b.name ?? ""))}>Keep current name</button>
        </div>
      )}
      {b.error && <p class="error wide">{b.error}</p>}
      {error && <p class="error wide">{error}</p>}
    </li>
  );
}

function PromptBox({ prompt, onError }: { prompt: NonNullable<Job["prompt"]>; onError: (m: string) => void }) {
  const answer = (value: boolean) =>
    api("POST", `/api/prompts/${prompt.id}`, { answer: value }).catch((e) => onError((e as Error).message));
  return (
    <div class="prompt" role="alertdialog">
      <p>{prompt.message}</p>
      <div class="row">
        <button class="primary" onClick={() => answer(true)}>Yes</button>
        <button onClick={() => answer(false)}>No</button>
      </div>
    </div>
  );
}

function jobHeading(job: Job): string {
  const total = job.books.length;
  const books = `${total} ${total === 1 ? "book" : "books"}`;
  const saved = job.books.filter((b) => b.status === "done").length;
  const current = job.books.findIndex((b) => b.status === "running");
  switch (job.status) {
    case "queued": return `Queued: ${books}`;
    case "running": return current < 0 ? "Starting…" : total === 1 ? "Downloading" : `Downloading ${current + 1} of ${total}`;
    case "done": return `Saved ${books}`;
    case "cancelled": return `Cancelled: ${saved} of ${total} saved`;
    case "error": return `Finished with errors: ${saved} of ${total} saved`;
  }
}

function JobCard({ job }: { job: Job }) {
  const { error, run } = useAction();
  const active = job.status === "running" || job.status === "queued";
  return (
    <div class="card">
      <div class="row">
        <h2 class="heading">{jobHeading(job)}</h2>
        {active && (
          <button onClick={() => run(() => api("POST", `/api/jobs/${job.id}/cancel`, {}))}>
            {job.books.length > 1 ? "Cancel all" : "Cancel"}
          </button>
        )}
      </div>
      <ul class="books">{job.books.map((b) => <Book key={b.uuid} jobId={job.id} b={b} />)}</ul>
      {job.prompt && <PromptBox key={job.prompt.id} prompt={job.prompt} onError={(m) => run(() => Promise.reject(new Error(m)))} />}
      {job.error && <p class="error">{job.error}</p>}
      {error && <p class="error">{error}</p>}
      {job.logs.length > 0 && (
        <details>
          <summary>Log ({job.logs.length})</summary>
          <pre>{job.logs.map((l) => (l.level === "info" ? "" : `[${l.level}] `) + l.message).join("\n")}</pre>
        </details>
      )}
    </div>
  );
}

function GearIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">
      <path d="M10.3 4.8L10.5 1.7L13.5 1.7L13.7 4.8A7.4 7.4 0 0 1 15.9 5.7L18.2 3.6L20.4 5.8L18.3 8.1A7.4 7.4 0 0 1 19.2 10.3L22.3 10.5L22.3 13.5L19.2 13.7A7.4 7.4 0 0 1 18.3 15.9L20.4 18.2L18.2 20.4L15.9 18.3A7.4 7.4 0 0 1 13.7 19.2L13.5 22.3L10.5 22.3L10.3 19.2A7.4 7.4 0 0 1 8.1 18.3L5.8 20.4L3.6 18.2L5.7 15.9A7.4 7.4 0 0 1 4.8 13.7L1.7 13.5L1.7 10.5L4.8 10.3A7.4 7.4 0 0 1 5.7 8.1L3.6 5.8L5.8 3.6L8.1 5.7A7.4 7.4 0 0 1 10.3 4.8Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

/** Shows a message for 5 seconds; null hides it. */
function useToast() {
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const showToast = (message: string | null) => {
    clearTimeout(timer.current);
    setToast(message);
    if (message) timer.current = setTimeout(() => setToast(null), 5000);
  };
  return { toast, showToast };
}

function Toast({ message }: { message: string | null }) {
  return <div class="toast" role="status">{message && <span>{message}</span>}</div>;
}

/** Mounted only while open, so the form always starts from the current config. */
function SettingsDialog({ state, toast, showToast, onClose }: {
  state: State;
  toast: string | null;
  showToast: (message: string | null) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => ref.current?.showModal(), []);
  const close = () => ref.current?.close();
  const [username, setUsername] = useState(state.config.username ?? "");
  const [password, setPassword] = useState("");
  const [outputDir, setOutputDir] = useState(state.config.outputDir);
  const { error, run } = useAction();
  const changed =
    username !== (state.config.username ?? "") || outputDir !== state.config.outputDir || password !== "";
  const save = (e: Event) => {
    e.preventDefault();
    showToast(null);
    void run(async () => {
      const saved = await api<PublicConfig>("PUT", "/api/config", { username, outputDir, ...(password ? { password } : {}) });
      // The server trims the folder and ignores a blank one, so show what was really saved.
      setOutputDir(saved.outputDir);
      setPassword("");
      showToast(`User settings saved to ${state.config.configPath}`);
    });
  };
  return (
    <dialog
      ref={ref}
      aria-labelledby="settings-title"
      onClose={onClose}
      // The form fills the dialog, so a press on the dialog itself is on the backdrop.
      onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}
    >
      <form class="card" onSubmit={save}>
        <div class="row">
          <h2 id="settings-title">Settings</h2>
          <button type="button" class="icon" aria-label="Close settings" onClick={close}>✕</button>
        </div>
        <label>Username
          <input value={username} onInput={(e) => { setUsername(e.currentTarget.value); }} autocomplete="off" />
        </label>
        <label>Password
          <input
            type="password"
            value={password}
            placeholder={state.config.hasPassword ? "(unchanged)" : ""}
            onInput={(e) => { setPassword(e.currentTarget.value); }}
            autocomplete="off"
          />
        </label>
        <label>Output folder
          <input value={outputDir} onInput={(e) => { setOutputDir(e.currentTarget.value); }} />
        </label>
        <p class="muted">Leave username and password empty to log in by hand in the Chrome window.</p>
        <div class="row actions">
          <button type="submit" class="primary" disabled={!changed}>Save</button>
        </div>
        {error && <p class="error">{error}</p>}
      </form>
      <Toast message={toast} />
    </dialog>
  );
}

function App() {
  const { state, connected } = useServerState();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { toast, showToast } = useToast();
  if (!state) return <main><p class="muted">Connecting…</p></main>;
  return (
    <main>
      <header>
        <h1>bookphucker</h1>
        {!connected && <span class="badge error">disconnected</span>}
        <button class="icon settings" aria-label="Settings" title="Settings" aria-haspopup="dialog" onClick={() => setSettingsOpen(true)}>
          <GearIcon />
        </button>
      </header>
      <AddBooks />
      {[...state.jobs].reverse().map((j) => <JobCard key={j.id} job={j} />)}
      {/* An open modal dims everything outside it and hides it from screen readers, so while the
          dialog is open it shows the toast itself. */}
      {settingsOpen ? (
        <SettingsDialog state={state} toast={toast} showToast={showToast} onClose={() => setSettingsOpen(false)} />
      ) : (
        <Toast message={toast} />
      )}
    </main>
  );
}

render(<App />, document.getElementById("app")!);
