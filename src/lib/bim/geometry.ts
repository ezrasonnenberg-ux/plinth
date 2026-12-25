import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type {
  ColumnEl,
  ComponentEl,
  DeviceType,
  ItemType,
  Level,
  MemberEl,
  OpeningEl,
  RoofEl,
  ServiceDeviceEl,
  ServiceRunEl,
  SlabEl,
  Vec2,
  WallEl,
} from "./types";
import { deviceTypeOf, itemTypeOf, runTypeOf, systemDef, wallTypeOf } from "./types";
import type { DeviceAnchor, MemberArc } from "./rules";
import {
  layoutOpenings,
  memberArc,
  openingBox,
  offsetPolygon,
  polygonCentroid,
  runVertices,
  wallExtensions,
  wallVector,
} from "./rules";
import { getTextureSet, surfaceForWallType, type SurfaceId } from "./textures";

/**
 * Parametric geometry generators: BIM parameters in -> Three.js objects out.
 * Every call creates fresh geometry/materials, so editing a parameter simply
 * means "regenerate this element".
 */

const EDGE_COLOR = "#1f2937";

/**
 * Small-bore services (Ø16–25 mm conduits and pipes) are drawn with a
 * legibility floor: below this radius they would fall under a pixel wide at
 * typical floor distances and shimmer away.
 */
const MIN_RUN_RADIUS = 0.012;

/** Shared materials, keyed by appearance. */
const stdCache = new Map<string, THREE.MeshStandardMaterial>();
const edgeCache = new Map<string, THREE.LineBasicMaterial>();

/**
 * The matte, double-sided standard material used for every BIM solid.
 *
 * Materials are *shared* between elements by appearance: one material per
 * colour / setting instead of one per mesh. Per-element looks (x-ray, section
 * clipping, highlight) are applied by swapping to cached variants – see
 * `materialFor` – never by mutating a shared base material.
 */
function stdMat(color: string, overrides: THREE.MeshStandardMaterialParameters = {}) {
  const key = `${color}|${JSON.stringify(overrides)}`;
  const hit = stdCache.get(key);
  if (hit) return hit;
  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.9,
    metalness: 0,
    side: THREE.DoubleSide,
    clipShadows: true,
    ...overrides,
  });
  mat.userData.shared = true;
  stdCache.set(key, mat);
  return mat;
}

/**
 * Shared PBR material driven by a procedural texture set (albedo, bump,
 * roughness). Falls back to a flat `stdMat` outside the browser (SSR).
 */
function pbrMat(
  surface: SurfaceId,
  fallbackColor: string,
  overrides: THREE.MeshStandardMaterialParameters = {},
  tint = "#ffffff",
) {
  const tex = getTextureSet(surface);
  if (!tex) return stdMat(tint !== "#ffffff" ? tint : fallbackColor, overrides);
  const key = `pbr:${surface}|${tint}|${JSON.stringify(overrides)}`;
  const hit = stdCache.get(key);
  if (hit) return hit;
  const mat = new THREE.MeshStandardMaterial({
    color: tint,
    map: tex.map,
    bumpMap: tex.bumpMap,
    bumpScale: tex.bumpScale,
    roughnessMap: tex.roughnessMap,
    roughness: tex.roughness,
    metalness: tex.metalness,
    side: THREE.DoubleSide,
    clipShadows: true,
    ...overrides,
  });
  mat.userData.shared = true;
  stdCache.set(key, mat);
  return mat;
}

/** Material selector for structural catalogue items (steel, timber, concrete, masonry). */
function itemMat(type: ItemType) {
  if (type.material === "steel") {
    return stdMat(type.color, { metalness: 0.78, roughness: 0.34, envMapIntensity: 1.15 });
  }
  if (type.material === "timber") {
    return pbrMat("timber", type.color);
  }
  if (type.material === "masonry") {
    return pbrMat("block", type.color);
  }
  return pbrMat("concrete", type.color);
}

let glassCache: THREE.MeshPhysicalMaterial | null = null;
function glassMat() {
  if (glassCache) return glassCache;
  const mat = new THREE.MeshPhysicalMaterial({
    color: "#cfe6f7",
    transparent: true,
    opacity: 0.42,
    roughness: 0.06,
    metalness: 0.05,
    ior: 1.5,
    reflectivity: 0.9,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.45,
    side: THREE.DoubleSide,
    depthWrite: false,
    clipShadows: true,
  });
  mat.userData.shared = true;
  glassCache = mat;
  return mat;
}

