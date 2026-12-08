import { Router } from 'express';
import { db } from '../db.js';
import { PAYMENT_STATES, TIMEOUTS } from '../../src/shared/constants.js';
import { broadcastEvent } from '../events.js';
import {
  createQrisCharge,
  checkTransactionStatus,
  cancelTransaction,
  isSandboxMode
} from '../payment/midtrans.js';

const router = Router();

// Store active polling intervals per addon order ID
const activeAddonPollers = new Map();

export function stopAddonPollingWorker(orderId) {
  if (activeAddonPollers.has(orderId)) {
    clearInterval(activeAddonPollers.get(orderId));
    activeAddonPollers.delete(orderId);
  }
}

/**
 * Start Server-Side Polling for Add-on Payment Status
 */
function startAddonPollingWorker(orderId, sessionId, addonOrderId) {
  stopAddonPollingWorker(orderId);

  const startTime = Date.now();

  const intervalId = setInterval(async () => {
    try {
      const order = db.prepare('SELECT * FROM session_addons WHERE id = ?').get(addonOrderId);
      if (!order || order.status !== 'menunggu_bayar') {
        stopAddonPollingWorker(orderId);
        return;
      }

      // Check 3-minute timeout
      const elapsedSeconds = (Date.now() - startTime) / 1000;
      if (elapsedSeconds >= TIMEOUTS.PAYMENT_SECONDS) {
        stopAddonPollingWorker(orderId);

        db.prepare("UPDATE session_addons SET status = 'gagal' WHERE id = ?").run(addonOrderId);
        db.prepare("UPDATE payments SET status = ? WHERE order_id = ? AND status = ?")
          .run(PAYMENT_STATES.GAGAL, orderId, PAYMENT_STATES.MENUNGGU);

        console.log(`[Addon Payment] Pesanan ${orderId} telah kedaluwarsa.`);
        broadcastEvent('addon_payment_expired', { orderId, sessionId, addonOrderId });
        return;
      }

      // Poll Midtrans Gateway Status
      const statusRes = await checkTransactionStatus(orderId);

      if (statusRes.internalStatus === PAYMENT_STATES.LUNAS) {
        stopAddonPollingWorker(orderId);

        const now = new Date().toISOString();
        db.prepare('UPDATE payments SET status = ?, dibayar_pada = ? WHERE order_id = ?')
          .run(PAYMENT_STATES.LUNAS, now, orderId);
        db.prepare("UPDATE session_addons SET status = 'lunas' WHERE id = ?")
          .run(addonOrderId);

        console.log(`[Addon Payment] Addon pesanan ${orderId} terbayar lunas!`);
        broadcastEvent('addon_paid', {
          orderId,
          sessionId,
          addonOrderId,
          jumlah: order.jumlah,
          nominal: order.total_harga
        });
      } else if (
        statusRes.internalStatus === PAYMENT_STATES.GAGAL ||
        statusRes.internalStatus === PAYMENT_STATES.BATAL
      ) {
        stopAddonPollingWorker(orderId);

        db.prepare('UPDATE payments SET status = ? WHERE order_id = ?')
          .run(statusRes.internalStatus, orderId);
        db.prepare('UPDATE session_addons SET status = ? WHERE id = ?')
          .run(statusRes.internalStatus, addonOrderId);

        console.log(`[Addon Payment] Pesanan ${orderId} ${statusRes.status}.`);
        broadcastEvent('addon_payment_failed', { orderId, sessionId, addonOrderId, reason: statusRes.status });
      }
    } catch (err) {
      console.warn(`[Addon Payment] Polling status ${orderId} error:`, err.message);
    }
  }, TIMEOUTS.PAYMENT_POLL_INTERVAL_MS);

  activeAddonPollers.set(orderId, intervalId);
}

/**
 * GET /api/addons/pending
 * Get currently pending add-on order across sessions for admin notification
 */
