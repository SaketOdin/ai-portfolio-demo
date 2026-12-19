import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { AgentRuns } from "./agent-runs";

export const metadata: Metadata = { title: "Agent runs" };

export default function AgentsPage() {
  return (
    <>
      <PageHeader
        title="Agent runs"
        lead="Start a durable agent run on the Agent Workflow Platform, watch its events stream in, and approve or reject the side-effecting tool call when the run pauses."
      />
      <AgentRuns />
    </>
  );
}
