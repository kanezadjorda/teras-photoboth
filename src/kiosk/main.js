import { createWelcomeScreen } from './screens/welcome.js';
import { createInstructionsScreen } from './screens/instructions.js';
import { createPaymentScreen } from './screens/payment.js';
import { createChooseTemplateScreen } from './screens/choose-template.js';
import { createCaptureScreen } from './screens/capture.js';
import { createReviewScreen } from './screens/review.js';
import { createPrintingScreen } from './screens/printing.js';
import { createDoneScreen } from './screens/done.js';
import { createRecoveryModal } from './screens/recovery-modal.js';
import { setupOfflineMonitor } from '../shared/ui.js';
import { getUniquePhotoCount } from '../shared/composite.js';
import { parseMirrorSetting } from '../shared/camera.js';
import { api, getPhotoUrl } from '../shared/api.js';
import { SESSION_STATES, DEFAULTS, TIMEOUTS } from '../shared/constants.js';

const appRoot = document.getElementById('app');
let currentScreen = null;

function isRealSession(session) {
  return Boolean(session?.id && !session.id.includes('demo'));
}

function renderScreen(screen) {
  if (currentScreen && currentScreen.unmount) {
    currentScreen.unmount();
  }
  currentScreen = screen;
  appRoot.innerHTML = '';
  currentScreen.mount(appRoot);
}

// 1. Welcome Screen
async function initWelcomeScreen() {
  let mirror = DEFAULTS.CAMERA_MIRROR;
  try {
    const settingsRes = await api.getSettings();
    if (settingsRes?.data?.camera_mirror !== undefined) {
      mirror = parseMirrorSetting(settingsRes.data.camera_mirror, DEFAULTS.CAMERA_MIRROR);
    }
  } catch (e) {
    console.warn('[Kiosk] Menggunakan default mirror kamera:', e.message);
  }

  const welcome = createWelcomeScreen({
    mirror,
    onStart: () => initInstructionsScreen()
  });
  renderScreen(welcome);
}

// 1.1 Instructions Screen (Tata Cara 3/4 Langkah & 60s Idle Timeout - PRD F-26, F-29, F-32)
async function initInstructionsScreen() {
  let isEventMode = false;
  try {
    const activeEventRes = await api.getActiveEvent();
    isEventMode = Boolean(activeEventRes?.data && Number(activeEventRes.data.mode_paket) === 1);
  } catch (e) {
    console.warn('[Kiosk] Gagal mengecek status mode paket event:', e.message);
  }

  const instructionsScreen = createInstructionsScreen({
    isEventMode,
    onBack: () => {
      console.log('[Kiosk] Kembali ke Layar Welcome.');
      initWelcomeScreen();
    },
    onNext: async () => {
      try {
        console.log('[Kiosk] Memulai sesi baru setelah tata cara...');
        const res = await api.createSession();
        const session = res.data;
        console.log('[Kiosk] Sesi dibuat:', session);
        if (
          isEventMode ||
          session.status === SESSION_STATES.CHOOSING_TEMPLATE ||
          Number(session.mode_paket) === 1
        ) {
          initChooseTemplateScreen(session);
        } else {
          initPaymentScreen(session);
        }
      } catch (err) {
        console.error('[Kiosk] Gagal membuat sesi:', err);
        // Fallback for offline/standalone test
        if (isEventMode) {
          initChooseTemplateScreen({ id: `sess_demo_${Date.now()}`, mode_paket: 1 });
        } else {
          initPaymentScreen({ id: `sess_demo_${Date.now()}` });
        }
      }
    },
    onTimeout: () => {
      console.log('[Kiosk] Layar tata cara timeout tanpa aktivitas, kembali ke Welcome.');
      initWelcomeScreen();
    }
  });
  renderScreen(instructionsScreen);
}

