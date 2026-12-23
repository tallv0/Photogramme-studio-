/**
 * Automatic Zero-Permission Disk Cache using the Origin Private File System (OPFS).
 * Creates and manages its own private `photogramme-cache/` directory automatically
 * on Chrome Android, Desktop Chrome, Edge, Safari, and Firefox — delivering raw
 * filesystem speeds for cached filmstrips and binary capture blobs without IndexedDB stalls.
 */

export interface CachedFilmstripEntry {
  timeSec: number;
  score: number;
  blob: Blob;
}

interface FilmstripManifest {
  version: 1;
  updatedAt: number;
  items: Array<{ timeSec: number; score: number; file: string }>;
}

const ROOT_DIR = 'photogramme-cache';
const FILMSTRIPS_DIR = 'filmstrips';
const CAPTURES_DIR = 'captures';
const MAX_CACHED_FILMSTRIPS = 16;

let opfsSupportedCache: boolean | null = null;
let rootDirPromise: Promise<FileSystemDirectoryHandle | null> | null = null;

async function getCacheRootDir(): Promise<FileSystemDirectoryHandle | null> {
  if (opfsSupportedCache === false) return null;
  if (rootDirPromise) return rootDirPromise;

  rootDirPromise = (async () => {
    try {
      if (
        typeof navigator === 'undefined' ||
        !navigator.storage ||
        typeof navigator.storage.getDirectory !== 'function'
      ) {
        opfsSupportedCache = false;
        return null;
      }
      const root = await navigator.storage.getDirectory();
      const appDir = await root.getDirectoryHandle(ROOT_DIR, { create: true });
      opfsSupportedCache = true;
      return appDir;
    } catch {
      opfsSupportedCache = false;
      return null;
    }
  })();

  return rootDirPromise;
}

async function getSubDir(
  name: string,
  create = true
): Promise<FileSystemDirectoryHandle | null> {
  const root = await getCacheRootDir();
  if (!root) return null;
  try {
    return await root.getDirectoryHandle(name, { create });
  } catch {
    return null;
  }
}

async function writeBlobFile(
  dir: FileSystemDirectoryHandle,
  filename: string,
  data: Blob | string
): Promise<boolean> {
  try {
    const fileHandle = await dir.getFileHandle(filename, { create: true });
    if (typeof fileHandle.createWritable !== 'function') return false;
    const writable = await fileHandle.createWritable();
    try {
      await writable.write(data);
    } finally {
      await writable.close();
    }
    return true;
  } catch {
    return false;
  }
}

async function readBlobFile(
  dir: FileSystemDirectoryHandle,
  filename: string
): Promise<Blob | null> {
  try {
    const fileHandle = await dir.getFileHandle(filename, { create: false });
    const file = await fileHandle.getFile();
    return file.size > 0 ? file : null;
  } catch {
    return null;
  }
}

export function buildVideoCacheKey(
  name: string,
  sizeBytes: number,
  durationSec: number,
  ecoMode: boolean
): string {
  const safeName = name.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 48);
  const durTag = Math.round(Math.max(0, durationSec) * 10);
  return `${safeName}_${sizeBytes}_${durTag}_${ecoMode ? 'eco' : 'hq'}`;
}

/**
 * Loads a previously cached filmstrip for this exact video directly from OPFS disk (< 30ms).
 */
export async function loadCachedFilmstrip(
  cacheKey: string
): Promise<CachedFilmstripEntry[] | null> {
  const filmstripsRoot = await getSubDir(FILMSTRIPS_DIR, false);
  if (!filmstripsRoot) return null;

  try {
    const vidDir = await filmstripsRoot.getDirectoryHandle(cacheKey, { create: false });
    const manifestBlob = await readBlobFile(vidDir, 'manifest.json');
    if (!manifestBlob) return null;
    const manifest = JSON.parse(await manifestBlob.text()) as FilmstripManifest;
    if (manifest?.version !== 1 || !Array.isArray(manifest.items) || !manifest.items.length) {
      return null;
    }

    const loaded = await Promise.all(
      manifest.items.map(async (item) => {
        const blob = await readBlobFile(vidDir, item.file);
        if (!blob) return null;
        return {
          timeSec: item.timeSec,
          score: item.score,
          blob,
        };
      })
    );

    if (loaded.some((entry) => entry === null)) return null;
    return loaded as CachedFilmstripEntry[];
  } catch {
    return null;
  }
}

