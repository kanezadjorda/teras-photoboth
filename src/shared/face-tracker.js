/**
 * Face Detection & Tracking Helpers (MediaPipe Tasks Vision - Offline Local)
 * Separates pure coordinate mapping / smoothing / crop-bounds checks from MediaPipe runtime.
 * PRD Reference: F-33, F-34
 */

import { SERVER_ORIGIN } from './api.js';

export const FACE_BOX_PADDING = Object.freeze({
  x: 0.1,
  top: 0.22,
  bottom: 0.12
});

export const DEFAULT_MAX_FACES = 5;
export const DEFAULT_SMOOTHING_ALPHA = 0.4;
const MAX_SMOOTHING_MATCH_DIST_PCT = 25;

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function getDetectionScore(detection) {
  return Number(detection?.categories?.[0]?.score ?? 0);
}

function getBoxArea(box) {
  return (box?.width || 0) * (box?.height || 0);
}

function normalizeSingleBox(detection, videoWidth, videoHeight, isMirrored) {
  const raw = detection?.boundingBox;
  if (!raw || raw.width <= 0 || raw.height <= 0) return null;

  const padX = raw.width * FACE_BOX_PADDING.x;
  const padTop = raw.height * FACE_BOX_PADDING.top;
  const padBottom = raw.height * FACE_BOX_PADDING.bottom;

  const left = clamp(raw.originX - padX, 0, videoWidth);
  const top = clamp(raw.originY - padTop, 0, videoHeight);
  const right = clamp(raw.originX + raw.width + padX, 0, videoWidth);
  const bottom = clamp(raw.originY + raw.height + padBottom, 0, videoHeight);

  const finalW = right - left;
  const finalH = bottom - top;
  if (finalW <= 0 || finalH <= 0) return null;

  const displayX = isMirrored ? videoWidth - (left + finalW) : left;
  return {
    leftPct: (displayX / videoWidth) * 100,
    topPct: (top / videoHeight) * 100,
    widthPct: (finalW / videoWidth) * 100,
    heightPct: (finalH / videoHeight) * 100,
    score: getDetectionScore(detection)
  };
}

/**
 * Converts raw MediaPipe face detections into padded, mirror-aware percentage boxes.
 * @param {Array<object>} detections
 * @param {object} options
 * @param {number} options.videoWidth
 * @param {number} options.videoHeight
 * @param {boolean} [options.isMirrored=true]
 * @param {number} [options.maxFaces=DEFAULT_MAX_FACES]
 * @returns {Array<{ leftPct: number, topPct: number, widthPct: number, heightPct: number, score: number }>}
 */
export function mapDetectionsToBoxes(
  detections,
  { videoWidth, videoHeight, isMirrored = true, maxFaces = DEFAULT_MAX_FACES } = {}
) {
  if (!Array.isArray(detections) || videoWidth <= 0 || videoHeight <= 0 || maxFaces <= 0) {
    return [];
  }

  const valid = detections.filter((d) => d?.boundingBox?.width > 0 && d?.boundingBox?.height > 0);
  valid.sort((a, b) => {
    const scoreDiff = getDetectionScore(b) - getDetectionScore(a);
    return scoreDiff !== 0 ? scoreDiff : getBoxArea(b.boundingBox) - getBoxArea(a.boundingBox);
  });

  const mapped = [];
  for (const detection of valid.slice(0, maxFaces)) {
    const box = normalizeSingleBox(detection, videoWidth, videoHeight, isMirrored);
    if (box) mapped.push(box);
  }
  return mapped;
}

function centerDistance(boxA, boxB) {
  const ax = boxA.leftPct + boxA.widthPct / 2;
  const ay = boxA.topPct + boxA.heightPct / 2;
  const bx = boxB.leftPct + boxB.widthPct / 2;
  const by = boxB.topPct + boxB.heightPct / 2;
  return Math.hypot(ax - bx, ay - by);
}

/**
 * Applies nearest-center EMA smoothing between frames to eliminate bounding box jitter.
 * @param {Array<object>} prevBoxes
 * @param {Array<object>} nextBoxes
 * @param {number} [alpha=DEFAULT_SMOOTHING_ALPHA]
 * @returns {Array<object>}
 */
