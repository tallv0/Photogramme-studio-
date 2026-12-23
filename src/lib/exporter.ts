import type {
  CaptureItem,
  ExportFormat,
  ExportSettings,
  FormatCapabilities,
} from '../types/photogramme';
import { formatTimecode } from './i18n';

export const FORMAT_META: Record<
  ExportFormat,
  { label: string; ext: string; supportsQuality: boolean }
> = {
  'image/jpeg': { label: 'JPEG', ext: 'jpg', supportsQuality: true },
  'image/png': { label: 'PNG', ext: 'png', supportsQuality: false },
  'image/webp': { label: 'WebP', ext: 'webp', supportsQuality: true },
  'image/avif': { label: 'AVIF', ext: 'avif', supportsQuality: true },
};

export type DrawableImageSource = HTMLImageElement | HTMLCanvasElement | ImageBitmap;

export interface RenderTransformContext {
  timecode?: string;
  logoImage?: DrawableImageSource | null;
}

export function loadDataUrlAsImage(dataUrl: string): Promise<HTMLImageElement | null> {
  if (!dataUrl) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

/**
 * Probes real browser canvas encoding support for JPEG, PNG, WebP, and AVIF.
 */
export function probeFormatCapabilities(): FormatCapabilities {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 4;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#888';
    ctx.fillRect(0, 0, 4, 4);
  }
  const supports = (mime: string) => {
    try {
      const url = c.toDataURL(mime, 0.8);
      return url.startsWith(`data:${mime}`);
    } catch {
      return false;
    }
  };
  return {
    jpeg: true,
    png: true,
    webp: supports('image/webp'),
    avif: supports('image/avif'),
  };
}

export function loadBlobAsImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

/**
 * Fast hardware-accelerated image decoder using createImageBitmap when available,
 * falling back cleanly to HTMLImageElement.
 */
export async function decodeBlobFast(blob: Blob): Promise<{
  source: DrawableImageSource;
  dispose: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      return {
        source: bitmap,
        dispose: () => {
          try {
            bitmap.close();
          } catch {
            // Ignore
          }
        },
      };
    } catch {
      // Fallback to HTMLImageElement
    }
  }
  const img = await loadBlobAsImage(blob);
  return {
    source: img,
    dispose: () => {},
  };
}

function getAspectRatioValue(aspect: ExportSettings['crop']): number | null {
  switch (aspect) {
    case '16:9':
      return 16 / 9;
    case '1:1':
      return 1;
    case '9:16':
      return 9 / 16;
    case '4:3':
      return 4 / 3;
    default:
      return null;
  }
}

/**
 * Applies non-destructive crop (preset aspect ratios + real free-crop margins),
 * rotation, flip, resize, cross-browser LUT brightness/contrast, soft deinterlace,
 * and unsharp-mask sharpening onto an offscreen canvas.
 */
