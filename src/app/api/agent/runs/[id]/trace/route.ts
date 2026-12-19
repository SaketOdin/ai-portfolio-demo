import type { NextRequest } from "next/server";
import { errorResponse, guard, upstreamFailure, upstreamFetch } from "@/lib/bff";
import { checkRunId, demoState, forwardJson } from "@/lib/agent-bff";
import { backendTarget } from "@/lib/config";
import { demoTrace } from "@/lib/mock/agent";

/** GET /api/agent/runs/{id}/trace -> GET /v1/runs/{id}/trace (TraceEntry[]). */
export async function GET(request: NextRequest, ctx: RouteContext<"/api/agent/runs/[id]/trace">) {
  const g = guard(request, "read");
  if (!g.ok) return g.response;
  const target = backendTarget(g.cfg, "agent");
  const headers = { ...g.headers, "X-Demo-Mode": String(!target) };
  const run = checkRunId((await ctx.params).id, headers, !target);
  if (!run.ok) return run.response;

  if (!target) {
    const trace = demoTrace(run.id, demoState(request, run.id).decision);
    if (!trace) return errorResponse(404, "not_found", "Run not found.", headers);
    return Response.json(trace, { headers: { ...headers, "Cache-Control": "no-store" } });
  }
  try {
    const call = await upstreamFetch(
      target,
      `/v1/runs/${encodeURIComponent(run.id)}/trace`,
      { method: "GET" },
      g.cfg.UPSTREAM_TIMEOUT_MS,
      request.signal,
    );
    return forwardJson(call, headers);
  } catch (err) {
    return upstreamFailure(err, headers);
  }
}
