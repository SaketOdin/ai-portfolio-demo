# Architecture

## Goals

1. Recruiters can click through realistic flows of three backend projects **without
   any backend running and at zero cost** (demo mode).
2. The same UI works unchanged against the real services (live mode).
3. Secrets never reach the browser; a public site cannot be used to burn API budget.
4. Accessible, responsive, fast: static pages, no layout shift, dark/light themes.

## Components

```mermaid
flowchart TB
    subgraph Browser
        P1[Landing - static]
        P2[RAG chat]
        P3[Gateway playground]
        P4[Agent runs]
        C[lib/client: fetchSse + SSE parser]
    end
    subgraph Next[Next.js server]
        RH[Route handlers src/app/api]
        G[guard: same-origin, token bucket per IP+group]
        VAL[zod schemas, 16 KB body limit]
        UF[upstreamFetch: header timeout, abort propagation, x-api-key]
        PX[proxySse: idle timeout, cancel upstream on disconnect]
        MK[lib/mock: scripted streams]
    end
    P2 & P3 & P4 --> C --> RH
    RH --> G --> VAL
    VAL -->|live| UF --> PX
    VAL -->|demo| MK
    UF --> RAG[(RAG API)] & GW[(LLM gateway)] & AG[(Agent API)]
```

All pages are statically prerendered; interactivity is in client components. Only
`/api/*` runs per request.

## Endpoint mapping

Paths, headers and payloads were taken from each backend's `app/api.py`,
`app/domain.py` and README.

| BFF route                                                                       | Backend call                                                                                         | Notes                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /api/rag/query` `{question, top_k?}`                                      | RAG `POST /v1/query` `{question, top_k?, stream: true}`, `X-API-Key`                                 | SSE: `citations` (JSON array) → `token` (JSON string) × n → `done` `{model}`. Guardrail violations are a 422 before streaming                                                                                                                          |
| `POST /api/gateway/messages` `{model, prompt, max_tokens, stream, bypassCache}` | Gateway `POST /v1/messages` (Anthropic shape), `x-api-key`, `Cache-Control: no-cache` when bypassing | Non-stream: BFF returns `{ok, status, message, upstreamHeaders, bffLatencyMs}` with `x-gateway-cache`, `x-gateway-provider`, `x-gateway-provider-latency-ms`, `x-request-id`, `retry-after`. Stream: Anthropic events, gateway info on `message_delta` |
| `GET /api/gateway/models`                                                       | Gateway `GET /v1/models`                                                                             | Alias → provider chain                                                                                                                                                                                                                                 |
| `POST /api/agent/runs` `{task}` + `Idempotency-Key`                             | Agent `POST /v1/runs`                                                                                | 202 + RunSummary                                                                                                                                                                                                                                       |
| `GET /api/agent/runs/{id}`                                                      | `GET /v1/runs/{id}`                                                                                  |                                                                                                                                                                                                                                                        |
| `GET /api/agent/runs/{id}/events` + `Last-Event-ID`                             | `GET /v1/runs/{id}/events`                                                                           | SSE `id:`/`event:`/`data: RunEvent`; keep-alive comments every 15 s                                                                                                                                                                                    |
| `POST /api/agent/runs/{id}/approvals` `{approved, reason?}`                     | `POST /v1/runs/{id}/approvals`, `X-User: portfolio-visitor`                                          | 409 if not awaiting approval                                                                                                                                                                                                                           |
| `GET /api/agent/runs/{id}/trace`                                                | `GET /v1/runs/{id}/trace`                                                                            |                                                                                                                                                                                                                                                        |
| `GET /api/status`                                                               | –                                                                                                    | Which backends are live; not rate limited                                                                                                                                                                                                              |

## Request lifecycle (live, streaming)

```mermaid
sequenceDiagram
    participant U as Browser
    participant B as BFF route handler
    participant R as RAG API
    U->>B: POST /api/rag/query {question}
    B->>B: same-origin check, rate limit (429 + Retry-After), zod (422)
    B->>R: POST /v1/query {stream:true} + X-API-Key (header timeout 15 s)
    alt non-2xx (401/422/429)
        R-->>B: {detail}
        B-->>U: normalised {error:{type,message}} with same status
    else 200 text/event-stream
        R-->>B: event: citations
        B-->>U: bytes passed through unchanged
        loop tokens
            R-->>B: event: token
            B-->>U: event: token
        end
        Note over B: no chunk for 45 s -> event: error, abort upstream
        Note over U,B: user presses Stop -> fetch aborted -> BFF aborts upstream
        R-->>B: event: done
        B-->>U: event: done
    end
