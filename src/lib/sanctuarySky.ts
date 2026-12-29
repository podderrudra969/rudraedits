import * as THREE from "three";
import { mulberry32, texGlow, texLunarPBR } from "./sanctuaryTextures";

export interface SanctuarySkyOptions {
  scene: THREE.Scene;
  moonPos: THREE.Vector3;
  moonRadius: number;
  cloudOctaves: number;
  starCount: number;
  lunarSize?: number;
  mobile?: boolean;
  maxAniso: number;
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T;
  trackMat: <T extends THREE.Material>(m: T) => T;
  makeTex: (
    canvasEl: HTMLCanvasElement,
    o?: { wrap?: THREE.Wrapping; repeat?: [number, number]; aniso?: number; srgb?: boolean }
  ) => THREE.CanvasTexture;
}

export interface SanctuarySkyHandle {
  uT: { value: number };
  moonMesh: THREE.Mesh;
  moonHalo: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  skyDome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  stars: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  setMoonPosition: (x: number, y: number, z: number) => void;
  update: (time: number, camera: THREE.PerspectiveCamera, focusAmt: number) => void;
}

const SKY_VS = /* glsl */ `
varying vec3 vWorldDir;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldDir = normalize(position);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

// Atmospheric indigo starlit twilight dome + drifting volumetric-style FBM night clouds + silver Mie glow
function createSkyFragmentShader(cloudOctaves: number): string {
  return /* glsl */ `