export function renderTransformedCanvas(
  source: DrawableImageSource,
  settings: ExportSettings,
  maxPreviewEdge?: number,
  renderContext?: RenderTransformContext
): HTMLCanvasElement {
  const srcW =
    source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const srcH =
    source instanceof HTMLImageElement ? source.naturalHeight : source.height;

  // 1. Compute crop box on source
  let sx = 0;
  let sy = 0;
  let sw = srcW;
  let sh = srcH;

  if (settings.crop === 'free' && settings.freeCrop) {
    const leftPct = Math.max(0, Math.min(85, settings.freeCrop.left));
    const rightPct = Math.max(0, Math.min(85, settings.freeCrop.right));
    const topPct = Math.max(0, Math.min(85, settings.freeCrop.top));
    const bottomPct = Math.max(0, Math.min(85, settings.freeCrop.bottom));

    const safeW = Math.max(10, 100 - leftPct - rightPct);
    const safeH = Math.max(10, 100 - topPct - bottomPct);
    const clampedLeft = Math.min(leftPct, 100 - safeW);
    const clampedTop = Math.min(topPct, 100 - safeH);
    sx = Math.round((clampedLeft / 100) * srcW);
    sy = Math.round((clampedTop / 100) * srcH);
    sw = Math.max(16, Math.round((safeW / 100) * srcW));
    sh = Math.max(16, Math.round((safeH / 100) * srcH));
  } else {
    const targetRatio = getAspectRatioValue(settings.crop);
    if (targetRatio) {
      const currentRatio = srcW / Math.max(1, srcH);
      if (currentRatio > targetRatio) {
        sw = Math.round(srcH * targetRatio);
        sx = Math.round((srcW - sw) / 2);
      } else {
        sh = Math.round(srcW / targetRatio);
        sy = Math.round((srcH - sh) / 2);
      }
    }
  }

  // 2. Compute target output dimensions after rotation
  const swapped = settings.rotation === 90 || settings.rotation === 270;
  const baseW = swapped ? sh : sw;
  const baseH = swapped ? sw : sh;

  let outW = baseW;
  let outH = baseH;
  if (settings.resizeMode === 'percent') {
    const scale = Math.max(0.05, Math.min(2, settings.percent / 100));
    outW = Math.max(16, Math.round(baseW * scale));
    outH = Math.max(16, Math.round(baseH * scale));
  } else if (settings.resizeMode === 'custom_px') {
    const reqW = Math.max(16, Math.round(settings.width || baseW));
    const reqH = Math.max(16, Math.round(settings.height || baseH));
    if (settings.lockAspect) {
      const ratio = baseW / Math.max(1, baseH);
      outW = reqW;
      outH = Math.max(16, Math.round(reqW / ratio));
    } else {
      outW = reqW;
      outH = reqH;
    }
  }

  // Optional bounded resolution for live interactive preview canvas (keeps 60fps on 4K images)
  let renderW = outW;
  let renderH = outH;
  if (maxPreviewEdge && Math.max(outW, outH) > maxPreviewEdge) {
    const ratio = maxPreviewEdge / Math.max(outW, outH);
    renderW = Math.max(16, Math.round(outW * ratio));
    renderH = Math.max(16, Math.round(outH * ratio));
  }

  const canvas = document.createElement('canvas');
  canvas.width = renderW;
  canvas.height = renderH;
  const needsPixelPass =
    settings.brightness !== 0 ||
    settings.contrast !== 0 ||
    settings.deinterlace ||
    settings.sharpen > 0 ||
    Boolean(settings.hdrToneMap);

  const ctx = canvas.getContext('2d', { willReadFrequently: needsPixelPass });
  if (!ctx) return canvas;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.save();
  ctx.translate(renderW / 2, renderH / 2);
  ctx.rotate((settings.rotation * Math.PI) / 180);
  ctx.scale(settings.flipH ? -1 : 1, settings.flipV ? -1 : 1);

  const drawW = swapped ? renderH : renderW;
  const drawH = swapped ? renderW : renderH;
  ctx.drawImage(source, sx, sy, sw, sh, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  if (needsPixelPass) {
    const imgData = ctx.getImageData(0, 0, renderW, renderH);
    const d = imgData.data;

    // Perceptual HDR -> SDR tone-mapping pass (recovers contrast, highlights, and BT.2020 chroma on SDR canvas)
    if (settings.hdrToneMap) {
      const curveLut = new Float32Array(256);
      for (let i = 0; i < 256; i++) {
        const x = i / 255;
        // Filmic S-curve + highlight roll-off tuned for washed-out PQ/HLG readback on 8-bit sRGB canvas
        const lin = Math.pow(x, 1.32);
        const mapped = (lin * (2.51 * lin + 0.03)) / (lin * (2.43 * lin + 0.59) + 0.14);
        const srgb = Math.pow(Math.max(0, Math.min(1, mapped)), 1 / 1.12);
        curveLut[i] = srgb * 255;
      }
      const satBoost = 1.24;
      for (let i = 0; i < d.length; i += 4) {
        const r = curveLut[d[i]];
        const g = curveLut[d[i + 1]];
        const b = curveLut[d[i + 2]];
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const nr = luma + (r - luma) * satBoost;
        const ng = luma + (g - luma) * satBoost;
        const nb = luma + (b - luma) * satBoost;
        d[i] = nr < 0 ? 0 : nr > 255 ? 255 : nr;
        d[i + 1] = ng < 0 ? 0 : ng > 255 ? 255 : ng;
        d[i + 2] = nb < 0 ? 0 : nb > 255 ? 255 : nb;
      }
    }

    // Deterministic 256-entry LUT for brightness & contrast (works identically on iOS Safari & Chrome)
    if (settings.brightness !== 0 || settings.contrast !== 0) {
      const bFactor = Math.max(0.2, 1 + settings.brightness / 100);
      const cFactor = Math.max(0.2, 1 + settings.contrast / 100);
      const lut = new Uint8ClampedArray(256);
      for (let i = 0; i < 256; i++) {
        const brightened = i * bFactor;
        const contrasted = (brightened - 128) * cFactor + 128;
        lut[i] = contrasted < 0 ? 0 : contrasted > 255 ? 255 : Math.round(contrasted);
      }
      for (let i = 0; i < d.length; i += 4) {
        d[i] = lut[d[i]];
        d[i + 1] = lut[d[i + 1]];
        d[i + 2] = lut[d[i + 2]];
      }
    }

    // Optional soft deinterlace (vertical 2-line blend)
    if (settings.deinterlace) {
      const stride = renderW * 4;
      for (let y = 1; y < renderH - 1; y += 2) {
        const row = y * stride;
        const prev = (y - 1) * stride;
        const next = (y + 1) * stride;
        for (let x = 0; x < stride; x += 4) {
          d[row + x] = (d[prev + x] + d[next + x]) >> 1;
          d[row + x + 1] = (d[prev + x + 1] + d[next + x + 1]) >> 1;
          d[row + x + 2] = (d[prev + x + 2] + d[next + x + 2]) >> 1;
        }
      }
    }

    // Optional soft unsharp-mask sharpen
    if (settings.sharpen > 0) {
      const amount = (settings.sharpen / 100) * 0.85;
      const src = new Uint8ClampedArray(d);
      const stride = renderW * 4;
      for (let y = 1; y < renderH - 1; y++) {
        const rowOff = y * stride;
        for (let x = 1; x < renderW - 1; x++) {
          const idx = rowOff + x * 4;
          for (let ch = 0; ch < 3; ch++) {
            const center = src[idx + ch];
            const avg =
              (src[idx - 4 + ch] +
                src[idx + 4 + ch] +
                src[idx - stride + ch] +
                src[idx + stride + ch]) *
              0.25;
            const val = center + (center - avg) * amount;
            d[idx + ch] = val < 0 ? 0 : val > 255 ? 255 : val;
          }
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);
  }

  // Optional Watermark / Overlay compositing (logo + custom text + timecode)
  if (settings.watermark?.enabled) {
    drawWatermarkOnCanvas(ctx, renderW, renderH, settings.watermark, renderContext);
  }

  return canvas;
}

function drawWatermarkOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  wm: ExportSettings['watermark'],
  renderContext?: RenderTransformContext
) {
  const shortEdge = Math.min(width, height);
  const scaleFactor = wm.scale === 'sm' ? 0.78 : wm.scale === 'lg' ? 1.32 : 1.0;
  const fontSize = Math.max(12, Math.round(shortEdge * 0.032 * scaleFactor));
  const tcFontSize = Math.max(11, Math.round(fontSize * 0.86));
  const margin = Math.max(12, Math.round(shortEdge * 0.035));
  const gap = Math.max(6, Math.round(fontSize * 0.42));
  const padX = Math.max(10, Math.round(fontSize * 0.6));
  const padY = Math.max(6, Math.round(fontSize * 0.38));

  const textStr = wm.showText ? wm.text.trim() : '';
  const tcStr = wm.showTimecode ? (renderContext?.timecode || '00:00:00:00') : '';
  const logoImg = wm.showLogo ? renderContext?.logoImage ?? null : null;

  let logoW = 0;
  let logoH = 0;
  if (logoImg) {
    const rawW = logoImg instanceof HTMLImageElement ? logoImg.naturalWidth : logoImg.width;
    const rawH = logoImg instanceof HTMLImageElement ? logoImg.naturalHeight : logoImg.height;
    if (rawW > 0 && rawH > 0) {
      const maxLogoH = Math.max(20, Math.round(fontSize * 2.1));
      const maxLogoW = Math.max(36, Math.round(width * 0.24 * scaleFactor));
      const ratio = Math.min(maxLogoW / rawW, maxLogoH / rawH);
      logoW = Math.max(12, Math.round(rawW * ratio));
      logoH = Math.max(12, Math.round(rawH * ratio));
    }
  }

  if (!textStr && !tcStr && logoW === 0) return;

  ctx.save();
  ctx.globalAlpha = Math.max(0.1, Math.min(1, wm.opacity / 100));

  let textW = 0;
  let tcW = 0;
  if (textStr) {
    ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
    textW = ctx.measureText(textStr).width;
  }
  if (tcStr) {
    ctx.font = `500 ${tcFontSize}px "JetBrains Mono", ui-monospace, monospace`;
    tcW = ctx.measureText(tcStr).width;
  }

  const textBlockW = Math.max(textW, tcW);
  const textBlockH =
    (textStr ? fontSize * 1.15 : 0) +
    (tcStr ? tcFontSize * 1.15 : 0) +
    (textStr && tcStr ? Math.round(fontSize * 0.22) : 0);

  const innerW =
    logoW + (logoW > 0 && textBlockW > 0 ? gap : 0) + textBlockW;
  const innerH = Math.max(logoH, textBlockH);
  const boxW = innerW + padX * 2;
  const boxH = innerH + padY * 2;

  let x = margin;
  let y = margin;
  switch (wm.position) {
    case 'top-left':
      x = margin;
      y = margin;
      break;
    case 'top-right':
      x = width - margin - boxW;
      y = margin;
      break;
    case 'bottom-left':
      x = margin;
      y = height - margin - boxH;
      break;
    case 'bottom-right':
      x = width - margin - boxW;
      y = height - margin - boxH;
      break;
    case 'center':
      x = (width - boxW) / 2;
      y = (height - boxH) / 2;
      break;
  }

  // Subtle dark plate behind text/timecode for high legibility on any bright/dark scene
  if (textStr || tcStr) {
    const r = Math.max(6, Math.round(fontSize * 0.35));
    ctx.fillStyle = 'rgba(15, 16, 20, 0.56)';
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, y, boxW, boxH, r);
    } else {
      ctx.rect(x, y, boxW, boxH);
    }
    ctx.fill();
  }

  let curX = x + padX;
  if (logoImg && logoW > 0 && logoH > 0) {
    const ly = y + (boxH - logoH) / 2;
    ctx.drawImage(logoImg, curX, ly, logoW, logoH);
    curX += logoW + gap;
  }

  if (textStr || tcStr) {
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = Math.max(2, Math.round(fontSize * 0.16));
    ctx.shadowOffsetY = 1;
    ctx.textBaseline = 'top';

    let curY = y + (boxH - textBlockH) / 2;
    if (textStr) {
      ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.fillText(textStr, curX, curY);
      curY += fontSize * 1.15 + Math.round(fontSize * 0.22);
    }
    if (tcStr) {
      ctx.font = `500 ${tcFontSize}px "JetBrains Mono", ui-monospace, monospace`;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.fillText(tcStr, curX, curY);
    }
  }

  ctx.restore();
}

