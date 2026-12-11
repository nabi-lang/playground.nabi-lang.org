// A run: the compile request (or a module the server already has), then
// a worker (run.ts) that runs the module under its toolchain's nabi.mjs.
// One at a time; while one is in flight, `stop` ends it. The page says
// what happens through its Hooks.
import { T } from "../ui/text.ts";
import type { Toolchain } from "./toolchains.ts";

export interface Hooks {
  /** Output, by class; `always` for the run's own notes after a cut. */
  print(text: string, cls?: string, always?: boolean): void;
  /** A `display(x)` value: MIME type to content. */
  rich(b: Record<string, string>): void;
  /** The status line. */
  say(text: string, kind?: string): void;
  /** On while a run is in flight (the Run button is Stop). */
  busy(on: boolean): void;
  /** nabic's diagnostics, as text. */
  errors(text: string): void;
  /** The program's standard input. */
  stdin(): string;
}

/** The output a page shows, at most: what the worker sends past it is dropped. */
export const MAX_LINES = 10_000;
export const MAX_CHARS = 1 << 20;
/** A run stops after this many ms. */
export const LIMIT = 10_000;
const RETRIES = 3;

const secs = (ms: number): string => `${(ms / 1000).toFixed(2)} s`;

// What the runner (run.ts) posts back: a slice of output, then the
// exit code or the failure.
interface RunReply {
  fd?: number;
  text?: string;
  rich?: Record<string, string>;
  code?: number;
  error?: string;
  old?: boolean;
}

// Seconds to wait before asking a busy server again: its Retry-After
// (else 5), doubled each time, at most 30.
function retryAfter(res: Response, tries: number): number {
  return Math.min(30, (waitOf(res) || 5) * 2 ** tries);
}
// A Retry-After in seconds, or 0.
function waitOf(res: Response): number {
  const s = parseInt(res.headers.get("Retry-After") ?? "", 10);
  return s > 0 ? s : 0;
}
/**
 * What a failed answer tells the reader: a busy server's wait, the
 * server's own text/plain message, else (a proxy's HTML error page when
 * the server is down) a fixed line, never the markup.
 */
export function failure(res: Response, body: string): string {
  const wait = res.status === 503 ? waitOf(res) : 0;
  if (wait) return T.busyTryIn(wait);
  const plain = (res.headers.get("Content-Type") ?? "").startsWith("text/plain");
  return plain && body.trim() ? body.trim() : T.down;
}
/** The status for a request that got no answer at all. */
export const noAnswer = (): string => navigator.onLine === false ? T.offline : T.noAnswer;

/** The query a request names its level and toolchain by. */
export function query(opt: string, tc: string): string {
  return `opt=${opt}${tc ? `&toolchain=${encodeURIComponent(tc)}` : ""}`;
}

// The module at `key` when the server still has it, else null.
async function knownModule(key: string, signal: AbortSignal): Promise<ArrayBuffer | null> {
  try {
    const res = await fetch(`/api/wasm/${key}`, { signal });
    return res.ok && res.headers.get("Content-Type") === "application/wasm" ? await res.arrayBuffer() : null;
  } catch {
    return null;
  }
}

export interface Runner {
  /** Compiles `src` at `opt` with `tc` (`id` "" is the default) and runs it. */
  run(src: string, opt: string, tc: Toolchain, chosen: string): Promise<void>;
  stop(): void;
  running(): boolean;
  /** A module the server has for `src` at `opt` with toolchain `tc`. */
  remember(opt: string, tc: string, src: string, key: string): void;
}

