import type {
  AppSettings,
  CaptureItem,
  ExportHistoryItem,
  ExportPreset,
  ProjectRecord,
  VideoMeta,
} from '../types/photogramme';
import {
  deleteCaptureBlobsFromOpfs,
  loadCaptureBlobsFromOpfs,
  purgeOpfsCache,
  saveCaptureBlobsToOpfs,
} from './opfsCache';

const DB_NAME = 'photogramme_studio_v1';
const DB_VERSION = 1;

const STORES = {
  projects: 'projects',
  captures: 'captures',
  exports: 'exports',
  presets: 'presets',
  meta: 'meta',
} as const;

export const DEFAULT_COLLECTIONS = ['Sélection finale', 'Miniatures'];
export const DEFAULT_TAGS = ['Paysage', 'Action', 'À retoucher'];

export const DEFAULT_APP_SETTINGS: AppSettings = {
  locale: 'fr',
  theme: 'system',
  accent: 'amber',
  highContrast: false,
  reduceMotion: false,
  autoSave: true,
  zeroHistory: false,
  defaultExportFormat: 'image/jpeg',
  defaultExportQuality: 90,
  defaultExtractionMode: 'manual',
  enableDedup: true,
  dHashThreshold: 8,
  minSharpness: 40,
  rejectBlackWhiteFlat: true,
  analysisWidth: 480,
  ecoMode: false,
  hdrMode: 'auto',
};

export const BUILTIN_PRESETS: ExportPreset[] = [
  {
    id: 'builtin-web-light',
    name: 'presetWebLight',
    builtIn: true,
    settings: { format: 'image/webp', quality: 82, resizeMode: 'custom_px', width: 1600, lockAspect: true, crop: 'original' },
  },
  {
    id: 'builtin-print',
    name: 'presetPrint',
    builtIn: true,
    settings: { format: 'image/jpeg', quality: 96, resizeMode: 'native', crop: 'original' },
  },
  {
    id: 'builtin-archive',
    name: 'presetArchive',
    builtIn: true,
    settings: { format: 'image/png', quality: 100, resizeMode: 'native', crop: 'original' },
  },
  {
    id: 'builtin-social',
    name: 'presetSocial',
    builtIn: true,
    settings: { format: 'image/jpeg', quality: 88, resizeMode: 'custom_px', width: 1920, lockAspect: true, crop: 'original' },
  },
  {
    id: 'builtin-youtube',
    name: 'presetYoutube',
    builtIn: true,
    settings: { format: 'image/jpeg', quality: 92, resizeMode: 'custom_px', width: 1280, height: 720, lockAspect: true, crop: '16:9' },
  },
  {
    id: 'builtin-square',
    name: 'presetSquare',
    builtIn: true,
    settings: { format: 'image/jpeg', quality: 90, resizeMode: 'custom_px', width: 1080, height: 1080, lockAspect: true, crop: '1:1' },
  },
  {
    id: 'builtin-portrait',
    name: 'presetPortrait',
    builtIn: true,
    settings: { format: 'image/jpeg', quality: 90, resizeMode: 'custom_px', width: 1080, height: 1920, lockAspect: true, crop: '9:16' },
  },
];

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.projects)) {
        db.createObjectStore(STORES.projects, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.captures)) {
        const capStore = db.createObjectStore(STORES.captures, { keyPath: 'id' });
        capStore.createIndex('by_project', 'projectId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.exports)) {
        db.createObjectStore(STORES.exports, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.presets)) {
        db.createObjectStore(STORES.presets, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.meta)) {
        db.createObjectStore(STORES.meta, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function loadSettings(): Promise<AppSettings> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORES.meta, 'readonly');
    const row = await idbReq<{ key: string; value: Partial<AppSettings> } | undefined>(
      tx.objectStore(STORES.meta).get('settings')
    );
    const merged = { ...DEFAULT_APP_SETTINGS, ...(row?.value ?? {}) };
    if ((merged.accent as string) === 'gold') {
      merged.accent = 'amber';
    }
    return merged;
  } catch {
    return { ...DEFAULT_APP_SETTINGS };
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORES.meta, 'readwrite');
    tx.objectStore(STORES.meta).put({ key: 'settings', value: settings });
    await txDone(tx);
  } catch {
    // Gracefully ignore when storage is restricted
  }
}

