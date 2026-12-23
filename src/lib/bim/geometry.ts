import * as THREE from "three";
import type {
  ColumnEl,
  DeviceType,
  Level,
  OpeningEl,
  RoofEl,
  ServiceDeviceEl,
  ServiceRunEl,
  SlabEl,
  Vec2,
  WallEl,
} from "./types";
import { deviceTypeOf, runTypeOf, systemDef, wallTypeOf } from "./types";
import type { DeviceAnchor } from "./rules";
import {
  layoutOpenings,
  openingBox,
  offsetPolygon,
  polygonCentroid,
  runVertices,
  wallExtensions,
  wallVector,
} from "./rules";

/**
 * Parametric geometry generators: BIM parameters in -> Three.js objects out.
 * Every call creates fresh geometry/materials, so editing a parameter simply
 * means "regenerate this element".
 */

const EDGE_COLOR = "#1f2937";

function stdMat(color: string, extra: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.9,
    metalness: 0,
    side: THREE.DoubleSide,
    clipShadows: true,
    ...extra,
  });
}

function addEdges(mesh: THREE.Mesh, angle = 25, opacity = 0.5) {
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(mesh.geometry, angle),
    new THREE.LineBasicMaterial({ color: EDGE_COLOR, transparent: true, opacity }),
  );
  edges.raycast = () => {};
  mesh.add(edges);
}

function box(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  edges = true,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  if (edges) addEdges(m, 30, 0.6);
  return m;
}

export function disposeObject(obj: THREE.Object3D) {
  obj.traverse((c) => {
    if (c instanceof THREE.Mesh || c instanceof THREE.LineSegments) {
      c.geometry.dispose();
      const mat = c.material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat.dispose();
    }
  });
}

function buildOpening(o: OpeningEl, wall: WallEl, thickness: number, e0: number): THREE.Group {
  const g = new THREE.Group();
  g.userData = { elementId: o.id, kind: o.type };
  const { sill, h } = openingBox(o, wall);
  g.position.set(o.offset + e0, sill, 0);

  const w = o.width;
  const fw = 0.05;
  const fd = thickness + 0.02;
  const frameMat = stdMat(o.type === "door" ? "#e7e2d8" : "#f4f4f2");

  g.add(box(fw, h, fd, frameMat, -w / 2 + fw / 2, h / 2, 0));
  g.add(box(fw, h, fd, frameMat, w / 2 - fw / 2, h / 2, 0));
  g.add(box(w, fw, fd, frameMat, 0, h - fw / 2, 0));

  if (o.type === "window") {
    g.add(box(w, fw, fd + 0.06, frameMat, 0, fw / 2, 0));
    const glass = stdMat("#8fc3e8", {
      transparent: true,
      opacity: 0.35,
      roughness: 0.05,
      metalness: 0.1,
      depthWrite: false,
    });
    const pane = box(w - fw * 2, h - fw * 2, 0.015, glass, 0, h / 2, 0, false);
    pane.castShadow = false;
    g.add(pane);
    if (w > 1.5) g.add(box(0.04, h - fw * 2, 0.05, frameMat, 0, h / 2, 0));
    if (h > 1.3) g.add(box(w - fw * 2, 0.04, 0.05, frameMat, 0, h * 0.62, 0));
  } else {
    const leaf = stdMat("#8b5e3c", { roughness: 0.6 });
    g.add(box(w - fw * 2, h - fw, 0.045, leaf, 0, (h - fw) / 2, 0));
    const handle = stdMat("#c9a227", { metalness: 0.8, roughness: 0.3 });
    g.add(box(0.12, 0.025, 0.07, handle, w / 2 - fw - 0.12, 1.0, 0, false));
    if (w > 1.5) g.add(box(0.02, h - fw, 0.05, frameMat, 0, (h - fw) / 2, 0));
  }
  return g;
}