export function createRunner(h: Hooks): Runner {
  // One run at a time: `gen` tells a stale await it was stopped or
  // replaced.
  let gen = 0;
  let live = false;
  let worker: Worker | null = null;
  let aborter: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | 0 = 0;
  // Modules the server has compiled, by toolchain, level and source: the
  // key it answered in X-Nabi-Module (or a /p/<id> page named). A known
  // one is fetched by GET /api/wasm/<key>, which the browser and the CDN
  // keep, instead of a compile request.
  const modules = new Map<string, string>();
  const moduleOf = (o: string, tc: string, src: string): string => `${tc}\n${o}\n${src}`;
  const step = (verb: string, rest: string): void => {
    h.print(verb.padStart(12) + " ", "v");
    h.print(rest + "\n");
  };

  function finish(): void {
    gen++;
    live = false;
    if (worker) { worker.terminate(); worker = null; }
    if (aborter) { aborter.abort(); aborter = null; }
    clearTimeout(timer);
    h.busy(false);
  }

  async function run(src: string, opt: string, tc: Toolchain, chosen: string): Promise<void> {
    finish();
    const me = gen;
    live = true;
    h.busy(true);
    h.say(T.compiling);
    step("Compiling", `main.nabi (${tc.release ? `nabi ${tc.release} → ` : ""}wasm32, -O${opt})`);
    let t0 = performance.now();
    const known = moduleOf(opt, chosen, src);
    const key = modules.get(known);
    if (key) {
      aborter = new AbortController();
      const wasm = await knownModule(key, aborter.signal);
      if (me !== gen) return;
      aborter = null;
      if (wasm) { start(me, wasm, true, performance.now() - t0, tc); return; }
      modules.delete(known);
    }
    let res: Response, body: ArrayBuffer | string;
    // A busy server (503) is asked again after its Retry-After, doubling,
    // up to RETRIES times; Stop ends the wait.
    for (let tries = 0; ; tries++) {
      aborter = new AbortController();
      try {
        res = await fetch(`/api/compile?${query(opt, chosen)}`, { method: "POST", body: src, headers: { "Content-Type": "text/plain; charset=utf-8" }, signal: aborter.signal });
        body = res.ok && !res.headers.has("X-Nabi-Diagnostics") ? await res.arrayBuffer() : await res.text();
      } catch {
        if (me !== gen) return;
        finish();
        h.say(noAnswer(), "bad");
        h.print(`${T.down}\n`, "err");
        return;
      }
      if (me !== gen) return;
      if (res.status !== 503 || tries === RETRIES) break;
      const wait = retryAfter(res, tries);
      if (tries === 0) h.print(`${T.busyNote(wait)}\n`, "warn");
      for (let s = wait; s > 0; s--) {
        h.say(T.busy(s), "bad");
        await new Promise((ok) => setTimeout(ok, 1000));
        if (me !== gen) return;
      }
      h.say(T.compiling);
      t0 = performance.now();
    }
    aborter = null;
    const cached = res.headers.get("X-Nabi-Cache") === "hit";
    const took = performance.now() - t0;
    const made = res.headers.get("X-Nabi-Module");
    if (made && /^[0-9a-f]{64}$/.test(made)) modules.set(known, made);
    if (!res.ok) {
      finish();
      h.say(`HTTP ${res.status}`, "bad");
      h.print(`${failure(res, body as string)}\n`, "err");
      return;
    }
    if (typeof body === "string") {
      finish();
      h.errors(body);
      return;
    }
    start(me, body, cached, took, tc);
  }

  // Runs the module: the rest of a run once it is here.
  function start(me: number, body: ArrayBuffer, cached: boolean, took: number, tc: Toolchain): void {
    if (me !== gen) return;
    step("Finished", cached ? "cached build" : `in ${secs(took)}`);
    step("Running", "main.wasm");
    h.print("\n");
    h.say(T.running);
    const t1 = performance.now();
    worker = new Worker("/run.js", { type: "module" });
    timer = setTimeout(() => {
      finish();
      h.print(`\n${T.stoppedAfter(LIMIT / 1000)}\n`, "warn", true);
      h.say(T.stoppedLimit(LIMIT / 1000), "bad");
    }, LIMIT);
    worker.onmessage = ({ data }: MessageEvent<RunReply>) => {
      if (data.text !== undefined) { h.print(data.text, data.fd === 2 ? "err" : ""); return; }
      if (data.rich) { h.rich(data.rich); return; }
      finish();
      const ms = performance.now() - t1;
      if (data.old) { h.print(`${T.tooOld}\n`, "err", true); h.say(T.cannotRun, "bad"); return; }
      if (data.error) { h.print(`\n${data.error}\n`, "err", true); h.say(T.crashed, "bad"); return; }
      if (data.code !== 0) h.print(`\n${T.exitCode(data.code ?? 0)}\n`, "warn", true);
      h.say(T.exit(data.code ?? 0, secs(ms)), data.code === 0 ? "" : "bad");
    };
    // A worker that never starts (no module workers: Firefox < 114) would
    // otherwise sit silent until the time limit.
    worker.onerror = (ev) => {
      ev.preventDefault();
      finish();
      h.print(`\n${T.runnerFailed}${ev.message ? `: ${ev.message}` : ""}\n`, "err", true);
      h.say(T.crashed, "bad");
    };
    worker.postMessage({ wasm: body, lines: MAX_LINES, chars: MAX_CHARS, stdin: h.stdin(), mjs: tc.mjs }, [body]);
  }

  return {
    run,
    stop(): void {
      if (!live) return;
      const compiling = !worker;
      finish();
      h.print(`\n${compiling ? T.stoppedCompiling : T.stopped}\n`, "warn", true);
      h.say(T.stopped, "bad");
    },
    running: () => live,
    remember(opt, tc, src, key): void { modules.set(moduleOf(opt, tc, src), key); },
  };
}
