import Database from 'better-sqlite3';
import { resolve, dirname } from 'node:path';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import './env.js';
import { DEFAULTS, TIMEOUTS } from '../src/shared/constants.js';
import {
  DATA_DIR,
  DEFAULT_PHOTOS_FOLDER,
  UPLOADED_TEMPLATES_DIR,
  BUNDLED_TEMPLATES_DIR,
  resolveStoredPath
} from './paths.js';



const dbPath = process.env.DATABASE_PATH
  ? resolveStoredPath(process.env.DATABASE_PATH)
  : resolve(DATA_DIR, 'photobooth.db');

mkdirSync(dirname(dbPath), { recursive: true });

export const db = new Database(dbPath);

// Enable WAL mode for better concurrency and performance
db.pragma('journal_mode = WAL');

/**
 * Initialize SQLite database schema
 */
export function initDb() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      nama TEXT NOT NULL,
      folder_path TEXT NOT NULL,
      aktif INTEGER NOT NULL DEFAULT 0,
      mode_paket INTEGER NOT NULL DEFAULT 1,
      gunakan_addon INTEGER NOT NULL DEFAULT 0,
      dibuat_pada TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS templates (
      id TEXT PRIMARY KEY,
      nama TEXT NOT NULL,
      file_png TEXT NOT NULL,
      jumlah_slot INTEGER NOT NULL,
      aktif INTEGER NOT NULL DEFAULT 1,
      slots_json TEXT NOT NULL,
      dihapus_pada TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      token TEXT UNIQUE,
      template_id TEXT,
      event_id TEXT,
      status TEXT NOT NULL,
      effect_id TEXT DEFAULT 'normal',
      dibuat_pada TEXT NOT NULL,
      FOREIGN KEY(template_id) REFERENCES templates(id),
      FOREIGN KEY(event_id) REFERENCES events(id)
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      order_id TEXT,
      nominal INTEGER NOT NULL,
      status TEXT NOT NULL,
      qris_string TEXT,
      qr_code_url TEXT,
      qr_code_url_v2 TEXT,
      dibayar_pada TEXT,
      FOREIGN KEY(session_id) REFERENCES sessions(id)
    );

    CREATE TABLE IF NOT EXISTS photos (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      urutan INTEGER NOT NULL,
      path_file TEXT NOT NULL,
      FOREIGN KEY(session_id) REFERENCES sessions(id)
    );

    CREATE TABLE IF NOT EXISTS upload_queue (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      file_path TEXT NOT NULL,
      remote_key TEXT NOT NULL,
      file_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(session_id) REFERENCES sessions(id)
    );

    CREATE TABLE IF NOT EXISTS addons (
      id TEXT PRIMARY KEY,
      nama TEXT NOT NULL,
      tipe TEXT NOT NULL DEFAULT 'extra_print',
      harga_satuan INTEGER NOT NULL,
      max_kuota INTEGER NOT NULL DEFAULT 5,
      aktif INTEGER NOT NULL DEFAULT 1,
      urutan INTEGER NOT NULL DEFAULT 0,
      dibuat_pada TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS session_addons (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      addon_id TEXT NOT NULL,
      jumlah INTEGER NOT NULL DEFAULT 1,
      total_harga INTEGER NOT NULL,
      payment_id TEXT,
      status TEXT NOT NULL,
      dibuat_pada TEXT NOT NULL,
      FOREIGN KEY(session_id) REFERENCES sessions(id),
      FOREIGN KEY(addon_id) REFERENCES addons(id),
      FOREIGN KEY(payment_id) REFERENCES payments(id)
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  // Safe migration for existing events table (mode_paket, gunakan_addon columns)
  const ensureEventColumn = (col, alterSql, onAdded) => {
    const cols = db.prepare('PRAGMA table_info(events)').all().map((c) => c.name);
    if (cols.includes(col)) return;
    try {
      db.exec(alterSql);
      onAdded?.();
    } catch (err) {
      if (!String(err.message).includes('duplicate column name')) {
        throw err;
      }
    }
  };

  ensureEventColumn(
    'mode_paket',
    'ALTER TABLE events ADD COLUMN mode_paket INTEGER NOT NULL DEFAULT 1',
    () => db.prepare("UPDATE events SET mode_paket = 0 WHERE id = 'evt_default'").run()
  );
  ensureEventColumn(
    'gunakan_addon',
    'ALTER TABLE events ADD COLUMN gunakan_addon INTEGER NOT NULL DEFAULT 0',
    () => db.prepare("UPDATE events SET gunakan_addon = 1 WHERE id = 'evt_default'").run()
  );

  // Safe migration for existing templates table (soft delete keeps history of used templates)
  const templateCols = db.prepare('PRAGMA table_info(templates)').all().map((c) => c.name);
  if (!templateCols.includes('dihapus_pada')) {
    db.exec('ALTER TABLE templates ADD COLUMN dihapus_pada TEXT');
  }

  // Safe migration for existing sessions table (event_id, effect_id, token columns)
  const sessionCols = db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name);
  if (!sessionCols.includes('event_id')) {
    db.exec('ALTER TABLE sessions ADD COLUMN event_id TEXT');
  }
  if (!sessionCols.includes('effect_id')) {
    db.exec("ALTER TABLE sessions ADD COLUMN effect_id TEXT DEFAULT 'normal'");
  }
  if (!sessionCols.includes('token')) {
    db.exec('ALTER TABLE sessions ADD COLUMN token TEXT');
    const sessionsWithoutToken = db.prepare('SELECT id FROM sessions WHERE token IS NULL').all();
    for (const s of sessionsWithoutToken) {
      const generatedToken = randomUUID().replace(/-/g, '');
      db.prepare('UPDATE sessions SET token = ? WHERE id = ?').run(generatedToken, s.id);
    }
  }

  // Safe migration for existing payments table
  const paymentCols = db.prepare('PRAGMA table_info(payments)').all().map((c) => c.name);
  if (!paymentCols.includes('qr_code_url')) {
    db.exec('ALTER TABLE payments ADD COLUMN qr_code_url TEXT');
  }
  if (!paymentCols.includes('qr_code_url_v2')) {
    db.exec('ALTER TABLE payments ADD COLUMN qr_code_url_v2 TEXT');
  }
  if (!paymentCols.includes('tipe')) {
    db.exec("ALTER TABLE payments ADD COLUMN tipe TEXT DEFAULT 'session'");
  }
  if (!paymentCols.includes('addon_order_id')) {
    db.exec('ALTER TABLE payments ADD COLUMN addon_order_id TEXT');
  }

  // Safe migration for existing photos table (tipe column)
  const photoCols = db.prepare('PRAGMA table_info(photos)').all().map((c) => c.name);
  if (!photoCols.includes('tipe')) {
    db.exec("ALTER TABLE photos ADD COLUMN tipe TEXT DEFAULT 'photo'");
  }

  // Secondary indexes for filtered history queries and payment/photo joins
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_sessions_event_id ON sessions(event_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_dibuat_pada ON sessions(dibuat_pada);
    CREATE INDEX IF NOT EXISTS idx_sessions_status ON sessions(status);
    CREATE INDEX IF NOT EXISTS idx_payments_session_id ON payments(session_id);
    CREATE INDEX IF NOT EXISTS idx_payments_status_dibayar ON payments(status, dibayar_pada);
    CREATE INDEX IF NOT EXISTS idx_photos_session_id ON photos(session_id);
  `);

  // Seed default add-on if empty
  const addonCount = db.prepare('SELECT count(*) as count FROM addons').get();
  if (addonCount.count === 0) {
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO addons (id, nama, tipe, harga_satuan, max_kuota, aktif, urutan, dibuat_pada)
      VALUES (?, ?, ?, ?, ?, 1, 0, ?)
    `).run('addon_extra_print', 'Cetak Tambahan 4R', 'extra_print', 15000, 5, nowIso);
  }

  // Seed default event if empty
  const eventCount = db.prepare('SELECT count(*) as count FROM events').get();
  if (eventCount.count === 0) {
    const defaultFolder = DEFAULT_PHOTOS_FOLDER;
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO events (id, nama, folder_path, aktif, mode_paket, gunakan_addon, dibuat_pada)
      VALUES (?, ?, ?, 1, 0, 1, ?)
    `).run('evt_default', 'Event Reguler', defaultFolder, nowIso);

    // Link existing sessions to default event
    db.prepare("UPDATE sessions SET event_id = 'evt_default' WHERE event_id IS NULL").run();
  }

  // Seed default settings if empty
  const insertSetting = db.prepare(`
    INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)
  `);

  const initialSettings = [
    ['session_price', String(DEFAULTS.SESSION_PRICE)],
    ['copies_per_session', String(DEFAULTS.COPIES_PER_SESSION)],
    ['countdown_seconds', String(TIMEOUTS.COUNTDOWN_SECONDS || 3)],
    ['admin_pin', process.env.ADMIN_PIN || DEFAULTS.ADMIN_PIN],
    ['output_folder', DEFAULT_PHOTOS_FOLDER],
    ['enable_addons', '1'],
    ['camera_mirror', DEFAULTS.CAMERA_MIRROR ? '1' : '0']
  ];

  if (process.env.GALLERY_BASE_URL) {
    initialSettings.push(['gallery_base_url', process.env.GALLERY_BASE_URL.replace(/\/+$/, '')]);
  }

  const transaction = db.transaction((settingsList) => {
    for (const [key, value] of settingsList) {
      insertSetting.run(key, value);
    }
  });

  transaction(initialSettings);

  // Seed default template if empty
  const templateCount = db.prepare('SELECT count(*) as count FROM templates').get();
  if (templateCount.count === 0) {
    const insertTemplate = db.prepare(`
      INSERT INTO templates (id, nama, file_png, jumlah_slot, aktif, slots_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const defaultSlots = [
      { x: 100, y: 120, w: 1000, h: 460 },
      { x: 100, y: 640, w: 1000, h: 460 },
      { x: 100, y: 1160, w: 1000, h: 460 }
    ];
    insertTemplate.run(
      'strip-3',
      'Strip 3 Foto Klasik',
      'strip-3.png',
      3,
      1,
      JSON.stringify(defaultSlots)
    );

    // Ensure a template file exists; bundled dir is read-only, so fallback goes to DATA_DIR
    const bundledFile = resolve(BUNDLED_TEMPLATES_DIR, 'strip-3.png');
    const uploadedFile = resolve(UPLOADED_TEMPLATES_DIR, 'strip-3.png');
    if (!existsSync(bundledFile) && !existsSync(uploadedFile)) {
      const dummyPng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAAElFTkSuQmCC',
        'base64'
      );
      try {
        mkdirSync(UPLOADED_TEMPLATES_DIR, { recursive: true });
        writeFileSync(uploadedFile, dummyPng);
      } catch (e) {
        console.warn('[DB] Gagal menulis dummy template PNG:', e.message);
      }
    }
  }
}

// Ensure schema, migrations, and default seed data are initialized
initDb();

