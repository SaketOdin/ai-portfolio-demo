/** Content of the shareable /portfolio page. Facts come from the SaketOdin GitHub profile README. */
export const PROFILE = {
  name: "Saket Gupta",
  role: "Technical Architect, hands-on AI",
  summary:
    "Senior Manager – Technical Architect at Duck Creek Technologies, with 14+ years building enterprise insurance platforms on .NET and Azure. Now designing and building AI systems: retrieval that cites its sources, agents that ask before they act, and evaluation, security and cost designed in from the start.",
  openTo: "Open to Technical Architect roles with hands-on AI",
} as const;

export const CREDENTIALS = [
  { title: "Executive PG in Machine Learning & AI", detail: "IIIT Bangalore" },
  { title: "Azure Developer Associate", detail: "Microsoft certification" },
  { title: "DevOps Engineer Expert", detail: "Microsoft certification" },
  { title: "Hatch-A-Thon 2022 winner", detail: "Duck Creek Technologies" },
];

export interface FeaturedProject {
  repo: string;
  title: string;
  summary: string;
  result: string;
  stack: string[];
  demo?: { href: "/rag" | "/gateway" | "/agents"; label: string };
}

export const FEATURED: FeaturedProject[] = [
  {
    repo: "guarded-llm-gateway",
    title: "Guarded LLM Gateway",
    summary:
      "One door for every AI request. It scans prompts, documents, tool calls and answers, and adds budgets, caching and failover.",
    result:
      "In a live test of 736 attacks, 3 got through with the guard and 20 without it. 0 of 40 normal prompts were blocked.",
    stack: ["FastAPI", "Redis", "Postgres", "OpenTelemetry"],
  },
  {
    repo: "enterprise-rag-platform",
    title: "Enterprise RAG Platform",
    summary: "Answers questions from company documents and cites the source of every answer.",
    result: "Combines vector and full-text search, and scopes every query to its tenant.",
    stack: ["pgvector", "Redis Streams", "Claude", "Kubernetes"],
    demo: { href: "/rag", label: "Try the demo" },
  },
  {
    repo: "agent-workflow-platform",
    title: "Agent Workflow Platform",
    summary: "AI agents that pause for human approval before risky actions.",
    result: "Saves progress after every step, so a crashed run can resume.",
    stack: ["Claude", "Postgres", "Redis", "SSE"],
    demo: { href: "/agents", label: "Try the demo" },
  },
  {
    repo: "llm-gateway",
    title: "LLM Gateway",
    summary: "One API over several LLM providers, with routing, rate limits and cost tracking.",
    result: "Switches to another provider when one fails, and answers repeat questions from cache.",
    stack: ["FastAPI", "Redis", "Prometheus"],
    demo: { href: "/gateway", label: "Try the demo" },
  },
  {
    repo: "aiops-incident-copilot",
    title: "AIOps Incident Copilot",
    summary: "An on-call assistant that investigates incidents and links its evidence.",
    result: "0 unsafe actions executed across replayed incidents, including an adversarial run.",
    stack: ["Claude", "FastAPI", "Prometheus", "Kubernetes"],
  },
  {
    repo: "fraud-detection-mlops",
    title: "Fraud Detection MLOps",
    summary: "Card-fraud detection from features to monitored, retrained models.",
    result: "Chooses alert thresholds by expected dollar cost, and tests that no future data leaks in.",
    stack: ["LightGBM", "MLflow", "Optuna", "DuckDB"],
  },
];

export const SKILLS = [
  { area: "AI systems", items: "RAG, GraphRAG, agents, memory, MCP, guardrails, evals" },
  { area: "Backend", items: "Python, FastAPI, .NET, TypeScript, Next.js, PostgreSQL, Redis, Neo4j" },
  { area: "Machine learning", items: "PyTorch, LightGBM, scikit-learn, LoRA fine-tuning, vLLM, MLflow" },
  {
    area: "Cloud and platform",
    items: "Azure, Docker, Kubernetes, GitHub Actions, Prometheus, OpenTelemetry",
  },
];
