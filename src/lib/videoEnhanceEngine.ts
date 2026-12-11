import type { ClipColorGrade } from "../types/studio";

export interface DeviceHardwareProfile {
  platform: "mobile" | "desktop";
  cpuCores: number;
  deviceMemoryGb: number;
  gpuTier: "ultra" | "balanced" | "compact";
  gpuRenderer: string;
  maxTextureSize: number;
  webglVersion: 2 | 1 | 0;
  supportsWebCodecs: boolean;
  recommendedDetailQuality: "high" | "fast";
  recommendedMaxPreviewWidth: number;
}

export interface ClipEnhancementMetrics {
  sourceWidth: number;
  sourceHeight: number;
  sourceFps: number;
  targetWidth: number;
  targetHeight: number;
  targetFps: number;
  isLowQuality: boolean;
  isLowFps: boolean;
  upscaleStrength: number; // 0..1
  frameBoostStrength: number; // 0..1
}

export interface EnhanceRenderOptions {
  clipKey: string;
  sourceEl: HTMLVideoElement | HTMLImageElement;
  sourceType: "video" | "image";
  sourceWidth: number;
  sourceHeight: number;
  canvasWidth: number;
  canvasHeight: number;
  targetQualityWidth: number;
  targetQualityHeight: number;
  targetFps: number;
  sourceTimelineSec: number;
  declaredFps?: number;
  grade: ClipColorGrade;
  autoEnhanceEnabled: boolean;
  bypassAllEdits: boolean;
  isExportMode: boolean;
}

interface ClipTemporalSlot {
  clipKey: string;
  prevTex: WebGLTexture | null;
  currTex: WebGLTexture | null;
  prevMediaTime: number;
  currMediaTime: number;
  estStepSec: number;
  lastMediaTimeSeen: number;
  lastPresentedCount: number;
  measuredFps: number;
  hasValidPrev: boolean;
  hasValidCurr: boolean;
  width: number;
  height: number;
}

interface VideoFrameTracking {
  presentedFrames: number;
  lastMediaTime: number;
  estFps: number;
  hooked: boolean;
}

let cachedProfile: DeviceHardwareProfile | null = null;

export function detectDeviceProfile(): DeviceHardwareProfile {
  if (cachedProfile) return cachedProfile;

  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const isCoarsePointer =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches;
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile|Opera Mini/i.test(ua);
  const platform: "mobile" | "desktop" = isMobileUa || isCoarsePointer ? "mobile" : "desktop";

  const cpuCores =
    typeof navigator !== "undefined" && typeof navigator.hardwareConcurrency === "number"
      ? navigator.hardwareConcurrency
      : platform === "desktop"
        ? 8
        : 4;

  const navMem =
    typeof navigator !== "undefined"
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
      : undefined;
  const deviceMemoryGb =
    typeof navMem === "number" && navMem > 0 ? navMem : platform === "desktop" ? 8 : 4;

  let webglVersion: 2 | 1 | 0 = 0;
  let maxTextureSize = 2048;
  let gpuRenderer = "Standard GPU";

  if (typeof document !== "undefined") {
    try {
      const probeCanvas = document.createElement("canvas");
      probeCanvas.width = 4;
      probeCanvas.height = 4;
      const gl =
        (probeCanvas.getContext("webgl2", {
          powerPreference: "high-performance",
        }) as WebGL2RenderingContext | null) ||
        (probeCanvas.getContext("webgl", {
          powerPreference: "high-performance",
        }) as WebGLRenderingContext | null);

      if (gl) {
        webglVersion =
          typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext
            ? 2
            : 1;
        const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
        if (typeof maxTex === "number" && maxTex > 0) {
          maxTextureSize = maxTex;
        }
        const dbg = gl.getExtension("WEBGL_debug_renderer_info");
        if (dbg) {
          const r = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
          if (typeof r === "string" && r.trim()) {
            gpuRenderer = r.trim();
          }
        }
        const loseCtx = gl.getExtension("WEBGL_lose_context");
        loseCtx?.loseContext();
      }
    } catch {
      // Ignore probe failure
    }
  }

  const isSoftwareGpu = /SwiftShader|llvmpipe|Software|Microsoft Basic Render/i.test(gpuRenderer);
  const isHighGpu = /RTX|GTX|Radeon RX|Apple M[1-9]|Apple GPU|Adreno \(TM\) 7|Mali-G7/i.test(
    gpuRenderer
  );

  let gpuTier: "ultra" | "balanced" | "compact" = "balanced";
  if (isSoftwareGpu || webglVersion === 0) {
    gpuTier = "compact";
  } else if ((platform === "desktop" && cpuCores >= 6 && maxTextureSize >= 8192) || isHighGpu) {
    gpuTier = platform === "desktop" ? "ultra" : "balanced";
  } else if (platform === "mobile" && (cpuCores <= 4 || deviceMemoryGb <= 3)) {
    gpuTier = "compact";
  }

  const supportsWebCodecs =
    typeof window !== "undefined" &&
    "VideoEncoder" in window &&
    "AudioEncoder" in window &&
    "VideoFrame" in window &&
    "AudioData" in window;

  cachedProfile = {
    platform,
    cpuCores,
    deviceMemoryGb,
    gpuTier,
    gpuRenderer,
    maxTextureSize,
    webglVersion,
    supportsWebCodecs,
    recommendedDetailQuality: gpuTier === "compact" ? "fast" : "high",
    recommendedMaxPreviewWidth:
      platform === "mobile" ? (gpuTier === "compact" ? 960 : 1280) : 1920,
  };

  return cachedProfile;
}

