// The public side of the hosted fund: a read-only view that every visitor shares.
import { DurableObject } from "cloudflare:workers";

const MEMO_MS = 3_000; // how long one isolate reuses what it already read
const CHUNK = 500_000; // characters per stored row, well below the 2 MB row limit even for non-ASCII text
const STALE_MS = 5 * 60_000; // /healthz fails after this long without a poll
const STREAM_MS = 30 * 60_000; // then the browser reconnects by itself
const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

/** Holds the newest state, so visitors never wake the engine. */
export class Board extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS board (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  }
  read(key) {
    const rows = this.ctx.storage.sql.exec("SELECT value FROM board WHERE key >= ? AND key < ? ORDER BY key", `${key}/`, `${key}0`).toArray();
    return rows.length ? rows.map((row) => row.value).join("") : null;
  }
  write(key, value) {
    if (this.read(key) === value) return;
    const { sql } = this.ctx.storage;
    this.ctx.storage.transactionSync(() => {
      sql.exec("DELETE FROM board WHERE key >= ? AND key < ?", `${key}/`, `${key}0`);
      for (let at = 0, part = 0; at < value.length; at += CHUNK, part += 1) {
        sql.exec("INSERT INTO board (key, value) VALUES (?, ?)", `${key}/${String(part).padStart(4, "0")}`, value.slice(at, at + CHUNK));
      }
    });
  }
}

const board = (env) => env.BOARD.get(env.BOARD.idFromName("main"));

const memo = new Map();
/** What the board holds for ``key``, read at most once every few seconds however many visitors ask. */
async function latest(env, key = "state") {
  const known = memo.get(key);
  if (known && Date.now() - known.at < MEMO_MS) return known.text;
  try {
    const text = await board(env).read(key);
    if (text) memo.set(key, { at: Date.now(), text });
    return text;
  } catch (error) {
    if (!known) throw error;
    console.warn(`Board read failed, serving the previous ${key}: ${error}`);
    return known.text;
  }
}

const json = (body, status = 200, headers = {}) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...headers } });
const failure = (status, error) => json({ ok: false, error }, status);

/** Poll the engine once and post the result. */
async function tick(env) {
  const fund = env.FUND.get(env.FUND.idFromName("main"));
  const response = await fund.fetch("https://fund/tick");
  if (response.status === 409) return console.warn("The previous poll is still running");
  if (!response.ok) throw new Error(`Engine answered HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const { state, csv } = await response.json();
  // read_only tells the page to hide Reset: this fund belongs to everyone who opens it
  await board(env).write("state", JSON.stringify({ ...JSON.parse(state), read_only: true }));
  await board(env).write("csv", csv);
}

/** Server-Sent Events in the same format as the local server: the state now, then every new one. */
function stream(env, request) {
  const encoder = new TextEncoder(), ends = Date.now() + STREAM_MS;
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const send = (text) => writer.write(encoder.encode(text));
  const run = async () => {
    let sent = null;
    await send("retry: 3000\n\n");
    while (Date.now() < ends && !request.signal.aborted) {
      const text = await latest(env);
      if (text && text !== sent) { await send(`event: state\ndata: ${text}\n\n`); sent = text; }
      else await send(": ping\n\n");
      await new Promise((resolve) => setTimeout(resolve, 10_000));
    }
  };
  run().catch(() => {}).finally(() => writer.close().catch(() => {}));
  return new Response(readable, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store" } });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/reset") return failure(403, "This shared fund cannot be reset. Run your own copy to start fresh.");
    if (request.method !== "GET" && request.method !== "HEAD") return failure(405, "Read only");
    if (pathname === "/api/stream") return stream(env, request);
    if (pathname === "/api/state") {
      const text = await latest(env);
      return text ? json(text) : failure(503, "The fund is starting. Try again in a minute.");
    }
    if (pathname === "/api/export.csv") {
      const csv = await latest(env, "csv");
      return new Response(csv ?? "", { headers: {
        "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
        "Content-Disposition": 'attachment; filename="mini-hedge-fund-trades.csv"' } });
    }
    if (pathname === "/healthz") {
      const text = await latest(env), at = text ? Date.parse(JSON.parse(text).status.last_update) : 0;
      const ok = Date.now() - at < STALE_MS;
      return json({ ok, last_update: at ? new Date(at).toISOString() : null }, ok ? 200 : 503);
    }
    return failure(404, "Not found");
  },
  async scheduled(event, env) {
    await tick(env);
  },
};
