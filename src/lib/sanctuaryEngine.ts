import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  cvs,
  fbm,
  mulberry32,
  noise2D,
  texBark,
  texBushFoliage,
  texCourtyardSlate,
  texGlow,
  texLacquer,
  texLeaf,
  texRoof,
  texShoji,
  texStone,
  texWall,
  texWisp,
  texWood,
} from "./sanctuaryTextures";
import { buildSanctuarySky, type SanctuarySkyHandle } from "./sanctuarySky";
import {
  buildSanctuaryMeadow,
  type QualityTier,
  type SanctuaryMeadowHandle,
} from "./sanctuaryMeadow";

const TAU = Math.PI * 2;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const sat = (v: number) => clamp(v, 0, 1);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (e0: number, e1: number, x: number) => {
  const t = sat((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const damp = (cur: number, to: number, rate: number, dt: number) =>
  lerp(cur, to, 1 - Math.exp(-rate * dt));

export interface SanctuaryCallbacks {
  onProgress?: (pct: number) => void;
  onReady?: () => void;
  onFallback?: (reason: string) => void;
  onSectionChange?: (index: number) => void;
  onScrollFractionChange?: (fraction: number) => void;
}

export interface SanctuaryController {
  setFocus: (index: number) => void;
  setActive: (active: boolean) => void;
  jumpToSection: (index: number) => void;
  measureAnchors: () => void;
  destroy: () => void;
}

interface GlyphMesh extends THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
  userData: { baseY: number };
}

interface WordState {
  glyphs: GlyphMesh[];
  group: THREE.Group | null;
  ink: { xMin: number; xMax: number; cx: number; w: number; asc: number } | null;
  reveal: number;
  rise: number;
}

interface PetalItem {
  x: number;
  z: number;
  y: number;
  fall: number;
  sway: number;
  swayPh: number;
  swayAmp: number;
  spin: number;
  roll: number;
  rollSp: number;
  tilt: number;
  s: number;
}

interface WispItem {
  life: number;
  max: number;
  vx: number;
  vy: number;
  sz: number;
  ph: number;
}

const PODIUM = 7.0;
const STEPS = 40;
const STAIR_Z0 = -11.0;
const STAIR_RUN = 0.55;
const STAIR_W = 8.4;
const TEMPLE_Z = -44;
const WORD_Z = 3.0;
const MOON_BASE = { x: 10.6, y: 26.8, z: -76, r: 9.4 };

const PETAL_AHEAD = 12;
const PETAL_SPREAD = 14;
const PETAL_R = 28;
const WISP_D = 3.4;

const CAM = [
  { p: [0.0, 3.85, 13.8], t: [0.0, 6.4, -18.0], fov: 38 },
  { p: [-5.4, 2.55, 11.4], t: [1.0, 5.4, -14.0], fov: 46 },
  { p: [1.2, 3.7, 2.0], t: [-0.6, 7.6, -22.0], fov: 40 },
  { p: [5.0, 2.35, -3.2], t: [-2.4, 7.0, -20.0], fov: 45 },
  { p: [0.0, 7.8, -16.2], t: [0.0, 12.8, -40.0], fov: 42 },
  { p: [0.0, 10.6, -20.0], t: [0.0, 3.4, -34.0], fov: 45 },
] as const;

const QUAD_VS = `varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

function detectSoftwareGl(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const rendererStr = String(
      (ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) ||
        gl.getParameter(gl.RENDERER) ||
        ""
    );
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
  } catch {
    return false;
  }
}

export function mountSanctuaryEngine(
  canvas: HTMLCanvasElement,
  sectionEls: HTMLElement[],
  callbacks: SanctuaryCallbacks = {}
): SanctuaryController {
  const REDUCE =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const COARSE =
    typeof window !== "undefined" &&
    window.matchMedia("(hover: none)").matches;

  const vpW = () => document.documentElement.clientWidth || window.innerWidth || 1280;
  const vpH = () => document.documentElement.clientHeight || window.innerHeight || 720;

  let destroyed = false;
  let engineActive = true;
  let running = false;
  let rafId = 0;
  let timerId = 0;
  let isSoftwareGl = false;

  // Adaptive quality tier: scales GPU cost across mobile, balanced, and desktop
  const pickTier = (): QualityTier => {
    if (COARSE || vpW() < 768) return "mobile";
    if (vpW() < 1180) return "balanced";
    return "high";
  };
  const TIER: QualityTier = pickTier();
  let WANT_POST = TIER !== "mobile";
  let WANT_SHADOW = TIER !== "mobile";
  let DPR_CAP = 2.0;

  const PERF = { scale: 1, acc: 0, n: 0, locked: false, warmup: 10 };

  let renderer: THREE.WebGLRenderer;
  let scene: THREE.Scene;
  let camera: THREE.PerspectiveCamera;
  let envRT: THREE.WebGLRenderTarget | null = null;
  let maxAniso = 1;

  const texturesToDispose: THREE.Texture[] = [];
  const geometriesToDispose: THREE.BufferGeometry[] = [];
  const materialsToDispose: THREE.Material[] = [];

  const WORLD: {
    uT: { value: number };
    sky?: SanctuarySkyHandle;
    meadow?: SanctuaryMeadowHandle;
    paper?: THREE.MeshStandardMaterial;
    temple?: THREE.Group;
    hallHalo?: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
    torii?: THREE.Group;
    lanternPane?: THREE.MeshBasicMaterial;
    lanternLights: THREE.PointLight[];
    lanternGlows: THREE.Mesh[];
    haze: THREE.Mesh[];
    fireflies?: THREE.Points;
    petals?: { mesh: THREE.InstancedMesh; list: PetalItem[]; seeded?: boolean };
    key?: THREE.DirectionalLight;
    hallLight?: THREE.PointLight;
  } = {
    uT: { value: 0 },
    lanternLights: [],
    lanternGlows: [],
    haze: [],
  };

  const WORD: WordState = {
    glyphs: [],
    group: null,
    ink: null,
    reveal: 0,
    rise: 0,
  };

  const RIG = {
    prog: 0,
    smooth: 0,
    mx: 0,
    my: 0,
    tmx: 0,
    tmy: 0,
    intro: 0,
    focus: -1,
    focusAmt: 0,
  };

  const WISP: {
    list: WispItem[];
    i: number;
    acc: number;
    ex: number;
    ey: number;
    lx: number;
    ly: number;
    idle: number;
    seen: boolean;
    mesh?: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  } = {
    list: [],
    i: 0,
    acc: 0,
    ex: 0,
    ey: 0,
    lx: 0,
    ly: 0,
    idle: 0,
    seen: false,
  };

  const POST: {
    levels: {
      a: THREE.WebGLRenderTarget;
      b: THREE.WebGLRenderTarget;
      w: number;
      h: number;
    }[];
    cam?: THREE.OrthographicCamera;
    quad?: THREE.Mesh<THREE.PlaneGeometry, THREE.Material>;
    qScene?: THREE.Scene;
    up?: THREE.ShaderMaterial;
    scene?: THREE.WebGLRenderTarget;
    bright?: THREE.ShaderMaterial;
    blur?: THREE.ShaderMaterial;
    comp?: THREE.ShaderMaterial;
  } = { levels: [] };

  let curveP: THREE.CatmullRomCurve3;
  let curveT: THREE.CatmullRomCurve3;
  let tmpCam: THREE.PerspectiveCamera;
  let anchors: number[] = [];
  let maxScroll = 1;
  let activeSec = 0;
  let lastScrollFrac = -1;

  let tPrev = 0;
  let clock = 0;
  let fadeIn = 0;
  const INTRO = { t0: 0 };

  const LIB: Record<string, ReturnType<typeof texWood>> = {};
  const lib = <T extends { map: HTMLCanvasElement; normal: HTMLCanvasElement; rough?: HTMLCanvasElement }>(
    k: string,
    f: () => T
  ): T => {
    if (!LIB[k]) LIB[k] = f() as ReturnType<typeof texWood>;
    return LIB[k] as unknown as T;
  };
  const texSize = () => (TIER === "high" ? 1024 : TIER === "balanced" ? 1024 : 512);
  const wallWood = () =>
    lib("wallWood", () => texWood(3, { boards: 7, size: texSize() }));
  const postWood = () =>
    TIER === "mobile"
      ? wallWood()
      : lib("postWood", () => texWood(29, { boards: 0, size: texSize() }));
  const stoneLib = (
    key: string,
    seed: number,
    opt?: { base?: [number, number, number]; moss?: number; relief?: number }
  ) =>
    TIER === "mobile"
      ? lib("sharedStone", () => texStone(17, { moss: 1.0, relief: 3.0, size: 512 }))
      : lib(key, () => texStone(seed, { ...opt, size: 512 }));

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometriesToDispose.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materialsToDispose.push(m);
    return m;
  };

  function tx(
    canvasEl: HTMLCanvasElement,
    o: { wrap?: THREE.Wrapping; repeat?: [number, number]; aniso?: number; srgb?: boolean } = {}
  ): THREE.CanvasTexture {
    const t = new THREE.CanvasTexture(canvasEl);
    t.wrapS = t.wrapT = o.wrap || THREE.ClampToEdgeWrapping;
    if (o.repeat) t.repeat.set(o.repeat[0], o.repeat[1]);
    t.anisotropy = Math.min(o.aniso || 8, maxAniso);
    t.colorSpace = o.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    t.needsUpdate = true;
    texturesToDispose.push(t);
    return t;
  }

  function surface(
    t: { map: HTMLCanvasElement; normal: HTMLCanvasElement; rough?: HTMLCanvasElement },
    rep: [number, number],
    o: {
      aniso?: number;
      normal?: number;
      color?: THREE.ColorRepresentation;
      roughness?: number;
      metalness?: number;
    } = {}
  ) {
    const wrap = THREE.RepeatWrapping;
    const aniso = o.aniso || 8;
    const m = trackMat(
      new THREE.MeshStandardMaterial({
        map: tx(t.map, { wrap, repeat: rep, aniso }),
        normalMap: tx(t.normal, { wrap, repeat: rep, srgb: false, aniso }),
        normalScale: new THREE.Vector2(
          o.normal === undefined ? 0.9 : o.normal,
          o.normal === undefined ? 0.9 : o.normal
        ),
        color: o.color === undefined ? 0xffffff : o.color,
        roughness: o.roughness === undefined ? 0.9 : o.roughness,
        metalness: o.metalness === undefined ? 0.03 : o.metalness,
      })
    );
    if (t.rough) {
      m.roughnessMap = tx(t.rough, { wrap, repeat: rep, srgb: false });
    }
    return m;
  }

  function sweepPoly(points: THREE.Vector3[], profile: [number, number][]) {
    const segs = points.length;
    const np = profile.length;
    const pos: number[] = [];
    const nor: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const T = new THREE.Vector3();
    const N = new THREE.Vector3();
    const B = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    for (let i = 0; i < segs; i++) {
      const p = points[i];
      const a = points[Math.max(0, i - 1)];
      const b = points[Math.min(segs - 1, i + 1)];
      T.subVectors(b, a).normalize();
      B.crossVectors(T, up).normalize();
      N.crossVectors(B, T).normalize();
      for (let j = 0; j < np; j++) {
        const u = profile[j][0];
        const v = profile[j][1];
        const l = Math.hypot(u, v) || 1;
        pos.push(
          p.x + B.x * u + N.x * v,
          p.y + B.y * u + N.y * v,
          p.z + B.z * u + N.z * v
        );
        nor.push(
          (B.x * u) / l + (N.x * v) / l,
          (B.y * u) / l + (N.y * v) / l,
          (B.z * u) / l + (N.z * v) / l
        );
        uv.push(j / np, i / (segs - 1));
      }
    }
    for (let i = 0; i < segs - 1; i++) {
      for (let j = 0; j < np; j++) {
        const j2 = (j + 1) % np;
        const a = i * np + j;
        const b = i * np + j2;
        const c = (i + 1) * np + j2;
        const d = (i + 1) * np + j;
        idx.push(a, b, c, a, c, d);
      }
    }
    [0, segs - 1].forEach((ring, k) => {
      const base = pos.length / 3;
      const p = points[ring];
      pos.push(p.x, p.y, p.z);
      nor.push(0, 0, k ? 1 : -1);
      uv.push(0.5, 0.5);
      for (let j = 0; j < np; j++) {
        const a = ring * np + j;
        const b = ring * np + ((j + 1) % np);
        if (k) idx.push(base, a, b);
        else idx.push(base, b, a);
      }
    });
    const g = trackGeo(new THREE.BufferGeometry());
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  }

  function roofHeightAt(
    A: number,
    B: number,
    R: number,
    Hr: number,
    flare: number,
    x: number,
    z: number
  ) {
    const cx = Math.min(1, Math.abs(x) / A);
    const cz = Math.min(1, Math.abs(z) / B);
    const tx2 = Math.max(0, (Math.abs(x) - R) / Math.max(A - R, 1e-4));
    const t = Math.min(1, Math.max(tx2, cz));
    const slope = Hr * Math.pow(1 - t, 1.62);
    const corner = Math.pow(Math.min(cx, cz), 1.3);
    const upturn = flare * Hr * smooth(0.62, 1, t) * (0.4 + 1.02 * corner);
    return slope + upturn;
  }

  function roofGeo(
    A: number,
    B: number,
    R: number,
    Hr: number,
    thick: number,
    flare = 0.34
  ) {
    const NX = TIER === "mobile" ? 42 : 56;
    const NZ = TIER === "mobile" ? 28 : 36;
    const e = 1e-3;
    const hAt = (x: number, z: number) => roofHeightAt(A, B, R, Hr, flare, x, z);
    const pos: number[] = [];
    const nor: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const N = new THREE.Vector3();
    const VPS = (NX + 1) * (NZ + 1);
    for (let k = 0; k < 2; k++) {
      for (let j = 0; j <= NZ; j++) {
        for (let i = 0; i <= NX; i++) {
          const x = -A + (2 * A * i) / NX;
          const z = -B + (2 * B * j) / NZ;
          N.set(
            -(hAt(x + e, z) - hAt(x - e, z)) / (2 * e),
            1,
            -(hAt(x, z + e) - hAt(x, z - e)) / (2 * e)
          ).normalize();
          if (k) N.negate();
          pos.push(x, hAt(x, z) - (k ? thick : 0), z);
          nor.push(N.x, N.y, N.z);
          uv.push(x * 0.18, z * 0.18);
        }
      }
      for (let j = 0; j < NZ; j++) {
        for (let i = 0; i < NX; i++) {
          const a = k * VPS + j * (NX + 1) + i;
          const b = a + 1;
          const c = a + NX + 2;
          const d = a + NX + 1;
          if (k) idx.push(a, c, b, a, d, c);
          else idx.push(a, b, c, a, c, d);
        }
      }
    }
    const per: [number, number][] = [];
    for (let i = 0; i <= NX; i++) per.push([i, 0]);
    for (let j = 1; j <= NZ; j++) per.push([NX, j]);
    for (let i = NX - 1; i >= 0; i--) per.push([i, NZ]);
    for (let j = NZ - 1; j >= 1; j--) per.push([0, j]);
    const base = pos.length / 3;
    per.forEach((p) => {
      const x = -A + (2 * A * p[0]) / NX;
      const z = -B + (2 * B * p[1]) / NZ;
      const nx = p[0] === 0 ? -1 : p[0] === NX ? 1 : 0;
      const nz = p[1] === 0 ? -1 : p[1] === NZ ? 1 : 0;
      const l = Math.hypot(nx, nz) || 1;
      const y = hAt(x, z);
      pos.push(x, y, z, x, y - thick, z);
      nor.push(nx / l, 0, nz / l, nx / l, 0, nz / l);
      uv.push(0, 0, 0, 1);
    });
    for (let i = 0; i < per.length; i++) {
      const a = base + i * 2;
      const b = a + 1;
      const c = base + ((i + 1) % per.length) * 2;
      const d = c + 1;
      idx.push(a, b, d, a, d, c);
    }
    const g = trackGeo(new THREE.BufferGeometry());
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  }

  function mergeGeos(list: THREE.BufferGeometry[]) {
    let vN = 0;
    let iN = 0;
    list.forEach((g) => {
      vN += g.attributes.position.count;
      iN += g.index ? g.index.count : 0;
    });
    const pos = new Float32Array(vN * 3);
    const nor = new Float32Array(vN * 3);
    const uv = new Float32Array(vN * 2);
    const idx = vN > 65535 ? new Uint32Array(iN) : new Uint16Array(iN);
    let vo = 0;
    let io = 0;
    list.forEach((g) => {
      pos.set(g.attributes.position.array as Float32Array, vo * 3);
      nor.set(g.attributes.normal.array as Float32Array, vo * 3);
      uv.set(g.attributes.uv.array as Float32Array, vo * 2);
      if (g.index) {
        const gi = g.index.array;
        for (let i = 0; i < gi.length; i++) idx[io + i] = gi[i] + vo;
        io += gi.length;
      }
      vo += g.attributes.position.count;
      g.dispose();
    });
    const out = trackGeo(new THREE.BufferGeometry());
    out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    out.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    out.setIndex(new THREE.BufferAttribute(idx, 1));
    return out;
  }

  function initGL() {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !WANT_POST,
      alpha: false,
      depth: true,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: TIER === "mobile" ? "default" : "high-performance",
    });

    const gl = renderer.getContext();
    isSoftwareGl = detectSoftwareGl(gl);
    const canFloatRT =
      typeof WebGL2RenderingContext !== "undefined" &&
      gl instanceof WebGL2RenderingContext &&
      Boolean(
        gl.getExtension("EXT_color_buffer_float") ||
          gl.getExtension("EXT_color_buffer_half_float")
      );
    if (isSoftwareGl || !canFloatRT) {
      WANT_POST = false;
    }
    if (isSoftwareGl) {
      WANT_SHADOW = false;
      DPR_CAP = 1;
      PERF.locked = true;
      PERF.scale = 1;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, DPR_CAP));
    renderer.setSize(vpW(), vpH(), true);
    renderer.autoClear = false;
    renderer.outputColorSpace = WANT_POST
      ? THREE.LinearSRGBColorSpace
      : THREE.SRGBColorSpace;
    renderer.toneMapping = WANT_POST
      ? THREE.NoToneMapping
      : THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.setClearColor(0x081122, 1);
    if (WANT_SHADOW) {
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    const rawAniso = renderer.capabilities.getMaxAnisotropy();
    maxAniso = TIER === "mobile" ? Math.min(8, rawAniso) : Math.min(16, rawAniso);

    scene = new THREE.Scene();
    // Deep midnight-indigo horizon fog blends misty mountains seamlessly with sky dome
    scene.fog = new THREE.FogExp2(0x0c1930, 0.0112);
    scene.background = new THREE.Color(0x081122);

    // Bake studio IBL reflections on desktop/tablet only; mobile uses crisp multi-light rig to avoid HalfFloat OOM crashes
    if (TIER !== "mobile" && !isSoftwareGl && canFloatRT) {
      try {
        const envScene = new RoomEnvironment();
        const pmrem = new THREE.PMREMGenerator(renderer);
        envRT = pmrem.fromScene(envScene, 0.04);
        scene.environment = envRT.texture;
        scene.environmentIntensity = 0.28;
        pmrem.dispose();
        envScene.dispose();
      } catch {
        // Gracefully skip IBL if GPU rejects HalfFloat PMREM targets
      }
    }

    camera = new THREE.PerspectiveCamera(38, vpW() / vpH(), 0.5, 240);
    scene.add(camera);
  }

  function buildLights() {
    // Rich cool midnight-indigo sky vs deep mossy earth fill (lifts shadows out of pitch black)
    scene.add(new THREE.HemisphereLight(0x90b6ed, 0x1a2c20, 1.05));

    // Primary crisp silvery full moonlight key raking diagonally across roof tiles, rafters, stairs & bushes
    const moonKey = new THREE.DirectionalLight(0xdceaff, 1.95);
    moonKey.position.set(26, 36, -6);
    moonKey.target.position.set(0, 10, -40);
    scene.add(moonKey.target);
    if (WANT_SHADOW) {
      moonKey.castShadow = true;
      const S = TIER === "high" ? 2048 : 1024;
      moonKey.shadow.mapSize.set(S, S);
      const c = moonKey.shadow.camera;
      c.left = -28;
      c.right = 28;
      c.top = 34;
      c.bottom = -18;
      c.near = 4;
      c.far = 96;
      moonKey.shadow.bias = -0.0008;
      moonKey.shadow.normalBias = 0.03;
      moonKey.shadow.radius = 2.4;
    }
    scene.add(moonKey);
    WORLD.key = moonKey;

    // Silvery-blue front fill sculpting curved roof tiles, brackets, balcony balusters & dark cedar pillars
    const frontFill = new THREE.DirectionalLight(0xa4c4f0, 1.35);
    frontFill.position.set(14, 24, 28);
    frontFill.target.position.set(0, 13, -44);
    scene.add(frontFill.target);
    scene.add(frontFill);

    // Warm golden sanctuary porch lantern light washing over cedar beams & terrace steps
    const hallL = new THREE.PointLight(0xffa642, 16.0, 36, 1.35);
    hallL.position.set(0, PODIUM + 3.4, TEMPLE_Z + 7.6);
    scene.add(hallL);
    WORLD.hallLight = hallL;

    const stairL = new THREE.PointLight(0xffa44a, 6.2, 24, 1.5);
    stairL.position.set(0, 7.6, -24.0);
    scene.add(stairL);

    // Low warm amber bounce creating a smooth glistening golden reflection down the wet cobblestones
    const toriiL = new THREE.PointLight(0xff9e3e, 12.5, 30, 1.42);
    toriiL.position.set(0, 3.0, 1.2);
    scene.add(toriiL);

    // Warm wing pavilion bounce lights on all tiers so side timbers glow warmly like reference 2
    [-1, 1].forEach((s) => {
      const w = new THREE.PointLight(0xff9f3e, 9.5, 22, 1.45);
      w.position.set(s * 11.2, PODIUM + 2.4, TEMPLE_Z + 6.2);
      scene.add(w);
    });
  }

  function buildCourtyardAndPodium() {
    const texSz = texSize();
    const wallT = texWall(texSz);
    const wallMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: tx(wallT.map, { wrap: THREE.RepeatWrapping, repeat: [4, 1.4], aniso: maxAniso }),
        normalMap: tx(wallT.normal, {
          wrap: THREE.RepeatWrapping,
          repeat: [4, 1.4],
          srgb: false,
          aniso: maxAniso,
        }),
        normalScale: new THREE.Vector2(0.95, 0.95),
        roughness: 0.86,
        metalness: 0.04,
        color: 0x627082,
      })
    );

    const slateT = texCourtyardSlate(texSz);
    const slateMap = tx(slateT.map, { wrap: THREE.RepeatWrapping, repeat: [2.2, 6.2], aniso: maxAniso });
    const slateNormal = tx(slateT.normal, {
      wrap: THREE.RepeatWrapping,
      repeat: [2.2, 6.2],
      srgb: false,
      aniso: maxAniso,
    });
    const slateMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: slateMap,
        normalMap: slateNormal,
        roughnessMap: tx(slateT.rough!, { wrap: THREE.RepeatWrapping, repeat: [2.2, 6.2], srgb: false }),
        aoMap: tx(slateT.ao, { wrap: THREE.RepeatWrapping, repeat: [2.2, 6.2], srgb: false }),
        aoMapIntensity: 0.72,
        normalScale: new THREE.Vector2(0.78, 0.78),
        roughness: 0.42,
        metalness: 0.1,
        color: 0xbac8da,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );

    // Damp basalt stone approach path winding gently through the meadow to the stairs
    const pathGeo = trackGeo(new THREE.PlaneGeometry(4.4, 28, 10, 32));
    pathGeo.rotateX(-Math.PI / 2);
    pathGeo.translate(0, 0.04, 2.2);
    pathGeo.setAttribute("uv2", pathGeo.attributes.uv);
    const pPos = pathGeo.attributes.position;
    for (let i = 0; i < pPos.count; i++) {
      const px = pPos.getX(i);
      const pz = pPos.getZ(i);
      const gH = WORLD.meadow ? WORLD.meadow.groundHeightAt(px, pz) : 0;
      pPos.setY(i, gH + 0.055);
    }
    pathGeo.computeVertexNormals();
    const pathMesh = new THREE.Mesh(pathGeo, slateMat);
    pathMesh.receiveShadow = true;
    scene.add(pathMesh);

    // Raised stone stepping-curb borders framing the walkway against the meadow grass
    const curbMat = surface(stoneLib("graniteCurb", 31), [1, 4], {
      color: 0x768599,
      roughness: 0.88,
      metalness: 0.04,
      normal: 1.35,
    });
    const curbParts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 16; i++) {
      const z = 13.5 - i * 1.55;
      [-2.35, 2.35].forEach((cx) => {
        const y = WORLD.meadow ? WORLD.meadow.groundHeightAt(cx, z) : 0;
        curbParts.push(
          new THREE.BoxGeometry(0.32, 0.24, 1.48).translate(cx, y + 0.08, z)
        );
      });
    }
    const curbs = new THREE.Mesh(mergeGeos(curbParts), curbMat);
    curbs.receiveShadow = true;
    curbs.castShadow = true;
    scene.add(curbs);

    // Temple Stone Podium & Damp Granite Staircase (subtle amber/moonlight sheen on treads)
    const platMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: slateMap,
        normalMap: slateNormal,
        normalScale: new THREE.Vector2(0.95, 0.95),
        roughness: 0.44,
        metalness: 0.16,
        color: 0x7e8ea2,
      })
    );
    const plat = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(42, PODIUM, 24)), platMat);
    plat.position.set(0, PODIUM / 2, -45);
    plat.receiveShadow = true;
    plat.castShadow = true;
    scene.add(plat);

    const cope = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(43.2, 0.42, 25.2)), wallMat);
    cope.position.set(0, PODIUM - 0.16, -45);
    cope.receiveShadow = true;
    scene.add(cope);

    // Flared Monumental Stone Staircase
    const treads: THREE.BufferGeometry[] = [];
    const cheeks: THREE.BufferGeometry[] = [];
    for (let i = 0; i < STEPS; i++) {
      const y = (i + 1) * (PODIUM / STEPS);
      const z = STAIR_Z0 - (i + 0.5) * STAIR_RUN;
      const w = STAIR_W + (STEPS - i) * 0.052;
      treads.push(
        new THREE.BoxGeometry(w, PODIUM / STEPS + 0.05, STAIR_RUN + 0.05).translate(
          0,
          y - PODIUM / STEPS / 2,
          z
        )
      );
      [-1, 1].forEach((s) => {
        cheeks.push(
          new THREE.BoxGeometry(0.92, 1.55, STAIR_RUN + 0.06).translate(
            s * (w / 2 + 0.46),
            y - 0.3,
            z
          )
        );
      });
    }
    const stair = new THREE.Mesh(mergeGeos(treads), platMat);
    stair.receiveShadow = true;
    stair.castShadow = true;
    scene.add(stair);

    const rail = new THREE.Mesh(mergeGeos(cheeks), wallMat);
    rail.receiveShadow = true;
    rail.castShadow = true;
    scene.add(rail);
  }

  function getSharedLacquerMaps() {
    if (!sharedLacquerMaps) {
      const lacT = lib("lacquer", () => texLacquer(texSize()));
      sharedLacquerMaps = {
        map: tx(lacT.map, { wrap: THREE.RepeatWrapping, repeat: [2, 2], aniso: maxAniso }),
        normal: tx(lacT.normal, {
          wrap: THREE.RepeatWrapping,
          repeat: [2, 2],
          srgb: false,
          aniso: maxAniso,
        }),
        rough: lacT.rough
          ? tx(lacT.rough, { wrap: THREE.RepeatWrapping, repeat: [2, 2], srgb: false })
          : undefined,
      };
    }
    return sharedLacquerMaps;
  }

  function buildTemple() {
    const g = new THREE.Group();
    const pWood = postWood();
    const wWood = wallWood();
    // Warm-cool temple material grading tuned for both desktop PBR & mobile (no env map):
    // lower metalness prevents dark metals turning black; cool moonlight bounce defines roof tiles.
    const lowerBeamMat = surface(pWood, [1.5, 1.5], {
      color: 0xa07f66,
      roughness: 0.64,
      metalness: 0.04,
      normal: 1.25,
    });
    const upperTimberMat = surface(pWood, [1.5, 1.5], {
      color: 0x7488a0,
      roughness: 0.62,
      metalness: 0.06,
      normal: 1.2,
    });
    const timber = surface(wWood, [4, 1.6], {
      color: 0x6c6158,
      roughness: 0.74,
      normal: 1.35,
    });
    const upperWallMat = surface(wWood, [3.2, 1.4], {
      color: 0x5c6a7d,
      roughness: 0.74,
      normal: 1.3,
    });
    const darkTrim = surface(pWood, [1.1, 1.0], {
      color: 0x384352,
      roughness: 0.72,
      normal: 1.1,
      metalness: 0.05,
    });
    const gold = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd0a85c,
        roughness: 0.36,
        metalness: 0.58,
        emissive: new THREE.Color(0x2a1d08),
        emissiveIntensity: 0.4,
      })
    );
    const stonePlinthMat = surface(stoneLib("plinthStone", 11), [1, 1], {
      color: 0x9aaaba,
      roughness: 0.86,
      normal: 1.25,
    });
    const rf = lib("roof", () => texRoof(texSize()));
    // Slate-indigo glazed ceramic roof tiles catching silvery-blue moonlight clearly
    const tileMat = surface(rf, [1, 1], {
      color: 0x90aecb,
      roughness: 0.42,
      metalness: 0.14,
      normal: 2.3,
    });
    tileMat.emissive.setHex(0x0b1626);
    tileMat.emissiveIntensity = 0.55;
    const ridgeMat = surface(rf, [2.4, 0.5], {
      color: 0x7c9ab8,
      roughness: 0.44,
      metalness: 0.15,
      normal: 1.85,
    });
    ridgeMat.emissive.setHex(0x0a1422);
    ridgeMat.emissiveIntensity = 0.45;
    const silverLipMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xb6cee6,
        roughness: 0.34,
        metalness: 0.18,
        emissive: new THREE.Color(0x223854),
        emissiveIntensity: 0.38,
      })
    );
    const paper = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffc870,
        emissive: new THREE.Color(0xff8a24),
        emissiveIntensity: 1.32,
        roughness: 0.82,
        metalness: 0.0,
      })
    );
    const grid = trackMat(
      new THREE.MeshBasicMaterial({
        map: tx(texShoji(1024)),
        transparent: true,
        depthWrite: false,
        alphaTest: 0.06,
        fog: true,
      })
    );
    WORLD.paper = paper;

    // Reusable framed shoji window bay (mado) with recessed dark jambs, sill & lintel
    const _frameV = new THREE.BoxGeometry(0.11, 1, 0.14);
    const _frameH = new THREE.BoxGeometry(1, 0.11, 0.14);
    trackGeo(_frameV);
    trackGeo(_frameH);
    function bay(
      w: number,
      h: number,
      x: number,
      y: number,
      z: number,
      frameMat: THREE.Material = darkTrim
    ) {
      const p = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(w, h)), paper);
      p.position.set(x, y, z);
      g.add(p);
      const s = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(w, h)), grid);
      s.position.set(x, y, z + 0.05);
      s.renderOrder = 3;
      g.add(s);

      // Crisp 4-sided recessed wooden window casing + projecting sill
      [-1, 1].forEach((side) => {
        const jamb = new THREE.Mesh(_frameV, frameMat);
        jamb.scale.set(1, h + 0.18, 1);
        jamb.position.set(x + side * (w * 0.5 + 0.045), y, z + 0.06);
        g.add(jamb);
      });
      const lint = new THREE.Mesh(_frameH, frameMat);
      lint.scale.set(w + 0.28, 1.25, 1.25);
      lint.position.set(x, y + h * 0.5 + 0.06, z + 0.065);
      g.add(lint);
      const sillBar = new THREE.Mesh(_frameH, frameMat);
      sillBar.scale.set(w + 0.34, 1.15, 1.55);
      sillBar.position.set(x, y - h * 0.5 - 0.055, z + 0.085);
      g.add(sillBar);
    }

    const _bm = new THREE.Matrix4();
    const _bq = new THREE.Quaternion();
    const _bs = new THREE.Vector3(1, 1, 1);
    const _bp = new THREE.Vector3();
    const _yAxis = new THREE.Vector3(0, 1, 0);

    // Ornate curved ridge end-finial (shachihoko / onigawara horn) curving inward
    function addRidgeFinial(
      x: number,
      y: number,
      z: number,
      side: number,
      scale = 1,
      mat: THREE.Material = gold
    ) {
      const finialGrp = new THREE.Group();
      finialGrp.position.set(x, y, z);
      finialGrp.scale.set(side * scale, scale, scale);

      const base = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.42, 0.32, 0.58)),
        ridgeMat
      );
      base.position.set(0, 0.14, 0);
      finialGrp.add(base);

      const hornCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.06, 0.24, 0),
        new THREE.Vector3(0.24, 0.64, 0),
        new THREE.Vector3(0.18, 1.08, 0),
        new THREE.Vector3(-0.04, 1.38, 0),
        new THREE.Vector3(-0.22, 1.34, 0),
      ]);
      const horn = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(hornCurve, 14, 0.16, 8, false)),
        mat
      );
      finialGrp.add(horn);

      const spineCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.1, 0.26, 0),
        new THREE.Vector3(0.08, 0.72, 0),
        new THREE.Vector3(-0.02, 1.18, 0),
      ]);
      const spine = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(spineCurve, 10, 0.12, 7, false)),
        ridgeMat
      );
      finialGrp.add(spine);

      const tip = new THREE.Mesh(
        trackGeo(new THREE.ConeGeometry(0.14, 0.32, 6)),
        mat
      );
      tip.position.set(-0.24, 1.44, 0);
      tip.rotation.z = 0.62;
      finialGrp.add(tip);

      g.add(finialGrp);
    }

    // Shared roof detail builder: curved hip ridges, silver moonlight fascia lip,
    // exposed underside rafters (taruki), sculpted ridge beam, and corner finials
    const _rafterGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.14, 1));
    function addRoofDetails(opts: {
      A: number;
      B: number;
      R: number;
      Hr: number;
      thick: number;
      flare: number;
      y: number;
      z: number;
      cx?: number;
      ridgeH?: number;
      ridgeW?: number;
      finialScale?: number;
      rafterSpacing?: number;
      rafterDepth?: number;
      rafterMat: THREE.Material;
      cornerPendants?: boolean;
    }) {
      const {
        A,
        B,
        R,
        Hr,
        thick,
        flare,
        y,
        z,
        cx = 0,
        ridgeH = 0.54,
        ridgeW = 0.96,
        finialScale = 0.8,
        rafterSpacing = 0.56,
        rafterDepth = 1.65,
        rafterMat,
        cornerPendants = false,
      } = opts;
      const hAt = (lx: number, lz: number) =>
        roofHeightAt(A, B, R, Hr, flare, lx, lz);

      // Raised curved corner hip ridges (kudari-mune)
      [-1, 1].forEach((sx) => {
        [-1, 1].forEach((sz) => {
          const pts: THREE.Vector3[] = [];
          const steps = 10;
          for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const lx = sx * (R + (A - R) * t);
            const lz = sz * (B * t);
            pts.push(new THREE.Vector3(cx + lx, y + hAt(lx, lz) + 0.09, z + lz));
          }
          const hipGeo = trackGeo(
            new THREE.TubeGeometry(
              new THREE.CatmullRomCurve3(pts),
              16,
              ridgeW * 0.19,
              6,
              false
            )
          );
          const hipMesh = new THREE.Mesh(hipGeo, ridgeMat);
          g.add(hipMesh);

          // Upturned corner ridge tip cap
          const tipEnd = pts[pts.length - 1];
          const capTip = new THREE.Mesh(
            trackGeo(new THREE.BoxGeometry(0.24, 0.24, 0.34)),
            gold
          );
          capTip.position.set(tipEnd.x, tipEnd.y + 0.06, tipEnd.z);
          capTip.rotation.y = Math.atan2(sx * (A - R), sz * B);
          capTip.rotation.x = -0.35;
          g.add(capTip);

          // Subtle bronze corner eave pendant (futaku) under front upturned eaves
          if (cornerPendants && sz > 0) {
            const chain = new THREE.Mesh(
              trackGeo(new THREE.CylinderGeometry(0.02, 0.02, 0.42, 6)),
              darkTrim
            );
            chain.position.set(
              cx + sx * (A - 0.18),
              y + hAt(sx * (A - 0.18), B - 0.18) - thick - 0.22,
              z + (B - 0.18)
            );
            g.add(chain);
            const bell = new THREE.Mesh(
              trackGeo(new THREE.ConeGeometry(0.11, 0.24, 6)),
              gold
            );
            bell.position.set(
              cx + sx * (A - 0.18),
              y + hAt(sx * (A - 0.18), B - 0.18) - thick - 0.5,
              z + (B - 0.18)
            );
            g.add(bell);
          }
        });
      });

      // Crisp silver-blue moonlight fascia edge lip along front and side eaves
      const lipSegs = 26;
      const frontLipPts: THREE.Vector3[] = [];
      for (let i = 0; i <= lipSegs; i++) {
        const lx = -A + (2 * A * i) / lipSegs;
        frontLipPts.push(new THREE.Vector3(cx + lx, y + hAt(lx, B) + 0.02, z + B + 0.03));
      }
      g.add(
        new THREE.Mesh(
          trackGeo(
            new THREE.TubeGeometry(new THREE.CatmullRomCurve3(frontLipPts), 28, 0.075, 6, false)
          ),
          silverLipMat
        )
      );
      [-1, 1].forEach((sx) => {
        const sideLipPts: THREE.Vector3[] = [];
        for (let i = 0; i <= 14; i++) {
          const lz = -B + (2 * B * i) / 14;
          sideLipPts.push(
            new THREE.Vector3(cx + sx * (A + 0.03), y + hAt(sx * A, lz) + 0.02, z + lz)
          );
        }
        g.add(
          new THREE.Mesh(
            trackGeo(
              new THREE.TubeGeometry(new THREE.CatmullRomCurve3(sideLipPts), 16, 0.068, 6, false)
            ),
            silverLipMat
          )
        );
      });

      // Sculpted double-tier main ridge beam (o-mune) + end finials
      const ridgeLen = R * 2 + 0.72;
      const ridgeLower = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(ridgeLen, ridgeH * 0.64, ridgeW)),
        ridgeMat
      );
      ridgeLower.position.set(cx, y + Hr + ridgeH * 0.24, z);
      g.add(ridgeLower);

      const ridgeCap = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(ridgeLen + 0.24, ridgeH * 0.36, ridgeW * 0.72)),
        silverLipMat
      );
      ridgeCap.position.set(cx, y + Hr + ridgeH * 0.72, z);
      g.add(ridgeCap);

      if (finialScale > 0) {
        [-1, 1].forEach((s) => {
          addRidgeFinial(cx + s * (ridgeLen * 0.5 + 0.02), y + Hr + ridgeH * 0.42, z, s, finialScale);
        });
      }

      // Exposed underside wooden rafters (taruki) instanced along front & side eaves
      const rafterMatrices: THREE.Matrix4[] = [];
      const dummy = new THREE.Object3D();
      dummy.rotation.order = "YXZ";
      const frontCount = Math.max(8, Math.floor((A * 1.92) / rafterSpacing));
      for (let i = 0; i <= frontCount; i++) {
        const lx = -A * 0.96 + (1.92 * A * i) / frontCount;
        const zOuter = B - 0.08;
        const zInner = B - rafterDepth;
        const yOuter = y + hAt(lx, zOuter) - thick - 0.06;
        const yInner = y + hAt(lx, zInner) - thick - 0.04;
        dummy.position.set(cx + lx, (yOuter + yInner) * 0.5, z + (zOuter + zInner) * 0.5);
        dummy.scale.set(1, 1, Math.hypot(rafterDepth, yOuter - yInner));
        dummy.rotation.set(Math.atan2(yInner - yOuter, rafterDepth), 0, 0);
        dummy.updateMatrix();
        rafterMatrices.push(dummy.matrix.clone());
      }
      [-1, 1].forEach((sx) => {
        const sideCount = Math.max(6, Math.floor((B * 1.84) / (rafterSpacing * 1.15)));
        for (let i = 0; i <= sideCount; i++) {
          const lz = -B * 0.92 + (1.84 * B * i) / sideCount;
          const xOuter = sx * (A - 0.08);
          const xInner = sx * (A - rafterDepth * 0.85);
          const yOuter = y + hAt(xOuter, lz) - thick - 0.06;
          const yInner = y + hAt(xInner, lz) - thick - 0.04;
          dummy.position.set(
            cx + (xOuter + xInner) * 0.5,
            (yOuter + yInner) * 0.5,
            z + lz
          );
          const span = Math.abs(xOuter - xInner);
          dummy.scale.set(1, 1, Math.hypot(span, yOuter - yInner));
          dummy.rotation.set(Math.atan2(yInner - yOuter, span), sx * Math.PI * 0.5, 0);
          dummy.updateMatrix();
          rafterMatrices.push(dummy.matrix.clone());
        }
      });
      const instRafters = new THREE.InstancedMesh(_rafterGeo, rafterMat, rafterMatrices.length);
      rafterMatrices.forEach((m, i) => instRafters.setMatrixAt(i, m));
      instRafters.instanceMatrix.needsUpdate = true;
      instRafters.computeBoundingSphere();
      g.add(instRafters);
    }

    // GPU-Instanced 3-Tier Roof Eave Brackets (dougong) for main tiers & side wings
    const bracketGeoA = trackGeo(new THREE.BoxGeometry(0.32, 0.36, 0.32));
    const bracketGeoB = trackGeo(new THREE.BoxGeometry(0.96, 0.16, 0.24));
    const bracketGeoC = trackGeo(new THREE.BoxGeometry(1.18, 0.14, 0.38));
    const bracketPts: [number, number, number, boolean, number][] = [];
    const collectBrackets = (
      cx: number,
      cz: number,
      halfW: number,
      halfD: number,
      y: number,
      step: number,
      tierScale: number,
      skipBack = false
    ) => {
      for (let x = -halfW; x <= halfW + 1e-3; x += step) {
        const dzList = skipBack ? [halfD] : [-halfD, halfD];
        dzList.forEach((dz) => bracketPts.push([cx + x, y, cz + dz, false, tierScale]));
      }
      for (let dz = -halfD + step; dz < halfD - 1e-3; dz += step) {
        [-halfW, halfW].forEach((x) => bracketPts.push([cx + x, y, cz + dz, true, tierScale]));
      }
    };

    const F = PODIUM;
    collectBrackets(0, TEMPLE_Z, 7.0, 4.35, F + 5.05, 1.4, 1.0);
    collectBrackets(0, TEMPLE_Z, 5.2, 3.25, F + 11.2, 1.3, 1.0);
    // Wing dougong brackets under flanking pavilion eaves
    [-1, 1].forEach((s) => {
      collectBrackets(s * 10.7, TEMPLE_Z + 1.45, 3.7, 2.75, F + 3.26, 1.25, 0.72, true);
    });

    const instBrA = new THREE.InstancedMesh(bracketGeoA, upperTimberMat, bracketPts.length);
    const instBrB = new THREE.InstancedMesh(bracketGeoB, lowerBeamMat, bracketPts.length);
    const instBrC = new THREE.InstancedMesh(bracketGeoC, upperTimberMat, bracketPts.length);
    bracketPts.forEach(([x, y, z, rot, sc], i) => {
      _bq.setFromAxisAngle(_yAxis, rot ? Math.PI / 2 : 0);
      _bs.set(sc, sc, sc);
      _bp.set(x, y, z);
      _bm.compose(_bp, _bq, _bs);
      instBrA.setMatrixAt(i, _bm);
      _bp.set(x, y + 0.24 * sc, z);
      _bm.compose(_bp, _bq, _bs);
      instBrB.setMatrixAt(i, _bm);
      _bp.set(x, y + 0.42 * sc, z + (rot ? 0 : 0.08 * sc));
      _bm.compose(_bp, _bq, _bs);
      instBrC.setMatrixAt(i, _bm);
    });
    [instBrA, instBrB, instBrC].forEach((inst) => {
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      g.add(inst);
    });
    _bs.set(1, 1, 1);

    // Lower Hall Core, Grounded Stone Plinths, Tie Beams, Ranma Mullions & Framed Shoji Bays
    const core = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(13.8, 5.1, 8.2)), timber);
    core.position.set(0, F + 2.55, TEMPLE_Z);
    core.castShadow = true;
    g.add(core);
    // Dark recessed soffit core sealing lower roof underside above dougong brackets
    const lowerSoffit = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(13.6, 0.9, 8.0)),
      darkTrim
    );
    lowerSoffit.position.set(0, F + 5.45, TEMPLE_Z);
    g.add(lowerSoffit);

    // Layered horizontal tie beams (nageshi / kashiranuki) across front facade
    [F + 4.18, F + 4.86].forEach((by, idx) => {
      const tie = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(14.55, idx ? 0.24 : 0.2, 8.65)),
        idx ? upperTimberMat : lowerBeamMat
      );
      tie.position.set(0, by, TEMPLE_Z);
      g.add(tie);
    });
    // Vertical transom frieze mullions (ranma) between tie beams
    const mulGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.56, 0.14));
    const lowerMulCount = 26;
    const lowerMul = new THREE.InstancedMesh(mulGeo, darkTrim, lowerMulCount);
    for (let i = 0; i < lowerMulCount; i++) {
      _bp.set(-6.6 + (13.2 * i) / (lowerMulCount - 1), F + 4.52, TEMPLE_Z + 4.22);
      _bq.identity();
      _bm.compose(_bp, _bq, _bs);
      lowerMul.setMatrixAt(i, _bm);
    }
    lowerMul.instanceMatrix.needsUpdate = true;
    lowerMul.computeBoundingSphere();
    g.add(lowerMul);

    for (let i = 0; i < 5; i++) {
      bay(1.66, 2.55, -5.6 + i * 2.8, F + 2.58, TEMPLE_Z + 4.15, lowerBeamMat);
    }
    for (let i = 0; i < 6; i++) {
      const px = -7.0 + i * 2.8;
      // Two-stepped carved stone plinth (soseki)
      const pad = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.96, 0.16, 0.96)),
        stonePlinthMat
      );
      pad.position.set(px, F + 0.08, TEMPLE_Z + 4.24);
      g.add(pad);
      const drum = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.39, 0.44, 0.24, 16)),
        stonePlinthMat
      );
      drum.position.set(px, F + 0.28, TEMPLE_Z + 4.24);
      g.add(drum);
      // Warm smoked cedar pillar catching porch lantern glow
      const col = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.29, 0.34, 4.92, 16)),
        i === 2 || i === 3 ? lowerBeamMat : upperTimberMat
      );
      col.position.set(px, F + 2.68, TEMPLE_Z + 4.24);
      col.castShadow = true;
      g.add(col);
    }

    const sill = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(14.95, 0.42, 9.05)), darkTrim);
    sill.position.set(0, F + 0.21, TEMPLE_Z);
    g.add(sill);

    // Sweeping Curved Lower Roof + Rafters, Fascia Lip & Hip Ridges
    const lowerRoofOpts = {
      A: 10.1,
      B: 6.8,
      R: 3.3,
      Hr: 3.15,
      thick: 0.44,
      flare: 0.38,
      y: F + 5.64,
      z: TEMPLE_Z,
      ridgeH: 0.36,
      ridgeW: 0.65,
      finialScale: 0,
      rafterSpacing: 0.56,
      rafterDepth: 1.85,
      rafterMat: lowerBeamMat,
    };
    const lower = new THREE.Mesh(
      roofGeo(
        lowerRoofOpts.A,
        lowerRoofOpts.B,
        lowerRoofOpts.R,
        lowerRoofOpts.Hr,
        lowerRoofOpts.thick,
        lowerRoofOpts.flare
      ),
      tileMat
    );
    lower.position.set(0, lowerRoofOpts.y, TEMPLE_Z);
    lower.castShadow = true;
    g.add(lower);
    addRoofDetails(lowerRoofOpts);

    // Upper Sanctuary Story + Wrap-Around Engawa Balcony + Instanced Balusters
    const up = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(10.2, 3.52, 6.15)), upperWallMat);
    up.position.set(0, F + 9.48, TEMPLE_Z);
    up.castShadow = true;
    g.add(up);
    // Dark recessed soffit core sealing upper roof underside above dougong brackets
    const upperSoffit = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(10.0, 2.2, 5.95)),
      darkTrim
    );
    upperSoffit.position.set(0, F + 12.15, TEMPLE_Z);
    g.add(upperSoffit);

    // Horizontal upper tie beams & transom mullions
    [F + 10.56, F + 11.08].forEach((uy, idx) => {
      const uTie = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(10.55, idx ? 0.22 : 0.16, 6.45)),
        upperTimberMat
      );
      uTie.position.set(0, uy, TEMPLE_Z);
      g.add(uTie);
    });
    const upMulCount = 18;
    const upMul = new THREE.InstancedMesh(
      trackGeo(new THREE.BoxGeometry(0.1, 0.42, 0.12)),
      darkTrim,
      upMulCount
    );
    for (let i = 0; i < upMulCount; i++) {
      _bp.set(-4.6 + (9.2 * i) / (upMulCount - 1), F + 10.82, TEMPLE_Z + 3.12);
      _bq.identity();
      _bm.compose(_bp, _bq, _bs);
      upMul.setMatrixAt(i, _bm);
    }
    upMul.instanceMatrix.needsUpdate = true;
    upMul.computeBoundingSphere();
    g.add(upMul);

    // Corner + intermediate framing columns on upper sanctuary story
    [-5.1, -1.45, 1.45, 5.1].forEach((ux) => {
      const isCorner = Math.abs(ux) > 4;
      const zList = isCorner ? [3.1, -3.1] : [3.1];
      zList.forEach((uz) => {
        const upCol = new THREE.Mesh(
          trackGeo(
            new THREE.CylinderGeometry(isCorner ? 0.24 : 0.17, isCorner ? 0.27 : 0.19, 3.62, 14)
          ),
          upperTimberMat
        );
        upCol.position.set(ux, F + 9.48, TEMPLE_Z + uz);
        g.add(upCol);
      });
    });

    // Deep wrap-around balcony deck (engawa) with stepped edge fascia
    const deck = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(13.2, 0.28, 9.0)), darkTrim);
    deck.position.set(0, F + 7.72, TEMPLE_Z);
    g.add(deck);
    const deckTrim = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(13.38, 0.16, 9.18)),
      upperTimberMat
    );
    deckTrim.position.set(0, F + 7.56, TEMPLE_Z);
    g.add(deckTrim);

    // Wrap-around rails (front, back & both sides)
    [0.14, 0.98].forEach((dy) => {
      [4.38, -4.38].forEach((dz) => {
        const r = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(13.2, 0.16, 0.16)),
          upperTimberMat
        );
        r.position.set(0, F + 7.86 + dy, TEMPLE_Z + dz);
        g.add(r);
      });
      [-6.52, 6.52].forEach((dx) => {
        const sr = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(0.16, 0.16, 8.86)),
          upperTimberMat
        );
        sr.position.set(dx, F + 7.86 + dy, TEMPLE_Z);
        g.add(sr);
      });
    });

    // Corner newel posts + aged-bronze giboshi caps
    [-6.52, 6.52].forEach((nx) => {
      [4.38, -4.38].forEach((nz) => {
        const postNewel = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(0.24, 1.38, 0.24)),
          upperTimberMat
        );
        postNewel.position.set(nx, F + 8.5, TEMPLE_Z + nz);
        g.add(postNewel);
        const cap = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.14, 10, 8)), gold);
        cap.position.set(nx, F + 9.26, TEMPLE_Z + nz);
        g.add(cap);
      });
    });

    // Dense instanced balusters across front (+Z) and both visible sides (±X)
    const frontBalCount = 21;
    const sideBalCount = 11;
    const balInst = new THREE.InstancedMesh(
      trackGeo(new THREE.BoxGeometry(0.11, 1.04, 0.11)),
      upperTimberMat,
      frontBalCount + sideBalCount * 2
    );
    let bIdx = 0;
    for (let i = 0; i < frontBalCount; i++) {
      _bp.set(-6.1 + (12.2 * i) / (frontBalCount - 1), F + 8.42, TEMPLE_Z + 4.38);
      _bq.identity();
      _bm.compose(_bp, _bq, _bs);
      balInst.setMatrixAt(bIdx++, _bm);
    }
    [-6.52, 6.52].forEach((sx) => {
      for (let i = 0; i < sideBalCount; i++) {
        _bp.set(sx, F + 8.42, TEMPLE_Z - 3.9 + (7.8 * i) / (sideBalCount - 1));
        _bq.identity();
        _bm.compose(_bp, _bq, _bs);
        balInst.setMatrixAt(bIdx++, _bm);
      }
    });
    balInst.instanceMatrix.needsUpdate = true;
    balInst.computeBoundingSphere();
    g.add(balInst);

    // Symmetrical 3-bay framed glowing amber shoji upper sanctuary story (elevated clearly above balcony rail)
    for (let i = 0; i < 3; i++) {
      bay(1.44, 1.66, -2.9 + i * 2.9, F + 9.65, TEMPLE_Z + 3.14, upperTimberMat);
    }

    // Subtle slim aged-bronze tablet nestled cleanly in the frieze above center bay
    const plq = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.18, 0.42, 0.12)), gold);
    plq.position.set(0, F + 10.82, TEMPLE_Z + 3.18);
    g.add(plq);
    const plqIn = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.96, 0.28, 0.14)), darkTrim);
    plqIn.position.set(0, F + 10.82, TEMPLE_Z + 3.21);
    g.add(plqIn);

    // Detailed central hanging porch lantern (tsuri-doro) under the lower front eave
    const lanternGrp = new THREE.Group();
    lanternGrp.position.set(0, F + 4.22, TEMPLE_Z + 4.78);
    const chain = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.03, 0.03, 1.05, 6)),
      darkTrim
    );
    chain.position.set(0, 0.85, 0);
    lanternGrp.add(chain);
    const capPyr = new THREE.Mesh(
      trackGeo(new THREE.ConeGeometry(0.56, 0.32, 4)),
      upperTimberMat
    );
    capPyr.rotation.y = Math.PI / 4;
    capPyr.position.set(0, 0.46, 0);
    lanternGrp.add(capPyr);
    const capRim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.84, 0.08, 0.84)), darkTrim);
    capRim.position.set(0, 0.3, 0);
    lanternGrp.add(capRim);
    const corePaper = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.52, 0.68, 0.52)),
      trackMat(
        new THREE.MeshBasicMaterial({
          color: new THREE.Color().setRGB(2.8, 1.42, 0.52),
          fog: false,
          toneMapped: false,
        })
      )
    );
    corePaper.position.set(0, -0.08, 0);
    lanternGrp.add(corePaper);
    // Four slim dark corner timber struts framing the glowing paper core
    [-0.27, 0.27].forEach((lx) => {
      [-0.27, 0.27].forEach((lz) => {
        const strut = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(0.055, 0.72, 0.055)),
          darkTrim
        );
        strut.position.set(lx, -0.08, lz);
        lanternGrp.add(strut);
      });
    });
    const basePlate = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.68, 0.09, 0.68)),
      darkTrim
    );
    basePlate.position.set(0, -0.45, 0);
    lanternGrp.add(basePlate);
    const bottomNub = new THREE.Mesh(
      trackGeo(new THREE.ConeGeometry(0.08, 0.16, 6)),
      gold
    );
    bottomNub.rotation.x = Math.PI;
    bottomNub.position.set(0, -0.56, 0);
    lanternGrp.add(bottomNub);
    g.add(lanternGrp);

    const porchGlow = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(4.6, 4.4)),
      trackMat(
        new THREE.MeshBasicMaterial({
          map: tx(texGlow("rgba(255,196,102,0.92)", "rgba(255,126,38,0.28)")),
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
          opacity: 0.48,
        })
      )
    );
    porchGlow.position.set(0, F + 4.18, TEMPLE_Z + 5.2);
    porchGlow.renderOrder = 4;
    g.add(porchGlow);

    // Grand Sweeping Curved Upper Roof + Sculpted Ridge, Curved Finials & Rafters
    const upperRoofOpts = {
      A: 11.6,
      B: 7.7,
      R: 3.7,
      Hr: 5.65,
      thick: 0.52,
      flare: 0.44,
      y: F + 11.78,
      z: TEMPLE_Z,
      ridgeH: 0.72,
      ridgeW: 1.08,
      finialScale: 1.08,
      rafterSpacing: 0.54,
      rafterDepth: 2.15,
      rafterMat: upperTimberMat,
      cornerPendants: true,
    };
    const upper = new THREE.Mesh(
      roofGeo(
        upperRoofOpts.A,
        upperRoofOpts.B,
        upperRoofOpts.R,
        upperRoofOpts.Hr,
        upperRoofOpts.thick,
        upperRoofOpts.flare
      ),
      tileMat
    );
    upper.position.set(0, upperRoofOpts.y, TEMPLE_Z);
    upper.castShadow = true;
    g.add(upper);
    addRoofDetails(upperRoofOpts);

    // Flanking Side Pavilions with 4 Cedar Pillars, 3 Framed Shoji Bays, Stone Sills & Sweeping Roofs
    [-1, 1].forEach((s) => {
      const wx = s * 10.7;
      const wz = TEMPLE_Z + 1.45;
      const w = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(7.7, 3.5, 5.25)), timber);
      w.position.set(wx, F + 1.75, wz);
      w.castShadow = true;
      g.add(w);
      const wingSill = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(8.1, 0.3, 5.6)),
        stonePlinthMat
      );
      wingSill.position.set(wx, F + 0.15, wz);
      g.add(wingSill);
      const wingLint = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(8.05, 0.24, 5.5)),
        upperTimberMat
      );
      wingLint.position.set(wx, F + 3.24, wz);
      g.add(wingLint);
      const wingTie = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(7.92, 0.16, 5.4)),
        lowerBeamMat
      );
      wingTie.position.set(wx, F + 2.74, wz);
      g.add(wingTie);

      // 4 dark cedar front pillars cleanly dividing the 3 framed amber shoji bays
      for (let pIdx = 0; pIdx < 4; pIdx++) {
        const px = wx - 3.6 + pIdx * 2.4;
        const wPlinth = new THREE.Mesh(
          trackGeo(new THREE.CylinderGeometry(0.28, 0.32, 0.2, 12)),
          stonePlinthMat
        );
        wPlinth.position.set(px, F + 0.32, wz + 2.68);
        g.add(wPlinth);
        const wCol = new THREE.Mesh(
          trackGeo(new THREE.CylinderGeometry(0.21, 0.24, 3.22, 12)),
          pIdx === 0 || pIdx === 3 ? upperTimberMat : lowerBeamMat
        );
        wCol.position.set(px, F + 1.88, wz + 2.68);
        g.add(wCol);
      }
      for (let i = 0; i < 3; i++) {
        bay(1.36, 1.66, wx + (i - 1) * 2.4, F + 1.78, wz + 2.67, lowerBeamMat);
      }

      const wingRoofOpts = {
        A: 5.35,
        B: 4.25,
        R: 1.45,
        Hr: 2.2,
        thick: 0.36,
        flare: 0.36,
        y: F + 3.48,
        z: wz,
        cx: wx,
        ridgeH: 0.34,
        ridgeW: 0.56,
        finialScale: 0.48,
        rafterSpacing: 0.58,
        rafterDepth: 1.35,
        rafterMat: upperTimberMat,
      };
      const r = new THREE.Mesh(
        roofGeo(
          wingRoofOpts.A,
          wingRoofOpts.B,
          wingRoofOpts.R,
          wingRoofOpts.Hr,
          wingRoofOpts.thick,
          wingRoofOpts.flare
        ),
        tileMat
      );
      r.position.set(wx, wingRoofOpts.y, wz);
      r.castShadow = true;
      g.add(r);
      addRoofDetails(wingRoofOpts);
    });

    scene.add(g);
    WORLD.temple = g;

    const spill = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(32, 16)),
      trackMat(
        new THREE.MeshBasicMaterial({
          map: tx(texGlow("rgba(255,172,88,0.82)", "rgba(240,120,42,0.26)")),
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
          opacity: 0.24,
        })
      )
    );
    spill.position.set(0, F + 3.0, TEMPLE_Z + 5.8);
    spill.renderOrder = 2;
    scene.add(spill);
    WORLD.hallHalo = spill;
  }

  function buildTorii() {
    const { map: lacMap, normal: lacNormal, rough: lacRough } = getSharedLacquerMaps();
    // Clearcoat PBR lacquered vermilion torii on desktop/tablet; fast standard PBR on mobile
    const lac = trackMat(
      TIER === "mobile"
        ? new THREE.MeshStandardMaterial({
            map: lacMap,
            normalMap: lacNormal,
            roughnessMap: lacRough,
            normalScale: new THREE.Vector2(0.8, 0.8),
            color: new THREE.Color(0x2d2422),
            roughness: 0.52,
            metalness: 0.16,
          })
        : new THREE.MeshPhysicalMaterial({
            map: lacMap,
            normalMap: lacNormal,
            roughnessMap: lacRough,
            normalScale: new THREE.Vector2(0.8, 0.8),
            color: new THREE.Color(0x2d2422),
            roughness: 0.56,
            metalness: 0.14,
            clearcoat: 0.28,
            clearcoatRoughness: 0.42,
          })
    );
    const gold = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8f733e,
        roughness: 0.34,
        metalness: 0.84,
      })
    );
    const darkCap = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x171c24,
        roughness: 0.38,
        metalness: 0.32,
      })
    );

    const g = new THREE.Group();
    const BASE = 0.78;
    const H = 8.2;
    const SPAN = 3.55;

    [-1, 1].forEach((s) => {
      const col = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.3, 0.39, H, 28)),
        lac
      );
      col.position.set(s * SPAN, BASE + H / 2, 0);
      col.castShadow = true;
      g.add(col);
      const foot = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.47, 0.52, 0.54, 28)),
        darkCap
      );
      foot.position.set(s * SPAN, BASE + 0.27, 0);
      foot.castShadow = true;
      g.add(foot);
      const collar = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.35, 0.35, 0.26, 28)),
        gold
      );
      collar.position.set(s * SPAN, BASE + H - 1.42, 0);
      g.add(collar);
      const br = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.86, 0.3, 0.86)), gold);
      br.position.set(s * SPAN, BASE + H - 0.72, 0);
      g.add(br);
      const br2 = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.6, 0.52, 0.6)), gold);
      br2.position.set(s * SPAN, BASE + H - 0.34, 0);
      g.add(br2);
    });

    const nuki = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(9.4, 0.52, 0.46)), lac);
    nuki.position.set(0, BASE + H - 2.15, 0);
    nuki.castShadow = true;
    g.add(nuki);

    const gak = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.48, 1.24, 0.42)), darkCap);
    gak.position.set(0, BASE + H + 0.1, 0);
    g.add(gak);
    const gakG = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.62, 0.18, 0.52)), gold);
    gakG.position.set(0, BASE + H + 0.68, 0);
    g.add(gakG);

    const beamPath = (half: number, rise: number, power: number) => {
      const p: THREE.Vector3[] = [];
      for (let i = 0; i <= 28; i++) {
        const u = (i / 28) * 2 - 1;
        p.push(new THREE.Vector3(u * half, Math.pow(Math.abs(u), power) * rise, 0));
      }
      return p;
    };

    const shimaki = new THREE.Mesh(
      sweepPoly(beamPath(5.05, 0.4, 2.6), [
        [-0.3, -0.19],
        [0.3, -0.19],
        [0.32, 0.06],
        [0.28, 0.21],
        [-0.28, 0.21],
        [-0.32, 0.06],
      ]),
      lac
    );
    shimaki.position.set(0, BASE + H - 0.52, 0);
    shimaki.castShadow = true;
    g.add(shimaki);

    const kasagi = new THREE.Mesh(
      sweepPoly(beamPath(5.85, 0.62, 2.4), [
        [-0.42, -0.24],
        [0.42, -0.24],
        [0.46, 0.04],
        [0.3, 0.28],
        [-0.3, 0.28],
        [-0.46, 0.04],
      ]),
      lac
    );
    kasagi.position.set(0, BASE + H + 0.96, 0);
    kasagi.castShadow = true;
    g.add(kasagi);

    const cap = new THREE.Mesh(
      sweepPoly(beamPath(5.96, 0.62, 2.4), [
        [-0.48, 0.22],
        [0.48, 0.22],
        [0.48, 0.36],
        [-0.48, 0.36],
      ]),
      darkCap
    );
    cap.position.set(0, BASE + H + 0.96, 0);
    g.add(cap);

    const GS = 0.72;
    const zPos = -8.6;
    const gy = WORLD.meadow ? WORLD.meadow.groundHeightAt(0, zPos) : 0;
    g.position.set(0, gy - BASE * GS, zPos);
    g.scale.setScalar(GS);
    scene.add(g);
    WORLD.torii = g;
  }

  let sharedStoneMat: THREE.MeshStandardMaterial | null = null;
  let sharedDarkMat: THREE.MeshStandardMaterial | null = null;
  let sharedLanternGlowTex: THREE.CanvasTexture | null = null;
  let sharedBarkMat: THREE.MeshStandardMaterial | null = null;
  let sharedLeafGeo: THREE.PlaneGeometry | null = null;
  let sharedLeafTex: THREE.CanvasTexture | null = null;
  let sharedLeafMat: THREE.MeshStandardMaterial | null = null;
  let sharedLacquerMaps: {
    map: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
    rough?: THREE.CanvasTexture;
  } | null = null;

  function getSharedLeafTex(): THREE.CanvasTexture {
    if (!sharedLeafTex) {
      sharedLeafTex = tx(texLeaf());
    }
    return sharedLeafTex;
  }

  function buildLantern(x: number, z: number, s = 1, yOverride?: number) {
    if (!sharedStoneMat) {
      sharedStoneMat = surface(stoneLib("granite", 17), [1.5, 1.5], {
        color: 0xaab6c6,
        roughness: 0.9,
        metalness: 0.02,
        normal: 1.45,
      });
    }
    if (!sharedDarkMat) {
      sharedDarkMat = surface(postWood(), [0.9, 0.9], {
        color: 0xdcc6bc,
        roughness: 0.72,
        metalness: 0.08,
        normal: 0.75,
      });
    }
    const g = new THREE.Group();
    const base = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.44, 0.54, 0.28, 20)),
      sharedStoneMat
    );
    base.position.y = 0.14;
    base.castShadow = true;
    g.add(base);

    const post = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.15, 0.19, 1.02, 16)),
      sharedStoneMat
    );
    post.position.y = 0.77;
    post.castShadow = true;
    g.add(post);

    const shelf = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.42, 0.34, 0.13, 20)),
      sharedStoneMat
    );
    shelf.position.y = 1.34;
    g.add(shelf);

    const box = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.5, 0.5, 0.5)), sharedDarkMat);
    box.position.y = 1.66;
    box.castShadow = true;
    g.add(box);

    if (!WORLD.lanternPane) {
      WORLD.lanternPane = trackMat(
        new THREE.MeshBasicMaterial({
          color: new THREE.Color().setRGB(2.4, 0.95, 0.34),
          fog: false,
          toneMapped: false,
        })
      );
    }
    (
      [
        [0, 0, 0.256, 0],
        [0, 0, -0.256, Math.PI],
        [0.256, 0, 0, Math.PI / 2],
        [-0.256, 0, 0, -Math.PI / 2],
      ] as const
    ).forEach((p) => {
      const pane = new THREE.Mesh(
        trackGeo(new THREE.PlaneGeometry(0.34, 0.34)),
        WORLD.lanternPane!
      );
      pane.position.set(p[0], 1.66, p[2]);
      pane.rotation.y = p[3];
      g.add(pane);
    });

    const roof = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.1, 0.64, 0.34, 4, 1)),
      sharedStoneMat
    );
    roof.position.y = 2.06;
    roof.rotation.y = Math.PI / 4;
    roof.castShadow = true;
    g.add(roof);

    const brim = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.66, 0.72, 0.08, 4, 1)),
      sharedStoneMat
    );
    brim.position.y = 1.93;
    brim.rotation.y = Math.PI / 4;
    g.add(brim);

    const knob = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.09, 12, 10)), sharedStoneMat);
    knob.position.y = 2.28;
    g.add(knob);

    const tip = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.055, 0.16, 10)), sharedStoneMat);
    tip.position.y = 2.4;
    g.add(tip);

    if (!sharedLanternGlowTex) {
      sharedLanternGlowTex = tx(texGlow("rgba(255,196,110,0.92)", "rgba(255,120,46,0.28)"));
    }
    const glow = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(3.6, 3.6)),
      trackMat(
        new THREE.MeshBasicMaterial({
          map: sharedLanternGlowTex,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
          opacity: 0.48,
        })
      )
    );
    glow.position.y = 1.66;
    glow.renderOrder = 2;
    g.add(glow);

    if (TIER !== "mobile" && WORLD.lanternLights.length < 2) {
      const lt = new THREE.PointLight(0xff9846, 2.8, 10.5, 1.8);
      lt.position.set(0, 1.66, 0);
      g.add(lt);
      WORLD.lanternLights.push(lt);
    }
    WORLD.lanternGlows.push(glow);

    const gy = yOverride !== undefined ? yOverride : WORLD.meadow ? WORLD.meadow.groundHeightAt(x, z) : 0;
    g.position.set(x, gy, z);
    g.scale.setScalar(s);
    scene.add(g);
    return g;
  }

  function buildRocks() {
    const stoneT = stoneLib("boulderStone", 53, { moss: 1.25, relief: 3.6 });
    const mat = surface(stoneT, [2, 2], {
      color: 0x728494,
      roughness: 0.84,
      metalness: 0.05,
      normal: 1.4,
    });
    const rnd = mulberry32(404);
    const n = noise2D(88);
    const spots: [number, number, number][] = [
      [-6.2, -5.4, 0.95],
      [-7.4, -1.6, 0.72],
      [6.4, -7.2, 0.82],
      [8.2, -3.6, 1.08],
      [-9.2, -8.4, 1.18],
      [9.6, -9.2, 0.92],
      [3.8, -7.8, 0.56],
      [-3.9, -8.2, 0.62],
      [-5.6, 4.4, 0.82],
      [5.8, 3.8, 0.9],
    ];
    spots.forEach((s, i) => {
      const geo = trackGeo(new THREE.IcosahedronGeometry(s[2], 3));
      const p = geo.attributes.position;
      for (let v = 0; v < p.count; v++) {
        const vx = p.getX(v);
        const vy = p.getY(v);
        const vz = p.getZ(v);
        const d =
          1 + 0.32 * fbm(n, vx * 1.55 + i * 7, vz * 1.55 + vy, 4, 2.15, 0.52);
        p.setXYZ(v, vx * d, vy * d * 0.66, vz * d);
      }
      geo.computeVertexNormals();
      const gy = WORLD.meadow ? WORLD.meadow.groundHeightAt(s[0], s[1]) : 0;
      const m = new THREE.Mesh(geo, mat);
      m.position.set(s[0], gy + s[2] * 0.24, s[1]);
      m.rotation.set(rnd() * 0.3, rnd() * TAU, rnd() * 0.3);
      m.castShadow = true;
      m.receiveShadow = true;
      scene.add(m);
    });
  }

  function buildMaple(seed: number, x: number, z: number, scale = 1, yOverride?: number) {
    const rnd = mulberry32(seed);
    const parts: THREE.BufferGeometry[] = [];
    const tips: THREE.Vector3[] = [];
    const M = new THREE.Matrix4();
    const Q = new THREE.Quaternion();
    const UP = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    const pos = new THREE.Vector3();

    function seg(from: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number) {
      dir.subVectors(to, from);
      const len = dir.length();
      dir.normalize();
      const geo = new THREE.CylinderGeometry(r1, r0, len, 7, 1, true);
      Q.setFromUnitVectors(UP, dir);
      pos.addVectors(from, to).multiplyScalar(0.5);
      M.compose(pos, Q, new THREE.Vector3(1, 1, 1));
      geo.applyMatrix4(M);
      parts.push(geo);
    }

    function branch(
      from: THREE.Vector3,
      dirV: THREE.Vector3,
      len: number,
      rad: number,
      depth: number
    ) {
      const to = from.clone().addScaledVector(dirV, len);
      to.y += len * 0.12;
      seg(from, to, rad, rad * 0.68);
      if (depth >= 4 || len < 0.34) {
        tips.push(to.clone());
        return;
      }
      const n = depth < 2 ? 3 : 2;
      for (let i = 0; i < n; i++) {
        const d = dirV.clone();
        d.x += (rnd() - 0.5) * 1.25;
        d.z += (rnd() - 0.5) * 1.25;
        d.y += 0.3 + rnd() * 0.5;
        d.normalize();
        branch(to, d, len * (0.62 + rnd() * 0.16), rad * 0.66, depth + 1);
      }
    }

    seg(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1.5, 0), 0.24, 0.17);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + rnd();
      branch(
        new THREE.Vector3(0, 1.5, 0),
        new THREE.Vector3(Math.cos(a) * 0.8, 0.8, Math.sin(a) * 0.8).normalize(),
        1.48,
        0.16,
        0
      );
    }

    if (!sharedBarkMat) {
      const barkT = lib("mapleBark", () => texBark(TIER === "mobile" ? 128 : 256));
      sharedBarkMat = surface(barkT, [1, 2], { color: 0x3b3842, roughness: 0.94, normal: 1.5 });
    }
    const trunk = new THREE.Mesh(mergeGeos(parts), sharedBarkMat);
    trunk.castShadow = true;

    if (!sharedLeafGeo) {
      sharedLeafGeo = trackGeo(new THREE.PlaneGeometry(0.4, 0.4));
    }
    if (!sharedLeafMat) {
      sharedLeafMat = trackMat(
        new THREE.MeshStandardMaterial({
          map: getSharedLeafTex(),
          color: 0xffffff,
          alphaTest: 0.42,
          side: THREE.DoubleSide,
          roughness: 0.68,
          metalness: 0.02,
          emissive: new THREE.Color(0x3a1020),
          emissiveIntensity: 0.34,
        })
      );
      sharedLeafMat.customProgramCacheKey = () => "maple-leaf-wind-v1";
      sharedLeafMat.onBeforeCompile = (sh) => {
        sh.uniforms.uT = WORLD.uT;
        sh.vertexShader =
          "uniform float uT;\n" +
          sh.vertexShader.replace(
            "#include <begin_vertex>",
            "#include <begin_vertex>\n" +
              "vec3 wp = (instanceMatrix * vec4(0.0,0.0,0.0,1.0)).xyz;\n" +
              "float ph = wp.x*1.4 + wp.z*1.1 + wp.y*0.6;\n" +
              "transformed.x += sin(uT*1.2 + ph)*0.075;\n" +
              "transformed.z += cos(uT*0.95 + ph*1.3)*0.055;\n"
          );
      };
    }
    const per = TIER === "mobile" ? 5 : TIER === "balanced" ? 8 : 11;
    const inst = new THREE.InstancedMesh(sharedLeafGeo, sharedLeafMat, tips.length * per);
    const m4 = new THREE.Matrix4();
    const e = new THREE.Euler();
    const q2 = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    const c = new THREE.Color();
    let k = 0;
    tips.forEach((t) => {
      for (let i = 0; i < per; i++) {
        const p = new THREE.Vector3(
          t.x + (rnd() - 0.5) * 1.12,
          t.y + (rnd() - 0.5) * 0.88,
          t.z + (rnd() - 0.5) * 1.12
        );
        e.set(rnd() * TAU, rnd() * TAU, rnd() * TAU);
        q2.setFromEuler(e);
        const s = 0.82 + rnd() * 0.92;
        sc.set(s, s, s);
        m4.compose(p, q2, sc);
        inst.setMatrixAt(k, m4);
        // Delicate rose-pink sakura blossom canopy framing far left & right edges
        const pick = rnd();
        if (pick < 0.62) {
          c.setRGB(0.84 + rnd() * 0.16, 0.34 + rnd() * 0.18, 0.48 + rnd() * 0.16);
        } else if (pick < 0.88) {
          c.setRGB(0.68 + rnd() * 0.18, 0.22 + rnd() * 0.14, 0.36 + rnd() * 0.14);
        } else {
          // Soft moonlit pale blush tips
          c.setRGB(0.94 + rnd() * 0.06, 0.56 + rnd() * 0.18, 0.68 + rnd() * 0.14);
        }
        inst.setColorAt(k, c);
        k++;
      }
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.frustumCulled = false;

    const g = new THREE.Group();
    g.add(trunk);
    g.add(inst);
    const gy =
      yOverride !== undefined
        ? yOverride
        : WORLD.meadow
          ? WORLD.meadow.groundHeightAt(x, z)
          : 0;
    g.position.set(x, gy - 0.08, z);
    g.scale.setScalar(scale);
    g.rotation.y = rnd() * TAU;
    scene.add(g);
    return g;
  }

  // Sculpted trimmed green Japanese karikomi bushes flanking the monumental staircase & podium corners
  function buildStairBushes() {
    const rnd = mulberry32(319);
    const n = noise2D(612);
    const bushGeo = trackGeo(new THREE.IcosahedronGeometry(1.0, TIER === "mobile" ? 2 : 3));
    const bp = bushGeo.attributes.position;
    for (let i = 0; i < bp.count; i++) {
      const vx = bp.getX(i);
      const vy = bp.getY(i);
      const vz = bp.getZ(i);
      const wobble = 0.88 + 0.2 * (fbm(n, vx * 2.2, vz * 2.2 + vy * 1.4, 3, 2.0, 0.5) * 0.5 + 0.5);
      // Flat underside & softly clipped dome profile
      const yFlat = vy < -0.15 ? vy * 0.45 : vy * 0.72;
      bp.setXYZ(i, vx * wobble, yFlat * wobble, vz * wobble);
    }
    bushGeo.computeVertexNormals();

    const bushT = lib("bushFoliage", () => texBushFoliage(256));
    const bushMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: tx(bushT.map, { wrap: THREE.RepeatWrapping, repeat: [2.4, 1.6], aniso: maxAniso }),
        normalMap: tx(bushT.normal, {
          wrap: THREE.RepeatWrapping,
          repeat: [2.4, 1.6],
          srgb: false,
          aniso: maxAniso,
        }),
        normalScale: new THREE.Vector2(1.45, 1.45),
        color: 0xffffff,
        roughness: 0.88,
        metalness: 0.02,
      })
    );

    const spots: { x: number; y: number; z: number; sx: number; sy: number; sz: number }[] = [];
    const stepAt = (z: number) => Math.max(0, (STAIR_Z0 - z) / STAIR_RUN - 0.5);
    const cheekX = (z: number) => (STAIR_W + (STEPS - stepAt(z)) * 0.052) / 2 + 0.46;

    // Stepped manicured green bush hedge rows hugging both outer cheeks of the staircase
    const rows = TIER === "mobile" ? 7 : 10;
    for (let i = 0; i < rows; i++) {
      const t = i / (rows - 1);
      const z = lerp(-10.2, -31.8, t);
      const sIdx = stepAt(z);
      const groundRise =
        t < 0.06
          ? WORLD.meadow
            ? WORLD.meadow.groundHeightAt(cheekX(z) + 1.5, z)
            : 0
          : (sIdx / STEPS) * PODIUM * 0.82;
      [-1, 1].forEach((side) => {
        const bx = side * (cheekX(z) + 1.35 + (rnd() - 0.5) * 0.25);
        const rad = 1.05 + rnd() * 0.42 + (t < 0.2 ? 0.35 : 0);
        spots.push({
          x: bx,
          y: groundRise + rad * 0.32,
          z: z + (rnd() - 0.5) * 0.35,
          sx: rad * (1.05 + rnd() * 0.28),
          sy: rad * (0.78 + rnd() * 0.24),
          sz: rad * (1.1 + rnd() * 0.3),
        });
      });
    }

    // Lush foreground anchor bushes right outside the staircase entrance & podium base
    [-1, 1].forEach((side) => {
      const zBase = -10.0;
      const gy = WORLD.meadow ? WORLD.meadow.groundHeightAt(side * 6.8, zBase) : 0;
      spots.push({ x: side * 6.6, y: gy + 0.48, z: zBase + 1.1, sx: 1.55, sy: 0.96, sz: 1.35 });
      spots.push({ x: side * 8.2, y: gy + 0.36, z: zBase - 0.3, sx: 1.25, sy: 0.82, sz: 1.18 });
      // Terrace corner trimmed mounds up beside the crimson temple wings
      spots.push({ x: side * 14.8, y: PODIUM + 0.52, z: -34.2, sx: 1.75, sy: 1.08, sz: 1.55 });
      spots.push({ x: side * 18.2, y: PODIUM + 0.44, z: -35.8, sx: 1.38, sy: 0.88, sz: 1.28 });
    });

    const inst = new THREE.InstancedMesh(bushGeo, bushMat, spots.length);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const sc = new THREE.Vector3();
    const c = new THREE.Color();
    spots.forEach((sp, i) => {
      p.set(sp.x, sp.y, sp.z);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * TAU);
      sc.set(sp.sx, sp.sy, sp.sz);
      m4.compose(p, q, sc);
      inst.setMatrixAt(i, m4);
      // Rich dark moonlit olive-emerald Japanese shrub foliage (never cartoon mint green)
      c.setRGB(0.28 + rnd() * 0.16, 0.36 + rnd() * 0.18, 0.24 + rnd() * 0.12);
      inst.setColorAt(i, c);
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.receiveShadow = true;
    scene.add(inst);
  }

  // Sparse fallen rose-pink & crimson blossom petals across the wet cobblestone path
  function buildFallenLeaves() {
    const N = TIER === "mobile" ? 68 : TIER === "balanced" ? 110 : 165;
    if (!sharedLeafGeo) {
      sharedLeafGeo = trackGeo(new THREE.PlaneGeometry(0.32, 0.32));
    }
    const leafTex = getSharedLeafTex();
    const fallenMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: leafTex,
        color: 0xffffff,
        alphaTest: 0.42,
        side: THREE.DoubleSide,
        roughness: 0.56,
        metalness: 0.04,
        emissive: new THREE.Color(0x280814),
        emissiveIntensity: 0.24,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    );

    const inst = new THREE.InstancedMesh(sharedLeafGeo, fallenMat, N);
    const rnd = mulberry32(909);
    const m4 = new THREE.Matrix4();
    const e = new THREE.Euler();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const sc = new THREE.Vector3();
    const c = new THREE.Color();

    for (let i = 0; i < N; i++) {
      let lx = 0;
      let lz = 0;
      let ly = 0;
      const onStairs = i > N * 0.88;

      if (onStairs) {
        const stepIdx = Math.floor(rnd() * 6);
        lz = STAIR_Z0 - (stepIdx + 0.5) * STAIR_RUN + (rnd() - 0.5) * 0.36;
        const w = STAIR_W + (STEPS - stepIdx) * 0.052;
        lx = (rnd() - 0.5) * (w - 0.4);
        ly = (stepIdx + 1) * (PODIUM / STEPS) + 0.042;
      } else {
        lz = lerp(-10.6, 12.8, rnd());
        const edgeBias = rnd() < 0.52 ? (rnd() < 0.5 ? -1 : 1) * (0.85 + rnd() * 1.35) : (rnd() - 0.5) * 2.4;
        lx = clamp(edgeBias, -2.28, 2.28);
        const gh = WORLD.meadow ? WORLD.meadow.groundHeightAt(lx, lz) : 0;
        ly = gh + 0.072 + rnd() * 0.012;
      }

      p.set(lx, ly, lz);
      e.set(-Math.PI / 2 + (rnd() - 0.5) * 0.22, rnd() * TAU, (rnd() - 0.5) * 0.16);
      q.setFromEuler(e);
      const sz = 0.42 + rnd() * 0.46;
      sc.set(sz, sz, sz);
      m4.compose(p, q, sc);
      inst.setMatrixAt(i, m4);

      const pick = rnd();
      if (pick < 0.65) {
        c.setRGB(0.84 + rnd() * 0.16, 0.32 + rnd() * 0.16, 0.46 + rnd() * 0.14);
      } else if (pick < 0.9) {
        c.setRGB(0.72 + rnd() * 0.18, 0.14 + rnd() * 0.1, 0.22 + rnd() * 0.1);
      } else {
        c.setRGB(0.95 + rnd() * 0.05, 0.56 + rnd() * 0.16, 0.66 + rnd() * 0.12);
      }
      inst.setColorAt(i, c);
    }

    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.receiveShadow = true;
    scene.add(inst);
  }

  function buildWordmark() {
    const SZ = TIER === "mobile" ? 140 : 240;
    const TRACK = 0.095;
    const PAD = Math.round(SZ * 0.1);
    const m = cvs(4, 4).getContext("2d")!;
    const fontStr = `600 ${SZ}px Onest, "Plus Jakarta Sans", sans-serif`;
    m.font = fontStr;
    m.textBaseline = "alphabetic";
    m.textAlign = "left";

    const word = "RUDRA EDITS";
    const gl: {
      ch: string;
      adv: number;
      asc: number;
      desc: number;
      l: number;
      r: number;
      pen: number;
    }[] = [];

    let pen = 0;
    let ascMax = 0;
    let descMax = 0;
    let xMin = 1e9;
    let xMax = -1e9;

    for (const ch of word) {
      const t = m.measureText(ch);
      if (ch === " ") {
        pen += t.width + TRACK * SZ * 0.7;
        continue;
      }
      const g = {
        ch,
        adv: t.width,
        asc: t.actualBoundingBoxAscent || SZ * 0.72,
        desc: t.actualBoundingBoxDescent || SZ * 0.12,
        l: t.actualBoundingBoxLeft || 0,
        r: t.actualBoundingBoxRight || t.width,
        pen,
      };
      gl.push(g);
      ascMax = Math.max(ascMax, g.asc);
      descMax = Math.max(descMax, g.desc);
      xMin = Math.min(xMin, pen - g.l);
      xMax = Math.max(xMax, pen + g.r);
      pen += t.width + TRACK * SZ;
    }

    const group = new THREE.Group();
    WORD.glyphs = [];
    gl.forEach((g) => {
      const cw = Math.ceil(g.l + g.r) + PAD * 2;
      const chh = Math.ceil(g.asc + g.desc) + PAD * 2;
      const c = cvs(cw, chh);
      const x = c.getContext("2d")!;
      x.font = fontStr;
      x.textBaseline = "alphabetic";
      x.textAlign = "left";
      const gy0 = PAD + g.asc - ascMax;
      const gy1 = PAD + g.asc + descMax * 0.4;
      const grad = x.createLinearGradient(0, gy0, 0, gy1);
      grad.addColorStop(0, "rgb(238,244,255)");
      grad.addColorStop(0.55, "rgb(206,218,238)");
      grad.addColorStop(1, "rgb(156,174,205)");
      x.fillStyle = grad;
      x.fillText(g.ch, PAD + g.l, PAD + g.asc);

      const mesh = new THREE.Mesh(
        trackGeo(new THREE.PlaneGeometry(cw, chh)),
        trackMat(
          new THREE.MeshBasicMaterial({
            map: tx(c, { aniso: 16 }),
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            fog: true,
            opacity: 1,
          })
        )
      ) as GlyphMesh;
      mesh.position.set(g.pen + (g.r - g.l) / 2, (g.asc - g.desc) / 2, 0);
      mesh.renderOrder = 12;
      mesh.frustumCulled = false;
      mesh.layers.set(2);
      mesh.userData = { baseY: mesh.position.y };
      group.add(mesh);
      WORD.glyphs.push(mesh);
    });

    group.position.z = WORD_Z;
    scene.add(group);
    WORD.group = group;
    WORD.ink = { xMin, xMax, cx: (xMin + xMax) / 2, w: Math.max(1, xMax - xMin), asc: ascMax };
  }

  function buildAtmosphere() {
    const hazeTex = tx(texGlow("rgba(155,185,235,0.48)", "rgba(95,130,198,0.16)"));
    WORLD.haze = [];
    const rnd = mulberry32(66);
    for (let i = 0; i < (TIER === "mobile" ? 4 : 6); i++) {
      const s = 14 + rnd() * 16;
      const h = new THREE.Mesh(
        trackGeo(new THREE.PlaneGeometry(s, s * 0.45)),
        trackMat(
          new THREE.MeshBasicMaterial({
            map: hazeTex,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            fog: false,
            opacity: 0.06 + rnd() * 0.06,
          })
        )
      );
      h.position.set((rnd() - 0.5) * 44, 1.4 + rnd() * 9, -40 + rnd() * 40);
      h.renderOrder = 4;
      h.userData = { sp: 0.05 + rnd() * 0.09, ph: rnd() * TAU, x0: h.position.x };
      scene.add(h);
      WORLD.haze.push(h);
    }

    // Soft silvery-blue mist drifting right around the pagoda eaves for cinematic depth
    [-10, 11].forEach((mx, idx) => {
      const eaveMist = new THREE.Mesh(
        trackGeo(new THREE.PlaneGeometry(34, 12)),
        trackMat(
          new THREE.MeshBasicMaterial({
            map: hazeTex,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            fog: false,
            opacity: 0.11 + idx * 0.03,
          })
        )
      );
      eaveMist.position.set(mx, PODIUM + 6.5 + idx * 3.8, TEMPLE_Z + 4.8);
      eaveMist.renderOrder = 3;
      eaveMist.userData = { sp: 0.03 + idx * 0.015, ph: idx * 2.1, x0: mx };
      scene.add(eaveMist);
      WORLD.haze.push(eaveMist);
    });

    // Moonlit silver & soft warm fireflies drifting across the wildflower meadow
    const N = TIER === "mobile" ? 75 : TIER === "balanced" ? 180 : 320;
    const pos = new Float32Array(N * 3);
    const seed = new Float32Array(N);
    const col = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = (rnd() - 0.5) * 32;
      pos[i * 3 + 1] = 0.4 + rnd() * 10;
      pos[i * 3 + 2] = -28 + rnd() * 40;
      seed[i] = rnd();
      if (rnd() < 0.62) {
        // Cool silver-blue moon dust
        col[i * 3] = 0.78;
        col[i * 3 + 1] = 0.88;
        col[i * 3 + 2] = 1.0;
      } else {
        // Warm golden firefly mote
        col[i * 3] = 1.0;
        col[i * 3 + 1] = 0.76;
        col[i * 3 + 2] = 0.44;
      }
    }
    const g = trackGeo(new THREE.BufferGeometry());
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
    g.setAttribute("aCol", new THREE.BufferAttribute(col, 3));
    const ff = new THREE.Points(
      g,
      trackMat(
        new THREE.ShaderMaterial({
          uniforms: {
            uT: WORLD.uT,
            uTex: { value: tx(texGlow("rgba(255,255,255,1)", "rgba(210,230,255,0.35)")) },
            uSize: { value: vpH() * 0.48 },
          },
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          vertexShader:
            "attribute float aSeed; attribute vec3 aCol; uniform float uT; uniform float uSize; varying float vA; varying vec3 vCol;\n" +
            "void main(){ vec3 p=position;\n" +
            " p.y = mod(p.y + uT*(0.10+aSeed*0.22), 11.0);\n" +
            " p.x += sin(uT*0.42 + aSeed*22.0)*0.9;\n" +
            " p.z += cos(uT*0.33 + aSeed*17.0)*0.75;\n" +
            " vec4 mv = modelViewMatrix * vec4(p,1.0);\n" +
            " vCol = aCol;\n" +
            " vA = (0.3+aSeed*0.7) * (0.6 + 0.4*sin(uT*2.2 + aSeed*30.0)) * smoothstep(11.0,6.5,p.y) * smoothstep(0.0,1.2,p.y);\n" +
            " gl_PointSize = uSize*(0.008+aSeed*0.015)/max(-mv.z,0.6);\n" +
            " gl_Position = projectionMatrix * mv; }",
          fragmentShader:
            "uniform sampler2D uTex; varying float vA; varying vec3 vCol;\n" +
            "void main(){ vec4 t=texture2D(uTex, gl_PointCoord);\n" +
            " gl_FragColor = vec4(t.rgb*vCol*1.25, t.a*vA*0.78); }",
        })
      )
    );
    ff.frustumCulled = false;
    ff.renderOrder = 5;
    scene.add(ff);
    WORLD.fireflies = ff;
  }

  function buildFallingPetals() {
    const N = isSoftwareGl || TIER === "mobile" ? 52 : TIER === "balanced" ? 120 : 200;
    const mat = trackMat(
      new THREE.MeshStandardMaterial({
        map: getSharedLeafTex(),
        alphaTest: 0.42,
        side: THREE.DoubleSide,
        color: 0xffffff,
        roughness: 0.68,
        metalness: 0.02,
        emissive: 0x26080f,
        emissiveIntensity: 0.35,
      })
    );
    const inst = new THREE.InstancedMesh(trackGeo(new THREE.PlaneGeometry(0.32, 0.32)), mat, N);
    inst.frustumCulled = false;
    inst.renderOrder = 5;
    inst.layers.set(1);
    const rnd = mulberry32(404);
    const c = new THREE.Color();
    const list: PetalItem[] = [];
    for (let i = 0; i < N; i++) {
      list.push({
        x: (rnd() - 0.5) * 2 * PETAL_R,
        z: (rnd() - 0.5) * 2 * PETAL_R,
        y: rnd() * 24,
        fall: 0.42 + rnd() * 0.78,
        sway: 0.48 + rnd() * 1.4,
        swayPh: rnd() * TAU,
        swayAmp: 0.35 + rnd() * 0.95,
        spin: (rnd() - 0.5) * 2.4,
        roll: rnd() * TAU,
        rollSp: 0.5 + rnd() * 1.9,
        tilt: rnd() * TAU,
        s: 0.5 + rnd() * 0.85,
      });
      if (rnd() < 0.72) {
        c.setRGB(0.92 + rnd() * 0.08, 0.42 + rnd() * 0.18, 0.56 + rnd() * 0.16);
      } else {
        c.setRGB(0.96 + rnd() * 0.04, 0.84 + rnd() * 0.12, 0.90 + rnd() * 0.08);
      }
      inst.setColorAt(i, c);
    }
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    scene.add(inst);
    WORLD.petals = { mesh: inst, list };
  }

  const PET_M = new THREE.Matrix4();
  const PET_Q = new THREE.Quaternion();
  const PET_E = new THREE.Euler();
  const PET_P = new THREE.Vector3();
  const PET_S = new THREE.Vector3();
  const PET_F = new THREE.Vector3();

  function updatePetals(dt: number) {
    const LV = WORLD.petals;
    if (!LV) return;
    const cy = camera.position.y;
    const L = LV.list;
    camera.getWorldDirection(PET_F);
    PET_F.y = 0;
    if (PET_F.lengthSq() < 1e-6) PET_F.set(0, 0, -1);
    else PET_F.normalize();
    const fx = camera.position.x + PET_F.x * PETAL_AHEAD;
    const fz = camera.position.z + PET_F.z * PETAL_AHEAD;
    const seed = !LV.seeded;
    LV.seeded = true;

    for (let i = 0; i < L.length; i++) {
      const l = L[i];
      l.y -= l.fall * dt;
      l.roll += l.rollSp * dt;
      l.tilt += l.spin * dt;
      if (seed || l.y < cy - 8) {
        l.y = seed ? cy - 8 + Math.random() * 24 : cy + 16;
        const a = Math.random() * TAU;
        const r = Math.sqrt(Math.random()) * PETAL_SPREAD;
        l.x = fx + Math.cos(a) * r;
        l.z = fz + Math.sin(a) * r;
      }
      const cx = camera.position.x;
      const cz = camera.position.z;
      if (l.x - cx > PETAL_R) l.x -= 2 * PETAL_R;
      else if (l.x - cx < -PETAL_R) l.x += 2 * PETAL_R;
      if (l.z - cz > PETAL_R) l.z -= 2 * PETAL_R;
      else if (l.z - cz < -PETAL_R) l.z += 2 * PETAL_R;

      const sw = Math.sin(clock * l.sway + l.swayPh);
      PET_P.set(
        l.x + sw * l.swayAmp,
        l.y,
        l.z + Math.cos(clock * l.sway * 0.7 + l.swayPh) * l.swayAmp * 0.6
      );
      PET_E.set(l.roll, l.tilt, sw * 0.55);
      PET_Q.setFromEuler(PET_E);
      PET_S.setScalar(l.s);
      PET_M.compose(PET_P, PET_Q, PET_S);
      LV.mesh.setMatrixAt(i, PET_M);
    }
    LV.mesh.instanceMatrix.needsUpdate = true;
  }

  function buildWisps() {
    if (COARSE) return;
    const N = TIER === "balanced" ? 110 : 180;
    const g = trackGeo(new THREE.BufferGeometry());
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    g.setAttribute("aA", new THREE.BufferAttribute(new Float32Array(N), 1));
    g.setAttribute("aS", new THREE.BufferAttribute(new Float32Array(N), 1));
    const pts = new THREE.Points(
      g,
      trackMat(
        new THREE.ShaderMaterial({
          uniforms: { uTex: { value: tx(texWisp()) }, uPx: { value: vpH() } },
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          depthTest: false,
          fog: false,
          vertexShader:
            "attribute float aA; attribute float aS;\n" +
            "uniform float uPx; varying float vA;\n" +
            "void main(){ vA = aA;\n" +
            " vec4 mv = modelViewMatrix * vec4(position,1.0);\n" +
            " gl_PointSize = uPx * aS / max(-mv.z, 0.4);\n" +
            " gl_Position = projectionMatrix * mv; }",
          fragmentShader:
            "uniform sampler2D uTex; varying float vA;\n" +
            "void main(){ if (vA <= 0.0) discard;\n" +
            " vec4 t = texture2D(uTex, gl_PointCoord);\n" +
            " gl_FragColor = vec4(t.rgb * vec3(0.84, 0.9, 1.0), t.a * vA); }",
        })
      )
    );
    pts.frustumCulled = false;
    pts.renderOrder = 9;
    pts.layers.set(1);
    camera.add(pts);
    WISP.mesh = pts;
    WISP.list = [];
    for (let i = 0; i < N; i++) {
      WISP.list.push({ life: 0, max: 1, vx: 0, vy: 0, sz: 0, ph: 0 });
    }
  }

  function wispPoint(nx: number, ny: number): [number, number] {
    const hh = Math.tan((camera.fov * Math.PI) / 360) * WISP_D;
    return [nx * hh * camera.aspect, ny * hh];
  }

  function updateWisps(dt: number) {
    if (!WISP.mesh) return;
    const g = WISP.mesh.geometry;
    const P = g.attributes.position.array as Float32Array;
    const A = g.attributes.aA.array as Float32Array;
    const S = g.attributes.aS.array as Float32Array;
    const L = WISP.list;
    const N = L.length;

    const pt = wispPoint(RIG.tmx, RIG.tmy);
    if (!WISP.seen) {
      WISP.ex = WISP.lx = pt[0];
      WISP.ey = WISP.ly = pt[1];
      WISP.seen = true;
    }
    WISP.ex = damp(WISP.ex, pt[0], 16, dt);
    WISP.ey = damp(WISP.ey, pt[1], 16, dt);

    const dx = WISP.ex - WISP.lx;
    const dy = WISP.ey - WISP.ly;
    const moved = Math.hypot(dx, dy);
    const ang = moved > 1e-5 ? Math.atan2(dy, dx) : 0;

    const spawn = (x: number, y: number, a: number, weak: number) => {
      const i = WISP.i;
      WISP.i = (i + 1) % N;
      const w = L[i];
      const k = i * 3;
      const j = 0.032;
      P[k] = x + (Math.random() - 0.5) * j;
      P[k + 1] = y + (Math.random() - 0.5) * j;
      P[k + 2] = -WISP_D + (Math.random() - 0.5) * 0.14;
      const sp = 0.05 + Math.random() * 0.12;
      const th = a + Math.PI + (Math.random() - 0.5) * 1.4;
      w.vx = Math.cos(th) * sp;
      w.vy = Math.sin(th) * sp + 0.02 + Math.random() * 0.04;
      w.max = (0.45 + Math.random() * 0.85) * weak;
      w.life = w.max;
      w.sz = (0.04 + Math.random() * 0.075) * (0.65 + 0.35 * weak);
      w.ph = Math.random() * TAU;
    };

    const STEP = 0.022;
    WISP.acc += moved;
    if (WISP.acc >= STEP) {
      const n = Math.min(8, Math.floor(WISP.acc / STEP));
      for (let m = 0; m < n; m++) {
        const u = (m + 1) / n;
        spawn(WISP.lx + dx * u, WISP.ly + dy * u, ang, 1);
      }
      WISP.acc -= n * STEP;
    } else if (moved < 0.002) {
      WISP.idle += dt;
      if (WISP.idle > 0.11) {
        WISP.idle = 0;
        spawn(WISP.ex, WISP.ey, Math.random() * TAU, 0.55);
      }
    }
    WISP.lx = WISP.ex;
    WISP.ly = WISP.ey;

    for (let i = 0; i < N; i++) {
      const w = L[i];
      if (w.life <= 0) {
        A[i] = 0;
        continue;
      }
      w.life -= dt;
      if (w.life <= 0) {
        A[i] = 0;
        continue;
      }
      const t = 1 - w.life / w.max;
      const k = i * 3;
      const sw = clock * 2.2 + w.ph;
      P[k] += (w.vx + Math.sin(sw) * 0.04) * dt;
      P[k + 1] += (w.vy + Math.cos(sw * 0.8) * 0.03) * dt;
      w.vx *= Math.exp(-1.5 * dt);
      w.vy *= Math.exp(-1.2 * dt);
      A[i] = smooth(0, 0.14, t) * Math.pow(1 - t, 1.55) * 0.5;
      S[i] = w.sz * (1 - t * 0.55);
    }
    g.attributes.position.needsUpdate = true;
    g.attributes.aA.needsUpdate = true;
    g.attributes.aS.needsUpdate = true;
  }

  function initPost() {
    POST.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    POST.up = trackMat(
      new THREE.ShaderMaterial({
        uniforms: { tS: { value: null }, uAmt: { value: 1 } },
        vertexShader: QUAD_VS,
        fragmentShader:
          "uniform sampler2D tS; uniform float uAmt; varying vec2 vUv;\nvoid main(){ gl_FragColor = vec4(texture2D(tS,vUv).rgb*uAmt, 1.0); }",
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      })
    );
    const quad = new THREE.Mesh<THREE.PlaneGeometry, THREE.Material>(
      trackGeo(new THREE.PlaneGeometry(2, 2)),
      POST.up
    );
    quad.frustumCulled = false;
    POST.quad = quad;
    POST.qScene = new THREE.Scene();
    POST.qScene.add(quad);
    if (!WANT_POST) return;
    const w = renderer.domElement.width;
    const h = renderer.domElement.height;
    const O: THREE.RenderTargetOptions = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      type: THREE.HalfFloatType,
      depthBuffer: false,
      stencilBuffer: false,
    };
    POST.scene = new THREE.WebGLRenderTarget(w, h, {
      ...O,
      depthBuffer: true,
      samples: TIER === "high" && (renderer.capabilities.maxSamples || 0) >= 2 ? 2 : 0,
    });
    let lw = Math.max(2, w >> 1);
    let lh = Math.max(2, h >> 1);
    for (let i = 0; i < 4; i++) {
      POST.levels.push({
        a: new THREE.WebGLRenderTarget(lw, lh, O),
        b: new THREE.WebGLRenderTarget(lw, lh, O),
        w: lw,
        h: lh,
      });
      lw = Math.max(2, lw >> 1);
      lh = Math.max(2, lh >> 1);
    }
    POST.bright = trackMat(
      new THREE.ShaderMaterial({
        uniforms: { tS: { value: null }, uThr: { value: 0.78 }, uKnee: { value: 0.45 } },
        vertexShader: QUAD_VS,
        fragmentShader:
          "uniform sampler2D tS; uniform float uThr; uniform float uKnee; varying vec2 vUv;\n" +
          "void main(){ vec3 c = texture2D(tS, vUv).rgb;\n" +
          " float l = dot(c, vec3(0.2126,0.7152,0.0722));\n" +
          " float k = smoothstep(uThr, uThr+uKnee, l);\n" +
          " gl_FragColor = vec4(c*k, 1.0); }",
      })
    );
    POST.blur = trackMat(
      new THREE.ShaderMaterial({
        uniforms: { tS: { value: null }, uDir: { value: new THREE.Vector2(1, 0) } },
        vertexShader: QUAD_VS,
        fragmentShader:
          "uniform sampler2D tS; uniform vec2 uDir; varying vec2 vUv;\n" +
          "void main(){ vec3 c = texture2D(tS, vUv).rgb * 0.2270270270;\n" +
          " c += texture2D(tS, vUv + uDir*1.3846153846).rgb * 0.3162162162;\n" +
          " c += texture2D(tS, vUv - uDir*1.3846153846).rgb * 0.3162162162;\n" +
          " c += texture2D(tS, vUv + uDir*3.2307692308).rgb * 0.0702702703;\n" +
          " c += texture2D(tS, vUv - uDir*3.2307692308).rgb * 0.0702702703;\n" +
          " gl_FragColor = vec4(c, 1.0); }",
      })
    );
    POST.comp = trackMat(
      new THREE.ShaderMaterial({
        uniforms: {
          tS: { value: null },
          tB: { value: null },
          uRes: { value: new THREE.Vector2(w, h) },
          uT: { value: 0 },
          uBloom: { value: 0.38 },
          uGrain: { value: 0.005 },
          uVig: { value: 0.78 },
          uExp: { value: 1.06 },
          uFade: { value: 1 },
          uSat: { value: 1.14 },
        },
        vertexShader: QUAD_VS,
        fragmentShader:
          "uniform sampler2D tS; uniform sampler2D tB; uniform vec2 uRes;\n" +
          "uniform float uT, uBloom, uGrain, uVig, uExp, uFade, uSat;\n" +
          "varying vec2 vUv;\n" +
          "vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14), 0.0, 1.0); }\n" +
          "void main(){\n" +
          " vec2 d = vUv - 0.5;\n" +
          " vec3 c = texture2D(tS, vUv).rgb + texture2D(tB, vUv).rgb * uBloom;\n" +
          " c *= uExp;\n" +
          " c = aces(c);\n" +
          " // Gentle S-curve contrast for crisp midnight-indigo depth\n" +
          " c = mix(c, c * c * (3.0 - 2.0 * c), 0.16);\n" +
          " float l = dot(c, vec3(0.2126,0.7152,0.0722));\n" +
          " c = mix(vec3(l), c, uSat);\n" +
          " // Cool midnight-indigo shadow split-tone + warm golden lantern highlight nudge\n" +
          " c = mix(c, c*vec3(0.84,0.93,1.14), smoothstep(0.52,0.0,l)*0.48);\n" +
          " c = mix(c, c*vec3(1.06,1.02,0.94), smoothstep(0.58,0.98,l)*0.22);\n" +
          " float v = smoothstep(1.28, 0.30, length(d*vec2(1.0,0.94))*1.38);\n" +
          " c *= mix(1.0, v, uVig);\n" +
          " float g = fract(sin(dot(vUv*uRes + uT*137.0, vec2(12.9898,78.233)))*43758.5453);\n" +
          " c += (g-0.5)*uGrain;\n" +
          " c *= uFade;\n" +
          " gl_FragColor = vec4(pow(max(c,1e-4), vec3(1.0/2.2)), 1.0);\n" +
          "}",
      })
    );
  }

  function pass(mat: THREE.Material, target: THREE.WebGLRenderTarget | null, additive = false) {
    if (!POST.quad || !POST.qScene || !POST.cam) return;
    POST.quad.material = mat;
    renderer.setRenderTarget(target);
    if (!additive) renderer.clear(true, false, false);
    renderer.render(POST.qScene, POST.cam);
  }

  function renderPost() {
    if (!POST.scene || !POST.bright || !POST.blur || !POST.up || !POST.comp) return;
    const L = POST.levels;
    POST.bright.uniforms.tS.value = POST.scene.texture;
    pass(POST.bright, L[0].a);
    for (let i = 0; i < L.length; i++) {
      if (i > 0) {
        POST.up.blending = THREE.NoBlending;
        POST.up.uniforms.uAmt.value = 1;
        POST.up.uniforms.tS.value = L[i - 1].a.texture;
        pass(POST.up, L[i].a);
      }
      POST.blur.uniforms.tS.value = L[i].a.texture;
      POST.blur.uniforms.uDir.value.set(1 / L[i].w, 0);
      pass(POST.blur, L[i].b);
      POST.blur.uniforms.tS.value = L[i].b.texture;
      POST.blur.uniforms.uDir.value.set(0, 1 / L[i].h);
      pass(POST.blur, L[i].a);
    }
    POST.up.blending = THREE.AdditiveBlending;
    POST.up.uniforms.uAmt.value = 0.5;
    for (let i = L.length - 1; i > 0; i--) {
      POST.up.uniforms.tS.value = L[i].a.texture;
      pass(POST.up, L[i - 1].a, true);
    }
    POST.comp.uniforms.tS.value = POST.scene.texture;
    POST.comp.uniforms.tB.value = L[0].a.texture;
    pass(POST.comp, null);
  }

  function buildRig() {
    curveP = new THREE.CatmullRomCurve3(
      CAM.map((c) => new THREE.Vector3(c.p[0], c.p[1], c.p[2])),
      false,
      "catmullrom",
      0.42
    );
    curveT = new THREE.CatmullRomCurve3(
      CAM.map((c) => new THREE.Vector3(c.t[0], c.t[1], c.t[2])),
      false,
      "catmullrom",
      0.42
    );
    tmpCam = new THREE.PerspectiveCamera(CAM[0].fov, vpW() / vpH(), 0.5, 240);
    camera.layers.enable(1);
    camera.layers.enable(2);
  }

  const _p = new THREE.Vector3();
  const _t = new THREE.Vector3();
  const _d = new THREE.Vector3();

  function aspectFix() {
    return clamp((1.62 - vpW() / vpH()) / 1.05, 0, 1);
  }

  function placeMoon() {
    if (!WORLD.sky) return;
    const x = MOON_BASE.x * (1 - 0.14 * aspectFix());
    WORLD.sky.setMoonPosition(x, MOON_BASE.y, MOON_BASE.z);
  }

  function fitAspect(p: THREE.Vector3, t: THREE.Vector3, fov: number) {
    const nf = aspectFix();
    if (nf <= 0) return fov;
    _d.subVectors(p, t).normalize();
    p.addScaledVector(_d, nf * 8.0);
    p.y += nf * 1.1;
    return fov * (1 + nf * 0.36);
  }

  function applyCamera() {
    const N = CAM.length - 1;
    const u = clamp(RIG.smooth / N, 0, 1);
    curveP.getPoint(u, _p);
    curveT.getPoint(u, _t);
    const i = clamp(Math.floor(RIG.smooth), 0, N - 1);
    const f = clamp(RIG.smooth - i, 0, 1);
    let fov = lerp(CAM[i].fov, CAM[i + 1].fov, f);

    fov = fitAspect(_p, _t, fov);

    const io = 1 - RIG.intro;
    _p.z += io * 5.4;
    _p.y += io * 0.6;
    fov += io * 7;

    const par = 1 - smooth(0, 1.6, RIG.smooth) * 0.55;
    _p.x += RIG.mx * 0.68 * par;
    _p.y += RIG.my * 0.34 * par;
    _t.x -= RIG.mx * 0.22 * par;
    _t.y -= RIG.my * 0.14 * par;

    camera.position.copy(_p);
    camera.lookAt(_t);
    if (Math.abs(camera.fov - fov) > 1e-4) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  function measureAnchors() {
    maxScroll = Math.max(1, document.documentElement.scrollHeight - vpH());
    if (!sectionEls.length) {
      anchors = [0];
      return;
    }
    anchors = sectionEls.map((el, i) => {
      if (i === 0) return 0;
      if (i === sectionEls.length - 1) return maxScroll;
      return clamp(el.offsetTop + el.offsetHeight * 0.5 - vpH() * 0.5, 0, maxScroll);
    });
    for (let i = 1; i < anchors.length; i++) {
      anchors[i] = Math.max(anchors[i], anchors[i - 1] + 1);
    }
  }

  function progressFor(y: number) {
    if (!anchors.length || y <= anchors[0]) return 0;
    for (let i = 0; i < anchors.length - 1; i++) {
      if (y <= anchors[i + 1]) {
        return i + (y - anchors[i]) / Math.max(1, anchors[i + 1] - anchors[i]);
      }
    }
    return anchors.length - 1;
  }

  function layoutWord() {
    if (!WORD.group || !WORD.ink) return;
    const c = CAM[0];
    const hp = new THREE.Vector3(c.p[0], c.p[1], c.p[2]);
    const ht = new THREE.Vector3(c.t[0], c.t[1], c.t[2]);
    tmpCam.fov = fitAspect(hp, ht, c.fov);
    tmpCam.aspect = vpW() / vpH();
    tmpCam.position.copy(hp);
    tmpCam.lookAt(ht);
    tmpCam.updateProjectionMatrix();
    tmpCam.updateMatrixWorld(true);

    const hit = (nx: number, ny: number) => {
      const v = new THREE.Vector3(nx, ny, 0.5)
        .unproject(tmpCam)
        .sub(tmpCam.position)
        .normalize();
      return tmpCam.position.clone().addScaledVector(v, (WORD_Z - tmpCam.position.z) / v.z);
    };
    const L = hit(-1, 0);
    const R = hit(1, 0);
    const narrow = vpW() / vpH() < 1.05;
    const fill = narrow ? 0.94 : 0.95;
    const s = ((R.x - L.x) * fill) / WORD.ink.w;
    const base = hit(0, narrow ? -0.14 : -0.54);
    WORD.group.scale.setScalar(s);
    WORD.group.position.set(-WORD.ink.cx * s, base.y, WORD_Z);
    WORD.rise = WORD.ink.asc * s * 1.25;
  }

  function resize() {
    if (destroyed || !renderer || !camera) return;
    const w = vpW();
    const h = vpH();
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP) * PERF.scale;
    const targetPw = Math.max(1, Math.round(w * dpr));
    const targetPh = Math.max(1, Math.round(h * dpr));
    document.documentElement.style.setProperty("--vw", `${w}px`);
    if (renderer.domElement.width !== targetPw || renderer.domElement.height !== targetPh) {
      renderer.setPixelRatio(dpr);
      renderer.setSize(w, h, true);
      const pw = renderer.domElement.width;
      const ph = renderer.domElement.height;
      if (WANT_POST && POST.scene && POST.comp) {
        POST.scene.setSize(pw, ph);
        POST.comp.uniforms.uRes.value.set(pw, ph);
        let lw = Math.max(2, pw >> 1);
        let lh = Math.max(2, ph >> 1);
        POST.levels.forEach((L) => {
          L.a.setSize(lw, lh);
          L.b.setSize(lw, lh);
          L.w = lw;
          L.h = lh;
          lw = Math.max(2, lw >> 1);
          lh = Math.max(2, lh >> 1);
        });
      }
      if (WORLD.fireflies) {
        (WORLD.fireflies.material as THREE.ShaderMaterial).uniforms.uSize.value =
          h * renderer.getPixelRatio() * 0.48;
      }
      if (WISP.mesh) {
        WISP.mesh.material.uniforms.uPx.value = h * renderer.getPixelRatio();
      }
    }
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (WANT_SHADOW && WORLD.key) WORLD.key.shadow.needsUpdate = true;
    placeMoon();
    layoutWord();
    measureAnchors();
  }

  function updateWorld(dt: number) {
    WORLD.uT.value = clock;
    RIG.focusAmt = damp(RIG.focusAmt, RIG.focus >= 0 ? 1 : 0, 5, dt);
    const pulse = Math.sin(clock * 0.95) * 0.5 + 0.5;
    const f = RIG.focusAmt;

    WORLD.sky?.update(clock, camera, f);

    const inSanctuaryView = RIG.smooth < 4.35;
    if (inSanctuaryView) {
      if (WORLD.hallHalo) {
        WORLD.hallHalo.material.opacity = 0.3 + f * 0.14 + Math.sin(clock * 0.5) * 0.025;
      }
      if (WORLD.hallLight) {
        WORLD.hallLight.intensity = 4.0 * (1 + f * 0.28) * (1 + Math.sin(clock * 0.43) * 0.04);
      }
      WORLD.lanternLights.forEach((l, i) => {
        l.intensity =
          2.8 *
          (1 + f * 0.45) *
          (0.94 + 0.07 * Math.sin(clock * (1.2 + i * 0.25) + i * 2.1) + 0.04 * pulse);
      });
      WORLD.lanternGlows.forEach((g) => {
        g.quaternion.copy(camera.quaternion);
      });
      WORLD.haze.forEach((h) => {
        const u = h.userData as { sp: number; ph: number; x0: number };
        h.position.x = u.x0 + Math.sin(clock * u.sp + u.ph) * 6.0;
        h.quaternion.copy(camera.quaternion);
      });
      updatePetals(dt);
    }

    if (WORD.group && WORD.ink) {
      const near = smooth(0.02, 0.92, RIG.smooth);
      WORD.glyphs.forEach((g, i) => {
        const st = clamp((WORD.reveal - i * 0.04) / 0.62, 0, 1);
        const e = easeOut(st);
        g.position.y = g.userData.baseY - (1 - e) * (WORD.ink!.asc * 1.15);
        g.material.opacity = e * (1 - near * 0.96);
        g.visible = g.material.opacity > 0.004;
      });
    }

    if (!COARSE && WISP.mesh && RIG.smooth < 3.6) {
      updateWisps(dt);
    }
  }

  function renderScene() {
    renderer.setRenderTarget(WANT_POST && POST.scene ? POST.scene : null);
    renderer.clear(true, true, false);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    if (WANT_POST && POST.comp && POST.scene) {
      POST.comp.uniforms.uT.value = clock;
      POST.comp.uniforms.uFade.value = fadeIn;
      renderPost();
    }
  }

  function afterDraw(cb: FrameRequestCallback) {
    if (!isSoftwareGl) {
      rafId = requestAnimationFrame(cb);
      return;
    }
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const sync =
      typeof gl.fenceSync === "function"
        ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
        : null;
    gl.flush();
    const poll = () => {
      if (!running || destroyed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        timerId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        timerId = window.setTimeout(() => {
          if (running && !destroyed) rafId = requestAnimationFrame(cb);
        }, 80);
      }
    };
    timerId = window.setTimeout(poll, 5);
  }

  function frame(now: number) {
    if (!running || destroyed) return;
    const rawMs = tPrev ? now - tPrev : 16.67;
    const dt = Math.min(rawMs / 1000, 0.05);
    tPrev = now;
    clock += dt;
    fadeIn = INTRO.t0 ? sat((now - INTRO.t0) / 700) : 1;

    if (!PERF.locked && !isSoftwareGl && fadeIn >= 1) {
      if (PERF.warmup > 0) {
        PERF.warmup--;
      } else {
        PERF.acc += Math.min(rawMs, 80);
        PERF.n++;
        if (PERF.n >= 30) {
          const avgMs = PERF.acc / PERF.n;
          PERF.acc = 0;
          PERF.n = 0;
          if (avgMs > 42.0) {
            if (WANT_POST) {
              WANT_POST = false;
              renderer.outputColorSpace = THREE.SRGBColorSpace;
              renderer.toneMapping = THREE.ACESFilmicToneMapping;
            } else if (TIER !== "mobile" && PERF.scale > 0.86) {
              PERF.scale = 0.85;
              PERF.locked = true;
              resize();
            } else {
              PERF.locked = true;
            }
          }
        }
      }
    }

    const y = window.scrollY;
    RIG.prog = progressFor(y);
    RIG.smooth = REDUCE ? RIG.prog : damp(RIG.smooth, RIG.prog, 5.2, dt);
    RIG.mx = damp(RIG.mx, RIG.tmx, 2.6, dt);
    RIG.my = damp(RIG.my, RIG.tmy, 2.6, dt);
    if (INTRO.t0) {
      const el = (now - INTRO.t0) / 1000;
      RIG.intro = sat(el / 2.2);
      WORD.reveal = Math.min(1.4, el / 1.35);
    }

    const curSec = Math.round(RIG.prog);
    if (curSec !== activeSec) {
      activeSec = curSec;
      callbacks.onSectionChange?.(curSec);
    }
    const scrollFrac = clamp(y / Math.max(1, maxScroll), 0, 1);
    if (Math.abs(scrollFrac - lastScrollFrac) > 0.008) {
      lastScrollFrac = scrollFrac;
      callbacks.onScrollFractionChange?.(scrollFrac);
    }

    try {
      applyCamera();
      updateWorld(dt);
      renderScene();
    } catch (err) {
      running = false;
      callbacks.onFallback?.(err instanceof Error ? err.message : "WebGL render failed");
      return;
    }
    afterDraw(frame);
  }

  const onMove = (e: PointerEvent) => {
    if (!engineActive) return;
    RIG.tmx = (e.clientX / Math.max(1, vpW())) * 2 - 1;
    RIG.tmy = -((e.clientY / Math.max(1, vpH())) * 2 - 1);
  };
  const onResize = () => {
    if (!engineActive) return;
    resize();
  };
  const onVisibility = () => {
    if (document.hidden || !engineActive) {
      running = false;
      cancelAnimationFrame(rafId);
      if (stepIdx >= JOBS.length) clearTimeout(timerId);
    } else if (!running && !destroyed && engineActive && stepIdx >= JOBS.length) {
      running = true;
      tPrev = performance.now();
      afterDraw(frame);
    }
  };
  let contextLostTid = 0;
  const onContextLost = (e: Event) => {
    e.preventDefault();
    running = false;
    cancelAnimationFrame(rafId);
    if (stepIdx >= JOBS.length) clearTimeout(timerId);
    clearTimeout(contextLostTid);
    contextLostTid = window.setTimeout(() => {
      if (!destroyed && !running && engineActive && !document.hidden) {
        callbacks.onFallback?.("WebGL context lost");
      }
    }, 1500);
  };
  const onContextRestored = () => {
    clearTimeout(contextLostTid);
    if (destroyed || !engineActive) return;
    resize();
    running = true;
    tPrev = performance.now();
    afterDraw(frame);
  };

  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", onContextRestored);

  const JOBS: [string, () => void | Promise<unknown>][] = [
    [
      "Reading type",
      () => {
        if (!document.fonts || document.fonts.status === "loaded") return undefined;
        return Promise.race([
          document.fonts.load(`600 ${TIER === "mobile" ? 140 : 240}px "Onest"`).catch(() => {}),
          new Promise<void>((resolve) => window.setTimeout(resolve, 120)),
        ]);
      },
    ],
    [
      "Initializing PBR studio",
      () => {
        initGL();
        buildRig();
        buildLights();
      },
    ],
    [
      "Sculpting sky and moon",
      () => {
        WORLD.sky = buildSanctuarySky({
          scene,
          moonPos: new THREE.Vector3(MOON_BASE.x, MOON_BASE.y, MOON_BASE.z),
          moonRadius: MOON_BASE.r,
          cloudOctaves: TIER === "mobile" ? 3 : 5,
          starCount: TIER === "mobile" ? 520 : TIER === "balanced" ? 1050 : 1600,
          lunarSize: TIER === "mobile" ? 512 : 1024,
          mobile: TIER === "mobile",
          maxAniso,
          trackGeo,
          trackMat,
          makeTex: tx,
        });
      },
    ],
    [
      "Growing meadow and flowers",
      () => {
        WORLD.meadow = buildSanctuaryMeadow({
          scene,
          tier: TIER,
          maxAniso,
          uT: WORLD.uT,
          trackGeo,
          trackMat,
          makeTex: tx,
        });
      },
    ],
    ["Paving courtyard and podium", () => buildCourtyardAndPodium()],
    ["Raising the sanctuary hall", () => buildTemple()],
    ["Setting the vermilion gate", () => buildTorii()],
    [
      "Placing boulders and lanterns",
      () => {
        buildRocks();
        buildLantern(6.8, -6.2, 1.12);
        buildLantern(-7.2, -4.8, 1.04);
        const stepAt = (z: number) => Math.max(0, (STAIR_Z0 - z) / STAIR_RUN - 0.5);
        const cheekTop = (z: number) => (stepAt(z) + 1) * (PODIUM / STEPS) + 0.45;
        const cheekX = (z: number) => (STAIR_W + (STEPS - stepAt(z)) * 0.052) / 2 + 0.46;
        [-14.4, -23.5].forEach((z, i) => {
          const sc = i ? 0.95 : 0.9;
          buildLantern(cheekX(z), z, sc, cheekTop(z));
          buildLantern(-cheekX(z), z, sc, cheekTop(z));
        });
      },
    ],
    [
      "Branching scarlet maple canopy",
      () => {
        // Dark-bark pink blossom trees framing far left & right edges just like the reference picture
        buildMaple(81, -19.2, -37.2, 1.28, PODIUM);
        buildMaple(82, 19.2, -37.2, 1.28, PODIUM);
        buildMaple(71, 14.4, -12.6, 1.06);
        buildMaple(72, -14.2, -11.4, 1.02);
        if (TIER !== "mobile") {
          buildMaple(73, 12.2, -21.5, 0.9);
          buildMaple(74, -15.8, -19.5, 0.98);
        }
      },
    ],
    [
      "Planting shrubs and fallen leaves",
      () => {
        buildStairBushes();
        buildFallenLeaves();
      },
    ],
    ["Cutting hero wordmark", () => buildWordmark()],
    [
      "Raising twilight mist",
      () => {
        buildAtmosphere();
        buildFallingPetals();
        buildWisps();
      },
    ],
    [
      "Compiling shaders",
      () => {
        initPost();
        placeMoon();
        layoutWord();
        measureAnchors();
        if (WANT_SHADOW && WORLD.key) {
          WORLD.key.shadow.autoUpdate = false;
          WORLD.key.shadow.needsUpdate = true;
        }
        if (!isSoftwareGl && TIER === "high") {
          try {
            renderer.compile(scene, camera);
          } catch {
            // ignore pre-warm failures on exotic GPUs
          }
        }
      },
    ],
  ];

  let stepIdx = 0;
  const runNextJob = () => {
    if (destroyed) return;
    const job = JOBS[stepIdx];
    const finish = () => {
      if (destroyed) return;
      stepIdx++;
      callbacks.onProgress?.(Math.round((stepIdx / JOBS.length) * 100));
      if (stepIdx < JOBS.length) {
        timerId = window.setTimeout(runNextJob, 4);
      } else {
        window.addEventListener("pointermove", onMove, { passive: true });
        window.addEventListener("resize", onResize, { passive: true });
        document.addEventListener("visibilitychange", onVisibility);
        resize();
        INTRO.t0 = REDUCE ? performance.now() - 4000 : performance.now();
        callbacks.onReady?.();
        if (engineActive && !document.hidden) {
          running = true;
          tPrev = performance.now();
          afterDraw(frame);
        }
      }
    };

    try {
      const res = job[1]();
      if (res && typeof (res as Promise<unknown>).then === "function") {
        (res as Promise<unknown>).then(finish, finish);
      } else {
        finish();
      }
    } catch (err) {
      if (stepIdx <= 1) {
        callbacks.onFallback?.(err instanceof Error ? err.message : "WebGL unavailable");
        return;
      }
      finish();
    }
  };

  timerId = window.setTimeout(runNextJob, 8);

  return {
    setFocus: (index: number) => {
      RIG.focus = index;
    },
    setActive: (active: boolean) => {
      if (destroyed) return;
      engineActive = active;
      if (!active) {
        running = false;
        cancelAnimationFrame(rafId);
        if (stepIdx >= JOBS.length) clearTimeout(timerId);
        return;
      }
      if (stepIdx < JOBS.length) return;
      resize();
      const y = window.scrollY;
      RIG.prog = progressFor(y);
      RIG.smooth = RIG.prog;
      fadeIn = 1;
      RIG.intro = 1;
      WORD.reveal = 1.4;
      INTRO.t0 = performance.now() - 4000;

      const curSec = Math.round(RIG.prog);
      if (curSec !== activeSec) {
        activeSec = curSec;
        callbacks.onSectionChange?.(curSec);
      }
      const scrollFrac = clamp(y / Math.max(1, maxScroll), 0, 1);
      lastScrollFrac = scrollFrac;
      callbacks.onScrollFractionChange?.(scrollFrac);

      if (!running && !document.hidden) {
        running = true;
        tPrev = performance.now();
        afterDraw(frame);
      }
    },
    jumpToSection: (index: number) => {
      measureAnchors();
      const targetTop = anchors[clamp(index, 0, Math.max(0, anchors.length - 1))] ?? 0;
      window.scrollTo({
        top: targetTop,
        behavior: REDUCE ? "auto" : "smooth",
      });
    },
    measureAnchors,
    destroy: () => {
      destroyed = true;
      running = false;
      cancelAnimationFrame(rafId);
      clearTimeout(timerId);
      clearTimeout(contextLostTid);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);

      envRT?.dispose();
      POST.scene?.dispose();
      POST.levels.forEach((L) => {
        L.a.dispose();
        L.b.dispose();
      });
      texturesToDispose.forEach((t) => t.dispose());
      geometriesToDispose.forEach((g) => g.dispose());
      materialsToDispose.forEach((m) => m.dispose());
      renderer?.dispose();
    },
  };
}
