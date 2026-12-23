import type { VideoMeta } from '../types/photogramme';
import { MediabunnySession } from './webcodecsEngine';

interface Mp4ProbeInfo {
  fps?: number;
  isVfr?: boolean;
  codecLabel?: string;
}

const STANDARD_FPS = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120];

function snapStandardFps(rawFps: number): number {
  if (!Number.isFinite(rawFps) || rawFps <= 1 || rawFps > 240) return 30;
  for (const std of STANDARD_FPS) {
    if (Math.abs(rawFps - std) / std < 0.014) {
      return std;
    }
  }
  return Math.round(rawFps * 100) / 100;
}

function readFourCC(view: DataView, offset: number): string {
  if (offset + 4 > view.byteLength) return '';
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

function mapCodecFourCC(fourcc: string): string | undefined {
  switch (fourcc) {
    case 'avc1':
    case 'avc3':
      return 'H.264 / AVC';
    case 'hvc1':
    case 'hev1':
      return 'H.265 / HEVC';
    case 'vp09':
      return 'VP9';
    case 'vp08':
      return 'VP8';
    case 'av01':
      return 'AV1';
    case 'mp4v':
      return 'MPEG-4 Visual';
    case 'apch':
    case 'apcn':
    case 'apcs':
    case 'apco':
    case 'ap4h':
      return 'Apple ProRes';
    default:
      return undefined;
  }
}

function parseIsoBoxes(
  view: DataView,
  start: number,
  end: number,
  onBox: (type: string, payloadStart: number, boxEnd: number) => void
) {
  let pos = start;
  while (pos + 8 <= end) {
    let size = view.getUint32(pos, false);
    const type = readFourCC(view, pos + 4);
    let headerSize = 8;

    if (size === 1) {
      if (pos + 16 > end) break;
      const hi = view.getUint32(pos + 8, false);
      const lo = view.getUint32(pos + 12, false);
      size = hi * 4294967296 + lo;
      headerSize = 16;
    } else if (size === 0) {
      size = end - pos;
    }

    if (size < headerSize || pos + size > end) break;
    onBox(type, pos + headerSize, pos + size);
    pos += size;
  }
}

function extractMoovInfo(buf: ArrayBuffer): Mp4ProbeInfo | null {
  const view = new DataView(buf);
  const len = view.byteLength;
  const result: Mp4ProbeInfo = {};

  const parseMoovPayload = (moovStart: number, moovEnd: number) => {
    parseIsoBoxes(view, moovStart, moovEnd, (type, pStart, bEnd) => {
      if (type !== 'trak') return;

      let isVideoTrack = false;
      let timescale = 0;
      let sampleCountTotal = 0;
      let sampleDurationTotal = 0;
      let minDelta = Infinity;
      let maxDelta = 0;
      let significantBuckets = 0;
      let detectedCodec: string | undefined;

      parseIsoBoxes(view, pStart, bEnd, (tType, tpStart, tbEnd) => {
        if (tType !== 'mdia') return;
        parseIsoBoxes(view, tpStart, tbEnd, (mType, mpStart, mbEnd) => {
          if (mType === 'hdlr' && mpStart + 12 <= mbEnd) {
            const handlerType = readFourCC(view, mpStart + 8);
            if (handlerType === 'vide') isVideoTrack = true;
          } else if (mType === 'mdhd' && mpStart + 20 <= mbEnd) {
            const version = view.getUint8(mpStart);
            if (version === 1 && mpStart + 24 <= mbEnd) {
              timescale = view.getUint32(mpStart + 20, false);
            } else if (version === 0 && mpStart + 16 <= mbEnd) {
              timescale = view.getUint32(mpStart + 12, false);
            }
          } else if (mType === 'minf') {
            parseIsoBoxes(view, mpStart, mbEnd, (miType, mipStart, mibEnd) => {
              if (miType !== 'stbl') return;
              parseIsoBoxes(view, mipStart, mibEnd, (sType, spStart, sbEnd) => {
                if (sType === 'stsd' && spStart + 16 <= sbEnd) {
                  const entryFourCC = readFourCC(view, spStart + 12);
                  detectedCodec = mapCodecFourCC(entryFourCC);
                } else if (sType === 'stts' && spStart + 8 <= sbEnd) {
                  const entryCount = view.getUint32(spStart + 4, false);
                  let cur = spStart + 8;
                  const maxEntries = Math.min(entryCount, 4096);
                  for (let i = 0; i < maxEntries && cur + 8 <= sbEnd; i++) {
                    const count = view.getUint32(cur, false);
                    const delta = view.getUint32(cur + 4, false);
                    cur += 8;
                    if (count > 0 && delta > 0) {
                      sampleCountTotal += count;
                      sampleDurationTotal += count * delta;
                      if (count >= 3 || maxEntries <= 4) {
                        if (delta < minDelta) minDelta = delta;
                        if (delta > maxDelta) maxDelta = delta;
                        significantBuckets++;
                      }
                    }
                  }
                }
              });
            });
          }
        });
      });

      if (isVideoTrack) {
        if (detectedCodec) result.codecLabel = detectedCodec;
        if (timescale > 0 && sampleCountTotal > 0 && sampleDurationTotal > 0) {
          const avgFps = (sampleCountTotal * timescale) / sampleDurationTotal;
          result.fps = snapStandardFps(avgFps);
          result.isVfr =
            significantBuckets > 1 &&
            minDelta > 0 &&
            Number.isFinite(minDelta) &&
            (maxDelta - minDelta) / minDelta > 0.12;
        }
      }
    });
  };

  let foundMoov = false;
  parseIsoBoxes(view, 0, len, (type, pStart, bEnd) => {
    if (type === 'moov') {
      foundMoov = true;
      parseMoovPayload(pStart, bEnd);
    }
  });

  if (!foundMoov) {
    for (let i = 4; i <= len - 8; i++) {
      if (
        view.getUint8(i) === 0x6d &&
        view.getUint8(i + 1) === 0x6f &&
        view.getUint8(i + 2) === 0x6f &&
        view.getUint8(i + 3) === 0x76
      ) {
        const size = view.getUint32(i - 4, false);
        if (size >= 16 && i - 4 + size <= len) {
          foundMoov = true;
          parseMoovPayload(i + 4, i - 4 + size);
          if (result.fps || result.codecLabel) break;
        }
      }
    }
  }

  return foundMoov && (result.fps || result.codecLabel) ? result : null;
}

async function inspectMp4Container(file: File): Promise<Mp4ProbeInfo | null> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const isIsoContainer =
    ext === 'mp4' ||
    ext === 'mov' ||
    ext === 'm4v' ||
    file.type.includes('mp4') ||
    file.type.includes('quicktime');
  if (!isIsoContainer) return null;

  try {
    const headSize = Math.min(file.size, 512 * 1024);
    const headBuf = await file.slice(0, headSize).arrayBuffer();
    const headInfo = extractMoovInfo(headBuf);
    if (headInfo?.fps) return headInfo;

    if (file.size > headSize) {
      const tailSize = Math.min(file.size, 1536 * 1024);
      const tailBuf = await file.slice(file.size - tailSize, file.size).arrayBuffer();
      const tailInfo = extractMoovInfo(tailBuf);
      if (tailInfo) {
        return {
          fps: tailInfo.fps ?? headInfo?.fps,
          isVfr: tailInfo.isVfr ?? headInfo?.isVfr,
          codecLabel: tailInfo.codecLabel ?? headInfo?.codecLabel,
        };
      }
    }
    return headInfo;
  } catch {
    return null;
  }
}

