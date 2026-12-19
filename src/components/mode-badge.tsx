"use client";

import { useStatus } from "@/lib/client/use-status";

/**
 * Header badge. Fixed width/height in every state so the header never shifts when
 * the status request resolves.
 */
export function ModeBadge() {
  const s = useStatus();
  let label = "Checking mode…";
  let title = "Checking whether backends are connected";
  let tone = "border-border text-muted";
  if (s.kind === "ready") {
    const modes = Object.values(s.status.backends);
    const live = modes.filter((m) => m === "live").length;
    if (live === 0) {
      label = "Demo mode — scripted responses";
      title = "No backends are connected. All responses are scripted mocks; no model is called.";
      tone = "border-warn/40 bg-warn-soft text-warn";
    } else if (live === modes.length) {
      label = "Live backends";
      title = "All three backends are connected.";
      tone = "border-ok/40 bg-ok-soft text-ok";
    } else {
      label = `Mixed — ${live} of ${modes.length} live`;
      title = "Some backends are live; the rest serve scripted demo responses.";
      tone = "border-warn/40 bg-warn-soft text-warn";
    }
  } else if (s.kind === "error") {
    label = "Mode unknown";
    title = "Could not load backend status.";
  }
  return (
    <span
      role="status"
      title={title}
      data-testid="mode-badge"
      className={`inline-flex h-7 w-[15.5rem] max-w-[60vw] items-center justify-center truncate rounded-full border px-3 text-xs font-medium ${tone}`}
    >
      {label}
    </span>
  );
}

/** Inline notice for a single page, e.g. "RAG backend: demo (scripted)". */
export function BackendNotice({
  backend,
  liveText,
  demoText,
}: {
  backend: "rag" | "gateway" | "agent";
  liveText: string;
  demoText: string;
}) {
  const s = useStatus();
  const mode = s.kind === "ready" ? s.status.backends[backend] : undefined;
  return (
    <p className="min-h-[1.25rem] text-sm text-muted" aria-live="polite">
      {mode === "live" ? liveText : mode === "demo" ? demoText : "\u00a0"}
    </p>
  );
}
