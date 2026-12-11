/**
 * Application Constants
 * Source of truth: docs/PRD.md and GEMINI.md
 */

export const SESSION_STATES = Object.freeze({
  VIEWING_INSTRUCTIONS: 'viewing_instructions',
  WAITING_PAYMENT: 'waiting_payment',
  CHOOSING_TEMPLATE: 'choosing_template',
  CAPTURING: 'capturing',
  CHOOSING_EFFECT: 'choosing_effect',
  REVIEWING: 'reviewing',
  PRINTING: 'printing',
  DONE: 'done',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired'
});

export const PAYMENT_STATES = Object.freeze({
  PENDING: 'menunggu',
  PAID: 'lunas',
  EXPIRED: 'gagal',
  CANCELLED: 'batal',
  FAILED: 'gagal',
  MENUNGGU: 'menunggu',
  LUNAS: 'lunas',
  GAGAL: 'gagal',
  BATAL: 'batal',
  EVENT_PACKAGE: 'paket_event',
  PAKET_EVENT: 'paket_event'
});

export const CANVAS_SPECS = Object.freeze({
  WIDTH: 1200,
  HEIGHT: 1800,
  DPI: 300,
  PAPER_FORMAT: '4R',
  // 4 x 6 in in microns, the unit Electron's webContents.print pageSize expects
  PRINT_PAGE_SIZE_MICRONS: Object.freeze({ width: 101600, height: 152400 })
});

export const TIMEOUTS = Object.freeze({
  PAYMENT_SECONDS: 180, // 3 minutes QRIS expiration countdown
  PAYMENT_POLL_INTERVAL_MS: 2500, // Poll every 2-3 seconds
  COUNTDOWN_SECONDS: 3, // 3-2-1 photo countdown
  DONE_SCREEN_SECONDS: 60, // Auto return to welcome (gives customers time to scan the gallery QR)
  IDLE_TIMEOUT_SECONDS: 60, // 60s idle timeout on instructions screen before payment (PRD F-29)
  IDLE_WARNING_SECONDS: 10 // Countdown warning shown during last 10s of idle timeout
});

export const DEFAULTS = Object.freeze({
  SESSION_PRICE: 25000,
  COPIES_PER_SESSION: 1,
  ADMIN_PIN: '1234',
  SERVER_PORT: 3000,
  CLIENT_PORT: 5173,
  MAX_RETAKES_PER_SLOT: 1,
  CAMERA_MIRROR: true
});

export const ADMIN_ROUTES = Object.freeze({
  HOME: 'beranda',
  EVENTS: 'event',
  REPORTS: 'laporan',
  TEMPLATES: 'template',
  ADDONS: 'addon',
  SETTINGS: 'pengaturan'
});

export const REPORT_PAGINATION = Object.freeze({
  DEFAULT_PAGE: 1,
  DEFAULT_LIMIT: 15,
  LIMIT_OPTIONS: Object.freeze([15, 25, 50]),
  MAX_LIMIT: 100,
  SEARCH_DEBOUNCE_MS: 250,
  REFRESH_DEBOUNCE_MS: 300
});