/** Shared outline material for a given opacity. */
function edgeMaterial(opacity: number) {
  const key = String(opacity);
  const hit = edgeCache.get(key);
  if (hit) return hit;
  const mat = new THREE.LineBasicMaterial({ color: EDGE_COLOR, transparent: true, opacity });
  mat.userData.shared = true;
  edgeCache.set(key, mat);
  return mat;
}

/**
 * Add a thin dark outline to a mesh so solid edges stay legible under flat
 * lighting. `angle` is the crease threshold in degrees, `opacity` fades the line
 * colour. The outline is non-pickable so raycasts only ever hit the mesh itself.
 */
function addEdges(mesh: THREE.Mesh, angle = 25, opacity = 0.5) {
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(mesh.geometry, angle),
    edgeMaterial(opacity),
  );
  edges.raycast = () => {};
  mesh.add(edges);
}

// ------------------------------------------------------------------ material variants

let materialSeq = 0;
const variantCache = new Map<string, THREE.Material>();

export interface MaterialVariant {
  /** Opacity factor for ghosted (x-ray) rendering; null/undefined = opaque solid. */
  ghost?: number | null;
  /** Identity of the clipping plane set (plan cut + section cuts); "" = unclipped. */
  clipKey?: string | null;
  /** The clipping planes to assign when `clipKey` is set. */
  clipPlanes?: THREE.Plane[] | null;
  /** Emissive highlight for selection / hover. */
  highlight?: { color: number; intensity: number } | null;
}

/**
 * Cached material variant. Because base materials are shared between elements,
 * every element-specific look (ghosted, clipped, highlighted) is produced by
 * swapping `mesh.material` to a cached variant instead of mutating the base.
 * Variants are keyed by base material + look so repeated state changes do not
 * create new materials or recompile shaders.
 */
export function materialFor(base: THREE.Material, variant: MaterialVariant = {}): THREE.Material {
  const ghost = variant.ghost ?? null;
  const clipKey = variant.clipKey || null;
  const highlight = variant.highlight ?? null;
  if (ghost === null && !clipKey && !highlight) return base;
  if (base.userData.uid === undefined) base.userData.uid = `mat${++materialSeq}`;
  const key = `${base.userData.uid}|${ghost ?? "-"}|${clipKey ?? "-"}|${
    highlight ? `${highlight.color}:${highlight.intensity}` : "-"
  }`;
  const cached = variantCache.get(key);
  if (cached) {
    // Same plane set identity -> nothing to do. A different set of the same
    // size can simply be re-pointed (three uploads the plane values per frame).
    if (clipKey && variant.clipPlanes && cached.clippingPlanes !== variant.clipPlanes) {
      cached.clippingPlanes = variant.clipPlanes;
    }
    return cached;
  }
  const mat = base.clone();
  mat.userData = { ...base.userData, variant: true };
  if (ghost !== null) {
    mat.transparent = true;
    mat.opacity = (base.opacity ?? 1) * ghost;
    mat.depthWrite = false;
  }
  if (clipKey && variant.clipPlanes) mat.clippingPlanes = variant.clipPlanes;
  if (highlight && mat instanceof THREE.MeshStandardMaterial) {
    mat.emissive.setHex(highlight.color);
    mat.emissiveIntensity = highlight.intensity;
  }
  variantCache.set(key, mat);
  return mat;
}

/**
 * Build an axis-aligned box centred at (x, y, z).
 *
 * `width` runs along X, `height` along Y and `depth` along Z (metres). The centre
 * is in the parent's local space. `withEdges` toggles the outline and is turned
 * off for thin details such as glass panes and door handles.
 */
function box(
  width: number,
  height: number,
  depth: number,
  material: THREE.Material,
  x: number,
  y: number,
  z: number,
  withEdges = true,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (withEdges) addEdges(mesh, 30, 0.6);
  return mesh;
}

/**
 * Recursively free the geometry and materials owned by `root`. Shared (cached)
 * materials and material variants are kept alive – other elements still use them.
 */
export function disposeObject(root: THREE.Object3D) {
  root.traverse((child) => {
    if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
      child.geometry.dispose();
      const material = child.material;
      if (Array.isArray(material)) {
        material.forEach((m) => {
          if (!m.userData.shared) m.dispose();
        });
      } else if (!material.userData.shared) {
        material.dispose();
      }
    }
  });
}

