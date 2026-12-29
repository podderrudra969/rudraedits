import * as THREE from "three";
import { fbm, mulberry32, noise2D, texMeadowGround } from "./sanctuaryTextures";

const TAU = Math.PI * 2;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const smooth = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

export type QualityTier = "high" | "balanced" | "mobile";

export interface SanctuaryMeadowOptions {
  scene: THREE.Scene;
  tier: QualityTier;
  maxAniso: number;
  uT: { value: number };
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T;
  trackMat: <T extends THREE.Material>(m: T) => T;
  makeTex: (
    canvasEl: HTMLCanvasElement,
    o?: { wrap?: THREE.Wrapping; repeat?: [number, number]; aniso?: number; srgb?: boolean }
  ) => THREE.CanvasTexture;
}

export interface SanctuaryMeadowHandle {
  groundHeightAt: (x: number, z: number) => number;
  terrain: THREE.Mesh;
  mountains: THREE.Mesh;
  grassCount: number;
  flowerCount: number;
}

// Analytical FBM terrain displacement so terrain mesh, grass, flowers, rocks & trees share exact ground height
export function createGroundSampler(seed = 707): (x: number, z: number) => number {
  const n1 = noise2D(seed);
  const n2 = noise2D(seed + 131);

  return (x: number, z: number): number => {
    // Keep the stone approach corridor cleanly flattened from camera through torii to staircase
    const inCorridorZ = 1 - smooth(-30, -37, z);
    const corridorMask =
      smooth(2.85, 7.6, Math.abs(x)) * smooth(-13.5, -6.5, z) +
      smooth(4.8, 10.5, Math.abs(x)) * (1 - smooth(-13.5, -6.5, z));
    const flatCorridor = clamp(corridorMask * inCorridorZ, 0, 1);

    // Keep camera launch clear right at z = 11..15, x = -2.5..2.5
    const camClear = smooth(2.6, 6.2, Math.hypot(x, z - 13.0));

    // Keep central temple podium footprint flat behind staircase
    const podClear =
      1 -
      (1 - smooth(19, 27, Math.abs(x))) *
        (1 - smooth(12, 20, Math.abs(z + 45)));

    // Rolling organic meadow hills rising on both sides framing the sanctuary
    const bankRise = Math.pow(clamp((Math.abs(x) - 3.8) / 22.0, 0, 1.35), 1.5) * 3.4;
    const undulation =
      fbm(n1, x * 0.055, z * 0.055, 4, 2.05, 0.52) * 1.65 +
      fbm(n2, x * 0.16 + 4.1, z * 0.16 - 2.3, 3, 2.1, 0.48) * 0.34;

    // Gentle distant valley slope rising into mountain amphitheater beyond z < -54
    const rearRise = Math.pow(clamp((-z - 52) / 36, 0, 1.6), 1.75) * 8.5;

    const raw = (bankRise + undulation + 0.38) * flatCorridor * camClear * podClear + rearRise;
    // Slight foreground berm dips so hero camera sees rich sweeping grass framing the torii
    return raw - 0.12 * (1 - flatCorridor);
  };
}

// Curved, V-folded 3D tapered grass blade geometry (realistic normal catch under silver moonlight)
function createGrassBladeGeometry(
  segments: number,
  width: number,
  height: number,
  arch: number,
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T
): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const tips: number[] = [];
  const idx: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const taper = Math.pow(1 - t, 0.72);
    const hw = width * 0.5 * taper;
    const y = t * height - Math.pow(t, 2.2) * Math.abs(arch) * 0.22;
    const zCurve = t * t * arch;
    const fold = hw * 0.36; // Subtle V-midrib fold gives 3D shading catch

    if (i < segments) {
      // Left edge, center spine, right edge
      pos.push(-hw, y, zCurve + fold, 0, y, zCurve, hw, y, zCurve + fold);
      nor.push(-0.45, 0.35, 0.82, 0, 0.28, 0.96, 0.45, 0.35, 0.82);
      uv.push(0, t, 0.5, t, 1, t);
      tips.push(t, t, t);

      const base = i * 3;
      const next = (i + 1) * 3;
      if (i < segments - 1) {
        idx.push(base, base + 1, next, base + 1, next + 1, next);
        idx.push(base + 1, base + 2, next + 1, base + 2, next + 2, next + 1);
      } else {
        // Pointed blade tip vertex
        const tipIdx = next;
        idx.push(base, base + 1, tipIdx, base + 1, base + 2, tipIdx);
      }
    } else {
      pos.push(0, y, zCurve);
      nor.push(0, 0.45, 0.89);
      uv.push(0.5, 1);
      tips.push(1);
    }
  }

  const g = trackGeo(new THREE.BufferGeometry());
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("aTip", new THREE.Float32BufferAttribute(tips, 1));
  g.setIndex(idx);
  return g;
}

