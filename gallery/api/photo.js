import { Readable } from 'node:stream';
import { fetchR2Object } from './_r2.js';

// Hanya file sesi yang boleh dibaca dari bucket.
function sanitizeKey(rawKey) {
  const key = String(rawKey || '').replace(/^\/+/, '');
  if (!key.startsWith('sessions/')) return null;
  if (key.split('/').some((part) => part === '..' || part === '.' || part === '')) return null;
  return key;
}

const PASSTHROUGH_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'];

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const rawKey = Array.isArray(req.query.key) ? req.query.key.join('/') : req.query.key;
  const key = sanitizeKey(rawKey);
  if (!key) {
    return res.status(400).send('Parameter key tidak valid');
  }

  const isMeta = key.endsWith('/meta.json');

  try {
    const r2Res = await fetchR2Object(key, { range: req.headers.range, noStore: isMeta });
    if (!r2Res.ok) {
      const status = r2Res.status === 403 || r2Res.status === 404 ? 404 : r2Res.status;
      return res.status(status).send('File tidak ditemukan');
    }

    for (const name of PASSTHROUGH_HEADERS) {
      const value = r2Res.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    if (!r2Res.headers.get('content-type')) {
      res.setHeader('Content-Type', 'application/octet-stream');
    }

    // meta.json berubah selama upload berlangsung; file foto/video tidak pernah berubah.
    // CDN Vercel hanya menyimpan 1 hari agar foto yang sudah dihapus (14 hari) tidak tertahan lama.
    res.setHeader(
      'Cache-Control',
      isMeta ? 'no-store, no-cache, must-revalidate' : 'public, max-age=31536000, s-maxage=86400, immutable'
    );

    if (req.query.download === '1') {
      const filename = (key.split('/').pop() || 'photo.jpg').replace(/"/g, '');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    }

    res.status(r2Res.status);
    if (req.method === 'HEAD' || !r2Res.body) {
      return res.end();
    }
    // Alirkan langsung (tanpa ditampung di memori) supaya video besar tetap jalan.
    Readable.fromWeb(r2Res.body).pipe(res);
  } catch (err) {
    console.error('[Vercel API photo] Fetch error:', err);
    return res.status(500).send('Gagal mengambil file');
  }
}
