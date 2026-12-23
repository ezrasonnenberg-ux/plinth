import type { BimModel, OpeningEl, Vec2, WallEl } from "./types";
import {
  computeMarks,
  isColumn,
  isOpening,
  isRoof,
  isSlab,
  isWall,
  wallTypeOf,
} from "./types";
import {
  layoutOpenings,
  openingBox,
  openingsByHost,
  offsetPolygon,
  polygonCentroid,
  wallExtensions,
  wallVector,
} from "./rules";

/**
 * IFC 4 (STEP / ISO-10303-21) export.
 *
 * The model is already structured data, so exporting is a pure translation:
 * parametric elements -> IFC entities with placements and swept solids.
 * Openings become IFCOPENINGELEMENTs voided from their host wall, with doors
 * and windows filling them (RelVoidsElement / RelFillElement), which is what
 * makes the file behave like a real BIM model in any IFC-compatible tool.
 *
 * Attribute lists were verified against the IFC4 schema with IfcOpenShell.
 */

const B64 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";

function hash32(seed: string, salt: number): number {
  let h = (0x811c9dc5 ^ salt) >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193) >>> 0;
    h = (h + ((h << 13) | (h >>> 19))) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/** Deterministic 22-character compressed IFC global id for a seed string. */
function ifcGuid(seed: string): string {
  const hex =
    hash32(seed, 1).toString(16).padStart(8, "0") +
    hash32(seed, 2).toString(16).padStart(8, "0") +
    hash32(seed, 3).toString(16).padStart(8, "0") +
    hash32(seed, 4).toString(16).padStart(8, "0");
  let bits = "0000";
  for (let i = 0; i < 32; i++) bits += parseInt(hex[i], 16).toString(2).padStart(4, "0");
  let out = "";
  for (let i = 0; i < 132; i += 6) out += B64[parseInt(bits.slice(i, i + 6), 2)];
  // IfcGloballyUniqueId is a STRING – it must be quoted in the STEP file.
  return `'${out}'`;
}

const num = (v: number) => (Math.abs(v) < 1e-9 ? 0 : v).toFixed(6);
const q = (v: string) => `'${v.replace(/'/g, "''")}'`;

class Writer {
  private lines: string[] = [];
  private n = 0;
  e(entity: string, args: string): number {
    this.n += 1;
    this.lines.push(`#${this.n}=${entity}(${args});`);
    return this.n;
  }
  render(header: string[]): string {
    return [
      "ISO-10303-21;",
      "HEADER;",
      ...header,
      "ENDSEC;",
      "DATA;",
      ...this.lines,
      "ENDSEC;",
      "END-ISO-10303-21;",
      "",
    ].join("\n");
  }
}

type Pt3 = [number, number, number];