export async function loadTaxonomy(): Promise<{ collections: string[]; tags: string[] }> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORES.meta, 'readonly');
    const row = await idbReq<{ key: string; value: { collections?: string[]; tags?: string[] } } | undefined>(
      tx.objectStore(STORES.meta).get('taxonomy')
    );
    return {
      collections:
        Array.isArray(row?.value?.collections) && row.value.collections.length
          ? row.value.collections
          : [...DEFAULT_COLLECTIONS],
      tags:
        Array.isArray(row?.value?.tags) && row.value.tags.length
          ? row.value.tags
          : [...DEFAULT_TAGS],
    };
  } catch {
    return { collections: [...DEFAULT_COLLECTIONS], tags: [...DEFAULT_TAGS] };
  }
}

export async function saveTaxonomy(taxonomy: {
  collections: string[];
  tags: string[];
}): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORES.meta, 'readwrite');
    tx.objectStore(STORES.meta).put({ key: 'taxonomy', value: taxonomy });
    await txDone(tx);
  } catch {
    // Ignore storage restrictions
  }
}

function isLegacyDemoProject(project: ProjectRecord): boolean {
  const meta = project.videoMeta as unknown as { sourceKind?: string; demoId?: string };
  return (
    project.id.startsWith('proj-demo-') ||
    meta?.sourceKind === 'demo' ||
    Boolean(meta?.demoId)
  );
}

export async function loadProjects(): Promise<ProjectRecord[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORES.projects, 'readonly');
    const rows = await idbReq<ProjectRecord[]>(tx.objectStore(STORES.projects).getAll());

    // Purge any legacy simulated demo projects automatically so only authentic projects exist
    const legacyDemoIds = rows.filter(isLegacyDemoProject).map((p) => p.id);
    if (legacyDemoIds.length > 0) {
      for (const id of legacyDemoIds) {
        void deleteProjectWithCaptures(id);
      }
    }

    return rows
      .filter((p) => !isLegacyDemoProject(p))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export async function saveProject(project: ProjectRecord): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORES.projects, 'readwrite');
    const clean = { ...project };
    delete clean.coverThumbUrl;
    tx.objectStore(STORES.projects).put(clean);
    await txDone(tx);
  } catch {
    // Ignore storage write errors
  }
}

type StoredCaptureRow = Omit<CaptureItem, 'imageBlob' | 'thumbBlob'> & {
  imageBlob?: Blob;
  thumbBlob?: Blob;
  opfsStored?: boolean;
  imageMime?: string;
  thumbMime?: string;
};

async function hydrateStoredCaptures(rows: StoredCaptureRow[]): Promise<CaptureItem[]> {
  const hydrated = await Promise.all(
    rows.map(async (row): Promise<CaptureItem | null> => {
      if (row.imageBlob && row.thumbBlob) {
        return row as CaptureItem;
      }
      if (row.opfsStored) {
        const blobs = await loadCaptureBlobsFromOpfs(row.id);
        if (!blobs) return null;
        const imageMime = row.imageMime || 'image/jpeg';
        const thumbMime = row.thumbMime || 'image/jpeg';
        const imageBlob = blobs.imageBlob.type
          ? blobs.imageBlob
          : blobs.imageBlob.slice(0, blobs.imageBlob.size, imageMime);
        const thumbBlob = blobs.thumbBlob.type
          ? blobs.thumbBlob
          : blobs.thumbBlob.slice(0, blobs.thumbBlob.size, thumbMime);
        const { opfsStored: _o, imageMime: _im, thumbMime: _tm, ...rest } = row;
        return {
          ...rest,
          imageBlob,
          thumbBlob,
        };
      }
      return null;
    })
  );
  return hydrated.filter((c): c is CaptureItem => c !== null);
}

