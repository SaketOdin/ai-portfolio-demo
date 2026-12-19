"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { BackendNotice } from "@/components/mode-badge";
import { RichText } from "@/components/rich-text";
import { Alert, Button, Card, Pill, Spinner, Stat } from "@/components/ui";
import { apiJson, errorMessage, fetchSse, isAbortError } from "@/lib/client/api";
import { useStatus } from "@/lib/client/use-status";
import { GATEWAY_SAMPLE_PROMPTS } from "@/lib/samples";
import { GATEWAY_ALIASES } from "@/lib/schemas";
import { safeJson } from "@/lib/sse";
import type { GatewayEnvelope, GatewayInfo, GatewayModel, GatewayUsage } from "@/lib/types";

type Alias = (typeof GATEWAY_ALIASES)[number];

interface Result {
  text: string;
  model?: string;
  gateway?: GatewayInfo;
  usage?: GatewayUsage;
  stopReason?: string | null;
  upstreamStatus: number;
  upstreamHeaders: Record<string, string>;
  bffHeaders: Record<string, string>;
  roundTripMs: number;
  streamed: boolean;
  error?: { type: string; message: string };
}

interface HistoryRow {
  n: number;
  alias: string;
  provider: string;
  cache: string;
  latency: number;
  cost: number;
  status: number;
  streamed: boolean;
}

const BFF_HEADERS = ["x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-reset", "retry-after"];

function pick(h: Headers, names: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const n of names) {
    const v = h.get(n);
    if (v !== null) out[n] = v;
  }
  return out;
}

const usd = (n: number) => (n === 0 ? "$0" : `$${n.toFixed(n < 0.01 ? 6 : 4)}`);

