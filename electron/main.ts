import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
} from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { Readable } from 'stream';
import {
  extractTrackMetadata,
  isSupportedAudioFile,
  scanFolderQueue,
  TrackMetadata,
} from './metadata';

// Privileged scheme for streaming approved local audio with Range/seek & WebAudio CORS support
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let currentApprovedTrackPath: string | null = null;
let currentStreamToken = 0;
let currentQueue: string[] = [];
let currentQueueIndex = 0;
let startupTrackPath: string | null = null;

interface TrackPayload extends TrackMetadata {
  mediaUrl: string;
  queue: { filePath: string; title: string }[];
  queueIndex: number;
}

function buildPayload(filePath: string, rescanFolder: boolean): TrackPayload | null {
  const resolved = path.resolve(filePath);
  if (!isSupportedAudioFile(resolved)) return null;

  if (rescanFolder || currentQueue.length === 0) {
    const scanned = scanFolderQueue(resolved);
    currentQueue = scanned.queue;
    currentQueueIndex = scanned.currentIndex;
  } else {
    const idx = currentQueue.findIndex(
      (item) => item.toLowerCase() === resolved.toLowerCase()
    );
    if (idx >= 0) {
      currentQueueIndex = idx;
    } else {
      const scanned = scanFolderQueue(resolved);
      currentQueue = scanned.queue;
      currentQueueIndex = scanned.currentIndex;
    }
  }

  currentApprovedTrackPath = resolved;
  currentStreamToken += 1;

  const meta = extractTrackMetadata(resolved);
  const queueSummary = currentQueue.map((p) => ({
    filePath: p,
    title: path.basename(p, path.extname(p)),
  }));

  return {
    ...meta,
    mediaUrl: `media://track/${currentStreamToken}`,
    queue: queueSummary,
    queueIndex: currentQueueIndex,
  };
}

function findCliAudioArg(argv: string[]): string | null {
  for (const arg of argv.slice(1)) {
    if (!arg || arg.startsWith('-')) continue;
    if (isSupportedAudioFile(arg)) {
      return path.resolve(arg);
    }
  }
  return null;
}

function resolveIconPath(): string | undefined {
  const candidates = [
    path.join(__dirname, '..', 'assets', 'icon.ico'),
    path.join(process.cwd(), 'assets', 'icon.ico'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}

function createMainWindow() {
  const iconPath = resolveIconPath();

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 760,
    minWidth: 1060,
    minHeight: 680,
    frame: false,
    backgroundColor: '#080b12',
    title: 'Classy&SassyM',
    icon: iconPath,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

const gotSingleInstance = app.requestSingleInstanceLock();
if (!gotSingleInstance) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      const cliAudio = findCliAudioArg(argv);
      if (cliAudio) {
        const payload = buildPayload(cliAudio, true);
        if (payload) {
          mainWindow.webContents.send('player:external-track', payload);
        }
      }
    }
  });
}

app.whenReady().then(() => {
  startupTrackPath = findCliAudioArg(process.argv);

  // Stream strictly the active approved audio file with HTTP 206 byte-range seeking support
  protocol.handle('media', async (request) => {
    if (!currentApprovedTrackPath || !fs.existsSync(currentApprovedTrackPath)) {
      return new Response('No active track', { status: 404 });
    }
    const filePath = currentApprovedTrackPath;
    let stat: fs.Stats;
    try {
      stat = fs.statSync(filePath);
    } catch {
      return new Response('Track unreadable', { status: 404 });
    }

    const total = stat.size;
    const ext = path.extname(filePath).toLowerCase();
    const mimeMap: Record<string, string> = {
      '.mp3': 'audio/mpeg',
      '.flac': 'audio/flac',
      '.wav': 'audio/wav',
      '.ogg': 'audio/ogg',
      '.m4a': 'audio/mp4',
      '.aac': 'audio/aac',
      '.opus': 'audio/ogg',
    };
    const contentType = mimeMap[ext] || 'application/octet-stream';
    const rangeHeader = request.headers.get('range');

    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
      if (match) {
        const start = match[1] ? parseInt(match[1], 10) : 0;
        const end = match[2]
          ? Math.min(total - 1, parseInt(match[2], 10))
          : total - 1;
        if (start >= 0 && start < total && start <= end) {
          const chunkSize = end - start + 1;
          const nodeStream = fs.createReadStream(filePath, { start, end });
          const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream;
          return new Response(webStream, {
            status: 206,
            headers: {
              'Content-Type': contentType,
              'Content-Length': String(chunkSize),
              'Content-Range': `bytes ${start}-${end}/${total}`,
              'Accept-Ranges': 'bytes',
              'Access-Control-Allow-Origin': '*',
            },
          });
        }
      }
    }

    const nodeStream = fs.createReadStream(filePath);
    const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream;
    return new Response(webStream, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(total),
        'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*',
      },
    });
  });

  ipcMain.handle('player:open-dialog', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Classy&SassyM — Abrir canción',
      properties: ['openFile'],
      filters: [
        {
          name: 'Audio (MP3, FLAC, WAV, OGG, M4A)',
          extensions: ['mp3', 'flac', 'wav', 'ogg', 'm4a', 'aac', 'opus'],
        },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return buildPayload(result.filePaths[0], true);
  });

  ipcMain.handle(
    'player:open-path',
    async (_event, rawPath: unknown, rescanFolder: unknown) => {
      if (typeof rawPath !== 'string' || !rawPath.trim()) return null;
      return buildPayload(rawPath, rescanFolder !== false);
    }
  );

  ipcMain.handle('player:open-queue-index', async (_event, index: unknown) => {
    if (typeof index !== 'number' || !Number.isInteger(index)) return null;
    if (index < 0 || index >= currentQueue.length) return null;
    currentQueueIndex = index;
    return buildPayload(currentQueue[index], false);
  });

  ipcMain.handle('player:get-initial-track', async () => {
    if (!startupTrackPath) return null;
    const target = startupTrackPath;
    startupTrackPath = null;
    return buildPayload(target, true);
  });

  ipcMain.handle('window:control', (_event, action: unknown) => {
    if (!mainWindow) return false;
    if (action === 'minimize') {
      mainWindow.minimize();
    } else if (action === 'maximize') {
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      else mainWindow.maximize();
    } else if (action === 'close') {
      mainWindow.close();
    }
    return mainWindow?.isMaximized() ?? false;
  });

  createMainWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