export async function deleteProjectWithCaptures(projectId: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction([STORES.projects, STORES.captures], 'readwrite');
    tx.objectStore(STORES.projects).delete(projectId);
    const capStore = tx.objectStore(STORES.captures);
    const idx = capStore.index('by_project');
    const keys = await idbReq<IDBValidKey[]>(idx.getAllKeys(projectId));
    for (const key of keys) {
      capStore.delete(key);
    }
    await txDone(tx);
    if (keys.length > 0) {
      void deleteCaptureBlobsFromOpfs(keys.map(String));
    }
  } catch {
    // Ignore
  }
}

export async function loadCapturesForProject(projectId: string): Promise<CaptureItem[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORES.captures, 'readonly');
    const idx = tx.objectStore(STORES.captures).index('by_project');
    const rows = await idbReq<StoredCaptureRow[]>(idx.getAll(projectId));
    const hydrated = await hydrateStoredCaptures(rows);
    return hydrated.sort((a, b) => a.timeSec - b.timeSec);
  } catch {
    return [];
  }
}

export async function loadAllCaptures(): Promise<CaptureItem[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORES.captures, 'readonly');
    const rows = await idbReq<StoredCaptureRow[]>(tx.objectStore(STORES.captures).getAll());
    return await hydrateStoredCaptures(rows);
  } catch {
    return [];
  }
}

export async function saveCapturesBulk(captures: CaptureItem[]): Promise<void> {
  if (!captures.length) return;
  try {
    // Write heavy binary blobs directly to the auto-created OPFS folder in parallel
    // so IndexedDB only stores lightweight metadata and never stalls on mobile storage.
    const prepared: StoredCaptureRow[] = await Promise.all(
      captures.map(async (c): Promise<StoredCaptureRow> => {
        const clean: StoredCaptureRow = { ...c };
        delete clean.thumbUrl;
        delete clean.imageUrl;
        if (c.imageBlob && c.thumbBlob) {
          const savedToOpfs = await saveCaptureBlobsToOpfs(c.id, c.imageBlob, c.thumbBlob);
          if (savedToOpfs) {
            return {
              ...clean,
              opfsStored: true,
              imageMime: c.imageBlob.type || 'image/jpeg',
              thumbMime: c.thumbBlob.type || 'image/jpeg',
              imageBlob: undefined,
              thumbBlob: undefined,
            };
          }
        }
        return clean;
      })
    );

    const db = await openDb();
    const tx = db.transaction(STORES.captures, 'readwrite');
    const store = tx.objectStore(STORES.captures);
    for (const row of prepared) {
      store.put(row);
    }
    await txDone(tx);
  } catch {
    // Ignore
  }
}

export async function deleteCapturesFromDb(ids: string[]): Promise<void> {
  if (!ids.length) return;
  try {
    const db = await openDb();
    const tx = db.transaction(STORES.captures, 'readwrite');
    const store = tx.objectStore(STORES.captures);
    for (const id of ids) store.delete(id);
    await txDone(tx);
    void deleteCaptureBlobsFromOpfs(ids);
  } catch {
    // Ignore
  }
}

export async function loadExportHistory(): Promise<ExportHistoryItem[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORES.exports, 'readonly');
    const rows = await idbReq<ExportHistoryItem[]>(tx.objectStore(STORES.exports).getAll());
    return rows.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function saveExportHistoryItem(item: ExportHistoryItem): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORES.exports, 'readwrite');
    tx.objectStore(STORES.exports).put(item);
    await txDone(tx);
  } catch {
    // Ignore
  }
}

export async function loadCustomPresets(): Promise<ExportPreset[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORES.presets, 'readonly');
    return await idbReq<ExportPreset[]>(tx.objectStore(STORES.presets).getAll());
  } catch {
    return [];
  }
}

export async function saveCustomPreset(preset: ExportPreset): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORES.presets, 'readwrite');
    tx.objectStore(STORES.presets).put(preset);
    await txDone(tx);
  } catch {
    // Ignore
  }
}

