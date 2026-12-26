import type { Metadata } from "next";
import Link from "next/link";
import { Card, Pill } from "@/components/ui";
import { CREDENTIALS, FEATURED, PROFILE, SKILLS } from "@/lib/portfolio";
import { SITE } from "@/lib/site";
import { CopyLink } from "./copy-link";

const title = `${PROFILE.name} · ${PROFILE.role}`;
const description =
  "14+ years in enterprise insurance platforms on .NET and Azure, now building RAG, agents, guardrails and MLOps. See the projects and try the demos.";

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  openGraph: { title, description, type: "profile", url: "/portfolio" },
  twitter: { card: "summary_large_image", title, description },
};

export default function PortfolioPage() {
  return (
    <div className="space-y-14">
      <section aria-labelledby="name" className="space-y-5 pt-4">
        <Pill tone="ok">{PROFILE.openTo}</Pill>
        <div>
          <h1 id="name" className="text-3xl font-semibold tracking-tight sm:text-5xl">
            {PROFILE.name}
          </h1>
          <p className="mt-2 text-xl text-muted">{PROFILE.role}</p>
        </div>
        <p className="max-w-3xl text-lg">{PROFILE.summary}</p>
        <div className="flex flex-wrap gap-3">
          <a
            href={SITE.linkedin}
            className="inline-flex h-10 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg hover:opacity-90"
          >
            Contact me on LinkedIn
          </a>
          <a
            href={SITE.github}
            className="inline-flex h-10 items-center rounded-md border border-border px-4 text-sm font-medium hover:bg-bg-subtle"
          >
            GitHub
          </a>
          <CopyLink />
        </div>
      </section>

      <section aria-labelledby="work" className="space-y-4">
        <h2 id="work" className="text-xl font-semibold tracking-tight">
          Selected projects
        </h2>
        <ul className="grid gap-4 md:grid-cols-2">
          {FEATURED.map((p) => (
            <li key={p.repo}>
              <Card className="flex h-full flex-col p-5">
                <h3 className="font-semibold">{p.title}</h3>
                <p className="mt-1 text-sm">{p.summary}</p>
                <p className="mt-3 text-sm text-muted">{p.result}</p>
                <p className="mt-3 text-xs text-muted">{p.stack.join(" · ")}</p>
                <div className="mt-auto flex flex-wrap gap-4 pt-4 text-sm">
                  {p.demo ? (
                    <Link
                      href={p.demo.href}
                      className="font-medium text-accent underline-offset-2 hover:underline"
                    >
                      {p.demo.label}
                      <span className="sr-only"> of {p.title}</span>
                    </Link>
                  ) : null}
                  <a
                    href={`${SITE.github}/${p.repo}`}
                    className="text-muted underline-offset-2 hover:text-fg hover:underline"
                  >
                    View code<span className="sr-only"> for {p.title}</span>
                  </a>
                </div>
              </Card>
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted">
          Demos on this site use scripted answers by default.{" "}
          <a className="underline underline-offset-2 hover:text-fg" href={`${SITE.github}?tab=repositories`}>
            See all projects on GitHub
          </a>
          .
        </p>
      </section>

      <section aria-labelledby="skills" className="space-y-4">
        <h2 id="skills" className="text-xl font-semibold tracking-tight">
          Skills
        </h2>
        <dl className="divide-y divide-border border-y border-border">
          {SKILLS.map((s) => (
            <div key={s.area} className="grid gap-1 py-3 sm:grid-cols-[12rem_1fr]">
              <dt className="font-medium">{s.area}</dt>
              <dd className="text-muted">{s.items}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="credentials" className="space-y-4">
        <h2 id="credentials" className="text-xl font-semibold tracking-tight">
          Education and recognition
        </h2>
        <ul className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {CREDENTIALS.map((c) => (
            <li key={c.title}>
              <p className="font-medium">{c.title}</p>
              <p className="text-sm text-muted">{c.detail}</p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
