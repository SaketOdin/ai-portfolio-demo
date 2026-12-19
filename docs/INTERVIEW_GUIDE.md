# Interview guide

Questions an interviewer is likely to ask about this app, with answers grounded in
what the code actually does.

## Architecture

**Why a BFF instead of calling the backends from the browser?**
Three reasons: secrets (backend API keys and LLM spend must not ship to browsers),
abuse control (one place to rate limit and validate before anything costs money), and
decoupling (the UI talks to one same-origin API whose shape I control; backends can
move, change auth or be mocked without UI changes). It also removes CORS from the
picture. Trade-off: an extra hop and the BFF must support streaming. See ADR 0001.

**Why Next.js route handlers rather than a separate BFF service?**
The BFF is small and tightly coupled to this UI, so co-locating it removes a deploy
unit. Route handlers use web-standard `Request`/`Response`/`ReadableStream`, which
makes SSE pass-through straightforward. If the BFF grew (auth sessions, many
consumers), I would split it out.

**How does demo mode work, and why not mock in the browser?**
Mocks run in the BFF and emit the exact wire format of each backend, so the browser
code path is identical in both modes, including the SSE parser, reconnect logic and
error handling. Browser-side mocks would leave those untested in the demo. The mode is
decided per backend from env and exposed via `/api/status` to drive the badge.

**How do demo agent runs work on serverless, where memory isn't shared?**
They are stateless: the run id encodes the scenario and creation time, and the
approval decision is stored in an HttpOnly, SameSite=Strict cookie scoped to
`/api/agent`. Any instance can rebuild the run's events from (id, cookie).

## Streaming

**SSE vs WebSockets: why SSE?**
The data flow is server→client (tokens, run events); the client's few actions
(approve, stop) are ordinary HTTP requests. SSE is plain HTTP, so it works through
proxies, CDNs and serverless platforms, gets HTTP/2 multiplexing, and has built-in
semantics for event ids, `Last-Event-ID` resume and `retry`. WebSockets would add a
stateful bidirectional protocol, custom resume logic and harder load balancing for no
benefit here. I would pick WebSockets for genuinely bidirectional, low-latency traffic
(collaborative editing, voice).

**Why not `EventSource`?**
It only supports GET and cannot set headers; the RAG query is a POST with a JSON body,
and I want `AbortController` cancellation and access to error status codes. So the
client uses `fetch` and an incremental parser (`src/lib/sse.ts`) that follows the
WHATWG rules: CR/LF/CRLF line endings (including a CRLF split across chunks), multi-line
`data`, comments as keep-alives, `id` persistence, numeric `retry`, BOM stripping,
and discarding an unterminated final event. It is unit-tested by feeding streams one
character at a time and splitting multi-byte UTF-8 across chunks.

**How do you make streaming feel fast?**
Show progress immediately (skeleton during retrieval), render citations as soon as
they arrive (before the first token), append tokens without re-rendering the page,
show time-to-first-token, and make Stop instant. Stop aborts the fetch; the BFF sees
the client disconnect and aborts the upstream request so the backend stops generating
and billing. For screen readers, I do not put the streaming text in a live region
(it would announce every token); a separate polite region announces the finished
answer.

**What happens if the stream stalls or drops?**
The BFF has two timeouts: one for response headers, and an idle timeout between
chunks that emits an SSE `error` event and aborts upstream. For agent runs, the client
reconnects with `Last-Event-ID` and exponential backoff (starting from the server's
`retry:`), and dedupes events by id; the backend replays from that id.

**Why is the timeout on headers only, not the whole request?**
A total timeout would cut off long but healthy answers. Liveness during a stream is
better measured as "time since last byte", which is what the idle timeout does.

## Reliability and security

**How is the rate limiter designed?**
A token bucket per (route group, client IP): capacity N per minute, continuous refill,
so short bursts are fine and the long-run rate is capped. It returns
`X-RateLimit-Limit/Remaining/Reset` and `Retry-After` on 429. Memory is bounded with
LRU eviction. It is per instance; for multiple instances I'd use Redis with an atomic
Lua script (the gateway project does exactly that) or edge rate limiting. Client IP
comes from `X-Forwarded-For` only when `TRUST_PROXY_HEADERS` is on, since it is
spoofable when the app is exposed directly.

**What input validation happens and why at the edge?**
Strict zod schemas (unknown keys rejected) with limits at or below the backends' own
pydantic limits, a 16 KB body cap and content-type check. Rejecting bad input in the
BFF saves an upstream call and gives field-level 422 errors. Values that become URL
path segments (run ids, `Last-Event-ID`) are restricted to a safe alphabet to prevent
path traversal into other upstream routes.

**CSRF?**
Mutating routes compare `Origin` with `Host` and reject cross-site requests; demo
cookies are `SameSite=Strict`. There is no user session, so the main risk is someone
else's page spending this site's rate limit/budget, which this blocks.

**XSS from model output?**
Model output is untrusted. It is rendered by a small Markdown-subset renderer that
creates React elements (no HTML strings), so React escapes everything.

## Front end

**How do you avoid layout shift?**
Pages are static; elements that depend on runtime data (mode badge, theme icon) have
fixed sizes in every state; the theme is set by an inline script before first paint;
skeletons reserve space; `scrollbar-gutter: stable` prevents width jumps between pages.

**Why `useSyncExternalStore` for theme and status?**
Both are external state (the DOM class, a one-time fetch shared by several
components). `useSyncExternalStore` gives a server snapshot for hydration (no
mismatch) and avoids setState-in-effect patterns that the React Compiler lint rules
flag.

**Accessibility checklist?**
Skip link; landmarks; labelled inputs; `aria-current` on nav; Enter to send and
Shift+Enter for newline; `aria-busy` while streaming; polite live regions for status;
focus moves to the approval card when a run pauses; visible focus rings; contrast
checked for both themes; `prefers-reduced-motion` respected; tested with keyboard in
the e2e suite.

**How is it tested?**
Vitest unit tests for the SSE parser, mock streams (wire format, cache/failover logic,
agent approval paths), BFF validation, the rate limiter, and the route handlers
end-to-end in demo mode (including the cookie-based approval flow). Playwright smoke
tests drive all three flows in demo mode on desktop and mobile viewports against the
production build. CI runs lint, format check, typecheck, unit tests, build, e2e and a
Docker build.

## Trade-offs and what I'd do next

- Move rate limiting and the demo cache to Redis if deployed on many instances.
- Add OpenTelemetry in the BFF and propagate `traceparent` so a click can be traced
  through the gateway and backends (they already emit OTel spans).
- Add contract tests that run the mocks' outputs against the backends' OpenAPI schemas
  to catch drift.
- Add real auth (OIDC) if the live mode were exposed to more than demo traffic.
