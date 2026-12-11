// A program in a link's #fragment: #code= is it deflated, #src= the plain
// UTF-8, for browsers without deflate-raw (Chrome < 103, Safari < 16.4,
// Samsung Internet < 20). Both are base64url.

// The most a link may hold once unpacked; the server takes 64 KiB.
const LINK_LIMIT = 262144;

export function can(stream: "CompressionStream" | "DecompressionStream"): boolean {
  try { new globalThis[stream]("deflate-raw"); return true; } catch { return false; }
}
const canDeflate = can("CompressionStream");

// In slices: JavaScriptCore caps a call at 64Ki arguments.
export function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const unb64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** `text` as a fragment's `code=..` (or `src=..`). */
export async function pack(text: string): Promise<string> {
  if (!canDeflate) return "src=" + b64(new TextEncoder().encode(text));
  const s = new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return "code=" + b64(new Uint8Array(await new Response(s).arrayBuffer()));
}

/** The text of a fragment's `kind=data` (`code` or `src`). */
export async function unpack(kind: string, data: string): Promise<string> {
  if (kind === "src") {
    if (data.length > LINK_LIMIT * 4 / 3 + 4) throw new Error("too large");
    return new TextDecoder().decode(unb64(data));
  }
  // Read the decompressed bytes with a cap, so a crafted link cannot
  // decompression-bomb the editor.
  const r = new Blob([unb64(data)]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    total += value.length;
    if (total > LINK_LIMIT) { await r.cancel(); throw new Error("too large"); }
    parts.push(value);
  }
  const buf = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { buf.set(p, at); at += p.length; }
  return new TextDecoder().decode(buf);
}

/** The `key=value` of a fragment's `&`-joined settings, or "". */
export function setting(hash: string, key: string): string {
  const m = hash.match(new RegExp(`[#&]${key}=([\\w.-]*)`));
  return m ? m[1]! : "";
}
