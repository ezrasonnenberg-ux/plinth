"use client";

import { X } from "lucide-react";

/**
 * Contextual help. The panel always says where you are right now, then
 * explains the part of the interface you are looking at – so a user never has
 * to leave the screen to find out what a button does.
 */

export interface HelpSection {
  id: string;
  title: string;
  intro?: string;
  steps: string[];
}

export const HELP_SECTIONS: HelpSection[] = [
  {
    id: "start",
    title: "Your first design",
    intro: "Start here if you have never opened the editor before.",
    steps: [
      "On the home page, press New project and answer the brief: residential or commercial, how many storeys, bedrooms or offices, bathrooms or washrooms, and the total floor area. Plinth draws a starter layout to match – slab, walls, a door and a window per room, a light in every room and a roof.",
      "Click any element in the 3D view to select it. Its parameters appear in the Properties tab on the right.",
      "Change a value (height, position, type) and the geometry regenerates immediately – the model is data, the mesh is just a view.",
      "Press W and click two points to draw a wall; click again to keep the chain going. Esc ends it.",
      "Switch to Plan for a floor plan cut 1.2 m above the active level, then back to 3D.",
      "Open Schedules for quantities computed from your model, and Drawing set to issue the whole set – plans, sections, elevations, schedules and services – as SVG, HTML or DXF.",
      "In a hurry? Open the Assistant tab on the right and describe the change in plain language – it is given the brief as context, so it knows what the building is meant to be.",
      "Everything saves to the database by itself – the header shows Saved, Unsaved changes or Save failed.",
    ],
  },
  {
    id: "tools",
    title: "The tool rail (left edge)",
    intro: "Pick a tool here, or press its shortcut key. The options bar above the model changes to match the tool.",
    steps: [
      "Select (V) – click an element to select it. Drag to orbit, right-drag to pan, scroll to zoom.",
      "Wall (W) – click the start point, then click again to continue the chain. Hold Shift for an orthogonal lock. Esc finishes.",
      "Column (C) – click to place a column on the active level. The options bar picks its catalogue type (concrete pillar, steel post, timber post …).",
      "Beam / joint item (I) – the options bar switches between Beam and Joint. Beam: click the start and end points to run a member, with the catalogue type, soffit height and rise (0 for a straight member, positive to arch it) in the options bar. Joint: click to drop a plate, cleat or bracket.",
      "Floor (F) – click the corners, then click the first corner (or press Enter) to close the outline.",
      "Roof (R) – the same corner tool, but it builds a hipped roof using the rise and overhang in the options bar.",
      "Room (O) – click the corners of a region and close the outline. The new room is selected and the cursor lands in its name field: type what the space is (“Lounge”, “Bedroom 2”) and press Enter. The name then labels the region in the 3D view, on the floor plans and issued sheets, on the storey map and in the room schedule.",
      "Door (D) and Window (N) – hover a wall: the preview is green when the opening fits, red with a written reason when it does not.",
      "Run (P) – route a pipe, duct or cable: click points along the way, hold Shift for an orthogonal lock. The preview sits at the run elevation shown in the options bar and falls by the given percentage; Enter or clicking the last point finishes, Esc cancels.",
      "Device (E) – wall-hosted devices (sockets, switches, basins, boilers) snap onto the wall under the cursor; free-standing ones (lights, drains, heaters) place where you click. The height in the options bar is measured from the level.",
      "The type list in the options bar follows the discipline lens (Electrical, Plumbing …), and picking a service tool from the Architecture lens switches the lens to All so the new element is visible. Set the lens back whenever you like – nothing is deleted.",
      "Measure (M) – click points on the active level plane: the tape snaps to endpoints and the grid and reports the segment and running total. Esc clears it.",
      "Right-click (without dragging) on the model for quick actions: isolate the element's discipline, hide the element, zoom to it, or show everything again. Right-click empty space for zoom-to-fit and show-everything.",
      "Del deletes the selection (and anything hosted on it). Ctrl+Z and Ctrl+Shift+Z undo and redo.",
    ],
  },
  {
    id: "views",
    title: "Views, levels and cutting",
    intro: "Everything here changes how the model is displayed – never the model itself.",
    steps: [
      "3D / Plan in the header switches between a perspective view and an orthographic floor plan.",
      "The buttons next to it zoom to fit the whole model, show or hide the storey map, and show or hide the room labels (the tag icon) – a label floats over its room, drawn on top of the building so it reads from anywhere.",
      "Room labels follow the same rules as the model: other levels ghost or hide with the rest of the building, a hidden room hides its label, and a service lens fades the labels behind it.",
      "The chip at the top left of the model shows the active level and the view name, plus the cut height when one is active.",
      "In the Project tab, Other levels decides whether the levels you are not editing are shown, ghosted or hidden.",
      "The section cut slices the model horizontally so you can see inside; in Plan view it is fixed 1.2 m above the level – the conventional height for a floor plan.",
      "Section cuts in the Project tab clip the model on the X, Y or Z axis: drag the slider to move the cut, Flip swaps the retained side, and Face lets you click a surface to cut along its face. Section cuts apply to services too.",
      "The storey map at the bottom-right of the model is a live plan of the active level – click a level chip to jump, a discipline chip to isolate, or an element on the map to select it. Rooms are tinted and named on the map too. The map pin in the header shows or hides it.",
      "Saved views in the Project tab store the camera together with the view mode, cut height, section cuts, lens and hidden elements. Click the camera icon on a saved view to restore it.",
      "The Systems tab lists the active level's services as Level → Discipline → Type → Instance: the eye isolates a discipline (the building ghosts behind it) and the crosshair zooms to it.",
      "Snap and the grid size are also in the Project tab – Shift locks the cursor to horizontal or vertical while drawing.",
    ],
  },
  {
    id: "header",
    title: "The header (top bar)",
    intro: "Project-level actions live here.",
    steps: [
      "Click the project name to rename it – it saves with the model.",
      "The save badge tells you whether the last change reached the database.",
      "Undo and redo step through your edit history (they grey out when there is nothing to step through).",
      "The download icon exports the raw model as JSON; the IFC button exports an IFC 4 file that opens in any IFC-compatible tool or viewer.",
      "Drawing set opens the issued sheet set: cover & index, plans, sections, elevations, schedules and services. Schedules opens the quantity tables. Checks opens the building regulations checks for the project region. Opening one closes the others so they never stack.",
      "The panel icon at the far right shows or hides the side panel – hide it and the model gets the whole screen.",
      "The arrow at the far left takes you back to the project list – your work is already saved.",
    ],
  },
  {
    id: "properties",
    title: "The Properties tab",
    intro: "Selected an element? This is where you edit it.",
    steps: [
      "Type parameters are shared by every element of that type – changing the wall type changes thickness and colour everywhere.",
      "Instance parameters affect only the selected element: level, height, position, offsets.",
      "Computed values (length, area, volume) update as you edit, so you can see the cost of a change immediately.",
      "The level dropdown moves the element – and anything hosted on it – to another storey.",
      "A selected room shows its name (edit it inline, the label updates as you type), its level, and the computed area and perimeter of its outline.",
      "Click the Properties tab again, or the panel icon at the top right of the header, to hide the panel and give the model the full width.",
      "While collapsed, the slim rail on the right has one button per panel – a blue dot on the Properties button means an element is selected.",
      "With nothing selected, this tab shows the model summary and the keyboard shortcuts.",
      "Element data (JSON) at the bottom is the raw record, the same thing that gets saved and exported.",
    ],
  },
  {
    id: "project",
    title: "The Project tab",
    intro: "Levels, display options and a browser for everything in the model.",
    steps: [
      "Building regulations: choose the UK nation the project is checked against. It is chosen when the project is created and can be changed here; Scotland and Northern Ireland are not covered yet, so no result is reported for them.",
      "Project brief: the brief the project was created from. Edit it here (use, storeys, rooms, floor area) and it saves with the project and goes to the assistant as context; changing it does not redraw the model. Add one to a blank-canvas project, or delete it with the bin icon.",
      "Levels: click the dot to make a level active, rename it inline, set its elevation, add or delete it.",
      "Deleting a level asks for confirmation when it would remove modelled elements.",
      "Other levels controls how the rest of the building is displayed while you work on one level.",
      "Snap to grid and the grid size control drawing precision.",
      "Project browser lists every element as a tag (W-01, D-02, RM-01 …); rooms show their name instead of the mark. Click a tag to select and edit that element.",
      "Clicking the Project tab while it is open hides the whole side panel; the header button and the icons on the collapsed rail bring it back.",
    ],
  },
  {
    id: "sheets",
    title: "The drawing set",
    intro: "A deliverable, not a screenshot – every sheet is generated from the live model.",
    steps: [
      "G-001 is the cover: key plan, drawing index and the issue information for the whole set.",
      "A-101… are floor plans – one per level with fabric: merged wall outlines, door swings, window symbols, columns, beams (dashed, they sit overhead), joint items, dimensions, tags, section markers and the room names with their areas.",
      "A-201… are the two sections through the middle of the footprint; A-301… the four exterior elevations; A-401… the schedules; A-501… service plans (only when devices or runs exist).",
      "The index on the left lists every sheet – click one, or use ← / → to step through the set.",
      "Issue information (project number, revision, issue date, status, author, revision note) prints in every title block and on the cover, and saves with the project.",
      "Sheet SVG downloads the sheet on screen; Set HTML downloads the whole set as a multi-page A3 file; DXF downloads every sheet as DXF R12 linework, one layer per sheet.",
      "Print set opens the whole set in a new tab and sends it to the printer – one sheet per page. Print sheet sends only the sheet on screen.",
      "Edit the model, reopen the set, and every line, dimension and schedule has already updated.",
    ],
  },
  {
    id: "schedules",
    title: "Schedules and quantities",
    intro: "The “I” in BIM: data queried from the model, not measured from geometry.",
    steps: [
      "KPIs at the top give wall area, wall volume, floor area, slab volume, the opening count and the number and total area of the rooms.",
      "Wall schedule: length, height, net area (openings subtracted) and volume per wall.",
      "Column, beam and joint schedules: one row per element with its catalogue type, size and level – the column schedule names the pillar type, the beam schedule gives the span, true length, section and rise, and the joint schedule the plan position, height and rotation.",
      "Door & window schedule groups identical openings and counts them.",
      "Roof schedule gives footprint, eaves, surface area and rise.",
      "Room schedule lists every named room with its mark, level, floor area and perimeter – and the total area.",
      "CSV downloads every table for a spreadsheet or a cost estimate.",
      "Tables with no rows mean nothing of that category has been modelled yet.",
    ],
  },
  {
    id: "checks",
    title: "Building regulations checks",
    intro: "Design-stage checks against the regulations of the project's region — gated by how much of that region Plinth covers.",
    steps: [
      "Open Checks from the header. The region is the one chosen for the project (Project tab → Building regulations).",
      "England runs the full set: statutory checks and the checks whose thresholds come from the Approved Documents. Every finding names the regulation and, where one applies, the guidance it comes from.",
      "Wales is checked against the legislation alone. Checks that need Approved Document guidance report a missing input rather than a pass or a fail until the Welsh guidance set is loaded.",
      "Scotland and Northern Ireland are refused: no part of the design is reported as passing. The drawing cover still states the basis, and official sources are linked in the panel.",
      "A storey with nothing to inspect is marked not applicable, never pass — so an empty model cannot look compliant.",
      "These are design-stage checks, not a compliance determination. Confirm the design with your building control body.",
    ],
  },
  {
    id: "ai",
    title: "The AI assistant",
    intro:
      "A chat tab that can build and edit the model for you, using the LLM provider and API key of your choice.",
    steps: [
      "Open the Assistant tab in the right-hand panel, next to Properties and Project.",
      "Open the settings (gear icon) once: pick a provider preset – OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, or a local OpenAI-compatible server such as Ollama or LM Studio – then set the model name and your API key.",
      "Your settings, including the API key, are stored only in this browser and sent with each request. Prefer keeping keys on the server? Put them in .env.local instead (LLM_PROVIDER, LLM_MODEL, LLM_BASE_URL, LLM_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY or GEMINI_API_KEY) and leave the key field empty.",
      "Ask in plain language – for example “add a 4 × 3 m room in the corner with a door”, “add a 2 × 2 bathroom named Bathroom”, “make all walls on Level 1 2.8 m tall”, or “rename the lounge to Living room”.",
      "The assistant answers with a list of proposed changes, previewed against the live model. Nothing touches the model until you press Apply; Discard throws the proposal away.",
      "Turn on Apply automatically in settings to skip the confirmation for additions and edits – change sets that contain deletions always show the preview first.",
      "Every applied change set is a single undo step (Ctrl+Z) and saves automatically like any manual edit, so marks, schedules, sheets and IFC exports all stay in sync.",
    ],
  },
  {
    id: "shortcuts",
    title: "Keyboard reference",
    steps: [
      "V select · W wall · C column · I beam / joint item · F floor · R roof · O room · D door · N window · P run · E device.",
      "Shift – orthogonal lock while drawing.",
      "Enter or Esc – finish or cancel the current sketch.",
      "Del – delete the selection.",
      "Ctrl+Z undo · Ctrl+Shift+Z redo.",
      "? opens this help from anywhere; Esc closes it, then any open panel, then the current tool.",
      "Arrow keys nudge a focused number field up and down by one step.",
    ],
  },
];

