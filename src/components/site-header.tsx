import Link from "next/link";
import { SITE } from "@/lib/site";
import { ModeBadge } from "./mode-badge";
import { NavLinks } from "./nav-links";
import { ThemeToggle } from "./theme-toggle";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-bg/90 backdrop-blur supports-[backdrop-filter]:bg-bg/75">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
        <Link href="/" className="font-semibold tracking-tight">
          {SITE.handle}
          <span className="text-muted"> / ai-portfolio</span>
        </Link>
        <NavLinks />
        <div className="ml-auto flex items-center gap-2">
          <ModeBadge />
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