export function computeClipEnhancementMetrics(params: {
  sourceWidth: number;
  sourceHeight: number;
  sourceFps: number;
  targetWidth: number;
  targetHeight: number;
  targetFps: number;
  autoEnhanceEnabled: boolean;
  clarityVal: number;
}): ClipEnhancementMetrics {
  const {
    sourceWidth,
    sourceHeight,
    sourceFps,
    targetWidth,
    targetHeight,
    targetFps,
    autoEnhanceEnabled,
    clarityVal,
  } = params;

  const safeSrcW = Math.max(1, sourceWidth);
  const safeSrcH = Math.max(1, sourceHeight);
  const safeSrcFps = Math.max(8, Math.min(120, sourceFps || 30));

  const resRatio = Math.max(targetWidth / safeSrcW, targetHeight / safeSrcH);
  const isLowQuality = safeSrcH < targetHeight * 0.9 || safeSrcW < targetWidth * 0.9 || safeSrcH < 720;
  const isLowFps = safeSrcFps < targetFps - 1.5;

  let upscaleStrength = 0;
  if (autoEnhanceEnabled) {
    if (safeSrcH < 540 || resRatio >= 1.9) {
      upscaleStrength = 0.84;
    } else if (resRatio >= 1.35 || safeSrcH < 720) {
      upscaleStrength = 0.72;
    } else if (resRatio > 1.05) {
      upscaleStrength = 0.52;
    } else {
      upscaleStrength = 0.28;
    }
  }
  upscaleStrength = Math.min(0.95, Math.max(upscaleStrength, (clarityVal / 100) * 0.85));

  let frameBoostStrength = 0;
  if (autoEnhanceEnabled && isLowFps) {
    const fpsGap = Math.max(0, targetFps - safeSrcFps);
    frameBoostStrength = Math.min(1, 0.55 + (fpsGap / Math.max(12, targetFps)) * 0.45);
  }

  return {
    sourceWidth: safeSrcW,
    sourceHeight: safeSrcH,
    sourceFps: safeSrcFps,
    targetWidth,
    targetHeight,
    targetFps,
    isLowQuality,
    isLowFps,
    upscaleStrength,
    frameBoostStrength,
  };
}

const VERTEX_SHADER_SRC = `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif
  attribute vec2 a_position;
  attribute vec2 a_texCoord;
  varying vec2 v_texCoord;
  void main() {
    gl_Position = vec4(a_position, 0.0, 1.0);
    v_texCoord = a_texCoord;
  }
`;

