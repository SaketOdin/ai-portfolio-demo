/**
 * Per-client token-bucket rate limiter for the BFF.
 *
 * Each key (route group + client IP) gets a bucket of `capacity` tokens that refills
 * continuously at `capacity / windowMs`. A request costs one token. Token bucket was
 * chosen over a fixed window because it allows short bursts (a user clicking a few
 * sample questions) without the 2x burst at window edges.
 *
 * State is in-process memory: correct for one Node server (Docker, `next start`) and
 * best-effort on serverless, where each instance has its own buckets. For a
 * multi-instance deployment, back this with Redis (atomic Lua script, like the
 * gateway's quotas.py) or the platform's edge rate limiting. See docs/adr/0001.
 */

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Seconds until one token is available again (0 when allowed). */
  retryAfterSec: number;
  /** Seconds until the bucket is full again. */
  resetSec: number;
}

interface Bucket {
  tokens: number;
  updatedAt: number;
}

export interface TokenBucketOptions {
  capacity: number;
  windowMs?: number;
  /** Max tracked keys; oldest entries are evicted first (bounds memory under IP churn). */
  maxKeys?: number;
  now?: () => number;
}

export class TokenBucketLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly capacity: number;
  private readonly refillPerMs: number;
  private readonly maxKeys: number;
  private readonly now: () => number;

  constructor(opts: TokenBucketOptions) {
    if (!Number.isFinite(opts.capacity) || opts.capacity < 1) {
      throw new Error("capacity must be >= 1");
    }
    this.capacity = opts.capacity;
    this.refillPerMs = opts.capacity / (opts.windowMs ?? 60_000);
    this.maxKeys = opts.maxKeys ?? 10_000;
    this.now = opts.now ?? Date.now;
  }

  take(key: string, cost = 1): RateLimitResult {
    const now = this.now();
    let bucket = this.buckets.get(key);
    if (bucket) {
      const elapsed = Math.max(0, now - bucket.updatedAt);
      bucket.tokens = Math.min(this.capacity, bucket.tokens + elapsed * this.refillPerMs);
      bucket.updatedAt = now;
      // Re-insert to keep Map insertion order ~ LRU order for eviction.
      this.buckets.delete(key);
    } else {
      bucket = { tokens: this.capacity, updatedAt: now };
      this.evictIfFull();
    }
    this.buckets.set(key, bucket);

    const allowed = bucket.tokens >= cost;
    if (allowed) bucket.tokens -= cost;
    const deficit = allowed ? 0 : cost - bucket.tokens;
    return {
      allowed,
      limit: this.capacity,
      remaining: Math.floor(bucket.tokens),
      retryAfterSec: allowed ? 0 : Math.max(1, Math.ceil(deficit / this.refillPerMs / 1000)),
      resetSec: Math.ceil((this.capacity - bucket.tokens) / this.refillPerMs / 1000),
    };
  }

  get size(): number {
    return this.buckets.size;
  }

  private evictIfFull() {
    while (this.buckets.size >= this.maxKeys) {
      const oldest = this.buckets.keys().next();
      if (oldest.done) break;
      this.buckets.delete(oldest.value);
    }
  }
}

/**
 * Best-effort client IP. Proxy headers are only trusted when configured, because
 * any client can send `X-Forwarded-For` when the app is exposed directly.
 * We take the left-most X-Forwarded-For entry, which is what Vercel and most
 * reverse proxies set to the connecting client.
 */
export function clientIp(headers: Headers, trustProxyHeaders: boolean): string {
  if (trustProxyHeaders) {
    const xff = headers.get("x-forwarded-for");
    if (xff) {
      const first = xff.split(",")[0]?.trim();
      if (first) return first.slice(0, 64);
    }
    const real = headers.get("x-real-ip") ?? headers.get("cf-connecting-ip");
    if (real) return real.trim().slice(0, 64);
  }
  return "unknown";
}