function buildOpening(
  opening: OpeningEl,
  wall: WallEl,
  wallThickness: number,
  startExtension: number,
): THREE.Group {
  const group = new THREE.Group();
  group.userData = { elementId: opening.id, kind: opening.type };
  const { sill, h: openingHeight } = openingBox(opening, wall);
  group.position.set(opening.offset + startExtension, sill, 0);

  const openingWidth = opening.width;
  const frameWidth = 0.05;
  const frameDepth = wallThickness + 0.02;
  const frameMaterial = stdMat(opening.type === "door" ? "#e7e2d8" : "#f4f4f2");

  // Two jambs and a head, inset by half a frame width so the outer edge is flush.
  group.add(
    box(frameWidth, openingHeight, frameDepth, frameMaterial, -openingWidth / 2 + frameWidth / 2, openingHeight / 2, 0),
  );
  group.add(
    box(frameWidth, openingHeight, frameDepth, frameMaterial, openingWidth / 2 - frameWidth / 2, openingHeight / 2, 0),
  );
  group.add(
    box(openingWidth, frameWidth, frameDepth, frameMaterial, 0, openingHeight - frameWidth / 2, 0),
  );

  if (opening.type === "window") {
    group.add(box(openingWidth, frameWidth, frameDepth + 0.06, frameMaterial, 0, frameWidth / 2, 0));
    const pane = box(
      openingWidth - frameWidth * 2,
      openingHeight - frameWidth * 2,
      0.018,
      glassMat(),
      0,
      openingHeight / 2,
      0,
      false,
    );
    pane.castShadow = false;
    group.add(pane);
    // Mullion (vertical) and transom (horizontal) only once the sash is large enough.
    if (openingWidth > 1.5) {
      group.add(box(0.04, openingHeight - frameWidth * 2, 0.05, frameMaterial, 0, openingHeight / 2, 0));
    }
    if (openingHeight > 1.3) {
      group.add(box(openingWidth - frameWidth * 2, 0.04, 0.05, frameMaterial, 0, openingHeight * 0.62, 0));
    }
  } else {
    const leafMaterial = pbrMat("timber", "#8b5e3c", { roughness: 0.65 });
    group.add(
      box(openingWidth - frameWidth * 2, openingHeight - frameWidth, 0.045, leafMaterial, 0, (openingHeight - frameWidth) / 2, 0),
    );
    const handleMaterial = stdMat("#c9a227", { metalness: 0.9, roughness: 0.22, envMapIntensity: 1.25 });
    group.add(
      box(0.12, 0.025, 0.07, handleMaterial, openingWidth / 2 - frameWidth - 0.12, 1.0, 0, false),
    );
    if (openingWidth > 1.5) {
      group.add(box(0.02, openingHeight - frameWidth, 0.05, frameMaterial, 0, (openingHeight - frameWidth) / 2, 0));
    }
  }
  return group;
}

/**
 * Build a wall as an extruded elevation profile.
 *
 * Door openings are notched out of the bottom edge, window openings are cut as
 * holes. The wall is extended by `wallExtensions` at both ends so corners close
 * cleanly against adjacent walls; the mesh is placed at the wall start and its
 * local +X axis is rotated to follow the wall vector.
 */
