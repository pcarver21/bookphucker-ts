import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { configPathLabel, defaultConfig, readConfig, writeConfig } from "../config.js";
import { indexHtml } from "./assets.generated.js";
import { JobManager } from "./jobs.js";

const MAX_BODY = 64 * 1024;

function loadIndexHtml(): string | null {
  if (indexHtml) return indexHtml;
  // Dev fallback: run from source after `npm run build:web` without regenerating assets.
  const dev = fileURLToPath(new URL("../../web/dist/index.html", import.meta.url));
  return existsSync(dev) ? readFileSync(dev, "utf-8") : null;
}

function publicConfig() {
  const { password, ...rest } = readConfig() ?? defaultConfig();
  return { ...rest, hasPassword: !!password, configPath: configPathLabel };
}

async function readJson(req: IncomingMessage): Promise<any> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, "Body too large");
    chunks.push(c as Buffer);
  }
  try {
    return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf-8")) : {};
  } catch {
    throw new HttpError(400, "Invalid JSON");
  }
}

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

export interface ServerHandle {
  url: string;
  close(): Promise<void>;
}

export async function startServer(port = 0): Promise<ServerHandle> {
  const jobs = new JobManager();
  const sseClients = new Set<ServerResponse>();
  let allowedHosts: string[] = [];

  const snapshot = () => JSON.stringify({ config: publicConfig(), jobs: jobs.jobs });
  const broadcast = () => {
    const data = `data: ${snapshot()}\n\n`;
    for (const c of sseClients) c.write(data);
  };
  jobs.onChange(broadcast);

  const server = createServer(async (req, res) => {
    try {
      // Anything on the machine can reach 127.0.0.1, including web pages in your browser.
      // Rejecting foreign Host/Origin headers blocks DNS-rebinding and cross-site requests.
      if (!allowedHosts.includes(req.headers.host ?? "")) throw new HttpError(403, "Bad host");
      const origin = req.headers.origin;
      if (origin && !allowedHosts.some((h) => origin === `http://${h}`)) {
        throw new HttpError(403, "Bad origin");
      }

      const url = new URL(req.url ?? "/", "http://localhost");
      const path = url.pathname;

      if (req.method === "GET" && path === "/") {
        const html = loadIndexHtml();
        if (!html) throw new HttpError(503, "Web UI not built. Run `npm run build:web`.");
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return void res.end(html);
      }
      if (req.method === "GET" && path === "/api/events") {
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-store",
          connection: "keep-alive",
        });
        res.write(`data: ${snapshot()}\n\n`);
        sseClients.add(res);
        req.on("close", () => sseClients.delete(res));
        return;
      }
      if (req.method === "GET" && path === "/api/state") {
        return send(res, 200, JSON.parse(snapshot()));
      }

      if (req.method === "POST" || req.method === "PUT") {
        if (!req.headers["content-type"]?.startsWith("application/json")) {
          throw new HttpError(415, "Expected application/json");
        }
        const body = await readJson(req);

        if (req.method === "POST" && path === "/api/jobs") {
          const books = Array.isArray(body.books) ? body.books.map(String).filter((s: string) => s.trim()) : [];
          if (!books.length) throw new HttpError(400, "No books given");
          try {
            return send(res, 201, jobs.add(books, !!body.overwrite));
          } catch (e) {
            throw new HttpError(400, (e as Error).message);
          }
        }
        let m = path.match(/^\/api\/jobs\/([^/]+)\/cancel$/);
        if (req.method === "POST" && m) {
          return send(res, jobs.cancel(m[1]) ? 200 : 404, { ok: true });
        }
        m = path.match(/^\/api\/prompts\/([^/]+)$/);
        if (req.method === "POST" && m) {
          return send(res, jobs.answerPrompt(m[1], !!body.answer) ? 200 : 404, { ok: true });
        }
        m = path.match(/^\/api\/jobs\/([^/]+)\/books\/([^/]+)\/name$/);
        if (req.method === "PUT" && m) {
          if (typeof body.name !== "string") throw new HttpError(400, "No name given");
          let found: boolean;
          try {
            found = jobs.rename(m[1], m[2], body.name, body.replace === true);
          } catch (e) {
            throw new HttpError(409, (e as Error).message);
          }
          return send(res, found ? 200 : 404, found ? { ok: true } : { error: "No such book" });
        }
        if (req.method === "PUT" && path === "/api/config") {
          const cur = readConfig() ?? defaultConfig();
          const next = { ...cur };
          if ("username" in body) next.username = body.username || null;
          if (typeof body.password === "string") next.password = body.password || null;
          if (typeof body.outputDir === "string" && body.outputDir.trim()) next.outputDir = body.outputDir.trim();
          if (typeof body.headless === "boolean") next.headless = body.headless;
          writeConfig(next);
          broadcast();
          return send(res, 200, publicConfig());
        }
      }
      throw new HttpError(404, "Not found");
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (!res.headersSent) send(res, status, { error: (e as Error).message });
      else res.end();
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const actual = (server.address() as { port: number }).port;
  allowedHosts = [`127.0.0.1:${actual}`, `localhost:${actual}`];
  return {
    url: `http://127.0.0.1:${actual}`,
    close: () =>
      new Promise((resolve) => {
        for (const c of sseClients) c.end();
        server.close(() => resolve());
      }),
  };
}
