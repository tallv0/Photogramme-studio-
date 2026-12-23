import { analyzePixelBuffer, type FrameAnalysisResult } from './analysisCore';

type WorkerRequest =
  | {
      id: number;
      type: 'capabilities';
    }
  | {
      id: number;
      type?: 'analyzePixels';
      buffer: ArrayBuffer;
      width: number;
      height: number;
    }
  | {
      id: number;
      type: 'analyzeBitmap';
      bitmap: ImageBitmap;
      maxWidth: number;
    }
  | {
      id: number;
      type: 'captureBitmap';
      bitmap: ImageBitmap;
      width: number;
      height: number;
      mime: string;
      quality: number;
      thumbWidth: number;
      thumbQuality: number;
      analysisWidth: number;
    }
  | {
      id: number;
      type: 'filmstripBitmap';
      bitmap: ImageBitmap;
      thumbWidth: number;
      thumbQuality: number;
    };

export interface CaptureBitmapWorkerResult {
  imageBlob: Blob;
  thumbBlob: Blob;
  analysis: FrameAnalysisResult;
  width: number;
  height: number;
  isAllBlack: boolean;
}

export interface FilmstripBitmapWorkerResult {
  thumbBlob: Blob;
  analysis: FrameAnalysisResult;
  isAllBlack: boolean;
}

export interface AnalyzeBitmapWorkerResult {
  analysis: FrameAnalysisResult;
  isAllBlack: boolean;
}

type WorkerResponse =
  | {
      id: number;
      result:
        | boolean
        | FrameAnalysisResult
        | AnalyzeBitmapWorkerResult
        | CaptureBitmapWorkerResult
        | FilmstripBitmapWorkerResult;
    }
  | { id: number; error: string };

function releaseOffscreen(canvas: OffscreenCanvas | null) {
  if (!canvas) return;
  try {
    canvas.width = 1;
    canvas.height = 1;
  } catch {
    // Ignore
  }
}

/**
 * Checks whether every sampled RGB pixel is strictly zero (silent GPU/OffscreenCanvas readback failure).
 */
