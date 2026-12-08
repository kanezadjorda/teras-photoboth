/**
 * Welcome Screen for Kiosk (RawBlock Design System)
 * Customer entry point with live camera preview background (F-24, F-33)
 * Reusable camera stream via cameraService (F-25)
 */

import { cameraService, parseMirrorSetting } from '../../shared/camera.js';
import { SERVER_ORIGIN } from '../../shared/api.js';
import { preventDoubleClick } from '../../shared/ui.js';

export function createWelcomeScreen({ onStart, mirror = true }) {
  let container = null;
  let startBtn = null;
  let clickHandler = null;
  let videoBg = null;
  let fallbackBg = null;
  let unsubscribeStream = null;
  let sseSource = null;
  let isMirrored = Boolean(mirror);

  function applyVideoMirror() {
    if (!videoBg) return;
    if (isMirrored) {
      videoBg.classList.add('scale-x-[-1]');
    } else {
      videoBg.classList.remove('scale-x-[-1]');
    }
  }

  async function attachCameraStream() {
    try {
      const stream = await cameraService.start();
      if (videoBg && stream) {
        videoBg.srcObject = stream;
        await videoBg.play().catch(() => {});
        videoBg.classList.remove('hidden');
        if (fallbackBg) {
          fallbackBg.classList.add('hidden');
        }
      }
    } catch (err) {
      console.warn('[Welcome] Kamera tidak tersedia, menggunakan fallback visual statis:', err.message);
      if (videoBg) {
        videoBg.classList.add('hidden');
      }
      if (fallbackBg) {
        fallbackBg.classList.remove('hidden');
      }
    }
  }

  function mount(parent) {
    container = document.createElement('div');
    container.className = 'relative w-full h-full min-h-screen flex items-center justify-center overflow-hidden select-none';

    container.innerHTML = `
      <!-- Video Background Live Kamera (PRD F-24, F-33) -->
      <video
        id="welcome-video-bg"
        autoplay
        playsinline
        muted
        class="absolute inset-0 w-full h-full object-cover transform ${isMirrored ? 'scale-x-[-1]' : ''} z-0 hidden"
      ></video>

      <!-- Fallback Visual Statis jika kamera tidak tersedia / error (PRD F-24) -->
      <div
        id="welcome-fallback-bg"
        class="absolute inset-0 w-full h-full bg-[#0A0A0A] z-0 flex items-center justify-center"
      >
        <div class="w-full h-full border border-white/5 bg-[radial-gradient(#ffffff0a_1px,transparent_1px)] [background-size:32px_32px]"></div>
      </div>

      <!-- Lapisan Gelap / Gradasi Halus agar teks dan UI terbaca jelas di atas kamera -->
      <div class="absolute inset-0 bg-gradient-to-b from-black/70 via-black/30 to-black/80 z-10 pointer-events-none"></div>

      <!-- Konten Utama Kiosk (StudioBlank: ultra-minimal, ruang bernapas lapang, tanpa shadow/radius) -->
      <div class="relative z-20 flex flex-col items-center justify-between text-center p-5 sm:p-8 md:p-12 lg:p-16 xl:p-20 w-full min-h-screen max-w-5xl 2xl:max-w-6xl mx-auto select-none">
        <!-- Bagian Atas: Branding & Tagline -->
        <div class="space-y-3 pt-4 sm:pt-8 md:pt-12">
          <span class="inline-block font-mono text-[10px] sm:text-xs tracking-[0.2em] uppercase text-white/60 mb-2 border border-white/20 px-2.5 sm:px-3 py-1">
            PHOTOBOOTH OTOMATIS
          </span>
          <h1 class="text-hero uppercase tracking-tight text-white leading-none">
            Teras Photobooth
          </h1>
          <p class="text-body-sm sm:text-body md:text-lg xl:text-xl text-white/80 max-w-xl mx-auto font-light leading-relaxed px-2">
            Abadikan momen spesialmu dalam hitungan menit
          </p>
        </div>

        <!-- Bagian Tengah: Tombol Mulai (StudioBlank: flat sharp rectangle, hover inversion) -->
        <div class="my-auto py-6 sm:py-8 w-full sm:w-auto flex justify-center">
          <button
            id="btn-start"
            class="btn-sb-primary btn-kiosk w-full sm:w-auto min-h-[64px] px-8 sm:px-12 md:px-16 text-sm sm:text-base md:text-lg font-mono tracking-wider font-semibold uppercase cursor-pointer transition-colors duration-150"
          >
            Mulai Sesi Foto &rarr;
          </button>
        </div>

        <!-- Bagian Bawah: Info Footer Bersih -->
        <div class="pb-4 sm:pb-6 md:pb-8 w-full flex justify-center">
          <div class="font-mono text-[10px] sm:text-xs uppercase tracking-[0.12em] sm:tracking-[0.15em] text-white/80 bg-black/60 px-4 sm:px-5 py-2.5 border border-white/20 inline-flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-3 max-w-full">
            <span>PEMBAYARAN INSTAN QRIS</span>
            <span class="hidden sm:inline text-white/40">&bull;</span>
            <span>CETAK OTOMATIS 4R</span>
          </div>
        </div>
      </div>
    `;

    parent.appendChild(container);

    videoBg = container.querySelector('#welcome-video-bg');
    fallbackBg = container.querySelector('#welcome-fallback-bg');
    startBtn = container.querySelector('#btn-start');

    if (startBtn && onStart) {
      clickHandler = preventDoubleClick(startBtn, onStart, 'MEMPROSES SESI...');
      startBtn.addEventListener('click', clickHandler);
    }

    // Subscribe to stream changes (e.g. device plugged in/unplugged)
    unsubscribeStream = cameraService.onStreamChange((stream) => {
      if (videoBg) {
        if (stream) {
          videoBg.srcObject = stream;
          videoBg.play().catch(() => {});
          videoBg.classList.remove('hidden');
          if (fallbackBg) fallbackBg.classList.add('hidden');
        } else {
          videoBg.classList.add('hidden');
          if (fallbackBg) fallbackBg.classList.remove('hidden');
        }
      }
    });

    // Subscribe to settings updates via SSE so Admin default mirror changes reflect immediately (F-33)
    if (typeof EventSource !== 'undefined') {
      try {
        sseSource = new EventSource(`${SERVER_ORIGIN}/api/sse`);
        sseSource.addEventListener('settings_updated', (event) => {
          try {
            const payload = JSON.parse(event.data || '{}');
            if (payload.camera_mirror !== undefined) {
              isMirrored = parseMirrorSetting(payload.camera_mirror, true);
              applyVideoMirror();
            }
          } catch {
            // ignore malformed SSE payload
          }
        });
      } catch (err) {
        console.warn('[Welcome] SSE tidak tersedia untuk sinkronisasi mirror:', err.message);
      }
    }

    applyVideoMirror();
    // Inisialisasi kamera (stream singleton)
    attachCameraStream();
  }

  function unmount() {
    if (sseSource) {
      sseSource.close();
      sseSource = null;
    }
    if (unsubscribeStream) {
      unsubscribeStream();
      unsubscribeStream = null;
    }
    if (startBtn && clickHandler) {
      startBtn.removeEventListener('click', clickHandler);
    }
    if (videoBg) {
      videoBg.srcObject = null;
    }
    if (container && container.parentNode) {
      container.parentNode.removeChild(container);
    }
    // CATATAN PENTING (PRD F-25):
    // Jangan memanggil cameraService.stop() di unmount agar stream tetap aktif
    // dan dapat langsung digunakan di layar capture tanpa jeda buka-tutup kamera.
    container = null;
    startBtn = null;
    videoBg = null;
    fallbackBg = null;
  }

  return { mount, unmount };
}
