/**
 * API Client for interacting with Express local server
 */

import { DEFAULTS } from './constants.js';

export const SERVER_ORIGIN = `http://localhost:${DEFAULTS.SERVER_PORT}`;
const BASE_URL = `${SERVER_ORIGIN}/api`;

function buildAssetUrl(prefix, value) {
  if (!value) return '';
  if (/^(https?:|data:|blob:)/i.test(value)) return value;
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const clean = String(value).replace(new RegExp(`^/?(${escaped}/)?`), '');
  return `${SERVER_ORIGIN}/${prefix}/${clean}`;
}

export function getTemplateUrl(filePng) {
  return buildAssetUrl('templates', filePng);
}

export function getPhotoUrl(pathOrFile) {
  return buildAssetUrl('photos', pathOrFile);
}

export async function fetchApi(endpoint, options = {}) {
  const url = `${BASE_URL}${endpoint}`;
  const response = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...options.headers
    },
    ...options
  });

  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    throw new Error(errorBody.error || `HTTP error ${response.status}`);
  }

  return response.json();
}

export const api = {
  getHealth: () => fetchApi('/health'),
  getSettings: () => fetchApi('/settings'),
  updateSettings: (data) => fetchApi('/settings', { method: 'PUT', body: JSON.stringify(data) }),
  getTemplates: (all = false) => fetchApi(`/templates?all=${all}`),
  getTemplate: (id) => fetchApi(`/templates/${id}`),
  createTemplate: (data) => fetchApi('/templates', { method: 'POST', body: JSON.stringify(data) }),
  updateTemplate: (id, data) => fetchApi(`/templates/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteTemplate: (id) => fetchApi(`/templates/${id}`, { method: 'DELETE' }),
  getCurrentSession: () => fetchApi('/sessions/current'),
  createSession: () => fetchApi('/sessions', { method: 'POST' }),
  updateSessionStatus: (id, status, template_id, effect_id) =>
    fetchApi(`/sessions/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, template_id, effect_id })
    }),
  getPayment: (sessionId) => fetchApi(`/payments/${sessionId}`),
  createPaymentCharge: (sessionId) =>
    fetchApi('/payments/charge', { method: 'POST', body: JSON.stringify({ sessionId }) }),
  cancelPayment: (sessionId) =>
    fetchApi(`/payments/${sessionId}/cancel`, { method: 'POST' }),
  confirmPaymentManual: (sessionId) =>
    fetchApi(`/payments/${sessionId}/confirm-manual`, { method: 'POST' }),
  simulatePayment: (orderId) =>
    fetchApi(`/payments/${orderId}/simulate-pay`, { method: 'POST' }),
  saveSinglePhoto: (sessionId, { index, photo }) =>
    fetchApi(`/sessions/${sessionId}/photo`, {
      method: 'POST',
      body: JSON.stringify({ index, photo })
    }),
  savePhotos: (sessionId, payload) =>
    fetchApi(`/sessions/${sessionId}/save-photos`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  getSessionPhotos: (sessionId) => fetchApi(`/sessions/${sessionId}/photos`),
  verifyPin: (pin) =>
    fetchApi('/settings/verify-pin', {
      method: 'POST',
      body: JSON.stringify({ pin })
    }),
  getHistory: (paramsOrEventId = '') => {
    const raw =
      typeof paramsOrEventId === 'string'
        ? { eventId: paramsOrEventId }
        : (paramsOrEventId || {});

    const qs = new URLSearchParams();
    if (raw.eventId) qs.set('event_id', raw.eventId);
    if (raw.page) qs.set('page', String(raw.page));
    if (raw.limit) qs.set('limit', String(raw.limit));
    if (raw.search) qs.set('search', raw.search);
    if (raw.paymentStatus && raw.paymentStatus !== 'all') qs.set('payment_status', raw.paymentStatus);
    if (raw.dateRange && raw.dateRange !== 'all') qs.set('date_range', raw.dateRange);
    if (raw.dateRange === 'custom' && raw.date) qs.set('date', raw.date);

    const queryString = qs.toString();
    return fetchApi(queryString ? `/sessions/history?${queryString}` : '/sessions/history');
  },
  reprintSession: (sessionId) =>
    fetchApi(`/sessions/${sessionId}/reprint`, { method: 'POST' }),
  getDailyReport: (eventId = '') =>
    fetchApi(eventId ? `/reports/daily?event_id=${encodeURIComponent(eventId)}` : '/reports/daily'),
  getExportCsvUrl: (eventId = '') =>
    eventId
      ? `http://localhost:${DEFAULTS.SERVER_PORT}/api/reports/export-csv?event_id=${encodeURIComponent(eventId)}`
      : `http://localhost:${DEFAULTS.SERVER_PORT}/api/reports/export-csv`,
  getEvents: () => fetchApi('/events'),
  getActiveEvent: () => fetchApi('/events/active'),
  createEvent: (data) =>
    fetchApi('/events', { method: 'POST', body: JSON.stringify(data) }),
  updateEventOptions: (id, data) =>
    fetchApi(`/events/${id}/options`, { method: 'PATCH', body: JSON.stringify(data) }),
  activateEvent: (id) =>
    fetchApi(`/events/${id}/activate`, { method: 'PATCH' }),
  deactivateEvent: (id) =>
    fetchApi(`/events/${id}/deactivate`, { method: 'PATCH' }),
  deleteEvent: (id) =>
    fetchApi(`/events/${id}`, { method: 'DELETE' }),
  getGalleryInfo: (token) => fetchApi(`/gallery/${token}`),
  getAddons: (activeOnly = false) => fetchApi(`/addons?active_only=${activeOnly}`),
  getPendingAddonOrder: () => fetchApi('/addons/pending'),
  createAddon: (data) =>
    fetchApi('/addons', { method: 'POST', body: JSON.stringify(data) }),
  updateAddon: (id, data) =>
    fetchApi(`/addons/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteAddon: (id) =>
    fetchApi(`/addons/${id}`, { method: 'DELETE' }),
  getSessionAddon: (sessionId) =>
    fetchApi(`/addons/session/${sessionId}`),
  createAddonOrder: (data) =>
    fetchApi('/addons/order', { method: 'POST', body: JSON.stringify(data) }),
  getAddonOrderStatus: (orderId) =>
    fetchApi(`/addons/order/${orderId}/status`),
  cancelAddonOrder: (orderId) =>
    fetchApi(`/addons/order/${orderId}/cancel`, { method: 'POST' }),
  confirmAddonManual: (orderId) =>
    fetchApi(`/addons/order/${orderId}/confirm-manual`, { method: 'POST' }),
  markAddonPrinted: (orderId) =>
    fetchApi(`/addons/order/${orderId}/printed`, { method: 'POST' })
};

// Graceful fallback for window.photobooth when running in web browser mode
if (typeof window !== 'undefined' && !window.photobooth) {
  window.photobooth = {
    getAppVersion: async () => '0.9.1 (web)',
    printSilent: async () => {
      window.print();
      return { success: true };
    },
    getPrinters: async () => [],
    openPrinterSettings: async () => false,
    quitApp: async () => {
      console.warn('[Photobooth] quitApp called in web mode (no-op)');
    },
    selectFolder: async () => null
  };
}


