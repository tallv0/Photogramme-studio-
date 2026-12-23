export type TabKey = 'import' | 'studio' | 'gallery' | 'export' | 'library' | 'settings';

export type Locale = 'fr' | 'en' | 'de' | 'es' | 'zh' | 'ru';
export type ThemeMode =
  | 'system'
  | 'light'
  | 'dark'
  | 'sky-light'
  | 'mint-light'
  | 'violet-dark';
export type AccentColor =
  | 'amber'
  | 'emerald'
  | 'ocean'
  | 'crimson'
  | 'indigo'
  | 'cyan';

export type ExtractionMode =
  | 'manual'
  | 'interval'
  | 'fixedCount'
  | 'scenes'
  | 'best'
  | 'keyframes';

export type ExportFormat = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/avif';
export type CropAspect = 'original' | '16:9' | '1:1' | '9:16' | '4:3' | 'free';

export interface VideoMeta {
  name: string;
  title: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  durationSec: number;
  fps: number;
  isVfrSuspected: boolean;
  codecLabel: string;
  colorSpace: string;
  isHdr?: boolean;
  sourceKind: 'file';
}

export interface TimeRange {
  id: string;
  label: string;
  startSec: number;
  endSec: number;
  enabled: boolean;
}

export interface Marker {
  id: string;
  timeSec: number;
  label: string;
}

export interface SharpnessMetrics {
  score: number; // 0–100 normalized internal index
  laplacianVar: number;
  tenengradEnergy: number;
  anisotropy: number;
  meanLuma: number;
  stdLuma: number;
  isBlackOrFlat: boolean;
  rejectReason?: 'black' | 'white' | 'flat';
}

export interface CaptureItem {
  id: string;
  projectId: string;
  timeSec: number;
  frameIndex: number;
  width: number;
  height: number;
  sharpness: SharpnessMetrics;
  dHash: string;
  favorite: boolean;
  duplicateOf?: string;
  duplicateDistance?: number;
  deleted: boolean;
  collections: string[];
  tags: string[];
  createdAt: number;
  imageBlob: Blob;
  thumbBlob: Blob;
  thumbUrl?: string;
  imageUrl?: string;
}

export interface ProjectRecord {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  videoMeta: VideoMeta;
  lastTimeSec: number;
  ranges: TimeRange[];
  markers: Marker[];
  favorite: boolean;
  captureCount: number;
  coverThumbBlob?: Blob;
  coverThumbUrl?: string;
}

export interface ExportSettings {
  format: ExportFormat;
  quality: number; // 1–100
  resizeMode: 'native' | 'custom_px' | 'percent';
  width: number;
  height: number;
  percent: number;
  lockAspect: boolean;
  crop: CropAspect;
  freeCrop: { top: number; right: number; bottom: number; left: number };
  rotation: 0 | 90 | 180 | 270;
  flipH: boolean;
  flipV: boolean;
  brightness: number; // -50 to 50
  contrast: number; // -50 to 50
  sharpen: number; // 0 to 100
  deinterlace: boolean;
  hdrToneMap: boolean;
  watermark: WatermarkSettings;
  nameTemplate: string;
  includeMetadataHeader: boolean;
  sidecarFormat: 'none' | 'json' | 'csv';
  contactColumns: number;
  contactMarginPx: number;
  contactIncludeTimecode: boolean;
  contactIncludeScore: boolean;
}

export type WatermarkPosition =
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right'
  | 'center';

export type WatermarkScale = 'sm' | 'md' | 'lg';

export interface WatermarkSettings {
  enabled: boolean;
  showText: boolean;
  text: string;
  showTimecode: boolean;
  showLogo: boolean;
  logoDataUrl: string;
  position: WatermarkPosition;
  opacity: number; // 10–100
  scale: WatermarkScale;
}

export interface ExportPreset {
  id: string;
  name: string;
  builtIn?: boolean;
  settings: Partial<ExportSettings>;
}

export interface ExportHistoryItem {
  id: string;
  projectId: string;
  projectName: string;
  createdAt: number;
  kind: 'single' | 'zip' | 'contact_png' | 'contact_pdf';
  formatLabel: string;
  imageCount: number;
  totalBytes: number;
  elapsedMs: number;
}

export interface AppSettings {
  locale: Locale;
  theme: ThemeMode;
  accent: AccentColor;
  highContrast: boolean;
  reduceMotion: boolean;
  autoSave: boolean;
  zeroHistory: boolean;
  defaultExportFormat: ExportFormat;
  defaultExportQuality: number;
  defaultExtractionMode: ExtractionMode;
  enableDedup: boolean;
  dHashThreshold: number; // Hamming distance <= threshold => probable duplicate
  minSharpness: number;
  rejectBlackWhiteFlat: boolean;
  analysisWidth: 320 | 480 | 640;
  ecoMode: boolean;
  hdrMode: 'auto' | 'on' | 'off';
}

export interface BatchQueueProgress {
  videoIndex: number;
  videoTotal: number;
  videoName: string;
  frameCurrent: number;
  frameTotal: number;
}

export interface QueueItem {
  id: string;
  meta: VideoMeta;
  file?: File;
  objectUrl?: string;
  status: 'ready' | 'queued' | 'error';
  errorMessage?: string;
  previewDataUrl?: string;
}

export interface FormatCapabilities {
  jpeg: boolean;
  png: boolean;
  webp: boolean;
  avif: boolean;
}

export interface HistogramData {
  luma: number[];
  r: number[];
  g: number[];
  b: number[];
}

export interface StudioOverlays {
  thirds: boolean;
  center: boolean;
  safe: boolean;
  histogram: boolean;
}
