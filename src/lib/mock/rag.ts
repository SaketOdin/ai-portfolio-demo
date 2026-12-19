/**
 * Scripted RAG answers for demo mode.
 *
 * Emits the exact SSE wire format of enterprise-rag-platform `POST /v1/query` with
 * `stream: true` (app/services.py `answer_stream`):
 *
 *   event: citations  data: [Citation, ...]
 *   event: token      data: "<json string>"   (repeated)
 *   event: done       data: {"model": "..."}
 *
 * The knowledge base is the backend's own sample corpus (data/sample/*.md): snippets
 * below are quoted from those files. Scores are illustrative Reciprocal Rank Fusion
 * values (1/(60+rank) summed over the dense and sparse lists), not measurements.
 */
import { formatSse } from "../sse";
import type { RagCitation } from "../types";
import { hex, sleep, tokenize } from "./util";

export const DEMO_RAG_MODEL = "demo-scripted (no LLM call)";
/** Same refusal text as the backend's NO_CONTEXT_ANSWER. */
export const NO_CONTEXT_ANSWER = "I couldn't find this in the knowledge base.";

interface Chunk {
  filename: string;
  ordinal: number;
  text: string;
}

const HANDBOOK = "employee_handbook.md";
const RUNBOOK = "incident_runbook.md";

const CHUNKS = {
  leave: {
    filename: HANDBOOK,
    ordinal: 0,
    text: "Full-time employees receive 24 days of paid annual leave per calendar year. Unused annual leave of up to 5 days can be carried forward to the next year; anything above that lapses on 31 March.",
  },
  sick: {
    filename: HANDBOOK,
    ordinal: 1,
    text: "Sick leave is separate: employees get 12 days of paid sick leave per year, and a medical certificate is required for absences longer than 2 consecutive days.",
  },
  remote: {
    filename: HANDBOOK,
    ordinal: 2,
    text: "Employees may work remotely up to 3 days per week with manager approval. Fully remote arrangements require approval from the department head and HR.",
  },
  expenses: {
    filename: HANDBOOK,
    ordinal: 3,
    text: "Expenses must be submitted within 30 days through the Expensify portal. Meals during business travel are reimbursed up to 2,500 INR per day. Any single expense above 25,000 INR needs pre-approval from a director.",
  },
  security: {
    filename: HANDBOOK,
    ordinal: 4,
    text: "All laptops must use full-disk encryption. Passwords must be at least 14 characters and multi-factor authentication is mandatory for email, VPN and source control.",
  },
  pay5021: {
    filename: RUNBOOK,
    ordinal: 1,
    text: "Error PAY-5021 means the card network gateway timed out. First check the gateway status page. If the gateway is healthy, restart the payments-connector deployment with `kubectl rollout restart deploy/payments-connector -n payments`.",
  },
  pay5021b: {
    filename: RUNBOOK,
    ordinal: 2,
    text: "If errors continue for more than 10 minutes, fail over to the secondary acquirer by setting the feature flag `acquirer.secondary.enabled` to true.",
  },
  severity: {
    filename: RUNBOOK,
    ordinal: 0,
    text: "SEV1 means customer payments are failing for more than 5% of traffic; page the on-call engineer immediately and open an incident bridge. SEV2 means degraded latency (p99 above 2 seconds) with no failed payments.",
  },
  dbfailover: {
    filename: RUNBOOK,
    ordinal: 3,
    text: "Automatic failover is handled by Patroni and typically completes in under 30 seconds. After failover, verify replication lag is below 1 MB before closing the incident.",
  },
  postmortem: {
    filename: RUNBOOK,
    ordinal: 4,
    text: "Every SEV1 and SEV2 incident requires a blameless postmortem published within 5 business days, including a timeline, root cause, and at least one preventive action item with an owner.",
  },
} satisfies Record<string, Chunk>;

type ChunkKey = keyof typeof CHUNKS;

interface Script {
  keywords: string[];
  chunks: ChunkKey[];
  answer: string;
}

