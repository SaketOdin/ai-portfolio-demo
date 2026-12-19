/**
 * Scripted agent runs for demo mode, mirroring agent-workflow-platform.
 *
 * The scenario is the backend's own offline demo (app/llm.py `DemoLLM`): the
 * "regional sales report" task. Figures come from running the DemoLLM's SQL against
 * the backend's seed data (app/tools/data/sales_seed.sql). Event types and payloads
 * match app/agent.py `_emit` calls; usage per LLM step matches the scripted LLM's
 * default (1,000 input + 200 output tokens) priced at the backend's default row.
 *
 * Demo runs are STATELESS so they work on serverless hosts where requests may hit
 * different instances: the run id encodes the scenario and creation time, and the
 * reviewer's decision is kept in an HttpOnly cookie scoped to /api/agent.
 */
import { formatSse } from "../sse";
import type { RunEvent, RunStatus, RunSummary, ToolCall, TraceEntry } from "../types";
import { DEFAULT_AGENT_TASK } from "../samples";
import { hex, sleep } from "./util";

export { DEFAULT_AGENT_TASK };
export const DEMO_AGENT_MODEL = "demo-scripted";
const TENANT = "demo";
const TOKENS_PER_STEP = { input_tokens: 1000, output_tokens: 200 };
const COST_PER_STEP = 0.008; // (1000 * $4 + 200 * $20) / 1M

export type Scenario = "sales" | "other";

export interface Decision {
  approved: boolean;
  reason?: string;
  decidedAt: number;
}

const ID_RE = /^run_demo_([so])([0-9a-z]{6,12})_([0-9a-f]{8})$/;

export function isDemoRunId(id: string): boolean {
  return ID_RE.test(id);
}

export function scenarioForTask(task: string): Scenario {
  const t = task.toLowerCase();
  // Same gate as DemoLLM: only sales/revenue/region tasks are planned.
  return ["sales", "revenue", "region"].some((w) => t.includes(w)) ? "sales" : "other";
}

export function newDemoRunId(task: string, now = Date.now()): string {
  const s = scenarioForTask(task) === "sales" ? "s" : "o";
  return `run_demo_${s}${now.toString(36)}_${hex(`${task}:${now}:${Math.random()}`, 8)}`;
}

export function parseDemoRunId(id: string): { scenario: Scenario; createdAt: number } | null {
  const m = ID_RE.exec(id);
  if (!m) return null;
  return { scenario: m[1] === "s" ? "sales" : "other", createdAt: parseInt(m[2], 36) };
}

// ----------------------------------------------------------------- cookies

export function decisionCookieName(runId: string): string {
  return `awp_demo_${runId}`;
}

export function encodeDecision(d: Decision): string {
  const reason = (d.reason ?? "").slice(0, 200);
  return encodeURIComponent(`${d.approved ? "approved" : "rejected"}|${d.decidedAt}|${reason}`);
}

