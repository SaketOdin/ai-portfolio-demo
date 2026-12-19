import { SITE } from "@/lib/site";

export function SiteFooter() {
  return (
    <footer className="border-t border-border bg-bg-subtle">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-sm text-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p>
          Built by{" "}
          <a className="underline underline-offset-2 hover:text-fg" href={SITE.github}>
            {SITE.handle}
          </a>{" "}
          with AI assistance (Claude).
        </p>
        <p>
          <a className="underline underline-offset-2 hover:text-fg" href={SITE.repo}>
            Source code
          </a>{" "}
          · MIT licensed
        </p>
      </div>
    </footer>
  );
}
