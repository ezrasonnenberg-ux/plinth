import {
  ArrowRight,
  Boxes,
  Building2,
  Check,
  Database,
  Layers,
  MousePointerClick,
  Ruler,
  Shapes,
  Sparkles,
} from "lucide-react";
import HeroSheets from "@/components/HeroSheets";
import WorkspacePanel from "@/components/WorkspacePanel";
import WhyPlinth from "@/components/WhyPlinth";
import { planPreviewSvg } from "@/lib/bim/drawings";
import { createProject, listProjects } from "@/lib/bim/repo";
import { projectRegion } from "@/lib/bim/projectMeta";
import { TEMPLATES, buildTemplate, templateFacts } from "@/lib/bim/templates";

export const dynamic = "force-dynamic";

const FEATURES = [
  {
    icon: Database,
    title: "1 · Your building is data",
    body: "Every wall, door, window and level is a record with parameters and relationships – a door knows its host wall, a wall knows its level. Change a value and the model updates everywhere; the 3D view is only a picture of that data.",
  },
  {
    icon: Shapes,
    title: "2 · Parametric elements",
    body: "Element types are generators: walls are outlines with real window and door openings run through an extrusion, corners join cleanly, slabs extrude their outline and roofs rise as hipped forms with eaves and overhangs – all driven by the values you set.",
  },
  {
    icon: MousePointerClick,
    title: "3 · Designed for drawing",
    body: "Raycast picking, snap-to-grid and endpoint snapping, an orthogonal lock, ghost previews that turn green when a door fits and red with a reason when it does not, plus unlimited undo and redo. Every tool edits the model, never the mesh.",
  },
  {
    icon: Layers,
    title: "4 · One model, every view",
    body: "A perspective 3D view, an orthographic floor plan cut 1.2 m above the active level and sections through the building all come from the same data. Sheets are not screenshots: the model is projected onto paper as vector primitives and rendered to SVG, printable HTML and DXF.",
  },
  {
    icon: Ruler,
    title: "5 · Quantities and schedules, live",
    body: "Because the building is structured, wall lengths, areas and volumes, opening counts and roof areas are queries over data – no measuring. Schedules update as you edit and download to CSV for costing and procurement.",
  },
  {
    icon: Boxes,
    title: "6 · Saves, exports and shares",
    body: "Every change autosaves to PostgreSQL, so your work is durable and portable. Export the model as JSON, issue drawings as SVG, HTML or DXF, and hand the building to other software as IFC 4.",
  },
  {
    icon: Sparkles,
    title: "7 · Services and AI in the same model",
    body: "Route pipes, ducts and cables, place wall-hosted sockets and switches, and switch the discipline lens to isolate each service – with service plans in the drawing set. Or describe the change in plain language and let the AI assistant propose the edits for you to review and apply.",
  },
];

/** Bento spans for the seven feature cards on the six-column desktop grid. */
const FEATURE_SPAN = [
  "md:col-span-3",
  "md:col-span-3",
  "md:col-span-2",
  "md:col-span-2",
  "md:col-span-2",
  "md:col-span-3",
  "md:col-span-3",
];

const STATS = [
  { value: "One live model", label: "3D, floor plans and sections stay in sync" },
  { value: "6 sheet types", label: "Cover, plans, sections, elevations, schedules, services" },
  { value: "SVG · HTML · DXF", label: "Issue-ready exports, plus IFC 4 and JSON" },
  { value: "Plain language", label: "AI proposes model edits you approve" },
];

