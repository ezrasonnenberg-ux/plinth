import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import type {
  BimModel,
  CameraView,
  DeviceGlyph,
  Discipline,
  LevelMode,
  MemberEl,
  OpeningEl,
  RenderStyle,
  SectionAxis,
  SectionCut,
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
  isComponent,
  isDevice,
  isMember,
  isOpening,
  isRoof,
  isRoom,
  isRun,
  isSlab,
  isWall,
  itemTypeById,
  runTypeById,
  systemDef,
  wallTypeOf,
} from "./types";
import type { DeviceAnchor } from "./rules";
import {
  OPENING_MARGIN,
  deviceAnchor,
  dist,
  memberLength,
  openingIssue,
  openingsByHost,
  polygonArea,
  polygonCentroid,
  polylineLength,
  runVertices,
  wallExtensions,
  wallVector,
} from "./rules";
import {
  buildColumn,
  buildComponent,
  buildDevice,
  buildMember,
  buildRoof,
  buildRun,
  buildSlab,
  buildWall,
  disposeObject,
  materialFor,
} from "./geometry";
import { getTextureSet } from "./textures";
import { uid } from "./id";

/**
 * BimEngine: the Three.js "view" of the BIM model.
 *
 *  - syncs scene objects from model data (diffing by element key)
 *  - owns camera / controls / picking / snapping / drawing tools
 *  - never mutates the model: it reports user intent through callbacks
 */

export interface EngineCallbacks {
  onSelect: (id: string | null, additive?: boolean) => void;
  onAddWall: (start: Vec2, end: Vec2) => void;
  onAddColumn: (pos: Vec2) => void;
  /** Item tool: beams and arches sweep between two plan points … */
  onAddMember: (start: Vec2, end: Vec2) => void;
  /** … joints (plates, cleats, brackets) place at a single point. */
  onAddComponent: (pos: Vec2) => void;
  onAddSlab: (points: Vec2[]) => void;
  onAddOpening: (hostId: string, offset: number) => void;
  onAddRun: (points: Vec2[]) => void;
  /** Wall-hosted devices pass their host + offset; free-standing ones pass null. */
  onAddDevice: (position: Vec2, host: { hostId: string; offset: number } | null) => void;
  /** Direct manipulation: drag a wall endpoint (joined corners follow). */
  onMoveWallPoint?: (id: string, which: "start" | "end", pt: Vec2) => void;
  /** Direct manipulation: drag a column, component, or free-standing device. */
  onMoveElement?: (id: string, pt: Vec2) => void;
  /** Direct manipulation: slide a door or window along its host wall. */
  onMoveOpening?: (id: string, offset: number) => void;
  /** Right-click on the model: the picked element id (or null) and the client position. */
  onContextMenu?: (id: string | null, x: number, y: number) => void;
  /** Face-aligned section cut: the section tool reports the face it was placed on. */
  onAddSection?: (cut: SectionCut) => void;
  /** Floating cursor dimension badge while drawing (screen coordinates relative to viewport). */
  onCursorReadout?: (readout: { text: string; x: number; y: number } | null) => void;
  onStatus: (text: string) => void;
}

export interface EngineState {
  model: BimModel;
  activeLevelId: string;
  selectedId: string | null;
  /** Optional multi-selection (Shift+click). Primary element remains `selectedId`. */
  selectedIds?: string[];
  tool: ToolId;
  options: ToolOptions;
  viewMode: ViewMode;
  levelMode: LevelMode;
  cutHeight: number | null;
  /** Which discipline the view shows (editor-local lens, like viewMode). */
  discipline: Discipline;
  /** User-defined section cuts (clip everything, services included). */
  sections: SectionCut[];
  /** Individually hidden elements (context menu "Hide"). */
  hiddenIds: string[];
  /** Room name labels floating in the scene (editor-local toggle). */
  showLabels: boolean;
  /** 3D finish style: "rendered" (IBL, sky, AO, PBR) or "drafting" (crisp CAD edges). */
  renderStyle?: RenderStyle;
  /** Time of day in decimal hours (6..19) driving the sun angle and warmth. */
  sunTime?: number;
  /** Earthy colour hex applied to default exterior walls (`brick-300`). */
  buildingColor?: string;
  /** A saved camera to restore; applied once per nonce. */
  restoreView?: { nonce: number; view: CameraView } | null;
}

type Style = "normal" | "ghost" | "hidden";

interface EntryPart {
  mesh: THREE.Mesh;
  base: THREE.Material;
}

interface EntryEdge {
  line: THREE.LineSegments;
  base: THREE.LineBasicMaterial;
}

interface Entry {
  key: string;
  object: THREE.Object3D;
  levelId: string;
  system: ServiceSystem | "architecture";
  style: Style;
  /** Meshes / outlines of the element, collected once so looks are swapped without traversal. */
  parts: EntryPart[];
  edges: EntryEdge[];
  /** Signature of the last applied look (style + clipping + highlight + fast-nav). */
  look: string;
}

/** The plane set a material variant is clipped by. */
interface ClipSet {
  key: string;
  planes: THREE.Plane[] | null;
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

/**
 * Collect the meshes and outlines of a freshly built element. Base materials are
 * shared between elements, so looks are later applied through `materialFor`
 * variants on these parts (captured once instead of traversing on every change).
 */
function collectParts(object: THREE.Object3D): { parts: EntryPart[]; edges: EntryEdge[] } {
  const parts: EntryPart[] = [];
  const edges: EntryEdge[] = [];
  object.traverse((c) => {
    if (c instanceof THREE.Mesh && c.material instanceof THREE.Material) {
      parts.push({ mesh: c, base: c.material });
    }
    if (c instanceof THREE.LineSegments && c.material instanceof THREE.LineBasicMaterial) {
      edges.push({ line: c, base: c.material });
    }
  });
  return { parts, edges };
}

/** A camera goal for `fit()` / saved-viewpoint restore. */
interface CameraGoal {
  position: THREE.Vector3;
  target: THREE.Vector3;
  zoom: number;
}

const FIT_FLIGHT_MS = 420;

export class BimEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private persp: THREE.PerspectiveCamera;
  private ortho: THREE.OrthographicCamera;
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private controls: OrbitControls;
  private hemi: THREE.HemisphereLight;
  private sun: THREE.DirectionalLight;
  private rim: THREE.DirectionalLight;
  private envMap: THREE.Texture | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private pmrem: THREE.PMREMGenerator | null = null;
  private sky: THREE.Mesh;
  private skyUniforms: { topColor: { value: THREE.Color }; horizonColor: { value: THREE.Color } };
  private fog = new THREE.Fog("#e3ecf5", 55, 195);
  private composer: EffectComposer | null = null;
  private gtaoPass: GTAOPass | null = null;
  private renderStyle: RenderStyle = "rendered";
  private sunTime = 14.5;
  private root = new THREE.Group();
  private overlay = new THREE.Group();
  /** Room name billboards – annotation, so a separate group from the model. */
  private labels = new THREE.Group();
  private labelEntries = new Map<
    string,
    { sprite: THREE.Sprite; texture: THREE.CanvasTexture; key: string }
  >();
  private grid: THREE.GridHelper;
  private ground: THREE.Mesh;
  private renderedGround: THREE.Mesh;

  private marker: THREE.Mesh;
  private wallGhost: THREE.Mesh;
  private boxGhost: THREE.Mesh;
  private slabLine: THREE.Line;
  private runGhost = new THREE.Group();
  private runDrop: THREE.LineSegments;
  private runGhostKey = "";
  private itemGhost = new THREE.Group();
  private itemDrop: THREE.LineSegments;
  private itemGhostKey = "";
  private measureLine: THREE.Line;
  private measureDots: THREE.Points;
  private roomHighlight = new THREE.Group();
  private roomHighlightKey = "";
  /** Interactive drag handles for the selected element in Select mode. */
  private handlesGroup = new THREE.Group();
  private handleMeshes: THREE.Mesh[] = [];
  private activeDrag:
    | { kind: "wall-end"; id: string; which: "start" | "end"; elevation: number }
    | { kind: "element"; id: string; elevation: number }
    | { kind: "opening"; id: string; hostId: string; width: number; elevation: number }
    | null = null;
  private typedLength = "";
  private lastDrawDir: Vec2 | null = null;
  private pointerClient: { x: number; y: number } | null = null;

  private entries = new Map<string, Entry>();
  private registry = new Map<string, THREE.Object3D>();
  private hoverId: string | null = null;

