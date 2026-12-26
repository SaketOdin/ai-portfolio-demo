"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/portfolio", label: "Portfolio" },
  { href: "/rag", label: "RAG chat" },
  { href: "/gateway", label: "Gateway playground" },
  { href: "/agents", label: "Agent runs" },
] as const;

export function NavLinks() {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="order-last w-full sm:order-none sm:w-auto">
      <ul className="flex gap-1 overflow-x-auto text-sm">
        {LINKS.map((l) => {
          const active = pathname === l.href;
          return (
            <li key={l.href}>
              <Link
                href={l.href}
                aria-current={active ? "page" : undefined}
                className={`block rounded-md px-3 py-1.5 whitespace-nowrap transition-colors ${
                  active
                    ? "bg-accent-soft font-medium text-fg"
                    : "text-muted hover:bg-bg-subtle hover:text-fg"
                }`}
              >
                {l.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