// Studio-Grade Single-Pass GPU Pipeline (High-Precision FP32 on Mobile & Desktop):
// 1. Multi-Scale Bidirectional Optical Flow with Candidate SAD Verification (prev -> curr)
// 2. Weight-Normalized 5-Tap Catmull-Rom Bicubic Resampling with Anti-Ringing Clamp
// 3. Highlight-Safe FidelityFX CAS Contrast-Adaptive Super-Resolution + Noise-Floor Coring
// 4. Shadow De-banding Dither + Precision Color Grading
const FRAGMENT_SHADER_SRC = `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform sampler2D u_prevTex;
  uniform sampler2D u_currTex;
  uniform vec2 u_texelSize;
  uniform vec2 u_srcDims;
  uniform float u_phase;
  uniform float u_enableInterp;
  uniform float u_upscaleStrength;
  uniform float u_highDetail;
  uniform float u_exposure;
  uniform float u_contrast;
  uniform float u_saturation;
  uniform float u_clarity;

  varying vec2 v_texCoord;

  float luma(vec3 c) {
    return dot(c, vec3(0.2126, 0.7152, 0.0722));
  }

  // Normalized 5-tap GPU Catmull-Rom bicubic interpolation with soft overshoot guard
  vec3 sampleCatmullRom(sampler2D tex, vec2 uv) {
    vec2 clampedUv = clamp(uv, vec2(0.0), vec2(1.0));
    vec2 samplePos = clampedUv * u_srcDims;
    vec2 texPos1 = floor(samplePos - 0.5) + 0.5;
    vec2 f = samplePos - texPos1;
    vec2 f2 = f * f;
    vec2 f3 = f2 * f;

    vec2 w0 = f2 - 0.5 * (f3 + f);
    vec2 w1 = 1.5 * f3 - 2.5 * f2 + 1.0;
    vec2 w3 = 0.5 * (f3 - f2);
    vec2 w2 = 1.0 - w0 - w1 - w3;

    vec2 w12 = w1 + w2;
    vec2 offset12 = w2 / max(w12, vec2(0.0001));

    vec2 tc0  = clamp((texPos1 - 1.0) * u_texelSize, vec2(0.0), vec2(1.0));
    vec2 tc3  = clamp((texPos1 + 2.0) * u_texelSize, vec2(0.0), vec2(1.0));
    vec2 tc12 = clamp((texPos1 + offset12) * u_texelSize, vec2(0.0), vec2(1.0));

    float wt0  = w12.x * w0.y;
    float wt1  = w0.x  * w12.y;
    float wt2  = w12.x * w12.y;
    float wt3  = w3.x  * w12.y;
    float wt4  = w12.x * w3.y;
    float wSum = wt0 + wt1 + wt2 + wt3 + wt4;

    vec3 s0 = texture2D(tex, vec2(tc12.x, tc0.y)).rgb;
    vec3 s1 = texture2D(tex, vec2(tc0.x,  tc12.y)).rgb;
    vec3 s2 = texture2D(tex, vec2(tc12.x, tc12.y)).rgb;
    vec3 s3 = texture2D(tex, vec2(tc3.x,  tc12.y)).rgb;
    vec3 s4 = texture2D(tex, vec2(tc12.x, tc3.y)).rgb;

    vec3 result = (s0 * wt0 + s1 * wt1 + s2 * wt2 + s3 * wt3 + s4 * wt4) / max(wSum, 0.0001);
    vec3 localMin = min(s2, min(min(s0, s1), min(s3, s4)));
    vec3 localMax = max(s2, max(max(s0, s1), max(s3, s4)));
    return clamp(result, localMin - 0.015, localMax + 0.015);
  }

  vec3 sampleBest(sampler2D tex, vec2 uv) {
    if (u_highDetail > 0.5 || u_upscaleStrength > 0.25) {
      return sampleCatmullRom(tex, uv);
    }
    return texture2D(tex, clamp(uv, vec2(0.0), vec2(1.0))).rgb;
  }

  float candError(vec2 uv, vec2 v) {
    vec2 uvP = clamp(uv - v * u_phase, vec2(0.0), vec2(1.0));
    vec2 uvC = clamp(uv + v * (1.0 - u_phase), vec2(0.0), vec2(1.0));
    vec3 pC = texture2D(u_prevTex, uvP).rgb;
    vec3 cC = texture2D(u_currTex, uvC).rgb;
    vec2 off = u_texelSize * 1.5;
    vec3 pN = texture2D(u_prevTex, clamp(uvP + off, vec2(0.0), vec2(1.0))).rgb;
    vec3 cN = texture2D(u_currTex, clamp(uvC + off, vec2(0.0), vec2(1.0))).rgb;
    return abs(luma(pC - cC)) * 0.7 + length(pC - cC) * 0.2 + abs(luma(pN - cN)) * 0.35;
  }

  vec2 estimateFlow(vec2 uv) {
    vec3 prev0 = texture2D(u_prevTex, uv).rgb;
    vec3 curr0 = texture2D(u_currTex, uv).rgb;
    float dt0 = luma(curr0) - luma(prev0);

    vec2 cx = vec2(u_texelSize.x * 3.5, 0.0);
    vec2 cy = vec2(0.0, u_texelSize.y * 3.5);
    float pgx = luma(texture2D(u_prevTex, clamp(uv + cx, vec2(0.0), vec2(1.0))).rgb) - luma(texture2D(u_prevTex, clamp(uv - cx, vec2(0.0), vec2(1.0))).rgb);
    float pgy = luma(texture2D(u_prevTex, clamp(uv + cy, vec2(0.0), vec2(1.0))).rgb) - luma(texture2D(u_prevTex, clamp(uv - cy, vec2(0.0), vec2(1.0))).rgb);
    float cgx = luma(texture2D(u_currTex, clamp(uv + cx, vec2(0.0), vec2(1.0))).rgb) - luma(texture2D(u_currTex, clamp(uv - cx, vec2(0.0), vec2(1.0))).rgb);
    float cgy = luma(texture2D(u_currTex, clamp(uv + cy, vec2(0.0), vec2(1.0))).rgb) - luma(texture2D(u_currTex, clamp(uv - cy, vec2(0.0), vec2(1.0))).rgb);

    vec2 gCoarse = 0.5 * vec2(pgx + cgx, pgy + cgy);
    vec2 maxShift = u_texelSize * 14.0;
    vec2 vCoarse = clamp((-dt0 * gCoarse) / (dot(gCoarse, gCoarse) + 0.01) * (u_texelSize * 4.2), -maxShift, maxShift);

    vec2 fx = vec2(u_texelSize.x * 1.25, 0.0);
    vec2 fy = vec2(0.0, u_texelSize.y * 1.25);
    float fpgx = luma(texture2D(u_prevTex, clamp(uv + fx, vec2(0.0), vec2(1.0))).rgb) - luma(texture2D(u_prevTex, clamp(uv - fx, vec2(0.0), vec2(1.0))).rgb);
    float fpgy = luma(texture2D(u_prevTex, clamp(uv + fy, vec2(0.0), vec2(1.0))).rgb) - luma(texture2D(u_prevTex, clamp(uv - fy, vec2(0.0), vec2(1.0))).rgb);
    float fcgx = luma(texture2D(u_currTex, clamp(uv + fx, vec2(0.0), vec2(1.0))).rgb) - luma(texture2D(u_currTex, clamp(uv - fx, vec2(0.0), vec2(1.0))).rgb);
    float fcgy = luma(texture2D(u_currTex, clamp(uv + fy, vec2(0.0), vec2(1.0))).rgb) - luma(texture2D(u_currTex, clamp(uv - fy, vec2(0.0), vec2(1.0))).rgb);
    vec2 gFine = 0.5 * vec2(fpgx + fcgx, fpgy + fcgy);
    vec2 vFine = clamp((-dt0 * gFine) / (dot(gFine, gFine) + 0.014) * (u_texelSize * 1.6), -u_texelSize * 5.0, u_texelSize * 5.0);

    vec2 bestFlow = vec2(0.0);
    float bestErr = candError(uv, bestFlow);

    vec2 v1 = vCoarse;
    float e1 = candError(uv, v1);
    if (e1 < bestErr) { bestErr = e1; bestFlow = v1; }

    vec2 v2 = vCoarse * 1.75;
    float e2 = candError(uv, v2);
    if (e2 < bestErr) { bestErr = e2; bestFlow = v2; }

    vec2 v3 = clamp(vCoarse * 0.65 + vFine, -maxShift, maxShift);
    float e3 = candError(uv, v3);
    if (e3 < bestErr) { bestErr = e3; bestFlow = v3; }

    float coherence = smoothstep(0.24, 0.035, bestErr);
    return bestFlow * coherence;
  }

  vec3 synthFrame(vec2 uv, out vec2 coherentCurrUv) {
    if (u_enableInterp < 0.5) {
      coherentCurrUv = uv;
      return sampleBest(u_currTex, uv);
    }

    vec2 bestFlow = estimateFlow(uv);
    vec2 uvFromPrev = clamp(uv - bestFlow * u_phase, vec2(0.0), vec2(1.0));
    vec2 uvFromCurr = clamp(uv + bestFlow * (1.0 - u_phase), vec2(0.0), vec2(1.0));
    coherentCurrUv = u_phase < 0.5 ? uvFromPrev : uvFromCurr;

    vec3 warpedPrev = sampleBest(u_prevTex, uvFromPrev);
    vec3 warpedCurr = sampleBest(u_currTex, uvFromCurr);
    float sad = abs(luma(warpedPrev - warpedCurr));
    float occlusionTrust = smoothstep(0.22, 0.03, sad);
    vec3 blended = mix(warpedPrev, warpedCurr, u_phase);
    vec3 sharpNearest = u_phase < 0.5 ? warpedPrev : warpedCurr;

    return mix(sharpNearest, blended, occlusionTrust * 0.92 + 0.08);
  }

  void main() {
    vec2 uv = clamp(v_texCoord, vec2(0.0), vec2(1.0));
    vec2 baseUv;
    vec3 center = synthFrame(uv, baseUv);

    // Highlight-Safe Contrast-Adaptive Super-Resolution (CAS)
    if (u_upscaleStrength > 0.01) {
      vec2 sx = vec2(u_texelSize.x, 0.0);
      vec2 sy = vec2(0.0, u_texelSize.y);

      vec3 nL = texture2D(u_currTex, clamp(baseUv - sx, vec2(0.0), vec2(1.0))).rgb;
      vec3 nR = texture2D(u_currTex, clamp(baseUv + sx, vec2(0.0), vec2(1.0))).rgb;
      vec3 nU = texture2D(u_currTex, clamp(baseUv - sy, vec2(0.0), vec2(1.0))).rgb;
      vec3 nD = texture2D(u_currTex, clamp(baseUv + sy, vec2(0.0), vec2(1.0))).rgb;

      vec3 crossBlur = (nL + nR + nU + nD) * 0.25;
      vec3 minRGB = min(min(nL, nR), min(nU, nD));
      vec3 maxRGB = max(max(nL, nR), max(nU, nD));

      if (u_highDetail > 0.5) {
        vec3 d1 = texture2D(u_currTex, clamp(baseUv - sx - sy, vec2(0.0), vec2(1.0))).rgb;
        vec3 d2 = texture2D(u_currTex, clamp(baseUv + sx - sy, vec2(0.0), vec2(1.0))).rgb;
        vec3 d3 = texture2D(u_currTex, clamp(baseUv - sx + sy, vec2(0.0), vec2(1.0))).rgb;
        vec3 d4 = texture2D(u_currTex, clamp(baseUv + sx + sy, vec2(0.0), vec2(1.0))).rgb;
        crossBlur = crossBlur * 0.65 + (d1 + d2 + d3 + d4) * 0.0875;
        minRGB = min(minRGB, min(min(d1, d2), min(d3, d4)));
        maxRGB = max(maxRGB, max(max(d1, d2), max(d3, d4)));
      }

      minRGB = min(minRGB, center);
      maxRGB = max(maxRGB, center);

      float centerLum = luma(center);
      float lMin = luma(minRGB);
      float lMax = luma(maxRGB);
      float casWeight = sqrt(clamp(min(lMin, 1.0 - lMax) / max(lMax, 0.0001), 0.0, 1.0));

      // Protect specular highlights & deep shadows from clipping or amplifying block noise
      float highlightProtect = smoothstep(0.98, 0.74, centerLum);
      float shadowProtect = smoothstep(0.02, 0.14, centerLum);

      vec3 detail = center - crossBlur;
      float detailMag = abs(luma(detail));
      float noiseGate = smoothstep(0.008, 0.036, detailMag);

      float adaptiveGain = u_upscaleStrength * (0.42 + 0.62 * casWeight) * noiseGate * highlightProtect * shadowProtect;
      float lDetail = luma(detail);
      vec3 reconstructed = center + vec3(lDetail) * adaptiveGain + (detail - vec3(lDetail)) * (adaptiveGain * 0.3);

      // Strict anti-ringing envelope keeps clean anime/live-action lines without halos
      vec3 clamped = clamp(reconstructed, minRGB - 0.012, maxRGB + 0.012);
      center = mix(reconstructed, clamped, 0.85);

      // User clarity slider boost (only when explicitly elevated)
      if (u_clarity > 0.01) {
        vec3 micro = center + (center - crossBlur) * (u_clarity * 0.34 * casWeight * highlightProtect);
        center = clamp(micro, minRGB - 0.02, maxRGB + 0.02);
      }
    }

    // Subtle filmic de-banding triangular dither breaks 8-bit dark-gradient macroblocking
    float dither = fract(sin(dot(uv * 256.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    center += vec3(dither * (0.6 / 255.0));

    // Precision linear color grade
    vec3 color = center * u_exposure;
    color = (color - 0.5) * u_contrast + 0.5;
    float lum = luma(clamp(color, 0.0, 1.0));
    color = mix(vec3(lum), color, u_saturation);

    gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
  }
`;

