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

/** Create the matte, double-sided standard material used for every BIM solid. */
function stdMat(color: string, overrides: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.9,
    metalness: 0,
    side: THREE.DoubleSide,
    clipShadows: true,
    ...overrides,
  });
}

/**
 * Add a thin dark outline to a mesh so solid edges stay legible under flat
 * lighting. `angle` is the crease threshold in degrees, `opacity` fades the line
 * colour. The outline is non-pickable so raycasts only ever hit the mesh itself.
 */
function addEdges(mesh: THREE.Mesh, angle = 25, opacity = 0.5) {
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(mesh.geometry, angle),
    new THREE.LineBasicMaterial({ color: EDGE_COLOR, transparent: true, opacity }),
  );
  edges.raycast = () => {};
  mesh.add(edges);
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

/** Recursively free the geometry and materials owned by `root`. */
export function disposeObject(root: THREE.Object3D) {
  root.traverse((child) => {
    if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
      child.geometry.dispose();
      const material = child.material;
      if (Array.isArray(material)) material.forEach((m) => m.dispose());
      else material.dispose();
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
    const glassMaterial = stdMat("#8fc3e8", {
      transparent: true,
      opacity: 0.35,
      roughness: 0.05,
      metalness: 0.1,
      depthWrite: false,
    });
    const pane = box(
      openingWidth - frameWidth * 2,
      openingHeight - frameWidth * 2,
      0.015,
      glassMaterial,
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
    const leafMaterial = stdMat("#8b5e3c", { roughness: 0.6 });
    group.add(
      box(openingWidth - frameWidth * 2, openingHeight - frameWidth, 0.045, leafMaterial, 0, (openingHeight - frameWidth) / 2, 0),
    );
    const handleMaterial = stdMat("#c9a227", { metalness: 0.8, roughness: 0.3 });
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
  const mesh = new THREE.Mesh(geo, stdMat(wallType.color));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  addEdges(mesh);
  group.add(mesh);

  for (const opening of placedOpenings) {
    group.add(buildOpening(opening, wall, thickness, startExtension));
  }
  return group;
}

/** Build a rectangular column as a single box standing on its level. */
export function buildColumn(column: ColumnEl, level: Level): THREE.Group {
  const group = new THREE.Group();
  group.userData = { elementId: column.id, kind: "column" };
  group.position.set(column.position[0], level.elevation, column.position[1]);
  if (column.width <= 0.01 || column.depth <= 0.01 || column.height <= 0.01) return group;
  group.add(box(column.width, column.height, column.depth, stdMat("#c4c8ce"), 0, column.height / 2, 0));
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
  const mesh = new THREE.Mesh(geo, stdMat("#d8d4cb"));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  addEdges(mesh, 30, 0.45);
  group.add(mesh);
  group.position.y = level.elevation - slab.thickness; // top of slab = level elevation
  return group;
}

/** Hipped roof: triangles from the eave polygon up to a single apex. */
export function buildRoof(roof: RoofEl, level: Level): THREE.Group {
  const group = new THREE.Group();
  group.userData = { elementId: roof.id, kind: "roof" };
  group.position.set(0, level.elevation, 0);
  if (roof.points.length < 3 || roof.rise <= 0.05) return group;

  const eavePolygon = offsetPolygon(roof.points, roof.overhang);
  const centroid = polygonCentroid(roof.points);
  const positions: number[] = [];
  /** Push one (x, y, z) vertex straight into the interleaved position buffer. */
  const pushVertex = (p: Vec2, y: number) => positions.push(p[0], y, p[1]);

  // top surface (winding chosen so normals face up and outward)
  for (let i = 0; i < eavePolygon.length; i++) {
    const vertex = eavePolygon[i];
    const nextVertex = eavePolygon[(i + 1) % eavePolygon.length];
    pushVertex(vertex, 0);
    positions.push(centroid[0], roof.rise, centroid[1]);
    pushVertex(nextVertex, 0);
  }
  // underside, so the roof reads as solid from below
  for (let i = 1; i < eavePolygon.length - 1; i++) {
    pushVertex(eavePolygon[0], 0);
    pushVertex(eavePolygon[i + 1], 0);
    pushVertex(eavePolygon[i], 0);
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
  const runType = runTypeOf(run);
  const isRound = runType.shape === "round";
  const radius = Math.max((runType.diameter ?? 0.02) / 2, 0.006);
  const boxWidth = Math.max(runType.width ?? 0.05, 0.02);
  const boxHeight = Math.max(runType.height ?? 0.03, 0.02);
  const material = stdMat(systemDef(run.system).color, { roughness: 0.45, metalness: 0.15 });
  // Cylinders are Y-aligned and boxes Z-aligned, so each shape needs its own
  // reference axis to rotate onto the segment direction.
  const upAxis = new THREE.Vector3(0, 1, 0);
  const forwardAxis = new THREE.Vector3(0, 0, 1);

  const points = runVertices(run).map(
    (vertex) => new THREE.Vector3(vertex.point[0], level.elevation + vertex.y, vertex.point[1]),
  );
  const segmentDirection = new THREE.Vector3();
  for (let i = 1; i < points.length; i++) {
    const segmentStart = points[i - 1];
    const segmentEnd = points[i];
    segmentDirection.subVectors(segmentEnd, segmentStart);
    const segmentLength = segmentDirection.length();
    if (segmentLength < 1e-4) continue;
    segmentDirection.normalize();
    const mesh = isRound
      ? new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, segmentLength, 12, 1), material)
      : new THREE.Mesh(new THREE.BoxGeometry(boxWidth, boxHeight, segmentLength), material);
    mesh.position.copy(segmentStart).addScaledVector(segmentDirection, segmentLength / 2);
    mesh.quaternion.setFromUnitVectors(isRound ? upAxis : forwardAxis, segmentDirection);
    mesh.castShadow = !isRound;
    mesh.receiveShadow = true;
    if (!isRound) addEdges(mesh, 30, 0.5);
    group.add(mesh);
  }
  // joints at the interior bends (the route's elbows)
  for (let i = 1; i < points.length - 1; i++) {
    const point = points[i];
    const previous = points[i - 1];
    const next = points[i + 1];
    if (point.distanceTo(previous) < 1e-4 || point.distanceTo(next) < 1e-4) continue;
    if (isRound) {
      const joint = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.06, 12, 8), material);
      joint.position.copy(point);
      group.add(joint);
    } else {
      group.add(box(boxWidth, boxHeight, boxWidth, material, point.x, point.y, point.z));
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
