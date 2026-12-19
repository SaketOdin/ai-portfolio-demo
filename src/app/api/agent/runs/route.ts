import type { NextRequest } from "next/server";
import { errorResponse, guard, parseJsonBody, upstreamFailure, upstreamFetch } from "@/lib/bff";
import { cookieHeader, forwardJson } from "@/lib/agent-bff";
import { backendTarget } from "@/lib/config";
import { demoSummary, newDemoRunId, taskCookieName } from "@/lib/mock/agent";
import { createRunSchema } from "@/lib/schemas";

const IDEMPOTENCY_RE = /^[A-Za-z0-9_-]{8,200}$/;

/** POST /api/agent/runs -> agent-workflow-platform POST /v1/runs (202 + RunSummary). */
export async function POST(request: NextRequest) {
  const g = guard(request, "agent");
  if (!g.ok) return g.response;
  const target = backendTarget(g.cfg, "agent");
  const headers = { ...g.headers, "X-Demo-Mode": String(!target) };

  const parsed = await parseJsonBody(request, createRunSchema, headers);
  if (!parsed.ok) return parsed.response;

  const idem = request.headers.get("idempotency-key");
  if (idem !== null && !IDEMPOTENCY_RE.test(idem)) {
    return errorResponse(422, "validation_error", "Invalid Idempotency-Key header.", headers);
  }

  if (!target) {
    const task = parsed.data.task;
    const id = newDemoRunId(task);
    const summary = demoSummary(id, task, null);
    if (!summary) return errorResponse(500, "demo_error", "Could not create demo run.", headers);
    const res = Response.json(
      {
        ...summary,
        status: "queued",
        step: 0,
        pending_approvals: [],
        result: null,
        usage: { ...summary.usage, input_tokens: 0, output_tokens: 0 },
        cost_usd: 0,
      },
      {
        status: 202,
        headers: { ...headers, Location: `/api/agent/runs/${id}`, "Cache-Control": "no-store" },
      },
    );
    res.headers.append(
      "Set-Cookie",
      cookieHeader(request, taskCookieName(id), encodeURIComponent(task.slice(0, 500))),
    );
    return res;
  }

  try {
    const call = await upstreamFetch(
      target,
      "/v1/runs",
      {
        method: "POST",
        body: JSON.stringify({ ...parsed.data, metadata: { source: "ai-portfolio-demo" } }),
        headers: idem ? { "idempotency-key": idem } : {},
      },
      g.cfg.UPSTREAM_TIMEOUT_MS,
      request.signal,
    );
    return forwardJson(call, headers);
  } catch (err) {
    return upstreamFailure(err, headers);
  }
}
