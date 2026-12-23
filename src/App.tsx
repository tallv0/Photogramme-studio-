import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Download,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Settings2,
  Upload,
} from 'lucide-react';
import type {
  AppSettings,
  BatchQueueProgress,
  CaptureItem,
  ExportHistoryItem,
  ExportPreset,
  ExportSettings,
  ExtractionMode,
  HistogramData,
  Marker,
  ProjectRecord,
  QueueItem,
  SharpnessMetrics,
  TabKey,
  TimeRange,
  VideoMeta,
} from './types/photogramme';
import { createTranslator, formatTimecode, type TranslationKey } from './lib/i18n';
import {
  analyzeVideoFrameFast,
  captureFilmstripSampleFast,
  captureVideoFrameFast,
  getActiveCaptureEngineLabel,
  hammingDistance,
  histogramDifference,
  reportCaptureEngineUsed,
  resetCaptureEngineCache,
  type CapturedVideoFrame,
} from './lib/analysis';
import {
  VideoDecoderQueue,
  nudgeVideoSurface,
  probeLocalVideoFile,
  revokeCaptureListUrls,
  revokeUrlSafe,
  seekVideoAndPresent,
} from './lib/mediaEngine';
import { MediabunnySession } from './lib/webcodecsEngine';
import {
  buildVideoCacheKey,
  clearFilmstripOpfsCache,
  loadCachedFilmstrip,
  saveCachedFilmstrip,
  type CachedFilmstripEntry,
} from './lib/opfsCache';
import {
  canvasToBlob,
  decodeBlobFast,
  loadDataUrlAsImage,
  probeFormatCapabilities,
  renderCapturesToFiles,
  renderTransformedCanvas,
  resolveFilename,
  shareFilesNative,
  triggerDownload,
} from './lib/exporter';
import {
  BUILTIN_PRESETS,
  DEFAULT_APP_SETTINGS,
  DEFAULT_COLLECTIONS,
  DEFAULT_TAGS,
  buildBackupPayload,
  buildFullZipBackup,
  deleteCapturesFromDb,
  deleteProjectWithCaptures,
  loadCapturesForProject,
  loadCustomPresets,
  loadExportHistory,
  loadProjects,
  loadSettings,
  loadTaxonomy,
  parseBackupPayload,
  purgeAllData,
  restoreFullZipBackup,
  saveCapturesBulk,
  saveCustomPreset,
  saveExportHistoryItem,
  saveProject,
  saveSettings,
  saveTaxonomy,
} from './lib/storage';
import { Button } from './components/ui/Button';
import { ImportView } from './components/ImportView';
import {
  StudioView,
  type ExtractionParams,
  type FilmstripSample,
} from './components/StudioView';
import { GalleryView, type RefineCandidate } from './components/GalleryView';
import { ExportView } from './components/ExportView';
import { LibraryView } from './components/LibraryView';
import { SettingsView } from './components/SettingsView';
import { PWAInstallButton } from './components/PWAInstallButton';

const NAV_ITEMS: Array<{ key: TabKey; icon: typeof Upload; labelKey: TranslationKey }> = [
  { key: 'import', icon: Upload, labelKey: 'navImport' },
  { key: 'studio', icon: Film, labelKey: 'navStudio' },
  { key: 'gallery', icon: ImageIcon, labelKey: 'navGallery' },
  { key: 'export', icon: Download, labelKey: 'navExport' },
  { key: 'library', icon: FolderOpen, labelKey: 'navLibrary' },
  { key: 'settings', icon: Settings2, labelKey: 'navSettings' },
];

const SUB_TABS: Record<Exclude<TabKey, 'import'>, Array<{ key: string; labelKey: TranslationKey }>> = {
  studio: [
    { key: 'extraction', labelKey: 'subExtraction' },
    { key: 'analysis', labelKey: 'subAnalysis' },
    { key: 'ranges', labelKey: 'subRanges' },
    { key: 'marks', labelKey: 'subMarks' },
  ],
  gallery: [
    { key: 'all', labelKey: 'subAll' },
    { key: 'favorites', labelKey: 'subFavorites' },
    { key: 'duplicates', labelKey: 'subDuplicates' },
    { key: 'collections', labelKey: 'subCollections' },
    { key: 'tags', labelKey: 'subTags' },
    { key: 'trash', labelKey: 'subTrash' },
  ],
  export: [
    { key: 'format', labelKey: 'subFormat' },
    { key: 'naming', labelKey: 'subNaming' },
    { key: 'metadata', labelKey: 'subMetadata' },
    { key: 'contactSheet', labelKey: 'subContactSheet' },
  ],
  library: [
    { key: 'recent', labelKey: 'subRecent' },
    { key: 'videos', labelKey: 'subVideos' },
    { key: 'exports', labelKey: 'subExports' },
    { key: 'favorites', labelKey: 'subFavorites' },
  ],
  settings: [
    { key: 'general', labelKey: 'subGeneral' },
    { key: 'defaultExport', labelKey: 'subDefaultExport' },
    { key: 'extraction', labelKey: 'subExtractionSettings' },
    { key: 'performance', labelKey: 'subPerformance' },
    { key: 'privacy', labelKey: 'subPrivacy' },
    { key: 'application', labelKey: 'subApplication' },
    { key: 'about', labelKey: 'subAbout' },
  ],
};

const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  format: 'image/jpeg',
  quality: 90,
  resizeMode: 'native',
  width: 1920,
  height: 1080,
  percent: 100,
  lockAspect: true,
  crop: 'original',
  freeCrop: { top: 0, right: 0, bottom: 0, left: 0 },
  rotation: 0,
  flipH: false,
  flipV: false,
  brightness: 0,
  contrast: 0,
  sharpen: 0,
  deinterlace: false,
  hdrToneMap: false,
  watermark: {
    enabled: false,
    showText: true,
    text: 'Photogramme',
    showTimecode: true,
    showLogo: false,
    logoDataUrl: '',
    position: 'bottom-right',
    opacity: 75,
    scale: 'md',
  },
  nameTemplate: '{video}_{temps}_{index}',
  includeMetadataHeader: false,
  sidecarFormat: 'none',
  contactColumns: 4,
  contactMarginPx: 14,
  contactIncludeTimecode: true,
  contactIncludeScore: true,
};

type CaptureMetaSnapshot = Record<
  string,
  { deleted: boolean; favorite: boolean; collections: string[]; tags: string[] }
>;

function makeDefaultRanges(durationSec: number): TimeRange[] {
  const safe = Math.max(0.5, durationSec);
  return [
    {
      id: `rng-${Date.now()}-1`,
      label: 'Plage 1',
      startSec: 0,
      endSec: safe,
      enabled: true,
    },
  ];
}

function hydrateCaptureUrls(items: CaptureItem[]): CaptureItem[] {
  return items.map((c) => ({
    ...c,
    thumbUrl: c.thumbUrl || URL.createObjectURL(c.thumbBlob),
    imageUrl: c.imageUrl || URL.createObjectURL(c.imageBlob),
  }));
}