uniform float uT;
uniform vec3 uMoonDir;
varying vec3 vWorldDir;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i + vec2(0.0, 0.0)), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbmClouds(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < ${cloudOctaves}; i++) {
    v += a * vnoise(p);
    p = rot * p * 2.03 + vec2(11.7, 7.3);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 dir = normalize(vWorldDir);
  float elev = clamp(dir.y, -0.2, 1.0);

  // Deep midnight-indigo twilight gradient matching the reference color grade
  vec3 horizonCol = vec3(0.088, 0.148, 0.272);
  vec3 midCol     = vec3(0.024, 0.052, 0.132);
  vec3 zenithCol  = vec3(0.006, 0.013, 0.038);
  vec3 belowCol   = vec3(0.014, 0.028, 0.064);

  vec3 col = mix(horizonCol, midCol, smoothstep(0.0, 0.28, max(elev, 0.0)));
  col = mix(col, zenithCol, smoothstep(0.22, 0.85, max(elev, 0.0)));
  col = mix(belowCol, col, smoothstep(-0.08, 0.03, elev));

  // Subtle violet-indigo twilight band hugging horizon (avoid pow on negative base — NaN on mobile GPUs)
  float bandT = (elev - 0.065) * 7.2;
  float band = exp(-(bandT * bandT));
  col += vec3(0.048, 0.055, 0.115) * band;

  // Faint Milky Way dust ribbon angling across upper dome
  float mwCoord = dir.x * 0.65 + dir.y * 0.35 + dir.z * 0.18;
  float mwT = (mwCoord + 0.16) * 3.8;
  float mwBand = exp(-(mwT * mwT)) * smoothstep(0.08, 0.42, elev);
  float mwNoise = fbmClouds(dir.xz * 3.4 + dir.y * 2.1);
  col += vec3(0.042, 0.058, 0.112) * mwBand * (0.45 + 0.75 * mwNoise);

  // Luminous silvery-blue Mie scattering halo & wide atmospheric wash
  float mu = max(dot(dir, normalize(uMoonDir)), 1e-4);
  float wideGlow = pow(mu, 4.8) * 0.24;
  float midHalo = pow(mu, 24.0) * 0.42;
  float tightCorona = pow(mu, 140.0) * 0.68;
  col += vec3(0.54, 0.68, 0.94) * wideGlow;
  col += vec3(0.76, 0.86, 1.0) * midHalo;
  col += vec3(0.94, 0.97, 1.0) * tightCorona;

  // Drifting volumetric-style FBM night clouds (2 parallax decks)
  if (elev > 0.01) {
    float horizonFade = smoothstep(0.01, 0.16, elev);
    vec2 planeUv = dir.xz / (elev + 0.24);

    // High wispy silver cirrus
    vec2 uvHigh = planeUv * 0.68 + vec2(uT * 0.0085, -uT * 0.0032);
    float cHigh = fbmClouds(uvHigh);
    float wHigh = smoothstep(0.46, 0.78, cHigh) * horizonFade * 0.36;

    // Lower billowing cloud deck with directional lunar silver rim
    vec2 uvLow = planeUv * 1.15 + vec2(uT * 0.0135, -uT * 0.0055);
    float cLow = fbmClouds(uvLow + vec2(2.4, -1.7));
    float dLow = smoothstep(0.44, 0.74, cLow) * horizonFade;

    // Sample offset toward moon direction for self-shadowed silver cloud lining
    vec2 moonStep = normalize(uMoonDir.xz + vec2(1e-4)) * 0.12;
    float cLit = fbmClouds(uvLow + vec2(2.4, -1.7) + moonStep);
    float rim = clamp((cLow - cLit) * 3.1 + 0.35, 0.0, 1.0);

    vec3 cloudShadow = vec3(0.025, 0.044, 0.095);
    vec3 cloudLit = mix(vec3(0.18, 0.26, 0.42), vec3(0.78, 0.85, 0.98), pow(mu, 2.2));
    vec3 lowCol = mix(cloudShadow, cloudLit, rim * (0.35 + 0.65 * pow(mu, 1.4)));
    vec3 highCol = mix(vec3(0.11, 0.16, 0.28), vec3(0.66, 0.75, 0.94), pow(mu, 2.5));

    col = mix(col, highCol, wHigh);
    col = mix(col, lowCol, dLow * 0.74);

    // Subtle translucent mist passing just in front of bright lunar glow
    col += vec3(0.28, 0.36, 0.56) * dLow * pow(mu, 8.0) * 0.32;
  }

  // Micro-dither against 8-bit sky gradient banding
  float dither = (hash21(gl_FragCoord.xy + fract(uT) * 17.0) - 0.5) / 255.0;
  col = max(col + dither, 0.0);

  gl_FragColor = vec4(col, 1.0);
}
`;
}

export function buildSanctuarySky(opts: SanctuarySkyOptions): SanctuarySkyHandle {
  const { scene, moonPos, moonRadius, cloudOctaves, starCount, lunarSize, mobile, maxAniso, trackGeo, trackMat, makeTex } = opts;
  const uT = { value: 0 };
  const moonDir = moonPos.clone().normalize();

  // 1. Atmospheric Sky Dome
  const skyGeo = trackGeo(new THREE.SphereGeometry(185, mobile ? 32 : 48, mobile ? 20 : 32));
  const skyMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uT,
        uMoonDir: { value: moonDir.clone() },
      },
      vertexShader: SKY_VS,
      fragmentShader: createSkyFragmentShader(cloudOctaves),
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    })
  );
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.renderOrder = -2;
  skyDome.frustumCulled = false;
  scene.add(skyDome);

  // 2. Twinkling 3D Starfield (temperature-varied points on outer celestial sphere)
  const rnd = mulberry32(2026);
  const sPos = new Float32Array(starCount * 3);
  const sCol = new Float32Array(starCount * 3);
  const sSize = new Float32Array(starCount);
  const sPhase = new Float32Array(starCount);

  for (let i = 0; i < starCount; i++) {
    const theta = rnd() * Math.PI * 2;
    const u = 0.06 + Math.pow(rnd(), 0.72) * 0.94; // Concentrate gently above horizon
    const r = 172;
    const sinPhi = Math.sqrt(Math.max(0, 1 - u * u));
    sPos[i * 3] = Math.cos(theta) * sinPhi * r;
    sPos[i * 3 + 1] = u * r;
    sPos[i * 3 + 2] = Math.sin(theta) * sinPhi * r;

    // Realistic stellar color temperatures: icy blue-white, silver, faint champagne
    const temp = rnd();
    if (temp < 0.45) {
      sCol[i * 3] = 0.78;
      sCol[i * 3 + 1] = 0.87;
      sCol[i * 3 + 2] = 1.0;
    } else if (temp < 0.86) {
      sCol[i * 3] = 0.95;
      sCol[i * 3 + 1] = 0.96;
      sCol[i * 3 + 2] = 1.0;
    } else {
      sCol[i * 3] = 1.0;
      sCol[i * 3 + 1] = 0.90;
      sCol[i * 3 + 2] = 0.78;
    }

    const bright = Math.pow(rnd(), 3.2);
    sSize[i] = 1.2 + bright * 4.4;
    sPhase[i] = rnd() * Math.PI * 2;
  }

  const starGeo = trackGeo(new THREE.BufferGeometry());
  starGeo.setAttribute("position", new THREE.BufferAttribute(sPos, 3));
  starGeo.setAttribute("color", new THREE.BufferAttribute(sCol, 3));
  starGeo.setAttribute("aSize", new THREE.BufferAttribute(sSize, 1));
  starGeo.setAttribute("aPhase", new THREE.BufferAttribute(sPhase, 1));

  const starMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uT,
        uMoonDir: { value: moonDir.clone() },
        uDpr: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aPhase;
        attribute vec3 color;
        uniform float uT;
        uniform float uDpr;
        uniform vec3 uMoonDir;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec3 dir = normalize(position);
          float moonMask = smoothstep(0.95, 0.996, dot(dir, normalize(uMoonDir)));
          float horizonFade = smoothstep(0.05, 0.25, dir.y);
          float twinkle = 0.62 + 0.38 * sin(uT * (1.2 + fract(aPhase) * 2.4) + aPhase * 6.283);
          vColor = color;
          vAlpha = horizonFade * (1.0 - moonMask * 0.92) * twinkle;
          gl_PointSize = aSize * uDpr;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float d = length(uv) * 2.0;
          if (d > 1.0) discard;
          float core = exp(-d * d * 7.0);
          float glow = pow(max(1.0 - d, 1e-4), 2.2) * 0.45;
          gl_FragColor = vec4(vColor, (core + glow) * vAlpha * 0.92);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    })
  );

  const stars = new THREE.Points(starGeo, starMat);
  stars.renderOrder = -1;
  stars.frustumCulled = false;
  scene.add(stars);

  // 3. Displaced 3D Silver Full Moon (radial crater height-field displacement + PBR regolith maps)
  const lunar = texLunarPBR(lunarSize ?? (mobile ? 256 : 512));
  const segW = mobile ? 40 : 72;
  const segH = mobile ? 28 : 48;
  const moonGeo = trackGeo(new THREE.SphereGeometry(moonRadius, segW, segH));
  const posAttr = moonGeo.attributes.position;
  const uvAttr = moonGeo.attributes.uv;
  const HSize = lunar.heightSize;
  const HH = lunar.height.length / HSize;
  const vTmp = new THREE.Vector3();
  const dispScale = moonRadius * 0.038;

  for (let i = 0; i < posAttr.count; i++) {
    vTmp.fromBufferAttribute(posAttr, i).normalize();
    const u = Math.min(0.9999, Math.max(0, uvAttr.getX(i)));
    const v = Math.min(0.9999, Math.max(0, 1 - uvAttr.getY(i)));
    const ix = Math.floor(u * (HSize - 1));
    const iy = Math.floor(v * (HH - 1));
    const hVal = lunar.height[iy * HSize + ix] - 0.5;
    const rad = moonRadius + hVal * dispScale;
    posAttr.setXYZ(i, vTmp.x * rad, vTmp.y * rad, vTmp.z * rad);
  }
  moonGeo.computeVertexNormals();

  const moonMap = makeTex(lunar.map, { wrap: THREE.RepeatWrapping, aniso: maxAniso });
  const moonNormal = makeTex(lunar.normal, {
    wrap: THREE.RepeatWrapping,
    srgb: false,
    aniso: maxAniso,
  });
  const moonRough = makeTex(lunar.rough, { wrap: THREE.RepeatWrapping, srgb: false });

  const moonMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: moonMap,
      normalMap: moonNormal,
      normalScale: new THREE.Vector2(1.45, 1.45),
      roughnessMap: moonRough,
      roughness: 0.94,
      metalness: 0.02,
      emissive: new THREE.Color(0xcbd9f4),
      emissiveMap: moonMap,
      emissiveIntensity: 1.08,
      fog: false,
    })
  );

  // Subtle lunar limb-scattering & silver corona inside PBR shader
  moonMat.customProgramCacheKey = () => "lunar-limb-scatter-v1";
  moonMat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      `#include <emissivemap_fragment>
       vec3 nView = normal;
       vec3 vDir = normalize(vViewPosition);
       float ndv = clamp(dot(nView, vDir), 0.0, 1.0);
       float limb = pow(max(ndv, 1e-4), 0.42);
       float rimGlow = pow(max(1.0 - ndv, 1e-4), 3.0);
       totalEmissiveRadiance *= (0.72 + 0.52 * limb);
       totalEmissiveRadiance += vec3(0.55, 0.68, 0.92) * rimGlow * 0.42;`
    );
  };

  const moonMesh = new THREE.Mesh(moonGeo, moonMat);
  moonMesh.position.copy(moonPos);
  // Face the sculpted maria hemisphere smoothly toward the camera
  moonMesh.rotation.set(0.08, -Math.PI * 0.52, -0.14);
  moonMesh.renderOrder = 0;
  scene.add(moonMesh);

  // Soft silver atmospheric halo sprite backing the 3D moon
  const moonHalo = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(moonRadius * 5.8, moonRadius * 5.8)),
    trackMat(
      new THREE.MeshBasicMaterial({
        map: makeTex(texGlow("rgba(218,234,255,0.88)", "rgba(110,152,218,0.24)")),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
        opacity: 0.36,
      })
    )
  );
  moonHalo.position.copy(moonPos).add(new THREE.Vector3(0, 0, -2.5));
  moonHalo.renderOrder = -1;
  scene.add(moonHalo);

  // Smooth diagonal volumetric silver-blue light shafts fanning down behind the temple roof eave
  const rayMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uT,
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uT;
        varying vec2 vUv;
        float dither(vec2 p) {
          return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
        }
        void main() {
          vec2 p = vUv - vec2(0.46, 0.78);
          float dist = length(p);
          float ang = atan(p.y, p.x);
          float downFan = smoothstep(0.18, -0.28, p.y);
          float rayA = pow(max(0.5 + 0.5 * sin(ang * 8.0 + uT * 0.08), 1e-4), 4.0);
          float rayB = pow(max(0.5 + 0.5 * sin(ang * 13.0 - 1.1 - uT * 0.06), 1e-4), 5.4);
          float rays = (rayA * 0.55 + rayB * 0.45) * downFan;
          float radFade = smoothstep(0.04, 0.18, dist) * smoothstep(0.62, 0.14, dist);
          float coreFade = smoothstep(0.68, 0.12, dist) * 0.14;
          float edgeMask = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x) * smoothstep(0.0, 0.24, vUv.y);
          float alpha = clamp((rays * radFade * 0.34 + coreFade * downFan * 0.26) * edgeMask, 0.0, 0.38);
          vec3 col = mix(vec3(0.46, 0.62, 0.88), vec3(0.84, 0.91, 1.0), clamp(rayA * 0.85, 0.0, 1.0));
          col += dither(gl_FragCoord.xy) / 255.0;
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    })
  );
  const moonRays = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(moonRadius * 10.2, moonRadius * 9.4)),
    rayMat
  );
  moonRays.position.copy(moonPos).add(new THREE.Vector3(2.4, -12.5, 10.5));
  moonRays.renderOrder = 1;
  scene.add(moonRays);

  const setMoonPosition = (x: number, y: number, z: number) => {
    moonMesh.position.set(x, y, z);
    moonHalo.position.set(x, y, z - 2.5);
    moonRays.position.set(x + 2.4, y - 14.0, z + 10.5);
    skyMat.uniforms.uMoonDir.value.set(x, y, z).normalize();
    starMat.uniforms.uMoonDir.value.set(x, y, z).normalize();
  };

  const update = (time: number, camera: THREE.PerspectiveCamera, focusAmt: number) => {
    uT.value = time;
    moonHalo.quaternion.copy(camera.quaternion);
    moonRays.quaternion.copy(camera.quaternion);
    moonHalo.material.opacity = 0.54 + focusAmt * 0.1 + Math.sin(time * 0.35) * 0.03;
    // Imperceptible lunar libration for alive cinematic depth
    moonMesh.rotation.y = -Math.PI * 0.52 + Math.sin(time * 0.05) * 0.035;
    starMat.uniforms.uDpr.value = Math.min(window.devicePixelRatio || 1, 2);
  };

  return {
    uT,
    moonMesh,
    moonHalo,
    skyDome,
    stars,
    setMoonPosition,
    update,
  };
}
