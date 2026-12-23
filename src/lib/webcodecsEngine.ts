import {
  ALL_FORMATS,
  BlobSource,
  CanvasSink,
  Input,
  type InputVideoTrack,
  type WrappedCanvas,
} from 'mediabunny';
import type { FrameAnalysisResult, CapturedVideoFrame, FilmstripFrameResult } from './analysis';
import { analyzeCanvasFrameAsync } from './analysis';

const STANDARD_FPS = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120];

function snapFps(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 1 || raw > 240) return 30;
  for (const std of STANDARD_FPS) {
    if (Math.abs(raw - std) / std < 0.015) return std;
  }
  return Math.round(raw * 100) / 100;
}

function formatMediabunnyCodec(codec: string | null): string | undefined {
  if (!codec) return undefined;
  switch (codec.toLowerCase()) {
    case 'avc':
      return 'H.264 / AVC';
    case 'hevc':
      return 'H.265 / HEVC';
    case 'vp9':
      return 'VP9';
    case 'vp8':
      return 'VP8';
    case 'av1':
      return 'AV1';
    default:
      return codec.toUpperCase();
  }
}

async function encodeAnyCanvas(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  mime: string,
  quality: number
): Promise<Blob> {
  if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
    return canvas.convertToBlob({ type: mime, quality });
  }
  const htmlCanvas = canvas as HTMLCanvasElement;
  return new Promise<Blob>((resolve, reject) => {
    htmlCanvas.toBlob(
      (blob) => {
        if (blob && blob.size > 0) resolve(blob);
        else reject(new Error(`Failed to encode ${mime}`));
      },
      mime,
      quality
    );
  });
}

function resetHtmlCanvas(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  try {
    canvas.width = 1;
    canvas.height = 1;
  } catch {
    // Ignore
  }
}

/**
 * Checks whether a canvas contains actual non-zero RGB pixel data (not a blank/black GPU texture).
 */
function checkAnyCanvasNonBlack(canvas: HTMLCanvasElement | OffscreenCanvas): boolean {
  const w = canvas.width;
  const h = canvas.height;
  if (!w || !h) return false;
  const probe = document.createElement('canvas');
  const pw = 32;
  const ph = 18;
  probe.width = pw;
  probe.height = ph;
  try {
    const ctx = probe.getContext('2d', { willReadFrequently: true });
    if (!ctx) return true;
    ctx.drawImage(canvas, 0, 0, pw, ph);
    const data = ctx.getImageData(0, 0, pw, ph).data;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 0 || data[i + 1] > 0 || data[i + 2] > 0) {
        return true;
      }
    }
    return false;
  } catch {
    return true;
  } finally {
    resetHtmlCanvas(probe);
  }
}

async function encodeWrappedToCaptured(
  wrapped: WrappedCanvas,
  options: {
    mime: string;
    quality: number;
    thumbWidth: number;
    thumbQuality: number;
    analysisWidth: number;
  }
): Promise<CapturedVideoFrame | null> {
  const src = wrapped.canvas;
  const w = src.width;
  const h = src.height;
  if (!w || !h) return null;

  const tW = Math.min(w, Math.max(120, options.thumbWidth));
  const tH = Math.max(68, Math.round((tW * h) / Math.max(1, w)));
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = tW;
  thumbCanvas.height = tH;

  try {
    const thumbCtx = thumbCanvas.getContext('2d');
    if (!thumbCtx) return null;
    thumbCtx.drawImage(src, 0, 0, tW, tH);

    // Build analysis pixels from a clean 2D canvas if src is OffscreenCanvas
    let analysisTarget: HTMLCanvasElement;
    let tempAnalysisCanvas: HTMLCanvasElement | null = null;
    if (src instanceof HTMLCanvasElement) {
      analysisTarget = src;
    } else {
      tempAnalysisCanvas = document.createElement('canvas');
      const aScale = Math.min(1, options.analysisWidth / Math.max(1, w));
      tempAnalysisCanvas.width = Math.max(32, Math.round(w * aScale));
      tempAnalysisCanvas.height = Math.max(18, Math.round(h * aScale));
      const aCtx = tempAnalysisCanvas.getContext('2d', { willReadFrequently: true });
      if (aCtx) {
        aCtx.drawImage(src, 0, 0, tempAnalysisCanvas.width, tempAnalysisCanvas.height);
      }
      analysisTarget = tempAnalysisCanvas;
    }

    try {
      const [imageBlob, thumbBlob, analysis] = await Promise.all([
        encodeAnyCanvas(src, options.mime, options.quality),
        encodeAnyCanvas(thumbCanvas, 'image/jpeg', options.thumbQuality),
        analyzeCanvasFrameAsync(analysisTarget, options.analysisWidth),
      ]);
      if (!imageBlob.size || !thumbBlob.size) return null;
      return {
        imageBlob,
        thumbBlob,
        analysis,
        width: w,
        height: h,
      };
    } finally {
      resetHtmlCanvas(tempAnalysisCanvas);
    }
  } finally {
    resetHtmlCanvas(thumbCanvas);
  }
}

