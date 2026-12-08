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

/** URL the webview can play a video file from. */
export const videoSrc = (path: string) => convertFileSrc(path);