export async function purgeAllData(): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(
      [STORES.projects, STORES.captures, STORES.exports, STORES.presets],
      'readwrite'
    );
    tx.objectStore(STORES.projects).clear();
    tx.objectStore(STORES.captures).clear();
    tx.objectStore(STORES.exports).clear();
    tx.objectStore(STORES.presets).clear();
    await txDone(tx);
  } catch {
    // Ignore
  }
  await purgeOpfsCache();
}

export async function getStorageQuota(): Promise<{
  usageBytes: number;
  quotaBytes: number;
  persisted: boolean;
}> {
  try {
    const est = navigator.storage?.estimate ? await navigator.storage.estimate() : null;
    const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
    return {
      usageBytes: est?.usage ?? 0,
      quotaBytes: est?.quota ?? 1024 * 1024 * 1024,
      persisted,
    };
  } catch {
    return { usageBytes: 0, quotaBytes: 1024 * 1024 * 1024, persisted: false };
  }
}

export async function requestStoragePersistence(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
    return false;
  } catch {
    return false;
  }
}

export interface SerializedProjectMeta {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  videoMeta: VideoMeta;
  lastTimeSec: number;
  ranges: ProjectRecord['ranges'];
  markers: ProjectRecord['markers'];
  favorite: boolean;
  captureCount: number;
  hasCover?: boolean;
}

export interface SerializedCaptureMeta {
  id: string;
  projectId: string;
  timeSec: number;
  frameIndex: number;
  width: number;
  height: number;
  sharpness: CaptureItem['sharpness'];
  dHash: string;
  favorite: boolean;
  duplicateOf?: string;
  duplicateDistance?: number;
  deleted: boolean;
  collections: string[];
  tags: string[];
  createdAt: number;
  imagePath: string;
  thumbPath: string;
  imageMime: string;
  thumbMime: string;
}

export interface BackupSchemaV2 {
  schemaVersion: 2;
  kind: 'json-light' | 'zip-full';
  exportedAt: string;
  settings: AppSettings;
  presets: ExportPreset[];
  collections: string[];
  tags: string[];
  projects: SerializedProjectMeta[];
  exportHistory: ExportHistoryItem[];
  captures?: SerializedCaptureMeta[];
}

export function buildBackupPayload(
  settings: AppSettings,
  presets: ExportPreset[],
  projects: ProjectRecord[],
  collections: string[],
  tags: string[],
  exportHistory: ExportHistoryItem[] = []
): BackupSchemaV2 {
  return {
    schemaVersion: 2,
    kind: 'json-light',
    exportedAt: new Date().toISOString(),
    settings,
    presets: presets.filter((p) => !p.builtIn),
    collections,
    tags,
    projects: projects.map((p) => ({
      id: p.id,
      title: p.title,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      videoMeta: p.videoMeta,
      lastTimeSec: p.lastTimeSec,
      ranges: p.ranges,
      markers: p.markers,
      favorite: p.favorite,
      captureCount: p.captureCount,
    })),
    exportHistory,
  };
}

