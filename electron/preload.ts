import { contextBridge, ipcRenderer, webUtils } from 'electron';

export interface LyricLine {
  time: number;
  text: string;
  isBackground?: boolean;
}

export interface TrackPayload {
  filePath: string;
  fileName: string;
  format: string;
  title: string;
  artist: string;
  album: string;
  coverDataUrl: string | null;
  lyrics: LyricLine[];
  lyricsSynced: boolean;
  lyricsSource: 'lrc-file' | 'embedded-synced' | 'embedded-plain' | 'none';
  mediaUrl: string;
  queue: { filePath: string; title: string }[];
  queueIndex: number;
}

const api = {
  openFileDialog: (): Promise<TrackPayload | null> =>
    ipcRenderer.invoke('player:open-dialog'),
  openPath: (filePath: string, rescanFolder = true): Promise<TrackPayload | null> =>
    ipcRenderer.invoke('player:open-path', filePath, rescanFolder),
  openQueueIndex: (index: number): Promise<TrackPayload | null> =>
    ipcRenderer.invoke('player:open-queue-index', index),
  getInitialTrack: (): Promise<TrackPayload | null> =>
    ipcRenderer.invoke('player:get-initial-track'),
  getPathForDroppedFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  windowControl: (action: 'minimize' | 'maximize' | 'close'): Promise<boolean> =>
    ipcRenderer.invoke('window:control', action),
  onExternalOpen: (callback: (payload: TrackPayload) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: TrackPayload) =>
      callback(payload);
    ipcRenderer.on('player:external-track', handler);
    return () => ipcRenderer.removeListener('player:external-track', handler);
  },
};

contextBridge.exposeInMainWorld('classyAPI', api);
