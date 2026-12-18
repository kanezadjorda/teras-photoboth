import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  getCameraDevices,
  getOptimalCameraDeviceId,
  cameraService,
  parseMirrorSetting,
  captureFrame,
  describeResolution,
  readCameraResolution,
  CAMERA_RESOLUTION_STORAGE_KEY
} from '../src/shared/camera.js';

describe('Camera Device Detection & Selection Logic (PRD F-08, F-14)', () => {
  let mockDevices = [];
  let mockStorage = {};

  beforeEach(() => {
    mockStorage = {};
    const mockLocalStorage = {
      getItem: vi.fn((key) => mockStorage[key] || null),
      setItem: vi.fn((key, val) => {
        mockStorage[key] = String(val);
      }),
      removeItem: vi.fn((key) => {
        delete mockStorage[key];
      })
    };

    mockDevices = [];
    const mockNavigator = {
      mediaDevices: {
        enumerateDevices: vi.fn(async () => mockDevices),
        getUserMedia: vi.fn(async () => ({
          getTracks: () => [{ stop: vi.fn() }]
        }))
      }
    };

    vi.stubGlobal('localStorage', mockLocalStorage);
    vi.stubGlobal('navigator', mockNavigator);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns empty array when no media devices are connected', async () => {
    mockDevices = [];
    const result = await getCameraDevices();
    expect(result).toEqual([]);

    const optimal = await getOptimalCameraDeviceId();
    expect(optimal).toBeNull();
  });

  it('classifies internal laptop camera and external camera correctly', async () => {
    mockDevices = [
      { kind: 'videoinput', deviceId: 'cam-laptop', label: 'Integrated Webcam (Built-in)' },
      { kind: 'videoinput', deviceId: 'cam-dslr', label: 'Canon EOS Webcam Utility' },
      { kind: 'audioinput', deviceId: 'mic-1', label: 'Microphone' }
    ];

    const devices = await getCameraDevices();
    expect(devices).toHaveLength(2);

    expect(devices[0].deviceId).toBe('cam-laptop');
    expect(devices[0].isInternal).toBe(true);
    expect(devices[0].isExternal).toBe(false);

    expect(devices[1].deviceId).toBe('cam-dslr');
    expect(devices[1].isInternal).toBe(false);
    expect(devices[1].isExternal).toBe(true);
  });

  it('prioritizes external camera over laptop camera by default', async () => {
    mockDevices = [
      { kind: 'videoinput', deviceId: 'cam-laptop', label: 'Integrated Webcam (Built-in)' },
      { kind: 'videoinput', deviceId: 'cam-dslr', label: 'Canon EOS Webcam Utility' }
    ];

    const optimalId = await getOptimalCameraDeviceId();
    expect(optimalId).toBe('cam-dslr');
  });

  it('falls back to laptop camera when no external camera is connected', async () => {
    mockDevices = [
      { kind: 'videoinput', deviceId: 'cam-laptop', label: 'Integrated Webcam (Built-in)' }
    ];

    const optimalId = await getOptimalCameraDeviceId();
    expect(optimalId).toBe('cam-laptop');
  });

  it('honors manual user selection from localStorage if device is connected', async () => {
    mockDevices = [
      { kind: 'videoinput', deviceId: 'cam-laptop', label: 'Integrated Webcam (Built-in)' },
      { kind: 'videoinput', deviceId: 'cam-dslr', label: 'Canon EOS Webcam Utility' }
    ];

    mockStorage['selected_camera_id'] = 'cam-laptop';

    const optimalId = await getOptimalCameraDeviceId();
    expect(optimalId).toBe('cam-laptop');
  });

  it('falls back to external camera if saved camera is disconnected', async () => {
    mockDevices = [
      { kind: 'videoinput', deviceId: 'cam-dslr', label: 'Canon EOS Webcam Utility' }
    ];

    mockStorage['selected_camera_id'] = 'cam-unplugged';

    const optimalId = await getOptimalCameraDeviceId();
    expect(optimalId).toBe('cam-dslr');
  });
});

