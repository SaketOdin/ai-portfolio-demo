import type { NextRequest } from "next/server";
import { guard, upstreamErrorResponse, upstreamFailure, upstreamFetch } from "@/lib/bff";
import { backendTarget } from "@/lib/config";
import { DEMO_MODELS } from "@/lib/mock/gateway";

/** GET /api/gateway/models -> llm-gateway GET /v1/models (aliases and provider chains). */
export async function GET(request: NextRequest) {
  const g = guard(request, "read");
  if (!g.ok) return g.response;
  const target = backendTarget(g.cfg, "gateway");
  const headers = { ...g.headers, "X-Demo-Mode": String(!target), "Cache-Control": "no-store" };
  if (!target) return Response.json({ data: DEMO_MODELS }, { headers });
  try {
    const call = await upstreamFetch(
      target,
      "/v1/models",
      { method: "GET" },
      g.cfg.UPSTREAM_TIMEOUT_MS,
      request.signal,
    );
    if (!call.response.ok) return upstreamErrorResponse(call.response, headers);
    return Response.json(await call.response.json(), { headers });
  } catch (err) {
    return upstreamFailure(err, headers);
  }
}