export function buildWall(
  wall: WallEl,
  openings: OpeningEl[],
  sameLevelWalls: WallEl[],
  level: Level,
  buildingColor?: string,
): THREE.Group {
  const group = new THREE.Group();
  group.userData = { elementId: wall.id, kind: "wall" };
  const wallType = wallTypeOf(wall);
  const thickness = wallType.thickness;
  const { len, ux, uz } = wallVector(wall);
  if (len < 0.02 || wall.height <= 0.05) return group;

  const [startExtension, endExtension] = wallExtensions(wall, sameLevelWalls);
  const extendedLength = len + startExtension + endExtension;
  const wallHeight = wall.height;

  group.position.set(
    wall.start[0] - ux * startExtension,
    level.elevation,
    wall.start[1] - uz * startExtension,
  );
  group.rotation.y = -Math.atan2(uz, ux);

  const placedOpenings = layoutOpenings(wall, openings);
  const doors = placedOpenings.filter((opening) => opening.type === "door");
  const windows = placedOpenings.filter((opening) => opening.type === "window");

  // Wall elevation profile in (u = along wall, v = up). Doors are notches in the
  // bottom edge, windows are holes.
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  for (const door of doors) {
    const alongStart = door.offset + startExtension - door.width / 2;
    const alongEnd = door.offset + startExtension + door.width / 2;
    const { h: doorHeight } = openingBox(door, wall);
    shape.lineTo(alongStart, 0);
    shape.lineTo(alongStart, doorHeight);
    shape.lineTo(alongEnd, doorHeight);
    shape.lineTo(alongEnd, 0);
  }
  shape.lineTo(extendedLength, 0);
  shape.lineTo(extendedLength, wallHeight);
  shape.lineTo(0, wallHeight);
  shape.lineTo(0, 0);

  for (const window of windows) {
    const alongStart = window.offset + startExtension - window.width / 2;
    const alongEnd = window.offset + startExtension + window.width / 2;
    const { sill, h: windowHeight } = openingBox(window, wall);
    const hole = new THREE.Path();
    hole.moveTo(alongStart, sill);
    hole.lineTo(alongStart, sill + windowHeight);
    hole.lineTo(alongEnd, sill + windowHeight);
    hole.lineTo(alongEnd, sill);
    hole.lineTo(alongStart, sill);
    shape.holes.push(hole);
  }

  const geo = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, steps: 1 });
  geo.translate(0, 0, -thickness / 2);
  const surface = surfaceForWallType(wallType.id);
  const tint = wallType.id === "brick-300" ? (buildingColor ?? wallType.color) : "#ffffff";
  const mesh = new THREE.Mesh(geo, pbrMat(surface, tint, {}, tint));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  addEdges(mesh);
  group.add(mesh);

  for (const opening of placedOpenings) {
    group.add(buildOpening(opening, wall, thickness, startExtension));
  }
  return group;
}

/**
 * Build a column standing on its level. The catalogue pillar (when the column
 * was placed from one) picks the section shape and material colour; plain
 * columns fall back to the first pillar type, which is the classic concrete box.
 */
export function buildColumn(
  column: ColumnEl,
  level: Level,
  type: ItemType = itemTypeOf(column, "pillar"),
): THREE.Group {
  const group = new THREE.Group();
  group.userData = { elementId: column.id, kind: "column" };
  group.position.set(column.position[0], level.elevation, column.position[1]);
  if (column.width <= 0.01 || column.depth <= 0.01 || column.height <= 0.01) return group;
  const material = itemMat(type);
  if (type.shape === "round") {
    const radius = Math.min(column.width, column.depth) / 2;
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, column.height, 24),
      material,
    );
    mesh.position.y = column.height / 2;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    addEdges(mesh, 30, 0.5);
    group.add(mesh);
  } else {
    group.add(box(column.width, column.height, column.depth, material, 0, column.height / 2, 0));
  }
  return group;
}

// ------------------------------------------------------------------ construction items

/** Section outline of a member in its local (u = across, v = up) plane, metres. */
function sectionOutline(shape: ItemType["shape"], width: number, depth: number): Vec2[] {
  const w = Math.max(width, 0.01);
  const d = Math.max(depth, 0.01);
  if (shape === "round") {
    const out: Vec2[] = [];
    const segments = 16;
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      out.push([(w / 2) * Math.cos(a), d / 2 + (d / 2) * Math.sin(a)]);
    }
    return out;
  }
  if (shape === "ibeam") {
    const tf = THREE.MathUtils.clamp(d * 0.045, 0.006, 0.025); // flange thickness
    const tw = THREE.MathUtils.clamp(w * 0.055, 0.004, 0.02); // web thickness
    return [
      [-w / 2, 0],
      [w / 2, 0],
      [w / 2, tf],
      [tw / 2, tf],
      [tw / 2, d - tf],
      [w / 2, d - tf],
      [w / 2, d],
      [-w / 2, d],
      [-w / 2, d - tf],
      [-tw / 2, d - tf],
      [-tw / 2, tf],
      [-w / 2, tf],
    ];
  }
  return [
    [-w / 2, 0],
    [w / 2, 0],
    [w / 2, d],
    [-w / 2, d],
  ];
}

/**
 * One cross-section station along a member axis, in the member's local plane
 * (x along the chord, y up). `n` is the section's "up" direction: straight up
 * for a straight member, radial from the arc centre for an arched one.
 */
interface MemberStation {
  x: number;
  y: number;
  nx: number;
  ny: number;
}