const SCRIPTS: Script[] = [
  {
    keywords: ["leave", "vacation", "holiday", "annual", "pto", "days off"],
    chunks: ["leave", "sick"],
    answer:
      "Full-time employees get **24 days of paid annual leave** per calendar year [1]. Up to 5 unused days can be carried forward; anything above that lapses on 31 March [1].\n\nSick leave is tracked separately: 12 paid days per year, with a medical certificate required for absences longer than 2 consecutive days [2].",
  },
  {
    keywords: ["pay-5021", "pay5021", "5021", "card network", "acquirer"],
    chunks: ["pay5021", "pay5021b", "severity"],
    answer:
      "PAY-5021 means the **card network gateway timed out** [1].\n\n1. Check the gateway status page first [1].\n2. If the gateway is healthy, restart the connector: `kubectl rollout restart deploy/payments-connector -n payments` [1].\n3. If errors continue for more than 10 minutes, fail over to the secondary acquirer by setting `acquirer.secondary.enabled` to true [2].\n\nIf more than 5% of payments are failing, treat it as SEV1 and page on-call [3].",
  },
  {
    keywords: ["remote", "work from home", "wfh", "hybrid", "home office"],
    chunks: ["remote"],
    answer:
      "You can work remotely **up to 3 days per week** with your manager's approval [1]. A fully remote arrangement needs approval from both the department head and HR [1].",
  },
  {
    keywords: ["expense", "reimburse", "meal", "travel", "expensify"],
    chunks: ["expenses"],
    answer:
      "Submit expenses within **30 days** through the Expensify portal [1]. Meals on business travel are reimbursed up to 2,500 INR per day, and any single expense above 25,000 INR needs a director's pre-approval [1].",
  },
  {
    keywords: ["password", "mfa", "encryption", "laptop", "security", "2fa"],
    chunks: ["security"],
    answer:
      "Laptops must use full-disk encryption, passwords must be at least **14 characters**, and multi-factor authentication is mandatory for email, VPN and source control [1].",
  },
  {
    keywords: ["sev1", "sev2", "severity", "page", "on-call", "oncall", "incident"],
    chunks: ["severity", "postmortem"],
    answer:
      "**SEV1**: customer payments failing for more than 5% of traffic; page on-call immediately and open an incident bridge [1]. **SEV2**: degraded latency (p99 above 2 seconds) with no failed payments [1].\n\nBoth require a blameless postmortem within 5 business days [2].",
  },
  {
    keywords: ["database", "postgres", "failover", "patroni", "replication"],
    chunks: ["dbfailover"],
    answer:
      "Database failover is automatic via Patroni and typically completes in **under 30 seconds** [1]. Before closing the incident, confirm replication lag is below 1 MB [1].",
  },
  {
    keywords: ["postmortem", "post-mortem", "retro", "root cause"],
    chunks: ["postmortem"],
    answer:
      "Every SEV1 and SEV2 needs a **blameless postmortem** published within 5 business days, with a timeline, root cause, and at least one preventive action item that has an owner [1].",
  },
];

export { RAG_SAMPLE_QUESTIONS } from "../samples";

export function matchScript(question: string): Script | undefined {
  const q = question.toLowerCase();
  let best: { script: Script; hits: number } | undefined;
  for (const script of SCRIPTS) {
    const hits = script.keywords.filter((k) => q.includes(k)).length;
    if (hits > 0 && (!best || hits > best.hits)) best = { script, hits };
  }
  return best?.script;
}

export function buildCitations(keys: ChunkKey[]): RagCitation[] {
  return keys.map((key, i) => {
    const c = CHUNKS[key];
    const rank = i + 1;
    // Illustrative RRF score with k=60: the chunk ranked `rank` in both lists.
    const score = Number((2 / (60 + rank)).toFixed(5));
    return {
      index: rank,
      document_id: hex(`doc:${c.filename}`),
      filename: c.filename,
      chunk_id: hex(`chunk:${c.filename}:${c.ordinal}`),
      snippet: c.text.slice(0, 240),
      score,
    };
  });
}

export interface RagMockOptions {
  scale: number;
  signal?: AbortSignal;
}

/** Async iterable of SSE strings mirroring the backend's streaming answer. */
export async function* mockRagStream(
  question: string,
  { scale, signal }: RagMockOptions,
): AsyncGenerator<string> {
  const script = matchScript(question);
  // Retrieval latency (embedding + hybrid search) before the first byte.
  await sleep(350, scale, signal);
  const citations = script ? buildCitations(script.chunks) : [];
  yield formatSse("citations", JSON.stringify(citations));
  const answer = script?.answer ?? NO_CONTEXT_ANSWER;
  await sleep(250, scale, signal); // time to first token
  for (const token of tokenize(answer)) {
    if (signal?.aborted) return;
    yield formatSse("token", JSON.stringify(token));
    await sleep(28, scale, signal);
  }
  yield formatSse("done", JSON.stringify({ model: DEMO_RAG_MODEL }));
}