export function buildWall(
  wall: WallEl,
  openings: OpeningEl[],
  sameLevelWalls: WallEl[],
  level: Level,
): THREE.Group {
  const group = new THREE.Group();
  group.userData = { elementId: wall.id, kind: "wall" };
  const type = wallTypeOf(wall);
  const t = type.thickness;
  const { len, ux, uz } = wallVector(wall);
  if (len < 0.02 || wall.height <= 0.05) return group;

  const [e0, e1] = wallExtensions(wall, sameLevelWalls);
  const L = len + e0 + e1;
  const H = wall.height;

  group.position.set(wall.start[0] - ux * e0, level.elevation, wall.start[1] - uz * e0);
  group.rotation.y = -Math.atan2(uz, ux);

  const valid = layoutOpenings(wall, openings);
  const doors = valid.filter((o) => o.type === "door");
  const windows = valid.filter((o) => o.type === "window");

  // Wall elevation profile in (u = along wall, v = up). Doors are notches in the
  // bottom edge, windows are holes.
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  for (const d of doors) {
    const u0 = d.offset + e0 - d.width / 2;
    const u1 = d.offset + e0 + d.width / 2;
    const { h } = openingBox(d, wall);
    shape.lineTo(u0, 0);
    shape.lineTo(u0, h);
    shape.lineTo(u1, h);
    shape.lineTo(u1, 0);
  }
  shape.lineTo(L, 0);
  shape.lineTo(L, H);
  shape.lineTo(0, H);
  shape.lineTo(0, 0);

  for (const w of windows) {
    const u0 = w.offset + e0 - w.width / 2;
    const u1 = w.offset + e0 + w.width / 2;
    const { sill, h } = openingBox(w, wall);
    const hole = new THREE.Path();
    hole.moveTo(u0, sill);
    hole.lineTo(u0, sill + h);
    hole.lineTo(u1, sill + h);
    hole.lineTo(u1, sill);
    hole.lineTo(u0, sill);
    shape.holes.push(hole);
  }

  const geo = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false, steps: 1 });
  geo.translate(0, 0, -t / 2);
  const mesh = new THREE.Mesh(geo, stdMat(type.color));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  addEdges(mesh);
  group.add(mesh);

  for (const o of valid) group.add(buildOpening(o, wall, t, e0));
  return group;
}

export function buildColumn(c: ColumnEl, level: Level): THREE.Group {
  const group = new THREE.Group();
  group.userData = { elementId: c.id, kind: "column" };
  group.position.set(c.position[0], level.elevation, c.position[1]);
  if (c.width <= 0.01 || c.depth <= 0.01 || c.height <= 0.01) return group;
  group.add(box(c.width, c.height, c.depth, stdMat("#c4c8ce"), 0, c.height / 2, 0));
  return group;
}

export function buildSlab(s: SlabEl, level: Level): THREE.Group {
  const group = new THREE.Group();
  group.userData = { elementId: s.id, kind: "slab" };
  if (s.points.length < 3 || s.thickness <= 0.01) return group;
  // Shape is in the XY plane -> rotate so it lies flat; (x, y) maps to world (x, -y).
  const shape = new THREE.Shape(s.points.map((p) => new THREE.Vector2(p[0], -p[1])));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: s.thickness, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, stdMat("#d8d4cb"));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  addEdges(mesh, 30, 0.45);
  group.add(mesh);
  group.position.y = level.elevation - s.thickness; // top of slab = level elevation
  return group;
}

/** Hipped roof: triangles from the eave polygon up to a single apex. */
export function buildRoof(r: RoofEl, level: Level): THREE.Group {
  const group = new THREE.Group();
  group.userData = { elementId: r.id, kind: "roof" };
  group.position.set(0, level.elevation, 0);
  if (r.points.length < 3 || r.rise <= 0.05) return group;

  const poly = offsetPolygon(r.points, r.overhang);
  const c = polygonCentroid(r.points);
  const positions: number[] = [];
  const at = (p: Vec2, y: number) => positions.push(p[0], y, p[1]);

  // top surface (winding chosen so normals face up and outward)
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    at(a, 0);
    positions.push(c[0], r.rise, c[1]);
    at(b, 0);
  }
  // underside, so the roof reads as solid from below
  for (let i = 1; i < poly.length - 1; i++) {
    at(poly[0], 0);
    at(poly[i + 1], 0);
    at(poly[i], 0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, stdMat("#5f6874", { roughness: 0.75 }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  addEdges(mesh, 12, 0.5);
  group.add(mesh);
  return group;
}

// ------------------------------------------------------------------ services

/**
 * A service run: one tube / box per segment of the centreline polyline, plus
 * ball joints at the bends. Height follows `runVertices` (slope by distance).
 */
export function buildRun(run: ServiceRunEl, level: Level): THREE.Group {
  const group = new THREE.Group();
  group.userData = { elementId: run.id, kind: "run", system: run.system };
  const type = runTypeOf(run);
  const round = type.shape === "round";
  const radius = Math.max((type.diameter ?? 0.02) / 2, 0.006);
  const w = Math.max(type.width ?? 0.05, 0.02);
  const h = Math.max(type.height ?? 0.03, 0.02);
  const mat = stdMat(systemDef(run.system).color, { roughness: 0.45, metalness: 0.15 });
  const up = new THREE.Vector3(0, 1, 0);
  const fwd = new THREE.Vector3(0, 0, 1);

  const pts = runVertices(run).map(
    (v) => new THREE.Vector3(v.point[0], level.elevation + v.y, v.point[1]),
  );
  const dir = new THREE.Vector3();
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    dir.subVectors(b, a);
    const len = dir.length();
    if (len < 1e-4) continue;
    dir.normalize();
    const mesh = round
      ? new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 12, 1), mat)
      : new THREE.Mesh(new THREE.BoxGeometry(w, h, len), mat);
    mesh.position.copy(a).addScaledVector(dir, len / 2);
    mesh.quaternion.setFromUnitVectors(round ? up : fwd, dir);
    mesh.castShadow = !round;
    mesh.receiveShadow = true;
    if (!round) addEdges(mesh, 30, 0.5);
    group.add(mesh);
  }
  // joints at the interior bends (the route's elbows)
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const prev = pts[i - 1];
    const next = pts[i + 1];
    if (p.distanceTo(prev) < 1e-4 || p.distanceTo(next) < 1e-4) continue;
    if (round) {
      const joint = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.06, 12, 8), mat);
      joint.position.copy(p);
      group.add(joint);
    } else {
      group.add(box(w, h, w, mat, p.x, p.y, p.z));
    }
  }
  return group;
}