/**
 * Persists a generated filmstrip to OPFS disk in the background and evicts oldest entries beyond limit.
 */
export async function saveCachedFilmstrip(
  cacheKey: string,
  entries: CachedFilmstripEntry[]
): Promise<void> {
  if (!entries.length) return;
  const filmstripsRoot = await getSubDir(FILMSTRIPS_DIR, true);
  if (!filmstripsRoot) return;

  try {
    const vidDir = await filmstripsRoot.getDirectoryHandle(cacheKey, { create: true });
    const manifestItems: FilmstripManifest['items'] = [];

    const writes = entries.map(async (entry, idx) => {
      const file = `f_${String(idx).padStart(2, '0')}.jpg`;
      const ok = await writeBlobFile(vidDir, file, entry.blob);
      if (ok) {
        manifestItems[idx] = { timeSec: entry.timeSec, score: entry.score, file };
      }
    });
    await Promise.all(writes);

    const validItems = manifestItems.filter(Boolean);
    if (validItems.length === entries.length) {
      const manifest: FilmstripManifest = {
        version: 1,
        updatedAt: Date.now(),
        items: validItems,
      };
      await writeBlobFile(vidDir, 'manifest.json', JSON.stringify(manifest));
    }

    // Evict oldest cached filmstrips beyond MAX_CACHED_FILMSTRIPS
    void evictOldFilmstrips(filmstripsRoot);
  } catch {
    // Non-fatal cache write failure
  }
}

async function evictOldFilmstrips(filmstripsRoot: FileSystemDirectoryHandle): Promise<void> {
  try {
    const iterable = filmstripsRoot as FileSystemDirectoryHandle & {
      entries?: () => AsyncIterableIterator<[string, FileSystemHandle]>;
    };
    if (typeof iterable.entries !== 'function') return;

    const dirs: Array<{ name: string; updatedAt: number }> = [];
    for await (const [name, handle] of iterable.entries()) {
      if (handle.kind !== 'directory') continue;
      let updatedAt = 0;
      try {
        const mBlob = await readBlobFile(handle as FileSystemDirectoryHandle, 'manifest.json');
        if (mBlob) {
          const parsed = JSON.parse(await mBlob.text()) as { updatedAt?: number };
          updatedAt = parsed.updatedAt ?? 0;
        }
      } catch {
        updatedAt = 0;
      }
      dirs.push({ name, updatedAt });
    }

    if (dirs.length <= MAX_CACHED_FILMSTRIPS) return;
    dirs.sort((a, b) => a.updatedAt - b.updatedAt);
    const excess = dirs.slice(0, dirs.length - MAX_CACHED_FILMSTRIPS);
    for (const old of excess) {
      try {
        await filmstripsRoot.removeEntry(old.name, { recursive: true });
      } catch {
        // Ignore
      }
    }
  } catch {
    // Ignore
  }
}

/**
 * Stores a capture's full-resolution image and thumbnail binary files directly in OPFS.
 * Returns true if both files were written to disk successfully.
 */
export async function saveCaptureBlobsToOpfs(
  captureId: string,
  imageBlob: Blob,
  thumbBlob: Blob
): Promise<boolean> {
  const dir = await getSubDir(CAPTURES_DIR, true);
  if (!dir) return false;
  const safeId = captureId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const [okImg, okThumb] = await Promise.all([
    writeBlobFile(dir, `${safeId}.img`, imageBlob),
    writeBlobFile(dir, `${safeId}.thumb`, thumbBlob),
  ]);
  return okImg && okThumb;
}

/**
 * Reads a capture's binary files back from OPFS.
 */
export async function loadCaptureBlobsFromOpfs(
  captureId: string
): Promise<{ imageBlob: Blob; thumbBlob: Blob } | null> {
  const dir = await getSubDir(CAPTURES_DIR, false);
  if (!dir) return null;
  const safeId = captureId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const [imageBlob, thumbBlob] = await Promise.all([
    readBlobFile(dir, `${safeId}.img`),
    readBlobFile(dir, `${safeId}.thumb`),
  ]);
  if (!imageBlob || !thumbBlob) return null;
  return { imageBlob, thumbBlob };
}

