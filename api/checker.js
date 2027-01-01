const INTERNAL_API_KEY = process.env.CEK_STOK_KEY;
const FETCH_TIMEOUT_MS = 10 * 1000;

const ALLOWED_ORIGINS = [
  'https://jpdatah2h.my.id',
  'https://www.jpdatah2h.my.id',
  'https://stokakrab-jpdatah2h.vercel.app',
];

function setCorsHeaders(req, res) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, x-internal-key');
}

export default async function handler(req, res) {
  setCorsHeaders(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') {
    return res.status(405).json({ status: false, error: 'Method not allowed. Gunakan GET.' });
  }

  const clientKey = req.headers['x-internal-key'];
  const referer = req.headers.referer || '';
  const origin = req.headers.origin || '';
  const isAllowedOrigin = ALLOWED_ORIGINS.some(
    (allowed) => origin === allowed || referer === allowed || referer.startsWith(`${allowed}/`)
  );
  const isValidKey = Boolean(INTERNAL_API_KEY && clientKey && clientKey === INTERNAL_API_KEY);

  if (!isAllowedOrigin && !isValidKey) {
    return res.status(403).json({ status: false, error: 'Akses ditolak.' });
  }

  const cleanNumber = String(req.query.number || '').replace(/\D/g, '');
  if (!cleanNumber) {
    return res.status(400).json({ status: false, error: "Parameter 'number' wajib diisi angka yang valid" });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(
      `https://zainstore.id/api/checker?number=${encodeURIComponent(cleanNumber)}`,
      { headers: { Accept: 'application/json' }, signal: controller.signal }
    );
    if (!response.ok) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(response.status).json({ status: false, error: `Upstream error HTTP ${response.status}` });
    }
    const data = await response.json();
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(data);
  } catch (error) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(500).json({ status: false, error: 'Gagal mengambil data dari server' });
  } finally {
    clearTimeout(timer);
  }
}