describe('cameraService Singleton & Stream Reuse (PRD F-24, F-25)', () => {
  let mockDevices = [];
  let getUserMediaSpy;
  let deviceChangeCallback = null;
  let mockTrack;

  beforeEach(() => {
    mockTrack = {
      stop: vi.fn(),
      readyState: 'live'
    };

    const createMockStream = () => ({
      getTracks: () => [mockTrack],
      getVideoTracks: () => [mockTrack]
    });

    getUserMediaSpy = vi.fn(async () => createMockStream());

    mockDevices = [
      { kind: 'videoinput', deviceId: 'cam-laptop', label: 'Integrated Webcam (Built-in)' },
      { kind: 'videoinput', deviceId: 'cam-dslr', label: 'Canon EOS Webcam Utility' }
    ];

    deviceChangeCallback = null;
    const mockNavigator = {
      mediaDevices: {
        enumerateDevices: vi.fn(async () => mockDevices),
        getUserMedia: getUserMediaSpy,
        addEventListener: vi.fn((event, cb) => {
          if (event === 'devicechange') deviceChangeCallback = cb;
        }),
        removeEventListener: vi.fn((event, cb) => {
          if (event === 'devicechange' && deviceChangeCallback === cb) {
            deviceChangeCallback = null;
          }
        })
      }
    };

    vi.stubGlobal('navigator', mockNavigator);
    vi.stubGlobal('localStorage', {
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
      removeItem: vi.fn()
    });

    cameraService.stop();
  });

  afterEach(() => {
    cameraService.stop();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('starts and selects external camera automatically', async () => {
    const stream = await cameraService.start();
    expect(stream).toBeDefined();
    expect(cameraService.isActive()).toBe(true);
    expect(cameraService.getStream()).toBe(stream);
    expect(getUserMediaSpy).toHaveBeenCalledTimes(1);

    // Verify constraints used optimal external camera
    const callArgs = getUserMediaSpy.mock.calls[0][0];
    expect(callArgs.video.deviceId.exact).toBe('cam-dslr');
  });

  it('asks for the native camera size without a minimum, upscaling or cropping', async () => {
    await cameraService.start();
    const video = getUserMediaSpy.mock.calls[0][0].video;
    expect(video.width).toEqual({ ideal: 1920 });
    expect(video.height).toEqual({ ideal: 1080 });
    expect(video.resizeMode).toBe('none');
  });

  it('reports the resolution the stream really delivers for the admin panel', async () => {
    const stored = {};
    vi.stubGlobal('localStorage', {
      getItem: vi.fn((key) => stored[key] ?? null),
      setItem: vi.fn((key, val) => {
        stored[key] = String(val);
      }),
      removeItem: vi.fn()
    });
    mockTrack.label = 'digiCamControl Virtual WebCam';
    mockTrack.getSettings = () => ({ width: 960, height: 640 });

    await cameraService.start();

    expect(JSON.parse(stored[CAMERA_RESOLUTION_STORAGE_KEY])).toMatchObject({
      width: 960,
      height: 640,
      source: 'stream',
      label: 'digiCamControl Virtual WebCam'
    });
    expect(readCameraResolution()).toMatchObject({ width: 960, height: 640 });
  });

  it('reuses active stream without requesting getUserMedia again (F-25)', async () => {
    const stream1 = await cameraService.start();
    expect(getUserMediaSpy).toHaveBeenCalledTimes(1);

    // Second call (e.g. Capture screen after Welcome screen)
    const stream2 = await cameraService.start();
    expect(getUserMediaSpy).toHaveBeenCalledTimes(1); // Not called again!
    expect(stream2).toBe(stream1);
  });

  it('stops stream cleanly and resets state', async () => {
    await cameraService.start();
    expect(cameraService.isActive()).toBe(true);

    cameraService.stop();
    expect(mockTrack.stop).toHaveBeenCalled();
    expect(cameraService.isActive()).toBe(false);
    expect(cameraService.getStream()).toBeNull();
  });

  it('handles devicechange event and updates stream when camera changes (F-25)', async () => {
    await cameraService.start();
    expect(cameraService.currentDeviceId).toBe('cam-dslr');

    // Simulate external camera unplugged -> now only laptop webcam remains
    mockDevices = [
      { kind: 'videoinput', deviceId: 'cam-laptop', label: 'Integrated Webcam (Built-in)' }
    ];

    expect(deviceChangeCallback).toBeTypeOf('function');
    await deviceChangeCallback();

    // Switched to cam-laptop
    expect(cameraService.currentDeviceId).toBe('cam-laptop');
  });

  it('notifies subscribers on stream change', async () => {
    const listener = vi.fn();
    const unsubscribe = cameraService.onStreamChange(listener);

    await cameraService.start();
    expect(listener).toHaveBeenCalledWith(expect.anything());

    cameraService.stop();
    expect(listener).toHaveBeenCalledWith(null);

    unsubscribe();
    cameraService.start();
    // After unsubscribe, listener is not called again for the new start
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('hot-swaps camera stream when a new deviceId is requested even if stream is active', async () => {
    await cameraService.start({ deviceId: 'cam-laptop' });
    expect(cameraService.currentDeviceId).toBe('cam-laptop');
    expect(getUserMediaSpy).toHaveBeenCalledTimes(1);

    // Change to external camera (e.g. user selected DSLR in Admin)
    await cameraService.start({ deviceId: 'cam-dslr' });
    expect(cameraService.currentDeviceId).toBe('cam-dslr');
    expect(getUserMediaSpy).toHaveBeenCalledTimes(2);
    expect(mockTrack.stop).toHaveBeenCalled();
  });
});

describe('Camera Mirroring Helpers & Frame Capture (PRD F-33)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('normalizes camera_mirror setting values accurately', () => {
    expect(parseMirrorSetting('1')).toBe(true);
    expect(parseMirrorSetting('true')).toBe(true);
    expect(parseMirrorSetting(true)).toBe(true);
    expect(parseMirrorSetting(1)).toBe(true);

    expect(parseMirrorSetting('0')).toBe(false);
    expect(parseMirrorSetting('false')).toBe(false);
    expect(parseMirrorSetting(false)).toBe(false);
    expect(parseMirrorSetting(0)).toBe(false);

    expect(parseMirrorSetting(undefined, true)).toBe(true);
    expect(parseMirrorSetting(null, false)).toBe(false);
    expect(parseMirrorSetting('', true)).toBe(true);
  });

  it('applies horizontal flip on captureFrame only when mirror is true', () => {
    const ctx = {
      translate: vi.fn(),
      scale: vi.fn(),
      drawImage: vi.fn()
    };
    const mockCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ctx),
      toDataURL: vi.fn(() => 'data:image/jpeg;base64,mock')
    };
    vi.stubGlobal('document', {
      createElement: vi.fn(() => mockCanvas)
    });

    const videoEl = { videoWidth: 1280, videoHeight: 720 };

    const mirrored = captureFrame(videoEl, { mirror: true });
    expect(mirrored).toBe('data:image/jpeg;base64,mock');
    expect(ctx.translate).toHaveBeenCalledWith(1280, 0);
    expect(ctx.scale).toHaveBeenCalledWith(-1, 1);
    expect(ctx.drawImage).toHaveBeenCalledWith(videoEl, 0, 0, 1280, 720);

    ctx.translate.mockClear();
    ctx.scale.mockClear();
    ctx.drawImage.mockClear();

    const normal = captureFrame(videoEl, { mirror: false });
    expect(normal).toBe('data:image/jpeg;base64,mock');
    expect(ctx.translate).not.toHaveBeenCalled();
    expect(ctx.scale).not.toHaveBeenCalled();
    expect(ctx.drawImage).toHaveBeenCalledWith(videoEl, 0, 0, 1280, 720);
  });
});

describe('Camera resolution summary for the admin panel', () => {
  it('rates a DSLR liveview frame as low resolution', () => {
    expect(describeResolution(960, 640)).toEqual({
      width: 960,
      height: 640,
      megapixels: 0.6,
      aspect: '3:2',
      quality: 'RENDAH'
    });
  });

  it('rates 720p as enough and 1080p as good', () => {
    expect(describeResolution(1280, 720)).toMatchObject({ aspect: '16:9', quality: 'CUKUP' });
    expect(describeResolution(1920, 1080)).toMatchObject({ megapixels: 2.1, quality: 'BAIK' });
  });

  it('falls back to a decimal aspect for uncommon sizes and rejects invalid sizes', () => {
    expect(describeResolution(1366, 768).aspect).toBe('1.78:1');
    expect(describeResolution(0, 640)).toBeNull();
    expect(describeResolution(undefined, undefined)).toBeNull();
  });
});
