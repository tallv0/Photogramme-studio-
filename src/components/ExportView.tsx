import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Contrast,
  Crop,
  Download,
  Eye,
  FileImage,
  FileText,
  FlipHorizontal2,
  FlipVertical2,
  LayoutGrid,
  Lock,
  RotateCcw,
  RotateCw,
  ScanLine,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Stamp,
  Sun,
  SunMedium,
  Trash2,
  Type,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import type {
  CaptureItem,
  CropAspect,
  ExportFormat,
  ExportHistoryItem,
  ExportSettings,
  FormatCapabilities,
  Locale,
  VideoMeta,
  WatermarkPosition,
  WatermarkScale,
} from '../types/photogramme';
import type { TranslationKey } from '../lib/i18n';
import { formatBytes, formatTimecode } from '../lib/i18n';
import {
  FORMAT_META,
  computeTransformedDimensions,
  decodeBlobFast,
  exportContactSheet,
  loadDataUrlAsImage,
  renderCapturesToFiles,
  renderContactSheetCanvas,
  renderTransformedCanvas,
  resolveFilename,
  runBatchExport,
  shareFilesNative,
  triggerDownload,
  type DrawableImageSource,
} from '../lib/exporter';
import { Button } from './ui/Button';

interface ExportViewProps {
  t: (key: TranslationKey) => string;
  locale: Locale;
  activeSubTab: string;
  videoMeta: VideoMeta | null;
  projectId: string;
  captures: CaptureItem[];
  selectedIds: string[];
  settings: ExportSettings;
  onChangeSettings: (next: ExportSettings) => void;
  capabilities: FormatCapabilities;
  onRecordExport: (item: ExportHistoryItem) => void;
  onNotify: (msg: string) => void;
}

type AdjustTool = 'brightness' | 'contrast' | 'sharpen';

const FORMATS: ExportFormat[] = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
];

const CROPS: Array<{ id: CropAspect; boxClass: string }> = [
  { id: 'original', boxClass: 'h-3.5 w-4.5' },
  { id: '16:9', boxClass: 'h-2.5 w-5' },
  { id: '1:1', boxClass: 'h-3.5 w-3.5' },
  { id: '9:16', boxClass: 'h-4.5 w-2.5' },
  { id: '4:3', boxClass: 'h-3 w-4' },
  { id: 'free', boxClass: 'h-3.5 w-4 border-dashed' },
];

