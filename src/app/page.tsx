import Link from "next/link";
import { FlowDiagram, type FlowColumn } from "@/components/flow-diagram";
import { Card, Pill } from "@/components/ui";
import { PROJECTS, SITE } from "@/lib/site";

const SITE_FLOW: FlowColumn[] = [
  { label: "Browser", nodes: [{ title: "Next.js UI", detail: "React, SSE over fetch" }] },
  {
    label: "Server (BFF)",
    nodes: [
      { title: "Route handlers", detail: "zod validation · per-IP rate limit" },
      { title: "Timeouts · abort propagation", detail: "API keys stay server-side" },
    ],
  },
  {
    label: "Backends (live mode)",
    nodes: [
      { title: "enterprise-rag-platform", detail: "POST /v1/query (SSE)" },
      { title: "llm-gateway", detail: "POST /v1/messages" },
      { title: "agent-workflow-platform", detail: "/v1/runs · events (SSE)" },
    ],
  },
  { label: "Demo mode", nodes: [{ title: "Scripted mocks", detail: "same wire format, $0", muted: true }] },
];

const RAG_FLOW: FlowColumn[] = [
  { nodes: [{ title: "Upload" }, { title: "Question" }] },
  {
    nodes: [
      { title: "Redis Streams", detail: "ingest workers" },
      { title: "Hybrid search", detail: "pgvector + full-text, RRF" },
    ],
  },
  {
    nodes: [
      { title: "Postgres + pgvector", detail: "RLS per tenant" },
      { title: "Claude", detail: "cited answer, streamed" },
    ],
  },
];

const GATEWAY_FLOW: FlowColumn[] = [
  { nodes: [{ title: "Client", detail: "x-api-key" }] },
  { nodes: [{ title: "Auth → rate limit → cache" }, { title: "Budget reserve" }] },
  { nodes: [{ title: "Provider chain", detail: "retry · breaker · failover" }] },
  {
    nodes: [
      { title: "Anthropic API" },
      { title: "Bedrock", muted: true },
      { title: "Vertex AI", muted: true },
    ],
  },
];

const AGENT_FLOW: FlowColumn[] = [
  { nodes: [{ title: "Create run", detail: "Idempotency-Key" }] },
  { nodes: [{ title: "Redis Streams", detail: "job queue" }] },
  {
    nodes: [
      { title: "Worker", detail: "tool-use loop, checkpoint per step" },
      { title: "Approval pause", detail: "human decides" },
    ],
  },
  { nodes: [{ title: "Events (SSE)", detail: "Last-Event-ID resume" }, { title: "Trace + cost" }] },
];

/**
 * Copied verbatim from the llm-gateway README "Benchmarks (measured)" table, which
 * summarises docs/BENCHMARKS.md (measured 2026-12-18 with the fake provider). The
 * machine caveat from BENCHMARKS.md is rendered below the table.
 */
const BENCHMARK_HEAD = ["Scenario", "Throughput", "p50", "p95", "p99", "Errors"];
const BENCHMARK_ROWS = [
  ["Gateway pipeline overhead (in-process)", "-", "0.12 ms", "0.30 ms", "-", "-"],
  ["Cache miss, 32 concurrent", "347 req/s", "92.4 ms", "115.3 ms", "128.4 ms", "0"],
  ["Exact-cache hit, 32 concurrent", "1,183 req/s", "26.5 ms", "30.3 ms", "47.4 ms", "0"],
  ["Streaming, 32 concurrent (TTFT p50 108 ms)", "282 req/s", "112.3 ms", "143.5 ms", "157.0 ms", "0"],
  [
    "Primary provider 100% failing (breaker open, failover)",
    "352 req/s",
    "89.8 ms",
    "113.9 ms",
    "163.3 ms",
    "0",
  ],
  ["Max throughput, 0 ms provider, 64 concurrent", "1,202 req/s", "52.5 ms", "58.0 ms", "74.3 ms", "0"],
];