  private state!: EngineState;
  private viewMode: ViewMode = "3d";
  private saved3d: { pos: THREE.Vector3; target: THREE.Vector3 } | null = null;
  /** Horizontal plan-cut plane (y = cutHeight), applied per material. */
  private clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
  /** Section-cut planes, one stable object per section id (offsets update in place). */
  private sectionPool = new Map<string, THREE.Plane>();
  private sectionPlanes: THREE.Plane[] = [];
  private sectionStructure = "";
  /** Stable clipping-plane arrays per plane-set signature (used as material identity). */
  private planeSets = new Map<string, THREE.Plane[]>();
  /** Section helper quads (position of each cut) shown in the viewport. */
  private sectionVisuals = new Map<
    string,
    { mesh: THREE.Mesh; edges: THREE.LineSegments; axis: SectionAxis }
  >();
  private bounds = new THREE.Box3(new THREE.Vector3(-5, 0, -5), new THREE.Vector3(5, 3, 5));

  private pointer = new THREE.Vector2();
  private raycaster = new THREE.Raycaster();
  private down: { x: number; y: number } | null = null;
  private rightDown: { x: number; y: number; moved: boolean } | null = null;
  private shift = false;
  private inside = false;

  private drawStart: Vec2 | null = null;
  private chainFirst: Vec2 | null = null;
  private chainCount = 0;
  private slabPoints: Vec2[] = [];
  private runPoints: Vec2[] = [];
  private measurePoints: Vec2[] = [];
  private openingTarget: { hostId: string; offset: number; issue: string | null } | null = null;
  private deviceTarget: DeviceTarget | null = null;

  private flight: {
    t0: number;
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
    fromTarget: THREE.Vector3;
    toTarget: THREE.Vector3;
    fromZoom: number;
    toZoom: number;
  } | null = null;
  private restoredNonce = -1;

  private baseDpr = 1;
  private fastNav = false;
  private fastNavTimer = 0;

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
    this.baseDpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(this.baseDpr);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Section cuts are applied per material (see applyVisuals) so services can
    // stay visible above the plan-view cut.
    this.renderer.localClippingEnabled = true;
    const canvas = this.renderer.domElement;
    canvas.style.position = "absolute";
    canvas.style.inset = "0";
    canvas.style.touchAction = "none";
    container.appendChild(canvas);

    // Procedural IBL environment so glass, brass, steel and grazing wall angles
    // pick up realistic soft bounce light with zero external assets.
    try {
      this.pmrem = new THREE.PMREMGenerator(this.renderer);
      const roomEnv = new RoomEnvironment();
      this.envRT = this.pmrem.fromScene(roomEnv, 0.04);
      this.envMap = this.envRT.texture;
      roomEnv.dispose();
    } catch {
      this.envMap = null;
    }