/** Stations along the member axis: 2 for a straight member, arc samples when arched. */
function memberStations(chord: number, arc: MemberArc | null): MemberStation[] {
  if (!arc) {
    return [
      { x: -chord / 2, y: 0, nx: 0, ny: 1 },
      { x: chord / 2, y: 0, nx: 0, ny: 1 },
    ];
  }
  // Mirror the arc below the chord for a sagging (negative) rise.
  const sign = arc.rise < 0 ? -1 : 1;
  const centreY = -(arc.radius - Math.abs(arc.rise));
  const steps = THREE.MathUtils.clamp(Math.ceil((arc.halfAngle * 2) / (Math.PI / 36)), 6, 48);
  const out: MemberStation[] = [];
  for (let i = 0; i <= steps; i++) {
    const phi = -arc.halfAngle + (2 * arc.halfAngle * i) / steps;
    out.push({
      x: arc.radius * Math.sin(phi),
      y: sign * (centreY + arc.radius * Math.cos(phi)),
      nx: Math.sin(phi),
      ny: sign * Math.cos(phi),
    });
  }
  return out;
}

/**
 * Loft a section outline along the member stations into one mesh. Straight
 * members are the 2-station case (a prism), arched members sweep the same
 * outline around the arc, so both share one code path and one mesh.
 */
function loftGeometry(outline: Vec2[], stations: MemberStation[]): THREE.BufferGeometry {
  const rings = stations.map((station) =>
    outline.map(
      ([u, v]) => new THREE.Vector3(station.x + station.nx * v, station.y + station.ny * v, u),
    ),
  );
  const positions: number[] = [];
  const push = (p: THREE.Vector3) => positions.push(p.x, p.y, p.z);
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    push(a);
    push(b);
    push(c);
  };
  const n = outline.length;
  for (let i = 0; i + 1 < rings.length; i++) {
    for (let j = 0; j < n; j++) {
      const a = rings[i][j];
      const b = rings[i][(j + 1) % n];
      const c = rings[i + 1][(j + 1) % n];
      const d = rings[i + 1][j];
      tri(a, b, c);
      tri(a, c, d);
    }
  }
  // End caps: earcut the outline so the concave I-section closes correctly.
  const contour = outline.map(([u, v]) => new THREE.Vector2(u, v));
  const faces = THREE.ShapeUtils.triangulateShape(contour, []);
  const first = rings[0];
  const last = rings[rings.length - 1];
  for (const [i0, i1, i2] of faces) {
    tri(first[i0], first[i2], first[i1]);
    tri(last[i0], last[i1], last[i2]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build a beam / member between two plan points at its soffit elevation.
 *
 * The group sits at the chord midpoint with its local +X axis along the chord
 * (the same convention as walls), so the plan view of an arched member is still
 * the straight rectangle between its ends – the curve rises in the vertical
 * plane containing the chord.
 */
export function buildMember(
  member: MemberEl,
  level: Level,
  opts: { ghost?: number; type?: ItemType } = {},
): THREE.Group {
  const type = opts.type ?? itemTypeOf(member, "beam");
  const group = new THREE.Group();
  group.userData = { elementId: member.id, kind: "member" };
  const dx = member.end[0] - member.start[0];
  const dz = member.end[1] - member.start[1];
  const chord = Math.hypot(dx, dz);
  if (chord < 0.02 || member.width <= 0.005 || member.depth <= 0.005) return group;

  const arc = memberArc(member.start, member.end, member.rise);
  const geometry = loftGeometry(
    sectionOutline(type.shape, member.width, member.depth),
    memberStations(chord, arc),
  );
  // The ghost variant gets its own translucent material so the shared solid
  // material of placed members is never mutated by the routing preview.
  const base = itemMat(type);
  const mesh = new THREE.Mesh(
    geometry,
    opts.ghost !== undefined ? materialFor(base, { ghost: opts.ghost }) : base,
  );
  mesh.castShadow = opts.ghost === undefined;
  mesh.receiveShadow = opts.ghost === undefined;
  if (opts.ghost === undefined) addEdges(mesh, 25, 0.55);
  group.add(mesh);

  group.position.set(
    (member.start[0] + member.end[0]) / 2,
    level.elevation + member.elevation,
    (member.start[1] + member.end[1]) / 2,
  );
  group.rotation.y = -Math.atan2(dz, dx);
  return group;
}

/** Build a point item (connection, plate, bracket) at its base elevation. */
export function buildComponent(
  component: ComponentEl,
  level: Level,
  type: ItemType = itemTypeOf(component, "joint"),
): THREE.Group {
  const group = new THREE.Group();
  group.userData = { elementId: component.id, kind: "component" };
  group.position.set(
    component.position[0],
    level.elevation + component.elevation,
    component.position[1],
  );
  group.rotation.y = component.rotation;
  if (component.width <= 0.005 || component.depth <= 0.005 || component.height <= 0.005) {
    return group;
  }
  const material = itemMat(type);
  if (type.shape === "round") {
    const radius = Math.min(component.width, component.depth) / 2;
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, component.height, 20),
      material,
    );
    mesh.position.y = component.height / 2;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    addEdges(mesh, 30, 0.5);
    group.add(mesh);
  } else {
    group.add(
      box(component.width, component.height, component.depth, material, 0, component.height / 2, 0),
    );
  }
  return group;
}