export interface MediabunnyProbeInfo {
  width: number;
  height: number;
  durationSec: number;
  fps: number;
  isVfr: boolean;
  codecLabel?: string;
  isHdr: boolean;
  canDecode: boolean;
}

/**
 * State-of-the-art Tier 1 media session backed by Mediabunny + WebCodecs.
 * - Lazy-streams directly from a local File (zero full-file RAM buffering).
 * - Works as a pure TypeScript demuxer even on Firefox Android (zero probe <video> needed).
 * - When WebCodecs VideoDecoder is supported (Chrome Android/Desktop, Safari, Edge, Firefox Desktop),
 *   decodes hardware-accelerated frames independently of the visible <video> player at 100+ FPS.
 */
export class MediabunnySession {
  private input: Input<BlobSource>;
  private videoTrack: InputVideoTrack;
  private fullSink: CanvasSink | null = null;
  public readonly info: MediabunnyProbeInfo;
  private disposed = false;

  private constructor(
    input: Input<BlobSource>,
    videoTrack: InputVideoTrack,
    info: MediabunnyProbeInfo
  ) {
    this.input = input;
    this.videoTrack = videoTrack;
    this.info = info;
  }

  static async open(file: File): Promise<MediabunnySession | null> {
    let input: Input<BlobSource> | null = null;
    try {
      input = new Input({
        formats: ALL_FORMATS,
        source: new BlobSource(file),
      });

      const videoTrack = await input.getPrimaryVideoTrack();
      if (!videoTrack) {
        input.dispose();
        return null;
      }

      const [width, height, metaDur, codec, isHdr, fpsMetrics] = await Promise.all([
        videoTrack.getDisplayWidth(),
        videoTrack.getDisplayHeight(),
        input.getDurationFromMetadata().catch(() => null),
        videoTrack.getCodec().catch(() => null),
        videoTrack.hasHighDynamicRange().catch(() => false),
        videoTrack.computeFrameRateMetrics({ targetPacketCount: 96 }).catch(() => null),
      ]);

      let durationSec = metaDur ?? 0;
      if (!Number.isFinite(durationSec) || durationSec <= 0) {
        durationSec = await input.computeDuration().catch(() => 0);
      }

      if (!width || !height || !Number.isFinite(durationSec) || durationSec <= 0) {
        input.dispose();
        return null;
      }

      const hasWebCodecs = typeof VideoDecoder !== 'undefined';
      const canDecode = hasWebCodecs
        ? await videoTrack.canDecode().catch(() => false)
        : false;

      const fps = fpsMetrics?.bestGuessFrameRate
        ? snapFps(fpsMetrics.bestGuessFrameRate)
        : 30;
      const isVfr = fpsMetrics ? !fpsMetrics.frameRateIsConstant : false;

      return new MediabunnySession(input, videoTrack, {
        width,
        height,
        durationSec,
        fps,
        isVfr,
        codecLabel: formatMediabunnyCodec(codec),
        isHdr,
        canDecode,
      });
    } catch {
      try {
        input?.dispose();
      } catch {
        // Ignore
      }
      return null;
    }
  }