export class VideoEnhanceEngine {
  private gl: WebGLRenderingContext | null = null;
  private glCanvas: HTMLCanvasElement | null = null;
  private program: WebGLProgram | null = null;
  private quadBuf: WebGLBuffer | null = null;
  private slots = new Map<string, ClipTemporalSlot>();
  private videoTracking = new WeakMap<HTMLVideoElement, VideoFrameTracking>();
  private fallbackTex: WebGLTexture | null = null;

  private uniforms: {
    prevTex: WebGLUniformLocation | null;
    currTex: WebGLUniformLocation | null;
    texelSize: WebGLUniformLocation | null;
    srcDims: WebGLUniformLocation | null;
    phase: WebGLUniformLocation | null;
    enableInterp: WebGLUniformLocation | null;
    upscaleStrength: WebGLUniformLocation | null;
    highDetail: WebGLUniformLocation | null;
    exposure: WebGLUniformLocation | null;
    contrast: WebGLUniformLocation | null;
    saturation: WebGLUniformLocation | null;
    clarity: WebGLUniformLocation | null;
  } | null = null;

  constructor() {
    this.initWebGL();
  }

  private initWebGL() {
    if (typeof document === "undefined") return;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 1280;
      canvas.height = 720;
      const gl =
        (canvas.getContext("webgl2", {
          alpha: false,
          antialias: false,
          depth: false,
          stencil: false,
          preserveDrawingBuffer: false,
          powerPreference: "high-performance",
        }) as WebGLRenderingContext | null) ||
        (canvas.getContext("webgl", {
          alpha: false,
          antialias: false,
          depth: false,
          stencil: false,
          preserveDrawingBuffer: false,
          powerPreference: "high-performance",
        }) as WebGLRenderingContext | null);

      if (!gl) return;

      const compile = (type: number, src: string) => {
        const shader = gl.createShader(type);
        if (!shader) return null;
        gl.shaderSource(shader, src);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
          gl.deleteShader(shader);
          return null;
        }
        return shader;
      };

