import type { NextRequest } from "next/server";
import {
  errorResponse,
  guard,
  proxySse,
  sseFromIterable,
  upstreamErrorResponse,
  upstreamFailure,
  upstreamFetch,
} from "@/lib/bff";
import { checkRunId, demoState } from "@/lib/agent-bff";
import { backendTarget } from "@/lib/config";
import { mockAgentEvents } from "@/lib/mock/agent";
import { lastEventIdSchema } from "@/lib/schemas";

/**
 * GET /api/agent/runs/{id}/events -> GET /v1/runs/{id}/events (SSE).
 * Resume with the `Last-Event-ID` header (or `?lastEventId=` for EventSource-less
 * clients); the value is forwarded upstream so the backend replays missed events.
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/api/agent/runs/[id]/events">) {
  const g = guard(request, "read");
  if (!g.ok) return g.response;
  const target = backendTarget(g.cfg, "agent");
  const headers = { ...g.headers, "X-Demo-Mode": String(!target) };
  const run = checkRunId((await ctx.params).id, headers, !target);
  if (!run.ok) return run.response;

  const rawLast =
    request.headers.get("last-event-id") ?? request.nextUrl.searchParams.get("lastEventId") ?? undefined;
  const last = lastEventIdSchema.safeParse(rawLast || undefined);
  if (!last.success) return errorResponse(422, "validation_error", "Invalid Last-Event-ID.", headers);

  if (!target) {
    const { task, decision } = demoState(request, run.id);
    const stream = mockAgentEvents(run.id, task, decision, last.data, {
      scale: g.cfg.DEMO_LATENCY_SCALE,
      signal: request.signal,
    });
    return sseFromIterable(stream, headers, request.signal);
  }
  try {
    const call = await upstreamFetch(
      target,
      `/v1/runs/${encodeURIComponent(run.id)}/events`,
      {
        method: "GET",
        headers: { accept: "text/event-stream", ...(last.data ? { "last-event-id": last.data } : {}) },
      },
      g.cfg.UPSTREAM_TIMEOUT_MS,
      request.signal,
    );
    if (!call.response.ok) return upstreamErrorResponse(call.response, headers);
    return proxySse(call, g.cfg.STREAM_IDLE_TIMEOUT_MS, headers);
  } catch (err) {
    return upstreamFailure(err, headers);
  }
}