interface Props {
  section: string;
  context: string;
  onSection: (id: string) => void;
  onClose: () => void;
}

export default function HelpPanel({ section, context, onSection, onClose }: Props) {
  const active = HELP_SECTIONS.find((s) => s.id === section) ?? HELP_SECTIONS[0];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Help"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[86vh] w-full max-w-4xl overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <nav className="w-52 shrink-0 overflow-y-auto border-r border-slate-200 bg-slate-50 p-3">
          <p className="px-2 pb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Help topics
          </p>
          <ul className="space-y-0.5">
            {HELP_SECTIONS.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onSection(s.id)}
                  className={`w-full rounded-md px-2 py-1.5 text-left text-[13px] transition ${
                    s.id === active.id
                      ? "bg-blue-600 font-medium text-white"
                      : "text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                  }`}
                >
                  {s.title}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0 flex-1 overflow-y-auto p-6">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-blue-600">{context}</p>
              <h2 className="mt-1 text-xl font-semibold tracking-tight text-slate-900">
                {active.title}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close help"
              className="rounded-md p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            >
              <X size={18} />
            </button>
          </div>

          {active.intro && (
            <p className="mt-3 text-sm leading-relaxed text-slate-600">{active.intro}</p>
          )}

          <ol className="mt-4 space-y-3">
            {active.steps.map((s, i) => (
              <li key={i} className="flex gap-3 text-sm leading-relaxed text-slate-700">
                <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-blue-600 text-[11px] font-semibold text-white">
                  {i + 1}
                </span>
                <span>{s}</span>
              </li>
            ))}
          </ol>

          <p className="mt-6 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
            Press <kbd className="rounded border border-slate-200 bg-white px-1 font-mono">Esc</kbd> to
            close this help, or{" "}
            <kbd className="rounded border border-slate-200 bg-white px-1 font-mono">?</kbd> to open it
            again from anywhere.
          </p>
        </div>
      </div>
    </div>
  );
}
