/**
 * Server-only runtime configuration, read from environment variables at request
 * time (never inlined into client bundles: nothing here is NEXT_PUBLIC_*).
 *
 * Mode selection:
 * - DEMO_MODE unset or "true"  -> every backend is served by scripted mocks.
 * - DEMO_MODE="false"          -> a backend is live when its *_API_URL is set,
 *                                 otherwise it falls back to demo for that backend.
 */
import { z } from "zod";
import type { BackendName, StatusResponse } from "./types";

const optionalUrl = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined))
  .pipe(z.url({ protocol: /^https?$/ }).optional());

const intFromEnv = (fallback: number, min: number, max: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? fallback : Number(v)))
    .pipe(z.number().int().min(min).max(max));

const envSchema = z.object({
  DEMO_MODE: z
    .string()
    .optional()
    .transform((v) => (v ?? "true").toLowerCase() !== "false"),
  RAG_API_URL: optionalUrl,
  RAG_API_KEY: z.string().optional(),
  GATEWAY_API_URL: optionalUrl,
  GATEWAY_API_KEY: z.string().optional(),
  AGENT_API_URL: optionalUrl,
  AGENT_API_KEY: z.string().optional(),
  /** Requests per minute per client IP and route group. */
  RATE_LIMIT_PER_MINUTE: intFromEnv(30, 1, 10_000),
  /** Max wait for upstream response headers (ms). */
  UPSTREAM_TIMEOUT_MS: intFromEnv(15_000, 100, 120_000),
  /** Max silence between upstream stream chunks before the BFF gives up (ms). */
  STREAM_IDLE_TIMEOUT_MS: intFromEnv(45_000, 1_000, 600_000),
  /** Multiplier for scripted delays in demo mode (0 = instant, used by tests). */
  DEMO_LATENCY_SCALE: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? 1 : Number(v)))
    .pipe(z.number().min(0).max(10)),
  /** Trust X-Forwarded-For / X-Real-IP (true behind Vercel, Cloudflare, a reverse proxy). */
  TRUST_PROXY_HEADERS: z
    .string()
    .optional()
    .transform((v) => (v ?? "true").toLowerCase() !== "false"),
});

export type AppConfig = z.infer<typeof envSchema>;

export interface BackendTarget {
  url: string;
  apiKey: string | undefined;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    // Never echo values: they may be secrets.
    throw new Error(`Invalid environment configuration: ${fields}`);
  }
  return parsed.data;
}

/** Returns the live target for a backend, or `null` when it is served in demo mode. */
export function backendTarget(cfg: AppConfig, name: BackendName): BackendTarget | null {
  if (cfg.DEMO_MODE) return null;
  const map = {
    rag: [cfg.RAG_API_URL, cfg.RAG_API_KEY],
    gateway: [cfg.GATEWAY_API_URL, cfg.GATEWAY_API_KEY],
    agent: [cfg.AGENT_API_URL, cfg.AGENT_API_KEY],
  } as const;
  const [url, apiKey] = map[name];
  if (!url) return null;
  return { url: url.replace(/\/+$/, ""), apiKey };
}

export function statusOf(cfg: AppConfig): StatusResponse {
  const mode = (n: BackendName) => (backendTarget(cfg, n) ? "live" : "demo");
  return {
    demoMode: cfg.DEMO_MODE,
    backends: { rag: mode("rag"), gateway: mode("gateway"), agent: mode("agent") },
  };
}
