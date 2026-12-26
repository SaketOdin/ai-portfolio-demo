"use client";

import { useState } from "react";
import { Button } from "@/components/ui";

export function CopyLink() {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/portfolio`);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }

  return (
    <>
      <Button variant="secondary" className="h-10" onClick={copy}>
        Copy link
      </Button>
      <span role="status" className="self-center text-sm text-muted">
        {status === "copied" ? "Link copied" : null}
        {status === "failed" ? "Couldn't copy. Use the address bar instead." : null}
      </span>
    </>
  );
}