export function smoothFaceBoxes(prevBoxes = [], nextBoxes = [], alpha = DEFAULT_SMOOTHING_ALPHA) {
  if (!Array.isArray(nextBoxes) || nextBoxes.length === 0) return [];
  if (!Array.isArray(prevBoxes) || prevBoxes.length === 0) {
    return nextBoxes.map((b) => ({ ...b }));
  }

  const usedPrev = new Set();
  return nextBoxes.map((next) => {
    let bestIdx = -1;
    let bestDist = Infinity;

    for (let i = 0; i < prevBoxes.length; i++) {
      if (usedPrev.has(i)) continue;
      const dist = centerDistance(prevBoxes[i], next);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }

    if (bestIdx === -1 || bestDist > MAX_SMOOTHING_MATCH_DIST_PCT) {
      return { ...next };
    }

    usedPrev.add(bestIdx);
    const prev = prevBoxes[bestIdx];
    const blend = (p, n) => p + (n - p) * alpha;
    return {
      leftPct: blend(prev.leftPct, next.leftPct),
      topPct: blend(prev.topPct, next.topPct),
      widthPct: blend(prev.widthPct, next.widthPct),
      heightPct: blend(prev.heightPct, next.heightPct),
      score: next.score
    };
  });
}

/**
 * Checks whether a face bounding box stays inside the active template crop guide.
 * @param {{ leftPct: number, topPct: number, widthPct: number, heightPct: number }|null} faceBox
 * @param {{ leftPct: number, topPct: number, widthPct: number, heightPct: number }|null} cropRect
 * @param {number} [tolerancePct=2]
 * @returns {boolean}
 */
export function isFaceInsideCrop(faceBox, cropRect, tolerancePct = 2) {
  if (!faceBox || !cropRect) return true;

  const faceRight = faceBox.leftPct + faceBox.widthPct;
  const faceBottom = faceBox.topPct + faceBox.heightPct;
  const cropRight = cropRect.leftPct + cropRect.widthPct;
  const cropBottom = cropRect.topPct + cropRect.heightPct;

  return (
    faceBox.leftPct >= cropRect.leftPct - tolerancePct &&
    faceBox.topPct >= cropRect.topPct - tolerancePct &&
    faceRight <= cropRight + tolerancePct &&
    faceBottom <= cropBottom + tolerancePct
  );
}

async function createMediaPipeDetector() {
  const { FilesetResolver, FaceDetector } = await import('@mediapipe/tasks-vision');
  const vision = await FilesetResolver.forVisionTasks(`${SERVER_ORIGIN}/models/wasm`);
  const modelAssetPath = `${SERVER_ORIGIN}/models/blaze_face_short_range.tflite`;
  const baseConfig = { runningMode: 'VIDEO', minDetectionConfidence: 0.5 };

  try {
    return await FaceDetector.createFromOptions(vision, {
      ...baseConfig,
      baseOptions: { modelAssetPath, delegate: 'GPU' }
    });
  } catch (gpuErr) {
    console.warn('[FaceTracker] Delegate GPU tidak tersedia, beralih ke CPU:', gpuErr.message);
    return await FaceDetector.createFromOptions(vision, {
      ...baseConfig,
      baseOptions: { modelAssetPath, delegate: 'CPU' }
    });
  }
}

class FaceTrackerService {
  constructor() {
    this.detector = null;
    this.initPromise = null;
    this.lastTimestampMs = 0;
  }

  isReady() {
    return Boolean(this.detector);
  }

  async init() {
    if (this.detector) return this.detector;
    if (this.initPromise) return this.initPromise;

    this.initPromise = createMediaPipeDetector()
      .then((detector) => {
        this.detector = detector;
        return detector;
      })
      .catch((err) => {
        console.warn('[FaceTracker] Gagal memuat FaceDetector offline:', err.message);
        this.initPromise = null;
        return null;
      });

    return this.initPromise;
  }

  detect(videoElement, timestampMs) {
    if (
      !this.detector ||
      !videoElement ||
      videoElement.readyState < 2 ||
      videoElement.videoWidth <= 0 ||
      videoElement.videoHeight <= 0
    ) {
      return [];
    }

    try {
      const ts = Math.max(Math.round(timestampMs), this.lastTimestampMs + 1);
      this.lastTimestampMs = ts;
      const result = this.detector.detectForVideo(videoElement, ts);
      return Array.isArray(result?.detections) ? result.detections : [];
    } catch (err) {
      console.warn('[FaceTracker] Peringatan saat deteksi wajah:', err.message);
      return [];
    }
  }

  close() {
    if (this.detector && typeof this.detector.close === 'function') {
      try {
        this.detector.close();
      } catch (err) {
        console.warn('[FaceTracker] Peringatan saat menutup detector:', err.message);
      }
    }
    this.detector = null;
    this.initPromise = null;
    this.lastTimestampMs = 0;
  }
}

export const faceTrackerService = new FaceTrackerService();
