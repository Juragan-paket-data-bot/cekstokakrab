const UPSTREAM_URL = 'https://apistokakrab.my.id/api.php';
const XDA_UPSTREAM_URL = process.env.XDA_UPSTREAM_URL || 'https://juraganxl.my.id/api/regulers';
const AM_UPSTREAM_URL = process.env.AM_UPSTREAM_URL || 'https://juraganxl.my.id/api/stocks-am';
const XDA_API_KEY = process.env.XDA_API_KEY || '7798b3d31eb038b19b08c1a2d1b87b94e5a2cdb7';
const AM_API_KEY = process.env.AM_API_KEY || XDA_API_KEY;

const ALLOWED_PREFIXES = ['XDA', 'XLA', 'ARF', 'KDA', 'AM'];
const NON_XDA_PREFIXES = ['XLA', 'ARF', 'KDA'];
const EXCLUDED_EXACT = new Set(['ARF55']);
const EXCLUDED_SUFFIX_REGEX = /[0-9][MA]$/i;

const INTERNAL_API_KEY = process.env.CEK_STOK_KEY;

const CACHE_TTL_MS = 30 * 1000;
const FETCH_TIMEOUT_MS = 10 * 1000;

let memoryCache = { timestamp: 0, items: null };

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

function extractProductCode(item) {
  const inner = item?.data && typeof item.data === 'object' ? item.data : item;
  return String(
    inner?.config || inner?.id_grup || inner?.sku || inner?.kode || inner?.code || inner?.id || ''
  ).replace(/\s+/g, '').toUpperCase();
}

function formatQuotaAllocation(quota) {
  if (!quota) return null;
  if (typeof quota === 'string') return quota;
  if (typeof quota === 'object') {
    return Object.entries(quota).map(([area, val]) => `${area}: ${val}GB`).join(', ');
  }
  return String(quota);
}

function isValidNonXdaItem(item) {
  const inner = item?.data && typeof item.data === 'object' ? item.data : item;
  if (!inner || typeof inner !== 'object') return false;
  const code = extractProductCode(item);
  if (!code) return false;
  if (!NON_XDA_PREFIXES.some((prefix) => code.startsWith(prefix))) return false;
  if (EXCLUDED_EXACT.has(code) || EXCLUDED_SUFFIX_REGEX.test(code)) return false;
  const stock = inner.stok !== undefined ? inner.stok : inner.stock !== undefined ? inner.stock : (inner.qty ?? 0);
  const name = inner['Nama kuota'] || inner.Nama_kuota || inner.nama || inner.name || '';
  const desc = inner.deskripsi || null;
  if (stock == 0 && !desc && !String(name).trim()) return false;
  return true;
}

function normalizeXdaItem(item) {
  if (!item || typeof item !== 'object') return null;
  const code = String(item.config || '').replace(/\s+/g, '').toUpperCase();
  if (!code || !code.startsWith('XDA')) return null;
  if (EXCLUDED_EXACT.has(code) || EXCLUDED_SUFFIX_REGEX.test(code)) return null;
  const count = Number(item.count ?? 0);
  const open = Boolean(item.open);
  const quotaAllocation = item.quota_allocation ?? null;
  return {
    id_grup: code,
    stok: open ? count : 0,
    'Nama kuota': code,
    deskripsi: formatQuotaAllocation(quotaAllocation),
    config: code,
    count,
    open,
    quota_allocation: quotaAllocation,
  };
}

function normalizeAmItem(item) {
  if (!item || typeof item !== 'object') return null;
  const code = String(item.config || '').replace(/\s+/g, '').toUpperCase();
  if (!code || !code.startsWith('AM')) return null;
  const count = Number(item.count ?? 0);
  const open = Boolean(item.open);
  const quotaAllocation = item.quota_allocation ?? null;
  return {
    id_grup: code,
    stok: open ? count : 0,
    'Nama kuota': code,
    deskripsi: formatQuotaAllocation(quotaAllocation),
    config: code,
    count,
    open,
    quota_allocation: quotaAllocation,
  };
}

