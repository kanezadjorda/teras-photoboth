/**
 * Shared paginated & filtered session history query builder.
 */

import {
  buildPaginationMeta,
  getWibDateRangeBounds,
  normalizePagination
} from '../../src/shared/pagination.js';

const EFFECTIVE_PAYMENT_STATUS_SQL = `
  coalesce(
    (
      SELECT coalesce(
        max(case when p.status in ('lunas', 'paid') then 'lunas' end),
        max(p.status)
      )
      FROM payments p
      WHERE p.session_id = s.id
    ),
    case when e.mode_paket = 1 then 'paket_event' else 'unpaid' end
  )
`;

const PAYMENT_STATUS_CONDITIONS = Object.freeze({
  lunas: `(${EFFECTIVE_PAYMENT_STATUS_SQL}) IN ('lunas', 'paid')`,
  paket_event: `(${EFFECTIVE_PAYMENT_STATUS_SQL}) = 'paket_event'`,
  menunggu: `(${EFFECTIVE_PAYMENT_STATUS_SQL}) IN ('menunggu', 'unpaid', 'pending')`,
  gagal: `(${EFFECTIVE_PAYMENT_STATUS_SQL}) IN ('batal', 'gagal', 'failed', 'expired', 'cancelled')`
});

function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, '\\$&');
}

function buildWhereClause(rawFilters = {}) {
  const conditions = [];
  const params = [];

  const eventId = typeof rawFilters.event_id === 'string' ? rawFilters.event_id.trim() : '';
  if (eventId) {
    conditions.push('s.event_id = ?');
    params.push(eventId);
  }

  const bounds = getWibDateRangeBounds({
    dateRange: rawFilters.date_range,
    date: rawFilters.date
  });
  if (bounds) {
    conditions.push('s.dibuat_pada >= ? AND s.dibuat_pada < ?');
    params.push(bounds.startUtcIso, bounds.endUtcIso);
  }

  const paymentStatus =
    typeof rawFilters.payment_status === 'string' ? rawFilters.payment_status.trim().toLowerCase() : '';
  if (paymentStatus && PAYMENT_STATUS_CONDITIONS[paymentStatus]) {
    conditions.push(PAYMENT_STATUS_CONDITIONS[paymentStatus]);
  }

  const search = typeof rawFilters.search === 'string' ? rawFilters.search.trim() : '';
  if (search) {
    const likePattern = `%${escapeLike(search.toLowerCase())}%`;
    const numericCandidate = search.replace(/^#/, '');

    if (/^\d+$/.test(numericCandidate)) {
      const rowIdNum = Number.parseInt(numericCandidate, 10);
      const paddedPattern = `%${escapeLike(numericCandidate)}%`;
      conditions.push(`(
        lower(s.id) LIKE ? ESCAPE '\\'
        OR lower(coalesce(t.nama, '')) LIKE ? ESCAPE '\\'
        OR s.rowid = ?
        OR printf('%04d', s.rowid) LIKE ? ESCAPE '\\'
      )`);
      params.push(likePattern, likePattern, rowIdNum, paddedPattern);
    } else {
      conditions.push(`(
        lower(s.id) LIKE ? ESCAPE '\\'
        OR lower(coalesce(t.nama, '')) LIKE ? ESCAPE '\\'
      )`);
      params.push(likePattern, likePattern);
    }
  }

  return {
    whereSql: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    params
  };
}

/**
 * Query paginated transaction history without Cartesian join multiplication.
 * @param {import('better-sqlite3').Database} db
 * @param {object} [rawFilters]
 * @returns {{ rows: Array<object>, meta: object }}
 */
export function querySessionHistory(db, rawFilters = {}) {
  const { whereSql, params } = buildWhereClause(rawFilters);
  const { page, limit, offset } = normalizePagination({
    page: rawFilters.page,
    limit: rawFilters.limit
  });

  const countRow = db
    .prepare(`
      SELECT count(*) AS total
      FROM sessions s
      LEFT JOIN templates t ON s.template_id = t.id
      LEFT JOIN events e ON s.event_id = e.id
      ${whereSql}
    `)
    .get(...params);

  const total = countRow?.total || 0;
  const meta = buildPaginationMeta({ page, limit, total });

  if (total === 0 || offset >= total) {
    return { rows: [], meta };
  }

  const rows = db
    .prepare(`
      WITH paged_sessions AS (
        SELECT
          s.rowid AS session_no,
          s.id,
          s.token,
          s.template_id,
          s.event_id,
          s.status AS session_status,
          s.dibuat_pada,
          coalesce(e.nama, 'Event Reguler') AS event_nama,
          e.mode_paket,
          t.nama AS template_nama
        FROM sessions s
        LEFT JOIN templates t ON s.template_id = t.id
        LEFT JOIN events e ON s.event_id = e.id
        ${whereSql}
        ORDER BY s.rowid DESC
        LIMIT ? OFFSET ?
      ),
      payment_agg AS (
        SELECT
          p.session_id,
          coalesce(
            nullif(sum(case when p.status in ('lunas', 'paid') then p.nominal else 0 end), 0),
            max(p.nominal),
            0
          ) AS nominal,
          coalesce(
            max(case when p.status in ('lunas', 'paid') then 'lunas' end),
            max(p.status)
          ) AS raw_payment_status,
          sum(case when p.tipe = 'addon' and p.status in ('lunas', 'paid') then 1 else 0 end) AS addon_count,
          coalesce(sum(case when p.tipe = 'addon' and p.status in ('lunas', 'paid') then p.nominal else 0 end), 0) AS addon_nominal
        FROM payments p
        WHERE p.session_id IN (SELECT id FROM paged_sessions)
        GROUP BY p.session_id
      )
      SELECT
        ps.session_no,
        ps.id,
        ps.token,
        ps.template_id,
        ps.event_id,
        ps.event_nama,
        ps.session_status,
        ps.dibuat_pada,
        ps.template_nama,
        coalesce(pa.nominal, 0) AS nominal,
        coalesce(
          pa.raw_payment_status,
          case when ps.mode_paket = 1 then 'paket_event' else 'unpaid' end
        ) AS payment_status,
        coalesce(pa.addon_count, 0) AS addon_count,
        coalesce(pa.addon_nominal, 0) AS addon_nominal,
        (
          SELECT ph.path_file
          FROM photos ph
          WHERE ph.session_id = ps.id
            AND (ph.tipe = 'composite' OR (ph.urutan = 0 AND coalesce(ph.tipe, 'photo') != 'composite_original'))
          ORDER BY CASE WHEN ph.tipe = 'composite' THEN 0 ELSE 1 END
          LIMIT 1
        ) AS composite_file
      FROM paged_sessions ps
      LEFT JOIN payment_agg pa ON pa.session_id = ps.id
      ORDER BY ps.session_no DESC
    `)
    .all(...params, limit, offset);

  return { rows, meta };
}
