"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { BackendNotice } from "@/components/mode-badge";
import { RichText } from "@/components/rich-text";
import { Alert, Button, Card, Pill, Spinner, Stat } from "@/components/ui";
import { ApiError, apiJson, errorMessage, fetchSse, isAbortError } from "@/lib/client/api";
import { DEFAULT_AGENT_TASK } from "@/lib/samples";
import { safeJson } from "@/lib/sse";
import {
  TERMINAL_EVENTS,
  type RunEvent,
  type RunStatus,
  type RunSummary,
  type ToolCall,
  type TraceEntry,
} from "@/lib/types";

type Phase = "idle" | "starting" | "running" | "awaiting" | "deciding" | "done" | "error";

const MAX_RECONNECTS = 5;

const STATUS_TONE: Record<RunStatus, "neutral" | "accent" | "warn" | "ok" | "danger"> = {
  queued: "neutral",
  running: "accent",
  awaiting_approval: "warn",
  succeeded: "ok",
  failed: "danger",
  cancelled: "neutral",
};

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });
}

export function AgentRuns() {
  const [task, setTask] = useState<string>(DEFAULT_AGENT_TASK);
  const [phase, setPhase] = useState<Phase>("idle");
  const [run, setRun] = useState<RunSummary | null>(null);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [pending, setPending] = useState<ToolCall[]>([]);
  const [trace, setTrace] = useState<TraceEntry[] | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [connection, setConnection] = useState<"connected" | "reconnecting" | "closed">("closed");

  const abortRef = useRef<AbortController | null>(null);
  const lastEventIdRef = useRef<string | undefined>(undefined);
  const decisionWaiter = useRef<(() => void) | null>(null);
  const decidedRef = useRef(false);
  const approvalHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const taskId = useId();
  const reasonId = useId();

  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => {
    if (pending.length > 0) approvalHeadingRef.current?.focus();
  }, [pending.length]);

  function reset() {
    abortRef.current?.abort();
    abortRef.current = null;
    lastEventIdRef.current = undefined;
    decisionWaiter.current = null;
    decidedRef.current = false;
    setRun(null);
    setEvents([]);
    setPending([]);
    setTrace(null);
    setReason("");
    setError(null);
    setConnection("closed");
    setPhase("idle");
  }

  async function start(e: FormEvent) {
    e.preventDefault();
    if (task.trim().length < 3) return;
    reset();
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase("starting");
    try {
      const { data } = await apiJson<RunSummary>("/api/agent/runs", {
        method: "POST",
        body: JSON.stringify({ task }),
        // Safe to retry: the backend returns the same run for the same key.
        headers: { "Idempotency-Key": crypto.randomUUID() },
        signal: controller.signal,
      });
      setRun(data);
      setPhase("running");
      await follow(data.id, controller.signal);
    } catch (err) {
      if (!isAbortError(err)) {
        setError(errorMessage(err));
        setPhase("error");
      }
    }
  }

  function onEvent(evt: RunEvent) {
    setEvents((prev) => (prev.some((p) => p.id === evt.id && evt.id !== "") ? prev : [...prev, evt]));
    switch (evt.type) {
      case "run.running":
        setPhase((p) => (p === "deciding" ? p : "running"));
        setRun((r) => (r ? { ...r, status: "running" } : r));
        break;
      case "run.awaiting_approval": {
        const calls = (evt.data.pending as ToolCall[] | undefined) ?? [];
        decidedRef.current = false;
        setPending(calls);
        setPhase("awaiting");
        setRun((r) => (r ? { ...r, status: "awaiting_approval" } : r));
        break;
      }
      case "approval.decided":
        setPending([]);
        break;
      case "llm.response": {
        // Live running totals; the authoritative summary is fetched when the run ends.
        const tokens = Number(evt.data.tokens ?? 0);
        const cost = Number(evt.data.cost_usd ?? 0);
        setRun((r) =>
          r
            ? {
                ...r,
                step: Number(evt.data.step ?? r.step),
                cost_usd: r.cost_usd + cost,
                usage: { ...r.usage, input_tokens: r.usage.input_tokens + tokens },
              }
            : r,
        );
        break;
      }
      default:
        if (TERMINAL_EVENTS.has(evt.type)) {
          const status = evt.type.slice(4) as RunStatus;
          setRun((r) => (r ? { ...r, status } : r));
        }
    }
  }

  /**
   * Follow the run's event stream until a terminal event. Handles both server
   * behaviours: the live backend keeps the stream open while awaiting approval;
   * the demo closes it, and we reconnect with Last-Event-ID after the decision.
   * Unexpected disconnects are retried with backoff.
   */
  async function follow(runId: string, signal: AbortSignal) {
    let failures = 0;
    let retryMs = 3000;
    while (!signal.aborted) {
      let terminal = false;
      let awaiting = false;
      try {
        setConnection("connected");
        const headers: Record<string, string> = {};
        if (lastEventIdRef.current) headers["Last-Event-ID"] = lastEventIdRef.current;
        await fetchSse(
          `/api/agent/runs/${encodeURIComponent(runId)}/events`,
          { method: "GET", headers, signal },
          (sse) => {
            if (sse.retry !== undefined) retryMs = sse.retry;
            if (sse.event === "error") {
              const body = safeJson<{ error?: { message?: string } }>(sse.data);
              throw new ApiError(body?.error?.message ?? "Stream error", 502, "stream_error");
            }
            const evt = safeJson<RunEvent>(sse.data);
            if (!evt) return;
            if (sse.id) lastEventIdRef.current = sse.id;
            failures = 0;
            if (evt.type === "run.awaiting_approval") awaiting = true;
            if (evt.type === "approval.decided") awaiting = false;
            if (TERMINAL_EVENTS.has(evt.type)) terminal = true;
            onEvent(evt);
          },
        );
      } catch (err) {
        if (isAbortError(err) || signal.aborted) return;
        if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 429) {
          setError(err.message);
          setPhase("error");
          setConnection("closed");
          return;
        }
        failures += 1;
        if (failures > MAX_RECONNECTS) {
          setError(`Lost connection to the event stream: ${errorMessage(err)}`);
          setPhase("error");
          setConnection("closed");
          return;
        }
        setConnection("reconnecting");
        await sleep(Math.min(retryMs * 2 ** (failures - 1), 15_000), signal);
        continue;
      }

      if (terminal) {
        setConnection("closed");
        await finish(runId, signal);
        return;
      }
      if (awaiting && !decidedRef.current) {
        // Stream closed while paused: wait for the reviewer, then resume.
        setConnection("closed");
        await new Promise<void>((resolve) => {
          decisionWaiter.current = resolve;
          signal.addEventListener("abort", () => resolve(), { once: true });
        });
        decisionWaiter.current = null;
        continue;
      }
      // Ended without a terminal event (proxy timeout, deploy): reconnect.
      failures += 1;
      if (failures > MAX_RECONNECTS) {
        setError("The event stream kept closing before the run finished.");
        setPhase("error");
        return;
      }
      setConnection("reconnecting");
      await sleep(Math.min(retryMs, 15_000), signal);
    }
  }

  async function finish(runId: string, signal: AbortSignal) {
    try {
      const [summary, tr] = await Promise.all([
        apiJson<RunSummary>(`/api/agent/runs/${encodeURIComponent(runId)}`, { signal }),
        apiJson<TraceEntry[]>(`/api/agent/runs/${encodeURIComponent(runId)}/trace`, { signal }),
      ]);
      setRun(summary.data);
      setTrace(tr.data);
    } catch (err) {
      if (!isAbortError(err)) setError(`Run finished, but loading the trace failed: ${errorMessage(err)}`);
    }
    setPhase("done");
  }

  async function decide(approved: boolean) {
    if (!run) return;
    setPhase("deciding");
    setError(null);
    try {
      const { data } = await apiJson<RunSummary>(`/api/agent/runs/${encodeURIComponent(run.id)}/approvals`, {
        method: "POST",
        body: JSON.stringify({ approved, ...(reason.trim() ? { reason: reason.trim() } : {}) }),
      });
      decidedRef.current = true;
      setRun(data);
      setPending([]);
      setPhase("running");
      decisionWaiter.current?.();
    } catch (err) {
      setError(errorMessage(err));
      setPhase("awaiting");
    }
  }

  const busy = phase === "starting" || phase === "running" || phase === "awaiting" || phase === "deciding";
  const t0 = events[0]?.ts;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div className="space-y-4">
        <BackendNotice
          backend="agent"
          liveText="Connected to the live agent platform."
          demoText="Demo mode: replays the backend's offline 'regional sales report' scenario with figures from its seed database. No model is called."
        />
        <Card className="p-4">
          <form onSubmit={start} className="space-y-3">
            <label htmlFor={taskId} className="text-sm font-medium">
              Task
            </label>
            <textarea
              id={taskId}
              value={task}
              onChange={(e) => setTask(e.target.value)}
              rows={3}
              maxLength={8000}
              disabled={busy}
              className="w-full resize-y rounded-md border border-border bg-card px-3 py-2 text-sm disabled:opacity-70"
            />
            <div className="flex gap-2">
              <Button type="submit" disabled={busy || task.trim().length < 3}>
                {phase === "starting" ? <Spinner label="Starting run" /> : null}
                Start run
              </Button>
              {phase !== "idle" ? (
                <Button variant="secondary" onClick={reset}>
                  {busy ? "Stop watching" : "New run"}
                </Button>
              ) : null}
            </div>
          </form>
        </Card>

        {run ? (
          <Card className="p-4">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h2 className="font-medium">Run</h2>
              <Pill tone={STATUS_TONE[run.status]}>
                <span data-testid="run-status">{run.status}</span>
              </Pill>
              {connection === "reconnecting" ? <Pill tone="warn">reconnecting…</Pill> : null}
              {connection === "connected" && busy ? <Pill tone="accent">live stream</Pill> : null}
            </div>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Stat label="Run id" value={run.id} />
              <Stat label="Model" value={run.model} />
              <Stat label="Steps" value={run.step} />
              <Stat label="Tokens" value={run.usage.input_tokens + run.usage.output_tokens} />
              <Stat label="Cost (est.)" value={`$${run.cost_usd.toFixed(4)}`} />
              <Stat label="Tenant" value={run.tenant_id} />
            </dl>
            {run.result ? (
              <div className="mt-3 rounded-md bg-bg-subtle p-3 text-sm" data-testid="run-result">
                <span className="font-medium">Result: </span>
                {run.result}
              </div>
            ) : null}
            {run.error ? (
              <div className="mt-3">
                <Alert title="Run failed">{run.error}</Alert>
              </div>
            ) : null}
          </Card>
        ) : null}

        {error ? <Alert title="Something went wrong">{error}</Alert> : null}

        {pending.length > 0 ? (
          <Card className="border-warn/50 p-4">
            <h2 ref={approvalHeadingRef} tabIndex={-1} className="font-medium focus:outline-none">
              Approval required
            </h2>
            <p className="mt-1 text-sm text-muted">
              The agent wants to run a side-effecting tool. Nothing happens until a human approves; a
              rejection is sent back to the model as an error result so it can adapt.
            </p>
            {pending.map((call) => (
              <div
                key={call.tool_use_id}
                className="mt-3 rounded-md border border-border p-3"
                data-testid="approval-card"
              >
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-mono font-medium">{call.name}</span>
                  <span className="font-mono text-xs text-muted">{call.tool_use_id}</span>
                </div>
                {typeof call.input.title === "string" ? (
                  <p className="mt-2 text-sm font-medium">{call.input.title}</p>
                ) : null}
                {typeof call.input.body === "string" ? (
                  <div className="mt-2 max-h-72 overflow-auto rounded bg-bg-subtle p-3 text-sm">
                    <RichText text={call.input.body} />
                  </div>
                ) : null}
                <details className="mt-2 text-xs">
                  <summary className="cursor-pointer text-muted">Raw tool input (JSON)</summary>
                  <pre className="mt-1 overflow-auto rounded bg-bg-subtle p-2 font-mono">
                    {JSON.stringify(call.input, null, 2)}
                  </pre>
                </details>
              </div>
            ))}
            <label htmlFor={reasonId} className="mt-3 block text-sm font-medium">
              Reason{" "}
              <span className="font-normal text-muted">(optional, sent to the model on rejection)</span>
            </label>
            <input
              id={reasonId}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={2000}
              className="mt-1 h-9 w-full rounded-md border border-border bg-card px-3 text-sm"
            />
            <div className="mt-3 flex gap-2">
              <Button onClick={() => void decide(true)} disabled={phase === "deciding"}>
                Approve
              </Button>
              <Button variant="danger" onClick={() => void decide(false)} disabled={phase === "deciding"}>
                Reject
              </Button>
              {phase === "deciding" ? <Spinner label="Submitting decision" /> : null}
            </div>
          </Card>
        ) : null}
      </div>

      <div className="space-y-4">
        <Card className="p-4">
          <h2 className="mb-3 font-medium">Event stream</h2>
          {events.length === 0 ? (
            <p className="text-sm text-muted">
              {phase === "starting" || phase === "running"
                ? "Waiting for the first event…"
                : "Start a run to watch its events arrive over SSE."}
            </p>
          ) : (
            <ol className="space-y-2" aria-label="Run events" data-testid="run-events">
              {events.map((evt) => (
                <EventRow key={`${evt.id}-${evt.type}`} evt={evt} t0={t0} />
              ))}
            </ol>
          )}
          <p className="sr-only" aria-live="polite">
            {events.length > 0 ? describe(events[events.length - 1]).title : ""}
          </p>
        </Card>
        {trace ? <TraceTable trace={trace} /> : null}
      </div>
    </div>
  );
}

