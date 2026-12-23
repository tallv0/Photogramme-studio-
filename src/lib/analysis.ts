import type { HistogramData } from '../types/photogramme';
import {
  analyzePixelBuffer,
  emptyFrameAnalysis,
  type FrameAnalysisResult,
} from './analysisCore';
import type {
  AnalyzeBitmapWorkerResult,
  CaptureBitmapWorkerResult,
  FilmstripBitmapWorkerResult,
} from './analysis.worker';

export type { FrameAnalysisResult };

export type CaptureEngineId =
  | 'mediabunny-webcodecs'
  | 'worker-gpu'
  | 'canvas2d'
  | 'webgl-surface'
  | 'videoframe';

export interface CapturedVideoFrame {
  imageBlob: Blob;
  thumbBlob: Blob;
  analysis: FrameAnalysisResult;
  width: number;
  height: number;
  engine?: CaptureEngineId;
  isAllBlack?: boolean;
}

export interface FilmstripFrameResult {
  thumbBlob: Blob;
  analysis: FrameAnalysisResult;
  engine?: CaptureEngineId;
  isAllBlack?: boolean;
}

let analysisWorker: Worker | null = null;
let workerDisabled = false;
let offscreenCapable: boolean | null = null;
let offscreenCheckPromise: Promise<boolean> | null = null;
let nextRequestId = 1;

// Session-cached winning capture engine that produced verified non-black pixels on this device
let preferredNativeEngine: Exclude<CaptureEngineId, 'mediabunny-webcodecs'> | null = null;
let lastSuccessfulEngine: CaptureEngineId | null = null;

const pendingRequests = new Map<
  number,
  { resolve: (result: unknown) => void; reject: (err: unknown) => void; timer: number }
>();

export function isFirefoxAndroidBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /Android/i.test(ua) && (/Firefox/i.test(ua) || (/Gecko\//i.test(ua) && !/Chrome|Chromium|Edg/i.test(ua)));
}

export function resetCaptureEngineCache() {
  preferredNativeEngine = null;
  lastSuccessfulEngine = null;
}

export function reportCaptureEngineUsed(engine: CaptureEngineId) {
  lastSuccessfulEngine = engine;
}

export function getActiveCaptureEngineLabel(): string {
  switch (lastSuccessfulEngine) {
    case 'mediabunny-webcodecs':
      return 'WebCodecs · Mediabunny';
    case 'webgl-surface':
      return 'WebGL SurfaceTexture';
    case 'canvas2d':
      return 'Canvas 2D natif';
    case 'worker-gpu':
      return 'Worker GPU';
    case 'videoframe':
      return 'WebCodecs VideoFrame';
    default:
      return isFirefoxAndroidBrowser() ? 'Auto · GeckoView' : 'Auto · GPU';
  }
}

function resetCanvasGpu(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  try {
    canvas.width = 1;
    canvas.height = 1;
  } catch {
    // Ignore
  }
}

function isPixelBufferAllBlack(data: Uint8ClampedArray): boolean {
  const step = Math.max(4, Math.floor(data.length / 4 / 256) * 4);
  for (let i = 0; i < data.length; i += step) {
    if (data[i] > 0 || data[i + 1] > 0 || data[i + 2] > 0) {
      return false;
    }
  }
  return true;
}

function getWorker(): Worker | null {
  if (workerDisabled || typeof Worker === 'undefined') return null;
  if (analysisWorker) return analysisWorker;

  try {
    const worker = new Worker(new URL('./analysis.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (
      event: MessageEvent<{ id: number; result?: unknown; error?: string }>
    ) => {
      const pending = pendingRequests.get(event.data.id);
      if (!pending) return;
      window.clearTimeout(pending.timer);
      pendingRequests.delete(event.data.id);
      if (event.data.error) {
        pending.reject(new Error(event.data.error));
      } else {
        pending.resolve(event.data.result);
      }
    };
    worker.onerror = () => {
      workerDisabled = true;
      offscreenCapable = false;
      analysisWorker?.terminate();
      analysisWorker = null;
      for (const [, pending] of pendingRequests) {
        window.clearTimeout(pending.timer);
        pending.reject(new Error('Analysis worker failed'));
      }
      pendingRequests.clear();
    };
    analysisWorker = worker;
    return worker;
  } catch {
    workerDisabled = true;
    offscreenCapable = false;
    return null;
  }
}

function postWorkerRequest<T>(
  payload: Record<string, unknown>,
  transfer: Transferable[] = [],
  timeoutMs = 30000
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const worker = getWorker();
    if (!worker) {
      reject(new Error('Worker unavailable'));
      return;
    }
    const id = nextRequestId++;
    const timer = window.setTimeout(() => {
      pendingRequests.delete(id);
      reject(new Error('Worker timeout'));
    }, timeoutMs);
    pendingRequests.set(id, {
      resolve: (val) => resolve(val as T),
      reject,
      timer,
    });
    worker.postMessage({ id, ...payload }, transfer);
  });
}

