/** Shared pieces of the /api/agent/* route handlers. */
import type { NextRequest } from "next/server";
import { errorResponse, upstreamErrorResponse, type UpstreamCall } from "./bff";
import {
  decisionCookieName,
  decodeDecision,
  isDemoRunId,
  taskCookieName,
  DEFAULT_AGENT_TASK,
} from "./mock/agent";
import { runIdSchema } from "./schemas";

export const DEMO_COOKIE_MAX_AGE = 60 * 60;

export function cookieHeader(request: NextRequest, name: string, value: string): string {
  const secure = request.nextUrl.protocol === "https:" ? "; Secure" : "";
  return `${name}=${value}; Path=/api/agent; Max-Age=${DEMO_COOKIE_MAX_AGE}; HttpOnly; SameSite=Strict${secure}`;
}

export type RunIdResult = { ok: true; id: string } | { ok: false; response: Response };

export function checkRunId(raw: string, headers: Record<string, string>, demo: boolean): RunIdResult {
  const parsed = runIdSchema.safeParse(raw);
  if (!parsed.success || (demo && !isDemoRunId(parsed.data))) {
    return { ok: false, response: errorResponse(404, "not_found", "Run not found.", headers) };
  }
  return { ok: true, id: parsed.data };
}

export function demoState(request: NextRequest, runId: string) {
  const rawTask = request.cookies.get(taskCookieName(runId))?.value;
  let task = DEFAULT_AGENT_TASK;
  if (rawTask) {
    try {
      task = decodeURIComponent(rawTask);
    } catch {
      // keep default
    }
  }
  const decision = decodeDecision(request.cookies.get(decisionCookieName(runId))?.value);
  return { task, decision };
}

/** Forward a JSON upstream response (status preserved) or normalise its error. */
export async function forwardJson(call: UpstreamCall, headers: Record<string, string>): Promise<Response> {
  if (!call.response.ok) return upstreamErrorResponse(call.response, headers);
  const body: unknown = await call.response.json();
  return Response.json(body, {
    status: call.response.status,
    headers: { ...headers, "Cache-Control": "no-store" },
  });
}
