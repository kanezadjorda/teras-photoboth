import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { createCaptureStateMachine, CAPTURE_SUB_STATES } from '../src/shared/capture-state.js';
import { createCaptureScreen } from '../src/kiosk/screens/capture.js';
import { db } from '../server/db.js';
import { app } from '../server/index.js';

describe('Capture Shot Sub-State Machine & Flow (PRD F-10)', () => {
  describe('Sub-State Transitions (live -> countdown -> reviewing_shot)', () => {
    it('starts in live sub-state at index 0 by default', () => {
      const sm = createCaptureStateMachine({ totalPhotos: 3 });
      expect(sm.getSubState()).toBe(CAPTURE_SUB_STATES.LIVE);
      expect(sm.getCurrentShotIndex()).toBe(0);
      expect(sm.getAcceptedPhotos()).toEqual([]);
      expect(sm.getPendingShot()).toBe(null);
      expect(sm.isLastShot()).toBe(false);
    });

    it('transitions to countdown when startCountdown is called', () => {
      const sm = createCaptureStateMachine({ totalPhotos: 3 });
      sm.startCountdown();
      expect(sm.getSubState()).toBe(CAPTURE_SUB_STATES.COUNTDOWN);
    });

    it('transitions to reviewing_shot when frame is captured', () => {
      const sm = createCaptureStateMachine({ totalPhotos: 3 });
      sm.startCountdown();
      sm.captureFrame('data:image/jpeg;base64,mockframe1');
      expect(sm.getSubState()).toBe(CAPTURE_SUB_STATES.REVIEWING_SHOT);
      expect(sm.getPendingShot()).toBe('data:image/jpeg;base64,mockframe1');
    });

    it('rejects invalid state calls', () => {
      const sm = createCaptureStateMachine({ totalPhotos: 3 });
      expect(() => sm.retake()).toThrow();
      sm.startCountdown();
      expect(() => sm.startCountdown()).toThrow();
    });
  });

  describe('Retake (Ulangi) Behavior (PRD F-10)', () => {
    it('discards pending shot, stays on the same index, and does not save to disk', async () => {
      const sm = createCaptureStateMachine({ totalPhotos: 3 });
      sm.startCountdown();
      sm.captureFrame('data:image/jpeg;base64,badshot');

      const saveFn = vi.fn();
      const res = sm.retake();

      expect(res.subState).toBe(CAPTURE_SUB_STATES.LIVE);
      expect(res.currentShotIndex).toBe(0);
      expect(sm.getCurrentShotIndex()).toBe(0);
      expect(sm.getPendingShot()).toBe(null);
      expect(sm.getAcceptedPhotos()).toEqual([]);
      expect(saveFn).not.toHaveBeenCalled();
    });

    it('allows unlimited retakes on the same shot index', () => {
      const sm = createCaptureStateMachine({ totalPhotos: 3 });

      for (let attempt = 0; attempt < 5; attempt++) {
        sm.startCountdown();
        sm.captureFrame(`data:image/jpeg;base64,attempt_${attempt}`);
        expect(sm.getCurrentShotIndex()).toBe(0);
        sm.retake();
        expect(sm.getSubState()).toBe(CAPTURE_SUB_STATES.LIVE);
        expect(sm.getCurrentShotIndex()).toBe(0);
      }
    });
  });

  describe('Continue (Lanjut) and Advancement Behavior (PRD F-10)', () => {
    it('saves accepted photo via saveFn, accepts it, and advances index', async () => {
      const sm = createCaptureStateMachine({ totalPhotos: 3 });
      sm.startCountdown();
      sm.captureFrame('data:image/jpeg;base64,goodshot1');

      const saveFn = vi.fn(async () => ({ success: true }));
      const result = await sm.confirmShot(saveFn);

      expect(saveFn).toHaveBeenCalledTimes(1);
      expect(saveFn).toHaveBeenCalledWith({
        index: 0,
        photo: 'data:image/jpeg;base64,goodshot1'
      });
      expect(result.isComplete).toBe(false);
      expect(result.currentShotIndex).toBe(1);
      expect(sm.getCurrentShotIndex()).toBe(1);
      expect(sm.getSubState()).toBe(CAPTURE_SUB_STATES.LIVE);
      expect(sm.getAcceptedPhotos()).toEqual(['data:image/jpeg;base64,goodshot1']);
    });

    it('completes on last photo and invokes onComplete callback', async () => {
      const onCompleteMock = vi.fn();
      const sm = createCaptureStateMachine({
        totalPhotos: 2,
        onComplete: onCompleteMock
      });

      // Shot 1
      sm.startCountdown();
      sm.captureFrame('photo1');
      await sm.confirmShot();
      expect(sm.getCurrentShotIndex()).toBe(1);
      expect(sm.isLastShot()).toBe(true);

      // Shot 2 (Last)
      sm.startCountdown();
      sm.captureFrame('photo2');
      const finalResult = await sm.confirmShot();

      expect(finalResult.isComplete).toBe(true);
      expect(finalResult.acceptedPhotos).toEqual(['photo1', 'photo2']);
      expect(sm.isAllCompleted()).toBe(true);
      expect(onCompleteMock).toHaveBeenCalledWith(['photo1', 'photo2']);
    });
  });

  describe('Mid-Session Recovery (PRD Bagian 7 & F-10)', () => {
    it('resumes from next unsaved shot index when initialPhotos are provided', () => {
      const sm = createCaptureStateMachine({
        totalPhotos: 3,
        initialPhotos: ['saved_photo_1.jpg']
      });

      expect(sm.getCurrentShotIndex()).toBe(1);
      expect(sm.getSubState()).toBe(CAPTURE_SUB_STATES.LIVE);
      expect(sm.getAcceptedPhotos()).toEqual(['saved_photo_1.jpg']);
      expect(sm.isLastShot()).toBe(false);
    });

    it('marks all completed if all initialPhotos are already present', () => {
      const sm = createCaptureStateMachine({
        totalPhotos: 2,
        initialPhotos: ['saved_1.jpg', 'saved_2.jpg']
      });

      expect(sm.isAllCompleted()).toBe(true);
      expect(sm.getCurrentShotIndex()).toBe(2);
    });
  });

  describe('Server HTTP API - POST /api/sessions/:id/photo (Idempotent single photo save)', () => {
    let server = null;
    let baseUrl = '';
    const testSessionId = `test_cap_${Date.now()}`;

    beforeAll(async () => {
      await new Promise((res) => {
        server = app.listen(0, () => {
          baseUrl = `http://localhost:${server.address().port}`;
          res();
        });
      });

      // Insert dummy session
      db.prepare(`
        INSERT INTO sessions (id, status, dibuat_pada)
        VALUES (?, 'capturing', datetime('now'))
      `).run(testSessionId);
    });

    afterAll(async () => {
      if (server) {
        await new Promise((res) => server.close(res));
      }
      db.prepare('DELETE FROM photos WHERE session_id = ?').run(testSessionId);
      db.prepare('DELETE FROM sessions WHERE id = ?').run(testSessionId);
    });

    it('saves single photo idempotently per index', async () => {
      const photoPayload = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

      // First save for index 0
      const res1 = await fetch(`${baseUrl}/api/sessions/${testSessionId}/photo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ index: 0, photo: photoPayload })
      });
      const data1 = await res1.json();

      expect(res1.status).toBe(200);
      expect(data1.success).toBe(true);
      expect(data1.data.urutan).toBe(1);

      // Verify DB record
      const row1 = db.prepare('SELECT * FROM photos WHERE session_id = ? AND urutan = 1').get(testSessionId);
      expect(row1).toBeDefined();
      expect(row1.path_file).toContain('-raw-1.jpg');

      // Idempotent overwrite on the same index 0
      const res2 = await fetch(`${baseUrl}/api/sessions/${testSessionId}/photo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ index: 0, photo: photoPayload })
      });
      const data2 = await res2.json();

      expect(res2.status).toBe(200);
      expect(data2.success).toBe(true);

      const rows = db.prepare('SELECT * FROM photos WHERE session_id = ? AND urutan = 1').all(testSessionId);
      expect(rows.length).toBe(1); // exactly one row, no duplicates
    });

    it('rejects missing photo or invalid index', async () => {
      const res = await fetch(`${baseUrl}/api/sessions/${testSessionId}/photo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ index: -1 })
      });
      expect(res.status).toBe(400);
    });
  });

  describe('Capture Screen Mirror Toggle, Crop Guide & Face Detection AF (PRD F-33, F-34)', () => {
    function createMockDom() {
      const elementsById = new Map();
      const makeEl = (tag, id = '') => {
        const classes = new Set();
        const attrs = {};
        const listeners = {};
        const children = [];
        let _className = '';
        const el = {
          tagName: tag.toUpperCase(),
          id,
          textContent: '',
          disabled: false,
          src: '',
          srcObject: null,
          style: {},
          readyState: tag === 'video' ? 4 : 0,
          videoWidth: tag === 'video' ? 1920 : 0,
          videoHeight: tag === 'video' ? 1080 : 0,
          naturalWidth: tag === 'img' ? 1920 : 0,
          naturalHeight: tag === 'img' ? 1080 : 0,
          clientWidth: id === 'camera-viewport' ? 1400 : 0,
          clientHeight: id === 'camera-viewport' ? 720 : 0,
          width: 0,
          height: 0,
          _innerHTML: '',
          get className() {
            return _className;
          },
          set className(val) {
            _className = String(val || '');
            classes.clear();
            _className.split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
          },
          get innerHTML() {
            return this._innerHTML;
          },
          set innerHTML(val) {
            this._innerHTML = val;
          },
          getContext: vi.fn(() => ({
            translate: vi.fn(),
            scale: vi.fn(),
            drawImage: vi.fn()
          })),
          toDataURL: vi.fn(() => 'data:image/jpeg;base64,mockcaptured'),
          classList: {
            add: vi.fn((...cls) => cls.forEach((c) => classes.add(c))),
            remove: vi.fn((...cls) => cls.forEach((c) => classes.delete(c))),
            contains: vi.fn((c) => classes.has(c))
          },
          setAttribute: vi.fn((k, v) => {
            attrs[k] = String(v);
          }),
          getAttribute: vi.fn((k) => attrs[k] ?? null),
          appendChild: vi.fn((child) => {
            child.parentNode = el;
            children.push(child);
            return child;
          }),
          removeChild: vi.fn(),
          play: vi.fn(async () => {}),
          addEventListener: vi.fn((evt, cb) => {
            listeners[evt] = cb;
          }),
          removeEventListener: vi.fn((evt) => {
            delete listeners[evt];
          }),
          click: () => {
            if (listeners.click) listeners.click();
          },
          querySelector: vi.fn((sel) => {
            if (sel.startsWith('#')) {
              const key = sel.slice(1);
              if (!elementsById.has(key)) {
                const tagGuess = key.includes('video') ? 'video' : key.includes('image') ? 'img' : key.includes('btn') ? 'button' : 'div';
                elementsById.set(key, makeEl(tagGuess, key));
              }
              return elementsById.get(key);
            }
            if (sel.startsWith('.')) {
              const cls = sel.slice(1);
              return children.find((c) => c.classList.contains(cls)) || null;
            }
            return makeEl('div');
          }),
          _children: children
        };
        if (id) elementsById.set(id, el);
        return el;
      };

      const root = makeEl('div', 'app');
      vi.stubGlobal('document', {
        createElement: vi.fn((tag) => makeEl(tag)),
        getElementById: vi.fn((id) => elementsById.get(id) || makeEl('div', id))
      });
      vi.stubGlobal('navigator', {
        mediaDevices: {
          enumerateDevices: vi.fn(async () => []),
          getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] }))
        }
      });

      return { root, elementsById };
    }

    it('toggles mirror class on #camera-video, keeps #preview-image unflipped, and updates button state', () => {
      try {
        const { root, elementsById } = createMockDom();
        const screen = createCaptureScreen({
          template: { id: 'tpl_1', nama: 'Test', jumlah_slot: 1, slots: [{ x: 0, y: 0, w: 100, h: 100 }] },
          initialMirror: true
        });

        screen.mount(root);

        const videoEl = elementsById.get('camera-video');
        const previewEl = elementsById.get('preview-image');
        const mirrorBtn = elementsById.get('btn-toggle-mirror');

        // Initial state: mirror ON on live video, never double-flipped on #preview-image
        expect(videoEl.classList.contains('scale-x-[-1]')).toBe(true);
        expect(previewEl.classList.contains('scale-x-[-1]')).toBe(false);
        expect(mirrorBtn.textContent).toBe('MIRROR: AKTIF');
        expect(mirrorBtn.getAttribute('aria-pressed')).toBe('true');

        // Check object-contain markup and verify static #focus-reticle was removed (F-34)
        const containerEl = root.appendChild.mock.calls[0][0];
        expect(containerEl.innerHTML).toContain('id="preview-image" alt="Pratinjau Foto" class="hidden w-full h-full object-contain"');
        expect(containerEl.innerHTML).toContain('id="face-tracking-layer"');
        expect(containerEl.innerHTML).not.toContain('id="focus-reticle"');

        // Toggle OFF
        mirrorBtn.click();
        expect(videoEl.classList.contains('scale-x-[-1]')).toBe(false);
        expect(mirrorBtn.textContent).toBe('MIRROR: NONAKTIF');
        expect(mirrorBtn.getAttribute('aria-pressed')).toBe('false');

        // Toggle back ON
        mirrorBtn.click();
        expect(videoEl.classList.contains('scale-x-[-1]')).toBe(true);
        expect(mirrorBtn.textContent).toBe('MIRROR: AKTIF');
        expect(mirrorBtn.getAttribute('aria-pressed')).toBe('true');

        screen.unmount();
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('respects initialMirror=false from Admin default setting', () => {
      try {
        const { root, elementsById } = createMockDom();
        const screen = createCaptureScreen({
          template: { id: 'tpl_1', nama: 'Test', jumlah_slot: 1, slots: [{ x: 0, y: 0, w: 100, h: 100 }] },
          initialMirror: false
        });

        screen.mount(root);

        const videoEl = elementsById.get('camera-video');
        const mirrorBtn = elementsById.get('btn-toggle-mirror');

        expect(videoEl.classList.contains('scale-x-[-1]')).toBe(false);
        expect(mirrorBtn.textContent).toBe('MIRROR: NONAKTIF');
        expect(mirrorBtn.getAttribute('aria-pressed')).toBe('false');

        screen.unmount();
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('updates crop guide per slot aspect ratio and renders face detection boxes across live, countdown, outside-crop, and review (PRD F-34)', async () => {
      vi.useFakeTimers();
      let nextRafId = 1;
      const rafCallbacks = new Map();
      const cancelRafMock = vi.fn((id) => rafCallbacks.delete(id));
      vi.stubGlobal('requestAnimationFrame', vi.fn((cb) => {
        const id = nextRafId++;
        rafCallbacks.set(id, cb);
        return id;
      }));
      vi.stubGlobal('cancelAnimationFrame', cancelRafMock);

      const flushFrame = (nowMs) => {
        const entries = Array.from(rafCallbacks.entries());
        rafCallbacks.clear();
        for (const [, cb] of entries) {
          cb(nowMs);
        }
      };

      try {
        const { root, elementsById } = createMockDom();
        let currentDetections = [
          // Centered inside 1920x1080 -> inside 1:1 crop guide (left 21.875%..78.125%)
          { categories: [{ score: 0.95 }], boundingBox: { originX: 860, originY: 340, width: 200, height: 200 } }
        ];
        const mockFaceTracker = {
          init: vi.fn(async () => ({})),
          detect: vi.fn(() => currentDetections),
          close: vi.fn()
        };

        const screen = createCaptureScreen({
          template: {
            id: 'tpl_multi_ratio',
            nama: 'Kolase Campuran',
            jumlah_slot: 2,
            slots: [
              { x: 50, y: 50, w: 500, h: 500, photo_index: 1 }, // 1:1 square
              { x: 50, y: 600, w: 800, h: 600, photo_index: 2 } // 4:3 landscape
            ]
          },
          countdownSeconds: 3,
          initialMirror: true,
          faceTracker: mockFaceTracker
        });

        screen.mount(root);

        const stageEl = elementsById.get('camera-stage');
        const guideOverlay = elementsById.get('crop-guide-overlay');
        const guideBox = elementsById.get('crop-guide-box');
        const trackingLayer = elementsById.get('face-tracking-layer');
        const triggerBtn = elementsById.get('btn-trigger-photo');
        const continueBtn = elementsById.get('btn-continue-photo');

        // 1. LIVE shot #1 crop guide (1:1 slot inside 1920x1080, 1400x720 viewport -> stage 1280x720)
        expect(stageEl.style.width).toBe('1280px');
        expect(stageEl.style.height).toBe('720px');
        expect(guideOverlay.classList.contains('hidden')).toBe(false);
        expect(parseFloat(guideBox.style.width)).toBeCloseTo(56.25, 2);
        expect(parseFloat(guideBox.style.left)).toBeCloseTo(21.875, 2);
        expect(guideBox.getAttribute('data-slot-aspect')).toBe('1.0000');
        expect(trackingLayer.getAttribute('data-tracking-state')).toBe('active');

        // Run first detection frame -> cyan box inside AREA CETAK
        flushFrame(100);
        expect(mockFaceTracker.init).toHaveBeenCalledTimes(1);
        expect(trackingLayer._children.length).toBe(5);
        const primaryBox = trackingLayer._children[0];
        expect(primaryBox.getAttribute('data-face-status')).toBe('inside');
        expect(primaryBox.classList.contains('border-[#38BDF8]')).toBe(true);
        expect(primaryBox.classList.contains('hidden')).toBe(false);
        expect(primaryBox.querySelector('.face-warning-pill').classList.contains('hidden')).toBe(true);

        // Move face far to raw left (originX=40 -> mirrored right ~90%) outside 1:1 crop guide -> amber warning + GESER MASUK pill
        currentDetections = [
          { categories: [{ score: 0.94 }], boundingBox: { originX: 40, originY: 340, width: 200, height: 200 } }
        ];
        flushFrame(200);
        expect(primaryBox.getAttribute('data-face-status')).toBe('outside');
        expect(primaryBox.classList.contains('border-[#F59E0B]')).toBe(true);
        expect(parseFloat(primaryBox.style.left)).toBeGreaterThan(78); // Mirrored to right side
        expect(primaryBox.querySelector('.face-warning-pill').classList.contains('hidden')).toBe(false);

        // Move face back to center, then trigger COUNTDOWN -> green locked box
        currentDetections = [
          { categories: [{ score: 0.96 }], boundingBox: { originX: 860, originY: 340, width: 200, height: 200 } }
        ];
        flushFrame(300);
        expect(primaryBox.getAttribute('data-face-status')).toBe('inside');

        triggerBtn.click();
        expect(primaryBox.getAttribute('data-face-status')).toBe('locked');
        expect(primaryBox.classList.contains('border-[#2BB673]')).toBe(true);

        // 3. REVIEWING_SHOT -> tracking layer hidden & loop stopped, crop guide stays visible
        vi.advanceTimersByTime(3000);
        expect(trackingLayer.getAttribute('data-tracking-state')).toBe('hidden');
        expect(trackingLayer.classList.contains('hidden')).toBe(true);
        expect(primaryBox.classList.contains('hidden')).toBe(true);
        expect(cancelRafMock).toHaveBeenCalled();
        expect(guideOverlay.classList.contains('hidden')).toBe(false);

        // 4. Advance to shot #2 (4:3 slot -> width 75%, left 12.5%) & tracking resumes
        continueBtn.click();
        await Promise.resolve();
        await Promise.resolve();

        expect(parseFloat(guideBox.style.width)).toBeCloseTo(75, 2);
        expect(parseFloat(guideBox.style.left)).toBeCloseTo(12.5, 2);
        expect(guideBox.getAttribute('data-slot-aspect')).toBe('1.3333');
        expect(trackingLayer.getAttribute('data-tracking-state')).toBe('active');
        expect(trackingLayer.classList.contains('hidden')).toBe(false);

        screen.unmount();
        expect(cancelRafMock).toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
        vi.unstubAllGlobals();
      }
    });
  });
});
