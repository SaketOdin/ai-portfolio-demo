/** Browser-side helpers for calling the BFF. */
import { readSseStream, type SseEvent } from "../sse";
import type { BffError } from "../types";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly type: string,
    readonly retryAfter?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function toApiError(res: Response): Promise<ApiError> {
  let message = `Request failed (HTTP ${res.status}).`;
  let type = "http_error";
  try {
    const body = (await res.json()) as BffError;
    if (body?.error?.message) {
      message = body.error.message;
      type = body.error.type;
      const first = body.error.issues?.[0];
      if (first) message = `${message} ${first.path}: ${first.message}`;
    }
  } catch {
    // keep generic message
  }
  const ra = Number(res.headers.get("retry-after"));
  return new ApiError(message, res.status, type, Number.isFinite(ra) && ra > 0 ? ra : undefined);
}

export async function apiJson<T>(
  url: string,
  init: RequestInit = {},
): Promise<{ data: T; headers: Headers }> {
  const res = await fetch(url, {
    ...init,
    headers: {
      accept: "application/json",
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...init.headers,
    },
  });
  if (!res.ok) throw await toApiError(res);
  return { data: (await res.json()) as T, headers: res.headers };
}

export interface SseResult {
  lastEventId: string | undefined;
  headers: Headers;
}

/**
 * fetch() + incremental SSE parsing. Works for POST bodies and custom headers,
 * which EventSource does not support. Resolves when the stream ends; rejects with
 * ApiError for non-2xx responses, or an AbortError when `signal` aborts.
 */
export async function fetchSse(
  url: string,
  init: RequestInit,
  onEvent: (event: SseEvent) => void,
): Promise<SseResult> {
  const res = await fetch(url, {
    ...init,
    headers: { accept: "text/event-stream", ...init.headers },
    cache: "no-store",
  });
  if (!res.ok) throw await toApiError(res);
  if (!res.body) throw new ApiError("Empty response stream.", res.status, "empty_stream");
  const gen = readSseStream(res.body, init.signal ?? undefined);
  let lastEventId: string | undefined;
  while (true) {
    const next = await gen.next();
    if (next.done) {
      lastEventId = next.value.lastEventId;
      break;
    }
    lastEventId = next.value.id ?? lastEventId;
    onEvent(next.value);
  }
  if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");
  return { lastEventId, headers: res.headers };
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof TypeError) return "Network error: could not reach the server.";
  return "Something went wrong.";
}
