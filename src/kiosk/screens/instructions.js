/**
 * Instructions Screen for Kiosk (RawBlock Design System)
 * Displays 4-step illustrated guide with Next/Back buttons and 60s idle timeout.
 * PRD Reference: F-26, F-29
 */

import { INSTRUCTIONS_COPY, EVENT_INSTRUCTIONS_COPY } from '../../shared/copy.js';
import { createIdleTimer, preventDoubleClick } from '../../shared/ui.js';
import { TIMEOUTS } from '../../shared/constants.js';

function getStepSvg(iconType) {
  switch (iconType) {
    case 'qris':
      return `
        <svg class="w-16 h-16 text-black" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square">
          <rect x="3" y="3" width="7" height="7"></rect>
          <rect x="14" y="3" width="7" height="7"></rect>
          <rect x="3" y="14" width="7" height="7"></rect>
          <path d="M14 14h3v3h-3z"></path>
          <path d="M20 14v3"></path>
          <path d="M14 20h6"></path>
          <path d="M7 7h.01"></path>
          <path d="M18 7h.01"></path>
          <path d="M7 18h.01"></path>
        </svg>
      `;
    case 'template':
      return `
        <svg class="w-16 h-16 text-black" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square">
          <rect x="4" y="2" width="16" height="20" rx="0"></rect>
          <rect x="7" y="5" width="10" height="4"></rect>
          <rect x="7" y="11" width="10" height="4"></rect>
          <path d="M7 17h10"></path>
        </svg>
      `;
    case 'camera':
      return `
        <svg class="w-16 h-16 text-black" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square">
          <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
          <circle cx="12" cy="13" r="4"></circle>
        </svg>
      `;
    case 'print':
      return `
        <svg class="w-16 h-16 text-black" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square">
          <polyline points="6 9 6 2 18 2 18 9"></polyline>
          <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path>
          <rect x="6" y="14" width="12" height="8"></rect>
        </svg>
      `;
    default:
      return '';
  }
}