async function canUseWorkerOffscreen(): Promise<boolean> {
  if (offscreenCapable !== null) return offscreenCapable;
  if (typeof createImageBitmap !== 'function' || !getWorker()) {
    offscreenCapable = false;
    return false;
  }
  if (!offscreenCheckPromise) {
    offscreenCheckPromise = postWorkerRequest<boolean>({ type: 'capabilities' }, [], 5000)
      .then((ok) => {
        offscreenCapable = Boolean(ok);
        return offscreenCapable;
      })
      .catch(() => {
        offscreenCapable = false;
        return false;
      });
  }
  return offscreenCheckPromise;
}

function canvasEncodeBlob(
  canvas: HTMLCanvasElement,
  mime: string,
  quality: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob && blob.size > 0) resolve(blob);
        else reject(new Error(`Failed to encode ${mime}`));
      },
      mime,
      quality
    );
  });
}

function extractBoundedPixelsFresh(
  source: HTMLCanvasElement | HTMLVideoElement | ImageBitmap,
  maxWidth: number
): { data: Uint8ClampedArray; width: number; height: number; isAllBlack: boolean } | null {
  const srcW = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const srcH = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  if (!srcW || !srcH) return null;

  const scale = Math.min(1, maxWidth / srcW);
  const w = Math.max(32, Math.round(srcW * scale));
  const h = Math.max(18, Math.round(srcH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    return {
      data: imgData.data,
      width: w,
      height: h,
      isAllBlack: isPixelBufferAllBlack(imgData.data),
    };
  } finally {
    resetCanvasGpu(canvas);
  }
}

/**
 * WebGL GPU SurfaceTexture Grabber:
 * Binds HTMLVideoElement directly via gl.texImage2D (GL_TEXTURE_EXTERNAL_OES on Android MediaCodec),
 * renders a fullscreen quad onto a preserveDrawingBuffer WebGL canvas, and returns pixels/canvas.
 * Specifically rescues Firefox Android (GeckoView) when 2D/OffscreenCanvas readback yields black.
 */
function renderVideoViaWebGLToCanvas(
  video: HTMLVideoElement,
  targetW: number,
  targetH: number
): { canvas: HTMLCanvasElement; isAllBlack: boolean; dispose: () => void } | null {
  const glCanvas = document.createElement('canvas');
  glCanvas.width = targetW;
  glCanvas.height = targetH;

  const gl =
    (glCanvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
    }) as WebGL2RenderingContext | null) ||
    (glCanvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
    }) as WebGLRenderingContext | null);

  if (!gl) {
    resetCanvasGpu(glCanvas);
    return null;
  }

  let program: WebGLProgram | null = null;
  let vShader: WebGLShader | null = null;
  let fShader: WebGLShader | null = null;
  let buffer: WebGLBuffer | null = null;
  let texture: WebGLTexture | null = null;

  const cleanupGl = () => {
    try {
      if (texture) gl.deleteTexture(texture);
      if (buffer) gl.deleteBuffer(buffer);
      if (program) gl.deleteProgram(program);
      if (vShader) gl.deleteShader(vShader);
      if (fShader) gl.deleteShader(fShader);
      const loseExt = gl.getExtension('WEBGL_lose_context');
      loseExt?.loseContext();
    } catch {
      // Ignore
    }
    resetCanvasGpu(glCanvas);
  };

  try {
    const vsSource = `
      attribute vec2 a_pos;
      varying vec2 v_uv;
      void main() {
        v_uv = a_pos * 0.5 + 0.5;
        gl_Position = vec4(a_pos, 0.0, 1.0);
      }
    `;
    const fsSource = `
      precision mediump float;
      uniform sampler2D u_tex;
      varying vec2 v_uv;
      void main() {
        gl_FragColor = texture2D(u_tex, v_uv);
      }
    `;

    vShader = gl.createShader(gl.VERTEX_SHADER);
    fShader = gl.createShader(gl.FRAGMENT_SHADER);
    if (!vShader || !fShader) {
      cleanupGl();
      return null;
    }

    gl.shaderSource(vShader, vsSource);
    gl.compileShader(vShader);
    gl.shaderSource(fShader, fsSource);
    gl.compileShader(fShader);

    program = gl.createProgram();
    if (!program) {
      cleanupGl();
      return null;
    }
    gl.attachShader(program, vShader);
    gl.attachShader(program, fShader);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      cleanupGl();
      return null;
    }

    gl.useProgram(program);

    buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const loc = gl.getAttribLocation(program, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    gl.viewport(0, 0, targetW, targetH);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.finish();

    // Fast 16-point GPU readPixels sample to verify non-black output directly from WebGL framebuffer
    let hasNonBlack = false;
    const pixel = new Uint8Array(4);
    for (let gy = 1; gy <= 4 && !hasNonBlack; gy++) {
      for (let gx = 1; gx <= 4 && !hasNonBlack; gx++) {
        const px = Math.min(targetW - 1, Math.floor((targetW * gx) / 5));
        const py = Math.min(targetH - 1, Math.floor((targetH * gy) / 5));
        gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        if (pixel[0] > 0 || pixel[1] > 0 || pixel[2] > 0) {
          hasNonBlack = true;
        }
      }
    }

    return {
      canvas: glCanvas,
      isAllBlack: !hasNonBlack,
      dispose: cleanupGl,
    };
  } catch {
    cleanupGl();
    return null;
  }
}