/** Build a horizontal slab by extruding its footprint and laying it flat. */
export function buildSlab(slab: SlabEl, level: Level): THREE.Group {
  const group = new THREE.Group();
  group.userData = { elementId: slab.id, kind: "slab" };
  if (slab.points.length < 3 || slab.thickness <= 0.01) return group;
  // Shape is in the XY plane -> rotate so it lies flat; (x, y) maps to world (x, -y).
  const shape = new THREE.Shape(slab.points.map((p) => new THREE.Vector2(p[0], -p[1])));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: slab.thickness, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, pbrMat("slab", "#d8d4cb"));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  addEdges(mesh, 30, 0.45);
  group.add(mesh);
  group.position.y = level.elevation - slab.thickness; // top of slab = level elevation
  return group;
}

/**
 * Hipped roof: triangles from the eave polygon up to a single apex, with
 * slope-aligned UVs for slate/tile textures plus a solid fascia band and
 * soffit underside so eaves look substantial from eye level.
 */
export function buildRoof(roof: RoofEl, level: Level): THREE.Group {
  const group = new THREE.Group();
  group.userData = { elementId: roof.id, kind: "roof" };
  group.position.set(0, level.elevation, 0);
  if (roof.points.length < 3 || roof.rise <= 0.05) return group;

  const eavePolygon = offsetPolygon(roof.points, roof.overhang);
  const centroid = polygonCentroid(roof.points);
  const fasciaH = 0.16;

  // ---- top slopes with slope-aligned UVs in metres
  const topPositions: number[] = [];
  const topUvs: number[] = [];
  for (let i = 0; i < eavePolygon.length; i++) {
    const v0 = eavePolygon[i];
    const v1 = eavePolygon[(i + 1) % eavePolygon.length];
    const ex = v1[0] - v0[0];
    const ez = v1[1] - v0[1];
    const edgeLen = Math.hypot(ex, ez) || 1;
    const ux = ex / edgeLen;
    const uz = ez / edgeLen;

    const ax = centroid[0] - v0[0];
    const az = centroid[1] - v0[1];
    const apexU = ax * ux + az * uz;
    // Perpendicular distance in plan from eave edge to apex
    const perp = Math.abs(ax * -uz + az * ux);
    const slopeV = Math.hypot(perp, roof.rise);

    // Winding chosen so normals face up and outward
    topPositions.push(v0[0], 0, v0[1], centroid[0], roof.rise, centroid[1], v1[0], 0, v1[1]);
    topUvs.push(0, 0, apexU, slopeV, edgeLen, 0);
  }
  const topGeo = new THREE.BufferGeometry();
  topGeo.setAttribute("position", new THREE.Float32BufferAttribute(topPositions, 3));
  topGeo.setAttribute("uv", new THREE.Float32BufferAttribute(topUvs, 2));
  topGeo.computeVertexNormals();
  const topMesh = new THREE.Mesh(topGeo, pbrMat("roof", "#5f6874", { roughness: 0.72 }));
  topMesh.castShadow = true;
  topMesh.receiveShadow = true;
  addEdges(topMesh, 12, 0.5);
  group.add(topMesh);

  // ---- fascia band around eave perimeter + soffit underside
  const trimPositions: number[] = [];
  const pushV = (x: number, y: number, z: number) => trimPositions.push(x, y, z);
  for (let i = 0; i < eavePolygon.length; i++) {
    const a = eavePolygon[i];
    const b = eavePolygon[(i + 1) % eavePolygon.length];
    pushV(a[0], 0, a[1]);
    pushV(b[0], 0, b[1]);
    pushV(b[0], -fasciaH, b[1]);
    pushV(a[0], 0, a[1]);
    pushV(b[0], -fasciaH, b[1]);
    pushV(a[0], -fasciaH, a[1]);
  }
  for (let i = 1; i < eavePolygon.length - 1; i++) {
    pushV(eavePolygon[0][0], -fasciaH, eavePolygon[0][1]);
    pushV(eavePolygon[i + 1][0], -fasciaH, eavePolygon[i + 1][1]);
    pushV(eavePolygon[i][0], -fasciaH, eavePolygon[i][1]);
  }
  const trimGeo = new THREE.BufferGeometry();
  trimGeo.setAttribute("position", new THREE.Float32BufferAttribute(trimPositions, 3));
  trimGeo.computeVertexNormals();
  const trimMesh = new THREE.Mesh(trimGeo, stdMat("#f1f0ec", { roughness: 0.72 }));
  trimMesh.castShadow = true;
  trimMesh.receiveShadow = true;
  addEdges(trimMesh, 25, 0.45);
  group.add(trimMesh);

  return group;
}

