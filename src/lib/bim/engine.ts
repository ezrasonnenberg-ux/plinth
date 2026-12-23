import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type {
  BimModel,
  DeviceGlyph,
  Discipline,
  LevelMode,
  OpeningEl,
  ServiceRunEl,
  ServiceSystem,
  ToolId,
  ToolOptions,
  Vec2,
  ViewMode,
  WallEl,
} from "./types";
import {
  deviceTypeById,
  deviceTypeOf,
  isColumn,
  isDevice,
  isOpening,
  isRoof,
  isRun,
  isSlab,
  isWall,
  runTypeById,
  systemDef,
  wallTypeOf,
} from "./types";
import type { DeviceAnchor } from "./rules";
import {
  OPENING_MARGIN,
  deviceAnchor,
  dist,
  openingIssue,
  openingsByHost,
  polylineLength,
  runVertices,
  wallExtensions,
  wallVector,
} from "./rules";
import {
  buildColumn,
  buildDevice,
  buildRoof,
  buildRun,
  buildSlab,
  buildWall,
  disposeObject,
} from "./geometry";

/**
 * BimEngine: the Three.js "view" of the BIM model.
 *
 *  - syncs scene objects from model data (diffing by element key)
 *  - owns camera / controls / picking / snapping / drawing tools
 *  - never mutates the model: it reports user intent through callbacks
 */

export interface EngineCallbacks {
  onSelect: (id: string | null) => void;
  onAddWall: (start: Vec2, end: Vec2) => void;
  onAddColumn: (pos: Vec2) => void;
  onAddSlab: (points: Vec2[]) => void;
  onAddOpening: (hostId: string, offset: number) => void;
  onAddRun: (points: Vec2[]) => void;
  /** Wall-hosted devices pass their host + offset; free-standing ones pass null. */
  onAddDevice: (position: Vec2, host: { hostId: string; offset: number } | null) => void;
  onStatus: (text: string) => void;
}

export interface EngineState {
  model: BimModel;
  activeLevelId: string;
  selectedId: string | null;
  tool: ToolId;
  options: ToolOptions;
  viewMode: ViewMode;
  levelMode: LevelMode;
  cutHeight: number | null;
  /** Which discipline the view shows (editor-local lens, like viewMode). */
  discipline: Discipline;
}

type Style = "normal" | "ghost" | "hidden";

interface Entry {
  key: string;
  object: THREE.Object3D;
  levelId: string;
  system: ServiceSystem | "architecture";
  style: Style;
}

const PLAN_VIEW_HEIGHT = 20;

/**
 * Footprint of each device glyph for the placement preview box. `y` is the
 * centre of the box above the mount height, mirroring how buildDevice stacks
 * floor-standing glyphs up from the mount height.
 */
const DEVICE_GHOST: Record<DeviceGlyph, { w: number; h: number; d: number; y: number }> = {
  socket: { w: 0.12, h: 0.12, d: 0.06, y: 0 },
  switch: { w: 0.12, h: 0.12, d: 0.06, y: 0 },
  db: { w: 0.44, h: 0.64, d: 0.08, y: 0 },
  basin: { w: 0.57, h: 0.16, d: 0.44, y: 0 },
  shower: { w: 0.52, h: 1.8, d: 0.08, y: 0.9 },
  light: { w: 0.36, h: 0.06, d: 0.36, y: 0 },
  heater: { w: 0.5, h: 1.42, d: 0.5, y: 0.71 },
  wc: { w: 0.38, h: 0.68, d: 0.52, y: 0.33 },
  drain: { w: 0.2, h: 0.03, d: 0.2, y: 0.015 },
};

interface DeviceTarget {
  host: { hostId: string; offset: number } | null;
  position: Vec2;
  issue: string | null;
}

function setEmissive(obj: THREE.Object3D, hex: number, intensity = 0.55) {
  obj.traverse((c) => {
    if (c instanceof THREE.Mesh && c.material instanceof THREE.MeshStandardMaterial) {
      c.material.emissive.setHex(hex);
      c.material.emissiveIntensity = intensity;
    }
  });
}

function applyStyle(obj: THREE.Object3D, style: Style, ghostOpacity = 0.16) {
  obj.visible = style !== "hidden";
  const ghostFactor = ghostOpacity / 0.16;
  obj.traverse((c) => {
    if (c instanceof THREE.Mesh && c.material instanceof THREE.MeshStandardMaterial) {
      const m = c.material;
      if (m.userData.baseOpacity === undefined) {
        m.userData.baseOpacity = m.opacity;
        m.userData.baseTransparent = m.transparent;
        m.userData.baseDepthWrite = m.depthWrite;
      }
      if (style === "ghost") {
        m.transparent = true;
        m.opacity = m.userData.baseOpacity * ghostOpacity;
        m.depthWrite = false;
      } else {
        m.transparent = m.userData.baseTransparent;
        m.opacity = m.userData.baseOpacity;
        m.depthWrite = m.userData.baseDepthWrite;
      }
      for (const child of c.children) {
        if (child instanceof THREE.LineSegments) {
          const lm = child.material as THREE.LineBasicMaterial;
          if (lm.userData.baseOpacity === undefined) lm.userData.baseOpacity = lm.opacity;
          lm.opacity =
            style === "ghost"
              ? Math.min(1, lm.userData.baseOpacity * 0.25 * ghostFactor)
              : lm.userData.baseOpacity;
        }
      }
    }
  });
}

