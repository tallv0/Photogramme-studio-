import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  FolderOpen,
  Hash,
  KeyRound,
  Layers,
  Magnet,
  Minus,
  MonitorPlay,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  SunMedium,
  Timer,
  Trash2,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { VideoWithRvfc } from '../lib/mediaEngine';
import type {
  AppSettings,
  ExtractionMode,
  HistogramData,
  Locale,
  Marker,
  SharpnessMetrics,
  TimeRange,
  VideoMeta,
} from '../types/photogramme';
import type { TranslationKey } from '../lib/i18n';
import { formatBytes, formatTimecode } from '../lib/i18n';
import { Button } from './ui/Button';

export interface ExtractionParams {
  mode: ExtractionMode;
  intervalValue: number;
  intervalUnit: 'sec' | 'frames';
  fixedCount: number;
  sceneSensitivity: number;
  bestSegments: number;
  keyframeStepSec: number;
}

export interface FilmstripSample {
  timeSec: number;
  dataUrl: string;
  score: number;
}

interface StudioViewProps {
  t: (key: TranslationKey) => string;
  locale: Locale;
  activeSubTab: string;
  videoMeta: VideoMeta | null;
  activeVideoUrl: string | null;
  needsReconnect: boolean;
  hasSavedProjects: boolean;
  onGoToImport: () => void;
  onGoToLibrary: () => void;
  onReconnectFile: (file: File) => void;
  currentTime: number;
  playing: boolean;
  speed: number;
  muted: boolean;
  onTogglePlay: () => void;
  onToggleMuted: () => void;
  onSetSpeed: (speed: number) => void;
  onSeek: (timeSec: number) => void;
  onStepFrames: (deltaFrames: number) => void;
  onCaptureCurrent: () => void;
  smartCapturing: boolean;
  onSmartBurstCapture: () => void;
  hdrActive: boolean;
  hdrMode: 'auto' | 'on' | 'off';
  onSetHdrMode: (mode: 'auto' | 'on' | 'off') => void;
  playerVideoRef: React.RefObject<HTMLVideoElement | null>;
  onPlayerLoadedMetadata: () => void;
  onPlayerLoadedData: () => void;
  onPlayerSeeked: () => void;
  onPlayerPlay: () => void;
  onPlayerPause: () => void;
  onPlayerEnded: () => void;
  onPlayerError: () => void;
  activeEngineLabel: string;
  liveMetrics: SharpnessMetrics | null;
  liveHistogram: HistogramData | null;
  filmstrip: FilmstripSample[];
  generatingFilmstrip: { current: number; total: number } | null;
  onGenerateFilmstrip: () => void;
  ranges: TimeRange[];
  activeRangeId: string;
  onSelectRange: (id: string) => void;
  onAddRange: () => void;
  onToggleRange: (id: string) => void;
  onRemoveRange: (id: string) => void;
  onSetRangePoint: (bound: 'start' | 'end') => void;
  onUpdateRangeBounds: (rangeId: string, startSec: number, endSec: number, commit: boolean) => void;
  markers: Marker[];
  onAddMarker: (label?: string) => void;
  onRemoveMarker: (id: string) => void;
  extractionMode: ExtractionMode;
  onSetExtractionMode: (mode: ExtractionMode) => void;
  extracting: { current: number; total: number } | null;
  onRunExtraction: (params: ExtractionParams) => void;
  onCancelExtraction: () => void;
  settings: AppSettings;
}

const MODE_META: Array<{
  id: ExtractionMode;
  labelKey: TranslationKey;
  icon: typeof Camera;
}> = [
  { id: 'manual', labelKey: 'modeManual', icon: Camera },
  { id: 'interval', labelKey: 'modeInterval', icon: Timer },
  { id: 'fixedCount', labelKey: 'modeFixedCount', icon: Hash },
  { id: 'scenes', labelKey: 'modeScenes', icon: Clapperboard },
  { id: 'best', labelKey: 'modeBest', icon: Sparkles },
  { id: 'keyframes', labelKey: 'modeKeyframes', icon: KeyRound },
];

