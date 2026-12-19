# ADR 0002: Demo mode with wire-compatible scripted responses (default on)

**Status:** accepted

## Context

A portfolio site must work when nobody is paying for servers or tokens, and must not
break when the backends are offline. It also must not mislead: visitors should know
when they are looking at scripted output.

## Decision

- `DEMO_MODE` defaults to `true`. With `DEMO_MODE=false`, each backend is live only if
  its `*_API_URL` is set; the others stay in demo mode.
- Mocks run **in the BFF**, not in the browser, and emit the **same wire format** as
  the backends (same SSE event names and JSON shapes, transcribed from their pydantic
  models and generators). The UI therefore has exactly one code path, and the parser,
  reconnect logic and error handling are exercised in demo mode too.
- Mock content is grounded in the backends' own fixtures: RAG citations quote the RAG
  repo's sample documents; agent figures are the agent repo's demo SQL run on its seed
  data; gateway costs use the gateway's price table and routes. Latencies are
  simulated and labelled as such.
- A header badge ("Demo mode — scripted responses"), driven by `GET /api/status`,
  and a per-page notice always state the mode.
- Demo agent runs are **stateless**: run id = scenario + creation time; the reviewer's
  decision is an `HttpOnly; SameSite=Strict` cookie scoped to `/api/agent`. Any
  instance can serve any request, which matters on serverless hosts.
- The gateway demo cache is an in-process LRU (per instance) because that is enough to
  demonstrate a cache hit; on serverless a repeat may occasionally miss.
- `DEMO_LATENCY_SCALE` speeds up scripted delays (tests use 0 or 0.15).

## Consequences

- Hosting cost is $0 and there is no key to leak or budget to burn.
- Mocks can drift from the backends if their APIs change; `src/lib/types.ts` names the
  source files they mirror, and live mode against the real services is the check.
- The demo cannot answer arbitrary questions; it says so instead of pretending.