// Slender curved flower stem anchored at (0, 0, 0) up to (leanX, height, leanZ)
function createStemGeometry(
  height: number,
  leanX: number,
  leanZ: number,
  radius: number,
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(leanX * 0.25, height * 0.4, leanZ * 0.25),
    new THREE.Vector3(leanX * 0.72, height * 0.76, leanZ * 0.72),
    new THREE.Vector3(leanX, height, leanZ),
  ]);
  const g = trackGeo(new THREE.TubeGeometry(curve, 5, radius, 5, false));
  // Mark normalized height for smooth root-to-head wind bending
  const p = g.attributes.position;
  const hAttr = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    hAttr[i] = clamp(p.getY(i) / Math.max(0.01, height), 0, 1);
  }
  g.setAttribute("aTip", new THREE.BufferAttribute(hAttr, 1));
  return g;
}

// Cupped multi-petal blossom head geometry (crimson poppies, ivory daisies, or bell clusters)
function createPetalHeadGeometry(
  petals: number,
  petalLen: number,
  petalWid: number,
  cupAngle: number,
  waveAmp: number,
  centerOffset: THREE.Vector3,
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const tipH: number[] = [];

  for (let k = 0; k < petals; k++) {
    const a = (k / petals) * TAU + ((k % 2) * 0.06);
    const cosA = Math.cos(a);
    const sinA = Math.sin(a);
    const perpX = -sinA;
    const perpZ = cosA;
    const lift = ((k % 2) * 0.014) + cupAngle;

    const baseV = pos.length / 3;
    // 5-vertex sculpted curved petal: base, mid-left, mid-right, tip-left, tip-right + crest
    const pushV = (r: number, w: number, y: number, u: number, v: number) => {
      pos.push(
        centerOffset.x + cosA * r + perpX * w,
        centerOffset.y + y,
        centerOffset.z + sinA * r + perpZ * w
      );
      uv.push(u, v);
      tipH.push(1.0);
    };

    const rMid = petalLen * 0.56;
    const rTip = petalLen;
    const yMid = Math.sin(lift) * rMid + waveAmp * 0.25;
    const yTip = Math.sin(lift + 0.12) * rTip - waveAmp * 0.18;

    pushV(0.012, 0, 0, 0.5, 0);
    pushV(rMid, -petalWid * 0.55, yMid, 0.05, 0.55);
    pushV(rMid, 0, yMid - 0.012, 0.5, 0.55);
    pushV(rMid, petalWid * 0.55, yMid, 0.95, 0.55);
    pushV(rTip * 0.92, -petalWid * 0.34, yTip + 0.008, 0.2, 0.96);
    pushV(rTip, 0, yTip, 0.5, 1.0);
    pushV(rTip * 0.92, petalWid * 0.34, yTip + 0.008, 0.8, 0.96);

    idx.push(
      baseV, baseV + 1, baseV + 2,
      baseV, baseV + 2, baseV + 3,
      baseV + 1, baseV + 4, baseV + 2,
      baseV + 2, baseV + 4, baseV + 5,
      baseV + 2, baseV + 5, baseV + 6,
      baseV + 2, baseV + 6, baseV + 3
    );
  }

  const g = trackGeo(new THREE.BufferGeometry());
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("aTip", new THREE.Float32BufferAttribute(tipH, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Slender lavender/indigo wildflower spike (tiered floret rings along top of stem)
function createSpikeHeadGeometry(
  height: number,
  leanX: number,
  leanZ: number,
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const tipH: number[] = [];
  const rings = 5;
  const budsPerRing = 4;

  for (let r = 0; r < rings; r++) {
    const t = r / (rings - 1);
    const ry = height * (0.64 + t * 0.38);
    const cx = leanX * (0.62 + t * 0.38);
    const cz = leanZ * (0.62 + t * 0.38);
    const budRad = 0.046 * (1 - t * 0.42);
    const budH = 0.055 * (1 - t * 0.25);

    for (let b = 0; b < budsPerRing; b++) {
      const a = (b / budsPerRing) * TAU + r * 0.78;
      const bx = cx + Math.cos(a) * budRad;
      const bz = cz + Math.sin(a) * budRad;
      const baseV = pos.length / 3;
      const s = budRad * 0.72;
      pos.push(
        bx, ry - budH * 0.5, bz,
        bx + s, ry, bz,
        bx, ry, bz + s,
        bx - s, ry, bz,
        bx, ry, bz - s,
        bx, ry + budH * 0.75, bz
      );
      for (let q = 0; q < 6; q++) {
        uv.push(0.5, clamp(t, 0, 1));
        tipH.push(0.68 + t * 0.32);
      }
      idx.push(
        baseV, baseV + 1, baseV + 2,
        baseV, baseV + 2, baseV + 3,
        baseV, baseV + 3, baseV + 4,
        baseV, baseV + 4, baseV + 1,
        baseV + 5, baseV + 2, baseV + 1,
        baseV + 5, baseV + 3, baseV + 2,
        baseV + 5, baseV + 4, baseV + 3,
        baseV + 5, baseV + 1, baseV + 4
      );
    }
  }

  const g = trackGeo(new THREE.BufferGeometry());
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("aTip", new THREE.Float32BufferAttribute(tipH, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Shared GPU vertex-shader wind injector (synchronized across grass blades, stems, petals & centers!)
function injectWindShader(
  mat: THREE.MeshStandardMaterial,
  uT: { value: number },
  swayAmp: number,
  options?: { rootDarken?: number; tipGlow?: [number, number, number]; rimStrength?: number }
) {
  const rootDarken = options?.rootDarken ?? 0.34;
  const tipGlow = options?.tipGlow;
  const rimStrength = options?.rimStrength ?? 0.0;

  const tipKey = tipGlow ? tipGlow.map((v) => v.toFixed(3)).join(",") : "none";
  mat.customProgramCacheKey = () => `meadow-wind-${rootDarken.toFixed(3)}-${tipKey}-${rimStrength.toFixed(3)}`;

  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uT = uT;
    sh.uniforms.uSwayAmp = { value: swayAmp };
    sh.vertexShader =
      /* glsl */ `
      attribute float aTip;
      uniform float uT;
      uniform float uSwayAmp;
      varying float vTip;
      ` +
      sh.vertexShader.replace(
        "#include <begin_vertex>",
        /* glsl */ `
        #include <begin_vertex>
        vTip = aTip;
        #ifdef USE_INSTANCING
          vec3 instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #else
          vec3 instOrigin = vec3(0.0);
        #endif
        float windPh = instOrigin.x * 0.24 + instOrigin.z * 0.19;
        float gust = sin(uT * 1.15 + windPh) * 0.65 + sin(uT * 2.35 + windPh * 1.7 + instOrigin.x * 0.41) * 0.35;
        float bend = aTip * aTip * uSwayAmp;
        transformed.x += gust * bend;
        transformed.z += cos(uT * 0.92 + windPh * 1.3) * bend * 0.55;
        transformed.y -= abs(gust) * bend * 0.14;
        `
      );

    sh.fragmentShader =
      /* glsl */ `
      varying float vTip;
      ` +
      sh.fragmentShader.replace(
        "#include <color_fragment>",
        /* glsl */ `
        #include <color_fragment>
        float aoRoot = mix(${rootDarken.toFixed(3)}, 1.08, smoothstep(0.0, 0.72, vTip));
        diffuseColor.rgb *= aoRoot;
        ${
          tipGlow
            ? `diffuseColor.rgb += vec3(${tipGlow[0].toFixed(3)}, ${tipGlow[1].toFixed(3)}, ${tipGlow[2].toFixed(3)}) * pow(clamp(vTip, 1e-4, 1.0), 1.9);`
            : ""
        }
        `
      );

    if (rimStrength > 0) {
      sh.fragmentShader = sh.fragmentShader.replace(
        "#include <emissivemap_fragment>",
        /* glsl */ `
        #include <emissivemap_fragment>
        float moonBack = pow(clamp(1.0 - abs(dot(normal, normalize(vViewPosition))), 1e-4, 1.0), 2.4);
        totalEmissiveRadiance += diffuseColor.rgb * vec3(0.55, 0.72, 1.0) * moonBack * ${rimStrength.toFixed(3)} * smoothstep(0.2, 1.0, vTip);
        `
      );
    }
  };
}

export function buildSanctuaryMeadow(opts: SanctuaryMeadowOptions): SanctuaryMeadowHandle {
  const { scene, tier, maxAniso, uT, trackGeo, trackMat, makeTex } = opts;
  const groundHeightAt = createGroundSampler(707);

  // Adaptive density budgets across High / Balanced / Mobile
  const GRASS_SHORT = tier === "high" ? 9000 : tier === "balanced" ? 4800 : 1650;
  const GRASS_TALL = tier === "high" ? 3200 : tier === "balanced" ? 1800 : 620;
  const CRIMSON_FLOWERS = tier === "high" ? 380 : tier === "balanced" ? 220 : 95;
  const IVORY_FLOWERS = tier === "high" ? 280 : tier === "balanced" ? 160 : 70;
  const INDIGO_SPIKES = tier === "high" ? 220 : tier === "balanced" ? 130 : 52;

  // 1. Displaced Rolling Meadow Terrain Mesh with PBR soil/moss maps
  const segs = tier === "mobile" ? 48 : tier === "balanced" ? 76 : 96;
  const terrainGeo = trackGeo(new THREE.PlaneGeometry(165, 165, segs, segs));
  terrainGeo.rotateX(-Math.PI / 2);
  terrainGeo.translate(0, 0, -24);

  const tPos = terrainGeo.attributes.position;
  const tCol = new Float32Array(tPos.count * 3);
  const cTmp = new THREE.Color();
  const cPath = new THREE.Color(0x161d24);
  const cLow = new THREE.Color(0x10211c);
  const cCrest = new THREE.Color(0x213d34);
  const nCol = noise2D(555);

  for (let i = 0; i < tPos.count; i++) {
    const x = tPos.getX(i);
    const z = tPos.getZ(i);
    const h = groundHeightAt(x, z);
    tPos.setY(i, h);

    // Blend damp stone soil near approach corridor into mossy meadow hills
    const pathBlend = smooth(2.6, 7.2, Math.abs(x));
    const mossMix = clamp(0.35 + h * 0.14 + fbm(nCol, x * 0.12, z * 0.12, 3, 2.0, 0.5) * 0.4, 0, 1);
    cTmp.copy(cPath).lerp(cLow, pathBlend);
    cTmp.lerp(cCrest, pathBlend * mossMix * 0.72);
    tCol[i * 3] = cTmp.r;
    tCol[i * 3 + 1] = cTmp.g;
    tCol[i * 3 + 2] = cTmp.b;
  }
  terrainGeo.setAttribute("color", new THREE.BufferAttribute(tCol, 3));
  terrainGeo.setAttribute("uv2", terrainGeo.attributes.uv);
  terrainGeo.computeVertexNormals();

  const mMaps = texMeadowGround(tier === "mobile" ? 256 : 512);
  const terrainMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: makeTex(mMaps.map, { wrap: THREE.RepeatWrapping, repeat: [18, 18], aniso: maxAniso }),
      normalMap: makeTex(mMaps.normal, {
        wrap: THREE.RepeatWrapping,
        repeat: [18, 18],
        srgb: false,
        aniso: maxAniso,
      }),
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: makeTex(mMaps.rough, { wrap: THREE.RepeatWrapping, repeat: [18, 18], srgb: false }),
      aoMap: makeTex(mMaps.ao, { wrap: THREE.RepeatWrapping, repeat: [18, 18], srgb: false }),
      aoMapIntensity: 0.65,
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.02,
    })
  );
  const terrain = new THREE.Mesh(terrainGeo, terrainMat);
  terrain.receiveShadow = true;
  scene.add(terrain);

  // 2. 360-Degree Displaced Mountain Horizon Amphitheater (never ends in a void!)
  const ringSegs = tier === "mobile" ? 64 : 112;
  const ringH = tier === "mobile" ? 3 : 6;
  const mGeo = trackGeo(new THREE.CylinderGeometry(128, 148, 42, ringSegs, ringH, true));
  const mPos = mGeo.attributes.position;
  const mn = noise2D(3301);
  for (let i = 0; i < mPos.count; i++) {
    const vx = mPos.getX(i);
    const vy = mPos.getY(i);
    const vz = mPos.getZ(i);
    const t = clamp((vy + 21) / 42, 0, 1); // 0 bottom, 1 ridge crest
    const ang = Math.atan2(vz, vx);
    // Keep front temple silhouette framed nicely between higher flanking peaks
    const templeDip = 0.52 + 0.48 * smooth(0.28, 1.05, Math.abs(ang + Math.PI * 0.5));
    const ridgeNoise =
      fbm(mn, Math.cos(ang) * 3.1, Math.sin(ang) * 3.1, 5, 2.08, 0.54) * 0.5 + 0.5;
    const jagged =
      fbm(mn, Math.cos(ang) * 9.5 + 7.2, Math.sin(ang) * 9.5 - 3.4, 3, 2.15, 0.5) * 0.5 + 0.5;
    const peakH = (12 + ridgeNoise * 28 + jagged * 8) * templeDip;
    const pull = 1 - t * 0.14 * ridgeNoise;
    mPos.setXYZ(i, vx * pull, -4 + t * peakH, vz * pull - 22);
  }
  mGeo.computeVertexNormals();
  const mMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0d172c,
      roughness: 0.96,
      metalness: 0.0,
      side: THREE.BackSide,
      fog: true,
    })
  );
  const mountains = new THREE.Mesh(mGeo, mMat);
  scene.add(mountains);

  // 3. Helper for organic meadow placement avoiding central walkway & camera
  const rnd = mulberry32(8088);
  const densityNoise = noise2D(1717);
  const pickMeadowSpot = (minCorridor: number, zMin: number, zMax: number, spreadX: number): [number, number] | null => {
    for (let attempt = 0; attempt < 8; attempt++) {
      const z = zMin + Math.pow(rnd(), 0.72) * (zMax - zMin);
      const side = rnd() < 0.5 ? -1 : 1;
      const xBias = minCorridor + Math.pow(rnd(), 0.85) * spreadX;
      const x = side * xBias;

      // Avoid covering the stone walkway, staircase base & temple podium
      const pathClear = z < -11.5 ? 5.1 : minCorridor;
      if (Math.abs(x) < pathClear) continue;
      if (z < -31.5 && Math.abs(x) < 22) continue;

      // Slight clustering via FBM density noise so meadow looks wild, not synthetic
      const d = fbm(densityNoise, x * 0.18, z * 0.18, 2, 2.0, 0.5) * 0.5 + 0.5;
      if (d < 0.2 && rnd() > 0.3) continue;
      return [x, z];
    }
    return null;
  };

  const _m = new THREE.Matrix4();
  const _p = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _s = new THREE.Vector3();
  const _c = new THREE.Color();

  // 4. GPU-Instanced Short & Mid Curved Meadow Grass
  const shortGeo = createGrassBladeGeometry(3, 0.088, 0.78, 0.22, trackGeo);
  const shortMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.04,
      side: THREE.DoubleSide,
    })
  );
  injectWindShader(shortMat, uT, 0.22, {
    rootDarken: 0.28,
    tipGlow: [0.06, 0.12, 0.13],
    rimStrength: 0.45,
  });

  const shortInst = new THREE.InstancedMesh(shortGeo, shortMat, GRASS_SHORT);
  shortInst.frustumCulled = false;
  let placedShort = 0;
  const shortSpread = tier === "mobile" ? 13.5 : 28;
  for (let i = 0; i < GRASS_SHORT; i++) {
    const spot = pickMeadowSpot(2.25, tier === "mobile" ? -24 : -36, 13.8, shortSpread);
    if (!spot) continue;
    const [x, z] = spot;
    const y = groundHeightAt(x, z) - 0.03;
    const sc = 0.65 + rnd() * 0.95;
    _p.set(x, y, z);
    _e.set((rnd() - 0.5) * 0.32, rnd() * TAU, (rnd() - 0.5) * 0.32);
    _q.setFromEuler(_e);
    _s.set(0.8 + rnd() * 0.55, sc, 1);
    _m.compose(_p, _q, _s);
    shortInst.setMatrixAt(placedShort, _m);

    // Rich midnight emerald -> silver-sage moonlit palette
    const hueShift = rnd();
    if (hueShift < 0.55) {
      _c.setRGB(0.14 + rnd() * 0.08, 0.31 + rnd() * 0.14, 0.24 + rnd() * 0.10);
    } else {
      _c.setRGB(0.19 + rnd() * 0.10, 0.36 + rnd() * 0.12, 0.32 + rnd() * 0.12);
    }
    shortInst.setColorAt(placedShort, _c);
    placedShort++;
  }
  shortInst.count = placedShort;
  shortInst.instanceMatrix.needsUpdate = true;
  if (shortInst.instanceColor) shortInst.instanceColor.needsUpdate = true;
  scene.add(shortInst);

  // 5. GPU-Instanced Tall Arching Meadow Plumes (flanking framing grass!)
  const tallGeo = createGrassBladeGeometry(4, 0.105, 1.48, 0.48, trackGeo);
  const tallMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.64,
      metalness: 0.05,
      side: THREE.DoubleSide,
    })
  );
  injectWindShader(tallMat, uT, 0.36, {
    rootDarken: 0.22,
    tipGlow: [0.12, 0.18, 0.22],
    rimStrength: 0.68,
  });

  const tallInst = new THREE.InstancedMesh(tallGeo, tallMat, GRASS_TALL);
  tallInst.frustumCulled = false;
  let placedTall = 0;
  const tallSpread = tier === "mobile" ? 12.5 : 26;
  for (let i = 0; i < GRASS_TALL; i++) {
    const spot = pickMeadowSpot(3.4, tier === "mobile" ? -22 : -30, 12.6, tallSpread);
    if (!spot) continue;
    const [x, z] = spot;
    const y = groundHeightAt(x, z) - 0.04;
    const sc = 0.72 + rnd() * 0.85;
    _p.set(x, y, z);
    _e.set((rnd() - 0.5) * 0.38, rnd() * TAU, (rnd() - 0.5) * 0.38);
    _q.setFromEuler(_e);
    _s.set(0.85 + rnd() * 0.45, sc, 1);
    _m.compose(_p, _q, _s);
    tallInst.setMatrixAt(placedTall, _m);

    // Silver-tipped blue-green reeds catch moonlight softly
    _c.setRGB(0.18 + rnd() * 0.12, 0.34 + rnd() * 0.14, 0.31 + rnd() * 0.14);
    tallInst.setColorAt(placedTall, _c);
    placedTall++;
  }
  tallInst.count = placedTall;
  tallInst.instanceMatrix.needsUpdate = true;
  if (tallInst.instanceColor) tallInst.instanceColor.needsUpdate = true;
  scene.add(tallInst);

  // Helper to spawn synchronized multi-part GPU-instanced flowers (stem + petals + stamen center)
  const stemMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1e3a28,
      roughness: 0.82,
      metalness: 0.02,
    })
  );
  injectWindShader(stemMat, uT, 0.28, { rootDarken: 0.45, rimStrength: 0.25 });

  const centerMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x221814,
      roughness: 0.88,
      metalness: 0.05,
      emissive: 0x422a08,
      emissiveIntensity: 0.45,
    })
  );
  injectWindShader(centerMat, uT, 0.28, { rootDarken: 0.9, rimStrength: 0.15 });

  let totalFlowers = 0;

  const spawnFlowerSpecies = (
    count: number,
    minCorridor: number,
    zMin: number,
    zMax: number,
    stemH: number,
    lean: number,
    petalGeo: THREE.BufferGeometry,
    petalColorFn: () => THREE.Color,
    emissiveHex: number,
    emissiveInt: number,
    addCenter: boolean
  ) => {
    const stemGeo = createStemGeometry(stemH, lean, lean * 0.35, 0.018, trackGeo);
    const petalMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.56,
        metalness: 0.02,
        emissive: new THREE.Color(emissiveHex),
        emissiveIntensity: emissiveInt,
        side: THREE.DoubleSide,
      })
    );
    injectWindShader(petalMat, uT, 0.28, { rootDarken: 0.92, rimStrength: 0.72 });

    const stems = new THREE.InstancedMesh(stemGeo, stemMat, count);
    const petals = new THREE.InstancedMesh(petalGeo, petalMat, count);
    stems.frustumCulled = false;
    petals.frustumCulled = false;

    let centers: THREE.InstancedMesh | null = null;
    if (addCenter) {
      const cGeo = trackGeo(new THREE.SphereGeometry(0.052, 7, 6));
      cGeo.scale(1, 0.55, 1);
      cGeo.translate(lean, stemH + 0.015, lean * 0.35);
      // Tag stamen center with aTip=1.0 so it moves identically with the bloom head
      const cTips = new Float32Array(cGeo.attributes.position.count).fill(1.0);
      cGeo.setAttribute("aTip", new THREE.BufferAttribute(cTips, 1));
      centers = new THREE.InstancedMesh(cGeo, centerMat, count);
      centers.frustumCulled = false;
    }

    let placed = 0;
    // Cluster blooms organically into small natural drifts of 3-5 flowers
    let clusterX = 0;
    let clusterZ = 0;
    let clusterLeft = 0;

    for (let i = 0; i < count; i++) {
      let x = 0;
      let z = 0;
      if (clusterLeft > 0) {
        x = clusterX + (rnd() - 0.5) * 2.1;
        z = clusterZ + (rnd() - 0.5) * 2.1;
        clusterLeft--;
        if (Math.abs(x) < minCorridor - 0.25 || (z < -31.5 && Math.abs(x) < 22)) {
          continue;
        }
      } else {
        const spot = pickMeadowSpot(minCorridor, zMin, zMax, 20);
        if (!spot) continue;
        clusterX = spot[0];
        clusterZ = spot[1];
        clusterLeft = 2 + Math.floor(rnd() * 4);
        x = clusterX;
        z = clusterZ;
      }

      const y = groundHeightAt(x, z) - 0.02;
      const sc = 0.78 + rnd() * 0.56;
      _p.set(x, y, z);
      _e.set((rnd() - 0.5) * 0.24, rnd() * TAU, (rnd() - 0.5) * 0.24);
      _q.setFromEuler(_e);
      _s.set(sc, sc * (0.85 + rnd() * 0.32), sc);
      _m.compose(_p, _q, _s);

      stems.setMatrixAt(placed, _m);
      petals.setMatrixAt(placed, _m);
      petals.setColorAt(placed, petalColorFn());
      centers?.setMatrixAt(placed, _m);
      placed++;
    }

    stems.count = placed;
    petals.count = placed;
    stems.instanceMatrix.needsUpdate = true;
    petals.instanceMatrix.needsUpdate = true;
    if (petals.instanceColor) petals.instanceColor.needsUpdate = true;
    scene.add(stems);
    scene.add(petals);
    if (centers) {
      centers.count = placed;
      centers.instanceMatrix.needsUpdate = true;
      scene.add(centers);
    }
    totalFlowers += placed;
  };

  // 6. Species A: Crimson Poppies & Wildflowers (vibrant brand crimson accent under silver moon!)
  const crimsonHead = createPetalHeadGeometry(
    5,
    0.22,
    0.19,
    0.34,
    0.04,
    new THREE.Vector3(0.08, 0.96, 0.028),
    trackGeo
  );
  spawnFlowerSpecies(
    CRIMSON_FLOWERS,
    2.65,
    -24,
    12.4,
    0.96,
    0.08,
    crimsonHead,
    () => _c.setRGB(0.76 + rnd() * 0.24, 0.09 + rnd() * 0.09, 0.14 + rnd() * 0.10),
    0x38050b,
    0.28,
    true
  );

  // 7. Species B: Ivory & Silver Moonlit Daisies (catch moonlight beautifully!)
  const ivoryHead = createPetalHeadGeometry(
    7,
    0.17,
    0.085,
    0.16,
    0.02,
    new THREE.Vector3(0.06, 0.78, 0.021),
    trackGeo
  );
  spawnFlowerSpecies(
    IVORY_FLOWERS,
    2.8,
    -26,
    12.6,
    0.78,
    0.06,
    ivoryHead,
    () => _c.setRGB(0.84 + rnd() * 0.16, 0.87 + rnd() * 0.13, 0.96 + rnd() * 0.04),
    0x24304c,
    0.22,
    true
  );

  // 8. Species C: Soft Indigo & Lavender Meadow Spikes (tall vertical floral harmony with twilight sky!)
  const spikeHead = createSpikeHeadGeometry(1.18, 0.09, 0.032, trackGeo);
  spawnFlowerSpecies(
    INDIGO_SPIKES,
    3.15,
    -27,
    12.2,
    1.18,
    0.09,
    spikeHead,
    () => _c.setRGB(0.42 + rnd() * 0.22, 0.44 + rnd() * 0.20, 0.82 + rnd() * 0.18),
    0x1a2048,
    0.24,
    false
  );

  return {
    groundHeightAt,
    terrain,
    mountains,
    grassCount: placedShort + placedTall,
    flowerCount: totalFlowers,
  };
}