function buildSmoothCurvePath(pts: Array<{ x: number; y: number }>): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  let d = `M ${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
  }
  return d;
}

function buildHistogramAreaPath(values: number[], width: number, height: number): string {
  if (!values.length) return '';
  const step = width / Math.max(1, values.length - 1);
  const pts = values.map((v, i) => ({
    x: i * step,
    y: height - (Math.max(0, Math.min(100, v)) / 100) * (height - 4),
  }));
  const line = buildSmoothCurvePath(pts);
  return `${line} L ${width.toFixed(1)},${height.toFixed(1)} L 0,${height.toFixed(1)} Z`;
}

function formatAspectRatioLabel(width: number, height: number): string {
  if (!width || !height) return '';
  const ratio = width / height;
  const known: Array<[number, string]> = [
    [16 / 9, '16:9'],
    [9 / 16, '9:16'],
    [1, '1:1'],
    [4 / 3, '4:3'],
    [3 / 4, '3:4'],
    [4 / 5, '4:5'],
    [5 / 4, '5:4'],
    [21 / 9, '21:9'],
  ];
  for (const [val, label] of known) {
    if (Math.abs(ratio - val) < 0.04) return label;
  }
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(Math.round(width), Math.round(height));
  const rw = Math.round(width / d);
  const rh = Math.round(height / d);
  if (rw <= 32 && rh <= 32) return `${rw}:${rh}`;
  return `${ratio.toFixed(2)}:1`;
}

export function StudioView({
  t,
  locale,
  activeSubTab,
  videoMeta,
  activeVideoUrl,
  needsReconnect,
  hasSavedProjects,
  onGoToImport,
  onGoToLibrary,
  onReconnectFile,
  currentTime,
  playing,
  speed,
  muted,
  onTogglePlay,
  onToggleMuted,
  onSetSpeed,
  onSeek,
  onStepFrames,
  onCaptureCurrent,
  smartCapturing,
  onSmartBurstCapture,
  hdrActive,
  hdrMode,
  onSetHdrMode,
  playerVideoRef,
  onPlayerLoadedMetadata,
  onPlayerLoadedData,
  onPlayerSeeked,
  onPlayerPlay,
  onPlayerPause,
  onPlayerEnded,
  onPlayerError,
  activeEngineLabel,
  liveMetrics,
  liveHistogram,
  filmstrip,
  generatingFilmstrip,
  onGenerateFilmstrip,
  ranges,
  activeRangeId,
  onSelectRange,
  onAddRange,
  onToggleRange,
  onRemoveRange,
  onSetRangePoint,
  onUpdateRangeBounds,
  markers,
  onAddMarker,
  onRemoveMarker,
  extractionMode,
  onSetExtractionMode,
  extracting,
  onRunExtraction,
  onCancelExtraction,
  settings,
}: StudioViewProps) {
  const scrubStart = useRef<{ x: number; startTime: number } | null>(null);
  const reconnectInputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const monitorRef = useRef<HTMLDivElement | null>(null);

  // Touch / pointer gesture refs for pinch-to-zoom, pan, and horizontal frame-by-frame swipe
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{
    dist: number;
    startZoom: number;
    midX: number;
    midY: number;
    panX: number;
    panY: number;
  } | null>(null);
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const swipeStartRef = useRef<{
    x: number;
    y: number;
    startTime: number;
    active: boolean;
    lastFrames: number;
  } | null>(null);
  const suppressVideoClickRef = useRef(false);

  // Direct DOM refs for zero-reflow GPU-composited playback (no React re-renders, no layout thrash)
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const progressFillRef = useRef<HTMLDivElement | null>(null);
  const progressThumbRef = useRef<HTMLDivElement | null>(null);
  const filmstripTrackRef = useRef<HTMLDivElement | null>(null);
  const filmstripNeedleRef = useRef<HTMLDivElement | null>(null);
  const timecodeTextRef = useRef<HTMLSpanElement | null>(null);
  const chartPlayLineRef = useRef<SVGLineElement | null>(null);
  const chartPlayGlowRef = useRef<SVGCircleElement | null>(null);
  const chartPlayDotRef = useRef<SVGCircleElement | null>(null);

  const progressBarWidthRef = useRef(0);
  const filmstripWidthRef = useRef(0);
  const lastTimecodeRef = useRef('');
  const lastChartPaintMsRef = useRef(0);
  const lastLoadedSrcRef = useRef<string | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [nativeControls, setNativeControls] = useState(false);
  const [rangesOpen, setRangesOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [swipeReadout, setSwipeReadout] = useState<{ deltaFrames: number; timeSec: number } | null>(
    null
  );
  const [scrubTooltip, setScrubTooltip] = useState<{ pct: number; timeSec: number } | null>(null);
  const [isScrubbingBar, setIsScrubbingBar] = useState(false);
  const [draggingHandle, setDraggingHandle] = useState<{
    bound: 'start' | 'end';
    rangeId: string;
    timeSec: number;
    pct: number;
  } | null>(null);

  const [snap, setSnap] = useState(true);
  const [intervalValue, setIntervalValue] = useState(1.5);
  const [intervalUnit, setIntervalUnit] = useState<'sec' | 'frames'>('sec');
  const [fixedCount, setFixedCount] = useState(12);
  const [sceneSensitivity, setSceneSensitivity] = useState(55);
  const [bestSegments, setBestSegments] = useState(8);
  const [keyframeStepSec, setKeyframeStepSec] = useState(2);
  const [markerText, setMarkerText] = useState('');

  const safeDuration = videoMeta?.durationSec ?? 0;
  const safeDurPositive = Math.max(0.01, safeDuration);
  const safeFps = videoMeta?.fps ?? 30;
  const safeWidth = videoMeta?.width ?? 0;
  const safeHeight = videoMeta?.height ?? 0;

  // Apply playhead visuals via GPU-only transform (zero style.width / style.left reflows!)
  const paintPlayheadVisuals = useCallback(
    (tSec: number, immediateChart = true) => {
      const clamped = Math.max(0, Math.min(safeDurPositive, tSec));
      const ratio = Math.max(0, Math.min(1, clamped / safeDurPositive));

      if (progressFillRef.current) {
        progressFillRef.current.style.transform = `scaleX(${ratio.toFixed(5)})`;
      }
      if (progressThumbRef.current) {
        const barW = progressBarWidthRef.current || progressBarRef.current?.clientWidth || 0;
        if (barW > 0) progressBarWidthRef.current = barW;
        progressThumbRef.current.style.transform = `translate3d(${(ratio * barW).toFixed(2)}px, -50%, 0)`;
      }
      if (filmstripNeedleRef.current) {
        const stripW = filmstripWidthRef.current || filmstripTrackRef.current?.clientWidth || 0;
        if (stripW > 0) filmstripWidthRef.current = stripW;
        filmstripNeedleRef.current.style.transform = `translate3d(${(ratio * stripW).toFixed(2)}px, 0, 0)`;
      }
      if (timecodeTextRef.current) {
        const nextTc = formatTimecode(clamped, safeFps);
        if (nextTc !== lastTimecodeRef.current) {
          lastTimecodeRef.current = nextTc;
          timecodeTextRef.current.textContent = nextTc;
        }
      }

      // Throttle SVG chart attribute mutations during active playback to avoid mobile GPU repaints
      const now = performance.now();
      if (immediateChart || now - lastChartPaintMsRef.current >= 125) {
        lastChartPaintMsRef.current = now;
        const chartX = (24 + ratio * (280 - 24 - 8)).toFixed(2);
        if (chartPlayLineRef.current) {
          chartPlayLineRef.current.setAttribute('x1', chartX);
          chartPlayLineRef.current.setAttribute('x2', chartX);
        }
        if (chartPlayGlowRef.current) {
          chartPlayGlowRef.current.setAttribute('cx', chartX);
        }
        if (chartPlayDotRef.current) {
          chartPlayDotRef.current.setAttribute('cx', chartX);
        }
      }
    },
    [safeDurPositive, safeFps]
  );

  // Explicitly trigger vid.load() only when activeVideoUrl changes so Firefox Android & Chrome reliably attach the media stream
  useEffect(() => {
    const vid = playerVideoRef.current;
    if (!vid || !activeVideoUrl) {
      lastLoadedSrcRef.current = null;
      return;
    }
    if (lastLoadedSrcRef.current !== activeVideoUrl) {
      lastLoadedSrcRef.current = activeVideoUrl;
      try {
        vid.load();
      } catch {
        // Ignore
      }
    }
  }, [activeVideoUrl, playerVideoRef]);

  // Cache bar & filmstrip widths via ResizeObserver so playback never reads layout geometry
  useEffect(() => {
    const barEl = progressBarRef.current;
    const stripEl = filmstripTrackRef.current;
    if (!barEl && !stripEl) return;

    const syncWidths = () => {
      if (barEl && barEl.clientWidth > 0) progressBarWidthRef.current = barEl.clientWidth;
      if (stripEl && stripEl.clientWidth > 0) filmstripWidthRef.current = stripEl.clientWidth;
      const vid = playerVideoRef.current;
      const liveT = vid && Number.isFinite(vid.currentTime) ? vid.currentTime : currentTime;
      paintPlayheadVisuals(liveT, true);
    };

    syncWidths();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', syncWidths);
      return () => window.removeEventListener('resize', syncWidths);
    }

    const ro = new ResizeObserver(() => syncWidths());
    if (barEl) ro.observe(barEl);
    if (stripEl) ro.observe(stripEl);
    return () => ro.disconnect();
  }, [videoMeta, activeVideoUrl, currentTime, playerVideoRef, paintPlayheadVisuals]);

  // Sync DOM playhead on React currentTime changes (when paused, seeking, or loaded)
  useEffect(() => {
    if (!playing) {
      paintPlayheadVisuals(currentTime, true);
    }
  }, [currentTime, playing, paintPlayheadVisuals]);

  // Reset monitor zoom & pan only when switching videos (user controls zoom manually during play/pause)
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [activeVideoUrl]);

  const clampPan = useCallback(
    (nextX: number, nextY: number, nextZoom: number) => {
      if (nextZoom <= 1) return { x: 0, y: 0 };
      const el = monitorRef.current;
      const w = el?.clientWidth ?? 360;
      const h = el?.clientHeight ?? 202;
      const maxX = ((nextZoom - 1) * w) / 2;
      const maxY = ((nextZoom - 1) * h) / 2;
      return {
        x: Math.max(-maxX, Math.min(maxX, nextX)),
        y: Math.max(-maxY, Math.min(maxY, nextY)),
      };
    },
    []
  );

  const adjustZoom = useCallback(
    (delta: number) => {
      setZoom((prev) => {
        const next = Math.max(1, Math.min(4, Math.round((prev + delta) * 10) / 10));
        setPan((p) => clampPan(p.x, p.y, next));
        return next;
      });
    },
    [clampPan]
  );

  const resetZoom = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  // Frame-synced playback progress: uses requestVideoFrameCallback (zero wasted ticks!) with lightweight fallback
  useEffect(() => {
    if (!playing) return;
    const vid = playerVideoRef.current as VideoWithRvfc | null;
    if (!vid) return;

    let cancelled = false;
    let rvfcHandle = 0;

    if (typeof vid.requestVideoFrameCallback === 'function') {
      const onFrame = (_now: number, meta: { mediaTime: number }) => {
        if (cancelled) return;
        const tSec = Number.isFinite(meta?.mediaTime) ? meta.mediaTime : vid.currentTime;
        paintPlayheadVisuals(tSec, false);
        rvfcHandle = vid.requestVideoFrameCallback!(onFrame);
      };
      rvfcHandle = vid.requestVideoFrameCallback(onFrame);
      return () => {
        cancelled = true;
        if (rvfcHandle && typeof vid.cancelVideoFrameCallback === 'function') {
          try {
            vid.cancelVideoFrameCallback(rvfcHandle);
          } catch {
            // Ignore
          }
        }
      };
    }

    // Lightweight fallback (~15 Hz + timeupdate) for browsers without rVFC — never chokes mobile GPU
    const onTimeUpdate = () => {
      if (!cancelled) paintPlayheadVisuals(vid.currentTime, false);
    };
    vid.addEventListener('timeupdate', onTimeUpdate);
    const intervalId = window.setInterval(onTimeUpdate, 65);
    return () => {
      cancelled = true;
      vid.removeEventListener('timeupdate', onTimeUpdate);
      window.clearInterval(intervalId);
    };
  }, [playing, playerVideoRef, paintPlayheadVisuals]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const prevSubTabRef = useRef(activeSubTab);

  useEffect(() => {
    if (prevSubTabRef.current === activeSubTab) return;
    prevSubTabRef.current = activeSubTab;
    if (activeSubTab === 'ranges') {
      setRangesOpen(true);
    }
    const el = document.getElementById(`studio-section-${activeSubTab}`);
    if (el) {
      el.scrollIntoView({
        behavior: settings.reduceMotion ? 'auto' : 'smooth',
        block: 'nearest',
      });
    }
  }, [activeSubTab, settings.reduceMotion]);

  const enabledRanges = useMemo(() => {
    const active = ranges.filter((r) => r.enabled && r.endSec > r.startSec);
    if (active.length) return active;
    return [{ id: 'full', label: 'Full', startSec: 0, endSec: safeDuration, enabled: true }];
  }, [ranges, safeDuration]);

  const totalRangeDuration = useMemo(
    () => enabledRanges.reduce((acc, r) => acc + Math.max(0.05, r.endSec - r.startSec), 0),
    [enabledRanges]
  );

  const estimate = useMemo(() => {
    let count = 1;
    if (extractionMode === 'manual') {
      count = 1;
    } else if (extractionMode === 'interval') {
      const stepSec =
        intervalUnit === 'sec'
          ? Math.max(0.05, intervalValue)
          : Math.max(1, intervalValue) / Math.max(1, safeFps);
      count = Math.max(1, Math.min(200, Math.floor(totalRangeDuration / stepSec) + 1));
    } else if (extractionMode === 'fixedCount') {
      count = Math.max(1, Math.min(200, fixedCount * enabledRanges.length));
    } else if (extractionMode === 'scenes') {
      const sensFactor = 0.25 + (sceneSensitivity / 100) * 1.1;
      count = Math.max(2, Math.min(80, Math.round((totalRangeDuration / 3.5) * sensFactor)));
    } else if (extractionMode === 'best') {
      count = Math.max(1, Math.min(100, bestSegments * enabledRanges.length));
    } else if (extractionMode === 'keyframes') {
      count = Math.max(
        1,
        Math.min(120, Math.floor(totalRangeDuration / Math.max(0.4, keyframeStepSec)) + 1)
      );
    }
    const perFrameBytes = Math.round(safeWidth * safeHeight * 0.22);
    const estSec = Math.max(1, Math.round(count * 0.18));
    return {
      count,
      bytes: count * perFrameBytes,
      timeLabel: count <= 1 ? '< 1 s' : `≈ ${estSec} s`,
    };
  }, [
    extractionMode,
    intervalValue,
    intervalUnit,
    fixedCount,
    sceneSensitivity,
    bestSegments,
    keyframeStepSec,
    totalRangeDuration,
    enabledRanges.length,
    safeFps,
    safeWidth,
    safeHeight,
  ]);

  const scoreValue = liveMetrics?.score ?? 0;
  const sharpnessLabel =
    scoreValue >= 68
      ? t('sharpnessSharp')
      : scoreValue >= 42
        ? t('sharpnessMedium')
        : t('sharpnessSoft');

  const bestFilmstripSample = useMemo(() => {
    if (!filmstrip.length) return null;
    return filmstrip.reduce((best, item) => (item.score > best.score ? item : best), filmstrip[0]);
  }, [filmstrip]);

  const analysisStats = useMemo(() => {
    if (!filmstrip.length) {
      return { avg: scoreValue, max: scoreValue, maxIdx: 0 };
    }
    let sum = 0;
    let max = -1;
    let maxIdx = 0;
    filmstrip.forEach((s, i) => {
      sum += s.score;
      if (s.score > max) {
        max = s.score;
        maxIdx = i;
      }
    });
    return {
      avg: Math.round(sum / filmstrip.length),
      max,
      maxIdx,
    };
  }, [filmstrip, scoreValue]);

  const applySnap = useCallback(
    (rawTime: number, includeRangeBounds = true) => {
      let target = Math.max(0, Math.min(safeDuration, rawTime));
      if (snap && safeDuration > 0) {
        const snapThreshold = Math.max(0.14, safeDuration * 0.012);
        for (const m of markers) {
          if (Math.abs(m.timeSec - target) < snapThreshold) {
            return m.timeSec;
          }
        }
        if (includeRangeBounds) {
          for (const r of ranges) {
            if (Math.abs(r.startSec - target) < snapThreshold) return r.startSec;
            if (Math.abs(r.endSec - target) < snapThreshold) return r.endSec;
          }
        }
      }
      return target;
    },
    [snap, safeDuration, markers, ranges]
  );

  const clientXToTime = useCallback(
    (el: HTMLElement | null, clientX: number): { pct: number; timeSec: number } => {
      if (!el) return { pct: 0, timeSec: 0 };
      const rect = el.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      return {
        pct: ratio * 100,
        timeSec: ratio * safeDuration,
      };
    },
    [safeDuration]
  );

  if (!videoMeta) {
    return (
      <div className="mx-auto w-full max-w-[1400px] px-3 pb-24 pt-6 sm:px-6 lg:pb-12">
        <div className="mx-auto flex max-w-lg flex-col items-center justify-center rounded-3xl border border-border bg-card px-6 py-14 text-center shadow-xs">
          <div className="grid h-14 w-14 place-items-center rounded-2xl bg-primary/10 text-primary">
            <Clapperboard className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-base font-semibold tracking-tight text-foreground sm:text-lg">
            {t('studioEmptyTitle')}
          </h2>
          <p className="mt-2 max-w-sm text-xs leading-relaxed text-muted-foreground sm:text-sm">
            {t('studioEmptyDesc')}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            <Button variant="primary" size="md" className="rounded-full" onClick={onGoToImport}>
              <FolderOpen className="h-4 w-4" />
              <span>{t('importVideoCta')}</span>
            </Button>
            {hasSavedProjects && (
              <Button variant="outline" size="md" className="rounded-full" onClick={onGoToLibrary}>
                <span>{t('openLibraryCta')}</span>
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const aspectLabel = formatAspectRatioLabel(videoMeta.width, videoMeta.height);
  const selectedRange =
    ranges.find((r) => r.id === activeRangeId) ?? ranges.find((r) => r.enabled) ?? null;
  const selStartPct = selectedRange
    ? Math.min(100, Math.max(0, (selectedRange.startSec / safeDurPositive) * 100))
    : 0;
  const selEndPct = selectedRange
    ? Math.min(100, Math.max(selStartPct, (selectedRange.endSec / safeDurPositive) * 100))
    : 100;
  const isBusy = Boolean(extracting || generatingFilmstrip || smartCapturing);
  const livePlayheadSec =
    playing && playerVideoRef.current && Number.isFinite(playerVideoRef.current.currentTime)
      ? playerVideoRef.current.currentTime
      : currentTime;
  const initialPlayheadPct = Math.min(
    100,
    Math.max(0, (livePlayheadSec / safeDurPositive) * 100)
  );

  const handleBarPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isBusy) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsScrubbingBar(true);
    const { timeSec } = clientXToTime(progressBarRef.current, e.clientX);
    const snapped = applySnap(timeSec, true);
    const pct = (snapped / safeDurPositive) * 100;
    setScrubTooltip({ pct, timeSec: snapped });
    paintPlayheadVisuals(snapped);
    onSeek(snapped);
  };

  const handleBarPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const { timeSec } = clientXToTime(progressBarRef.current, e.clientX);
    if (isScrubbingBar) {
      const snapped = applySnap(timeSec, true);
      const pct = (snapped / safeDurPositive) * 100;
      setScrubTooltip({ pct, timeSec: snapped });
      paintPlayheadVisuals(snapped);
      onSeek(snapped);
    } else {
      const pct = (timeSec / safeDurPositive) * 100;
      setScrubTooltip({ pct, timeSec });
    }
  };

  const handleBarPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isScrubbingBar) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      setIsScrubbingBar(false);
    }
  };

  const handleTrimPointerDown = (
    bound: 'start' | 'end',
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (!selectedRange || isBusy) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const initTime = bound === 'start' ? selectedRange.startSec : selectedRange.endSec;
    setDraggingHandle({
      bound,
      rangeId: selectedRange.id,
      timeSec: initTime,
      pct: (initTime / safeDurPositive) * 100,
    });
  };

  const handleTrimPointerMove = (
    bound: 'start' | 'end',
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (!draggingHandle || draggingHandle.bound !== bound || !selectedRange) return;
    e.stopPropagation();
    const { timeSec } = clientXToTime(filmstripTrackRef.current, e.clientX);
    const snapped = applySnap(timeSec, false);
    const minGap = Math.min(0.15, safeDuration * 0.05);

    if (bound === 'start') {
      const nextStart = Math.max(0, Math.min(selectedRange.endSec - minGap, snapped));
      setDraggingHandle({
        bound,
        rangeId: selectedRange.id,
        timeSec: nextStart,
        pct: (nextStart / safeDurPositive) * 100,
      });
      onUpdateRangeBounds(selectedRange.id, nextStart, selectedRange.endSec, false);
      paintPlayheadVisuals(nextStart);
      onSeek(nextStart);
    } else {
      const nextEnd = Math.min(safeDuration, Math.max(selectedRange.startSec + minGap, snapped));
      setDraggingHandle({
        bound,
        rangeId: selectedRange.id,
        timeSec: nextEnd,
        pct: (nextEnd / safeDurPositive) * 100,
      });
      onUpdateRangeBounds(selectedRange.id, selectedRange.startSec, nextEnd, false);
      paintPlayheadVisuals(nextEnd);
      onSeek(nextEnd);
    }
  };

  const handleTrimPointerUp = (
    bound: 'start' | 'end',
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (!draggingHandle || draggingHandle.bound !== bound || !selectedRange) return;
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    onUpdateRangeBounds(selectedRange.id, selectedRange.startSec, selectedRange.endSec, true);
    setDraggingHandle(null);
  };

  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-4 px-3 pb-24 pt-3 sm:px-6 lg:pb-12">
      {needsReconnect && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-amber-500/40 bg-amber-500/10 px-5 py-3.5">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <p className="text-sm font-semibold text-foreground">{t('reconnectBannerTitle')}</p>
              <p className="text-xs text-muted-foreground">{t('reconnectBannerText')}</p>
            </div>
          </div>
          <input
            ref={reconnectInputRef}
            type="file"
            accept="video/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onReconnectFile(f);
            }}
          />
          <Button
            size="sm"
            variant="primary"
            className="rounded-full"
            onClick={() => reconnectInputRef.current?.click()}
          >
            <FolderOpen className="h-4 w-4" />
            {t('reconnectButton')}
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(290px,0.85fr)] lg:gap-6">
        {/* LEFT COLUMN: Floating Generously Rounded Studio Modules + Blockless Pro Scrubber */}
        <section className="min-w-0 w-full space-y-4">
          {/* 1. Floating Rounded Video Monitor (with Pinch-to-Zoom, Pan & Swipe Frame Scrub) */}
          <div
            ref={monitorRef}
            onPointerDown={(e) => {
              if (!activeVideoUrl || nativeControls || isBusy) return;
              // Ignore clicks on overlay zoom buttons
              if ((e.target as HTMLElement).closest('button')) return;
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Ignore
              }
              pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

              if (pointersRef.current.size === 2) {
                const pts = Array.from(pointersRef.current.values());
                const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
                pinchStartRef.current = {
                  dist: Math.max(10, dist),
                  startZoom: zoom,
                  midX: (pts[0].x + pts[1].x) / 2,
                  midY: (pts[0].y + pts[1].y) / 2,
                  panX: pan.x,
                  panY: pan.y,
                };
                panStartRef.current = null;
                swipeStartRef.current = null;
                setSwipeReadout(null);
                suppressVideoClickRef.current = true;
              } else if (pointersRef.current.size === 1) {
                if (zoom > 1) {
                  panStartRef.current = {
                    x: e.clientX,
                    y: e.clientY,
                    panX: pan.x,
                    panY: pan.y,
                  };
                  swipeStartRef.current = null;
                } else {
                  const liveT = playerVideoRef.current?.currentTime ?? currentTime;
                  swipeStartRef.current = {
                    x: e.clientX,
                    y: e.clientY,
                    startTime: liveT,
                    active: false,
                    lastFrames: 0,
                  };
                  panStartRef.current = null;
                }
              }
            }}
            onPointerMove={(e) => {
              if (!pointersRef.current.has(e.pointerId)) return;
              pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

              // Two-finger pinch-to-zoom & pan
              if (pointersRef.current.size === 2 && pinchStartRef.current) {
                const pts = Array.from(pointersRef.current.values());
                const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
                const midX = (pts[0].x + pts[1].x) / 2;
                const midY = (pts[0].y + pts[1].y) / 2;
                const nextZoom = Math.max(
                  1,
                  Math.min(4, pinchStartRef.current.startZoom * (dist / pinchStartRef.current.dist))
                );
                const nextPan = clampPan(
                  pinchStartRef.current.panX + (midX - pinchStartRef.current.midX),
                  pinchStartRef.current.panY + (midY - pinchStartRef.current.midY),
                  nextZoom
                );
                setZoom(nextZoom);
                setPan(nextPan);
                suppressVideoClickRef.current = true;
                return;
              }

              // Single-finger pan while zoomed in
              if (pointersRef.current.size === 1 && zoom > 1 && panStartRef.current) {
                const dx = e.clientX - panStartRef.current.x;
                const dy = e.clientY - panStartRef.current.y;
                if (Math.hypot(dx, dy) > 4) {
                  suppressVideoClickRef.current = true;
                }
                setPan(clampPan(panStartRef.current.panX + dx, panStartRef.current.panY + dy, zoom));
                return;
              }

              // Single-finger horizontal swipe for frame-by-frame scrubbing (when zoom === 1)
              if (pointersRef.current.size === 1 && zoom === 1 && swipeStartRef.current) {
                const dx = e.clientX - swipeStartRef.current.x;
                const dy = e.clientY - swipeStartRef.current.y;
                if (!swipeStartRef.current.active) {
                  if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                    swipeStartRef.current.active = true;
                    suppressVideoClickRef.current = true;
                    if (playing) onTogglePlay();
                  } else {
                    return;
                  }
                }
                const deltaFrames = Math.round(dx / 12);
                if (deltaFrames !== swipeStartRef.current.lastFrames) {
                  swipeStartRef.current.lastFrames = deltaFrames;
                  const nextSec = Math.max(
                    0,
                    Math.min(
                      safeDuration,
                      swipeStartRef.current.startTime + deltaFrames / Math.max(1, safeFps)
                    )
                  );
                  paintPlayheadVisuals(nextSec);
                  onSeek(nextSec);
                  setSwipeReadout({ deltaFrames, timeSec: nextSec });
                }
              }
            }}
            onPointerUp={(e) => {
              pointersRef.current.delete(e.pointerId);
              try {
                e.currentTarget.releasePointerCapture(e.pointerId);
              } catch {
                // Ignore
              }
              if (pointersRef.current.size < 2) {
                pinchStartRef.current = null;
              }
              if (pointersRef.current.size === 0) {
                panStartRef.current = null;
                swipeStartRef.current = null;
                setSwipeReadout(null);
              }
            }}
            onPointerCancel={(e) => {
              pointersRef.current.delete(e.pointerId);
              pinchStartRef.current = null;
              panStartRef.current = null;
              swipeStartRef.current = null;
              setSwipeReadout(null);
            }}
            className={`relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-3xl border border-border bg-neutral-950 shadow-sm select-none ${
              !nativeControls ? 'touch-none' : ''
            }`}
          >
            {activeVideoUrl ? (
              <video
                ref={playerVideoRef}
                src={activeVideoUrl}
                playsInline
                controls={nativeControls}
                muted={muted}
                preload="auto"
                onClick={() => {
                  if (suppressVideoClickRef.current) {
                    suppressVideoClickRef.current = false;
                    return;
                  }
                  if (!isBusy && !nativeControls) onTogglePlay();
                }}
                onLoadedMetadata={onPlayerLoadedMetadata}
                onLoadedData={onPlayerLoadedData}
                onSeeked={onPlayerSeeked}
                onPlay={onPlayerPlay}
                onPause={onPlayerPause}
                onEnded={onPlayerEnded}
                onError={onPlayerError}
                style={{
                  transform:
                    zoom > 1
                      ? `translate3d(${pan.x.toFixed(1)}px, ${pan.y.toFixed(1)}px, 0) scale(${zoom.toFixed(3)})`
                      : undefined,
                  filter: hdrActive
                    ? 'contrast(1.16) saturate(1.22) brightness(0.96)'
                    : undefined,
                }}
                className={`block h-full w-full max-h-full max-w-full object-contain will-change-transform ${
                  zoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                }`}
              />
            ) : (
              <div className="flex flex-col items-center justify-center gap-3 px-6 text-center text-neutral-300">
                <div className="grid h-12 w-12 place-items-center rounded-2xl bg-white/10">
                  <FolderOpen className="h-6 w-6 opacity-80" />
                </div>
                <p className="max-w-xs text-xs leading-relaxed text-neutral-400">
                  {t('reconnectBannerText')}
                </p>
                <Button
                  size="sm"
                  variant="secondary"
                  className="rounded-full"
                  onClick={() => reconnectInputRef.current?.click()}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  {t('reconnectButton')}
                </Button>
              </div>
            )}

            {/* Subtle HDR -> SDR active indicator */}
            {activeVideoUrl && hdrActive && !nativeControls && (
              <div className="pointer-events-none absolute left-3 top-3 z-20 rounded-md bg-black/60 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-tight text-amber-300 backdrop-blur-xs">
                HDR → SDR
              </div>
            )}

            {/* Compact Zoom Controls (always accessible during both playback & pause) */}
            {activeVideoUrl && !nativeControls && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute right-3 top-3 z-20 flex items-center gap-1 rounded-full bg-black/55 p-1 text-white backdrop-blur-xs"
              >
                {zoom > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        adjustZoom(-0.5);
                      }}
                      aria-label={t('zoomOut')}
                      title={t('zoomOut')}
                      className="grid h-8 w-8 place-items-center rounded-full transition-colors hover:bg-white/15 active:bg-white/25 cursor-pointer"
                    >
                      <ZoomOut className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        resetZoom();
                      }}
                      aria-label={t('zoomReset')}
                      title={t('zoomReset')}
                      className="h-8 min-w-[40px] rounded-full px-2 font-mono text-xs font-semibold tabular-nums transition-colors hover:bg-white/15 active:bg-white/25 cursor-pointer"
                    >
                      {zoom.toFixed(1)}×
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    adjustZoom(0.5);
                  }}
                  disabled={zoom >= 4}
                  aria-label={t('zoomIn')}
                  title={t('zoomIn')}
                  className="grid h-8 w-8 place-items-center rounded-full transition-colors hover:bg-white/15 active:bg-white/25 disabled:opacity-40 cursor-pointer"
                >
                  <ZoomIn className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Live Horizontal Swipe Scrubbing Floating Readout */}
            {swipeReadout && (
              <div
                aria-live="polite"
                className="pointer-events-none absolute bottom-4 left-1/2 z-20 -translate-x-1/2 rounded-full bg-black/75 px-3.5 py-1.5 font-mono text-xs font-semibold tabular-nums text-white shadow-lg backdrop-blur-xs"
              >
                {swipeReadout.deltaFrames >= 0 ? `+${swipeReadout.deltaFrames}` : swipeReadout.deltaFrames}{' '}
                {t('swipeScrubFrames')} · {formatTimecode(swipeReadout.timeSec, safeFps)}
              </div>
            )}
          </div>

          {/* 2. Blockless Pro Progress Bar + Directly Draggable Filmstrip Range Selector (ZERO Box / ZERO Background) */}
          <div className="space-y-3 px-0.5">
            {/* 2A. Sleek Blockless Progress Scrubber */}
            <div
              ref={progressBarRef}
              role="slider"
              tabIndex={0}
              aria-label={t('timeline')}
              aria-valuemin={0}
              aria-valuemax={Math.round(safeDuration * 100) / 100}
              aria-valuenow={Math.round(currentTime * 100) / 100}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  onStepFrames(e.shiftKey ? -10 : -1);
                } else if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  onStepFrames(e.shiftKey ? 10 : 1);
                }
              }}
              onPointerDown={handleBarPointerDown}
              onPointerMove={handleBarPointerMove}
              onPointerUp={handleBarPointerUp}
              onPointerLeave={() => {
                if (!isScrubbingBar) setScrubTooltip(null);
              }}
              className="group relative flex h-9 w-full cursor-pointer items-center touch-none select-none"
            >
              {/* Floating Live Timecode Tooltip on Hover or Drag */}
              {scrubTooltip && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-7 z-30 -translate-x-1/2 rounded-full bg-foreground px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-background shadow-md"
                  style={{
                    left: `${Math.min(94, Math.max(6, scrubTooltip.pct))}%`,
                  }}
                >
                  {formatTimecode(scrubTooltip.timeSec, videoMeta.fps)}
                </div>
              )}

              {/* Rounded Base Rail */}
              <div className="relative h-1.5 w-full rounded-full bg-foreground/12 transition-[height] duration-150 group-hover:h-2 dark:bg-foreground/18">
                {/* Enabled Ranges Subtle Segment Highlights */}
                {ranges
                  .filter((r) => r.enabled)
                  .map((r) => {
                    const left = (r.startSec / safeDurPositive) * 100;
                    const width = ((r.endSec - r.startSec) / safeDurPositive) * 100;
                    const isSelectedRange = r.id === activeRangeId;
                    return (
                      <div
                        key={r.id}
                        className={`pointer-events-none absolute inset-y-0 rounded-full ${
                          isSelectedRange ? 'bg-primary/35' : 'bg-primary/18'
                        }`}
                        style={{ left: `${left}%`, width: `${Math.max(0.8, width)}%` }}
                      />
                    );
                  })}

                {/* Played Progress Fill (GPU-composited scaleX via ref — zero layout reflow) */}
                <div
                  ref={progressFillRef}
                  className="pointer-events-none absolute inset-0 origin-left rounded-full bg-primary will-change-transform"
                  style={{ transform: `scaleX(${(initialPlayheadPct / 100).toFixed(5)})` }}
                />

                {/* Marker Notches */}
                {markers.map((m) => {
                  const left = (m.timeSec / safeDurPositive) * 100;
                  return (
                    <div
                      key={m.id}
                      className="pointer-events-none absolute -top-1 h-3.5 w-1 -translate-x-1/2 rounded-full bg-foreground/75"
                      style={{ left: `${left}%` }}
                    />
                  );
                })}
              </div>

              {/* Circular Interactive Scrubber Thumb (GPU translate3d positioning on outer wrapper) */}
              <div
                ref={progressThumbRef}
                aria-hidden="true"
                className="pointer-events-none absolute left-0 top-1/2 z-10 -ml-2 h-4 w-4 will-change-transform"
                style={{
                  transform: `translate3d(${(((initialPlayheadPct / 100) * (progressBarWidthRef.current || 0))).toFixed(2)}px, -50%, 0)`,
                }}
              >
                <span
                  className={`block h-full w-full rounded-full border-2 border-background bg-primary shadow-md transition-transform duration-150 ${
                    isScrubbingBar ? 'scale-125' : 'scale-95 group-hover:scale-110'
                  }`}
                />
              </div>
            </div>

            {/* 2B. Clean Rounded Filmstrip with Directly Draggable Start (In) & End (Out) Trim Handles */}
            <div className="relative pt-1 select-none">
              {/* Floating Trim Readout Bubble While Dragging Either Handle */}
              {draggingHandle && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-6 z-30 -translate-x-1/2 rounded-full bg-primary px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-primary-foreground shadow-md"
                  style={{
                    left: `${Math.min(93, Math.max(7, draggingHandle.pct))}%`,
                  }}
                >
                  {draggingHandle.bound === 'start' ? 'In' : 'Out'} ·{' '}
                  {formatTimecode(draggingHandle.timeSec, videoMeta.fps)}
                </div>
              )}

              <div
                ref={filmstripTrackRef}
                onClick={(e) => {
                  if (draggingHandle || isBusy) return;
                  const { timeSec } = clientXToTime(filmstripTrackRef.current, e.clientX);
                  const snapped = applySnap(timeSec, true);
                  paintPlayheadVisuals(snapped);
                  onSeek(snapped);
                }}
                className="relative h-12 w-full cursor-pointer overflow-hidden rounded-2xl bg-neutral-900 shadow-xs ring-1 ring-border/80 sm:h-14"
              >
                {/* Filmstrip Frames or Subtle Loading Shimmer */}
                {filmstrip.length > 0 ? (
                  <div className="flex h-full w-full flex-nowrap divide-x divide-black/35">
                    {filmstrip.map((sample, i) => (
                      <div
                        key={i}
                        title={`${formatTimecode(sample.timeSec, videoMeta.fps)} · ${sample.score}/100`}
                        className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-neutral-900"
                      >
                        <img
                          src={sample.dataUrl}
                          alt=""
                          draggable={false}
                          className="block h-full w-full flex-1 object-cover"
                        />
                        <span
                          className={`block h-[2.5px] w-full shrink-0 ${
                            sample.score >= 68
                              ? 'bg-emerald-500'
                              : sample.score >= 42
                                ? 'bg-amber-500'
                                : 'bg-destructive'
                          }`}
                        />
                      </div>
                    ))}
                  </div>
                ) : generatingFilmstrip ? (
                  <div
                    role="progressbar"
                    aria-label={t('filmstripProgressLabel')}
                    aria-valuemin={0}
                    aria-valuemax={Math.max(1, generatingFilmstrip.total)}
                    aria-valuenow={generatingFilmstrip.current}
                    className="flex h-full w-full flex-col justify-center gap-1.5 px-3.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-neutral-200">
                      <span className="truncate">{t('filmstripProgressLabel')}</span>
                      <span className="shrink-0 font-mono tabular-nums text-neutral-300">
                        {generatingFilmstrip.current}/{generatingFilmstrip.total} ·{' '}
                        {Math.round(
                          (generatingFilmstrip.current / Math.max(1, generatingFilmstrip.total)) *
                            100
                        )}
                        %
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                      <div
                        className="h-full rounded-full bg-primary transition-[width] duration-150 ease-out"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round(
                              (generatingFilmstrip.current /
                                Math.max(1, generatingFilmstrip.total)) *
                                100
                            )
                          )}%`,
                        }}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="flex h-full w-full items-center justify-between gap-1 px-2">
                    {Array.from({ length: 10 }, (_, idx) => (
                      <div
                        key={idx}
                        className="h-8 flex-1 rounded-lg bg-white/8 sm:h-10"
                      />
                    ))}
                  </div>
                )}

                {/* Dimmed Exterior Regions Outside Active Range */}
                {selectedRange && selStartPct > 0.15 && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 left-0 z-[5] bg-black/60"
                    style={{ width: `${selStartPct}%` }}
                  />
                )}
                {selectedRange && selEndPct < 99.85 && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 right-0 z-[5] bg-black/60"
                    style={{ width: `${Math.max(0, 100 - selEndPct)}%` }}
                  />
                )}

                {/* Active Range Highlight Window (Top/Bottom Accent Rails) */}
                {selectedRange && (
                  <div
                    aria-hidden="true"
                    className={`pointer-events-none absolute inset-y-0 z-[6] rounded-xl border-y-2 ${
                      selectedRange.enabled
                        ? 'border-primary bg-primary/10'
                        : 'border-white/55 bg-white/5'
                    }`}
                    style={{
                      left: `${selStartPct}%`,
                      width: `${Math.max(1, selEndPct - selStartPct)}%`,
                    }}
                  />
                )}

                {/* Live Playhead Needle Across Filmstrip (GPU translate3d) */}
                <div
                  ref={filmstripNeedleRef}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0.5 left-0 z-10 -ml-[1px] w-0.5 rounded-full bg-white shadow-[0_0_8px_rgba(0,0,0,0.95)] will-change-transform"
                  style={{
                    transform: `translate3d(${(((initialPlayheadPct / 100) * (filmstripWidthRef.current || 0))).toFixed(2)}px, 0, 0)`,
                  }}
                />
              </div>

              {/* Directly Draggable Start (In) & End (Out) Trim Handles Positioned Outside Overflow Clip */}
              {selectedRange && (
                <>
                  {/* Left (Start / In) Draggable Handle */}
                  <div
                    role="slider"
                    tabIndex={0}
                    aria-label={t('setInPoint')}
                    aria-valuemin={0}
                    aria-valuemax={Math.round(selectedRange.endSec * 100) / 100}
                    aria-valuenow={Math.round(selectedRange.startSec * 100) / 100}
                    onPointerDown={(e) => handleTrimPointerDown('start', e)}
                    onPointerMove={(e) => handleTrimPointerMove('start', e)}
                    onPointerUp={(e) => handleTrimPointerUp('start', e)}
                    onKeyDown={(e) => {
                      const step = e.shiftKey ? 1 : 1 / Math.max(1, safeFps);
                      if (e.key === 'ArrowLeft') {
                        e.preventDefault();
                        const next = Math.max(0, selectedRange.startSec - step);
                        onUpdateRangeBounds(selectedRange.id, next, selectedRange.endSec, true);
                        onSeek(next);
                      } else if (e.key === 'ArrowRight') {
                        e.preventDefault();
                        const next = Math.min(selectedRange.endSec - 0.1, selectedRange.startSec + step);
                        onUpdateRangeBounds(selectedRange.id, next, selectedRange.endSec, true);
                        onSeek(next);
                      }
                    }}
                    className="group/handle absolute bottom-0 top-1 z-20 flex w-9 -translate-x-1/2 cursor-ew-resize items-center justify-center touch-none"
                    style={{ left: `${selStartPct}%` }}
                  >
                    <span
                      className={`flex h-full w-3.5 items-center justify-center rounded-full shadow-md ring-2 ring-background transition-transform ${
                        selectedRange.enabled ? 'bg-primary' : 'bg-neutral-400'
                      } ${
                        draggingHandle?.bound === 'start'
                          ? 'scale-110'
                          : 'group-hover/handle:scale-105'
                      }`}
                    >
                      <span className="h-4 w-[2px] rounded-full bg-primary-foreground/95" />
                    </span>
                  </div>

                  {/* Right (End / Out) Draggable Handle */}
                  <div
                    role="slider"
                    tabIndex={0}
                    aria-label={t('setOutPoint')}
                    aria-valuemin={Math.round(selectedRange.startSec * 100) / 100}
                    aria-valuemax={Math.round(safeDuration * 100) / 100}
                    aria-valuenow={Math.round(selectedRange.endSec * 100) / 100}
                    onPointerDown={(e) => handleTrimPointerDown('end', e)}
                    onPointerMove={(e) => handleTrimPointerMove('end', e)}
                    onPointerUp={(e) => handleTrimPointerUp('end', e)}
                    onKeyDown={(e) => {
                      const step = e.shiftKey ? 1 : 1 / Math.max(1, safeFps);
                      if (e.key === 'ArrowLeft') {
                        e.preventDefault();
                        const next = Math.max(selectedRange.startSec + 0.1, selectedRange.endSec - step);
                        onUpdateRangeBounds(selectedRange.id, selectedRange.startSec, next, true);
                        onSeek(next);
                      } else if (e.key === 'ArrowRight') {
                        e.preventDefault();
                        const next = Math.min(safeDuration, selectedRange.endSec + step);
                        onUpdateRangeBounds(selectedRange.id, selectedRange.startSec, next, true);
                        onSeek(next);
                      }
                    }}
                    className="group/handle absolute bottom-0 top-1 z-20 flex w-9 -translate-x-1/2 cursor-ew-resize items-center justify-center touch-none"
                    style={{ left: `${selEndPct}%` }}
                  >
                    <span
                      className={`flex h-full w-3.5 items-center justify-center rounded-full shadow-md ring-2 ring-background transition-transform ${
                        selectedRange.enabled ? 'bg-primary' : 'bg-neutral-400'
                      } ${
                        draggingHandle?.bound === 'end'
                          ? 'scale-110'
                          : 'group-hover/handle:scale-105'
                      }`}
                    >
                      <span className="h-4 w-[2px] rounded-full bg-primary-foreground/95" />
                    </span>
                  </div>
                </>
              )}
            </div>

            {/* Quiet Unboxed Range Timecode Summary + Optional On-Demand Filmstrip Trigger */}
            {selectedRange && (
              <div className="flex items-center justify-between gap-2 px-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                <span>
                  {formatTimecode(selectedRange.startSec, videoMeta.fps)} —{' '}
                  {formatTimecode(selectedRange.endSec, videoMeta.fps)}
                </span>
                <div className="flex items-center gap-2.5">
                  {filmstrip.length === 0 && activeVideoUrl && !needsReconnect && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={onGenerateFilmstrip}
                      className="font-sans text-[11px] font-medium text-primary hover:underline disabled:opacity-45 cursor-pointer"
                    >
                      {generatingFilmstrip
                        ? `${t('generatingFilmstrip')} ${generatingFilmstrip.current}/${generatingFilmstrip.total}`
                        : t('generateFilmstrip')}
                    </button>
                  )}
                  <span>{Math.max(0, selectedRange.endSec - selectedRange.startSec).toFixed(1)} s</span>
                </div>
              </div>
            )}
          </div>

          {/* 3. Floating Rounded Transport Console */}
          <div className="flex flex-col items-center gap-3 rounded-3xl border border-border bg-card px-4 py-4 shadow-xs">
            {/* Row 1: Tabular Timecode (60fps DOM-updated during playback) */}
            <div className="flex items-baseline justify-center gap-1.5">
              <span
                ref={timecodeTextRef}
                className="font-mono text-base font-semibold tabular-nums tracking-tight sm:text-lg"
              >
                {formatTimecode(currentTime, videoMeta.fps)}
              </span>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                / {formatTimecode(videoMeta.durationSec, videoMeta.fps)}
              </span>
            </div>

            {/* Row 2: 7 Symmetrical Rounded Transport Controls */}
            <div className="flex items-center justify-center gap-1 sm:gap-1.5">
              <Button
                variant="ghost"
                size="icon"
                disabled={isBusy}
                className="h-9 w-9 rounded-full"
                aria-label={t('prevKey')}
                title={t('prevKey')}
                onClick={() => onSeek(Math.max(0, livePlayheadSec - 2))}
              >
                <SkipBack className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                disabled={isBusy}
                className="h-9 w-9 rounded-full"
                aria-label={t('prev10')}
                title={t('prev10')}
                onClick={() => onStepFrames(-10)}
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                disabled={isBusy}
                className="h-9 w-9 rounded-full"
                aria-label={t('prevFrame')}
                title={t('prevFrame')}
                onClick={() => onStepFrames(-1)}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <button
                type="button"
                disabled={isBusy}
                aria-label={playing ? t('pause') : t('play')}
                title={playing ? t('pause') : t('play')}
                onClick={onTogglePlay}
                className="mx-1 grid h-11 w-11 shrink-0 place-items-center rounded-full bg-foreground text-background shadow-xs transition-transform hover:opacity-90 active:scale-[0.96] disabled:opacity-45 cursor-pointer"
              >
                {playing ? (
                  <Pause className="h-4 w-4 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-4 w-4 fill-current" />
                )}
              </button>
              <Button
                variant="ghost"
                size="icon"
                disabled={isBusy}
                className="h-9 w-9 rounded-full"
                aria-label={t('nextFrame')}
                title={t('nextFrame')}
                onClick={() => onStepFrames(1)}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                disabled={isBusy}
                className="h-9 w-9 rounded-full"
                aria-label={t('next10')}
                title={t('next10')}
                onClick={() => onStepFrames(10)}
              >
                <RotateCw className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                disabled={isBusy}
                className="h-9 w-9 rounded-full"
                aria-label={t('nextKey')}
                title={t('nextKey')}
                onClick={() => onSeek(Math.min(videoMeta.durationSec, livePlayheadSec + 2))}
              >
                <SkipForward className="h-4 w-4" />
              </Button>
            </div>

            {/* Row 3: Rounded Options Dropdown — Centered Rounded Capture CTA — Rounded Speed Selector */}
            <div className="grid w-full max-w-[340px] grid-cols-[1fr_auto_1fr] items-center gap-3 pt-0.5">
              <div ref={menuRef} className="relative flex justify-end">
                <Button
                  variant={menuOpen ? 'secondary' : 'outline'}
                  size="sm"
                  className={`h-9 w-[68px] justify-center gap-1 rounded-full px-0 text-xs ${
                    menuOpen ? 'border-primary/40 text-foreground' : 'text-muted-foreground'
                  }`}
                  aria-expanded={menuOpen}
                  aria-haspopup="menu"
                  aria-label="Options vidéo et son"
                  title="Options vidéo et son"
                  onClick={() => setMenuOpen((o) => !o)}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                </Button>

                {menuOpen && (
                  <div
                    role="menu"
                    className="absolute left-0 top-full z-30 mt-2 w-64 rounded-2xl border border-border bg-popover p-3 text-left shadow-lg sm:w-72"
                  >
                    {/* Audio toggle */}
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={!muted}
                      onClick={onToggleMuted}
                      className="flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-2 text-xs transition-colors hover:bg-muted cursor-pointer"
                    >
                      <span className="flex items-center gap-2 font-medium text-foreground">
                        {muted ? (
                          <VolumeX className="h-4 w-4 text-muted-foreground" />
                        ) : (
                          <Volume2 className="h-4 w-4 text-primary" />
                        )}
                        <span>Son</span>
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="text-[11px] text-muted-foreground">
                          {muted ? 'Désactivé' : 'Activé'}
                        </span>
                        <span
                          aria-hidden="true"
                          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                            muted ? 'bg-muted-foreground/30' : 'bg-primary'
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
                              muted ? 'translate-x-1' : 'translate-x-4.5'
                            }`}
                          />
                        </span>
                      </span>
                    </button>

                    {/* Native browser controls toggle */}
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={nativeControls}
                      onClick={() => setNativeControls((v) => !v)}
                      className="mt-1 flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-2 text-xs transition-colors hover:bg-muted cursor-pointer"
                    >
                      <span className="flex items-center gap-2 font-medium text-foreground">
                        <MonitorPlay
                          className={`h-4 w-4 ${
                            nativeControls ? 'text-primary' : 'text-muted-foreground'
                          }`}
                        />
                        <span>{t('nativeControlsLabel')}</span>
                      </span>
                      <span
                        aria-hidden="true"
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                          nativeControls ? 'bg-primary' : 'bg-muted-foreground/30'
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
                            nativeControls ? 'translate-x-4.5' : 'translate-x-1'
                          }`}
                        />
                      </span>
                    </button>

                    {/* HDR -> SDR Tone Mapping selector */}
                    <div className="mt-1.5 rounded-xl px-2.5 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2 text-xs font-medium text-foreground">
                          <SunMedium
                            className={`h-4 w-4 ${
                              hdrActive ? 'text-primary' : 'text-muted-foreground'
                            }`}
                          />
                          <span>{t('hdrModeLabel')}</span>
                        </span>
                        {videoMeta.isHdr && (
                          <span className="font-mono text-[10px] font-semibold text-primary">
                            {t('hdrDetectedTag')}
                          </span>
                        )}
                      </div>
                      <div className="mt-2 grid grid-cols-3 gap-1 rounded-lg bg-muted/70 p-0.5">
                        {(
                          [
                            ['auto', 'hdrModeAuto'],
                            ['on', 'hdrModeOn'],
                            ['off', 'hdrModeOff'],
                          ] as const
                        ).map(([modeVal, key]) => (
                          <button
                            key={modeVal}
                            type="button"
                            onClick={() => onSetHdrMode(modeVal)}
                            className={`h-7 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                              hdrMode === modeVal
                                ? 'bg-background text-foreground shadow-xs'
                                : 'text-muted-foreground hover:text-foreground'
                            }`}
                          >
                            {t(key)}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="my-2 border-t border-border" />

                    {/* Video metadata: Name, Resolution & Active Engine */}
                    <div className="space-y-2 px-2 py-1">
                      <div className="space-y-0.5">
                        <p className="text-[11px] font-medium text-muted-foreground">Vidéo</p>
                        <p
                          title={videoMeta.name}
                          className="break-words text-xs font-medium leading-snug text-foreground line-clamp-2"
                        >
                          {videoMeta.name}
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <span className="text-[11px] font-medium text-muted-foreground">
                          {t('metaResolution')}
                        </span>
                        <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                          {videoMeta.width} × {videoMeta.height}
                          {aspectLabel ? (
                            <span className="ml-1.5 font-sans text-[11px] font-normal text-muted-foreground">
                              ({aspectLabel})
                            </span>
                          ) : null}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <span className="text-[11px] font-medium text-muted-foreground">
                          {t('captureEngineLabel')}
                        </span>
                        <span className="font-mono text-[11px] font-medium text-foreground">
                          {activeEngineLabel}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-center gap-1.5">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={isBusy}
                  className="h-9 rounded-full px-4 text-xs sm:px-5"
                  onClick={onCaptureCurrent}
                >
                  <Camera className="h-3.5 w-3.5" />
                  <span>{t('captureFrame')}</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={isBusy || !activeVideoUrl}
                  title={t('smartBurstBtn')}
                  aria-label={t('smartBurstBtn')}
                  className="h-9 rounded-full px-3 text-xs"
                  onClick={onSmartBurstCapture}
                >
                  <Sparkles
                    className={`h-3.5 w-3.5 text-primary ${smartCapturing ? 'animate-pulse' : ''}`}
                  />
                  <span className="font-mono text-[11px] font-semibold">
                    {smartCapturing ? '…' : '±15'}
                  </span>
                </Button>
              </div>

              <div className="flex justify-start">
                <select
                  value={speed}
                  onChange={(e) => onSetSpeed(Number(e.target.value))}
                  aria-label={t('speed')}
                  title={t('speed')}
                  className="h-9 w-[68px] rounded-full border border-input bg-background px-2 text-center font-mono text-xs font-medium text-foreground cursor-pointer"
                >
                  {[0.1, 0.25, 0.5, 1, 1.5, 2].map((val) => (
                    <option key={val} value={val}>
                      {val}×
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* 4. Floating Rounded Precision Scrub & Ranges Module */}
          <div
            id="studio-section-ranges"
            className="space-y-3 rounded-3xl border border-border bg-card p-3.5 shadow-xs sm:p-4"
          >
            {/* Quick In / Rounded Tactile Scrub Wheel / Quick Out */}
            <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5">
              <Button
                variant="outline"
                size="sm"
                className="h-9 w-[84px] justify-center rounded-full px-2.5 text-xs sm:w-[96px]"
                onClick={() => onSetRangePoint('start')}
              >
                {t('setInPoint')}
              </Button>

              <div
                role="slider"
                tabIndex={0}
                title={t('scrubHint')}
                aria-label={t('scrubWheel')}
                aria-valuemin={0}
                aria-valuemax={Math.round(videoMeta.durationSec * videoMeta.fps)}
                aria-valuenow={Math.round(currentTime * videoMeta.fps)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    onStepFrames(e.shiftKey ? -10 : -1);
                  } else if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    onStepFrames(e.shiftKey ? 10 : 1);
                  }
                }}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const liveT = playerVideoRef.current?.currentTime ?? currentTime;
                  scrubStart.current = { x: e.clientX, startTime: liveT };
                }}
                onPointerMove={(e) => {
                  if (!scrubStart.current) return;
                  const dx = e.clientX - scrubStart.current.x;
                  const deltaFrames = Math.round(dx / 10);
                  const next = Math.max(
                    0,
                    Math.min(
                      videoMeta.durationSec,
                      scrubStart.current.startTime + deltaFrames / Math.max(1, videoMeta.fps)
                    )
                  );
                  paintPlayheadVisuals(next);
                  onSeek(next);
                }}
                onPointerUp={() => {
                  scrubStart.current = null;
                }}
                className="flex h-9 items-center justify-center overflow-hidden rounded-full bg-muted/70 px-3 transition-colors hover:bg-muted cursor-ew-resize select-none touch-none"
              >
                <div className="flex items-center gap-1.5 sm:gap-2" aria-hidden="true">
                  {Array.from({ length: 21 }, (_, idx) => (
                    <span
                      key={idx}
                      className={`w-px rounded-full ${
                        idx === 10
                          ? 'h-4 w-[1.5px] bg-primary'
                          : idx % 5 === 0
                            ? 'h-3 bg-foreground/45'
                            : 'h-2 bg-muted-foreground/35'
                      }`}
                    />
                  ))}
                </div>
              </div>

              <Button
                variant="outline"
                size="sm"
                className="h-9 w-[84px] justify-center rounded-full px-2.5 text-xs sm:w-[96px]"
                onClick={() => onSetRangePoint('end')}
              >
                {t('setOutPoint')}
              </Button>
            </div>

            {/* Ranges Bar & Collapsible Rounded List */}
            <div className="flex items-center justify-between gap-2 rounded-2xl bg-muted/40 px-2.5 py-1.5">
              <button
                type="button"
                aria-expanded={rangesOpen}
                aria-label={t('subRanges')}
                title={t('subRanges')}
                onClick={() => setRangesOpen((o) => !o)}
                className="flex shrink-0 items-center gap-2 rounded-full px-2.5 py-1 text-left transition-colors hover:bg-background/70 cursor-pointer"
              >
                <Layers className="h-3.5 w-3.5 shrink-0 text-primary" />
                <span className="text-xs font-medium text-foreground">{t('subRanges')}</span>
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  {ranges.filter((r) => r.enabled).length}/{ranges.length}
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ${
                    rangesOpen ? 'rotate-180 text-foreground' : ''
                  }`}
                />
              </button>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  aria-pressed={snap}
                  title={t('snapLabel')}
                  onClick={() => setSnap((s) => !s)}
                  className={`inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition-colors cursor-pointer ${
                    snap
                      ? 'border-primary/40 bg-primary/10 text-primary'
                      : 'border-border bg-background text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Magnet className="h-3 w-3" />
                  <span className="hidden sm:inline">{t('snapLabel')}</span>
                </button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 rounded-full px-2.5 text-[11px]"
                  onClick={() => {
                    onAddRange();
                    setRangesOpen(true);
                  }}
                >
                  <Plus className="h-3 w-3" />
                  <span>{t('addRange')}</span>
                </Button>
              </div>
            </div>

            {rangesOpen && (
              <div className="space-y-1.5">
                {ranges.map((r, idx) => {
                  const isSelectedRange = r.id === activeRangeId;
                  const durSec = Math.max(0, r.endSec - r.startSec);
                  return (
                    <div
                      key={r.id}
                      className={`flex min-w-0 items-center gap-3 rounded-2xl border px-3.5 py-2 transition-colors ${
                        isSelectedRange
                          ? 'border-primary/35 bg-primary/[0.06]'
                          : 'border-border/70 bg-muted/20 hover:bg-muted/45'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={r.enabled}
                        onChange={() => onToggleRange(r.id)}
                        aria-label={`${t('rangeLabel')} ${idx + 1}`}
                        className="h-4 w-4 shrink-0 rounded accent-primary cursor-pointer"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          onSelectRange(r.id);
                          onSeek(r.startSec);
                        }}
                        className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-left cursor-pointer"
                      >
                        <span
                          className={`truncate text-xs font-medium ${
                            isSelectedRange ? 'text-primary' : 'text-foreground'
                          }`}
                        >
                          {r.label || `${t('rangeLabel')} ${idx + 1}`}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                          {formatTimecode(r.startSec, videoMeta.fps)} —{' '}
                          {formatTimecode(r.endSec, videoMeta.fps)} · {durSec.toFixed(1)} s
                        </span>
                      </button>
                      <div className="flex w-7 shrink-0 justify-end">
                        {ranges.length > 1 && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 rounded-full"
                            aria-label={t('remove')}
                            onClick={() => onRemoveRange(r.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* RIGHT COLUMN: Floating Generously Rounded Inspector Cards */}
        <aside className="min-w-0 w-full space-y-4">
          {/* 1. Floating Rounded Extraction Panel */}
          <section
            id="studio-section-extraction"
            className="min-w-0 w-full space-y-4 rounded-3xl border border-border bg-card p-4 shadow-xs sm:p-5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                  <Sparkles className="h-4 w-4" />
                </span>
                <h2 className="truncate whitespace-nowrap text-sm font-semibold tracking-tight">
                  {t('subExtraction')}
                </h2>
              </div>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                {enabledRanges.length} {t('activeRangesCount')}
              </span>
            </div>

            {/* Compact 3×2 Rounded Icon Tile Selector */}
            <div className="grid grid-cols-3 gap-2">
              {MODE_META.map(({ id, labelKey, icon: Icon }) => {
                const active = extractionMode === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onSetExtractionMode(id)}
                    className={`flex h-16 flex-col items-center justify-center gap-1.5 rounded-2xl border px-1.5 transition-all cursor-pointer ${
                      active
                        ? 'border-primary bg-primary/[0.08] text-primary ring-1 ring-primary/25'
                        : 'border-border/80 bg-muted/25 text-muted-foreground hover:border-foreground/20 hover:bg-muted/50 hover:text-foreground'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="max-w-full truncate text-[11px] font-medium leading-none">
                      {t(labelKey)}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Mode-Specific Rounded Precision Controls */}
            {extractionMode === 'interval' && (
              <div className="flex items-center gap-2 rounded-2xl border border-border/60 bg-muted/25 p-2.5">
                <div className="flex items-center overflow-hidden rounded-xl border border-input bg-background">
                  <button
                    type="button"
                    aria-label="-"
                    onClick={() =>
                      setIntervalValue((v) =>
                        Math.max(
                          intervalUnit === 'sec' ? 0.1 : 1,
                          Number((v - (intervalUnit === 'sec' ? 0.5 : 5)).toFixed(1))
                        )
                      )
                    }
                    className="grid h-8 w-7 place-items-center text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <input
                    type="number"
                    min={intervalUnit === 'sec' ? 0.1 : 1}
                    step={intervalUnit === 'sec' ? 0.1 : 1}
                    value={intervalValue}
                    onChange={(e) => setIntervalValue(Math.max(0.05, Number(e.target.value)))}
                    aria-label={t('modeInterval')}
                    className="h-8 w-14 border-x border-input bg-transparent text-center font-mono text-xs font-semibold tabular-nums text-foreground focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label="+"
                    onClick={() =>
                      setIntervalValue((v) =>
                        Number((v + (intervalUnit === 'sec' ? 0.5 : 5)).toFixed(1))
                      )
                    }
                    className="grid h-8 w-7 place-items-center text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>

                <div className="grid flex-1 grid-cols-2 gap-1 rounded-xl bg-muted/80 p-0.5">
                  {(['sec', 'frames'] as const).map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => {
                        setIntervalUnit(u);
                        setIntervalValue(u === 'sec' ? 1.5 : 15);
                      }}
                      className={`h-7 truncate rounded-lg px-2 text-[11px] font-medium transition-colors cursor-pointer ${
                        intervalUnit === u
                          ? 'bg-background text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {u === 'sec' ? t('intervalUnitSec') : t('intervalUnitFrames')}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {extractionMode === 'fixedCount' && (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-border/60 bg-muted/25 px-3.5 py-2.5">
                <label htmlFor="fixed-count-input" className="text-xs font-medium text-muted-foreground">
                  {t('fixedCountLabel')}
                </label>
                <div className="flex items-center overflow-hidden rounded-xl border border-input bg-background">
                  <button
                    type="button"
                    aria-label="-"
                    onClick={() => setFixedCount((v) => Math.max(1, v - 1))}
                    className="grid h-8 w-7 place-items-center text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <input
                    id="fixed-count-input"
                    type="number"
                    min={1}
                    max={100}
                    value={fixedCount}
                    onChange={(e) =>
                      setFixedCount(Math.max(1, Math.min(100, Number(e.target.value))))
                    }
                    className="h-8 w-14 border-x border-input bg-transparent text-center font-mono text-xs font-semibold tabular-nums text-foreground focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label="+"
                    onClick={() => setFixedCount((v) => Math.min(100, v + 1))}
                    className="grid h-8 w-7 place-items-center text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              </div>
            )}

            {extractionMode === 'scenes' && (
              <div className="space-y-1.5 rounded-2xl border border-border/60 bg-muted/25 px-3.5 py-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-muted-foreground">{t('sceneSensitivity')}</span>
                  <span className="font-mono font-semibold tabular-nums text-foreground">
                    {sceneSensitivity} %
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={95}
                  value={sceneSensitivity}
                  onChange={(e) => setSceneSensitivity(Number(e.target.value))}
                  className="w-full accent-primary cursor-pointer"
                />
              </div>
            )}

            {extractionMode === 'best' && (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-border/60 bg-muted/25 px-3.5 py-2.5">
                <label htmlFor="best-seg-input" className="text-xs font-medium text-muted-foreground">
                  {t('bestSegmentsLabel')}
                </label>
                <div className="flex items-center overflow-hidden rounded-xl border border-input bg-background">
                  <button
                    type="button"
                    aria-label="-"
                    onClick={() => setBestSegments((v) => Math.max(1, v - 1))}
                    className="grid h-8 w-7 place-items-center text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <input
                    id="best-seg-input"
                    type="number"
                    min={1}
                    max={40}
                    value={bestSegments}
                    onChange={(e) =>
                      setBestSegments(Math.max(1, Math.min(40, Number(e.target.value))))
                    }
                    className="h-8 w-14 border-x border-input bg-transparent text-center font-mono text-xs font-semibold tabular-nums text-foreground focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label="+"
                    onClick={() => setBestSegments((v) => Math.min(40, v + 1))}
                    className="grid h-8 w-7 place-items-center text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              </div>
            )}

            {extractionMode === 'keyframes' && (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-border/60 bg-muted/25 px-3.5 py-2.5">
                <label htmlFor="key-step-input" className="text-xs font-medium text-muted-foreground">
                  {t('keyframeStepLabel')}
                </label>
                <div className="flex items-center overflow-hidden rounded-xl border border-input bg-background">
                  <button
                    type="button"
                    aria-label="-"
                    onClick={() =>
                      setKeyframeStepSec((v) => Math.max(0.5, Number((v - 0.5).toFixed(1))))
                    }
                    className="grid h-8 w-7 place-items-center text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <input
                    id="key-step-input"
                    type="number"
                    min={0.5}
                    max={15}
                    step={0.5}
                    value={keyframeStepSec}
                    onChange={(e) =>
                      setKeyframeStepSec(Math.max(0.5, Math.min(15, Number(e.target.value))))
                    }
                    className="h-8 w-14 border-x border-input bg-transparent text-center font-mono text-xs font-semibold tabular-nums text-foreground focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label="+"
                    onClick={() =>
                      setKeyframeStepSec((v) => Math.min(15, Number((v + 0.5).toFixed(1))))
                    }
                    className="grid h-8 w-7 place-items-center text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              </div>
            )}

            {/* Rounded Tabular 3-Column Estimate Strip */}
            <div className="grid grid-cols-3 divide-x divide-border/80 rounded-2xl border border-border/70 bg-muted/20 py-2.5 text-center">
              <div className="min-w-0 px-1.5">
                <p className="truncate font-mono text-sm font-semibold tabular-nums text-foreground">
                  {estimate.count}
                </p>
                <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
                  {t('estimateImages')}
                </p>
              </div>
              <div className="min-w-0 px-1.5">
                <p className="truncate font-mono text-sm font-semibold tabular-nums text-foreground">
                  {formatBytes(estimate.bytes, locale)}
                </p>
                <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
                  {t('estimateWeight')}
                </p>
              </div>
              <div className="min-w-0 px-1.5">
                <p className="truncate font-mono text-sm font-semibold tabular-nums text-foreground">
                  {estimate.timeLabel}
                </p>
                <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
                  {t('estimateTime')}
                </p>
              </div>
            </div>

            {/* Action Button / Live Progress */}
            {extracting ? (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">{t('extractingProgress')}</span>
                  <span className="font-mono font-medium tabular-nums">
                    {extracting.current} / {extracting.total}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-150"
                    style={{
                      width: `${Math.round((extracting.current / Math.max(1, extracting.total)) * 100)}%`,
                    }}
                  />
                </div>
                <Button
                  variant="destructive"
                  className="w-full rounded-2xl"
                  onClick={onCancelExtraction}
                >
                  <X className="h-4 w-4" />
                  {t('cancelExtraction')}
                </Button>
              </div>
            ) : (
              <Button
                variant="primary"
                className="h-10 w-full rounded-2xl"
                disabled={needsReconnect}
                onClick={() =>
                  onRunExtraction({
                    mode: extractionMode,
                    intervalValue,
                    intervalUnit,
                    fixedCount,
                    sceneSensitivity,
                    bestSegments,
                    keyframeStepSec,
                  })
                }
              >
                {extractionMode === 'manual' ? (
                  <Camera className="h-4 w-4" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                <span>
                  {extractionMode === 'manual' ? t('captureFrame') : t('runExtraction')}
                </span>
              </Button>
            )}
          </section>

          {/* 2. Floating Rounded Optical Analysis Panel (Updated on Pause & Seek) */}
          <section
            id="studio-section-analysis"
            className="min-w-0 w-full space-y-4 rounded-3xl border border-border bg-card p-4 shadow-xs sm:p-5"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold tracking-tight">{t('subAnalysis')}</h2>
                <p className="mt-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                  <span className="font-sans font-medium text-foreground">{sharpnessLabel}</span>
                  {' · '}Moy {analysisStats.avg}
                  {' · '}Max {analysisStats.max}
                </p>
              </div>

              <div className="relative grid h-12 w-12 shrink-0 place-items-center">
                <svg viewBox="0 0 44 44" className="h-12 w-12 -rotate-90" aria-hidden="true">
                  <circle
                    cx="22"
                    cy="22"
                    r="18"
                    fill="none"
                    stroke="var(--muted)"
                    strokeWidth="3.5"
                  />
                  <circle
                    cx="22"
                    cy="22"
                    r="18"
                    fill="none"
                    stroke={
                      scoreValue >= 68
                        ? '#10b981'
                        : scoreValue >= 42
                          ? '#f59e0b'
                          : 'var(--destructive)'
                    }
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    strokeDasharray={2 * Math.PI * 18}
                    strokeDashoffset={
                      2 * Math.PI * 18 * (1 - Math.max(0, Math.min(100, scoreValue)) / 100)
                    }
                    className="transition-[stroke-dashoffset] duration-200"
                  />
                </svg>
                <span className="absolute font-mono text-xs font-semibold tabular-nums">
                  {scoreValue}
                </span>
              </div>
            </div>

            {/* Interactive Smooth Sharpness Area Chart Sub-Block */}
            {(() => {
              const chartW = 280;
              const chartH = 104;
              const padL = 24;
              const padR = 8;
              const padT = 10;
              const padB = 12;
              const plotW = chartW - padL - padR;
              const plotH = chartH - padT - padB;
              const baseY = padT + plotH;

              const points = filmstrip.map((s, idx) => ({
                x: padL + (idx / Math.max(1, filmstrip.length - 1)) * plotW,
                y: padT + (1 - Math.max(0, Math.min(100, s.score)) / 100) * plotH,
                sample: s,
              }));
              const linePath = buildSmoothCurvePath(points);
              const areaPath =
                points.length > 1
                  ? `${linePath} L ${points[points.length - 1].x.toFixed(1)},${baseY.toFixed(1)} L ${points[0].x.toFixed(1)},${baseY.toFixed(1)} Z`
                  : '';
              const playX =
                padL + Math.min(1, Math.max(0, currentTime / safeDurPositive)) * plotW;
              const playY =
                padT + (1 - Math.max(0, Math.min(100, scoreValue)) / 100) * plotH;
              const threshY =
                padT + (1 - Math.max(0, Math.min(100, settings.minSharpness)) / 100) * plotH;
              const peakPt = points[analysisStats.maxIdx];

              return (
                <div className="rounded-2xl bg-muted/40 p-3">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
                    <span className="font-medium">{t('sharpnessCurve')}</span>
                    <span className="font-mono tabular-nums">
                      {formatTimecode(currentTime, videoMeta.fps)}
                    </span>
                  </div>
                  <svg
                    viewBox={`0 0 ${chartW} ${chartH}`}
                    className="h-28 w-full cursor-pointer select-none"
                    role="img"
                    aria-label={t('sharpnessCurve')}
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const relX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * chartW;
                      const ratio = Math.min(1, Math.max(0, (relX - padL) / plotW));
                      onSeek(ratio * videoMeta.durationSec);
                    }}
                  >
                    <defs>
                      <linearGradient id="sharpness-area-grad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.34" />
                        <stop offset="100%" stopColor="var(--primary)" stopOpacity="0.02" />
                      </linearGradient>
                    </defs>

                    {[100, 50, 0].map((val) => {
                      const gy = padT + (1 - val / 100) * plotH;
                      return (
                        <g key={val}>
                          <line
                            x1={padL}
                            y1={gy}
                            x2={chartW - padR}
                            y2={gy}
                            stroke="var(--border)"
                            strokeWidth="1"
                            strokeDasharray={val === 0 ? undefined : '2 3'}
                          />
                          <text
                            x={padL - 5}
                            y={gy + 3}
                            textAnchor="end"
                            fill="var(--muted-foreground)"
                            fontSize="8.5"
                            fontFamily="var(--font-mono)"
                          >
                            {val}
                          </text>
                        </g>
                      );
                    })}

                    <line
                      x1={padL}
                      y1={threshY}
                      x2={chartW - padR}
                      y2={threshY}
                      stroke="#10b981"
                      strokeOpacity="0.45"
                      strokeWidth="1"
                      strokeDasharray="3 3"
                    />

                    {areaPath && <path d={areaPath} fill="url(#sharpness-area-grad)" />}
                    {linePath && (
                      <path
                        d={linePath}
                        fill="none"
                        stroke="var(--primary)"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                      />
                    )}

                    {peakPt && (
                      <g>
                        <circle
                          cx={peakPt.x}
                          cy={peakPt.y}
                          r="5"
                          fill="#10b981"
                          fillOpacity="0.2"
                        />
                        <circle cx={peakPt.x} cy={peakPt.y} r="2.6" fill="#10b981" />
                      </g>
                    )}

                    {points.map((pt, i) => (
                      <circle
                        key={i}
                        cx={pt.x}
                        cy={pt.y}
                        r="2"
                        fill="var(--card)"
                        stroke="var(--primary)"
                        strokeWidth="1.2"
                        opacity={i === analysisStats.maxIdx ? 0 : 0.75}
                      />
                    ))}

                    <line
                      ref={chartPlayLineRef}
                      x1={playX}
                      y1={padT - 2}
                      x2={playX}
                      y2={baseY}
                      stroke="var(--foreground)"
                      strokeOpacity="0.65"
                      strokeWidth="1.2"
                      strokeDasharray="2 2"
                    />
                    <circle
                      ref={chartPlayGlowRef}
                      cx={playX}
                      cy={playY}
                      r="5.5"
                      fill="var(--primary)"
                      fillOpacity="0.22"
                    />
                    <circle
                      ref={chartPlayDotRef}
                      cx={playX}
                      cy={playY}
                      r="3"
                      fill="var(--primary)"
                      stroke="var(--card)"
                      strokeWidth="1.4"
                    />
                  </svg>
                </div>
              );
            })()}

            {/* Live RGB & Luminance Optical Histogram Sub-Block */}
            {liveHistogram && (
              <div className="rounded-2xl bg-muted/40 p-3">
                <div className="mb-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
                  <span className="font-medium">RVB · Luminance</span>
                  <div className="flex items-center gap-2 font-mono text-[10px]">
                    <span className="text-red-500">R</span>
                    <span className="text-emerald-500">V</span>
                    <span className="text-blue-500">B</span>
                  </div>
                </div>
                <svg
                  viewBox="0 0 256 64"
                  className="h-16 w-full"
                  role="img"
                  aria-label="Histogramme RVB"
                >
                  {[64, 128, 192].map((gx) => (
                    <line
                      key={gx}
                      x1={gx}
                      y1="0"
                      x2={gx}
                      y2="64"
                      stroke="var(--border)"
                      strokeWidth="1"
                      strokeDasharray="2 3"
                    />
                  ))}
                  <path
                    d={buildHistogramAreaPath(liveHistogram.r, 256, 64)}
                    fill="rgba(239, 68, 68, 0.24)"
                    stroke="rgba(239, 68, 68, 0.78)"
                    strokeWidth="1.2"
                  />
                  <path
                    d={buildHistogramAreaPath(liveHistogram.g, 256, 64)}
                    fill="rgba(34, 197, 94, 0.22)"
                    stroke="rgba(34, 197, 94, 0.78)"
                    strokeWidth="1.2"
                  />
                  <path
                    d={buildHistogramAreaPath(liveHistogram.b, 256, 64)}
                    fill="rgba(59, 130, 246, 0.22)"
                    stroke="rgba(59, 130, 246, 0.78)"
                    strokeWidth="1.2"
                  />
                  <path
                    d={buildSmoothCurvePath(
                      liveHistogram.luma.map((v, i) => ({
                        x: (i / Math.max(1, liveHistogram.luma.length - 1)) * 256,
                        y: 64 - (Math.max(0, Math.min(100, v)) / 100) * 60,
                      }))
                    )}
                    fill="none"
                    stroke="var(--foreground)"
                    strokeOpacity="0.6"
                    strokeWidth="1.3"
                  />
                </svg>
              </div>
            )}

            {/* Optical Decomposition Bars */}
            {liveMetrics && (
              <div className="space-y-2.5 rounded-2xl bg-muted/25 p-3">
                {(
                  [
                    {
                      label: t('laplacianLabel'),
                      value: String(liveMetrics.laplacianVar),
                      pct: Math.min(100, Math.round((liveMetrics.laplacianVar / 600) * 100)),
                      barClass: 'bg-primary',
                    },
                    {
                      label: t('tenengradLabel'),
                      value: String(liveMetrics.tenengradEnergy),
                      pct: Math.min(100, Math.round((liveMetrics.tenengradEnergy / 800) * 100)),
                      barClass: 'bg-emerald-500',
                    },
                    {
                      label: t('anisotropyLabel'),
                      value: String(liveMetrics.anisotropy),
                      pct: Math.min(100, Math.round(liveMetrics.anisotropy * 100)),
                      barClass: 'bg-amber-500',
                    },
                  ] as const
                ).map((item) => (
                  <div key={item.label} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="truncate text-muted-foreground">{item.label}</span>
                      <span className="font-mono font-medium tabular-nums">{item.value}</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full rounded-full transition-[width] duration-200 ${item.barClass}`}
                        style={{ width: `${Math.max(4, item.pct)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {bestFilmstripSample && (
              <button
                type="button"
                onClick={() => onSeek(bestFilmstripSample.timeSec)}
                className="flex w-full items-center gap-3 rounded-2xl border border-border bg-muted/35 p-2.5 text-left transition-colors hover:bg-muted/70 cursor-pointer"
              >
                <img
                  src={bestFilmstripSample.dataUrl}
                  alt=""
                  className="h-10 w-16 shrink-0 rounded-xl object-cover"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium">{t('compareBestLabel')}</p>
                  <p className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    {formatTimecode(bestFilmstripSample.timeSec, videoMeta.fps)} ·{' '}
                    {bestFilmstripSample.score}/100
                  </p>
                </div>
              </button>
            )}
          </section>

          {/* 3. Floating Rounded Named Markers Panel */}
          <section
            id="studio-section-marks"
            className="min-w-0 w-full space-y-3 rounded-3xl border border-border bg-card p-4 shadow-xs sm:p-5"
          >
            <h2 className="text-base font-semibold">{t('subMarks')}</h2>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                onAddMarker(markerText.trim() || undefined);
                setMarkerText('');
              }}
            >
              <input
                type="text"
                value={markerText}
                onChange={(e) => setMarkerText(e.target.value)}
                placeholder={t('markerPlaceholder')}
                className="h-9 min-w-0 flex-1 rounded-xl border border-input bg-background px-3 text-xs"
              />
              <Button type="submit" size="sm" variant="outline" className="rounded-xl">
                <Bookmark className="h-3.5 w-3.5" />
                {t('addLabel')}
              </Button>
            </form>
            {markers.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t('noMarkers')}</p>
            ) : (
              <div className="space-y-1.5">
                {markers.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-center gap-2 rounded-2xl border border-border/70 bg-muted/25 px-3 py-2 transition-colors hover:bg-muted/50"
                  >
                    <button
                      type="button"
                      onClick={() => onSeek(m.timeSec)}
                      className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left transition-colors hover:text-primary cursor-pointer"
                    >
                      <span className="truncate text-xs font-medium">{m.label}</span>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                        {formatTimecode(m.timeSec, videoMeta.fps)}
                      </span>
                    </button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 rounded-full"
                      aria-label={t('remove')}
                      onClick={() => onRemoveMarker(m.id)}
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