export default function Home() {
  return (
    <div className="space-y-16">
      <section aria-labelledby="hero" className="space-y-5 pt-4">
        <Pill tone="accent">AI engineering portfolio</Pill>
        <h1 id="hero" className="max-w-3xl text-3xl font-semibold tracking-tight sm:text-4xl">
          Production-style AI backends you can click through.
        </h1>
        <p className="max-w-3xl text-lg text-muted">
          Three backend projects by{" "}
          <a className="font-medium text-fg underline underline-offset-2" href={SITE.github}>
            {SITE.handle}
          </a>
          : a retrieval-augmented generation platform, an LLM gateway, and a durable agent platform, with this
          Next.js front end over them.
        </p>
        <p className="max-w-3xl text-muted" data-testid="bio">
          {SITE.bio}{" "}
          <a className="font-medium text-fg underline underline-offset-2" href={SITE.linkedin}>
            LinkedIn
          </a>
        </p>
        <div className="flex flex-wrap gap-3">
          {PROJECTS.map((p) => (
            <Link
              key={p.slug}
              href={p.demoHref}
              className="inline-flex h-10 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg hover:opacity-90"
            >
              {p.demoLabel}
            </Link>
          ))}
          <a
            href={SITE.github}
            className="inline-flex h-10 items-center rounded-md border border-border px-4 text-sm font-medium hover:bg-bg-subtle"
          >
            GitHub profile
          </a>
        </div>
      </section>

      <section aria-labelledby="projects" className="space-y-4">
        <h2 id="projects" className="text-xl font-semibold tracking-tight">
          Projects
        </h2>
        <ul className="grid gap-4 md:grid-cols-3">
          {PROJECTS.map((p) => (
            <li key={p.slug}>
              <Card className="flex h-full flex-col p-5">
                <h3 className="font-semibold">{p.name}</h3>
                <p className="mt-1 text-sm text-muted">{p.tagline}</p>
                <ul className="mt-4 list-disc space-y-1.5 pl-4 text-sm">
                  {p.highlights.map((h) => (
                    <li key={h}>{h}</li>
                  ))}
                </ul>
                <p className="mt-4 text-xs text-muted">{p.stack.join(" · ")}</p>
                <div className="mt-auto flex flex-wrap gap-3 pt-5 text-sm">
                  <Link
                    href={p.demoHref}
                    className="font-medium text-accent underline-offset-2 hover:underline"
                  >
                    {p.demoLabel} <span aria-hidden="true">→</span>
                  </Link>
                  <a href={p.repo} className="text-muted underline-offset-2 hover:text-fg hover:underline">
                    Repository<span className="sr-only"> for {p.name}</span>
                  </a>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="architecture" className="space-y-6">
        <div>
          <h2 id="architecture" className="text-xl font-semibold tracking-tight">
            Architecture
          </h2>
          <p className="mt-1 max-w-3xl text-muted">
            The browser never talks to a backend directly. Next.js route handlers act as a
            backend-for-frontend: they validate input, rate-limit per IP, hold the API keys, and either proxy
            to the real services or serve scripted responses in demo mode.
          </p>
        </div>
        <FlowDiagram
          columns={SITE_FLOW}
          caption="This site: browser → BFF route handlers → backends, or scripted mocks in demo mode."
          description="The browser calls Next.js route handlers. They validate requests with zod, apply a per-IP token bucket rate limit and timeouts, and attach API keys server-side. In live mode they proxy to the RAG platform, the LLM gateway and the agent platform; in demo mode they return scripted responses in the same wire format."
        />
        <div className="grid gap-4 lg:grid-cols-3">
          <FlowDiagram
            columns={RAG_FLOW}
            caption="RAG platform: async ingestion; hybrid retrieval and streamed, cited answers."
            description="Uploads go through a Redis Streams queue to ingest workers that write chunks and embeddings into Postgres with pgvector. Questions run hybrid dense and full-text search fused with Reciprocal Rank Fusion, then Claude streams a cited answer."
          />
          <FlowDiagram
            columns={GATEWAY_FLOW}
            caption="LLM gateway: admission pipeline, then an ordered provider chain."
            description="Requests are authenticated, rate limited, checked against the cache and have budget reserved, then go to an ordered provider chain with retries, circuit breakers and failover from the Anthropic API to Bedrock and Vertex AI."
          />
          <FlowDiagram
            columns={AGENT_FLOW}
            caption="Agent platform: durable runs with human approval and live events."
            description="A run is created with an idempotency key and queued on Redis Streams. A worker executes the tool-use loop, checkpointing after every step, and pauses for human approval before risky tools. Events stream over SSE with Last-Event-ID resume, and a per-step trace records cost."
          />
        </div>
      </section>

      <section aria-labelledby="benchmarks" className="space-y-3">
        <h2 id="benchmarks" className="text-xl font-semibold tracking-tight">
          LLM gateway: measured benchmarks
        </h2>
        <p className="max-w-3xl text-sm text-muted">
          From the gateway repository&apos;s{" "}
          <a
            className="underline underline-offset-2"
            href="https://github.com/SaketOdin/llm-gateway/blob/main/docs/BENCHMARKS.md"
          >
            docs/BENCHMARKS.md
          </a>
          , copied as published. Load test: httpx + asyncio against the gateway in uvicorn (1 worker) with the
          fake provider at 50 ms +/- 10 ms.
        </p>
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="min-w-full text-sm">
            <caption className="sr-only">Gateway load-test results</caption>
            <thead className="bg-bg-subtle text-left text-xs text-muted">
              <tr>
                {BENCHMARK_HEAD.map((h) => (
                  <th key={h} scope="col" className="px-3 py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {BENCHMARK_ROWS.map((r) => (
                <tr key={r[0]} className="border-t border-border">
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    {r[0]}
                  </th>
                  {r.slice(1).map((c, i) => (
                    <td key={i} className="px-3 py-2 font-mono">
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <blockquote className="max-w-3xl border-l-2 border-border pl-3 text-xs text-muted">
          <strong>Machine caveat:</strong> Windows 11 laptop, Qualcomm ARMv8 64-bit CPU (12 cores), Python
          3.13.15. Windows has no <code>uvloop</code> and a coarse default timer (~15.6 ms), which inflates
          the fake provider&apos;s sleeps (a 50 ms sleep measures ~57 ms) and the client-observed overhead.
          The gateway and load generator share the machine. Run-to-run variance was roughly +/-25% on
          throughput. Treat absolute numbers as a lower bound for a Linux server; the <em>relative</em>{" "}
          results (cache vs miss, failover vs healthy, pipeline overhead) are the point.
        </blockquote>
      </section>

      <section aria-labelledby="about-site" className="space-y-2">
        <h2 id="about-site" className="text-xl font-semibold tracking-tight">
          About this site
        </h2>
        <p className="max-w-3xl text-muted">
          By default the site runs in <strong className="text-fg">demo mode</strong>: every response is
          scripted, in the exact wire format of the real backends, so it can be hosted for free with zero API
          cost. Point the environment variables at the backends to switch to live mode. The header badge
          always shows which mode you are seeing.{" "}
          <a className="underline underline-offset-2" href={SITE.repo}>
            Read the source and design docs
          </a>
          .
        </p>
      </section>
    </div>
  );
}
