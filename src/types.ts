export interface LyricLine {
  time: number;
  text: string;
  isBackground?: boolean;
}

export interface QueueEntry {
  filePath: string;
  title: string;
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
  queue: QueueEntry[];
  queueIndex: number;
}

export type RepeatMode = 'none' | 'all' | 'one';

export type DrawingStyle = 'faithful' | 'vector';

export interface PlayerSettings {
  showDrawingPercent: boolean;
  drawingStyle: DrawingStyle;
  spinningVinyl: boolean;
  ambientIntensity: 'subtle' | 'balanced' | 'vivid';
}

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export interface DynamicPalette {
  c0: RGB;
  c1: RGB;
  c2: RGB;
  c3: RGB;
  accent: RGB;
  accentSecondary: RGB;
  accentCss: string;
  accentSecondaryCss: string;
  accentGlowCss: string;
  textMutedCss: string;
}

declare global {
  interface Window {
    classyAPI?: {
      openFileDialog: () => Promise<TrackPayload | null>;
      openPath: (filePath: string, rescanFolder?: boolean) => Promise<TrackPayload | null>;
      openQueueIndex: (index: number) => Promise<TrackPayload | null>;
      getInitialTrack: () => Promise<TrackPayload | null>;
      getPathForDroppedFile: (file: File) => string;
      windowControl: (action: 'minimize' | 'maximize' | 'close') => Promise<boolean>;
      onExternalOpen: (callback: (payload: TrackPayload) => void) => () => void;
    };
  }
}