async function captureViaWorkerGpu(
  video: HTMLVideoElement,
  width: number,
  height: number,
  mime: string,
  quality: number,
  thumbWidth: number,
  thumbQuality: number,
  analysisWidth: number
): Promise<CapturedVideoFrame | null> {
  if (!(await canUseWorkerOffscreen())) return null;
  try {
    const bitmap = await createImageBitmap(video);
    try {
      const res = await postWorkerRequest<CaptureBitmapWorkerResult>(
        {
          type: 'captureBitmap',
          bitmap,
          width,
          height,
          mime,
          quality,
          thumbWidth,
          thumbQuality,
          analysisWidth,
        },
        [bitmap]
      );
      if (res.imageBlob.size > 0 && res.thumbBlob.size > 0) {
        return { ...res, engine: 'worker-gpu' };
      }
    } catch {
      try {
        bitmap.close();
      } catch {
        // Already closed
      }
    }
  } catch {
    // Fall through
  }
  return null;
}

async function captureViaCanvas2D(
  video: HTMLVideoElement,
  width: number,
  height: number,
  mime: string,
  quality: number,
  thumbWidth: number,
  thumbQuality: number,
  analysisWidth: number
): Promise<CapturedVideoFrame | null> {
  const fullCanvas = document.createElement('canvas');
  const thumbCanvas = document.createElement('canvas');
  try {
    fullCanvas.width = width;
    fullCanvas.height = height;
    // IMPORTANT: Do NOT pass willReadFrequently on the primary video draw canvas (avoids Gecko CPU black-frame path)
    const fullCtx = fullCanvas.getContext('2d');
    if (!fullCtx) return null;
    fullCtx.drawImage(video, 0, 0, width, height);

    const tW = Math.min(width, Math.max(120, thumbWidth));
    const tH = Math.max(68, Math.round((tW * height) / Math.max(1, width)));
    thumbCanvas.width = tW;
    thumbCanvas.height = tH;
    const thumbCtx = thumbCanvas.getContext('2d');
    if (!thumbCtx) return null;
    thumbCtx.drawImage(fullCanvas, 0, 0, tW, tH);

    const extracted = extractBoundedPixelsFresh(fullCanvas, analysisWidth);
    const isAllBlack = extracted ? extracted.isAllBlack : true;

    const [analysis, imageBlob, thumbBlob] = await Promise.all([
      extracted
        ? analyzePixelBufferAsync(extracted.data, extracted.width, extracted.height)
        : Promise.resolve(emptyFrameAnalysis()),
      canvasEncodeBlob(fullCanvas, mime, quality),
      canvasEncodeBlob(thumbCanvas, 'image/jpeg', thumbQuality),
    ]);

    return {
      imageBlob,
      thumbBlob,
      analysis,
      width,
      height,
      engine: 'canvas2d',
      isAllBlack,
    };
  } catch {
    return null;
  } finally {
    resetCanvasGpu(fullCanvas);
    resetCanvasGpu(thumbCanvas);
  }
}

