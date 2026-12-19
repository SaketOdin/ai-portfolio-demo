import { Fragment, type ReactNode } from "react";

/**
 * A deliberately small Markdown subset renderer for model output: paragraphs,
 * `##` headings, ordered/unordered lists, pipe tables, **bold**, `code` and [n]
 * citation markers. It builds React elements (never HTML strings), so model output
 * cannot inject markup.
 */
export function RichText({
  text,
  citePrefix,
  maxCitation = 0,
}: {
  text: string;
  /** When set, [n] markers (1..maxCitation) link to `#${citePrefix}-${n}`. */
  citePrefix?: string;
  maxCitation?: number;
}) {
  const blocks = text.split(/\n{2,}/);
  return (
    <div className="space-y-3 leading-relaxed">
      {blocks.map((block, i) => (
        <Block key={i} block={block} citePrefix={citePrefix} maxCitation={maxCitation} />
      ))}
    </div>
  );
}

function Block({
  block,
  citePrefix,
  maxCitation,
}: {
  block: string;
  citePrefix?: string;
  maxCitation: number;
}) {
  const lines = block.split("\n").filter((l) => l.trim() !== "");
  const inl = (s: string) => inline(s, citePrefix, maxCitation);
  if (lines.length === 0) return null;

  if (lines.every((l) => l.trim().startsWith("|"))) {
    const rows = lines
      .filter((l) => !/^\|\s*-{2,}/.test(l.trim()))
      .map((l) =>
        l
          .trim()
          .replace(/^\||\|$/g, "")
          .split("|")
          .map((c) => c.trim()),
      );
    const [head, ...body] = rows;
    return (
      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse text-sm">
          <thead>
            <tr>
              {head.map((c, i) => (
                <th key={i} scope="col" className="border-b border-border px-3 py-1.5 text-left font-medium">
                  {inl(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j} className="border-b border-border px-3 py-1.5 font-mono">
                    {inl(c)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (lines.every((l) => /^\d+\.\s/.test(l.trim()))) {
    return (
      <ol className="list-decimal space-y-1 pl-5">
        {lines.map((l, i) => (
          <li key={i}>{inl(l.trim().replace(/^\d+\.\s/, ""))}</li>
        ))}
      </ol>
    );
  }
  if (lines.every((l) => /^[-*]\s/.test(l.trim()))) {
    return (
      <ul className="list-disc space-y-1 pl-5">
        {lines.map((l, i) => (
          <li key={i}>{inl(l.trim().replace(/^[-*]\s/, ""))}</li>
        ))}
      </ul>
    );
  }
  return (
    <>
      {lines.map((l, i) =>
        /^#{1,6}\s/.test(l) ? (
          <p key={i} className="font-semibold">
            {inl(l.replace(/^#{1,6}\s/, ""))}
          </p>
        ) : (
          <p key={i}>{inl(l)}</p>
        ),
      )}
    </>
  );
}

function inline(text: string, citePrefix: string | undefined, maxCitation: number): ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[\d+\])/g);
  return parts.map((p, i) => {
    if (p.startsWith("**") && p.endsWith("**") && p.length > 4) {
      return <strong key={i}>{p.slice(2, -2)}</strong>;
    }
    if (p.startsWith("`") && p.endsWith("`") && p.length > 2) {
      return (
        <code key={i} className="rounded bg-bg-subtle px-1 py-0.5 font-mono text-[0.85em]">
          {p.slice(1, -1)}
        </code>
      );
    }
    const cite = /^\[(\d+)\]$/.exec(p);
    if (cite && citePrefix) {
      const n = Number(cite[1]);
      if (n >= 1 && n <= maxCitation) {
        return (
          <sup key={i}>
            <a
              href={`#${citePrefix}-${n}`}
              className="mx-0.5 rounded px-0.5 font-medium text-accent underline-offset-2 hover:underline"
              aria-label={`Source ${n}`}
            >
              [{n}]
            </a>
          </sup>
        );
      }
    }
    return <Fragment key={i}>{p}</Fragment>;
  });
}