/**
 * Deletes binary capture files from OPFS.
 */
export async function deleteCaptureBlobsFromOpfs(captureIds: string[]): Promise<void> {
  if (!captureIds.length) return;
  const dir = await getSubDir(CAPTURES_DIR, false);
  if (!dir) return;
  await Promise.all(
    captureIds.map(async (id) => {
      const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_');
      await dir.removeEntry(`${safeId}.img`).catch(() => {});
      await dir.removeEntry(`${safeId}.thumb`).catch(() => {});
    })
  );
}

/**
 * Completely purges the auto-created `photogramme-cache/` OPFS directory.
 */
export async function purgeOpfsCache(): Promise<void> {
  try {
    if (
      typeof navigator === 'undefined' ||
      !navigator.storage ||
      typeof navigator.storage.getDirectory !== 'function'
    ) {
      return;
    }
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(ROOT_DIR, { recursive: true }).catch(() => {});
    rootDirPromise = null;
  } catch {
    // Ignore
  }
}

export async function isOpfsCacheAvailable(): Promise<boolean> {
  const dir = await getCacheRootDir();
  return Boolean(dir);
}

export interface OpfsCacheStats {
  available: boolean;
  filmstripBytes: number;
  filmstripCount: number;
  captureBytes: number;
  captureCount: number;
}

async function measureDirectoryBytes(
  dir: FileSystemDirectoryHandle
): Promise<{ bytes: number; files: number; subdirs: number }> {
  let bytes = 0;
  let files = 0;
  let subdirs = 0;
  try {
    const iterable = dir as FileSystemDirectoryHandle & {
      entries?: () => AsyncIterableIterator<[string, FileSystemHandle]>;
    };
    if (typeof iterable.entries !== 'function') return { bytes, files, subdirs };

    for await (const [, handle] of iterable.entries()) {
      if (handle.kind === 'file') {
        try {
          const f = await (handle as FileSystemFileHandle).getFile();
          bytes += f.size;
          files++;
        } catch {
          // Ignore unreadable entry
        }
      } else if (handle.kind === 'directory') {
        subdirs++;
        const sub = await measureDirectoryBytes(handle as FileSystemDirectoryHandle);
        bytes += sub.bytes;
        files += sub.files;
      }
    }
  } catch {
    // Ignore
  }
  return { bytes, files, subdirs };
}

/**
 * Inspects real byte usage and counts inside `photogramme-cache/filmstrips` vs `captures`.
 */
export async function getOpfsCacheStats(): Promise<OpfsCacheStats> {
  const root = await getCacheRootDir();
  if (!root) {
    return {
      available: false,
      filmstripBytes: 0,
      filmstripCount: 0,
      captureBytes: 0,
      captureCount: 0,
    };
  }

  const [filmstripsDir, capturesDir] = await Promise.all([
    getSubDir(FILMSTRIPS_DIR, false),
    getSubDir(CAPTURES_DIR, false),
  ]);

  const [filmStats, capStats] = await Promise.all([
    filmstripsDir
      ? measureDirectoryBytes(filmstripsDir)
      : Promise.resolve({ bytes: 0, files: 0, subdirs: 0 }),
    capturesDir
      ? measureDirectoryBytes(capturesDir)
      : Promise.resolve({ bytes: 0, files: 0, subdirs: 0 }),
  ]);

  return {
    available: true,
    filmstripBytes: filmStats.bytes,
    filmstripCount: filmStats.subdirs,
    captureBytes: capStats.bytes,
    captureCount: Math.floor(capStats.files / 2),
  };
}

/**
 * Clears ONLY the regenerable `filmstrips/` cache inside OPFS without touching user captures or projects.
 */
export async function clearFilmstripOpfsCache(): Promise<void> {
  const root = await getCacheRootDir();
  if (!root) return;
  try {
    await root.removeEntry(FILMSTRIPS_DIR, { recursive: true }).catch(() => {});
  } catch {
    // Ignore
  }
}