// ------------------------------------------------------------------ services

/**
 * A service run: one tube / box per segment of the centreline polyline, plus
 * ball joints at the bends. Height follows `runVertices` (slope by distance).
 *
 * Segments and joints are merged into a single geometry (one draw call per run,
 * and one raycast target per run) and share a cached material per system.
 * `ghost` builds the translucent routing preview with a ghost material variant.
 */
export function buildRun(run: ServiceRunEl, level: Level, opts: { ghost?: number } = {}): THREE.Group {
  const group = new THREE.Group();
  group.userData = { elementId: run.id, kind: "run", system: run.system };
  const runType = runTypeOf(run);
  const isRound = runType.shape === "round";
  const radius = isRound ? Math.max((runType.diameter ?? 0.02) / 2, MIN_RUN_RADIUS) : 0;
  const radialSegments = radius <= 0.013 ? 8 : 12;
  const boxWidth = Math.max(runType.width ?? 0.05, 0.02);
  const boxHeight = Math.max(runType.height ?? 0.03, 0.02);
  const baseMaterial = stdMat(systemDef(run.system).color, { roughness: 0.45, metalness: 0.15 });
  const material =
    opts.ghost !== undefined ? materialFor(baseMaterial, { ghost: opts.ghost }) : baseMaterial;
  // Cylinders are Y-aligned and boxes Z-aligned, so each shape needs its own
  // reference axis to rotate onto the segment direction.
  const upAxis = new THREE.Vector3(0, 1, 0);
  const forwardAxis = new THREE.Vector3(0, 0, 1);
  const direction = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const midpoint = new THREE.Vector3();
  const parts: THREE.BufferGeometry[] = [];
  const ghost = opts.ghost !== undefined;

  const points = runVertices(run).map(
    (vertex) => new THREE.Vector3(vertex.point[0], level.elevation + vertex.y, vertex.point[1]),
  );
  for (let i = 1; i < points.length; i++) {
    const segmentStart = points[i - 1];
    const segmentEnd = points[i];
    direction.subVectors(segmentEnd, segmentStart);
    const segmentLength = direction.length();
    if (segmentLength < 1e-4) continue;
    direction.normalize();
    const geo = isRound
      ? new THREE.CylinderGeometry(radius, radius, segmentLength, radialSegments, 1)
      : new THREE.BoxGeometry(boxWidth, boxHeight, segmentLength);
    quaternion.setFromUnitVectors(isRound ? upAxis : forwardAxis, direction);
    midpoint.copy(segmentStart).addScaledVector(direction, segmentLength / 2);
    geo.applyQuaternion(quaternion);
    geo.translate(midpoint.x, midpoint.y, midpoint.z);
    parts.push(geo);
  }
  // joints at the interior bends (the route's elbows)
  for (let i = 1; i < points.length - 1; i++) {
    const point = points[i];
    const previous = points[i - 1];
    const next = points[i + 1];
    if (point.distanceTo(previous) < 1e-4 || point.distanceTo(next) < 1e-4) continue;
    const joint = isRound
      ? new THREE.SphereGeometry(radius * 1.06, radialSegments, Math.max(6, radialSegments / 2))
      : new THREE.BoxGeometry(boxWidth, boxHeight, boxWidth);
    joint.translate(point.x, point.y, point.z);
    parts.push(joint);
  }
  if (parts.length === 0) return group;

  const merged = mergeGeometries(parts, false);
  if (merged) {
    for (const part of parts) part.dispose();
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = !isRound && !ghost;
    mesh.receiveShadow = !ghost;
    if (!isRound) addEdges(mesh, 30, 0.5);
    group.add(mesh);
  } else {
    // Defensive fallback: separate meshes when the buffers cannot be merged.
    for (const part of parts) {
      const mesh = new THREE.Mesh(part, material);
      mesh.castShadow = !isRound && !ghost;
      mesh.receiveShadow = !ghost;
      if (!isRound) addEdges(mesh, 30, 0.5);
      group.add(mesh);
    }
  }
  return group;
}

