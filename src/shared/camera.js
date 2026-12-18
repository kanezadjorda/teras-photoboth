/**
 * Camera Service
 * Handles camera detection, live stream acquisition, and frame capturing.
 * PRD Reference: F-08, F-09, F-33
 */

import { DEFAULTS } from './constants.js';

// Keywords that typically denote built-in/internal laptop webcams
const INTERNAL_KEYWORDS = ['integrated', 'built-in', 'internal', 'facetime', 'bawaan'];

/**
 * Normalizes camera_mirror setting value (from SQLite/API/boolean) into a strict boolean.
 * PRD Reference: F-33
 * @param {string|number|boolean|null|undefined} value
 * @param {boolean} [fallback=DEFAULTS.CAMERA_MIRROR]
 * @returns {boolean}
 */
export function parseMirrorSetting(value, fallback = DEFAULTS.CAMERA_MIRROR) {
  if (value === undefined || value === null || value === '') {
    return Boolean(fallback);
  }
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const normalized = String(value).trim().toLowerCase();
  if (normalized === '0' || normalized === 'false' || normalized === 'off' || normalized === 'no') {
    return false;
  }
  if (normalized === '1' || normalized === 'true' || normalized === 'on' || normalized === 'yes') {
    return true;
  }
  return Boolean(fallback);
}

/**
 * Lists all available video input devices with external/internal classification.
 * PRD Reference: F-08, F-14
 * @returns {Promise<Array<{deviceId: string, label: string, isExternal: boolean, isInternal: boolean}>>}
 */
export async function getCameraDevices() {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
    return [];
  }

  let initialStream = null;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const hasLabels = devices.some((d) => d.kind === 'videoinput' && d.label);
    if (!hasLabels) {
      initialStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    }
  } catch (err) {
    console.warn('[Camera] Izin kamera belum diberikan atau gagal:', err);
  } finally {
    if (initialStream) {
      initialStream.getTracks().forEach((track) => track.stop());
    }
  }

  const allDevices = await navigator.mediaDevices.enumerateDevices();
  const videoDevices = allDevices.filter((d) => d.kind === 'videoinput');

  return videoDevices.map((device, index) => {
    const label = device.label || `Kamera ${index + 1}`;
    const isInternal = INTERNAL_KEYWORDS.some((keyword) => label.toLowerCase().includes(keyword));
    return {
      deviceId: device.deviceId,
      label,
      isExternal: !isInternal,
      isInternal
    };
  });
}

/**
 * Detects available video input devices and returns the optimal device ID.
 * Priority: Manual selection from localStorage > External camera (DSLR/UVC) > Laptop internal camera.
 * PRD Reference: F-08, F-14
 * @returns {Promise<string|null>}
 */
export async function getOptimalCameraDeviceId() {
  const devices = await getCameraDevices();
  if (!devices || devices.length === 0) {
    return null;
  }

  // 1. Check if user explicitly selected a camera in Admin Panel
  const savedId = typeof localStorage !== 'undefined' ? localStorage.getItem('selected_camera_id') : null;
  if (savedId) {
    const matched = devices.find((d) => d.deviceId === savedId);
    if (matched) {
      return matched.deviceId;
    }
  }

  // 2. Prefer external camera (e.g. DSLR via capture card / UVC webcam)
  const externalDevice = devices.find((d) => d.isExternal);
  if (externalDevice) {
    return externalDevice.deviceId;
  }

  // 3. Fallback to default / laptop internal camera
  return devices[0].deviceId;
}

/**
 * Starts and returns a video stream from the optimal camera.
 * @param {object} [options]
 * @param {string} [options.deviceId] - Optional explicit device ID
 * @returns {Promise<MediaStream>}
 */
export async function startCameraStream(options = {}) {
  const deviceId = options.deviceId || (await getOptimalCameraDeviceId());

  // No minimum size: a camera that cannot reach it (e.g. a DSLR liveview at 960x640) made the
  // request fail and fall back to Chromium's 640x480 default. resizeMode 'none' keeps the
  // camera's native frames, so the browser never upscales or crops them.
  const constraints = {
    audio: false,
    video: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      frameRate: { ideal: 30 },
      resizeMode: 'none'
    }
  };

  try {
    return await navigator.mediaDevices.getUserMedia(constraints);
  } catch (err) {
    console.warn('[Camera] Gagal mendapatkan resolusi tinggi, mencoba fallback:', err);
    // Fallback constraints without strict resolution
    return await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: deviceId ? { deviceId: { exact: deviceId } } : true
    });
  }
}