export function decodeDecision(raw: string | undefined): Decision | null {
  if (!raw) return null;
  let value: string;
  try {
    value = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const [verdict, at, ...rest] = value.split("|");
  if (verdict !== "approved" && verdict !== "rejected") return null;
  const decidedAt = Number(at);
  if (!Number.isFinite(decidedAt)) return null;
  const reason = rest.join("|");
  return { approved: verdict === "approved", decidedAt, ...(reason ? { reason } : {}) };
}

export function taskCookieName(runId: string): string {
  return `awp_demo_task_${runId}`;
}

// ------------------------------------------------------------ scenario data

const REGION_ROWS: [string, number][] = [
  ["EMEA", 315230.0],
  ["NA", 201120.0],
  ["APAC", 154770.0],
  ["LATAM", 123700.0],
];
const TOTAL = 794820.0;

const REVENUE_SQL =
  "SELECT c.region, ROUND(SUM(o.quantity * p.unit_price), 2) AS revenue FROM orders o JOIN customers c ON c.id = o.customer_id JOIN products p ON p.id = o.product_id GROUP BY c.region ORDER BY revenue DESC";
const CATEGORY_SQL =
  "SELECT p.category, ROUND(SUM(o.quantity * p.unit_price), 2) AS revenue FROM orders o JOIN products p ON p.id = o.product_id GROUP BY p.category ORDER BY revenue DESC LIMIT 1";
const CALC_EXPR = REGION_ROWS.map(([, v]) => v.toFixed(1)).join(" + ");

const fmt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const REPORT_TITLE = "Regional sales report FY2025";
export const REPORT_BODY = [
  "## Regional sales report (FY2025)",
  "",
  `Total revenue: **${fmt(TOTAL)}**`,
  `Top category: **Services** (${fmt(346500)})`,
  "",
  "| Region | Revenue | Share |",
  "|---|---|---|",
  ...REGION_ROWS.map(([r, v]) => `| ${r} | ${fmt(v)} | ${((100 * v) / TOTAL).toFixed(1)}% |`),
].join("\n");

const TOOL_IDS = {
  sql1: "toolu_demo_01",
  calc: "toolu_demo_02",
  sql2: "toolu_demo_03",
  report: "toolu_demo_04",
};

export const PENDING_CALL: ToolCall = {
  tool_use_id: TOOL_IDS.report,
  name: "send_report",
  input: { title: REPORT_TITLE, body: REPORT_BODY },
};

interface ScriptedEvent {
  type: string;
  data: Record<string, unknown>;
  /** Delay before this event, ms (unscaled). */
  delay: number;
}

function llm(step: number, stop: string, tools: string[], delay: number): ScriptedEvent {
  return {
    type: "llm.response",
    delay,
    data: {
      step,
      stop_reason: stop,
      tokens: TOKENS_PER_STEP.input_tokens + TOKENS_PER_STEP.output_tokens,
      cost_usd: COST_PER_STEP,
      tool_calls: tools,
    },
  };
}

function toolStarted(tool: string, id: string, delay: number): ScriptedEvent {
  return { type: "tool.started", delay, data: { tool, tool_use_id: id } };
}

function toolFinished(tool: string, id: string, delay: number, isError = false): ScriptedEvent {
  return {
    type: "tool.finished",
    delay,
    data: { tool, tool_use_id: id, is_error: isError, idempotent_replay: false, suspicious: false },
  };
}

const OTHER_RESULT =
  "The scripted demo only plans the sales/revenue report task, mirroring the backend's offline DemoLLM. Connect the live backend with AWP_LLM_PROVIDER=claude to run arbitrary tasks.";

const APPROVED_RESULT = "Done. The regional sales report was approved and published.";
const REJECTED_RESULT =
  "The report was not sent because the reviewer rejected it. The regional figures are in the run trace.";

/** Phase 1: until the run pauses for approval (or finishes, for "other" tasks). */
export function phaseOne(scenario: Scenario, task: string): ScriptedEvent[] {
  const start: ScriptedEvent[] = [
    { type: "run.queued", delay: 0, data: { task } },
    { type: "run.running", delay: 400, data: { step: 0, worker: "demo-worker-1" } },
  ];
  if (scenario === "other") {
    return [
      ...start,
      llm(1, "end_turn", [], 900),
      {
        type: "run.succeeded",
        delay: 200,
        data: { result: OTHER_RESULT, error: null, steps: 1, tokens: 1200, cost_usd: COST_PER_STEP },
      },
    ];
  }
  return [
    ...start,
    llm(1, "tool_use", ["query_sql"], 1100),
    toolStarted("query_sql", TOOL_IDS.sql1, 150),
    toolFinished("query_sql", TOOL_IDS.sql1, 450),
    llm(2, "tool_use", ["calculator", "query_sql"], 1000),
    toolStarted("calculator", TOOL_IDS.calc, 150),
    toolStarted("query_sql", TOOL_IDS.sql2, 20),
    toolFinished("calculator", TOOL_IDS.calc, 200),
    toolFinished("query_sql", TOOL_IDS.sql2, 300),
    llm(3, "tool_use", ["send_report"], 1200),
    {
      type: "run.awaiting_approval",
      delay: 200,
      data: { pending: [PENDING_CALL] },
    },
  ];
}

/** Phase 2: after the reviewer decides. */
export function phaseTwo(decision: Decision): ScriptedEvent[] {
  const verdict = decision.approved ? "approved" : "rejected";
  const events: ScriptedEvent[] = [
    {
      type: "approval.decided",
      delay: 0,
      data: {
        tool_use_ids: [TOOL_IDS.report],
        decision: verdict,
        reason: decision.reason ?? null,
        by: "demo-reviewer",
      },
    },
    { type: "run.running", delay: 400, data: { step: 3, worker: "demo-worker-2" } },
  ];
  if (decision.approved) {
    events.push(toolStarted("send_report", TOOL_IDS.report, 150));
    events.push(toolFinished("send_report", TOOL_IDS.report, 350));
  } else {
    // Rejected calls are not executed: the backend records an is_error result directly.
    events.push(toolFinished("send_report", TOOL_IDS.report, 150, true));
  }
  events.push(llm(4, "end_turn", [], 900));
  events.push({
    type: "run.succeeded",
    delay: 200,
    data: {
      result: decision.approved ? APPROVED_RESULT : REJECTED_RESULT,
      error: null,
      steps: 4,
      tokens: 4 * 1200,
      cost_usd: Number((4 * COST_PER_STEP).toFixed(6)),
    },
  });
  return events;
}

/**
 * SSE stream for GET /runs/{id}/events. Replays from `lastEventId` (event ids are
 * 1-based sequence numbers). Without a decision the stream ends at the approval
 * pause; the client reconnects with Last-Event-ID after deciding. (The live backend
 * keeps the connection open with keep-alives instead; the client handles both.)
 */
export async function* mockAgentEvents(
  runId: string,
  task: string,
  decision: Decision | null,
  lastEventId: string | undefined,
  { scale, signal }: { scale: number; signal?: AbortSignal },
): AsyncGenerator<string> {
  const parsed = parseDemoRunId(runId);
  if (!parsed) return;
  const script = [
    ...phaseOne(parsed.scenario, task),
    ...(parsed.scenario === "sales" && decision ? phaseTwo(decision) : []),
  ];
  const after = Number(lastEventId ?? "0") || 0;
  yield "retry: 3000\n\n";
  let ts = parsed.createdAt / 1000;
  for (let i = 0; i < script.length; i++) {
    const seq = i + 1;
    const s = script[i];
    ts += s.delay / 1000;
    if (seq <= after) continue;
    await sleep(s.delay, scale, signal);
    if (signal?.aborted) return;
    const event: RunEvent = { id: String(seq), run_id: runId, type: s.type, data: s.data, ts };
    yield formatSse(event.type, JSON.stringify(event), event.id);
  }
}

// ------------------------------------------------------------ summary/trace

export function demoSummary(runId: string, task: string, decision: Decision | null): RunSummary | null {
  const parsed = parseDemoRunId(runId);
  if (!parsed) return null;
  const created = parsed.createdAt / 1000;
  let status: RunStatus;
  let step: number;
  let result: string | null = null;
  let pending: ToolCall[] = [];
  if (parsed.scenario === "other") {
    status = "succeeded";
    step = 1;
    result = OTHER_RESULT;
  } else if (!decision) {
    status = "awaiting_approval";
    step = 3;
    pending = [PENDING_CALL];
  } else {
    status = "succeeded";
    step = 4;
    result = decision.approved ? APPROVED_RESULT : REJECTED_RESULT;
  }
  return {
    id: runId,
    tenant_id: TENANT,
    task,
    status,
    model: DEMO_AGENT_MODEL,
    step,
    budgets: { max_steps: 12, max_total_tokens: 200_000, timeout_seconds: 300 },
    usage: {
      input_tokens: step * TOKENS_PER_STEP.input_tokens,
      output_tokens: step * TOKENS_PER_STEP.output_tokens,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
    cost_usd: Number((step * COST_PER_STEP).toFixed(6)),
    pending_approvals: pending,
    result,
    error: null,
    metadata: { source: "ai-portfolio-demo" },
    created_at: created,
    updated_at: decision ? decision.decidedAt / 1000 : created,
  };
}

/** The summary the backend returns right after a decision (status re-queued). */
export function demoSummaryAfterDecision(runId: string, task: string, decision: Decision): RunSummary | null {
  const base = demoSummary(runId, task, null);
  if (!base) return null;
  return { ...base, status: "queued", pending_approvals: [], updated_at: decision.decidedAt / 1000 };
}

export function demoTrace(runId: string, decision: Decision | null): TraceEntry[] | null {
  const parsed = parseDemoRunId(runId);
  if (!parsed) return null;
  let t = parsed.createdAt / 1000 + 0.4;
  const llmEntry = (step: number, stop: string, preview: string | null, ms: number): TraceEntry => {
    const e: TraceEntry = {
      step,
      kind: "llm",
      name: DEMO_AGENT_MODEL,
      started_at: t,
      duration_ms: ms,
      stop_reason: stop,
      usage: { ...TOKENS_PER_STEP, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      cost_usd: COST_PER_STEP,
      is_error: false,
      idempotent_replay: false,
      suspicious: false,
      output_preview: preview,
    };
    t += ms / 1000;
    return e;
  };
  const toolEntry = (
    step: number,
    name: string,
    id: string,
    args: Record<string, unknown>,
    preview: string,
    ms: number,
    extra: Partial<TraceEntry> = {},
  ): TraceEntry => {
    const e: TraceEntry = {
      step,
      kind: "tool",
      name,
      started_at: t,
      duration_ms: ms,
      cost_usd: 0,
      tool_use_id: id,
      args,
      is_error: false,
      idempotent_replay: false,
      suspicious: false,
      output_preview: preview,
      ...extra,
    };
    t += ms / 1000;
    return e;
  };

  if (parsed.scenario === "other") return [llmEntry(1, "end_turn", OTHER_RESULT, 900)];

  const regionJson = JSON.stringify({
    columns: ["region", "revenue"],
    rows: REGION_ROWS,
    row_count: 4,
    truncated: false,
  });
  const entries: TraceEntry[] = [
    llmEntry(1, "tool_use", "I'll pull revenue by region from the sales database.", 1100),
    toolEntry(1, "query_sql", TOOL_IDS.sql1, { query: REVENUE_SQL }, regionJson, 42),
    llmEntry(2, "tool_use", "Now the total and the top category, in parallel.", 1000),
    toolEntry(
      2,
      "calculator",
      TOOL_IDS.calc,
      { expression: CALC_EXPR },
      `${CALC_EXPR} = ${TOTAL.toFixed(1)}`,
      3,
    ),
    toolEntry(
      2,
      "query_sql",
      TOOL_IDS.sql2,
      { query: CATEGORY_SQL },
      JSON.stringify({
        columns: ["category", "revenue"],
        rows: [["Services", 346500.0]],
        row_count: 1,
        truncated: false,
      }),
      38,
    ),
    llmEntry(3, "tool_use", "Drafted the report; sending it for approval.", 1200),
  ];
  if (decision) {
    entries.push(
      toolEntry(
        3,
        "send_report",
        TOOL_IDS.report,
        { title: REPORT_TITLE, body: REPORT_BODY },
        decision.approved
          ? `Report published (scripted): ${REPORT_TITLE}`
          : `Rejected by human reviewer (demo-reviewer). Reason: ${decision.reason ?? "none given"}. The action was NOT performed.`,
        decision.approved ? 12 : 0,
        { approval: decision.approved ? "approved" : "rejected", is_error: !decision.approved },
      ),
    );
    entries.push(llmEntry(4, "end_turn", decision.approved ? APPROVED_RESULT : REJECTED_RESULT, 900));
  }
  return entries;
}