// 2. Payment Screen (QRIS Dinamis Midtrans)
function initPaymentScreen(session) {
  const paymentScreen = createPaymentScreen({
    sessionId: session.id,
    onPaid: () => {
      console.log(`[Kiosk] Pembayaran sesi ${session.id} berhasil! Melanjutkan ke pemilihan template.`);
      initChooseTemplateScreen(session);
    },
    onExpired: async () => {
      console.warn(`[Kiosk] Pembayaran sesi ${session.id} kedaluwarsa.`);
      await cancelSession(session);
    },
    onCancel: async () => {
      console.log(`[Kiosk] Pembayaran sesi ${session.id} dibatalkan.`);
      await cancelSession(session);
    }
  });

  renderScreen(paymentScreen);
}

// 2. Choose Template Screen
function initChooseTemplateScreen(session) {
  const chooseScreen = createChooseTemplateScreen({
    onSelectTemplate: async (template) => {
      try {
        console.log(`[Kiosk] Template dipilih: ${template.nama} (${template.jumlah_slot} slot)`);
        if (isRealSession(session)) {
          await api.updateSessionStatus(session.id, SESSION_STATES.CAPTURING, template.id);
        }
        await initCaptureScreen(session, template);
      } catch (err) {
        console.error('[Kiosk] Gagal memperbarui status sesi:', err);
        await initCaptureScreen(session, template);
      }
    }
  });

  renderScreen(chooseScreen);
}

// 3. Capture Screen (All Slots Sequence with Per-Shot Retake - PRD F-10, F-33)
async function initCaptureScreen(session, template) {
  let countdownSeconds = TIMEOUTS.COUNTDOWN_SECONDS || 3;
  let initialMirror = DEFAULTS.CAMERA_MIRROR;
  try {
    const settingsRes = await api.getSettings();
    if (settingsRes?.data?.countdown_seconds) {
      countdownSeconds = parseInt(settingsRes.data.countdown_seconds, 10) || 3;
    }
    if (settingsRes?.data?.camera_mirror !== undefined) {
      initialMirror = parseMirrorSetting(settingsRes.data.camera_mirror, DEFAULTS.CAMERA_MIRROR);
    }
  } catch (e) {
    console.warn('[Kiosk] Menggunakan default countdown & mirror:', e.message);
  }

  // Load existing saved photos for session recovery (PRD F-10)
  const existingPhotos = [];
  if (isRealSession(session)) {
    try {
      const photosRes = await api.getSessionPhotos(session.id);
      if (photosRes.success && Array.isArray(photosRes.data?.photos)) {
        const rawList = photosRes.data.photos
          .filter((p) => p.urutan >= 1)
          .sort((a, b) => a.urutan - b.urutan);

        rawList.forEach((p) => {
          existingPhotos[p.urutan - 1] = getPhotoUrl(p.path_file);
        });
      }
    } catch (err) {
      console.warn('[Kiosk] Gagal mengambil foto tersimpan sebelumnya:', err.message);
    }
  }

  const totalPhotos = getUniquePhotoCount(template?.slots);
  if (existingPhotos.filter(Boolean).length >= totalPhotos) {
    // All photos already saved; proceed directly to choosing effect
    initReviewScreen(session, template, existingPhotos, countdownSeconds, session.effect_id || 'normal');
    return;
  }

  const captureScreen = createCaptureScreen({
    session,
    template,
    countdownSeconds,
    existingPhotos,
    initialMirror,
    onCaptureComplete: async (photos, slotVideos = [], slotVideoMirrors = []) => {
      console.log(`[Kiosk] Selesai mengambil ${photos.length} foto! Masuk ke review & pilih efek.`);
      try {
        if (isRealSession(session)) {
          await api.updateSessionStatus(session.id, SESSION_STATES.CHOOSING_EFFECT);
        }
      } catch (err) {
        console.warn('[Kiosk] Status update warning:', err.message);
      }
      initReviewScreen(
        session,
        template,
        photos,
        countdownSeconds,
        session.effect_id || 'normal',
        slotVideos,
        slotVideoMirrors
      );
    }
  });

  renderScreen(captureScreen);
}

