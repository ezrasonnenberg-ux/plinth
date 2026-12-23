"use client";

import { useState, type ReactNode } from "react";

const fmt = (v: number) => String(Number(v.toFixed(3)));

export function NumberField({
  label,
  value,
  onChange,
  unit = "m",
  step = 0.1,
  min,
  inline = false,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  unit?: string;
  step?: number;
  min?: number;
  inline?: boolean;
}) {
  const [text, setText] = useState("");
  const [focus, setFocus] = useState(false);

  const emit = (n: number) => onChange(min !== undefined ? Math.max(min, n) : n);

  const input = (
    <div className="relative">
      <input
        type="text"
        inputMode="decimal"
        value={focus ? text : fmt(value)}
        onFocus={(e) => {
          setText(fmt(value));
          setFocus(true);
          e.currentTarget.select();
        }}
        onChange={(e) => {
          setText(e.target.value);
          const n = parseFloat(e.target.value.replace(",", "."));
          if (Number.isFinite(n)) emit(n);
        }}
        onBlur={() => setFocus(false)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const n = Number((value + (e.key === "ArrowUp" ? step : -step)).toFixed(4));
            emit(n);
            setText(fmt(min !== undefined ? Math.max(min, n) : n));
          }
        }}
        className={`rounded-md border border-slate-200 bg-white py-1 pl-2 text-right text-[13px] tabular-nums text-slate-800 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 ${
          unit ? "pr-7" : "pr-2"
        } ${inline ? "w-24" : "w-full"}`}
      />
      {unit && (
        <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-slate-400">
          {unit}
        </span>
      )}
    </div>
  );

  if (inline) {
    return (
      <label className="flex items-center gap-2 text-xs text-slate-500">
        <span>{label}</span>
        {input}
      </label>
    );
  }
  return (
    <label className="grid grid-cols-[1fr_96px] items-center gap-2 text-xs text-slate-500">
      <span>{label}</span>
      {input}
    </label>
  );
}

export function SelectField({
  label,
  value,
  options,
  onChange,
  inline = false,
}: {
  label?: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  inline?: boolean;
}) {
  const select = (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`rounded-md border border-slate-200 bg-white px-2 py-1 text-[13px] text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 ${
        inline ? "w-auto max-w-56" : "w-full"
      }`}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
  if (!label) return select;
  if (inline) {
    return (
      <label className="flex items-center gap-2 text-xs text-slate-500">
        <span>{label}</span>
        {select}
      </label>
    );
  }
  return (
    <label className="grid grid-cols-[1fr_160px] items-center gap-2 text-xs text-slate-500">
      <span>{label}</span>
      {select}
    </label>
  );
}

export function ReadOnly({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="grid grid-cols-[1fr_auto] items-center gap-2 text-xs text-slate-500">
      <span>{label}</span>
      <span className="text-[13px] tabular-nums text-slate-800">{value}</span>
    </div>
  );
}

export function Section({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="border-b border-slate-100 px-4 py-3">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{title}</h3>
        {action}
      </div>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: ReactNode; title?: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          title={o.title}
          onClick={() => onChange(o.value)}
          className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
            value === o.value
              ? "bg-white text-slate-900 shadow-sm"
              : "text-slate-500 hover:text-slate-800"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-3.5 w-3.5 rounded border-slate-300 accent-blue-600"
      />
      {label}
    </label>
  );
}
