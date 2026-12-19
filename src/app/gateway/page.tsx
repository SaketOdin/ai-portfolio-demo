import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { GatewayPlayground } from "./gateway-playground";

export const metadata: Metadata = { title: "Gateway playground" };

export default function GatewayPage() {
  return (
    <>
      <PageHeader
        title="Gateway playground"
        lead="Send a prompt through the LLM Gateway and inspect what happened: which provider served it, cache result, attempts, latency, cost and headers."
      />
      <GatewayPlayground />
    </>
  );
}