function isPixelBufferAllBlack(data: Uint8ClampedArray): boolean {
  const step = Math.max(4, Math.floor(data.length / 4 / 256) * 4);
  for (let i = 0; i < data.length; i += step) {
    if (data[i] > 0 || data[i + 1] > 0 || data[i + 2] > 0) {
      return false;
    }
  }
  return true;
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  const { id } = req;

  try {
    if (req.type === 'capabilities') {
      const canEncode =
        typeof OffscreenCanvas !== 'undefined' &&
        typeof OffscreenCanvas.prototype.convertToBlob === 'function';
      const reply: WorkerResponse = { id, result: canEncode };
      self.postMessage(reply);
      return;
    }

    if (req.type === 'analyzeBitmap') {
      let gpuCanvas: OffscreenCanvas | null = null;
      let readCanvas: OffscreenCanvas | null = null;
      try {
        const srcW = Math.max(1, req.bitmap.width);
        const srcH = Math.max(1, req.bitmap.height);
        const scale = Math.min(1, req.maxWidth / srcW);
        const w = Math.max(32, Math.round(srcW * scale));
        const h = Math.max(18, Math.round(srcH * scale));

        // Draw hardware bitmap onto a GPU-backed OffscreenCanvas (NO willReadFrequently on draw target)
        gpuCanvas = new OffscreenCanvas(w, h);
        const gpuCtx = gpuCanvas.getContext('2d');
        if (!gpuCtx) throw new Error('OffscreenCanvas 2D context unavailable');
        gpuCtx.drawImage(req.bitmap, 0, 0, w, h);
        req.bitmap.close();

        readCanvas = new OffscreenCanvas(w, h);
        const readCtx = readCanvas.getContext('2d', { willReadFrequently: true });
        if (!readCtx) throw new Error('OffscreenCanvas read context unavailable');
        readCtx.drawImage(gpuCanvas, 0, 0, w, h);
        const imgData = readCtx.getImageData(0, 0, w, h);
        const isAllBlack = isPixelBufferAllBlack(imgData.data);
        const analysis = analyzePixelBuffer(imgData.data, w, h);
        const reply: WorkerResponse = { id, result: { analysis, isAllBlack } };
        self.postMessage(reply);
      } finally {
        try {
          req.bitmap.close();
        } catch {
          // Already closed
        }
        releaseOffscreen(gpuCanvas);
        releaseOffscreen(readCanvas);
      }
      return;
    }

    if (req.type === 'captureBitmap') {
      let fullCanvas: OffscreenCanvas | null = null;
      let thumbCanvas: OffscreenCanvas | null = null;
      let analysisCanvas: OffscreenCanvas | null = null;
      try {
        const w = Math.max(1, req.width);
        const h = Math.max(1, req.height);

        // Single GPU-backed draw of hardware ImageBitmap (matches Stillframe's single-draw rule)
        fullCanvas = new OffscreenCanvas(w, h);
        const fullCtx = fullCanvas.getContext('2d');
        if (!fullCtx) throw new Error('OffscreenCanvas 2D context unavailable');
        fullCtx.drawImage(req.bitmap, 0, 0, w, h);
        req.bitmap.close();

        // Derive thumbnail and analysis from fullCanvas (never re-draw closed/consumed video bitmap)
        const thumbW = Math.min(w, Math.max(120, req.thumbWidth));
        const thumbH = Math.max(68, Math.round((thumbW * h) / Math.max(1, w)));
        thumbCanvas = new OffscreenCanvas(thumbW, thumbH);
        const thumbCtx = thumbCanvas.getContext('2d');
        if (!thumbCtx) throw new Error('OffscreenCanvas thumb context unavailable');
        thumbCtx.drawImage(fullCanvas, 0, 0, thumbW, thumbH);

        const aScale = Math.min(1, req.analysisWidth / Math.max(1, w));
        const aW = Math.max(32, Math.round(w * aScale));
        const aH = Math.max(18, Math.round(h * aScale));
        analysisCanvas = new OffscreenCanvas(aW, aH);
        const aCtx = analysisCanvas.getContext('2d', { willReadFrequently: true });
        if (!aCtx) throw new Error('OffscreenCanvas analysis context unavailable');
        aCtx.drawImage(fullCanvas, 0, 0, aW, aH);
        const imgData = aCtx.getImageData(0, 0, aW, aH);
        const isAllBlack = isPixelBufferAllBlack(imgData.data);

        const [imageBlob, thumbBlob] = await Promise.all([
          fullCanvas.convertToBlob({ type: req.mime, quality: req.quality }),
          thumbCanvas.convertToBlob({ type: 'image/jpeg', quality: req.thumbQuality }),
        ]);

        const analysis = analyzePixelBuffer(imgData.data, aW, aH);
        const reply: WorkerResponse = {
          id,
          result: { imageBlob, thumbBlob, analysis, width: w, height: h, isAllBlack },
        };
        self.postMessage(reply);
      } finally {
        try {
          req.bitmap.close();
        } catch {
          // Already closed
        }
        releaseOffscreen(fullCanvas);
        releaseOffscreen(thumbCanvas);
        releaseOffscreen(analysisCanvas);
      }
      return;
    }

    if (req.type === 'filmstripBitmap') {
      let gpuCanvas: OffscreenCanvas | null = null;
      let readCanvas: OffscreenCanvas | null = null;
      try {
        const srcW = Math.max(1, req.bitmap.width);
        const srcH = Math.max(1, req.bitmap.height);
        const thumbW = Math.min(srcW, Math.max(120, req.thumbWidth));
        const thumbH = Math.max(68, Math.round((thumbW * srcH) / Math.max(1, srcW)));

        // GPU-backed target (NO willReadFrequently on hardware bitmap target)
        gpuCanvas = new OffscreenCanvas(thumbW, thumbH);
        const gpuCtx = gpuCanvas.getContext('2d');
        if (!gpuCtx) throw new Error('OffscreenCanvas filmstrip context unavailable');
        gpuCtx.drawImage(req.bitmap, 0, 0, thumbW, thumbH);
        req.bitmap.close();

        readCanvas = new OffscreenCanvas(thumbW, thumbH);
        const readCtx = readCanvas.getContext('2d', { willReadFrequently: true });
        if (!readCtx) throw new Error('OffscreenCanvas read context unavailable');
        readCtx.drawImage(gpuCanvas, 0, 0, thumbW, thumbH);
        const imgData = readCtx.getImageData(0, 0, thumbW, thumbH);
        const isAllBlack = isPixelBufferAllBlack(imgData.data);

        const thumbBlob = await gpuCanvas.convertToBlob({
          type: 'image/jpeg',
          quality: req.thumbQuality,
        });
        const analysis = analyzePixelBuffer(imgData.data, thumbW, thumbH);
        const reply: WorkerResponse = { id, result: { thumbBlob, analysis, isAllBlack } };
        self.postMessage(reply);
      } finally {
        try {
          req.bitmap.close();
        } catch {
          // Already closed
        }
        releaseOffscreen(gpuCanvas);
        releaseOffscreen(readCanvas);
      }
      return;
    }

    const data = new Uint8ClampedArray(req.buffer);
    const result = analyzePixelBuffer(data, req.width, req.height);
    const reply: WorkerResponse = { id, result };
    self.postMessage(reply);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Worker processing failed';
    const reply: WorkerResponse = { id, error: message };
    self.postMessage(reply);
  }
};
