"use client";

import { useMemo } from "react";
import {
  Check,
  CircleHelp,
  ExternalLink,
  Minus,
  ShieldCheck,
  TriangleAlert,
  X,
} from "lucide-react";
import type { BimModel } from "@/lib/bim/types";
import {
  CHECK_STATUS_LABEL,
  runChecks,
  type CheckCounts,
  type CheckFinding,
  type CheckStatus,
} from "@/lib/code/checks";
import type { RegionCode } from "@/lib/code/jurisdictions";

const STATUS_BADGE: Record<CheckStatus, string> = {
  pass: "border-emerald-200 bg-emerald-50 text-emerald-700",
  fail: "border-red-200 bg-red-50 text-red-700",
  warning: "border-amber-200 bg-amber-50 text-amber-800",
  "needs-input": "border-slate-200 bg-slate-100 text-slate-600",
  "not-applicable": "border-slate-200 bg-slate-50 text-slate-400",
};

const STATUS_CARD: Record<CheckStatus, string> = {
  pass: "border-emerald-200",
  fail: "border-red-200",
  warning: "border-amber-200",
  "needs-input": "border-slate-200",
  "not-applicable": "border-slate-200",
};

const STATUS_ICON = {
  pass: Check,
  fail: X,
  warning: TriangleAlert,
  "needs-input": CircleHelp,
  "not-applicable": Minus,
} as const;

const COUNT_CHIPS: [keyof CheckCounts, string, string][] = [
  ["pass", "Pass", "text-emerald-700"],
  ["fail", "Fail", "text-red-700"],
  ["warning", "Warning", "text-amber-800"],
  ["needsInput", "Needs input", "text-slate-600"],
  ["notApplicable", "Not applicable", "text-slate-400"],
];

function FindingCard({ finding }: { finding: CheckFinding }) {
  const Icon = STATUS_ICON[finding.status];
  return (
    <li className={`rounded-lg border bg-white p-3 ${STATUS_CARD[finding.status]}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <span
            className={`mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${STATUS_BADGE[finding.status]}`}
          >
            <Icon size={11} /> {CHECK_STATUS_LABEL[finding.status]}
          </span>
          <h4 className="text-sm font-semibold text-slate-800">{finding.title}</h4>
        </div>
        {finding.elements && finding.elements.length > 0 && (
          <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
            {finding.elements.length} element{finding.elements.length === 1 ? "" : "s"}
          </span>
        )}
      </div>
      <p className="mt-1.5 text-xs text-slate-700">{finding.detail}</p>
      <p className="mt-1.5 text-[11px] leading-snug text-slate-500">{finding.requirement}</p>
      <dl className="mt-2 space-y-0.5 text-[11px] leading-snug">
        <div className="flex gap-1.5">
          <dt className="shrink-0 font-medium text-slate-500">Legal basis</dt>
          <dd className="text-slate-600">{finding.citation}</dd>
        </div>
        {finding.guidance && (
          <div className="flex gap-1.5">
            <dt className="shrink-0 font-medium text-slate-500">Guidance</dt>
            <dd className="text-slate-600">{finding.guidance}</dd>
          </div>
        )}
      </dl>
      {finding.action && (
        <p className="mt-1.5 rounded-md bg-slate-50 px-2 py-1 text-[11px] text-slate-600">
          {finding.action}
        </p>
      )}
    </li>
  );
}

export default function ChecksPanel({
  model,
  region,
  onClose,
}: {
  model: BimModel;
  region: RegionCode;
  onClose: () => void;
}) {
  const report = useMemo(() => runChecks(model, region), [model, region]);

  const groups = useMemo(() => {
    const map = new Map<string, CheckFinding[]>();
    for (const finding of report.findings) {
      const list = map.get(finding.part);
      if (list) list.push(finding);
      else map.set(finding.part, [finding]);
    }
    return [...map.entries()];
  }, [report]);

  const banner =
    report.verdict === "checked"
      ? "border-slate-200 bg-slate-50"
      : report.verdict === "legislation-only"
        ? "border-amber-200 bg-amber-50"
        : "border-red-200 bg-red-50";
  const heading =
    report.verdict === "checked"
      ? "Full checks"
      : report.verdict === "legislation-only"
        ? "Legislation only"
        : "Not covered";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Building regulations checks"
      className="absolute inset-x-0 bottom-0 z-20 flex h-[46%] min-h-60 flex-col border-t border-slate-200 bg-white shadow-[0_-12px_32px_rgba(15,23,42,0.12)]"
    >
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900">Building regulations checks</h2>
          <p className="truncate text-xs text-slate-500">
            {report.region.name} — {report.region.statusLabel}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
        >
          <X size={16} />
        </button>
      </div>
      <div className="flex-1 space-y-4 overflow-auto p-4">
        <div className={`flex items-start gap-2 rounded-lg border px-3 py-2 ${banner}`}>
          <ShieldCheck size={16} className="mt-0.5 shrink-0 text-slate-500" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-800">
              {heading} · {report.basis}
            </p>
            <p className="mt-0.5 text-[11px] leading-snug text-slate-600">{report.summary}</p>
            <p className="mt-1 text-[11px] leading-snug text-slate-500">{report.region.note}</p>
          </div>
        </div>

        {report.verdict !== "not-covered" && (
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            {COUNT_CHIPS.map(([key, label, tone]) => (
              <span
                key={key}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5"
              >
                <span className="text-slate-500">{label}</span>
                <span className={`font-semibold tabular-nums ${tone}`}>{report.counts[key]}</span>
              </span>
            ))}
          </div>
        )}

        {report.verdict === "not-covered" ? (
          <div className="rounded-lg border border-slate-200 p-3 text-xs leading-relaxed text-slate-600">
            No checks are run for {report.region.name}. The stated basis above is printed on the
            drawing cover; check the design against the official sources below.
          </div>
        ) : (
          <div className="space-y-4">
            {groups.map(([part, findings]) => (
              <section key={part}>
                <h3 className="mb-1.5 text-xs font-semibold text-slate-700">{part}</h3>
                <ul className="space-y-2">
                  {findings.map((finding) => (
                    <FindingCard key={finding.id} finding={finding} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 pt-3 text-[11px]">
          <span className="font-medium text-slate-500">Official sources</span>
          {report.region.links.map((link) => (
            <a
              key={link.url}
              href={link.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-blue-600 hover:underline"
            >
              {link.label} <ExternalLink size={11} />
            </a>
          ))}
        </div>
        <p className="text-[11px] leading-snug text-slate-400">
          These are design-stage checks against the cited provisions, not a compliance
          determination. Confirm the design with your building control body before construction.
        </p>
      </div>
    </div>
  );
}