export type VideoWithRvfc = HTMLVideoElement & {
  requestVideoFrameCallback?: (
    callback: (now: number, metadata: { mediaTime: number; presentedFrames: number }) => void
  ) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

/**
 * Waits for a specific media event on an HTMLVideoElement with timeout & error handling.
 */
export function waitForVideoEvent(
  target: HTMLVideoElement,
  event: 'loadedmetadata' | 'loadeddata' | 'seeked',
  timeoutMs = 15000
): Promise<boolean> {
  return new Promise((resolve) => {
    let finished = false;
    const finish = (ok: boolean) => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timer);
      target.removeEventListener(event, onDone);
      target.removeEventListener('error', onFail);
      resolve(ok);
    };
    const onDone = () => finish(true);
    const onFail = () => finish(false);
    const timer = window.setTimeout(() => finish(false), timeoutMs);
    target.addEventListener(event, onDone, { once: true });
    target.addEventListener('error', onFail, { once: true });
  });
}

function isLikelyVideoFile(file: File): boolean {
  if (file.type.startsWith('video/')) return true;
  return /\.(mp4|mov|webm|mkv|m4v|avi|ogv|3gp|ts|mts)$/i.test(file.name);
}

/**
 * Zero-decoder import probe:
 * 1. Uses Mediabunny's pure-TypeScript lazy container demuxer (MP4, MOV, WebM, MKV, TS)
 *    to extract exact dimensions, duration, real FPS, VFR, codec & HDR WITHOUT opening
 *    any detached <video> element (eliminating Android MediaCodec conflicts!).
 * 2. Falls back to pure binary MP4 inspection + letting the single persistent Studio <video>
 *    populate dimensions/duration directly on loadedmetadata for exotic containers.
 */