function describe(evt: RunEvent): {
  title: string;
  detail?: string;
  tone: "neutral" | "accent" | "warn" | "ok" | "danger";
} {
  const d = evt.data;
  switch (evt.type) {
    case "run.queued":
      return { title: "Run queued", tone: "neutral" };
    case "run.running":
      return {
        title: `Worker ${String(d.worker ?? "")} picked up the run`,
        detail: `resuming at step ${String(d.step ?? 0)}`,
        tone: "accent",
      };
    case "llm.response": {
      const tools = Array.isArray(d.tool_calls) ? (d.tool_calls as string[]) : [];
      return {
        title: `LLM step ${String(d.step)}: ${String(d.stop_reason)}`,
        detail: `${tools.length ? `tools: ${tools.join(", ")} · ` : ""}${String(d.tokens)} tokens · $${Number(d.cost_usd ?? 0).toFixed(4)}`,
        tone: "neutral",
      };
    }
    case "tool.started":
      return { title: `Tool ${String(d.tool)} started`, detail: String(d.tool_use_id), tone: "neutral" };
    case "tool.finished":
      return {
        title: `Tool ${String(d.tool)} ${d.is_error ? "returned an error" : "finished"}`,
        detail:
          [d.idempotent_replay ? "idempotent replay" : "", d.suspicious ? "flagged as suspicious" : ""]
            .filter(Boolean)
            .join(" · ") || undefined,
        tone: d.is_error ? "danger" : "ok",
      };
    case "run.awaiting_approval":
      return { title: "Paused: awaiting human approval", tone: "warn" };
    case "approval.decided":
      return {
        title: `Reviewer ${String(d.decision)} the call`,
        detail: `by ${String(d.by)}${d.reason ? ` · "${String(d.reason)}"` : ""}`,
        tone: d.decision === "approved" ? "ok" : "danger",
      };
    case "run.succeeded":
      return {
        title: "Run succeeded",
        detail: `${String(d.steps)} steps · ${String(d.tokens)} tokens`,
        tone: "ok",
      };
    case "run.failed":
      return { title: "Run failed", detail: String(d.error ?? ""), tone: "danger" };
    case "run.cancelled":
      return { title: "Run cancelled", tone: "neutral" };
    default:
      return { title: evt.type, tone: "neutral" };
  }
}

