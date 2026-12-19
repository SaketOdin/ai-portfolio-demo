/**
 * Wire types of the three backends, transcribed from their source:
 *
 * - enterprise-rag-platform: app/domain.py (Citation), app/services.py (answer_stream)
 * - llm-gateway: app/domain.py (MessagesResponse, GatewayInfo), app/gateway.py (SSE)
 * - agent-workflow-platform: app/domain.py (RunSummary, RunEvent, TraceEntry, ToolCall)
 *
 * Demo-mode mocks produce exactly these shapes so the UI code path is identical in
 * demo and live mode.
 */

// ----------------------------------------------------------------- RAG platform

/** `event: citations` carries `RagCitation[]`; `event: token` a JSON string; `event: done` `{model}`. */
export interface RagCitation {
  index: number;
  document_id: string;
  filename: string;
  chunk_id: string;
  snippet: string;
  score: number;
}

export interface RagDone {
  model: string;
}

// ------------------------------------------------------------------ LLM gateway

export type GatewayCacheResult = "miss" | "exact" | "semantic" | "bypass";

export interface GatewayUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

export interface GatewayInfo {
  alias: string;
  provider: string;
  cache: GatewayCacheResult;
  attempts: number;
  cost_usd: number;
  latency_ms: number;
  /** Present on non-streaming responses only. */
  provider_latency_ms?: number;
  request_id: string;
  /** Present on the streaming `message_delta` event only. */
  model?: string;
}

export interface GatewayMessage {
  id: string;
  type: "message";
  role: "assistant";
  model: string;
  content: { type: "text"; text: string }[];
  stop_reason: string | null;
  usage: GatewayUsage;
  gateway: GatewayInfo;
}

export interface GatewayErrorBody {
  type: "error";
  error: { type: string; message: string };
  request_id?: string | null;
}

/** Upstream response headers the BFF forwards to the playground. */
export const GATEWAY_FORWARDED_HEADERS = [
  "x-gateway-cache",
  "x-gateway-provider",
  "x-gateway-provider-latency-ms",
  "x-request-id",
  "retry-after",
] as const;

/** BFF -> browser envelope for non-streaming gateway calls. */
export interface GatewayEnvelope {
  ok: boolean;
  status: number;
  message?: GatewayMessage;
  error?: GatewayErrorBody["error"];
  upstreamHeaders: Record<string, string>;
  bffLatencyMs: number;
  mode: "demo" | "live";
}

export interface GatewayModel {
  alias: string;
  targets: { provider: string; model: string }[];
}

// ------------------------------------------------------- Agent workflow platform

export type RunStatus = "queued" | "running" | "awaiting_approval" | "succeeded" | "failed" | "cancelled";

export const TERMINAL_STATUSES: ReadonlySet<RunStatus> = new Set(["succeeded", "failed", "cancelled"]);

export const TERMINAL_EVENTS: ReadonlySet<string> = new Set(["run.succeeded", "run.failed", "run.cancelled"]);

export interface ToolCall {
  tool_use_id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface TokenUsage {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens: number;
  cache_read_input_tokens: number;
}

export interface RunSummary {
  id: string;
  tenant_id: string;
  task: string;
  status: RunStatus;
  model: string;
  step: number;
  budgets: { max_steps: number; max_total_tokens: number; timeout_seconds: number };
  usage: TokenUsage;
  cost_usd: number;
  pending_approvals: ToolCall[];
  result: string | null;
  error: string | null;
  metadata: Record<string, string>;
  created_at: number;
  updated_at: number;
}

/** Body of each SSE `data:` line on GET /v1/runs/{id}/events. */
export interface RunEvent {
  id: string;
  run_id: string;
  type: string;
  data: Record<string, unknown>;
  ts: number;
}

export interface TraceEntry {
  step: number;
  kind: "llm" | "tool";
  name: string;
  started_at: number;
  duration_ms: number;
  stop_reason?: string | null;
  usage?: TokenUsage | null;
  cost_usd: number;
  tool_use_id?: string | null;
  args?: Record<string, unknown> | null;
  is_error: boolean;
  idempotent_replay: boolean;
  approval?: "approved" | "rejected" | null;
  suspicious: boolean;
  output_preview?: string | null;
}

// ------------------------------------------------------------------------- BFF

export type BackendName = "rag" | "gateway" | "agent";

export interface StatusResponse {
  demoMode: boolean;
  backends: Record<BackendName, "demo" | "live">;
}

export interface BffError {
  error: { type: string; message: string; issues?: { path: string; message: string }[] };
}