/**
 * Computes exact final output pixel dimensions for a source image and ExportSettings
 * without allocating a full-res canvas.
 */
export function computeTransformedDimensions(
  srcW: number,
  srcH: number,
  settings: ExportSettings
): { w: number; h: number } {
  let sw = srcW;
  let sh = srcH;
  if (settings.crop === 'free' && settings.freeCrop) {
    const leftPct = Math.max(0, Math.min(85, settings.freeCrop.left));
    const rightPct = Math.max(0, Math.min(85, settings.freeCrop.right));
    const topPct = Math.max(0, Math.min(85, settings.freeCrop.top));
    const bottomPct = Math.max(0, Math.min(85, settings.freeCrop.bottom));
    sw = Math.max(16, Math.round((Math.max(10, 100 - leftPct - rightPct) / 100) * srcW));
    sh = Math.max(16, Math.round((Math.max(10, 100 - topPct - bottomPct) / 100) * srcH));
  } else {
    const targetRatio = getAspectRatioValue(settings.crop);
    if (targetRatio) {
      const currentRatio = srcW / Math.max(1, srcH);
      if (currentRatio > targetRatio) sw = Math.round(srcH * targetRatio);
      else sh = Math.round(srcW / targetRatio);
    }
  }

  const swapped = settings.rotation === 90 || settings.rotation === 270;
  const baseW = swapped ? sh : sw;
  const baseH = swapped ? sw : sh;

  if (settings.resizeMode === 'percent') {
    const scale = Math.max(0.05, Math.min(2, settings.percent / 100));
    return {
      w: Math.max(16, Math.round(baseW * scale)),
      h: Math.max(16, Math.round(baseH * scale)),
    };
  }
  if (settings.resizeMode === 'custom_px') {
    const reqW = Math.max(16, Math.round(settings.width || baseW));
    const reqH = Math.max(16, Math.round(settings.height || baseH));
    if (settings.lockAspect) {
      const ratio = baseW / Math.max(1, baseH);
      return { w: reqW, h: Math.max(16, Math.round(reqW / ratio)) };
    }
    return { w: reqW, h: reqH };
  }
  return { w: baseW, h: baseH };
}

