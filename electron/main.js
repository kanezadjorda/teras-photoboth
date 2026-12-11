import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { DEFAULTS, CANVAS_SPECS } from '../src/shared/constants.js';

const require = createRequire(import.meta.url);
const { app, BrowserWindow, screen, ipcMain, session, dialog, systemPreferences, shell } = require('electron');

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const isDev = process.env.NODE_ENV !== 'production' && (app ? !app.isPackaged : true);
const VITE_DEV_SERVER = `http://localhost:${DEFAULTS.CLIENT_PORT}`;

let adminWindow = null;
let kioskWindow = null;

// Pastikan hanya satu instance aplikasi berjalan agar port server & file DB tidak bentrok
const gotSingleInstanceLock = app ? app.requestSingleInstanceLock() : true;
if (!gotSingleInstanceLock) {
  app.quit();
} else if (app) {
  app.on('second-instance', () => {
    if (adminWindow && !adminWindow.isDestroyed()) {
      if (adminWindow.isMinimized()) adminWindow.restore();
      adminWindow.focus();
    }
  });
}

function isHttpUrl(value) {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Menerapkan konfigurasi keamanan ketat untuk BrowserWindow
 * Mengacu pada Praktik Terbaik Keamanan Electron Windows 11 & PRD
 */
function applySecurityHandlers(win, { allowExternalLinks = false } = {}) {
  if (!win) return;

  // 1. Validasi Navigasi: Cegah navigasi ke sembarang URL eksternal
  win.webContents.on('will-navigate', (event, navigationUrl) => {
    try {
      const parsedUrl = new URL(navigationUrl);
      if (isDev) {
        const allowedOrigin = new URL(VITE_DEV_SERVER).origin;
        if (parsedUrl.origin === allowedOrigin) return;
      } else {
        if (parsedUrl.protocol === 'file:') return;
      }
    } catch {
      // URL tidak valid, langsung blokir
    }
    event.preventDefault();
    console.warn(`[Security] Navigasi eksternal diblokir: ${navigationUrl}`);
  });

  // 2. Cegah pembukaan jendela/tab baru di dalam aplikasi (window.open, target="_blank").
  //    Admin boleh membuka tautan http(s) (mis. "Buka Web Galeri") di browser sistem;
  //    kiosk tetap memblokir semuanya agar pelanggan tidak keluar dari aplikasi.
  win.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (allowExternalLinks && isHttpUrl(targetUrl)) {
      shell.openExternal(targetUrl).catch((err) => {
        console.warn(`[Electron] Gagal membuka tautan di browser: ${err.message}`);
      });
    } else {
      console.warn(`[Security] Pembukaan jendela eksternal ditolak: ${targetUrl}`);
    }
    return { action: 'deny' };
  });

  // 3. Nonaktifkan menu bar default pada kiosk dan mode fullscreen
  win.removeMenu();

  // Aktifkan pintasan reload & DevTools untuk lingkungan development
  if (isDev) {
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown') {
        if (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r')) {
          win.reload();
          event.preventDefault();
        } else if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) {
          win.webContents.toggleDevTools();
          event.preventDefault();
        }
      }
    });
  }

  // 4. Log pesan dan kegagalan load dari renderer untuk kemudahan diagnosis
  win.webContents.on('console-message', (_event, _level, message, line, sourceId) => {
    console.log(`[Renderer] [${win.getTitle()}] ${message} (${sourceId}:${line})`);
  });

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error(`[Renderer Fail] [${win.getTitle()}] ${validatedURL}: ${errorDescription} (${errorCode})`);
  });
}

async function createWindows() {
  const displays = screen.getAllDisplays();
  const primaryDisplay = screen.getPrimaryDisplay();
  const secondaryDisplay = displays.find((d) => d.id !== primaryDisplay.id) || primaryDisplay;

  // WebPreferences dengan isolasi ketat sesuai panduan keamanan
  const webPreferences = {
    preload: resolve(__dirname, 'preload.cjs'),
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    sandbox: true,
    webviewTag: false
  };

  // 1. Admin Window (Layar Laptop / Monitor Utama)
  adminWindow = new BrowserWindow({
    title: 'Photobooth Staff Admin',
    width: 1280,
    height: 800,
    x: primaryDisplay.bounds.x + 50,
    y: primaryDisplay.bounds.y + 50,
    webPreferences
  });
  applySecurityHandlers(adminWindow, { allowExternalLinks: true });

  // 2. Kiosk Window (Layar Kiosk / Monitor Kedua)
  kioskWindow = new BrowserWindow({
    title: 'Photobooth Kiosk',
    x: secondaryDisplay.bounds.x,
    y: secondaryDisplay.bounds.y,
    width: secondaryDisplay.bounds.width,
    height: secondaryDisplay.bounds.height,
    fullscreen: !isDev,
    autoHideMenuBar: true,
    webPreferences
  });
  applySecurityHandlers(kioskWindow);

  // Tutup jendela kiosk dengan aman (keluar fullscreen dulu untuk macOS) saat admin ditutup
  adminWindow.on('closed', () => {
    adminWindow = null;
    if (kioskWindow && !kioskWindow.isDestroyed()) {
      if (kioskWindow.isFullScreen()) {
        kioskWindow.setFullScreen(false);
      }
      kioskWindow.close();
    }
    kioskWindow = null;
    app.quit();
  });

  kioskWindow.on('closed', () => {
    kioskWindow = null;
  });

  if (isDev) {
    const loadWithRetry = async (win, url, maxRetries = 15, delayMs = 500) => {
      for (let i = 0; i < maxRetries; i++) {
        try {
          await win.loadURL(url);
          return;
        } catch {
          if (i === maxRetries - 1) {
            console.error(`[Electron] Gagal memuat URL setelah beberapa percobaan: ${url}`);
          } else {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
          }
        }
      }
    };

    loadWithRetry(adminWindow, `${VITE_DEV_SERVER}/src/admin/index.html`);
    loadWithRetry(kioskWindow, `${VITE_DEV_SERVER}/src/kiosk/index.html`);
  } else {
    adminWindow.loadFile(resolve(__dirname, '../dist/src/admin/index.html'));
    kioskWindow.loadFile(resolve(__dirname, '../dist/src/kiosk/index.html'));
  }
}