export class BimEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private persp: THREE.PerspectiveCamera;
  private ortho: THREE.OrthographicCamera;
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private controls: OrbitControls;
  private sun: THREE.DirectionalLight;
  private root = new THREE.Group();
  private overlay = new THREE.Group();
  private grid: THREE.GridHelper;
  private ground: THREE.Mesh;

  private marker: THREE.Mesh;
  private wallGhost: THREE.Mesh;
  private boxGhost: THREE.Mesh;
  private slabLine: THREE.Line;
  private runGhost = new THREE.Group();
  private runDrop: THREE.LineSegments;
  private runGhostKey = "";

  private entries = new Map<string, Entry>();
  private registry = new Map<string, THREE.Object3D>();
  private highlighted = new Set<THREE.Object3D>();
  private hoverId: string | null = null;

  private state!: EngineState;
  private viewMode: ViewMode = "3d";
  private saved3d: { pos: THREE.Vector3; target: THREE.Vector3 } | null = null;
  private clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);

  private pointer = new THREE.Vector2();
  private raycaster = new THREE.Raycaster();
  private down: { x: number; y: number } | null = null;
  private shift = false;
  private inside = false;

  private drawStart: Vec2 | null = null;
  private chainFirst: Vec2 | null = null;
  private chainCount = 0;
  private slabPoints: Vec2[] = [];
  private runPoints: Vec2[] = [];
  private openingTarget: { hostId: string; offset: number; issue: string | null } | null = null;
  private deviceTarget: DeviceTarget | null = null;

  private raf = 0;
  private needsRender = true;
  private resizeObserver: ResizeObserver;
  private disposed = false;
  private fittedOnce = false;

  constructor(
    private container: HTMLElement,
    private cb: EngineCallbacks,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // Section cuts are applied per material (see applyClipping) so services can
    // stay visible above the plan-view cut.
    this.renderer.localClippingEnabled = true;
    const canvas = this.renderer.domElement;
    canvas.style.position = "absolute";
    canvas.style.inset = "0";
    canvas.style.touchAction = "none";
    container.appendChild(canvas);

    this.scene.background = new THREE.Color("#eef1f6");
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xaab3c2, 1.05));
    this.sun = new THREE.DirectionalLight(0xffffff, 1.9);
    this.sun.position.set(17, 20, 11);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -25;
    sc.right = 25;
    sc.top = 25;
    sc.bottom = -25;
    sc.near = 1;
    sc.far = 90;
    sc.updateProjectionMatrix();
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.06;
    this.sun.target.position.set(5, 0, 3);
    this.scene.add(this.sun, this.sun.target);

    this.ground = new THREE.Mesh(
      new THREE.PlaneGeometry(600, 600),
      new THREE.ShadowMaterial({ opacity: 0.14 }),
    );
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -0.02;
    this.ground.receiveShadow = true;
    this.ground.raycast = () => {};
    this.scene.add(this.ground);

    this.grid = new THREE.GridHelper(120, 120, 0x8b95a5, 0xcbd2dc);
    (this.grid.material as THREE.Material).transparent = true;
    (this.grid.material as THREE.Material).opacity = 0.7;
    this.grid.raycast = () => {};
    this.scene.add(this.grid);

    this.scene.add(this.root, this.overlay);

    // helpers shown while using tools
    this.marker = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xf97316, depthTest: false }),
    );
    this.marker.renderOrder = 20;
    const ghostMat = (color: number) =>
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      });
    this.wallGhost = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), ghostMat(0x2563eb));
    this.boxGhost = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), ghostMat(0x22c55e));
    this.slabLine = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0x2563eb, depthTest: false }),
    );
    this.slabLine.renderOrder = 15;
    this.runDrop = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0x475569, transparent: true, opacity: 0.5, depthTest: false }),
    );
    this.runDrop.renderOrder = 14;
    for (const o of [this.marker, this.wallGhost, this.boxGhost, this.slabLine, this.runGhost, this.runDrop]) {
      o.visible = false;
      o.raycast = () => {};
      this.overlay.add(o);
    }

    this.persp = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
    this.persp.position.set(15, 11, 16);
    this.ortho = new THREE.OrthographicCamera(-10, 10, 10, -10, -1000, 1000);
    this.camera = this.persp;

    this.controls = new OrbitControls(this.persp, canvas);
    this.controls.target.set(5, 1, 2);
    this.controls.maxPolarAngle = Math.PI / 2 - 0.02;
    this.controls.maxDistance = 300;
    this.controls.zoomToCursor = true;
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
    this.controls.addEventListener("change", this.requestRender);
    this.controls.update();

    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointerleave", this.onPointerLeave);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.loop();
  }

  // ------------------------------------------------------------------ public API

  update(state: EngineState) {
    const prev = this.state;
    this.state = state;

    if (!prev || prev.model !== state.model) this.syncModel();

    const toolChanged = !prev || prev.tool !== state.tool || prev.activeLevelId !== state.activeLevelId;
    if (toolChanged) this.cancelDrawing();

    this.applyStyles();

    if (!prev || prev.viewMode !== state.viewMode) this.applyViewMode(state.viewMode);

    const level = this.level();
    this.grid.position.y = (level?.elevation ?? 0) - 0.01;

    this.applyClipping();

    this.applyHighlights();
    if (toolChanged || (prev && prev.options !== state.options)) this.refreshTool();

    // Frame the model once on load only – never jump the camera while the user is drawing.
    if (!this.fittedOnce) {
      this.fittedOnce = true;
      if (this.entries.size > 0) this.fit();
    }
    this.requestRender();
  }

  fit() {
    const box = new THREE.Box3();
    let any = false;
    for (const e of this.entries.values()) {
      if (e.style === "hidden") continue;
      box.expandByObject(e.object);
      any = true;
    }
    if (!any || box.isEmpty()) {
      box.set(new THREE.Vector3(-5, 0, -5), new THREE.Vector3(5, 3, 5));
    }
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());

    this.sun.target.position.set(center.x, 0, center.z);
    this.sun.position.set(center.x + 17, 20, center.z + 11);

    if (this.viewMode === "plan") {
      const aspect = this.aspect();
      this.controls.target.set(center.x, 0, center.z);
      this.ortho.position.set(center.x, 200, center.z + 0.0001);
      const needed = Math.max(size.z, size.x / aspect, 4) * 1.3;
      this.ortho.zoom = PLAN_VIEW_HEIGHT / needed;
    } else {
      const radius = Math.max(size.length() / 2, 3);
      const dist = (radius / Math.sin(THREE.MathUtils.degToRad(this.persp.fov) / 2)) * 0.85;
      const dir = new THREE.Vector3(0.75, 0.6, 1).normalize();
      this.controls.target.copy(center);
      this.persp.position.copy(center).addScaledVector(dir, dist);
    }
    this.persp.updateProjectionMatrix();
    this.ortho.updateProjectionMatrix();
    this.controls.update();
    this.requestRender();
  }

  isDrawing(): boolean {
    return this.drawStart !== null || this.slabPoints.length > 0 || this.runPoints.length > 0;
  }

  cancelDrawing() {
    this.drawStart = null;
    this.chainFirst = null;
    this.chainCount = 0;
    this.slabPoints = [];
    this.runPoints = [];
    this.runGhostKey = "";
    this.openingTarget = null;
    this.deviceTarget = null;
    this.hideGhosts();
    this.requestRender();
  }

  /** Enter key: closes a floor sketch / finishes a run; for walls it ends the chain. */
  finishDrawing() {
    const tool = this.state?.tool;
    if ((tool === "slab" || tool === "roof") && this.slabPoints.length >= 3) {
      this.cb.onAddSlab(this.slabPoints.slice());
    }
    if (tool === "run" && this.runPoints.length >= 2) {
      this.cb.onAddRun(this.runPoints.slice());
    }
    this.cancelDrawing();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    const canvas = this.renderer.domElement;
    canvas.removeEventListener("pointermove", this.onPointerMove);
    canvas.removeEventListener("pointerdown", this.onPointerDown);
    canvas.removeEventListener("pointerup", this.onPointerUp);
    canvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    for (const e of this.entries.values()) disposeObject(e.object);
    disposeObject(this.overlay);
    disposeObject(this.grid);
    disposeObject(this.ground);
    this.entries.clear();
    this.renderer.dispose();
    canvas.remove();
  }

  // ------------------------------------------------------------------ internals

  private requestRender = () => {
    this.needsRender = true;
  };

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    if (!this.needsRender) return;
    this.needsRender = false;
    this.renderer.render(this.scene, this.camera);
  };

  private aspect() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    return w / h;
  }

  private resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, true);
    const aspect = w / h;
    this.persp.aspect = aspect;
    this.persp.updateProjectionMatrix();
    this.ortho.left = (-PLAN_VIEW_HEIGHT * aspect) / 2;
    this.ortho.right = (PLAN_VIEW_HEIGHT * aspect) / 2;
    this.ortho.top = PLAN_VIEW_HEIGHT / 2;
    this.ortho.bottom = -PLAN_VIEW_HEIGHT / 2;
    this.ortho.updateProjectionMatrix();
    this.requestRender();
  }

  private level(id = this.state?.activeLevelId) {
    return this.state?.model.levels.find((l) => l.id === id);
  }

  private applyViewMode(mode: ViewMode) {
    if (mode === this.viewMode) return;
    // drafting-style plan: no sun shadows, no ground shadow catcher
    this.sun.castShadow = mode === "3d";
    this.ground.visible = mode === "3d";
    if (mode === "plan") {
      this.saved3d = {
        pos: this.persp.position.clone(),
        target: this.controls.target.clone(),
      };
      this.viewMode = "plan";
      this.camera = this.ortho;
      this.controls.object = this.ortho;
      this.controls.enableRotate = false;
      this.controls.mouseButtons = {
        LEFT: THREE.MOUSE.PAN,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.PAN,
      };
      this.controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
      this.fit();
    } else {
      this.viewMode = "3d";
      this.camera = this.persp;
      this.controls.object = this.persp;
      this.controls.enableRotate = true;
      this.controls.mouseButtons = {
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.PAN,
      };
      this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
      if (this.saved3d) {
        this.persp.position.copy(this.saved3d.pos);
        this.controls.target.copy(this.saved3d.target);
      }
      this.controls.update();
    }
    this.requestRender();
  }

  // ---- model -> scene sync

  private syncModel() {
    const { model } = this.state;
    const levels = new Map(model.levels.map((l) => [l.id, l]));
    const hosted = openingsByHost(model);
    const wallsByLevel = new Map<string, WallEl[]>();
    const wallsById = new Map<string, WallEl>();
    for (const e of model.elements) {
      if (!isWall(e)) continue;
      wallsById.set(e.id, e);
      const list = wallsByLevel.get(e.levelId) ?? [];
      list.push(e);
      wallsByLevel.set(e.levelId, list);
    }

    const seen = new Set<string>();
    for (const el of model.elements) {
      if (isOpening(el)) continue;
      const level = levels.get(el.levelId);
      if (!level) continue;
      seen.add(el.id);

      let key: string;
      let build: () => THREE.Object3D;
      let system: ServiceSystem | "architecture" = "architecture";
      if (isWall(el)) {
        const siblings = wallsByLevel.get(el.levelId) ?? [];
        const ops = hosted.get(el.id) ?? [];
        key = JSON.stringify([el, ops, level.elevation, wallExtensions(el, siblings)]);
        build = () => buildWall(el, ops, siblings, level);
      } else if (isColumn(el)) {
        key = JSON.stringify([el, level.elevation]);
        build = () => buildColumn(el, level);
      } else if (isSlab(el)) {
        key = JSON.stringify([el, level.elevation]);
        build = () => buildSlab(el, level);
      } else if (isRoof(el)) {
        key = JSON.stringify([el, level.elevation]);
        build = () => buildRoof(el, level);
      } else if (isRun(el)) {
        system = el.system;
        key = JSON.stringify([el, level.elevation]);
        build = () => buildRun(el, level);
      } else if (isDevice(el)) {
        system = el.system;
        const host = el.hostId ? wallsById.get(el.hostId) : undefined;
        const anchor: DeviceAnchor | null = deviceAnchor(el, host);
        key = JSON.stringify([el, el.hostId ? anchor : null, level.elevation]);
        build = () => buildDevice(el, level, deviceTypeOf(el), anchor);
      } else {
        continue;
      }

      const existing = this.entries.get(el.id);
      if (existing && existing.key === key) {
        existing.levelId = el.levelId;
        existing.system = system;
        continue;
      }
      if (existing) {
        this.root.remove(existing.object);
        disposeObject(existing.object);
      }
      const object = build();
      this.root.add(object);
      this.entries.set(el.id, { key, object, levelId: el.levelId, system, style: "normal" });
    }

    for (const [id, entry] of this.entries) {
      if (seen.has(id)) continue;
      this.root.remove(entry.object);
      disposeObject(entry.object);
      this.entries.delete(id);
    }

    // NOTE: `highlighted` is intentionally kept – applyHighlights() resets those
    // objects (even if they were just rebuilt) before applying the new state.
    this.registry.clear();
    for (const entry of this.entries.values()) {
      entry.object.traverse((o) => {
        if (typeof o.userData.elementId === "string") this.registry.set(o.userData.elementId, o);
      });
    }
    if (this.hoverId && !this.registry.has(this.hoverId)) this.hoverId = null;
  }

  /**
   * One style pass for both "which level" and "which discipline". The lens is
   * applied on top of the level style: the active discipline stays normal, the
   * building fabric ghosts behind it, other systems disappear.
   */
  private applyStyles() {
    const { levelMode, activeLevelId, viewMode, discipline } = this.state;
    const mode: LevelMode = viewMode === "plan" ? "active" : levelMode;
    const ghostOpacity = viewMode === "plan" ? 0.3 : 0.16;
    for (const entry of this.entries.values()) {
      let style: Style = "normal";
      if (entry.levelId !== activeLevelId) {
        style = mode === "all" ? "normal" : mode === "ghost" ? "ghost" : "hidden";
      }
      if (discipline !== "all") {
        if (entry.system === "architecture") {
          if (discipline !== "architecture" && style !== "hidden") style = "ghost";
        } else if (entry.system !== discipline) {
          style = "hidden";
        }
      }
      applyStyle(entry.object, style, ghostOpacity);
      entry.style = style;
    }
  }

  /**
   * Section cut, applied per material. In plan view the building is cut 1.2 m
   * above the level but services are exempt, so ceiling lights / conduits /
   * supply pipes stay visible exactly where they are routed.
   */
  private applyClipping() {
    const cut = this.state.cutHeight;
    this.clipPlane.constant = cut ?? 0;
    const plan = this.viewMode === "plan";
    for (const entry of this.entries.values()) {
      const exempt = cut !== null && plan && entry.system !== "architecture";
      const want = cut !== null && !exempt ? [this.clipPlane] : null;
      const wantLen = want ? want.length : 0;
      entry.object.traverse((c) => {
        const mat = (c as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (!mat) return;
        for (const m of Array.isArray(mat) ? mat : [mat]) {
          if (!("clippingPlanes" in m)) continue;
          const had = m.clippingPlanes ? m.clippingPlanes.length : 0;
          if (had === wantLen) continue;
          m.clippingPlanes = want;
          m.needsUpdate = true;
        }
      });
    }
  }

  private applyHighlights() {
    for (const o of this.highlighted) setEmissive(o, 0x000000, 0);
    this.highlighted.clear();
    const sel = this.state.selectedId;
    if (this.hoverId && this.hoverId !== sel) {
      const o = this.registry.get(this.hoverId);
      if (o) {
        setEmissive(o, 0x3b82f6, 0.16);
        this.highlighted.add(o);
      }
    }
    if (sel) {
      const o = this.registry.get(sel);
      if (o) {
        setEmissive(o, 0x2563eb, 0.38);
        this.highlighted.add(o);
      }
    }
  }

  // ---- picking helpers

  private pickableObjects(filter?: (e: Entry) => boolean): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    for (const e of this.entries.values()) {
      if (e.style !== "normal") continue;
      if (filter && !filter(e)) continue;
      out.push(e.object);
    }
    return out;
  }

  private pick(objects: THREE.Object3D[]): THREE.Intersection | null {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const cut = this.state.cutHeight;
    const plan = this.viewMode === "plan";
    const hits = this.raycaster.intersectObjects(objects, true);
    for (const h of hits) {
      if (!(h.object instanceof THREE.Mesh)) continue;
      // Clipped away – not visible. Services are exempt in plan view (see applyClipping).
      if (cut !== null && h.point.y > cut && !(plan && this.isService(h.object))) continue;
      return h;
    }
    return null;
  }

  /** True when the hit belongs to a service (run / device) entry. */
  private isService(obj: THREE.Object3D): boolean {
    let o: THREE.Object3D | null = obj;
    while (o) {
      const s = o.userData.system;
      if (typeof s === "string") return s !== "architecture";
      o = o.parent;
    }
    return false;
  }

  private elementIdOf(obj: THREE.Object3D | null): string | null {
    let o: THREE.Object3D | null = obj;
    while (o) {
      if (typeof o.userData.elementId === "string") return o.userData.elementId;
      o = o.parent;
    }
    return null;
  }

  private wallIdOf(obj: THREE.Object3D | null): string | null {
    let o: THREE.Object3D | null = obj;
    while (o) {
      if (o.userData.kind === "wall") return o.userData.elementId as string;
      o = o.parent;
    }
    return null;
  }

  private groundPoint(): THREE.Vector3 | null {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const elevation = this.level()?.elevation ?? 0;
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -elevation);
    return this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
  }

  private snapRadius() {
    // While routing a run, keep the snap radius tight: clicking the last vertex
    // finishes the route, so a wide radius would end runs that are still growing.
    if (this.state.tool === "run" && this.runPoints.length > 0) return 0.15;
    if (this.viewMode === "plan") return 0.4 / this.ortho.zoom;
    const d = this.persp.position.distanceTo(this.controls.target);
    return THREE.MathUtils.clamp(d * 0.02, 0.15, 0.6);
  }

  private snapTargets(): Vec2[] {
    const { model, activeLevelId } = this.state;
    const pts: Vec2[] = [];
    for (const e of model.elements) {
      if (e.levelId !== activeLevelId) continue;
      if (isWall(e)) pts.push(e.start, e.end);
      else if (isColumn(e)) pts.push(e.position);
      else if (isSlab(e)) pts.push(...e.points);
      else if (isRun(e)) pts.push(...e.points);
      else if (isDevice(e)) pts.push(e.position);
    }
    pts.push(...this.slabPoints, ...this.runPoints);
    return pts;
  }

  /** Cursor position on the active level plane, with endpoint / grid / ortho snapping. */
  private cursor(): { point: Vec2; endpoint: boolean } | null {
    const p = this.groundPoint();
    if (!p) return null;
    const opts = this.state.options;

    let best: Vec2 | null = null;
    let bestD = this.snapRadius();
    for (const t of this.snapTargets()) {
      const d = Math.hypot(t[0] - p.x, t[1] - p.z);
      if (d < bestD) {
        bestD = d;
        best = t;
      }
    }
    if (best) return { point: [best[0], best[1]], endpoint: true };

    let x = p.x;
    let z = p.z;
    const ref =
      this.drawStart ??
      this.slabPoints[this.slabPoints.length - 1] ??
      this.runPoints[this.runPoints.length - 1] ??
      null;
    if (this.shift && ref) {
      if (Math.abs(x - ref[0]) > Math.abs(z - ref[1])) z = ref[1];
      else x = ref[0];
    }
    if (opts.snap && opts.grid > 0) {
      x = Math.round(x / opts.grid) * opts.grid;
      z = Math.round(z / opts.grid) * opts.grid;
      if (this.shift && ref) {
        // keep the orthogonal lock after grid rounding
        if (Math.abs(p.x - ref[0]) > Math.abs(p.z - ref[1])) z = ref[1];
        else x = ref[0];
      }
    }
    return { point: [x, z], endpoint: false };
  }

  // ---- tools

  private hideGhosts() {
    this.marker.visible = false;
    this.wallGhost.visible = false;
    this.boxGhost.visible = false;
    this.slabLine.visible = false;
    this.runGhost.visible = false;
    this.runDrop.visible = false;
  }

  private refreshTool() {
    this.openingTarget = null;
    this.deviceTarget = null;
    this.hideGhosts();
    this.updateTool();
  }

  private updateTool() {
    const { tool, options } = this.state;
    const elevation = this.level()?.elevation ?? 0;

    if (!this.inside) {
      this.hideGhosts();
      return;
    }

    if (tool === "select") {
      this.hideGhosts();
      const hit = this.pick(this.pickableObjects());
      const id = hit ? this.elementIdOf(hit.object) : null;
      if (id !== this.hoverId) {
        this.hoverId = id;
        this.applyHighlights();
      }
      this.cb.onStatus(id ? "Click to select" : "");
      this.requestRender();
      return;
    }

    if (tool === "door" || tool === "window") {
      this.updateOpeningGhost();
      this.requestRender();
      return;
    }

    if (tool === "device") {
      this.updateDeviceGhost();
      this.requestRender();
      return;
    }

    const c = this.cursor();
    if (!c) {
      this.hideGhosts();
      return;
    }
    const [x, z] = c.point;
    this.marker.visible = true;
    // the run tool draws on its centreline plane, everything else on the level plane
    this.marker.position.set(x, elevation + (tool === "run" ? options.runElevation : 0) + 0.03, z);
    const mat = this.marker.material as THREE.MeshBasicMaterial;
    mat.color.setHex(c.endpoint ? 0x22c55e : 0xf97316);

    if (tool === "run") {
      this.updateRunGhost(c.point);
    } else if (tool === "wall") {
      const type = wallTypeOf({ typeId: options.wallTypeId });
      if (this.drawStart) {
        const dx = x - this.drawStart[0];
        const dz = z - this.drawStart[1];
        const len = Math.hypot(dx, dz);
        this.wallGhost.visible = len > 0.01;
        this.wallGhost.scale.set(Math.max(len, 0.01), options.wallHeight, type.thickness);
        this.wallGhost.position.set(
          this.drawStart[0] + dx / 2,
          elevation + options.wallHeight / 2,
          this.drawStart[1] + dz / 2,
        );
        this.wallGhost.rotation.set(0, -Math.atan2(dz, dx), 0);
        const angle = (((Math.atan2(-dz, dx) * 180) / Math.PI) + 360) % 360;
        this.cb.onStatus(
          `Length ${len.toFixed(2)} m · Angle ${angle.toFixed(0)}° · Click to place, Esc to finish`,
        );
      } else {
        this.wallGhost.visible = false;
        this.cb.onStatus(`x ${x.toFixed(2)}  z ${z.toFixed(2)} · Click to set the wall start`);
      }
    } else if (tool === "column") {
      this.boxGhost.visible = true;
      (this.boxGhost.material as THREE.MeshBasicMaterial).color.setHex(0x2563eb);
      this.boxGhost.scale.set(options.columnWidth, options.columnHeight, options.columnDepth);
      this.boxGhost.position.set(x, elevation + options.columnHeight / 2, z);
      this.boxGhost.rotation.set(0, 0, 0);
      this.cb.onStatus(`x ${x.toFixed(2)}  z ${z.toFixed(2)} · Click to place a column`);
    } else if (tool === "slab" || tool === "roof") {
      const pts = [...this.slabPoints, c.point];
      const verts = pts.map((p) => new THREE.Vector3(p[0], elevation + 0.03, p[1]));
      if (pts.length >= 3) verts.push(verts[0].clone());
      this.slabLine.geometry.dispose();
      this.slabLine.geometry = new THREE.BufferGeometry().setFromPoints(verts);
      this.slabLine.visible = verts.length >= 2;
      const what = tool === "roof" ? "roof footprint" : "floor";
      this.cb.onStatus(
        this.slabPoints.length === 0
          ? `Click to add the first corner of the ${what}`
          : `${this.slabPoints.length} corner(s) · Click the first corner or press Enter to close`,
      );
    }
    this.requestRender();
  }

  private updateOpeningGhost() {
    const { model, activeLevelId, options, tool } = this.state;
    this.marker.visible = false;
    this.wallGhost.visible = false;
    this.slabLine.visible = false;
    this.openingTarget = null;

    const hit = this.pick(
      this.pickableObjects((e) => e.levelId === activeLevelId && e.object.userData.kind === "wall"),
    );
    const wallId = hit ? this.wallIdOf(hit.object) : null;
    const wall = wallId ? model.elements.find((e): e is WallEl => e.id === wallId && isWall(e)) : null;
    if (!hit || !wall) {
      this.boxGhost.visible = false;
      this.cb.onStatus(`Hover over a wall to place a ${tool}`);
      return;
    }

    const v = wallVector(wall);
    const rel = (hit.point.x - wall.start[0]) * v.ux + (hit.point.z - wall.start[1]) * v.uz;
    const { width, height } = options.opening;
    const sill = tool === "door" ? 0 : options.opening.sill;
    const minC = width / 2 + OPENING_MARGIN;
    const maxC = v.len - width / 2 - OPENING_MARGIN;
    let offset = Math.round(rel / 0.05) * 0.05;
    if (minC <= maxC) offset = THREE.MathUtils.clamp(offset, minC, maxC);

    const cand: OpeningEl = {
      id: "__ghost",
      type: tool === "door" ? "door" : "window",
      levelId: wall.levelId,
      hostId: wall.id,
      offset,
      width,
      height,
      sill,
    };
    const siblings = model.elements.filter(
      (e): e is OpeningEl => isOpening(e) && e.hostId === wall.id,
    );
    const issue = openingIssue(wall, siblings, cand);
    this.openingTarget = { hostId: wall.id, offset, issue };

    const t = wallTypeOf(wall).thickness;
    const elevation = this.level(wall.levelId)?.elevation ?? 0;
    const h = Math.min(height, wall.height - sill - 0.05);
    this.boxGhost.visible = true;
    (this.boxGhost.material as THREE.MeshBasicMaterial).color.setHex(issue ? 0xef4444 : 0x22c55e);
    this.boxGhost.scale.set(width, Math.max(h, 0.1), t + 0.08);
    this.boxGhost.position.set(
      wall.start[0] + v.ux * offset,
      elevation + sill + Math.max(h, 0.1) / 2,
      wall.start[1] + v.uz * offset,
    );
    this.boxGhost.rotation.set(0, -Math.atan2(v.uz, v.ux), 0);
    this.cb.onStatus(
      issue ? `Cannot place here: ${issue}` : `Offset ${offset.toFixed(2)} m · Click to place`,
    );
  }

  /** Live preview of the run being routed: real tube geometry at the run elevation + drop lines. */
  private updateRunGhost(cursorPt: Vec2) {
    const { options, activeLevelId } = this.state;
    const level = this.level();
    if (!level) return;
    const type = runTypeById(options.runTypeId);
    const pts: Vec2[] = [...this.runPoints, cursorPt];
    const el: ServiceRunEl = {
      id: "__ghost",
      type: "run",
      levelId: activeLevelId,
      system: type.system,
      typeId: type.id,
      points: pts,
      elevation: options.runElevation,
      slope: options.runSlope,
    };

    if (pts.length < 2) {
      this.runGhost.visible = false;
      this.runDrop.visible = false;
      this.cb.onStatus(
        `x ${cursorPt[0].toFixed(2)}  z ${cursorPt[1].toFixed(2)} · Elevation ${el.elevation.toFixed(2)} m · Click to start the run`,
      );
      return;
    }

    const key = JSON.stringify([pts, type.id, el.elevation, el.slope, level.elevation]);
    if (key !== this.runGhostKey) {
      this.runGhostKey = key;
      for (const child of [...this.runGhost.children]) {
        this.runGhost.remove(child);
        disposeObject(child);
      }
      const ghost = buildRun(el, level);
      ghost.traverse((o) => {
        if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial) {
          o.material.transparent = true;
          o.material.opacity = 0.55;
          o.material.depthWrite = false;
        }
      });
      this.runGhost.add(ghost);
    }
    this.runGhost.visible = true;

    const drop: THREE.Vector3[] = [];
    for (const v of runVertices(el)) {
      drop.push(new THREE.Vector3(v.point[0], level.elevation + v.y, v.point[1]));
      drop.push(new THREE.Vector3(v.point[0], level.elevation, v.point[1]));
    }
    this.runDrop.geometry.dispose();
    this.runDrop.geometry = new THREE.BufferGeometry().setFromPoints(drop);
    (this.runDrop.material as THREE.LineBasicMaterial).color.set(systemDef(type.system).color);
    this.runDrop.visible = true;

    const len = polylineLength(pts);
    const endY = el.elevation + el.slope * len;
    this.cb.onStatus(
      `${this.runPoints.length} point(s) · ${len.toFixed(2)} m · Elev ${el.elevation.toFixed(2)} → ${endY.toFixed(2)} m · Click to add a point, Enter to finish`,
    );
  }

  /** Precinct of the device tool: wall-hosted devices hover a wall, the rest follow the cursor. */
  private updateDeviceGhost() {
    const { model, activeLevelId, options } = this.state;
    this.marker.visible = false;
    this.wallGhost.visible = false;
    this.slabLine.visible = false;
    this.runGhost.visible = false;
    this.runDrop.visible = false;
    this.deviceTarget = null;

    const type = deviceTypeById(options.deviceTypeId);
    const glyph = DEVICE_GHOST[type.glyph];
    const elevation = this.level()?.elevation ?? 0;
    const mount = options.deviceElevation;
    const ghostMat = this.boxGhost.material as THREE.MeshBasicMaterial;

    if (type.wallHosted) {
      const hit = this.pick(
        this.pickableObjects((e) => e.levelId === activeLevelId && e.object.userData.kind === "wall"),
      );
      const wallId = hit ? this.wallIdOf(hit.object) : null;
      const wall = wallId
        ? model.elements.find((e): e is WallEl => e.id === wallId && isWall(e))
        : null;
      if (!hit || !wall) {
        this.boxGhost.visible = false;
        this.cb.onStatus(`Hover over a wall to place ${type.name} · wall-hosted`);
        return;
      }
      const v = wallVector(wall);
      const rel = (hit.point.x - wall.start[0]) * v.ux + (hit.point.z - wall.start[1]) * v.uz;
      const half = glyph.w / 2 + 0.02;
      const fits = v.len >= half * 2;
      const raw = Math.round(rel / 0.05) * 0.05;
      const offset = fits ? THREE.MathUtils.clamp(raw, half, v.len - half) : v.len / 2;
      const issue = fits ? null : "Device does not fit on the wall length";
      const position: Vec2 = [wall.start[0] + v.ux * offset, wall.start[1] + v.uz * offset];
      this.deviceTarget = { host: { hostId: wall.id, offset }, position, issue };

      const t = wallTypeOf(wall).thickness;
      const wallElev = this.level(wall.levelId)?.elevation ?? elevation;
      this.boxGhost.visible = true;
      ghostMat.color.setHex(issue ? 0xef4444 : 0x22c55e);
      this.boxGhost.scale.set(glyph.w, glyph.h, t + 0.06);
      this.boxGhost.position.set(position[0], wallElev + mount + glyph.y, position[1]);
      this.boxGhost.rotation.set(0, -Math.atan2(v.uz, v.ux), 0);
      this.cb.onStatus(
        issue ? `Cannot place here: ${issue}` : `Offset ${offset.toFixed(2)} m · Click to place ${type.name}`,
      );
      return;
    }

    const c = this.cursor();
    if (!c) {
      this.boxGhost.visible = false;
      return;
    }
    const [x, z] = c.point;
    this.deviceTarget = { host: null, position: c.point, issue: null };
    this.boxGhost.visible = true;
    ghostMat.color.setHex(0x22c55e);
    this.boxGhost.scale.set(glyph.w, glyph.h, glyph.d);
    this.boxGhost.position.set(x, elevation + mount + glyph.y, z);
    this.boxGhost.rotation.set(0, 0, 0);
    this.cb.onStatus(
      `x ${x.toFixed(2)}  z ${z.toFixed(2)} · Mount ${mount.toFixed(2)} m · Click to place ${type.name}`,
    );
  }

  // ---- pointer events

  private setPointer(e: PointerEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private onPointerMove = (e: PointerEvent) => {
    if (e.buttons !== 0) return; // dragging = camera navigation
    this.inside = true;
    this.setPointer(e);
    this.shift = e.shiftKey;
    this.updateTool();
  };

  private onPointerLeave = () => {
    this.inside = false;
    this.hideGhosts();
    this.cb.onStatus("");
    if (this.hoverId) {
      this.hoverId = null;
      this.applyHighlights();
    }
    this.requestRender();
  };

  private onPointerDown = (e: PointerEvent) => {
    this.down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
  };

  private onPointerUp = (e: PointerEvent) => {
    const d = this.down;
    this.down = null;
    if (!d || e.button !== 0) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return; // it was a drag
    this.inside = true;
    this.setPointer(e);
    this.shift = e.shiftKey;
    this.handleClick();
  };

  private handleClick() {
    const { tool } = this.state;
    if (tool === "select") {
      const hit = this.pick(this.pickableObjects());
      this.cb.onSelect(hit ? this.elementIdOf(hit.object) : null);
      return;
    }

    if (tool === "door" || tool === "window") {
      this.updateOpeningGhost();
      const t = this.openingTarget;
      if (t && !t.issue) this.cb.onAddOpening(t.hostId, t.offset);
      return;
    }

    if (tool === "device") {
      this.updateDeviceGhost();
      const t = this.deviceTarget;
      if (t && !t.issue) this.cb.onAddDevice(t.position, t.host);
      return;
    }

    const c = this.cursor();
    if (!c) return;
    const p = c.point;

    if (tool === "run") {
      const last = this.runPoints[this.runPoints.length - 1];
      // clicking the last vertex again ends the route (same gesture as the slabs)
      if (last && dist(p, last) < 0.05) {
        if (this.runPoints.length >= 2) this.finishDrawing();
        return;
      }
      this.runPoints.push(p);
      this.updateTool();
      return;
    }

    if (tool === "wall") {
      if (!this.drawStart) {
        this.drawStart = p;
        this.chainFirst = p;
        this.chainCount = 0;
        return;
      }
      if (dist(p, this.drawStart) < 0.05) {
        this.cancelDrawing();
        return;
      }
      this.cb.onAddWall(this.drawStart, p);
      this.chainCount += 1;
      const closed = this.chainFirst && this.chainCount >= 2 && dist(p, this.chainFirst) < 0.05;
      if (closed) {
        this.cancelDrawing();
      } else {
        this.drawStart = p;
        this.updateTool();
      }
    } else if (tool === "column") {
      this.cb.onAddColumn(p);
    } else if (tool === "slab" || tool === "roof") {
      const first = this.slabPoints[0];
      const last = this.slabPoints[this.slabPoints.length - 1];
      if (this.slabPoints.length >= 3 && (dist(p, first) < 0.05 || dist(p, last) < 0.05)) {
        this.finishDrawing();
        return;
      }
      if (last && dist(p, last) < 0.05) return;
      this.slabPoints.push(p);
      this.updateTool();
    }
  }
}