export function canvasToBlob(
  canvas: HTMLCanvasElement,
  format: ExportFormat,
  quality: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error(`Failed to encode ${format}`));
      },
      format,
      FORMAT_META[format].supportsQuality ? Math.max(0.05, Math.min(1, quality / 100)) : undefined
    );
  });
}

export function resolveFilename(
  template: string,
  capture: CaptureItem,
  videoName: string,
  index: number,
  fps: number,
  format: ExportFormat,
  usedNames?: Set<string>
): string {
  const baseVideo = videoName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const tc = formatTimecode(capture.timeSec, fps).replaceAll(':', '-');
  const dateStr = new Date().toISOString().slice(0, 10);
  const ext = FORMAT_META[format].ext;

  const raw = (template.trim() || '{video}_{temps}_{index}')
    .replaceAll('{video}', baseVideo)
    .replaceAll('{temps}', tc)
    .replaceAll('{frame}', String(capture.frameIndex).padStart(5, '0'))
    .replaceAll('{index}', String(index + 1).padStart(3, '0'))
    .replaceAll('{date}', dateStr)
    .replaceAll('{score}', String(capture.sharpness.score))
    .replaceAll('{format}', ext);

  const sanitized = raw.replace(/[^a-zA-Z0-9._-]+/g, '_');
  let candidate = `${sanitized}.${ext}`;
  if (usedNames) {
    let suffix = 2;
    while (usedNames.has(candidate)) {
      candidate = `${sanitized}_${suffix}.${ext}`;
      suffix++;
    }
    usedNames.add(candidate);
  }
  return candidate;
}

