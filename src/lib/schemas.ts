/**
 * Input validation for every BFF route (zod). Limits mirror, or are stricter than,
 * the backends' own pydantic models so bad input is rejected at the edge without
 * spending an upstream round trip:
 *
 * - RAG `QueryRequest`: question 3..4000 chars, top_k 1..20
 * - Gateway `MessagesRequest`: max_tokens >= 1 (we cap at 4096 for a public demo)
 * - Agent `CreateRunRequest`: task 3..8000 chars; `ApprovalRequest`: reason <= 2000
 */
import { z } from "zod";

const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);

export const ragQuerySchema = z
  .object({
    question: trimmed(3, 4000),
    top_k: z.number().int().min(1).max(20).optional(),
  })
  .strict();
export type RagQueryInput = z.infer<typeof ragQuerySchema>;

export const GATEWAY_ALIASES = ["smart", "balanced", "fast"] as const;

export const gatewayRequestSchema = z
  .object({
    model: z.enum(GATEWAY_ALIASES),
    prompt: trimmed(1, 4000),
    system: z.string().max(2000).optional(),
    max_tokens: z.number().int().min(1).max(4096).default(512),
    stream: z.boolean().default(false),
    /** Sends `Cache-Control: no-cache` upstream: skip the cache read, still store. */
    bypassCache: z.boolean().default(false),
    /** Demo mode only: script a primary-provider outage to show failover. */
    simulateOutage: z.boolean().default(false),
  })
  .strict();
export type GatewayRequestInput = z.infer<typeof gatewayRequestSchema>;

export const createRunSchema = z
  .object({
    task: trimmed(3, 8000),
    max_steps: z.number().int().min(1).max(100).optional(),
  })
  .strict();
export type CreateRunInput = z.infer<typeof createRunSchema>;

export const approvalSchema = z
  .object({
    approved: z.boolean(),
    reason: z.string().trim().max(2000).optional(),
    tool_use_id: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,128}$/)
      .optional(),
  })
  .strict();
export type ApprovalInput = z.infer<typeof approvalSchema>;

/** Run ids are path segments forwarded upstream: allow only a safe alphabet. */
export const runIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/, "invalid run id");

/** Opaque SSE resume token forwarded as `Last-Event-ID`. */
export const lastEventIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_.:-]{1,128}$/)
  .optional();

export function formatIssues(error: z.ZodError): { path: string; message: string }[] {
  return error.issues.map((i) => ({
    path: i.path.map(String).join(".") || "(root)",
    message: i.message,
  }));
}