export async function probeLocalVideoFile(file: File): Promise<{
  meta: VideoMeta;
  objectUrl: string;
  previewDataUrl: string;
  mediabunnySession: MediabunnySession | null;
}> {
  if (!isLikelyVideoFile(file)) {
    throw new Error('Not a valid video file');
  }

  const ext = file.name.split('.').pop()?.toUpperCase() || 'VIDEO';
  const colorSpace =
    typeof window.matchMedia === 'function' && window.matchMedia('(color-gamut: p3)').matches
      ? 'sRGB / Display-P3'
      : 'BT.709 · sRGB';

  // Primary path: pure TypeScript Mediabunny demuxer (0 detached <video> elements!)
  const session = await MediabunnySession.open(file);
  if (session) {
    if (session.info.width * session.info.height > 40_000_000) {
      session.dispose();
      throw new Error('Video resolution exceeds 40 megapixels limit');
    }

    const objectUrl = URL.createObjectURL(file);
    const codecPart =
      session.info.codecLabel ??
      (file.type ? file.type.replace('video/', '').toUpperCase() : 'Natifs');

    const meta: VideoMeta = {
      name: file.name,
      title: file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '),
      mimeType: file.type || `video/${ext.toLowerCase()}`,
      sizeBytes: file.size,
      width: session.info.width,
      height: session.info.height,
      durationSec: session.info.durationSec,
      fps: session.info.fps,
      isVfrSuspected: session.info.isVfr,
      codecLabel: `${ext} · ${codecPart}`,
      colorSpace: session.info.isHdr ? 'HDR · BT.2020' : colorSpace,
      isHdr: session.info.isHdr,
      sourceKind: 'file',
    };

    // Keep session open only if WebCodecs VideoDecoder is actually supported on this browser
    if (!session.canDecode) {
      session.dispose();
      return { meta, objectUrl, previewDataUrl: '', mediabunnySession: null };
    }
    return { meta, objectUrl, previewDataUrl: '', mediabunnySession: session };
  }

  // Fallback path for containers not parsed by Mediabunny: STILL zero detached <video> elements!
  // Binary MP4 header gives FPS/codec if ISO-BMFF; the single persistent Studio <video> hydrates width/height/duration.
  const mp4Info = await inspectMp4Container(file);
  const objectUrl = URL.createObjectURL(file);
  const codecPart =
    mp4Info?.codecLabel ?? (file.type ? file.type.replace('video/', '').toUpperCase() : 'Natifs');

  const meta: VideoMeta = {
    name: file.name,
    title: file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '),
    mimeType: file.type || `video/${ext.toLowerCase()}`,
    sizeBytes: file.size,
    width: 0,
    height: 0,
    durationSec: 0,
    fps: mp4Info?.fps ?? 30,
    isVfrSuspected: mp4Info?.isVfr ?? false,
    codecLabel: `${ext} · ${codecPart}`,
    colorSpace,
    isHdr: false,
    sourceKind: 'file',
  };

  return { meta, objectUrl, previewDataUrl: '', mediabunnySession: null };
}

/**
 * Frame-synchronized seek on the single visible <video> element:
 * 1. Register requestVideoFrameCallback BEFORE mutating video.currentTime.
 * 2. Assign video.currentTime = target and await 'seeked'.
 * 3. Await frame presentation (capped at 180ms) or 2x requestAnimationFrame fallback.
 */
