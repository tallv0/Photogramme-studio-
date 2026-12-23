import { useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Film,
  FolderOpen,
  Layers,
  Loader2,
  LockKeyhole,
  Sparkles,
  Square,
  Upload,
  X,
} from 'lucide-react';
import type {
  BatchQueueProgress,
  ExtractionMode,
  Locale,
  QueueItem,
  VideoMeta,
} from '../types/photogramme';
import type { TranslationKey } from '../lib/i18n';
import { formatBytes, formatTimecode } from '../lib/i18n';
import { Button } from './ui/Button';

interface ImportViewProps {
  t: (key: TranslationKey) => string;
  locale: Locale;
  activeMeta: VideoMeta | null;
  queue: QueueItem[];
  activeQueueId: string;
  batchQueueProgress: BatchQueueProgress | null;
  onImportFiles: (files: FileList | File[]) => Promise<void>;
  onSelectQueueItem: (id: string) => void;
  onRemoveQueueItem: (id: string) => void;
  onOpenStudio: () => void;
  onRunBatchQueue: (mode: Exclude<ExtractionMode, 'manual'>, paramValue: number) => void;
  onCancelBatchQueue: () => void;
}

export function ImportView({
  t,
  locale,
  activeMeta,
  queue,
  activeQueueId,
  batchQueueProgress,
  onImportFiles,
  onSelectQueueItem,
  onRemoveQueueItem,
  onOpenStudio,
  onRunBatchQueue,
  onCancelBatchQueue,
}: ImportViewProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [batchMode, setBatchMode] = useState<Exclude<ExtractionMode, 'manual'>>('best');
  const [batchParam, setBatchParam] = useState<string>('6');

  const readyQueueItems = queue.filter((q) => q.status === 'ready' && Boolean(q.file));

  const getDefaultParamForMode = (mode: Exclude<ExtractionMode, 'manual'>): string => {
    switch (mode) {
      case 'best':
        return '6';
      case 'fixedCount':
        return '8';
      case 'interval':
        return '3';
      case 'scenes':
        return '60';
      case 'keyframes':
        return '2';
    }
  };

  const getParamMeta = (
    mode: Exclude<ExtractionMode, 'manual'>
  ): { label: string; min: number; max: number; step: number; fallback: number } => {
    switch (mode) {
      case 'best':
        return { label: t('bestSegmentsLabel'), min: 1, max: 20, step: 1, fallback: 6 };
      case 'fixedCount':
        return { label: t('fixedCountLabel'), min: 1, max: 40, step: 1, fallback: 8 };
      case 'interval':
        return {
          label: `${t('modeInterval')} (${t('intervalUnitSec')})`,
          min: 0.5,
          max: 60,
          step: 0.5,
          fallback: 3,
        };
      case 'scenes':
        return { label: `${t('sceneSensitivity')} (%)`, min: 10, max: 95, step: 5, fallback: 60 };
      case 'keyframes':
        return { label: t('keyframeStepLabel'), min: 0.5, max: 15, step: 0.5, fallback: 2 };
    }
  };

  const paramMeta = getParamMeta(batchMode);

  const handleFiles = async (files: FileList | File[] | null) => {
    if (!files || !files.length) return;
    setBusy(true);
    try {
      await onImportFiles(files);
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-5 px-3 pb-24 pt-4 sm:px-6 sm:pt-5 lg:pb-12">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:gap-6 items-stretch">
        {/* Dropzone / File Selection Panel */}
        <section className="min-w-0 w-full overflow-hidden flex flex-col justify-between rounded-2xl border border-border bg-card shadow-xs">
          <div className="flex items-center justify-between gap-3 border-b border-border/80 px-4 py-3.5 sm:px-5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                <Upload className="h-3.5 w-3.5" />
              </span>
              <h2 className="truncate text-sm font-semibold tracking-tight sm:text-base">
                {t('importTitle')}
              </h2>
            </div>
          </div>

          <div className="flex flex-1 flex-col p-4 sm:p-5">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                void handleFiles(e.dataTransfer.files);
              }}
              className={`flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed px-4 py-8 sm:px-6 sm:py-10 text-center transition-all ${
                dragging
                  ? 'border-primary bg-primary/[0.06] ring-2 ring-primary/15'
                  : 'border-border/90 bg-gradient-to-b from-muted/35 to-muted/15 hover:border-primary/40'
              }`}
            >
              <div
                className={`grid h-12 w-12 place-items-center rounded-2xl border bg-card shadow-xs transition-transform ${
                  dragging
                    ? 'scale-105 border-primary/40 text-primary'
                    : 'border-border text-primary'
                }`}
              >
                {busy ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <Upload className="h-5 w-5" />
                )}
              </div>

              <h3 className="mt-4 text-sm font-semibold tracking-tight text-foreground sm:text-base">
                {busy ? t('probingVideos') : t('dropTitle')}
              </h3>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-muted-foreground">
                {t('dropFormats')}
              </p>

              <input
                ref={inputRef}
                type="file"
                accept="video/*"
                multiple
                className="hidden"
                onChange={(e) => void handleFiles(e.target.files)}
              />

              <div className="mt-5 flex w-full flex-wrap items-center justify-center gap-2.5">
                <Button
                  variant="primary"
                  size="sm"
                  className="h-10 px-5 text-xs sm:text-sm"
                  disabled={busy}
                  onClick={() => inputRef.current?.click()}
                >
                  <FolderOpen className="h-4 w-4" />
                  <span>{t('browseFiles')}</span>
                </Button>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-center gap-2 border-t border-border/80 bg-muted/20 px-4 py-2.5 text-xs text-muted-foreground sm:justify-start sm:px-5">
            <LockKeyhole className="h-3.5 w-3.5 shrink-0 text-primary/80" />
            <span className="min-w-0 truncate">{t('localBadge')}</span>
          </div>
        </section>

        {/* Local Queue Panel */}
        <section className="min-w-0 w-full overflow-hidden flex flex-col rounded-2xl border border-border bg-card shadow-xs">
          <div className="flex items-center justify-between gap-2 border-b border-border/80 px-4 py-3.5 sm:px-5">
            <div className="flex min-w-0 items-baseline gap-2">
              <h2 className="truncate text-sm font-semibold tracking-tight sm:text-base">
                {t('queueTitle')}
              </h2>
              <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                ({queue.length})
              </span>
            </div>
          </div>

          <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5 sm:p-3 max-h-[340px]">
            {queue.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center px-3">
                <Film className="h-6 w-6 text-muted-foreground/50" />
                <p className="mt-2.5 max-w-xs text-xs leading-relaxed text-muted-foreground">
                  {t('queueEmpty')}
                </p>
              </div>
            ) : (
              queue.map((item) => {
                const isActive = item.id === activeQueueId;
                return (
                  <div
                    key={item.id}
                    className={`group flex min-w-0 items-center gap-3 rounded-xl border px-2.5 py-2 transition-all ${
                      isActive
                        ? 'border-primary/35 bg-primary/[0.06]'
                        : 'border-transparent hover:border-border/70 hover:bg-muted/45'
                    }`}
                  >
                    <div className="relative h-11 w-19 shrink-0 overflow-hidden rounded-lg border border-border/80 bg-neutral-950">
                      {item.previewDataUrl ? (
                        <img
                          src={item.previewDataUrl}
                          alt={item.meta.name}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="grid h-full w-full place-items-center text-muted-foreground">
                          <Film className="h-4 w-4" />
                        </div>
                      )}
                      {isActive && (
                        <span
                          aria-hidden="true"
                          className="absolute right-1 top-1 h-2 w-2 rounded-full bg-primary ring-2 ring-background"
                        />
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={item.status === 'error'}
                      onClick={() => onSelectQueueItem(item.id)}
                      className="min-w-0 flex-1 text-left cursor-pointer disabled:cursor-default"
                    >
                      <span
                        className={`block truncate text-xs font-semibold sm:text-sm ${
                          isActive ? 'text-primary' : 'text-foreground'
                        }`}
                      >
                        {item.meta.name}
                      </span>
                      {item.status === 'error' ? (
                        <span className="mt-0.5 flex items-center gap-1 text-[11px] text-destructive">
                          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">
                            {item.errorMessage || t('importErrorUnsupported')}
                          </span>
                        </span>
                      ) : (
                        <span className="mt-0.5 block truncate font-mono text-[11px] tabular-nums text-muted-foreground">
                          {item.meta.width}×{item.meta.height} ·{' '}
                          {formatTimecode(item.meta.durationSec, item.meta.fps)} ·{' '}
                          {item.meta.fps} i/s ·{' '}
                          <span className={isActive ? 'font-medium text-foreground' : ''}>
                            {isActive ? t('statusReady') : t('statusQueued')}
                          </span>
                        </span>
                      )}
                    </button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 shrink-0 rounded-lg text-muted-foreground opacity-80 hover:opacity-100"
                      aria-label={t('remove')}
                      onClick={() => onRemoveQueueItem(item.id)}
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Batch Queue Extraction Card (visible when >= 2 videos are queued or batch is running) */}
      {(readyQueueItems.length >= 2 || batchQueueProgress !== null) && (
        <section className="min-w-0 w-full overflow-hidden rounded-2xl border border-primary/30 bg-card shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 px-4 py-3 sm:px-5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                <Layers className="h-3.5 w-3.5" />
              </span>
              <h2 className="truncate text-sm font-semibold tracking-tight text-foreground">
                {t('batchQueueTitle')}
              </h2>
            </div>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              {readyQueueItems.length} {t('subVideos').toLowerCase()}
            </span>
          </div>

          <div className="space-y-3.5 p-4 sm:p-5">
            <p className="text-xs leading-relaxed text-muted-foreground">{t('batchQueueDesc')}</p>

            {batchQueueProgress ? (
              <div className="space-y-3 rounded-xl border border-border/80 bg-muted/20 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="min-w-0 truncate font-medium text-foreground">
                    {t('batchQueueProgressVideo')} {batchQueueProgress.videoIndex}/
                    {batchQueueProgress.videoTotal} · {batchQueueProgress.videoName}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-primary">
                    {batchQueueProgress.frameCurrent}/{Math.max(1, batchQueueProgress.frameTotal)}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-all duration-150"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          (((batchQueueProgress.videoIndex - 1) +
                            batchQueueProgress.frameCurrent /
                              Math.max(1, batchQueueProgress.frameTotal)) /
                            Math.max(1, batchQueueProgress.videoTotal)) *
                            100
                        )
                      )}%`,
                    }}
                  />
                </div>
                <div className="flex justify-end">
                  <Button
                    variant="destructive"
                    size="sm"
                    className="h-8 text-xs"
                    onClick={onCancelBatchQueue}
                  >
                    <Square className="h-3 w-3" />
                    <span>{t('batchQueueCancel')}</span>
                  </Button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_auto] sm:items-end">
                <label className="space-y-1.5 text-xs">
                  <span className="font-medium text-muted-foreground">
                    {t('batchQueueModeLabel')}
                  </span>
                  <select
                    value={batchMode}
                    onChange={(e) => {
                      const nextMode = e.target.value as Exclude<ExtractionMode, 'manual'>;
                      setBatchMode(nextMode);
                      setBatchParam(getDefaultParamForMode(nextMode));
                    }}
                    className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs font-medium text-foreground cursor-pointer"
                  >
                    <option value="best">{t('modeBest')}</option>
                    <option value="fixedCount">{t('modeFixedCount')}</option>
                    <option value="interval">{t('modeInterval')}</option>
                    <option value="scenes">{t('modeScenes')}</option>
                    <option value="keyframes">{t('modeKeyframes')}</option>
                  </select>
                </label>

                <label className="space-y-1.5 text-xs">
                  <span className="font-medium text-muted-foreground">{paramMeta.label}</span>
                  <input
                    type="number"
                    min={paramMeta.min}
                    max={paramMeta.max}
                    step={paramMeta.step}
                    value={batchParam}
                    onChange={(e) => setBatchParam(e.target.value)}
                    onBlur={() => {
                      const parsed = parseFloat(batchParam);
                      if (!Number.isFinite(parsed)) {
                        setBatchParam(String(paramMeta.fallback));
                      } else {
                        const clamped = Math.max(paramMeta.min, Math.min(paramMeta.max, parsed));
                        setBatchParam(String(clamped));
                      }
                    }}
                    className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono text-xs tabular-nums text-foreground"
                  />
                </label>

                <Button
                  variant="primary"
                  size="sm"
                  className="h-9 px-4 text-xs"
                  onClick={() => {
                    const parsed = parseFloat(batchParam);
                    const safeVal = Number.isFinite(parsed)
                      ? Math.max(paramMeta.min, Math.min(paramMeta.max, parsed))
                      : paramMeta.fallback;
                    setBatchParam(String(safeVal));
                    onRunBatchQueue(batchMode, safeVal);
                  }}
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>
                    {t('batchQueueRun')} ({readyQueueItems.length})
                  </span>
                </Button>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Active Media Technical Specification Card */}
      <section className="min-w-0 w-full overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
        <div className="flex flex-col gap-1 border-b border-border/80 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
              <Sparkles className="h-3.5 w-3.5" />
            </span>
            <h2 className="truncate whitespace-nowrap text-[13px] font-semibold tracking-tight text-foreground sm:text-sm">
              {t('metadataTitle')}
            </h2>
          </div>
          {activeMeta && (
            <p className="truncate text-xs text-muted-foreground">
              <span className="font-medium text-foreground/90">{activeMeta.name}</span>
              <span className="mx-1.5 opacity-50">·</span>
              <span>{t('sourceLocalFile')}</span>
            </p>
          )}
        </div>

        {activeMeta ? (
          <>
            <dl className="grid grid-cols-2 gap-2.5 p-4 sm:grid-cols-3 sm:gap-3 sm:p-5 lg:grid-cols-6">
              <div className="min-w-0 rounded-xl border border-border/60 bg-muted/25 px-3 py-2.5">
                <dt className="truncate text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  {t('metaResolution')}
                </dt>
                <dd className="mt-1 truncate font-mono text-xs font-semibold tabular-nums text-foreground sm:text-sm">
                  {activeMeta.width} × {activeMeta.height}
                </dd>
              </div>

              <div className="min-w-0 rounded-xl border border-border/60 bg-muted/25 px-3 py-2.5">
                <dt className="truncate text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  {t('metaDuration')}
                </dt>
                <dd className="mt-1 truncate font-mono text-xs font-semibold tabular-nums text-foreground sm:text-sm">
                  {formatTimecode(activeMeta.durationSec, activeMeta.fps)}
                </dd>
              </div>

              <div className="min-w-0 rounded-xl border border-border/60 bg-muted/25 px-3 py-2.5">
                <dt className="truncate text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  {t('metaFrameRate')}
                </dt>
                <dd className="mt-1 truncate font-mono text-xs font-semibold tabular-nums text-foreground sm:text-sm">
                  {activeMeta.fps} i/s
                </dd>
                <dd className="mt-0.5 truncate text-[10px] text-muted-foreground">
                  {activeMeta.isVfrSuspected ? t('vfrNote') : t('cfrNote')}
                </dd>
              </div>

              <div className="min-w-0 rounded-xl border border-border/60 bg-muted/25 px-3 py-2.5">
                <dt className="truncate text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  {t('metaCodec')}
                </dt>
                <dd
                  title={activeMeta.codecLabel}
                  className="mt-1 truncate text-xs font-semibold text-foreground sm:text-sm"
                >
                  {activeMeta.codecLabel}
                </dd>
              </div>

              <div className="min-w-0 rounded-xl border border-border/60 bg-muted/25 px-3 py-2.5">
                <dt className="truncate text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  {t('metaColor')}
                </dt>
                <dd
                  title={activeMeta.colorSpace}
                  className="mt-1 truncate text-xs font-semibold text-foreground sm:text-sm"
                >
                  {activeMeta.colorSpace}
                </dd>
              </div>

              <div className="min-w-0 rounded-xl border border-border/60 bg-muted/25 px-3 py-2.5">
                <dt className="truncate text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  {t('metaSize')}
                </dt>
                <dd className="mt-1 truncate font-mono text-xs font-semibold tabular-nums text-foreground sm:text-sm">
                  {formatBytes(activeMeta.sizeBytes, locale)}
                </dd>
              </div>
            </dl>

            <div className="flex items-center justify-center border-t border-border/80 bg-muted/15 px-4 py-3.5 sm:px-5">
              <Button
                variant="primary"
                size="md"
                className="h-9 px-6 text-xs sm:h-10 sm:text-sm"
                onClick={onOpenStudio}
              >
                <Film className="h-4 w-4" />
                <span>{t('openInStudio')}</span>
                <ArrowRight className="h-3.5 w-3.5 opacity-80" />
              </Button>
            </div>
          </>
        ) : (
          <div className="px-4 py-8 text-center text-xs text-muted-foreground sm:px-5">
            {t('noActiveMediaHint')}
          </div>
        )}
      </section>
    </div>
  );
}
