# Deployment

This document only describes how to deploy; nothing here has been deployed.
Demo mode needs no backend, no secrets and no paid services.

## Demo mode on Vercel (free Hobby tier)

1. Push the repository to GitHub.
2. In Vercel: **Add New → Project → Import** the repository. The framework preset is
   detected as Next.js; keep the default build command (`next build`).
3. Environment variables: none required (`DEMO_MODE` defaults to `true`). Optionally
   set `RATE_LIMIT_PER_MINUTE`.
4. Deploy. Pages are served statically from the CDN; `/api/*` runs as functions.

Notes:

- `output: "standalone"` in `next.config.ts` is ignored by Vercel's own build output
  and is harmless there.
- Scripted streams last a few seconds, well within function duration limits.
- The in-memory rate limiter and demo gateway cache are per function instance
  (see ADR 0001/0002). Demo agent runs are stateless, so they work across instances.
- Check the Hobby plan's terms (it is intended for non-commercial use) before using it.

## Demo mode on Cloudflare

Cloudflare's supported path for full Next.js apps (route handlers, streaming) is the
**OpenNext Cloudflare adapter** on Workers; the older `next-on-pages` approach is not
recommended for new projects. Verify against the current Cloudflare and OpenNext
docs before following these steps, since both move quickly:

1. `npm install --save-dev @opennextjs/cloudflare wrangler`
2. Add a `wrangler.jsonc` with `"compatibility_flags": ["nodejs_compat"]` and the
   OpenNext worker entry, and an `open-next.config.ts` (the adapter's docs have a
   starter).
3. Build and preview locally: `npx opennextjs-cloudflare build && npx opennextjs-cloudflare preview`.
4. Deploy with `npx opennextjs-cloudflare deploy`, or connect the repo in the
   Cloudflare dashboard (Workers → Create → Import repository) with that build command.

Cache Components (`cacheComponents: true`) needs the Node.js runtime; with
`nodejs_compat` the adapter provides it, but confirm the adapter version supports
the installed Next.js version. If it does not yet, use Vercel or the Docker image.

## Any container host (Docker)

```bash
docker build -t ai-portfolio-demo .
docker run -p 3000:3000 ai-portfolio-demo            # demo mode
```

The image is multi-stage, runs as a non-root user, contains only the standalone
server and static assets, and has a health check on `/api/status`. Set
`TRUST_PROXY_HEADERS=false` if the container is exposed directly (not behind a
reverse proxy), so clients cannot spoof `X-Forwarded-For`.

## Live mode with backends

1. Deploy the three backends (each repository has a Dockerfile, docker-compose stack
   and Kubernetes manifests). Use production settings there: real API keys per tenant,
   Postgres/Redis backends, their own rate limits and budgets.
2. Create a dedicated, low-privilege API key for this site on each backend (a
   `member` key with a small budget on the gateway, not the admin key).
3. Set on the site's host, as encrypted/secret environment variables:

   ```
   DEMO_MODE=false
   RAG_API_URL=https://rag.example.internal      RAG_API_KEY=...
   GATEWAY_API_URL=https://gw.example.internal   GATEWAY_API_KEY=...
   AGENT_API_URL=https://agents.example.internal AGENT_API_KEY=...
   ```

   Backends can stay private if the site's server can reach them (same VPC, a
   private network, or an authenticated tunnel); the browser never calls them.

4. Make sure every proxy on the path supports streaming: disable response buffering
   for `text/event-stream` (the backends already send `X-Accel-Buffering: no`; the BFF
   does too) and allow idle connections longer than 15 s (agent keep-alive interval).
5. Keep the site's own rate limit conservative. For multiple instances with real
   spend behind them, move rate limiting to Redis or the platform edge (ADR 0001).

Local live mode with Docker Compose (all three backends in offline modes, no keys):
`docker compose up --build` (see README).
