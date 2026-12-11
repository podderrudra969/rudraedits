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
  targetWidth: number;
  targetHeight: number;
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
      // Ignore probe error on headless/restricted browsers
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
  const isLowQuality = safeSrcH < 720 || resRatio > 1.2;
  const isLowFps = safeSrcFps < targetFps - 2;

  let upscaleStrength = 0;
  if (autoEnhanceEnabled) {
    if (safeSrcH < 540 || resRatio >= 1.8) {
      upscaleStrength = 0.92;
    } else if (safeSrcH < 720 || resRatio >= 1.3) {
      upscaleStrength = 0.68;
    } else if (resRatio > 1.05) {
      upscaleStrength = 0.42;
    } else {
      // Gentle clean micro-detail restoration even for native clips
      upscaleStrength = 0.22;
    }
  }
  upscaleStrength = Math.min(1, Math.max(upscaleStrength, (clarityVal / 100) * 0.9));

  let frameBoostStrength = 0;
  if (autoEnhanceEnabled && isLowFps) {
    const fpsGap = Math.max(0, targetFps - safeSrcFps);
    frameBoostStrength = Math.min(1, 0.45 + (fpsGap / Math.max(15, targetFps)) * 0.55);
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
  attribute vec2 a_position;
  attribute vec2 a_texCoord;
  varying vec2 v_texCoord;
  void main() {
    gl_Position = vec4(a_position, 0.0, 1.0);
    v_texCoord = a_texCoord;
  }
`;

// Single-pass GPU shader:
// 1. Local Optical Flow Motion-Compensated Frame Synthesis (prevTex <-> currTex)
// 2. Noise-gated Edge-Aware Super-Resolution Unsharp Reconstruction
// 3. Anti-ringing clamp + Precision Color Grading (exposure, contrast, saturation, clarity)
const FRAGMENT_SHADER_SRC = `
  precision mediump float;

  uniform sampler2D u_prevTex;
  uniform sampler2D u_currTex;
  uniform vec2 u_texelSize;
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

  vec3 sampleBicubicSoft(sampler2D tex, vec2 uv) {
    vec2 dx = vec2(u_texelSize.x, 0.0);
    vec2 dy = vec2(0.0, u_texelSize.y);
    vec3 c  = texture2D(tex, uv).rgb;
    vec3 l  = texture2D(tex, uv - dx).rgb;
    vec3 r  = texture2D(tex, uv + dx).rgb;
    vec3 u  = texture2D(tex, uv - dy).rgb;
    vec3 d  = texture2D(tex, uv + dy).rgb;
    return c * 0.6 + (l + r + u + d) * 0.1;
  }

  vec3 synthFrame(vec2 uv) {
    vec3 currC = texture2D(u_currTex, uv).rgb;
    if (u_enableInterp < 0.5) {
      return currC;
    }

    vec3 prevC = texture2D(u_prevTex, uv).rgb;
    float lp = luma(prevC);
    float lc = luma(currC);
    float dt = lc - lp;

    // If frames are identical or very small change, simple crisp blend avoids micro-jitter
    if (abs(dt) < 0.012) {
      return mix(prevC, currC, u_phase);
    }

    // Single-pass Lucas-Kanade gradient optical flow displacement
    vec2 dx = vec2(u_texelSize.x * 1.5, 0.0);
    vec2 dy = vec2(0.0, u_texelSize.y * 1.5);

    float pGradX = luma(texture2D(u_prevTex, uv + dx).rgb) - luma(texture2D(u_prevTex, uv - dx).rgb);
    float pGradY = luma(texture2D(u_prevTex, uv + dy).rgb) - luma(texture2D(u_prevTex, uv - dy).rgb);
    float cGradX = luma(texture2D(u_currTex, uv + dx).rgb) - luma(texture2D(u_currTex, uv - dx).rgb);
    float cGradY = luma(texture2D(u_currTex, uv + dy).rgb) - luma(texture2D(u_currTex, uv - dy).rgb);

    vec2 grad = 0.5 * vec2(pGradX + cGradX, pGradY + cGradY);
    float gradMag2 = dot(grad, grad);

    // Compute motion vector in UV space clamped to safe local window (~6 source pixels)
    vec2 rawFlow = (-dt * grad) / (gradMag2 + 0.014);
    vec2 maxShift = u_texelSize * 6.0;
    vec2 flow = clamp(rawFlow * (u_texelSize * 2.2), -maxShift, maxShift);

    vec2 uvFromPrev = clamp(uv + flow * u_phase, vec2(0.0), vec2(1.0));
    vec2 uvFromCurr = clamp(uv - flow * (1.0 - u_phase), vec2(0.0), vec2(1.0));

    vec3 warpedPrev = texture2D(u_prevTex, uvFromPrev).rgb;
    vec3 warpedCurr = texture2D(u_currTex, uvFromCurr).rgb;

    // Occlusion confidence check: protect crisp moving edges from ghosting
    float diff = length(warpedPrev - warpedCurr);
    float coherentBlend = smoothstep(0.32, 0.06, diff);
    vec3 blended = mix(warpedPrev, warpedCurr, u_phase);
    vec3 nearest = u_phase < 0.5 ? warpedPrev : warpedCurr;

    return mix(nearest, blended, coherentBlend * 0.85 + 0.15);
  }

  void main() {
    vec2 uv = clamp(v_texCoord, vec2(0.0), vec2(1.0));
    vec3 center = synthFrame(uv);

    // Super-Resolution detail reconstruction & noise-gated sharpening
    if (u_upscaleStrength > 0.01) {
      vec2 sx = vec2(u_texelSize.x, 0.0);
      vec2 sy = vec2(0.0, u_texelSize.y);

      vec3 n1 = synthFrame(uv - sx);
      vec3 n2 = synthFrame(uv + sx);
      vec3 n3 = synthFrame(uv - sy);
      vec3 n4 = synthFrame(uv + sy);

      vec3 blur4 = (n1 + n2 + n3 + n4) * 0.25;
      vec3 neighborMin = min(min(n1, n2), min(n3, n4));
      vec3 neighborMax = max(max(n1, n2), max(n3, n4));
      neighborMin = min(neighborMin, center);
      neighborMax = max(neighborMax, center);

      if (u_highDetail > 0.5) {
        vec3 d1 = synthFrame(uv - sx - sy);
        vec3 d2 = synthFrame(uv + sx - sy);
        vec3 d3 = synthFrame(uv - sx + sy);
        vec3 d4 = synthFrame(uv + sx + sy);
        blur4 = blur4 * 0.65 + (d1 + d2 + d3 + d4) * 0.0875;
      }

      vec3 detail = center - blur4;
      float detailLuma = abs(luma(detail));

      // Noise floor gate suppresses JPEG/MP4 block artifact amplification
      float noiseGate = smoothstep(0.008, 0.045, detailLuma);
      float sharpGain = u_upscaleStrength * 1.45 * noiseGate;

      // Preserve luma crispness cleanly while lightly restoring chroma
      float lDetail = luma(detail);
      vec3 enhanced = center + vec3(lDetail) * sharpGain + (detail - vec3(lDetail)) * (sharpGain * 0.45);

      // Soft anti-ringing clamp
      vec3 clamped = clamp(enhanced, neighborMin - 0.035, neighborMax + 0.035);
      center = mix(enhanced, clamped, 0.72);

      // Subtle shadow/compression de-band local clarity
      if (u_clarity > 0.01) {
        vec3 localContrast = center + (center - blur4) * (u_clarity * 0.45);
        center = clamp(localContrast, 0.0, 1.0);
      }
    }

    // Precision color grade (exposure, contrast, saturation)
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
      // Fullscreen quad with standard WebGL bottom-up texture upload flipped to top-down via texCoord V=1..0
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
    const outW = Math.min(profile.maxTextureSize, Math.max(16, Math.round(opts.targetWidth)));
    const outH = Math.min(profile.maxTextureSize, Math.max(16, Math.round(opts.targetHeight)));
    if (glCanvas.width !== outW || glCanvas.height !== outH) {
      glCanvas.width = outW;
      glCanvas.height = outH;
    }

    const clarityVal = opts.bypassAllEdits ? 0 : opts.grade.clarity ?? 0;
    let sourceFps = opts.declaredFps ?? 30;
    let presentedCount = -1;
    let vidMediaTime = opts.sourceTimelineSec;

    if (opts.sourceType === "video") {
      const vid = opts.sourceEl as HTMLVideoElement;
      const tracking = this.trackVideoElement(vid, sourceFps);
      sourceFps = tracking.estFps || sourceFps;
      presentedCount = tracking.presentedFrames;
      vidMediaTime = Number.isFinite(vid.currentTime) ? vid.currentTime : opts.sourceTimelineSec;
    }

    const metrics = computeClipEnhancementMetrics({
      sourceWidth: opts.sourceWidth,
      sourceHeight: opts.sourceHeight,
      sourceFps,
      targetWidth: outW,
      targetHeight: outH,
      targetFps: opts.targetFps,
      autoEnhanceEnabled: opts.autoEnhanceEnabled && !opts.bypassAllEdits,
      clarityVal,
    });

    // Manage dual GPU texture slot for temporal motion synthesis
    let slot = this.slots.get(opts.clipKey);
    if (!slot) {
      slot = {
        clipKey: opts.clipKey,
        prevTex: this.createTex(gl),
        currTex: this.createTex(gl),
        prevMediaTime: -1,
        currMediaTime: -1,
        estStepSec: 1 / Math.max(12, sourceFps),
        lastMediaTimeSeen: -1,
        lastPresentedCount: -1,
        measuredFps: sourceFps,
        hasValidPrev: false,
        hasValidCurr: false,
        width: opts.sourceWidth,
        height: opts.sourceHeight,
      };
      this.slots.set(opts.clipKey, slot);
    }

    if (slot.width !== opts.sourceWidth || slot.height !== opts.sourceHeight) {
      slot.hasValidPrev = false;
      slot.hasValidCurr = false;
      slot.width = opts.sourceWidth;
      slot.height = opts.sourceHeight;
    }

    slot.estStepSec = 1 / Math.max(10, sourceFps);
    const frameDelta = Math.abs(vidMediaTime - slot.currMediaTime);
    const isSeekOrCutJump = slot.hasValidCurr && frameDelta > Math.max(0.28, slot.estStepSec * 4.5);

    const hasPresentedAdvance =
      presentedCount > 0 && presentedCount !== slot.lastPresentedCount;
    const hasTimeAdvance =
      opts.sourceType === "video" &&
      Math.abs(vidMediaTime - slot.lastMediaTimeSeen) >= slot.estStepSec * 0.45;

    if (!slot.hasValidCurr || isSeekOrCutJump) {
      // Upload current decoded frame cleanly to currTex and clear stale prevTex on cut/seek
      if (slot.currTex) {
        gl.bindTexture(gl.TEXTURE_2D, slot.currTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, opts.sourceEl);
        slot.currMediaTime = vidMediaTime;
        slot.lastMediaTimeSeen = vidMediaTime;
        slot.lastPresentedCount = presentedCount;
        slot.hasValidCurr = true;
        slot.hasValidPrev = false;
      }
    } else if (
      opts.sourceType === "video" &&
      (hasPresentedAdvance || (presentedCount <= 0 && hasTimeAdvance))
    ) {
      // Genuine new video frame decoded: promote currTex -> prevTex and upload new currTex
      const oldPrev = slot.prevTex;
      slot.prevTex = slot.currTex;
      slot.currTex = oldPrev;
      slot.prevMediaTime = slot.currMediaTime;
      slot.hasValidPrev = true;

      if (!slot.currTex) slot.currTex = this.createTex(gl);
      if (slot.currTex) {
        gl.bindTexture(gl.TEXTURE_2D, slot.currTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, opts.sourceEl);
      }
      slot.currMediaTime = vidMediaTime;
      slot.lastMediaTimeSeen = vidMediaTime;
      slot.lastPresentedCount = presentedCount;
    }

    // Compute exact normalized interpolation phase across prev -> curr
    let enableInterp = 0;
    let phase = 1;
    if (
      !opts.bypassAllEdits &&
      opts.sourceType === "video" &&
      metrics.frameBoostStrength > 0.05 &&
      slot.hasValidPrev &&
      slot.hasValidCurr
    ) {
      const span = slot.currMediaTime - slot.prevMediaTime;
      if (span > 0.004 && span < 0.25) {
        enableInterp = 1;
        if (
          opts.sourceTimelineSec >= slot.prevMediaTime - 0.005 &&
          opts.sourceTimelineSec <= slot.currMediaTime + 0.005
        ) {
          // Exact bracketed interpolation between prev and curr frames
          phase = Math.max(0, Math.min(1, (opts.sourceTimelineSec - slot.prevMediaTime) / span));
        } else {
          // Live playback sub-frame phase between decoded frames
          const rawAhead = Math.max(0, opts.sourceTimelineSec - slot.currMediaTime);
          phase = Math.max(0.15, Math.min(1, 0.5 + (rawAhead / span) * 0.5));
        }
      }
    }

    gl.viewport(0, 0, outW, outH);
    gl.useProgram(prog);
    if (this.quadBuf) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    }

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, slot.prevTex ?? this.fallbackTex);
    gl.uniform1i(u.prevTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, slot.currTex ?? this.fallbackTex);
    gl.uniform1i(u.currTex, 1);

    gl.uniform2f(u.texelSize, 1 / Math.max(1, opts.sourceWidth), 1 / Math.max(1, opts.sourceHeight));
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
    const exposureMul = opts.bypassAllEdits ? 1 : Math.max(0.25, 1 + g.exposure * 0.014);
    const contrastMul = opts.bypassAllEdits
      ? 1
      : Math.max(0.5, (g.contrast + clarityVal * 0.08) / 100);
    const satMul = opts.bypassAllEdits ? 1 : Math.max(0, g.saturation / 100);
    const clarityNormalized = opts.bypassAllEdits
      ? 0
      : Math.max(clarityVal / 100, metrics.upscaleStrength * 0.35);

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
  hardwareAccelerated: boolean;
  videoBitsPerSecond: number;
  decodeRate: number;
}

