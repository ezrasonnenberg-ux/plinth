import {
  Database,
  FileStack,
  LayoutTemplate,
  Layers,
  MonitorSmartphone,
  ShieldCheck,
} from "lucide-react";

/**
 * Why Plinth – the product's own advantages and benefits, presented on their
 * own terms rather than as a capability grid against other tools.
 */

const REASONS = [
  {
    icon: MonitorSmartphone,
    title: "Instant in any browser",
    body: "Nothing to install, nothing to licence. Open Plinth on a Mac, a PC or a tablet and start designing – your projects are waiting.",
  },
  {
    icon: FileStack,
    title: "Drawings that never fall behind",
    body: "Plans, sections, elevations and schedules are regenerated from the live model. Change a wall and reissue the whole set in one click – no redrafting, no stale sheets.",
  },
  {
    icon: Database,
    title: "Data you can actually use",
    body: "Every quantity – wall areas, volumes, opening counts, roof areas – is computed from the model and exports to CSV for costing, scheduling and procurement.",
  },
  {
    icon: Layers,
    title: "All disciplines, one model",
    body: "Architecture plus electrical and plumbing runs and devices live in the same building, with discipline views and service plans in the issued set.",
  },
  {
    icon: ShieldCheck,
    title: "Yours to own",
    body: "An open, readable codebase, your model as JSON in your own database and open IFC 4 export. Nothing is locked in a file only one vendor can open.",
  },
  {
    icon: LayoutTemplate,
    title: "Start ahead, not blank",
    body: "House, flat, apartment, office and garage layouts open as complete, editable buildings – a real starting point you adapt instead of an empty canvas.",
  },
];

export default function WhyPlinth() {
  return (
    <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      {REASONS.map((r, i) => {
        const Icon = r.icon;
        return (
          <article
            key={r.title}
            className="group relative overflow-hidden rounded-2xl border border-white/10 bg-white/[0.04] p-6 transition duration-300 hover:-translate-y-1 hover:border-blue-400/40 hover:bg-white/[0.07]"
          >
            <div
              className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-blue-500/10 blur-2xl transition duration-300 group-hover:bg-blue-500/20"
              aria-hidden
            />
            <div className="flex items-center justify-between gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-500/15 text-blue-300 ring-1 ring-inset ring-blue-400/30">
                <Icon size={19} />
              </span>
              <span className="font-mono text-[11px] font-semibold tracking-widest text-slate-500">
                {String(i + 1).padStart(2, "0")}
              </span>
            </div>
            <h3 className="mt-5 text-base font-semibold text-white">{r.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">{r.body}</p>
          </article>
        );
      })}
    </div>
  );
}
