# AI Portfolio Demo

[![CI](https://github.com/SaketOdin/ai-portfolio-demo/actions/workflows/ci.yml/badge.svg)](https://github.com/SaketOdin/ai-portfolio-demo/actions/workflows/ci.yml)
![Next.js](https://img.shields.io/badge/Next.js-16-black)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![License](https://img.shields.io/badge/license-MIT-green)

A clickable front end over three backend projects:
[enterprise-rag-platform](https://github.com/SaketOdin/enterprise-rag-platform),
[llm-gateway](https://github.com/SaketOdin/llm-gateway) and
[agent-workflow-platform](https://github.com/SaketOdin/agent-workflow-platform).

| Page                                | What you can do                                                                                                                                                                                           |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Landing** (`/`)                   | Who/what, links to each repo, architecture diagrams, the gateway's measured benchmarks                                                                                                                    |
| **RAG chat** (`/rag`)               | Ask a question; citations arrive first, then the answer streams token by token over SSE; `[n]` markers link to sources                                                                                    |
| **Gateway playground** (`/gateway`) | Send a prompt to an alias (`smart`/`balanced`/`fast`); see provider, cache hit/miss, attempts, latency, cost, `x-gateway-*` and rate-limit headers; optional SSE streaming and a scripted provider outage |
| **Agent runs** (`/agents`)          | Start a run, watch its event stream, approve or reject the pending `send_report` tool call, inspect the per-step trace                                                                                    |

**Demo mode is on by default**: with no backends configured, the server answers with
scripted responses in the _exact wire format_ of the real APIs (including streamed
tokens, citations, run events and approvals), so the site can be hosted for free with
zero API cost. A header badge always says _"Demo mode — scripted responses"_ when
that is what you are seeing. Point a few environment variables at the backends to
switch to live mode.

## Screenshots

Captured from the production build in demo mode.

| Landing                                                                        | RAG chat (dark)                                                             |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| ![Landing page](docs/screenshots/landing.png)                                  | ![RAG chat with a streamed, cited answer](docs/screenshots/rag-chat.png)    |
| **Gateway playground**                                                         | **Agent run awaiting approval (dark)**                                      |
| ![Gateway playground showing an exact cache hit](docs/screenshots/gateway.png) | ![Agent run paused for human approval](docs/screenshots/agent-approval.png) |

## Architecture

```mermaid
flowchart LR
    B[Browser<br/>React UI, SSE over fetch] -->|same-origin /api/*| BFF
    subgraph BFF[Next.js route handlers - BFF]
        V[zod validation<br/>body size limit] --> RL[per-IP token bucket<br/>same-origin check]
        RL --> M{backend<br/>configured?}
    end
    M -->|no: demo mode| MOCK[Scripted mocks<br/>same wire format, $0]
    M -->|yes: live mode<br/>API key added server-side,<br/>header timeout, idle timeout,<br/>abort propagation| UP
    subgraph UP[Backends]
        RAG[enterprise-rag-platform<br/>POST /v1/query SSE]
        GW[llm-gateway<br/>POST /v1/messages]
        AG[agent-workflow-platform<br/>/v1/runs, /events SSE, /approvals]
    end
```

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · decisions:
[docs/adr](docs/adr) · deployment: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) ·
interview prep: [docs/INTERVIEW_GUIDE.md](docs/INTERVIEW_GUIDE.md)

## Quick start

Requires Node.js 20.9+ (developed on Node 24).

```bash
npm ci
npm run dev                 # http://localhost:3000, demo mode
```

Production build (standalone server, same as the Docker image):

```bash
npm run build
npm start                   # copies static assets into .next/standalone and runs server.js
```

### Live mode

Run the backends (each repo's README has an offline quick start, no API keys
needed), then:

```bash
cp .env.example .env.local
# DEMO_MODE=false
# RAG_API_URL=http://localhost:8001      RAG_API_KEY=dev-key
# GATEWAY_API_URL=http://localhost:8002  GATEWAY_API_KEY=dev-key-acme
# AGENT_API_URL=http://localhost:8003    AGENT_API_KEY=dev-key
npm run dev
```

Each backend switches to live independently; any backend without a URL stays in demo
mode (the badge then shows "Mixed").

Or bring everything up with Docker (expects the three backend repos cloned next to
this one):

```bash
docker compose up --build   # site on :3000, backends on :8001-8003 in offline modes
```

The RAG backend starts with an empty in-memory index in this setup; upload its sample
documents first (see its README, e.g. `curl -H "X-API-Key: dev-key" -F
"file=@data/sample/employee_handbook.md" http://localhost:8001/v1/documents`).

## Scripts

| Command                           | What it does                                                                                                         |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `npm run lint`                    | ESLint (Next core-web-vitals + TypeScript rules, Prettier-compatible)                                                |
| `npm run format` / `format:check` | Prettier                                                                                                             |
| `npm run typecheck`               | `next typegen` + `tsc --noEmit` (strict)                                                                             |
| `npm test`                        | Vitest unit tests: SSE parser, mock streams, BFF validation, rate limiter, route handlers                            |
| `npm run test:e2e`                | Playwright smoke tests of all flows in demo mode (run `npm run build` first; `npx playwright install chromium` once) |
| `npm run check`                   | lint + typecheck + unit tests + build                                                                                |

## Configuration

All variables are server-side only; see [.env.example](.env.example).

| Variable                              | Default | Purpose                                                |
| ------------------------------------- | ------- | ------------------------------------------------------ |
| `DEMO_MODE`                           | `true`  | `false` enables live mode for backends that have a URL |
| `RAG_API_URL` / `RAG_API_KEY`         | –       | enterprise-rag-platform base URL and `X-API-Key`       |
| `GATEWAY_API_URL` / `GATEWAY_API_KEY` | –       | llm-gateway base URL and `x-api-key`                   |
| `AGENT_API_URL` / `AGENT_API_KEY`     | –       | agent-workflow-platform base URL and `X-API-Key`       |
| `RATE_LIMIT_PER_MINUTE`               | `30`    | Per IP and route group (read endpoints get 4x)         |
| `UPSTREAM_TIMEOUT_MS`                 | `15000` | Max wait for backend response headers                  |
| `STREAM_IDLE_TIMEOUT_MS`              | `45000` | Max silence inside an SSE stream                       |
| `TRUST_PROXY_HEADERS`                 | `true`  | Use `X-Forwarded-For` for the client IP                |
| `DEMO_LATENCY_SCALE`                  | `1`     | Speed of scripted streams (0 = instant)                |

## Project layout

```
src/
  app/
    page.tsx                 Landing page
    rag/ gateway/ agents/    The three interactive pages (client components)
    api/                     BFF route handlers
      status/                Which backends are live
      rag/query/             -> POST /v1/query (SSE pass-through)
      gateway/messages/      -> POST /v1/messages (JSON envelope or SSE)
      gateway/models/        -> GET /v1/models
      agent/runs/...         -> /v1/runs, /{id}, /{id}/events (SSE), /{id}/approvals, /{id}/trace
  lib/
    sse.ts                   Spec-compliant incremental SSE parser + formatter
    bff.ts                   Guard (rate limit, same-origin), validation, upstream fetch, SSE proxy
    rate-limit.ts            Token bucket + client IP
    config.ts schemas.ts     Env config and zod schemas
    types.ts                 Backend wire types (transcribed from their pydantic models)
    mock/                    Demo-mode scripted RAG, gateway and agent behaviour
    client/                  Browser fetch/SSE helpers, status hook
  components/                Header, badge, theme toggle, diagrams, UI primitives
tests/unit/                  Vitest
tests/e2e/                   Playwright
docs/                        Architecture, ADRs, deployment, interview guide
```

## Honesty notes

- Demo responses are scripted. Citations quote the RAG backend's own sample
  documents; agent figures come from running the agent backend's demo SQL on its
  seed data; gateway costs use the gateway's price table. Latencies in demo mode are
  simulated and say nothing about real performance.
- The only performance numbers on the site are the gateway's published benchmarks,
  copied verbatim with their machine caveat from
  [llm-gateway docs/BENCHMARKS.md](https://github.com/SaketOdin/llm-gateway/blob/main/docs/BENCHMARKS.md).
- The landing page bio is a placeholder for the owner to fill in (`src/lib/site.ts`).

## How this was built

Designed and directed by Saket Gupta; code largely written with Claude (AI pair-programmer). Design decisions and trade-offs are documented in
[`docs/`](docs/).

## Run in a dev container

Needs Docker Desktop and VS Code with the **Dev Containers** extension (or the `devcontainer` CLI).
Open the repo and choose **Reopen in Container**. It installs the dependencies, so the commands below work as-is:

```bash
npm test
```

Ports forwarded to your machine: 3000. The same setup is built and tested in CI (`.github/workflows/devcontainer.yml`).

For the Playwright e2e tests, run `npx playwright install --with-deps chromium` once inside the container.

## License

[MIT](LICENSE)
