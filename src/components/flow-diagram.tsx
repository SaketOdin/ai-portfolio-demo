/**
 * Lightweight architecture diagram: columns of boxes joined by arrows. Pure HTML/CSS
 * (no client-side Mermaid), so it is crisp, themeable, responsive and readable by
 * screen readers through the figure caption and the text description.
 */
export interface FlowColumn {
  label?: string;
  nodes: { title: string; detail?: string; muted?: boolean }[];
}

export function FlowDiagram({
  columns,
  caption,
  description,
}: {
  columns: FlowColumn[];
  caption: string;
  description: string;
}) {
  return (
    <figure className="rounded-lg border border-border bg-bg-subtle p-4">
      <div aria-hidden="true" className="flex flex-col items-stretch gap-2 md:flex-row md:items-center">
        {columns.map((col, i) => (
          <div key={i} className="contents">
            {i > 0 ? (
              <div className="flex items-center justify-center text-muted md:px-1">
                <span className="md:hidden">↓</span>
                <span className="hidden md:inline">→</span>
              </div>
            ) : null}
            <div className="flex flex-1 flex-col gap-2">
              {col.label ? (
                <div className="text-center text-[11px] font-medium tracking-wide text-muted uppercase">
                  {col.label}
                </div>
              ) : null}
              {col.nodes.map((n) => (
                <div
                  key={n.title}
                  className={`rounded-md border px-3 py-2 text-center text-sm ${n.muted ? "border-dashed border-border text-muted" : "border-border bg-card"}`}
                >
                  <div className="font-medium">{n.title}</div>
                  {n.detail ? <div className="text-xs text-muted">{n.detail}</div> : null}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <figcaption className="mt-3 text-sm text-muted">
        {caption}
        <span className="sr-only"> {description}</span>
      </figcaption>
    </figure>
  );
}
