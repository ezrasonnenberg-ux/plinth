import Link from "next/link";

/** A 404 that always offers a way out – never a dead end. */
export default function NotFound() {
  return (
    <main className="grid min-h-screen place-items-center bg-slate-50 px-6">
      <div className="max-w-md text-center">
        <p className="text-sm font-semibold uppercase tracking-wider text-blue-600">404</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">
          That project is not here
        </h1>
        <p className="mt-3 leading-relaxed text-slate-600">
          It may have been deleted, or the link may be incomplete. Nothing has been lost – your
          projects are one click away.
        </p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <Link
            href="/"
            className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-blue-700"
          >
            Back to projects
          </Link>
          <Link
            href="/"
            className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
          >
            Start a new design
          </Link>
        </div>
      </div>
    </main>
  );
}
