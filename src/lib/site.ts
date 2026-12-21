/** Static site content. */
export const SITE = {
  handle: "SaketOdin",
  github: "https://github.com/SaketOdin",
  repo: "https://github.com/SaketOdin/ai-portfolio-demo",
  bio: "Technical Architect with 14+ years building enterprise insurance platforms on .NET and Azure, now designing and building hands-on AI systems: RAG, agents, evaluation and MLOps. Open to Technical Architect roles with hands-on AI.",
  linkedin: "https://www.linkedin.com/in/saket-gupta-11739523/",
} as const;

export interface Project {
  slug: "rag" | "gateway" | "agents";
  name: string;
  repo: string;
  tagline: string;
  demoHref: string;
  demoLabel: string;
  highlights: string[];
  stack: string[];
}

/** Summaries are paraphrased from each repository's README. */
export const PROJECTS: Project[] = [
  {
    slug: "rag",
    name: "Enterprise RAG Platform",
    repo: "https://github.com/SaketOdin/enterprise-rag-platform",
    tagline: "Multi-tenant retrieval-augmented generation with streamed, cited answers.",
    demoHref: "/rag",
    demoLabel: "Try RAG chat",
    highlights: [
      "Hybrid retrieval: pgvector HNSW + Postgres full-text, fused with Reciprocal Rank Fusion",
      "SSE token streaming with mandatory citations",
      "Async ingestion on Redis Streams with retries and a dead-letter queue",
      "Tenant isolation with Row-Level Security; offline eval gate in CI",
    ],
    stack: ["FastAPI", "Claude", "Postgres + pgvector", "Redis Streams", "OpenTelemetry"],
  },
  {
    slug: "gateway",
    name: "LLM Gateway",
    repo: "https://github.com/SaketOdin/llm-gateway",
    tagline: "One Anthropic-compatible endpoint with routing, caching, quotas and failover.",
    demoHref: "/gateway",
    demoLabel: "Open gateway playground",
    highlights: [
      "Model aliases routed to ordered provider chains (Anthropic API, Bedrock, Vertex)",
      "Retries with jittered backoff, per-provider circuit breakers, failover",
      "Exact + semantic response cache, per-tenant rate limits and budgets",
      "Per-request cost, usage ledger and Prometheus/Grafana metrics",
    ],
    stack: ["FastAPI", "Anthropic SDK", "Redis (Lua)", "Postgres", "Prometheus"],
  },
  {
    slug: "agents",
    name: "Agent Workflow Platform",
    repo: "https://github.com/SaketOdin/agent-workflow-platform",
    tagline: "Durable tool-using agents with human-in-the-loop approvals.",
    demoHref: "/agents",
    demoLabel: "Start an agent run",
    highlights: [
      "Hand-written tool-use loop; runs pause for approval before risky tools",
      "Checkpoint after every step; crashed runs resume on any worker",
      "Idempotent tool calls and an outbox, so side effects never run twice",
      "Live SSE event stream with Last-Event-ID resume, per-step trace and cost",
    ],
    stack: ["FastAPI", "Claude", "Postgres", "Redis Streams", "Prometheus"],
  },
];
