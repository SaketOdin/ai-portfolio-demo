import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { guard, isCrossSite, parseJsonBody, resetRateLimiter, MAX_BODY_BYTES } from "@/lib/bff";
import { backendTarget, loadConfig, statusOf } from "@/lib/config";
import {
  approvalSchema,
  createRunSchema,
  gatewayRequestSchema,
  ragQuerySchema,
  runIdSchema,
} from "@/lib/schemas";

function jsonRequest(body: unknown, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/x", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("schemas", () => {
  it("validates RAG queries with the backend's limits", () => {
    expect(ragQuerySchema.safeParse({ question: "What is PAY-5021?" }).success).toBe(true);
    expect(ragQuerySchema.safeParse({ question: "  a  " }).success).toBe(false);
    expect(ragQuerySchema.safeParse({ question: "x".repeat(4001) }).success).toBe(false);
    expect(ragQuerySchema.safeParse({ question: "valid?", top_k: 21 }).success).toBe(false);
    expect(ragQuerySchema.safeParse({ question: "valid?", extra: 1 }).success).toBe(false);
  });

  it("applies gateway defaults and rejects unknown aliases", () => {
    const parsed = gatewayRequestSchema.parse({ model: "fast", prompt: "hi" });
    expect(parsed).toMatchObject({
      max_tokens: 512,
      stream: false,
      bypassCache: false,
      simulateOutage: false,
    });
    expect(gatewayRequestSchema.safeParse({ model: "gpt-x", prompt: "hi" }).success).toBe(false);
    expect(gatewayRequestSchema.safeParse({ model: "fast", prompt: "hi", max_tokens: 0 }).success).toBe(
      false,
    );
  });

  it("validates agent run creation and approvals", () => {
    expect(createRunSchema.safeParse({ task: "do it" }).success).toBe(true);
    expect(createRunSchema.safeParse({ task: "x".repeat(8001) }).success).toBe(false);
    expect(approvalSchema.safeParse({ approved: true }).success).toBe(true);
    expect(approvalSchema.safeParse({ approved: "yes" }).success).toBe(false);
    expect(approvalSchema.safeParse({ approved: true, tool_use_id: "../../etc" }).success).toBe(false);
  });

  it("only allows safe run ids (they become upstream path segments)", () => {
    expect(runIdSchema.safeParse("run_0123abcd").success).toBe(true);
    expect(runIdSchema.safeParse("../admin").success).toBe(false);
    expect(runIdSchema.safeParse("a/b").success).toBe(false);
  });
});

describe("parseJsonBody", () => {
  it("returns parsed data for a valid body", async () => {
    const r = await parseJsonBody(jsonRequest({ question: "How much leave?" }), ragQuerySchema);
    expect(r.ok && r.data.question).toBe("How much leave?");
  });

  it("rejects non-JSON content types with 415", async () => {
    const req = new Request("http://localhost", {
      method: "POST",
      body: "x",
      headers: { "content-type": "text/plain" },
    });
    const r = await parseJsonBody(req, ragQuerySchema);
    expect(!r.ok && r.response.status).toBe(415);
  });

  it("rejects malformed JSON with 400", async () => {
    const r = await parseJsonBody(jsonRequest("{oops"), ragQuerySchema);
    expect(!r.ok && r.response.status).toBe(400);
  });

  it("rejects oversized bodies with 413", async () => {
    const r = await parseJsonBody(jsonRequest({ question: "x".repeat(MAX_BODY_BYTES) }), ragQuerySchema);
    expect(!r.ok && r.response.status).toBe(413);
  });

  it("returns 422 with field-level issues", async () => {
    const r = await parseJsonBody(jsonRequest({ question: "a" }), ragQuerySchema);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.response.status).toBe(422);
      const body = (await r.response.json()) as { error: { issues: { path: string }[] } };
      expect(body.error.issues[0].path).toBe("question");
    }
  });
});

describe("guard", () => {
  beforeEach(() => {
    resetRateLimiter();
    vi.stubEnv("RATE_LIMIT_PER_MINUTE", "2");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    resetRateLimiter();
  });

  it("keeps the write budget when reads are interleaved", () => {
    const allowed = Array.from({ length: 6 }, () => {
      guard(new Request("http://localhost/api/gateway/models"), "read");
      return guard(new Request("http://localhost/api/rag/query", { method: "POST" }), "rag").ok;
    });
    expect(allowed).toEqual([true, true, false, false, false, false]);
  });

  it("rate limits per IP and route group, with headers", () => {
    const req = () =>
      new Request("http://localhost/api/rag/query", {
        method: "POST",
        headers: { "x-forwarded-for": "203.0.113.9" },
      });
    const a = guard(req(), "rag");
    expect(a.ok && a.headers["X-RateLimit-Remaining"]).toBe("1");
    expect(guard(req(), "rag").ok).toBe(true);
    const denied = guard(req(), "rag");
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.response.status).toBe(429);
      expect(denied.response.headers.get("retry-after")).toBe("30");
    }
    // Other groups and other IPs have their own buckets.
    expect(guard(req(), "gateway").ok).toBe(true);
    const other = new Request("http://localhost/api/rag/query", {
      method: "POST",
      headers: { "x-forwarded-for": "198.51.100.1" },
    });
    expect(guard(other, "rag").ok).toBe(true);
  });

  it("blocks cross-site POSTs", () => {
    const req = new Request("http://localhost/api/agent/runs", {
      method: "POST",
      headers: { origin: "https://evil.example", host: "localhost" },
    });
    expect(isCrossSite(req)).toBe(true);
    const r = guard(req, "agent");
    expect(!r.ok && r.response.status).toBe(403);
    const same = new Request("http://localhost/api/agent/runs", {
      method: "POST",
      headers: { origin: "http://localhost:3000", host: "localhost:3000" },
    });
    expect(isCrossSite(same)).toBe(false);
  });
});

describe("config", () => {
  it("defaults to demo mode for every backend", () => {
    const cfg = loadConfig({});
    expect(cfg.DEMO_MODE).toBe(true);
    expect(statusOf(cfg)).toEqual({
      demoMode: true,
      backends: { rag: "demo", gateway: "demo", agent: "demo" },
    });
  });

  it("goes live per backend only when DEMO_MODE=false and a URL is set", () => {
    const cfg = loadConfig({ DEMO_MODE: "false", RAG_API_URL: "http://rag:8000/", RAG_API_KEY: "k" });
    expect(backendTarget(cfg, "rag")).toEqual({ url: "http://rag:8000", apiKey: "k" });
    expect(backendTarget(cfg, "gateway")).toBeNull();
    expect(statusOf(cfg).backends).toEqual({ rag: "live", gateway: "demo", agent: "demo" });
    // A URL alone does not leave demo mode.
    expect(backendTarget(loadConfig({ RAG_API_URL: "http://rag:8000" }), "rag")).toBeNull();
  });

  it("rejects invalid values without echoing them", () => {
    expect(() => loadConfig({ RAG_API_URL: "ftp://secret-host" })).toThrow(/RAG_API_URL/);
    expect(() => loadConfig({ RAG_API_URL: "ftp://secret-host" })).not.toThrow(/secret-host/);
    expect(() => loadConfig({ RATE_LIMIT_PER_MINUTE: "0" })).toThrow();
  });
});