async function captureViaWebGLSurface(
  video: HTMLVideoElement,
  width: number,
  height: number,
  mime: string,
  quality: number,
  thumbWidth: number,
  thumbQuality: number,
  analysisWidth: number
): Promise<CapturedVideoFrame | null> {
  const glResult = renderVideoViaWebGLToCanvas(video, width, height);
  if (!glResult) return null;

  const thumbCanvas = document.createElement('canvas');
  try {
    const tW = Math.min(width, Math.max(120, thumbWidth));
    const tH = Math.max(68, Math.round((tW * height) / Math.max(1, width)));
    thumbCanvas.width = tW;
    thumbCanvas.height = tH;
    const thumbCtx = thumbCanvas.getContext('2d');
    if (!thumbCtx) return null;
    thumbCtx.drawImage(glResult.canvas, 0, 0, tW, tH);

    const extracted = extractBoundedPixelsFresh(glResult.canvas, analysisWidth);
    const isAllBlack = glResult.isAllBlack && (extracted ? extracted.isAllBlack : true);

    const [analysis, imageBlob, thumbBlob] = await Promise.all([
      extracted
        ? analyzePixelBufferAsync(extracted.data, extracted.width, extracted.height)
        : Promise.resolve(emptyFrameAnalysis()),
      canvasEncodeBlob(glResult.canvas, mime, quality),
      canvasEncodeBlob(thumbCanvas, 'image/jpeg', thumbQuality),
    ]);

    return {
      imageBlob,
      thumbBlob,
      analysis,
      width,
      height,
      engine: 'webgl-surface',
      isAllBlack,
    };
  } catch {
    return null;
  } finally {
    resetCanvasGpu(thumbCanvas);
    glResult.dispose();
  }
}

async function captureViaVideoFrame(
  video: HTMLVideoElement,
  width: number,
  height: number,
  mime: string,
  quality: number,
  thumbWidth: number,
  thumbQuality: number,
  analysisWidth: number
): Promise<CapturedVideoFrame | null> {
  if (typeof VideoFrame === 'undefined') return null;
  let vf: VideoFrame | null = null;
  const fullCanvas = document.createElement('canvas');
  const thumbCanvas = document.createElement('canvas');
  try {
    vf = new VideoFrame(video);
    fullCanvas.width = width;
    fullCanvas.height = height;
    const fullCtx = fullCanvas.getContext('2d');
    if (!fullCtx) return null;
    fullCtx.drawImage(vf, 0, 0, width, height);
    vf.close();
    vf = null;

    const tW = Math.min(width, Math.max(120, thumbWidth));
    const tH = Math.max(68, Math.round((tW * height) / Math.max(1, width)));
    thumbCanvas.width = tW;
    thumbCanvas.height = tH;
    const thumbCtx = thumbCanvas.getContext('2d');
    if (!thumbCtx) return null;
    thumbCtx.drawImage(fullCanvas, 0, 0, tW, tH);

    const extracted = extractBoundedPixelsFresh(fullCanvas, analysisWidth);
    const isAllBlack = extracted ? extracted.isAllBlack : true;

    const [analysis, imageBlob, thumbBlob] = await Promise.all([
      extracted
        ? analyzePixelBufferAsync(extracted.data, extracted.width, extracted.height)
        : Promise.resolve(emptyFrameAnalysis()),
      canvasEncodeBlob(fullCanvas, mime, quality),
      canvasEncodeBlob(thumbCanvas, 'image/jpeg', thumbQuality),
    ]);

    return {
      imageBlob,
      thumbBlob,
      analysis,
      width,
      height,
      engine: 'videoframe',
      isAllBlack,
    };
  } catch {
    return null;
  } finally {
    try {
      vf?.close();
    } catch {
      // Ignore
    }
    resetCanvasGpu(fullCanvas);
    resetCanvasGpu(thumbCanvas);
  }
}

