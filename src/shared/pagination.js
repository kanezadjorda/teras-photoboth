/**
 * Pure pagination and WIB (UTC+07:00) date helpers shared across server & admin UI.
 */

import { REPORT_PAGINATION } from './constants.js';

export const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Normalize and clamp pagination parameters.
 * @param {object} [options]
 * @param {number|string} [options.page=1]
 * @param {number|string} [options.limit]
 * @param {number} [options.defaultLimit=15]
 * @param {number} [options.maxLimit=100]
 * @returns {{ page: number, limit: number, offset: number }}
 */
export function normalizePagination({
  page,
  limit,
  defaultLimit = REPORT_PAGINATION.DEFAULT_LIMIT,
  maxLimit = REPORT_PAGINATION.MAX_LIMIT
} = {}) {
  const parsedPage = Number.parseInt(page, 10);
  const safePage = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : REPORT_PAGINATION.DEFAULT_PAGE;

  const parsedLimit = Number.parseInt(limit, 10);
  const safeLimit =
    Number.isFinite(parsedLimit) && parsedLimit >= 1
      ? Math.min(parsedLimit, maxLimit)
      : defaultLimit;

  return {
    page: safePage,
    limit: safeLimit,
    offset: (safePage - 1) * safeLimit
  };
}

/**
 * Build pagination metadata from current page, limit, and total matching rows.
 * @param {{ page: number, limit: number, total: number }} options
 */
export function buildPaginationMeta({ page, limit, total }) {
  const safeTotal = Math.max(0, Number.isFinite(Number(total)) ? Math.trunc(Number(total)) : 0);
  const totalPages = safeTotal === 0 ? 0 : Math.ceil(safeTotal / limit);
  const startItem = safeTotal === 0 || page > totalPages ? 0 : (page - 1) * limit + 1;
  const endItem = startItem === 0 ? 0 : Math.min(page * limit, safeTotal);

  return {
    page,
    limit,
    total: safeTotal,
    total_pages: totalPages,
    has_prev: page > 1 && totalPages > 0,
    has_next: page < totalPages,
    start_item: startItem,
    end_item: endItem
  };
}

/**
 * Compute compact visible page numbers with '...' ellipsis for pagination controls.
 * @param {number} currentPage
 * @param {number} totalPages
 * @returns {Array<number|string>}
 */
export function getVisiblePages(currentPage, totalPages) {
  if (!Number.isFinite(totalPages) || totalPages <= 0) return [];
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  const clampedCurrent = Math.min(Math.max(1, currentPage), totalPages);
  const pages = [1];

  let windowStart = Math.max(2, clampedCurrent - 1);
  let windowEnd = Math.min(totalPages - 1, clampedCurrent + 1);

  if (clampedCurrent <= 3) {
    windowStart = 2;
    windowEnd = 4;
  } else if (clampedCurrent >= totalPages - 2) {
    windowStart = totalPages - 3;
    windowEnd = totalPages - 1;
  }

  if (windowStart > 2) {
    pages.push('...');
  }

  for (let p = windowStart; p <= windowEnd; p += 1) {
    pages.push(p);
  }

  if (windowEnd < totalPages - 1) {
    pages.push('...');
  }

  pages.push(totalPages);
  return pages;
}

/**
 * Format Date instance to YYYY-MM-DD in WIB (UTC+07:00).
 * @param {Date} [now]
 * @returns {string}
 */
export function getWibTodayString(now = new Date()) {
  const shifted = new Date(now.getTime() + WIB_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Parse YYYY-MM-DD as midnight WIB in UTC milliseconds, rejecting invalid calendar dates.
 * @param {string} yyyyMmDd
 * @returns {number|null}
 */
function parseWibDayStartMs(yyyyMmDd) {
  if (typeof yyyyMmDd !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(yyyyMmDd)) {
    return null;
  }
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const utcCheck = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0));
  if (
    utcCheck.getUTCFullYear() !== y ||
    utcCheck.getUTCMonth() !== m - 1 ||
    utcCheck.getUTCDate() !== d
  ) {
    return null;
  }
  return utcCheck.getTime() - WIB_OFFSET_MS;
}

/**
 * Convert WIB calendar date range filters into half-open UTC ISO bounds [startUtcIso, endUtcIso).
 * @param {object} [options]
 * @param {'all'|'today'|'7d'|'custom'|string} [options.dateRange='all']
 * @param {string} [options.date]
 * @param {Date} [options.now]
 * @returns {{ startUtcIso: string, endUtcIso: string } | null}
 */
export function getWibDateRangeBounds({ dateRange = 'all', date = '', now = new Date() } = {}) {
  if (dateRange === 'today') {
    const todayStr = getWibTodayString(now);
    const startMs = parseWibDayStartMs(todayStr);
    return {
      startUtcIso: new Date(startMs).toISOString(),
      endUtcIso: new Date(startMs + DAY_MS).toISOString()
    };
  }

  if (dateRange === '7d') {
    const todayStr = getWibTodayString(now);
    const todayStartMs = parseWibDayStartMs(todayStr);
    return {
      startUtcIso: new Date(todayStartMs - 6 * DAY_MS).toISOString(),
      endUtcIso: new Date(todayStartMs + DAY_MS).toISOString()
    };
  }

  if (dateRange === 'custom') {
    const dayStartMs = parseWibDayStartMs(date);
    if (dayStartMs === null) return null;
    return {
      startUtcIso: new Date(dayStartMs).toISOString(),
      endUtcIso: new Date(dayStartMs + DAY_MS).toISOString()
    };
  }

  return null;
}

/**
 * Format UTC ISO timestamp string to local WIB "YYYY-MM-DD HH:mm:ss".
 * @param {string} isoString
 * @returns {string}
 */
export function formatWibDateTime(isoString) {
  if (!isoString) return '-';
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return '-';

  const shifted = new Date(parsed.getTime() + WIB_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  const hours = String(shifted.getUTCHours()).padStart(2, '0');
  const minutes = String(shifted.getUTCMinutes()).padStart(2, '0');
  const seconds = String(shifted.getUTCSeconds()).padStart(2, '0');

  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}
