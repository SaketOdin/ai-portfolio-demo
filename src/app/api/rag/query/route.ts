import type { NextRequest } from "next/server";
import {
  guard,
  parseJsonBody,
  proxySse,
  sseFromIterable,
  upstreamErrorResponse,
  upstreamFailure,
  upstreamFetch,
} from "@/lib/bff";
import { backendTarget } from "@/lib/config";
import { mockRagStream } from "@/lib/mock/rag";
import { ragQuerySchema } from "@/lib/schemas";

/**
 * POST /api/rag/query -> enterprise-rag-platform POST /v1/query (stream: true).
 * Returns the backend's SSE stream unchanged: citations, token..., done.
 */
export async function POST(request: NextRequest) {
  const g = guard(request, "rag");
  if (!g.ok) return g.response;
  const target = backendTarget(g.cfg, "rag");
  const headers = { ...g.headers, "X-Demo-Mode": String(!target) };

  const parsed = await parseJsonBody(request, ragQuerySchema, headers);
  if (!parsed.ok) return parsed.response;

  if (!target) {
    const stream = mockRagStream(parsed.data.question, {
      scale: g.cfg.DEMO_LATENCY_SCALE,
      signal: request.signal,
    });
    return sseFromIterable(stream, headers, request.signal);
  }

  try {
    const call = await upstreamFetch(
      target,
      "/v1/query",
      {
        method: "POST",
        body: JSON.stringify({ ...parsed.data, stream: true }),
        headers: { accept: "text/event-stream" },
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