/**
 * A device glyph (socket, switch, light, basin, ...).
 *
 * Wall-hosted devices use the anchor's position, orientation and host thickness
 * so the glyph sits flush on the wall face; free-standing devices fall back to
 * the element's own position and face along +Z.
 */
export function buildDevice(
  device: ServiceDeviceEl,
  level: Level,
  type: DeviceType = deviceTypeOf(device),
  anchor: DeviceAnchor | null = null,
): THREE.Group {
  const group = new THREE.Group();
  group.userData = { elementId: device.id, kind: "device", system: device.system };
  const position = anchor?.position ?? device.position;
  group.position.set(position[0], level.elevation + device.elevation, position[1]);
  if (anchor) group.rotation.y = anchor.angle;

  const color = systemDef(device.system).color;
  const accentMaterial = stdMat(color, { roughness: 0.5, metalness: 0.15 });
  const bodyMaterial = stdMat("#f8fafc", { roughness: 0.6 });
  const hostWallThickness = anchor?.thickness ?? 0;
  // Fixtures sit proud of the wall face; plates span the full wall thickness.
  const fixtureOffset = anchor ? hostWallThickness / 2 + 0.02 : 0;
  const plateDepth = (extra: number) => hostWallThickness + extra;

  switch (type.glyph) {
    case "socket":
      group.add(box(0.08, 0.08, plateDepth(0.03), accentMaterial, 0, 0, 0));
      group.add(box(0.05, 0.05, plateDepth(0.05), bodyMaterial, 0, 0, 0));
      break;
    case "switch":
      group.add(box(0.08, 0.08, plateDepth(0.03), accentMaterial, 0, 0, 0));
      group.add(box(0.04, 0.055, plateDepth(0.05), bodyMaterial, 0, 0, 0));
      break;
    case "db":
      group.add(box(0.4, 0.6, plateDepth(0.06), accentMaterial, 0, 0, 0));
      group.add(box(0.3, 0.12, plateDepth(0.075), bodyMaterial, 0, -0.18, 0));
      break;
    case "light": {
      const disc = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.16, 0.05, 20),
        stdMat("#fef3c7", { roughness: 0.4 }),
      );
      disc.receiveShadow = true;
      group.add(disc);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.012, 6, 20), accentMaterial);
      rim.rotation.x = Math.PI / 2;
      group.add(rim);
      break;
    }
    case "basin":
      group.add(box(0.55, 0.12, 0.42, bodyMaterial, 0, 0, fixtureOffset + 0.21));
      group.add(box(0.5, 0.02, 0.37, accentMaterial, 0, 0.07, fixtureOffset + 0.21, false));
      break;
    case "shower":
      group.add(box(0.5, 1.8, 0.04, bodyMaterial, 0, 0.9, fixtureOffset + 0.02));
      group.add(box(0.06, 0.06, 0.28, accentMaterial, 0, 1.75, fixtureOffset + 0.16));
      break;
    case "heater": {
      const cylinder = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 1.4, 20), bodyMaterial);
      cylinder.position.y = 0.7;
      cylinder.castShadow = true;
      cylinder.receiveShadow = true;
      group.add(cylinder);
      group.add(box(0.3, 0.1, 0.3, accentMaterial, 0, 1.43, 0));
      break;
    }
    case "wc":
      group.add(box(0.36, 0.4, 0.5, bodyMaterial, 0, 0.2, 0));
      group.add(box(0.36, 0.35, 0.16, bodyMaterial, 0, 0.48, -0.33));
      break;
    case "drain": {
      const rim = new THREE.Mesh(
        new THREE.CylinderGeometry(0.09, 0.09, 0.02, 16),
        stdMat("#9ca3af", { roughness: 0.4, metalness: 0.4 }),
      );
      rim.position.y = 0.011;
      group.add(rim);
      const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.025, 16), stdMat("#374151"));
      hole.position.y = 0.012;
      group.add(hole);
      break;
    }
  }
  return group;
}
