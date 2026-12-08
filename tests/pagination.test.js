import { describe, it, expect } from 'vitest';
import {
  normalizePagination,
  buildPaginationMeta,
  getVisiblePages,
  getWibTodayString,
  getWibDateRangeBounds,
  formatWibDateTime
} from '../src/shared/pagination.js';
import { REPORT_PAGINATION } from '../src/shared/constants.js';

describe('Pagination & WIB Date Helpers', () => {
  describe('normalizePagination', () => {
    it('uses defaults for missing or invalid values', () => {
      expect(normalizePagination()).toEqual({
        page: 1,
        limit: REPORT_PAGINATION.DEFAULT_LIMIT,
        offset: 0
      });

      expect(normalizePagination({ page: '-3', limit: 'abc' })).toEqual({
        page: 1,
        limit: REPORT_PAGINATION.DEFAULT_LIMIT,
        offset: 0
      });
    });

    it('clamps limit to MAX_LIMIT and calculates offset accurately', () => {
      expect(normalizePagination({ page: 3, limit: 25 })).toEqual({
        page: 3,
        limit: 25,
        offset: 50
      });

      expect(normalizePagination({ page: 2, limit: 999 })).toEqual({
        page: 2,
        limit: REPORT_PAGINATION.MAX_LIMIT,
        offset: REPORT_PAGINATION.MAX_LIMIT
      });
    });
  });

  describe('buildPaginationMeta', () => {
    it('handles empty result sets', () => {
      expect(buildPaginationMeta({ page: 1, limit: 15, total: 0 })).toEqual({
        page: 1,
        limit: 15,
        total: 0,
        total_pages: 0,
        has_prev: false,
        has_next: false,
        start_item: 0,
        end_item: 0
      });
    });

    it('computes single-page and multi-page boundaries', () => {
      expect(buildPaginationMeta({ page: 1, limit: 15, total: 10 })).toEqual({
        page: 1,
        limit: 15,
        total: 10,
        total_pages: 1,
        has_prev: false,
        has_next: false,
        start_item: 1,
        end_item: 10
      });

      expect(buildPaginationMeta({ page: 2, limit: 15, total: 42 })).toEqual({
        page: 2,
        limit: 15,
        total: 42,
        total_pages: 3,
        has_prev: true,
        has_next: true,
        start_item: 16,
        end_item: 30
      });

      expect(buildPaginationMeta({ page: 3, limit: 15, total: 42 })).toEqual({
        page: 3,
        limit: 15,
        total: 42,
        total_pages: 3,
        has_prev: true,
        has_next: false,
        start_item: 31,
        end_item: 42
      });
    });

    it('returns 0 start/end items when page exceeds total_pages', () => {
      expect(buildPaginationMeta({ page: 5, limit: 15, total: 20 })).toEqual({
        page: 5,
        limit: 15,
        total: 20,
        total_pages: 2,
        has_prev: true,
        has_next: false,
        start_item: 0,
        end_item: 0
      });
    });
  });

  describe('getVisiblePages', () => {
    it('returns empty array for 0 pages and full range for <= 7 pages', () => {
      expect(getVisiblePages(1, 0)).toEqual([]);
      expect(getVisiblePages(2, 5)).toEqual([1, 2, 3, 4, 5]);
      expect(getVisiblePages(4, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    });

    it('uses ellipsis cleanly for start, middle, and end windows', () => {
      expect(getVisiblePages(1, 12)).toEqual([1, 2, 3, 4, '...', 12]);
      expect(getVisiblePages(3, 12)).toEqual([1, 2, 3, 4, '...', 12]);
      expect(getVisiblePages(6, 12)).toEqual([1, '...', 5, 6, 7, '...', 12]);
      expect(getVisiblePages(10, 12)).toEqual([1, '...', 9, 10, 11, 12]);
      expect(getVisiblePages(12, 12)).toEqual([1, '...', 9, 10, 11, 12]);
    });
  });

  describe('WIB Date Helpers', () => {
    it('computes WIB calendar day even across UTC midnight boundary', () => {
      // 2026-11-27 17:30:00 UTC === 2026-11-28 00:30:00 WIB
      const utcCrossMidnight = new Date('2026-11-27T17:30:00.000Z');
      expect(getWibTodayString(utcCrossMidnight)).toBe('2026-11-28');
      expect(formatWibDateTime('2026-11-27T17:30:00.000Z')).toBe('2026-11-28 00:30:00');
    });

    it('returns "-" for empty or invalid timestamps in formatWibDateTime', () => {
      expect(formatWibDateTime('')).toBe('-');
      expect(formatWibDateTime(null)).toBe('-');
      expect(formatWibDateTime('invalid-date')).toBe('-');
    });

    it('builds exact UTC ISO bounds for today, 7d, and custom WIB dates', () => {
      const refNow = new Date('2026-11-27T17:30:00.000Z'); // 2026-11-28 00:30 WIB

      expect(getWibDateRangeBounds({ dateRange: 'today', now: refNow })).toEqual({
        startUtcIso: '2026-11-27T17:00:00.000Z',
        endUtcIso: '2026-11-28T17:00:00.000Z'
      });

      expect(getWibDateRangeBounds({ dateRange: '7d', now: refNow })).toEqual({
        startUtcIso: '2026-11-21T17:00:00.000Z',
        endUtcIso: '2026-11-28T17:00:00.000Z'
      });

      expect(getWibDateRangeBounds({ dateRange: 'custom', date: '2026-11-28' })).toEqual({
        startUtcIso: '2026-11-27T17:00:00.000Z',
        endUtcIso: '2026-11-28T17:00:00.000Z'
      });
    });

    it('rejects invalid custom dates or all range with null', () => {
      expect(getWibDateRangeBounds({ dateRange: 'all' })).toBeNull();
      expect(getWibDateRangeBounds({ dateRange: 'custom', date: '2026-02-31' })).toBeNull();
      expect(getWibDateRangeBounds({ dateRange: 'custom', date: 'not-a-date' })).toBeNull();
    });
  });
});
