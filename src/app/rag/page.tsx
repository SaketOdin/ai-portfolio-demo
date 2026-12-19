import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { RagChat } from "./rag-chat";

export const metadata: Metadata = { title: "RAG chat" };

export default function RagPage() {
  return (
    <>
      <PageHeader
        title="RAG chat"
        lead="Streams answers from the Enterprise RAG Platform over Server-Sent Events. Citations arrive first, then tokens; each [n] links to its source chunk."
      />
      <RagChat />
    </>
  );
}
