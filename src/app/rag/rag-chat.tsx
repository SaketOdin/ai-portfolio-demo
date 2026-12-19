"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { BackendNotice } from "@/components/mode-badge";
import { RichText } from "@/components/rich-text";
import { Alert, Button, Card, Pill, Spinner } from "@/components/ui";
import { errorMessage, fetchSse, isAbortError } from "@/lib/client/api";
import { RAG_SAMPLE_QUESTIONS } from "@/lib/samples";
import { safeJson } from "@/lib/sse";
import type { RagCitation, RagDone } from "@/lib/types";

/** Event-handler clock (kept outside render; see react-hooks/purity). */
const now = () => performance.now();

type Status = "retrieving" | "streaming" | "done" | "stopped" | "error";

interface Turn {
  id: string;
  question: string;
  answer: string;
  citations: RagCitation[];
  status: Status;
  error?: string;
  model?: string;
  ttftMs?: number;
  totalMs?: number;
}

export function RagChat() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const seqRef = useRef(0);
  const inputId = useId();
  const busy = turns.some((t) => t.status === "retrieving" || t.status === "streaming");

  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [turns.length]);

  const update = (id: string, patch: (t: Turn) => Partial<Turn>) =>
    setTurns((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch(t) } : t)));

  async function ask(question: string) {
    const q = question.trim();
    if (q.length < 3 || busy) return;
    seqRef.current += 1;
    const id = `t${seqRef.current}`;
    const controller = new AbortController();
    abortRef.current = controller;
    setInput("");
    setAnnouncement("");
    setTurns((prev) => [...prev, { id, question: q, answer: "", citations: [], status: "retrieving" }]);
    const started = now();
    let firstToken: number | undefined;
    let streamError: string | undefined;
    let answer = "";
    try {
      await fetchSse(
        "/api/rag/query",
        {
          method: "POST",
          body: JSON.stringify({ question: q }),
          headers: { "content-type": "application/json" },
          signal: controller.signal,
        },
        (evt) => {
          if (evt.event === "citations") {
            const citations = safeJson<RagCitation[]>(evt.data) ?? [];
            update(id, () => ({ citations, status: "streaming" }));
          } else if (evt.event === "token") {
            const token = safeJson<string>(evt.data);
            if (typeof token !== "string") return;
            if (firstToken === undefined) firstToken = now() - started;
            answer += token;
            update(id, (t) => ({ answer: t.answer + token, status: "streaming", ttftMs: firstToken }));
          } else if (evt.event === "done") {
            const done = safeJson<RagDone>(evt.data);
            update(id, () => ({ model: done?.model }));
          } else if (evt.event === "error") {
            const body = safeJson<{ error?: { message?: string } }>(evt.data);
            streamError = body?.error?.message ?? "The stream ended with an error.";
          }
        },
      );
      const totalMs = now() - started;
      if (streamError) {
        update(id, () => ({ status: "error", error: streamError, totalMs }));
        setAnnouncement(`Error: ${streamError}`);
      } else {
        update(id, () => ({ status: "done", totalMs }));
        setAnnouncement(`Answer ready. ${answer}`);
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) {
        update(id, () => ({ status: "stopped", totalMs: now() - started }));
        setAnnouncement("Stopped.");
      } else {
        const msg = errorMessage(err);
        update(id, () => ({ status: "error", error: msg }));
        setAnnouncement(`Error: ${msg}`);
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void ask(input);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void ask(input);
    }
  }

  return (
    <div className="grid gap-4">
      <BackendNotice
        backend="rag"
        liveText="Connected to the live RAG backend."
        demoText="Demo mode: answers are scripted over the backend's sample handbook and runbook. No model is called."
      />
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>

      <section aria-label="Conversation" aria-busy={busy} className="space-y-4">
        {turns.length === 0 ? (
          <Card className="p-6">
            <h2 className="font-medium">Ask the knowledge base</h2>
            <p className="mt-1 text-sm text-muted">
              Questions are answered only from indexed documents, with numbered citations. Try one of these:
            </p>
            <ul className="mt-4 flex flex-wrap gap-2">
              {RAG_SAMPLE_QUESTIONS.map((q) => (
                <li key={q}>
                  <Button variant="secondary" onClick={() => void ask(q)} className="h-auto py-1.5 text-left">
                    {q}
                  </Button>
                </li>
              ))}
            </ul>
          </Card>
        ) : (
          turns.map((t) => <TurnView key={t.id} turn={t} />)
        )}
        <div ref={endRef} />
      </section>

      <form onSubmit={onSubmit} className="sticky bottom-0 bg-bg pt-2 pb-4">
        <label htmlFor={inputId} className="sr-only">
          Your question
        </label>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <textarea
            id={inputId}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            rows={2}
            maxLength={4000}
            placeholder="Ask about leave, expenses, incidents… (Enter to send, Shift+Enter for a new line)"
            className="min-h-[3.5rem] w-full resize-y rounded-md border border-border bg-card px-3 py-2 text-sm placeholder:text-muted"
          />
          <div className="flex gap-2">
            {busy ? (
              <Button variant="secondary" onClick={() => abortRef.current?.abort()}>
                Stop
              </Button>
            ) : (
              <Button type="submit" disabled={input.trim().length < 3}>
                Ask
              </Button>
            )}
            <Button variant="ghost" onClick={() => setTurns([])} disabled={busy || turns.length === 0}>
              Clear
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}

function TurnView({ turn }: { turn: Turn }) {
  const prefix = `cite-${turn.id}`;
  return (
    <article className="space-y-3" data-testid="rag-turn">
      <div className="ml-auto w-fit max-w-[85%] rounded-lg bg-accent-soft px-4 py-2 text-sm">
        <span className="sr-only">You asked: </span>
        {turn.question}
      </div>
      <Card className="p-4">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted">
          <span className="font-medium text-fg">Answer</span>
          {turn.status === "retrieving" ? (
            <span className="inline-flex items-center gap-1">
              <Spinner label="Retrieving documents" /> Retrieving…
            </span>
          ) : null}
          {turn.status === "streaming" ? <Pill tone="accent">streaming</Pill> : null}
          {turn.status === "stopped" ? <Pill tone="warn">stopped</Pill> : null}
          {turn.ttftMs !== undefined ? <span>first token {Math.round(turn.ttftMs)} ms</span> : null}
          {turn.totalMs !== undefined && turn.status === "done" ? (
            <span>· total {Math.round(turn.totalMs)} ms</span>
          ) : null}
          {turn.model ? <span>· model {turn.model}</span> : null}
        </div>
        {turn.status === "error" ? (
          <Alert title="Could not get an answer">{turn.error}</Alert>
        ) : (
          <div data-testid="rag-answer" className={turn.status === "streaming" ? "stream-caret" : undefined}>
            {turn.answer ? (
              <RichText text={turn.answer} citePrefix={prefix} maxCitation={turn.citations.length} />
            ) : turn.status === "retrieving" ? (
              <div className="space-y-2" aria-hidden="true">
                <div className="h-3 w-3/4 animate-pulse rounded bg-bg-subtle" />
                <div className="h-3 w-1/2 animate-pulse rounded bg-bg-subtle" />
              </div>
            ) : null}
          </div>
        )}
        {turn.citations.length > 0 ? (
          <div className="mt-4 border-t border-border pt-3">
            <h3 className="mb-2 text-xs font-medium tracking-wide text-muted uppercase">Sources</h3>
            <ol className="grid gap-2 sm:grid-cols-2" data-testid="rag-citations">
              {turn.citations.map((c) => (
                <li
                  key={c.chunk_id}
                  id={`${prefix}-${c.index}`}
                  className="scroll-mt-24 rounded-md border border-border bg-bg-subtle p-3 text-sm target:ring-2 target:ring-ring"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">
                      [{c.index}] <span className="font-mono text-xs">{c.filename}</span>
                    </span>
                    <span className="font-mono text-xs text-muted" title="Reciprocal Rank Fusion score">
                      RRF {c.score.toFixed(4)}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-3 text-muted">{c.snippet}</p>
                </li>
              ))}
            </ol>
          </div>
        ) : null}
      </Card>
    </article>
  );
}