function hydrateProjectCoverUrls(items: ProjectRecord[]): ProjectRecord[] {
  return items.map((p) => ({
    ...p,
    coverThumbUrl:
      p.coverThumbUrl || (p.coverThumbBlob ? URL.createObjectURL(p.coverThumbBlob) : undefined),
  }));
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const t = useMemo(() => createTranslator(settings.locale), [settings.locale]);
  const capabilities = useMemo(() => probeFormatCapabilities(), []);

  // Always start cleanly on Import (zero demo videos)
  const [tab, setTab] = useState<TabKey>('import');
  const [subTab, setSubTab] = useState<string>('extraction');
  const [toast, setToast] = useState('');

  // Media queue & active project state (100% real local files)
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [activeQueueId, setActiveQueueId] = useState<string>('');

  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [activeProject, setActiveProject] = useState<ProjectRecord | null>(null);
  const [activeRangeId, setActiveRangeId] = useState<string>('');
  const [activeVideoUrl, setActiveVideoUrl] = useState<string | null>(null);
  const [needsReconnect, setNeedsReconnect] = useState(false);

  // Studio playback & analysis state
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [muted, setMuted] = useState(false);
  const [liveMetrics, setLiveMetrics] = useState<SharpnessMetrics | null>(null);
  const [liveHistogram, setLiveHistogram] = useState<HistogramData | null>(null);
  const [filmstrip, setFilmstrip] = useState<FilmstripSample[]>([]);
  const [generatingFilmstrip, setGeneratingFilmstrip] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [extractionMode, setExtractionMode] = useState<ExtractionMode>('manual');
  const [extracting, setExtracting] = useState<{ current: number; total: number } | null>(null);
  const [smartCapturing, setSmartCapturing] = useState(false);
  const [batchQueueProgress, setBatchQueueProgress] = useState<BatchQueueProgress | null>(null);

  // Gallery state (persisted taxonomy + memory-managed captures)
  const [captures, setCaptures] = useState<CaptureItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [collections, setCollections] = useState<string[]>(DEFAULT_COLLECTIONS);
  const [tags, setTags] = useState<string[]>(DEFAULT_TAGS);
  const [undoStack, setUndoStack] = useState<CaptureMetaSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<CaptureMetaSnapshot[]>([]);

  // Export & Library state
  const [exportSettings, setExportSettings] = useState<ExportSettings>(DEFAULT_EXPORT_SETTINGS);
  const [presets, setPresets] = useState<ExportPreset[]>(BUILTIN_PRESETS);
  const [exportHistory, setExportHistory] = useState<ExportHistoryItem[]>([]);
  const [backupProgress, setBackupProgress] = useState<{ current: number; total: number } | null>(
    null
  );

  // Refs for the single visible <video> element, Mediabunny Tier 1 session, serialized queue, and cancellation
  const playerVideoRef = useRef<HTMLVideoElement | null>(null);
  const activeMediabunnyRef = useRef<MediabunnySession | null>(null);
  const subTabsRef = useRef<HTMLDivElement | null>(null);
  const decoderQueueRef = useRef<VideoDecoderQueue>(new VideoDecoderQueue());
  const liveAnalyzeBusyRef = useRef(false);
  const batchSteppingRef = useRef(false);
  const extractCancelRef = useRef(false);
  const batchQueueCancelRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);
  const seekAnalyzeTimerRef = useRef<number | null>(null);
  const capturesRef = useRef<CaptureItem[]>([]);
  const activeVideoCacheKeyRef = useRef<string>('');
  const [subTabsScroll, setSubTabsScroll] = useState({ left: false, right: false });
  const [activeEngineLabel, setActiveEngineLabel] = useState<string>(() =>
    getActiveCaptureEngineLabel()
  );

  const replaceMediabunnySession = useCallback((next: MediabunnySession | null) => {
    if (activeMediabunnyRef.current && activeMediabunnyRef.current !== next) {
      activeMediabunnyRef.current.dispose();
    }
    activeMediabunnyRef.current = next;
    resetCaptureEngineCache();
    if (next?.canDecode) {
      reportCaptureEngineUsed('mediabunny-webcodecs');
    }
    setActiveEngineLabel(getActiveCaptureEngineLabel());
  }, []);

  useEffect(() => {
    return () => {
      if (seekAnalyzeTimerRef.current) window.clearTimeout(seekAnalyzeTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      activeMediabunnyRef.current?.dispose();
      activeMediabunnyRef.current = null;
    };
  }, []);

  useEffect(() => {
    capturesRef.current = captures;
  }, [captures]);

  const effectiveHdrActive =
    settings.hdrMode === 'on' ||
    (settings.hdrMode === 'auto' && Boolean(activeProject?.videoMeta.isHdr));

  // Automatically sync Export HDR->SDR tone mapping when switching project or HDR preference
  useEffect(() => {
    setExportSettings((prev) =>
      prev.hdrToneMap === effectiveHdrActive ? prev : { ...prev, hdrToneMap: effectiveHdrActive }
    );
  }, [activeProject?.id, effectiveHdrActive]);

  // Helper to replace filmstrip samples cleanly while revoking obsolete blob URLs
  const replaceFilmstripSafe = useCallback((nextItems: FilmstripSample[]) => {
    setFilmstrip((prev) => {
      for (const s of prev) revokeUrlSafe(s.dataUrl);
      return nextItems;
    });
  }, []);

  // Opportunistically restore cached filmstrip directly from OPFS disk (< 30ms, zero decoding)
  const tryRestoreCachedFilmstrip = useCallback(
    async (meta: VideoMeta) => {
      const cacheKey = buildVideoCacheKey(meta.name, meta.sizeBytes, meta.durationSec, settings.ecoMode);
      activeVideoCacheKeyRef.current = cacheKey;
      const cached = await loadCachedFilmstrip(cacheKey);
      if (!cached || !cached.length || activeVideoCacheKeyRef.current !== cacheKey) {
        return false;
      }
      replaceFilmstripSafe(
        cached.map((entry) => ({
          timeSec: entry.timeSec,
          dataUrl: URL.createObjectURL(entry.blob),
          score: entry.score,
        }))
      );
      return true;
    },
    [settings.ecoMode, replaceFilmstripSafe]
  );

  // Helper to replace captures cleanly while revoking obsolete ObjectURLs
  const replaceCapturesSafe = useCallback((nextItems: CaptureItem[]) => {
    setCaptures((prev) => {
      const nextIds = new Set(nextItems.map((c) => c.id));
      const obsolete = prev.filter((c) => !nextIds.has(c.id));
      revokeCaptureListUrls(obsolete);
      return nextItems;
    });
  }, []);

  const updateSubTabsScrollHints = useCallback(() => {
    const el = subTabsRef.current;
    if (!el) {
      setSubTabsScroll({ left: false, right: false });
      return;
    }
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setSubTabsScroll((prev) =>
      prev.left === left && prev.right === right ? prev : { left, right }
    );
  }, []);

  useEffect(() => {
    const el = subTabsRef.current;
    if (!el) return;
    el.scrollLeft = 0;
    const raf = window.requestAnimationFrame(updateSubTabsScrollHints);
    const onResize = () => updateSubTabsScrollHints();
    window.addEventListener('resize', onResize);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
    };
  }, [tab, settings.locale, updateSubTabsScrollHints]);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(''), 2800);
  }, []);

  // Theme, accent, high-contrast, reduced-motion sync on <html>
  useEffect(() => {
    const root = document.documentElement;
    const applyTheme = () => {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const isDark =
        settings.theme === 'dark' ||
        settings.theme === 'violet-dark' ||
        (settings.theme === 'system' && prefersDark);
      root.classList.toggle('dark', isDark);
      root.dataset.theme = settings.theme;
      const themeColors: Record<string, string> = {
        light: '#f7f6f3',
        dark: '#16171c',
        'sky-light': '#edf4fc',
        'mint-light': '#ecf7f0',
        'violet-dark': '#181326',
      };
      const resolvedColor =
        settings.theme === 'system'
          ? isDark
            ? '#16171c'
            : '#f7f6f3'
          : (themeColors[settings.theme] ?? '#f7f6f3');
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) metaTheme.setAttribute('content', resolvedColor);
    };
    applyTheme();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', applyTheme);
    root.dataset.accent = settings.accent;
    root.classList.toggle('high-contrast', settings.highContrast);
    root.classList.toggle('reduced-motion', settings.reduceMotion);
    root.lang = settings.locale;
    return () => mq.removeEventListener('change', applyTheme);
  }, [settings.theme, settings.accent, settings.highContrast, settings.reduceMotion, settings.locale]);

  // Always start at the top of the page whenever switching between primary views
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [tab]);

  /**
   * Analyzes the currently displayed frame of the single visible <video> element in the Worker
   * (only called on pause/seek — never during playback or batch stepping).
   */
  const analyzeVisibleVideoFrame = useCallback(async () => {
    if (liveAnalyzeBusyRef.current || batchSteppingRef.current) return;
    const vid = playerVideoRef.current;
    if (!vid || vid.readyState < 2 || !vid.videoWidth || !vid.videoHeight) return;

    liveAnalyzeBusyRef.current = true;
    try {
      const maxW = Math.min(360, settings.analysisWidth);
      const res = await analyzeVideoFrameFast(vid, maxW);
      if (res) {
        setLiveMetrics(res.metrics);
        setLiveHistogram(res.histogram);
      }
    } catch {
      // Ignore transient errors while switching sources
    } finally {
      liveAnalyzeBusyRef.current = false;
    }
  }, [settings.analysisWidth]);

  const buildCaptureItemFromFrame = useCallback(
    (
      captured: CapturedVideoFrame,
      actualTime: number,
      projectId: string,
      meta: VideoMeta,
      existingHashes: Array<{ id: string; dHash: string }>
    ): CaptureItem => {
      const { imageBlob, thumbBlob, analysis, width: safeW, height: safeH } = captured;
      const { metrics, dHash } = analysis;

      let duplicateOf: string | undefined;
      let duplicateDistance: number | undefined;
      if (settings.enableDedup) {
        for (const prev of existingHashes) {
          const dist = hammingDistance(dHash, prev.dHash);
          if (dist <= settings.dHashThreshold) {
            duplicateOf = prev.id;
            duplicateDistance = dist;
            break;
          }
        }
      }

      const id = `cap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      return {
        id,
        projectId,
        timeSec: actualTime,
        frameIndex: Math.round(actualTime * meta.fps),
        width: safeW,
        height: safeH,
        sharpness: metrics,
        dHash,
        favorite: false,
        duplicateOf,
        duplicateDistance,
        deleted: false,
        collections: [],
        tags: [],
        createdAt: Date.now(),
        imageBlob,
        thumbBlob,
        thumbUrl: URL.createObjectURL(thumbBlob),
        imageUrl: URL.createObjectURL(imageBlob),
      };
    },
    [settings.enableDedup, settings.dHashThreshold]
  );

  /**
   * Dual-Tier Anti-Black Frame Capture:
   * - Tier 1: Mediabunny + WebCodecs hardware decode directly from File (zero <video> interference).
   * - Tier 2: Self-verifying 4-engine <video> cascade (Canvas 2D, WebGL SurfaceTexture, Worker GPU,
   *   VideoFrame) with automatic SurfaceTexture nudge retry and strict black-frame rejection.
   */
  const createCaptureFromVideo = useCallback(
    async (
      video: HTMLVideoElement | null,
      timeSec: number,
      projectId: string,
      meta: VideoMeta,
      existingHashes: Array<{ id: string; dHash: string }>,
      shouldSeek: boolean
    ): Promise<{ item: CaptureItem | null; blockedBlack?: boolean }> => {
      // Tier 1: Mediabunny + WebCodecs (independent of <video> surface state)
      const session = activeMediabunnyRef.current;
      if (session?.canDecode) {
        const mbResult = await session.extractFrameAt(timeSec, {
          mime: 'image/jpeg',
          quality: 0.95,
          thumbWidth: 384,
          thumbQuality: 0.84,
          analysisWidth: settings.analysisWidth,
        });
        if (mbResult) {
          reportCaptureEngineUsed('mediabunny-webcodecs');
          setActiveEngineLabel(getActiveCaptureEngineLabel());
          return {
            item: buildCaptureItemFromFrame(
              mbResult.captured,
              mbResult.timestamp,
              projectId,
              meta,
              existingHashes
            ),
          };
        }
      }

      // Tier 2: Hardened visible <video> capture with self-verifying anti-black cascade
      if (!video) return { item: null };
      if (shouldSeek) {
        const ok = await seekVideoAndPresent(video, timeSec);
        if (!ok) return { item: null };
      } else if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        return { item: null };
      }

      const captureOpts = {
        mime: 'image/jpeg',
        quality: 0.95,
        thumbWidth: 384,
        thumbQuality: 0.84,
        analysisWidth: settings.analysisWidth,
      };

      let captured = await captureVideoFrameFast(video, captureOpts);
      if (captured?.isAllBlack) {
        await nudgeVideoSurface(video);
        const retried = await captureVideoFrameFast(video, captureOpts);
        if (retried) captured = retried;
      }

      setActiveEngineLabel(getActiveCaptureEngineLabel());

      if (!captured) return { item: null };
      if (captured.isAllBlack) {
        return { item: null, blockedBlack: true };
      }

      const actualTime = shouldSeek ? video.currentTime : timeSec;
      return {
        item: buildCaptureItemFromFrame(captured, actualTime, projectId, meta, existingHashes),
      };
    },
    [settings.analysisWidth, buildCaptureItemFromFrame]
  );

  // Hydrate persisted settings, taxonomy, presets, projects, export history on startup (no demo seeding)
  useEffect(() => {
    let cancelled = false;
    const bootstrap = async () => {
      const [loadedSettings, loadedTaxonomy, loadedPresets, loadedExports, loadedProjects] =
        await Promise.all([
          loadSettings(),
          loadTaxonomy(),
          loadCustomPresets(),
          loadExportHistory(),
          loadProjects(),
        ]);
      if (cancelled) return;

      setSettings(loadedSettings);
      setCollections(loadedTaxonomy.collections);
      setTags(loadedTaxonomy.tags);
      setExtractionMode(loadedSettings.defaultExtractionMode);
      setExportSettings((prev) => ({
        ...prev,
        format: loadedSettings.defaultExportFormat,
        quality: loadedSettings.defaultExportQuality,
      }));
      setPresets([...BUILTIN_PRESETS, ...loadedPresets]);
      setExportHistory(loadedExports);

      if (loadedProjects.length > 0) {
        const hydratedProjects = hydrateProjectCoverUrls(loadedProjects);
        setProjects(hydratedProjects);
      }
    };
    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  // On-demand filmstrip generator:
  // - Tier 0 (OPFS Disk Cache): instant <30ms restore if already sampled previously.
  // - Tier 1 (Mediabunny + WebCodecs): parallel downscaled decode with live per-frame progress.
  // - Tier 2 (Firefox Android / fallback): single visible <video> with anti-black verification & live progress.
  const handleGenerateFilmstrip = useCallback(async () => {
    if (!activeProject || !activeVideoUrl || needsReconnect || generatingFilmstrip) {
      return;
    }

    const meta = activeProject.videoMeta;
    const sampleCount = settings.ecoMode ? 8 : 10;
    const cacheKey = buildVideoCacheKey(meta.name, meta.sizeBytes, meta.durationSec, settings.ecoMode);
    activeVideoCacheKeyRef.current = cacheKey;

    // Tier 0: Instant OPFS cache hit
    const cached = await loadCachedFilmstrip(cacheKey);
    if (cached && cached.length > 0 && activeVideoCacheKeyRef.current === cacheKey) {
      replaceFilmstripSafe(
        cached.map((entry) => ({
          timeSec: entry.timeSec,
          dataUrl: URL.createObjectURL(entry.blob),
          score: entry.score,
        }))
      );
      notify(t('filmstripReadyToast'));
      return;
    }

    const session = activeMediabunnyRef.current;

    // Tier 1: Mediabunny background filmstrip (zero interruption to <video> playback!)
    if (session?.canDecode) {
      setGeneratingFilmstrip({ current: 0, total: sampleCount });
      try {
        const dur = session.info.durationSec > 0 ? session.info.durationSec : meta.durationSec;
        const span = Math.max(0.05, dur - 0.12);
        const timestamps = Array.from({ length: sampleCount }, (_, i) =>
          Math.min(dur - 0.02, 0.04 + (i / Math.max(1, sampleCount - 1)) * span)
        );
        const extracted = await session.extractFilmstrip(
          timestamps,
          240,
          0.78,
          undefined,
          (current, total) => setGeneratingFilmstrip({ current, total })
        );
        if (extracted && extracted.length > 0) {
          reportCaptureEngineUsed('mediabunny-webcodecs');
          setActiveEngineLabel(getActiveCaptureEngineLabel());
          replaceFilmstripSafe(
            extracted.map((item) => ({
              timeSec: item.timeSec,
              dataUrl: URL.createObjectURL(item.result.thumbBlob),
              score: item.result.analysis.metrics.score,
            }))
          );
          const cacheEntries: CachedFilmstripEntry[] = extracted.map((item) => ({
            timeSec: item.timeSec,
            score: item.result.analysis.metrics.score,
            blob: item.result.thumbBlob,
          }));
          void saveCachedFilmstrip(cacheKey, cacheEntries);
          notify(t('filmstripReadyToast'));
          return;
        }
      } finally {
        setGeneratingFilmstrip(null);
      }
    }

    // Tier 2: Hardened visible <video> filmstrip with SurfaceTexture nudge & anti-black check
    const player = playerVideoRef.current;
    if (!player) return;

    if (!player.paused) player.pause();
    setPlaying(false);
    const savedTime = Number.isFinite(player.currentTime) ? player.currentTime : 0;

    setGeneratingFilmstrip({ current: 0, total: sampleCount });
    batchSteppingRef.current = true;

    try {
      await decoderQueueRef.current.runExclusive('high', async (isAborted) => {
        const samples: FilmstripSample[] = [];
        const cacheEntries: CachedFilmstripEntry[] = [];
        let nonBlackCount = 0;
        let nudgedOnce = false;
        const dur =
          Number.isFinite(player.duration) && player.duration > 0
            ? player.duration
            : meta.durationSec;
        const span = Math.max(0.05, dur - 0.12);

        for (let i = 0; i < sampleCount; i++) {
          if (isAborted()) break;
          const ts = Math.min(dur - 0.02, 0.04 + (i / Math.max(1, sampleCount - 1)) * span);
          const ok = await seekVideoAndPresent(player, ts);
          if (!ok || isAborted()) break;

          let sampled = await captureFilmstripSampleFast(player, 240, 0.76);
          if (sampled?.isAllBlack && !nudgedOnce) {
            nudgedOnce = true;
            await nudgeVideoSurface(player);
            const retried = await captureFilmstripSampleFast(player, 240, 0.76);
            if (retried) sampled = retried;
          }

          if (sampled) {
            if (!sampled.isAllBlack) nonBlackCount++;
            samples.push({
              timeSec: player.currentTime,
              dataUrl: URL.createObjectURL(sampled.thumbBlob),
              score: sampled.analysis.metrics.score,
            });
            cacheEntries.push({
              timeSec: player.currentTime,
              score: sampled.analysis.metrics.score,
              blob: sampled.thumbBlob,
            });
          }
          setGeneratingFilmstrip({ current: i + 1, total: sampleCount });
          await new Promise<void>((r) => window.setTimeout(r, 0));
        }

        setActiveEngineLabel(getActiveCaptureEngineLabel());

        if (samples.length > 0 && nonBlackCount > 0) {
          replaceFilmstripSafe(samples);
          void saveCachedFilmstrip(cacheKey, cacheEntries);
          notify(t('filmstripReadyToast'));
        } else {
          for (const s of samples) revokeUrlSafe(s.dataUrl);
          if (samples.length > 0) {
            notify(t('captureBlackBlockedToast'));
          }
        }
      });

      // Restore user's exact playhead position cleanly
      await seekVideoAndPresent(player, savedTime);
      setCurrentTime(player.currentTime);
    } finally {
      batchSteppingRef.current = false;
      setGeneratingFilmstrip(null);
    }
  }, [
    activeProject,
    activeVideoUrl,
    needsReconnect,
    generatingFilmstrip,
    settings.ecoMode,
    replaceFilmstripSafe,
    notify,
    t,
  ]);

  const speedRef = useRef(speed);
  const mutedRef = useRef(muted);

  // Sync speed and mute state onto visible local <video> player without restarting playback
  useEffect(() => {
    speedRef.current = speed;
    mutedRef.current = muted;
    const vid = playerVideoRef.current;
    if (!vid) return;
    vid.playbackRate = speed;
    vid.muted = muted;
  }, [speed, muted, activeVideoUrl, tab]);

  // Pause video cleanly only when navigating away from Studio or swapping the active video URL
  useEffect(() => {
    if (tab !== 'studio') {
      const vid = playerVideoRef.current;
      if (vid && !vid.paused) {
        vid.pause();
      }
      setPlaying(false);
    }
  }, [tab, activeVideoUrl]);

  // Direct gesture-driven play/pause helper (zero React re-render loop during playback)
  const startPlaybackDirect = useCallback(
    (overrideSpeed?: number) => {
      const vid = playerVideoRef.current;
      if (!vid || !activeVideoUrl || needsReconnect) return;
      const targetSpeed = overrideSpeed ?? speedRef.current;
      if (overrideSpeed !== undefined) {
        setSpeed(overrideSpeed);
      }
      vid.playbackRate = targetSpeed;
      vid.muted = mutedRef.current;
      const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 0;
      if (dur > 0 && vid.currentTime >= dur - 0.05) {
        vid.currentTime = 0;
      }
      const p = vid.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          if (!vid.muted) {
            vid.muted = true;
            setMuted(true);
            vid.play().catch(() => setPlaying(false));
          } else {
            setPlaying(false);
          }
        });
      }
    },
    [activeVideoUrl, needsReconnect]
  );

  const pausePlaybackDirect = useCallback(() => {
    const vid = playerVideoRef.current;
    if (vid && !vid.paused) {
      vid.pause();
    } else {
      setPlaying(false);
    }
  }, []);

  const handleTogglePlay = useCallback(() => {
    const vid = playerVideoRef.current;
    if (!vid || !activeVideoUrl || needsReconnect) return;
    if (vid.paused || vid.ended) {
      startPlaybackDirect();
    } else {
      vid.pause();
    }
  }, [activeVideoUrl, needsReconnect, startPlaybackDirect]);

  // Persist project updates automatically when enabled
  const persistProjectState = useCallback(
    async (updatedProject: ProjectRecord) => {
      setProjects((prev) => {
        const exists = prev.some((p) => p.id === updatedProject.id);
        return exists
          ? prev.map((p) => (p.id === updatedProject.id ? updatedProject : p))
          : [updatedProject, ...prev];
      });
      if (settings.autoSave && !settings.zeroHistory) {
        await saveProject(updatedProject);
      }
    },
    [settings.autoSave, settings.zeroHistory]
  );

  // Navigation helper
  const navigateTo = useCallback(
    (nextTab: TabKey) => {
      pausePlaybackDirect();
      setTab(nextTab);
      if (nextTab !== 'import') {
        setSubTab(SUB_TABS[nextTab][0].key);
      }
    },
    [pausePlaybackDirect]
  );

  const activateMediaItem = useCallback(
    async (item: QueueItem, preopenedSession?: MediabunnySession | null) => {
      pausePlaybackDirect();
      setActiveQueueId(item.id);
      setNeedsReconnect(false);
      setLiveMetrics(null);
      setLiveHistogram(null);
      replaceFilmstripSafe([]);
      void tryRestoreCachedFilmstrip(item.meta);

      if (preopenedSession !== undefined) {
        replaceMediabunnySession(preopenedSession?.canDecode ? preopenedSession : null);
      } else if (item.file) {
        const opened = await MediabunnySession.open(item.file);
        if (opened && !opened.canDecode) {
          opened.dispose();
          replaceMediabunnySession(null);
        } else {
          replaceMediabunnySession(opened);
        }
      } else {
        replaceMediabunnySession(null);
      }

      if (item.objectUrl) {
        setActiveVideoUrl(item.objectUrl);
      } else {
        setActiveVideoUrl(null);
      }

      const projectId = `proj-file-${item.meta.name.replace(/[^a-zA-Z0-9]/g, '_')}-${item.meta.sizeBytes}`;
      const existing = projects.find((p) => p.id === projectId);
      if (existing) {
        const refreshed: ProjectRecord = {
          ...existing,
          videoMeta: item.meta,
          updatedAt: Date.now(),
        };
        setActiveProject(refreshed);
        setActiveRangeId(refreshed.ranges[0]?.id ?? '');
        setCurrentTime(Math.min(refreshed.lastTimeSec || 0, item.meta.durationSec));
        const savedCaps = await loadCapturesForProject(existing.id);
        replaceCapturesSafe(hydrateCaptureUrls(savedCaps));
        setSelectedIds([]);
        setUndoStack([]);
        setRedoStack([]);
        await persistProjectState(refreshed);
        return;
      }

      const freshRanges = makeDefaultRanges(item.meta.durationSec);
      const freshProject: ProjectRecord = {
        id: projectId,
        title: item.meta.title,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        videoMeta: item.meta,
        lastTimeSec: 0,
        ranges: freshRanges,
        markers: [],
        favorite: false,
        captureCount: 0,
      };
      setActiveProject(freshProject);
      setActiveRangeId(freshRanges[0].id);
      setCurrentTime(0);
      replaceCapturesSafe([]);
      setSelectedIds([]);
      setUndoStack([]);
      setRedoStack([]);
      await persistProjectState(freshProject);
    },
    [
      projects,
      persistProjectState,
      replaceCapturesSafe,
      replaceFilmstripSafe,
      tryRestoreCachedFilmstrip,
      replaceMediabunnySession,
      pausePlaybackDirect,
    ]
  );

  // Import real local video files (zero detached <video> created during probe!)
  const handleImportFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files);
    let firstValidItem: QueueItem | null = null;
    let firstValidSession: MediabunnySession | null = null;

    for (const file of arr) {
      const id = `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      try {
        const probed = await probeLocalVideoFile(file);
        const item: QueueItem = {
          id,
          meta: probed.meta,
          file,
          objectUrl: probed.objectUrl,
          status: 'ready',
          previewDataUrl: probed.previewDataUrl,
        };
        setQueue((q) => [item, ...q]);
        if (!firstValidItem) {
          firstValidItem = item;
          firstValidSession = probed.mediabunnySession;
        } else {
          probed.mediabunnySession?.dispose();
        }
      } catch {
        const fallbackMeta: VideoMeta = {
          name: file.name,
          title: file.name,
          mimeType: file.type || 'video/*',
          sizeBytes: file.size,
          width: 0,
          height: 0,
          durationSec: 0,
          fps: 30,
          isVfrSuspected: false,
          codecLabel: file.type || 'Inconnu',
          colorSpace: '—',
          sourceKind: 'file',
        };
        setQueue((q) => [
          {
            id,
            meta: fallbackMeta,
            file,
            status: 'error',
            errorMessage: t('importErrorUnsupported'),
          },
          ...q,
        ]);
      }
    }

    if (firstValidItem) {
      await activateMediaItem(firstValidItem, firstValidSession);
      notify(t('videoLoadedToast'));
      navigateTo('studio');
    }
  };

  const handleReconnectFile = async (file: File) => {
    try {
      const probed = await probeLocalVideoFile(file);
      const prevUrl = activeVideoUrl;
      const inQueue = queue.some((q) => q.objectUrl === prevUrl);
      if (prevUrl && !inQueue) {
        revokeUrlSafe(prevUrl);
      }

      const reconnectQueueId = `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setQueue((q) => [
        {
          id: reconnectQueueId,
          meta: probed.meta,
          file,
          objectUrl: probed.objectUrl,
          status: 'ready',
          previewDataUrl: probed.previewDataUrl,
        },
        ...q,
      ]);
      replaceMediabunnySession(probed.mediabunnySession);
      setActiveQueueId(reconnectQueueId);
      setActiveVideoUrl(probed.objectUrl);
      replaceFilmstripSafe([]);
      void tryRestoreCachedFilmstrip(probed.meta);
      if (activeProject) {
        const updatedProj: ProjectRecord = {
          ...activeProject,
          videoMeta: probed.meta,
          updatedAt: Date.now(),
        };
        setActiveProject(updatedProj);
        void persistProjectState(updatedProj);
      }
      setNeedsReconnect(false);
      notify(t('videoLoadedToast'));
    } catch {
      notify(t('importErrorUnsupported'));
    }
  };

  // Capture single current frame (Tier 1 Mediabunny WebCodecs or Tier 2 self-verifying anti-black cascade)
  const handleCaptureCurrent = useCallback(async () => {
    const player = playerVideoRef.current;
    const hasTier1 = Boolean(activeMediabunnyRef.current?.canDecode);
    if (!activeProject || !activeVideoUrl || needsReconnect) {
      return;
    }
    if (!hasTier1 && (!player || player.readyState < 2 || !player.videoWidth || !player.videoHeight)) {
      return;
    }

    const existingHashes = capturesRef.current
      .filter((c) => !c.deleted)
      .map((c) => ({ id: c.id, dHash: c.dHash }));

    if (!hasTier1 && player?.seeking) {
      await seekVideoAndPresent(player, player.currentTime);
    }

    const captureTime =
      player && Number.isFinite(player.currentTime) ? player.currentTime : currentTime;
    const result = await createCaptureFromVideo(
      player,
      captureTime,
      activeProject.id,
      activeProject.videoMeta,
      existingHashes,
      false
    );

    if (result.blockedBlack) {
      notify(t('captureBlackBlockedToast'));
      return;
    }
    const cap = result.item;
    if (!cap) return;

    setCaptures((prev) => [cap, ...prev]);
    const updatedProj: ProjectRecord = {
      ...activeProject,
      updatedAt: Date.now(),
      lastTimeSec: captureTime,
      captureCount: capturesRef.current.filter((c) => !c.deleted).length + 1,
      coverThumbBlob: activeProject.coverThumbBlob ?? cap.thumbBlob,
      coverThumbUrl: activeProject.coverThumbUrl ?? cap.thumbUrl,
    };
    setActiveProject(updatedProj);
    if (settings.autoSave && !settings.zeroHistory) {
      await saveCapturesBulk([cap]);
      await persistProjectState(updatedProj);
    }
    notify(t('captureToast'));
  }, [
    activeProject,
    activeVideoUrl,
    needsReconnect,
    createCaptureFromVideo,
    currentTime,
    settings.autoSave,
    settings.zeroHistory,
    persistProjectState,
    notify,
    t,
  ]);

  // Smart Burst Capture: scans ±15 frames around playhead and keeps the sharpest non-black frame
  const handleSmartBurstCapture = useCallback(async () => {
    if (smartCapturing || !activeProject || !activeVideoUrl || needsReconnect) return;
    const session = activeMediabunnyRef.current;
    const useTier1 = Boolean(session?.canDecode);
    const player = playerVideoRef.current;
    if (!useTier1 && (!player || player.readyState < 2 || !player.videoWidth || !player.videoHeight)) {
      return;
    }

    const meta = activeProject.videoMeta;
    const baseTime =
      player && Number.isFinite(player.currentTime) ? player.currentTime : currentTime;
    const stepSec = 1 / Math.max(1, meta.fps);
    const sampleTimes: number[] = [];
    for (let offset = -15; offset <= 15; offset += 2) {
      sampleTimes.push(Math.max(0, Math.min(meta.durationSec, baseTime + offset * stepSec)));
    }
    const existingHashes = capturesRef.current
      .filter((c) => !c.deleted)
      .map((c) => ({ id: c.id, dHash: c.dHash }));

    setSmartCapturing(true);
    if (!useTier1) {
      pausePlaybackDirect();
      batchSteppingRef.current = true;
    }

    let bestCap: CaptureItem | null = null;
    try {
      bestCap = await decoderQueueRef.current.runExclusive('high', async () => {
        let bestTime = baseTime;
        let bestScore = -1;

        if (useTier1 && session) {
          const ok = await session.analyzeTimestamps(
            sampleTimes,
            settings.analysisWidth,
            (_idx, ts, res) => {
              if (res && !res.metrics.isBlackOrFlat && res.metrics.score > bestScore) {
                bestScore = res.metrics.score;
                bestTime = ts;
              }
            }
          );
          if (ok) {
            const extracted = await session.extractFrameAt(bestTime, {
              mime: 'image/jpeg',
              quality: 0.95,
              thumbWidth: 384,
              thumbQuality: 0.84,
              analysisWidth: settings.analysisWidth,
            });
            if (extracted) {
              reportCaptureEngineUsed('mediabunny-webcodecs');
              setActiveEngineLabel(getActiveCaptureEngineLabel());
              return buildCaptureItemFromFrame(
                extracted.captured,
                extracted.timestamp,
                activeProject.id,
                meta,
                existingHashes
              );
            }
          }
        }

        if (!player) return null;
        for (const ts of sampleTimes) {
          const seekOk = await seekVideoAndPresent(player, ts);
          if (!seekOk) continue;
          const res = await analyzeVideoFrameFast(player, settings.analysisWidth);
          if (res && !res.metrics.isBlackOrFlat && res.metrics.score > bestScore) {
            bestScore = res.metrics.score;
            bestTime = player.currentTime;
          }
          await new Promise<void>((r) => window.setTimeout(r, 0));
        }

        const capturedRes = await createCaptureFromVideo(
          player,
          bestTime,
          activeProject.id,
          meta,
          existingHashes,
          true
        );
        return capturedRes.item;
      });

      if (!useTier1 && player) {
        await seekVideoAndPresent(player, baseTime);
        setCurrentTime(player.currentTime);
      }
    } finally {
      batchSteppingRef.current = false;
      setSmartCapturing(false);
    }

    if (!bestCap) {
      notify(t('smartBurstFailedToast'));
      return;
    }

    setCaptures((prev) => [bestCap, ...prev]);
    const updatedProj: ProjectRecord = {
      ...activeProject,
      updatedAt: Date.now(),
      lastTimeSec: bestCap.timeSec,
      captureCount: capturesRef.current.filter((c) => !c.deleted).length + 1,
      coverThumbBlob: activeProject.coverThumbBlob ?? bestCap.thumbBlob,
      coverThumbUrl: activeProject.coverThumbUrl ?? bestCap.thumbUrl,
    };
    setActiveProject(updatedProj);
    if (settings.autoSave && !settings.zeroHistory) {
      await saveCapturesBulk([bestCap]);
      await persistProjectState(updatedProj);
    }
    notify(
      `${t('smartBurstToast')} (${bestCap.sharpness.score}/100 · ${formatTimecode(
        bestCap.timeSec,
        meta.fps
      )})`
    );
  }, [
    smartCapturing,
    activeProject,
    activeVideoUrl,
    needsReconnect,
    currentTime,
    settings.analysisWidth,
    settings.autoSave,
    settings.zeroHistory,
    pausePlaybackDirect,
    buildCaptureItemFromFrame,
    createCaptureFromVideo,
    persistProjectState,
    notify,
    t,
  ]);

  // Batch Queue Extraction: sequentially extracts frames across every ready video in the Import queue
  const handleRunBatchQueue = useCallback(
    async (mode: Exclude<ExtractionMode, 'manual'>, paramValue: number) => {
      const readyItems = queue.filter((q) => q.status === 'ready' && Boolean(q.file));
      if (readyItems.length === 0 || batchQueueProgress !== null) return;

      batchQueueCancelRef.current = false;
      pausePlaybackDirect();

      let totalCreated = 0;
      let videosCompleted = 0;

      try {
        for (let vIdx = 0; vIdx < readyItems.length; vIdx++) {
          if (batchQueueCancelRef.current) break;
          const item = readyItems[vIdx];
          const file = item.file;
          if (!file) continue;

          const meta = item.meta;
          const safeName = meta.name.replace(/[^a-zA-Z0-9_-]/g, '_');
          const projectId = `proj-file-${safeName}-${meta.sizeBytes}`;
          const duration = Math.max(0.5, meta.durationSec);

          setBatchQueueProgress({
            videoIndex: vIdx + 1,
            videoTotal: readyItems.length,
            videoName: meta.name,
            frameCurrent: 0,
            frameTotal: 1,
          });

          let session: MediabunnySession | null = null;
          let tempVideo: HTMLVideoElement | null = null;
          let tempUrl: string | null = null;

          try {
            session = await MediabunnySession.open(file);
            const useTier1 = Boolean(session?.canDecode);

            if (!useTier1) {
              tempUrl = item.objectUrl || URL.createObjectURL(file);
              tempVideo = document.createElement('video');
              tempVideo.muted = true;
              tempVideo.playsInline = true;
              tempVideo.preload = 'auto';
              tempVideo.src = tempUrl;
              await new Promise<void>((resolve, reject) => {
                const onLoaded = () => {
                  cleanup();
                  resolve();
                };
                const onErr = () => {
                  cleanup();
                  reject(new Error('decode-error'));
                };
                const timer = window.setTimeout(() => {
                  cleanup();
                  resolve();
                }, 5000);
                const cleanup = () => {
                  window.clearTimeout(timer);
                  tempVideo?.removeEventListener('loadeddata', onLoaded);
                  tempVideo?.removeEventListener('error', onErr);
                };
                tempVideo?.addEventListener('loadeddata', onLoaded, { once: true });
                tempVideo?.addEventListener('error', onErr, { once: true });
              });
            }

            const scanPoints = async (
              pts: number[],
              analysisWidth: number,
              onSample: (
                idx: number,
                ts: number,
                res: Awaited<ReturnType<typeof analyzeVideoFrameFast>>
              ) => void
            ) => {
              setBatchQueueProgress({
                videoIndex: vIdx + 1,
                videoTotal: readyItems.length,
                videoName: meta.name,
                frameCurrent: 0,
                frameTotal: Math.max(1, pts.length),
              });
              if (useTier1 && session) {
                const ok = await session.analyzeTimestamps(
                  pts,
                  analysisWidth,
                  (idx, ts, analysis) => {
                    onSample(idx, ts, analysis);
                    setBatchQueueProgress({
                      videoIndex: vIdx + 1,
                      videoTotal: readyItems.length,
                      videoName: meta.name,
                      frameCurrent: idx + 1,
                      frameTotal: Math.max(1, pts.length),
                    });
                  },
                  () => batchQueueCancelRef.current
                );
                if (ok) return;
              }
              if (!tempVideo) return;
              for (let i = 0; i < pts.length; i++) {
                if (batchQueueCancelRef.current) break;
                const ok = await seekVideoAndPresent(tempVideo, pts[i]);
                if (ok) {
                  const res = await analyzeVideoFrameFast(tempVideo, analysisWidth);
                  onSample(i, tempVideo.currentTime, res);
                }
                setBatchQueueProgress({
                  videoIndex: vIdx + 1,
                  videoTotal: readyItems.length,
                  videoName: meta.name,
                  frameCurrent: i + 1,
                  frameTotal: Math.max(1, pts.length),
                });
                await new Promise<void>((r) => window.setTimeout(r, 0));
              }
            };

            const targetTimestamps: number[] = [];

            if (mode === 'interval') {
              const stepSec = Math.max(0.5, paramValue);
              for (let ts = 0; ts <= duration && targetTimestamps.length < 100; ts += stepSec) {
                targetTimestamps.push(ts);
              }
            } else if (mode === 'fixedCount') {
              const n = Math.max(1, Math.min(40, Math.round(paramValue)));
              if (n === 1) {
                targetTimestamps.push(duration / 2);
              } else {
                for (let i = 0; i < n; i++) {
                  targetTimestamps.push((duration * i) / (n - 1));
                }
              }
            } else if (mode === 'best') {
              const segCount = Math.max(1, Math.min(20, Math.round(paramValue)));
              const probesPerSeg = settings.ecoMode ? 2 : 3;
              const segDur = duration / segCount;
              const probePts: number[] = [];
              const probeSeg: number[] = [];
              const bestPerSeg: Array<{ ts: number; score: number }> = [];
              for (let s = 0; s < segCount; s++) {
                bestPerSeg.push({ ts: s * segDur + segDur * 0.5, score: -1 });
                for (let k = 0; k < probesPerSeg; k++) {
                  probePts.push(s * segDur + ((k + 0.5) / probesPerSeg) * segDur);
                  probeSeg.push(s);
                }
              }
              await scanPoints(probePts, 260, (idx, ts, res) => {
                if (!res || res.metrics.isBlackOrFlat) return;
                const sIdx = probeSeg[idx];
                if (res.metrics.score > bestPerSeg[sIdx].score) {
                  bestPerSeg[sIdx] = { ts, score: res.metrics.score };
                }
              });
              for (const b of bestPerSeg) targetTimestamps.push(b.ts);
            } else if (mode === 'scenes') {
              const scanStep = settings.ecoMode ? 0.75 : 0.5;
              const pts: number[] = [];
              for (let ts = 0; ts <= duration && pts.length < 180; ts += scanStep) pts.push(ts);
              let prevHist: HistogramData | null = null;
              const threshold = 0.08 + ((100 - paramValue) / 100) * 0.45;
              let lastCut = -10;
              await scanPoints(pts, 220, (idx, ts, res) => {
                if (!res) return;
                if (
                  idx === 0 ||
                  (prevHist &&
                    histogramDifference(prevHist, res.histogram) >= threshold &&
                    ts - lastCut >= 0.9)
                ) {
                  targetTimestamps.push(ts);
                  lastCut = ts;
                }
                prevHist = res.histogram;
              });
            } else if (mode === 'keyframes') {
              const windowSec = Math.max(0.5, paramValue);
              const windows: Array<{ start: number; end: number }> = [];
              for (let t0 = 0; t0 < duration && windows.length < 80; t0 += windowSec) {
                windows.push({ start: t0, end: Math.min(duration, t0 + windowSec) });
              }
              const subProbes = 2;
              const probePts: number[] = [];
              const probeWin: number[] = [];
              windows.forEach((win, wIdx) => {
                for (let k = 0; k < subProbes; k++) {
                  probePts.push(win.start + ((k + 0.5) / subProbes) * (win.end - win.start));
                  probeWin.push(wIdx);
                }
              });
              const bestPerWin: Array<{
                ts: number;
                score: number;
                dHash: string;
                luma: number;
              } | null> = Array.from({ length: windows.length }, () => null);
              await scanPoints(probePts, 240, (idx, ts, res) => {
                if (!res || res.metrics.isBlackOrFlat) return;
                const wIdx = probeWin[idx];
                const cur = bestPerWin[wIdx];
                if (!cur || res.metrics.score > cur.score) {
                  bestPerWin[wIdx] = {
                    ts,
                    score: res.metrics.score,
                    dHash: res.dHash,
                    luma: res.metrics.meanLuma,
                  };
                }
              });
              let lastHash: string | null = null;
              let lastLuma = -1;
              const minBits = Math.max(5, settings.dHashThreshold);
              for (const cand of bestPerWin) {
                if (!cand) continue;
                const ham = lastHash ? hammingDistance(lastHash, cand.dHash) : 64;
                if (lastHash === null || ham >= minBits || Math.abs(cand.luma - lastLuma) >= 18) {
                  targetTimestamps.push(cand.ts);
                  lastHash = cand.dHash;
                  lastLuma = cand.luma;
                }
              }
            }

            if (batchQueueCancelRef.current) break;

            const existingForProj = await loadCapturesForProject(projectId);
            const seenHashes = existingForProj
              .filter((c) => !c.deleted)
              .map((c) => ({ id: c.id, dHash: c.dHash }));
            const created: CaptureItem[] = [];

            setBatchQueueProgress({
              videoIndex: vIdx + 1,
              videoTotal: readyItems.length,
              videoName: meta.name,
              frameCurrent: 0,
              frameTotal: Math.max(1, targetTimestamps.length),
            });

            if (useTier1 && session && targetTimestamps.length > 0) {
              await session.extractFramesAtTimestamps(
                targetTimestamps,
                {
                  mime: 'image/jpeg',
                  quality: 0.95,
                  thumbWidth: 384,
                  thumbQuality: 0.84,
                  analysisWidth: settings.analysisWidth,
                },
                (idx, ts, captured) => {
                  if (captured) {
                    const cap = buildCaptureItemFromFrame(
                      captured,
                      ts,
                      projectId,
                      meta,
                      seenHashes
                    );
                    if (settings.rejectBlackWhiteFlat && cap.sharpness.isBlackOrFlat) {
                      revokeCaptureListUrls([cap]);
                    } else {
                      created.push(cap);
                      seenHashes.push({ id: cap.id, dHash: cap.dHash });
                    }
                  }
                  setBatchQueueProgress({
                    videoIndex: vIdx + 1,
                    videoTotal: readyItems.length,
                    videoName: meta.name,
                    frameCurrent: idx + 1,
                    frameTotal: Math.max(1, targetTimestamps.length),
                  });
                },
                () => batchQueueCancelRef.current
              );
            } else if (tempVideo && targetTimestamps.length > 0) {
              for (let i = 0; i < targetTimestamps.length; i++) {
                if (batchQueueCancelRef.current) break;
                const ok = await seekVideoAndPresent(tempVideo, targetTimestamps[i]);
                if (ok) {
                  const captured = await captureVideoFrameFast(tempVideo, {
                    mime: 'image/jpeg',
                    quality: 0.95,
                    thumbWidth: 384,
                    thumbQuality: 0.84,
                    analysisWidth: settings.analysisWidth,
                  });
                  if (captured && !captured.isAllBlack) {
                    const cap = buildCaptureItemFromFrame(
                      captured,
                      tempVideo.currentTime,
                      projectId,
                      meta,
                      seenHashes
                    );
                    if (settings.rejectBlackWhiteFlat && cap.sharpness.isBlackOrFlat) {
                      revokeCaptureListUrls([cap]);
                    } else {
                      created.push(cap);
                      seenHashes.push({ id: cap.id, dHash: cap.dHash });
                    }
                  }
                }
                setBatchQueueProgress({
                  videoIndex: vIdx + 1,
                  videoTotal: readyItems.length,
                  videoName: meta.name,
                  frameCurrent: i + 1,
                  frameTotal: Math.max(1, targetTimestamps.length),
                });
                await new Promise<void>((r) => window.setTimeout(r, 0));
              }
            }

            if (created.length > 0) {
              const existingProj = projects.find((p) => p.id === projectId);
              const nextProj: ProjectRecord = existingProj
                ? {
                    ...existingProj,
                    videoMeta: meta,
                    updatedAt: Date.now(),
                    captureCount: existingForProj.filter((c) => !c.deleted).length + created.length,
                    coverThumbBlob: existingProj.coverThumbBlob ?? created[0].thumbBlob,
                    coverThumbUrl:
                      existingProj.coverThumbUrl ?? URL.createObjectURL(created[0].thumbBlob),
                  }
                : {
                    id: projectId,
                    title: meta.name.replace(/\.[^/.]+$/, ''),
                    createdAt: Date.now(),
                    updatedAt: Date.now(),
                    favorite: false,
                    videoMeta: meta,
                    lastTimeSec: 0,
                    ranges: makeDefaultRanges(duration),
                    markers: [],
                    captureCount: created.length,
                    coverThumbBlob: created[0].thumbBlob,
                    coverThumbUrl: URL.createObjectURL(created[0].thumbBlob),
                  };

              if (settings.autoSave && !settings.zeroHistory) {
                await saveCapturesBulk(created);
                await persistProjectState(nextProj);
              } else {
                setProjects((prev) => {
                  const others = prev.filter((p) => p.id !== nextProj.id);
                  return [nextProj, ...others];
                });
              }

              if (activeProject?.id === projectId) {
                setCaptures((prev) => [...created, ...prev]);
                setActiveProject(nextProj);
              } else {
                // Release transient ObjectURLs for non-active projects to keep RAM flat
                revokeCaptureListUrls(created);
              }

              totalCreated += created.length;
              videosCompleted++;
            }
          } catch {
            // Skip unreadable video and continue queue cleanly
          } finally {
            session?.dispose();
            if (tempVideo) {
              tempVideo.pause();
              tempVideo.removeAttribute('src');
              tempVideo.load();
            }
            if (tempUrl && tempUrl !== item.objectUrl) {
              revokeUrlSafe(tempUrl);
            }
          }
        }
      } finally {
        setBatchQueueProgress(null);
      }

      if (batchQueueCancelRef.current) {
        notify(t('batchQueueCancelledToast'));
      } else {
        notify(`${totalCreated} · ${videosCompleted}/${readyItems.length} · ${t('batchQueueDoneToast')}`);
      }
    },
    [
      queue,
      batchQueueProgress,
      pausePlaybackDirect,
      settings.ecoMode,
      settings.dHashThreshold,
      settings.analysisWidth,
      settings.rejectBlackWhiteFlat,
      settings.autoSave,
      settings.zeroHistory,
      buildCaptureItemFromFrame,
      projects,
      activeProject?.id,
      persistProjectState,
      notify,
      t,
    ]
  );

  const handleCancelBatchQueue = useCallback(() => {
    batchQueueCancelRef.current = true;
  }, []);

  // Real 6-Mode Dual-Tier Extraction Engine:
  // - Tier 1 (Mediabunny + WebCodecs): single-pass hardware-accelerated sparse decode via canvasesAtTimestamps()
  // - Tier 2 (Firefox Android / fallback): serialized visible <video> stepping with anti-black protection
  const handleRunExtraction = async (params: ExtractionParams) => {
    if (!activeProject || !activeVideoUrl || needsReconnect) return;
    if (params.mode === 'manual') {
      await handleCaptureCurrent();
      return;
    }

    const session = activeMediabunnyRef.current;
    const useTier1 = Boolean(session?.canDecode);
    const player = playerVideoRef.current;

    if (!useTier1 && (!player || player.readyState < 2 || !player.videoWidth)) return;

    if (!useTier1) {
      pausePlaybackDirect();
      batchSteppingRef.current = true;
    }
    extractCancelRef.current = false;
    const savedTime =
      player && Number.isFinite(player.currentTime) ? player.currentTime : currentTime;

    const meta = activeProject.videoMeta;
    const enabledRanges = activeProject.ranges.filter((r) => r.enabled && r.endSec > r.startSec);
    const workingRanges: TimeRange[] = enabledRanges.length
      ? enabledRanges
      : [{ id: 'full', label: 'Full', startSec: 0, endSec: meta.durationSec, enabled: true }];

    let created: CaptureItem[] | null = null;
    let blockedBlackCount = 0;

    try {
      created = await decoderQueueRef.current.runExclusive(
        'high',
        async (isAborted) => {
          const shouldStop = () => extractCancelRef.current || isAborted();
          const targetTimestamps: number[] = [];

          // Helper to analyze an array of timestamps using Tier 1 or Tier 2 seamlessly
          const scanTimestamps = async (
            pts: number[],
            analysisWidth: number,
            onSample: (
              idx: number,
              ts: number,
              res: Awaited<ReturnType<typeof analyzeVideoFrameFast>>
            ) => void
          ) => {
            setExtracting({ current: 0, total: pts.length });
            if (useTier1 && session) {
              const ok = await session.analyzeTimestamps(
                pts,
                analysisWidth,
                (idx, ts, analysis) => {
                  onSample(idx, ts, analysis);
                  setExtracting({ current: idx + 1, total: pts.length });
                },
                shouldStop
              );
              if (ok) return;
            }
            if (!player) return;
            for (let i = 0; i < pts.length; i++) {
              if (shouldStop()) break;
              const ok = await seekVideoAndPresent(player, pts[i]);
              if (ok) {
                const res = await analyzeVideoFrameFast(player, analysisWidth);
                onSample(i, player.currentTime, res);
              }
              setExtracting({ current: i + 1, total: pts.length });
              await new Promise<void>((r) => window.setTimeout(r, 0));
            }
          };

          if (params.mode === 'interval') {
            const stepSec =
              params.intervalUnit === 'sec'
                ? Math.max(0.05, params.intervalValue)
                : Math.max(1, params.intervalValue) / Math.max(1, meta.fps);
            for (const r of workingRanges) {
              for (
                let ts = r.startSec;
                ts <= r.endSec && targetTimestamps.length < 150;
                ts += stepSec
              ) {
                targetTimestamps.push(ts);
              }
            }
          } else if (params.mode === 'fixedCount') {
            const n = Math.max(1, Math.min(100, Math.round(params.fixedCount)));
            for (const r of workingRanges) {
              if (n === 1) {
                targetTimestamps.push((r.startSec + r.endSec) / 2);
              } else {
                for (let i = 0; i < n; i++) {
                  targetTimestamps.push(r.startSec + ((r.endSec - r.startSec) * i) / (n - 1));
                }
              }
            }
          } else if (params.mode === 'keyframes') {
            const windowSec = Math.max(0.4, params.keyframeStepSec);
            const windows: Array<{ start: number; end: number }> = [];
            for (const r of workingRanges) {
              for (let t0 = r.startSec; t0 < r.endSec && windows.length < 120; t0 += windowSec) {
                windows.push({ start: t0, end: Math.min(r.endSec, t0 + windowSec) });
              }
            }

            const subProbes = settings.ecoMode ? 2 : 3;
            const probeTimestamps: number[] = [];
            const probeWindowIdx: number[] = [];
            windows.forEach((win, wIdx) => {
              for (let k = 0; k < subProbes; k++) {
                const frac = (k + 0.5) / subProbes;
                probeTimestamps.push(win.start + (win.end - win.start) * frac);
                probeWindowIdx.push(wIdx);
              }
            });

            const bestPerWindow: Array<{
              ts: number;
              score: number;
              dHash: string;
              luma: number;
            } | null> = Array.from({ length: windows.length }, () => null);

            await scanTimestamps(probeTimestamps, 280, (idx, ts, res) => {
              if (!res || res.metrics.isBlackOrFlat) return;
              const wIdx = probeWindowIdx[idx];
              const cur = bestPerWindow[wIdx];
              if (!cur || res.metrics.score > cur.score) {
                bestPerWindow[wIdx] = {
                  ts,
                  score: res.metrics.score,
                  dHash: res.dHash,
                  luma: res.metrics.meanLuma,
                };
              }
            });

            let lastKeptHash: string | null = null;
            let lastKeptLuma = -1;
            const minNoveltyBits = Math.max(5, settings.dHashThreshold);
            for (const bestCand of bestPerWindow) {
              if (!bestCand) continue;
              const isFirst = lastKeptHash === null;
              const hamming = lastKeptHash ? hammingDistance(lastKeptHash, bestCand.dHash) : 64;
              const lumaDelta = Math.abs(bestCand.luma - lastKeptLuma);
              if (isFirst || hamming >= minNoveltyBits || lumaDelta >= 18) {
                targetTimestamps.push(bestCand.ts);
                lastKeptHash = bestCand.dHash;
                lastKeptLuma = bestCand.luma;
              }
            }
          } else if (params.mode === 'scenes') {
            const scanStep = settings.ecoMode ? 0.6 : 0.4;
            const scanPoints: number[] = [];
            for (const r of workingRanges) {
              for (let ts = r.startSec; ts <= r.endSec; ts += scanStep) {
                scanPoints.push(ts);
              }
            }
            let prevHist: HistogramData | null = null;
            const threshold = 0.08 + ((100 - params.sceneSensitivity) / 100) * 0.45;
            let lastCut = -10;

            await scanTimestamps(scanPoints, 240, (idx, ts, res) => {
              if (!res) return;
              const { histogram } = res;
              if (
                idx === 0 ||
                (prevHist &&
                  histogramDifference(prevHist, histogram) >= threshold &&
                  ts - lastCut >= 0.9)
              ) {
                targetTimestamps.push(ts);
                lastCut = ts;
              }
              prevHist = histogram;
            });
          } else if (params.mode === 'best') {
            const segCount = Math.max(1, Math.min(30, Math.round(params.bestSegments)));
            const probesPerSeg = settings.ecoMode ? 3 : 5;
            const probeTimestamps: number[] = [];
            const probeSegIdx: number[] = [];
            const segFallbackTs: number[] = [];

            let segGlobalIdx = 0;
            for (const r of workingRanges) {
              const segDur = (r.endSec - r.startSec) / segCount;
              for (let s = 0; s < segCount; s++) {
                segFallbackTs.push(r.startSec + s * segDur + segDur * 0.5);
                for (let k = 0; k < probesPerSeg; k++) {
                  probeTimestamps.push(
                    r.startSec + s * segDur + ((k + 0.5) / probesPerSeg) * segDur
                  );
                  probeSegIdx.push(segGlobalIdx);
                }
                segGlobalIdx++;
              }
            }

            const bestPerSeg: Array<{ ts: number; score: number }> = segFallbackTs.map((ts) => ({
              ts,
              score: -1,
            }));

            await scanTimestamps(probeTimestamps, 280, (idx, ts, res) => {
              if (!res || res.metrics.isBlackOrFlat) return;
              const sIdx = probeSegIdx[idx];
              if (res.metrics.score > bestPerSeg[sIdx].score) {
                bestPerSeg[sIdx] = { ts, score: res.metrics.score };
              }
            });

            for (const item of bestPerSeg) {
              targetTimestamps.push(item.ts);
            }
          }

          if (shouldStop()) return [] as CaptureItem[];

          // Extract final full-resolution JPG 95% captures
          const candidates: CaptureItem[] = [];
          const seenHashes = capturesRef.current
            .filter((c) => !c.deleted)
            .map((c) => ({ id: c.id, dHash: c.dHash }));

          setExtracting({ current: 0, total: targetTimestamps.length });

          let tier1Handled = false;
          if (useTier1 && session && targetTimestamps.length > 0) {
            tier1Handled = await session.extractFramesAtTimestamps(
              targetTimestamps,
              {
                mime: 'image/jpeg',
                quality: 0.95,
                thumbWidth: 384,
                thumbQuality: 0.84,
                analysisWidth: settings.analysisWidth,
              },
              (idx, ts, captured) => {
                if (captured) {
                  const cap = buildCaptureItemFromFrame(
                    captured,
                    ts,
                    activeProject.id,
                    meta,
                    seenHashes
                  );
                  if (settings.rejectBlackWhiteFlat && cap.sharpness.isBlackOrFlat) {
                    revokeCaptureListUrls([cap]);
                  } else {
                    candidates.push(cap);
                    seenHashes.push({ id: cap.id, dHash: cap.dHash });
                  }
                }
                setExtracting({ current: idx + 1, total: targetTimestamps.length });
              },
              shouldStop
            );
            if (tier1Handled) {
              reportCaptureEngineUsed('mediabunny-webcodecs');
              setActiveEngineLabel(getActiveCaptureEngineLabel());
            }
          }

          if (!tier1Handled && player) {
            for (let i = 0; i < targetTimestamps.length; i++) {
              if (shouldStop()) break;
              const res = await createCaptureFromVideo(
                player,
                targetTimestamps[i],
                activeProject.id,
                meta,
                seenHashes,
                true
              );
              if (res.blockedBlack) {
                blockedBlackCount++;
              } else if (res.item) {
                const cap = res.item;
                if (settings.rejectBlackWhiteFlat && cap.sharpness.isBlackOrFlat) {
                  revokeCaptureListUrls([cap]);
                } else {
                  candidates.push(cap);
                  seenHashes.push({ id: cap.id, dHash: cap.dHash });
                }
              }
              setExtracting({ current: i + 1, total: targetTimestamps.length });
              await new Promise<void>((r) => window.setTimeout(r, 0));
            }
          }

          if (shouldStop()) {
            revokeCaptureListUrls(candidates);
            return [] as CaptureItem[];
          }

          if (settings.minSharpness > 0 && candidates.length > 1) {
            const passing = candidates.filter((c) => c.sharpness.score >= settings.minSharpness);
            if (passing.length > 0) {
              const rejected = candidates.filter((c) => c.sharpness.score < settings.minSharpness);
              revokeCaptureListUrls(rejected);
              return passing;
            }
            const best = candidates.reduce((a, b) =>
              b.sharpness.score > a.sharpness.score ? b : a
            );
            revokeCaptureListUrls(candidates.filter((c) => c.id !== best.id));
            return [best];
          }

          return candidates;
        },
        () => extractCancelRef.current
      );

      // Restore playhead position cleanly on the visible player if Tier 2 stepped it
      if (!useTier1 && player) {
        await seekVideoAndPresent(player, savedTime);
        setCurrentTime(player.currentTime);
      }
    } finally {
      batchSteppingRef.current = false;
      setExtracting(null);
    }

    if (extractCancelRef.current) {
      notify(t('extractionCancelledToast'));
      return;
    }

    if (created && created.length > 0) {
      setCaptures((prev) => [...created, ...prev]);
      const updatedProj: ProjectRecord = {
        ...activeProject,
        updatedAt: Date.now(),
        captureCount: capturesRef.current.filter((c) => !c.deleted).length + created.length,
        coverThumbBlob: activeProject.coverThumbBlob ?? created[0].thumbBlob,
        coverThumbUrl: activeProject.coverThumbUrl ?? created[0].thumbUrl,
      };
      setActiveProject(updatedProj);
      if (settings.autoSave && !settings.zeroHistory) {
        await saveCapturesBulk(created);
        await persistProjectState(updatedProj);
      }
      notify(`${created.length} ${t('extractionDoneToast')}`);
      navigateTo('gallery');
    } else if (blockedBlackCount > 0) {
      notify(t('captureBlackBlockedToast'));
    }
  };

  // Gallery 50-Level Undo/Redo helpers
  const snapshotMeta = (items: CaptureItem[]): CaptureMetaSnapshot => {
    const snap: CaptureMetaSnapshot = {};
    for (const c of items) {
      snap[c.id] = {
        deleted: c.deleted,
        favorite: c.favorite,
        collections: [...c.collections],
        tags: [...c.tags],
      };
    }
    return snap;
  };

  const applyMetaMutation = useCallback(
    (mutator: (items: CaptureItem[]) => CaptureItem[], toastMsg?: string) => {
      setCaptures((prev) => {
        setUndoStack((s) => [...s.slice(-49), snapshotMeta(prev)]);
        setRedoStack([]);
        const next = mutator(prev);
        if (settings.autoSave && !settings.zeroHistory) {
          void saveCapturesBulk(next);
        }
        return next;
      });
      if (toastMsg) notify(toastMsg);
    },
    [notify, settings.autoSave, settings.zeroHistory]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((stack) => {
      const prevSnap = stack[stack.length - 1];
      if (!prevSnap) return stack;
      setCaptures((curr) => {
        setRedoStack((r) => [...r.slice(-49), snapshotMeta(curr)]);
        const restored = curr.map((c) =>
          prevSnap[c.id] ? { ...c, ...prevSnap[c.id] } : c
        );
        if (settings.autoSave && !settings.zeroHistory) void saveCapturesBulk(restored);
        return restored;
      });
      return stack.slice(0, -1);
    });
  }, [settings.autoSave, settings.zeroHistory]);

  const handleRedo = useCallback(() => {
    setRedoStack((stack) => {
      const nextSnap = stack[stack.length - 1];
      if (!nextSnap) return stack;
      setCaptures((curr) => {
        setUndoStack((u) => [...u.slice(-49), snapshotMeta(curr)]);
        const restored = curr.map((c) =>
          nextSnap[c.id] ? { ...c, ...nextSnap[c.id] } : c
        );
        if (settings.autoSave && !settings.zeroHistory) void saveCapturesBulk(restored);
        return restored;
      });
      return stack.slice(0, -1);
    });
  }, [settings.autoSave, settings.zeroHistory]);

  // Real Refine ±15 Scanner: Tier 1 (Mediabunny WebCodecs instant scan) or Tier 2 (visible in-modal <video>)
  const handleScanRefine = useCallback(
    async (
      cap: CaptureItem,
      refineVideo: HTMLVideoElement
    ): Promise<RefineCandidate | null> => {
      if (!activeProject || !activeVideoUrl || needsReconnect) return null;
      const meta = activeProject.videoMeta;

      return decoderQueueRef.current.runExclusive('high', async () => {
        const stepSec = 1 / Math.max(1, meta.fps);
        const neighborTimes: number[] = [];
        for (let offset = -15; offset <= 15; offset += 2) {
          if (offset === 0) continue;
          neighborTimes.push(Math.max(0, Math.min(meta.durationSec, cap.timeSec + offset * stepSec)));
        }

        let bestTime = cap.timeSec;
        let bestMetrics = cap.sharpness;
        let bestHash = cap.dHash;

        const session = activeMediabunnyRef.current;
        if (session?.canDecode) {
          const ok = await session.analyzeTimestamps(
            neighborTimes,
            settings.analysisWidth,
            (_idx, ts, res) => {
              if (res && res.metrics.score > bestMetrics.score) {
                bestMetrics = res.metrics;
                bestTime = ts;
                bestHash = res.dHash;
              }
            }
          );
          if (ok) {
            if (bestMetrics.score <= cap.sharpness.score) return null;
            const extracted = await session.extractFrameAt(bestTime, {
              mime: 'image/jpeg',
              quality: 0.95,
              thumbWidth: 384,
              thumbQuality: 0.84,
              analysisWidth: settings.analysisWidth,
            });
            if (!extracted) return null;
            reportCaptureEngineUsed('mediabunny-webcodecs');
            setActiveEngineLabel(getActiveCaptureEngineLabel());
            return {
              timeSec: extracted.timestamp,
              frameIndex: Math.round(extracted.timestamp * meta.fps),
              sharpness: bestMetrics,
              dHash: bestHash,
              imageBlob: extracted.captured.imageBlob,
              thumbBlob: extracted.captured.thumbBlob,
              previewUrl: URL.createObjectURL(extracted.captured.thumbBlob),
            };
          }
        }

        for (const ts of neighborTimes) {
          const ok = await seekVideoAndPresent(refineVideo, ts);
          if (!ok) continue;
          const res = await analyzeVideoFrameFast(refineVideo, settings.analysisWidth);
          if (res && res.metrics.score > bestMetrics.score) {
            bestMetrics = res.metrics;
            bestTime = refineVideo.currentTime;
            bestHash = res.dHash;
          }
          await new Promise<void>((r) => window.setTimeout(r, 0));
        }

        if (bestMetrics.score <= cap.sharpness.score) return null;

        const finalOk = await seekVideoAndPresent(refineVideo, bestTime);
        if (!finalOk) return null;

        const captureOpts = {
          mime: 'image/jpeg',
          quality: 0.95,
          thumbWidth: 384,
          thumbQuality: 0.84,
          analysisWidth: settings.analysisWidth,
        };
        let captured = await captureVideoFrameFast(refineVideo, captureOpts);
        if (captured?.isAllBlack) {
          await nudgeVideoSurface(refineVideo);
          const retried = await captureVideoFrameFast(refineVideo, captureOpts);
          if (retried) captured = retried;
        }
        setActiveEngineLabel(getActiveCaptureEngineLabel());
        if (!captured || captured.isAllBlack) return null;

        return {
          timeSec: bestTime,
          frameIndex: Math.round(bestTime * meta.fps),
          sharpness: bestMetrics,
          dHash: bestHash,
          imageBlob: captured.imageBlob,
          thumbBlob: captured.thumbBlob,
          previewUrl: URL.createObjectURL(captured.thumbBlob),
        };
      });
    },
    [activeProject, activeVideoUrl, needsReconnect, settings.analysisWidth]
  );

  const handleCommitRefine = (originalId: string, candidate: RefineCandidate) => {
    setCaptures((prev) => {
      const next = prev.map((c) => {
        if (c.id !== originalId) return c;
        revokeUrlSafe(c.thumbUrl);
        revokeUrlSafe(c.imageUrl);
        return {
          ...c,
          timeSec: candidate.timeSec,
          frameIndex: candidate.frameIndex,
          sharpness: candidate.sharpness,
          dHash: candidate.dHash,
          imageBlob: candidate.imageBlob,
          thumbBlob: candidate.thumbBlob,
          thumbUrl: candidate.previewUrl,
          imageUrl: URL.createObjectURL(candidate.imageBlob),
        };
      });
      if (settings.autoSave && !settings.zeroHistory) void saveCapturesBulk(next);
      return next;
    });
    notify(t('refinedToast'));
  };

  // Single quick export from Gallery (honors active Export settings including watermark & HDR tone mapping)
  const handleQuickExportSingle = async (cap: CaptureItem) => {
    const decoded = await decodeBlobFast(cap.imageBlob);
    const fps = activeProject?.videoMeta.fps ?? 30;
    const logoImage =
      exportSettings.watermark?.enabled &&
      exportSettings.watermark.showLogo &&
      exportSettings.watermark.logoDataUrl
        ? await loadDataUrlAsImage(exportSettings.watermark.logoDataUrl)
        : null;
    try {
      const canvas = renderTransformedCanvas(decoded.source, exportSettings, undefined, {
        timecode: formatTimecode(cap.timeSec, fps),
        logoImage,
      });
      const blob = await canvasToBlob(canvas, exportSettings.format, exportSettings.quality);
      const name = resolveFilename(
        exportSettings.nameTemplate,
        cap,
        activeProject?.videoMeta.name ?? 'photogramme.mp4',
        0,
        fps,
        exportSettings.format
      );
      triggerDownload(blob, name);
      notify(t('exportCompletedToast'));
    } finally {
      decoded.dispose();
    }
  };

  // Native Web Share API from Gallery (falls back cleanly to direct download on unsupported desktop browsers)
  const handleShareCaptures = useCallback(
    async (items: CaptureItem[]) => {
      if (!items.length) return;
      try {
        const videoName = activeProject?.videoMeta.name ?? 'photogramme.mp4';
        const fps = activeProject?.videoMeta.fps ?? 30;
        const files = await renderCapturesToFiles(items.slice(0, 12), videoName, fps, exportSettings);
        if (!files.length) return;
        const res = await shareFilesNative(files, activeProject?.title ?? 'Photogramme');
        if (res === 'shared') {
          notify(t('shareSuccessToast'));
        } else if (res === 'fallback') {
          triggerDownload(files[0], files[0].name);
          notify(t('shareFallbackToast'));
        }
      } catch {
        notify(t('shareErrorToast'));
      }
    },
    [activeProject?.videoMeta.name, activeProject?.videoMeta.fps, activeProject?.title, exportSettings, notify, t]
  );

  // Clear ONLY OPFS filmstrip cache without touching saved captures or projects
  const handleClearFastCache = useCallback(async () => {
    await clearFilmstripOpfsCache();
    notify(t('fastCacheClearedToast'));
  }, [notify, t]);

  const handleCopyCapture = async (cap: CaptureItem) => {
    try {
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
        notify(t('copyFailedToast'));
        return;
      }
      const decoded = await decodeBlobFast(cap.imageBlob);
      try {
        const w =
          decoded.source instanceof HTMLImageElement
            ? decoded.source.naturalWidth
            : decoded.source.width;
        const h =
          decoded.source instanceof HTMLImageElement
            ? decoded.source.naturalHeight
            : decoded.source.height;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx) ctx.drawImage(decoded.source, 0, 0);
        const pngBlob = await canvasToBlob(canvas, 'image/png', 100);
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
        notify(t('copiedToast'));
      } finally {
        decoded.dispose();
      }
    } catch {
      notify(t('copyFailedToast'));
    }
  };

  // Range & Marker mutators
  const updateProjectPartial = useCallback(
    (updater: (p: ProjectRecord) => ProjectRecord) => {
      setActiveProject((prev) => {
        if (!prev) return prev;
        const next = { ...updater(prev), updatedAt: Date.now() };
        void persistProjectState(next);
        return next;
      });
    },
    [persistProjectState]
  );

  const handleSetRangePoint = useCallback(
    (bound: 'start' | 'end') => {
      const liveTime = playerVideoRef.current?.currentTime ?? currentTime;
      updateProjectPartial((p) => ({
        ...p,
        ranges: p.ranges.map((r) => {
          if (r.id !== activeRangeId) return r;
          if (bound === 'start') {
            return { ...r, startSec: Math.min(liveTime, r.endSec - 0.1) };
          }
          return { ...r, endSec: Math.max(liveTime, r.startSec + 0.1) };
        }),
      }));
    },
    [activeRangeId, currentTime, updateProjectPartial]
  );

  const handleUpdateRangeBounds = useCallback(
    (rangeId: string, startSec: number, endSec: number, commit: boolean) => {
      setActiveProject((prev) => {
        if (!prev) return prev;
        const next: ProjectRecord = {
          ...prev,
          updatedAt: commit ? Date.now() : prev.updatedAt,
          ranges: prev.ranges.map((r) =>
            r.id === rangeId ? { ...r, startSec, endSec } : r
          ),
        };
        if (commit) {
          void persistProjectState(next);
        }
        return next;
      });
    },
    [persistProjectState]
  );

  const handleAddMarker = useCallback(
    (label?: string) => {
      if (!activeProject) return;
      const liveTime = playerVideoRef.current?.currentTime ?? currentTime;
      const m: Marker = {
        id: `m-${Date.now()}`,
        timeSec: liveTime,
        label: label || `${t('subMarks')} ${activeProject.markers.length + 1}`,
      };
      updateProjectPartial((p) => ({
        ...p,
        markers: [...p.markers, m].sort((a, b) => a.timeSec - b.timeSec),
      }));
    },
    [activeProject, currentTime, t, updateProjectPartial]
  );

  // Settings updater
  const handleUpdateSettings = (patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      void saveSettings(next);
      return next;
    });
    if (patch.defaultExportFormat) {
      setExportSettings((prev) => ({ ...prev, format: patch.defaultExportFormat! }));
    }
    if (patch.defaultExportQuality !== undefined) {
      setExportSettings((prev) => ({ ...prev, quality: patch.defaultExportQuality! }));
    }
    if (patch.defaultExtractionMode) {
      setExtractionMode(patch.defaultExtractionMode);
    }
  };

  // Project deletion (frees IndexedDB + ObjectURLs immediately)
  const handleDeleteProject = async (projectId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (target?.coverThumbUrl) {
      revokeUrlSafe(target.coverThumbUrl);
    }
    await deleteProjectWithCaptures(projectId);
    setProjects((prev) => prev.filter((p) => p.id !== projectId));

    if (activeProject?.id === projectId) {
      setPlaying(false);
      replaceMediabunnySession(null);
      setActiveProject(null);
      setActiveRangeId('');
      setActiveVideoUrl(null);
      setNeedsReconnect(false);
      replaceFilmstripSafe([]);
      setLiveMetrics(null);
      setLiveHistogram(null);
      replaceCapturesSafe([]);
      setSelectedIds([]);
    }
    notify(t('projectDeletedToast'));
  };

  // Dual Backup: Lightweight JSON & Full ZIP + Unified Auto-Detecting Restore
  const handleExportBackupJson = () => {
    const payload = buildBackupPayload(
      settings,
      presets,
      projects,
      collections,
      tags,
      exportHistory
    );
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    triggerDownload(blob, `photogramme_backup_${new Date().toISOString().slice(0, 10)}.json`);
    notify(t('backupExportedToast'));
  };

  const handleExportBackupZip = async () => {
    setBackupProgress({ current: 0, total: Math.max(1, projects.length + 1) });
    try {
      const res = await buildFullZipBackup(
        settings,
        presets,
        projects,
        collections,
        tags,
        exportHistory,
        (current, total) => setBackupProgress({ current, total })
      );
      triggerDownload(
        res.blob,
        `photogramme_full_backup_${new Date().toISOString().slice(0, 10)}.zip`
      );
      notify(t('backupZipExportedToast'));
    } finally {
      setBackupProgress(null);
    }
  };

  const handleImportBackupFile = async (file: File) => {
    const isZip =
      file.name.toLowerCase().endsWith('.zip') ||
      file.type === 'application/zip' ||
      file.type === 'application/x-zip-compressed';

    if (isZip) {
      setBackupProgress({ current: 0, total: 1 });
      try {
        const res = await restoreFullZipBackup(file, (current, total) =>
          setBackupProgress({ current, total })
        );
        if (!res) {
          notify(t('backupInvalidToast'));
          return;
        }
        handleUpdateSettings(res.manifest.settings);
        setCollections(res.manifest.collections);
        setTags(res.manifest.tags);
        setPresets([...BUILTIN_PRESETS, ...res.manifest.presets]);
        const [freshProjects, freshHistory] = await Promise.all([
          loadProjects(),
          loadExportHistory(),
        ]);
        setProjects(hydrateProjectCoverUrls(freshProjects));
        setExportHistory(freshHistory);
        notify(t('backupZipRestoredToast'));
      } finally {
        setBackupProgress(null);
      }
      return;
    }

    try {
      const text = await file.text();
      const parsed = parseBackupPayload(text);
      if (!parsed) {
        notify(t('backupInvalidToast'));
        return;
      }
      handleUpdateSettings(parsed.settings);
      setCollections(parsed.collections);
      setTags(parsed.tags);
      await saveTaxonomy({ collections: parsed.collections, tags: parsed.tags });
      if (parsed.presets.length) {
        setPresets([...BUILTIN_PRESETS, ...parsed.presets]);
        for (const p of parsed.presets) await saveCustomPreset(p);
      }
      if (parsed.projects.length) {
        for (const pm of parsed.projects) {
          const existing = projects.find((x) => x.id === pm.id);
          await saveProject({
            ...pm,
            coverThumbBlob: existing?.coverThumbBlob,
          });
        }
        const freshProjects = await loadProjects();
        setProjects(hydrateProjectCoverUrls(freshProjects));
      }
      notify(t('backupImportedToast'));
    } catch {
      notify(t('backupInvalidToast'));
    }
  };


  // Contextual single primary CTA in Zone 3 of the clean 3-zone Top Bar
  const primaryHeaderAction = () => {
    if (tab === 'studio' && activeProject && activeVideoUrl && !needsReconnect) {
      return (
        <Button
          size="sm"
          variant="primary"
          className="h-8 px-2.5 text-xs lg:h-9 lg:px-3"
          onClick={() => void handleCaptureCurrent()}
        >
          <Camera className="h-3.5 w-3.5 lg:h-4 lg:w-4" />
          <span>{t('captureFrame')}</span>
        </Button>
      );
    }
    if (tab === 'gallery') {
      return (
        <Button
          size="sm"
          variant="primary"
          className="h-8 px-2.5 text-xs lg:h-9 lg:px-3"
          onClick={() => navigateTo('export')}
        >
          <Download className="h-3.5 w-3.5 lg:h-4 lg:w-4" />
          <span>{t('navExport')}</span>
        </Button>
      );
    }
    if (!activeProject) {
      return (
        <Button
          size="sm"
          variant="primary"
          className="h-8 px-2.5 text-xs lg:h-9 lg:px-3"
          onClick={() => navigateTo('import')}
        >
          <Upload className="h-3.5 w-3.5 lg:h-4 lg:w-4" />
          <span>{t('navImport')}</span>
        </Button>
      );
    }
    return (
      <Button
        size="sm"
        variant="primary"
        className="h-8 px-2.5 text-xs lg:h-9 lg:px-3"
        onClick={() => navigateTo('studio')}
      >
        <Film className="h-3.5 w-3.5 lg:h-4 lg:w-4" />
        <span>{t('navStudio')}</span>
      </Button>
    );
  };

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-background text-foreground">
      {/* Clean 3-Zone Top Bar (solid background — zero backdrop-filter GPU bottleneck on mobile) */}
      <header className="sticky top-0 z-30 border-b border-border bg-background">
        <div className="mx-auto flex h-14 max-w-[1400px] items-center justify-between gap-2 px-3 sm:gap-4 sm:px-5 lg:gap-6 lg:px-6">
          {/* Zone 1: Single-element brand wordmark */}
          <button
            type="button"
            onClick={() => navigateTo(activeProject ? 'studio' : 'import')}
            className="text-base font-bold tracking-tight text-foreground whitespace-nowrap shrink-0 cursor-pointer lg:text-lg"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Photogramme
          </button>

          {/* Zone 2: Clean single-line 6-tab navigation */}
          <nav
            aria-label="Navigation principale"
            className="hidden min-w-0 items-center gap-2.5 md:flex lg:gap-4 xl:gap-6"
          >
            {NAV_ITEMS.map(({ key, labelKey }) => {
              const active = tab === key;
              return (
                <button
                  key={key}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => navigateTo(key)}
                  className={`relative py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer lg:text-[13px] xl:text-sm ${
                    active
                      ? 'text-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {t(labelKey)}
                  {active && (
                    <span className="absolute inset-x-0 -bottom-[18px] h-0.5 bg-primary" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Optional PWA install + 1 contextual primary CTA */}
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton t={t} variant="header" />
            {primaryHeaderAction()}
          </div>
        </div>
      </header>

      {/* Secondary Contextual Sub-Tabs Bar — single-line horizontal scroll across all tabs */}
      {tab !== 'import' && (
        <div
          role="tablist"
          aria-label={t(NAV_ITEMS.find((n) => n.key === tab)?.labelKey ?? 'navStudio')}
          className="relative border-b border-border bg-background"
        >
          <div className="relative mx-auto max-w-[1400px]">
            <div
              ref={subTabsRef}
              onScroll={updateSubTabsScrollHints}
              onWheel={(e) => {
                const el = e.currentTarget;
                if (el.scrollWidth > el.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                  el.scrollLeft += e.deltaY;
                }
              }}
              className="flex flex-nowrap items-center gap-1 overflow-x-auto overscroll-x-contain px-2.5 py-1.5 no-scrollbar sm:gap-1.5 sm:px-5 lg:px-6"
            >
              {SUB_TABS[tab].map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={subTab === item.key}
                  onClick={(e) => {
                    setSubTab(item.key);
                    e.currentTarget.scrollIntoView({
                      behavior: settings.reduceMotion ? 'auto' : 'smooth',
                      inline: 'nearest',
                      block: 'nearest',
                    });
                  }}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer sm:text-xs ${
                    subTab === item.key
                      ? 'bg-secondary text-foreground border border-border'
                      : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground border border-transparent'
                  }`}
                >
                  {t(item.labelKey)}
                </button>
              ))}
            </div>

            {subTabsScroll.left && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-7 bg-gradient-to-r from-background via-background/80 to-transparent"
              />
            )}
            {subTabsScroll.right && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-background via-background/80 to-transparent"
              />
            )}
          </div>
        </div>
      )}

      {/* Main Active View */}
      <main className="w-full min-w-0">
        {tab === 'import' && (
          <ImportView
            t={t}
            locale={settings.locale}
            activeMeta={activeProject?.videoMeta ?? null}
            queue={queue}
            activeQueueId={activeQueueId}
            batchQueueProgress={batchQueueProgress}
            onImportFiles={handleImportFiles}
            onSelectQueueItem={(id) => {
              const found = queue.find((q) => q.id === id);
              if (found) {
                void activateMediaItem(found).then(() => navigateTo('studio'));
              }
            }}
            onRemoveQueueItem={(id) => {
              const target = queue.find((q) => q.id === id);
              if (target?.objectUrl && target.objectUrl !== activeVideoUrl) {
                revokeUrlSafe(target.objectUrl);
              }
              setQueue((q) => q.filter((x) => x.id !== id));
              if (id === activeQueueId) setActiveQueueId('');
            }}
            onOpenStudio={() => navigateTo('studio')}
            onRunBatchQueue={(mode, val) => void handleRunBatchQueue(mode, val)}
            onCancelBatchQueue={handleCancelBatchQueue}
          />
        )}

        {(tab === 'studio' || activeProject) && (
          <div className={tab === 'studio' ? 'block' : 'hidden'}>
            <StudioView
              t={t}
              locale={settings.locale}
              activeSubTab={subTab}
              videoMeta={activeProject?.videoMeta ?? null}
              activeVideoUrl={activeVideoUrl}
              needsReconnect={needsReconnect}
              hasSavedProjects={projects.length > 0}
              onGoToImport={() => navigateTo('import')}
              onGoToLibrary={() => navigateTo('library')}
              onReconnectFile={(f) => void handleReconnectFile(f)}
              currentTime={currentTime}
              playing={playing}
              speed={speed}
              muted={muted}
              onTogglePlay={handleTogglePlay}
              onToggleMuted={() => setMuted((m) => !m)}
              onSetSpeed={setSpeed}
              onSeek={(ts) => {
                if (!activeProject) return;
                pausePlaybackDirect();
                const clamped = Math.max(0, Math.min(activeProject.videoMeta.durationSec, ts));
                setCurrentTime(clamped);
                const vid = playerVideoRef.current;
                if (vid && vid.readyState >= 1) {
                  try {
                    vid.currentTime = clamped;
                  } catch {
                    // Ignore transient seek errors
                  }
                }
              }}
              onStepFrames={(delta) => {
                if (!activeProject) return;
                pausePlaybackDirect();
                const dt = delta / Math.max(1, activeProject.videoMeta.fps);
                const vid = playerVideoRef.current;
                const base = vid && Number.isFinite(vid.currentTime) ? vid.currentTime : currentTime;
                const next = Math.max(0, Math.min(activeProject.videoMeta.durationSec, base + dt));
                setCurrentTime(next);
                if (vid && vid.readyState >= 1) {
                  try {
                    vid.currentTime = next;
                  } catch {
                    // Ignore transient seek errors
                  }
                }
              }}
              onCaptureCurrent={() => void handleCaptureCurrent()}
              smartCapturing={smartCapturing}
              onSmartBurstCapture={() => void handleSmartBurstCapture()}
              hdrActive={effectiveHdrActive}
              hdrMode={settings.hdrMode}
              onSetHdrMode={(mode) => handleUpdateSettings({ hdrMode: mode })}
              playerVideoRef={playerVideoRef}
              activeEngineLabel={activeEngineLabel}
              onPlayerLoadedMetadata={() => {
                const vid = playerVideoRef.current;
                if (!vid || !activeProject) return;
                const w = vid.videoWidth;
                const h = vid.videoHeight;
                const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 0;
                if (
                  (activeProject.videoMeta.width === 0 && w > 0) ||
                  (activeProject.videoMeta.height === 0 && h > 0) ||
                  (activeProject.videoMeta.durationSec === 0 && dur > 0)
                ) {
                  const nextMeta: VideoMeta = {
                    ...activeProject.videoMeta,
                    width: w || activeProject.videoMeta.width,
                    height: h || activeProject.videoMeta.height,
                    durationSec: dur || activeProject.videoMeta.durationSec,
                  };
                  const nextRanges =
                    activeProject.ranges.length === 1 &&
                    activeProject.ranges[0].endSec <= 0.5 &&
                    dur > 0.5
                      ? [{ ...activeProject.ranges[0], endSec: dur }]
                      : activeProject.ranges;
                  const updated: ProjectRecord = {
                    ...activeProject,
                    videoMeta: nextMeta,
                    ranges: nextRanges,
                  };
                  setActiveProject(updated);
                  void persistProjectState(updated);
                }
              }}
              onPlayerLoadedData={() => {
                const vid = playerVideoRef.current;
                if (!vid) return;
                vid.playbackRate = speedRef.current;
                vid.muted = mutedRef.current;
                if (
                  !batchSteppingRef.current &&
                  currentTime > 0.05 &&
                  Number.isFinite(vid.duration) &&
                  currentTime < vid.duration &&
                  Math.abs(vid.currentTime - currentTime) > 0.05
                ) {
                  try {
                    vid.currentTime = currentTime;
                  } catch {
                    // Ignore
                  }
                }
              }}
              onPlayerSeeked={() => {
                const vid = playerVideoRef.current;
                if (seekAnalyzeTimerRef.current) {
                  window.clearTimeout(seekAnalyzeTimerRef.current);
                  seekAnalyzeTimerRef.current = null;
                }
                if (vid && vid.paused && !batchSteppingRef.current) {
                  seekAnalyzeTimerRef.current = window.setTimeout(() => {
                    seekAnalyzeTimerRef.current = null;
                    if (playerVideoRef.current?.paused && !batchSteppingRef.current) {
                      void analyzeVisibleVideoFrame();
                    }
                  }, 140);
                }
              }}
              onPlayerPlay={() => {
                if (seekAnalyzeTimerRef.current) {
                  window.clearTimeout(seekAnalyzeTimerRef.current);
                  seekAnalyzeTimerRef.current = null;
                }
                setPlaying(true);
              }}
              onPlayerPause={() => {
                setPlaying(false);
                const vid = playerVideoRef.current;
                if (vid && !batchSteppingRef.current) {
                  setCurrentTime(vid.currentTime);
                  void analyzeVisibleVideoFrame();
                }
              }}
              onPlayerEnded={() => {
                setPlaying(false);
                const vid = playerVideoRef.current;
                if (vid && !batchSteppingRef.current) {
                  setCurrentTime(vid.currentTime);
                  void analyzeVisibleVideoFrame();
                }
              }}
              onPlayerError={() => {
                setPlaying(false);
                notify(t('videoUnsupportedToast'));
              }}
              liveMetrics={liveMetrics}
              liveHistogram={liveHistogram}
              filmstrip={filmstrip}
              generatingFilmstrip={generatingFilmstrip}
              onGenerateFilmstrip={() => void handleGenerateFilmstrip()}
              ranges={activeProject?.ranges ?? []}
              activeRangeId={activeRangeId}
              onSelectRange={setActiveRangeId}
              onAddRange={() => {
                if (!activeProject) return;
                const liveTime = playerVideoRef.current?.currentTime ?? currentTime;
                const newR: TimeRange = {
                  id: `rng-${Date.now()}`,
                  label: `${t('rangeLabel')} ${activeProject.ranges.length + 1}`,
                  startSec: liveTime,
                  endSec: Math.min(activeProject.videoMeta.durationSec, liveTime + 5),
                  enabled: true,
                };
                updateProjectPartial((p) => ({ ...p, ranges: [...p.ranges, newR] }));
                setActiveRangeId(newR.id);
              }}
              onToggleRange={(id) =>
                updateProjectPartial((p) => ({
                  ...p,
                  ranges: p.ranges.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)),
                }))
              }
              onRemoveRange={(id) =>
                updateProjectPartial((p) => ({
                  ...p,
                  ranges: p.ranges.filter((r) => r.id !== id),
                }))
              }
              onSetRangePoint={handleSetRangePoint}
              onUpdateRangeBounds={handleUpdateRangeBounds}
              markers={activeProject?.markers ?? []}
              onAddMarker={handleAddMarker}
              onRemoveMarker={(id) =>
                updateProjectPartial((p) => ({
                  ...p,
                  markers: p.markers.filter((m) => m.id !== id),
                }))
              }
              extractionMode={extractionMode}
              onSetExtractionMode={setExtractionMode}
              extracting={extracting}
              onRunExtraction={(params) => void handleRunExtraction(params)}
              onCancelExtraction={() => {
                extractCancelRef.current = true;
              }}
              settings={settings}
            />
          </div>
        )}

        {tab === 'gallery' && (
          <GalleryView
            t={t}
            fps={activeProject?.videoMeta.fps ?? 30}
            activeSubTab={subTab}
            captures={captures}
            selectedIds={selectedIds}
            onChangeSelected={setSelectedIds}
            collections={collections}
            tags={tags}
            onAddCollectionName={(name) => {
              setCollections((prev) => {
                if (prev.includes(name)) return prev;
                const next = [...prev, name];
                void saveTaxonomy({ collections: next, tags });
                return next;
              });
            }}
            onAddTagName={(name) => {
              setTags((prev) => {
                if (prev.includes(name)) return prev;
                const next = [...prev, name];
                void saveTaxonomy({ collections, tags: next });
                return next;
              });
            }}
            onAssignCollection={(ids, col) => {
              applyMetaMutation((items) =>
                items.map((c) =>
                  ids.includes(c.id) && !c.collections.includes(col)
                    ? { ...c, collections: [...c.collections, col] }
                    : c
                )
              );
              setSelectedIds([]);
            }}
            onAssignTag={(ids, tg) => {
              applyMetaMutation((items) =>
                items.map((c) =>
                  ids.includes(c.id) && !c.tags.includes(tg)
                    ? { ...c, tags: [...c.tags, tg] }
                    : c
                )
              );
              setSelectedIds([]);
            }}
            onToggleFavorite={(id) =>
              applyMetaMutation((items) =>
                items.map((c) => (c.id === id ? { ...c, favorite: !c.favorite } : c))
              )
            }
            onTrashCaptures={(ids) => {
              applyMetaMutation(
                (items) => items.map((c) => (ids.includes(c.id) ? { ...c, deleted: true } : c)),
                t('deletedToast')
              );
              setSelectedIds([]);
            }}
            onRestoreCaptures={(ids) => {
              applyMetaMutation(
                (items) => items.map((c) => (ids.includes(c.id) ? { ...c, deleted: false } : c)),
                t('restoredToast')
              );
              setSelectedIds([]);
            }}
            onEmptyTrash={() => {
              const trashed = captures.filter((c) => c.deleted);
              const trashIds = trashed.map((c) => c.id);
              revokeCaptureListUrls(trashed);
              setCaptures((prev) => prev.filter((c) => !c.deleted));
              setSelectedIds([]);
              void deleteCapturesFromDb(trashIds);
              if (activeProject) {
                const aliveCount = captures.filter((c) => !c.deleted).length;
                updateProjectPartial((p) => ({ ...p, captureCount: aliveCount }));
              }
              notify(t('done'));
            }}
            onQuickExportSingle={(cap) => void handleQuickExportSingle(cap)}
            onShareCaptures={(items) => handleShareCaptures(items)}
            onCopyCapture={(cap) => void handleCopyCapture(cap)}
            onScanRefine={handleScanRefine}
            onCommitRefine={handleCommitRefine}
            canRefine={Boolean(activeProject && activeVideoUrl && !needsReconnect)}
            activeVideoUrl={activeVideoUrl}
            onGoToStudio={() => navigateTo(activeProject ? 'studio' : 'import')}
          />
        )}

        {tab === 'export' && (
          <ExportView
            t={t}
            locale={settings.locale}
            activeSubTab={subTab}
            videoMeta={activeProject?.videoMeta ?? null}
            projectId={activeProject?.id ?? 'session'}
            captures={captures}
            selectedIds={selectedIds}
            settings={exportSettings}
            onChangeSettings={setExportSettings}
            capabilities={capabilities}
            onRecordExport={(item) => {
              setExportHistory((prev) => [item, ...prev]);
              if (!settings.zeroHistory) void saveExportHistoryItem(item);
            }}
            onNotify={notify}
          />
        )}

        {tab === 'library' && (
          <LibraryView
            t={t}
            locale={settings.locale}
            activeSubTab={subTab}
            projects={projects}
            activeProjectId={activeProject?.id ?? ''}
            exportHistory={exportHistory}
            zeroHistory={settings.zeroHistory}
            backupProgress={backupProgress}
            onToggleZeroHistory={() =>
              handleUpdateSettings({ zeroHistory: !settings.zeroHistory })
            }
            onOpenProject={async (project) => {
              setPlaying(false);
              setActiveProject(project);
              setActiveRangeId(project.ranges[0]?.id ?? '');
              setCurrentTime(project.lastTimeSec || 0);
              const matchingQueue = queue.find(
                (q) =>
                  q.meta.name === project.videoMeta.name &&
                  q.meta.sizeBytes === project.videoMeta.sizeBytes &&
                  q.objectUrl
              );
              if (matchingQueue?.objectUrl) {
                setActiveQueueId(matchingQueue.id);
                setActiveVideoUrl(matchingQueue.objectUrl);
                replaceFilmstripSafe([]);
                void tryRestoreCachedFilmstrip(project.videoMeta);
                setNeedsReconnect(false);
                if (matchingQueue.file) {
                  const opened = await MediabunnySession.open(matchingQueue.file);
                  if (opened && !opened.canDecode) {
                    opened.dispose();
                    replaceMediabunnySession(null);
                  } else {
                    replaceMediabunnySession(opened);
                  }
                } else {
                  replaceMediabunnySession(null);
                }
              } else {
                activeVideoCacheKeyRef.current = '';
                replaceMediabunnySession(null);
                setActiveQueueId('');
                setActiveVideoUrl(null);
                replaceFilmstripSafe([]);
                setNeedsReconnect(true);
              }
              const loaded = await loadCapturesForProject(project.id);
              replaceCapturesSafe(hydrateCaptureUrls(loaded));
              setSelectedIds([]);
              setUndoStack([]);
              setRedoStack([]);
              navigateTo('studio');
            }}
            onDeleteProject={(projectId) => void handleDeleteProject(projectId)}
            onToggleProjectFavorite={(projectId) => {
              setProjects((prev) =>
                prev.map((p) => {
                  if (p.id !== projectId) return p;
                  const updated = { ...p, favorite: !p.favorite };
                  if (p.id === activeProject?.id) setActiveProject(updated);
                  if (settings.autoSave && !settings.zeroHistory) void saveProject(updated);
                  return updated;
                })
              );
            }}
            onExportBackupJson={handleExportBackupJson}
            onExportBackupZip={() => void handleExportBackupZip()}
            onImportBackupFile={(file) => void handleImportBackupFile(file)}
          />
        )}

        {tab === 'settings' && (
          <SettingsView
            t={t}
            activeSubTab={subTab}
            onSelectSubTab={setSubTab}
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            capabilities={capabilities}
            onClearFastCache={handleClearFastCache}
            onPurgeAll={async () => {
              await purgeAllData();
              for (const p of projects) revokeUrlSafe(p.coverThumbUrl);
              revokeCaptureListUrls(capturesRef.current);
              replaceMediabunnySession(null);
              setProjects([]);
              setActiveProject(null);
              setActiveVideoUrl(null);
              setNeedsReconnect(false);
              replaceFilmstripSafe([]);
              setLiveMetrics(null);
              setLiveHistogram(null);
              setCaptures([]);
              setExportHistory([]);
              setPresets(BUILTIN_PRESETS);
              setSelectedIds([]);
              notify(t('purgedToast'));
            }}
          />
        )}
      </main>

      {/* Compact Mobile Bottom Thumb Navigation (solid background, >= 44px touch targets) */}
      <nav
        aria-label="Navigation mobile"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <div className="grid h-14 grid-cols-6 items-center px-0.5">
          {NAV_ITEMS.map(({ key, icon: Icon, labelKey }) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => navigateTo(key)}
                className={`relative flex h-full min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 py-1 text-[10px] leading-tight tracking-tight active:opacity-75 cursor-pointer ${
                  active ? 'font-semibold text-primary' : 'text-muted-foreground'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 left-1/2 h-0.5 w-6 -translate-x-1/2 rounded-full bg-primary"
                  />
                )}
                <Icon className={`h-[18px] w-[18px] shrink-0 ${active ? 'stroke-[2.25]' : ''}`} />
                <span className="w-full truncate text-center">{t(labelKey)}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Non-blocking Toast Feedback */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-18 left-1/2 z-50 max-w-[90vw] -translate-x-1/2 rounded-xl border border-border bg-popover px-4 py-2.5 text-sm font-medium shadow-lg md:bottom-6"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