const DOT: Record<string, string> = {
  neutral: "bg-muted",
  accent: "bg-accent",
  warn: "bg-warn",
  ok: "bg-ok",
  danger: "bg-danger",
};

function EventRow({ evt, t0 }: { evt: RunEvent; t0: number | undefined }) {
  const info = describe(evt);
  const offset = t0 !== undefined ? `+${(evt.ts - t0).toFixed(1)}s` : "";
  return (
    <li className="flex gap-3 text-sm">
      <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT[info.tone]}`} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium">{info.title}</span>
          <span className="font-mono text-xs text-muted">{evt.type}</span>
        </div>
        {info.detail ? <p className="truncate text-xs text-muted">{info.detail}</p> : null}
      </div>
      <span className="shrink-0 font-mono text-xs text-muted">{offset}</span>
    </li>
  );
}

function TraceTable({ trace }: { trace: TraceEntry[] }) {
  return (
    <Card className="overflow-x-auto p-4">
      <h2 className="mb-2 font-medium">Trace</h2>
      <table className="min-w-full text-sm" data-testid="run-trace">
        <caption className="sr-only">Per-step trace: LLM calls and tool executions</caption>
        <thead className="text-left text-xs text-muted">
          <tr>
            <th scope="col" className="py-1 pr-3 font-medium">
              Step
            </th>
            <th scope="col" className="py-1 pr-3 font-medium">
              Kind
            </th>
            <th scope="col" className="py-1 pr-3 font-medium">
              Name
            </th>
            <th scope="col" className="py-1 pr-3 font-medium">
              Duration
            </th>
            <th scope="col" className="py-1 pr-3 font-medium">
              Cost
            </th>
            <th scope="col" className="py-1 font-medium">
              Notes
            </th>
          </tr>
        </thead>
        <tbody>
          {trace.map((t, i) => (
            <tr key={i} className="border-t border-border align-top">
              <td className="py-1.5 pr-3 font-mono">{t.step}</td>
              <td className="py-1.5 pr-3">{t.kind}</td>
              <td className="py-1.5 pr-3 font-mono">{t.name}</td>
              <td className="py-1.5 pr-3 font-mono">{t.duration_ms.toFixed(0)} ms</td>
              <td className="py-1.5 pr-3 font-mono">${t.cost_usd.toFixed(4)}</td>
              <td className="py-1.5 text-xs text-muted">
                {t.approval ? (
                  <Pill tone={t.approval === "approved" ? "ok" : "danger"} className="mr-1">
                    {t.approval}
                  </Pill>
                ) : null}
                {t.stop_reason ? <span className="mr-1">stop: {t.stop_reason}</span> : null}
                {t.output_preview ? <span className="line-clamp-2 break-all">{t.output_preview}</span> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