export async function probeOptimalExportConfig(params: {
  width: number;
  height: number;
  fps: number;
  targetBitsPerSecond: number;
  profile: DeviceHardwareProfile;
}): Promise<WebCodecsExportSupport> {
  const { width, height, fps, targetBitsPerSecond, profile } = params;

  if (!profile.supportsWebCodecs || typeof VideoEncoder === "undefined") {
    return {
      supported: false,
      videoCodec: "vp8",
      muxerVideoCodec: "V_VP8",
      hardwareAccelerated: false,
      videoBitsPerSecond: targetBitsPerSecond,
      decodeRate: 1,
    };
  }

  // Scale bitrate smartly on lower-memory mobile devices so 4K/60fps stays stable without memory pressure
  const adjustedBitrate =
    profile.platform === "mobile" && profile.gpuTier === "compact"
      ? Math.round(targetBitsPerSecond * 0.72)
      : targetBitsPerSecond;

  // Optimal decode speed so mobile hardware decoders never miss frames during high-res export
  const decodeRate =
    profile.platform === "mobile"
      ? height >= 2160 || fps >= 60
        ? 0.5
        : 0.75
      : profile.gpuTier === "ultra" && height <= 1080
        ? 1.5
        : 1.0;

  const vp9Level = width >= 3840 ? "vp09.00.50.08" : "vp09.00.41.08";
  const attempts: Array<{
    codec: string;
    muxerCodec: "V_VP9" | "V_VP8";
    hw: "prefer-hardware" | "no-preference";
  }> = [
    { codec: vp9Level, muxerCodec: "V_VP9", hw: "prefer-hardware" },
    { codec: "vp8", muxerCodec: "V_VP8", hw: "prefer-hardware" },
    { codec: vp9Level, muxerCodec: "V_VP9", hw: "no-preference" },
    { codec: "vp8", muxerCodec: "V_VP8", hw: "no-preference" },
  ];

  for (const attempt of attempts) {
    try {
      const check = await VideoEncoder.isConfigSupported({
        codec: attempt.codec,
        width,
        height,
        bitrate: adjustedBitrate,
        framerate: fps,
        latencyMode: "quality",
        hardwareAcceleration: attempt.hw,
      });
      if (check.supported) {
        return {
          supported: true,
          videoCodec: attempt.codec,
          muxerVideoCodec: attempt.muxerCodec,
          hardwareAccelerated: attempt.hw === "prefer-hardware",
          videoBitsPerSecond: adjustedBitrate,
          decodeRate,
        };
      }
    } catch {
      // Try next codec candidate
    }
  }

  return {
    supported: false,
    videoCodec: "vp8",
    muxerVideoCodec: "V_VP8",
    hardwareAccelerated: false,
    videoBitsPerSecond: adjustedBitrate,
    decodeRate: 1,
  };
}