function getNativeEngineCascadeOrder(): Array<Exclude<CaptureEngineId, 'mediabunny-webcodecs'>> {
  const baseOrder: Array<Exclude<CaptureEngineId, 'mediabunny-webcodecs'>> =
    isFirefoxAndroidBrowser()
      ? ['canvas2d', 'webgl-surface', 'videoframe', 'worker-gpu']
      : ['worker-gpu', 'canvas2d', 'webgl-surface', 'videoframe'];

  if (preferredNativeEngine) {
    return [preferredNativeEngine, ...baseOrder.filter((e) => e !== preferredNativeEngine)];
  }
  return baseOrder;
}

/**
 * Self-verifying 4-engine capture cascade for the visible <video> element:
 * Automatically verifies non-black RGB pixels and cascades across Canvas 2D,
 * WebGL SurfaceTexture (Firefox Android MediaCodec rescue), Worker GPU OffscreenCanvas,
 * and WebCodecs VideoFrame — caching the winning engine for the rest of the session.
 */
export async function captureVideoFrameFast(
  video: HTMLVideoElement,
  options: {
    mime?: string;
    quality?: number;
    thumbWidth?: number;
    thumbQuality?: number;
    analysisWidth?: number;
  } = {}
): Promise<CapturedVideoFrame | null> {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;

  const width = video.videoWidth;
  const height = video.videoHeight;
  const mime = options.mime ?? 'image/jpeg';
  const quality = Math.max(0.1, Math.min(1, options.quality ?? 0.95));
  const thumbWidth = options.thumbWidth ?? 384;
  const thumbQuality = Math.max(0.1, Math.min(1, options.thumbQuality ?? 0.84));
  const analysisWidth = options.analysisWidth ?? 480;

  const order = getNativeEngineCascadeOrder();
  let lastBlackCandidate: CapturedVideoFrame | null = null;

  for (const engine of order) {
    let result: CapturedVideoFrame | null = null;
    if (engine === 'worker-gpu') {
      result = await captureViaWorkerGpu(
        video,
        width,
        height,
        mime,
        quality,
        thumbWidth,
        thumbQuality,
        analysisWidth
      );
    } else if (engine === 'canvas2d') {
      result = await captureViaCanvas2D(
        video,
        width,
        height,
        mime,
        quality,
        thumbWidth,
        thumbQuality,
        analysisWidth
      );
    } else if (engine === 'webgl-surface') {
      result = await captureViaWebGLSurface(
        video,
        width,
        height,
        mime,
        quality,
        thumbWidth,
        thumbQuality,
        analysisWidth
      );
    } else if (engine === 'videoframe') {
      result = await captureViaVideoFrame(
        video,
        width,
        height,
        mime,
        quality,
        thumbWidth,
        thumbQuality,
        analysisWidth
      );
    }

    if (result) {
      if (!result.isAllBlack) {
        preferredNativeEngine = engine;
        lastSuccessfulEngine = engine;
        return result;
      }
      if (!lastBlackCandidate) {
        lastBlackCandidate = result;
      }
    }
  }

  return lastBlackCandidate;
}

/**
 * Self-verifying frame analysis on the visible <video> element (cascades to WebGL SurfaceTexture
 * if 2D/Worker readback returns all-black on Firefox Android).
 */
