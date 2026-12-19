import type { NextRequest } from "next/server";
import { errorResponse, guard, upstreamFailure, upstreamFetch } from "@/lib/bff";
import { checkRunId, demoState, forwardJson } from "@/lib/agent-bff";
import { backendTarget } from "@/lib/config";
import { demoSummary } from "@/lib/mock/agent";

/** GET /api/agent/runs/{id} -> GET /v1/runs/{id} (RunSummary). */
export async function GET(request: NextRequest, ctx: RouteContext<"/api/agent/runs/[id]">) {
  const g = guard(request, "read");
  if (!g.ok) return g.response;
  const target = backendTarget(g.cfg, "agent");
  const headers = { ...g.headers, "X-Demo-Mode": String(!target) };
  const run = checkRunId((await ctx.params).id, headers, !target);
  if (!run.ok) return run.response;

  if (!target) {
    const { task, decision } = demoState(request, run.id);
    const summary = demoSummary(run.id, task, decision);
    if (!summary) return errorResponse(404, "not_found", "Run not found.", headers);
    return Response.json(summary, { headers: { ...headers, "Cache-Control": "no-store" } });
  }
  try {
    const call = await upstreamFetch(
      target,
      `/v1/runs/${encodeURIComponent(run.id)}`,
      { method: "GET" },
      g.cfg.UPSTREAM_TIMEOUT_MS,
      request.signal,
    );
    return forwardJson(call, headers);
  } catch (err) {
    return upstreamFailure(err, headers);
  }
}
