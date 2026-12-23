const UPSTREAM_URL = 'https://apistokakrab.my.id/api.php';
const ALLOWED_PREFIXES = ['XDA', 'XLA', 'ARF', 'XM', 'KDA'];
const EXCLUDED_EXACT = new Set(['ARF55']);
const EXCLUDED_SUFFIX_REGEX = /[0-9][MA]$/i;

// Caching ringan di memori instance (30 detik) & timeout upstream (10 detik)
const CACHE_TTL_MS = 30 * 1000;
const FETCH_TIMEOUT_MS = 10 * 1000;

let memoryCache = {
  timestamp: 0,
  items: null,
};

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
}

function extractProductCode(item) {
  const inner = item?.data && typeof item.data === 'object' ? item.data : item;
  return String(
    inner?.id_grup || inner?.sku || inner?.kode || inner?.code || inner?.id || ''
  )
    .trim()
    .toUpperCase();
}

function isValidStrictItem(item) {
  const inner = item?.data && typeof item.data === 'object' ? item.data : item;
  if (!inner || typeof inner !== 'object') return false;

  const code = extractProductCode(item);
  if (!code) return false;

  // 1. Wajib masuk salah satu dari 5 grup yang diizinkan
  const isAllowedGroup = ALLOWED_PREFIXES.some((prefix) => code.startsWith(prefix));
  if (!isAllowedGroup) return false;

  // 2. Kecualikan ARF55 dan kode berakhiran [angka][M/A]
  if (EXCLUDED_EXACT.has(code) || EXCLUDED_SUFFIX_REGEX.test(code)) return false;

  // 3. Abaikan item kosong (stok 0 tanpa nama & deskripsi)
  const stock =
    inner.stok !== undefined
      ? inner.stok
      : inner.stock !== undefined
        ? inner.stock
        : (inner.qty ?? 0);
  const name = inner['Nama kuota'] || inner.Nama_kuota || inner.nama || inner.name || '';
  const desc = inner.deskripsi || null;

  if (stock == 0 && !desc && !String(name).trim()) return false;

  return true;
}

async function fetchUpstreamStrictItems() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(UPSTREAM_URL, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Upstream HTTP ${response.status}`);
    }

    const raw = await response.json();
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : [];

    // Filter ketat 5 grup & urutkan berdasarkan angka kode terkecil ke terbesar
    return list
      .filter(isValidStrictItem)
      .sort((a, b) => {
        const codeA = extractProductCode(a);
        const codeB = extractProductCode(b);
        const numA = parseInt(codeA.replace(/\D/g, ''), 10) || 0;
        const numB = parseInt(codeB.replace(/\D/g, ''), 10) || 0;
        if (numA === numB) return codeA.localeCompare(codeB);
        return numA - numB;
      });
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  setCorsHeaders(res);

  // Tangani CORS preflight request
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  // Hanya izinkan metode GET
  if (req.method !== 'GET') {
    return res.status(405).json({
      status: false,
      error: 'Method not allowed. Gunakan GET.',
    });
  }

  try {
    const idGrupParam = String(req.query.id_grup || '').trim().toUpperCase();
    const kodeProdukParam = String(req.query.kode_produk || '').trim().toUpperCase();

    const now = Date.now();
    const isCacheValid =
      Array.isArray(memoryCache.items) && now - memoryCache.timestamp < CACHE_TTL_MS;

    let baseItems;
    let cacheStatus = 'HIT';

    if (isCacheValid) {
      baseItems = memoryCache.items;
    } else {
      cacheStatus = 'MISS';
      baseItems = await fetchUpstreamStrictItems();
      memoryCache = {
        timestamp: now,
        items: baseItems,
      };
    }

    // Filter berdasarkan parameter query opsional (id_grup / kode_produk)
    let filtered = baseItems;

    if (idGrupParam) {
      filtered = filtered.filter((item) => extractProductCode(item).startsWith(idGrupParam));
    }

    if (kodeProdukParam) {
      filtered = filtered.filter((item) => {
        const code = extractProductCode(item);
        return code === kodeProdukParam || code.includes(kodeProdukParam);
      });
    }

    // Caching ringan di Vercel Edge CDN (30 detik fresh, 60 detik stale-while-revalidate)
    res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=60');
    res.setHeader('X-Cache', cacheStatus);

    return res.status(200).json({
      status: true,
      allowed_groups: ALLOWED_PREFIXES,
      total: filtered.length,
      updated_at: new Date(memoryCache.timestamp).toISOString(),
      data: filtered,
    });
  } catch (error) {
    // Jika upstream error tapi cache lama masih tersedia, jangan simpan cache error
    res.setHeader('Cache-Control', 'no-store');
    return res.status(500).json({
      status: false,
      error: 'Gagal mengambil data stok',
    });
  }
}
