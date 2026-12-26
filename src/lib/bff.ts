/**
 * Backend-for-frontend helpers shared by the route handlers in src/app/api.
 *
 * Responsibilities: same-origin check, per-IP rate limiting, body size limits and
 * zod validation, upstream calls with a header timeout and client-abort propagation,
 * SSE pass-through with an idle timeout, and a uniform JSON error shape. API keys are
 * attached here, on the server, and never reach the browser.
 */
import type { z } from "zod";
import { loadConfig, type AppConfig, type BackendTarget } from "./config";
import { TokenBucketLimiter, clientIp, type RateLimitResult } from "./rate-limit";
import { formatIssues } from "./schemas";
import { formatSse } from "./sse";
import type { BffError } from "./types";

export const MAX_BODY_BYTES = 16 * 1024;

export type RouteGroup = "rag" | "gateway" | "agent" | "read";

// One limiter per capacity: reads and writes have different budgets, and sharing a single
// limiter would drop every bucket each time the two kinds of request alternate.
const limiters = new Map<number, TokenBucketLimiter>();

function getLimiter(capacity: number): TokenBucketLimiter {
  let limiter = limiters.get(capacity);
  if (!limiter) {
    limiter = new TokenBucketLimiter({ capacity });
    limiters.set(capacity, limiter);
  }
  return limiter;
}

/** Test hook. */
export function resetRateLimiter(): void {
  limiters.clear();
}

export function rateLimitHeaders(rl: RateLimitResult): Record<string, string> {
  const h: Record<string, string> = {
    "X-RateLimit-Limit": String(rl.limit),
    "X-RateLimit-Remaining": String(rl.remaining),
    "X-RateLimit-Reset": String(rl.resetSec),
  };
  if (!rl.allowed) h["Retry-After"] = String(rl.retryAfterSec);
  return h;
}

export function errorResponse(
  status: number,
  type: string,
  message: string,
  headers: Record<string, string> = {},
  issues?: { path: string; message: string }[],
): Response {
  const body: BffError = { error: { type, message, ...(issues ? { issues } : {}) } };
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });
}

/**
 * Reject cross-site browser requests to mutating routes. Browsers always send
 * `Origin` on cross-origin POSTs; same-origin fetches send it too (or omit it on
 * some GETs). Non-browser clients without Origin are still rate limited.
 */
export function isCrossSite(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

export interface GuardOk {
  ok: true;
  cfg: AppConfig;
  headers: Record<string, string>;
}

export type GuardResult = GuardOk | { ok: false; response: Response };

/** Load config, enforce same-origin for non-GET, and take a rate-limit token. */
export function guard(request: Request, group: RouteGroup): GuardResult {
  let cfg: AppConfig;
  try {
    cfg = loadConfig();
  } catch (err) {
    console.error(err instanceof Error ? err.message : "invalid configuration");
    return {
      ok: false,
      response: errorResponse(500, "configuration_error", "Server is misconfigured."),
    };
  }
  if (request.method !== "GET" && isCrossSite(request)) {
    return {
      ok: false,
      response: errorResponse(403, "forbidden", "Cross-site requests are not allowed."),
    };
  }
  // Read endpoints (status polling, trace) get a 4x larger budget than writes.
  const capacity = group === "read" ? cfg.RATE_LIMIT_PER_MINUTE * 4 : cfg.RATE_LIMIT_PER_MINUTE;
  const ip = clientIp(request.headers, cfg.TRUST_PROXY_HEADERS);
  const rl = getLimiter(capacity).take(`${group}:${ip}`);
  const headers = rateLimitHeaders(rl);
  if (!rl.allowed) {
    return {
      ok: false,
      response: errorResponse(
        429,
        "rate_limited",
        `Too many requests. Try again in ${rl.retryAfterSec}s.`,
        headers,
      ),
    };
  }
  return { ok: true, cfg, headers };
}

export type ParseResult<T> = { ok: true; data: T } | { ok: false; response: Response };

/** Read a JSON body with a byte limit and validate it. */
export async function parseJsonBody<S extends z.ZodType>(
  request: Request,
  schema: S,
  headers: Record<string, string> = {},
): Promise<ParseResult<z.infer<S>>> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().includes("application/json")) {
    return {
      ok: false,
      response: errorResponse(415, "unsupported_media_type", "Expected application/json.", headers),
    };
  }
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) {
    return { ok: false, response: errorResponse(413, "payload_too_large", "Body too large.", headers) };
  }
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { ok: false, response: errorResponse(400, "bad_request", "Unreadable body.", headers) };
  }
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) {
    return { ok: false, response: errorResponse(413, "payload_too_large", "Body too large.", headers) };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, response: errorResponse(400, "bad_request", "Malformed JSON.", headers) };
  }
  return validate(schema, json, headers);
}

export function validate<S extends z.ZodType>(
  schema: S,
  value: unknown,
  headers: Record<string, string> = {},
): ParseResult<z.infer<S>> {
  const result = schema.safeParse(value);
  if (!result.success) {
    return {
      ok: false,
      response: errorResponse(
        422,
        "validation_error",
        "Request failed validation.",
        headers,
        formatIssues(result.error),
      ),
    };
  }
  return { ok: true, data: result.data };
}