export function GatewayPlayground() {
  const status = useStatus();
  const live = status.kind === "ready" && status.status.backends.gateway === "live";
  const [models, setModels] = useState<GatewayModel[]>([]);
  const [alias, setAlias] = useState<Alias>("fast");
  const [prompt, setPrompt] = useState<string>(GATEWAY_SAMPLE_PROMPTS[0]);
  const [maxTokens, setMaxTokens] = useState(512);
  const [stream, setStream] = useState(false);
  const [bypassCache, setBypassCache] = useState(false);
  const [simulateOutage, setSimulateOutage] = useState(false);
  const [loading, setLoading] = useState(false);
  const [streamText, setStreamText] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const counter = useRef(0);
  const ids = { alias: useId(), prompt: useId(), max: useId() };

  useEffect(() => {
    const c = new AbortController();
    apiJson<{ data: GatewayModel[] }>("/api/gateway/models", { signal: c.signal })
      .then(({ data }) => setModels(data.data))
      .catch(() => undefined);
    return () => c.abort();
  }, []);
  useEffect(() => () => abortRef.current?.abort(), []);

  const chain = models.find((m) => m.alias === alias)?.targets ?? [];

  function record(r: Result) {
    counter.current += 1;
    const row: HistoryRow = {
      n: counter.current,
      alias,
      provider: r.gateway?.provider ?? "—",
      cache: r.gateway?.cache ?? "—",
      latency: r.gateway?.latency_ms ?? r.roundTripMs,
      cost: r.gateway?.cost_usd ?? 0,
      status: r.upstreamStatus,
      streamed: r.streamed,
    };
    setHistory((h) => [row, ...h].slice(0, 8));
  }

  async function send(e?: FormEvent) {
    e?.preventDefault();
    if (loading || !prompt.trim()) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    setResult(null);
    setStreamText("");
    const body = JSON.stringify({
      model: alias,
      prompt,
      max_tokens: maxTokens,
      stream,
      bypassCache,
      simulateOutage: !live && simulateOutage,
    });
    const started = performance.now();
    try {
      if (!stream) {
        const { data, headers } = await apiJson<GatewayEnvelope>("/api/gateway/messages", {
          method: "POST",
          body,
          signal: controller.signal,
        });
        const r: Result = {
          text: data.message?.content.map((b) => b.text).join("") ?? "",
          model: data.message?.model,
          gateway: data.message?.gateway,
          usage: data.message?.usage,
          stopReason: data.message?.stop_reason,
          upstreamStatus: data.status,
          upstreamHeaders: data.upstreamHeaders,
          bffHeaders: pick(headers, BFF_HEADERS),
          roundTripMs: performance.now() - started,
          streamed: false,
          error: data.error,
        };
        setResult(r);
        record(r);
      } else {
        let text = "";
        let gateway: GatewayInfo | undefined;
        let usage: GatewayUsage | undefined;
        let model: string | undefined;
        let stopReason: string | null | undefined;
        let streamErr: { type: string; message: string } | undefined;
        const { headers } = await fetchSse(
          "/api/gateway/messages",
          {
            method: "POST",
            body,
            headers: { "content-type": "application/json" },
            signal: controller.signal,
          },
          (evt) => {
            const d = safeJson<Record<string, unknown>>(evt.data);
            if (!d) return;
            if (evt.event === "message_start") {
              model = (d.message as { model?: string } | undefined)?.model;
            } else if (evt.event === "content_block_delta") {
              const delta = d.delta as { text?: string } | undefined;
              if (delta?.text) {
                text += delta.text;
                setStreamText(text);
              }
            } else if (evt.event === "message_delta") {
              gateway = d.gateway as GatewayInfo;
              usage = d.usage as GatewayUsage;
              stopReason = (d.delta as { stop_reason?: string | null } | undefined)?.stop_reason;
            } else if (evt.event === "error") {
              streamErr = (d.error as { type: string; message: string }) ?? {
                type: "error",
                message: "Stream error",
              };
            }
          },
        );
        const r: Result = {
          text,
          model: gateway?.model ?? model,
          gateway,
          usage,
          stopReason,
          upstreamStatus: 200,
          upstreamHeaders: {},
          bffHeaders: pick(headers, BFF_HEADERS),
          roundTripMs: performance.now() - started,
          streamed: true,
          error: streamErr,
        };
        setResult(r);
        record(r);
      }
    } catch (err) {
      if (!isAbortError(err)) setError(errorMessage(err));
    } finally {
      setLoading(false);
      if (abortRef.current === controller) abortRef.current = null;
    }
  }

  const g = result?.gateway;
  const cacheTone =
    g?.cache === "exact" || g?.cache === "semantic" ? "ok" : g?.cache === "bypass" ? "warn" : "neutral";

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div className="space-y-4">
        <BackendNotice
          backend="gateway"
          liveText="Connected to the live LLM gateway."
          demoText="Demo mode: routing, cache and cost are simulated with the gateway's real alias table and price list. No model is called."
        />
        <Card className="p-4">
          <form onSubmit={send} className="space-y-4">
            <div>
              <label htmlFor={ids.alias} className="text-sm font-medium">
                Model alias
              </label>
              <select
                id={ids.alias}
                value={alias}
                onChange={(e) => setAlias(e.target.value as Alias)}
                className="mt-1 h-9 w-full rounded-md border border-border bg-card px-2 text-sm"
              >
                {GATEWAY_ALIASES.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
              <p className="mt-1 min-h-[1.25rem] text-xs text-muted">
                {chain.length > 0 ? (
                  <>
                    <span className="sr-only">Provider chain: </span>
                    {chain.map((t, i) => (
                      <span key={t.provider}>
                        {i > 0 ? " → " : ""}
                        <span className={g?.provider === t.provider ? "font-semibold text-fg" : undefined}>
                          {t.provider}
                        </span>
                      </span>
                    ))}
                  </>
                ) : (
                  "\u00a0"
                )}
              </p>
            </div>
            <div>
              <label htmlFor={ids.prompt} className="text-sm font-medium">
                Prompt
              </label>
              <textarea
                id={ids.prompt}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                rows={4}
                maxLength={4000}
                className="mt-1 w-full resize-y rounded-md border border-border bg-card px-3 py-2 text-sm"
              />
              <div className="mt-1 flex flex-wrap gap-1">
                {GATEWAY_SAMPLE_PROMPTS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPrompt(p)}
                    className="rounded-full border border-border px-2 py-0.5 text-xs text-muted hover:bg-bg-subtle hover:text-fg"
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label htmlFor={ids.max} className="text-sm font-medium">
                max_tokens
              </label>
              <input
                id={ids.max}
                type="number"
                min={1}
                max={4096}
                value={maxTokens}
                onChange={(e) => setMaxTokens(Math.max(1, Math.min(4096, Number(e.target.value) || 1)))}
                className="mt-1 h-9 w-32 rounded-md border border-border bg-card px-2 text-sm"
              />
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Options</legend>
              <Check
                checked={stream}
                onChange={setStream}
                label="Stream (SSE)"
                hint="Usage and gateway info arrive on the final message_delta event."
              />
              <Check
                checked={bypassCache}
                onChange={setBypassCache}
                label="Bypass cache"
                hint="Sends Cache-Control: no-cache (skip read, still store)."
              />
              <Check
                checked={!live && simulateOutage}
                onChange={setSimulateOutage}
                disabled={live}
                label="Simulate primary provider outage"
                hint={
                  live
                    ? "Demo mode only. In live mode, use the gateway's admin fault-injection endpoint."
                    : "Scripts a failed attempt on the primary, then failover to the next provider."
                }
              />
            </fieldset>
            <div className="flex gap-2">
              <Button type="submit" disabled={loading || !prompt.trim()}>
                {loading ? <Spinner label="Sending" /> : null}
                Send
              </Button>
              {loading ? (
                <Button variant="secondary" onClick={() => abortRef.current?.abort()}>
                  Cancel
                </Button>
              ) : null}
            </div>
            <p className="text-xs text-muted">Tip: send the same prompt twice to see an exact-cache hit.</p>
          </form>
        </Card>
      </div>

      <div className="space-y-4" aria-live="polite" aria-busy={loading}>
        {error ? <Alert title="Request failed">{error}</Alert> : null}
        {!result && !loading && !error ? (
          <Card className="flex min-h-[12rem] items-center justify-center p-6 text-center text-sm text-muted">
            Send a prompt to see which provider served it, whether it hit the cache, latency, cost and
            headers.
          </Card>
        ) : null}
        {loading ? (
          <Card className="min-h-[12rem] p-4">
            <div className="mb-2 flex items-center gap-2 text-sm text-muted">
              <Spinner label="Waiting for the gateway" /> {stream ? "Streaming…" : "Waiting for the gateway…"}
            </div>
            {streamText ? (
              <div className="stream-caret text-sm">
                <RichText text={streamText} />
              </div>
            ) : null}
          </Card>
        ) : null}
        {result ? (
          <>
            <Card className="p-4">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <h2 className="font-medium">Response</h2>
                <Pill tone={result.error ? "danger" : "ok"}>HTTP {result.upstreamStatus}</Pill>
                {g ? <Pill tone={cacheTone}>cache: {g.cache}</Pill> : null}
                {g ? <Pill tone="accent">served by: {g.provider}</Pill> : null}
                {g && g.attempts > 1 ? (
                  <Pill tone="warn">failover after {g.attempts - 1} failed attempt(s)</Pill>
                ) : null}
              </div>
              {result.error ? (
                <Alert title={result.error.type}>{result.error.message}</Alert>
              ) : (
                <div className="text-sm" data-testid="gateway-response">
                  <RichText text={result.text} />
                </div>
              )}
            </Card>
            {g ? (
              <Card className="p-4">
                <h2 className="mb-3 font-medium">Routing and cost</h2>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3" data-testid="gateway-metrics">
                  <Stat label="Alias" value={g.alias} />
                  <Stat label="Provider" value={g.provider} />
                  <Stat label="Model" value={result.model ?? "—"} />
                  <Stat label="Cache" value={g.cache} />
                  <Stat label="Attempts" value={g.attempts} />
                  <Stat label="Cost" value={usd(g.cost_usd)} />
                  <Stat label="Gateway latency" value={`${g.latency_ms.toFixed(1)} ms`} />
                  <Stat
                    label="Provider latency"
                    value={
                      g.provider_latency_ms !== undefined
                        ? `${g.provider_latency_ms.toFixed(1)} ms`
                        : "n/a (stream)"
                    }
                  />
                  <Stat label="Browser round trip" value={`${Math.round(result.roundTripMs)} ms`} />
                  <Stat
                    label="Tokens in / out"
                    value={
                      result.usage ? `${result.usage.input_tokens} / ${result.usage.output_tokens}` : "—"
                    }
                  />
                  <Stat label="Stop reason" value={result.stopReason ?? "—"} />
                  <Stat label="Request id" value={g.request_id} />
                </dl>
              </Card>
            ) : null}
            <Card className="p-4">
              <h2 className="mb-1 font-medium">Headers</h2>
              <p className="mb-3 text-xs text-muted">
                The gateway reports routing in <code>x-gateway-*</code> headers (non-streaming) and sends{" "}
                <code>Retry-After</code> on 429. The <code>X-RateLimit-*</code> values come from this
                site&apos;s BFF limiter (per IP).
              </p>
              <HeaderTable
                title="Gateway"
                headers={result.upstreamHeaders}
                empty={
                  result.streamed
                    ? "Streaming responses carry this data in the final SSE event instead."
                    : "None"
                }
              />
              <HeaderTable title="BFF" headers={result.bffHeaders} empty="None" />
            </Card>
          </>
        ) : null}
        {history.length > 0 ? (
          <Card className="overflow-x-auto p-4">
            <h2 className="mb-2 font-medium">Recent requests</h2>
            <table className="min-w-full text-sm" data-testid="gateway-history">
              <caption className="sr-only">Most recent gateway requests, newest first</caption>
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th scope="col" className="py-1 pr-3 font-medium">
                    #
                  </th>
                  <th scope="col" className="py-1 pr-3 font-medium">
                    Alias
                  </th>
                  <th scope="col" className="py-1 pr-3 font-medium">
                    Provider
                  </th>
                  <th scope="col" className="py-1 pr-3 font-medium">
                    Cache
                  </th>
                  <th scope="col" className="py-1 pr-3 font-medium">
                    Latency
                  </th>
                  <th scope="col" className="py-1 pr-3 font-medium">
                    Cost
                  </th>
                  <th scope="col" className="py-1 font-medium">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody className="font-mono">
                {history.map((h) => (
                  <tr key={h.n} className="border-t border-border">
                    <td className="py-1 pr-3">{h.n}</td>
                    <td className="py-1 pr-3">
                      {h.alias}
                      {h.streamed ? " (sse)" : ""}
                    </td>
                    <td className="py-1 pr-3">{h.provider}</td>
                    <td className="py-1 pr-3">{h.cache}</td>
                    <td className="py-1 pr-3">{Math.round(h.latency)} ms</td>
                    <td className="py-1 pr-3">{usd(h.cost)}</td>
                    <td className="py-1">{h.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        ) : null}
      </div>
    </div>
  );
}

function Check({
  checked,
  onChange,
  label,
  hint,
  disabled = false,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-2">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        aria-describedby={`${id}-hint`}
        className="mt-1 h-4 w-4 accent-[var(--accent)]"
      />
      <div>
        <label htmlFor={id} className={`text-sm ${disabled ? "text-muted" : ""}`}>
          {label}
        </label>
        <p id={`${id}-hint`} className="text-xs text-muted">
          {hint}
        </p>
      </div>
    </div>
  );
}

function HeaderTable({
  title,
  headers,
  empty,
}: {
  title: string;
  headers: Record<string, string>;
  empty: string;
}) {
  const entries = Object.entries(headers);
  return (
    <div className="mb-3 last:mb-0">
      <h3 className="text-xs font-medium tracking-wide text-muted uppercase">{title}</h3>
      {entries.length === 0 ? (
        <p className="text-sm text-muted">{empty}</p>
      ) : (
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-4 font-mono text-xs">
          {entries.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted">{k}</dt>
              <dd className="break-all">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