      const vs = compile(gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
      const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
      if (!vs || !fs) return;

      const prog = gl.createProgram();
      if (!prog) return;
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        gl.deleteProgram(prog);
        return;
      }

      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([
          -1, -1, 0, 1,
           1, -1, 1, 1,
          -1,  1, 0, 0,
           1,  1, 1, 0,
        ]),
        gl.STATIC_DRAW
      );

      const posLoc = gl.getAttribLocation(prog, "a_position");
      const uvLoc = gl.getAttribLocation(prog, "a_texCoord");
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(uvLoc);
      gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 16, 8);

      const fallbackTex = this.createTex(gl);
      if (fallbackTex) {
        gl.bindTexture(gl.TEXTURE_2D, fallbackTex);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          1,
          1,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          new Uint8Array([0, 0, 0, 255])
        );
      }

      this.gl = gl;
      this.glCanvas = canvas;
      this.program = prog;
      this.quadBuf = buf;
      this.fallbackTex = fallbackTex;
      this.uniforms = {
        prevTex: gl.getUniformLocation(prog, "u_prevTex"),
        currTex: gl.getUniformLocation(prog, "u_currTex"),
        texelSize: gl.getUniformLocation(prog, "u_texelSize"),
        srcDims: gl.getUniformLocation(prog, "u_srcDims"),
        phase: gl.getUniformLocation(prog, "u_phase"),
        enableInterp: gl.getUniformLocation(prog, "u_enableInterp"),
        upscaleStrength: gl.getUniformLocation(prog, "u_upscaleStrength"),
        highDetail: gl.getUniformLocation(prog, "u_highDetail"),
        exposure: gl.getUniformLocation(prog, "u_exposure"),
        contrast: gl.getUniformLocation(prog, "u_contrast"),
        saturation: gl.getUniformLocation(prog, "u_saturation"),
        clarity: gl.getUniformLocation(prog, "u_clarity"),
      };
    } catch {
      this.gl = null;
      this.glCanvas = null;
    }
  }

  private createTex(gl: WebGLRenderingContext): WebGLTexture | null {
    const tex = gl.createTexture();
    if (!tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return tex;
  }

  public trackVideoElement(vid: HTMLVideoElement, fallbackFps = 30): VideoFrameTracking {
    let tracking = this.videoTracking.get(vid);
    if (!tracking) {
      tracking = {
        presentedFrames: 0,
        lastMediaTime: -1,
        estFps: fallbackFps,
        hooked: false,
      };
      this.videoTracking.set(vid, tracking);
    }

    const rVfc = (
      vid as HTMLVideoElement & {
        requestVideoFrameCallback?: (
          cb: (now: number, meta: { mediaTime: number; presentedFrames: number }) => void
        ) => number;
      }
    ).requestVideoFrameCallback;

    if (!tracking.hooked && typeof rVfc === "function") {
      tracking.hooked = true;
      const sampleIntervals: number[] = [];
      const onFrame = (_now: number, meta: { mediaTime: number; presentedFrames: number }) => {
        const rec = this.videoTracking.get(vid);
        if (!rec) return;
        const delta = meta.mediaTime - rec.lastMediaTime;
        if (rec.lastMediaTime >= 0 && delta > 0.005 && delta < 0.25) {
          sampleIntervals.push(delta);
          if (sampleIntervals.length > 16) sampleIntervals.shift();
          const sorted = [...sampleIntervals].sort((a, b) => a - b);
          const medianDelta = sorted[Math.floor(sorted.length / 2)];
          if (medianDelta > 0.004) {
            rec.estFps = Math.max(10, Math.min(120, Math.round(1 / medianDelta)));
          }
        }
        rec.lastMediaTime = meta.mediaTime;
        rec.presentedFrames = meta.presentedFrames;
        try {
          rVfc.call(vid, onFrame);
        } catch {
          rec.hooked = false;
        }
      };
      try {
        rVfc.call(vid, onFrame);
      } catch {
        tracking.hooked = false;
      }
    }

    return tracking;
  }

  // Explicitly sample a freshly decoded video frame into the temporal ring buffer (used by export lookahead)
  public ingestVideoFrame(
    clipKey: string,
    vid: HTMLVideoElement,
    mediaTimeSec: number,
    fallbackFps = 30
  ) {
    const gl = this.gl;
    if (!gl || gl.isContextLost() || vid.readyState < 2 || vid.videoWidth <= 0) return;

    const tracking = this.trackVideoElement(vid, fallbackFps);
    const sourceFps = tracking.estFps || fallbackFps;
    let slot = this.slots.get(clipKey);
    if (!slot) {
      slot = {
        clipKey,
        prevTex: this.createTex(gl),
        currTex: this.createTex(gl),
        prevMediaTime: -1,
        currMediaTime: -1,
        estStepSec: 1 / Math.max(10, sourceFps),
        lastMediaTimeSeen: -1,
        lastPresentedCount: -1,
        measuredFps: sourceFps,
        hasValidPrev: false,
        hasValidCurr: false,
        width: vid.videoWidth,
        height: vid.videoHeight,
      };
      this.slots.set(clipKey, slot);
    }

    if (slot.width !== vid.videoWidth || slot.height !== vid.videoHeight) {
      slot.hasValidPrev = false;
      slot.hasValidCurr = false;
      slot.width = vid.videoWidth;
      slot.height = vid.videoHeight;
    }

    const presented = tracking.presentedFrames;
    const estStep = 1 / Math.max(10, sourceFps);
    slot.estStepSec = estStep;

    const isBigJump = slot.hasValidCurr && Math.abs(mediaTimeSec - slot.currMediaTime) > Math.max(0.32, estStep * 4.5);
    if (!slot.hasValidCurr || isBigJump) {
      if (slot.currTex) {
        gl.bindTexture(gl.TEXTURE_2D, slot.currTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, vid);
        slot.currMediaTime = mediaTimeSec;
        slot.lastMediaTimeSeen = mediaTimeSec;
        slot.lastPresentedCount = presented;
        slot.hasValidCurr = true;
        slot.hasValidPrev = false;
      }
      return;
    }

    const hasPresentedAdvance = presented > 0 && presented !== slot.lastPresentedCount;
    const hasTimeAdvance = mediaTimeSec - slot.currMediaTime >= estStep * 0.4;
    if (hasPresentedAdvance || (presented <= 0 && hasTimeAdvance)) {
      const oldPrev = slot.prevTex;
      slot.prevTex = slot.currTex;
      slot.currTex = oldPrev;
      slot.prevMediaTime = slot.currMediaTime;
      slot.hasValidPrev = true;

      if (!slot.currTex) slot.currTex = this.createTex(gl);
      if (slot.currTex) {
        gl.bindTexture(gl.TEXTURE_2D, slot.currTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, vid);
      }
      slot.currMediaTime = mediaTimeSec;
      slot.lastMediaTimeSeen = mediaTimeSec;
      slot.lastPresentedCount = presented;
    }
  }

  public getMeasuredFps(vid: HTMLVideoElement, fallbackFps = 30): number {
    const tracking = this.trackVideoElement(vid, fallbackFps);
    return tracking.estFps || fallbackFps;
  }

  public resetClipSlot(clipKey: string) {
    const slot = this.slots.get(clipKey);
    if (!slot) return;
    slot.hasValidPrev = false;
    slot.hasValidCurr = false;
    slot.prevMediaTime = -1;
    slot.currMediaTime = -1;
    slot.lastMediaTimeSeen = -1;
    slot.lastPresentedCount = -1;
  }

  public clearAllSlots() {
    if (this.gl) {
      for (const slot of this.slots.values()) {
        if (slot.prevTex) this.gl.deleteTexture(slot.prevTex);
        if (slot.currTex) this.gl.deleteTexture(slot.currTex);
      }
    }
    this.slots.clear();
  }

  public renderEnhancedSource(opts: EnhanceRenderOptions): {
    canvas: HTMLCanvasElement;
    metrics: ClipEnhancementMetrics;
  } | null {
    const gl = this.gl;
    const glCanvas = this.glCanvas;
    const prog = this.program;
    const u = this.uniforms;
    if (!gl || !glCanvas || !prog || !u || gl.isContextLost()) {
      return null;
    }

    const profile = detectDeviceProfile();
    const outW = Math.min(profile.maxTextureSize, Math.max(16, Math.round(opts.canvasWidth)));
    const outH = Math.min(profile.maxTextureSize, Math.max(16, Math.round(opts.canvasHeight)));
    if (glCanvas.width !== outW || glCanvas.height !== outH) {
      glCanvas.width = outW;
      glCanvas.height = outH;
    }

    const clarityVal = opts.bypassAllEdits ? 0 : opts.grade.clarity ?? 0;
    let sourceFps = opts.declaredFps ?? 30;
    let vidMediaTime = opts.sourceTimelineSec;

    if (opts.sourceType === "video") {
      const vid = opts.sourceEl as HTMLVideoElement;
      const tracking = this.trackVideoElement(vid, sourceFps);
      sourceFps = tracking.estFps || sourceFps;
      vidMediaTime = Number.isFinite(vid.currentTime) ? vid.currentTime : opts.sourceTimelineSec;
      this.ingestVideoFrame(opts.clipKey, vid, vidMediaTime, sourceFps);
    } else {
      // Static image frame upload
      let slot = this.slots.get(opts.clipKey);
      if (!slot) {
        slot = {
          clipKey: opts.clipKey,
          prevTex: this.createTex(gl),
          currTex: this.createTex(gl),
          prevMediaTime: 0,
          currMediaTime: 0,
          estStepSec: 1 / 30,
          lastMediaTimeSeen: 0,
          lastPresentedCount: -1,
          measuredFps: 30,
          hasValidPrev: false,
          hasValidCurr: false,
          width: opts.sourceWidth,
          height: opts.sourceHeight,
        };
        this.slots.set(opts.clipKey, slot);
      }
      if (!slot.hasValidCurr && slot.currTex) {
        gl.bindTexture(gl.TEXTURE_2D, slot.currTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, opts.sourceEl);
        slot.hasValidCurr = true;
      }
    }

    // Calibrate enhancement intensity directly against user's selected Export Target Resolution & FPS
    const metrics = computeClipEnhancementMetrics({
      sourceWidth: opts.sourceWidth,
      sourceHeight: opts.sourceHeight,
      sourceFps,
      targetWidth: opts.targetQualityWidth,
      targetHeight: opts.targetQualityHeight,
      targetFps: opts.targetFps,
      autoEnhanceEnabled: opts.autoEnhanceEnabled && !opts.bypassAllEdits,
      clarityVal,
    });

    const slot = this.slots.get(opts.clipKey);
    let enableInterp = 0;
    let phase = 1;

    if (
      !opts.bypassAllEdits &&
      opts.sourceType === "video" &&
      metrics.frameBoostStrength > 0.05 &&
      slot &&
      slot.hasValidPrev &&
      slot.hasValidCurr
    ) {
      const span = slot.currMediaTime - slot.prevMediaTime;
      if (span > 0.004 && span < 0.25) {
        enableInterp = 1;
        if (
          opts.sourceTimelineSec >= slot.prevMediaTime - 0.004 &&
          opts.sourceTimelineSec <= slot.currMediaTime + 0.004
        ) {
          // Exact bracketed bidirectional optical interpolation between prev and curr frames
          phase = Math.max(0, Math.min(1, (opts.sourceTimelineSec - slot.prevMediaTime) / span));
        } else {
          // Live playback sub-frame phase between decoded frames
          const rawAhead = Math.max(0, opts.sourceTimelineSec - slot.currMediaTime);
          phase = Math.max(0.12, Math.min(1, 0.55 + (rawAhead / span) * 0.45));
        }
      }
    }

    gl.viewport(0, 0, outW, outH);
    gl.useProgram(prog);
    if (this.quadBuf) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    }

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, slot?.prevTex ?? this.fallbackTex);
    gl.uniform1i(u.prevTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, slot?.currTex ?? this.fallbackTex);
    gl.uniform1i(u.currTex, 1);

    const safeW = Math.max(1, opts.sourceWidth);
    const safeH = Math.max(1, opts.sourceHeight);
    gl.uniform2f(u.texelSize, 1 / safeW, 1 / safeH);
    gl.uniform2f(u.srcDims, safeW, safeH);
    gl.uniform1f(u.phase, phase);
    gl.uniform1f(u.enableInterp, enableInterp);
    gl.uniform1f(
      u.upscaleStrength,
      opts.bypassAllEdits ? 0 : metrics.upscaleStrength
    );
    gl.uniform1f(
      u.highDetail,
      opts.isExportMode || profile.recommendedDetailQuality === "high" ? 1 : 0
    );

    const g = opts.grade;
    const exposureMul = opts.bypassAllEdits ? 1 : Math.max(0.25, 1 + g.exposure * 0.012);
    const contrastMul = opts.bypassAllEdits
      ? 1
      : Math.max(0.5, (g.contrast + clarityVal * 0.05) / 100);
    const satMul = opts.bypassAllEdits ? 1 : Math.max(0, g.saturation / 100);
    const clarityNormalized = opts.bypassAllEdits ? 0 : Math.max(0, clarityVal / 100);

    gl.uniform1f(u.exposure, exposureMul);
    gl.uniform1f(u.contrast, contrastMul);
    gl.uniform1f(u.saturation, satMul);
    gl.uniform1f(u.clarity, clarityNormalized);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    return {
      canvas: glCanvas,
      metrics,
    };
  }

  public dispose() {
    this.clearAllSlots();
    if (this.gl) {
      if (this.fallbackTex) this.gl.deleteTexture(this.fallbackTex);
      if (this.quadBuf) this.gl.deleteBuffer(this.quadBuf);
      if (this.program) this.gl.deleteProgram(this.program);
      const loseCtx = this.gl.getExtension("WEBGL_lose_context");
      loseCtx?.loseContext();
    }
    this.gl = null;
    this.glCanvas = null;
    this.program = null;
  }
}

