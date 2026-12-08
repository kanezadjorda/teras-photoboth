import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { db } from '../server/db.js';
import { app } from '../server/index.js';

describe('Admin Panel, Security, History & Reports (PRD F-13, F-14, F-15)', () => {
  let server = null;
  let baseUrl = '';
  const testSessionId = `admin_test_${Date.now()}`;

  beforeAll(async () => {
    await new Promise((resolvePromise) => {
      server = app.listen(0, () => {
        const port = server.address().port;
        baseUrl = `http://localhost:${port}`;
        resolvePromise();
      });
    });

    // Ensure default pin is 1234
    db.prepare(`
      INSERT INTO settings (key, value)
      VALUES ('admin_pin', '1234')
      ON CONFLICT(key) DO UPDATE SET value = '1234'
    `).run();
  });

  afterAll(async () => {
    if (server) {
      await new Promise((res) => server.close(res));
    }
    // Cleanup test records
    db.prepare('DELETE FROM photos WHERE session_id = ?').run(testSessionId);
    db.prepare('DELETE FROM payments WHERE session_id = ?').run(testSessionId);
    db.prepare('DELETE FROM sessions WHERE id = ?').run(testSessionId);

    // Reset default pin to 1234
    db.prepare(`
      INSERT INTO settings (key, value)
      VALUES ('admin_pin', '1234')
      ON CONFLICT(key) DO UPDATE SET value = '1234'
    `).run();
  });

  describe('PIN Security & Verification (PRD F-14)', () => {
    it('rejects empty or missing PIN with 400', async () => {
      const res = await fetch(`${baseUrl}/api/settings/verify-pin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await res.json();
      expect(res.status).toBe(400);
      expect(data.success).toBe(false);
    });

    it('rejects incorrect PIN with 401', async () => {
      const res = await fetch(`${baseUrl}/api/settings/verify-pin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '0000' })
      });
      const data = await res.json();
      expect(res.status).toBe(401);
      expect(data.success).toBe(false);
    });

    it('accepts correct default PIN (1234) with 200', async () => {
      const res = await fetch(`${baseUrl}/api/settings/verify-pin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '1234' })
      });
      const data = await res.json();
      expect(res.status).toBe(200);
      expect(data.success).toBe(true);
    });

    it('allows changing PIN and enforces the new PIN', async () => {
      // 1. Update PIN to 9876
      const updateRes = await fetch(`${baseUrl}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ admin_pin: '9876' })
      });
      expect(updateRes.status).toBe(200);

      // 2. Old PIN is now rejected
      const oldRes = await fetch(`${baseUrl}/api/settings/verify-pin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '1234' })
      });
      expect(oldRes.status).toBe(401);

      // 3. New PIN is accepted
      const newRes = await fetch(`${baseUrl}/api/settings/verify-pin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '9876' })
      });
      expect(newRes.status).toBe(200);

      // Restore to 1234
      await fetch(`${baseUrl}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ admin_pin: '1234' })
      });
    });

    it('allows updating and retrieving countdown_seconds setting', async () => {
      const updateRes = await fetch(`${baseUrl}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ countdown_seconds: 5 })
      });
      expect(updateRes.status).toBe(200);

      const getRes = await fetch(`${baseUrl}/api/settings`);
      const body = await getRes.json();
      expect(body.success).toBe(true);
      expect(body.data.countdown_seconds).toBe('5');
    });
  });

  describe('Transaction History & Reprint (PRD F-13)', () => {
    it('retrieves transaction history list with session formatting', async () => {
      // Insert test session
      const nowIso = new Date().toISOString();
      db.prepare(`
        INSERT INTO sessions (id, template_id, status, dibuat_pada)
        VALUES (?, NULL, 'done', ?)
      `).run(testSessionId, nowIso);

      db.prepare(`
        INSERT INTO payments (id, session_id, order_id, nominal, status, dibayar_pada)
        VALUES (?, ?, ?, 25000, 'paid', ?)
      `).run(`pay_${testSessionId}`, testSessionId, `order_${testSessionId}`, nowIso);

      const res = await fetch(`${baseUrl}/api/sessions/history`);
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.success).toBe(true);
      expect(Array.isArray(body.data)).toBe(true);

      const found = body.data.find((s) => s.id === testSessionId);
      expect(found).toBeDefined();
      expect(found.session_status).toBe('done');
      expect(found.nominal).toBe(25000);
      expect(found.formatted_session_no).toMatch(/^\d{4}$/);
    });

    it('handles reprint requests properly', async () => {
      // 1. Before photo is saved -> returns 400
      const resBefore = await fetch(`${baseUrl}/api/sessions/${testSessionId}/reprint`, {
        method: 'POST'
      });
      const dataBefore = await resBefore.json();
      expect(resBefore.status).toBe(400);
      expect(dataBefore.success).toBe(false);

      // 2. Insert composite photo record (urutan = 0)
      const fakeComposite = '20261015-120000-0042.jpg';
      db.prepare(`
        INSERT INTO photos (id, session_id, path_file, urutan)
        VALUES (?, ?, ?, 0)
      `).run(`photo_${testSessionId}`, testSessionId, fakeComposite);

      // 3. Request reprint -> returns 200 with composite URL
      const resAfter = await fetch(`${baseUrl}/api/sessions/${testSessionId}/reprint`, {
        method: 'POST'
      });
      const dataAfter = await resAfter.json();
      expect(resAfter.status).toBe(200);
      expect(dataAfter.success).toBe(true);
      expect(dataAfter.data.compositeFile).toBe(fakeComposite);
      expect(dataAfter.data.compositeUrl).toBe(`/photos/${fakeComposite}`);
      expect(dataAfter.data.sessionNo).toBeDefined();

      // 4. Reprint for non-existent session -> returns 404
      const resNotFound = await fetch(`${baseUrl}/api/sessions/non_existent_id/reprint`, {
        method: 'POST'
      });
      expect(resNotFound.status).toBe(404);
    });

    it('guarantees exactly 1 row per session without duplicates even with multiple photos and add-on payments', async () => {
      const dupTestSessionId = `dup_test_${Date.now()}`;
      const nowIso = new Date().toISOString();

      try {
        // Sesi
        db.prepare(`
          INSERT INTO sessions (id, template_id, status, dibuat_pada)
          VALUES (?, NULL, 'done', ?)
        `).run(dupTestSessionId, nowIso);

        // Pembayaran 1: Sesi (Rp 30.000)
        db.prepare(`
          INSERT INTO payments (id, session_id, order_id, nominal, status, tipe, dibayar_pada)
          VALUES (?, ?, ?, 30000, 'paid', 'session', ?)
        `).run(`pay1_${dupTestSessionId}`, dupTestSessionId, `order1_${dupTestSessionId}`, nowIso);

        // Pembayaran 2: Add-on (Rp 15.000)
        db.prepare(`
          INSERT INTO payments (id, session_id, order_id, nominal, status, tipe, dibayar_pada)
          VALUES (?, ?, ?, 15000, 'paid', 'addon', ?)
        `).run(`pay2_${dupTestSessionId}`, dupTestSessionId, `order2_${dupTestSessionId}`, nowIso);

        // Foto 1: composite (urutan = 0)
        db.prepare(`
          INSERT INTO photos (id, session_id, path_file, urutan, tipe)
          VALUES (?, ?, 'comp.jpg', 0, 'composite')
        `).run(`ph1_${dupTestSessionId}`, dupTestSessionId);

        // Foto 2: composite_original (urutan = 0)
        db.prepare(`
          INSERT INTO photos (id, session_id, path_file, urutan, tipe)
          VALUES (?, ?, 'comp_orig.jpg', 0, 'composite_original')
        `).run(`ph2_${dupTestSessionId}`, dupTestSessionId);

        const res = await fetch(`${baseUrl}/api/sessions/history`);
        const body = await res.json();
        expect(res.status).toBe(200);

        const matches = body.data.filter((s) => s.id === dupTestSessionId);
        expect(matches.length).toBe(1);
        expect(matches[0].nominal).toBe(45000);
        expect(matches[0].addon_count).toBe(1);
        expect(matches[0].addon_nominal).toBe(15000);
        expect(matches[0].composite_file).toBe('comp.jpg');
      } finally {
        db.prepare('DELETE FROM photos WHERE session_id = ?').run(dupTestSessionId);
        db.prepare('DELETE FROM payments WHERE session_id = ?').run(dupTestSessionId);
        db.prepare('DELETE FROM sessions WHERE id = ?').run(dupTestSessionId);
      }
    });

    it('supports server-side pagination, search, payment_status, WIB date filter, and keeps CSV export unfiltered by table filters', async () => {
      const evtId = `evt_page_${Date.now()}`;
      const tplId = `tpl_page_${Date.now()}`;
      const basePrefix = `page_test_${Date.now()}`;
      const sessionIds = [
        `${basePrefix}_1`,
        `${basePrefix}_2`,
        `${basePrefix}_3`,
        `${basePrefix}_4`
      ];

      try {
        db.prepare(`
          INSERT INTO events (id, nama, folder_path, aktif, mode_paket, gunakan_addon, dibuat_pada)
          VALUES (?, 'Event Paginasi Test', './data/photos/test-page', 0, 1, 0, ?)
        `).run(evtId, '2026-11-27T10:00:00.000Z');

        db.prepare(`
          INSERT INTO templates (id, nama, file_png, jumlah_slot, aktif, slots_json)
          VALUES (?, 'Template Retro Gold', 'strip-3.png', 3, 1, '[]')
        `).run(tplId);

        // Session 1: lunas on 2026-11-27 WIB (10:00 UTC = 17:00 WIB)
        db.prepare(`
          INSERT INTO sessions (id, template_id, event_id, status, dibuat_pada)
          VALUES (?, ?, ?, 'done', '2026-11-27T10:00:00.000Z')
        `).run(sessionIds[0], tplId, evtId);
        db.prepare(`
          INSERT INTO payments (id, session_id, order_id, nominal, status, tipe, dibayar_pada)
          VALUES (?, ?, ?, 25000, 'paid', 'session', '2026-11-27T10:01:00.000Z')
        `).run(`pay1_${basePrefix}`, sessionIds[0], `ord1_${basePrefix}`);

        // Session 2: gagal on 2026-11-27 WIB
        db.prepare(`
          INSERT INTO sessions (id, template_id, event_id, status, dibuat_pada)
          VALUES (?, NULL, ?, 'cancelled', '2026-11-27T11:00:00.000Z')
        `).run(sessionIds[1], evtId);
        db.prepare(`
          INSERT INTO payments (id, session_id, order_id, nominal, status, tipe, dibayar_pada)
          VALUES (?, ?, ?, 25000, 'batal', 'session', NULL)
        `).run(`pay2_${basePrefix}`, sessionIds[1], `ord2_${basePrefix}`);

        // Session 3: paket_event (no payment row) on 2026-11-28 WIB (2026-11-27T17:30:00Z === 2026-11-28 00:30 WIB)
        db.prepare(`
          INSERT INTO sessions (id, template_id, event_id, status, dibuat_pada)
          VALUES (?, ?, ?, 'done', '2026-11-27T17:30:00.000Z')
        `).run(sessionIds[2], tplId, evtId);

        // Session 4: lunas with 2 payments AND 2 matching photo records (must not multiply nominal)
        db.prepare(`
          INSERT INTO sessions (id, template_id, event_id, status, dibuat_pada)
          VALUES (?, ?, ?, 'done', '2026-11-28T05:00:00.000Z')
        `).run(sessionIds[3], tplId, evtId);
        db.prepare(`
          INSERT INTO payments (id, session_id, order_id, nominal, status, tipe, dibayar_pada)
          VALUES (?, ?, ?, 30000, 'paid', 'session', '2026-11-28T05:01:00.000Z')
        `).run(`pay4a_${basePrefix}`, sessionIds[3], `ord4a_${basePrefix}`);
        db.prepare(`
          INSERT INTO payments (id, session_id, order_id, nominal, status, tipe, dibayar_pada)
          VALUES (?, ?, ?, 15000, 'lunas', 'addon', '2026-11-28T05:02:00.000Z')
        `).run(`pay4b_${basePrefix}`, sessionIds[3], `ord4b_${basePrefix}`);
        db.prepare(`
          INSERT INTO photos (id, session_id, path_file, urutan, tipe)
          VALUES (?, ?, 'comp_4.jpg', 0, 'composite')
        `).run(`ph4a_${basePrefix}`, sessionIds[3]);
        db.prepare(`
          INSERT INTO photos (id, session_id, path_file, urutan, tipe)
          VALUES (?, ?, 'legacy_4.jpg', 0, 'photo')
        `).run(`ph4b_${basePrefix}`, sessionIds[3]);

        // 1. Pagination page 1 & page 2 (limit=2)
        const p1Res = await fetch(`${baseUrl}/api/sessions/history?event_id=${evtId}&page=1&limit=2`);
        const p1Body = await p1Res.json();
        expect(p1Res.status).toBe(200);
        expect(p1Body.meta).toEqual({
          page: 1,
          limit: 2,
          total: 4,
          total_pages: 2,
          has_prev: false,
          has_next: true,
          start_item: 1,
          end_item: 2
        });
        expect(p1Body.data.map((r) => r.id)).toEqual([sessionIds[3], sessionIds[2]]);
        // Ensure 2 matching photos + 2 payments still yields exact 45000 (no Cartesian multiplication)
        expect(p1Body.data[0].nominal).toBe(45000);
        expect(p1Body.data[0].composite_file).toBe('comp_4.jpg');

        const p2Res = await fetch(`${baseUrl}/api/sessions/history?event_id=${evtId}&page=2&limit=2`);
        const p2Body = await p2Res.json();
        expect(p2Body.meta).toEqual({
          page: 2,
          limit: 2,
          total: 4,
          total_pages: 2,
          has_prev: true,
          has_next: false,
          start_item: 3,
          end_item: 4
        });
        expect(p2Body.data.map((r) => r.id)).toEqual([sessionIds[1], sessionIds[0]]);

        // 2. Filter payment_status
        const lunasRes = await fetch(`${baseUrl}/api/sessions/history?event_id=${evtId}&payment_status=lunas`);
        const lunasBody = await lunasRes.json();
        expect(lunasBody.data.map((r) => r.id)).toEqual([sessionIds[3], sessionIds[0]]);

        const paketRes = await fetch(`${baseUrl}/api/sessions/history?event_id=${evtId}&payment_status=paket_event`);
        const paketBody = await paketRes.json();
        expect(paketBody.data.map((r) => r.id)).toEqual([sessionIds[2]]);

        const gagalRes = await fetch(`${baseUrl}/api/sessions/history?event_id=${evtId}&payment_status=gagal`);
        const gagalBody = await gagalRes.json();
        expect(gagalBody.data.map((r) => r.id)).toEqual([sessionIds[1]]);

        // 3. Search by formatted session number (#XXXX) and template name
        const targetNo = p2Body.data[1].formatted_session_no;
        const searchNoRes = await fetch(`${baseUrl}/api/sessions/history?event_id=${evtId}&search=${encodeURIComponent('#' + targetNo)}`);
        const searchNoBody = await searchNoRes.json();
        expect(searchNoBody.data.map((r) => r.id)).toEqual([sessionIds[0]]);

        const searchTplRes = await fetch(`${baseUrl}/api/sessions/history?event_id=${evtId}&search=${encodeURIComponent('Retro Gold')}`);
        const searchTplBody = await searchTplRes.json();
        expect(searchTplBody.meta.total).toBe(3);

        // 4. WIB date boundary check: 2026-11-27T17:30:00Z belongs to 2026-11-28 WIB, NOT 2026-11-27 WIB
        const nov27Res = await fetch(`${baseUrl}/api/sessions/history?event_id=${evtId}&date_range=custom&date=2026-11-27`);
        const nov27Body = await nov27Res.json();
        expect(nov27Body.data.map((r) => r.id)).toEqual([sessionIds[1], sessionIds[0]]);

        const nov28Res = await fetch(`${baseUrl}/api/sessions/history?event_id=${evtId}&date_range=custom&date=2026-11-28`);
        const nov28Body = await nov28Res.json();
        expect(nov28Body.data.map((r) => r.id)).toEqual([sessionIds[3], sessionIds[2]]);

        // 5. CSV export ignores pagination/table filters and exports all event transactions
        const csvRes = await fetch(`${baseUrl}/api/reports/export-csv?event_id=${evtId}&payment_status=lunas`);
        const csvText = await csvRes.text();
        for (const sid of sessionIds) {
          expect(csvText).toContain(sid);
        }
      } finally {
        for (const sid of sessionIds) {
          db.prepare('DELETE FROM photos WHERE session_id = ?').run(sid);
          db.prepare('DELETE FROM payments WHERE session_id = ?').run(sid);
          db.prepare('DELETE FROM sessions WHERE id = ?').run(sid);
        }
        db.prepare('DELETE FROM templates WHERE id = ?').run(tplId);
        db.prepare('DELETE FROM events WHERE id = ?').run(evtId);
      }
    });
  });

  describe('Daily Reports & CSV Export (PRD F-15)', () => {
    it('computes daily and all-time revenue metrics', async () => {
      const res = await fetch(`${baseUrl}/api/reports/daily`);
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.success).toBe(true);
      expect(body.data).toHaveProperty('today');
      expect(body.data).toHaveProperty('all_time');
      expect(body.data.today).toHaveProperty('total_sessions');
      expect(body.data.today).toHaveProperty('paid_sessions');
      expect(body.data.today).toHaveProperty('revenue');
      expect(typeof body.data.today.revenue).toBe('number');
      expect(Array.isArray(body.data.popular_templates)).toBe(true);
    });

    it('exports CSV file with UTF-8 BOM and correct headers', async () => {
      const res = await fetch(`${baseUrl}/api/reports/export-csv`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/csv');
      expect(res.headers.get('content-disposition')).toMatch(/attachment; filename="laporan-photobooth-\d+\.csv"/);

      const buf = Buffer.from(await res.arrayBuffer());
      // Verifikasi UTF-8 BOM (0xEF, 0xBB, 0xBF)
      expect(buf[0]).toBe(0xef);
      expect(buf[1]).toBe(0xbb);
      expect(buf[2]).toBe(0xbf);

      // Verifikasi baris header
      const text = buf.subarray(3).toString('utf-8');
      const lines = text.split('\r\n');
      expect(lines[0]).toBe('No Sesi,ID Sesi,Event,Waktu Dibuat,Template Terpilih,Nominal (IDR),Status Sesi,Status Pembayaran');

      // Pastikan ada baris data transaksi
      expect(lines.length).toBeGreaterThan(1);
    });
  });

  describe('Event & Operational Session Management (PRD F-17, F-18)', () => {
    const testEventId = `evt_test_${Date.now()}`;
    const testEventName = 'Wedding Test Automation';
    const testEventFolder = './data/photos/test-automation';

    afterAll(() => {
      db.prepare('DELETE FROM payments WHERE session_id IN (SELECT id FROM sessions WHERE event_id = ?)').run(testEventId);
      db.prepare('DELETE FROM photos WHERE session_id IN (SELECT id FROM sessions WHERE event_id = ?)').run(testEventId);
      db.prepare('DELETE FROM sessions WHERE event_id = ?').run(testEventId);
      db.prepare('DELETE FROM events WHERE id = ?').run(testEventId);
      // Restore default event as active with standard options
      db.prepare("UPDATE events SET aktif = 1, mode_paket = 0, gunakan_addon = 1 WHERE id = 'evt_default'").run();
      db.prepare("UPDATE events SET aktif = 0 WHERE id != 'evt_default'").run();
      db.prepare(`
        INSERT INTO settings (key, value) VALUES ('enable_addons', '1')
        ON CONFLICT(key) DO UPDATE SET value = '1'
      `).run();
    });

    it('lists existing events including default regular event', async () => {
      const res = await fetch(`${baseUrl}/api/events`);
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.success).toBe(true);
      expect(Array.isArray(body.data)).toBe(true);
      const defaultEvt = body.data.find((e) => e.id === 'evt_default');
      expect(defaultEvt).toBeDefined();
      expect(defaultEvt.nama).toBe('Event Reguler');
    });

    it('creates a new operational event with target folder and activates it', async () => {
      const res = await fetch(`${baseUrl}/api/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: testEventId,
          nama: testEventName,
          folder_path: testEventFolder,
          set_active: true
        })
      });
      const body = await res.json();

      expect(res.status).toBe(201);
      expect(body.success).toBe(true);
      expect(body.data.id).toBe(testEventId);
      expect(body.data.aktif).toBe(1);
      expect(body.data.mode_paket).toBe(1);
      expect(body.data.gunakan_addon).toBe(0);

      // Verify active event endpoint returns the new event
      const activeRes = await fetch(`${baseUrl}/api/events/active`);
      const activeBody = await activeRes.json();
      expect(activeRes.status).toBe(200);
      expect(activeBody.data.id).toBe(testEventId);
      expect(activeBody.data.nama).toBe(testEventName);
      expect(activeBody.data.mode_paket).toBe(1);
      expect(activeBody.data.gunakan_addon).toBe(0);
    });

    it('switches active event using activate endpoint', async () => {
      const res = await fetch(`${baseUrl}/api/events/evt_default/activate`, {
        method: 'PATCH'
      });
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.success).toBe(true);
      expect(body.data.id).toBe('evt_default');
      expect(body.data.aktif).toBe(1);

      const activeRes = await fetch(`${baseUrl}/api/events/active`);
      const activeBody = await activeRes.json();
      expect(activeBody.data.id).toBe('evt_default');
    });

    it('filters transaction history and daily reports by event_id', async () => {
      // Create session linked to testEventId
      const eventSessionId = `sess_event_${Date.now()}`;
      const nowIso = '2020-01-01T10:00:00.000Z'; // Past timestamp to avoid race with currentSession
      db.prepare(`
        INSERT INTO sessions (id, event_id, status, dibuat_pada)
        VALUES (?, ?, 'done', ?)
      `).run(eventSessionId, testEventId, nowIso);

      db.prepare(`
        INSERT INTO payments (id, session_id, order_id, nominal, status, dibayar_pada)
        VALUES (?, ?, ?, 50000, 'paid', ?)
      `).run(`pay_${eventSessionId}`, eventSessionId, `ord_${eventSessionId}`, nowIso);

      // 1. History filtered by event_id
      const historyRes = await fetch(`${baseUrl}/api/sessions/history?event_id=${testEventId}`);
      const historyBody = await historyRes.json();
      expect(historyRes.status).toBe(200);
      expect(historyBody.data.every((s) => s.id === eventSessionId)).toBe(true);
      expect(historyBody.data[0].event_nama).toBe(testEventName);

      // 2. Daily report filtered by event_id
      const reportRes = await fetch(`${baseUrl}/api/reports/daily?event_id=${testEventId}`);
      const reportBody = await reportRes.json();
      expect(reportRes.status).toBe(200);
      expect(reportBody.data.filter_event.id).toBe(testEventId);
      expect(reportBody.data.all_time.total_sessions).toBe(1);
      expect(reportBody.data.all_time.revenue).toBe(50000);

      // 3. Export CSV filtered by event_id
      const csvRes = await fetch(`${baseUrl}/api/reports/export-csv?event_id=${testEventId}`);
      expect(csvRes.status).toBe(200);
      const csvText = (await csvRes.text());
      expect(csvText).toContain(testEventName);
      expect(csvText).toContain(eventSessionId);

      // Cleanup event session
      db.prepare('DELETE FROM payments WHERE session_id = ?').run(eventSessionId);
      db.prepare('DELETE FROM sessions WHERE id = ?').run(eventSessionId);
    });

    it('deactivates an active event using deactivate endpoint', async () => {
      // First ensure testEventId is activated
      await fetch(`${baseUrl}/api/events/${testEventId}/activate`, { method: 'PATCH' });

      // Call deactivate endpoint
      const res = await fetch(`${baseUrl}/api/events/${testEventId}/deactivate`, {
        method: 'PATCH'
      });
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.success).toBe(true);
      expect(body.data.id).toBe(testEventId);
      expect(body.data.aktif).toBe(0);

      // Verify active event endpoint returns null
      const activeRes = await fetch(`${baseUrl}/api/events/active`);
      const activeBody = await activeRes.json();
      expect(activeRes.status).toBe(200);
      expect(activeBody.data).toBeNull();
    });

    it('creates sessions in choosing_template status for package events, honors addon checkboxes, and records paket_event in history/CSV', async () => {
      const createdSessions = [];
      try {
        // 1. Activate testEventId (mode_paket = 1, gunakan_addon = 0)
        await fetch(`${baseUrl}/api/events/${testEventId}/activate`, { method: 'PATCH' });
        await fetch(`${baseUrl}/api/events/${testEventId}/options`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode_paket: 1, gunakan_addon: 0 })
        });

        const sessPkgRes = await fetch(`${baseUrl}/api/sessions`, { method: 'POST' });
        const sessPkgBody = await sessPkgRes.json();
        expect(sessPkgRes.status).toBe(201);
        expect(sessPkgBody.data.status).toBe('choosing_template');
        expect(sessPkgBody.data.mode_paket).toBe(1);
        expect(sessPkgBody.data.gunakan_addon).toBe(0);
        createdSessions.push(sessPkgBody.data.id);

        // 2. Enable add-on checkbox on testEventId -> gunakan_addon becomes 1
        const optRes = await fetch(`${baseUrl}/api/events/${testEventId}/options`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ gunakan_addon: 1 })
        });
        const optBody = await optRes.json();
        expect(optRes.status).toBe(200);
        expect(optBody.data.gunakan_addon).toBe(1);

        const sessPkgAddonRes = await fetch(`${baseUrl}/api/sessions`, { method: 'POST' });
        const sessPkgAddonBody = await sessPkgAddonRes.json();
        expect(sessPkgAddonRes.status).toBe(201);
        expect(sessPkgAddonBody.data.status).toBe('choosing_template');
        expect(sessPkgAddonBody.data.gunakan_addon).toBe(1);
        createdSessions.push(sessPkgAddonBody.data.id);

        // 3. History & CSV record payment_status as 'paket_event' when no QRIS payment exists
        const histRes = await fetch(`${baseUrl}/api/sessions/history?event_id=${testEventId}`);
        const histBody = await histRes.json();
        const foundPkg = histBody.data.find((s) => s.id === sessPkgBody.data.id);
        expect(foundPkg).toBeDefined();
        expect(foundPkg.payment_status).toBe('paket_event');
        expect(foundPkg.nominal).toBe(0);

        const csvRes = await fetch(`${baseUrl}/api/reports/export-csv?event_id=${testEventId}`);
        const csvText = await csvRes.text();
        expect(csvText).toContain('paket_event');

        // 4. Standby mode (no active event) honors settings.enable_addons checkbox and uses waiting_payment
        await fetch(`${baseUrl}/api/events/${testEventId}/deactivate`, { method: 'PATCH' });
        await fetch(`${baseUrl}/api/settings`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enable_addons: '0' })
        });

        const sessStandbyNoAddonRes = await fetch(`${baseUrl}/api/sessions`, { method: 'POST' });
        const sessStandbyNoAddonBody = await sessStandbyNoAddonRes.json();
        expect(sessStandbyNoAddonRes.status).toBe(201);
        expect(sessStandbyNoAddonBody.data.status).toBe('waiting_payment');
        expect(sessStandbyNoAddonBody.data.mode_paket).toBe(0);
        expect(sessStandbyNoAddonBody.data.gunakan_addon).toBe(0);
        createdSessions.push(sessStandbyNoAddonBody.data.id);

        await fetch(`${baseUrl}/api/settings`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enable_addons: '1' })
        });

        const sessStandbyWithAddonRes = await fetch(`${baseUrl}/api/sessions`, { method: 'POST' });
        const sessStandbyWithAddonBody = await sessStandbyWithAddonRes.json();
        expect(sessStandbyWithAddonRes.status).toBe(201);
        expect(sessStandbyWithAddonBody.data.status).toBe('waiting_payment');
        expect(sessStandbyWithAddonBody.data.gunakan_addon).toBe(1);
        createdSessions.push(sessStandbyWithAddonBody.data.id);
      } finally {
        for (const sId of createdSessions) {
          db.prepare('DELETE FROM sessions WHERE id = ?').run(sId);
        }
        await fetch(`${baseUrl}/api/events/evt_default/activate`, { method: 'PATCH' });
      }
    });
  });

  describe('Camera Mirroring Default Setting (PRD F-33)', () => {
    afterAll(() => {
      db.prepare(`
        INSERT INTO settings (key, value) VALUES ('camera_mirror', '1')
        ON CONFLICT(key) DO UPDATE SET value = '1'
      `).run();
    });

    it('defaults camera_mirror to "1" and persists updates via PUT /api/settings', async () => {
      const getInitial = await fetch(`${baseUrl}/api/settings`);
      const initialBody = await getInitial.json();
      expect(getInitial.status).toBe(200);
      expect(initialBody.data.camera_mirror).toBe('1');

      const disableRes = await fetch(`${baseUrl}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ camera_mirror: '0' })
      });
      expect(disableRes.status).toBe(200);

      const getAfterDisable = await fetch(`${baseUrl}/api/settings`);
      const afterDisableBody = await getAfterDisable.json();
      expect(afterDisableBody.data.camera_mirror).toBe('0');

      const enableRes = await fetch(`${baseUrl}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ camera_mirror: '1' })
      });
      expect(enableRes.status).toBe(200);

      const getAfterEnable = await fetch(`${baseUrl}/api/settings`);
      const afterEnableBody = await getAfterEnable.json();
      expect(afterEnableBody.data.camera_mirror).toBe('1');
    });
  });
});