```

## Agent runs: approval and reconnect

The client follows a run with a loop around `fetch` + SSE parsing:

- remembers the last SSE `id` and sends it as `Last-Event-ID` on every reconnect, so
  the backend replays only missed events (the client also dedupes by id);
- on a terminal event (`run.succeeded|failed|cancelled`) it loads the summary and trace;
- if the stream ends while the run is `awaiting_approval`, it waits for the reviewer's
  decision and then reconnects (the demo closes the stream at the pause; the live
  backend keeps it open with keep-alives; both work);
- any other early close or network error is retried with exponential backoff starting
  from the server's `retry:` value, up to 5 times.

## Demo mode

See [ADR 0002](adr/0002-demo-mode.md). Mocks live in `src/lib/mock` and emit the same
bytes the backends would, so the UI has a single code path. Demo agent runs are
stateless: the run id encodes the scenario and creation time, and the reviewer's
decision is stored in an `HttpOnly; SameSite=Strict` cookie scoped to `/api/agent`,
so any server instance can serve any request (works on serverless).

## Security

- **Secrets**: backend keys are read from server env in route handlers only; nothing
  is `NEXT_PUBLIC_`. Config errors log the variable _name_, never the value.
- **Abuse**: token bucket per IP and route group (writes 30/min by default, reads
  4x). In-memory, so per instance; see ADR 0001 for the multi-instance answer.
- **CSRF**: mutating routes reject requests whose `Origin` host differs from `Host`;
  demo cookies are `SameSite=Strict`.
- **Input**: strict zod schemas (unknown keys rejected), 16 KB body cap, run ids and
  `Last-Event-ID` restricted to a safe alphabet before being placed in upstream URLs;
  upstream redirects are refused.
- **Output**: model text is rendered by a tiny Markdown subset renderer that builds
  React elements; no `dangerouslySetInnerHTML` except the static theme script.
- **Headers**: `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options: DENY`,
  `Permissions-Policy`; `X-Powered-By` removed.

## Front-end quality

- **Streaming UX**: citations render before the first token; a caret shows progress;
  Stop aborts the request end to end; time-to-first-token is displayed.
- **Accessibility**: skip link, landmarks, labelled controls, `aria-current` nav,
  `aria-busy` on streaming regions, a separate polite live region that announces the
  finished answer (not every token), focus moved to the approval card when a run
  pauses, visible focus rings, contrast >= 4.5:1 in both themes, reduced-motion
  support.
- **No layout shift**: the mode badge and theme toggle have fixed dimensions in every
  state; the theme is applied by an inline script before first paint; skeletons
  reserve space; `scrollbar-gutter: stable`.

## Failure modes

| Failure                      | Behaviour                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------ |
| Backend down                 | 502 `upstream_unavailable`, shown inline                                       |
| Backend slow to respond      | 504 after `UPSTREAM_TIMEOUT_MS`                                                |
| Stream stalls                | `event: error` after `STREAM_IDLE_TIMEOUT_MS`; UI shows partial answer + error |
| Visitor spams                | 429 with `Retry-After`; message shown                                          |
| Agent stream drops           | Reconnect with `Last-Event-ID` and backoff                                     |
| Serverless cold start (demo) | Stateless demo runs; gateway demo cache may miss (documented)                  |