export class UpstreamTimeoutError extends Error {}

export interface UpstreamCall {
  response: Response;
  /** Abort the upstream request (e.g. when the browser disconnects). */
  abort: () => void;
  signal: AbortSignal;
}

/**
 * Call a backend. The timeout covers only the wait for response headers: streaming
 * bodies are governed by the idle timeout in `proxySse` instead, so a long answer
 * is never cut off just because it takes a while.
 */
export async function upstreamFetch(
  target: BackendTarget,
  path: string,
  init: { method: string; body?: string; headers?: Record<string, string> },
  timeoutMs: number,
  clientSignal: AbortSignal,
): Promise<UpstreamCall> {
  const controller = new AbortController();
  const onClientAbort = () => controller.abort(clientSignal.reason);
  if (clientSignal.aborted) controller.abort(clientSignal.reason);
  clientSignal.addEventListener("abort", onClientAbort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new UpstreamTimeoutError("upstream timeout"));
  }, timeoutMs);

  const headers: Record<string, string> = { accept: "application/json", ...init.headers };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (target.apiKey) headers["x-api-key"] = target.apiKey;

  try {
    const response = await fetch(`${target.url}${path}`, {
      method: init.method,
      body: init.body,
      headers,
      signal: controller.signal,
      cache: "no-store",
      redirect: "error",
    });
    return { response, abort: () => controller.abort(), signal: controller.signal };
  } catch (err) {
    if (timedOut) throw new UpstreamTimeoutError("upstream timeout");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Map a thrown upstream error to a BFF response. */
export function upstreamFailure(err: unknown, headers: Record<string, string>): Response {
  if (err instanceof UpstreamTimeoutError) {
    return errorResponse(504, "upstream_timeout", "The backend did not respond in time.", headers);
  }
  return errorResponse(502, "upstream_unavailable", "The backend is unreachable.", headers);
}

/**
 * Normalise a non-2xx upstream response into the BFF error shape. FastAPI errors
 * are `{detail}`; the gateway uses `{type:"error", error:{type,message}}`.
 */
export async function upstreamErrorResponse(
  upstream: Response,
  headers: Record<string, string>,
): Promise<Response> {
  let message = `Backend returned HTTP ${upstream.status}.`;
  let type = "upstream_error";
  try {
    const body = (await upstream.json()) as {
      detail?: unknown;
      error?: { type?: string; message?: string };
    };
    if (typeof body.detail === "string") message = body.detail;
    else if (Array.isArray(body.detail)) message = "Backend rejected the request (validation).";
    else if (body.error?.message) {
      message = body.error.message;
      type = body.error.type ?? type;
    }
  } catch {
    // non-JSON body: keep the generic message
  }
  const retryAfter = upstream.headers.get("retry-after");
  return errorResponse(upstream.status, type, message, {
    ...headers,
    ...(retryAfter ? { "Retry-After": retryAfter } : {}),
  });
}

export const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
} as const;

function sseErrorChunk(type: string, message: string): Uint8Array {
  return new TextEncoder().encode(
    formatSse("error", JSON.stringify({ type: "error", error: { type, message } })),
  );
}

/**
 * Pipe an upstream SSE body to the browser unchanged, adding an idle timeout.
 * If the upstream goes silent for `idleMs`, an `event: error` is emitted and the
 * stream closes; if the browser disconnects, the upstream request is aborted so the
 * backend stops generating (and billing) tokens.
 */
export function proxySse(call: UpstreamCall, idleMs: number, headers: Record<string, string>): Response {
  const body = call.response.body;
  if (!body) return errorResponse(502, "upstream_error", "Empty upstream stream.", headers);
  const reader = body.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const idle = new Promise<"idle">((resolve) => {
        timer = setTimeout(() => resolve("idle"), idleMs);
      });
      try {
        const result = await Promise.race([reader.read(), idle]);
        clearTimeout(timer);
        if (result === "idle") {
          controller.enqueue(sseErrorChunk("upstream_idle_timeout", "The backend stopped sending data."));
          controller.close();
          call.abort();
          return;
        }
        if (result.done) {
          controller.close();
          return;
        }
        controller.enqueue(result.value);
      } catch {
        clearTimeout(timer);
        controller.enqueue(sseErrorChunk("upstream_interrupted", "The backend stream was interrupted."));
        controller.close();
      }
    },
    cancel() {
      clearTimeout(timer);
      call.abort();
      void reader.cancel().catch(() => undefined);
    },
  });
  return new Response(stream, { status: 200, headers: { ...SSE_HEADERS, ...headers } });
}

/** Turn an async iterable of SSE strings (demo mocks) into a streaming Response. */
export function sseFromIterable(
  source: AsyncIterable<string>,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Response {
  const encoder = new TextEncoder();
  const iterator = source[Symbol.asyncIterator]();
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (signal?.aborted) {
        controller.close();
        await iterator.return?.();
        return;
      }
      try {
        const { value, done } = await iterator.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(value));
      } catch {
        controller.enqueue(sseErrorChunk("demo_error", "The scripted stream failed."));
        controller.close();
      }
    },
    async cancel() {
      await iterator.return?.();
    },
  });
  return new Response(stream, { status: 200, headers: { ...SSE_HEADERS, ...headers } });
}
