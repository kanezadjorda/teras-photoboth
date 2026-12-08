import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { SESSION_STATES } from '../../src/shared/constants.js';
import { transitionSessionState } from '../../src/shared/session-state.js';
import { broadcastEvent } from '../events.js';
import { cancelSessionPayment } from './payments.js';
import { querySessionHistory } from './history-query.js';

const router = Router();

// GET current active session
router.get('/current', (req, res) => {
  try {
    const session = db.prepare(`
      SELECT * FROM sessions 
      WHERE status NOT IN (?, ?, ?) 
      ORDER BY dibuat_pada DESC 
      LIMIT 1
    `).get(SESSION_STATES.DONE, SESSION_STATES.CANCELLED, SESSION_STATES.EXPIRED);

    res.json({ success: true, data: session || null });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// CREATE a new session
router.post('/', (req, res) => {
  try {
    const id = `sess_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const token = randomUUID().replace(/-/g, '');
    const now = new Date().toISOString();
    const effectId = req.body?.effect_id || 'normal';

    // Ambil event yang sedang aktif dan cek mode paket serta opsi add-on
    let eventId = null;
    let isEventPackage = false;
    let useAddon = true;
    try {
      const activeEvent = db.prepare('SELECT id, mode_paket, gunakan_addon FROM events WHERE aktif = 1 LIMIT 1').get();
      if (activeEvent) {
        eventId = activeEvent.id;
        isEventPackage = Number(activeEvent.mode_paket) === 1;
        useAddon = Number(activeEvent.gunakan_addon) === 1;
      } else {
        const addonSetting = db.prepare("SELECT value FROM settings WHERE key = 'enable_addons'").get();
        useAddon = addonSetting ? addonSetting.value !== '0' && addonSetting.value !== 'false' : true;
      }
    } catch (e) {
      // fallback jika tabel events/settings belum tersedia
    }

    const initialStatus =
      req.body?.status ||
      (isEventPackage ? SESSION_STATES.CHOOSING_TEMPLATE : SESSION_STATES.WAITING_PAYMENT);

    db.prepare(`
      INSERT INTO sessions (id, token, template_id, event_id, status, effect_id, dibuat_pada)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, token, null, eventId, initialStatus, effectId, now);

    const session = {
      id,
      token,
      template_id: null,
      event_id: eventId,
      status: initialStatus,
      effect_id: effectId,
      mode_paket: isEventPackage ? 1 : 0,
      gunakan_addon: useAddon ? 1 : 0,
      dibuat_pada: now
    };
    broadcastEvent('session_created', session);

    res.status(201).json({ success: true, data: session });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// UPDATE session status with state machine enforcement
router.patch('/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    const { status: targetStatus, template_id, effect_id } = req.body;

    const currentSession = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id);
    if (!currentSession) {
      return res.status(404).json({ success: false, error: 'Session not found' });
    }

    const nextState = transitionSessionState(currentSession.status, targetStatus);

    const updates = ['status = ?'];
    const params = [nextState];

    if (template_id !== undefined && template_id !== null) {
      updates.push('template_id = ?');
      params.push(template_id);
    }
    if (effect_id !== undefined && effect_id !== null) {
      updates.push('effect_id = ?');
      params.push(effect_id);
    }
    params.push(id);

    db.prepare(`UPDATE sessions SET ${updates.join(', ')} WHERE id = ?`).run(...params);

    // Jika sesi dibatalkan (CANCELLED), sinkronkan pembatalan ke pembayaran & Midtrans (PRD F-01, F-16)
    if (nextState === SESSION_STATES.CANCELLED) {
      try {
        await cancelSessionPayment(id);
      } catch (payErr) {
        console.warn(`[Sessions] Gagal membatalkan pembayaran untuk sesi ${id}:`, payErr.message);
      }
    }

    const updatedSession = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id);
    broadcastEvent('session_updated', updatedSession);

    res.json({ success: true, data: updatedSession });
  } catch (error) {
    res.status(400).json({ success: false, error: error.message });
  }
});

// GET /api/sessions/history - Riwayat sesi transaksi terpaginasi & terfilter
router.get('/history', (req, res) => {
  try {
    const { rows, meta } = querySessionHistory(db, req.query);

    const settingRow = db.prepare("SELECT value FROM settings WHERE key = 'gallery_base_url'").get();
    const galleryBaseUrl = (settingRow?.value || process.env.GALLERY_BASE_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/+$/, '');

    const formattedRows = rows.map((r) => ({
      ...r,
      formatted_session_no: String(r.session_no).padStart(4, '0'),
      gallery_url: r.token ? `${galleryBaseUrl}/s/${r.token}` : ''
    }));

    res.json({ success: true, data: formattedRows, meta });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// POST /api/sessions/:id/reprint - Ambil info foto komposit untuk cetak ulang
router.post('/:id/reprint', (req, res) => {
  try {
    const { id } = req.params;
    const session = db.prepare('SELECT rowid, * FROM sessions WHERE id = ?').get(id);
    if (!session) {
      return res.status(404).json({ success: false, error: 'Sesi tidak ditemukan' });
    }

    const photo = db.prepare(`
      SELECT path_file FROM photos 
      WHERE session_id = ? AND (tipe = 'composite' OR (urutan = 0 AND tipe != 'composite_original'))
      ORDER BY CASE WHEN tipe = 'composite' THEN 0 ELSE 1 END
      LIMIT 1
    `).get(id);
    if (!photo || !photo.path_file) {
      return res.status(400).json({ success: false, error: 'Foto komposit belum tersedia untuk sesi ini' });
    }

    res.json({
      success: true,
      data: {
        sessionNo: String(session.rowid).padStart(4, '0'),
        compositeFile: photo.path_file,
        compositeUrl: `/photos/${photo.path_file}`
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;