export function modelToIfc(model: BimModel, projectName: string): string {
  const w = new Writer();
  const stamp = Math.floor(Date.now() / 1000);
  const marks = computeMarks(model);
  const hosted = openingsByHost(model);
  const levels = [...model.levels].sort((a, b) => a.elevation - b.elevation);

  // ---------------------------------------------------------------- actors, units, context
  const person = w.e("IFCPERSON", `$,$,'Plinth',$,$,$,$,$`);
  const org = w.e("IFCORGANIZATION", `$,'Plinth',$,$,$`);
  const pao = w.e("IFCPERSONANDORGANIZATION", `#${person},#${org},$`);
  const app = w.e("IFCAPPLICATION", `#${org},'1.0','Plinth','PLINTH'`);
  const oh = w.e("IFCOWNERHISTORY", `#${pao},#${app},$,.ADDED.,$,$,$,${stamp}`);

  const uLen = w.e("IFCSIUNIT", `*,.LENGTHUNIT.,$,.METRE.`);
  const uAng = w.e("IFCSIUNIT", `*,.PLANEANGLEUNIT.,$,.RADIAN.`);
  const uArea = w.e("IFCSIUNIT", `*,.AREAUNIT.,$,.SQUARE_METRE.`);
  const uVol = w.e("IFCSIUNIT", `*,.VOLUMEUNIT.,$,.CUBIC_METRE.`);
  const units = w.e("IFCUNITASSIGNMENT", `((#${uLen},#${uAng},#${uArea},#${uVol}))`);

  const p0 = w.e("IFCCARTESIANPOINT", `(0.,0.,0.)`);
  const zDir = w.e("IFCDIRECTION", `(0.,0.,1.)`);
  const xDir = w.e("IFCDIRECTION", `(1.,0.,0.)`);
  const idAxis = w.e("IFCAXIS2PLACEMENT3D", `#${p0},#${zDir},#${xDir}`);
  const ctx = w.e(
    "IFCGEOMETRICREPRESENTATIONCONTEXT",
    `'Model','Model',3,1.0E-5,#${idAxis},$`,
  );
  const project = w.e(
    "IFCPROJECT",
    `${ifcGuid("project")},#${oh},${q(projectName)},$,$,$,$,(#${ctx}),#${units}`,
  );

  // ---------------------------------------------------------------- spatial structure
  const sitePl = w.e("IFCLOCALPLACEMENT", `$,#${idAxis}`);
  const site = w.e(
    "IFCSITE",
    `${ifcGuid("site")},#${oh},'Site',$,$,#${sitePl},$,$,.ELEMENT.,$,$,$,$,$`,
  );
  const bldPl = w.e("IFCLOCALPLACEMENT", `#${sitePl},#${idAxis}`);
  const building = w.e(
    "IFCBUILDING",
    `${ifcGuid("building")},#${oh},'Building',$,$,#${bldPl},$,$,.ELEMENT.,$,$,$`,
  );

  const storeyIds: number[] = [];
  const storeyPlacement = new Map<string, number>();
  const storeyEntity = new Map<string, number>();
  const contained = new Map<string, number[]>();
  for (const lv of levels) {
    const pt = w.e("IFCCARTESIANPOINT", `(0.,0.,${num(lv.elevation)})`);
    const ax = w.e("IFCAXIS2PLACEMENT3D", `#${pt},#${zDir},#${xDir}`);
    const pl = w.e("IFCLOCALPLACEMENT", `#${bldPl},#${ax}`);
    const id = w.e(
      "IFCBUILDINGSTOREY",
      `${ifcGuid("storey:" + lv.id)},#${oh},${q(lv.name)},$,$,#${pl},$,$,.ELEMENT.,${num(lv.elevation)}`,
    );
    storeyIds.push(id);
    storeyPlacement.set(lv.id, pl);
    storeyEntity.set(lv.id, id);
    contained.set(lv.id, []);
  }

  w.e("IFCRELAGGREGATES", `${ifcGuid("agg:project")},#${oh},$,$,#${project},(#${site})`);
  w.e("IFCRELAGGREGATES", `${ifcGuid("agg:site")},#${oh},$,$,#${site},(#${building})`);
  w.e(
    "IFCRELAGGREGATES",
    `${ifcGuid("agg:building")},#${oh},$,$,#${building},(${storeyIds.map((s) => `#${s}`).join(",")})`,
  );

  // ---------------------------------------------------------------- helpers
  const downDir = w.e("IFCDIRECTION", `(0.,0.,-1.)`);

  const placeAt = (levelId: string, x: number, y: number, z: number, refDir?: string) => {
    const pt = w.e("IFCCARTESIANPOINT", `(${num(x)},${num(y)},${num(z)})`);
    const rd = refDir ? w.e("IFCDIRECTION", refDir) : xDir;
    const ax = w.e("IFCAXIS2PLACEMENT3D", `#${pt},#${zDir},#${rd}`);
    return w.e("IFCLOCALPLACEMENT", `#${storeyPlacement.get(levelId)!},#${ax}`);
  };

  const shapeOf = (profileId: number, depth: number, dirId: number) => {
    const solid = w.e(
      "IFCEXTRUDEDAREASOLID",
      `#${profileId},#${idAxis},#${dirId},${num(depth)}`,
    );
    const rep = w.e("IFCSHAPEREPRESENTATION", `#${ctx},'Body','SweptSolid',(#${solid})`);
    return w.e("IFCPRODUCTDEFINITIONSHAPE", `$,$,(#${rep})`);
  };

  const rectProfile = (width: number, depth: number) =>
    w.e("IFCRECTANGLEPROFILEDEF", `.AREA.,$,$,${num(width)},${num(depth)}`);

  function writeOpening(
    o: OpeningEl,
    wall: WallEl,
    levelId: string,
    wallId: number,
    thickness: number,
    ux: number,
    uz: number,
  ) {
    const mark = marks.get(o.id) ?? o.id;
    const { sill, h } = openingBox(o, wall);
    if (h < 0.1 || o.width < 0.1) return;
    const cx = wall.start[0] + ux * o.offset;
    const cz = wall.start[1] + uz * o.offset;
    const ref = `(${num(ux)},0.,${num(uz)})`;

    // the void: cuts right through the wall
    const openPl = placeAt(levelId, cx, cz, sill, ref);
    const openPds = shapeOf(rectProfile(o.width, thickness + 0.2), h, zDir);
    const opening = w.e(
      "IFCOPENINGELEMENT",
      `${ifcGuid(o.id)},#${oh},${q(mark)},$,$,#${openPl},#${openPds},${q(o.id)},.OPENING.`,
    );
    w.e("IFCRELVOIDSELEMENT", `${ifcGuid("void:" + o.id)},#${oh},$,$,#${wallId},#${opening}`);

    // the filling element (door leaf / window glazing)
    const leafW = Math.max(0.1, o.width - 0.04);
    const leafH = Math.max(0.1, h - 0.04);
    const leafPl = placeAt(levelId, cx, cz, sill + 0.02, ref);
    const leafPds = shapeOf(rectProfile(leafW, 0.06), leafH, zDir);
    const leaf =
      o.type === "door"
        ? w.e(
            "IFCDOOR",
            `${ifcGuid("leaf:" + o.id)},#${oh},${q(mark)},$,$,#${leafPl},#${leafPds},${q(o.id)},${num(
              o.height,
            )},${num(o.width)},.DOOR.,.SINGLE_SWING_RIGHT.,$`,
          )
        : w.e(
            "IFCWINDOW",
            `${ifcGuid("leaf:" + o.id)},#${oh},${q(mark)},$,$,#${leafPl},#${leafPds},${q(o.id)},${num(
              o.height,
            )},${num(o.width)},.WINDOW.,$,$`,
          );
    w.e("IFCRELFILLSELEMENT", `${ifcGuid("fill:" + o.id)},#${oh},$,$,#${opening},#${leaf}`);
  }

  function polygonProfile(points: Vec2[]): number {
    const ids = points.map((p) => w.e("IFCCARTESIANPOINT", `(${num(p[0])},${num(p[1])})`));
    ids.push(ids[0]); // closed loop
    const pl = w.e("IFCPOLYLINE", `(${ids.map((i) => `#${i}`).join(",")})`);
    return w.e("IFCARBITRARYCLOSEDPROFILEDEF", `.AREA.,$,#${pl}`);
  }

  /** Hip roof as an IFCFACETEDBREP: triangles to the apex plus the base. */
  function facetedRoof(points: Vec2[], overhang: number, rise: number): number {
    const poly = offsetPolygon(points, overhang);
    const c = polygonCentroid(poly);
    const interior: Pt3 = [c[0], c[1], rise * 0.4];
    const baseIds = poly.map((p) => w.e("IFCCARTESIANPOINT", `(${num(p[0])},${num(p[1])},0.)`));
    const apexId = w.e("IFCCARTESIANPOINT", `(${num(c[0])},${num(c[1])},${num(rise)})`);
    const faces: number[] = [];

    const addFace = (coords: Pt3[], ids: number[]) => {
      const [a, b, d] = coords;
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      const fc: Pt3 = [
        (a[0] + b[0] + d[0]) / 3,
        (a[1] + b[1] + d[1]) / 3,
        (a[2] + b[2] + d[2]) / 3,
      ];
      const dot =
        nx * (fc[0] - interior[0]) + ny * (fc[1] - interior[1]) + nz * (fc[2] - interior[2]);
      const order = dot >= 0 ? ids : [...ids].reverse();
      const loop = w.e("IFCPOLYLOOP", `(${order.map((i) => `#${i}`).join(",")})`);
      const bound = w.e("IFCFACEBOUND", `#${loop},.T.`);
      faces.push(w.e("IFCFACE", `(#${bound})`));
    };

    for (let i = 0; i < poly.length; i++) {
      const j = (i + 1) % poly.length;
      addFace(
        [
          [poly[i][0], poly[i][1], 0],
          [poly[j][0], poly[j][1], 0],
          [c[0], c[1], rise],
        ],
        [baseIds[i], baseIds[j], apexId],
      );
    }
    addFace(
      poly.map((p) => [p[0], p[1], 0] as Pt3),
      baseIds,
    );

    const shell = w.e("IFCCLOSEDSHELL", `(${faces.map((f) => `#${f}`).join(",")})`);
    const brep = w.e("IFCFACETEDBREP", `#${shell}`);
    const rep = w.e("IFCSHAPEREPRESENTATION", `#${ctx},'Body','Faceted_Brep',(#${brep})`);
    return w.e("IFCPRODUCTDEFINITIONSHAPE", `$,$,(#${rep})`);
  }

  // ---------------------------------------------------------------- elements
  for (const lv of levels) {
    const walls = model.elements.filter((e): e is WallEl => isWall(e) && e.levelId === lv.id);

    for (const el of model.elements) {
      if (el.levelId !== lv.id) continue;
      const mark = marks.get(el.id) ?? el.id;
      const push = (id: number) => contained.get(lv.id)!.push(id);

      if (isWall(el)) {
        const t = wallTypeOf(el).thickness;
        const { ux, uz, len } = wallVector(el);
        const [e0, e1] = wallExtensions(el, walls);
        const L = len + e0 + e1;
        if (L < 0.01 || el.height <= 0.01) continue;
        const pl = placeAt(
          lv.id,
          el.start[0] - ux * e0,
          el.start[1] - uz * e0,
          0,
          `(${num(ux)},0.,${num(uz)})`,
        );
        const pds = shapeOf(rectProfile(L, t), el.height, zDir);
        const id = w.e(
          "IFCWALL",
          `${ifcGuid(el.id)},#${oh},${q(mark)},$,$,#${pl},#${pds},${q(el.id)},.STANDARD.`,
        );
        push(id);
        for (const o of layoutOpenings(el, hosted.get(el.id) ?? [])) {
          writeOpening(o, el, lv.id, id, t, ux, uz);
        }
      } else if (isColumn(el)) {
        if (el.width <= 0.01 || el.depth <= 0.01 || el.height <= 0.01) continue;
        const pl = placeAt(lv.id, el.position[0], el.position[1], 0);
        const pds = shapeOf(rectProfile(el.width, el.depth), el.height, zDir);
        const id = w.e(
          "IFCCOLUMN",
          `${ifcGuid(el.id)},#${oh},${q(mark)},$,$,#${pl},#${pds},${q(el.id)},.COLUMN.`,
        );
        push(id);
      } else if (isSlab(el)) {
        if (el.points.length < 3 || el.thickness <= 0.01) continue;
        const pl = placeAt(lv.id, 0, 0, 0);
        const pds = shapeOf(polygonProfile(el.points), el.thickness, downDir);
        const id = w.e(
          "IFCSLAB",
          `${ifcGuid(el.id)},#${oh},${q(mark)},$,$,#${pl},#${pds},${q(el.id)},.FLOOR.`,
        );
        push(id);
      } else if (isRoof(el)) {
        if (el.points.length < 3 || el.rise <= 0.01) continue;
        const pl = placeAt(lv.id, 0, 0, 0);
        const pds = facetedRoof(el.points, el.overhang, el.rise);
        const id = w.e(
          "IFCSLAB",
          `${ifcGuid(el.id)},#${oh},${q(mark)},$,$,#${pl},#${pds},${q(el.id)},.ROOF.`,
        );
        push(id);
      }
    }
  }

  // one containment relationship per storey, so elements sit on the right level
  for (const lv of levels) {
    const ids = contained.get(lv.id) ?? [];
    if (!ids.length) continue;
    const storeyId = storeyEntity.get(lv.id);
    if (!storeyId) continue;
    w.e(
      "IFCRELCONTAINEDINSPATIALSTRUCTURE",
      `${ifcGuid("contain:" + lv.id)},#${oh},$,$,(${ids.map((id) => `#${id}`).join(",")}),#${storeyId}`,
    );
  }

  const now = new Date();
  const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate(),
  ).padStart(2, "0")}T${String(now.getHours()).padStart(2, "0")}:${String(
    now.getMinutes(),
  ).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;

  return w.render([
    "FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');",
    `FILE_NAME('${q(`${projectName || "model"}.ifc`).slice(1, -1)}','${iso}',('Plinth'),('Plinth'),'Plinth 1.0','Plinth','');`,
    "FILE_SCHEMA(('IFC4'));",
  ]);
}
