# Plinth

**Browser-based parametric building design.** Model the building once – a real
database of parametric elements – and let the 3D view, floor plans, sections,
elevations, schedules, quantities and issued drawings keep up with it.

Built with Next.js 16 (App Router), React 19, Three.js, Tailwind CSS 4 and
PostgreSQL (Drizzle ORM).

## What it does

- **A live BIM data model** – walls, doors, windows, columns, slabs, roofs and
  service runs are records with parameters and relationships (a door knows its
  host wall, a wall knows its level). The Three.js scene is regenerated from
  those records and is never the source of truth.
- **Parametric authoring** – raycast picking, grid and endpoint snapping, an
  orthogonal lock, ghost previews that validate placements, and unlimited
  undo/redo. Every tool edits the model, never the mesh.
- **One model, every view** – a perspective 3D viewport, an orthographic floor
  plan cut above the active level, and sections through the building, all
  projected from the same data.
- **Drawing sets on paper** – the model is projected to vector primitives and
  rendered as sheet SVG: cover, plans, sections, elevations, schedules and
  service plans. Exports as SVG, printable HTML and DXF, plus IFC 4 and JSON.
- **Live quantities and schedules** – wall lengths, areas and volumes, opening
  counts and roof areas are queries over the model, downloadable as CSV.
- **Services and disciplines** – pipes, ducts and cables with wall-hosted
  sockets and switches, isolated through the discipline lens.
- **Code compliance checks** – regional rule sets (`src/lib/code`) validate the
  model and report results in the checks panel.
- **Project brief** – a guided questionnaire builds a starting model from the
  brief, and templates open as complete editable buildings.
- **AI assistant** – describe a change in plain language (OpenAI, Anthropic,
  Google Gemini or any OpenAI-compatible endpoint) and the assistant proposes
  model edits for you to review and apply.
- **Autosave to PostgreSQL** – projects, levels and elements persist as you
  work, so the model is durable and portable.

## Getting started

Requirements: Node.js 20+ and a PostgreSQL database.

```bash
npm install
```

Create `.env.local` in the project root:

```bash
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/app_db
```

Create the tables from the Drizzle schema (`src/db/schema.ts`):

```bash
npx drizzle-kit push
```

Then start the dev server:

```bash
npm run dev
```

Open <http://localhost:3000>.

### Optional: AI assistant

The assistant is bring-your-own-key. Keys can be supplied through the AI panel
in the app or through server-side environment variables:

| Variable            | Used by                              |
| ------------------- | ------------------------------------ |
| `LLM_PROVIDER`      | default provider id                  |
| `LLM_MODEL`         | default model name                   |
| `LLM_BASE_URL`      | default base URL                     |
| `OPENAI_API_KEY`    | OpenAI                               |
| `ANTHROPIC_API_KEY` | Anthropic                            |
| `GEMINI_API_KEY`    | Google Gemini                        |
| `LLM_API_KEY`       | any provider / OpenAI-compatible API |

Without a key everything else in the app keeps working; only AI proposals are
unavailable.

## Scripts

| Command             | What it does                     |
| ------------------- | -------------------------------- |
| `npm run dev`       | start the dev server             |
| `npm run build`     | production build                 |
| `npm start`         | serve the production build       |
| `npm run lint`      | ESLint (Next core web vitals)     |
| `npm run typecheck` | `tsc --noEmit`                   |

## Project layout

```
src/
  app/                    App Router pages + API routes
    page.tsx              landing page + project workspace
    projects/[id]/page.tsx  the editor
    api/projects/         project CRUD (autosave)
    api/ai/               assistant config + chat
    api/health/           readiness probe
  components/             editor UI: Viewport, Editor, panels, dialogs
  db/                     Drizzle schema + pooled client
  lib/
    bim/                  the BIM core
      types.ts            parametric element + model types
      engine.ts           authoring engine: ops, selection, snapping, undo
      geometry.ts         building geometry from parameters
      ops.ts, opTypes.ts  the edit operation contract
      drawings/           sheet generation: plan, section, elevation, schedules
      quantities.ts       quantities derived from the model
      ifc.ts              IFC 4 export
      templates.ts        starter buildings
      brief.ts, briefModel.ts  brief -> model
      repo.ts             persistence
    code/                 jurisdiction rule sets + compliance checks
    ai/                   provider adapters, prompt, settings
```

## Licence

No licence file is included; all rights reserved by the author unless stated
otherwise.
