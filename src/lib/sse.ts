/**
 * Server-Sent Events (SSE) parsing and formatting.
 *
 * `EventSource` only supports GET without custom headers, and the RAG backend's
 * streaming endpoint is a POST. So the browser reads SSE over `fetch()` and this
 * incremental parser turns the byte stream into events. It follows the WHATWG
 * "event stream interpretation" rules:
 *
 * - lines end in CRLF, LF or CR (a CRLF split across two chunks is handled);
 * - `data:` lines accumulate, joined with "\n"; a blank line dispatches;
 * - lines starting with ":" are comments (used for keep-alives);
 * - `id:` sets the last event id (ignored if it contains NUL); `retry:` must be digits;
 * - a single leading space after the colon is stripped; a leading BOM is ignored;
 * - an event with no data lines is not dispatched;
 * - data left without a terminating blank line at end of stream is discarded.
 */

export interface SseEvent {
  /** Event type; "message" when the stream did not set one. */
  event: string;
  data: string;
  /** Last event id seen so far in the stream (persists across events, per spec). */
  id: string | undefined;
  /** Reconnection delay requested by the server, if any. */
  retry: number | undefined;
}

export interface SseParser {
  /** Feed a decoded text chunk. Dispatches zero or more events synchronously. */
  feed(chunk: string): void;
  /** Signal end of stream. Incomplete trailing events are discarded per spec. */
  end(): void;
  /** Last event id seen (for `Last-Event-ID` on reconnect). */
  readonly lastEventId: string | undefined;
}

export function createSseParser(onEvent: (event: SseEvent) => void): SseParser {
  let buffer = "";
  let started = false;
  let pendingCR = false;
  let dataLines: string[] = [];
  let eventType = "";
  let lastEventId: string | undefined;
  let retry: number | undefined;

  const dispatch = () => {
    if (dataLines.length === 0) {
      eventType = "";
      return;
    }
    const evt: SseEvent = {
      event: eventType || "message",
      data: dataLines.join("\n"),
      id: lastEventId,
      retry,
    };
    dataLines = [];
    eventType = "";
    onEvent(evt);
  };

  const processLine = (line: string) => {
    if (line === "") {
      dispatch();
      return;
    }
    if (line.startsWith(":")) return; // comment / keep-alive
    const colon = line.indexOf(":");
    let field: string;
    let value: string;
    if (colon === -1) {
      field = line;
      value = "";
    } else {
      field = line.slice(0, colon);
      value = line.slice(colon + 1);
      if (value.startsWith(" ")) value = value.slice(1);
    }
    switch (field) {
      case "event":
        eventType = value;
        break;
      case "data":
        dataLines.push(value);
        break;
      case "id":
        if (!value.includes("\0")) lastEventId = value;
        break;
      case "retry":
        if (/^\d+$/.test(value)) retry = Number.parseInt(value, 10);
        break;
      default:
        break; // unknown fields are ignored
    }
  };

  return {
    feed(chunk: string) {
      if (!started) {
        if (chunk.length === 0) return;
        started = true;
        if (chunk.charCodeAt(0) === 0xfeff) chunk = chunk.slice(1);
      }
      // A CR at the end of the previous chunk may be the first half of a CRLF.
      if (pendingCR && chunk.startsWith("\n")) chunk = chunk.slice(1);
      pendingCR = false;
      buffer += chunk;

      let start = 0;
      for (let i = 0; i < buffer.length; i++) {
        const ch = buffer[i];
        if (ch === "\n" || ch === "\r") {
          processLine(buffer.slice(start, i));
          if (ch === "\r") {
            if (i + 1 < buffer.length) {
              if (buffer[i + 1] === "\n") i++;
            } else {
              pendingCR = true;
            }
          }
          start = i + 1;
        }
      }
      buffer = buffer.slice(start);
    },
    end() {
      // Per spec, a partially received event (no trailing blank line) is dropped.
      buffer = "";
      dataLines = [];
      eventType = "";
    },
    get lastEventId() {
      return lastEventId;
    },
  };
}

/** Serialize one SSE event. Multi-line data is split into several `data:` lines. */
export function formatSse(event: string | undefined, data: string, id?: string): string {
  let out = "";
  if (id !== undefined) out += `id: ${id}\n`;
  if (event) out += `event: ${event}\n`;
  for (const line of data.split(/\r\n|\r|\n/)) out += `data: ${line}\n`;
  return `${out}\n`;
}

/**
 * Read a `ReadableStream<Uint8Array>` of SSE bytes and yield parsed events.
 * Cancels the underlying reader when the consumer stops early or `signal` aborts.
 */
export async function* readSseStream(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<SseEvent, { lastEventId: string | undefined }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const queue: SseEvent[] = [];
  const parser = createSseParser((e) => queue.push(e));
  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    while (true) {
      if (signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done) {
        parser.feed(decoder.decode());
        parser.end();
        break;
      }
      parser.feed(decoder.decode(value, { stream: true }));
      while (queue.length > 0) yield queue.shift() as SseEvent;
    }
    while (queue.length > 0) yield queue.shift() as SseEvent;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    await reader.cancel().catch(() => undefined);
  }
  return { lastEventId: parser.lastEventId };
}

/** Parse an SSE `data` payload as JSON, returning `undefined` on malformed input. */
export function safeJson<T = unknown>(data: string): T | undefined {
  try {
    return JSON.parse(data) as T;
  } catch {
    return undefined;
  }
}