router.get('/pending', (req, res) => {
  try {
    const pending = db.prepare(`
      SELECT sa.*, p.order_id, p.qris_string, a.nama as addon_nama
      FROM session_addons sa
      JOIN addons a ON sa.addon_id = a.id
      JOIN payments p ON sa.payment_id = p.id
      WHERE sa.status = 'menunggu_bayar'
      ORDER BY sa.dibuat_pada DESC
      LIMIT 1
    `).get();

    res.json({ success: true, data: pending || null });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/addons
 * List all configured add-ons
 */
router.get('/', (req, res) => {
  try {
    const { active_only } = req.query;
    const query = active_only === 'true'
      ? 'SELECT * FROM addons WHERE aktif = 1 ORDER BY urutan ASC, dibuat_pada DESC'
      : 'SELECT * FROM addons ORDER BY urutan ASC, dibuat_pada DESC';
    const addons = db.prepare(query).all();
    res.json({ success: true, data: addons });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/addons
 * Create new add-on
 */
router.post('/', (req, res) => {
  try {
    const { nama, tipe = 'extra_print', harga_satuan, max_kuota = 5, aktif = 1, urutan = 0 } = req.body;

    if (!nama || !String(nama).trim()) {
      return res.status(400).json({ success: false, error: 'Nama add-on wajib diisi' });
    }

    const price = parseInt(harga_satuan, 10);
    if (isNaN(price) || price < 0) {
      return res.status(400).json({ success: false, error: 'Harga satuan harus berupa angka valid (>= 0)' });
    }

    const maxQ = Math.max(1, parseInt(max_kuota, 10) || 5);
    const id = `addon_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO addons (id, nama, tipe, harga_satuan, max_kuota, aktif, urutan, dibuat_pada)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, String(nama).trim(), tipe, price, maxQ, aktif ? 1 : 0, parseInt(urutan, 10) || 0, now);

    const created = db.prepare('SELECT * FROM addons WHERE id = ?').get(id);
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * PATCH /api/addons/:id
 * Update add-on properties
 */
router.patch('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const existing = db.prepare('SELECT * FROM addons WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Add-on tidak ditemukan' });
    }

    const { nama, harga_satuan, max_kuota, aktif, urutan } = req.body;
    const updates = [];
    const params = [];

    if (nama !== undefined) {
      updates.push('nama = ?');
      params.push(String(nama).trim());
    }
    if (harga_satuan !== undefined) {
      const price = parseInt(harga_satuan, 10);
      if (isNaN(price) || price < 0) {
        return res.status(400).json({ success: false, error: 'Harga satuan tidak valid' });
      }
      updates.push('harga_satuan = ?');
      params.push(price);
    }
    if (max_kuota !== undefined) {
      updates.push('max_kuota = ?');
      params.push(Math.max(1, parseInt(max_kuota, 10) || 5));
    }
    if (aktif !== undefined) {
      updates.push('aktif = ?');
      params.push(aktif ? 1 : 0);
    }
    if (urutan !== undefined) {
      updates.push('urutan = ?');
      params.push(parseInt(urutan, 10) || 0);
    }

    if (updates.length > 0) {
      params.push(id);
      db.prepare(`UPDATE addons SET ${updates.join(', ')} WHERE id = ?`).run(...params);
    }

    const updated = db.prepare('SELECT * FROM addons WHERE id = ?').get(id);
    res.json({ success: true, data: updated });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * DELETE /api/addons/:id
 * Delete or soft deactivate add-on
 */
router.delete('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const usedCount = db.prepare('SELECT count(*) as count FROM session_addons WHERE addon_id = ?').get(id);
    if (usedCount && usedCount.count > 0) {
      // Soft-deactivate if referenced
      db.prepare('UPDATE addons SET aktif = 0 WHERE id = ?').run(id);
      return res.json({ success: true, message: 'Add-on dinonaktifkan karena telah memiliki riwayat pesanan' });
    }

    db.prepare('DELETE FROM addons WHERE id = ?').run(id);
    res.json({ success: true, message: 'Add-on berhasil dihapus' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/addons/session/:sessionId
 * Fetch existing add-on order status for a session
 */
router.get('/session/:sessionId', (req, res) => {
  try {
    const { sessionId } = req.params;
    const order = db.prepare(`
      SELECT sa.*, p.order_id, p.qris_string, p.qr_code_url, p.qr_code_url_v2, a.nama as addon_nama
      FROM session_addons sa
      JOIN addons a ON sa.addon_id = a.id
      LEFT JOIN payments p ON sa.payment_id = p.id
      WHERE sa.session_id = ?
      ORDER BY sa.dibuat_pada DESC
      LIMIT 1
    `).get(sessionId);

    res.json({ success: true, data: order || null });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/addons/order
 * Create add-on order with dynamic QRIS charge (Single order per session)
 */
router.post('/order', async (req, res) => {
  try {
    const { sessionId, addonId, jumlah } = req.body;
    if (!sessionId) {
      return res.status(400).json({ success: false, error: 'sessionId wajib diisi' });
    }

    // 1. Verify session exists
    const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
    if (!session) {
      return res.status(404).json({ success: false, error: 'Sesi tidak ditemukan' });
    }

    // 2. Enforce 1-time rule: no repeat order if already paid or printed
    const existingCompleted = db.prepare(`
      SELECT * FROM session_addons
      WHERE session_id = ? AND status IN ('lunas', 'dicetak')
      LIMIT 1
    `).get(sessionId);

    if (existingCompleted) {
      return res.status(400).json({
        success: false,
        error: 'Sesi ini sudah menggunakan kesempatan add-on cetak tambahan'
      });
    }

    // 3. Cancel any previous pending order for this session
    const existingPending = db.prepare(`
      SELECT sa.*, p.order_id FROM session_addons sa
      LEFT JOIN payments p ON sa.payment_id = p.id
      WHERE sa.session_id = ? AND sa.status = 'menunggu_bayar'
    `).get(sessionId);

    if (existingPending) {
      if (existingPending.order_id) {
        stopAddonPollingWorker(existingPending.order_id);
        try {
          await cancelTransaction(existingPending.order_id);
        } catch (e) {
          // ignore
        }
      }
      db.prepare("UPDATE session_addons SET status = 'batal' WHERE id = ?").run(existingPending.id);
      if (existingPending.payment_id) {
        db.prepare("UPDATE payments SET status = 'batal' WHERE id = ?").run(existingPending.payment_id);
      }
    }

    // 4. Fetch and validate add-on
    const addon = db.prepare('SELECT * FROM addons WHERE id = ? AND aktif = 1').get(addonId);
    if (!addon) {
      return res.status(404).json({ success: false, error: 'Add-on tidak ditemukan atau sedang tidak aktif' });
    }

    // 5. Validate quantity
    const qty = Math.max(1, parseInt(jumlah, 10) || 1);
    const maxQty = addon.max_kuota || 10;
    if (qty > maxQty) {
      return res.status(400).json({
        success: false,
        error: `Maksimal pembelian untuk add-on ini adalah ${maxQty} lembar`
      });
    }

    const totalNominal = qty * addon.harga_satuan;

    // 6. Generate Midtrans QRIS charge
    const cleanSessId = sessionId.replace(/[^a-zA-Z0-9_-]/g, '').substring(0, 24);
    const orderId = `${cleanSessId}-addon-${Date.now()}`;
    const charge = await createQrisCharge({ orderId, amount: totalNominal });

    const addonOrderId = `saddon_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const paymentId = `pay_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const nowIso = new Date().toISOString();

    const qrisData = charge.qrUrl || charge.qrString;
    const qrCodeUrl = charge.qrCodeUrl || '';
    const qrCodeUrlV2 = charge.qrCodeUrlV2 || '';

    // Insert into payments first (satisfies foreign key in session_addons)
    db.prepare(`
      INSERT INTO payments (id, session_id, order_id, nominal, status, qris_string, qr_code_url, qr_code_url_v2, dibayar_pada, tipe, addon_order_id)
      VALUES (?, ?, ?, ?, 'menunggu', ?, ?, ?, NULL, 'addon', ?)
    `).run(paymentId, sessionId, orderId, totalNominal, qrisData, qrCodeUrl, qrCodeUrlV2, addonOrderId);

    // Insert into session_addons
    db.prepare(`
      INSERT INTO session_addons (id, session_id, addon_id, jumlah, total_harga, payment_id, status, dibuat_pada)
      VALUES (?, ?, ?, ?, ?, ?, 'menunggu_bayar', ?)
    `).run(addonOrderId, sessionId, addonId, qty, totalNominal, paymentId, nowIso);

    // Start background polling
    startAddonPollingWorker(orderId, sessionId, addonOrderId);

    // Broadcast SSE
    broadcastEvent('addon_order_created', {
      orderId,
      sessionId,
      addonOrderId,
      addonNama: addon.nama,
      nominal: totalNominal,
      jumlah: qty
    });

    const sandbox = isSandboxMode();

    res.status(201).json({
      success: true,
      data: {
        id: addonOrderId,
        order_id: orderId,
        payment_id: paymentId,
        session_id: sessionId,
        addon_id: addonId,
        addon_nama: addon.nama,
        jumlah: qty,
        harga_satuan: addon.harga_satuan,
        nominal: totalNominal,
        status: 'menunggu_bayar',
        qr_url: charge.qrUrl,
        qr_string: charge.qrString,
        is_mock: charge.isMock,
        ...(sandbox
          ? {
              raw_qr_url: qrCodeUrl,
              qr_code_url: qrCodeUrl,
              qr_code_url_v2: qrCodeUrlV2,
              actions: {
                'generate-qr-code': qrCodeUrl,
                'generate-qr-code-v2': qrCodeUrlV2
              }
            }
          : {})
      }
    });
  } catch (err) {
    console.error('[Addon Order] Gagal membuat pesanan add-on:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/addons/order/:orderId/status
 * Check order status by order_id or addon_order_id
 */
router.get('/order/:orderId/status', (req, res) => {
  try {
    const { orderId } = req.params;
    const payment = db.prepare('SELECT * FROM payments WHERE order_id = ? OR addon_order_id = ?').get(orderId, orderId);
    if (!payment) {
      return res.status(404).json({ success: false, error: 'Transaksi tidak ditemukan' });
    }

    const order = db.prepare('SELECT * FROM session_addons WHERE id = ?').get(payment.addon_order_id);

    res.json({
      success: true,
      data: {
        order_id: payment.order_id,
        addon_order_id: payment.addon_order_id,
        payment_status: payment.status,
        order_status: order ? order.status : payment.status,
        jumlah: order ? order.jumlah : 1,
        nominal: payment.nominal,
        dibayar_pada: payment.dibayar_pada
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/addons/order/:orderId/cancel
 * Cancel pending add-on order
 */
router.post('/order/:orderId/cancel', async (req, res) => {
  try {
    const { orderId } = req.params;
    stopAddonPollingWorker(orderId);

    const payment = db.prepare('SELECT * FROM payments WHERE order_id = ?').get(orderId);
    if (payment) {
      db.prepare("UPDATE payments SET status = 'batal' WHERE id = ?").run(payment.id);
      if (payment.addon_order_id) {
        db.prepare("UPDATE session_addons SET status = 'batal' WHERE id = ?").run(payment.addon_order_id);
      }
      try {
        await cancelTransaction(orderId);
      } catch (e) {
        // ignore
      }
      broadcastEvent('addon_payment_failed', { orderId, reason: 'cancelled' });
    }

    res.json({ success: true, message: 'Pesanan add-on dibatalkan' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/addons/order/:orderId/confirm-manual
 * Staff Manual Confirmation for Add-on Order
 */
router.post('/order/:orderId/confirm-manual', (req, res) => {
  try {
    const { orderId } = req.params;
    const payment = db.prepare('SELECT * FROM payments WHERE order_id = ?').get(orderId);
    if (!payment) {
      return res.status(404).json({ success: false, error: 'Transaksi add-on tidak ditemukan' });
    }

    stopAddonPollingWorker(orderId);

    const now = new Date().toISOString();
    db.prepare('UPDATE payments SET status = ?, dibayar_pada = ? WHERE id = ?')
      .run(PAYMENT_STATES.LUNAS, now, payment.id);

    if (payment.addon_order_id) {
      db.prepare("UPDATE session_addons SET status = 'lunas' WHERE id = ?")
        .run(payment.addon_order_id);
    }

    const order = payment.addon_order_id
      ? db.prepare('SELECT * FROM session_addons WHERE id = ?').get(payment.addon_order_id)
      : null;

    broadcastEvent('addon_paid', {
      orderId,
      sessionId: payment.session_id,
      addonOrderId: payment.addon_order_id,
      jumlah: order ? order.jumlah : 1,
      nominal: payment.nominal,
      manual: true
    });

    res.json({ success: true, message: 'Pembayaran add-on berhasil dikonfirmasi secara manual' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/addons/order/:orderId/printed
 * Mark add-on as printed
 */
router.post('/order/:orderId/printed', (req, res) => {
  try {
    const { orderId } = req.params;
    const payment = db.prepare('SELECT * FROM payments WHERE order_id = ?').get(orderId);
    if (!payment) {
      return res.status(404).json({ success: false, error: 'Transaksi add-on tidak ditemukan' });
    }

    if (payment.addon_order_id) {
      db.prepare("UPDATE session_addons SET status = 'dicetak' WHERE id = ?")
        .run(payment.addon_order_id);
    }

    broadcastEvent('addon_printed', {
      orderId,
      sessionId: payment.session_id,
      addonOrderId: payment.addon_order_id
    });

    res.json({ success: true, message: 'Status add-on diperbarui menjadi dicetak' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

export default router;
