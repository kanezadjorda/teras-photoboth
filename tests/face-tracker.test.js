import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  mapDetectionsToBoxes,
  smoothFaceBoxes,
  isFaceInsideCrop,
  FACE_BOX_PADDING
} from '../src/shared/face-tracker.js';
import { app } from '../server/index.js';

describe('Face Tracker Pure Helpers (PRD F-33, F-34)', () => {
  describe('mapDetectionsToBoxes', () => {
    it('returns empty array for invalid inputs or empty detections', () => {
      expect(mapDetectionsToBoxes([], { videoWidth: 1920, videoHeight: 1080 })).toEqual([]);
      expect(mapDetectionsToBoxes(null, { videoWidth: 1920, videoHeight: 1080 })).toEqual([]);
      expect(
        mapDetectionsToBoxes(
          [{ boundingBox: { originX: 100, originY: 100, width: 200, height: 200 } }],
          { videoWidth: 0, videoHeight: 1080 }
        )
      ).toEqual([]);
    });

    it('applies proportional padding and computes unmirrored vs mirrored coordinates', () => {
      // Raw face box: x=200..400 (w=200), y=200..400 (h=200) inside 1000x1000 frame
      const detections = [
        {
          categories: [{ score: 0.92 }],
          boundingBox: { originX: 200, originY: 200, width: 200, height: 200 }
        }
      ];

      const padX = 200 * FACE_BOX_PADDING.x; // 20
      const padTop = 200 * FACE_BOX_PADDING.top; // 44
      const padBottom = 200 * FACE_BOX_PADDING.bottom; // 24
      // Padded unmirrored box: x = 180..420 (w=240 -> 24%), y = 156..424 (h=268 -> 26.8%)
      const normal = mapDetectionsToBoxes(detections, {
        videoWidth: 1000,
        videoHeight: 1000,
        isMirrored: false
      });

      expect(normal).toHaveLength(1);
      expect(normal[0].leftPct).toBeCloseTo(((200 - padX) / 1000) * 100, 4);
      expect(normal[0].topPct).toBeCloseTo(((200 - padTop) / 1000) * 100, 4);
      expect(normal[0].widthPct).toBeCloseTo(((200 + padX * 2) / 1000) * 100, 4);
      expect(normal[0].heightPct).toBeCloseTo(((200 + padTop + padBottom) / 1000) * 100, 4);
      expect(normal[0].score).toBeCloseTo(0.92, 4);

      // Mirrored horizontally: x becomes 1000 - 420 = 580 -> 58%
      const mirrored = mapDetectionsToBoxes(detections, {
        videoWidth: 1000,
        videoHeight: 1000,
        isMirrored: true
      });
      expect(mirrored[0].leftPct).toBeCloseTo(58, 4);
      expect(mirrored[0].topPct).toBeCloseTo(normal[0].topPct, 4);
      expect(mirrored[0].widthPct).toBeCloseTo(normal[0].widthPct, 4);
      expect(mirrored[0].heightPct).toBeCloseTo(normal[0].heightPct, 4);
    });

    it('clamps boxes at frame edges and sorts/limits detections to maxFaces', () => {
      const detections = Array.from({ length: 7 }, (_, i) => ({
        categories: [{ score: 0.4 + i * 0.08 }],
        boundingBox: {
          originX: i === 6 ? -10 : 100 + i * 80,
          originY: i === 6 ? -10 : 100,
          width: 100,
          height: 100
        }
      }));

      const boxes = mapDetectionsToBoxes(detections, {
        videoWidth: 1000,
        videoHeight: 1000,
        isMirrored: false,
        maxFaces: 5
      });

      expect(boxes).toHaveLength(5);
      // Highest score detection (i=6) comes first and is clamped >= 0
      expect(boxes[0].score).toBeCloseTo(0.88, 4);
      expect(boxes[0].leftPct).toBe(0);
      expect(boxes[0].topPct).toBe(0);
    });
  });

  describe('smoothFaceBoxes', () => {
    it('interpolates toward next box when nearby and snaps when distant', () => {
      const prev = [{ leftPct: 40, topPct: 30, widthPct: 10, heightPct: 15, score: 0.9 }];
      const nearNext = [{ leftPct: 50, topPct: 40, widthPct: 10, heightPct: 15, score: 0.95 }];

      const smoothed = smoothFaceBoxes(prev, nearNext, 0.4);
      expect(smoothed[0].leftPct).toBeCloseTo(44, 4);
      expect(smoothed[0].topPct).toBeCloseTo(34, 4);
      expect(smoothed[0].score).toBeCloseTo(0.95, 4);

      const farNext = [{ leftPct: 80, topPct: 70, widthPct: 10, heightPct: 15, score: 0.91 }];
      const snapped = smoothFaceBoxes(prev, farNext, 0.4);
      expect(snapped[0].leftPct).toBe(80);
      expect(snapped[0].topPct).toBe(70);
    });

    it('resets cleanly when nextBoxes is empty', () => {
      const prev = [{ leftPct: 40, topPct: 30, widthPct: 10, heightPct: 15, score: 0.9 }];
      expect(smoothFaceBoxes(prev, [])).toEqual([]);
      expect(smoothFaceBoxes([], prev)).toEqual(prev);
    });
  });

  describe('isFaceInsideCrop', () => {
    const squareCrop = { leftPct: 21.875, topPct: 0, widthPct: 56.25, heightPct: 100 };

    it('returns true when face is safely inside crop guide or cropRect is null', () => {
      expect(
        isFaceInsideCrop({ leftPct: 42, topPct: 20, widthPct: 14, heightPct: 22 }, squareCrop)
      ).toBe(true);
      expect(
        isFaceInsideCrop({ leftPct: 5, topPct: 20, widthPct: 14, heightPct: 22 }, null)
      ).toBe(true);
    });

    it('allows slight tolerance at edge and flags when face crosses crop boundary', () => {
      // 1% outside left boundary (within default 2% tolerance) -> still inside
      expect(
        isFaceInsideCrop({ leftPct: 20.5, topPct: 20, widthPct: 14, heightPct: 22 }, squareCrop)
      ).toBe(true);

      // Far left outside crop -> false
      expect(
        isFaceInsideCrop({ leftPct: 5, topPct: 20, widthPct: 14, heightPct: 22 }, squareCrop)
      ).toBe(false);

      // Far right outside crop (right = 85 > 78.125 + 2) -> false
      expect(
        isFaceInsideCrop({ leftPct: 71, topPct: 20, widthPct: 14, heightPct: 22 }, squareCrop)
      ).toBe(false);
    });
  });
});

describe('Local Express Model & WASM Static Serving (Offline MediaPipe)', () => {
  let server = null;
  let baseUrl = '';

  beforeAll(async () => {
    await new Promise((res) => {
      server = app.listen(0, () => {
        baseUrl = `http://localhost:${server.address().port}`;
        res();
      });
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise((res) => server.close(res));
    }
  });

  it('serves local blaze_face_short_range.tflite model and MediaPipe WASM files', async () => {
    const modelRes = await fetch(`${baseUrl}/models/blaze_face_short_range.tflite`);
    expect(modelRes.status).toBe(200);
    const modelBytes = new Uint8Array(await modelRes.arrayBuffer());
    expect(modelBytes.byteLength).toBeGreaterThan(100 * 1024);

    const wasmRes = await fetch(`${baseUrl}/models/wasm/vision_wasm_internal.wasm`);
    expect(wasmRes.status).toBe(200);
    const wasmBytes = new Uint8Array(await wasmRes.arrayBuffer());
    expect(wasmBytes.byteLength).toBeGreaterThan(1024 * 1024);
  });
});
