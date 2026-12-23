"use client";

import Link from "next/link";

/**
 * Route error boundary: a failed render must never strand the user. Offers a
 * retry (re-runs the failed render) and a way back to the project list.
 */
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="grid min-h-screen place-items-center bg-slate-50 px-6">
      <div className="max-w-md text-center">
        <p className="text-sm font-semibold uppercase tracking-wider text-rose-600">Something broke</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">
          We could not open that screen
        </h1>
        <p className="mt-3 leading-relaxed text-slate-600">
          The page failed to load. Your saved work is untouched in the database – try again, or go
          back to the project list.
        </p>
        {error?.digest && (
          <p className="mt-2 font-mono text-xs text-slate-400">Reference: {error.digest}</p>
        )}
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={reset}
            className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-blue-700"
          >
            Try again
          </button>
          <Link
            href="/"
            className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
          >
            Back to projects
          </Link>
        </div>
      </div>
    </main>
  );
}
