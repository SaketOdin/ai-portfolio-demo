import { describe, expect, it } from "vitest";
import { TokenBucketLimiter, clientIp } from "@/lib/rate-limit";

function clock(start = 0) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe("TokenBucketLimiter", () => {
  it("allows a burst up to capacity, then rejects with Retry-After", () => {
    const c = clock();
    const rl = new TokenBucketLimiter({ capacity: 3, windowMs: 60_000, now: c.now });
    expect([1, 2, 3].map(() => rl.take("ip").allowed)).toEqual([true, true, true]);
    const denied = rl.take("ip");
    expect(denied.allowed).toBe(false);
    expect(denied.remaining).toBe(0);
    // 3 tokens per minute -> one token every 20 s.
    expect(denied.retryAfterSec).toBe(20);
  });

  it("refills continuously over time", () => {
    const c = clock();
    const rl = new TokenBucketLimiter({ capacity: 2, windowMs: 1_000, now: c.now });
    rl.take("k");
    rl.take("k");
    expect(rl.take("k").allowed).toBe(false);
    c.advance(500); // one token back
    expect(rl.take("k").allowed).toBe(true);
    expect(rl.take("k").allowed).toBe(false);
    c.advance(10_000); // never exceeds capacity
    expect(rl.take("k").remaining).toBe(1);
  });

  it("keeps separate buckets per key", () => {
    const rl = new TokenBucketLimiter({ capacity: 1 });
    expect(rl.take("a").allowed).toBe(true);
    expect(rl.take("a").allowed).toBe(false);
    expect(rl.take("b").allowed).toBe(true);
  });

  it("reports remaining and reset seconds", () => {
    const c = clock();
    const rl = new TokenBucketLimiter({ capacity: 10, windowMs: 10_000, now: c.now });
    const r = rl.take("k");
    expect(r).toMatchObject({ allowed: true, limit: 10, remaining: 9, retryAfterSec: 0, resetSec: 1 });
  });

  it("evicts the least recently used keys beyond maxKeys", () => {
    const rl = new TokenBucketLimiter({ capacity: 1, maxKeys: 2 });
    rl.take("a");
    rl.take("b");
    rl.take("a"); // a is now most recent
    rl.take("c"); // evicts b
    expect(rl.size).toBe(2);
    expect(rl.take("b").allowed).toBe(true); // fresh bucket
  });

  it("rejects invalid capacity", () => {
    expect(() => new TokenBucketLimiter({ capacity: 0 })).toThrow();
  });
});

describe("clientIp", () => {
  it("uses the left-most X-Forwarded-For entry when proxy headers are trusted", () => {
    const h = new Headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" });
    expect(clientIp(h, true)).toBe("203.0.113.7");
  });

  it("falls back to X-Real-IP", () => {
    expect(clientIp(new Headers({ "x-real-ip": "198.51.100.2" }), true)).toBe("198.51.100.2");
  });

  it("ignores spoofable headers when not trusted", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "1.2.3.4" }), false)).toBe("unknown");
  });
});
