"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  FolderOpen,
  LayoutTemplate,
  Loader2,
  Plus,
  Trash2,
} from "lucide-react";

export interface ProjectCard {
  id: number;
  name: string;
  updatedAt: string;
  elementCount: number;
  levelCount: number;
}

export interface TemplateCard {
  id: string;
  name: string;
  area: string;
  blurb: string;
  /** Server-generated plan preview as an inline SVG document string. */
  preview: string;
}

export default function WorkspacePanel({
  projects,
  templates,
}: {
  projects: ProjectCard[];
  templates: TemplateCard[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function create(template: string, name: string) {
    setBusy(template);
    setError(null);
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          template,
          name,
        }),
      });
      if (!res.ok) throw new Error("Could not create the project");
      const { id } = (await res.json()) as { id: number };
      router.push(`/projects/${id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      setBusy(null);
    }
  }

  async function remove(id: number, name: string) {
    if (!window.confirm(`Delete “${name}”? This cannot be undone.`)) return;
    setBusy(`del-${id}`);
    await fetch(`/api/projects/${id}`, { method: "DELETE" });
    setBusy(null);
    router.refresh();
  }

  return (
    <div className="relative overflow-hidden rounded-3xl border border-white/10 bg-slate-950 text-white shadow-2xl shadow-slate-900/15">
      <div className="bg-blueprint absolute inset-0" aria-hidden />
      <div className="hero-glow absolute inset-0 opacity-90" aria-hidden />

      <div className="relative p-6 sm:p-9 lg:p-10">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-300">
              Workspace
            </p>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              Pick up a project
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-400">
              Every project saves to your own database as you work. Open one below, or start a
              new building from a complete, editable template.
            </p>
          </div>
          <p className="inline-flex shrink-0 items-center gap-2 self-start rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-300 lg:self-auto">
            <FolderOpen size={13} className="text-blue-300" />
            {projects.length} saved project{projects.length === 1 ? "" : "s"}
          </p>
        </div>

        {error && (
          <p className="mt-4 rounded-xl border border-red-400/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-300">
            {error}
          </p>
        )}

        {/* My projects */}
        <div className="mt-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-blue-500/15 text-blue-300 ring-1 ring-inset ring-blue-400/30">
                <FolderOpen size={16} />
              </span>
              <h3 className="text-base font-semibold text-white">My projects</h3>
              <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                {projects.length}
              </span>
            </div>
            <button
              type="button"
              onClick={() => create("empty", "Untitled project")}
              disabled={busy !== null}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-blue-600/30 transition hover:bg-blue-500 disabled:opacity-60"
            >
              {busy === "empty" ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
              New empty project
            </button>
          </div>

          {projects.length > 0 ? (
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {projects.map((p) => (
                <div
                  key={p.id}
                  className="group relative flex flex-col rounded-2xl bg-gradient-to-b from-white to-slate-50 p-5 text-slate-900 shadow-xl shadow-slate-950/40 ring-1 ring-white/70 transition duration-200 hover:-translate-y-0.5 hover:shadow-2xl hover:ring-blue-300"
                >
                  <Link
                    href={`/projects/${p.id}`}
                    className="absolute inset-0 rounded-2xl"
                    aria-label={`Open ${p.name}`}
                  />
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="truncate text-base font-semibold text-slate-900">{p.name}</h4>
                    <button
                      type="button"
                      onClick={() => remove(p.id, p.name)}
                      disabled={busy !== null}
                      title="Delete project"
                      className="relative z-10 rounded-md p-1.5 text-slate-300 transition hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                    >
                      {busy === `del-${p.id}` ? (
                        <Loader2 size={15} className="animate-spin" />
                      ) : (
                        <Trash2 size={15} />
                      )}
                    </button>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {p.elementCount} elements · {p.levelCount} level{p.levelCount === 1 ? "" : "s"}
                  </p>
                  <div className="mt-6 flex items-center justify-between gap-3 text-xs">
                    <span className="truncate text-slate-400">
                      Updated{" "}
                      {new Date(p.updatedAt).toLocaleString(undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </span>
                    <span className="flex shrink-0 items-center gap-1 font-medium text-blue-600 transition group-hover:gap-2">
                      Open <ArrowRight size={13} />
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="mt-4 rounded-2xl border border-dashed border-white/15 bg-white/[0.03] px-6 py-8 text-center">
              <p className="text-sm text-slate-300">
                No projects yet. Pick a template below to start your first building.
              </p>
              <a
                href="#templates"
                className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-blue-300 transition hover:text-blue-200"
              >
                Browse templates <ArrowDown size={14} />
              </a>
            </div>
          )}
        </div>

        {/* Templates */}
        <div id="templates" className="mt-9 scroll-mt-8 border-t border-white/10 pt-8">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-blue-500/15 text-blue-300 ring-1 ring-inset ring-blue-400/30">
                <LayoutTemplate size={16} />
              </span>
              <h3 className="text-base font-semibold text-white">Start from a template</h3>
            </div>
            <p className="text-xs text-slate-400">Complete, editable buildings – change anything.</p>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {templates.map((t, i) => (
              <button
                key={t.id}
                type="button"
                onClick={() => create(t.id, t.name)}
                disabled={busy !== null}
                className="group flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-white/[0.04] text-left transition duration-200 hover:-translate-y-0.5 hover:border-blue-400/40 hover:bg-white/[0.07] disabled:opacity-60"
              >
                <span className="relative block overflow-hidden border-b border-white/10 bg-blue-50">
                  <span className="bg-blueprint-light absolute inset-0" aria-hidden />
                  <span className="absolute left-3 top-3 z-10 rounded bg-slate-900/85 px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-widest text-white">
                    T-{String(i + 1).padStart(2, "0")}
                  </span>
                  <span
                    className="relative block aspect-[4/3] w-full [&>svg]:block [&>svg]:h-full [&>svg]:w-full"
                    dangerouslySetInnerHTML={{ __html: t.preview }}
                  />
                </span>
                <span className="flex flex-1 flex-col p-4">
                  <span className="flex items-start justify-between gap-2">
                    <span className="text-sm font-semibold text-white">{t.name}</span>
                    <span className="shrink-0 rounded-full bg-blue-500/15 px-2 py-0.5 text-[11px] font-medium text-blue-200 ring-1 ring-inset ring-blue-400/30">
                      {busy === t.id ? "Creating…" : t.area}
                    </span>
                  </span>
                  <span className="mt-1.5 block text-xs leading-relaxed text-slate-400">
                    {t.blurb}
                  </span>
                  <span className="mt-4 flex items-center gap-1 text-xs font-medium text-blue-300 transition group-hover:gap-2">
                    Use template <ArrowRight size={13} />
                  </span>
                </span>
              </button>
            ))}

            <button
              type="button"
              onClick={() => create("empty", "Untitled project")}
              disabled={busy !== null}
              className="group flex flex-col rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-5 text-left transition duration-200 hover:-translate-y-0.5 hover:border-blue-400/40 hover:bg-white/[0.05] disabled:opacity-60"
            >
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-blue-500/15 text-blue-300 ring-1 ring-inset ring-blue-400/30">
                {busy === "empty" ? (
                  <Loader2 size={18} className="animate-spin" />
                ) : (
                  <Plus size={18} />
                )}
              </span>
              <span className="mt-auto block pt-8">
                <span className="block text-sm font-semibold text-white">Blank canvas</span>
                <span className="mt-1.5 block text-xs leading-relaxed text-slate-400">
                  Start from nothing and draw your own walls, openings and levels.
                </span>
                <span className="mt-4 flex items-center gap-1 text-xs font-medium text-blue-300 transition group-hover:gap-2">
                  New empty project <ArrowRight size={13} />
                </span>
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