// 4. Review & Effect Screen (with Photo Effects - PRD F-27, F-28)
function initReviewScreen(
  session,
  template,
  photos,
  countdownSeconds = 3,
  currentEffectId = 'normal',
  slotVideos = [],
  slotVideoMirrors = []
) {
  const reviewScreen = createReviewScreen({
    template,
    photos,
    slotVideos,
    slotVideoMirrors,
    initialEffectId: currentEffectId,
    onConfirm: async ({
      photos: confirmedPhotos,
      compositeDataUrl,
      compositeOriginalDataUrl,
      rawFilteredPhotos,
      gifDataUrl,
      liveVideoDataUrl,
      liveVideoExtension,
      effectId
    }) => {
      console.log(`[Kiosk] Foto dikonfirmasi pelanggan dengan efek '${effectId}', menyimpan seluruh varian aset...`);

      let sessionNo = '0001';
      try {
        if (isRealSession(session)) {
          // 1. Simpan foto komposit & seluruh varian ke disk & database sebelum cetak (PRD F-17, F-28)
          const saveResult = await api.savePhotos(session.id, {
            composite: compositeDataUrl,
            compositeOriginal: compositeOriginalDataUrl,
            rawPhotos: confirmedPhotos,
            rawFilteredPhotos,
            gif: gifDataUrl,
            liveVideo: liveVideoDataUrl,
            liveVideoExtension
          });
          sessionNo = saveResult?.data?.sessionNo || sessionNo;
          console.log(`[Kiosk] Seluruh aset sesi #${sessionNo} tersimpan ke disk!`);

          // 2. Transisi status sesi ke printing dan simpan effect_id terpilih (PRD F-28)
          await api.updateSessionStatus(session.id, SESSION_STATES.PRINTING, undefined, effectId);
        }
      } catch (err) {
        console.error('[Kiosk] Gagal menyimpan foto sebelum print:', err);
      }

      // 3. Ambil jumlah salinan cetak dari pengaturan admin
      let copies = DEFAULTS.COPIES_PER_SESSION || 1;
      try {
        const settingsRes = await api.getSettings();
        if (settingsRes?.data?.copies_per_session) {
          copies = parseInt(settingsRes.data.copies_per_session, 10) || 1;
        }
      } catch (e) {
        console.warn('[Kiosk] Menggunakan default copies:', e.message);
      }

      // 4. Masuk ke Layar Printing dengan composite hasil efek terpilih
      initPrintingScreen(session, compositeDataUrl, copies, sessionNo);
    }
  });

  renderScreen(reviewScreen);
}

// 5. Printing Screen
function initPrintingScreen(session, compositeUrl, copies, sessionNo) {
  const printingScreen = createPrintingScreen({
    compositeUrl,
    copies,
    onPrinted: async () => {
      console.log('[Kiosk] Perintah print terkirim! Masuk ke Layar Selesai.');
      try {
        if (isRealSession(session)) {
          await api.updateSessionStatus(session.id, SESSION_STATES.DONE);
        }
      } catch (err) {
        console.warn('[Kiosk] Gagal update status ke DONE:', err.message);
      }
      await initDoneScreen(session, sessionNo, compositeUrl);
    }
  });

  renderScreen(printingScreen);
}

// 6. Done Screen (Soft File & QR Galeri Web + Add-on Cetak Ekstra)
async function initDoneScreen(session, sessionNo, compositeUrl = '') {
  let galleryBaseUrl = '';
  try {
    const settingsRes = await api.getSettings();
    if (settingsRes?.data?.gallery_base_url) {
      galleryBaseUrl = settingsRes.data.gallery_base_url;
    }
  } catch (err) {
    console.warn('[Kiosk] Gagal membaca gallery_base_url:', err.message);
  }

  // Jika compositeUrl tidak dikirim (misal pemulihan sesi), cari dari foto sesi tersimpan
  let finalCompositeUrl = compositeUrl;
  if (!finalCompositeUrl && isRealSession(session)) {
    try {
      const photosRes = await api.getSessionPhotos(session.id);
      const compPhoto = photosRes.data?.photos?.find((p) => p.urutan === 0 || p.tipe === 'composite');
      if (compPhoto) {
        finalCompositeUrl = getPhotoUrl(compPhoto.path_file);
      }
    } catch (e) {
      // ignore
    }
  }

  const doneScreen = createDoneScreen({
    session,
    sessionNo,
    galleryBaseUrl,
    compositeUrl: finalCompositeUrl,
    useAddon: session?.gunakan_addon !== undefined ? Number(session.gunakan_addon) === 1 : undefined,
    onFinished: () => {
      console.log('[Kiosk] Sesi selesai sepenuhnya. Kembali ke Layar Awal.');
      initWelcomeScreen();
    }
  });

  renderScreen(doneScreen);
}