export function ExportView({
  t,
  locale,
  activeSubTab,
  videoMeta,
  projectId,
  captures,
  selectedIds,
  settings,
  onChangeSettings,
  capabilities,
  onRecordExport,
  onNotify,
}: ExportViewProps) {
  const safeVideoName = videoMeta?.name ?? 'photogramme.mp4';
  const safeVideoTitle = videoMeta?.title ?? 'Photogramme';
  const safeFps = videoMeta?.fps ?? 30;

  const [scope, setScope] = useState<'all' | 'selected' | 'favorites'>('all');
  const [activeVisualTool, setActiveVisualTool] = useState<
    'dimensions' | 'adjust' | 'watermark' | null
  >(null);
  const [activeAdjustTool, setActiveAdjustTool] = useState<AdjustTool>('brightness');
  const [previewDims, setPreviewDims] = useState<{ w: number; h: number }>({
    w: videoMeta?.width ?? 0,
    h: videoMeta?.height ?? 0,
  });
  const [canvasBoxAspect, setCanvasBoxAspect] = useState<{ w: number; h: number }>({
    w: 16,
    h: 9,
  });
  const [sharingExport, setSharingExport] = useState(false);
  const [contactColsDraft, setContactColsDraft] = useState(String(settings.contactColumns));
  const [contactMarginDraft, setContactMarginDraft] = useState(String(settings.contactMarginPx));

  useEffect(() => {
    setContactColsDraft(String(settings.contactColumns));
  }, [settings.contactColumns]);

  useEffect(() => {
    setContactMarginDraft(String(settings.contactMarginPx));
  }, [settings.contactMarginPx]);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cropStageRef = useRef<HTMLDivElement | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const logoImgRef = useRef<HTMLImageElement | null>(null);
  const [logoVersion, setLogoVersion] = useState(0);
  const contactPreviewRef = useRef<HTMLCanvasElement | null>(null);
  const cropDragRef = useRef<{
    mode: 'move' | 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';
    startX: number;
    startY: number;
    rectW: number;
    rectH: number;
    init: { top: number; right: number; bottom: number; left: number };
  } | null>(null);
  const decodedCacheRef = useRef<{
    id: string;
    source: DrawableImageSource;
    srcW: number;
    srcH: number;
    dispose: () => void;
  } | null>(null);
  const [decodedVersion, setDecodedVersion] = useState(0);

  const [exportModal, setExportModal] = useState<{
    running: boolean;
    paused: boolean;
    processed: number;
    total: number;
    report?: {
      imageCount: number;
      totalBytes: number;
      elapsedMs: number;
      formatLabel: string;
    };
  } | null>(null);

  const pausedRef = useRef(false);
  const cancelledRef = useRef(false);

  const aliveCaptures = useMemo(
    () => captures.filter((c) => !c.deleted),
    [captures]
  );

  const scopeCounts = useMemo(
    () => ({
      all: aliveCaptures.length,
      selected: aliveCaptures.filter((c) => selectedIds.includes(c.id)).length,
      favorites: aliveCaptures.filter((c) => c.favorite).length,
    }),
    [aliveCaptures, selectedIds]
  );

  const targetCaptures = useMemo(() => {
    if (scope === 'selected' && scopeCounts.selected > 0) {
      return aliveCaptures.filter((c) => selectedIds.includes(c.id));
    }
    if (scope === 'favorites') {
      return aliveCaptures.filter((c) => c.favorite);
    }
    return aliveCaptures;
  }, [aliveCaptures, scope, scopeCounts.selected, selectedIds]);

  const sampleCapture = targetCaptures[0] ?? aliveCaptures[0] ?? null;

  const isDirectFreeCropping = activeVisualTool === 'dimensions' && settings.crop === 'free';

  const hasFreeCropInsets =
    settings.crop === 'free' &&
    (settings.freeCrop.top > 0 ||
      settings.freeCrop.right > 0 ||
      settings.freeCrop.bottom > 0 ||
      settings.freeCrop.left > 0);
  const hasDimensionEdits =
    (settings.crop !== 'original' && settings.crop !== 'free') ||
    hasFreeCropInsets ||
    settings.resizeMode !== 'native';
  const hasAdjustEdits =
    settings.rotation !== 0 ||
    settings.flipH ||
    settings.flipV ||
    settings.brightness !== 0 ||
    settings.contrast !== 0 ||
    settings.sharpen !== 0 ||
    settings.deinterlace ||
    Boolean(settings.hdrToneMap);
  const hasWatermarkEdits = Boolean(settings.watermark?.enabled);
  const hasAnyVisualEdit = hasDimensionEdits || hasAdjustEdits || hasWatermarkEdits;

  // Decode sampleCapture blob ONCE into an ImageBitmap cache when capture changes
  useEffect(() => {
    let cancelled = false;
    if (!sampleCapture) {
      decodedCacheRef.current?.dispose();
      decodedCacheRef.current = null;
      return;
    }
    if (decodedCacheRef.current?.id === sampleCapture.id) return;

    const load = async () => {
      try {
        const decoded = await decodeBlobFast(sampleCapture.imageBlob);
        if (cancelled) {
          decoded.dispose();
          return;
        }
        decodedCacheRef.current?.dispose();
        const srcW =
          decoded.source instanceof HTMLImageElement
            ? decoded.source.naturalWidth
            : decoded.source.width;
        const srcH =
          decoded.source instanceof HTMLImageElement
            ? decoded.source.naturalHeight
            : decoded.source.height;
        decodedCacheRef.current = {
          id: sampleCapture.id,
          source: decoded.source,
          srcW,
          srcH,
          dispose: decoded.dispose,
        };
        setDecodedVersion((v) => v + 1);
      } catch {
        // Ignore transient decode abort
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [sampleCapture]);

  useEffect(() => {
    return () => {
      decodedCacheRef.current?.dispose();
      decodedCacheRef.current = null;
    };
  }, []);

  // Decode watermark PNG logo once when changed
  useEffect(() => {
    let active = true;
    const url = settings.watermark?.logoDataUrl ?? '';
    if (!url) {
      logoImgRef.current = null;
      setLogoVersion((v) => v + 1);
      return;
    }
    void loadDataUrlAsImage(url).then((img) => {
      if (!active) return;
      logoImgRef.current = img;
      setLogoVersion((v) => v + 1);
    });
    return () => {
      active = false;
    };
  }, [settings.watermark?.logoDataUrl]);

  // Ultra-smooth rAF preview render from cached ImageBitmap (bounded to 1280px preview edge)
  useEffect(() => {
    const cached = decodedCacheRef.current;
    const canvas = previewCanvasRef.current;
    if (!cached || !canvas || !sampleCapture) return;

    const rafId = window.requestAnimationFrame(() => {
      const exactDims = computeTransformedDimensions(cached.srcW, cached.srcH, settings);
      setPreviewDims(exactDims);

      // When user is actively dragging the interactive free-crop box, show the full uncropped frame beneath the crop overlay
      const previewSettings: ExportSettings = isDirectFreeCropping
        ? {
            ...settings,
            crop: 'original',
            watermark: { ...settings.watermark, enabled: false },
          }
        : settings;

      const transformed = renderTransformedCanvas(cached.source, previewSettings, 1280, {
        timecode: formatTimecode(sampleCapture.timeSec, safeFps),
        logoImage: logoImgRef.current,
      });
      if (canvas.width !== transformed.width) canvas.width = transformed.width;
      if (canvas.height !== transformed.height) canvas.height = transformed.height;
      setCanvasBoxAspect({ w: transformed.width, h: transformed.height });
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(transformed, 0, 0);
      }
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [sampleCapture, decodedVersion, logoVersion, settings, isDirectFreeCropping, safeFps]);

  // Live Contact Sheet preview canvas when on contactSheet sub-tab
  useEffect(() => {
    if (activeSubTab !== 'contactSheet' || !targetCaptures.length) return;
    let active = true;
    const renderSheet = async () => {
      const target = contactPreviewRef.current;
      if (!target) return;
      const sheet = await renderContactSheetCanvas(
        targetCaptures.slice(0, 12),
        safeVideoName,
        safeFps,
        settings,
        false
      );
      if (!active) return;
      target.width = sheet.width;
      target.height = sheet.height;
      const ctx = target.getContext('2d');
      if (ctx) ctx.drawImage(sheet, 0, 0);
    };
    void renderSheet();
    return () => {
      active = false;
    };
  }, [activeSubTab, targetCaptures, safeVideoName, safeFps, settings]);

  const isFormatSupported = (fmt: ExportFormat) => {
    if (fmt === 'image/jpeg') return capabilities.jpeg;
    if (fmt === 'image/png') return capabilities.png;
    if (fmt === 'image/webp') return capabilities.webp;
    return capabilities.avif;
  };

  const estimatedBytes = useMemo(() => {
    const basePixels = Math.max(1, previewDims.w * previewDims.h);
    const qualityFactor =
      settings.format === 'image/png'
        ? 1.15
        : settings.format === 'image/webp'
          ? (settings.quality / 100) * 0.19
          : (settings.quality / 100) * 0.28;
    return Math.round(targetCaptures.length * basePixels * qualityFactor);
  }, [targetCaptures.length, previewDims, settings.format, settings.quality]);

  const previewFilename = useMemo(() => {
    if (!sampleCapture) {
      return `${safeVideoName.replace(/\.[^.]+$/, '')}_001.${FORMAT_META[settings.format].ext}`;
    }
    return resolveFilename(
      settings.nameTemplate,
      sampleCapture,
      safeVideoName,
      0,
      safeFps,
      settings.format
    );
  }, [sampleCapture, settings.nameTemplate, settings.format, safeVideoName, safeFps]);

  const resetVisualEdits = () => {
    onChangeSettings({
      ...settings,
      crop: 'original',
      freeCrop: { top: 0, right: 0, bottom: 0, left: 0 },
      resizeMode: 'native',
      percent: 100,
      rotation: 0,
      flipH: false,
      flipV: false,
      brightness: 0,
      contrast: 0,
      sharpen: 0,
      deinterlace: false,
      hdrToneMap: false,
      watermark: {
        ...settings.watermark,
        enabled: false,
      },
    });
  };

  const handleUploadWatermarkLogo = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const rawUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawUrl) return;
      const img = new Image();
      img.onload = () => {
        const maxEdge = 512;
        const scale = Math.min(1, maxEdge / Math.max(1, img.naturalWidth, img.naturalHeight));
        const w = Math.max(16, Math.round(img.naturalWidth * scale));
        const h = Math.max(16, Math.round(img.naturalHeight * scale));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, w, h);
          const pngUrl = c.toDataURL('image/png');
          onChangeSettings({
            ...settings,
            watermark: {
              ...settings.watermark,
              enabled: true,
              showLogo: true,
              logoDataUrl: pngUrl,
            },
          });
        }
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  };

  const startCropDrag = (
    mode: 'move' | 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se',
    e: React.PointerEvent<HTMLElement>
  ) => {
    const stage = cropStageRef.current;
    if (!stage) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = stage.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    cropDragRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      rectW: rect.width,
      rectH: rect.height,
      init: { ...settings.freeCrop },
    };
  };

  const moveCropDrag = (e: React.PointerEvent<HTMLElement>) => {
    const drag = cropDragRef.current;
    if (!drag) return;
    e.stopPropagation();
    const dxPct = ((e.clientX - drag.startX) / drag.rectW) * 100;
    const dyPct = ((e.clientY - drag.startY) / drag.rectH) * 100;
    let { top, right, bottom, left } = drag.init;
    const minBox = 10;

    if (drag.mode === 'move') {
      const boxW = Math.max(minBox, 100 - left - right);
      const boxH = Math.max(minBox, 100 - top - bottom);
      const nextLeft = Math.max(0, Math.min(100 - boxW, left + dxPct));
      const nextTop = Math.max(0, Math.min(100 - boxH, top + dyPct));
      left = nextLeft;
      right = 100 - boxW - nextLeft;
      top = nextTop;
      bottom = 100 - boxH - nextTop;
    } else {
      if (drag.mode.includes('w')) {
        left = Math.max(0, Math.min(85, 100 - right - minBox, left + dxPct));
      }
      if (drag.mode.includes('e')) {
        right = Math.max(0, Math.min(85, 100 - left - minBox, right - dxPct));
      }
      if (drag.mode.includes('n')) {
        top = Math.max(0, Math.min(85, 100 - bottom - minBox, top + dyPct));
      }
      if (drag.mode.includes('s')) {
        bottom = Math.max(0, Math.min(85, 100 - top - minBox, bottom - dyPct));
      }
    }

    onChangeSettings({
      ...settings,
      freeCrop: {
        top: Math.round(top),
        right: Math.round(right),
        bottom: Math.round(bottom),
        left: Math.round(left),
      },
    });
  };

  const endCropDrag = (e: React.PointerEvent<HTMLElement>) => {
    if (!cropDragRef.current) return;
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    cropDragRef.current = null;
  };

  const handleShareExport = async () => {
    if (!targetCaptures.length || sharingExport) return;
    setSharingExport(true);
    try {
      const batch = targetCaptures.slice(0, 12);
      const files = await renderCapturesToFiles(batch, safeVideoName, safeFps, settings);
      const outcome = await shareFilesNative(files, safeVideoTitle);
      if (outcome === 'shared') {
        onNotify(t('shareSuccessToast'));
      } else if (outcome === 'fallback') {
        if (files.length === 1) {
          triggerDownload(files[0], files[0].name);
          onNotify(t('shareFallbackToast'));
        } else {
          onNotify(t('shareFallbackToast'));
          void startBatch();
        }
      }
    } catch {
      onNotify(t('shareErrorToast'));
    } finally {
      setSharingExport(false);
    }
  };

  const rotateBy = (delta: 90 | -90) => {
    const next = (((settings.rotation + delta) % 360) + 360) % 360;
    onChangeSettings({ ...settings, rotation: next as 0 | 90 | 180 | 270 });
  };

  const startBatch = async () => {
    if (!targetCaptures.length) return;
    pausedRef.current = false;
    cancelledRef.current = false;
    setExportModal({
      running: true,
      paused: false,
      processed: 0,
      total: targetCaptures.length,
    });

    const result = await runBatchExport(
      targetCaptures,
      safeVideoName,
      safeFps,
      settings,
      {
        isPaused: () => pausedRef.current,
        isCancelled: () => cancelledRef.current,
      },
      (processed, total) => {
        setExportModal((prev) =>
          prev ? { ...prev, processed, total } : prev
        );
      }
    );

    if (result.cancelled) {
      setExportModal(null);
      onNotify(t('exportCancelledToast'));
      return;
    }

    const fmtLabel = `${FORMAT_META[settings.format].label}${result.kind === 'zip' ? ' · ZIP' : ''}`;
    onRecordExport({
      id: `exp-${Date.now()}`,
      projectId,
      projectName: safeVideoTitle,
      createdAt: Date.now(),
      kind: result.kind,
      formatLabel: fmtLabel,
      imageCount: result.imageCount,
      totalBytes: result.totalBytes,
      elapsedMs: result.elapsedMs,
    });
    setExportModal({
      running: false,
      paused: false,
      processed: result.imageCount,
      total: result.imageCount,
      report: {
        imageCount: result.imageCount,
        totalBytes: result.totalBytes,
        elapsedMs: result.elapsedMs,
        formatLabel: fmtLabel,
      },
    });
    onNotify(t('exportCompletedToast'));
  };

  const runContactSheetDownload = async (kind: 'png' | 'pdf') => {
    if (!targetCaptures.length) return;
    const res = await exportContactSheet(
      kind,
      targetCaptures,
      safeVideoName,
      safeFps,
      settings
    );
    onRecordExport({
      id: `exp-${Date.now()}`,
      projectId,
      projectName: `${safeVideoTitle} (${t('subContactSheet')})`,
      createdAt: Date.now(),
      kind: kind === 'png' ? 'contact_png' : 'contact_pdf',
      formatLabel: kind === 'png' ? 'Contact PNG' : 'Contact PDF',
      imageCount: targetCaptures.length,
      totalBytes: res.totalBytes,
      elapsedMs: res.elapsedMs,
    });
    onNotify(t('exportCompletedToast'));
  };

  const activeSliderMeta =
    activeAdjustTool === 'brightness'
      ? {
          label: t('brightness'),
          min: -40,
          max: 40,
          value: settings.brightness,
          display: settings.brightness > 0 ? `+${settings.brightness}` : `${settings.brightness}`,
          onChange: (v: number) => onChangeSettings({ ...settings, brightness: v }),
          onReset: () => onChangeSettings({ ...settings, brightness: 0 }),
        }
      : activeAdjustTool === 'contrast'
        ? {
            label: t('contrast'),
            min: -40,
            max: 40,
            value: settings.contrast,
            display: settings.contrast > 0 ? `+${settings.contrast}` : `${settings.contrast}`,
            onChange: (v: number) => onChangeSettings({ ...settings, contrast: v }),
            onReset: () => onChangeSettings({ ...settings, contrast: 0 }),
          }
        : {
            label: t('softSharpen'),
            min: 0,
            max: 100,
            value: settings.sharpen,
            display: `${settings.sharpen} %`,
            onChange: (v: number) => onChangeSettings({ ...settings, sharpen: v }),
            onReset: () => onChangeSettings({ ...settings, sharpen: 0 }),
          };

  const isEditingInPreview = activeVisualTool !== null;

  return (
    <div className="mx-auto grid w-full max-w-[1400px] grid-cols-1 gap-5 px-3 pb-24 pt-3 lg:grid-cols-[minmax(0,1.35fr)_minmax(290px,0.65fr)] lg:gap-6 sm:px-6 lg:pb-12 items-start">
      {/* Left: Unified Phone-Gallery Live Preview & Editor + Non-Visual Settings Cards */}
      <section className="min-w-0 w-full space-y-5">
        {/* TOP BLOCK: Unified Live Preview + Integrated Mobile-Style Editor (Dimensions & Retouches) */}
        <div className="min-w-0 w-full overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
          {/* Compact Top Info Bar */}
          <div className="flex items-center justify-between gap-2 border-b border-border/80 px-4 py-2.5 sm:px-5">
            <div className="flex min-w-0 items-center gap-2">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                <Eye className="h-3.5 w-3.5" />
              </span>
              <h2 className="truncate whitespace-nowrap text-sm font-semibold tracking-tight">
                {t('livePreviewTitle')}
              </h2>
            </div>

            <div className="flex shrink-0 items-center gap-2.5">
              {sampleCapture && (
                <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                  {previewDims.w}×{previewDims.h}
                  <span className="mx-1.5 opacity-40">·</span>
                  {formatTimecode(sampleCapture.timeSec, safeFps)}
                </span>
              )}
              {hasAnyVisualEdit && (
                <button
                  type="button"
                  onClick={resetVisualEdits}
                  title={t('reset')}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-border bg-background px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span className="hidden sm:inline">{t('reset')}</span>
                </button>
              )}
            </div>
          </div>

          {/* Live Rendered Preview Stage (with Direct Interactive Touch Crop Overlay) */}
          <div className="bg-neutral-950 p-2.5 sm:p-3">
            <div className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-xl bg-neutral-950">
              {sampleCapture ? (
                <div
                  ref={cropStageRef}
                  style={{ aspectRatio: `${canvasBoxAspect.w} / ${canvasBoxAspect.h}` }}
                  className="relative flex max-h-full max-w-full items-center justify-center select-none"
                >
                  <canvas
                    ref={previewCanvasRef}
                    className="block h-full w-full object-contain"
                  />

                  {/* Interactive Direct Touch Crop Frame when Dimensions -> Free is active */}
                  {isDirectFreeCropping && (
                    <div className="absolute inset-0 z-10 touch-none">
                      {/* Exterior dimmed masks */}
                      <div
                        className="pointer-events-none absolute inset-x-0 top-0 bg-black/60"
                        style={{ height: `${settings.freeCrop.top}%` }}
                      />
                      <div
                        className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/60"
                        style={{ height: `${settings.freeCrop.bottom}%` }}
                      />
                      <div
                        className="pointer-events-none absolute left-0 bg-black/60"
                        style={{
                          top: `${settings.freeCrop.top}%`,
                          bottom: `${settings.freeCrop.bottom}%`,
                          width: `${settings.freeCrop.left}%`,
                        }}
                      />
                      <div
                        className="pointer-events-none absolute right-0 bg-black/60"
                        style={{
                          top: `${settings.freeCrop.top}%`,
                          bottom: `${settings.freeCrop.bottom}%`,
                          width: `${settings.freeCrop.right}%`,
                        }}
                      />

                      {/* Active draggable crop box */}
                      <div
                        onPointerDown={(e) => startCropDrag('move', e)}
                        onPointerMove={moveCropDrag}
                        onPointerUp={endCropDrag}
                        onPointerCancel={endCropDrag}
                        style={{
                          top: `${settings.freeCrop.top}%`,
                          right: `${settings.freeCrop.right}%`,
                          bottom: `${settings.freeCrop.bottom}%`,
                          left: `${settings.freeCrop.left}%`,
                        }}
                        className="absolute cursor-move border-[1.5px] border-white shadow-[0_0_0_1px_rgba(0,0,0,0.45)]"
                      >
                        {/* Rule of thirds interior grid */}
                        <div className="pointer-events-none absolute inset-y-0 left-1/3 w-px bg-white/35" />
                        <div className="pointer-events-none absolute inset-y-0 left-2/3 w-px bg-white/35" />
                        <div className="pointer-events-none absolute inset-x-0 top-1/3 h-px bg-white/35" />
                        <div className="pointer-events-none absolute inset-x-0 top-2/3 h-px bg-white/35" />

                        {/* 4 Corner Handles (44px touch targets) */}
                        <div
                          onPointerDown={(e) => startCropDrag('nw', e)}
                          onPointerMove={moveCropDrag}
                          onPointerUp={endCropDrag}
                          onPointerCancel={endCropDrag}
                          className="absolute -left-5 -top-5 grid h-11 w-11 cursor-nwse-resize place-items-center touch-none"
                        >
                          <span className="h-4 w-4 rounded-tl-sm border-l-[3px] border-t-[3px] border-white drop-shadow" />
                        </div>
                        <div
                          onPointerDown={(e) => startCropDrag('ne', e)}
                          onPointerMove={moveCropDrag}
                          onPointerUp={endCropDrag}
                          onPointerCancel={endCropDrag}
                          className="absolute -right-5 -top-5 grid h-11 w-11 cursor-nesw-resize place-items-center touch-none"
                        >
                          <span className="h-4 w-4 rounded-tr-sm border-r-[3px] border-t-[3px] border-white drop-shadow" />
                        </div>
                        <div
                          onPointerDown={(e) => startCropDrag('sw', e)}
                          onPointerMove={moveCropDrag}
                          onPointerUp={endCropDrag}
                          onPointerCancel={endCropDrag}
                          className="absolute -bottom-5 -left-5 grid h-11 w-11 cursor-nesw-resize place-items-center touch-none"
                        >
                          <span className="h-4 w-4 rounded-bl-sm border-b-[3px] border-l-[3px] border-white drop-shadow" />
                        </div>
                        <div
                          onPointerDown={(e) => startCropDrag('se', e)}
                          onPointerMove={moveCropDrag}
                          onPointerUp={endCropDrag}
                          onPointerCancel={endCropDrag}
                          className="absolute -bottom-5 -right-5 grid h-11 w-11 cursor-nwse-resize place-items-center touch-none"
                        >
                          <span className="h-4 w-4 rounded-br-sm border-b-[3px] border-r-[3px] border-white drop-shadow" />
                        </div>

                        {/* 4 Edge Drag Bars */}
                        <div
                          onPointerDown={(e) => startCropDrag('n', e)}
                          onPointerMove={moveCropDrag}
                          onPointerUp={endCropDrag}
                          onPointerCancel={endCropDrag}
                          className="absolute -top-4 left-6 right-6 flex h-8 cursor-ns-resize items-center justify-center touch-none"
                        >
                          <span className="h-1 w-8 rounded-full bg-white/90 shadow" />
                        </div>
                        <div
                          onPointerDown={(e) => startCropDrag('s', e)}
                          onPointerMove={moveCropDrag}
                          onPointerUp={endCropDrag}
                          onPointerCancel={endCropDrag}
                          className="absolute -bottom-4 left-6 right-6 flex h-8 cursor-ns-resize items-center justify-center touch-none"
                        >
                          <span className="h-1 w-8 rounded-full bg-white/90 shadow" />
                        </div>
                        <div
                          onPointerDown={(e) => startCropDrag('w', e)}
                          onPointerMove={moveCropDrag}
                          onPointerUp={endCropDrag}
                          onPointerCancel={endCropDrag}
                          className="absolute -left-4 bottom-6 top-6 flex w-8 cursor-ew-resize items-center justify-center touch-none"
                        >
                          <span className="h-8 w-1 rounded-full bg-white/90 shadow" />
                        </div>
                        <div
                          onPointerDown={(e) => startCropDrag('e', e)}
                          onPointerMove={moveCropDrag}
                          onPointerUp={endCropDrag}
                          onPointerCancel={endCropDrag}
                          className="absolute -right-4 bottom-6 top-6 flex w-8 cursor-ew-resize items-center justify-center touch-none"
                        >
                          <span className="h-8 w-1 rounded-full bg-white/90 shadow" />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <p className="px-4 text-center text-xs text-neutral-400">
                  {t('noCapturesTitle')}
                </p>
              )}
            </div>
          </div>

          {/* Integrated Mobile-Gallery Editor Mode Tabs (Dimensions · Retouches · Filigrane) */}
          <div className="grid grid-cols-3 divide-x divide-border/70 border-t border-border/80 bg-muted/20">
            <button
              type="button"
              aria-expanded={activeVisualTool === 'dimensions'}
              onClick={() =>
                setActiveVisualTool((cur) => (cur === 'dimensions' ? null : 'dimensions'))
              }
              className={`relative flex h-10 items-center justify-center gap-1.5 px-2 text-xs font-medium transition-colors cursor-pointer ${
                activeVisualTool === 'dimensions'
                  ? 'bg-card text-primary font-semibold'
                  : 'text-muted-foreground hover:bg-muted/40 hover:text-foreground'
              }`}
            >
              <Crop className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t('subDimensions')}</span>
              {hasDimensionEdits && (
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
              )}
              <ChevronDown
                className={`hidden h-3.5 w-3.5 shrink-0 opacity-60 transition-transform duration-150 sm:block ${
                  activeVisualTool === 'dimensions' ? 'rotate-180 opacity-100' : ''
                }`}
              />
              {activeVisualTool === 'dimensions' && (
                <span className="absolute inset-x-4 bottom-0 h-0.5 rounded-full bg-primary" />
              )}
            </button>

            <button
              type="button"
              aria-expanded={activeVisualTool === 'adjust'}
              onClick={() =>
                setActiveVisualTool((cur) => (cur === 'adjust' ? null : 'adjust'))
              }
              className={`relative flex h-10 items-center justify-center gap-1.5 px-2 text-xs font-medium transition-colors cursor-pointer ${
                activeVisualTool === 'adjust'
                  ? 'bg-card text-primary font-semibold'
                  : 'text-muted-foreground hover:bg-muted/40 hover:text-foreground'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t('subAdjust')}</span>
              {hasAdjustEdits && (
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
              )}
              <ChevronDown
                className={`hidden h-3.5 w-3.5 shrink-0 opacity-60 transition-transform duration-150 sm:block ${
                  activeVisualTool === 'adjust' ? 'rotate-180 opacity-100' : ''
                }`}
              />
              {activeVisualTool === 'adjust' && (
                <span className="absolute inset-x-4 bottom-0 h-0.5 rounded-full bg-primary" />
              )}
            </button>

            <button
              type="button"
              aria-expanded={activeVisualTool === 'watermark'}
              onClick={() =>
                setActiveVisualTool((cur) => (cur === 'watermark' ? null : 'watermark'))
              }
              className={`relative flex h-10 items-center justify-center gap-1.5 px-2 text-xs font-medium transition-colors cursor-pointer ${
                activeVisualTool === 'watermark'
                  ? 'bg-card text-primary font-semibold'
                  : 'text-muted-foreground hover:bg-muted/40 hover:text-foreground'
              }`}
            >
              <Stamp className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t('subWatermark')}</span>
              {hasWatermarkEdits && (
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
              )}
              <ChevronDown
                className={`hidden h-3.5 w-3.5 shrink-0 opacity-60 transition-transform duration-150 sm:block ${
                  activeVisualTool === 'watermark' ? 'rotate-180 opacity-100' : ''
                }`}
              />
              {activeVisualTool === 'watermark' && (
                <span className="absolute inset-x-4 bottom-0 h-0.5 rounded-full bg-primary" />
              )}
            </button>
          </div>

          {/* Integrated Drawer 1: Dimensions & Crop directly below live photo */}
          {activeVisualTool === 'dimensions' && (
            <div className="space-y-3.5 border-t border-border/80 bg-card p-3.5 sm:p-4">
              {/* Visual Aspect Ratio Strip (phone gallery style) */}
              <div
                onWheel={(e) => {
                  const el = e.currentTarget;
                  if (el.scrollWidth > el.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                    el.scrollLeft += e.deltaY;
                  }
                }}
                className="flex flex-nowrap items-center gap-1.5 overflow-x-auto overscroll-x-contain no-scrollbar sm:grid sm:grid-cols-6"
              >
                {CROPS.map(({ id, boxClass }) => {
                  const active = settings.crop === id;
                  const label =
                    id === 'original'
                      ? t('cropOriginal')
                      : id === 'free'
                        ? t('cropFree')
                        : id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onChangeSettings({ ...settings, crop: id })}
                      className={`flex h-14 min-w-[66px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-xl border px-2 transition-all cursor-pointer sm:min-w-0 ${
                        active
                          ? 'border-primary bg-primary/[0.08] text-primary ring-1 ring-primary/25'
                          : 'border-border/80 bg-muted/20 text-muted-foreground hover:bg-muted/45 hover:text-foreground'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`rounded-[3px] border-[1.5px] ${boxClass} ${
                          active ? 'border-primary bg-primary/15' : 'border-current opacity-75'
                        }`}
                      />
                      <span className="text-[11px] font-medium leading-none">{label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Free-crop direct-drag helper + precision inset sliders */}
              {settings.crop === 'free' && (
                <div className="space-y-2.5 rounded-xl border border-border/60 bg-muted/20 p-3">
                  <p className="text-[11px] font-medium text-muted-foreground">
                    {t('directCropHint')}
                  </p>
                  <div className="grid grid-cols-2 gap-2.5">
                    {(
                      [
                        ['top', 'freeCropTop'],
                        ['bottom', 'freeCropBottom'],
                        ['left', 'freeCropLeft'],
                        ['right', 'freeCropRight'],
                      ] as const
                    ).map(([edge, labelKey]) => {
                      const val = settings.freeCrop?.[edge] ?? 0;
                      const opposite =
                        edge === 'left'
                          ? settings.freeCrop.right
                          : edge === 'right'
                            ? settings.freeCrop.left
                            : edge === 'top'
                              ? settings.freeCrop.bottom
                              : settings.freeCrop.top;
                      const maxEdge = Math.max(0, Math.min(85, 90 - opposite));
                      return (
                        <label key={edge} className="space-y-1 text-[11px] text-muted-foreground">
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-foreground">{t(labelKey)}</span>
                            <span className="font-mono tabular-nums">{val}%</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={maxEdge}
                            step={1}
                            value={Math.min(val, maxEdge)}
                            onChange={(e) =>
                              onChangeSettings({
                                ...settings,
                                freeCrop: {
                                  ...settings.freeCrop,
                                  [edge]: Number(e.target.value),
                                },
                              })
                            }
                            className="w-full accent-primary cursor-pointer"
                          />
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Compact Resize Mode Segmented Control */}
              <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted/70 p-1">
                {(
                  [
                    ['native', 'resizeModeNative'],
                    ['custom_px', 'resizeModePx'],
                    ['percent', 'resizeModePercent'],
                  ] as const
                ).map(([mode, labelKey]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onChangeSettings({ ...settings, resizeMode: mode })}
                    className={`h-8 truncate rounded-lg px-2 text-[11px] font-medium transition-all cursor-pointer sm:text-xs ${
                      settings.resizeMode === mode
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {t(labelKey)}
                  </button>
                ))}
              </div>

              {settings.resizeMode === 'custom_px' && (
                <div className="flex items-end gap-2 rounded-xl border border-border/60 bg-muted/20 p-3">
                  <label className="min-w-0 flex-1 text-[11px] font-medium text-muted-foreground">
                    {t('widthLabel')}
                    <input
                      type="number"
                      min={64}
                      max={7680}
                      value={settings.width}
                      onChange={(e) =>
                        onChangeSettings({
                          ...settings,
                          width: Math.max(64, Number(e.target.value)),
                        })
                      }
                      className="mt-1 h-9 w-full rounded-lg border border-input bg-background px-2.5 font-mono text-xs text-foreground tabular-nums sm:text-sm"
                    />
                  </label>

                  <button
                    type="button"
                    aria-pressed={settings.lockAspect}
                    aria-label={t('lockAspectRatio')}
                    title={t('lockAspectRatio')}
                    onClick={() =>
                      onChangeSettings({ ...settings, lockAspect: !settings.lockAspect })
                    }
                    className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg border transition-colors cursor-pointer ${
                      settings.lockAspect
                        ? 'border-primary/40 bg-primary/10 text-primary'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {settings.lockAspect ? (
                      <Lock className="h-3.5 w-3.5" />
                    ) : (
                      <Unlock className="h-3.5 w-3.5" />
                    )}
                  </button>

                  <label className="min-w-0 flex-1 text-[11px] font-medium text-muted-foreground">
                    {t('heightLabel')}
                    <input
                      type="number"
                      min={64}
                      max={4320}
                      disabled={settings.lockAspect}
                      value={settings.height}
                      onChange={(e) =>
                        onChangeSettings({
                          ...settings,
                          height: Math.max(64, Number(e.target.value)),
                        })
                      }
                      className="mt-1 h-9 w-full rounded-lg border border-input bg-background px-2.5 font-mono text-xs text-foreground tabular-nums disabled:opacity-50 sm:text-sm"
                    />
                  </label>
                </div>
              )}

              {settings.resizeMode === 'percent' && (
                <div className="space-y-2 rounded-xl border border-border/60 bg-muted/20 px-3.5 py-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-muted-foreground">{t('scaleLabel')}</span>
                    <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                      {settings.percent} %
                    </span>
                  </div>
                  <input
                    type="range"
                    min={25}
                    max={150}
                    step={5}
                    value={settings.percent}
                    onChange={(e) =>
                      onChangeSettings({ ...settings, percent: Number(e.target.value) })
                    }
                    className="w-full accent-primary cursor-pointer"
                  />
                </div>
              )}
            </div>
          )}

          {/* Integrated Drawer 2: Mobile-Gallery Photo Adjustments directly below live photo */}
          {activeVisualTool === 'adjust' && (
            <div className="space-y-3.5 border-t border-border/80 bg-card p-3.5 sm:p-4">
              {/* Row 1: Symmetrical Quick Geometry Bar (Rotate -90° / +90° / Flip H / Flip V) */}
              <div className="grid grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() => rotateBy(-90)}
                  aria-label="-90°"
                  title="-90°"
                  className="flex h-9 items-center justify-center gap-1.5 rounded-xl border border-border/80 bg-muted/20 text-xs font-medium text-foreground transition-colors hover:bg-muted/50 cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span className="font-mono text-[11px]">-90°</span>
                </button>
                <button
                  type="button"
                  onClick={() => rotateBy(90)}
                  aria-label="+90°"
                  title="+90°"
                  className={`flex h-9 items-center justify-center gap-1.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                    settings.rotation !== 0
                      ? 'border-primary/40 bg-primary/[0.08] text-primary'
                      : 'border-border/80 bg-muted/20 text-foreground hover:bg-muted/50'
                  }`}
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  <span className="font-mono text-[11px]">
                    {settings.rotation !== 0 ? `${settings.rotation}°` : '+90°'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeSettings({ ...settings, flipH: !settings.flipH })}
                  aria-pressed={settings.flipH}
                  title={t('flipH')}
                  className={`flex h-9 items-center justify-center gap-1.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                    settings.flipH
                      ? 'border-primary bg-primary/[0.08] text-primary ring-1 ring-primary/25'
                      : 'border-border/80 bg-muted/20 text-foreground hover:bg-muted/50'
                  }`}
                >
                  <FlipHorizontal2 className="h-3.5 w-3.5" />
                  <span className="text-[11px]">H</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeSettings({ ...settings, flipV: !settings.flipV })}
                  aria-pressed={settings.flipV}
                  title={t('flipV')}
                  className={`flex h-9 items-center justify-center gap-1.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                    settings.flipV
                      ? 'border-primary bg-primary/[0.08] text-primary ring-1 ring-primary/25'
                      : 'border-border/80 bg-muted/20 text-foreground hover:bg-muted/50'
                  }`}
                >
                  <FlipVertical2 className="h-3.5 w-3.5" />
                  <span className="text-[11px]">V</span>
                </button>
              </div>

              {/* Row 2: Single Active Precision Dial Slider (Phone Gallery signature control) */}
              <div className="space-y-2 rounded-xl border border-border/60 bg-muted/20 px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    {activeSliderMeta.label}
                  </span>
                  <button
                    type="button"
                    onClick={activeSliderMeta.onReset}
                    title={t('reset')}
                    className={`rounded-md px-2 py-0.5 font-mono text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                      activeSliderMeta.value !== 0
                        ? 'bg-primary/12 text-primary'
                        : 'text-foreground'
                    }`}
                  >
                    {activeSliderMeta.display}
                  </button>
                </div>

                {/* Graduated precision ticks + range slider */}
                <div className="space-y-1">
                  <input
                    type="range"
                    min={activeSliderMeta.min}
                    max={activeSliderMeta.max}
                    value={activeSliderMeta.value}
                    onChange={(e) => activeSliderMeta.onChange(Number(e.target.value))}
                    aria-label={activeSliderMeta.label}
                    className="w-full accent-primary cursor-pointer"
                  />
                  <div
                    className="flex items-center justify-between px-1 opacity-40"
                    aria-hidden="true"
                  >
                    {Array.from({ length: 17 }, (_, i) => (
                      <span
                        key={i}
                        className={`w-px rounded-full bg-foreground ${
                          i === 8 ? 'h-2.5 bg-primary opacity-100' : i % 4 === 0 ? 'h-2' : 'h-1'
                        }`}
                      />
                    ))}
                  </div>
                </div>
              </div>

              {/* Row 3: Phone-Gallery Tool Selector Carousel */}
              <div className="grid grid-cols-4 gap-2">
                {(
                  [
                    {
                      id: 'brightness' as const,
                      label: t('brightness'),
                      icon: Sun,
                      modified: settings.brightness !== 0,
                      val: settings.brightness,
                    },
                    {
                      id: 'contrast' as const,
                      label: t('contrast'),
                      icon: Contrast,
                      modified: settings.contrast !== 0,
                      val: settings.contrast,
                    },
                    {
                      id: 'sharpen' as const,
                      label: t('softSharpen'),
                      icon: Sparkles,
                      modified: settings.sharpen > 0,
                      val: settings.sharpen,
                    },
                  ] as const
                ).map((tool) => {
                  const Icon = tool.icon;
                  const selected = activeAdjustTool === tool.id;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => setActiveAdjustTool(tool.id)}
                      className={`relative flex flex-col items-center justify-center gap-1 rounded-xl border py-2.5 px-1 transition-all cursor-pointer ${
                        selected
                          ? 'border-primary bg-primary/[0.08] text-primary ring-1 ring-primary/25'
                          : 'border-border/80 bg-muted/20 text-muted-foreground hover:bg-muted/45 hover:text-foreground'
                      }`}
                    >
                      {tool.modified && (
                        <span
                          aria-hidden="true"
                          className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-primary"
                        />
                      )}
                      <Icon className="h-4 w-4" />
                      <span className="max-w-full truncate text-[10px] font-medium sm:text-[11px]">
                        {tool.label}
                      </span>
                    </button>
                  );
                })}

                {/* Direct Deinterlace toggle button */}
                <button
                  type="button"
                  aria-pressed={settings.deinterlace}
                  onClick={() =>
                    onChangeSettings({ ...settings, deinterlace: !settings.deinterlace })
                  }
                  className={`relative flex flex-col items-center justify-center gap-1 rounded-xl border py-2.5 px-1 transition-all cursor-pointer ${
                    settings.deinterlace
                      ? 'border-primary bg-primary/[0.08] text-primary ring-1 ring-primary/25'
                      : 'border-border/80 bg-muted/20 text-muted-foreground hover:bg-muted/45 hover:text-foreground'
                  }`}
                >
                  {settings.deinterlace && (
                    <span
                      aria-hidden="true"
                      className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-primary"
                    />
                  )}
                  <ScanLine className="h-4 w-4" />
                  <span className="max-w-full truncate text-[10px] font-medium sm:text-[11px]">
                    {t('deinterlace')}
                  </span>
                </button>
              </div>

              {/* Row 4: HDR -> SDR Tone Mapping toggle */}
              <label className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/20 px-3.5 py-2.5 cursor-pointer">
                <div className="flex min-w-0 items-center gap-2.5">
                  <SunMedium
                    className={`h-4 w-4 shrink-0 ${
                      settings.hdrToneMap ? 'text-primary' : 'text-muted-foreground'
                    }`}
                  />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-foreground">
                      {t('hdrToneMapLabel')}
                    </p>
                    {videoMeta?.isHdr && (
                      <p className="truncate text-[11px] text-primary">
                        {t('hdrToneMapAutoNote')}
                      </p>
                    )}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(settings.hdrToneMap)}
                  onChange={(e) =>
                    onChangeSettings({ ...settings, hdrToneMap: e.target.checked })
                  }
                  className="h-4 w-4 shrink-0 accent-primary cursor-pointer"
                />
              </label>
            </div>
          )}

          {/* Integrated Drawer 3: Complete Watermark / Overlay Editor (Text · Timecode · PNG Logo) */}
          {activeVisualTool === 'watermark' && (
            <div className="space-y-3.5 border-t border-border/80 bg-card p-3.5 sm:p-4">
              {/* Master Enable Toggle */}
              <label className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/20 px-3.5 py-2.5 cursor-pointer">
                <span className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <Stamp className="h-4 w-4 text-primary" />
                  <span>{t('watermarkEnable')}</span>
                </span>
                <input
                  type="checkbox"
                  checked={Boolean(settings.watermark?.enabled)}
                  onChange={(e) =>
                    onChangeSettings({
                      ...settings,
                      watermark: { ...settings.watermark, enabled: e.target.checked },
                    })
                  }
                  className="h-4 w-4 accent-primary cursor-pointer"
                />
              </label>

              {settings.watermark?.enabled && (
                <div className="space-y-3">
                  {/* Text + Timecode row */}
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div className="space-y-1.5 rounded-xl border border-border/60 bg-muted/15 p-2.5">
                      <label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings.watermark.showText}
                          onChange={(e) =>
                            onChangeSettings({
                              ...settings,
                              watermark: { ...settings.watermark, showText: e.target.checked },
                            })
                          }
                          className="h-4 w-4 accent-primary"
                        />
                        <span>{t('watermarkTextLabel')}</span>
                      </label>
                      {settings.watermark.showText && (
                        <input
                          type="text"
                          value={settings.watermark.text}
                          placeholder={t('watermarkTextPlaceholder')}
                          onChange={(e) =>
                            onChangeSettings({
                              ...settings,
                              watermark: { ...settings.watermark, text: e.target.value },
                            })
                          }
                          className="h-8 w-full rounded-lg border border-input bg-background px-2.5 text-xs text-foreground"
                        />
                      )}
                    </div>

                    <div className="flex flex-col justify-between gap-2 rounded-xl border border-border/60 bg-muted/15 p-2.5">
                      <label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings.watermark.showTimecode}
                          onChange={(e) =>
                            onChangeSettings({
                              ...settings,
                              watermark: {
                                ...settings.watermark,
                                showTimecode: e.target.checked,
                              },
                            })
                          }
                          className="h-4 w-4 accent-primary"
                        />
                        <span>{t('watermarkTimecodeLabel')}</span>
                      </label>
                      {sampleCapture && (
                        <p className="font-mono text-[11px] tabular-nums text-muted-foreground">
                          {formatTimecode(sampleCapture.timeSec, safeFps)}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* PNG Logo uploader */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/15 p-2.5">
                    <label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.watermark.showLogo}
                        onChange={(e) =>
                          onChangeSettings({
                            ...settings,
                            watermark: { ...settings.watermark, showLogo: e.target.checked },
                          })
                        }
                        className="h-4 w-4 accent-primary"
                      />
                      <span>{t('watermarkLogoLabel')}</span>
                    </label>

                    <div className="flex items-center gap-2">
                      {settings.watermark.logoDataUrl && (
                        <img
                          src={settings.watermark.logoDataUrl}
                          alt=""
                          className="h-7 w-7 rounded-md border border-border bg-neutral-900 object-contain p-0.5"
                        />
                      )}
                      <input
                        ref={logoInputRef}
                        type="file"
                        accept="image/png,image/webp,image/svg+xml"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadWatermarkLogo(f);
                          e.target.value = '';
                        }}
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-8 text-[11px]"
                        onClick={() => logoInputRef.current?.click()}
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>{t('watermarkUploadLogo')}</span>
                      </Button>
                      {settings.watermark.logoDataUrl && (
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8"
                          aria-label={t('watermarkRemoveLogo')}
                          title={t('watermarkRemoveLogo')}
                          onClick={() =>
                            onChangeSettings({
                              ...settings,
                              watermark: {
                                ...settings.watermark,
                                showLogo: false,
                                logoDataUrl: '',
                              },
                            })
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Position 5-anchor selector */}
                  <div className="space-y-1.5">
                    <span className="text-[11px] font-medium text-muted-foreground">
                      {t('watermarkPositionLabel')}
                    </span>
                    <div className="grid grid-cols-5 gap-1.5">
                      {(
                        [
                          ['top-left', 'posTopLeft', '↖'],
                          ['top-right', 'posTopRight', '↗'],
                          ['center', 'posCenter', '◎'],
                          ['bottom-left', 'posBottomLeft', '↙'],
                          ['bottom-right', 'posBottomRight', '↘'],
                        ] as Array<[WatermarkPosition, TranslationKey, string]>
                      ).map(([pos, labelKey, glyph]) => {
                        const active = settings.watermark.position === pos;
                        return (
                          <button
                            key={pos}
                            type="button"
                            title={t(labelKey)}
                            aria-label={t(labelKey)}
                            onClick={() =>
                              onChangeSettings({
                                ...settings,
                                watermark: { ...settings.watermark, position: pos },
                              })
                            }
                            className={`flex h-9 items-center justify-center rounded-xl border text-sm font-medium transition-colors cursor-pointer ${
                              active
                                ? 'border-primary bg-primary/[0.08] text-primary ring-1 ring-primary/25'
                                : 'border-border/80 bg-muted/20 text-muted-foreground hover:text-foreground'
                            }`}
                          >
                            {glyph}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Scale + Opacity */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <span className="text-[11px] font-medium text-muted-foreground">
                        {t('watermarkScaleLabel')}
                      </span>
                      <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted/70 p-1">
                        {(
                          [
                            ['sm', 'scaleSmall'],
                            ['md', 'scaleMedium'],
                            ['lg', 'scaleLarge'],
                          ] as Array<[WatermarkScale, TranslationKey]>
                        ).map(([sc, key]) => (
                          <button
                            key={sc}
                            type="button"
                            onClick={() =>
                              onChangeSettings({
                                ...settings,
                                watermark: { ...settings.watermark, scale: sc },
                              })
                            }
                            className={`h-7 rounded-lg text-[11px] font-medium transition-all cursor-pointer ${
                              settings.watermark.scale === sc
                                ? 'bg-background text-foreground shadow-xs'
                                : 'text-muted-foreground hover:text-foreground'
                            }`}
                          >
                            {t(key)}
                          </button>
                        ))}
                      </div>
                    </div>

                    <label className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-medium text-muted-foreground">
                          {t('watermarkOpacityLabel')}
                        </span>
                        <span className="font-mono font-semibold tabular-nums text-foreground">
                          {settings.watermark.opacity} %
                        </span>
                      </div>
                      <input
                        type="range"
                        min={10}
                        max={100}
                        step={5}
                        value={settings.watermark.opacity}
                        onChange={(e) =>
                          onChangeSettings({
                            ...settings,
                            watermark: {
                              ...settings.watermark,
                              opacity: Number(e.target.value),
                            },
                          })
                        }
                        className="w-full accent-primary cursor-pointer"
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Quiet Filename Strip when not editing inside preview */}
          {!isEditingInPreview && sampleCapture && (
            <div className="border-t border-border/80 bg-muted/15 px-4 py-2 text-center font-mono text-[11px] text-muted-foreground">
              <p className="truncate" title={previewFilename}>
                {previewFilename}
              </p>
            </div>
          )}
        </div>

        {/* SEPARATE NON-VISUAL SUB-VIEWS (Format, Naming, Metadata, Contact Sheet) */}

        {/* Sub-view: Format & Compression */}
        {activeSubTab === 'format' && (
          <div className="min-w-0 w-full overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
            <div className="flex items-center gap-2 border-b border-border/80 px-4 py-3 sm:px-5">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                <FileImage className="h-3.5 w-3.5" />
              </span>
              <h2 className="truncate whitespace-nowrap text-sm font-semibold tracking-tight">
                {t('subFormat')}
              </h2>
            </div>

            <div className="space-y-4 p-4 sm:p-5">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {FORMATS.map((fmt) => {
                  const supported = isFormatSupported(fmt);
                  const meta = FORMAT_META[fmt];
                  const active = settings.format === fmt;
                  return (
                    <button
                      key={fmt}
                      type="button"
                      disabled={!supported}
                      onClick={() => onChangeSettings({ ...settings, format: fmt })}
                      className={`flex min-h-[64px] flex-col items-center justify-center rounded-xl border px-3 py-2.5 text-center transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 ${
                        active
                          ? 'border-primary bg-primary/[0.08] ring-1 ring-primary/25'
                          : 'border-border/80 bg-muted/20 hover:border-foreground/25 hover:bg-muted/45'
                      }`}
                    >
                      <span
                        className={`text-sm font-semibold tracking-tight ${
                          active ? 'text-primary' : 'text-foreground'
                        }`}
                      >
                        {meta.label}
                      </span>
                      <span className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                        {!supported
                          ? t('formatUnsupported')
                          : !meta.supportsQuality
                            ? t('formatLossless')
                            : `.${meta.ext}`}
                      </span>
                    </button>
                  );
                })}
              </div>

              {FORMAT_META[settings.format].supportsQuality && (
                <div className="space-y-2.5 rounded-xl border border-border/60 bg-muted/25 p-3.5">
                  <div className="flex items-center justify-between text-xs">
                    <label
                      htmlFor="export-quality"
                      className="font-medium text-muted-foreground"
                    >
                      {t('qualityLabel')}
                    </label>
                    <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                      {settings.quality} %
                    </span>
                  </div>
                  <input
                    id="export-quality"
                    type="range"
                    min={20}
                    max={100}
                    value={settings.quality}
                    onChange={(e) =>
                      onChangeSettings({ ...settings, quality: Number(e.target.value) })
                    }
                    className="w-full accent-primary cursor-pointer"
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {/* Sub-view: Dynamic Filename Template (Clean — NO helper token buttons) */}
        {activeSubTab === 'naming' && (
          <div className="min-w-0 w-full overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
            <div className="flex items-center gap-2 border-b border-border/80 px-4 py-3 sm:px-5">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                <Type className="h-3.5 w-3.5" />
              </span>
              <h2 className="truncate whitespace-nowrap text-sm font-semibold tracking-tight">
                {t('subNaming')}
              </h2>
            </div>

            <div className="space-y-3.5 p-4 sm:p-5">
              <input
                type="text"
                value={settings.nameTemplate}
                onChange={(e) =>
                  onChangeSettings({ ...settings, nameTemplate: e.target.value })
                }
                aria-label={t('namingTitle')}
                className="h-10 w-full rounded-xl border border-input bg-background px-3 font-mono text-xs sm:text-sm"
              />

              <div className="rounded-xl border border-border/60 bg-muted/25 px-3.5 py-2.5">
                <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  {t('namingPreview')}
                </p>
                <p className="mt-1 break-all font-mono text-xs font-semibold text-foreground sm:text-sm">
                  {previewFilename}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Sub-view: Metadata & Sidecar JSON / CSV */}
        {activeSubTab === 'metadata' && (
          <div className="min-w-0 w-full overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
            <div className="flex items-center gap-2 border-b border-border/80 px-4 py-3 sm:px-5">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                <ShieldCheck className="h-3.5 w-3.5" />
              </span>
              <h2 className="truncate whitespace-nowrap text-sm font-semibold tracking-tight">
                {t('subMetadata')}
              </h2>
            </div>

            <div className="p-4 sm:p-5">
              <div className="grid grid-cols-3 gap-2.5">
                {(
                  [
                    ['none', 'Aucun', 'Images seules'],
                    ['json', 'JSON', 'Sidecar complet'],
                    ['csv', 'CSV', 'Tableur'],
                  ] as const
                ).map(([val, title, sub]) => {
                  const active = settings.sidecarFormat === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      onClick={() => onChangeSettings({ ...settings, sidecarFormat: val })}
                      className={`flex min-h-[68px] flex-col items-center justify-center rounded-xl border px-2.5 py-3 text-center transition-all cursor-pointer ${
                        active
                          ? 'border-primary bg-primary/[0.08] ring-1 ring-primary/25'
                          : 'border-border/80 bg-muted/20 hover:border-foreground/25 hover:bg-muted/45'
                      }`}
                    >
                      <span
                        className={`text-xs font-semibold sm:text-sm ${
                          active ? 'text-primary' : 'text-foreground'
                        }`}
                      >
                        {title}
                      </span>
                      <span className="mt-0.5 text-[10px] text-muted-foreground">{sub}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2 border-t border-border/80 bg-muted/15 px-4 py-2.5 text-xs text-muted-foreground sm:px-5">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span className="min-w-0 truncate">{t('metadataPrivacyNote')}</span>
            </div>
          </div>
        )}

        {/* Sub-view: Contact Sheet PNG & Multi-page PDF */}
        {activeSubTab === 'contactSheet' && (
          <div className="min-w-0 w-full overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
            <div className="flex items-center gap-2 border-b border-border/80 px-4 py-3 sm:px-5">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                <LayoutGrid className="h-3.5 w-3.5" />
              </span>
              <h2 className="truncate whitespace-nowrap text-sm font-semibold tracking-tight">
                {t('subContactSheet')}
              </h2>
            </div>

            <div className="space-y-4 p-4 sm:p-5">
              <div className="grid grid-cols-2 gap-3">
                <label className="text-[11px] font-medium text-muted-foreground">
                  {t('columnsLabel')}
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={contactColsDraft}
                    onChange={(e) => {
                      const raw = e.target.value.replace(/[^0-9]/g, '');
                      setContactColsDraft(raw);
                      if (raw !== '') {
                        const parsed = Number.parseInt(raw, 10);
                        if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 6) {
                          onChangeSettings({ ...settings, contactColumns: parsed });
                        }
                      }
                    }}
                    onBlur={() => {
                      const parsed = Number.parseInt(contactColsDraft, 10);
                      const clamped = Number.isFinite(parsed)
                        ? Math.max(1, Math.min(6, parsed))
                        : settings.contactColumns;
                      setContactColsDraft(String(clamped));
                      if (clamped !== settings.contactColumns) {
                        onChangeSettings({ ...settings, contactColumns: clamped });
                      }
                    }}
                    className="mt-1 h-9 w-full rounded-lg border border-input bg-background px-3 font-mono text-sm text-foreground"
                  />
                </label>
                <label className="text-[11px] font-medium text-muted-foreground">
                  {t('marginsLabel')}
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={contactMarginDraft}
                    onChange={(e) => {
                      const raw = e.target.value.replace(/[^0-9]/g, '');
                      setContactMarginDraft(raw);
                      if (raw !== '') {
                        const parsed = Number.parseInt(raw, 10);
                        if (Number.isFinite(parsed) && parsed >= 4 && parsed <= 36) {
                          onChangeSettings({ ...settings, contactMarginPx: parsed });
                        }
                      }
                    }}
                    onBlur={() => {
                      const parsed = Number.parseInt(contactMarginDraft, 10);
                      const clamped = Number.isFinite(parsed)
                        ? Math.max(4, Math.min(36, parsed))
                        : settings.contactMarginPx;
                      setContactMarginDraft(String(clamped));
                      if (clamped !== settings.contactMarginPx) {
                        onChangeSettings({ ...settings, contactMarginPx: clamped });
                      }
                    }}
                    className="mt-1 h-9 w-full rounded-lg border border-input bg-background px-3 font-mono text-sm text-foreground"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="flex items-center gap-2 rounded-xl border border-border/60 bg-muted/25 px-3 py-2 text-xs font-medium text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.contactIncludeTimecode}
                    onChange={(e) =>
                      onChangeSettings({
                        ...settings,
                        contactIncludeTimecode: e.target.checked,
                      })
                    }
                    className="h-4 w-4 accent-primary"
                  />
                  <span className="truncate">{t('includeTimecode')}</span>
                </label>
                <label className="flex items-center gap-2 rounded-xl border border-border/60 bg-muted/25 px-3 py-2 text-xs font-medium text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.contactIncludeScore}
                    onChange={(e) =>
                      onChangeSettings({
                        ...settings,
                        contactIncludeScore: e.target.checked,
                      })
                    }
                    className="h-4 w-4 accent-primary"
                  />
                  <span className="truncate">{t('includeScore')}</span>
                </label>
              </div>

              {targetCaptures.length > 0 && (
                <div className="overflow-hidden rounded-xl border border-border bg-muted/30 p-2">
                  <canvas
                    ref={contactPreviewRef}
                    className="max-h-72 w-full object-contain"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-9 justify-center text-xs"
                  disabled={!targetCaptures.length}
                  onClick={() => void runContactSheetDownload('png')}
                >
                  <FileImage className="h-3.5 w-3.5" />
                  <span>PNG</span>
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  className="h-9 justify-center text-xs"
                  disabled={!targetCaptures.length}
                  onClick={() => void runContactSheetDownload('pdf')}
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>PDF</span>
                </Button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Right: Symmetrical Summary & Batch Export Trigger */}
      <aside className="min-w-0 w-full space-y-4 lg:sticky lg:top-28">
        <div className="min-w-0 w-full overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
          <div className="flex items-center gap-2 border-b border-border/80 px-4 py-3 sm:px-5">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
              <Download className="h-3.5 w-3.5" />
            </span>
            <h2 className="truncate whitespace-nowrap text-sm font-semibold tracking-tight">
              {t('estimateSummaryTitle')}
            </h2>
          </div>

          <div className="space-y-4 p-4 sm:p-5">
            {/* 3-Column Symmetrical Scope Segmented Control */}
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted/70 p-1">
              {(
                [
                  ['all', t('subAll'), scopeCounts.all],
                  ['selected', 'Sélection', scopeCounts.selected],
                  ['favorites', t('subFavorites'), scopeCounts.favorites],
                ] as const
              ).map(([val, label, count]) => {
                const disabled = val === 'selected' && scopeCounts.selected === 0;
                const active = scope === val;
                return (
                  <button
                    key={val}
                    type="button"
                    disabled={disabled}
                    onClick={() => setScope(val)}
                    className={`flex h-9 flex-col items-center justify-center rounded-lg px-1.5 transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 ${
                      active
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <span className="truncate text-[11px] font-medium leading-tight">
                      {label}
                    </span>
                    <span className="font-mono text-[10px] tabular-nums opacity-70">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* 3 Symmetrical Micro-Stat Cells */}
            <dl className="grid grid-cols-3 gap-2 text-center">
              <div className="min-w-0 rounded-xl border border-border/60 bg-muted/25 px-2 py-2.5">
                <dt className="truncate text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  {t('estimateImages')}
                </dt>
                <dd className="mt-1 truncate font-mono text-xs font-semibold tabular-nums text-foreground sm:text-sm">
                  {targetCaptures.length}
                </dd>
              </div>
              <div className="min-w-0 rounded-xl border border-border/60 bg-muted/25 px-2 py-2.5">
                <dt className="truncate text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  {t('subFormat')}
                </dt>
                <dd className="mt-1 truncate font-mono text-xs font-semibold tabular-nums text-foreground sm:text-sm">
                  {FORMAT_META[settings.format].label}
                </dd>
              </div>
              <div className="min-w-0 rounded-xl border border-border/60 bg-muted/25 px-2 py-2.5">
                <dt className="truncate text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  {t('estimateWeight')}
                </dt>
                <dd className="mt-1 truncate font-mono text-xs font-semibold tabular-nums text-foreground sm:text-sm">
                  {formatBytes(estimatedBytes, locale)}
                </dd>
              </div>
            </dl>
          </div>

          <div className="flex items-center gap-2 border-t border-border/80 bg-muted/15 px-4 py-3.5 sm:px-5">
            <Button
              variant="primary"
              className="h-10 flex-1 justify-center text-xs sm:text-sm"
              disabled={!targetCaptures.length}
              onClick={() => void startBatch()}
            >
              <Download className="h-4 w-4" />
              <span>
                {targetCaptures.length <= 1 && settings.sidecarFormat === 'none'
                  ? t('exportSingle')
                  : t('exportZip')}
              </span>
            </Button>
            <Button
              variant="outline"
              className="h-10 shrink-0 justify-center px-3.5 text-xs sm:text-sm"
              disabled={!targetCaptures.length || sharingExport}
              aria-label={t('shareNativeBtn')}
              title={t('shareNativeBtn')}
              onClick={() => void handleShareExport()}
            >
              <Share2 className={`h-4 w-4 ${sharingExport ? 'animate-pulse' : ''}`} />
              <span className="hidden sm:inline">{t('shareNativeBtn')}</span>
            </Button>
          </div>
        </div>
      </aside>

      {/* Batch Export Progress & Final Report Modal */}
      {exportModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => {
            if (!exportModal.running) setExportModal(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={
              exportModal.running ? t('exportProgressTitle') : t('exportReportTitle')
            }
            className="w-full max-w-md rounded-2xl border border-border bg-popover p-5 shadow-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">
                {exportModal.running ? t('exportProgressTitle') : t('exportReportTitle')}
              </h3>
              {!exportModal.running && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => setExportModal(null)}
                  aria-label={t('close')}
                >
                  <X className="h-4 w-4" />
                </Button>
              )}
            </div>

            {exportModal.running ? (
              <div className="mt-5 space-y-4">
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full bg-primary transition-[width] duration-150"
                    style={{
                      width: `${Math.round(
                        (exportModal.processed / Math.max(1, exportModal.total)) * 100
                      )}%`,
                    }}
                  />
                </div>
                <div className="flex justify-between font-mono text-xs tabular-nums text-muted-foreground">
                  <span>
                    {exportModal.processed} / {exportModal.total}
                  </span>
                  <span>
                    {Math.round(
                      (exportModal.processed / Math.max(1, exportModal.total)) * 100
                    )}
                    %
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-9 justify-center"
                    onClick={() => {
                      pausedRef.current = !pausedRef.current;
                      setExportModal((m) => (m ? { ...m, paused: pausedRef.current } : m));
                    }}
                  >
                    {exportModal.paused ? t('resumeExport') : t('pauseExport')}
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    className="h-9 justify-center"
                    onClick={() => {
                      cancelledRef.current = true;
                    }}
                  >
                    {t('cancelExport')}
                  </Button>
                </div>
              </div>
            ) : (
              exportModal.report && (
                <div className="mt-5 space-y-5">
                  <dl className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl border border-border/60 bg-muted/25 px-3 py-2.5">
                      <dt className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                        {t('totalImagesLabel')}
                      </dt>
                      <dd className="mt-1 font-mono text-base font-semibold tabular-nums">
                        {exportModal.report.imageCount}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-border/60 bg-muted/25 px-3 py-2.5">
                      <dt className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                        {t('totalWeightLabel')}
                      </dt>
                      <dd className="mt-1 font-mono text-base font-semibold tabular-nums">
                        {formatBytes(exportModal.report.totalBytes, locale)}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-border/60 bg-muted/25 px-3 py-2.5">
                      <dt className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                        {t('elapsedLabel')}
                      </dt>
                      <dd className="mt-1 font-mono text-sm font-medium tabular-nums">
                        {(exportModal.report.elapsedMs / 1000).toFixed(1)} s
                      </dd>
                    </div>
                    <div className="rounded-xl border border-border/60 bg-muted/25 px-3 py-2.5">
                      <dt className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                        {t('subFormat')}
                      </dt>
                      <dd className="mt-1 truncate font-mono text-sm font-medium">
                        {exportModal.report.formatLabel}
                      </dd>
                    </div>
                  </dl>
                  <div className="flex justify-center">
                    <Button
                      variant="primary"
                      size="sm"
                      className="h-9 px-6"
                      onClick={() => setExportModal(null)}
                    >
                      {t('done')}
                    </Button>
                  </div>
                </div>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}
