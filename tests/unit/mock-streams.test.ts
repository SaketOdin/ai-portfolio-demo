import { describe, expect, it } from "vitest";
import {
  PENDING_CALL,
  decodeDecision,
  demoSummary,
  demoTrace,
  encodeDecision,
  mockAgentEvents,
  newDemoRunId,
  parseDemoRunId,
  phaseOne,
  REPORT_BODY,
  scenarioForTask,
} from "@/lib/mock/agent";
import { DemoCache, costUsd, mockGatewayStream, planGatewayResponse } from "@/lib/mock/gateway";
import { NO_CONTEXT_ANSWER, mockRagStream } from "@/lib/mock/rag";
import { createSseParser, safeJson, type SseEvent } from "@/lib/sse";
import type { RagCitation, RunEvent } from "@/lib/types";
import { gatewayRequestSchema } from "@/lib/schemas";

async function collect(gen: AsyncIterable<string>): Promise<SseEvent[]> {
  const events: SseEvent[] = [];
  const parser = createSseParser((e) => events.push(e));
  for await (const chunk of gen) parser.feed(chunk);
  parser.end();
  return events;
}

const opts = { scale: 0 };

describe("mockRagStream", () => {
  it("emits citations first, then tokens, then done (backend wire format)", async () => {
    const events = await collect(mockRagStream("How many days of annual leave do I get?", opts));
    expect(events[0].event).toBe("citations");
    expect(events.at(-1)?.event).toBe("done");
    expect(events.slice(1, -1).every((e) => e.event === "token")).toBe(true);

    const citations = safeJson<RagCitation[]>(events[0].data) ?? [];
    expect(citations.length).toBeGreaterThan(0);
    expect(citations[0]).toMatchObject({ index: 1, filename: "employee_handbook.md" });
    expect(Object.keys(citations[0]).sort()).toEqual(
      ["chunk_id", "document_id", "filename", "index", "score", "snippet"].sort(),
    );

    const answer = events
      .filter((e) => e.event === "token")
      .map((e) => safeJson<string>(e.data))
      .join("");
    expect(answer).toContain("24 days");
    // Every [n] marker refers to an emitted citation.
    const markers = [...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
    expect(Math.max(...markers)).toBeLessThanOrEqual(citations.length);
  });

  it("returns the backend's no-context answer and no citations for unknown topics", async () => {
    const events = await collect(mockRagStream("What is the airspeed of an unladen swallow?", opts));
    expect(safeJson(events[0].data)).toEqual([]);
    const answer = events
      .filter((e) => e.event === "token")
      .map((e) => safeJson<string>(e.data))
      .join("");
    expect(answer).toBe(NO_CONTEXT_ANSWER);
  });

  it("stops early when aborted", async () => {
    const c = new AbortController();
    c.abort();
    const events = await collect(mockRagStream("annual leave", { scale: 0, signal: c.signal }));
    expect(events.filter((e) => e.event === "token")).toHaveLength(0);
  });
});

describe("gateway mock", () => {
  const req = (over: Record<string, unknown> = {}) =>
    gatewayRequestSchema.parse({ model: "fast", prompt: "What is a circuit breaker?", ...over });

  it("serves a miss from the primary provider, then an exact cache hit at $0", () => {
    const cache = new DemoCache();
    const first = planGatewayResponse(req(), cache, "r1").message;
    expect(first.gateway).toMatchObject({ provider: "anthropic", cache: "miss", attempts: 1 });
    expect(first.model).toBe("claude-haiku-5-5");
    expect(first.gateway.cost_usd).toBeGreaterThan(0);

    const second = planGatewayResponse(req(), cache, "r2");
    expect(second.message.gateway).toMatchObject({
      provider: "cache",
      cache: "exact",
      attempts: 0,
      cost_usd: 0,
    });
    expect(second.headers["x-gateway-cache"]).toBe("exact");
    expect(second.message.content[0].text).toBe(first.content[0].text);
  });

  it("treats bypassCache as Cache-Control: no-cache (skip read, still store)", () => {
    const cache = new DemoCache();
    planGatewayResponse(req(), cache);
    expect(planGatewayResponse(req({ bypassCache: true }), cache).message.gateway.cache).toBe("bypass");
  });

  it("fails over to the next provider when an outage is simulated", () => {
    const m = planGatewayResponse(req({ model: "smart", simulateOutage: true }), new DemoCache()).message;
    expect(m.gateway.provider).toBe("bedrock");
    expect(m.gateway.attempts).toBe(2);
    expect(m.model).toBe("anthropic.claude-opus-5-5");
  });

  it("truncates at max_tokens and does not cache truncated answers", () => {
    const cache = new DemoCache();
    const m = planGatewayResponse(req({ max_tokens: 5 }), cache).message;
    expect(m.stop_reason).toBe("max_tokens");
    expect(m.usage.output_tokens).toBe(5);
    expect(planGatewayResponse(req({ max_tokens: 5 }), cache).message.gateway.cache).toBe("miss");
  });

  it("prices with the gateway's table", () => {
    expect(costUsd("claude-opus-5-5", 1_000_000, 0)).toBe(4);
    expect(costUsd("anthropic.claude-haiku-5-5", 0, 1_000_000)).toBe(0.5);
  });

  it("streams Anthropic-style events with usage and gateway info on message_delta", async () => {
    const plan = planGatewayResponse(req(), new DemoCache());
    const events = await collect(mockGatewayStream(plan, opts));
    expect(events.map((e) => e.event).filter((t) => t !== "content_block_delta")).toEqual([
      "message_start",
      "content_block_start",
      "content_block_stop",
      "message_delta",
      "message_stop",
    ]);
    const text = events
      .filter((e) => e.event === "content_block_delta")
      .map((e) => safeJson<{ delta: { text: string } }>(e.data)?.delta.text)
      .join("");
    expect(text).toBe(plan.message.content[0].text);
    const delta = safeJson<{ gateway: { provider: string; cache: string } }>(events.at(-2)!.data);
    expect(delta?.gateway).toMatchObject({ provider: "anthropic", cache: "miss" });
  });
});

describe("agent mock", () => {
  const task = "Compute FY2025 revenue by region and send the team a short report.";

  async function events(runId: string, decision: Parameters<typeof mockAgentEvents>[2], last?: string) {
    const sse = await collect(mockAgentEvents(runId, task, decision, last, opts));
    return sse.map((e) => ({ sse: e, evt: safeJson<RunEvent>(e.data)! }));
  }

  it("encodes scenario and creation time in the run id", () => {
    const id = newDemoRunId(task, 1_700_000_000_000);
    expect(parseDemoRunId(id)).toEqual({ scenario: "sales", createdAt: 1_700_000_000_000 });
    expect(scenarioForTask("Write a poem")).toBe("other");
    expect(parseDemoRunId("run_abc")).toBeNull();
  });

  it("pauses for approval of send_report before any side effect", async () => {
    const id = newDemoRunId(task);
    const list = await events(id, null);
    const types = list.map((e) => e.evt.type);
    expect(types[0]).toBe("run.queued");
    expect(types.at(-1)).toBe("run.awaiting_approval");
    expect(types).not.toContain("run.succeeded");
    expect(list.at(-1)!.evt.data.pending).toEqual([PENDING_CALL]);
    // SSE ids are sequential and match the event body's id (used for Last-Event-ID).
    expect(list.map((e) => e.sse.id)).toEqual(list.map((_, i) => String(i + 1)));
    expect(list.every((e) => e.evt.run_id === id)).toBe(true);
  });

  it("resumes after approval from Last-Event-ID without replaying history", async () => {
    const id = newDemoRunId(task);
    const phase1 = phaseOne("sales", task).length;
    const list = await events(id, { approved: true, decidedAt: Date.now() }, String(phase1));
    expect(list[0].evt.type).toBe("approval.decided");
    expect(list.map((e) => e.evt.type)).toContain("tool.started");
    const last = list.at(-1)!.evt;
    expect(last.type).toBe("run.succeeded");
    expect(last.data.result).toMatch(/approved and published/);
  });

  it("does not execute send_report when rejected", async () => {
    const id = newDemoRunId(task);
    const list = await events(
      id,
      { approved: false, reason: "numbers need review", decidedAt: Date.now() },
      String(phaseOne("sales", task).length),
    );
    const reportEvents = list.filter((e) => e.evt.data.tool === "send_report");
    expect(reportEvents.map((e) => e.evt.type)).toEqual(["tool.finished"]);
    expect(reportEvents[0].evt.data.is_error).toBe(true);
    expect(list[0].evt.data.reason).toBe("numbers need review");
  });

  it("finishes non-sales tasks without an approval, like the backend's DemoLLM", async () => {
    const id = newDemoRunId("Write a haiku");
    const types = (await events(id, null)).map((e) => e.evt.type);
    expect(types).toEqual(["run.queued", "run.running", "llm.response", "run.succeeded"]);
  });

  it("round-trips the decision cookie and rejects garbage", () => {
    const d = { approved: false, reason: "a|b c", decidedAt: 123 };
    expect(decodeDecision(encodeDecision(d))).toEqual(d);
    expect(decodeDecision("nonsense")).toBeNull();
    expect(decodeDecision("%E0%A4%A")).toBeNull();
    expect(decodeDecision(undefined)).toBeNull();
  });

  it("derives summary and trace consistently with the decision", () => {
    const id = newDemoRunId(task);
    expect(demoSummary(id, task, null)).toMatchObject({ status: "awaiting_approval", step: 3 });
    const done = demoSummary(id, task, { approved: true, decidedAt: Date.now() });
    expect(done).toMatchObject({ status: "succeeded", step: 4, cost_usd: 0.032 });
    const trace = demoTrace(id, { approved: true, decidedAt: Date.now() })!;
    expect(trace.filter((t) => t.kind === "llm")).toHaveLength(4);
    expect(trace.find((t) => t.name === "send_report")?.approval).toBe("approved");
  });

  it("builds the report from the backend's seed-data figures", () => {
    expect(REPORT_BODY).toContain("Total revenue: **794,820.00**");
    expect(REPORT_BODY).toContain("| EMEA | 315,230.00 | 39.7% |");
  });
});