export interface WebCodecsExportSupport {
  supported: boolean;
  videoCodec: string;
  muxerVideoCodec: "V_VP9" | "V_VP8";
  hardwareAcceleration: "prefer-hardware" | "no-preference" | "prefer-software";
  videoBitsPerSecond: number;
  decodeRate: number;
  useVariableBitrate: boolean;
}

export async function probeOptimalExportConfigs(params: {
  width: number;
  height: number;
  fps: number;
  targetBitsPerSecond: number;
  profile: DeviceHardwareProfile;
}): Promise<WebCodecsExportSupport[]> {
  const { width, height, fps, targetBitsPerSecond, profile } = params;

  if (!profile.supportsWebCodecs || typeof VideoEncoder === "undefined") {
    return [];
  }

  const adjustedBitrate =
    profile.platform === "mobile" && profile.gpuTier === "compact"
      ? Math.round(targetBitsPerSecond * 0.88)
      : targetBitsPerSecond;

  const decodeRate =
    profile.platform === "mobile"
      ? height >= 2160 || fps >= 60
        ? 0.5
        : 0.75
      : profile.gpuTier === "ultra" && height <= 1080
        ? 1.5
        : 1.0;

  const maxDim = Math.max(width, height);
  const vp9Candidates =
    maxDim >= 3840
      ? ["vp09.00.51.08", "vp09.00.50.08", "vp09.00.41.08"]
      : maxDim >= 1920 || fps >= 60
        ? ["vp09.00.41.08", "vp09.00.40.08", "vp09.00.50.08"]
        : ["vp09.00.31.08", "vp09.00.40.08", "vp09.00.41.08"];

  const attempts: Array<{
    codec: string;
    muxerCodec: "V_VP9" | "V_VP8";
    hw: "prefer-hardware" | "no-preference" | "prefer-software";
  }> = [];

  if (profile.platform === "desktop") {
    attempts.push({ codec: vp9Candidates[0], muxerCodec: "V_VP9", hw: "prefer-hardware" });
  }
  for (const vp9 of vp9Candidates) {
    attempts.push({ codec: vp9, muxerCodec: "V_VP9", hw: "no-preference" });
  }
  for (const vp9 of vp9Candidates) {
    attempts.push({ codec: vp9, muxerCodec: "V_VP9", hw: "prefer-software" });
  }
  attempts.push({ codec: "vp8", muxerCodec: "V_VP8", hw: "no-preference" });
  attempts.push({ codec: "vp8", muxerCodec: "V_VP8", hw: "prefer-software" });

  const supportedConfigs: WebCodecsExportSupport[] = [];
  const seenKeys = new Set<string>();

  for (const attempt of attempts) {
    const key = `${attempt.codec}|${attempt.hw}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    for (const tryVbr of [true, false]) {
      try {
        const cfg: VideoEncoderConfig = {
          codec: attempt.codec,
          width,
          height,
          bitrate: adjustedBitrate,
          framerate: fps,
          latencyMode: "quality",
          hardwareAcceleration: attempt.hw,
          ...(tryVbr ? { bitrateMode: "variable" as const } : {}),
        };
        const check = await VideoEncoder.isConfigSupported(cfg);
        if (check.supported) {
          supportedConfigs.push({
            supported: true,
            videoCodec: attempt.codec,
            muxerVideoCodec: attempt.muxerCodec,
            hardwareAcceleration: attempt.hw,
            videoBitsPerSecond: adjustedBitrate,
            decodeRate,
            useVariableBitrate: tryVbr,
          });
          break;
        }
      } catch {
        // Retry without bitrateMode or advance to next codec
      }
    }
  }

  return supportedConfigs;
}

export async function probeOptimalExportConfig(params: {
  width: number;
  height: number;
  fps: number;
  targetBitsPerSecond: number;
  profile: DeviceHardwareProfile;
}): Promise<WebCodecsExportSupport> {
  const list = await probeOptimalExportConfigs(params);
  if (list.length > 0) return list[0];
  return {
    supported: false,
    videoCodec: "vp8",
    muxerVideoCodec: "V_VP8",
    hardwareAcceleration: "no-preference",
    videoBitsPerSecond: params.targetBitsPerSecond,
    decodeRate: 1,
    useVariableBitrate: false,
  };
}
