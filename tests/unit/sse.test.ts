import { describe, expect, it } from "vitest";
import { createSseParser, formatSse, readSseStream, safeJson, type SseEvent } from "@/lib/sse";

function parse(chunks: string[]): SseEvent[] {
  const out: SseEvent[] = [];
  const p = createSseParser((e) => out.push(e));
  for (const c of chunks) p.feed(c);
  p.end();
  return out;
}

describe("createSseParser", () => {
  it("parses a simple event", () => {
    expect(parse(['event: token\ndata: "hi"\n\n'])).toEqual([
      { event: "token", data: '"hi"', id: undefined, retry: undefined },
    ]);
  });

  it("defaults the event type to message and joins multi-line data with \\n", () => {
    const [e] = parse(["data: a\ndata: b\n\n"]);
    expect(e.event).toBe("message");
    expect(e.data).toBe("a\nb");
  });

  it("handles CRLF and bare CR line endings", () => {
    expect(parse(["event: x\r\ndata: 1\r\n\r\n"])[0]).toMatchObject({ event: "x", data: "1" });
    expect(parse(["event: y\rdata: 2\r\r"])[0]).toMatchObject({ event: "y", data: "2" });
  });

  it("handles a CRLF split across chunks without producing an empty line", () => {
    const events = parse(["data: a\r", "\ndata: b\r", "\n\r", "\n"]);
    expect(events).toHaveLength(1);
    expect(events[0].data).toBe("a\nb");
  });

  it("produces identical output when fed one character at a time", () => {
    const stream =
      'retry: 3000\n\nid: 1\nevent: run.queued\ndata: {"a":1}\n\n: keep-alive\n\nid: 2\nevent: run.running\ndata: {"b":2}\n\n';
    const whole = parse([stream]);
    const chars = parse(stream.split(""));
    expect(chars).toEqual(whole);
    expect(whole.map((e) => e.event)).toEqual(["run.queued", "run.running"]);
  });

  it("ignores comments (keep-alives) and unknown fields", () => {
    expect(parse([": ping\n\nfoo: bar\ndata: x\n\n"])).toEqual([
      { event: "message", data: "x", id: undefined, retry: undefined },
    ]);
  });

  it("persists the last event id across events and ignores ids containing NUL", () => {
    const events = parse(["id: 7\ndata: a\n\ndata: b\n\nid: bad\0id\ndata: c\n\n"]);
    expect(events.map((e) => e.id)).toEqual(["7", "7", "7"]);
  });

  it("accepts only all-digit retry values", () => {
    expect(parse(["retry: 1500\ndata: a\n\n"])[0].retry).toBe(1500);
    expect(parse(["retry: 15x\ndata: a\n\n"])[0].retry).toBeUndefined();
  });

  it("strips exactly one leading space after the colon", () => {
    expect(parse(["data:  two\n\n"])[0].data).toBe(" two");
    expect(parse(["data:none\n\n"])[0].data).toBe("none");
    expect(parse(["data\n\n"])[0].data).toBe("");
  });

  it("strips a leading BOM", () => {
    expect(parse(["\uFEFFdata: x\n\n"])[0].data).toBe("x");
  });

  it("does not dispatch events without data and resets the type afterwards", () => {
    const events = parse(["event: lonely\n\ndata: x\n\n"]);
    expect(events).toEqual([{ event: "message", data: "x", id: undefined, retry: undefined }]);
  });

  it("discards an incomplete trailing event at end of stream", () => {
    expect(parse(["data: complete\n\ndata: partial"])).toHaveLength(1);
  });

  it("exposes the last event id for reconnects", () => {
    const p = createSseParser(() => undefined);
    p.feed("id: 41\ndata: x\n\n");
    expect(p.lastEventId).toBe("41");
  });
});

describe("formatSse", () => {
  it("round-trips through the parser, including multi-line data", () => {
    const wire = formatSse("done", "line1\nline2", "9");
    expect(wire).toBe("id: 9\nevent: done\ndata: line1\ndata: line2\n\n");
    expect(parse([wire])[0]).toEqual({ event: "done", data: "line1\nline2", id: "9", retry: undefined });
  });
});

describe("readSseStream", () => {
  it("decodes UTF-8 split across byte chunks and yields events", async () => {
    const bytes = new TextEncoder().encode('event: token\ndata: "héllo ✓"\n\n');
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        // Split inside the multi-byte characters.
        for (let i = 0; i < bytes.length; i += 3) c.enqueue(bytes.slice(i, i + 3));
        c.close();
      },
    });
    const events: SseEvent[] = [];
    for await (const e of readSseStream(stream)) events.push(e);
    expect(events).toHaveLength(1);
    expect(safeJson<string>(events[0].data)).toBe("héllo ✓");
  });

  it("stops when the signal aborts", async () => {
    const controller = new AbortController();
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode("data: 1\n\n"));
      },
    });
    const seen: string[] = [];
    for await (const e of readSseStream(stream, controller.signal)) {
      seen.push(e.data);
      controller.abort();
    }
    expect(seen).toEqual(["1"]);
  });
});

describe("safeJson", () => {
  it("returns undefined for malformed JSON", () => {
    expect(safeJson("{nope")).toBeUndefined();
    expect(safeJson('{"a":1}')).toEqual({ a: 1 });
  });
});
