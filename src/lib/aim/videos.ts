// Desktop app calls for recording videos (files in the app data folder).
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { isDesktop } from '../desktop';
import type { VideoFile } from './videoMatch';

export async function listVideos(): Promise<VideoFile[]> {
  return isDesktop ? invoke<VideoFile[]>('aim_videos') : [];
}

export async function deleteVideo(name: string): Promise<void> {
  if (isDesktop) await invoke('aim_delete_video', { name });
}

/**
 * Start using the video folder the app remembers; returns it. The app chooses and
 * remembers the folder itself (the page never names one); `legacy` is the folder
 * an earlier version saved in the settings, taken over once if it holds videos.
 */
export async function setVideoFolder(legacy: string): Promise<string> {
  return isDesktop ? invoke<string>('aim_set_video_dir', { legacy: legacy || null }) : '';
}

/** The video folder in use and its videos at their paths there. */
export interface VideoFolder {
  dir: string;
  videos: VideoFile[];
}

/** Ask for a folder (the app's own dialog), move the videos there and use it; null if cancelled. */
export async function pickVideoFolder(): Promise<VideoFolder | null> {
  return isDesktop ? invoke<VideoFolder | null>('aim_pick_video_dir') : null;
}

/** Move the videos back to the default folder and use it. */
export async function resetVideoFolder(): Promise<VideoFolder | null> {
  return isDesktop ? invoke<VideoFolder>('aim_reset_video_dir') : null;
}

export async function deleteAllVideos(): Promise<void> {
  if (isDesktop) await invoke('aim_delete_all_videos');
}

export interface SteamInfo {
  /** Steam game recording folders found (or the one picked, if it is valid). */
  roots: string[];
  /** When Steam last wrote footage, epoch ms. */
  newest: number | null;
}

export async function steamInfo(folder: string): Promise<SteamInfo> {
  return isDesktop ? invoke<SteamInfo>('aim_steam_info', { folder: folder || null }) : { roots: [], newest: null };
}

export interface SteamClip {
  /** 'pending': Steam is still writing the footage. */
  status: 'ready' | 'pending' | 'none';
  video: VideoFile | null;
  /** Why there is no video (status 'none'). */
  reason?: string | null;
  /** Footage Steam has, epoch ms ranges (status 'none'). */
  spans?: [number, number][];
}

/** Copy Steam's footage of `start`..`end` (epoch ms) into Hone's video folder. */
export async function steamClip(folder: string, start: number, end: number): Promise<SteamClip> {
  if (!isDesktop) return { status: 'none', video: null };
  return invoke<SteamClip>('aim_steam_clip', { folder: folder || null, start, end });
}

/**
 * URL the webview can play a video file from. A compressed video gets its own URL
 * (the app ignores the query), so nothing cached from the original is mixed in.
 */
export const videoSrc = (path: string, compressed?: boolean) => convertFileSrc(path) + (compressed ? '?c' : '');

/** Replace a video with a smaller copy (see compressVideos.ts); returns the new size. */
export async function replaceVideo(name: string, data: ArrayBuffer): Promise<number> {
  // Raw bytes, not JSON: the name goes in a header.
  return invoke<number>('aim_replace_video', new Uint8Array(data), { headers: { name } });
}

/** Videos open in the page (playing, being measured or exported), by name: not replaced meanwhile. */
const open = new Map<string, number>();

/** Mark a video open until the returned function is called. */
export function holdVideo(name: string): () => void {
  open.set(name, (open.get(name) ?? 0) + 1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    const n = (open.get(name) ?? 1) - 1;
    if (n > 0) open.set(name, n);
    else open.delete(name);
  };
}

export const videoOpen = (name: string) => open.has(name);