  get canDecode(): boolean {
    return !this.disposed && this.info.canDecode;
  }

  private clampTime(seconds: number): number {
    return Math.max(0, Math.min(seconds, Math.max(0, this.info.durationSec - 0.002)));
  }

  /**
   * Decodes a single frame at microsecond accuracy via WebCodecs without touching <video>.
   */
  async extractFrameAt(
    timeSec: number,
    options: {
      mime?: string;
      quality?: number;
      thumbWidth?: number;
      thumbQuality?: number;
      analysisWidth?: number;
    } = {}
  ): Promise<{ captured: CapturedVideoFrame; timestamp: number } | null> {
    if (!this.canDecode) return null;
    try {
      if (!this.fullSink) {
        this.fullSink = new CanvasSink(this.videoTrack, { poolSize: 1 });
      }
      const wrapped = await this.fullSink.getCanvas(this.clampTime(timeSec));
      if (!wrapped) return null;

      // Verify actual non-black output (fallback to visible <video> if decoder yields blank)
      const isNonBlack = checkAnyCanvasNonBlack(wrapped.canvas);
      const captured = await encodeWrappedToCaptured(wrapped, {
        mime: options.mime ?? 'image/jpeg',
        quality: options.quality ?? 0.95,
        thumbWidth: options.thumbWidth ?? 384,
        thumbQuality: options.thumbQuality ?? 0.84,
        analysisWidth: options.analysisWidth ?? 480,
      });
      if (!captured) return null;
      if (!isNonBlack && captured.analysis.metrics.meanLuma === 0 && captured.analysis.metrics.stdLuma === 0) {
        return null;
      }
      return { captured, timestamp: wrapped.timestamp };
    } catch {
      return null;
    }
  }