/**
 * Stops all media tracks on a stream cleanly.
 * @param {MediaStream|null} stream
 */
export function stopCameraStream(stream) {
  if (!stream) return;
  try {
    const tracks = typeof stream.getTracks === 'function' ? stream.getTracks() : [];
    tracks.forEach((track) => {
      if (typeof track.stop === 'function') {
        track.stop();
      }
    });
  } catch (err) {
    console.warn('[Camera] Error saat menghentikan track kamera:', err);
  }
}

/**
 * Camera Service (Singleton)
 * PRD Reference: F-24, F-25
 * Holds a single active MediaStream reused across Welcome and Capture screens.
 * Auto-selects external camera, listens for devicechange, and provides start/getStream/stop.
 */
class CameraService {
  constructor() {
    this.stream = null;
    this.currentDeviceId = null;
    this.listeners = new Set();
    this.deviceChangeListener = null;
    this.pollInterval = null;
    this.isStarting = false;
    this._setupIpcAndStorageListeners();
  }

  /**
   * Sets up IPC and storage listeners for live cross-window camera change synchronization.
   */
  _setupIpcAndStorageListeners() {
    if (typeof window !== 'undefined') {
      // 1. Electron IPC Listener (Multi-window sync between Admin and Kiosk)
      if (window.photobooth?.onCameraChanged) {
        try {
          window.photobooth.onCameraChanged(async (data) => {
            console.log('[CameraService] Menerima sinyal camera:changed dari IPC:', data);
            const targetId = data?.deviceId || (await getOptimalCameraDeviceId());
            if (targetId && targetId !== this.currentDeviceId) {
              await this.start({ deviceId: targetId, forceRestart: true }).catch((err) => {
                console.warn('[CameraService] Gagal beralih kamera via IPC:', err.message);
              });
            }
          });
        } catch {}
      }

      // 2. Storage event listener (Cross-tab/window sync in browser mode)
      try {
        window.addEventListener('storage', async (e) => {
          if (e.key === 'selected_camera_id') {
            const targetId = e.newValue || (await getOptimalCameraDeviceId());
            if (targetId && targetId !== this.currentDeviceId) {
              console.log('[CameraService] selected_camera_id berubah di storage:', targetId);
              await this.start({ deviceId: targetId, forceRestart: true }).catch(() => {});
            }
          }
        });
      } catch {}
    }
  }

  /**
   * Checks whether the current stream is active with live video tracks.
   * @returns {boolean}
   */
  isActive() {
    if (!this.stream) return false;
    try {
      const tracks = typeof this.stream.getVideoTracks === 'function' ? this.stream.getVideoTracks() : [];
      return tracks.length > 0 && tracks.some((t) => t.readyState === 'live');
    } catch {
      return false;
    }
  }

  /**
   * Returns the currently active MediaStream or null.
   * @returns {MediaStream|null}
   */
  getStream() {
    return this.isActive() ? this.stream : null;
  }

