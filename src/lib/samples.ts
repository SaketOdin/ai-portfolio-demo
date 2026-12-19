/** Sample inputs shown in the UI (kept separate from the server-side mocks). */
export const RAG_SAMPLE_QUESTIONS = [
  "How many days of annual leave do I get?",
  "What does error PAY-5021 mean and how do I fix it?",
  "What is the remote work policy?",
  "What's the difference between SEV1 and SEV2?",
] as const;

export const GATEWAY_SAMPLE_PROMPTS = [
  "What is a circuit breaker?",
  "Explain exponential backoff with jitter.",
  "How does semantic caching work in an LLM gateway?",
] as const;

/** The backend's canonical offline demo task (agent-workflow-platform README). */
export const DEFAULT_AGENT_TASK = "Compute FY2025 revenue by region and send the team a short report.";