  /**
   * Single-pass hardware-accelerated sparse frame extraction via canvasesAtTimestamps().
   * Decodes each video packet AT MOST ONCE — dramatically faster than <video> seeking.
   */
  async extractFramesAtTimestamps(
    timestamps: number[],
    options: {
      mime?: string;
      quality?: number;
      thumbWidth?: number;
      thumbQuality?: number;
      analysisWidth?: number;
    },
    onFrame: (
      index: number,
      timestamp: number,
      captured: CapturedVideoFrame | null
    ) => void | Promise<void>,
    isAborted?: () => boolean
  ): Promise<boolean> {
    if (!this.canDecode || timestamps.length === 0) return false;
    const clamped = timestamps.map((t) => this.clampTime(t));
    try {
      const sink = new CanvasSink(this.videoTrack, { poolSize: 2 });
      let idx = 0;
      for await (const wrapped of sink.canvasesAtTimestamps(clamped)) {
        if (this.disposed || isAborted?.()) break;
        const ts = wrapped ? wrapped.timestamp : clamped[idx] ?? 0;
        let captured: CapturedVideoFrame | null = null;
        if (wrapped) {
          captured = await encodeWrappedToCaptured(wrapped, {
            mime: options.mime ?? 'image/jpeg',
            quality: options.quality ?? 0.95,
            thumbWidth: options.thumbWidth ?? 384,
            thumbQuality: options.thumbQuality ?? 0.84,
            analysisWidth: options.analysisWidth ?? 480,
          });
        }
        await onFrame(idx, ts, captured);
        idx++;
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Ultra-fast downscaled scan for Scenes, Best-per-segment, Keyframes, and Refine ±15
   * completely decoupled from the visible <video> element.
   */
  async analyzeTimestamps(
    timestamps: number[],
    analysisWidth: number,
    onSample: (
      index: number,
      timestamp: number,
      analysis: FrameAnalysisResult | null
    ) => void | Promise<void>,
    isAborted?: () => boolean
  ): Promise<boolean> {
    if (!this.canDecode || timestamps.length === 0) return false;
    const clamped = timestamps.map((t) => this.clampTime(t));
    const targetW = Math.min(this.info.width, Math.max(160, analysisWidth));
    try {
      const sink = new CanvasSink(this.videoTrack, { width: targetW, poolSize: 2 });
      let idx = 0;
      for await (const wrapped of sink.canvasesAtTimestamps(clamped)) {
        if (this.disposed || isAborted?.()) break;
        const ts = wrapped ? wrapped.timestamp : clamped[idx] ?? 0;
        let analysis: FrameAnalysisResult | null = null;
        if (wrapped) {
          if (wrapped.canvas instanceof HTMLCanvasElement) {
            analysis = await analyzeCanvasFrameAsync(wrapped.canvas, targetW);
          } else {
            const temp = document.createElement('canvas');
            temp.width = wrapped.canvas.width;
            temp.height = wrapped.canvas.height;
            try {
              const ctx = temp.getContext('2d', { willReadFrequently: true });
              if (ctx) {
                ctx.drawImage(wrapped.canvas, 0, 0);
                analysis = await analyzeCanvasFrameAsync(temp, targetW);
              }
            } finally {
              resetHtmlCanvas(temp);
            }
          }
        }
        await onSample(idx, ts, analysis);
        idx++;
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Instant background filmstrip generation using downscaled CanvasSink without moving <video>.
   */
  async extractFilmstrip(
    timestamps: number[],
    thumbWidth = 240,
    thumbQuality = 0.78,
    isAborted?: () => boolean,
    onProgress?: (current: number, total: number) => void
  ): Promise<Array<{ timeSec: number; result: FilmstripFrameResult }> | null> {
    if (!this.canDecode || timestamps.length === 0) return null;
    const clamped = timestamps.map((t) => this.clampTime(t));
    const targetW = Math.min(this.info.width, Math.max(120, thumbWidth));
    try {
      const sink = new CanvasSink(this.videoTrack, { width: targetW, poolSize: 2 });
      const results: Array<{ timeSec: number; result: FilmstripFrameResult }> = [];
      let nonBlackCount = 0;
      let processed = 0;

      for await (const wrapped of sink.canvasesAtTimestamps(clamped)) {
        if (this.disposed || isAborted?.()) break;
        processed++;
        if (!wrapped) {
          onProgress?.(processed, clamped.length);
          continue;
        }
        if (checkAnyCanvasNonBlack(wrapped.canvas)) nonBlackCount++;

        let analysisTarget: HTMLCanvasElement;
        let temp: HTMLCanvasElement | null = null;
        if (wrapped.canvas instanceof HTMLCanvasElement) {
          analysisTarget = wrapped.canvas;
        } else {
          temp = document.createElement('canvas');
          temp.width = wrapped.canvas.width;
          temp.height = wrapped.canvas.height;
          const ctx = temp.getContext('2d', { willReadFrequently: true });
          if (ctx) ctx.drawImage(wrapped.canvas, 0, 0);
          analysisTarget = temp;
        }

        try {
          const [thumbBlob, analysis] = await Promise.all([
            encodeAnyCanvas(wrapped.canvas, 'image/jpeg', thumbQuality),
            analyzeCanvasFrameAsync(analysisTarget, targetW),
          ]);
          if (thumbBlob.size > 0) {
            results.push({
              timeSec: wrapped.timestamp,
              result: { thumbBlob, analysis },
            });
          }
        } finally {
          resetHtmlCanvas(temp);
        }
        onProgress?.(processed, clamped.length);
      }

      if (results.length === 0 || nonBlackCount === 0) return null;
      return results;
    } catch {
      return null;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.fullSink = null;
    try {
      this.input.dispose();
    } catch {
      // Ignore
    }
  }
}