export default async function HomePage() {
  let rows = await listProjects();
  if (rows.length === 0) {
    await createProject("Showcase house", "showcase");
    rows = await listProjects();
  }
  const projects = rows.map(({ meta, ...r }) => ({
    ...r,
    updatedAt: r.updatedAt.toISOString(),
    region: projectRegion(meta),
  }));

  // Template plan thumbnails are generated from the templates themselves – real
  // drawings, not images – and passed to the client as inline SVG strings. The
  // facts under each card are counted from the model, not written by hand.
  const templates = TEMPLATES.map((t) => {
    const model = buildTemplate(t.id);
    return {
      id: t.id,
      name: t.name,
      area: t.area,
      blurb: t.blurb,
      facts: model ? templateFacts(model) : [],
      preview: model ? planPreviewSvg(model) : "",
    };
  });

  return (
    <div className="relative min-h-screen overflow-hidden bg-ink text-white">
      {/* One surface for the whole page – ink with a continuous blueprint grid –
          divided into bands by white/10 hairlines. No section carries its own
          background, so hero, workspace, features, why and footer all agree. */}
      <div className="bg-blueprint absolute inset-0" aria-hidden />
      <div className="hero-glow absolute inset-x-0 top-0 h-[900px]" aria-hidden />

      <div className="relative mx-auto max-w-6xl px-6">
        <header className="flex items-center justify-between gap-4 py-5">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-blue-600 text-white shadow-lg shadow-blue-600/30">
              <Building2 size={18} />
            </span>
            <span className="text-lg font-semibold tracking-tight">Plinth</span>
            <span className="hidden rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[11px] font-medium text-slate-300 sm:inline">
              building design in the browser
            </span>
          </div>
          <nav className="flex items-center gap-1 text-sm text-slate-300">
            <a
              href="#features"
              className="hidden rounded-md px-3 py-1.5 transition hover:bg-white/5 hover:text-white sm:block"
            >
              Features
            </a>
            <a
              href="#why"
              className="hidden rounded-md px-3 py-1.5 transition hover:bg-white/5 hover:text-white sm:block"
            >
              Why Plinth
            </a>
            <a
              href="#projects"
              className="hidden rounded-md px-3 py-1.5 transition hover:bg-white/5 hover:text-white sm:block"
            >
              Projects
            </a>
            <a
              href="#projects"
              className="ml-2 inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 shadow-sm transition hover:bg-blue-100"
            >
              Start a project <ArrowRight size={14} />
            </a>
          </nav>
        </header>

        <div className="grid items-center gap-14 py-14 lg:grid-cols-[1.15fr_1fr] lg:gap-10 lg:py-20">
          <div className="animate-rise">
            <span className="inline-flex items-center gap-2 rounded-full border border-blue-400/30 bg-blue-500/10 px-3 py-1 text-xs font-medium text-blue-200">
              <Sparkles size={13} className="text-blue-300" />
              Browser-based parametric building design
            </span>
            <h1 className="mt-5 text-balance text-4xl font-semibold leading-[1.08] tracking-tight text-white sm:text-5xl">
              Model the building.
              <br />
              <span className="bg-gradient-to-r from-blue-300 via-sky-200 to-white bg-clip-text text-transparent">
                Let the drawings keep up.
              </span>
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-slate-300">
              Plinth is a browser-based building designer: draw parametric walls, doors, windows,
              columns, floors, roofs and service runs across levels; switch between 3D, plan and
              section views; read quantities straight from the model; and issue a complete
              drawing set – cover, plans, sections, elevations, schedules and service plans – as
              SVG, HTML or DXF. Export IFC 4, save to your own database as you work, and ask the
              AI assistant to make changes in plain language.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a
                href="#projects"
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-600/30 transition hover:bg-blue-500"
              >
                Start a new project <ArrowRight size={16} />
              </a>
              <a
                href="#features"
                className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-5 py-3 text-sm font-semibold text-slate-100 transition hover:bg-white/10"
              >
                See how it works
              </a>
            </div>
            <ul className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-slate-400">
              {[
                "Nothing to install",
                "IFC 4 export",
                "Live schedules",
                "AI edits with your approval",
              ].map((t) => (
                <li key={t} className="flex items-center gap-1.5">
                  <Check size={14} className="text-emerald-400" strokeWidth={2.5} />
                  {t}
                </li>
              ))}
            </ul>
          </div>
          <HeroSheets />
        </div>

        <div className="relative grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-white/10 bg-white/10 lg:grid-cols-4">
          {STATS.map((s) => (
            <div key={s.value} className="bg-ink/80 px-5 py-5 backdrop-blur">
              <p className="text-lg font-semibold tracking-tight text-white">{s.value}</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">{s.label}</p>
            </div>
          ))}
        </div>
        <div className="h-12" />
      </div>

      <main className="relative">
        {/* Workspace, features and why – the same ink surface, divided by hairlines. */}
        <section id="projects" className="scroll-mt-8 border-t border-white/10">
          <div className="mx-auto max-w-6xl px-6 py-16 sm:py-20">
            <WorkspacePanel projects={projects} templates={templates} />
          </div>
        </section>

        <section id="features" className="scroll-mt-8 border-t border-white/10">
          <div className="mx-auto max-w-6xl px-6 py-16 sm:py-20">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-300">
              Features
            </p>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              Built around a live model
            </h2>
            <p className="mt-3 max-w-2xl text-slate-400">
              Parametric authoring, data, views, drawings and AI assistance – all working from one
              source of truth: the model.
            </p>
            <div className="mt-10 grid gap-4 md:grid-cols-6">
              {FEATURES.map((f, i) => {
                const Icon = f.icon;
                const accent = i === 3 || i === 6;
                return (
                  <article
                    key={f.title}
                    className={`group relative flex flex-col overflow-hidden rounded-2xl border p-6 transition duration-300 hover:-translate-y-1 ${
                      accent
                        ? "border-blue-400/40 bg-blue-500/10 ring-1 ring-blue-400/20 hover:bg-blue-500/15"
                        : "border-white/10 bg-white/[0.04] hover:border-blue-400/40 hover:bg-white/[0.07]"
                    } ${FEATURE_SPAN[i]}`}
                  >
                    <div
                      className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-blue-500/10 blur-2xl transition duration-300 group-hover:bg-blue-500/20"
                      aria-hidden
                    />
                    <div className="flex items-center justify-between gap-3">
                      <span
                        className={`grid h-10 w-10 place-items-center rounded-xl ${
                          accent
                            ? "bg-blue-600 text-white shadow-md shadow-blue-600/25"
                            : "bg-blue-500/15 text-blue-300 ring-1 ring-inset ring-blue-400/30"
                        }`}
                      >
                        <Icon size={19} />
                      </span>
                      <span className="font-mono text-[11px] font-semibold tracking-widest text-slate-500">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                    </div>
                    <h3 className="mt-5 text-base font-semibold text-white">{f.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-slate-400">{f.body}</p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section
          id="why"
          className="relative scroll-mt-8 overflow-hidden border-t border-white/10"
        >
          <div className="hero-glow absolute inset-0" aria-hidden />
          <div className="relative mx-auto max-w-6xl px-6 py-16 sm:py-20">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-300">
              Why Plinth
            </p>
            <h2 className="mt-2 max-w-2xl text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              One place to design, quantify and issue.
            </h2>
            <p className="mt-3 max-w-2xl text-slate-400">
              No install, no per-seat licence, no proprietary file – just your building, its data
              and its drawings.
            </p>
            <WhyPlinth />
          </div>
        </section>
      </main>

      <footer className="relative border-t border-white/10">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 px-6 py-8 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-blue-600 text-white shadow-lg shadow-blue-600/30">
              <Building2 size={16} />
            </span>
            <div>
              <p className="text-sm font-semibold text-white">Plinth</p>
              <p className="text-xs text-slate-400">Parametric building design in your browser.</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-400">
            <a href="#projects" className="transition hover:text-white">
              Projects
            </a>
            <a href="#features" className="transition hover:text-white">
              Features
            </a>
            <a href="#why" className="transition hover:text-white">
              Why Plinth
            </a>
            <span className="hidden text-slate-500 sm:inline">
              Next.js · Three.js · PostgreSQL
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
