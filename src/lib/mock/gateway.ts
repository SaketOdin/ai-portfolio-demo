/**
 * Scripted LLM gateway for demo mode.
 *
 * Produces the llm-gateway wire format: the non-streaming `MessagesResponse` (with
 * the `gateway` block and `x-gateway-*` headers) and the streaming Anthropic-style
 * events with usage + gateway info on `message_delta` (app/gateway.py).
 *
 * Behaviour modelled after the real pipeline:
 * - aliases and provider chains from config/routes.example.json;
 * - exact-match cache keyed on a normalised request fingerprint (per process here);
 *   hits report provider "cache", attempts 0 and cost 0, like `_replay_cached`;
 * - `Cache-Control: no-cache` -> cache "bypass" (skip read, still store);
 * - cost from the gateway's price table (app/pricing.py, USD per 1M tokens).
 *
 * Latencies are simulated (deterministic per prompt), not measured.
 */
import { formatSse } from "../sse";
import type { GatewayCacheResult, GatewayMessage, GatewayModel } from "../types";
import type { GatewayRequestInput } from "../schemas";
import { estimateTokens, hash32, hex, sleep, tokenize } from "./util";

/** From llm-gateway config/routes.example.json. */
export const DEMO_MODELS: GatewayModel[] = [
  {
    alias: "balanced",
    targets: [
      { provider: "anthropic", model: "claude-sonnet-5-5" },
      { provider: "bedrock", model: "anthropic.claude-sonnet-5-5" },
    ],
  },
  {
    alias: "fast",
    targets: [
      { provider: "anthropic", model: "claude-haiku-5-5" },
      { provider: "bedrock", model: "anthropic.claude-haiku-5-5" },
    ],
  },
  {
    alias: "smart",
    targets: [
      { provider: "anthropic", model: "claude-opus-5-5" },
      { provider: "bedrock", model: "anthropic.claude-opus-5-5" },
      { provider: "vertex", model: "claude-opus-5-5" },
    ],
  },
];

/** llm-gateway app/pricing.py PRICES (USD per 1M tokens). */
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-opus-5-5": { input: 4.0, output: 20.0 },
  "claude-sonnet-5-5": { input: 2.0, output: 10.0 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
};

export function costUsd(model: string, inputTokens: number, outputTokens: number): number {
  const canonical = model.replace(/^anthropic\./, "");
  const p = PRICES[canonical] ?? PRICES["claude-opus-5-5"];
  return Number(((inputTokens * p.input + outputTokens * p.output) / 1_000_000).toFixed(8));
}

const ANSWERS: { keywords: string[]; text: string }[] = [
  {
    keywords: ["circuit breaker", "breaker"],
    text: "A circuit breaker stops calling a dependency that keeps failing. After N consecutive failures it opens and requests fail fast (or fail over) instead of waiting on timeouts. After a cooldown it goes half-open and lets one probe through: success closes it, failure re-opens it. It protects both the caller's latency and the struggling dependency.",
  },
  {
    keywords: ["jitter", "backoff", "retry", "retries"],
    text: "Exponential backoff doubles the wait between retries so a struggling service gets breathing room. Jitter randomises each wait (full jitter: a random value between 0 and the backoff cap) so thousands of clients that failed at the same moment do not retry in lockstep and cause a thundering herd. Only retry idempotent, retryable errors such as 429, 503 and timeouts, and honour Retry-After when the server sends it.",
  },
  {
    keywords: ["cache", "caching", "semantic"],
    text: "An LLM gateway can serve repeated prompts from cache. An exact cache keys on a hash of the normalised request (model, system, messages, max_tokens), so a hit is identical and free. A semantic cache compares prompt embeddings and returns a stored answer above a similarity threshold, which raises the hit rate but risks returning an answer to a subtly different question, so it should be limited to single-turn prompts and a high threshold.",
  },
  {
    keywords: ["rate limit", "token bucket", "quota", "budget"],
    text: "A token bucket holds up to N tokens and refills at a steady rate; each request spends one. It allows short bursts while capping the average rate. Budgets are a separate control: reserve the worst-case cost before calling the model, then reconcile with actual usage afterwards, so concurrent requests cannot overspend.",
  },
];

export { GATEWAY_SAMPLE_PROMPTS } from "../samples";

function answerFor(prompt: string, alias: string): string {
  const p = prompt.toLowerCase();
  const hit = ANSWERS.find((a) => a.keywords.some((k) => p.includes(k)));
  if (hit) return hit.text;
  return `This is a scripted demo response, so no model was called. In live mode, the "${alias}" alias would be routed through its provider chain with retries, a circuit breaker and failover, and this answer would come from Claude. Try one of the sample prompts to see a topical answer.`;
}

/** Normalised fingerprint, like MessagesRequest.fingerprint() (stream excluded). */
export function fingerprint(req: GatewayRequestInput): string {
  return hex(
    JSON.stringify({
      model: req.model,
      system: req.system ?? "",
      prompt: req.prompt.trim(),
      max_tokens: req.max_tokens,
    }),
  );
}

