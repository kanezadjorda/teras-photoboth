/**
 * Reusable UI Helpers & Protections (RawBlock Design System)
 */

/**
 * Mencegah aksi ganda (double-click) pada tombol interaktif
 * @param {HTMLButtonElement} button 
 * @param {() => Promise<void> | void} action 
 * @param {string} [loadingText]
 */
export function preventDoubleClick(button, action, loadingText = 'MEMPROSES...') {
  if (!button) return;

  const originalContent = button.innerHTML;

  return async function handleClick(event) {
    if (button.disabled || button.dataset.busy === 'true') {
      if (event) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }

    try {
      button.disabled = true;
      button.dataset.busy = 'true';
      button.classList.add('opacity-70', 'cursor-not-allowed');

      if (loadingText) {
        button.textContent = loadingText;
      }

      await action(event);
    } catch (err) {
      console.error('[UI Helper] Kesalahan pada aksi tombol:', err);
      throw err;
    } finally {
      // Pulihkan state jika tombol masih ada di DOM atau berjalan di lingkungan Node/test
      const isInDoc = typeof document === 'undefined' || (document.body && document.body.contains(button));
      if (isInDoc) {
        button.disabled = false;
        button.dataset.busy = 'false';
        button.classList.remove('opacity-70', 'cursor-not-allowed');
        button.innerHTML = originalContent;
      }
    }
  };
}

/**
 * Pasang monitor status koneksi internet untuk menampilkan/menyembunyikan banner peringatan
 * @param {HTMLElement} parent
 * @param {string} message
 * @returns {() => void} cleanup function
 */
export function setupOfflineMonitor(parent = document.body, message = 'KONEKSI INTERNET TERPUTUS — PEMBAYARAN QRIS TIDAK DAPAT DIBUAT (HUBUNGI OPERATOR)') {
  let banner = document.getElementById('raw-offline-banner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'raw-offline-banner';
    banner.className =
      'hidden fixed top-0 left-0 right-0 bg-[#DC2626] text-[#FAFAFA] font-headline text-[11px] sm:text-xs py-2 px-3 sm:py-2.5 sm:px-4 text-center uppercase z-50 border-b border-[#0A0A0A] tracking-wider flex items-center justify-center gap-2 select-none';
    banner.innerHTML = `
      <span class="inline-block w-2 h-2 bg-white animate-pulse shrink-0"></span>
      <span id="raw-offline-banner-text" class="leading-snug">${message}</span>
    `;
    parent.appendChild(banner);
  }

  function updateStatus() {
    if (navigator.onLine) {
      banner.classList.add('hidden');
    } else {
      banner.classList.remove('hidden');
    }
  }

  window.addEventListener('online', updateStatus);
  window.addEventListener('offline', updateStatus);
  updateStatus();

  return () => {
    window.removeEventListener('online', updateStatus);
    window.removeEventListener('offline', updateStatus);
    if (banner && banner.parentNode) {
      banner.parentNode.removeChild(banner);
    }
  };
}

/**
 * Monitor aktivitas pengguna untuk mendeteksi timeout idle/tanpa interaksi
 * PRD Reference: F-29
 * @param {object} options
 * @param {number} [options.timeoutSeconds=60]
 * @param {number} [options.warningSeconds=0]
 * @param {(remainingSeconds: number) => void} [options.onWarning]
 * @param {() => void} [options.onWarningClear]
 * @param {() => void} options.onTimeout
 * @returns {{ start: () => void, stop: () => void, reset: () => void }}
 */
export function createIdleTimer({
  timeoutSeconds = 60,
  warningSeconds = 0,
  onWarning,
  onWarningClear,
  onTimeout
}) {
  let timer = null;
  let warningTimer = null;
  let warningInterval = null;
  let isWarningActive = false;

  const timeoutMs = timeoutSeconds * 1000;
  const effectiveWarningSeconds =
    warningSeconds > 0 && typeof onWarning === 'function' && timeoutSeconds > 1
      ? Math.min(warningSeconds, timeoutSeconds - 1)
      : 0;

  function clearTimers() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (warningTimer) {
      clearTimeout(warningTimer);
      warningTimer = null;
    }
    if (warningInterval) {
      clearInterval(warningInterval);
      warningInterval = null;
    }
  }

  function clearWarningState() {
    if (!isWarningActive) return;
    isWarningActive = false;
    if (typeof onWarningClear === 'function') {
      onWarningClear();
    }
  }

  function startWarningCountdown() {
    let remaining = effectiveWarningSeconds;
    isWarningActive = true;
    onWarning(remaining);

    warningInterval = setInterval(() => {
      remaining -= 1;
      if (remaining > 0) {
        onWarning(remaining);
      } else {
        clearInterval(warningInterval);
        warningInterval = null;
      }
    }, 1000);
  }

  function reset() {
    clearTimers();
    clearWarningState();

    if (effectiveWarningSeconds > 0) {
      const warningDelayMs = (timeoutSeconds - effectiveWarningSeconds) * 1000;
      warningTimer = setTimeout(startWarningCountdown, warningDelayMs);
    }

    timer = setTimeout(() => {
      clearTimers();
      isWarningActive = false;
      if (typeof onTimeout === 'function') {
        onTimeout();
      }
    }, timeoutMs);
  }

  const events = ['pointerdown', 'mousemove', 'keydown', 'touchstart'];
  function handleActivity() {
    reset();
  }

  function start() {
    reset();
    if (typeof window !== 'undefined') {
      events.forEach((evt) => window.addEventListener(evt, handleActivity, { passive: true }));
    }
  }

  function stop() {
    clearTimers();
    clearWarningState();
    if (typeof window !== 'undefined') {
      events.forEach((evt) => window.removeEventListener(evt, handleActivity));
    }
  }

  return { start, stop, reset };
}

/**
 * Format angka ke format mata uang Rupiah
 * @param {number|string} amount
 * @returns {string} Contoh: "RP 15.000"
 */
export function formatRupiah(amount) {
  return `RP ${Number(amount || 0).toLocaleString('id-ID')}`;
}

