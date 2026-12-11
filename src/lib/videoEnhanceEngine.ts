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
  // Only synthesize interpolated sub-frames when boosting >= 1.35x source FPS (e.g. 24/30 -> 60fps);
  // keep 24/30 -> 30fps exports 100% single-frame crystal-sharp with zero motion-blend blur
  if (autoEnhanceEnabled && isLowFps && targetFps / safeSrcFps >= 1.35) {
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
  uniform float u_skipGrade;
  uniform float u_exposure;
  uniform float u_contrast;
  uniform float u_saturation;
  uniform float u_clarity;

  varying vec2 v_texCoord;

  float luma(vec3 c) {
    return dot(c, vec3(0.2126, 0.7152, 0.0722));
  }

  // Normalized 5-tap GPU Catmull-Rom bicubic interpolation with tight overshoot guard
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
    return clamp(result, localMin - 0.012, localMax + 0.012);
  }

  vec3 sampleBest(sampler2D tex, vec2 uv) {
    if (u_highDetail > 0.5 || u_upscaleStrength > 0.2) {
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

    float coherence = smoothstep(0.22, 0.03, bestErr);
    return bestFlow * coherence;
  }

  vec3 synthFrame(vec2 uv, out vec2 coherentCurrUv) {
    if (u_enableInterp < 0.5 || u_phase < 0.14 || u_phase > 0.86) {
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
    float occlusionTrust = smoothstep(0.09, 0.015, sad);
    vec3 blended = mix(warpedPrev, warpedCurr, u_phase);
    vec3 sharpNearest = u_phase < 0.5 ? warpedPrev : warpedCurr;

    return mix(sharpNearest, blended, occlusionTrust * 0.9 + 0.1);
  }

  void main() {
    vec2 uv = clamp(v_texCoord, vec2(0.0), vec2(1.0));
    vec2 baseUv;
    vec3 center = synthFrame(uv, baseUv);

    // Source-Space Contrast-Adaptive Super-Resolution (CAS)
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

      float highlightProtect = smoothstep(0.98, 0.74, centerLum);
      float shadowProtect = smoothstep(0.02, 0.14, centerLum);

      vec3 detail = center - crossBlur;
      float detailMag = abs(luma(detail));
      float noiseGate = smoothstep(0.006, 0.03, detailMag);

      float adaptiveGain = u_upscaleStrength * (0.48 + 0.68 * casWeight) * noiseGate * highlightProtect * shadowProtect;
      float lDetail = luma(detail);
      vec3 reconstructed = center + vec3(lDetail) * adaptiveGain + (detail - vec3(lDetail)) * (adaptiveGain * 0.35);

      vec3 clamped = clamp(reconstructed, minRGB - 0.015, maxRGB + 0.015);
      center = mix(reconstructed, clamped, 0.78);
    }

    if (u_skipGrade > 0.5) {
      gl_FragColor = vec4(clamp(center, 0.0, 1.0), 1.0);
      return;
    }

    float dither = fract(sin(dot(uv * 256.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    center += vec3(dither * (0.6 / 255.0));

    vec3 color = center * u_exposure;
    color = (color - 0.5) * u_contrast + 0.5;
    float lum = luma(clamp(color, 0.0, 1.0));
    color = mix(vec3(lum), color, u_saturation);

    gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
  }
`;

// Pass 2 (Output-Space Super-Resolution @ Full Target Width x Height):
// 1. Directional Edge Thinning (Anime4K / Warp-Sharpen contour lock collapses wide blur slopes into 1px crisp edges)
// 2. Multi-Radius Output-Space Unsharp Deconvolution (1.0px micro-crispness + 2.4px structure recovery)
// 3. Highlight & Shadow Safe Envelope (prevents halos, clipping, or noise amplification)
// 4. Precision Color Grade + Triangular De-Banding Dither
const PASS2_FRAGMENT_SHADER_SRC = `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform sampler2D u_pass1Tex;
  uniform vec2 u_outTexelSize;
  uniform float u_refineStrength;
  uniform float u_clarity;
  uniform float u_exposure;
  uniform float u_contrast;
  uniform float u_saturation;

  varying vec2 v_texCoord;

  float luma(vec3 c) {
    return dot(c, vec3(0.2126, 0.7152, 0.0722));
  }

  vec3 tap(vec2 uv) {
    return texture2D(u_pass1Tex, clamp(uv, vec2(0.0), vec2(1.0))).rgb;
  }

  void main() {
    vec2 uv = clamp(v_texCoord, vec2(0.0), vec2(1.0));
    vec2 px = u_outTexelSize;

    vec3 c  = tap(uv);
    vec3 tl = tap(uv + vec2(-px.x, -px.y));
    vec3 t  = tap(uv + vec2( 0.0,  -px.y));
    vec3 tr = tap(uv + vec2( px.x, -px.y));
    vec3 l  = tap(uv + vec2(-px.x,  0.0));
    vec3 r  = tap(uv + vec2( px.x,  0.0));
    vec3 bl = tap(uv + vec2(-px.x,  px.y));
    vec3 b  = tap(uv + vec2( 0.0,   px.y));
    vec3 br = tap(uv + vec2( px.x,  px.y));

    if (u_refineStrength > 0.01 || u_clarity > 0.01) {
      float lumTL = luma(tl); float lumT = luma(t); float lumTR = luma(tr);
      float lumL  = luma(l);  float lumC = luma(c); float lumR  = luma(r);
      float lumBL = luma(bl); float lumB = luma(b); float lumBR = luma(br);

      // 1. Directional Edge-Normal Contour Lock (sharpens soft blurred slopes cleanly with zero jaggies)
      float gx = (lumTR + 2.0 * lumR + lumBR) - (lumTL + 2.0 * lumL + lumBL);
      float gy = (lumBL + 2.0 * lumB + lumBR) - (lumTL + 2.0 * lumT + lumTR);
      float gradMag = length(vec2(gx, gy));

      float highlightProtect = smoothstep(0.98, 0.72, lumC);
      float shadowProtect = smoothstep(0.015, 0.11, lumC);

      if (gradMag > 0.035 && u_refineStrength > 0.05) {
        vec2 dir = (vec2(gx, gy) / gradMag) * px * (1.1 + u_refineStrength * 0.55);
        vec3 pPos = tap(uv + dir);
        vec3 pNeg = tap(uv - dir);
        float lPos = luma(pPos);
        float lNeg = luma(pNeg);
        float span = abs(lPos - lNeg);
        if (span > 0.025) {
          vec3 targetPole = abs(lumC - lPos) < abs(lumC - lNeg) ? pPos : pNeg;
          float midRatio = 1.0 - abs(2.0 * ((lumC - min(lPos, lNeg)) / span) - 1.0);
          float warpWeight = clamp(midRatio * u_refineStrength * 0.42 * highlightProtect, 0.0, 0.42);
          c = mix(c, targetPole, warpWeight);
        }
      }

      // 2. Multi-Radius Output-Resolution Deconvolution (1px fine ink/hair + 2.4px macro-texture clarity)
      vec3 blur1 = (t + b + l + r) * 0.25;
      vec3 blur2 = (
        tap(uv + vec2( px.x * 2.4, 0.0)) +
        tap(uv + vec2(-px.x * 2.4, 0.0)) +
        tap(uv + vec2(0.0,  px.y * 2.4)) +
        tap(uv + vec2(0.0, -px.y * 2.4))
      ) * 0.25;

      vec3 fineDetail = c - blur1;
      vec3 structDetail = c - blur2;

      float detailEnergy = abs(luma(fineDetail)) + abs(luma(structDetail)) * 0.55;
      float noiseGate = smoothstep(0.005, 0.028, detailEnergy);

      vec3 localMin = min(min(min(tl, tr), min(bl, br)), min(min(t, b), min(l, r)));
      vec3 localMax = max(max(max(tl, tr), max(bl, br)), max(max(t, b), max(l, r)));
      localMin = min(localMin, c);
      localMax = max(localMax, c);

      float fineGain = (u_refineStrength * 0.72 + u_clarity * 0.45) * noiseGate * highlightProtect * shadowProtect;
      float structGain = (u_refineStrength * 0.28 + u_clarity * 0.34) * noiseGate * highlightProtect * shadowProtect;

      float lFine = luma(fineDetail);
      float lStruct = luma(structDetail);
      vec3 sharpened = c
        + vec3(lFine) * fineGain + (fineDetail - vec3(lFine)) * (fineGain * 0.32)
        + vec3(lStruct) * structGain + (structDetail - vec3(lStruct)) * (structGain * 0.28);

      vec3 envelope = clamp(sharpened, localMin - 0.022, localMax + 0.022);
      c = mix(sharpened, envelope, 0.8);
    }

    // Subtle filmic dither prevents 8-bit sky banding
    float dither = fract(sin(dot(uv * 512.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    c += vec3(dither * (0.55 / 255.0));

    // Precision linear color grade
    vec3 color = c * u_exposure;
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
  private refineProgram: WebGLProgram | null = null;
  private quadBuf: WebGLBuffer | null = null;
  private fboQuadBuf: WebGLBuffer | null = null;
  private fbo: WebGLFramebuffer | null = null;
  private fboTex: WebGLTexture | null = null;
  private fboW = 0;
  private fboH = 0;
  private posLoc1 = 0;
  private uvLoc1 = 1;
  private posLoc2 = 0;
  private uvLoc2 = 1;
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
    skipGrade: WebGLUniformLocation | null;
    exposure: WebGLUniformLocation | null;
    contrast: WebGLUniformLocation | null;
    saturation: WebGLUniformLocation | null;
    clarity: WebGLUniformLocation | null;
  } | null = null;

  private refineUniforms: {
    pass1Tex: WebGLUniformLocation | null;
    outTexelSize: WebGLUniformLocation | null;
    refineStrength: WebGLUniformLocation | null;
    clarity: WebGLUniformLocation | null;
    exposure: WebGLUniformLocation | null;
    contrast: WebGLUniformLocation | null;
    saturation: WebGLUniformLocation | null;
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

      const linkProg = (vsSrc: string, fsSrc: string) => {
        const vs = compile(gl.VERTEX_SHADER, vsSrc);
        const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
        if (!vs || !fs) return null;
        const p = gl.createProgram();
        if (!p) return null;
        gl.attachShader(p, vs);
        gl.attachShader(p, fs);
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
          gl.deleteProgram(p);
          return null;
        }
        return p;
      };

      const prog = linkProg(VERTEX_SHADER_SRC, FRAGMENT_SHADER_SRC);
      if (!prog) return;

      const refineProg = linkProg(VERTEX_SHADER_SRC, PASS2_FRAGMENT_SHADER_SRC);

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

      const fboBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, fboBuf);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([
          -1, -1, 0, 0,
           1, -1, 1, 0,
          -1,  1, 0, 1,
           1,  1, 1, 1,
        ]),
        gl.STATIC_DRAW
      );

      this.posLoc1 = gl.getAttribLocation(prog, "a_position");
      this.uvLoc1 = gl.getAttribLocation(prog, "a_texCoord");
      if (refineProg) {
        this.posLoc2 = gl.getAttribLocation(refineProg, "a_position");
        this.uvLoc2 = gl.getAttribLocation(refineProg, "a_texCoord");
      }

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
      this.refineProgram = refineProg;
      this.quadBuf = buf;
      this.fboQuadBuf = fboBuf;
      this.fbo = gl.createFramebuffer();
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
        skipGrade: gl.getUniformLocation(prog, "u_skipGrade"),
        exposure: gl.getUniformLocation(prog, "u_exposure"),
        contrast: gl.getUniformLocation(prog, "u_contrast"),
        saturation: gl.getUniformLocation(prog, "u_saturation"),
        clarity: gl.getUniformLocation(prog, "u_clarity"),
      };
      if (refineProg) {
        this.refineUniforms = {
          pass1Tex: gl.getUniformLocation(refineProg, "u_pass1Tex"),
          outTexelSize: gl.getUniformLocation(refineProg, "u_outTexelSize"),
          refineStrength: gl.getUniformLocation(refineProg, "u_refineStrength"),
          clarity: gl.getUniformLocation(refineProg, "u_clarity"),
          exposure: gl.getUniformLocation(refineProg, "u_exposure"),
          contrast: gl.getUniformLocation(refineProg, "u_contrast"),
          saturation: gl.getUniformLocation(refineProg, "u_saturation"),
        };
      }
    } catch {
      this.gl = null;
      this.glCanvas = null;
    }
  }

  private ensureFbo(gl: WebGLRenderingContext, w: number, h: number): boolean {
    if (!this.fbo || !this.refineProgram || !this.refineUniforms) return false;
    if (this.fboTex && this.fboW === w && this.fboH === h) return true;

    if (!this.fboTex) {
      this.fboTex = this.createTex(gl);
    }
    if (!this.fboTex) return false;

    gl.bindTexture(gl.TEXTURE_2D, this.fboTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fboTex, 0);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!complete) return false;

    this.fboW = w;
    this.fboH = h;
    return true;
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

    const g = opts.grade;
    const exposureMul = opts.bypassAllEdits ? 1 : Math.max(0.25, 1 + g.exposure * 0.012);
    const contrastMul = opts.bypassAllEdits
      ? 1
      : Math.max(0.5, (g.contrast + clarityVal * 0.05) / 100);
    const satMul = opts.bypassAllEdits ? 1 : Math.max(0, g.saturation / 100);
    const clarityNormalized = opts.bypassAllEdits ? 0 : Math.max(0, clarityVal / 100);
    const upscaleVal = opts.bypassAllEdits ? 0 : metrics.upscaleStrength;

    // Run 2-Pass Super-Resolution (Pass 1 FBO -> Pass 2 Output-Space Edge Reconstruction) when enhancing/exporting
    const useTwoPass =
      !opts.bypassAllEdits &&
      (upscaleVal > 0.05 || clarityNormalized > 0.05) &&
      this.ensureFbo(gl, outW, outH);

    gl.bindFramebuffer(gl.FRAMEBUFFER, useTwoPass ? this.fbo : null);
    gl.viewport(0, 0, outW, outH);
    gl.useProgram(prog);
    if (this.quadBuf) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
      gl.enableVertexAttribArray(this.posLoc1);
      gl.vertexAttribPointer(this.posLoc1, 2, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(this.uvLoc1);
      gl.vertexAttribPointer(this.uvLoc1, 2, gl.FLOAT, false, 16, 8);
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
    gl.uniform1f(u.upscaleStrength, upscaleVal);
    gl.uniform1f(
      u.highDetail,
      opts.isExportMode || profile.recommendedDetailQuality === "high" ? 1 : 0
    );
    gl.uniform1f(u.skipGrade, useTwoPass ? 1 : 0);
    gl.uniform1f(u.exposure, exposureMul);
    gl.uniform1f(u.contrast, contrastMul);
    gl.uniform1f(u.saturation, satMul);
    gl.uniform1f(u.clarity, clarityNormalized);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    if (useTwoPass && this.refineProgram && this.refineUniforms && this.fboTex) {
      const ru = this.refineUniforms;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, outW, outH);
      gl.useProgram(this.refineProgram);
      if (this.fboQuadBuf) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.fboQuadBuf);
        gl.enableVertexAttribArray(this.posLoc2);
        gl.vertexAttribPointer(this.posLoc2, 2, gl.FLOAT, false, 16, 0);
        gl.enableVertexAttribArray(this.uvLoc2);
        gl.vertexAttribPointer(this.uvLoc2, 2, gl.FLOAT, false, 16, 8);
      }

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fboTex);
      gl.uniform1i(ru.pass1Tex, 0);
      gl.uniform2f(ru.outTexelSize, 1 / outW, 1 / outH);
      gl.uniform1f(ru.refineStrength, opts.isExportMode ? Math.min(1, Math.max(0.68, upscaleVal)) : upscaleVal * 0.85);
      gl.uniform1f(ru.clarity, clarityNormalized);
      gl.uniform1f(ru.exposure, exposureMul);
      gl.uniform1f(ru.contrast, contrastMul);
      gl.uniform1f(ru.saturation, satMul);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    return {
      canvas: glCanvas,
      metrics,
    };
  }

  public dispose() {
    this.clearAllSlots();
    if (this.gl) {
      if (this.fboTex) this.gl.deleteTexture(this.fboTex);
      if (this.fbo) this.gl.deleteFramebuffer(this.fbo);
      if (this.fallbackTex) this.gl.deleteTexture(this.fallbackTex);
      if (this.quadBuf) this.gl.deleteBuffer(this.quadBuf);
      if (this.fboQuadBuf) this.gl.deleteBuffer(this.fboQuadBuf);
      if (this.program) this.gl.deleteProgram(this.program);
      if (this.refineProgram) this.gl.deleteProgram(this.refineProgram);
      const loseCtx = this.gl.getExtension("WEBGL_lose_context");
      loseCtx?.loseContext();
    }
    this.gl = null;
    this.glCanvas = null;
    this.program = null;
    this.refineProgram = null;
    this.fbo = null;
    this.fboTex = null;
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
      ? Math.round(targetBitsPerSecond * 0.94)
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
  const pixelCount = width * height;
  const vp9Candidates =
    pixelCount >= 2_500_000 || maxDim >= 2560
      ? ["vp09.00.51.08", "vp09.00.50.08", "vp09.00.41.08"]
      : pixelCount >= 1_500_000 || maxDim >= 1920 || fps >= 60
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
