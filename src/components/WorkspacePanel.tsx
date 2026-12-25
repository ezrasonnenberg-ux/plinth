"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  ExternalLink,
  FolderOpen,
  LayoutTemplate,
  Loader2,
  Plus,
  Scale,
  Trash2,
} from "lucide-react";
import {
  DEFAULT_REGION,
  REGIONS,
  regionName,
  regionOf,
  type RegionCode,
  type RegionCoverage,
} from "@/lib/code/jurisdictions";
import type { ProjectBrief } from "@/lib/bim/brief";
import NewProjectDialog from "./NewProjectDialog";

export interface ProjectCard {
  id: number;
  name: string;
  updatedAt: string;
  elementCount: number;
  levelCount: number;
  /** Building-regulations region stored on the project. */
  region: RegionCode;
}

/** Status dot per coverage state, read on the dark workspace panel. */
const COVERAGE_DOT: Record<RegionCoverage, string> = {
  full: "bg-emerald-400",
  partial: "bg-amber-400",
  none: "bg-slate-400",
};

export interface TemplateCard {
  id: string;
  name: string;
  area: string;
  blurb: string;
  /** What the template's model actually contains, counted server-side. */
  facts: string[];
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
  /** The New project dialog is open (collects the brief first). */
  const [briefOpen, setBriefOpen] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);
  /** Region for the next project created from this panel. */
  const [region, setRegion] = useState<RegionCode>(DEFAULT_REGION);
  /** Project id currently awaiting inline delete confirmation. */
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const activeRegion = regionOf(region);

  /**
   * Create a project and open it. `brief` builds a starter model from the
   * brief; `undefined`/`null` uses `template` (or a blank canvas).
   */
  async function create(template: string, name: string, brief?: ProjectBrief | null) {
    setBusy(brief === undefined ? template : "brief");
    setError(null);
    setBriefError(null);
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          template,
          name,
          region,
          ...(brief ? { brief } : {}),
        }),
      });
      if (!res.ok) throw new Error("Could not create the project");
      const { id } = (await res.json()) as { id: number };
      router.push(`/projects/${id}`);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Something went wrong";
      if (brief === undefined) setError(message);
      else setBriefError(message);
      setBusy(null);
    }
  }

  /**
   * Dialog submission: a brief on "Create project", null on "Skip". The dialog
   * stays open (showing "Creating…", or the error) until the new project loads.
   */
  async function createFromBrief(name: string, brief: ProjectBrief | null) {
    await create("empty", name, brief);
  }

  async function remove(id: number) {
    setBusy(`del-${id}`);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Could not delete the project. Please try again.");
      setConfirmDeleteId(null);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete the project.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="text-white">
      {/* Sits directly on the dark band of the home page – no card, no gutter. */}
      <div>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-300">
              Workspace
            </p>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              Pick up a project
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-400">
              Every project saves to your own database as you work. Open one below, describe a new
              building in the New project dialog, or start from a complete, editable template.
            </p>
          </div>
          <p className="inline-flex shrink-0 items-center gap-2 self-start rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-300 lg:self-auto">
            <FolderOpen size={13} className="text-blue-300" />
            {projects.length} saved project{projects.length === 1 ? "" : "s"}
          </p>
        </div>

        {/* Building regulations region – applies to every project created below */}
        <div className="mt-6 rounded-2xl border border-white/10 bg-white/[0.04] p-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
            <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-300">
              <Scale size={14} className="text-blue-300" />
              Building regulations region
            </span>
            <div
              role="radiogroup"
              aria-label="Building regulations region for new projects"
              className="flex flex-wrap gap-1.5"
            >
              {REGIONS.map((r) => {
                const selected = r.code === region;
                return (
                  <button
                    key={r.code}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    title={r.summary}
                    onClick={() => setRegion(r.code)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      selected
                        ? "border-blue-400/60 bg-blue-600 text-white shadow-lg shadow-blue-600/30"
                        : "border-white/10 bg-white/5 text-slate-300 hover:border-white/20 hover:bg-white/10"
                    }`}
                  >
                    <span
                      aria-hidden
                      className={`h-1.5 w-1.5 rounded-full ${COVERAGE_DOT[r.coverage]}`}
                    />
                    {r.name}
                  </button>
                );
              })}
            </div>
            <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[11px] font-medium text-slate-300">
              {activeRegion.name} · {activeRegion.statusLabel}
            </span>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-slate-400">{activeRegion.summary}</p>
          {activeRegion.coverage !== "full" && (
            <p className="mt-1.5 text-xs leading-relaxed text-amber-200/80">{activeRegion.note}</p>
          )}
          {activeRegion.coverage !== "full" && activeRegion.links.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
              {activeRegion.links.map((l) => (
                <a
                  key={l.url}
                  href={l.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-300 transition hover:text-blue-200"
                >
                  {l.label} <ExternalLink size={11} />
                </a>
              ))}
            </div>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
            New projects are created in the region selected here. You can change it later in the
            Project tab.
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
              onClick={() => {
                setBriefError(null);
                setBriefOpen(true);
              }}
              disabled={busy !== null}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-blue-600/30 transition hover:bg-blue-500 disabled:opacity-60"
            >
              <Plus size={16} />
              New project
            </button>
          </div>

          {projects.length > 0 ? (
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {projects.map((p) => (
                <div
                  key={p.id}
                  className="group relative flex flex-col rounded-2xl bg-white p-5 text-slate-900 shadow-xl shadow-ink/40 ring-1 ring-white/10 transition duration-200 hover:-translate-y-0.5 hover:shadow-2xl hover:ring-blue-400/60"
                >
                  <Link
                    href={`/projects/${p.id}`}
                    className="absolute inset-0 rounded-2xl"
                    aria-label={`Open ${p.name}`}
                  />
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="truncate text-base font-semibold text-slate-900">{p.name}</h4>
                    {confirmDeleteId === p.id ? (
                      <div className="relative z-10 flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => remove(p.id)}
                          disabled={busy !== null}
                          className="rounded-md bg-red-600 px-2 py-1 text-[11px] font-medium text-white transition hover:bg-red-700 disabled:opacity-50"
                        >
                          {busy === `del-${p.id}` ? "Deleting…" : "Delete"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          disabled={busy !== null}
                          className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(p.id)}
                        disabled={busy !== null}
                        title="Delete project"
                        aria-label={`Delete ${p.name}`}
                        className="relative z-10 rounded-md p-1.5 text-slate-300 transition hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                      >
                        {busy === `del-${p.id}` ? (
                          <Loader2 size={15} className="animate-spin" />
                        ) : (
                          <Trash2 size={15} />
                        )}
                      </button>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {p.elementCount} elements · {p.levelCount} level{p.levelCount === 1 ? "" : "s"}{" "}
                    · {regionName(p.region)}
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
                <span className="relative block overflow-hidden border-b border-white/10 bg-paper">
                  <span className="bg-blueprint-light absolute inset-0" aria-hidden />
                  <span className="absolute left-3 top-3 z-10 rounded bg-ink/85 px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-widest text-white">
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
                  {t.facts.length > 0 && (
                    <span className="mt-3 flex flex-wrap gap-1.5">
                      {t.facts.map((f) => (
                        <span
                          key={f}
                          className="rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] font-medium text-slate-300"
                        >
                          {f}
                        </span>
                      ))}
                    </span>
                  )}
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

      {briefOpen && (
        <NewProjectDialog
          region={region}
          busy={busy === "brief"}
          error={briefError}
          onCreate={createFromBrief}
          onClose={() => setBriefOpen(false)}
        />
      )}
    </div>
  );
}
