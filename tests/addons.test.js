import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { app } from '../server/index.js';
import { db } from '../server/db.js';
import { stopAddonPollingWorker } from '../server/routes/addons.js';

describe('Add-on Management & Orders (QRIS Extra Print)', () => {
  let server = null;
  let baseUrl = '';
  let savedServerKey;
  const testSessionId = `sess_addon_test_${Date.now()}`;
  let createdAddonId = null;
  let createdOrderId = null;

  beforeAll(async () => {
    savedServerKey = process.env.MIDTRANS_SERVER_KEY;
    delete process.env.MIDTRANS_SERVER_KEY; // Run in Mock QRIS mode for fast, offline unit testing

    await new Promise((resolvePromise) => {
      server = app.listen(0, () => {
        const port = server.address().port;
        baseUrl = `http://localhost:${port}`;
        resolvePromise();
      });
    });

    // Ensure test session exists in sessions table
    const now = new Date().toISOString();
    const existing = db.prepare('SELECT id FROM sessions WHERE id = ?').get(testSessionId);
    if (!existing) {
      db.prepare(`
        INSERT INTO sessions (id, token, status, dibuat_pada)
        VALUES (?, ?, 'done', ?)
      `).run(testSessionId, `tok_${Date.now()}`, now);
    }
  });

  afterAll(async () => {
    if (savedServerKey !== undefined) {
      process.env.MIDTRANS_SERVER_KEY = savedServerKey;
    }
    if (server) {
      await new Promise((res) => server.close(res));
    }
    if (createdOrderId) {
      stopAddonPollingWorker(createdOrderId);
    }
    db.prepare('DELETE FROM session_addons WHERE session_id = ?').run(testSessionId);
    db.prepare('DELETE FROM payments WHERE session_id = ?').run(testSessionId);
    db.prepare('DELETE FROM sessions WHERE id = ?').run(testSessionId);
    if (createdAddonId) {
      db.prepare('DELETE FROM addons WHERE id = ?').run(createdAddonId);
    }
  });

  it('GET /api/addons returns list of available add-ons with seeded default', async () => {
    const res = await fetch(`${baseUrl}/api/addons`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data.length).toBeGreaterThan(0);
    const defaultAddon = body.data.find((a) => a.id === 'addon_extra_print');
    expect(defaultAddon).toBeDefined();
    expect(defaultAddon.harga_satuan).toBeGreaterThan(0);
  });

  it('POST /api/addons creates a new add-on configured by admin', async () => {
    const res = await fetch(`${baseUrl}/api/addons`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nama: 'Cetak Ekstra Kertas 4R Premium',
        tipe: 'extra_print',
        harga_satuan: 20000,
        max_kuota: 10,
        aktif: 1
      })
    });

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.nama).toBe('Cetak Ekstra Kertas 4R Premium');
    expect(body.data.harga_satuan).toBe(20000);
    expect(body.data.max_kuota).toBe(10);
    createdAddonId = body.data.id;
  });

  it('PATCH /api/addons/:id updates add-on price and settings', async () => {
    const res = await fetch(`${baseUrl}/api/addons/${createdAddonId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        harga_satuan: 18000,
        max_kuota: 8
      })
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.harga_satuan).toBe(18000);
    expect(body.data.max_kuota).toBe(8);
  });

  it('POST /api/addons/order calculates total dynamically from customer quantity and creates QRIS charge', async () => {
    const res = await fetch(`${baseUrl}/api/addons/order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: testSessionId,
        addonId: createdAddonId,
        jumlah: 3
      })
    });

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.jumlah).toBe(3);
    // 3 x 18000 = 54000
    expect(body.data.nominal).toBe(54000);
    expect(body.data.status).toBe('menunggu_bayar');
    expect(body.data.qr_string || body.data.qr_url).toBeDefined();

    createdOrderId = body.data.order_id;
  });

  it('POST /api/addons/order/:orderId/confirm-manual marks order as lunas', async () => {
    const res = await fetch(`${baseUrl}/api/addons/order/${createdOrderId}/confirm-manual`, {
      method: 'POST'
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);

    const statusRes = await fetch(`${baseUrl}/api/addons/order/${createdOrderId}/status`);
    expect(statusRes.status).toBe(200);
    const statusBody = await statusRes.json();
    expect(statusBody.data.payment_status).toBe('lunas');
    expect(statusBody.data.order_status).toBe('lunas');
  });

  it('POST /api/addons/order/:orderId/printed marks order status as dicetak', async () => {
    const res = await fetch(`${baseUrl}/api/addons/order/${createdOrderId}/printed`, {
      method: 'POST'
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);

    const statusRes = await fetch(`${baseUrl}/api/addons/order/${createdOrderId}/status`);
    expect(statusRes.status).toBe(200);
    const statusBody = await statusRes.json();
    expect(statusBody.data.order_status).toBe('dicetak');
  });

  it('POST /api/addons/order strictly rejects repeat orders for the same session', async () => {
    const res = await fetch(`${baseUrl}/api/addons/order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: testSessionId,
        addonId: createdAddonId,
        jumlah: 1
      })
    });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error).toContain('sudah menggunakan kesempatan add-on');
  });
});