  /**
   * Starts or reuses the camera stream from the optimal camera.
   * If already active, healthy, and matching the requested/optimal device, reuses the existing stream (PRD F-25).
   * If a different device was selected or plugged in, switches automatically.
   * @param {object} [options]
   * @param {string} [options.deviceId] - Specific device ID override
   * @param {boolean} [options.forceRestart=false] - Force re-acquire new stream
   * @returns {Promise<MediaStream>}
   */
  async start(options = {}) {
    const optimalDeviceId = options.deviceId || (await getOptimalCameraDeviceId());

    // If stream is already healthy, active, and matching the requested/optimal device, reuse it (F-25)
    if (
      this.isActive() &&
      !options.forceRestart &&
      (!optimalDeviceId || this.currentDeviceId === optimalDeviceId)
    ) {
      this._setupDeviceChangeListener();
      return this.stream;
    }

    if (this.isStarting) {
      while (this.isStarting) {
        await new Promise((r) => setTimeout(r, 50));
      }
      if (
        this.isActive() &&
        !options.forceRestart &&
        (!optimalDeviceId || this.currentDeviceId === optimalDeviceId)
      ) {
        return this.stream;
      }
    }

    this.isStarting = true;
    try {
      // Stop old tracks if any
      if (this.stream) {
        stopCameraStream(this.stream);
        this.stream = null;
      }

      this.stream = await startCameraStream({ deviceId: optimalDeviceId });
      this.currentDeviceId = optimalDeviceId;
      reportStreamResolution(this.stream);
      this._setupDeviceChangeListener();
      this._notifyListeners(this.stream);
      return this.stream;
    } catch (err) {
      this.stream = null;
      this.currentDeviceId = null;
      this._notifyListeners(null);
      throw err;
    } finally {
      this.isStarting = false;
    }
  }

  /**
   * Stops all active tracks and cleans up listeners.
   */
  stop() {
    if (this.stream) {
      stopCameraStream(this.stream);
      this.stream = null;
    }
    this.currentDeviceId = null;
    this._removeDeviceChangeListener();
    this._notifyListeners(null);
  }

  /**
   * Subscribes to stream change events.
   * @param {(stream: MediaStream|null) => void} callback
   * @returns {() => void} Unsubscribe function
   */
  onStreamChange(callback) {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  _notifyListeners(stream) {
    for (const listener of this.listeners) {
      try {
        listener(stream);
      } catch (err) {
        console.error('[CameraService] Kesalahan pada callback listener:', err);
      }
    }
  }

  _setupDeviceChangeListener() {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices || this.deviceChangeListener) {
      return;
    }

    this.deviceChangeListener = async () => {
      console.log('[CameraService] Perubahan perangkat kamera terdeteksi (devicechange)');
      try {
        const newOptimalId = await getOptimalCameraDeviceId();
        // If optimal device changed or current stream is lost, switch to new optimal camera
        if (newOptimalId !== this.currentDeviceId || !this.isActive()) {
          console.log(`[CameraService] Berganti kamera ke perangkat optimal: ${newOptimalId}`);
          await this.start({ deviceId: newOptimalId, forceRestart: true });
        }
      } catch (err) {
        console.warn('[CameraService] Gagal memperbarui stream saat devicechange:', err.message);
      }
    };

    if (typeof navigator.mediaDevices.addEventListener === 'function') {
      navigator.mediaDevices.addEventListener('devicechange', this.deviceChangeListener);
    } else {
      navigator.mediaDevices.ondevicechange = this.deviceChangeListener;
    }

    // Polling backup for virtual cameras (e.g. OBS Virtual Camera, digiCamControl) that may not trigger hardware devicechange
    if (typeof window !== 'undefined' && !this.pollInterval && typeof setInterval === 'function') {
      let lastDeviceCount = -1;
      this.pollInterval = setInterval(async () => {
        try {
          if (!navigator.mediaDevices?.enumerateDevices) return;
          const devices = await navigator.mediaDevices.enumerateDevices();
          const videoCount = devices.filter((d) => d.kind === 'videoinput').length;
          if (lastDeviceCount !== -1 && videoCount !== lastDeviceCount) {
            console.log('[CameraService] Jumlah perangkat kamera berubah via polling:', videoCount);
            if (this.deviceChangeListener) {
              await this.deviceChangeListener();
            }
          }
          lastDeviceCount = videoCount;
        } catch {}
      }, 2500);
    }
  }

  _removeDeviceChangeListener() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
    if (!this.deviceChangeListener) return;
    if (typeof navigator !== 'undefined' && navigator.mediaDevices) {
      if (typeof navigator.mediaDevices.removeEventListener === 'function') {
        navigator.mediaDevices.removeEventListener('devicechange', this.deviceChangeListener);
      } else if (navigator.mediaDevices.ondevicechange === this.deviceChangeListener) {
        navigator.mediaDevices.ondevicechange = null;
      }
    }
    this.deviceChangeListener = null;
  }
}

export const cameraService = new CameraService();