async function fetchJsonWithTimeout(url, extraHeaders = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json', ...extraHeaders },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Upstream HTTP ${response.status} (${url})`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchUpstreamStrictItems() {
  const [otherResult, xdaResult, amResult] = await Promise.allSettled([
    fetchJsonWithTimeout(UPSTREAM_URL),
    fetchJsonWithTimeout(XDA_UPSTREAM_URL, { 'x-api-key': XDA_API_KEY }),
    fetchJsonWithTimeout(AM_UPSTREAM_URL, { 'x-api-key': AM_API_KEY }),
  ]);

 const otherOk = otherResult.status === 'fulfilled';
  const xdaOk = xdaResult.status === 'fulfilled' && !xdaResult.value?.error;
  const amOk = amResult.status === 'fulfilled' && !amResult.value?.error;
  if (!otherOk && !xdaOk && !amOk) throw new Error('Semua upstream gagal diambil');

  let validOtherItems = [];
  if (otherOk) {
    const rawOther = otherResult.value;
    const otherList = Array.isArray(rawOther) ? rawOther : Array.isArray(rawOther?.data) ? rawOther.data : [];
    validOtherItems = otherList.filter(isValidNonXdaItem);
  }

  let validXdaItems = [];
  if (xdaOk) {
    const rawXda = xdaResult.value;
    const xdaList = Array.isArray(rawXda) ? rawXda : Array.isArray(rawXda?.data) ? rawXda.data : [];
    validXdaItems = xdaList.map(normalizeXdaItem).filter(Boolean);
  }

  let validAmItems = [];
  if (amOk) {
    const rawAm = amResult.value;
    const amList = Array.isArray(rawAm) ? rawAm : Array.isArray(rawAm?.data) ? rawAm.data : [];
    validAmItems = amList.map(normalizeAmItem).filter(Boolean);
  }

  const items = [...validXdaItems, ...validOtherItems, ...validAmItems].sort((a, b) => {
    const codeA = extractProductCode(a);
    const codeB = extractProductCode(b);
    const numA = parseInt(codeA.replace(/\D/g, ''), 10) || 0;
    const numB = parseInt(codeB.replace(/\D/g, ''), 10) || 0;
    if (numA === numB) return codeA.localeCompare(codeB);
    return numA - numB;
  });

  return {
    items,
    partial: !otherOk || !xdaOk || !amOk,
    sources: {
      xda: xdaOk ? 'ok' : 'error',
      other: otherOk ? 'ok' : 'error',
      am: amOk ? 'ok' : 'error',
    },
  };
}

export default async function handler(req, res) {
  setCorsHeaders(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ status: false, error: 'Method not allowed. Gunakan GET.' });

  const clientKey = req.headers['x-internal-key'];
  const referer = req.headers.referer || '';
  const origin = req.headers.origin || '';
  const isAllowedOrigin = ALLOWED_ORIGINS.some(
    (allowed) => origin === allowed || referer.startsWith(allowed)
  );
  const isValidKey = Boolean(INTERNAL_API_KEY && clientKey && clientKey === INTERNAL_API_KEY);

  if (!isAllowedOrigin && !isValidKey) {
    return res.status(403).json({ status: false, error: 'Akses ditolak.' });
  }

  try {
   const idGrupParam = String(req.query.id_grup || '').replace(/\s+/g, '').toUpperCase();
    const kodeProdukParam = String(req.query.kode_produk || '').replace(/\s+/g, '').toUpperCase();
    const now = Date.now();
    const isCacheValid = Array.isArray(memoryCache.items) && now - memoryCache.timestamp < CACHE_TTL_MS;

    let baseItems;
    let cacheStatus = 'HIT';
    let isPartial = false;
    let sources = { xda: 'ok', other: 'ok', am: 'ok' };
    let updatedAt = memoryCache.timestamp;

    if (isCacheValid) {
      baseItems = memoryCache.items;
    } else {
      cacheStatus = 'MISS';
      const result = await fetchUpstreamStrictItems();
      baseItems = result.items;
      isPartial = result.partial;
      sources = result.sources;
      updatedAt = now;
      if (!isPartial) memoryCache = { timestamp: now, items: baseItems };
    }

    let filtered = baseItems;
    if (idGrupParam) filtered = filtered.filter((item) => extractProductCode(item).startsWith(idGrupParam));
    if (kodeProdukParam) {
      filtered = filtered.filter((item) => {
        const code = extractProductCode(item);
        return code === kodeProdukParam || code.includes(kodeProdukParam);
      });
    }

    res.setHeader('Cache-Control', isPartial ? 'no-store' : 'public, s-maxage=30, stale-while-revalidate=60');
    res.setHeader('X-Cache', isPartial ? 'BYPASS' : cacheStatus);

    return res.status(200).json({
      status: true,
      partial: isPartial,
      sources,
      allowed_groups: ALLOWED_PREFIXES,
      total: filtered.length,
      updated_at: new Date(updatedAt).toISOString(),
      data: filtered,
    });
  } catch (error) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(500).json({ status: false, error: 'Gagal mengambil data stok' });
  }
}