interface CachedCompletion {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/** Bounded in-process exact cache (per server instance). */
export class DemoCache {
  private readonly map = new Map<string, CachedCompletion>();
  constructor(private readonly max = 200) {}
  get(key: string) {
    return this.map.get(key);
  }
  set(key: string, value: CachedCompletion) {
    if (this.map.size >= this.max) {
      const oldest = this.map.keys().next();
      if (!oldest.done) this.map.delete(oldest.value);
    }
    this.map.set(key, value);
  }
  clear() {
    this.map.clear();
  }
}

export const demoCache = new DemoCache();

export interface GatewayPlan {
  message: GatewayMessage;
  headers: Record<string, string>;
  /** Simulated provider latency to wait before responding (ms, unscaled). */
  providerDelayMs: number;
}

/**
 * Decide what the gateway would do for this request: cache hit or provider call
 * (with optional scripted failover), and the resulting response body.
 */
export function planGatewayResponse(
  req: GatewayRequestInput,
  cache: DemoCache = demoCache,
  requestId: string = `req_demo_${hex(String(Math.random()), 16)}`,
): GatewayPlan {
  const route = DEMO_MODELS.find((m) => m.alias === req.model) ?? DEMO_MODELS[0];
  const key = fingerprint(req);
  const cached = req.bypassCache ? undefined : cache.get(key);

  if (cached) {
    const latency = 2 + (hash32(key) % 5);
    const message: GatewayMessage = {
      id: `msg_gw_${hex(requestId, 20)}`,
      type: "message",
      role: "assistant",
      model: cached.model,
      content: [{ type: "text", text: cached.text }],
      stop_reason: "end_turn",
      usage: { input_tokens: cached.inputTokens, output_tokens: cached.outputTokens },
      gateway: {
        alias: req.model,
        provider: "cache",
        cache: "exact",
        attempts: 0,
        cost_usd: 0,
        latency_ms: latency,
        provider_latency_ms: 0,
        request_id: requestId,
      },
    };
    return { message, headers: headersFor(message), providerDelayMs: latency };
  }

  const failover = req.simulateOutage && route.targets.length > 1;
  const target = failover ? route.targets[1] : route.targets[0];
  const text = answerFor(req.prompt, req.model);
  const inputTokens = estimateTokens((req.system ?? "") + req.prompt) + 8;
  const outputTokens = Math.min(req.max_tokens, estimateTokens(text));
  const finalText = outputTokens < estimateTokens(text) ? text.slice(0, outputTokens * 4) : text;
  const stopReason = finalText.length < text.length ? "max_tokens" : "end_turn";
  const providerLatency = 450 + (hash32(key + target.provider) % 700);
  // A scripted failed attempt on the primary (fast 503) before failing over.
  const failedAttemptMs = failover ? 60 : 0;
  const total = providerLatency + failedAttemptMs + 1;
  const cacheResult: GatewayCacheResult = req.bypassCache ? "bypass" : "miss";
  const cost = costUsd(target.model, inputTokens, outputTokens);

  const message: GatewayMessage = {
    id: `msg_gw_${hex(requestId, 20)}`,
    type: "message",
    role: "assistant",
    model: target.model,
    content: [{ type: "text", text: finalText }],
    stop_reason: stopReason,
    usage: { input_tokens: inputTokens, output_tokens: outputTokens },
    gateway: {
      alias: req.model,
      provider: target.provider,
      cache: cacheResult,
      attempts: failover ? 2 : 1,
      cost_usd: cost,
      latency_ms: total,
      provider_latency_ms: providerLatency + failedAttemptMs,
      request_id: requestId,
    },
  };
  if (stopReason === "end_turn") {
    cache.set(key, { text: finalText, model: target.model, inputTokens, outputTokens });
  }
  return { message, headers: headersFor(message), providerDelayMs: total };
}

function headersFor(m: GatewayMessage): Record<string, string> {
  return {
    "x-gateway-cache": m.gateway.cache,
    "x-gateway-provider": m.gateway.provider,
    "x-gateway-provider-latency-ms": (m.gateway.provider_latency_ms ?? 0).toFixed(3),
    "x-request-id": m.gateway.request_id,
  };
}

/** Streaming variant: Anthropic event names, usage + gateway on `message_delta`. */
export async function* mockGatewayStream(
  plan: GatewayPlan,
  { scale, signal }: { scale: number; signal?: AbortSignal },
): AsyncGenerator<string> {
  const m = plan.message;
  const isCache = m.gateway.provider === "cache";
  // The gateway obtains the first provider event before sending headers.
  await sleep(isCache ? plan.providerDelayMs : Math.round(plan.providerDelayMs * 0.4), scale, signal);
  yield formatSse(
    "message_start",
    JSON.stringify({
      type: "message_start",
      message: {
        id: m.id,
        type: "message",
        role: "assistant",
        model: m.model,
        content: [],
        stop_reason: null,
        usage: { input_tokens: 0, output_tokens: 0 },
      },
    }),
  );
  yield formatSse(
    "content_block_start",
    JSON.stringify({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }),
  );
  const text = m.content[0]?.text ?? "";
  // Cached replays arrive as a single delta, like `_replay_cached`.
  const pieces = isCache ? [text] : tokenize(text);
  for (const piece of pieces) {
    if (signal?.aborted) return;
    yield formatSse(
      "content_block_delta",
      JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: piece } }),
    );
    if (!isCache) await sleep(22, scale, signal);
  }
  yield formatSse("content_block_stop", JSON.stringify({ type: "content_block_stop", index: 0 }));
  yield formatSse(
    "message_delta",
    JSON.stringify({
      type: "message_delta",
      delta: { stop_reason: m.stop_reason },
      usage: m.usage,
      gateway: {
        alias: m.gateway.alias,
        provider: m.gateway.provider,
        model: m.model,
        cache: m.gateway.cache,
        attempts: m.gateway.attempts,
        cost_usd: m.gateway.cost_usd,
        latency_ms: m.gateway.latency_ms,
        request_id: m.gateway.request_id,
      },
    }),
  );
  yield formatSse("message_stop", JSON.stringify({ type: "message_stop" }));
}
