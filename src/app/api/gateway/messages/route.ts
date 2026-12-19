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
import { mockGatewayStream, planGatewayResponse } from "@/lib/mock/gateway";
import { sleep } from "@/lib/mock/util";
import { gatewayRequestSchema, type GatewayRequestInput } from "@/lib/schemas";
import {
  GATEWAY_FORWARDED_HEADERS,
  type GatewayEnvelope,
  type GatewayErrorBody,
  type GatewayMessage,
} from "@/lib/types";

/** Playground input -> Anthropic Messages-shaped body accepted by llm-gateway. */
function toMessagesBody(input: GatewayRequestInput) {
  return {
    model: input.model,
    max_tokens: input.max_tokens,
    messages: [{ role: "user", content: input.prompt }],
    ...(input.system ? { system: input.system } : {}),
    stream: input.stream,
    metadata: { source: "ai-portfolio-demo" },
  };
}

function pickHeaders(h: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of GATEWAY_FORWARDED_HEADERS) {
    const v = h.get(name);
    if (v !== null) out[name] = v;
  }
  return out;
}

/**
 * POST /api/gateway/messages -> llm-gateway POST /v1/messages.
 * Non-streaming: a JSON envelope with the message, forwarded x-gateway-* headers and
 * BFF latency. Streaming: the gateway's SSE stream unchanged (gateway info arrives
 * on the final `message_delta`).
 */
export async function POST(request: NextRequest) {
  const started = performance.now();
  const g = guard(request, "gateway");
  if (!g.ok) return g.response;
  const target = backendTarget(g.cfg, "gateway");
  const headers = { ...g.headers, "X-Demo-Mode": String(!target) };

  const parsed = await parseJsonBody(request, gatewayRequestSchema, headers);
  if (!parsed.ok) return parsed.response;
  const input = parsed.data;

  if (!target) {
    const plan = planGatewayResponse(input);
    if (input.stream) {
      const stream = mockGatewayStream(plan, { scale: g.cfg.DEMO_LATENCY_SCALE, signal: request.signal });
      return sseFromIterable(stream, headers, request.signal);
    }
    await sleep(plan.providerDelayMs, g.cfg.DEMO_LATENCY_SCALE, request.signal);
    const envelope: GatewayEnvelope = {
      ok: true,
      status: 200,
      message: plan.message,
      upstreamHeaders: plan.headers,
      bffLatencyMs: Math.round(performance.now() - started),
      mode: "demo",
    };
    return Response.json(envelope, { headers: { ...headers, "Cache-Control": "no-store" } });
  }

  try {
    const call = await upstreamFetch(
      target,
      "/v1/messages",
      {
        method: "POST",
        body: JSON.stringify(toMessagesBody(input)),
        headers: {
          ...(input.bypassCache ? { "cache-control": "no-cache" } : {}),
          ...(input.stream ? { accept: "text/event-stream" } : {}),
        },
      },
      g.cfg.UPSTREAM_TIMEOUT_MS,
      request.signal,
    );
    const res = call.response;
    if (input.stream) {
      if (!res.ok) return upstreamErrorResponse(res, headers);
      return proxySse(call, g.cfg.STREAM_IDLE_TIMEOUT_MS, headers);
    }
    // Non-streaming: always 200 to the browser with the upstream status inside, so the
    // playground can show 402/429/503 responses and their headers as data.
    const body = (await res.json().catch(() => null)) as GatewayMessage | GatewayErrorBody | null;
    const envelope: GatewayEnvelope = {
      ok: res.ok,
      status: res.status,
      upstreamHeaders: pickHeaders(res.headers),
      bffLatencyMs: Math.round(performance.now() - started),
      mode: "live",
      ...(res.ok && body && "gateway" in body
        ? { message: body }
        : {
            error:
              body && "error" in body && body.error
                ? body.error
                : { type: "upstream_error", message: `Gateway returned HTTP ${res.status}.` },
          }),
    };
    return Response.json(envelope, { headers: { ...headers, "Cache-Control": "no-store" } });
  } catch (err) {
    return upstreamFailure(err, headers);
  }
}
