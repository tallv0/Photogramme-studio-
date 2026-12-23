import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  Download,
  FileJson,
  Film,
  HardDrive,
  LayoutGrid,
  List,
  Loader2,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  ExportHistoryItem,
  Locale,
  ProjectRecord,
} from '../types/photogramme';
import type { TranslationKey } from '../lib/i18n';
import { formatBytes, formatDateShort } from '../lib/i18n';
import { getStorageQuota, requestStoragePersistence } from '../lib/storage';
import { Button } from './ui/Button';

interface LibraryViewProps {
  t: (key: TranslationKey) => string;
  locale: Locale;
  activeSubTab: string;
  projects: ProjectRecord[];
  activeProjectId: string;
  exportHistory: ExportHistoryItem[];
  zeroHistory: boolean;
  backupProgress: { current: number; total: number } | null;
  onToggleZeroHistory: () => void;
  onOpenProject: (project: ProjectRecord) => void;
  onDeleteProject: (projectId: string) => void;
  onToggleProjectFavorite: (projectId: string) => void;
  onExportBackupJson: () => void;
  onExportBackupZip: () => void;
  onImportBackupFile: (file: File) => void;
}

export function LibraryView({
  t,
  locale,
  activeSubTab,
  projects,
  activeProjectId,
  exportHistory,
  zeroHistory,
  backupProgress,
  onToggleZeroHistory,
  onOpenProject,
  onDeleteProject,
  onToggleProjectFavorite,
  onExportBackupJson,
  onExportBackupZip,
  onImportBackupFile,
}: LibraryViewProps) {
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'grid' | 'table'>('grid');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [quota, setQuota] = useState({
    usageBytes: 0,
    quotaBytes: 1024 * 1024 * 1024,
    persisted: false,
  });
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void getStorageQuota().then(setQuota);
  }, [projects.length, exportHistory.length, backupProgress]);

  const rows = useMemo(() => {
    type Row =
      | { kind: 'project'; id: string; title: string; date: number; project: ProjectRecord }
      | { kind: 'export'; id: string; title: string; date: number; exp: ExportHistoryItem };

    const all: Row[] = [
      ...projects.map((p) => ({
        kind: 'project' as const,
        id: p.id,
        title: p.title,
        date: p.updatedAt,
        project: p,
      })),
      ...exportHistory.map((e) => ({
        kind: 'export' as const,
        id: e.id,
        title: e.projectName,
        date: e.createdAt,
        exp: e,
      })),
    ].sort((a, b) => b.date - a.date);

    return all.filter((row) => {
      if (activeSubTab === 'videos' && row.kind !== 'project') return false;
      if (activeSubTab === 'exports' && row.kind !== 'export') return false;
      if (activeSubTab === 'favorites') {
        if (row.kind !== 'project' || !row.project.favorite) return false;
      }
      if (query.trim()) {
        return row.title.toLowerCase().includes(query.trim().toLowerCase());
      }
      return true;
    });
  }, [projects, exportHistory, activeSubTab, query]);

  const usagePercent = Math.min(
    100,
    Math.max(1, (quota.usageBytes / Math.max(1, quota.quotaBytes)) * 100)
  );

  const isBackupBusy = backupProgress !== null;

  return (
    <div className="mx-auto max-w-[1400px] space-y-5 px-4 pb-24 pt-3 sm:px-6 lg:pb-12">
      {/* Search + View Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-[210px] flex-1 sm:max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('searchLibrary')}
            aria-label={t('searchLibrary')}
            className="h-10 w-full rounded-xl border border-input bg-card pl-9 pr-3 text-sm"
          />
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            variant={view === 'grid' ? 'secondary' : 'outline'}
            size="icon"
            aria-label={t('gridView')}
            onClick={() => setView('grid')}
          >
            <LayoutGrid className="h-4 w-4" />
          </Button>
          <Button
            variant={view === 'table' ? 'secondary' : 'outline'}
            size="icon"
            aria-label={t('tableView')}
            onClick={() => setView('table')}
          >
            <List className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Items */}
      {rows.length === 0 ? (
        <div className="rounded-2xl border bg-card px-6 py-16 text-center text-sm text-muted-foreground">
          {t('noLibraryItems')}
        </div>
      ) : view === 'grid' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {rows.map((row) =>
            row.kind === 'project' ? (
              <article
                key={row.id}
                className={`overflow-hidden rounded-2xl border bg-card transition-colors ${
                  row.project.id === activeProjectId ? 'border-primary' : 'border-border'
                }`}
              >
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenProject(row.project)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpenProject(row.project);
                    }
                  }}
                  className="relative aspect-video w-full cursor-pointer overflow-hidden bg-muted"
                >
                  {row.project.coverThumbUrl ? (
                    <img
                      src={row.project.coverThumbUrl}
                      alt={row.project.title}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="grid h-full w-full place-items-center text-muted-foreground">
                      <Film className="h-6 w-6" />
                    </div>
                  )}
                  <button
                    type="button"
                    aria-label={row.project.favorite ? t('unfavorite') : t('favorite')}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleProjectFavorite(row.project.id);
                    }}
                    className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-lg bg-black/55 text-white hover:bg-black/80 cursor-pointer"
                  >
                    <Star
                      className={`h-4 w-4 ${
                        row.project.favorite ? 'fill-amber-400 text-amber-400' : ''
                      }`}
                    />
                  </button>
                </div>
                <div className="p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenProject(row.project)}
                      className="min-w-0 flex-1 truncate text-left text-sm font-semibold hover:text-primary cursor-pointer"
                    >
                      {row.project.title}
                    </button>
                    {confirmDeleteId === row.project.id ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          aria-label={t('confirm')}
                          onClick={() => {
                            onDeleteProject(row.project.id);
                            setConfirmDeleteId(null);
                          }}
                          className="grid h-6 w-6 place-items-center rounded-md bg-destructive text-destructive-foreground cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={t('cancel')}
                          onClick={() => setConfirmDeleteId(null)}
                          className="grid h-6 w-6 place-items-center rounded-md border border-border bg-background text-muted-foreground cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label={t('delete')}
                        title={t('deleteProjectConfirm')}
                        onClick={() => setConfirmDeleteId(row.project.id)}
                        className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <p className="mt-1 font-mono text-xs tabular-nums text-muted-foreground">
                    {formatDateShort(row.project.updatedAt, locale)} ·{' '}
                    {row.project.captureCount} {t('capturesCountLabel')}
                  </p>
                </div>
              </article>
            ) : (
              <article
                key={row.id}
                className="flex flex-col justify-between rounded-2xl border border-border bg-card p-4"
              >
                <div className="flex items-start gap-3">
                  <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground">
                    <Download className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{row.exp.projectName}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {row.exp.formatLabel}
                    </p>
                  </div>
                </div>
                <p className="mt-4 border-t border-border pt-2.5 font-mono text-xs tabular-nums text-muted-foreground">
                  {formatDateShort(row.exp.createdAt, locale)} · {row.exp.imageCount}{' '}
                  {t('capturesCountLabel')} · {formatBytes(row.exp.totalBytes, locale)}
                </p>
              </article>
            )
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border bg-card">
          <div className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] gap-3 border-b border-border px-4 py-3 text-xs font-medium text-muted-foreground">
            <span>{t('colProject')}</span>
            <span>{t('colDate')}</span>
            <span className="text-right">{t('colDetails')}</span>
            <span className="w-7" />
          </div>
          <div className="divide-y divide-border">
            {rows.map((row) => (
              <div
                key={row.id}
                className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-3 px-4 py-3 text-sm hover:bg-muted/40"
              >
                {row.kind === 'project' ? (
                  <button
                    type="button"
                    onClick={() => onOpenProject(row.project)}
                    className="flex min-w-0 items-center gap-3 text-left cursor-pointer"
                  >
                    <Film className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="truncate font-medium">{row.project.title}</span>
                  </button>
                ) : (
                  <div className="flex min-w-0 items-center gap-3">
                    <Download className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="truncate font-medium">{row.exp.projectName}</span>
                  </div>
                )}
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  {formatDateShort(row.date, locale)}
                </span>
                <span className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                  {row.kind === 'project'
                    ? `${row.project.captureCount} ${t('capturesCountLabel')}`
                    : `${row.exp.formatLabel} · ${formatBytes(row.exp.totalBytes, locale)}`}
                </span>
                <div className="flex w-7 justify-end">
                  {row.kind === 'project' &&
                    (confirmDeleteId === row.project.id ? (
                      <button
                        type="button"
                        aria-label={t('confirm')}
                        onClick={() => {
                          onDeleteProject(row.project.id);
                          setConfirmDeleteId(null);
                        }}
                        className="grid h-6 w-6 place-items-center rounded-md bg-destructive text-destructive-foreground cursor-pointer"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        aria-label={t('delete')}
                        onClick={() => setConfirmDeleteId(row.project.id)}
                        className="grid h-6 w-6 place-items-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Local Storage Quota & Dual JSON / Full ZIP Backup */}
      <section className="rounded-2xl border bg-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <HardDrive className="h-4 w-4 text-muted-foreground" />
            <h2 className="text-base font-semibold">{t('storageTitle')}</h2>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              const granted = await requestStoragePersistence();
              setQuota((q) => ({ ...q, persisted: granted || q.persisted }));
            }}
          >
            {quota.persisted ? t('storagePersisted') : t('requestPersistence')}
          </Button>
        </div>

        <div className="h-2 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-primary transition-[width]"
            style={{ width: `${usagePercent}%` }}
          />
        </div>
        <div className="flex justify-between font-mono text-xs tabular-nums text-muted-foreground">
          <span>
            {formatBytes(quota.usageBytes, locale)} {t('storageUsed')}
          </span>
          <span>
            {formatBytes(Math.max(0, quota.quotaBytes - quota.usageBytes), locale)}{' '}
            {t('storageAvailable')}
          </span>
        </div>

        {backupProgress && (
          <div className="space-y-1.5 rounded-xl border border-primary/25 bg-primary/[0.06] px-3.5 py-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-2 font-medium text-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                {t('backupZipRunning')}
              </span>
              <span className="font-mono tabular-nums text-muted-foreground">
                {backupProgress.current} / {backupProgress.total}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-primary/15">
              <div
                className="h-full rounded-full bg-primary transition-[width]"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round((backupProgress.current / Math.max(1, backupProgress.total)) * 100)
                  )}%`,
                }}
              />
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
          <Button
            size="sm"
            variant="outline"
            disabled={isBackupBusy}
            onClick={onExportBackupJson}
          >
            <FileJson className="h-4 w-4" />
            {t('backupJson')}
          </Button>

          <Button
            size="sm"
            variant="primary"
            disabled={isBackupBusy}
            onClick={onExportBackupZip}
          >
            <Archive className="h-4 w-4" />
            {t('backupZip')}
          </Button>

          <input
            ref={backupInputRef}
            type="file"
            accept=".json,application/json,.zip,application/zip"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImportBackupFile(f);
              if (backupInputRef.current) backupInputRef.current.value = '';
            }}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={isBackupBusy}
            onClick={() => backupInputRef.current?.click()}
          >
            <Upload className="h-4 w-4" />
            {t('restoreBackup')}
          </Button>

          <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={zeroHistory}
              onChange={onToggleZeroHistory}
              className="h-4 w-4 accent-primary"
            />
            <span>{t('zeroHistoryLabel')}</span>
          </label>
        </div>
      </section>
    </div>
  );
}
