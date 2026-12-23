import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  Download,
  FolderPlus,
  Image as ImageIcon,
  Search,
  Share2,
  Star,
  Tag,
  Trash2,
  Undo2,
  WandSparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { CaptureItem, SharpnessMetrics } from '../types/photogramme';
import type { TranslationKey } from '../lib/i18n';
import { formatTimecode } from '../lib/i18n';
import { Button } from './ui/Button';

export interface RefineCandidate {
  timeSec: number;
  frameIndex: number;
  sharpness: SharpnessMetrics;
  dHash: string;
  imageBlob: Blob;
  thumbBlob: Blob;
  previewUrl: string;
}

interface GalleryViewProps {
  t: (key: TranslationKey) => string;
  fps: number;
  activeSubTab: string;
  captures: CaptureItem[];
  selectedIds: string[];
  onChangeSelected: (ids: string[]) => void;
  collections: string[];
  tags: string[];
  onAddCollectionName: (name: string) => void;
  onAddTagName: (name: string) => void;
  onAssignCollection: (ids: string[], collection: string) => void;
  onAssignTag: (ids: string[], tag: string) => void;
  onToggleFavorite: (id: string) => void;
  onTrashCaptures: (ids: string[]) => void;
  onRestoreCaptures: (ids: string[]) => void;
  onEmptyTrash: () => void;
  onQuickExportSingle: (capture: CaptureItem) => void;
  onShareCaptures: (captures: CaptureItem[]) => Promise<void> | void;
  onCopyCapture: (capture: CaptureItem) => void;
  onScanRefine: (
    capture: CaptureItem,
    videoEl: HTMLVideoElement
  ) => Promise<RefineCandidate | null>;
  onCommitRefine: (originalId: string, candidate: RefineCandidate) => void;
  canRefine: boolean;
  activeVideoUrl: string | null;
  onGoToStudio: () => void;
}

