# ADR 0001: Backend-for-frontend via Next.js route handlers

**Status:** accepted

## Context

The site calls three backends that authenticate with API keys and can spend real
money (LLM tokens). It is public. The browser needs streaming (SSE) from two of them.

Options:

1. **Browser calls backends directly** with CORS. Keys would ship to every visitor;
   no central place for abuse limits; every backend needs CORS config.
2. **Next.js rewrites** (`/api/rag/* -> backend`). Hides origins but cannot add keys
   conditionally, validate bodies, rate limit per visitor or serve mocks.
3. **A separate API gateway / BFF service**. More infrastructure than a portfolio
   site needs.
4. **Next.js route handlers as a BFF** (chosen).

## Decision

Every browser request goes to same-origin `/api/*` route handlers that:

- validate input with zod (strict objects, limits at or below the backends' own);
- enforce a per-IP token bucket and a same-origin check for writes;
- attach API keys from server env;
- call the backend with a timeout on response headers, propagate client aborts, and
  pass SSE through unchanged with an idle timeout;
- normalise errors into one `{error:{type,message}}` shape;
- or, in demo mode, return scripted responses (ADR 0002).

## Consequences

- Keys never leave the server; the UI is backend-agnostic.
- One extra hop (small; SSE bytes are piped, not re-encoded).
- Rate limiting is in-process memory: exact on a single Node server or container,
  best-effort on serverless where instances do not share state. If this were
  multi-instance with real spend behind it, move the bucket to Redis (an atomic Lua
  script, as the gateway's `quotas.py` does) or use the platform's edge rate limiting.
  The backends also enforce their own per-tenant limits, so the BFF limit is defence
  in depth, not the only control.
- Long-lived SSE responses need a host that supports streaming responses (Node server,
  Vercel functions, Cloudflare Workers via OpenNext). Static export is not possible.