export function parseBackupPayload(text: string): BackupSchemaV2 | null {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const ver = parsed.schemaVersion;
    if ((ver !== 1 && ver !== 2) || !parsed.settings || typeof parsed.settings !== 'object') {
      return null;
    }

    const rawSettings = parsed.settings as Partial<AppSettings>;
    const rawPresets = Array.isArray(parsed.presets) ? (parsed.presets as ExportPreset[]) : [];
    const rawCollections = Array.isArray(parsed.collections)
      ? (parsed.collections as string[]).filter((x) => typeof x === 'string')
      : [...DEFAULT_COLLECTIONS];
    const rawTags = Array.isArray(parsed.tags)
      ? (parsed.tags as string[]).filter((x) => typeof x === 'string')
      : [...DEFAULT_TAGS];
    const rawHistory = Array.isArray(parsed.exportHistory)
      ? (parsed.exportHistory as ExportHistoryItem[])
      : [];

    let projects: SerializedProjectMeta[] = [];
    if (Array.isArray(parsed.projects)) {
      projects = (parsed.projects as SerializedProjectMeta[]).filter(
        (p) => p && typeof p.id === 'string' && p.videoMeta && p.videoMeta.sourceKind === 'file'
      );
    }

    const mergedSettings = { ...DEFAULT_APP_SETTINGS, ...rawSettings };
    if ((mergedSettings.accent as string) === 'gold') {
      mergedSettings.accent = 'amber';
    }

    return {
      schemaVersion: 2,
      kind: parsed.kind === 'zip-full' ? 'zip-full' : 'json-light',
      exportedAt:
        typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
      settings: mergedSettings,
      presets: rawPresets.filter((p) => !p.builtIn),
      collections: rawCollections.length ? rawCollections : [...DEFAULT_COLLECTIONS],
      tags: rawTags.length ? rawTags : [...DEFAULT_TAGS],
      projects,
      exportHistory: rawHistory,
      captures: Array.isArray(parsed.captures)
        ? (parsed.captures as SerializedCaptureMeta[])
        : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Creates a complete portable ZIP archive containing settings, collections, tags, presets,
 * export history, all projects, cover thumbnails, and every captured full-res image + thumbnail.
 */
export async function buildFullZipBackup(
  settings: AppSettings,
  presets: ExportPreset[],
  projects: ProjectRecord[],
  collections: string[],
  tags: string[],
  exportHistory: ExportHistoryItem[],
  onProgress?: (current: number, total: number) => void
): Promise<{ blob: Blob; captureCount: number; projectCount: number }> {
  const allCaptures = await loadAllCaptures();
  const validProjectIds = new Set(projects.map((p) => p.id));
  const scopedCaptures = allCaptures.filter((c) => validProjectIds.has(c.projectId));

  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const totalSteps = projects.length + scopedCaptures.length + 1;
  let step = 0;

  const serializedProjects: SerializedProjectMeta[] = [];
  for (const p of projects) {
    const hasCover = Boolean(p.coverThumbBlob);
    if (p.coverThumbBlob) {
      zip.file(`covers/${p.id}.jpg`, p.coverThumbBlob);
    }
    serializedProjects.push({
      id: p.id,
      title: p.title,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      videoMeta: p.videoMeta,
      lastTimeSec: p.lastTimeSec,
      ranges: p.ranges,
      markers: p.markers,
      favorite: p.favorite,
      captureCount: p.captureCount,
      hasCover,
    });
    step++;
    onProgress?.(step, totalSteps);
  }

  const serializedCaptures: SerializedCaptureMeta[] = [];
  for (const c of scopedCaptures) {
    const imgExt = c.imageBlob.type === 'image/png' ? 'png' : 'jpg';
    const imagePath = `captures/${c.id}_full.${imgExt}`;
    const thumbPath = `captures/${c.id}_thumb.jpg`;
    zip.file(imagePath, c.imageBlob);
    zip.file(thumbPath, c.thumbBlob);
    serializedCaptures.push({
      id: c.id,
      projectId: c.projectId,
      timeSec: c.timeSec,
      frameIndex: c.frameIndex,
      width: c.width,
      height: c.height,
      sharpness: c.sharpness,
      dHash: c.dHash,
      favorite: c.favorite,
      duplicateOf: c.duplicateOf,
      duplicateDistance: c.duplicateDistance,
      deleted: c.deleted,
      collections: c.collections,
      tags: c.tags,
      createdAt: c.createdAt,
      imagePath,
      thumbPath,
      imageMime: c.imageBlob.type || 'image/jpeg',
      thumbMime: c.thumbBlob.type || 'image/jpeg',
    });
    step++;
    onProgress?.(step, totalSteps);
  }

  const manifest: BackupSchemaV2 = {
    schemaVersion: 2,
    kind: 'zip-full',
    exportedAt: new Date().toISOString(),
    settings,
    presets: presets.filter((p) => !p.builtIn),
    collections,
    tags,
    projects: serializedProjects,
    exportHistory,
    captures: serializedCaptures,
  };

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'STORE', // Images are already JPEG/PNG compressed; STORE avoids wasting CPU/battery on mobile
  });
  onProgress?.(totalSteps, totalSteps);

  return {
    blob,
    captureCount: serializedCaptures.length,
    projectCount: serializedProjects.length,
  };
}

