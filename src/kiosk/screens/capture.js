/**
 * Capture Screen for Kiosk (RawBlock Design System)
 * Handles per-shot sub-state lifecycle (PRD F-10):
 *   live -> countdown -> reviewing_shot
 *
 * Unlimited retake per photo before saving to disk.
 * Records short live video clip during countdown for Live Photo template creation.
 * Continue / Selesai saves photo via idempotent API and advances.
 * PRD Reference: F-08, F-09, F-06, F-10, F-25, F-33, F-34
 */

import { cameraService, captureFrame } from '../../shared/camera.js';
import { TIMEOUTS } from '../../shared/constants.js';
import {
  getUniquePhotoCount,
  getSlotForPhotoIndex,
  calculateContainFit,
  calculateCropGuideRect
} from '../../shared/composite.js';
import { createCaptureStateMachine, CAPTURE_SUB_STATES } from '../../shared/capture-state.js';
import { getOptimalVideoMimeType } from '../../shared/video-composer.js';
import {
  faceTrackerService,
  mapDetectionsToBoxes,
  smoothFaceBoxes,
  isFaceInsideCrop,
  DEFAULT_MAX_FACES
} from '../../shared/face-tracker.js';
import { api } from '../../shared/api.js';

const FALLBACK_SOURCE_WIDTH = 1920;
const FALLBACK_SOURCE_HEIGHT = 1080;
const FACE_DETECT_INTERVAL_MS = 80;
const FACE_LOST_GRACE_MS = 300;

const FACE_BOX_BASE_CLASS =
  'hidden absolute rounded-2xl border-[2.5px] transition-[left,top,width,height,border-color] duration-75 pointer-events-none';

const FACE_STATUS_CLASSES = Object.freeze({
  inside: ['border-[#38BDF8]', 'shadow-[0_0_12px_rgba(56,189,248,0.45)]'],
  locked: ['border-[#2BB673]', 'shadow-[0_0_14px_rgba(43,182,115,0.55)]'],
  outside: ['border-[#F59E0B]', 'shadow-[0_0_14px_rgba(245,158,11,0.55)]']
});
const ALL_FACE_STATUS_CLASSES = Object.values(FACE_STATUS_CLASSES).flat();

