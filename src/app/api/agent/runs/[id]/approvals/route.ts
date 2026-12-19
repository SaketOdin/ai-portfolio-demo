import type { NextRequest } from "next/server";
import { errorResponse, guard, parseJsonBody, upstreamFailure, upstreamFetch } from "@/lib/bff";
import { checkRunId, cookieHeader, demoState, forwardJson } from "@/lib/agent-bff";
import { backendTarget } from "@/lib/config";
import {
  PENDING_CALL,
  decisionCookieName,
  demoSummaryAfterDecision,
  encodeDecision,
  parseDemoRunId,
} from "@/lib/mock/agent";
import { approvalSchema } from "@/lib/schemas";

/** Reviewer identity sent upstream as X-User. Visitors are anonymous. */
const REVIEWER = "portfolio-visitor";

/** POST /api/agent/runs/{id}/approvals -> POST /v1/runs/{id}/approvals. */
export async function POST(request: NextRequest, ctx: RouteContext<"/api/agent/runs/[id]/approvals">) {
  const g = guard(request, "agent");
  if (!g.ok) return g.response;
  const target = backendTarget(g.cfg, "agent");
  const headers = { ...g.headers, "X-Demo-Mode": String(!target) };
  const run = checkRunId((await ctx.params).id, headers, !target);
  if (!run.ok) return run.response;

  const parsed = await parseJsonBody(request, approvalSchema, headers);
  if (!parsed.ok) return parsed.response;

  if (!target) {
    const meta = parseDemoRunId(run.id);
    const { task, decision: existing } = demoState(request, run.id);
    if (!meta || meta.scenario !== "sales" || existing) {
      return errorResponse(409, "conflict", "Run is not awaiting approval.", headers);
    }
    if (parsed.data.tool_use_id && parsed.data.tool_use_id !== PENDING_CALL.tool_use_id) {
      return errorResponse(404, "not_found", "No pending approval for that tool_use_id.", headers);
    }
    const decision = {
      approved: parsed.data.approved,
      reason: parsed.data.reason || undefined,
      decidedAt: Date.now(),
    };
    const summary = demoSummaryAfterDecision(run.id, task, decision);
    const res = Response.json(summary, { headers: { ...headers, "Cache-Control": "no-store" } });
    res.headers.append(
      "Set-Cookie",
      cookieHeader(request, decisionCookieName(run.id), encodeDecision(decision)),
    );
    return res;
  }
  try {
    const call = await upstreamFetch(
      target,
      `/v1/runs/${encodeURIComponent(run.id)}/approvals`,
      { method: "POST", body: JSON.stringify(parsed.data), headers: { "x-user": REVIEWER } },
      g.cfg.UPSTREAM_TIMEOUT_MS,
      request.signal,
    );
    return forwardJson(call, headers);
  } catch (err) {
    return upstreamFailure(err, headers);
  }
}