// Helper to cancel session and return to welcome screen
async function cancelSession(session) {
  try {
    if (isRealSession(session)) {
      await api.updateSessionStatus(session.id, SESSION_STATES.CANCELLED);
    }
  } catch (err) {
    console.warn('[Kiosk] Gagal membatalkan sesi di server:', err.message);
  } finally {
    initWelcomeScreen();
  }
}

// Monitor koneksi internet untuk peringatan offline
setupOfflineMonitor(document.body);

async function resumeSession(session) {
  console.log(`[Kiosk] Melanjutkan sesi ${session.id} pada status: ${session.status}`);

  switch (session.status) {
    case SESSION_STATES.VIEWING_INSTRUCTIONS:
      initInstructionsScreen();
      break;

    case SESSION_STATES.WAITING_PAYMENT:
      initPaymentScreen(session);
      break;

    case SESSION_STATES.CHOOSING_TEMPLATE:
      initChooseTemplateScreen(session);
      break;

    case SESSION_STATES.CAPTURING:
      if (session.template_id) {
        try {
          const tplRes = await api.getTemplate(session.template_id);
          if (tplRes.data) {
            initCaptureScreen(session, tplRes.data);
            return;
          }
        } catch (e) {
          console.warn('[Kiosk] Gagal memuat template sesi:', e);
        }
      }
      initChooseTemplateScreen(session);
      break;

    case SESSION_STATES.CHOOSING_EFFECT:
    case SESSION_STATES.REVIEWING:
      if (session.template_id) {
        try {
          const tplRes = await api.getTemplate(session.template_id);
          if (tplRes.data) {
            initCaptureScreen(session, tplRes.data);
            return;
          }
        } catch (e) {}
      }
      initChooseTemplateScreen(session);
      break;

    case SESSION_STATES.PRINTING:
      try {
        const photosRes = await api.getSessionPhotos(session.id);
        const composite = (photosRes.data || []).find((p) => p.urutan === 0);
        if (composite) {
          const settings = await api.getSettings().catch(() => ({ data: {} }));
          initPrintingScreen({
            session,
            compositeUrl: getPhotoUrl(composite.path_file),
            copies: settings.data?.copies_per_session || 1,
            sessionNo: String(session.rowid || 1).padStart(4, '0')
          });
          return;
        }
      } catch (e) {
        console.warn('[Kiosk] Gagal resume printing:', e);
      }
      initWelcomeScreen();
      break;

    default:
      initWelcomeScreen();
      break;
  }
}

async function checkSessionRecovery() {
  try {
    const res = await api.getCurrentSession();
    const session = res.data;

    if (session && session.id && session.status) {
      console.log('[Kiosk] Ditemukan sesi aktif saat startup:', session);

      // Jika statusnya waiting_payment, cek apakah sudah bayar
      if (session.status === SESSION_STATES.WAITING_PAYMENT) {
        try {
          const payRes = await api.getPayment(session.id);
          if (payRes.data && payRes.data.status === 'paid') {
            console.log('[Kiosk] Sesi sudah terbayar, melanjutkan ke pilih template');
            initChooseTemplateScreen(session);
            return;
          }
        } catch (e) {}
      }

      // Tampilkan modal pemulihan sesi
      const recoveryModal = createRecoveryModal({
        session,
        onResume: (activeSession) => {
          resumeSession(activeSession);
        },
        onDiscard: async (activeSession) => {
          await cancelSession(activeSession);
        }
      });
      renderScreen(recoveryModal);
      return;
    }
  } catch (err) {
    console.warn('[Kiosk] Tidak dapat mengecek pemulihan sesi:', err.message);
  }

  // Standar: buka Welcome Screen
  initWelcomeScreen();
}

// Initial mount with session recovery check
checkSessionRecovery();