/**
 * Restores a complete ZIP archive generated by `buildFullZipBackup` into IndexedDB.
 */
export async function restoreFullZipBackup(
  file: File,
  onProgress?: (current: number, total: number) => void
): Promise<{
  manifest: BackupSchemaV2;
  restoredProjects: ProjectRecord[];
  restoredCapturesCount: number;
} | null> {
  try {
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(file);
    const manifestEntry = zip.file('manifest.json');
    if (!manifestEntry) return null;

    const manifestText = await manifestEntry.async('text');
    const manifest = parseBackupPayload(manifestText);
    if (!manifest) return null;

    const captureMetas = manifest.captures ?? [];
    const totalSteps = manifest.projects.length + captureMetas.length + 1;
    let step = 0;

    const restoredProjects: ProjectRecord[] = [];
    for (const pm of manifest.projects) {
      let coverThumbBlob: Blob | undefined;
      if (pm.hasCover) {
        const coverFile = zip.file(`covers/${pm.id}.jpg`);
        if (coverFile) {
          const ab = await coverFile.async('arraybuffer');
          coverThumbBlob = new Blob([ab], { type: 'image/jpeg' });
        }
      }
      const record: ProjectRecord = {
        id: pm.id,
        title: pm.title,
        createdAt: pm.createdAt,
        updatedAt: pm.updatedAt,
        videoMeta: pm.videoMeta,
        lastTimeSec: pm.lastTimeSec,
        ranges: pm.ranges,
        markers: pm.markers,
        favorite: pm.favorite,
        captureCount: pm.captureCount,
        coverThumbBlob,
      };
      await saveProject(record);
      restoredProjects.push(record);
      step++;
      onProgress?.(step, totalSteps);
    }

    const capturesBatch: CaptureItem[] = [];
    for (const cm of captureMetas) {
      const imgEntry = zip.file(cm.imagePath);
      const thumbEntry = zip.file(cm.thumbPath);
      if (!imgEntry || !thumbEntry) {
        step++;
        onProgress?.(step, totalSteps);
        continue;
      }
      const [imgAb, thumbAb] = await Promise.all([
        imgEntry.async('arraybuffer'),
        thumbEntry.async('arraybuffer'),
      ]);
      const imageBlob = new Blob([imgAb], { type: cm.imageMime || 'image/jpeg' });
      const thumbBlob = new Blob([thumbAb], { type: cm.thumbMime || 'image/jpeg' });
      capturesBatch.push({
        id: cm.id,
        projectId: cm.projectId,
        timeSec: cm.timeSec,
        frameIndex: cm.frameIndex,
        width: cm.width,
        height: cm.height,
        sharpness: cm.sharpness,
        dHash: cm.dHash,
        favorite: cm.favorite,
        duplicateOf: cm.duplicateOf,
        duplicateDistance: cm.duplicateDistance,
        deleted: cm.deleted,
        collections: cm.collections,
        tags: cm.tags,
        createdAt: cm.createdAt,
        imageBlob,
        thumbBlob,
      });
      if (capturesBatch.length >= 25) {
        await saveCapturesBulk(capturesBatch.splice(0, capturesBatch.length));
      }
      step++;
      onProgress?.(step, totalSteps);
    }
    if (capturesBatch.length > 0) {
      await saveCapturesBulk(capturesBatch);
    }

    await saveSettings(manifest.settings);
    await saveTaxonomy({ collections: manifest.collections, tags: manifest.tags });
    for (const preset of manifest.presets) {
      await saveCustomPreset(preset);
    }
    for (const exp of manifest.exportHistory) {
      await saveExportHistoryItem(exp);
    }

    onProgress?.(totalSteps, totalSteps);

    return {
      manifest,
      restoredProjects,
      restoredCapturesCount: captureMetas.length,
    };
  } catch {
    return null;
  }
}
