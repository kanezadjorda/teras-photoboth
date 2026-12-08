import { fetchR2Object } from './_r2.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const token = req.query.token || req.query.id;
  if (!token) {
    return res.status(400).json({ error: 'Parameter token diperlukan' });
  }

  const cleanToken = String(token).replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanToken) {
    return res.status(400).json({ error: 'Parameter token tidak valid' });
  }

  try {
    const response = await fetchR2Object(`sessions/${cleanToken}/meta.json`, { noStore: true });
    if (!response.ok) {
      const status = response.status === 403 ? 404 : response.status;
      return res.status(status).json({
        error: 'Sesi belum ditemukan atau foto masih dalam antrean upload',
        status
      });
    }

    const data = await response.json();
    return res.status(200).json(data);
  } catch (err) {
    console.error('[Vercel API meta] Fetch error:', err);
    return res.status(500).json({ error: 'Gagal mengambil metadata' });
  }
}