/** A device glyph. Wall-hosted devices use the anchor's position + orientation. */
export function buildDevice(
  dev: ServiceDeviceEl,
  level: Level,
  type: DeviceType = deviceTypeOf(dev),
  anchor: DeviceAnchor | null = null,
): THREE.Group {
  const group = new THREE.Group();
  group.userData = { elementId: dev.id, kind: "device", system: dev.system };
  const pos = anchor?.position ?? dev.position;
  group.position.set(pos[0], level.elevation + dev.elevation, pos[1]);
  if (anchor) group.rotation.y = anchor.angle;

  const color = systemDef(dev.system).color;
  const accent = stdMat(color, { roughness: 0.5, metalness: 0.15 });
  const white = stdMat("#f8fafc", { roughness: 0.6 });
  const t = anchor?.thickness ?? 0; // host wall thickness
  const face = anchor ? t / 2 + 0.02 : 0; // protrusion start (fixtures)
  const d = (back: number) => t + back; // through-wall plate depth

  switch (type.glyph) {
    case "socket":
      group.add(box(0.08, 0.08, d(0.03), accent, 0, 0, 0));
      group.add(box(0.05, 0.05, d(0.05), white, 0, 0, 0));
      break;
    case "switch":
      group.add(box(0.08, 0.08, d(0.03), accent, 0, 0, 0));
      group.add(box(0.04, 0.055, d(0.05), white, 0, 0, 0));
      break;
    case "db":
      group.add(box(0.4, 0.6, d(0.06), accent, 0, 0, 0));
      group.add(box(0.3, 0.12, d(0.075), white, 0, -0.18, 0));
      break;
    case "light": {
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.05, 20), stdMat("#fef3c7", { roughness: 0.4 }));
      disc.receiveShadow = true;
      group.add(disc);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.012, 6, 20), accent);
      rim.rotation.x = Math.PI / 2;
      group.add(rim);
      break;
    }
    case "basin":
      group.add(box(0.55, 0.12, 0.42, white, 0, 0, face + 0.21));
      group.add(box(0.5, 0.02, 0.37, accent, 0, 0.07, face + 0.21, false));
      break;
    case "shower":
      group.add(box(0.5, 1.8, 0.04, white, 0, 0.9, face + 0.02));
      group.add(box(0.06, 0.06, 0.28, accent, 0, 1.75, face + 0.16));
      break;
    case "heater": {
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 1.4, 20), white);
      cyl.position.y = 0.7;
      cyl.castShadow = true;
      cyl.receiveShadow = true;
      group.add(cyl);
      group.add(box(0.3, 0.1, 0.3, accent, 0, 1.43, 0));
      break;
    }
    case "wc":
      group.add(box(0.36, 0.4, 0.5, white, 0, 0.2, 0));
      group.add(box(0.36, 0.35, 0.16, white, 0, 0.48, -0.33));
      break;
    case "drain": {
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.02, 16), stdMat("#9ca3af", { roughness: 0.4, metalness: 0.4 }));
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
