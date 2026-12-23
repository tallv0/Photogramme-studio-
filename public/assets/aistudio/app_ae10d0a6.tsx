import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Command,
  Download,
  FileImage,
  FileJson,
  Film,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Layers,
  ListFilter,
  LockKeyhole,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Search,
  Settings2,
  Share2,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Upload,
  WandSparkles,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslations } from "@/translations";

type Tab = "import" | "studio" | "gallery" | "export" | "library" | "settings";
type Cap = {
  id: number;
  frame: number;
  score: number;
  favorite: boolean;
  duplicate: boolean;
  deleted: boolean;
  collection: string;
  tag: string;
};
type DemoVideo = {
  name: string;
  title: string;
  resolution: string;
  fps: string;
  duration: string;
  codec: string;
  bitrate: string;
  color: string;
  size: string;
  seed: number;
};
const videos: DemoVideo[] = [
  {
    name: "Bivouac_Alpes_4K.mp4",
    title: "Bivouac dans les Alpes",
    resolution: "3840 × 2160",
    fps: "30,00 i/s · CFR",
    duration: "00:01:48",
    codec: "HEVC Main 10",
    bitrate: "48,2 Mb/s",
    color: "BT.2020 · HLG",
    size: "651 Mo",
    seed: 1,
  },
  {
    name: "Regate_Bretagne.mov",
    title: "Régate en Bretagne",
    resolution: "1920 × 1080",
    fps: "59,94 i/s · CFR",
    duration: "00:00:42",
    codec: "H.264 High",
    bitrate: "24 Mb/s",
    color: "BT.709 · SDR",
    size: "128 Mo",
    seed: 2,
  },
  {
    name: "Nuit_Tokyo_VFR.mkv",
    title: "Tokyo de nuit",
    resolution: "2560 × 1440",
    fps: "≈ 29,6 i/s · VFR",
    duration: "00:03:05",
    codec: "VP9 Profile 0",
    bitrate: "12,5 Mb/s",
    color: "BT.709 · SDR",
    size: "289 Mo",
    seed: 3,
  },
  {
    name: "Mariage_Lea_Tom.mp4",
    title: "Léa & Tom",
    resolution: "1920 × 1080",
    fps: "25,00 i/s · CFR",
    duration: "00:02:54",
    codec: "H.264 High",
    bitrate: "16 Mb/s",
    color: "BT.709 · SDR",
    size: "348 Mo",
    seed: 4,
  },
];
const navItems: { key: Tab; icon: typeof Upload; label: string }[] = [
  { key: "import", icon: Upload, label: "import" },
  { key: "studio", icon: Film, label: "studio" },
  { key: "gallery", icon: ImageIcon, label: "gallery" },
  { key: "export", icon: Download, label: "export" },
  { key: "library", icon: FolderOpen, label: "library" },
  { key: "settings", icon: Settings2, label: "settings" },
];
const subKeys: Record<Exclude<Tab, "import">, string[]> = {
  studio: ["extraction", "analysis", "ranges", "marks"],
  gallery: ["all", "favorites", "collections", "tags", "trash"],
  export: [
    "format",
    "dimensions",
    "rotate",
    "naming",
    "metadata",
    "contactSheet",
  ],
  library: ["recent", "videos", "exports", "favorites"],
  settings: [
    "general",
    "defaultExport",
    "extractionSettings",
    "performance",
    "privacy",
    "application",
    "about",
  ],
};
const modes = [
  "manual",
  "interval",
  "fixedCount",
  "scenes",
  "best",
  "keyframes",
] as const;
const modeHelpKeys = {
  manual: "modeManualHelp",
  interval: "modeIntervalHelp",
  fixedCount: "modeCountHelp",
  scenes: "modeScenesHelp",
  best: "modeBestHelp",
  keyframes: "modeKeyHelp",
} as const;
const demoCaptures = (): Cap[] =>
  Array.from({ length: 30 }, (_, i) => {
    const score = Math.max(
      12,
      Math.min(
        98,
        Math.round(65 + 23 * Math.sin(i * 1.73) + 10 * Math.cos(i * 0.41)),
      ),
    );
    return {
      id: i + 1,
      frame: 145 + i * 87,
      score,
      favorite: [1, 6, 12, 22].includes(i),
      duplicate: [4, 17, 26].includes(i),
      deleted: false,
      collection:
        i % 4 === 1
          ? "sampleFinalSelection"
          : i % 7 === 0
            ? "sampleThumbnails"
            : "",
      tag: ["tagLandscape", "tagAction", "tagRetouch"][i % 3],
    };
  });
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));
const formatTc = (frame: number) => {
  const fps = 30;
  const sec = Math.floor(frame / fps);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(sec / 3600))}:${pad(Math.floor(sec / 60) % 60)}:${pad(sec % 60)}:${pad(frame % fps)}`;
};
const estimate = (
  mode: string,
  count: number,
  frames: number,
  ranges: number,
) => {
  if (mode === "manual") return { n: 1, time: "< 1 s" };
  if (mode === "interval")
    return {
      n: Math.max(1, Math.round(frames / (30 * 2)) * ranges),
      time: "≈ 12 s",
    };
  if (mode === "fixedCount")
    return {
      n: count * ranges,
      time: `≈ ${Math.max(3, (count * ranges) / 2).toFixed(0)} s`,
    };
  if (mode === "scenes")
    return {
      n: Math.max(1, Math.round(frames / 230) * ranges),
      time: "≈ 18 s",
    };
  if (mode === "best") return { n: 12 * ranges, time: "≈ 24 s" };
  return { n: 52 * ranges, time: "≈ 8 s" };
};
function FrameArt({
  frame,
  className = "",
  sharp = 70,
}: {
  frame: number;
  className?: string;
  sharp?: number;
}) {
  const scene = Math.floor(frame / 620) % 4;
  const shift = (frame % 210) / 210;
  const mountain = scene === 0 || scene === 3;
  return (
    <svg
      className={className}
      viewBox="0 0 640 360"
      role="img"
      aria-hidden="true"
      preserveAspectRatio="xMidYMid slice"
    >
      <rect width="640" height="360" fill="var(--muted)" />
      <rect width="640" height="235" fill="var(--secondary)" />
      <circle
        cx={scene === 2 ? 466 : 494}
        cy={scene === 1 ? 84 : 96}
        r="39"
        fill="var(--foreground)"
        opacity=".15"
      />
      {mountain ? (
        <>
          <path
            d={`M0 254 L${120 + shift * 24} 92 L${230 + shift * 14} 226 L350 64 L498 248 L568 127 L640 228 L640 360 L0 360Z`}
            fill="var(--muted-foreground)"
            opacity=".55"
          />
          <path
            d={`M0 280 L150 176 L269 270 L390 153 L530 286 L640 201 L640 360 L0 360Z`}
            fill="var(--foreground)"
            opacity=".24"
          />
          <path
            d="M320 99 L350 64 L386 112 L360 104 L347 117Z"
            fill="var(--background)"
            opacity=".88"
          />
        </>
      ) : scene === 1 ? (
        <>
          <rect
            y="234"
            width="640"
            height="126"
            fill="var(--muted-foreground)"
            opacity=".5"
          />
          <path
            d="M0 258 Q160 236 300 264 T640 250 V360H0Z"
            fill="var(--foreground)"
            opacity=".25"
          />
          <path d="M140 230l180 10-20 23H175z" fill="var(--background)" />
          <path
            d="M258 230V108l75 122z"
            fill="var(--foreground)"
            opacity=".42"
          />
        </>
      ) : (
        <>
          <rect
            y="245"
            width="640"
            height="115"
            fill="var(--foreground)"
            opacity=".48"
          />
          {[40, 126, 230, 348, 454, 550].map((x, i) => (
            <g key={x}>
              <rect
                x={x}
                y={130 + (i % 3) * 18}
                width={66 + (i % 2) * 16}
                height={180}
                fill="var(--foreground)"
                opacity=".32"
              />
              <rect
                x={x + 12}
                y={148 + (i % 3) * 18}
                width="10"
                height="12"
                fill="var(--background)"
                opacity=".7"
              />
              <rect
                x={x + 36}
                y={148 + (i % 3) * 18}
                width="10"
                height="12"
                fill="var(--background)"
                opacity=".7"
              />
            </g>
          ))}
        </>
      )}
      <path
        d="M0 319 Q180 300 320 322 T640 313 V360H0Z"
        fill="var(--background)"
        opacity=".22"
      />
      {sharp < 48 && (
        <rect
          width="640"
          height="360"
          fill="var(--background)"
          opacity={sharp < 30 ? ".3" : ".16"}
        />
      )}
    </svg>
  );
}
function SharpBadge({
  score,
  t,
}: {
  score: number;
  t: (key: string, params?: Record<string, string | number>) => string;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-1 text-xs tabular-nums text-foreground">
      <span
        className={`h-2 w-2 rounded-full ${score > 72 ? "bg-emerald-500 dark:bg-emerald-400" : score > 44 ? "bg-amber-500 dark:bg-amber-400" : "bg-destructive"}`}
      />
      {t("scoreLabel", { score })}
    </span>
  );
}
function App() {
  const { t: translate, locale } = useTranslations();
  const t = (key: string, params?: Record<string, string | number>) =>
    translate(key as Parameters<typeof translate>[0], params);
  const formatSize = (value: string) => {
    const match = value.match(/^([\d.,]+)\s*Mo$/);
    if (!match) return value;
    const amount = Number(match[1].replace(",", "."));
    return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(amount)} ${t("megabytesShort")}`;
  };
  const formatGigabytes = (value: number) =>
    `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value)} ${t("gigabytesShort")}`;
  const displayDate = (day: number) =>
    new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(2026, 10, day)));
  const [tab, setTab] = useState<Tab>("import");
  const [sub, setSub] = useState("extraction");
  const [videoIdx, setVideoIdx] = useState(0);
  const video = videos[videoIdx];
  const [frame, setFrame] = useState(145);
  const [playing, setPlaying] = useState(false);
  const [mode, setMode] = useState<string>("manual");
  const [speed, setSpeed] = useState(1);
  const [ranges, setRanges] = useState([
    { a: 120, b: 850, on: true },
    { a: 1620, b: 2150, on: true },
  ]);
  const [activeRange, setActiveRange] = useState(0);
  const [markers, setMarkers] = useState([
    { frame: 320, name: "Lever du soleil" },
    { frame: 1280, name: "Plan large" },
    { frame: 2240, name: "À recadrer" },
  ]);
  const [captures, setCaptures] = useState<Cap[]>(demoCaptures);
  const [selected, setSelected] = useState<number[]>([]);
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("timecode");
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [overlays, setOverlays] = useState({
    thirds: false,
    center: false,
    safe: false,
    hist: false,
  });
  const [snap, setSnap] = useState(true);
  const [showQueue, setShowQueue] = useState(false);
  const [queue, setQueue] = useState([0, 1, 2]);
  const [view, setView] = useState("grid");
  const [query, setQuery] = useState("");
  const [theme, setTheme] = useState("system");
  const [accent, setAccent] = useState("amber");
  const [highContrast, setHighContrast] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [quality, setQuality] = useState(90);
  const [format, setFormat] = useState("JPEG");
  const [crop, setCrop] = useState("Original");
  const [preset, setPreset] = useState("");
  const [nameTemplate, setNameTemplate] = useState("{video}_{temps}_{index}");
  const [includeMeta, setIncludeMeta] = useState(true);
  const [progress, setProgress] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const [layer, setLayer] = useState<
    "commands" | "report" | "preset" | "confirm" | null
  >(null);
  const [commandQuery, setCommandQuery] = useState("");
  const [toast, setToast] = useState("");
  const [storageProtected, setStorageProtected] = useState(false);
  const [zeroHistory, setZeroHistory] = useState(false);
  const [undoStack, setUndoStack] = useState<Cap[][]>([]);
  const [redoStack, setRedoStack] = useState<Cap[][]>([]);
  const [collections, setCollections] = useState([
    "sampleFinalSelection",
    "sampleThumbnails",
  ]);
  const timer = useRef<number | null>(null);

  const allFrames = 3240;
  const estimates = useMemo(
    () => estimate(mode, 24, 1360, ranges.filter((r) => r.on).length),
    [mode, ranges],
  );
  const alive = captures.filter((c) => !c.deleted);
  const visibleCaps = useMemo(() => {
    let list = captures.filter((c) =>
      filter === "trash" ? c.deleted : !c.deleted,
    );
    if (filter === "favorites") list = list.filter((c) => c.favorite);
    if (filter === "duplicates") list = list.filter((c) => c.duplicate);
    if (filter.startsWith("collection:"))
      list = list.filter((c) => c.collection === filter.slice(11));
    if (filter.startsWith("tag:"))
      list = list.filter((c) => c.tag === filter.slice(4));
    if (query.trim())
      list = list.filter(
        (c) =>
          formatTc(c.frame).includes(query) ||
          c.tag.toLowerCase().includes(query.toLowerCase()),
      );
    return list.sort((a, b) =>
      sort === "sharpness"
        ? b.score - a.score
        : sort === "similarity"
          ? Number(b.duplicate) - Number(a.duplicate)
          : a.frame - b.frame,
    );
  }, [captures, filter, query, sort]);

  const notify = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 2400);
  };
  const go = (next: Tab) => {
    setTab(next);
    if (next !== "import") setSub(subKeys[next][0]);
    setLayer(null);
  };
  const addCapture = (f = frame) => {
    const cap: Cap = {
      id: Date.now(),
      frame: f,
      score: 72 + Math.round((f % 23) * 0.8),
      favorite: false,
      duplicate: false,
      deleted: false,
      collection: "",
      tag: "tagLandscape",
    };
    setCaptures((c) => [cap, ...c]);
    setSelected([]);
    notify(t("captureToast"));
  };
  const step = (delta: number) =>
    setFrame((f) => clamp(f + delta, 0, allFrames - 1));
  const stepKey = (delta: number) => {
    const keyframes = Array.from({ length: 54 }, (_, i) => i * 60);
    const next =
      delta > 0
        ? keyframes.find((k) => k > frame)
        : [...keyframes].reverse().find((k) => k < frame);
    setFrame(next ?? (delta > 0 ? allFrames - 1 : 0));
  };
  const setRangePoint = (kind: "a" | "b") =>
    setRanges((rs) =>
      rs.map((r, i) => (i === activeRange ? { ...r, [kind]: frame } : r)),
    );
  const addRange = () => {
    setRanges((rs) => [
      ...rs,
      { a: frame, b: Math.min(allFrames - 1, frame + 420), on: true },
    ]);
    setActiveRange(ranges.length);
  };
  const addMarker = () => {
    setMarkers((ms) => [
      ...ms,
      { frame, name: `${t("marks")} ${ms.length + 1}` },
    ]);
    notify(t("settingsSaved"));
  };
  const toggleFavorite = (id: number) =>
    setCaptures((cs) =>
      cs.map((c) => (c.id === id ? { ...c, favorite: !c.favorite } : c)),
    );
  const moveLightbox = (d: number) => {
    if (lightbox == null) return;
    const at = alive.findIndex((c) => c.id === lightbox);
    setLightbox(alive[(at + d + alive.length) % alive.length]?.id ?? null);
  };
  const deleteSelected = () => {
    if (!selected.length) return;
    setUndoStack((s) => [...s.slice(-49), captures]);
    setRedoStack([]);
    setCaptures((cs) =>
      cs.map((c) => (selected.includes(c.id) ? { ...c, deleted: true } : c)),
    );
    setSelected([]);
    notify(t("deletedToast"));
  };
  const undo = () => {
    const prev = undoStack.at(-1);
    if (!prev) return;
    setRedoStack((s) => [...s, captures]);
    setCaptures(prev);
    setUndoStack((s) => s.slice(0, -1));
  };
  const redo = () => {
    const next = redoStack.at(-1);
    if (!next) return;
    setUndoStack((s) => [...s, captures]);
    setCaptures(next);
    setRedoStack((s) => s.slice(0, -1));
  };
  const refine = (id: number) => {
    const cap = captures.find((c) => c.id === id);
    if (!cap) return;
    setCaptures((cs) =>
      cs.map((c) =>
        c.id === id
          ? {
              ...c,
              frame: clamp(cap.frame + 3, 0, allFrames - 1),
              score: Math.min(99, cap.score + 10),
            }
          : c,
      ),
    );
    notify(t("refinedToast"));
  };
  const startExtraction = () => {
    const n = Math.min(estimates.n, 24);
    const add = Array.from(
      { length: n },
      (_, i): Cap => ({
        id: Date.now() + i,
        frame: clamp(frame + i * 5, 0, allFrames - 1),
        score: 56 + ((i * 17) % 43),
        favorite: false,
        duplicate: i % 13 === 2,
        deleted: false,
        collection: "",
        tag: "tagLandscape",
      }),
    );
    setCaptures((cs) => [...add, ...cs]);
    go("gallery");
    notify(`${n} ${t("extractAdded")}`);
  };
  const startExport = () => {
    if (!alive.length) return;
    setProgress(0);
    setPaused(false);
    setLayer("report");
  };
  const applyPreset = (presetKey: string) => {
    setPreset(t(presetKey));
    setLayer(null);
    if (presetKey === "archive") setFormat("PNG");
    else setFormat("JPEG");
    if (presetKey === "youtube") setCrop("16:9");
    if (presetKey === "square") setCrop("1:1");
    if (presetKey === "portrait") setCrop("9:16");
  };
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(
      () => setFrame((f) => (f >= allFrames - 1 ? 0 : f + 1)),
      Math.max(40, 1000 / (30 * speed)),
    );
    return () => window.clearInterval(id);
  }, [playing, speed]);
  useEffect(() => {
    if (progress === null || paused) return;
    if (progress >= 100) return;
    timer.current = window.setTimeout(
      () => setProgress((p) => (p === null ? null : Math.min(100, p + 18))),
      240,
    );
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [progress, paused]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const typing =
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setLayer((v) => (v === "commands" ? null : "commands"));
        setCommandQuery("");
        return;
      }
      if (e.key === "Escape") {
        setLayer(null);
        setLightbox(null);
        setPlaying(false);
        return;
      }
      if (typing) return;
      if (tab === "studio") {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          step(e.shiftKey ? -10 : -1);
        }
        if (e.key === "ArrowRight") {
          e.preventDefault();
          step(e.shiftKey ? 10 : 1);
        }
        if (e.key === " " || e.key.toLowerCase() === "c") {
          e.preventDefault();
          addCapture();
        }
        if (e.key.toLowerCase() === "k") setPlaying((v) => !v);
        if (e.key.toLowerCase() === "m") addMarker();
        if (e.key.toLowerCase() === "i") setRangePoint("a");
        if (e.key.toLowerCase() === "o") setRangePoint("b");
        if (e.key.toLowerCase() === "j") {
          setPlaying(true);
          setSpeed(0.5);
        }
        if (e.key.toLowerCase() === "l") {
          setPlaying(true);
          setSpeed(1.5);
        }
      }
      if (tab === "gallery" && (e.key === "Delete" || e.key === "Backspace"))
        deleteSelected();
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      }
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "a" &&
        tab === "gallery"
      ) {
        e.preventDefault();
        setSelected(visibleCaps.map((c) => c.id));
      }
      if (lightbox && e.key === "ArrowLeft") moveLightbox(-1);
      if (lightbox && e.key === "ArrowRight") moveLightbox(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    tab,
    playing,
    speed,
    frame,
    selected,
    captures,
    undoStack,
    redoStack,
    lightbox,
    visibleCaps,
  ]);

  const selectVideo = (idx: number) => {
    setVideoIdx(idx);
    setFrame(145);
    setMode("manual");
    go("studio");
  };
  const renderTop = () => (
    <header className="sticky top-0 z-30 border-b bg-background/90 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-muted text-foreground">
            <Film className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold tracking-tight">
              Photogramme
            </h1>
            <p className="truncate text-xs text-muted-foreground">
              {t(navItems.find((n) => n.key === tab)?.label ?? "studio")}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs text-muted-foreground sm:inline-flex">
            <LockKeyhole className="h-3.5 w-3.5" />
            {t("local")}
          </span>
          <Button
            size="icon"
            variant="ghost"
            aria-label={t("commandPalette")}
            onClick={() => {
              setLayer("commands");
              setCommandQuery("");
            }}
          >
            <Command className="h-4 w-4" />
          </Button>
          {tab === "import" && (
            <Button onClick={() => selectVideo((videoIdx + 1) % videos.length)}>
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">{t("addVideo")}</span>
              <span className="sm:hidden">{t("addVideo")}</span>
            </Button>
          )}
          {tab === "studio" && (
            <Button onClick={() => addCapture()}>
              <ImageIcon className="h-4 w-4" />
              {t("capture")}
            </Button>
          )}
          {tab === "gallery" && (
            <Button onClick={() => setSelected(visibleCaps.map((c) => c.id))}>
              <Check className="h-4 w-4" />
              <span className="hidden sm:inline">{t("selectAll")}</span>
            </Button>
          )}
          {tab === "export" && (
            <Button onClick={startExport}>
              <Download className="h-4 w-4" />
              {t("exportNow")}
            </Button>
          )}
        </div>
      </div>
    </header>
  );
  const renderTabs = () =>
    tab === "import" ? null : (
      <div
        className="mx-auto flex max-w-6xl gap-2 overflow-x-auto px-4 pb-2 pt-3 sm:px-6"
        role="tablist"
        aria-label={t(tab)}
      >
        {subKeys[tab].map((k) => (
          <Button
            key={k}
            size="sm"
            variant={sub === k ? "secondary" : "ghost"}
            role="tab"
            aria-selected={sub === k}
            onClick={() => {
              setSub(k);
              if (tab === "studio")
                window.setTimeout(
                  () =>
                    document
                      .getElementById(`studio-${k}`)
                      ?.scrollIntoView({
                        behavior: reduceMotion ? "auto" : "smooth",
                        block: "start",
                      }),
                  0,
                );
              if (tab === "gallery")
                setFilter(
                  k === "all"
                    ? "all"
                    : k === "favorites"
                      ? "favorites"
                      : k === "trash"
                        ? "trash"
                        : k === "collections"
                          ? `collection:${collections[0]}`
                          : k === "tags"
                            ? "tag:paysage"
                            : filter,
                );
            }}
          >
            {t(k)}
          </Button>
        ))}
      </div>
    );

  const importPage = (
    <div className="mx-auto max-w-5xl space-y-5 px-4 pb-24 pt-4 sm:px-6">
      <div className="grid gap-4 md:grid-cols-[1.05fr_.95fr]">
        <section className="rounded-2xl border bg-card p-5 sm:p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold">{t("addVideo")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("localNotice")}
              </p>
            </div>
            <div className="rounded-xl bg-muted p-3">
              <Upload className="h-5 w-5 text-muted-foreground" />
            </div>
          </div>
          <div className="mt-5 rounded-xl border border-dashed bg-muted/40 p-5 text-center sm:p-7">
            <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-background">
              <FileImage className="h-6 w-6 text-muted-foreground" />
            </div>
            <h3 className="mt-3 font-medium">{t("dropTitle")}</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("dropText")}
            </p>
            <p className="mt-2 text-xs text-muted-foreground">{t("formats")}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button
                variant="outline"
                onClick={() => selectVideo((videoIdx + 1) % videos.length)}
              >
                <FolderOpen className="h-4 w-4" />
                {t("browse")}
              </Button>
              <Button variant="secondary" onClick={() => setShowQueue(true)}>
                <Film className="h-4 w-4" />
                {t("sample")}
              </Button>
            </div>
          </div>
          <div className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-500 dark:text-emerald-400" />
            <span>{t("local")}</span>
            <span>·</span>
            <span>{t("mockCaption")}</span>
          </div>
        </section>
        <section className="rounded-2xl border bg-card p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">{t("queue")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {queue.length} {t("videos").toLowerCase()}
              </p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setShowQueue(true)}
            >
              {t("chooseDemo")}
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
          <div className="mt-4 space-y-2">
            {queue.length ? (
              queue.map((i) => (
                <div
                  key={i}
                  className="flex items-center gap-3 rounded-xl bg-muted/50 p-3"
                >
                  <div className="grid h-10 w-14 shrink-0 place-items-center rounded-lg bg-background">
                    <FrameArt
                      frame={i * 700}
                      className="h-full w-full rounded-lg"
                    />
                  </div>
                  <button
                    className="min-w-0 flex-1 text-left"
                    onClick={() => selectVideo(i)}
                  >
                    <span className="block truncate text-sm font-medium">
                      {videos[i].name}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {videos[i].resolution} · {videos[i].fps.split(" · ")[0]}
                    </span>
                  </button>
                  <span className="rounded-full bg-background px-2 py-1 text-xs text-muted-foreground">
                    {i === videoIdx ? t("ready") : t("queued")}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("remove")}
                    onClick={() => setQueue((q) => q.filter((v) => v !== i))}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              ))
            ) : (
              <p className="rounded-xl bg-muted/40 px-4 py-8 text-center text-sm text-muted-foreground">
                {t("noQueue")}
              </p>
            )}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">{t("queueNote")}</p>
        </section>
      </div>
      <section className="rounded-2xl border bg-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{t("metadata")}</h2>
            <p className="mt-1 truncate text-sm text-muted-foreground">
              {video.name}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => selectVideo(videoIdx)}
          >
            <Film className="h-4 w-4" />
            {t("open")}
          </Button>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["resolution", video.resolution],
            ["frameRate", video.fps],
            ["duration", video.duration],
            ["codec", video.codec],
            ["bitrate", video.bitrate],
            ["rotation", "0°"],
            ["color", video.color],
            ["fileSize", video.size],
          ].map(([k, v]) => (
            <div key={k} className="rounded-xl bg-muted/50 p-3">
              <p className="text-xs text-muted-foreground">{t(k)}</p>
              <p className="mt-1 text-sm font-medium tabular-nums">
                {k === "fileSize" ? formatSize(v) : v}
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );

  const playhead = (f: number) => setFrame(clamp(f, 0, allFrames - 1));
  const studioPage = (
    <div className="mx-auto max-w-6xl space-y-4 px-4 pb-24 pt-2 sm:px-6">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(280px,.8fr)]">
        <section className="min-w-0 space-y-3">
          <div className="relative aspect-video overflow-hidden rounded-2xl bg-muted">
            <FrameArt
              frame={frame}
              className="h-full w-full"
              sharp={Math.max(22, 65 + Math.sin(frame / 35) * 28)}
            />
            {overlays.thirds && (
              <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                <div className="col-span-1 row-span-3 border-r border-white/60" />
                <div className="col-span-1 row-span-3 border-r border-white/60" />
                <div className="col-span-1 row-span-3" />
              </div>
            )}
            {overlays.center && (
              <div className="pointer-events-none absolute inset-0 grid place-items-center">
                <div className="h-8 w-8 rounded-full border border-white/80" />
              </div>
            )}
            {overlays.safe && (
              <div className="pointer-events-none absolute inset-[8%] rounded-lg border border-dashed border-white/70" />
            )}
            {overlays.hist && (
              <div className="absolute left-3 top-3 flex h-16 w-28 items-end gap-1 rounded-lg bg-background/75 p-2 backdrop-blur">
                {Array.from({ length: 18 }, (_, i) => (
                  <i
                    key={i}
                    className="flex-1 rounded-t-sm bg-muted-foreground/60"
                    style={{ height: `${18 + ((i * 17 + frame) % 65)}%` }}
                  />
                ))}
              </div>
            )}
            <span className="absolute left-3 top-3 rounded-full bg-background/80 px-2.5 py-1 text-xs backdrop-blur">
              <LockKeyhole className="mr-1 inline h-3 w-3" />
              {t("mock")}
            </span>
            <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
              <span className="truncate rounded-lg bg-background/80 px-2.5 py-1 text-xs backdrop-blur">
                {video.name}
              </span>
              <SharpBadge
                score={Math.round(63 + 30 * Math.abs(Math.sin(frame / 39)))}
                t={t}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="font-mono text-lg font-semibold tabular-nums tracking-tight">
              {formatTc(frame)}
            </span>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("prevKey")}
                onClick={() => stepKey(-1)}
              >
                <ChevronLeft className="h-4 w-4" />
                <span className="sr-only">{t("prevKey")}</span>
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("prev10")}
                onClick={() => step(-10)}
              >
                <RotateCcw className="h-4 w-4" />
                <span className="sr-only">{t("prev10")}</span>
              </Button>
              <Button
                variant="secondary"
                size="icon"
                aria-label={playing ? t("pause") : t("play")}
                onClick={() => setPlaying((v) => !v)}
              >
                {playing ? (
                  <Pause className="h-4 w-4" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("next10")}
                onClick={() => step(10)}
              >
                <RotateCw className="h-4 w-4" />
                <span className="sr-only">{t("next10")}</span>
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("nextKey")}
                onClick={() => stepKey(1)}
              >
                <ChevronRight className="h-4 w-4" />
                <span className="sr-only">{t("nextKey")}</span>
              </Button>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">
                {t("speed")}
              </span>
              <select
                className="h-9 rounded-lg border bg-background px-2 text-sm"
                value={speed}
                onChange={(e) => setSpeed(Number(e.target.value))}
                aria-label={t("speed")}
              >
                {[0.1, 0.25, 0.5, 1, 1.5, 2].map((n) => (
                  <option key={n} value={n}>
                    {n}×
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex items-center gap-3 rounded-xl border bg-card px-3 py-2">
            <span className="shrink-0 text-xs text-muted-foreground">
              {t("timeline")}
            </span>
            <input
              className="w-full accent-primary"
              type="range"
              min="0"
              max={allFrames - 1}
              value={frame}
              onChange={(e) => playhead(Number(e.target.value))}
              aria-label={t("timeline")}
            />
            <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
              {formatTc(allFrames - 1)}
            </span>
          </div>
          <div className="relative overflow-hidden rounded-xl border bg-card p-2">
            <div className="flex h-16 gap-1 overflow-hidden rounded-lg">
              {Array.from({ length: 10 }, (_, i) => {
                const f = Math.round((i * (allFrames - 1)) / 9);
                return (
                  <button
                    key={i}
                    className={`min-w-0 flex-1 overflow-hidden rounded-md ${Math.abs(frame - f) < 160 ? "ring-2 ring-primary" : ""}`}
                    onClick={() => playhead(f)}
                    aria-label={`${t("frame")} ${formatTc(f)}`}
                  >
                    <FrameArt frame={f} className="h-full w-full" sharp={70} />
                  </button>
                );
              })}
            </div>
            <div className="mt-2 flex h-1.5 overflow-hidden rounded-full">
              {Array.from({ length: 24 }, (_, i) => (
                <i
                  key={i}
                  className={`flex-1 ${i % 5 === 0 ? "bg-amber-500 dark:bg-amber-400" : "bg-emerald-500 dark:bg-emerald-400"}`}
                />
              ))}
            </div>
            <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
              <span>{t("thermal")}</span>
              <button
                className={snap ? "text-foreground" : "text-muted-foreground"}
                onClick={() => setSnap((v) => !v)}
              >
                {t("snap")} · {snap ? t("ready") : t("done")}
              </button>
            </div>
          </div>
        </section>
        <aside className="space-y-4">
          <section
            id="studio-extraction"
            className="rounded-2xl border bg-card p-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">{t("extraction")}</h2>
              <span className="text-xs text-muted-foreground">
                {ranges.filter((r) => r.on).length} {t("selectedRanges")}
              </span>
            </div>
            <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
              {modes.map((m) => (
                <button
                  key={m}
                  className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium ${mode === m ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
                  onClick={() => setMode(m)}
                >
                  {t(m)}
                </button>
              ))}
            </div>
            <p className="mt-3 min-h-10 text-sm text-muted-foreground">
              {t(
                modeHelpKeys[mode as keyof typeof modeHelpKeys] ??
                  "modeManualHelp",
              )}
            </p>
            {mode === "interval" && (
              <div className="mt-3">
                <div className="flex items-center gap-2">
                  <input
                    className="h-10 w-24 rounded-lg border bg-background px-3 font-mono tabular-nums"
                    type="number"
                    min="0.01"
                    step="0.01"
                    defaultValue="2.00"
                    aria-label={t("interval")}
                  />
                  <span className="text-sm text-muted-foreground">
                    {t("seconds")}
                  </span>
                </div>
              </div>
            )}
            {mode === "fixedCount" && (
              <div className="mt-3 flex items-center justify-between gap-2">
                <span className="text-sm text-muted-foreground">
                  {t("evenly")}
                </span>
                <input
                  className="h-10 w-20 rounded-lg border bg-background px-3 text-right font-mono"
                  type="number"
                  min="1"
                  max="1000"
                  defaultValue="24"
                  aria-label={t("fixedCount")}
                />
              </div>
            )}
            {mode === "scenes" && (
              <div className="mt-3">
                <label className="flex justify-between text-sm">
                  <span>{t("sensitivity")}</span>
                  <span className="tabular-nums">55 %</span>
                </label>
                <input
                  className="mt-1 w-full accent-primary"
                  type="range"
                  min="1"
                  max="100"
                  defaultValue="55"
                  aria-label={t("sensitivity")}
                />
              </div>
            )}
            {mode === "best" && (
              <div className="mt-3 flex items-center justify-between text-sm">
                <span>{t("segments")}</span>
                <input
                  className="h-10 w-20 rounded-lg border bg-background px-3 text-right font-mono"
                  type="number"
                  defaultValue="12"
                  min="1"
                  aria-label={t("segments")}
                />
              </div>
            )}
            <div className="mt-4 grid grid-cols-3 divide-x rounded-xl bg-muted/60 py-3 text-center">
              <div>
                <b className="block text-base tabular-nums">{estimates.n}</b>
                <span className="text-xs text-muted-foreground">
                  {t("estimateCount")}
                </span>
              </div>
              <div>
                <b className="block text-base tabular-nums">
                  {(estimates.n * 1.7).toFixed(0)} Mo
                </b>
                <span className="text-xs text-muted-foreground">
                  {t("estimatedSize")}
                </span>
              </div>
              <div>
                <b className="block text-base tabular-nums">{estimates.time}</b>
                <span className="text-xs text-muted-foreground">
                  {t("estimatedTime")}
                </span>
              </div>
            </div>
            <Button className="mt-3 w-full" onClick={startExtraction}>
              <Sparkles className="h-4 w-4" />
              {t("runExtraction")}
            </Button>
            <p className="mt-2 text-center text-xs text-muted-foreground">
              {t("mockCaption")}
            </p>
          </section>
          <section className="rounded-2xl border bg-card p-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">{t("overlays")}</h2>
              <span className="text-xs text-muted-foreground">
                {t("local")}
              </span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {[
                ["thirds", "thirds"],
                ["center", "center"],
                ["safe", "safeArea"],
                ["hist", "histogram"],
              ].map(([key, label]) => (
                <button
                  key={key}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm ${overlays[key as keyof typeof overlays] ? "bg-muted" : ""}`}
                  onClick={() =>
                    setOverlays((o) => ({
                      ...o,
                      [key]: !o[key as keyof typeof o],
                    }))
                  }
                >
                  <span
                    className={`grid h-5 w-5 place-items-center rounded-full border ${overlays[key as keyof typeof overlays] ? "bg-primary text-primary-foreground" : ""}`}
                  >
                    {overlays[key as keyof typeof overlays] ? (
                      <Check className="h-3 w-3" />
                    ) : null}
                  </span>
                  {t(label)}
                </button>
              ))}
            </div>
          </section>
          <section
            id="studio-analysis"
            className="rounded-2xl border bg-card p-4"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="font-semibold">{t("analysis")}</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("curve")}
                </p>
              </div>
              <SharpBadge
                score={Math.round(63 + 30 * Math.abs(Math.sin(frame / 39)))}
                t={t}
              />
            </div>
            <svg
              className="mt-3 h-24 w-full"
              viewBox="0 0 240 72"
              role="img"
              aria-label={t("curve")}
            >
              <path
                d="M0 61H240M0 36H240M0 11H240"
                stroke="var(--border)"
                stroke-width="1"
              />
              <path
                d="M0 57 C14 55 18 42 28 45 S45 61 54 48 S65 18 77 25 S88 50 99 40 S113 54 124 39 S141 13 151 20 S168 53 179 36 S193 45 204 23 S223 20 240 10"
                fill="none"
                stroke="var(--foreground)"
                stroke-width="2.5"
                stroke-linecap="round"
              />
              <circle cx="151" cy="20" r="4" fill="var(--foreground)" />
            </svg>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <div className="overflow-hidden rounded-xl border">
                <div className="flex justify-between px-2 py-1.5 text-xs">
                  <span>{t("compareBest")}</span>
                  <b className="tabular-nums">
                    {Math.min(
                      99,
                      Math.round(70 + 20 * Math.abs(Math.sin(frame / 31))),
                    )}
                    /100
                  </b>
                </div>
                <FrameArt
                  frame={Math.max(0, frame - 3)}
                  className="aspect-video w-full"
                />
              </div>
              <div className="overflow-hidden rounded-xl border">
                <div className="flex justify-between px-2 py-1.5 text-xs">
                  <span>{t("compareSoft")}</span>
                  <b className="tabular-nums">
                    {Math.max(
                      14,
                      Math.round(38 + 18 * Math.abs(Math.cos(frame / 23))),
                    )}
                    /100
                  </b>
                </div>
                <FrameArt
                  frame={frame}
                  className="aspect-video w-full"
                  sharp={32}
                />
              </div>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {t("mockCaption")}
            </p>
          </section>
          <section
            id="studio-ranges"
            className="rounded-2xl border bg-card p-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">{t("ranges")}</h2>
              <Button size="sm" variant="outline" onClick={addRange}>
                <Plus className="h-4 w-4" />
                {t("addRange")}
              </Button>
            </div>
            <div className="mt-3 space-y-2">
              {ranges.map((r, i) => (
                <div
                  key={i}
                  className={`flex items-center gap-3 rounded-xl p-2.5 ${activeRange === i ? "bg-muted" : ""}`}
                >
                  <button
                    className={`h-5 w-5 rounded-full border ${r.on ? "border-primary bg-primary" : "border-muted-foreground"}`}
                    aria-label={t("range")}
                    onClick={() =>
                      setRanges((rs) =>
                        rs.map((x, j) => (j === i ? { ...x, on: !x.on } : x)),
                      )
                    }
                  />
                  <button
                    className="min-w-0 flex-1 text-left"
                    onClick={() => setActiveRange(i)}
                  >
                    <span className="block text-sm font-medium">
                      {t("range")} {i + 1}
                    </span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {formatTc(r.a)} — {formatTc(r.b)}
                    </span>
                  </button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("remove")}
                    onClick={() =>
                      setRanges((rs) => rs.filter((_, j) => j !== i))
                    }
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
          </section>
          <section id="studio-marks" className="rounded-2xl border bg-card p-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">{t("marks")}</h2>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  setMarkers((ms) => [
                    ...ms,
                    { frame, name: `${t("marks")} ${ms.length + 1}` },
                  ])
                }
              >
                <Plus className="h-4 w-4" />
                {t("addMark")}
              </Button>
            </div>
            <div className="mt-2 space-y-1">
              {markers.map((m, i) => (
                <button
                  key={i}
                  onClick={() => playhead(m.frame)}
                  className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-muted"
                >
                  <span className="h-2.5 w-2.5 shrink-0 rounded-sm bg-primary" />
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {m.name}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {formatTc(m.frame)}
                  </span>
                </button>
              ))}
            </div>
          </section>
        </aside>
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card px-3 py-2 text-xs text-muted-foreground">
        <LockKeyhole className="h-4 w-4 text-emerald-500 dark:text-emerald-400" />
        {t("localOnly")}
        <span>·</span>
        {t("nativeNote")}
      </div>
    </div>
  );

  const galleryPage = (
    <div className="mx-auto max-w-6xl space-y-4 px-4 pb-24 pt-3 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-[180px] flex-1 sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            className="h-10 w-full rounded-xl border bg-background pl-9 pr-3 text-sm"
            placeholder={t("search")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={t("search")}
          />
        </div>
        <div className="flex items-center gap-2">
          <select
            className="h-10 rounded-xl border bg-background px-3 text-sm"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            aria-label={t("sortBy")}
          >
            <option value="timecode">{t("timecode")}</option>
            <option value="sharpness">{t("sharpnessSort")}</option>
            <option value="similarity">{t("similarity")}</option>
          </select>
          <Button
            variant={selected.length ? "secondary" : "outline"}
            size="sm"
            onClick={() =>
              setSelected(selected.length ? [] : visibleCaps.map((c) => c.id))
            }
          >
            <Check className="h-4 w-4" />
            {selected.length
              ? `${selected.length} ${t("selected")}`
              : t("select")}
          </Button>
        </div>
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {[
          ["all", t("all")],
          ["favorites", t("favorites")],
          ["duplicates", t("duplicates")],
          ["trash", t("trash")],
          ...collections.map((c) => [`collection:${c}`, t(c)]),
        ].map(([k, label]) => (
          <button
            key={k}
            className={`shrink-0 rounded-full px-3 py-1.5 text-sm ${filter === k ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
            onClick={() => setFilter(k)}
          >
            {label}
          </button>
        ))}
      </div>
      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card px-3 py-2">
          <span className="flex-1 text-sm font-medium">
            {selected.length} {t("selected")}
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={undo}
            disabled={!undoStack.length}
          >
            <RotateCcw className="h-4 w-4" />
            {t("undo")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={redo}
            disabled={!redoStack.length}
          >
            <RotateCw className="h-4 w-4" />
            {t("redo")}
          </Button>
          <Button variant="destructive" size="sm" onClick={deleteSelected}>
            <Trash2 className="h-4 w-4" />
            {t("delete")}
          </Button>
        </div>
      )}
      {visibleCaps.length === 0 ? (
        <div className="rounded-2xl border bg-card py-16 text-center text-sm text-muted-foreground">
          {t("noCaptures")}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {visibleCaps.map((c) => (
            <article
              key={c.id}
              className={`group overflow-hidden rounded-xl border bg-card ${selected.includes(c.id) ? "ring-2 ring-primary" : ""}`}
            >
              <div
                role="button"
                tabIndex={0}
                className="relative block aspect-[4/3] w-full cursor-pointer overflow-hidden bg-muted"
                onClick={() => setLightbox(c.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setLightbox(c.id);
                  }
                }}
                aria-label={`${t("lightbox")} ${formatTc(c.frame)}`}
              >
                <FrameArt
                  frame={c.frame}
                  className="h-full w-full transition-opacity group-hover:opacity-90"
                  sharp={c.score}
                />
                <span className="absolute bottom-2 left-2">
                  <SharpBadge score={c.score} t={t} />
                </span>
                <span className="absolute bottom-2 right-2 rounded bg-background/80 px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
                  {formatTc(c.frame)}
                </span>
                {c.duplicate && (
                  <span className="absolute left-2 top-2 rounded bg-destructive px-1.5 py-0.5 text-[10px] text-destructive-foreground">
                    {t("duplicateBadge")}
                  </span>
                )}
                <button
                  className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full bg-background/80"
                  aria-label={c.favorite ? t("unfavorite") : t("favorite")}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleFavorite(c.id);
                  }}
                >
                  <Star
                    className={`h-4 w-4 ${c.favorite ? "fill-amber-400 dark:fill-amber-300 text-amber-500 dark:text-amber-400" : ""}`}
                  />
                </button>
                <button
                  className="absolute left-2 top-2 grid h-6 w-6 place-items-center rounded-full border bg-background/80"
                  aria-label={t("select")}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelected((s) =>
                      s.includes(c.id)
                        ? s.filter((id) => id !== c.id)
                        : [...s, c.id],
                    );
                  }}
                >
                  {selected.includes(c.id) && <Check className="h-4 w-4" />}
                </button>
              </div>
              <div className="flex items-center justify-between gap-1 p-2">
                <span className="truncate text-xs text-muted-foreground">
                  {t(c.tag)}
                </span>
                <div className="flex shrink-0 items-center">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    aria-label={t("refine")}
                    onClick={() => refine(c.id)}
                  >
                    <WandSparkles className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    aria-label={t("delete")}
                    onClick={() => {
                      setSelected([c.id]);
                      setCaptures((cs) =>
                        cs.map((x) =>
                          x.id === c.id ? { ...x, deleted: true } : x,
                        ),
                      );
                      notify(t("deletedToast"));
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
        <span>
          {visibleCaps.length} / {alive.length} · {t("captures").toLowerCase()}
        </span>
        <span>
          10 000 {t("captures").toLowerCase()} · {t("mock")}
        </span>
      </div>
    </div>
  );

  const formats = ["JPEG", "PNG", "WebP", "AVIF", "HEIF"];
  const exportPage = (
    <div className="mx-auto grid max-w-6xl gap-4 px-4 pb-24 pt-3 lg:grid-cols-[minmax(0,1.3fr)_minmax(280px,.7fr)] sm:px-6">
      <section className="space-y-4">
        <div className="rounded-2xl border bg-card p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold">{t("presets")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {preset || t("webLight")}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setLayer("preset")}
            >
              <Plus className="h-4 w-4" />
              {t("savePreset")}
            </Button>
          </div>
          <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
            {[
              ["webLight", "webLight"],
              ["printQuality", "printQuality"],
              ["archive", "archive"],
              ["social", "social"],
              ["youtube", "youtube"],
              ["square", "square"],
              ["portrait", "portrait"],
            ].map(([key, label]) => (
              <button
                key={key}
                className={`shrink-0 rounded-xl border px-3 py-2 text-left text-xs ${preset === t(key) ? "bg-muted ring-1 ring-primary" : ""}`}
                onClick={() => applyPreset(key)}
              >
                <span className="block font-medium">{t(label)}</span>
              </button>
            ))}
          </div>
        </div>
        {sub === "format" || sub === "defaultExport" ? (
          <div className="rounded-2xl border bg-card p-4">
            <h2 className="font-semibold">{t("format")}</h2>
            <div className="mt-3 grid grid-cols-5 gap-2">
              {formats.map((f) => (
                <button
                  key={f}
                  className={`rounded-xl border py-3 text-sm font-semibold ${format === f ? "bg-primary text-primary-foreground" : "bg-background"}`}
                  onClick={() => setFormat(f)}
                >
                  {f}
                  <span className="mt-1 block text-[10px] font-normal opacity-70">
                    {f === "PNG"
                      ? t("lossless")
                      : f === "AVIF"
                        ? "Android 14+"
                        : ""}
                  </span>
                </button>
              ))}
            </div>
            <div className="mt-4 flex items-center justify-between gap-4">
              <label className="text-sm">{t("quality")}</label>
              <span className="text-sm tabular-nums">{quality} %</span>
            </div>
            <input
              className="mt-1 w-full accent-primary"
              type="range"
              min="1"
              max="100"
              value={quality}
              onChange={(e) => setQuality(Number(e.target.value))}
              aria-label={t("quality")}
            />
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                variant={includeMeta ? "secondary" : "outline"}
                size="sm"
                onClick={() => setIncludeMeta((v) => !v)}
              >
                <ShieldCheck className="h-4 w-4" />
                {includeMeta ? t("injectExif") : t("purgeExif")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSub("contactSheet")}
              >
                <Layers className="h-4 w-4" />
                {t("contactSheet")}
              </Button>
            </div>
          </div>
        ) : null}
        {sub === "dimensions" && (
          <div className="rounded-2xl border bg-card p-4">
            <h2 className="font-semibold">
              {t("dimensions")} · {t("crop")}
            </h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {["Original", "16:9", "1:1", "9:16", "4:3", "Libre"].map((x) => (
                <button
                  key={x}
                  className={`rounded-full px-3 py-1.5 text-sm ${crop === x ? "bg-primary text-primary-foreground" : "bg-muted"}`}
                  onClick={() => setCrop(x)}
                >
                  {x === "Original"
                    ? t("original")
                    : x === "Libre"
                      ? t("free")
                      : x}
                </button>
              ))}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3">
              {[
                [t("width"), "1920"],
                [t("height"), "1080"],
              ].map(([l, v]) => (
                <label key={l} className="text-xs text-muted-foreground">
                  {l}
                  <input
                    className="mt-1 h-10 w-full rounded-lg border bg-background px-3 text-sm text-foreground"
                    defaultValue={v}
                    inputMode="numeric"
                  />
                </label>
              ))}
            </div>
            <div className="mt-4 flex items-center justify-between rounded-xl bg-muted/50 p-3">
              <span className="text-sm">{t("automatic")}</span>
              <input
                type="checkbox"
                defaultChecked
                aria-label={t("automatic")}
              />
            </div>
          </div>
        )}
        {sub === "rotate" && (
          <div className="rounded-2xl border bg-card p-4">
            <h2 className="font-semibold">{t("rotate")}</h2>
            <div className="mt-3 flex gap-2">
              {["0°", "90°", "180°", "270°"].map((x) => (
                <Button
                  key={x}
                  variant="outline"
                  onClick={(e) => e.currentTarget.classList.toggle("bg-muted")}
                >
                  <RotateCw className="h-4 w-4" />
                  {x}
                </Button>
              ))}
            </div>
            <div className="mt-4 space-y-3">
              {[
                ["flipH", "flipH"],
                ["flipV", "flipV"],
                ["brightness", "brightness"],
                ["contrast", "contrast"],
                ["softSharpen", "softSharpen"],
                ["deinterlace", "deinterlace"],
              ].map(([k, l]) => (
                <label
                  key={k}
                  className="flex items-center justify-between gap-3 text-sm"
                >
                  {t(l)}
                  <input
                    type={
                      k.includes("flip") || k === "deinterlace"
                        ? "checkbox"
                        : "range"
                    }
                    min="0"
                    max="100"
                    defaultValue="0"
                  />
                </label>
              ))}
            </div>
          </div>
        )}
        {sub === "naming" && (
          <div className="rounded-2xl border bg-card p-4">
            <h2 className="font-semibold">{t("naming")}</h2>
            <label className="mt-3 block text-sm">
              {t("template")}
              <input
                className="mt-1 h-10 w-full rounded-lg border bg-background px-3 font-mono text-sm"
                value={nameTemplate}
                onChange={(e) => setNameTemplate(e.target.value)}
              />
            </label>
            <p className="mt-3 text-xs text-muted-foreground">{t("preview")}</p>
            <p className="mt-1 break-all rounded-lg bg-muted/50 p-3 font-mono text-sm">
              {nameTemplate
                .replace("{video}", video.name.replace(/\.[^.]+$/, ""))
                .replace("{temps}", formatTc(frame).replaceAll(":", "-"))
                .replace("{index}", "001")}
              .{format.toLowerCase() === "jpeg" ? "jpg" : format.toLowerCase()}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {[
                "{video}",
                "{temps}",
                "{frame}",
                "{index}",
                "{date}",
                "{score}",
                "{format}",
              ].map((x) => (
                <button
                  key={x}
                  className="rounded-md bg-muted px-2 py-1 font-mono text-xs"
                  onClick={() => setNameTemplate((v) => v + x)}
                >
                  {x}
                </button>
              ))}
            </div>
          </div>
        )}
        {sub === "metadata" && (
          <div className="rounded-2xl border bg-card p-4">
            <h2 className="font-semibold">{t("metadata")}</h2>
            <div className="mt-3 flex gap-2">
              {[
                [true, "injectExif"],
                [false, "purgeExif"],
              ].map(([v, k]) => (
                <Button
                  key={String(v)}
                  variant={includeMeta === v ? "secondary" : "outline"}
                  onClick={() => setIncludeMeta(Boolean(v))}
                >
                  {t(String(k))}
                </Button>
              ))}
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {[
                ["date", true],
                ["timecodeTag", true],
                ["source", true],
                ["gps", false],
              ].map(([k, v]) => (
                <label
                  key={String(k)}
                  className="flex items-center gap-2 rounded-lg bg-muted/50 p-3 text-sm"
                >
                  <input
                    type="checkbox"
                    defaultChecked={Boolean(v)}
                    disabled={k === "gps"}
                  />
                  {t(String(k))}
                </label>
              ))}
            </div>
          </div>
        )}
        {sub === "contactSheet" && (
          <div className="rounded-2xl border bg-card p-4">
            <h2 className="font-semibold">{t("contactSheet")}</h2>
            <div className="mt-3 grid grid-cols-2 gap-3">
              {[
                ["columns", "4"],
                ["margins", "8 px"],
              ].map(([k, v]) => (
                <label key={k} className="text-sm">
                  {t(k)}
                  <input
                    className="mt-1 h-10 w-full rounded-lg border bg-background px-3"
                    defaultValue={v}
                  />
                </label>
              ))}
            </div>
            <label className="mt-3 flex items-center gap-2 text-sm">
              <input type="checkbox" defaultChecked />
              {t("includeTimecode")}
            </label>
            <div className="mt-4 grid grid-cols-4 gap-1 rounded-lg bg-muted p-2 text-foreground">
              {alive.slice(0, 8).map((c) => (
                <div key={c.id} className="min-w-0">
                  <FrameArt frame={c.frame} className="aspect-video w-full" />
                  <span className="block truncate text-[9px]">
                    {formatTc(c.frame)}
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-3 flex gap-2">
              <Button variant="outline" onClick={() => setSub("contactSheet")}>
                <ImageIcon className="h-4 w-4" />
                {t("animatedGif")}
              </Button>
              <Button variant="outline">
                <FileImage className="h-4 w-4" />
                {t("pdf")}
              </Button>
            </div>
          </div>
        )}
      </section>
      <aside className="space-y-4">
        <div className="rounded-2xl border bg-card p-4">
          <h2 className="font-semibold">{t("preview")}</h2>
          <div className="mt-3 overflow-hidden rounded-xl">
            <FrameArt frame={frame} className="aspect-video w-full" />
          </div>
          <div className="mt-3 flex justify-between gap-3 text-sm">
            <span className="truncate">{video.name}</span>
            <span className="shrink-0 font-mono text-xs text-muted-foreground">
              {formatTc(frame)}
            </span>
          </div>
          <div className="mt-2 flex justify-between text-xs text-muted-foreground">
            <span>{t("dimensions")}</span>
            <span>{video.resolution}</span>
          </div>
          <div className="mt-1 flex justify-between text-xs text-muted-foreground">
            <span>{t("format")}</span>
            <span>
              {format} · {quality}%
            </span>
          </div>
        </div>
        <div className="rounded-2xl border bg-card p-4">
          <h2 className="font-semibold">{t("estimate")}</h2>
          <div className="mt-3 space-y-2">
            {[
              [t("totalImages"), alive.length],
              [
                t("totalWeight"),
                formatSize(`${(alive.length * 1.7).toFixed(0)} Mo`),
              ],
              [t("elapsed"), "≈ 12 s"],
            ].map(([k, v]) => (
              <div key={String(k)} className="flex justify-between text-sm">
                <span className="text-muted-foreground">{k}</span>
                <span className="tabular-nums">{v}</span>
              </div>
            ))}
          </div>
          <Button
            className="mt-4 w-full"
            onClick={startExport}
            disabled={!alive.length}
          >
            <Download className="h-4 w-4" />
            {t("exportNow")}
          </Button>
          <p className="mt-2 text-center text-xs text-muted-foreground">
            {t("mockCaption")}
          </p>
        </div>
      </aside>
    </div>
  );

  const libraryRows = videos
    .map((v, i) => ({ v, i, type: "video" }))
    .concat([
      {
        v: {
          name: t("sampleWebExport"),
          title: t("sampleWebExport"),
          resolution: "—",
          fps: "—",
          duration: "—",
          codec: "WebP",
          bitrate: "—",
          color: "—",
          size: "31 Mo",
          seed: 2,
        },
        i: 0,
        type: "export",
      },
      {
        v: {
          name: t("sampleContactSheet"),
          title: t("sampleContactSheet"),
          resolution: "—",
          fps: "—",
          duration: "—",
          codec: "PDF",
          bitrate: "—",
          color: "—",
          size: "8,4 Mo",
          seed: 1,
        },
        i: 0,
        type: "export",
      },
    ]);
  const filteredLibrary = libraryRows.filter(
    (x) =>
      (sub === "videos"
        ? x.type === "video"
        : sub === "exports"
          ? x.type === "export"
          : sub === "favorites"
            ? x.i === 0
            : true) && x.v.name.toLowerCase().includes(query.toLowerCase()),
  );
  const libraryPage = (
    <div className="mx-auto max-w-6xl space-y-4 px-4 pb-24 pt-3 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-[180px] flex-1 sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            className="h-10 w-full rounded-xl border bg-background pl-9 pr-3 text-sm"
            placeholder={t("search")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={t("search")}
          />
        </div>
        <div className="flex gap-2">
          <Button
            variant={view === "grid" ? "secondary" : "outline"}
            size="icon"
            aria-label={t("gridView")}
            onClick={() => setView("grid")}
          >
            <Layers className="h-4 w-4" />
          </Button>
          <Button
            variant={view === "table" ? "secondary" : "outline"}
            size="icon"
            aria-label={t("tableView")}
            onClick={() => setView("table")}
          >
            <ListFilter className="h-4 w-4" />
          </Button>
        </div>
      </div>
      {view === "grid" ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {filteredLibrary.map(({ v, i, type }, n) => (
            <button
              key={v.name}
              className="overflow-hidden rounded-2xl border bg-card text-left"
              onClick={() => (type === "video" ? selectVideo(i) : go("export"))}
            >
              <div className="relative">
                <FrameArt frame={n * 510} className="aspect-video w-full" />
                <span className="absolute left-2 top-2 rounded-full bg-background/80 px-2 py-1 text-[10px]">
                  {type === "video" ? t("video") : t("exports")}
                </span>
                {i === 0 && (
                  <Star className="absolute right-2 top-2 h-4 w-4 fill-amber-400 dark:fill-amber-300 text-amber-500 dark:text-amber-400" />
                )}
              </div>
              <div className="p-3">
                <span className="block truncate text-sm font-medium">
                  {v.name}
                </span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  {displayDate(i === 0 ? 23 : 21)} ·{" "}
                  {type === "video"
                    ? `${i === 0 ? 30 : 18} ${t("capturesCount")}`
                    : formatSize(v.size)}
                </span>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border bg-card">
          <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-3 border-b px-4 py-3 text-xs font-medium text-muted-foreground">
            <span>{t("projects")}</span>
            <span>{t("date")}</span>
            <span>{t("captures")}</span>
          </div>
          {filteredLibrary.map(({ v, i, type }, n) => (
            <button
              key={v.name}
              className="grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 border-b px-4 py-3 text-left last:border-0 hover:bg-muted/50"
              onClick={() => (type === "video" ? selectVideo(i) : go("export"))}
            >
              <span className="flex min-w-0 items-center gap-3">
                <FrameArt
                  frame={n * 510}
                  className="h-10 w-16 shrink-0 rounded-md"
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">
                    {v.name}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {type === "video" ? v.resolution : formatSize(v.size)}
                  </span>
                </span>
              </span>
              <span className="text-xs text-muted-foreground">
                {displayDate(23)}
              </span>
              <span className="text-right text-xs tabular-nums">
                {type === "video" ? 30 : "—"}
              </span>
            </button>
          ))}
        </div>
      )}
      <section className="rounded-2xl border bg-card p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-muted-foreground" />
            <h2 className="font-semibold">{t("storage")}</h2>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setStorageProtected(true)}
          >
            {storageProtected ? t("storageGranted") : t("requestPersistence")}
          </Button>
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
          <div className="h-full w-[36%] rounded-full bg-primary" />
        </div>
        <div className="mt-2 flex justify-between text-xs text-muted-foreground">
          <span>
            {formatGigabytes(1.6)} {t("used").toLowerCase()}
          </span>
          <span>
            {formatGigabytes(4.4)} {t("freeSpace").toLowerCase()}
          </span>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setLayer("preset")}
          >
            <FileJson className="h-4 w-4" />
            {t("backup")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setLayer("preset")}
          >
            <Upload className="h-4 w-4" />
            {t("restoreBackup")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setZeroHistory((v) => !v)}
          >
            {t("zeroHistory")} · {zeroHistory ? t("ready") : t("done")}
          </Button>
        </div>
      </section>
    </div>
  );

  const settingsPage = (
    <div className="mx-auto grid max-w-6xl gap-4 px-4 pb-24 pt-3 md:grid-cols-[200px_minmax(0,1fr)] sm:px-6">
      <nav className="hidden space-y-1 md:block" aria-label={t("settings")}>
        {subKeys.settings.map((k) => (
          <button
            key={k}
            className={`flex w-full items-center rounded-lg px-3 py-2 text-left text-sm ${sub === k ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted/50"}`}
            onClick={() => setSub(k)}
          >
            {t(k)}
          </button>
        ))}
      </nav>
      <div className="min-w-0 space-y-4">
        {sub === "general" && (
          <>
            <section className="rounded-2xl border bg-card p-4">
              <h2 className="font-semibold">{t("language")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("workspaceLang")}
              </p>
              <div className="mt-3 rounded-xl bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
                {locale}
              </div>
            </section>
            <section className="rounded-2xl border bg-card p-4">
              <h2 className="font-semibold">{t("theme")}</h2>
              <div className="mt-3 flex flex-wrap gap-2">
                {[
                  ["system", "themeAuto"],
                  ["dark", "dark"],
                  ["light", "light"],
                ].map(([k, v]) => (
                  <button
                    key={k}
                    className={`rounded-full border px-3 py-1.5 text-sm ${theme === k ? "bg-primary text-primary-foreground" : ""}`}
                    onClick={() => setTheme(k)}
                  >
                    {t(v)}
                  </button>
                ))}
              </div>
              <h3 className="mt-4 text-sm font-medium">{t("accent")}</h3>
              <div className="mt-2 flex gap-2">
                {[
                  ["amber", "bg-amber-500 dark:bg-amber-400", "accentAmber"],
                  [
                    "emerald",
                    "bg-emerald-500 dark:bg-emerald-400",
                    "accentEmerald",
                  ],
                  ["ocean", "bg-sky-500 dark:bg-sky-400", "accentOcean"],
                  ["gold", "bg-yellow-500 dark:bg-yellow-400", "accentGold"],
                ].map(([k, c, label]) => (
                  <button
                    key={k}
                    className={`h-8 w-8 rounded-full ${c} ${accent === k ? "ring-2 ring-offset-2 ring-primary" : ""}`}
                    onClick={() => setAccent(k)}
                    aria-label={t(label)}
                  />
                ))}
              </div>
            </section>
            <section className="rounded-2xl border bg-card p-4">
              <h2 className="font-semibold">{t("accessibility")}</h2>
              <div className="mt-3 space-y-1">
                <label className="flex items-center justify-between py-2 text-sm">
                  {t("highContrast")}
                  <input
                    type="checkbox"
                    checked={highContrast}
                    onChange={(e) => setHighContrast(e.target.checked)}
                  />
                </label>
                <label className="flex items-center justify-between py-2 text-sm">
                  {t("reducedMotion")}
                  <input
                    type="checkbox"
                    checked={reduceMotion}
                    onChange={(e) => setReduceMotion(e.target.checked)}
                  />
                </label>
                <label className="flex items-center justify-between py-2 text-sm">
                  {t("autoSave")}
                  <input type="checkbox" defaultChecked />
                </label>
              </div>
            </section>
          </>
        )}
        {sub === "defaultExport" && (
          <section className="rounded-2xl border bg-card p-4">
            <h2 className="font-semibold">{t("defaultExport")}</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("format")} · {format}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {formats.map((f) => (
                <button
                  key={f}
                  className={`rounded-full px-3 py-1.5 text-sm ${format === f ? "bg-primary text-primary-foreground" : "bg-muted"}`}
                  onClick={() => setFormat(f)}
                >
                  {f}
                </button>
              ))}
            </div>
            <div className="mt-4 flex justify-between text-sm">
              <span>{t("quality")}</span>
              <span>{quality}%</span>
            </div>
            <input
              className="mt-2 w-full accent-primary"
              type="range"
              min="1"
              max="100"
              value={quality}
              onChange={(e) => setQuality(Number(e.target.value))}
            />
          </section>
        )}
        {sub === "extractionSettings" && (
          <section className="rounded-2xl border bg-card p-4">
            <h2 className="font-semibold">{t("extractionSettings")}</h2>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {modes.map((m) => (
                <button
                  key={m}
                  className={`rounded-xl border p-3 text-left text-sm ${mode === m ? "bg-muted ring-1 ring-primary" : ""}`}
                  onClick={() => setMode(m)}
                >
                  {t(m)}
                </button>
              ))}
            </div>
            <div className="mt-4 space-y-3">
              <label className="flex items-center justify-between text-sm">
                {t("dedup")}
                <input type="checkbox" defaultChecked />
              </label>
              <label className="flex items-center justify-between text-sm">
                {t("minSharp")}
                <span>40 / 100</span>
              </label>
              <label className="flex items-center justify-between text-sm">
                {t("rejectBlack")}
                <input type="checkbox" defaultChecked />
              </label>
            </div>
          </section>
        )}
        {sub === "performance" && (
          <section className="rounded-2xl border bg-card p-4">
            <h2 className="font-semibold">{t("performance")}</h2>
            <div className="mt-3 space-y-1">
              {[
                ["decoding", "H.264 · HEVC · VP9"],
                ["workers", t("workerLimit")],
                ["cacheSize", formatSize("512 Mo")],
                ["hardware", t("hardwareAuto")],
              ].map(([k, v]) => (
                <div
                  key={k}
                  className="flex items-center justify-between gap-3 border-b py-3 last:border-0"
                >
                  <span className="text-sm">{t(k)}</span>
                  <span className="text-xs text-muted-foreground">{v}</span>
                </div>
              ))}
            </div>
            <label className="mt-3 flex items-center justify-between text-sm">
              {t("ecoMode")}
              <input type="checkbox" />
            </label>
          </section>
        )}
        {sub === "privacy" && (
          <>
            <section className="rounded-2xl border bg-card p-5">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-emerald-500 dark:text-emerald-400" />
                <h2 className="font-semibold">{t("privacy")}</h2>
              </div>
              <p className="mt-4 text-base font-semibold">{t("zeroBytes")}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("auditDetail")}
              </p>
              <div className="mt-4 rounded-xl bg-muted/50 p-3 font-mono text-xs">
                <span className="text-emerald-500 dark:text-emerald-400 dark:text-emerald-400">
                  {t("networkZero")}
                </span>
              </div>
            </section>
            <section className="rounded-2xl border bg-card p-4">
              <h2 className="font-semibold">{t("storage")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("notSaved")}
              </p>
              <Button
                className="mt-3"
                variant="destructive"
                onClick={() => setLayer("confirm")}
              >
                <Trash2 className="h-4 w-4" />
                {t("purge")}
              </Button>
              <label className="mt-4 flex items-center justify-between border-t pt-4 text-sm">
                {t("zeroHistory")}
                <input
                  type="checkbox"
                  checked={zeroHistory}
                  onChange={(e) => setZeroHistory(e.target.checked)}
                />
              </label>
            </section>
          </>
        )}
        {sub === "application" && (
          <section className="rounded-2xl border bg-card p-4">
            <h2 className="font-semibold">{t("application")}</h2>
            <div className="mt-3 space-y-3">
              {[
                t("share"),
                t("notifications"),
                t("openFiles"),
                t("offlineInstall"),
              ].map((v) => (
                <div
                  key={v}
                  className="flex items-center justify-between gap-3 rounded-xl bg-muted/40 p-3"
                >
                  <span className="text-sm">{v}</span>
                  <span className="rounded-full bg-background px-2 py-1 text-xs text-muted-foreground">
                    {t("nativeNote")}
                  </span>
                </div>
              ))}
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              {t("nativeNote")}
            </p>
          </section>
        )}
        {sub === "about" && (
          <section className="rounded-2xl border bg-card p-6 text-center">
            <div className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-muted">
              <Film className="h-8 w-8" />
            </div>
            <h2 className="mt-3 text-lg font-semibold">Photogramme</h2>
            <p className="mt-1 text-sm text-muted-foreground">{t("mock")}</p>
            <div className="mt-4 rounded-xl bg-muted/50 p-3 text-sm">
              {t("nativeNote")}
            </div>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button variant="outline" onClick={() => setSub("privacy")}>
                <ShieldCheck className="h-4 w-4" />
                {t("privacy")}
              </Button>
              <Button variant="outline" onClick={() => setSub("general")}>
                <CircleHelp className="h-4 w-4" />
                {t("keyboardShortcuts")}
              </Button>
            </div>
            <p className="mt-4 text-xs text-muted-foreground">
              {t("version")} · 0.1.0
            </p>
          </section>
        )}
        <p className="text-xs text-muted-foreground">{t("mockCaption")}</p>
      </div>
    </div>
  );

  const currentPage =
    tab === "import"
      ? importPage
      : tab === "studio"
        ? studioPage
        : tab === "gallery"
          ? galleryPage
          : tab === "export"
            ? exportPage
            : tab === "library"
              ? libraryPage
              : settingsPage;

  const renderLayer = () => {
    if (lightbox !== null) {
      const cap = captures.find((c) => c.id === lightbox);
      if (!cap) return null;
      return (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-background/95 p-3 backdrop-blur-xl"
          role="dialog"
          aria-modal="true"
          aria-label={t("lightbox")}
        >
          <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 py-2">
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("close")}
              onClick={() => setLightbox(null)}
            >
              <X className="h-5 w-5" />
            </Button>
            <span className="font-mono text-sm tabular-nums">
              {formatTc(cap.frame)} ·{" "}
              {alive.findIndex((c) => c.id === cap.id) + 1}/{alive.length}
            </span>
            <div className="flex gap-1">
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("prevFrame")}
                onClick={() => moveLightbox(-1)}
              >
                <ChevronLeft className="h-5 w-5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("nextFrame")}
                onClick={() => moveLightbox(1)}
              >
                <ChevronRight className="h-5 w-5" />
              </Button>
            </div>
          </div>
          <div className="mx-auto flex min-h-0 flex-1 w-full max-w-6xl items-center justify-center">
            <FrameArt
              frame={cap.frame}
              className="max-h-full w-full rounded-2xl object-contain"
              sharp={cap.score}
            />
          </div>
          <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 py-3">
            <SharpBadge score={cap.score} t={t} />
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => toggleFavorite(cap.id)}>
                <Star
                  className={`h-4 w-4 ${cap.favorite ? "fill-amber-400 dark:fill-amber-300 text-amber-500 dark:text-amber-400" : ""}`}
                />
                {cap.favorite ? t("unfavorite") : t("favorite")}
              </Button>
              <Button variant="outline" onClick={() => refine(cap.id)}>
                <WandSparkles className="h-4 w-4" />
                {t("refine")}
              </Button>
              <Button onClick={() => addCapture(cap.frame)}>
                <Download className="h-4 w-4" />
                {t("exportNow")}
              </Button>
            </div>
          </div>
        </div>
      );
    }
    if (showQueue)
      return (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="presentation"
          onClick={() => setShowQueue(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border bg-background p-4 shadow-xl"
            role="dialog"
            aria-modal="true"
            aria-label={t("chooseDemo")}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">{t("chooseDemo")}</h2>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setShowQueue(false)}
                aria-label={t("close")}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="mt-3 space-y-2">
              {videos.map((v, i) => (
                <div
                  key={v.name}
                  className="flex items-center gap-3 rounded-xl bg-muted/50 p-3"
                >
                  <FrameArt frame={i * 700} className="h-12 w-20 rounded-lg" />
                  <div className="min-w-0 flex-1">
                    <b className="block truncate text-sm">{v.name}</b>
                    <span className="text-xs text-muted-foreground">
                      {v.resolution} · {v.fps} · {formatSize(v.size)}
                    </span>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setQueue((q) => (q.includes(i) ? q : [...q, i]));
                      setShowQueue(false);
                      selectVideo(i);
                    }}
                  >
                    {t("open")}
                  </Button>
                </div>
              ))}
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              {t("mockCaption")}
            </p>
          </div>
        </div>
      );
    if (layer === "commands") {
      const commands: [string, () => void][] = [
        [t("openStudio"), () => go("studio")],
        [
          t("newCapture"),
          () => {
            go("studio");
            addCapture();
          },
        ],
        [t("openGallery"), () => go("gallery")],
        [t("startExport"), () => go("export")],
        [t("openSettings"), () => go("settings")],
        [
          t("toggleTheme"),
          () => setTheme((v) => (v === "dark" ? "light" : "dark")),
        ],
      ];
      return (
        <div
          className="fixed inset-0 z-50 bg-black/40 p-4 pt-[12vh]"
          onClick={() => setLayer(null)}
        >
          <div
            className="mx-auto max-w-lg overflow-hidden rounded-2xl border bg-background shadow-xl"
            role="dialog"
            aria-modal="true"
            aria-label={t("commandPalette")}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 border-b px-4">
              <Search className="h-4 w-4 text-muted-foreground" />
              <input
                autoFocus
                className="h-12 flex-1 bg-transparent text-sm outline-none"
                placeholder={t("commandHint")}
                value={commandQuery}
                onChange={(e) => setCommandQuery(e.target.value)}
                aria-label={t("commandPalette")}
              />
              <kbd className="rounded border px-1.5 py-0.5 text-xs text-muted-foreground">
                ESC
              </kbd>
            </div>
            <div className="max-h-72 overflow-y-auto p-2">
              {commands
                .filter(([label]) =>
                  label.toLowerCase().includes(commandQuery.toLowerCase()),
                )
                .map(([label, action]) => (
                  <button
                    key={label}
                    className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm hover:bg-muted"
                    onClick={action}
                  >
                    {label}
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                  </button>
                ))}
            </div>
          </div>
        </div>
      );
    }
    if (layer === "preset")
      return (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setLayer(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t("presets")}
            className="w-full max-w-sm rounded-2xl border bg-background p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">{t("presets")}</h2>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setLayer(null)}
                aria-label={t("close")}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              {t("savePreset")}
            </p>
            <div className="mt-4 space-y-2">
              {["webLight", "printQuality", "archive", "social"].map((p) => (
                <button
                  key={p}
                  className="flex w-full items-center justify-between rounded-xl border px-3 py-3 text-sm hover:bg-muted"
                  onClick={() => applyPreset(p)}
                >
                  {t(p)}
                  <ChevronRight className="h-4 w-4" />
                </button>
              ))}
            </div>
            <Button
              className="mt-4 w-full"
              onClick={() => {
                setPreset(t("webLight"));
                setLayer(null);
                notify(t("presetSaved"));
              }}
            >
              {t("savePreset")}
            </Button>
          </div>
        </div>
      );
    if (layer === "confirm")
      return (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setLayer(null)}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            className="w-full max-w-sm rounded-2xl border bg-background p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="font-semibold">{t("purge")}</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              {t("notSaved")}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setLayer(null)}>
                {t("cancel")}
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  setCaptures([]);
                  setLayer(null);
                  notify(t("done"));
                }}
              >
                {t("confirm")}
              </Button>
            </div>
          </div>
        </div>
      );
    if (layer === "report")
      return (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => {
            if (progress === 100) setLayer(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t("exportReport")}
            className="w-full max-w-md rounded-2xl border bg-background p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">
                  {progress === 100 ? t("exportReport") : t("exportProgress")}
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t("mockCaption")}
                </p>
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("close")}
                onClick={() => setLayer(null)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            {progress !== null && progress < 100 ? (
              <>
                <div className="mt-5 h-2 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-[width]"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <div className="mt-2 flex justify-between text-xs text-muted-foreground">
                  <span>{progress}%</span>
                  <span>
                    {alive.length} {t("totalImages").toLowerCase()}
                  </span>
                </div>
                <div className="mt-4 flex justify-end gap-2">
                  <Button
                    variant="outline"
                    onClick={() => setPaused((v) => !v)}
                  >
                    {paused ? t("resumeExport") : t("pauseExport")}
                  </Button>
                  <Button
                    variant="destructive"
                    onClick={() => {
                      setProgress(null);
                      setLayer(null);
                      notify(t("exportCancelled"));
                    }}
                  >
                    {t("cancelExport")}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="mt-4 grid grid-cols-2 gap-3">
                  {[
                    [t("totalImages"), alive.length],
                    [t("totalWeight"), `${(alive.length * 1.7).toFixed(1)} Mo`],
                    [t("elapsed"), "00:12"],
                    [t("format"), format],
                  ].map(([k, v]) => (
                    <div key={String(k)} className="rounded-xl bg-muted/50 p-3">
                      <span className="text-xs text-muted-foreground">{k}</span>
                      <b className="mt-1 block text-lg tabular-nums">{v}</b>
                    </div>
                  ))}
                </div>
                <div className="mt-4 flex flex-wrap justify-end gap-2">
                  <Button
                    variant="outline"
                    onClick={() => notify(t("folderMock"))}
                  >
                    <FolderOpen className="h-4 w-4" />
                    {t("openFolder")}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => notify(t("permissionMock"))}
                  >
                    <Share2 className="h-4 w-4" />
                    {t("share")}
                  </Button>
                  <Button
                    onClick={() => {
                      setLayer(null);
                      setProgress(null);
                    }}
                  >
                    {t("done")}
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      );
    return null;
  };

  const themeClass =
    theme === "dark" ? "dark" : theme === "light" ? "app-light" : "";
  return (
    <div
      className={`${themeClass} min-h-screen bg-background text-foreground ${reduceMotion ? "reduced-motion" : ""} ${highContrast ? "high-contrast" : ""}`}
      style={{
        fontSize: highContrast ? "1.04rem" : "1rem",
        accentColor: "var(--primary)",
      }}
    >
      {renderTop()}
      {renderTabs()}
      <main className="min-h-[calc(100vh-7rem)]">{currentPage}</main>
      <nav
        className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl"
        aria-label={t("navigation")}
      >
        <div className="mx-auto flex max-w-4xl items-center justify-around px-1 py-2">
          {navItems.map(({ key, icon: Icon, label }) => (
            <button
              key={key}
              className={`flex min-w-0 flex-1 flex-col items-center gap-1 rounded-lg px-1 py-1 text-[10px] sm:text-xs ${tab === key ? "font-semibold text-foreground" : "text-muted-foreground"}`}
              aria-current={tab === key ? "page" : undefined}
              onClick={() => go(key)}
            >
              <Icon className={`h-5 w-5`} />
              <span className="max-w-full truncate">{t(label)}</span>
            </button>
          ))}
        </div>
      </nav>
      {lightbox === null && !showQueue && layer === null && toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 left-1/2 z-50 max-w-[90vw] -translate-x-1/2 rounded-full border bg-popover px-4 py-2 text-sm shadow-lg"
        >
          {toast}
        </div>
      )}
      {renderLayer()}
    </div>
  );
}

export default App;