export function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function buildSidecarContent(
  kind: 'json' | 'csv',
  rows: Array<{
    filename: string;
    timeSec: number;
    timecode: string;
    frameIndex: number;
    score: number;
    laplacianVar: number;
    tenengradEnergy: number;
    width: number;
    height: number;
    format: string;
    favorite: boolean;
    tags: string[];
  }>
): { blob: Blob; filename: string } {
  if (kind === 'json') {
    const payload = {
      schemaVersion: 1,
      generator: 'Photogramme',
      generatedAt: new Date().toISOString(),
      privacy: 'local-only-no-gps-no-local-paths',
      captures: rows,
    };
    return {
      blob: new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
      filename: 'photogramme_metadata.json',
    };
  }
  const header = [
    'filename',
    'time_sec',
    'timecode',
    'frame_index',
    'sharpness_score',
    'laplacian_var',
    'tenengrad_energy',
    'width',
    'height',
    'format',
    'favorite',
    'tags',
  ].join(',');
  const lines = rows.map((r) =>
    [
      `"${r.filename.replaceAll('"', '""')}"`,
      r.timeSec.toFixed(4),
      `"${r.timecode}"`,
      r.frameIndex,
      r.score,
      r.laplacianVar,
      r.tenengradEnergy,
      r.width,
      r.height,
      r.format,
      r.favorite,
      `"${r.tags.join(';').replaceAll('"', '""')}"`,
    ].join(',')
  );
  return {
    blob: new Blob([[header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8' }),
    filename: 'photogramme_metadata.csv',
  };
}

export interface BatchExportController {
  isPaused: () => boolean;
  isCancelled: () => boolean;
}

export async function runBatchExport(
  captures: CaptureItem[],
  videoName: string,
  fps: number,
  settings: ExportSettings,
  controller: BatchExportController,
  onProgress: (processed: number, total: number) => void
): Promise<{
  cancelled: boolean;
  totalBytes: number;
  imageCount: number;
  elapsedMs: number;
  kind: 'single' | 'zip';
}> {
  const start = performance.now();
  const usedNames = new Set<string>();
  const sidecarRows: Parameters<typeof buildSidecarContent>[1] = [];
  const logoImage =
    settings.watermark?.enabled && settings.watermark.showLogo && settings.watermark.logoDataUrl
      ? await loadDataUrlAsImage(settings.watermark.logoDataUrl)
      : null;

  if (captures.length === 1 && settings.sidecarFormat === 'none') {
    const cap = captures[0];
    const decoded = await decodeBlobFast(cap.imageBlob);
    try {
      const canvas = renderTransformedCanvas(decoded.source, settings, undefined, {
        timecode: formatTimecode(cap.timeSec, fps),
        logoImage,
      });
      const blob = await canvasToBlob(canvas, settings.format, settings.quality);
      const filename = resolveFilename(
        settings.nameTemplate,
        cap,
        videoName,
        0,
        fps,
        settings.format,
        usedNames
      );
      onProgress(1, 1);
      triggerDownload(blob, filename);
      return {
        cancelled: false,
        totalBytes: blob.size,
        imageCount: 1,
        elapsedMs: Math.round(performance.now() - start),
        kind: 'single',
      };
    } finally {
      decoded.dispose();
    }
  }

  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  let totalImageBytes = 0;

  for (let i = 0; i < captures.length; i++) {
    while (controller.isPaused() && !controller.isCancelled()) {
      await new Promise((r) => window.setTimeout(r, 120));
    }
    if (controller.isCancelled()) {
      return {
        cancelled: true,
        totalBytes: totalImageBytes,
        imageCount: i,
        elapsedMs: Math.round(performance.now() - start),
        kind: 'zip',
      };
    }

    const cap = captures[i];
    const decoded = await decodeBlobFast(cap.imageBlob);
    let canvasW = cap.width;
    let canvasH = cap.height;
    let blob: Blob;
    try {
      const canvas = renderTransformedCanvas(decoded.source, settings, undefined, {
        timecode: formatTimecode(cap.timeSec, fps),
        logoImage,
      });
      canvasW = canvas.width;
      canvasH = canvas.height;
      blob = await canvasToBlob(canvas, settings.format, settings.quality);
    } finally {
      decoded.dispose();
    }

    const filename = resolveFilename(
      settings.nameTemplate,
      cap,
      videoName,
      i,
      fps,
      settings.format,
      usedNames
    );
    zip.file(filename, blob);
    totalImageBytes += blob.size;
    sidecarRows.push({
      filename,
      timeSec: cap.timeSec,
      timecode: formatTimecode(cap.timeSec, fps),
      frameIndex: cap.frameIndex,
      score: cap.sharpness.score,
      laplacianVar: cap.sharpness.laplacianVar,
      tenengradEnergy: cap.sharpness.tenengradEnergy,
      width: canvasW,
      height: canvasH,
      format: FORMAT_META[settings.format].label,
      favorite: cap.favorite,
      tags: cap.tags,
    });
    onProgress(i + 1, captures.length);

    if ((i + 1) % 3 === 0) {
      await new Promise((r) => window.requestAnimationFrame(() => r(undefined)));
    }
  }

  if (settings.sidecarFormat !== 'none') {
    const sidecar = buildSidecarContent(settings.sidecarFormat, sidecarRows);
    zip.file(sidecar.filename, sidecar.blob);
  }

  const zipBlob = await zip.generateAsync({
    type: 'blob',
    compression: settings.format === 'image/png' ? 'DEFLATE' : 'STORE',
  });
  const baseName = videoName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_');
  triggerDownload(zipBlob, `${baseName}_photogramme_${captures.length}.zip`);

  return {
    cancelled: false,
    totalBytes: zipBlob.size,
    imageCount: captures.length,
    elapsedMs: Math.round(performance.now() - start),
    kind: 'zip',
  };
}

/**
 * Checks whether the current browser supports sharing File objects via Web Share API.
 */
export function canNativeShareFiles(): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return false;
  }
  if (typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    const probe = new File([new Uint8Array([1])], 'probe.jpg', { type: 'image/jpeg' });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

/**
 * Shares one or more File objects natively (WhatsApp, Instagram, Photos, Drive)
 * with graceful fallback indicator when unsupported.
 */
export async function shareFilesNative(
  files: File[],
  title = 'Photogramme'
): Promise<'shared' | 'cancelled' | 'fallback'> {
  if (!files.length) return 'cancelled';
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.share !== 'function' ||
    typeof navigator.canShare !== 'function'
  ) {
    return 'fallback';
  }
  try {
    if (!navigator.canShare({ files })) {
      return 'fallback';
    }
    await navigator.share({ title, files });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return 'cancelled';
    }
    return 'fallback';
  }
}

/**
 * Renders 1..N captures with the active ExportSettings (crop, tone-map, watermark)
 * into browser File objects ready for native Web Share or direct download.
 */
export async function renderCapturesToFiles(
  captures: CaptureItem[],
  videoName: string,
  fps: number,
  settings: ExportSettings
): Promise<File[]> {
  const usedNames = new Set<string>();
  const logoImage =
    settings.watermark?.enabled && settings.watermark.showLogo && settings.watermark.logoDataUrl
      ? await loadDataUrlAsImage(settings.watermark.logoDataUrl)
      : null;

  const files: File[] = [];
  for (let i = 0; i < captures.length; i++) {
    const cap = captures[i];
    const decoded = await decodeBlobFast(cap.imageBlob);
    try {
      const canvas = renderTransformedCanvas(decoded.source, settings, undefined, {
        timecode: formatTimecode(cap.timeSec, fps),
        logoImage,
      });
      const blob = await canvasToBlob(canvas, settings.format, settings.quality);
      const filename = resolveFilename(
        settings.nameTemplate,
        cap,
        videoName,
        i,
        fps,
        settings.format,
        usedNames
      );
      files.push(new File([blob], filename, { type: blob.type || settings.format }));
    } finally {
      decoded.dispose();
    }
  }
  return files;
}

/**
 * Renders a high-resolution Contact Sheet canvas for PNG or PDF download.
 */
export async function renderContactSheetCanvas(
  captures: CaptureItem[],
  videoName: string,
  fps: number,
  settings: ExportSettings,
  darkBackdrop = false
): Promise<HTMLCanvasElement> {
  const cols = Math.max(1, Math.min(8, Math.round(settings.contactColumns || 4)));
  const margin = Math.max(4, Math.min(48, Math.round(settings.contactMarginPx || 14)));
  const rows = Math.max(1, Math.ceil(captures.length / cols));
  const tileW = 360;
  const tileH = 202;
  const footerH = settings.contactIncludeTimecode || settings.contactIncludeScore ? 28 : 4;
  const headerH = 68;

  const totalW = margin * (cols + 1) + cols * tileW;
  const totalH = headerH + margin * (rows + 1) + rows * (tileH + footerH);

  const canvas = document.createElement('canvas');
  canvas.width = totalW;
  canvas.height = totalH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = darkBackdrop ? '#1f2026' : '#fbfaf9';
  ctx.fillRect(0, 0, totalW, totalH);

  ctx.fillStyle = darkBackdrop ? '#f5f4f2' : '#2b2c32';
  ctx.font = '600 22px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(`Photogramme · ${videoName}`, margin, 36);
  ctx.fillStyle = darkBackdrop ? '#a8a9af' : '#68696e';
  ctx.font = '400 13px "JetBrains Mono", monospace';
  ctx.fillText(
    `${captures.length} frames · ${new Date().toISOString().slice(0, 10)}`,
    margin,
    56
  );

  for (let i = 0; i < captures.length; i++) {
    const cap = captures[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = margin + col * (tileW + margin);
    const y = headerH + margin + row * (tileH + footerH + margin);

    const decoded = await decodeBlobFast(cap.imageBlob);
    try {
      const srcW =
        decoded.source instanceof HTMLImageElement
          ? decoded.source.naturalWidth
          : decoded.source.width;
      const srcH =
        decoded.source instanceof HTMLImageElement
          ? decoded.source.naturalHeight
          : decoded.source.height;

      ctx.fillStyle = darkBackdrop ? '#2b2c32' : '#ecebe8';
      ctx.fillRect(x, y, tileW, tileH);

      const imgRatio = srcW / Math.max(1, srcH);
      const boxRatio = tileW / tileH;
      let dw = tileW;
      let dh = tileH;
      let dx = x;
      let dy = y;
      if (imgRatio > boxRatio) {
        dh = tileW / imgRatio;
        dy = y + (tileH - dh) / 2;
      } else {
        dw = tileH * imgRatio;
        dx = x + (tileW - dw) / 2;
      }
      ctx.drawImage(decoded.source, dx, dy, dw, dh);
    } finally {
      decoded.dispose();
    }

    if (settings.contactIncludeTimecode || settings.contactIncludeScore) {
      ctx.fillStyle = darkBackdrop ? '#d6d7dc' : '#3a3b42';
      ctx.font = '500 12px "JetBrains Mono", monospace';
      const parts: string[] = [];
      if (settings.contactIncludeTimecode) parts.push(formatTimecode(cap.timeSec, fps));
      if (settings.contactIncludeScore) parts.push(`${cap.sharpness.score}/100`);
      ctx.fillText(parts.join('  ·  '), x, y + tileH + 19);
    }
  }

  return canvas;
}

export async function exportContactSheet(
  kind: 'png' | 'pdf',
  captures: CaptureItem[],
  videoName: string,
  fps: number,
  settings: ExportSettings
): Promise<{ totalBytes: number; elapsedMs: number }> {
  const start = performance.now();
  const baseName = videoName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_');

  if (kind === 'png') {
    const canvas = await renderContactSheetCanvas(captures, videoName, fps, settings, false);
    const blob = await canvasToBlob(canvas, 'image/png', 100);
    triggerDownload(blob, `${baseName}_contact_sheet.png`);
    return { totalBytes: blob.size, elapsedMs: Math.round(performance.now() - start) };
  }

  const cols = Math.max(1, Math.min(6, Math.round(settings.contactColumns || 4)));
  const rowsPerPage = 3;
  const perPage = cols * rowsPerPage;
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const pad = 12;

  for (let pageIdx = 0; pageIdx < Math.max(1, Math.ceil(captures.length / perPage)); pageIdx++) {
    if (pageIdx > 0) doc.addPage();
    const slice = captures.slice(pageIdx * perPage, (pageIdx + 1) * perPage);
    const canvas = await renderContactSheetCanvas(slice, videoName, fps, settings, false);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    const availW = pageW - pad * 2;
    const availH = pageH - pad * 2;
    const ratio = canvas.width / Math.max(1, canvas.height);
    let drawW = availW;
    let drawH = drawW / ratio;
    if (drawH > availH) {
      drawH = availH;
      drawW = drawH * ratio;
    }
    doc.addImage(dataUrl, 'JPEG', (pageW - drawW) / 2, (pageH - drawH) / 2, drawW, drawH);
  }

  const pdfBlob = doc.output('blob');
  triggerDownload(pdfBlob, `${baseName}_contact_sheet.pdf`);
  return { totalBytes: pdfBlob.size, elapsedMs: Math.round(performance.now() - start) };
}