/**
 * Captures a single frame from an active <video> element.
 * @param {HTMLVideoElement} videoElement
 * @param {object} [options]
 * @param {boolean} [options.mirror=true] - Whether to flip horizontally matching mirror preview
 * @param {number} [options.quality=0.95] - JPEG compression quality
 * @returns {string} - Data URL in image/jpeg format
 */
export function captureFrame(videoElement, options = {}) {
  const { mirror = true, quality = 0.95 } = options;

  if (!videoElement || videoElement.videoWidth === 0 || videoElement.videoHeight === 0) {
    throw new Error('Video element belum siap atau resolusi 0');
  }

  const canvas = document.createElement('canvas');
  canvas.width = videoElement.videoWidth;
  canvas.height = videoElement.videoHeight;
  const ctx = canvas.getContext('2d');

  if (mirror) {
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
  }

  ctx.drawImage(videoElement, 0, 0, canvas.width, canvas.height);
  reportCameraResolution({ width: canvas.width, height: canvas.height, source: 'photo' });
  return canvas.toDataURL('image/jpeg', quality);
}


/** localStorage key the kiosk uses to tell the admin window which resolution it really gets. */
export const CAMERA_RESOLUTION_STORAGE_KEY = 'camera_resolution';

// Below about 1 MP a photo stretched over a 4R slot looks visibly soft; 2 MP (1080p) holds up.
const LOW_RESOLUTION_MAX_MEGAPIXELS = 0.9;
const GOOD_RESOLUTION_MIN_MEGAPIXELS = 2;

function greatestCommonDivisor(a, b) {
  return b === 0 ? a : greatestCommonDivisor(b, a % b);
}

/**
 * Summarizes a camera frame size for display in the admin panel.
 * @param {number} width
 * @param {number} height
 * @returns {{width: number, height: number, megapixels: number, aspect: string, quality: 'RENDAH'|'CUKUP'|'BAIK'}|null}
 */
export function describeResolution(width, height) {
  const w = Math.round(Number(width));
  const h = Math.round(Number(height));
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return null;
  }
  const divisor = greatestCommonDivisor(w, h);
  const ratioW = w / divisor;
  const ratioH = h / divisor;
  const aspect = ratioW <= 21 && ratioH <= 21 ? `${ratioW}:${ratioH}` : `${(w / h).toFixed(2)}:1`;
  const megapixels = Math.round((w * h) / 100000) / 10;
  let quality = 'CUKUP';
  if (megapixels < LOW_RESOLUTION_MAX_MEGAPIXELS) quality = 'RENDAH';
  else if (megapixels >= GOOD_RESOLUTION_MIN_MEGAPIXELS) quality = 'BAIK';
  return { width: w, height: h, megapixels, aspect, quality };
}

/**
 * Stores the camera resolution the kiosk is actually receiving so the admin window can show it.
 * @param {{width: number, height: number, source: 'stream'|'photo', label?: string}} info
 */
export function reportCameraResolution({ width, height, source, label = '' }) {
  if (typeof localStorage === 'undefined' || !describeResolution(width, height)) return;
  try {
    // A captured photo has no track label; keep the one the stream reported.
    const keptLabel = label || readCameraResolution()?.label || '';
    localStorage.setItem(
      CAMERA_RESOLUTION_STORAGE_KEY,
      JSON.stringify({ width, height, source, label: keptLabel, updatedAt: new Date().toISOString() })
    );
  } catch {}
}

/**
 * Reads the last resolution reported by the kiosk.
 * @returns {{width: number, height: number, source: string, label: string, updatedAt: string}|null}
 */
export function readCameraResolution() {
  if (typeof localStorage === 'undefined') return null;
  try {
    const parsed = JSON.parse(localStorage.getItem(CAMERA_RESOLUTION_STORAGE_KEY) || 'null');
    return parsed && describeResolution(parsed.width, parsed.height) ? parsed : null;
  } catch {
    return null;
  }
}

function reportStreamResolution(stream) {
  try {
    const track = stream?.getVideoTracks?.()[0];
    const settings = track?.getSettings?.() || {};
    reportCameraResolution({
      width: settings.width,
      height: settings.height,
      source: 'stream',
      label: track?.label || ''
    });
  } catch {}
}