export function GalleryView({
  t,
  fps,
  activeSubTab,
  captures,
  selectedIds,
  onChangeSelected,
  collections,
  tags,
  onAddCollectionName,
  onAddTagName,
  onAssignCollection,
  onAssignTag,
  onToggleFavorite,
  onTrashCaptures,
  onRestoreCaptures,
  onEmptyTrash,
  onQuickExportSingle,
  onShareCaptures,
  onCopyCapture,
  onScanRefine,
  onCommitRefine,
  canRefine,
  activeVideoUrl,
  onGoToStudio,
}: GalleryViewProps) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'timecode' | 'sharpness' | 'similarity'>('timecode');
  const [activeCollection, setActiveCollection] = useState<string>('');
  const [activeTag, setActiveTag] = useState<string>('');
  const [newCollectionText, setNewCollectionText] = useState('');
  const [newTagText, setNewTagText] = useState('');
  const [lightboxId, setLightboxId] = useState<string | null>(null);
  const [lightboxZoom, setLightboxZoom] = useState(1);
  const [lightboxPan, setLightboxPan] = useState({ x: 0, y: 0 });
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareZoom, setCompareZoom] = useState(1);
  const [comparePan, setComparePan] = useState({ x: 0, y: 0 });
  const [refineState, setRefineState] = useState<{
    original: CaptureItem;
    scanning: boolean;
    candidate: RefineCandidate | null;
  } | null>(null);
  const refineVideoRef = useRef<HTMLVideoElement | null>(null);

  // Unified touch/pointer gesture refs for Lightbox & Comparator
  const lbContainerRef = useRef<HTMLDivElement | null>(null);
  const lbPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const lbPinchRef = useRef<{
    dist: number;
    startZoom: number;
    midX: number;
    midY: number;
    panX: number;
    panY: number;
  } | null>(null);
  const lbPanStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const lbSwipeRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const lbLastTapRef = useRef<number>(0);

  const cmpPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const cmpPinchRef = useRef<{
    dist: number;
    startZoom: number;
    midX: number;
    midY: number;
    panX: number;
    panY: number;
  } | null>(null);
  const cmpPanStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const cmpLastTapRef = useRef<number>(0);

  const clampLightboxPan = (nextX: number, nextY: number, nextZoom: number) => {
    if (nextZoom <= 1) return { x: 0, y: 0 };
    const el = lbContainerRef.current;
    const w = el?.clientWidth ?? 360;
    const h = el?.clientHeight ?? 480;
    const maxX = ((nextZoom - 1) * w) / 2;
    const maxY = ((nextZoom - 1) * h) / 2;
    return {
      x: Math.max(-maxX, Math.min(maxX, nextX)),
      y: Math.max(-maxY, Math.min(maxY, nextY)),
    };
  };

  const clampComparePan = (nextX: number, nextY: number, nextZoom: number) => {
    if (nextZoom <= 1) return { x: 0, y: 0 };
    const limit = 180 * (nextZoom - 1) + 80;
    return {
      x: Math.max(-limit, Math.min(limit, nextX)),
      y: Math.max(-limit, Math.min(limit, nextY)),
    };
  };

  const visibleCaptures = useMemo(() => {
    let list = captures.filter((c) => (activeSubTab === 'trash' ? c.deleted : !c.deleted));
    if (activeSubTab === 'favorites') list = list.filter((c) => c.favorite);
    if (activeSubTab === 'duplicates') list = list.filter((c) => Boolean(c.duplicateOf));
    if (activeSubTab === 'collections' && activeCollection) {
      list = list.filter((c) => c.collections.includes(activeCollection));
    }
    if (activeSubTab === 'tags' && activeTag) {
      list = list.filter((c) => c.tags.includes(activeTag));
    }
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      list = list.filter(
        (c) =>
          formatTimecode(c.timeSec, fps).toLowerCase().includes(q) ||
          c.tags.some((tg) => tg.toLowerCase().includes(q)) ||
          c.collections.some((co) => co.toLowerCase().includes(q)) ||
          String(c.sharpness.score).includes(q)
      );
    }
    return [...list].sort((a, b) => {
      if (sort === 'sharpness') return b.sharpness.score - a.sharpness.score;
      if (sort === 'similarity') {
        return (
          Number(Boolean(b.duplicateOf)) - Number(Boolean(a.duplicateOf)) ||
          a.timeSec - b.timeSec
        );
      }
      return a.timeSec - b.timeSec;
    });
  }, [captures, activeSubTab, activeCollection, activeTag, query, sort, fps]);

  const activeTotalCount = useMemo(
    () => captures.filter((c) => !c.deleted).length,
    [captures]
  );

  const lightboxCapture = useMemo(
    () => visibleCaptures.find((c) => c.id === lightboxId) ?? null,
    [visibleCaptures, lightboxId]
  );

  const compareItems = useMemo(() => {
    return visibleCaptures.filter((c) => selectedIds.includes(c.id)).slice(0, 4);
  }, [visibleCaptures, selectedIds]);

  const toggleSelect = (id: string) => {
    if (selectedIds.includes(id)) {
      onChangeSelected(selectedIds.filter((x) => x !== id));
    } else {
      onChangeSelected([...selectedIds, id]);
    }
  };

  const moveLightbox = (delta: number) => {
    if (!lightboxId || !visibleCaptures.length) return;
    const idx = visibleCaptures.findIndex((c) => c.id === lightboxId);
    if (idx < 0) return;
    const nextIdx = (idx + delta + visibleCaptures.length) % visibleCaptures.length;
    setLightboxId(visibleCaptures[nextIdx].id);
    setLightboxZoom(1);
    setLightboxPan({ x: 0, y: 0 });
  };

  const openRefine = (cap: CaptureItem) => {
    setRefineState({ original: cap, scanning: true, candidate: null });
  };

  useEffect(() => {
    if (!refineState || !refineState.scanning) return;
    let cancelled = false;
    const targetCap = refineState.original;

    const run = async () => {
      // Wait a tick for the visible modal <video> element to mount
      await new Promise<void>((r) => window.requestAnimationFrame(() => r()));
      const vid = refineVideoRef.current;
      if (cancelled || !vid) {
        if (!cancelled) {
          setRefineState((prev) =>
            prev && prev.original.id === targetCap.id
              ? { ...prev, scanning: false, candidate: null }
              : prev
          );
        }
        return;
      }
      const candidate = await onScanRefine(targetCap, vid);
      if (!cancelled) {
        setRefineState((prev) =>
          prev && prev.original.id === targetCap.id
            ? { ...prev, scanning: false, candidate }
            : prev
        );
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [refineState?.original.id, refineState?.scanning, onScanRefine]);

  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-4 px-3 pb-24 pt-3 sm:px-6 lg:pb-12">
      {/* Structured Symmetrical Top Toolbar */}
      <div className="flex flex-col gap-2.5 rounded-2xl border border-border bg-card p-3 shadow-xs lg:flex-row lg:items-center lg:justify-between sm:p-3.5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('searchGallery')}
              aria-label={t('searchGallery')}
              className="h-9 w-full rounded-xl border border-input bg-background pl-9 pr-3 text-xs text-foreground placeholder:text-muted-foreground sm:text-sm"
            />
          </div>

          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as typeof sort)}
            aria-label={t('sortTimecode')}
            className="h-9 max-w-[150px] shrink-0 rounded-xl border border-input bg-background px-2.5 text-xs font-medium text-foreground cursor-pointer sm:max-w-none sm:px-3"
          >
            <option value="timecode">{t('sortTimecode')}</option>
            <option value="sharpness">{t('sortSharpness')}</option>
            <option value="similarity">{t('sortSimilarity')}</option>
          </select>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center sm:justify-end">
          <Button
            variant="outline"
            size="sm"
            className="h-9 justify-center rounded-xl bg-background px-3 text-xs"
            disabled={compareItems.length < 2}
            onClick={() => {
              if (compareItems.length < 2) return;
              setCompareZoom(1);
              setComparePan({ x: 0, y: 0 });
              setCompareOpen(true);
            }}
          >
            <Columns2 className="h-3.5 w-3.5" />
            <span>{t('compareSelected')}</span>
          </Button>

          <Button
            variant={selectedIds.length ? 'secondary' : 'outline'}
            size="sm"
            className={`h-9 justify-center rounded-xl px-3 text-xs ${
              selectedIds.length ? 'border-primary/40 text-foreground' : 'bg-background'
            }`}
            disabled={visibleCaptures.length === 0}
            onClick={() =>
              onChangeSelected(
                selectedIds.length ? [] : visibleCaptures.map((c) => c.id)
              )
            }
          >
            <Check className="h-3.5 w-3.5" />
            <span>
              {selectedIds.length
                ? `${selectedIds.length} ${t('selectedCount')}`
                : t('selectAll')}
            </span>
          </Button>
        </div>
      </div>

      {/* Contextual Collections Filter Bar */}
      {activeSubTab === 'collections' && (
        <div className="flex flex-col gap-2.5 rounded-2xl border border-border bg-card p-3 shadow-xs sm:flex-row sm:items-center">
          <div
            onWheel={(e) => {
              const el = e.currentTarget;
              if (el.scrollWidth > el.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                el.scrollLeft += e.deltaY;
              }
            }}
            className="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto overscroll-x-contain no-scrollbar"
          >
            <button
              type="button"
              onClick={() => setActiveCollection('')}
              className={`h-8 shrink-0 whitespace-nowrap rounded-lg px-2.5 text-[11px] font-medium transition-colors cursor-pointer sm:text-xs ${
                activeCollection === ''
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:text-foreground'
              }`}
            >
              {t('subAll')}
            </button>
            {collections.map((col) => (
              <button
                key={col}
                type="button"
                onClick={() => setActiveCollection(col)}
                className={`h-8 shrink-0 whitespace-nowrap rounded-lg px-2.5 text-[11px] font-medium transition-colors cursor-pointer sm:text-xs ${
                  activeCollection === col
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground hover:text-foreground'
                }`}
              >
                {col}
              </button>
            ))}
          </div>
          <form
            className="flex w-full shrink-0 items-center gap-1.5 sm:w-auto"
            onSubmit={(e) => {
              e.preventDefault();
              if (!newCollectionText.trim()) return;
              onAddCollectionName(newCollectionText.trim());
              setActiveCollection(newCollectionText.trim());
              setNewCollectionText('');
            }}
          >
            <input
              type="text"
              value={newCollectionText}
              onChange={(e) => setNewCollectionText(e.target.value)}
              placeholder={t('newCollectionPrompt')}
              className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 text-xs sm:w-44 sm:flex-none"
            />
            <Button type="submit" size="sm" variant="outline" className="h-8 shrink-0 px-3 text-xs">
              {t('addLabel')}
            </Button>
          </form>
        </div>
      )}

      {/* Contextual Tags Filter Bar */}
      {activeSubTab === 'tags' && (
        <div className="flex flex-col gap-2.5 rounded-2xl border border-border bg-card p-3 shadow-xs sm:flex-row sm:items-center">
          <div
            onWheel={(e) => {
              const el = e.currentTarget;
              if (el.scrollWidth > el.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                el.scrollLeft += e.deltaY;
              }
            }}
            className="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto overscroll-x-contain no-scrollbar"
          >
            <button
              type="button"
              onClick={() => setActiveTag('')}
              className={`h-8 shrink-0 whitespace-nowrap rounded-lg px-2.5 text-[11px] font-medium transition-colors cursor-pointer sm:text-xs ${
                activeTag === ''
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:text-foreground'
              }`}
            >
              {t('subAll')}
            </button>
            {tags.map((tg) => (
              <button
                key={tg}
                type="button"
                onClick={() => setActiveTag(tg)}
                className={`h-8 shrink-0 whitespace-nowrap rounded-lg px-2.5 text-[11px] font-medium transition-colors cursor-pointer sm:text-xs ${
                  activeTag === tg
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground hover:text-foreground'
                }`}
              >
                {tg}
              </button>
            ))}
          </div>
          <form
            className="flex w-full shrink-0 items-center gap-1.5 sm:w-auto"
            onSubmit={(e) => {
              e.preventDefault();
              if (!newTagText.trim()) return;
              onAddTagName(newTagText.trim());
              setActiveTag(newTagText.trim());
              setNewTagText('');
            }}
          >
            <input
              type="text"
              value={newTagText}
              onChange={(e) => setNewTagText(e.target.value)}
              placeholder={t('newTagPrompt')}
              className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 text-xs sm:w-40 sm:flex-none"
            />
            <Button type="submit" size="sm" variant="outline" className="h-8 shrink-0 px-3 text-xs">
              {t('addLabel')}
            </Button>
          </form>
        </div>
      )}

      {/* Multi-Select Batch Action Bar */}
      {selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-primary/35 bg-card px-3.5 py-2.5 shadow-xs">
          <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
            {selectedIds.length} {t('selectedCount')}
          </span>

          <div className="flex flex-wrap items-center gap-2">
            {activeSubTab === 'trash' ? (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-8 text-xs"
                  onClick={() => onRestoreCaptures(selectedIds)}
                >
                  <Undo2 className="h-3.5 w-3.5" />
                  <span>{t('restoreSelected')}</span>
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  className="h-8 text-xs"
                  onClick={onEmptyTrash}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{t('emptyTrash')}</span>
                </Button>
              </>
            ) : (
              <>
                <div className="flex items-center gap-1.5">
                  <FolderPlus className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <select
                    defaultValue=""
                    aria-label={t('assignCollection')}
                    onChange={(e) => {
                      if (e.target.value) onAssignCollection(selectedIds, e.target.value);
                      e.target.value = '';
                    }}
                    className="h-8 rounded-lg border border-input bg-background px-2 text-xs cursor-pointer"
                  >
                    <option value="" disabled>
                      {t('assignCollection')}
                    </option>
                    {collections.map((col) => (
                      <option key={col} value={col}>
                        {col}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-1.5">
                  <Tag className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <select
                    defaultValue=""
                    aria-label={t('assignTag')}
                    onChange={(e) => {
                      if (e.target.value) onAssignTag(selectedIds, e.target.value);
                      e.target.value = '';
                    }}
                    className="h-8 rounded-lg border border-input bg-background px-2 text-xs cursor-pointer"
                  >
                    <option value="" disabled>
                      {t('assignTag')}
                    </option>
                    {tags.map((tg) => (
                      <option key={tg} value={tg}>
                        {tg}
                      </option>
                    ))}
                  </select>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                  onClick={() => {
                    const targets = visibleCaptures.filter((c) => selectedIds.includes(c.id));
                    if (targets.length > 0) void onShareCaptures(targets);
                  }}
                >
                  <Share2 className="h-3.5 w-3.5" />
                  <span>{t('shareSelected')}</span>
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  className="h-8 text-xs"
                  onClick={() => onTrashCaptures(selectedIds)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{t('delete')}</span>
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Trash header action */}
      {activeSubTab === 'trash' && visibleCaptures.length > 0 && selectedIds.length === 0 && (
        <div className="flex justify-end">
          <Button size="sm" variant="destructive" className="h-8 text-xs" onClick={onEmptyTrash}>
            <Trash2 className="h-3.5 w-3.5" />
            <span>{t('emptyTrash')}</span>
          </Button>
        </div>
      )}

      {/* Capture Grid */}
      {visibleCaptures.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-border bg-card px-6 py-14 text-center shadow-xs">
          <div className="grid h-12 w-12 place-items-center rounded-2xl border border-border bg-muted/50 text-muted-foreground">
            <ImageIcon className="h-5 w-5" />
          </div>
          <h3 className="mt-4 text-sm font-semibold tracking-tight sm:text-base">
            {t('noCapturesTitle')}
          </h3>
          <Button
            variant="primary"
            size="sm"
            className="mt-5 h-9 px-5 text-xs sm:text-sm"
            onClick={onGoToStudio}
          >
            {t('goToStudio')}
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
          {visibleCaptures.map((cap) => {
            const isSelected = selectedIds.includes(cap.id);
            const showRefine = !cap.deleted && canRefine;
            const metaLine = cap.duplicateOf
              ? t('duplicateFlag')
              : [...cap.collections, ...cap.tags].join(' · ');
            const scoreTone =
              cap.sharpness.score >= 68
                ? 'text-emerald-600 dark:text-emerald-400'
                : cap.sharpness.score >= 42
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-muted-foreground';

            return (
              <article
                key={cap.id}
                className={`group flex flex-col overflow-hidden rounded-2xl border bg-card shadow-xs transition-all ${
                  isSelected
                    ? 'border-primary ring-1 ring-primary'
                    : 'border-border hover:border-foreground/20'
                }`}
              >
                {/* Clean Unobstructed Image Frame — No Bottom Text Overlay */}
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setLightboxId(cap.id);
                    setLightboxZoom(1);
                    setLightboxPan({ x: 0, y: 0 });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setLightboxId(cap.id);
                      setLightboxZoom(1);
                      setLightboxPan({ x: 0, y: 0 });
                    }
                  }}
                  aria-label={`${t('lightboxTitle')} ${formatTimecode(cap.timeSec, fps)}`}
                  className="relative aspect-[16/10] w-full cursor-pointer overflow-hidden bg-neutral-950"
                >
                  {cap.thumbUrl && (
                    <img
                      src={cap.thumbUrl}
                      alt={formatTimecode(cap.timeSec, fps)}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                    />
                  )}

                  {/* Minimal Corner Controls: Select & Favorite */}
                  <button
                    type="button"
                    aria-label={t('selectAll')}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSelect(cap.id);
                    }}
                    className={`absolute left-2 top-2 grid h-7 w-7 place-items-center rounded-lg border backdrop-blur-xs transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-white/40 bg-black/45 text-white hover:bg-black/70'
                    }`}
                  >
                    {isSelected && <Check className="h-3.5 w-3.5" />}
                  </button>

                  <button
                    type="button"
                    aria-label={cap.favorite ? t('unfavorite') : t('favorite')}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleFavorite(cap.id);
                    }}
                    className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-lg bg-black/45 text-white backdrop-blur-xs transition-colors hover:bg-black/70 cursor-pointer"
                  >
                    <Star
                      className={`h-3.5 w-3.5 ${
                        cap.favorite ? 'fill-amber-400 text-amber-400' : 'text-white/85'
                      }`}
                    />
                  </button>
                </div>

                {/* Clean Structured Footer Info */}
                <div className="flex flex-1 flex-col justify-center gap-0.5 px-3 py-2">
                  <div className="flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
                    <span className="truncate font-medium text-foreground">
                      {formatTimecode(cap.timeSec, fps)}
                    </span>
                    <span className={`shrink-0 font-semibold ${scoreTone}`}>
                      {cap.sharpness.score}/100
                    </span>
                  </div>
                  {metaLine && (
                    <p
                      className={`truncate text-[11px] ${
                        cap.duplicateOf
                          ? 'font-medium text-amber-600 dark:text-amber-400'
                          : 'text-muted-foreground'
                      }`}
                    >
                      {metaLine}
                    </p>
                  )}
                </div>

                {/* Symmetrical Equal-Width Action Strip */}
                <div
                  className={`grid divide-x divide-border/70 border-t border-border/70 bg-muted/15 ${
                    showRefine ? 'grid-cols-3' : 'grid-cols-2'
                  }`}
                >
                  {showRefine && (
                    <button
                      type="button"
                      title={t('refineAction')}
                      aria-label={t('refineAction')}
                      onClick={() => void openRefine(cap)}
                      className="grid h-8 place-items-center text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground cursor-pointer"
                    >
                      <WandSparkles className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    title={t('exportSingle')}
                    aria-label={t('exportSingle')}
                    onClick={() => onQuickExportSingle(cap)}
                    className="grid h-8 place-items-center text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </button>
                  {cap.deleted ? (
                    <button
                      type="button"
                      title={t('restore')}
                      aria-label={t('restore')}
                      onClick={() => onRestoreCaptures([cap.id])}
                      className="grid h-8 place-items-center text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground cursor-pointer"
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      title={t('delete')}
                      aria-label={t('delete')}
                      onClick={() => onTrashCaptures([cap.id])}
                      className="grid h-8 place-items-center text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Quiet centered count */}
      {visibleCaptures.length > 0 && (
        <div className="flex items-center justify-center pt-1 text-xs text-muted-foreground">
          <span className="font-mono tabular-nums">
            {visibleCaptures.length} / {activeTotalCount} {t('capturesCountLabel')}
          </span>
        </div>
      )}

      {/* Fullscreen Lightbox Modal */}
      {lightboxCapture && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('lightboxTitle')}
          className="fixed inset-0 z-50 flex flex-col bg-background/98 p-3 sm:p-4"
        >
          <div className="mx-auto flex w-full max-w-[1400px] items-center justify-between gap-2 pb-3 sm:gap-4">
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('close')}
              onClick={() => {
                setLightboxId(null);
                setLightboxZoom(1);
                setLightboxPan({ x: 0, y: 0 });
              }}
            >
              <X className="h-5 w-5" />
            </Button>

            <div className="flex min-w-0 items-center gap-2 font-mono text-xs tabular-nums">
              <span className="truncate">{formatTimecode(lightboxCapture.timeSec, fps)}</span>
              <span className="hidden text-muted-foreground sm:inline">·</span>
              <span className="hidden sm:inline">
                {lightboxCapture.width}×{lightboxCapture.height}
              </span>
              <span className="text-muted-foreground">·</span>
              <span className="shrink-0 font-semibold">{lightboxCapture.sharpness.score}/100</span>
            </div>

            <div className="flex items-center gap-0.5 sm:gap-1">
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('zoomOut')}
                onClick={() => {
                  const next = Math.max(1, Math.round((lightboxZoom - 0.5) * 10) / 10);
                  setLightboxZoom(next);
                  setLightboxPan((p) => clampLightboxPan(p.x, p.y, next));
                }}
              >
                <ZoomOut className="h-4 w-4" />
              </Button>
              <button
                type="button"
                aria-label={t('zoomReset')}
                onClick={() => {
                  setLightboxZoom(1);
                  setLightboxPan({ x: 0, y: 0 });
                }}
                className="w-11 rounded-md py-1 text-center font-mono text-xs tabular-nums hover:bg-muted/60 cursor-pointer"
              >
                {Math.round(lightboxZoom * 100)}%
              </button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('zoomIn')}
                onClick={() => {
                  const next = Math.min(4, Math.round((lightboxZoom + 0.5) * 10) / 10);
                  setLightboxZoom(next);
                  setLightboxPan((p) => clampLightboxPan(p.x, p.y, next));
                }}
              >
                <ZoomIn className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('prevFrame')}
                onClick={() => moveLightbox(-1)}
              >
                <ChevronLeft className="h-5 w-5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('nextFrame')}
                onClick={() => moveLightbox(1)}
              >
                <ChevronRight className="h-5 w-5" />
              </Button>
            </div>
          </div>

          <div
            ref={lbContainerRef}
            onPointerDown={(e) => {
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Ignore
              }
              lbPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

              if (lbPointersRef.current.size === 2) {
                const pts = Array.from(lbPointersRef.current.values());
                lbPinchRef.current = {
                  dist: Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)),
                  startZoom: lightboxZoom,
                  midX: (pts[0].x + pts[1].x) / 2,
                  midY: (pts[0].y + pts[1].y) / 2,
                  panX: lightboxPan.x,
                  panY: lightboxPan.y,
                };
                lbPanStartRef.current = null;
                lbSwipeRef.current = null;
              } else if (lbPointersRef.current.size === 1) {
                if (lightboxZoom > 1) {
                  lbPanStartRef.current = {
                    x: e.clientX,
                    y: e.clientY,
                    panX: lightboxPan.x,
                    panY: lightboxPan.y,
                  };
                  lbSwipeRef.current = null;
                } else {
                  lbSwipeRef.current = { x: e.clientX, y: e.clientY, moved: false };
                  lbPanStartRef.current = null;
                }
              }
            }}
            onPointerMove={(e) => {
              if (!lbPointersRef.current.has(e.pointerId)) return;
              lbPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

              if (lbPointersRef.current.size === 2 && lbPinchRef.current) {
                const pts = Array.from(lbPointersRef.current.values());
                const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
                const midX = (pts[0].x + pts[1].x) / 2;
                const midY = (pts[0].y + pts[1].y) / 2;
                const nextZoom = Math.max(
                  1,
                  Math.min(4, lbPinchRef.current.startZoom * (dist / lbPinchRef.current.dist))
                );
                setLightboxZoom(nextZoom);
                setLightboxPan(
                  clampLightboxPan(
                    lbPinchRef.current.panX + (midX - lbPinchRef.current.midX),
                    lbPinchRef.current.panY + (midY - lbPinchRef.current.midY),
                    nextZoom
                  )
                );
                return;
              }

              if (lbPointersRef.current.size === 1 && lightboxZoom > 1 && lbPanStartRef.current) {
                const dx = e.clientX - lbPanStartRef.current.x;
                const dy = e.clientY - lbPanStartRef.current.y;
                setLightboxPan(
                  clampLightboxPan(
                    lbPanStartRef.current.panX + dx,
                    lbPanStartRef.current.panY + dy,
                    lightboxZoom
                  )
                );
                return;
              }

              if (lbPointersRef.current.size === 1 && lightboxZoom === 1 && lbSwipeRef.current) {
                const dx = e.clientX - lbSwipeRef.current.x;
                if (Math.abs(dx) > 12) lbSwipeRef.current.moved = true;
              }
            }}
            onPointerUp={(e) => {
              const swipe = lbSwipeRef.current;
              const wasPinch = lbPinchRef.current !== null;
              lbPointersRef.current.delete(e.pointerId);
              try {
                e.currentTarget.releasePointerCapture(e.pointerId);
              } catch {
                // Ignore
              }

              if (lbPointersRef.current.size < 2) lbPinchRef.current = null;
              if (lbPointersRef.current.size === 0) {
                if (!wasPinch && swipe && lightboxZoom === 1) {
                  const dx = e.clientX - swipe.x;
                  const dy = e.clientY - swipe.y;
                  if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.3) {
                    moveLightbox(dx < 0 ? 1 : -1);
                  } else if (!swipe.moved && Math.hypot(dx, dy) < 10) {
                    const now = Date.now();
                    if (now - lbLastTapRef.current < 300) {
                      lbLastTapRef.current = 0;
                      setLightboxZoom(2.5);
                      setLightboxPan({ x: 0, y: 0 });
                    } else {
                      lbLastTapRef.current = now;
                    }
                  }
                } else if (!wasPinch && lightboxZoom > 1 && lbPanStartRef.current) {
                  const movedDist = Math.hypot(
                    e.clientX - lbPanStartRef.current.x,
                    e.clientY - lbPanStartRef.current.y
                  );
                  if (movedDist < 10) {
                    const now = Date.now();
                    if (now - lbLastTapRef.current < 300) {
                      lbLastTapRef.current = 0;
                      setLightboxZoom(1);
                      setLightboxPan({ x: 0, y: 0 });
                    } else {
                      lbLastTapRef.current = now;
                    }
                  }
                }
                lbPanStartRef.current = null;
                lbSwipeRef.current = null;
              }
            }}
            onPointerCancel={(e) => {
              lbPointersRef.current.delete(e.pointerId);
              lbPinchRef.current = null;
              lbPanStartRef.current = null;
              lbSwipeRef.current = null;
            }}
            className={`mx-auto flex min-h-0 w-full max-w-[1400px] flex-1 items-center justify-center overflow-hidden rounded-2xl border border-border bg-neutral-950 touch-none select-none ${
              lightboxZoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
            }`}
          >
            <img
              src={lightboxCapture.imageUrl || lightboxCapture.thumbUrl}
              alt={formatTimecode(lightboxCapture.timeSec, fps)}
              draggable={false}
              className="max-h-full max-w-full object-contain will-change-transform select-none"
              style={{
                transform:
                  lightboxZoom > 1
                    ? `translate3d(${lightboxPan.x.toFixed(1)}px, ${lightboxPan.y.toFixed(1)}px, 0) scale(${lightboxZoom.toFixed(3)})`
                    : undefined,
              }}
            />
          </div>

          <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center justify-center gap-2 pt-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9"
              onClick={() => onToggleFavorite(lightboxCapture.id)}
            >
              <Star
                className={`h-4 w-4 ${
                  lightboxCapture.favorite ? 'fill-amber-400 text-amber-400' : ''
                }`}
              />
              <span>{lightboxCapture.favorite ? t('unfavorite') : t('favorite')}</span>
            </Button>
            {canRefine && (
              <Button
                variant="outline"
                size="sm"
                className="h-9"
                onClick={() => {
                  setLightboxId(null);
                  void openRefine(lightboxCapture);
                }}
              >
                <WandSparkles className="h-4 w-4" />
                <span>{t('refineAction')}</span>
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              className="h-9"
              onClick={() => onCopyCapture(lightboxCapture)}
            >
              <Copy className="h-4 w-4" />
              <span>{t('copy')}</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-9"
              onClick={() => void onShareCaptures([lightboxCapture])}
            >
              <Share2 className="h-4 w-4" />
              <span>{t('shareAction')}</span>
            </Button>
            <Button
              variant="primary"
              size="sm"
              className="h-9"
              onClick={() => onQuickExportSingle(lightboxCapture)}
            >
              <Download className="h-4 w-4" />
              <span>{t('exportSingle')}</span>
            </Button>
          </div>
        </div>
      )}

      {/* Side-by-Side Synchronized Zoom Comparator Modal (2–4 captures) */}
      {compareOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('compareTitle')}
          className="fixed inset-0 z-50 flex flex-col bg-background/98 p-3 sm:p-4"
        >
          <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center justify-between gap-3 pb-3">
            <h2 className="text-base font-semibold tracking-tight">{t('compareTitle')}</h2>
            <div className="flex items-center gap-1.5">
              <span className="hidden text-xs text-muted-foreground sm:inline">
                {t('syncZoom')}
              </span>
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8"
                aria-label={t('zoomOut')}
                onClick={() => {
                  const next = Math.max(1, Math.round((compareZoom - 0.5) * 10) / 10);
                  setCompareZoom(next);
                  setComparePan((p) => clampComparePan(p.x, p.y, next));
                }}
              >
                <ZoomOut className="h-4 w-4" />
              </Button>
              <button
                type="button"
                aria-label={t('zoomReset')}
                onClick={() => {
                  setCompareZoom(1);
                  setComparePan({ x: 0, y: 0 });
                }}
                className="w-11 rounded-md py-1 text-center font-mono text-xs tabular-nums hover:bg-muted/60 cursor-pointer"
              >
                {Math.round(compareZoom * 100)}%
              </button>
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8"
                aria-label={t('zoomIn')}
                onClick={() => {
                  const next = Math.min(4, Math.round((compareZoom + 0.5) * 10) / 10);
                  setCompareZoom(next);
                  setComparePan((p) => clampComparePan(p.x, p.y, next));
                }}
              >
                <ZoomIn className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                aria-label={t('close')}
                onClick={() => setCompareOpen(false)}
              >
                <X className="h-5 w-5" />
              </Button>
            </div>
          </div>

          <div
            className={`mx-auto grid min-h-0 w-full max-w-[1400px] flex-1 gap-3 ${
              compareItems.length <= 2 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-2'
            }`}
          >
            {compareItems.map((cap) => (
              <div
                key={cap.id}
                className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card"
              >
                <div className="flex items-center justify-between border-b border-border px-3 py-2 font-mono text-xs tabular-nums">
                  <span>{formatTimecode(cap.timeSec, fps)}</span>
                  <span className="font-semibold">{cap.sharpness.score}/100</span>
                </div>
                <div
                  onPointerDown={(e) => {
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId);
                    } catch {
                      // Ignore
                    }
                    cmpPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
                    if (cmpPointersRef.current.size === 2) {
                      const pts = Array.from(cmpPointersRef.current.values());
                      cmpPinchRef.current = {
                        dist: Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)),
                        startZoom: compareZoom,
                        midX: (pts[0].x + pts[1].x) / 2,
                        midY: (pts[0].y + pts[1].y) / 2,
                        panX: comparePan.x,
                        panY: comparePan.y,
                      };
                      cmpPanStartRef.current = null;
                    } else if (cmpPointersRef.current.size === 1) {
                      cmpPanStartRef.current = {
                        x: e.clientX,
                        y: e.clientY,
                        panX: comparePan.x,
                        panY: comparePan.y,
                      };
                    }
                  }}
                  onPointerMove={(e) => {
                    if (!cmpPointersRef.current.has(e.pointerId)) return;
                    cmpPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

                    if (cmpPointersRef.current.size === 2 && cmpPinchRef.current) {
                      const pts = Array.from(cmpPointersRef.current.values());
                      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
                      const midX = (pts[0].x + pts[1].x) / 2;
                      const midY = (pts[0].y + pts[1].y) / 2;
                      const nextZoom = Math.max(
                        1,
                        Math.min(4, cmpPinchRef.current.startZoom * (dist / cmpPinchRef.current.dist))
                      );
                      setCompareZoom(nextZoom);
                      setComparePan(
                        clampComparePan(
                          cmpPinchRef.current.panX + (midX - cmpPinchRef.current.midX),
                          cmpPinchRef.current.panY + (midY - cmpPinchRef.current.midY),
                          nextZoom
                        )
                      );
                      return;
                    }

                    if (
                      cmpPointersRef.current.size === 1 &&
                      compareZoom > 1 &&
                      cmpPanStartRef.current
                    ) {
                      const dx = e.clientX - cmpPanStartRef.current.x;
                      const dy = e.clientY - cmpPanStartRef.current.y;
                      setComparePan(
                        clampComparePan(
                          cmpPanStartRef.current.panX + dx,
                          cmpPanStartRef.current.panY + dy,
                          compareZoom
                        )
                      );
                    }
                  }}
                  onPointerUp={(e) => {
                    const wasPinch = cmpPinchRef.current !== null;
                    const start = cmpPanStartRef.current;
                    cmpPointersRef.current.delete(e.pointerId);
                    try {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    } catch {
                      // Ignore
                    }
                    if (cmpPointersRef.current.size < 2) cmpPinchRef.current = null;
                    if (cmpPointersRef.current.size === 0) {
                      if (
                        !wasPinch &&
                        start &&
                        Math.hypot(e.clientX - start.x, e.clientY - start.y) < 10
                      ) {
                        const now = Date.now();
                        if (now - cmpLastTapRef.current < 300) {
                          cmpLastTapRef.current = 0;
                          if (compareZoom > 1) {
                            setCompareZoom(1);
                            setComparePan({ x: 0, y: 0 });
                          } else {
                            setCompareZoom(2.5);
                            setComparePan({ x: 0, y: 0 });
                          }
                        } else {
                          cmpLastTapRef.current = now;
                        }
                      }
                      cmpPanStartRef.current = null;
                    }
                  }}
                  onPointerCancel={(e) => {
                    cmpPointersRef.current.delete(e.pointerId);
                    cmpPinchRef.current = null;
                    cmpPanStartRef.current = null;
                  }}
                  className={`relative flex-1 overflow-hidden bg-neutral-950 touch-none select-none ${
                    compareZoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                  }`}
                >
                  <img
                    src={cap.imageUrl || cap.thumbUrl}
                    alt=""
                    draggable={false}
                    className="h-full w-full object-contain will-change-transform select-none"
                    style={{
                      transform:
                        compareZoom > 1
                          ? `translate3d(${comparePan.x.toFixed(1)}px, ${comparePan.y.toFixed(1)}px, 0) scale(${compareZoom.toFixed(3)})`
                          : undefined,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Real Refine ±15 Frames Modal */}
      {refineState && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => {
            if (!refineState.scanning) {
              if (refineState.candidate) URL.revokeObjectURL(refineState.candidate.previewUrl);
              setRefineState(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('refineTitle')}
            className="w-full max-w-2xl rounded-2xl border border-border bg-popover p-5 shadow-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-semibold sm:text-lg">{t('refineTitle')}</h2>
              <Button
                variant="ghost"
                size="icon"
                disabled={refineState.scanning}
                onClick={() => {
                  if (refineState.candidate) URL.revokeObjectURL(refineState.candidate.previewUrl);
                  setRefineState(null);
                }}
                aria-label={t('close')}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            {refineState.scanning ? (
              <div className="space-y-4 py-6 text-center">
                {activeVideoUrl && (
                  <div className="mx-auto max-w-sm overflow-hidden rounded-xl border border-border bg-neutral-950">
                    <video
                      ref={refineVideoRef}
                      src={activeVideoUrl}
                      muted
                      playsInline
                      preload="auto"
                      className="block aspect-video w-full object-contain"
                    />
                  </div>
                )}
                <p className="text-sm font-medium">{t('refineScanning')}</p>
                <div className="mx-auto h-1.5 w-48 overflow-hidden rounded-full bg-muted">
                  <div className="h-full w-2/3 animate-pulse rounded-full bg-primary" />
                </div>
              </div>
            ) : refineState.candidate &&
              refineState.candidate.sharpness.score >
                refineState.original.sharpness.score ? (
              <div className="mt-4 space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">{t('refineOriginal')}</span>
                      <span className="font-mono font-semibold tabular-nums">
                        {refineState.original.sharpness.score}/100
                      </span>
                    </div>
                    <img
                      src={refineState.original.thumbUrl}
                      alt=""
                      className="aspect-video w-full rounded-xl border border-border object-cover"
                    />
                    <p className="font-mono text-xs text-muted-foreground tabular-nums">
                      {formatTimecode(refineState.original.timeSec, fps)}
                    </p>
                  </div>
                  <div className="space-y-2">
                    <div className="flex justify-between text-xs">
                      <span className="font-medium text-foreground">{t('refineCandidate')}</span>
                      <span className="font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                        {refineState.candidate.sharpness.score}/100 (+
                        {refineState.candidate.sharpness.score -
                          refineState.original.sharpness.score}
                        )
                      </span>
                    </div>
                    <img
                      src={refineState.candidate.previewUrl}
                      alt=""
                      className="aspect-video w-full rounded-xl border border-primary object-cover"
                    />
                    <p className="font-mono text-xs text-muted-foreground tabular-nums">
                      {formatTimecode(refineState.candidate.timeSec, fps)}
                    </p>
                  </div>
                </div>
                <div className="flex justify-center gap-2 pt-2 sm:justify-end">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      if (refineState.candidate)
                        URL.revokeObjectURL(refineState.candidate.previewUrl);
                      setRefineState(null);
                    }}
                  >
                    {t('cancel')}
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      if (refineState.candidate) {
                        onCommitRefine(refineState.original.id, refineState.candidate);
                      }
                      setRefineState(null);
                    }}
                  >
                    {t('refineConfirm')}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-4 py-8 text-center">
                <p className="text-sm text-muted-foreground">{t('refineNoBetter')}</p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (refineState.candidate)
                      URL.revokeObjectURL(refineState.candidate.previewUrl);
                    setRefineState(null);
                  }}
                >
                  {t('close')}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