export async function analyzeVideoFrameFast(
  video: HTMLVideoElement,
  maxWidth: number = 360
): Promise<FrameAnalysisResult | null> {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;

  const order = getNativeEngineCascadeOrder();
  let fallbackResult: FrameAnalysisResult | null = null;

  for (const engine of order) {
    if (engine === 'worker-gpu' && (await canUseWorkerOffscreen())) {
      try {
        const bitmap = await createImageBitmap(video);
        try {
          const res = await postWorkerRequest<AnalyzeBitmapWorkerResult>(
            { type: 'analyzeBitmap', bitmap, maxWidth },
            [bitmap],
            15000
          );
          if (!res.isAllBlack) {
            preferredNativeEngine = 'worker-gpu';
            lastSuccessfulEngine = 'worker-gpu';
            return res.analysis;
          }
          if (!fallbackResult) fallbackResult = res.analysis;
        } catch {
          try {
            bitmap.close();
          } catch {
            // Ignore
          }
        }
      } catch {
        // Continue cascade
      }
    } else if (engine === 'canvas2d') {
      const extracted = extractBoundedPixelsFresh(video, maxWidth);
      if (extracted) {
        const analysis = await analyzePixelBufferAsync(
          extracted.data,
          extracted.width,
          extracted.height
        );
        if (!extracted.isAllBlack) {
          preferredNativeEngine = 'canvas2d';
          lastSuccessfulEngine = 'canvas2d';
          return analysis;
        }
        if (!fallbackResult) fallbackResult = analysis;
      }
    } else if (engine === 'webgl-surface') {
      const scale = Math.min(1, maxWidth / Math.max(1, video.videoWidth));
      const w = Math.max(32, Math.round(video.videoWidth * scale));
      const h = Math.max(18, Math.round(video.videoHeight * scale));
      const glRes = renderVideoViaWebGLToCanvas(video, w, h);
      if (glRes) {
        try {
          const extracted = extractBoundedPixelsFresh(glRes.canvas, maxWidth);
          if (extracted) {
            const analysis = await analyzePixelBufferAsync(
              extracted.data,
              extracted.width,
              extracted.height
            );
            if (!glRes.isAllBlack || !extracted.isAllBlack) {
              preferredNativeEngine = 'webgl-surface';
              lastSuccessfulEngine = 'webgl-surface';
              return analysis;
            }
            if (!fallbackResult) fallbackResult = analysis;
          }
        } finally {
          glRes.dispose();
        }
      }
    }
  }

  return fallbackResult;
}

/**
 * Self-verifying filmstrip thumbnail capture on the visible <video> element.
 */
export async function captureFilmstripSampleFast(
  video: HTMLVideoElement,
  thumbWidth = 240,
  thumbQuality = 0.78
): Promise<FilmstripFrameResult | null> {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;

  const w = Math.min(video.videoWidth, Math.max(120, thumbWidth));
  const h = Math.max(68, Math.round((w * video.videoHeight) / Math.max(1, video.videoWidth)));
  const order = getNativeEngineCascadeOrder();
  let lastBlackCandidate: FilmstripFrameResult | null = null;

  for (const engine of order) {
    if (engine === 'worker-gpu' && (await canUseWorkerOffscreen())) {
      try {
        const bitmap = await createImageBitmap(video);
        try {
          const res = await postWorkerRequest<FilmstripBitmapWorkerResult>(
            { type: 'filmstripBitmap', bitmap, thumbWidth: w, thumbQuality },
            [bitmap],
            15000
          );
          if (res.thumbBlob.size > 0) {
            if (!res.isAllBlack) {
              preferredNativeEngine = 'worker-gpu';
              lastSuccessfulEngine = 'worker-gpu';
              return { ...res, engine: 'worker-gpu' };
            }
            if (!lastBlackCandidate) {
              lastBlackCandidate = { ...res, engine: 'worker-gpu' };
            }
          }
        } catch {
          try {
            bitmap.close();
          } catch {
            // Ignore
          }
        }
      } catch {
        // Continue cascade
      }
    } else if (engine === 'canvas2d') {
      const canvas = document.createElement('canvas');
      try {
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        ctx.drawImage(video, 0, 0, w, h);
        const extracted = extractBoundedPixelsFresh(canvas, w);
        const isAllBlack = extracted ? extracted.isAllBlack : true;
        const [thumbBlob, analysis] = await Promise.all([
          canvasEncodeBlob(canvas, 'image/jpeg', thumbQuality),
          extracted
            ? analyzePixelBufferAsync(extracted.data, extracted.width, extracted.height)
            : Promise.resolve(emptyFrameAnalysis()),
        ]);
        const candidate: FilmstripFrameResult = {
          thumbBlob,
          analysis,
          engine: 'canvas2d',
          isAllBlack,
        };
        if (!isAllBlack) {
          preferredNativeEngine = 'canvas2d';
          lastSuccessfulEngine = 'canvas2d';
          return candidate;
        }
        if (!lastBlackCandidate) lastBlackCandidate = candidate;
      } catch {
        // Continue cascade
      } finally {
        resetCanvasGpu(canvas);
      }
    } else if (engine === 'webgl-surface') {
      const glRes = renderVideoViaWebGLToCanvas(video, w, h);
      if (!glRes) continue;
      try {
        const extracted = extractBoundedPixelsFresh(glRes.canvas, w);
        const isAllBlack = glRes.isAllBlack && (extracted ? extracted.isAllBlack : true);
        const [thumbBlob, analysis] = await Promise.all([
          canvasEncodeBlob(glRes.canvas, 'image/jpeg', thumbQuality),
          extracted
            ? analyzePixelBufferAsync(extracted.data, extracted.width, extracted.height)
            : Promise.resolve(emptyFrameAnalysis()),
        ]);
        const candidate: FilmstripFrameResult = {
          thumbBlob,
          analysis,
          engine: 'webgl-surface',
          isAllBlack,
        };
        if (!isAllBlack) {
          preferredNativeEngine = 'webgl-surface';
          lastSuccessfulEngine = 'webgl-surface';
          return candidate;
        }
        if (!lastBlackCandidate) lastBlackCandidate = candidate;
      } catch {
        // Continue cascade
      } finally {
        glRes.dispose();
      }
    }
  }

  return lastBlackCandidate;
}