// IPC Handlers - Hanya ekspos fungsi yang tervalidasi minimal
ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('app:quit', () => app.quit());
ipcMain.handle('camera:change', (_event, cameraData) => {
  BrowserWindow.getAllWindows().forEach((win) => {
    try {
      win.webContents.send('camera:changed', cameraData);
    } catch (e) {
      console.warn('[Electron] Gagal broadcast camera:changed ke window:', e.message);
    }
  });
  return { success: true };
});
ipcMain.handle('dialog:select-folder', async (event, defaultPath) => {
  const win = BrowserWindow.fromWebContents(event.sender) || adminWindow || null;
  const options = {
    title: 'Pilih Folder Output Google Drive',
    defaultPath: defaultPath || undefined,
    properties: ['openDirectory', 'createDirectory']
  };

  const result = win
    ? await dialog.showOpenDialog(win, options)
    : await dialog.showOpenDialog(options);

  if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
    return null;
  }
  return result.filePaths[0];
});
ipcMain.handle('printer:get-printers', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) || BrowserWindow.getAllWindows()[0];
  if (!win) return [];
  try {
    return await win.webContents.getPrintersAsync();
  } catch (err) {
    console.error('[Electron] Gagal mengambil daftar printer sistem:', err);
    return [];
  }
});

ipcMain.handle('printer:print-silent', async (event, options = {}) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return { success: false, error: 'Window not found' };

  return new Promise((resolvePromise) => {
    win.webContents.print(
      {
        silent: true,
        printBackground: true,
        color: true,
        margins: { marginType: 'none' },
        ...options,
        // Silent printing ignores both CSS @page and the driver's default paper and
        // falls back to A4/Letter, so the 4R paper size must be sent explicitly (PRD F-12).
        pageSize: CANVAS_SPECS.PRINT_PAGE_SIZE_MICRONS,
        landscape: false
      },
      (success, failureReason) => {
        if (!success) {
          resolvePromise({ success: false, error: failureReason });
        } else {
          resolvePromise({ success: true });
        }
      }
    );
  });
});

ipcMain.handle('printer:open-settings', async (_event, printerName) => {
  if (process.platform === 'win32' && printerName) {
    try {
      const { exec } = require('node:child_process');
      exec(`rundll32.exe printui.dll,PrintUIEntry /e /n "${printerName}"`);
      return { success: true };
    } catch (err) {
      console.warn('[Electron] Gagal membuka pengaturan printer Windows:', err.message);
      return { success: false, error: err.message };
    }
  }
  return { success: false, message: 'Hanya didukung di Windows' };
});

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return;
  // All writes go to DATA_DIR; the app folder (app.asar) is read-only when packaged (PRD 8.1)
  if (!process.env.DATA_DIR) {
    process.env.DATA_DIR = app.isPackaged
      ? resolve(app.getPath('userData'), 'data')
      : resolve(__dirname, '../data');
  }
  mkdirSync(process.env.DATA_DIR, { recursive: true });
  if (app.isPackaged) {
    process.env.BUNDLED_TEMPLATES_DIR = resolve(process.resourcesPath, 'templates');
    process.env.BUNDLED_MODELS_DIR = resolve(process.resourcesPath, 'models');
  }

  // Load environment variables (.env) from packaged resourcesPath or dev folder
  await import('../server/env.js');

  // Batasi izin: kamera (capture) dan tulis clipboard (tombol "Salin Tautan").
  // Baca clipboard sengaja tidak diizinkan.
  const allowedPermissions = ['media', 'clipboard-sanitized-write'];
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(allowedPermissions.includes(permission));
  });

  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return allowedPermissions.includes(permission);
  });

  // Minta izin kamera pada macOS bila belum diberikan (PRD F-25)
  if (process.platform === 'darwin' && systemPreferences?.askForMediaAccess) {
    try {
      await systemPreferences.askForMediaAccess('camera');
    } catch (err) {
      console.warn('[Electron] Gagal meminta izin kamera macOS:', err.message);
    }
  }

  // Dynamic import: server modules resolve DATA_DIR at load time, so it must be set first
  const { startServer } = await import('../server/index.js');
  await startServer();
  await createWindows();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindows();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