export function createCaptureScreen({
  session = null,
  template,
  countdownSeconds = TIMEOUTS.COUNTDOWN_SECONDS || 3,
  existingPhotos = [],
  initialMirror = true,
  faceTracker = faceTrackerService,
  onCaptureComplete,
  // Backward-compatible fallback for legacy calls:
  retakeSlotIndex = undefined
}) {
  let container = null;
  let cameraViewport = null;
  let cameraStage = null;
  let videoElement = null;
  let cropGuideOverlay = null;
  let cropGuideBox = null;
  let faceTrackingLayer = null;
  let previewOverlay = null;
  let previewImage = null;
  let previewText = null;
  let countdownOverlay = null;
  let countdownNumber = null;
  let flashOverlay = null;
  let slotIndicator = null;
  let slotSubtext = null;
  let cameraChip = null;
  let cameraErrorBanner = null;

  let liveActions = null;
  let reviewActions = null;
  let mirrorBtn = null;
  let triggerBtn = null;
  let retakeBtn = null;
  let continueBtn = null;
  let thumbnailTray = null;

  let stream = null;
  let unsubscribeStream = null;
  let viewportResizeObserver = null;
  let countdownTimer = null;
  let isSaving = false;
  let isMirrored = Boolean(initialMirror);

  // Face tracking state & reusable DOM element pool
  let currentCropRect = null;
  let faceBoxPool = [];
  let smoothedFaceBoxes = [];
  let faceTrackingRafId = null;
  let faceTrackerInitStarted = false;
  let lastDetectAt = -FACE_DETECT_INTERVAL_MS;
  let lastFaceSeenAt = 0;

  // Live video clip recording per slot
  const slotVideoBlobs = [];
  const slotVideoMirrors = [];
  let currentMediaRecorder = null;
  let currentRecordedChunks = [];
  let pendingVideoBlob = null;
  let pendingVideoMirrored = isMirrored;

  const totalPhotos = getUniquePhotoCount(template?.slots);

  // Initialize pure state machine
  const stateMachine = createCaptureStateMachine({
    totalPhotos,
    initialPhotos: existingPhotos,
    onComplete: (allPhotos) => {
      cleanupCamera();
      if (typeof onCaptureComplete === 'function') {
        onCaptureComplete(allPhotos, slotVideoBlobs, slotVideoMirrors);
      }
    }
  });

  function updateMirrorUI() {
    if (videoElement) {
      if (isMirrored) {
        videoElement.classList.add('scale-x-[-1]');
      } else {
        videoElement.classList.remove('scale-x-[-1]');
      }
    }
    if (mirrorBtn) {
      mirrorBtn.textContent = isMirrored ? 'MIRROR: AKTIF' : 'MIRROR: NONAKTIF';
      if (typeof mirrorBtn.setAttribute === 'function') {
        mirrorBtn.setAttribute('aria-pressed', String(isMirrored));
      }
    }
  }

  function handleToggleMirror() {
    if (stateMachine.getSubState() !== CAPTURE_SUB_STATES.LIVE) return;
    isMirrored = !isMirrored;
    clearFaceBoxes();
    updateMirrorUI();
  }

  function updateHeaderUI() {
    const currentIdx = stateMachine.getCurrentShotIndex();
    const subState = stateMachine.getSubState();

    if (slotIndicator) {
      slotIndicator.textContent = `FOTO ${currentIdx + 1} DARI ${totalPhotos}`;
    }

    if (slotSubtext) {
      if (subState === CAPTURE_SUB_STATES.REVIEWING_SHOT) {
        slotSubtext.textContent = 'PERIKSA HASIL FOTO \u2022 PILIH ULANGI ATAU LANJUT';
      } else if (subState === CAPTURE_SUB_STATES.COUNTDOWN) {
        slotSubtext.textContent = 'BERSIAP-SIAP... SENYUM TERBAIKMU!';
      } else {
        slotSubtext.textContent = 'BERPOSISILAH DI TENGAH BINGKAI KAMERA \u2022 SENYUM TERBAIKMU';
      }
    }

    if (cameraChip) {
      if (subState === CAPTURE_SUB_STATES.REVIEWING_SHOT) {
        cameraChip.textContent = 'PRATINJAU HASIL';
        cameraChip.className = 'chip-sb chip-sb-warning';
      } else {
        cameraChip.textContent = 'KAMERA AKTIF';
        cameraChip.className = 'chip-sb chip-sb-selected';
      }
    }
  }

  function renderThumbnails() {
    if (!thumbnailTray) return;
    thumbnailTray.innerHTML = '';

    const currentIdx = stateMachine.getCurrentShotIndex();
    const acceptedPhotos = stateMachine.getAcceptedPhotos();
    const subState = stateMachine.getSubState();
    const pendingShot = stateMachine.getPendingShot();

    for (let i = 0; i < totalPhotos; i++) {
      const thumb = document.createElement('div');
      thumb.className =
        'w-14 h-18 sm:w-16 sm:h-20 lg:w-20 lg:h-24 border border-[#D4D4D8] bg-[#FAFAFA] flex items-center justify-center overflow-hidden shrink-0 transition-colors duration-150';

      if (acceptedPhotos[i]) {
        thumb.innerHTML = `<img src="${acceptedPhotos[i]}" alt="Foto ${i + 1}" class="w-full h-full object-cover" />`;
        thumb.classList.remove('border-[#D4D4D8]');
        thumb.classList.add('border-[#0A0A0A]');
      } else if (i === currentIdx) {
        if (subState === CAPTURE_SUB_STATES.REVIEWING_SHOT && pendingShot) {
          thumb.innerHTML = `<img src="${pendingShot}" alt="Review ${i + 1}" class="w-full h-full object-cover opacity-90" />`;
          thumb.classList.remove('border-[#D4D4D8]');
          thumb.classList.add('border-2', 'border-[#0A0A0A]', 'bg-white');
        } else {
          thumb.innerHTML = `<span class="font-headline text-xs text-[#0A0A0A] font-semibold tracking-wider">AKTIF</span>`;
          thumb.classList.remove('border-[#D4D4D8]');
          thumb.classList.add('border-2', 'border-[#0A0A0A]', 'bg-white');
        }
      } else {
        thumb.innerHTML = `<span class="font-mono text-xs text-[#A1A1AA]">#${i + 1}</span>`;
      }

      thumbnailTray.appendChild(thumb);
    }
  }

  function getActiveSourceDimensions() {
    const subState = stateMachine.getSubState();
    if (subState === CAPTURE_SUB_STATES.REVIEWING_SHOT) {
      if (previewImage?.naturalWidth > 0 && previewImage?.naturalHeight > 0) {
        return { width: previewImage.naturalWidth, height: previewImage.naturalHeight };
      }
    }
    if (videoElement?.videoWidth > 0 && videoElement?.videoHeight > 0) {
      return { width: videoElement.videoWidth, height: videoElement.videoHeight };
    }
    return { width: FALLBACK_SOURCE_WIDTH, height: FALLBACK_SOURCE_HEIGHT };
  }

  function createPooledFaceBox() {
    const boxEl = document.createElement('div');
    boxEl.className = FACE_BOX_BASE_CLASS;
    const warningPill = document.createElement('span');
    warningPill.className =
      'face-warning-pill hidden absolute -bottom-6 left-1/2 -translate-x-1/2 bg-[#F59E0B] text-[#0A0A0A] font-mono text-[10px] font-semibold tracking-wider uppercase px-2 py-0.5 whitespace-nowrap';
    warningPill.textContent = 'GESER MASUK';
    boxEl.appendChild(warningPill);
    return boxEl;
  }

  function ensureFaceBoxPool() {
    if (!faceTrackingLayer || faceBoxPool.length > 0 || typeof document === 'undefined') return;
    for (let i = 0; i < DEFAULT_MAX_FACES; i++) {
      const boxEl = createPooledFaceBox();
      faceTrackingLayer.appendChild(boxEl);
      faceBoxPool.push(boxEl);
    }
  }

  function applyFaceBoxStyle(boxEl, box, status) {
    if (boxEl.style) {
      boxEl.style.left = `${box.leftPct}%`;
      boxEl.style.top = `${box.topPct}%`;
      boxEl.style.width = `${box.widthPct}%`;
      boxEl.style.height = `${box.heightPct}%`;
    }
    boxEl.classList.remove('hidden', ...ALL_FACE_STATUS_CLASSES);
    boxEl.classList.add(...FACE_STATUS_CLASSES[status]);
    if (typeof boxEl.setAttribute === 'function') {
      boxEl.setAttribute('data-face-status', status);
    }
    const warningPill = typeof boxEl.querySelector === 'function' ? boxEl.querySelector('.face-warning-pill') : null;
    if (warningPill?.classList) {
      if (status === 'outside') warningPill.classList.remove('hidden');
      else warningPill.classList.add('hidden');
    }
  }

  function renderFaceBoxes(boxes) {
    ensureFaceBoxPool();
    const subState = stateMachine.getSubState();

    for (let i = 0; i < faceBoxPool.length; i++) {
      const boxEl = faceBoxPool[i];
      const box = boxes[i];
      if (!box) {
        boxEl.classList.add('hidden');
        continue;
      }
      const inside = isFaceInsideCrop(box, currentCropRect);
      const status = !inside ? 'outside' : subState === CAPTURE_SUB_STATES.COUNTDOWN ? 'locked' : 'inside';
      applyFaceBoxStyle(boxEl, box, status);
    }
  }

  function clearFaceBoxes() {
    smoothedFaceBoxes = [];
    for (const boxEl of faceBoxPool) {
      boxEl.classList.add('hidden');
    }
  }

  function runFaceDetectionStep(now) {
    const subState = stateMachine.getSubState();
    if (subState === CAPTURE_SUB_STATES.REVIEWING_SHOT) return;
    if (!videoElement || videoElement.videoWidth <= 0 || videoElement.videoHeight <= 0) return;

    const detections = faceTracker?.detect ? faceTracker.detect(videoElement, now) : [];
    const mapped = mapDetectionsToBoxes(detections, {
      videoWidth: videoElement.videoWidth,
      videoHeight: videoElement.videoHeight,
      isMirrored
    });

    if (mapped.length > 0) {
      lastFaceSeenAt = now;
      smoothedFaceBoxes = smoothFaceBoxes(smoothedFaceBoxes, mapped);
      renderFaceBoxes(smoothedFaceBoxes);
    } else if (smoothedFaceBoxes.length > 0 && now - lastFaceSeenAt > FACE_LOST_GRACE_MS) {
      clearFaceBoxes();
    }
  }

  function startFaceTrackingLoop() {
    if (typeof requestAnimationFrame !== 'function' || faceTrackingRafId !== null) return;
    if (!faceTrackerInitStarted && faceTracker && typeof faceTracker.init === 'function') {
      faceTrackerInitStarted = true;
      faceTracker.init().catch((err) => {
        console.warn('[Capture] Face tracker tidak aktif:', err?.message || err);
      });
    }

    const tick = (now) => {
      if (faceTrackingRafId === null) return;
      const timestamp = Number.isFinite(now) ? now : Date.now();
      if (timestamp - lastDetectAt >= FACE_DETECT_INTERVAL_MS) {
        lastDetectAt = timestamp;
        runFaceDetectionStep(timestamp);
      }
      if (faceTrackingRafId !== null) {
        faceTrackingRafId = requestAnimationFrame(tick);
      }
    };

    lastDetectAt = -FACE_DETECT_INTERVAL_MS;
    faceTrackingRafId = requestAnimationFrame(tick);
  }

  function stopFaceTrackingLoop() {
    if (faceTrackingRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(faceTrackingRafId);
    }
    faceTrackingRafId = null;
  }

  function updateFaceTrackingVisibility() {
    const subState = stateMachine.getSubState();
    if (subState === CAPTURE_SUB_STATES.REVIEWING_SHOT) {
      stopFaceTrackingLoop();
      clearFaceBoxes();
      if (faceTrackingLayer) {
        faceTrackingLayer.classList.add('hidden');
        if (typeof faceTrackingLayer.setAttribute === 'function') {
          faceTrackingLayer.setAttribute('data-tracking-state', 'hidden');
        }
      }
      return;
    }

    if (faceTrackingLayer) {
      faceTrackingLayer.classList.remove('hidden');
      if (typeof faceTrackingLayer.setAttribute === 'function') {
        faceTrackingLayer.setAttribute('data-tracking-state', 'active');
      }
    }
    if (smoothedFaceBoxes.length > 0) {
      renderFaceBoxes(smoothedFaceBoxes);
    }
    startFaceTrackingLoop();
  }

  function updateCropGuide() {
    if (!cropGuideOverlay || !cropGuideBox) return;

    const { width: srcWidth, height: srcHeight } = getActiveSourceDimensions();

    // Size #camera-stage to match full camera frame (contain-fit) so overlay coordinates stay 1:1 WYSIWYG
    const viewportW = cameraViewport?.clientWidth || 0;
    const viewportH = cameraViewport?.clientHeight || 0;
    if (cameraStage?.style && viewportW > 0 && viewportH > 0) {
      const stageFit = calculateContainFit(srcWidth, srcHeight, viewportW, viewportH);
      if (stageFit) {
        cameraStage.style.width = `${stageFit.width}px`;
        cameraStage.style.height = `${stageFit.height}px`;
      }
    }

    const activeSlot = getSlotForPhotoIndex(template?.slots, stateMachine.getCurrentShotIndex());
    const rect = calculateCropGuideRect(srcWidth, srcHeight, activeSlot);
    currentCropRect = rect;

    if (!rect) {
      cropGuideOverlay.classList.add('hidden');
      return;
    }

    cropGuideOverlay.classList.remove('hidden');
    if (cropGuideBox.style) {
      cropGuideBox.style.left = `${rect.leftPct}%`;
      cropGuideBox.style.top = `${rect.topPct}%`;
      cropGuideBox.style.width = `${rect.widthPct}%`;
      cropGuideBox.style.height = `${rect.heightPct}%`;
    }
    if (typeof cropGuideBox.setAttribute === 'function') {
      cropGuideBox.setAttribute('data-slot-aspect', rect.slotAspect.toFixed(4));
    }
  }

  function syncViewWithSubState() {
    const subState = stateMachine.getSubState();

    updateHeaderUI();
    updateMirrorUI();
    renderThumbnails();
    updateCropGuide();
    updateFaceTrackingVisibility();

    if (subState === CAPTURE_SUB_STATES.LIVE) {
      if (videoElement) videoElement.classList.remove('hidden');
      if (previewImage) {
        previewImage.classList.add('hidden');
        previewImage.src = '';
      }
      if (countdownOverlay) countdownOverlay.classList.add('hidden');

      if (liveActions) liveActions.classList.remove('hidden');
      if (reviewActions) reviewActions.classList.add('hidden');
      if (mirrorBtn) mirrorBtn.disabled = false;
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = 'AMBIL FOTO';
      }
    } else if (subState === CAPTURE_SUB_STATES.COUNTDOWN) {
      if (videoElement) videoElement.classList.remove('hidden');
      if (previewImage) previewImage.classList.add('hidden');
      if (countdownOverlay) countdownOverlay.classList.remove('hidden');

      if (liveActions) liveActions.classList.remove('hidden');
      if (reviewActions) reviewActions.classList.add('hidden');
      if (mirrorBtn) mirrorBtn.disabled = true;
      if (triggerBtn) triggerBtn.disabled = true;
    } else if (subState === CAPTURE_SUB_STATES.REVIEWING_SHOT) {
      const pending = stateMachine.getPendingShot();
      if (videoElement) videoElement.classList.add('hidden');
      if (previewImage) {
        previewImage.src = pending || '';
        previewImage.classList.remove('hidden');
      }
      if (countdownOverlay) countdownOverlay.classList.add('hidden');

      if (liveActions) liveActions.classList.add('hidden');
      if (reviewActions) reviewActions.classList.remove('hidden');

      if (retakeBtn) {
        retakeBtn.disabled = false;
      }
      if (continueBtn) {
        continueBtn.disabled = false;
        continueBtn.textContent = stateMachine.isLastShot() ? 'SELESAI' : 'LANJUT';
      }
    }
  }

  function triggerShutterFlash() {
    if (!flashOverlay) return;
    flashOverlay.classList.remove('hidden');
    setTimeout(() => {
      if (flashOverlay) {
        flashOverlay.classList.add('hidden');
      }
    }, 100);
  }

  function startCountdown() {
    if (stateMachine.getSubState() !== CAPTURE_SUB_STATES.LIVE) return;

    try {
      stateMachine.startCountdown();
    } catch {
      return;
    }

    // Mulai merekam video klip untuk slot saat ini jika MediaRecorder didukung
    currentRecordedChunks = [];
    pendingVideoBlob = null;
    pendingVideoMirrored = isMirrored;
    const activeStream = cameraService.getStream();
    if (activeStream && typeof MediaRecorder !== 'undefined') {
      try {
        const mimeType = getOptimalVideoMimeType();
        currentMediaRecorder = new MediaRecorder(activeStream, { mimeType });
        currentMediaRecorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) {
            currentRecordedChunks.push(e.data);
          }
        };
        currentMediaRecorder.onstop = () => {
          if (currentRecordedChunks.length > 0) {
            pendingVideoBlob = new Blob(currentRecordedChunks, { type: mimeType });
          }
        };
        currentMediaRecorder.start(100);
      } catch (recErr) {
        console.warn('[Capture] Perekaman live video klip tidak tersedia:', recErr.message);
      }
    }

    let count = countdownSeconds;
    if (countdownNumber) countdownNumber.textContent = count;
    syncViewWithSubState();

    countdownTimer = setInterval(() => {
      count--;
      if (count > 0) {
        if (countdownNumber) countdownNumber.textContent = count;
      } else {
        clearInterval(countdownTimer);
        countdownTimer = null;

        // Hentikan perekam video saat shutter flash
        if (currentMediaRecorder && currentMediaRecorder.state !== 'inactive') {
          try {
            currentMediaRecorder.stop();
          } catch {}
          currentMediaRecorder = null;
        }

        triggerShutterFlash();
        try {
          const frameData = captureFrame(videoElement, { mirror: isMirrored });
          stateMachine.captureFrame(frameData);
          syncViewWithSubState();
        } catch (err) {
          console.error('[Capture] Gagal mengambil frame foto:', err);
          stateMachine.retake();
          syncViewWithSubState();
        }
      }
    }, 1000);
  }

  function handleRetake() {
    if (isSaving || stateMachine.getSubState() !== CAPTURE_SUB_STATES.REVIEWING_SHOT) return;
    console.log(`[Capture] Pelanggan memilih Ulangi foto #${stateMachine.getCurrentShotIndex() + 1}`);

    // Batalkan video klip yang tertunda saat retake
    if (currentMediaRecorder && currentMediaRecorder.state !== 'inactive') {
      try {
        currentMediaRecorder.stop();
      } catch {}
      currentMediaRecorder = null;
    }
    pendingVideoBlob = null;
    currentRecordedChunks = [];

    stateMachine.retake();
    syncViewWithSubState();
  }

  async function handleContinue() {
    if (isSaving || stateMachine.getSubState() !== CAPTURE_SUB_STATES.REVIEWING_SHOT) return;
    isSaving = true;

    if (continueBtn) {
      continueBtn.disabled = true;
      continueBtn.textContent = 'MENYIMPAN...';
    }
    if (retakeBtn) {
      retakeBtn.disabled = true;
    }

    const currentShotIndex = stateMachine.getCurrentShotIndex();
    if (pendingVideoBlob) {
      slotVideoBlobs[currentShotIndex] = pendingVideoBlob;
      slotVideoMirrors[currentShotIndex] = pendingVideoMirrored;
    }
    pendingVideoBlob = null;
    currentRecordedChunks = [];

    try {
      await stateMachine.confirmShot(async ({ index, photo }) => {
        // Save to disk & database via idempotent API (PRD F-10, F-17)
        if (session && session.id && !session.id.startsWith('mock_')) {
          try {
            await api.saveSinglePhoto(session.id, { index, photo });
            console.log(`[Capture] Foto #${index + 1} berhasil disimpan ke disk.`);
          } catch (apiErr) {
            console.warn(`[Capture] Warning saat simpan foto #${index + 1}:`, apiErr.message);
          }
        }
      });
    } catch (err) {
      console.error('[Capture] Gagal melanjutkan foto:', err);
    } finally {
      isSaving = false;
      if (!stateMachine.isAllCompleted()) {
        syncViewWithSubState();
      }
    }
  }

  async function initCamera() {
    try {
      stream = await cameraService.start();
      if (videoElement && stream) {
        videoElement.srcObject = stream;
        await videoElement.play().catch(() => {});
      }
      if (!unsubscribeStream) {
        unsubscribeStream = cameraService.onStreamChange((newStream) => {
          stream = newStream;
          if (videoElement && newStream) {
            videoElement.srcObject = newStream;
            videoElement.play().catch(() => {});
            if (cameraErrorBanner) cameraErrorBanner.classList.add('hidden');
          } else if (cameraErrorBanner && !newStream) {
            cameraErrorBanner.classList.remove('hidden');
            cameraErrorBanner.textContent = 'KAMERA TIDAK TERDETEKSI. PERIKSA SAMBUNGAN PERANGKAT.';
          }
        });
      }
    } catch (err) {
      console.error('[Capture] Gagal menginisialisasi kamera:', err);
      if (cameraErrorBanner) {
        cameraErrorBanner.classList.remove('hidden');
        cameraErrorBanner.textContent = 'KAMERA TIDAK TERDETEKSI. PERIKSA SAMBUNGAN PERANGKAT.';
      }
    }
  }

  function cleanupCamera() {
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    if (currentMediaRecorder && currentMediaRecorder.state !== 'inactive') {
      try {
        currentMediaRecorder.stop();
      } catch {}
      currentMediaRecorder = null;
    }
    if (unsubscribeStream) {
      unsubscribeStream();
      unsubscribeStream = null;
    }
    if (videoElement) {
      videoElement.srcObject = null;
    }
    stream = null;
  }

  function mount(parent) {
    container = document.createElement('div');
    container.className =
      'flex flex-col justify-between w-full min-h-screen lg:h-screen max-w-none px-4 sm:px-6 lg:px-8 py-3 sm:py-4 box-border font-body bg-white overflow-x-hidden overflow-y-auto lg:overflow-hidden select-none';

    container.innerHTML = `
      <!-- Header (StudioBlank: 1px border, clear typographic scale) -->
      <div class="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#D4D4D8] pb-3 shrink-0">
        <div class="min-w-0">
          <h1 id="slot-indicator" class="text-h1 uppercase text-[#0A0A0A]">
            FOTO 1 DARI ${totalPhotos}
          </h1>
          <p id="slot-subtext" class="text-body-sm text-[#71717A] mt-0.5">
            BERPOSISILAH DI TENGAH BINGKAI KAMERA &bull; SENYUM TERBAIKMU
          </p>
        </div>
        <div class="flex items-center gap-3 self-start sm:self-auto shrink-0">
          <span id="camera-chip" class="chip-sb chip-sb-selected">KAMERA AKTIF</span>
        </div>
      </div>

      <!-- Error Banner (Hidden by default) -->
      <div id="camera-error-banner" class="hidden w-full bg-[#DC2626] text-white font-headline text-xs py-2 px-3 text-center uppercase tracking-wider my-2 border border-[#0A0A0A]"></div>

      <!-- Main Layout: Viewport (80%) + Thumbnail Sidebar (20%) -->
      <div class="flex-1 flex flex-col lg:flex-row gap-4 items-center justify-center my-auto min-h-0 py-1 sm:py-2 w-full">
        <!-- Live Camera Viewport (80% / Dominant) -->
        <div id="camera-viewport" class="relative w-full lg:flex-1 h-[42vh] sm:h-[50vh] md:h-[58vh] lg:h-[65vh] xl:h-[72vh] border border-[#0A0A0A] bg-[#0A0A0A] flex items-center justify-center overflow-hidden shrink-0">
          <!-- Stage matched to full camera aspect ratio so crop guide stays 1:1 WYSIWYG (PRD F-34) -->
          <div id="camera-stage" class="relative w-full h-full flex items-center justify-center overflow-hidden">
            <video id="camera-video" autoplay playsinline muted class="w-full h-full object-contain ${isMirrored ? 'scale-x-[-1]' : ''}"></video>
            <img id="preview-image" alt="Pratinjau Foto" class="hidden w-full h-full object-contain" />

            <!-- Dynamic Slot Crop Guide (PRD F-34) -->
            <div id="crop-guide-overlay" class="absolute inset-0 pointer-events-none z-10 overflow-hidden">
              <div id="crop-guide-box" class="absolute border border-white/80 shadow-[0_0_0_9999px_rgba(10,10,10,0.58)] transition-[left,top,width,height] duration-150">
                <!-- 4 StudioBlank Corner Brackets -->
                <span class="absolute -top-px -left-px w-5 h-5 border-t-[3px] border-l-[3px] border-white"></span>
                <span class="absolute -top-px -right-px w-5 h-5 border-t-[3px] border-r-[3px] border-white"></span>
                <span class="absolute -bottom-px -left-px w-5 h-5 border-b-[3px] border-l-[3px] border-white"></span>
                <span class="absolute -bottom-px -right-px w-5 h-5 border-b-[3px] border-r-[3px] border-white"></span>

                <!-- Top Label Badge (stays unmirrored) -->
                <div class="absolute top-2.5 left-1/2 -translate-x-1/2 bg-[#0A0A0A]/75 border border-white/30 px-2.5 py-0.5 whitespace-nowrap">
                  <span class="font-mono text-[10px] sm:text-xs tracking-[0.15em] uppercase text-white/95">AREA CETAK</span>
                </div>
              </div>
            </div>

            <!-- Real-time Offline Multi-Face Detection AF Layer (PRD F-34, stays unmirrored) -->
            <div id="face-tracking-layer" data-tracking-state="idle" class="absolute inset-0 pointer-events-none z-[15] overflow-hidden"></div>
          </div>

          <!-- Semi-transparent overlay during review -->
          <div id="preview-overlay" class="hidden absolute inset-0 bg-[#0A0A0A]/40 flex items-center justify-center pointer-events-none z-20">
            <span id="preview-text" class="font-headline text-base sm:text-xl text-[#FAFAFA] tracking-wider uppercase bg-[#0A0A0A]/80 px-4 py-2 border border-[#FAFAFA]">
              PRATINJAU HASIL FOTO
            </span>
          </div>

          <!-- Countdown Overlay (3-2-1) -->
          <div id="countdown-overlay" class="hidden absolute inset-0 bg-[#0A0A0A]/30 flex items-center justify-center pointer-events-none z-30">
            <span id="countdown-number" class="font-headline text-7xl sm:text-9xl lg:text-[144px] text-white font-bold select-none drop-shadow-[0_4px_12px_rgba(0,0,0,0.8)] animate-pulse">
              3
            </span>
          </div>

          <!-- Shutter Flash Overlay -->
          <div id="flash-overlay" class="hidden absolute inset-0 bg-white pointer-events-none transition-opacity duration-100 z-50"></div>
        </div>

        <!-- Thumbnail Strip Tray (Vertical on Desktop, Horizontal on Mobile) -->
        <div class="w-full lg:w-28 xl:w-32 flex flex-col gap-2 shrink-0">
          <div class="font-mono text-xs uppercase text-[#71717A] pb-1 border-b border-[#D4D4D8] hidden lg:block tracking-wider">
            DAFTAR SLOT
          </div>
          <div id="thumbnail-tray" class="flex lg:flex-col gap-2 overflow-x-auto lg:overflow-y-auto max-h-[140px] lg:max-h-[65vh] p-1 border border-[#E5E5E5] bg-[#FAFAFA]">
          </div>
        </div>
      </div>

      <!-- Footer Action Toolbar (StudioBlank: 64px button, clear state separation) -->
      <div class="border-t border-[#D4D4D8] pt-3 w-full shrink-0">
        <div class="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 sm:gap-4">
          <div class="font-mono text-xs text-[#71717A] text-center md:text-left">
            KAMERA DIOPTIMALKAN OTOMATIS &bull; PASTIKAN PENCAHAYAAN RUANGAN CUKUP
          </div>

          <!-- Actions: Live State -->
          <div id="live-actions" class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 w-full md:w-auto">
            <button id="btn-toggle-mirror" type="button" aria-pressed="${isMirrored}" class="btn-sb-secondary btn-kiosk min-h-[64px] px-5 sm:px-6 text-xs sm:text-sm font-mono uppercase tracking-wider font-semibold cursor-pointer">
              ${isMirrored ? 'MIRROR: AKTIF' : 'MIRROR: NONAKTIF'}
            </button>
            <button id="btn-trigger-photo" class="btn-sb-primary btn-kiosk min-h-[64px] px-8 sm:px-12 text-sm md:text-base font-mono uppercase tracking-wider font-semibold flex-1 md:flex-initial cursor-pointer">
              AMBIL FOTO
            </button>
          </div>

          <!-- Actions: Reviewing Shot State (PRD F-10: Ulangi or Lanjut) -->
          <div id="review-actions" class="hidden flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 w-full md:w-auto">
            <button id="btn-retake-photo" class="btn-sb-secondary btn-kiosk flex-1 md:flex-initial min-h-[64px] px-6 sm:px-8 text-sm md:text-base font-mono uppercase tracking-wider font-semibold cursor-pointer">
              ULANGI
            </button>
            <button id="btn-continue-photo" class="btn-sb-primary btn-kiosk flex-1 md:flex-initial min-h-[64px] px-8 sm:px-10 text-sm md:text-base font-mono uppercase tracking-wider font-semibold cursor-pointer">
              LANJUT
            </button>
          </div>
        </div>
      </div>
    `;

    parent.appendChild(container);

    cameraViewport = container.querySelector('#camera-viewport');
    cameraStage = container.querySelector('#camera-stage');
    videoElement = container.querySelector('#camera-video');
    cropGuideOverlay = container.querySelector('#crop-guide-overlay');
    cropGuideBox = container.querySelector('#crop-guide-box');
    faceTrackingLayer = container.querySelector('#face-tracking-layer');
    previewImage = container.querySelector('#preview-image');
    previewOverlay = container.querySelector('#preview-overlay');
    previewText = container.querySelector('#preview-text');
    countdownOverlay = container.querySelector('#countdown-overlay');
    countdownNumber = container.querySelector('#countdown-number');
    flashOverlay = container.querySelector('#flash-overlay');
    slotIndicator = container.querySelector('#slot-indicator');
    slotSubtext = container.querySelector('#slot-subtext');
    cameraChip = container.querySelector('#camera-chip');
    cameraErrorBanner = container.querySelector('#camera-error-banner');

    liveActions = container.querySelector('#live-actions');
    reviewActions = container.querySelector('#review-actions');
    mirrorBtn = container.querySelector('#btn-toggle-mirror');
    triggerBtn = container.querySelector('#btn-trigger-photo');
    retakeBtn = container.querySelector('#btn-retake-photo');
    continueBtn = container.querySelector('#btn-continue-photo');
    thumbnailTray = container.querySelector('#thumbnail-tray');

    if (videoElement && typeof videoElement.addEventListener === 'function') {
      videoElement.addEventListener('loadedmetadata', updateCropGuide);
      // Some webcams switch resolution/aspect after the first frames; only 'resize' fires then.
      videoElement.addEventListener('resize', updateCropGuide);
    }
    if (previewImage && typeof previewImage.addEventListener === 'function') {
      previewImage.addEventListener('load', updateCropGuide);
    }
    if (typeof ResizeObserver !== 'undefined' && cameraViewport) {
      viewportResizeObserver = new ResizeObserver(updateCropGuide);
      viewportResizeObserver.observe(cameraViewport);
    } else if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', updateCropGuide);
    }

    if (mirrorBtn) {
      mirrorBtn.addEventListener('click', handleToggleMirror);
    }
    if (triggerBtn) {
      triggerBtn.addEventListener('click', startCountdown);
    }
    if (retakeBtn) {
      retakeBtn.addEventListener('click', handleRetake);
    }
    if (continueBtn) {
      continueBtn.addEventListener('click', handleContinue);
    }

    syncViewWithSubState();
    initCamera();
  }

  function unmount() {
    stopFaceTrackingLoop();
    clearFaceBoxes();
    cleanupCamera();
    if (viewportResizeObserver) {
      viewportResizeObserver.disconnect();
      viewportResizeObserver = null;
    } else if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('resize', updateCropGuide);
    }
    if (videoElement && typeof videoElement.removeEventListener === 'function') {
      videoElement.removeEventListener('loadedmetadata', updateCropGuide);
      videoElement.removeEventListener('resize', updateCropGuide);
    }
    if (previewImage && typeof previewImage.removeEventListener === 'function') {
      previewImage.removeEventListener('load', updateCropGuide);
    }
    if (mirrorBtn) mirrorBtn.removeEventListener('click', handleToggleMirror);
    if (triggerBtn) triggerBtn.removeEventListener('click', startCountdown);
    if (retakeBtn) retakeBtn.removeEventListener('click', handleRetake);
    if (continueBtn) continueBtn.removeEventListener('click', handleContinue);

    if (container && container.parentNode) {
      container.parentNode.removeChild(container);
    }
    container = null;
    cameraViewport = null;
    cameraStage = null;
    videoElement = null;
    cropGuideOverlay = null;
    cropGuideBox = null;
    faceTrackingLayer = null;
    faceBoxPool = [];
    previewImage = null;
    mirrorBtn = null;
    triggerBtn = null;
    retakeBtn = null;
    continueBtn = null;
  }

  return { mount, unmount };
}