export function createInstructionsScreen({ onNext, onBack, onTimeout, isEventMode = false }) {
  let container = null;
  let nextBtn = null;
  let backBtn = null;
  let idleWarningBanner = null;
  let idleCountdownEl = null;
  let nextHandler = null;
  let backHandler = null;
  let idleTimer = null;
  const copy = isEventMode ? EVENT_INSTRUCTIONS_COPY : INSTRUCTIONS_COPY;

  function showIdleWarning(remainingSeconds) {
    if (idleCountdownEl) {
      idleCountdownEl.textContent = String(remainingSeconds);
    }
    if (idleWarningBanner) {
      idleWarningBanner.classList.remove('hidden');
    }
  }

  function hideIdleWarning() {
    if (idleWarningBanner) {
      idleWarningBanner.classList.add('hidden');
    }
  }

  function mount(parent) {
    container = document.createElement('div');
    container.className =
      'flex flex-col justify-between w-full min-h-screen max-w-6xl 2xl:max-w-7xl mx-auto p-4 sm:p-6 md:p-8 xl:p-10 box-border font-body select-none';

    const gridColsClass = copy.steps.length === 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-4';
    const stepsHtml = copy.steps
      .map(
        (step) => `
        <div class="card-sb flex flex-col justify-between p-4 sm:p-5 md:p-6 space-y-3 sm:space-y-4 border border-[#E5E5E5] bg-white hover:border-[#0A0A0A] transition-colors duration-150">
          <div class="flex items-center justify-between pb-2.5 sm:pb-3 border-b border-[#E5E5E5]">
            <span class="font-mono text-xs uppercase tracking-widest text-[#71717A] font-medium">
              LANGKAH 0${step.step}
            </span>
          </div>

          <div class="py-4 sm:py-6 flex justify-center items-center bg-[#FAFAFA] border border-[#E5E5E5]">
            ${getStepSvg(step.icon)}
          </div>

          <div class="space-y-1.5 flex-1">
            <h3 class="font-headline text-sm sm:text-base md:text-lg font-semibold text-[#0A0A0A] leading-tight">
              ${step.title}
            </h3>
            <p class="font-body text-xs md:text-sm text-[#71717A] leading-relaxed font-light">
              ${step.desc}
            </p>
          </div>
        </div>
      `
      )
      .join('');

    container.innerHTML = `
      <!-- Header (StudioBlank: Clean 1px border, refined typography) -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 mb-4 border-b border-[#D4D4D8]">
        <div>
          <h1 class="text-h1 uppercase text-[#0A0A0A]">
            ${copy.title}
          </h1>
          <p class="text-body-sm text-[#71717A] mt-1">
            ${copy.subtitle}
          </p>
        </div>
      </div>

      <!-- Langkah Bergambar -->
      <div class="grid grid-cols-1 sm:grid-cols-2 ${gridColsClass} gap-4 sm:gap-5 xl:gap-6 my-auto py-3 sm:py-4">
        ${stepsHtml}
      </div>

      <!-- Banner Peringatan Idle Timeout (10 detik terakhir - PRD F-29) -->
      <div
        id="instructions-idle-warning"
        role="alert"
        aria-live="polite"
        class="hidden mt-3 border border-[#CA8A04] bg-[#FEFCE8] px-4 py-3 flex flex-col sm:flex-row items-center justify-between gap-2 text-center sm:text-left"
      >
        <div class="flex items-center gap-2.5">
          <span class="w-2.5 h-2.5 bg-[#CA8A04] animate-pulse shrink-0"></span>
          <span class="font-mono text-xs sm:text-sm uppercase tracking-wider text-[#0A0A0A] font-medium">
            KEMBALI KE LAYAR AWAL DALAM <strong id="instructions-idle-countdown" class="font-bold">${TIMEOUTS.IDLE_WARNING_SECONDS || 10}</strong> DETIK
          </span>
        </div>
        <span class="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
          SENTUH ATAU KLIK DI MANA SAJA UNTUK LANJUT
        </span>
      </div>

      <!-- Footer Navigasi -->
      <div class="mt-4 pt-4 border-t border-[#D4D4D8] flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3 sm:gap-4">
        <button
          id="btn-instructions-back"
          class="btn-sb-secondary btn-kiosk w-full sm:w-auto min-h-[64px] px-6 sm:px-8 text-sm md:text-base font-mono uppercase tracking-wider font-semibold cursor-pointer"
        >
          ${copy.btnBack}
        </button>

        <button
          id="btn-instructions-next"
          class="btn-sb-primary btn-kiosk w-full sm:w-auto min-h-[64px] px-8 sm:px-10 md:px-12 text-sm md:text-base font-mono uppercase tracking-wider font-semibold cursor-pointer"
        >
          ${copy.btnNext}
        </button>
      </div>
    `;

    parent.appendChild(container);

    backBtn = container.querySelector('#btn-instructions-back');
    nextBtn = container.querySelector('#btn-instructions-next');
    idleWarningBanner = container.querySelector('#instructions-idle-warning');
    idleCountdownEl = container.querySelector('#instructions-idle-countdown');

    if (backBtn && onBack) {
      backHandler = () => onBack();
      backBtn.addEventListener('click', backHandler);
    }

    if (nextBtn && onNext) {
      nextHandler = preventDoubleClick(nextBtn, onNext, 'MEMULAI...');
      nextBtn.addEventListener('click', nextHandler);
    }

    // Start 60s idle timeout with 10s warning countdown (PRD F-29)
    idleTimer = createIdleTimer({
      timeoutSeconds: TIMEOUTS.IDLE_TIMEOUT_SECONDS || 60,
      warningSeconds: TIMEOUTS.IDLE_WARNING_SECONDS || 10,
      onWarning: showIdleWarning,
      onWarningClear: hideIdleWarning,
      onTimeout: () => {
        console.warn('[Instructions] Tidak ada aktivitas selama 60 detik. Kembali ke Layar Awal.');
        if (typeof onTimeout === 'function') {
          onTimeout();
        } else if (typeof onBack === 'function') {
          onBack();
        }
      }
    });
    idleTimer.start();
  }

  function unmount() {
    if (idleTimer) {
      idleTimer.stop();
      idleTimer = null;
    }
    if (backBtn && backHandler) {
      backBtn.removeEventListener('click', backHandler);
    }
    if (nextBtn && nextHandler) {
      nextBtn.removeEventListener('click', nextHandler);
    }
    if (container && container.parentNode) {
      container.parentNode.removeChild(container);
    }
    container = null;
    backBtn = null;
    nextBtn = null;
    idleWarningBanner = null;
    idleCountdownEl = null;
  }

  return { mount, unmount };
}