    // Sky gradient dome (visible in 3D rendered mode)
    this.skyUniforms = {
      topColor: { value: new THREE.Color("#7fb0e0") },
      horizonColor: { value: new THREE.Color("#e8eff6") },
    };
    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(260, 24, 16),
      new THREE.ShaderMaterial({
        uniforms: this.skyUniforms,
        vertexShader: `
          varying vec3 vWorldPos;
          void main() {
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorldPos = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform vec3 topColor;
          uniform vec3 horizonColor;
          varying vec3 vWorldPos;
          void main() {
            float h = clamp(normalize(vWorldPos).y, 0.0, 1.0);
            float t = pow(h, 0.55);
            gl_FragColor = vec4(mix(horizonColor, topColor, t), 1.0);
          }
        `,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      }),
    );
    this.sky.raycast = () => {};
    this.scene.add(this.sky);

    this.scene.background = new THREE.Color("#e8eff6");
    this.hemi = new THREE.HemisphereLight(0xdce9f8, 0xb8ad9c, 0.92);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xfff1d6, 2.35);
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
    this.sun.shadow.bias = -0.00035;
    this.sun.shadow.normalBias = 0.04;
    this.sun.shadow.radius = 2.5;
    this.sun.target.position.set(5, 0, 3);
    this.scene.add(this.sun, this.sun.target);

    // Subtle cool rim/fill from the opposite side so shadow faces retain form
    this.rim = new THREE.DirectionalLight(0xc7dcf5, 0.45);
    this.rim.position.set(-16, 10, -14);
    this.scene.add(this.rim);

    // Drafting ground (shadow catcher only)
    this.ground = new THREE.Mesh(
      new THREE.PlaneGeometry(600, 600),
      new THREE.ShadowMaterial({ opacity: 0.14 }),
    );
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -0.02;
    this.ground.receiveShadow = true;
    this.ground.raycast = () => {};
    this.scene.add(this.ground);

    // Rendered architectural site ground (matte textured plane fading into fog)
    const groundTex = getTextureSet("ground");
    this.renderedGround = new THREE.Mesh(
      new THREE.PlaneGeometry(500, 500),
      new THREE.MeshStandardMaterial({
        color: groundTex ? "#ffffff" : "#d5dccb",
        map: groundTex?.map ?? null,
        bumpMap: groundTex?.bumpMap ?? null,
        bumpScale: groundTex?.bumpScale ?? 0,
        roughnessMap: groundTex?.roughnessMap ?? null,
        roughness: 0.96,
        metalness: 0,
      }),
    );
    this.renderedGround.rotation.x = -Math.PI / 2;
    this.renderedGround.position.y = -0.025;
    this.renderedGround.receiveShadow = true;
    this.renderedGround.raycast = () => {};
    this.scene.add(this.renderedGround);

    this.grid = new THREE.GridHelper(120, 120, 0x8b95a5, 0xcbd2dc);
    (this.grid.material as THREE.Material).transparent = true;
    (this.grid.material as THREE.Material).opacity = 0.2;
    this.grid.raycast = () => {};
    this.scene.add(this.grid);

    this.scene.add(this.root, this.overlay, this.labels);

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
    this.itemDrop = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.55, depthTest: false }),
    );
    this.itemDrop.renderOrder = 14;
    this.measureLine = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0x0f172a, depthTest: false }),
    );
    this.measureLine.renderOrder = 17;
    this.measureDots = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({ color: 0x0f172a, size: 7, sizeAttenuation: false, depthTest: false }),
    );
    this.measureDots.renderOrder = 18;
    for (const o of [
      this.marker,
      this.wallGhost,
      this.boxGhost,
      this.slabLine,
      this.runGhost,
      this.runDrop,
      this.itemGhost,
      this.itemDrop,
      this.measureLine,
      this.measureDots,
      this.roomHighlight,
      this.handlesGroup,
    ]) {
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
    // Fast-nav: while the camera is moving the renderer drops resolution and
    // freezes the shadow map, then restores full quality shortly after.
    this.controls.addEventListener("start", this.onNavStart);
    this.controls.addEventListener("end", this.onNavEnd);
    this.controls.update();

    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointerleave", this.onPointerLeave);
    canvas.addEventListener("contextmenu", this.onContextMenuEvent);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.initPostProcessing();
    this.applyAtmosphere();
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

    const nextStyle: RenderStyle = state.renderStyle ?? "rendered";
    const nextSun = state.sunTime ?? 14.5;
    const atmosphereChanged =
      !prev ||
      nextStyle !== this.renderStyle ||
      Math.abs(nextSun - this.sunTime) > 1e-4 ||
      prev.viewMode !== state.viewMode;
    this.renderStyle = nextStyle;
    this.sunTime = nextSun;

    if (!prev || prev.viewMode !== state.viewMode) this.applyViewMode(state.viewMode);

    if (atmosphereChanged) this.applyAtmosphere();

    const level = this.level();
    this.grid.position.y = (level?.elevation ?? 0) - 0.01;

    this.syncSections();
    this.applyVisuals(atmosphereChanged);
    this.syncRoomHighlight();
    this.syncHandles();
    this.syncLabels();

    if (state.restoreView && state.restoreView.nonce !== this.restoredNonce) {
      this.restoredNonce = state.restoreView.nonce;
      this.restoreCamera(state.restoreView.view);
    }

    if (toolChanged || (prev && prev.options !== state.options)) this.refreshTool();

    // Frame the model once on load only – never jump the camera while the user is drawing.
    if (!this.fittedOnce) {
      this.fittedOnce = true;
      if (this.entries.size > 0) this.fit(undefined, false);
    }
    this.requestRender();
  }

  /**
   * Frame the model, or a subset of elements (`ids`: one system, one storey, a
   * selection …). Flies the camera to the result unless `animate` is false.
   */
  fit(ids?: string[], animate = true) {
    const want = ids && ids.length > 0 ? new Set(ids) : null;
    const box = new THREE.Box3();
    if (want) {
      for (const id of want) {
        const e = this.entries.get(id);
        if (e) {
          box.expandByObject(e.object);
          continue;
        }
        // Rooms have no scene object of their own: frame their footprint instead.
        const room = this.state.model.elements.find((el) => el.id === id && isRoom(el));
        if (!room || !isRoom(room)) continue;
        const y = this.state.model.levels.find((l) => l.id === room.levelId)?.elevation ?? 0;
        for (const p of room.points) {
          box.expandByPoint(new THREE.Vector3(p[0], y, p[1]));
          box.expandByPoint(new THREE.Vector3(p[0], y + 1.8, p[1]));
        }
      }
    } else {
      for (const e of this.entries.values()) {
        if (e.style === "hidden") continue;
        box.expandByObject(e.object);
      }
    }
    if (box.isEmpty()) box.set(new THREE.Vector3(-5, 0, -5), new THREE.Vector3(5, 3, 5));
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());

    this.sun.target.position.set(center.x, 0, center.z);
    this.updateSunPosition();
    this.fitSunShadow();

    let goal: CameraGoal;
    if (this.viewMode === "plan") {
      const aspect = this.aspect();
      const needed = Math.max(size.z, size.x / aspect, 4) * 1.3;
      goal = {
        position: new THREE.Vector3(center.x, 200, center.z + 0.0001),
        target: new THREE.Vector3(center.x, 0, center.z),
        zoom: PLAN_VIEW_HEIGHT / needed,
      };
    } else {
      const radius = Math.max(size.length() / 2, 3);
      const dist = (radius / Math.sin(THREE.MathUtils.degToRad(this.persp.fov) / 2)) * 0.85;
      const dir = new THREE.Vector3(0.75, 0.6, 1).normalize();
      goal = {
        position: center.clone().addScaledVector(dir, dist),
        target: center,
        zoom: this.ortho.zoom,
      };
    }
    this.flyTo(goal, animate);
  }

  /** Jump/fly the 3D camera to a standard architectural orientation around the model. */
  setCameraPreset(preset: "iso" | "top" | "front" | "back" | "left" | "right") {
    const center = this.bounds.getCenter(new THREE.Vector3());
    const size = this.bounds.getSize(new THREE.Vector3());
    const radius = Math.max(size.length() / 2, 4);
    const dist = (radius / Math.sin(THREE.MathUtils.degToRad(this.persp.fov) / 2)) * 0.9;
    const dirs: Record<typeof preset, THREE.Vector3> = {
      iso: new THREE.Vector3(0.75, 0.6, 1).normalize(),
      top: new THREE.Vector3(0, 1, 0.01).normalize(),
      front: new THREE.Vector3(0, 0.08, 1).normalize(),
      back: new THREE.Vector3(0, 0.08, -1).normalize(),
      left: new THREE.Vector3(-1, 0.08, 0).normalize(),
      right: new THREE.Vector3(1, 0.08, 0).normalize(),
    };
    if (this.viewMode !== "3d") this.applyViewMode("3d");
    this.flyTo({
      position: center.clone().addScaledVector(dirs[preset], dist),
      target: center,
      zoom: this.ortho.zoom,
    });
  }

  /** Snapshot of the current camera – stored in saved viewpoints. */
  cameraView(): CameraView {
    const position = this.camera.position;
    const target = this.controls.target;
    const r = (v: number) => Number(v.toFixed(4));
    return {
      mode: this.viewMode,
      position: [r(position.x), r(position.y), r(position.z)],
      target: [r(target.x), r(target.y), r(target.z)],
      zoom: this.viewMode === "plan" ? Number(this.ortho.zoom.toFixed(4)) : 1,
    };
  }

  isDrawing(): boolean {
    return (
      this.drawStart !== null ||
      this.slabPoints.length > 0 ||
      this.runPoints.length > 0 ||
      this.measurePoints.length > 0
    );
  }

  cancelDrawing() {
    this.drawStart = null;
    this.chainFirst = null;
    this.chainCount = 0;
    this.slabPoints = [];
    this.runPoints = [];
    this.measurePoints = [];
    this.runGhostKey = "";
    this.itemGhostKey = "";
    this.openingTarget = null;
    this.deviceTarget = null;
    this.typedLength = "";
    this.lastDrawDir = null;
    this.hideGhosts();
    this.measureLine.visible = false;
    this.measureDots.visible = false;
    this.cb.onCursorReadout?.(null);
    this.requestRender();
  }

  /**
   * Typed numeric length entry mid-stroke (walls, beams, runs).
   * Returns `true` when the key was consumed so callers suppress normal shortcuts.
   */
  handleLengthKey(key: string): boolean {
    const { tool } = this.state;
    const isBeam = tool === "item" && itemTypeById(this.state.options.itemTypeId).category === "beam";
    const active =
      (tool === "wall" && this.drawStart !== null) ||
      (isBeam && this.drawStart !== null) ||
      (tool === "run" && this.runPoints.length > 0);
    if (!active) {
      if (this.typedLength) {
        this.typedLength = "";
        this.updateTool();
      }
      return false;
    }

    if (/^[0-9]$/.test(key)) {
      if (this.typedLength.length < 8) {
        this.typedLength += key;
        this.updateTool();
      }
      return true;
    }
    if (key === "." && !this.typedLength.includes(".")) {
      this.typedLength = this.typedLength ? `${this.typedLength}.` : "0.";
      this.updateTool();
      return true;
    }
    if (key === "Backspace" && this.typedLength.length > 0) {
      this.typedLength = this.typedLength.slice(0, -1);
      this.updateTool();
      return true;
    }
    if (key === "Escape" && this.typedLength.length > 0) {
      this.typedLength = "";
      this.updateTool();
      return true;
    }
    if (key === "Enter" && this.typedLength.length > 0) {
      const len = Number(this.typedLength);
      if (Number.isFinite(len) && len >= 0.05) {
        const anchor =
          tool === "run" ? this.runPoints[this.runPoints.length - 1] : this.drawStart!;
        const dir = this.lastDrawDir ?? [1, 0];
        const target: Vec2 = [
          Number((anchor[0] + dir[0] * len).toFixed(4)),
          Number((anchor[1] + dir[1] * len).toFixed(4)),
        ];
        this.typedLength = "";
        if (tool === "wall") {
          this.cb.onAddWall(anchor, target);
          this.chainCount += 1;
          this.drawStart = target;
        } else if (isBeam) {
          this.cb.onAddMember(anchor, target);
          this.cancelDrawing();
        } else if (tool === "run") {
          this.runPoints.push(target);
        }
        this.updateTool();
        return true;
      }
      this.typedLength = "";
      this.updateTool();
      return true;
    }
    return false;
  }

  /** Project a cursor point to the typed numeric length along the current stroke direction. */
  private applyTypedLength(anchor: Vec2, point: Vec2): Vec2 {
    const dx = point[0] - anchor[0];
    const dz = point[1] - anchor[1];
    const len = Math.hypot(dx, dz);
    if (len > 0.02) {
      this.lastDrawDir = [dx / len, dz / len];
    }
    const typed = this.typedLength ? Number(this.typedLength) : NaN;
    if (Number.isFinite(typed) && typed >= 0.05) {
      const dir = this.lastDrawDir ?? [1, 0];
      return [anchor[0] + dir[0] * typed, anchor[1] + dir[1] * typed];
    }
    return point;
  }

  /** True when the user is currently typing a segment length or dragging a handle. */
  isTypingLength(): boolean {
    return this.typedLength.length > 0;
  }

  /**
   * Build/position draggable handles for the selected element in Select mode.
   * Disabled during multi-select so dragging stays unambiguous.
   */
  private syncHandles() {
    for (const m of this.handleMeshes) {
      this.handlesGroup.remove(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.handleMeshes = [];

    const { model, selectedId, selectedIds, tool } = this.state;
    if (tool !== "select" || !selectedId || (selectedIds && selectedIds.length > 1)) {
      this.handlesGroup.visible = false;
      return;
    }
    const el = model.elements.find((e) => e.id === selectedId);
    if (!el) {
      this.handlesGroup.visible = false;
      return;
    }
    const level = model.levels.find((l) => l.id === el.levelId);
    if (!level) {
      this.handlesGroup.visible = false;
      return;
    }

    const addHandle = (x: number, y: number, z: number, color: number, data: Record<string, unknown>) => {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.16, 16, 12),
        new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.92 }),
      );
      mesh.position.set(x, y, z);
      mesh.renderOrder = 30;
      mesh.userData = { handle: true, ...data };
      this.handlesGroup.add(mesh);
      this.handleMeshes.push(mesh);
    };

    if (isWall(el)) {
      const y = level.elevation + el.height + 0.14;
      addHandle(el.start[0], y, el.start[1], 0x2563eb, { kind: "wall-end", id: el.id, which: "start", elevation: level.elevation });
      addHandle(el.end[0], y, el.end[1], 0x2563eb, { kind: "wall-end", id: el.id, which: "end", elevation: level.elevation });
    } else if (isColumn(el)) {
      addHandle(el.position[0], level.elevation + el.height + 0.14, el.position[1], 0x16a34a, { kind: "element", id: el.id, elevation: level.elevation });
    } else if (isComponent(el)) {
      addHandle(el.position[0], level.elevation + el.elevation + el.height + 0.14, el.position[1], 0x16a34a, { kind: "element", id: el.id, elevation: level.elevation });
    } else if (isDevice(el) && !el.hostId) {
      addHandle(el.position[0], level.elevation + el.elevation + 0.3, el.position[1], 0x16a34a, { kind: "element", id: el.id, elevation: level.elevation });
    } else if (isOpening(el)) {
      const host = model.elements.find((e) => e.id === el.hostId && isWall(e));
      if (host && isWall(host)) {
        const { ux, uz } = wallVector(host);
        const cx = host.start[0] + ux * el.offset;
        const cz = host.start[1] + uz * el.offset;
        addHandle(cx, level.elevation + el.sill + el.height + 0.16, cz, 0xf59e0b, {
          kind: "opening",
          id: el.id,
          hostId: host.id,
          width: el.width,
          elevation: level.elevation,
        });
      }
    }

    this.handlesGroup.visible = this.handleMeshes.length > 0;
  }

  /** Intersect the active pointer ray with a horizontal plane at `y`. */
  private planeHit(y: number): Vec2 | null {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -y);
    const out = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(plane, out)) return null;
    if (this.state.options.snap) {
      const g = this.state.options.grid || 0.25;
      return [Math.round(out.x / g) * g, Math.round(out.z / g) * g];
    }
    return [out.x, out.z];
  }

  /** Enter key: closes a floor sketch / finishes a run; for walls it ends the chain. */
  finishDrawing() {
    const tool = this.state?.tool;
    if ((tool === "slab" || tool === "roof" || tool === "room") && this.slabPoints.length >= 3) {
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
    window.clearTimeout(this.fastNavTimer);
    const canvas = this.renderer.domElement;
    canvas.removeEventListener("pointermove", this.onPointerMove);
    canvas.removeEventListener("pointerdown", this.onPointerDown);
    canvas.removeEventListener("pointerup", this.onPointerUp);
    canvas.removeEventListener("pointerleave", this.onPointerLeave);
    canvas.removeEventListener("contextmenu", this.onContextMenuEvent);
    this.controls.removeEventListener("start", this.onNavStart);
    this.controls.removeEventListener("end", this.onNavEnd);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    for (const e of this.entries.values()) disposeObject(e.object);
    this.clearLabels();
    disposeObject(this.overlay);
    disposeObject(this.grid);
    disposeObject(this.ground);
    disposeObject(this.renderedGround);
    disposeObject(this.sky);
    this.gtaoPass?.dispose?.();
    this.composer?.dispose?.();
    this.envRT?.dispose();
    this.pmrem?.dispose();
    this.entries.clear();
    this.renderer.dispose();
    canvas.remove();
  }

  // ------------------------------------------------------------------ internals

  private initPostProcessing() {
    try {
      const w = Math.max(1, this.container.clientWidth);
      const h = Math.max(1, this.container.clientHeight);
      const composer = new EffectComposer(this.renderer);
      composer.setPixelRatio(this.baseDpr);
      composer.setSize(w, h);
      composer.addPass(new RenderPass(this.scene, this.persp));

      const gtao = new GTAOPass(this.scene, this.persp, w, h);
      gtao.output = GTAOPass.OUTPUT.Default;
      gtao.updateGtaoMaterial({
        radius: 0.45,
        distanceExponent: 1.5,
        thickness: 1.2,
        scale: 1.0,
        samples: 12,
      });
      gtao.blendIntensity = 0.65;
      composer.addPass(gtao);
      composer.addPass(new OutputPass());

      this.composer = composer;
      this.gtaoPass = gtao;
    } catch {
      this.composer = null;
      this.gtaoPass = null;
    }
  }

  private isRendered3d(): boolean {
    return this.viewMode === "3d" && this.renderStyle === "rendered";
  }

  /** Sun direction & colour warmth driven by `sunTime` (6..19 hours). */
  private updateSunPosition() {
    const t = THREE.MathUtils.clamp(this.sunTime, 6, 19);
    const frac = (t - 6) / 13; // 0 = sunrise, 0.5 = solar noon, 1 = sunset
    const azimuth = THREE.MathUtils.lerp(-Math.PI * 0.62, Math.PI * 0.62, frac);
    const elevation = THREE.MathUtils.degToRad(14 + Math.sin(frac * Math.PI) * 52);
    const radius = 38;
    const target = this.sun.target.position;
    this.sun.position.set(
      target.x + Math.sin(azimuth) * Math.cos(elevation) * radius,
      Math.max(5, Math.sin(elevation) * radius),
      target.z + Math.cos(azimuth) * Math.cos(elevation) * radius,
    );
    const low = Math.max(0, 1 - Math.sin(frac * Math.PI) * 1.35);
    if (this.isRendered3d()) {
      const noonSun = new THREE.Color("#fff5e4");
      const warmSun = new THREE.Color("#ffd09c");
      this.sun.color.copy(noonSun).lerp(warmSun, low * 0.75);
      this.sun.intensity = THREE.MathUtils.lerp(2.4, 1.85, low * 0.6);

      const noonTop = new THREE.Color("#7fb0e0");
      const goldenTop = new THREE.Color("#6b87b8");
      const noonHorizon = new THREE.Color("#e8eff6");
      const goldenHorizon = new THREE.Color("#f3dfd0");
      this.skyUniforms.topColor.value.copy(noonTop).lerp(goldenTop, low * 0.65);
      this.skyUniforms.horizonColor.value.copy(noonHorizon).lerp(goldenHorizon, low * 0.7);
      this.fog.color.copy(this.skyUniforms.horizonColor.value);
      this.scene.background = this.skyUniforms.horizonColor.value;
    } else {
      this.sun.color.setHex(0xffffff);
      this.sun.intensity = 1.9;
    }
  }

  /** Tightly fit the directional shadow frustum to the model bounds for crisp contact shadows. */
  private fitSunShadow() {
    const center = this.bounds.getCenter(new THREE.Vector3());
    const size = this.bounds.getSize(new THREE.Vector3());
    const extent = THREE.MathUtils.clamp(Math.max(size.x, size.z, size.y) * 0.9 + 6, 12, 48);
    this.sun.target.position.set(center.x, 0, center.z);
    const sc = this.sun.shadow.camera;
    sc.left = -extent;
    sc.right = extent;
    sc.top = extent;
    sc.bottom = -extent;
    sc.near = 2;
    sc.far = 110;
    sc.updateProjectionMatrix();
    this.sun.shadow.needsUpdate = true;
  }

  private applyAtmosphere() {
    const rendered = this.isRendered3d();
    this.scene.environment = rendered ? this.envMap : null;
    this.scene.environmentIntensity = rendered ? 0.65 : 0;
    this.scene.fog = rendered ? this.fog : null;
    this.sky.visible = rendered;
    this.renderedGround.visible = rendered;
    this.ground.visible = this.viewMode === "3d" && !rendered;
    this.rim.visible = rendered;
    this.sun.castShadow = this.viewMode === "3d";
    this.renderer.toneMapping = rendered ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    this.renderer.toneMappingExposure = rendered ? 1.04 : 1.0;

    if (rendered) {
      this.hemi.color.setHex(0xdce9f8);
      this.hemi.groundColor.setHex(0xb8ad9c);
      this.hemi.intensity = 0.9;
      (this.grid.material as THREE.Material).opacity = 0.18;
    } else {
      this.scene.background = new THREE.Color("#eef1f6");
      this.hemi.color.setHex(0xffffff);
      this.hemi.groundColor.setHex(0xaab3c2);
      this.hemi.intensity = 1.05;
      (this.grid.material as THREE.Material).opacity = 0.7;
    }
    this.updateSunPosition();
    this.fitSunShadow();
  }

  private requestRender = () => {
    this.needsRender = true;
  };

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    if (this.flight) this.stepFlight();
    if (!this.needsRender) return;
    this.needsRender = false;
    if (this.isRendered3d() && this.composer && !this.fastNav && this.entries.size > 0) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  };

  /** Animate the camera to `goal` (ease-in-out), or jump when `animate` is false. */
  private flyTo(goal: CameraGoal, animate = true) {
    if (!animate) {
      this.flight = null;
      this.controls.enabled = true;
      this.camera.position.copy(goal.position);
      this.controls.target.copy(goal.target);
      if (this.viewMode === "plan") {
        this.ortho.zoom = goal.zoom;
        this.ortho.updateProjectionMatrix();
      }
      this.controls.update();
      this.requestRender();
      return;
    }
    this.flight = {
      t0: performance.now(),
      fromPos: this.camera.position.clone(),
      toPos: goal.position.clone(),
      fromTarget: this.controls.target.clone(),
      toTarget: goal.target.clone(),
      fromZoom: this.ortho.zoom,
      toZoom: goal.zoom,
    };
    this.controls.enabled = false;
    this.requestRender();
  }

  private stepFlight() {
    const f = this.flight;
    if (!f) return;
    const t = Math.min(1, (performance.now() - f.t0) / FIT_FLIGHT_MS);
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    this.camera.position.lerpVectors(f.fromPos, f.toPos, e);
    this.controls.target.lerpVectors(f.fromTarget, f.toTarget, e);
    if (this.viewMode === "plan") {
      this.ortho.zoom = THREE.MathUtils.lerp(f.fromZoom, f.toZoom, e);
      this.ortho.updateProjectionMatrix();
    }
    if (t >= 1) {
      this.flight = null;
      this.controls.enabled = true;
      this.controls.update();
    }
    this.requestRender();
  }

  /** Restore a saved camera snapshot. */
  private restoreCamera(view: CameraView) {
    this.flight = null;
    this.controls.enabled = true;
    this.controls.target.set(view.target[0], view.target[1], view.target[2]);
    if (this.viewMode === "plan") {
      const height = view.position[1] || 200;
      this.ortho.position.set(view.target[0], height, view.target[2] + 0.0001);
      this.ortho.zoom = view.zoom || 1;
      this.ortho.updateProjectionMatrix();
    } else {
      this.persp.position.set(view.position[0], view.position[1], view.position[2]);
    }
    this.controls.update();
    this.requestRender();
  }

  private aspect() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    return w / h;
  }

  private resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, true);
    this.composer?.setSize(w, h);
    this.gtaoPass?.setSize(w, h);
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
      this.fit(undefined, false);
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
        const wallColor = el.typeId === "brick-300" ? this.state.buildingColor : undefined;
        key = JSON.stringify([el, ops, level.elevation, wallExtensions(el, siblings), wallColor]);
        build = () => buildWall(el, ops, siblings, level, wallColor);
      } else if (isColumn(el)) {
        key = JSON.stringify([el, level.elevation]);
        build = () => buildColumn(el, level);
      } else if (isMember(el)) {
        key = JSON.stringify([el, level.elevation]);
        build = () => buildMember(el, level);
      } else if (isComponent(el)) {
        key = JSON.stringify([el, level.elevation]);
        build = () => buildComponent(el, level);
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
      const { parts, edges } = collectParts(object);
      this.entries.set(el.id, {
        key,
        object,
        levelId: el.levelId,
        system,
        style: "normal",
        parts,
        edges,
        look: "",
      });
    }

    for (const [id, entry] of this.entries) {
      if (seen.has(id)) continue;
      this.root.remove(entry.object);
      disposeObject(entry.object);
      this.entries.delete(id);
    }

    this.registry.clear();
    for (const entry of this.entries.values()) {
      entry.object.traverse((o) => {
        if (typeof o.userData.elementId === "string") this.registry.set(o.userData.elementId, o);
      });
    }
    if (this.hoverId && !this.registry.has(this.hoverId)) this.hoverId = null;
    this.refreshBounds();
  }

  /** World bounds of everything currently in the scene (for section helpers / fit). */
  private refreshBounds() {
    const box = new THREE.Box3();
    for (const e of this.entries.values()) box.expandByObject(e.object);
    if (box.isEmpty()) box.set(new THREE.Vector3(-5, 0, -5), new THREE.Vector3(5, 3, 5));
    this.bounds.copy(box);
    this.fitSunShadow();
    this.updateSunPosition();
  }

  // ---- sections

  /** The stable clipping-plane array for a plane-set (plan cut + section cuts). */
  private clipSet(withPlanCut: boolean): ClipSet {
    if (!withPlanCut && this.sectionPlanes.length === 0) return { key: "", planes: null };
    const key = `${withPlanCut ? "h" : ""}${this.sectionStructure ? `+${this.sectionStructure}` : ""}`;
    let planes = this.planeSets.get(key);
    if (!planes) {
      planes = [];
      if (withPlanCut) planes.push(this.clipPlane);
      planes.push(...this.sectionPlanes);
      this.planeSets.set(key, planes);
    }
    // Keep the plan-cut plane at the current cut height (shared object, no churn).
    if (withPlanCut && this.state.cutHeight !== null) this.clipPlane.constant = this.state.cutHeight;
    return { key, planes };
  }

  /**
   * Update the section-cut planes. Plane objects are kept per section id and
   * their offsets are updated in place, so dragging a cut never recompiles the
   * element materials; only adding / removing cuts changes the plane-set
   * signature and forces a look pass.
   */
  private syncSections() {
    const secs = this.state?.sections ?? [];
    const structure = secs.map((s) => s.id).join(",");
    const ids = new Set(secs.map((s) => s.id));
    for (const id of [...this.sectionPool.keys()]) {
      if (!ids.has(id)) this.sectionPool.delete(id);
    }
    this.sectionPlanes = [];
    for (const s of secs) {
      let plane = this.sectionPool.get(s.id);
      if (!plane) {
        plane = new THREE.Plane();
        this.sectionPool.set(s.id, plane);
      }
      // Three keeps the positive side of a plane (normal · p + constant >= 0).
      const sign = s.flip ? 1 : -1;
      plane.normal.set(s.axis === "x" ? sign : 0, s.axis === "y" ? sign : 0, s.axis === "z" ? sign : 0);
      plane.constant = -sign * s.offset;
      this.sectionPlanes.push(plane);
    }
    if (structure !== this.sectionStructure) {
      this.sectionStructure = structure;
      this.planeSets.clear();
      for (const entry of this.entries.values()) entry.look = "";
    }
    this.syncSectionVisuals();
  }

  /** Helper quads showing where each section cuts, with a thin border. */
  private syncSectionVisuals() {
    const secs = this.state?.sections ?? [];
    const ids = new Set(secs.map((s) => s.id));
    for (const [id, v] of this.sectionVisuals) {
      if (ids.has(id)) continue;
      this.overlay.remove(v.mesh, v.edges);
      disposeObject(v.mesh);
      disposeObject(v.edges);
      this.sectionVisuals.delete(id);
    }
    if (secs.length === 0) return;
    const center = this.bounds.getCenter(new THREE.Vector3());
    const size = this.bounds.getSize(new THREE.Vector3());
    const margin = 1.05;
    for (const s of secs) {
      let v = this.sectionVisuals.get(s.id);
      if (!v || v.axis !== s.axis) {
        if (v) {
          this.overlay.remove(v.mesh, v.edges);
          disposeObject(v.mesh);
          disposeObject(v.edges);
        }
        const geo = new THREE.PlaneGeometry(1, 1);
        const mesh = new THREE.Mesh(
          geo,
          new THREE.MeshBasicMaterial({
            color: 0x0f172a,
            transparent: true,
            opacity: 0.05,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        );
        mesh.renderOrder = 5;
        mesh.raycast = () => {};
        const edges = new THREE.LineSegments(
          new THREE.EdgesGeometry(geo),
          new THREE.LineBasicMaterial({ color: 0x334155, transparent: true, opacity: 0.6 }),
        );
        edges.renderOrder = 6;
        edges.raycast = () => {};
        this.overlay.add(mesh, edges);
        v = { mesh, edges, axis: s.axis };
        this.sectionVisuals.set(s.id, v);
      }
      for (const obj of [v.mesh, v.edges]) {
        if (s.axis === "y") {
          obj.position.set(center.x, s.offset, center.z);
          obj.rotation.set(-Math.PI / 2, 0, 0);
          obj.scale.set(Math.max(size.x, 1) * margin, Math.max(size.z, 1) * margin, 1);
        } else if (s.axis === "x") {
          obj.position.set(s.offset, center.y, center.z);
          obj.rotation.set(0, Math.PI / 2, 0);
          obj.scale.set(Math.max(size.z, 1) * margin, Math.max(size.y, 1) * margin, 1);
        } else {
          obj.position.set(center.x, center.y, s.offset);
          obj.rotation.set(0, 0, 0);
          obj.scale.set(Math.max(size.x, 1) * margin, Math.max(size.y, 1) * margin, 1);
        }
      }
    }
  }

  // ---- looks

  /**
   * One look pass per entry: level mode + discipline lens + individual hide +
   * section clipping + selection/hover highlight + fast-nav. The lens is applied
   * on top of the level style: the active discipline stays normal, the building
   * fabric ghosts behind it, other systems disappear.
   *
   * Entries remember a look signature, so a state change only touches the
   * elements whose look actually changed (typically a handful, never a full
   * material rebuild).
   */
  private applyVisuals(force = false) {
    const { levelMode, activeLevelId, viewMode, discipline, cutHeight, hiddenIds, selectedId, selectedIds } =
      this.state;
    const multiSet = selectedIds && selectedIds.length > 0 ? new Set(selectedIds) : null;
    const mode: LevelMode = viewMode === "plan" ? "active" : levelMode;
    const ghostFactor = viewMode === "plan" ? 0.3 : 0.16;
    const hidden = hiddenIds.length ? new Set(hiddenIds) : null;
    for (const [id, entry] of this.entries) {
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
      if (hidden?.has(id)) style = "hidden";
      // Plan view cuts the building 1.2 m above the level but services are
      // exempt, so ceiling lights / conduits / supply pipes stay visible.
      const planService = viewMode === "plan" && entry.system !== "architecture";
      const clip = this.clipSet(cutHeight !== null && !planService);
      const highlight =
        id === selectedId
          ? { color: 0x2563eb, intensity: 0.38 }
          : multiSet?.has(id)
            ? { color: 0x3b82f6, intensity: 0.26 }
            : id === this.hoverId
              ? { color: 0x3b82f6, intensity: 0.16 }
              : null;
      const ghost = style === "ghost" ? ghostFactor : null;
      const showEdges = !this.isRendered3d() && style !== "ghost" && !this.fastNav;
      const look = `${style}|${clip.key}|${highlight ? highlight.color : "-"}|${this.fastNav ? 1 : 0}|${showEdges ? 1 : 0}`;
      if (!force && entry.look === look) continue;
      entry.look = look;
      entry.style = style;
      entry.object.visible = style !== "hidden";
      for (const part of entry.parts) {
        part.mesh.material = materialFor(part.base, {
          ghost,
          clipKey: clip.key,
          clipPlanes: clip.planes,
          highlight,
        });
      }
      for (const edge of entry.edges) {
        edge.line.material = materialFor(edge.base, {
          clipKey: clip.key,
          clipPlanes: clip.planes,
        });
        // Rendered 3D mode relies on PBR + AO rather than crease outlines.
        edge.line.visible = showEdges;
      }
    }
  }

  // ---- room labels

  /**
   * Room names float over the model as billboarded sprites. They are annotation,
   * not geometry: drawn on top of everything (depth test off) so a name stays
   * readable from outside the room, and they follow the same look rules as the
   * rest of the model (storey mode, hidden elements, discipline lens) plus the
   * `showLabels` toggle.
   */
  private syncLabels() {
    const { model, activeLevelId, viewMode, levelMode, discipline, hiddenIds, showLabels } =
      this.state;
    const levels = new Map(model.levels.map((l) => [l.id, l]));
    const mode: LevelMode = viewMode === "plan" ? "active" : levelMode;
    const hidden = hiddenIds.length ? new Set(hiddenIds) : null;
    const seen = new Set<string>();

    for (const el of model.elements) {
      if (!isRoom(el)) continue;
      const level = levels.get(el.levelId);
      if (!level) continue;
      const area = polygonArea(el.points);
      if (area < 0.01) continue;
      const [cx, cz] = polygonCentroid(el.points);
      const name = el.name.trim() || "Room";
      const key = JSON.stringify([name, area, level.elevation, cx, cz, this.baseDpr]);

      let entry = this.labelEntries.get(el.id);
      if (entry && entry.key !== key) {
        this.labels.remove(entry.sprite);
        disposeLabel(entry.sprite, entry.texture);
        this.labelEntries.delete(el.id);
        entry = undefined;
      }
      if (!entry) {
        const made = makeLabelTexture(truncateLabel(name), `${area.toFixed(1)} m²`, this.baseDpr);
        if (!made) continue;
        const sprite = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: made.texture,
            transparent: true,
            depthWrite: false,
            depthTest: false,
            sizeAttenuation: true,
          }),
        );
        const height = 0.34; // world height of the two-line pill, in metres
        sprite.scale.set(height * made.aspect, height, 1);
        sprite.position.set(cx, level.elevation + 1.5, cz);
        sprite.renderOrder = 25;
        sprite.raycast = () => {};
        this.labels.add(sprite);
        entry = { sprite, texture: made.texture, key };
        this.labelEntries.set(el.id, entry);
      }
      seen.add(el.id);

      let style: Style = "normal";
      if (el.levelId !== activeLevelId) {
        style = mode === "all" ? "normal" : mode === "ghost" ? "ghost" : "hidden";
      }
      if (discipline !== "all" && discipline !== "architecture" && style !== "hidden") {
        style = "ghost";
      }
      if (hidden?.has(el.id)) style = "hidden";
      entry.sprite.visible = showLabels && style !== "hidden";
      (entry.sprite.material as THREE.SpriteMaterial).opacity = style === "ghost" ? 0.32 : 1;
    }

    for (const [id, entry] of this.labelEntries) {
      if (seen.has(id)) continue;
      this.labels.remove(entry.sprite);
      disposeLabel(entry.sprite, entry.texture);
      this.labelEntries.delete(id);
    }
  }

  private clearLabels() {
    for (const entry of this.labelEntries.values()) disposeLabel(entry.sprite, entry.texture);
    this.labelEntries.clear();
    this.labels.clear();
  }

  // ---- fast-nav

  private onNavStart = () => {
    window.clearTimeout(this.fastNavTimer);
    this.setFastNav(true);
  };

  private onNavEnd = () => {
    window.clearTimeout(this.fastNavTimer);
    this.fastNavTimer = window.setTimeout(() => this.setFastNav(false), 350);
  };

  /**
   * Dynamic quality while the camera moves: lower-resolution rendering with a
   * frozen shadow map and no edge outlines; full quality returns on rest.
   */
  private setFastNav(on: boolean) {
    if (this.fastNav === on || this.disposed) return;
    this.fastNav = on;
    this.renderer.setPixelRatio(on ? Math.max(1, this.baseDpr * 0.6) : this.baseDpr);
    this.renderer.shadowMap.autoUpdate = !on;
    if (!on) this.renderer.shadowMap.needsUpdate = true;
    this.applyVisuals();
    this.requestRender();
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
      // Clipped away – not visible. Services are exempt from the plan cut.
      if (cut !== null && h.point.y > cut && !(plan && this.isService(h.object))) continue;
      // Section cuts apply to every discipline: ignore hits on the clipped side.
      if (this.sectionPlanes.some((plane) => plane.distanceToPoint(h.point) < 0)) continue;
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
      else if (isMember(e)) pts.push(e.start, e.end);
      else if (isComponent(e)) pts.push(e.position);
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

  /** Translucent floor tint + border for the currently selected room element. */
  private syncRoomHighlight() {
    const { model, selectedId } = this.state;
    const room = selectedId
      ? model.elements.find((e) => e.id === selectedId && isRoom(e))
      : undefined;
    if (!room || !isRoom(room) || room.points.length < 3) {
      this.roomHighlight.visible = false;
      this.roomHighlightKey = "";
      return;
    }
    const level = model.levels.find((l) => l.id === room.levelId);
    const y = (level?.elevation ?? 0) + 0.02;
    const key = JSON.stringify([room.id, room.points, y]);
    if (key !== this.roomHighlightKey) {
      this.roomHighlightKey = key;
      for (const child of [...this.roomHighlight.children]) {
        this.roomHighlight.remove(child);
        disposeObject(child);
      }
      const shape = new THREE.Shape(room.points.map((p) => new THREE.Vector2(p[0], -p[1])));
      const fillGeo = new THREE.ShapeGeometry(shape);
      fillGeo.rotateX(-Math.PI / 2);
      const fill = new THREE.Mesh(
        fillGeo,
        new THREE.MeshBasicMaterial({
          color: 0x2563eb,
          transparent: true,
          opacity: 0.16,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      fill.position.y = y;
      fill.renderOrder = 4;
      fill.raycast = () => {};

      const borderPts = [...room.points, room.points[0]].map((p) => new THREE.Vector3(p[0], y + 0.01, p[1]));
      const border = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(borderPts),
        new THREE.LineBasicMaterial({ color: 0x2563eb, depthTest: false }),
      );
      border.renderOrder = 16;
      border.raycast = () => {};
      this.roomHighlight.add(fill, border);
    }
    this.roomHighlight.visible = true;
  }

  private emitReadout(text: string | null) {
    if (!text || !this.pointerClient || !this.inside) {
      this.cb.onCursorReadout?.(null);
      return;
    }
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.cb.onCursorReadout?.({
      text,
      x: this.pointerClient.x - rect.left + 16,
      y: this.pointerClient.y - rect.top - 12,
    });
  }

  private hideGhosts() {
    this.marker.visible = false;
    this.wallGhost.visible = false;
    this.boxGhost.visible = false;
    this.slabLine.visible = false;
    this.runGhost.visible = false;
    this.runDrop.visible = false;
    this.itemGhost.visible = false;
    this.itemDrop.visible = false;
    this.cb.onCursorReadout?.(null);
  }

  private refreshTool() {
    this.openingTarget = null;
    this.deviceTarget = null;
    this.typedLength = "";
    this.lastDrawDir = null;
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
      // Highlight cursor when hovering a draggable handle
      if (this.handleMeshes.length > 0) {
        this.raycaster.setFromCamera(this.pointer, this.camera);
        const hHit = this.raycaster.intersectObjects(this.handleMeshes, false)[0];
        if (hHit) {
          this.renderer.domElement.style.cursor = "grab";
          this.cb.onStatus("Drag to move · snap follows grid");
          this.requestRender();
          return;
        }
      }
      this.renderer.domElement.style.cursor = "";
      const hit = this.pick(this.pickableObjects());
      const id = hit ? this.elementIdOf(hit.object) : null;
      if (id !== this.hoverId) {
        this.hoverId = id;
        this.applyVisuals();
      }
      this.cb.onStatus(id ? "Click to select · Shift+click for multi-select" : "");
      this.requestRender();
      return;
    }

    if (tool === "measure") {
      this.hideGhosts();
      this.updateMeasure();
      this.requestRender();
      return;
    }

    if (tool === "section") {
      this.hideGhosts();
      const hit = this.pick(this.pickableObjects());
      const id = hit ? this.elementIdOf(hit.object) : null;
      if (id !== this.hoverId) {
        this.hoverId = id;
        this.applyVisuals();
      }
      this.cb.onStatus(hit ? "Click the face to cut along it" : "Hover a surface to place a section cut");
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
    // the run and item tools draw on their working plane, everything else on the level plane
    const lift =
      tool === "run" ? options.runElevation : tool === "item" ? options.itemElevation : 0;
    this.marker.position.set(x, elevation + lift + 0.03, z);
    const mat = this.marker.material as THREE.MeshBasicMaterial;
    mat.color.setHex(c.endpoint ? 0x22c55e : 0xf97316);

    if (tool === "run") {
      this.updateRunGhost(c.point);
    } else if (tool === "item") {
      this.updateItemGhost(c.point);
    } else if (tool === "wall") {
      const type = wallTypeOf({ typeId: options.wallTypeId });
      if (this.drawStart) {
        const endPt = this.applyTypedLength(this.drawStart, c.point);
        const dx = endPt[0] - this.drawStart[0];
        const dz = endPt[1] - this.drawStart[1];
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
        const readoutText = this.typedLength
          ? `${this.typedLength}| m · ${angle.toFixed(0)}°`
          : `${len.toFixed(2)} m · ${angle.toFixed(0)}°`;
        this.emitReadout(readoutText);
        this.cb.onStatus(
          this.typedLength
            ? `Typed ${this.typedLength} m · Enter to place · Esc to clear`
            : `Length ${len.toFixed(2)} m · Angle ${angle.toFixed(0)}° · Type length + Enter, or click to place`,
        );
      } else {
        this.wallGhost.visible = false;
        this.emitReadout(null);
        this.cb.onStatus(`x ${x.toFixed(2)}  z ${z.toFixed(2)} · Click to set the wall start`);
      }
    } else if (tool === "column") {
      this.boxGhost.visible = true;
      (this.boxGhost.material as THREE.MeshBasicMaterial).color.setHex(0x2563eb);
      this.boxGhost.scale.set(options.columnWidth, options.columnHeight, options.columnDepth);
      this.boxGhost.position.set(x, elevation + options.columnHeight / 2, z);
      this.boxGhost.rotation.set(0, 0, 0);
      this.cb.onStatus(`x ${x.toFixed(2)}  z ${z.toFixed(2)} · Click to place a column`);
    } else if (tool === "slab" || tool === "roof" || tool === "room") {
      const pts = [...this.slabPoints, c.point];
      const verts = pts.map((p) => new THREE.Vector3(p[0], elevation + 0.03, p[1]));
      if (pts.length >= 3) verts.push(verts[0].clone());
      this.slabLine.geometry.dispose();
      this.slabLine.geometry = new THREE.BufferGeometry().setFromPoints(verts);
      this.slabLine.visible = verts.length >= 2;
      if (pts.length >= 3) {
        this.emitReadout(`${polygonArea(pts).toFixed(1)} m²`);
      } else if (pts.length === 2) {
        this.emitReadout(`${dist(pts[0], pts[1]).toFixed(2)} m`);
      } else {
        this.emitReadout(null);
      }
      const what =
        tool === "roof" ? "roof footprint" : tool === "room" ? "room outline" : "floor";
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

  /**
   * Measure tool: the live tape. Points land on the active level plane with the
   * usual snap, so vertices of walls / runs can be measured exactly.
   */
  private updateMeasure() {
    const elevation = this.level()?.elevation ?? 0;
    const c = this.cursor();
    if (!c) {
      this.measureLine.visible = this.measurePoints.length > 1;
      this.measureDots.visible = this.measurePoints.length > 0;
      return;
    }
    const pts: Vec2[] = [...this.measurePoints, c.point];
    const y = elevation + 0.02;
    const points = pts.map(([x, z]) => new THREE.Vector3(x, y, z));
    this.measureLine.geometry.dispose();
    this.measureLine.geometry = new THREE.BufferGeometry().setFromPoints(points);
    this.measureDots.geometry.dispose();
    this.measureDots.geometry = new THREE.BufferGeometry().setFromPoints(points);
    this.measureLine.visible = points.length > 1;
    this.measureDots.visible = points.length > 0;
    this.emitReadout(pts.length >= 2 ? `${polylineLength(pts).toFixed(2)} m` : null);
    this.marker.visible = true;
    this.marker.position.set(c.point[0], y + 0.01, c.point[1]);
    (this.marker.material as THREE.MeshBasicMaterial).color.setHex(c.endpoint ? 0x22c55e : 0x0f172a);

    const total = polylineLength(pts);
    const last = this.measurePoints.length
      ? dist(this.measurePoints[this.measurePoints.length - 1], c.point)
      : 0;
    this.cb.onStatus(
      this.measurePoints.length === 0
        ? `Measure · click to set the first point${c.endpoint ? " (snapped)" : ""}`
        : `Measure · total ${total.toFixed(2)} m · segment ${last.toFixed(2)} m · Click to add a point, Esc to clear`,
    );
  }

  /**
   * Turn a picked face into an axis-aligned section cut: the dominant face
   * normal picks the axis and the cut keeps the side the camera is on.
   */
  private sectionFromHit(hit: THREE.Intersection): SectionCut | null {
    if (!hit.face) return null;
    const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    let axis: SectionAxis = "x";
    for (const a of ["y", "z"] as const) {
      if (Math.abs(normal[a]) > Math.abs(normal[axis])) axis = a;
    }
    const offset = Number(hit.point[axis].toFixed(2));
    return {
      id: uid("sec-"),
      axis,
      offset,
      // Keep the half-space the camera is looking from.
      flip: this.camera.position[axis] > offset,
    };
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
      // Ghost variant material – never mutate the shared system material.
      const ghost = buildRun(el, level, { ghost: 0.55 });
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

  /**
   * Live preview of the item tool: beams are lofted between the first click and
   * the cursor (so an arched preview is the real geometry), joints show a box.
   * Drop lines at the ends and the crown read the soffit height off the level.
   */
  private updateItemGhost(cursorPt: Vec2) {
    const { options, activeLevelId } = this.state;
    const level = this.level();
    if (!level) return;
    const type = itemTypeById(options.itemTypeId);
    const base = level.elevation + options.itemElevation;
    const [x, z] = cursorPt;

    if (type.category === "joint") {
      this.itemGhost.visible = false;
      this.itemDrop.visible = false;
      this.boxGhost.visible = true;
      (this.boxGhost.material as THREE.MeshBasicMaterial).color.setHex(0x22c55e);
      this.boxGhost.scale.set(type.width, type.defaultHeight, type.depth);
      this.boxGhost.position.set(x, base + type.defaultHeight / 2, z);
      this.boxGhost.rotation.set(0, 0, 0);
      this.cb.onStatus(
        `x ${x.toFixed(2)}  z ${z.toFixed(2)} · Base ${options.itemElevation.toFixed(2)} m · Click to place ${type.name}`,
      );
      return;
    }

    this.boxGhost.visible = false;
    if (!this.drawStart) {
      this.itemGhost.visible = false;
      this.itemDrop.visible = false;
      this.cb.onStatus(
        `x ${x.toFixed(2)}  z ${z.toFixed(2)} · Soffit ${options.itemElevation.toFixed(2)} m · Click to set the ${type.name} start`,
      );
      return;
    }

    const el: MemberEl = {
      id: "__ghost",
      type: "member",
      levelId: activeLevelId,
      typeId: type.id,
      start: this.drawStart,
      end: cursorPt,
      width: type.width,
      depth: type.depth,
      elevation: options.itemElevation,
      rise: options.itemRise,
    };
    const key = JSON.stringify([el, level.elevation]);
    if (key !== this.itemGhostKey) {
      this.itemGhostKey = key;
      for (const child of [...this.itemGhost.children]) {
        this.itemGhost.remove(child);
        disposeObject(child);
      }
      // Ghost variant material – never mutate the shared catalogue material.
      this.itemGhost.add(buildMember(el, level, { ghost: 0.55 }));
    }
    this.itemGhost.visible = true;

    const span = dist(el.start, el.end);
    // The builder clamps the arc to a half-circle; mirror that in the readout.
    const rise = Math.sign(options.itemRise) * Math.min(Math.abs(options.itemRise), span / 2);
    const mid: Vec2 = [(el.start[0] + el.end[0]) / 2, (el.start[1] + el.end[1]) / 2];
    const drop: THREE.Vector3[] = [];
    for (const [pt, top] of [
      [el.start, 0],
      [mid, rise],
      [el.end, 0],
    ] as [Vec2, number][]) {
      drop.push(new THREE.Vector3(pt[0], base + top, pt[1]));
      drop.push(new THREE.Vector3(pt[0], level.elevation, pt[1]));
    }
    this.itemDrop.geometry.dispose();
    this.itemDrop.geometry = new THREE.BufferGeometry().setFromPoints(drop);
    this.itemDrop.visible = true;

    this.cb.onStatus(
      Math.abs(rise) > 0
        ? `Span ${span.toFixed(2)} m · Length ${memberLength({ ...el, rise }).toFixed(2)} m · Rise ${rise.toFixed(2)} m · Click to set the end, Esc to cancel`
        : `Span ${span.toFixed(2)} m · Click to set the end, Esc to cancel`,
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
    this.pointerClient = { x: e.clientX, y: e.clientY };
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private onPointerMove = (e: PointerEvent) => {
    if (this.rightDown && Math.hypot(e.clientX - this.rightDown.x, e.clientY - this.rightDown.y) > 5) {
      this.rightDown.moved = true;
    }
    if (this.activeDrag) {
      this.setPointer(e);
      const drag = this.activeDrag;
      const pt = this.planeHit(drag.elevation);
      if (!pt) return;
      if (drag.kind === "wall-end") {
        this.cb.onMoveWallPoint?.(drag.id, drag.which, pt);
        this.emitReadout(`${pt[0].toFixed(2)}, ${pt[1].toFixed(2)}`);
      } else if (drag.kind === "element") {
        this.cb.onMoveElement?.(drag.id, pt);
        this.emitReadout(`${pt[0].toFixed(2)}, ${pt[1].toFixed(2)}`);
      } else if (drag.kind === "opening") {
        const host = this.state.model.elements.find((el) => el.id === drag.hostId && isWall(el));
        if (host && isWall(host)) {
          const { len, ux, uz } = wallVector(host);
          const raw = (pt[0] - host.start[0]) * ux + (pt[1] - host.start[1]) * uz;
          const min = drag.width / 2 + OPENING_MARGIN;
          const max = Math.max(min, len - drag.width / 2 - OPENING_MARGIN);
          const offset = Number(Math.max(min, Math.min(max, raw)).toFixed(3));
          this.cb.onMoveOpening?.(drag.id, offset);
          this.emitReadout(`offset ${offset.toFixed(2)} m`);
        }
      }
      return;
    }
    if (e.buttons !== 0) return; // dragging = camera navigation
    this.inside = true;
    this.setPointer(e);
    this.shift = e.shiftKey;
    this.updateTool();
  };

  private onPointerLeave = () => {
    this.inside = false;
    if (this.activeDrag) {
      this.activeDrag = null;
      this.controls.enabled = true;
      this.renderer.domElement.style.cursor = "";
    }
    this.hideGhosts();
    this.cb.onStatus("");
    if (this.hoverId) {
      this.hoverId = null;
      this.applyVisuals();
    }
    this.requestRender();
  };

  private onPointerDown = (e: PointerEvent) => {
    if (e.button === 0 && this.state.tool === "select" && this.handleMeshes.length > 0) {
      this.setPointer(e);
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hit = this.raycaster.intersectObjects(this.handleMeshes, false)[0];
      if (hit && hit.object.userData.handle) {
        const d = hit.object.userData;
        if (d.kind === "wall-end") {
          this.activeDrag = { kind: "wall-end", id: d.id, which: d.which, elevation: d.elevation };
        } else if (d.kind === "element") {
          this.activeDrag = { kind: "element", id: d.id, elevation: d.elevation };
        } else if (d.kind === "opening") {
          this.activeDrag = {
            kind: "opening",
            id: d.id,
            hostId: d.hostId,
            width: d.width,
            elevation: d.elevation,
          };
        }
        this.controls.enabled = false;
        this.renderer.domElement.style.cursor = "grabbing";
        e.stopPropagation();
        return;
      }
    }
    this.down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
    this.rightDown = e.button === 2 ? { x: e.clientX, y: e.clientY, moved: false } : null;
  };

  private onPointerUp = (e: PointerEvent) => {
    if (this.activeDrag) {
      this.activeDrag = null;
      this.controls.enabled = true;
      this.renderer.domElement.style.cursor = "";
      this.cb.onCursorReadout?.(null);
      return;
    }
    if (e.button === 2) {
      const r = this.rightDown;
      this.rightDown = null;
      if (r && !r.moved) {
        // Right-click without dragging: pick under the cursor and open a context menu.
        this.inside = true;
        this.setPointer(e);
        const hit = this.pick(this.pickableObjects());
        this.cb.onContextMenu?.(hit ? this.elementIdOf(hit.object) : null, e.clientX, e.clientY);
      }
      return;
    }
    const d = this.down;
    this.down = null;
    if (!d || e.button !== 0) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return; // it was a drag
    this.inside = true;
    this.setPointer(e);
    this.shift = e.shiftKey;
    this.handleClick();
  };

  /** Suppress the browser menu on the canvas; our own menu is driven by pointerup. */
  private onContextMenuEvent = (e: Event) => {
    e.preventDefault();
  };

  private handleClick() {
    const { tool } = this.state;
    if (tool === "select") {
      const hit = this.pick(this.pickableObjects());
      this.cb.onSelect(hit ? this.elementIdOf(hit.object) : null, this.shift);
      return;
    }

    if (tool === "measure") {
      const c = this.cursor();
      if (c) this.measurePoints.push(c.point);
      this.updateTool();
      return;
    }

    if (tool === "section") {
      const hit = this.pick(this.pickableObjects());
      const cut = hit ? this.sectionFromHit(hit) : null;
      if (cut) this.cb.onAddSection?.(cut);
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

    if (tool === "item") {
      const type = itemTypeById(this.state.options.itemTypeId);
      if (type.category === "joint") {
        this.updateItemGhost(p);
        this.cb.onAddComponent(p);
        return;
      }
      if (!this.drawStart) {
        this.drawStart = p;
        this.updateTool();
        return;
      }
      if (dist(p, this.drawStart) < 0.05) {
        this.cancelDrawing();
        return;
      }
      this.cb.onAddMember(this.drawStart, p);
      this.cancelDrawing();
      this.updateTool();
      return;
    }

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
    } else if (tool === "slab" || tool === "roof" || tool === "room") {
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

/** Truncate a room name for the label pill; the full name stays in the panels. */
function truncateLabel(name: string, max = 24): string {
  return name.length > max ? `${name.slice(0, max - 1)}…` : name;
}

function disposeLabel(sprite: THREE.Sprite, texture: THREE.CanvasTexture) {
  (sprite.material as THREE.SpriteMaterial).dispose();
  texture.dispose();
}

/**
 * Draw a two-line label pill (room name + area) on an offscreen canvas and
 * return it as a texture plus its width/height aspect, so the sprite keeps the
 * text undistorted. The canvas is scaled by the device pixel ratio so labels
 * stay crisp on HiDPI screens.
 */
function makeLabelTexture(
  name: string,
  sub: string,
  dpr: number,
): { texture: THREE.CanvasTexture; aspect: number } | null {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const s = Math.min(3, Math.max(1, dpr));
  const font = (weight: number, size: number) =>
    `${weight} ${Math.round(size * s)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  const nameFont = font(600, 20);
  const subFont = font(500, 13);
  const padX = 14 * s;
  const padY = 8 * s;
  const gap = 2 * s;
  const nameLine = 24 * s;
  const subLine = 16 * s;

  ctx.font = nameFont;
  const nameWidth = ctx.measureText(name).width;
  ctx.font = subFont;
  const subWidth = ctx.measureText(sub).width;
  const width = Math.ceil(Math.max(nameWidth, subWidth) + padX * 2);
  const height = Math.ceil(padY * 2 + nameLine + gap + subLine);

  // Resizing the canvas resets its context, so the size is set before drawing.
  canvas.width = width;
  canvas.height = height;
  ctx.fillStyle = "rgba(15, 23, 42, 0.82)";
  ctx.beginPath();
  ctx.roundRect(0, 0, width, height, 8 * s);
  ctx.fill();

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#ffffff";
  ctx.font = nameFont;
  ctx.fillText(name, width / 2, padY + nameLine / 2);
  ctx.fillStyle = "rgba(203, 213, 225, 0.95)";
  ctx.font = subFont;
  ctx.fillText(sub, width / 2, padY + nameLine + gap + subLine / 2);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { texture, aspect: width / height };
}
