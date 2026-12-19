/** Shared helpers for demo-mode scripted responses. */

/** Sleep for `ms * scale` milliseconds; resolves early (without throwing) on abort. */
export function sleep(ms: number, scale: number, signal?: AbortSignal): Promise<void> {
  const wait = Math.max(0, Math.round(ms * scale));
  if (wait === 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, wait);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}

/** FNV-1a 32-bit hash: deterministic pseudo-randomness for scripted latencies. */
export function hash32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function hex(input: string, length = 32): string {
  let out = "";
  let seed = input;
  while (out.length < length) {
    const h = hash32(seed).toString(16).padStart(8, "0");
    out += h;
    seed = h + seed;
  }
  return out.slice(0, length);
}

/** Split text into word-ish tokens that keep their trailing whitespace. */
export function tokenize(text: string): string[] {
  return text.match(/\S+\s*|\s+/g) ?? [];
}

/** ~4 characters per token, the same heuristic the gateway uses for pre-flight estimates. */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}
