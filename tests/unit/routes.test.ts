import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as ragPost } from "@/app/api/rag/query/route";
import { POST as createRun } from "@/app/api/agent/runs/route";
import { GET as runEvents } from "@/app/api/agent/runs/[id]/events/route";
import { POST as approve } from "@/app/api/agent/runs/[id]/approvals/route";
import { POST as gatewayPost } from "@/app/api/gateway/messages/route";
import { resetRateLimiter } from "@/lib/bff";
import { createSseParser, type SseEvent } from "@/lib/sse";

const BASE = "http://localhost:3000";

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE, host: "localhost:3000", ...headers },
    body: JSON.stringify(body),
  });
}

async function sse(res: Response): Promise<SseEvent[]> {
  const events: SseEvent[] = [];
  const p = createSseParser((e) => events.push(e));
  p.feed(await res.text());
  p.end();
  return events;
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  resetRateLimiter();
  vi.stubEnv("DEMO_LATENCY_SCALE", "0");
});
afterEach(() => vi.unstubAllEnvs());

describe("BFF route handlers in demo mode", () => {
  it("streams a RAG answer as SSE", async () => {
    const res = await ragPost(post("/api/rag/query", { question: "What does error PAY-5021 mean?" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(res.headers.get("x-demo-mode")).toBe("true");
    const events = await sse(res);
    expect(events[0].event).toBe("citations");
    expect(events.at(-1)?.event).toBe("done");
  });

  it("rejects invalid RAG input before streaming", async () => {
    const res = await ragPost(post("/api/rag/query", { question: "" }));
    expect(res.status).toBe(422);
  });

  it("returns a gateway envelope with routing headers", async () => {
    const res = await gatewayPost(
      post("/api/gateway/messages", { model: "balanced", prompt: "Explain backoff with jitter" }),
    );
    const body = (await res.json()) as {
      ok: boolean;
      message: { gateway: { provider: string } };
      upstreamHeaders: Record<string, string>;
    };
    expect(body.ok).toBe(true);
    expect(body.message.gateway.provider).toBe("anthropic");
    expect(body.upstreamHeaders["x-gateway-provider"]).toBe("anthropic");
  });

  it("runs the full agent approval flow statelessly via cookies", async () => {
    const created = await createRun(post("/api/agent/runs", { task: "Compute FY2025 revenue by region" }));
    expect(created.status).toBe(202);
    const run = (await created.json()) as { id: string; status: string };
    expect(run.status).toBe("queued");
    const taskCookie = created.headers.get("set-cookie")!.split(";")[0];

    const phase1 = await sse(
      await runEvents(
        new NextRequest(`${BASE}/api/agent/runs/${run.id}/events`, { headers: { cookie: taskCookie } }),
        ctx(run.id),
      ),
    );
    expect(phase1.at(-1)?.event).toBe("run.awaiting_approval");

    const decided = await approve(
      post(`/api/agent/runs/${run.id}/approvals`, { approved: true }, { cookie: taskCookie }),
      ctx(run.id),
    );
    expect(decided.status).toBe(200);
    const decisionCookie = decided.headers.get("set-cookie")!.split(";")[0];
    expect(decided.headers.get("set-cookie")).toMatch(/HttpOnly; SameSite=Strict/);

    const phase2 = await sse(
      await runEvents(
        new NextRequest(`${BASE}/api/agent/runs/${run.id}/events`, {
          headers: { cookie: `${taskCookie}; ${decisionCookie}`, "last-event-id": phase1.at(-1)!.id! },
        }),
        ctx(run.id),
      ),
    );
    expect(phase2[0].event).toBe("approval.decided");
    expect(phase2.at(-1)?.event).toBe("run.succeeded");

    // A second decision conflicts, like the backend's 409.
    const again = await approve(
      post(
        `/api/agent/runs/${run.id}/approvals`,
        { approved: false },
        { cookie: `${taskCookie}; ${decisionCookie}` },
      ),
      ctx(run.id),
    );
    expect(again.status).toBe(409);
  });

  it("404s unknown run ids", async () => {
    const res = await runEvents(new NextRequest(`${BASE}/api/agent/runs/nope/events`), ctx("nope"));
    expect(res.status).toBe(404);
  });
});