export async function seekVideoAndPresent(
  video: HTMLVideoElement,
  seconds: number,
  timeoutMs = 15000
): Promise<boolean> {
  if (!video.src && !video.currentSrc) return false;

  if (video.readyState < 2 || !video.videoWidth) {
    const loaded = await waitForVideoEvent(video, 'loadeddata', timeoutMs);
    if (!loaded || video.readyState < 2 || !video.videoWidth) return false;
  }

  const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
  const target = Math.max(0, Math.min(seconds, Math.max(0, dur - 0.001)));

  if (!video.seeking && Math.abs(video.currentTime - target) < 0.00001 && video.readyState >= 2) {
    return true;
  }

  const rvfcVideo = video as VideoWithRvfc;
  let rvfcHandle = 0;

  const presented: Promise<void> | null =
    typeof rvfcVideo.requestVideoFrameCallback === 'function'
      ? new Promise<void>((resolve) => {
          rvfcHandle = rvfcVideo.requestVideoFrameCallback!(() => resolve());
        })
      : null;

  try {
    const seeked = waitForVideoEvent(video, 'seeked', timeoutMs);
    if (!video.seeking || Math.abs(video.currentTime - target) >= 0.00001) {
      video.currentTime = target;
    }
    const ok = await seeked;
    if (!ok) return false;

    if (presented) {
      await Promise.race([
        presented,
        new Promise<void>((resolve) => window.setTimeout(resolve, 180)),
      ]);
    } else {
      await new Promise<void>((resolve) =>
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()))
      );
    }

    return video.readyState >= 2 && video.videoWidth > 0;
  } finally {
    if (rvfcHandle && typeof rvfcVideo.cancelVideoFrameCallback === 'function') {
      try {
        rvfcVideo.cancelVideoFrameCallback(rvfcHandle);
      } catch {
        // Ignore
      }
    }
  }
}

/**
 * Gently flushes a paused Android MediaCodec SurfaceTexture when GeckoView has decoded a seeked
 * frame internally but hasn't uploaded it to the GPU surface yet.
 */
export async function nudgeVideoSurface(video: HTMLVideoElement): Promise<void> {
  if (!video.src && !video.currentSrc) return;
  const targetTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
  const wasMuted = video.muted;
  const wasPaused = video.paused;

  await new Promise<void>((r) =>
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => r()))
  );

  if (!wasPaused) return;

  try {
    video.muted = true;
    const playPromise = video.play();
    if (playPromise) {
      await Promise.race([
        playPromise.catch(() => undefined),
        new Promise<void>((r) => window.setTimeout(r, 80)),
      ]);
    }
    await new Promise<void>((r) => window.setTimeout(r, 45));
    video.pause();
    video.muted = wasMuted;
    if (Math.abs(video.currentTime - targetTime) > 0.06) {
      await seekVideoAndPresent(video, targetTime, 4000);
    }
  } catch {
    video.muted = wasMuted;
  }
}

/**
 * Serialized exclusive mutex so only one seek/capture task drives the single visible <video> at a time.
 */
export class VideoDecoderQueue {
  private locked = false;
  private waitQueue: Array<() => void> = [];
  private activeJobAbort: (() => void) | null = null;
  private activePriority: 'low' | 'high' = 'low';

  async runExclusive<T>(
    priority: 'low' | 'high',
    task: (isAborted: () => boolean) => Promise<T>,
    externalAbort?: () => boolean
  ): Promise<T | null> {
    let preempted = false;
    const isAborted = () => preempted || Boolean(externalAbort?.());

    if (priority === 'high' && this.locked && this.activePriority === 'low' && this.activeJobAbort) {
      this.activeJobAbort();
    }

    if (this.locked) {
      await new Promise<void>((resolve) => {
        if (priority === 'high') {
          this.waitQueue.unshift(resolve);
        } else {
          this.waitQueue.push(resolve);
        }
      });
    }

    if (isAborted()) {
      this.release();
      return null;
    }

    this.locked = true;
    this.activePriority = priority;
    this.activeJobAbort = () => {
      preempted = true;
    };

    try {
      return await task(isAborted);
    } finally {
      this.activeJobAbort = null;
      this.release();
    }
  }

  private release() {
    const next = this.waitQueue.shift();
    if (next) {
      next();
    } else {
      this.locked = false;
    }
  }
}

export function revokeUrlSafe(url?: string | null) {
  if (url && url.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore
    }
  }
}

export function revokeCaptureListUrls(
  items: Array<{ thumbUrl?: string; imageUrl?: string }>
) {
  for (const item of items) {
    revokeUrlSafe(item.thumbUrl);
    revokeUrlSafe(item.imageUrl);
  }
}