async function analyzePixelBufferAsync(
  data: Uint8ClampedArray,
  width: number,
  height: number
): Promise<FrameAnalysisResult> {
  if (!getWorker()) {
    return analyzePixelBuffer(data, width, height);
  }
  const transferBuf =
    data.byteOffset === 0 && data.byteLength === data.buffer.byteLength
      ? data.buffer
      : data.slice().buffer;
  try {
    return await postWorkerRequest<FrameAnalysisResult>(
      {
        type: 'analyzePixels',
        buffer: transferBuf,
        width,
        height,
      },
      [transferBuf],
      15000
    );
  } catch {
    return analyzePixelBuffer(data, width, height);
  }
}

/**
 * Off-main-thread frame analysis via Web Worker with zero-copy ArrayBuffer transfer.
 */
export async function analyzeCanvasFrameAsync(
  source: HTMLCanvasElement | HTMLVideoElement | ImageBitmap,
  maxWidth: number = 480
): Promise<FrameAnalysisResult> {
  const extracted = extractBoundedPixelsFresh(source, maxWidth);
  if (!extracted) return emptyFrameAnalysis();
  return analyzePixelBufferAsync(extracted.data, extracted.width, extracted.height);
}

/**
 * Synchronous frame analysis helper using the exact same pixel core.
 */
export function analyzeCanvasFrame(
  source: HTMLCanvasElement | HTMLVideoElement | ImageBitmap,
  maxWidth: number = 480
): FrameAnalysisResult {
  const extracted = extractBoundedPixelsFresh(source, maxWidth);
  if (!extracted) return emptyFrameAnalysis();
  return analyzePixelBuffer(extracted.data, extracted.width, extracted.height);
}

/**
 * Exact bit-level Hamming distance between two 64-bit hex dHashes (0 = identical, 64 = opposite).
 */
export function hammingDistance(hashA: string, hashB: string): number {
  if (hashA.length !== hashB.length) return 64;
  let dist = 0;
  for (let i = 0; i < hashA.length; i++) {
    let xor = parseInt(hashA[i], 16) ^ parseInt(hashB[i], 16);
    while (xor) {
      dist += xor & 1;
      xor >>= 1;
    }
  }
  return dist;
}

/**
 * Normalized L1 histogram difference (0..1) used for real scene cut detection.
 */
export function histogramDifference(a: HistogramData, b: HistogramData): number {
  let diff = 0;
  let total = 0;
  for (let i = 0; i < a.luma.length; i++) {
    diff +=
      Math.abs(a.luma[i] - b.luma[i]) * 0.5 +
      Math.abs(a.r[i] - b.r[i]) * 0.17 +
      Math.abs(a.g[i] - b.g[i]) * 0.17 +
      Math.abs(a.b[i] - b.b[i]) * 0.16;
    total += Math.max(a.luma[i], b.luma[i], 1);
  }
  return Math.min(1, diff / Math.max(1, total));
}
