async function fetchUpstreamStrictItems() {
  const [otherResult, xdaResult] = await Promise.allSettled([
    fetchJsonWithTimeout(UPSTREAM_URL),
    fetchJsonWithTimeout(XDA_UPSTREAM_URL),
  ]);

  const otherOk = otherResult.status === 'fulfilled';
  const xdaOk = xdaResult.status === 'fulfilled';

  // Jika kedua upstream gagal, lempar error agar ditangani status 500
  if (!otherOk && !xdaOk) {
    throw new Error('Semua upstream gagal diambil');
  }

  // 1. Proses grup non-XDA (XLA, ARF, XM, KDA) jika sukses
  let validOtherItems = [];
  if (otherOk) {
    const rawOther = otherResult.value;
    const otherList = Array.isArray(rawOther)
      ? rawOther
      : Array.isArray(rawOther?.data)
        ? rawOther.data
        : [];
    validOtherItems = otherList.filter(isValidNonXdaItem);
  }

  // 2. Proses grup XDA khusus dari /api/regulers jika sukses
  let validXdaItems = [];
  if (xdaOk) {
    const rawXda = xdaResult.value;
    const xdaList = Array.isArray(rawXda)
      ? rawXda
      : Array.isArray(rawXda?.data)
        ? rawXda.data
        : [];
    validXdaItems = xdaList.map(normalizeXdaItem).filter(Boolean);
  }

  // 3. Gabungkan dan urutkan berdasarkan angka kode terkecil ke terbesar
  const items = [...validXdaItems, ...validOtherItems].sort((a, b) => {
    const codeA = extractProductCode(a);
    const codeB = extractProductCode(b);
    const numA = parseInt(codeA.replace(/\D/g, ''), 10) || 0;
    const numB = parseInt(codeB.replace(/\D/g, ''), 10) || 0;
    if (numA === numB) return codeA.localeCompare(codeB);
    return numA - numB;
  });

  return {
    items,
    partial: !otherOk || !xdaOk,
    sources: {
      xda: xdaOk ? 'ok' : 'error',
      other: otherOk ? 'ok' : 'error',
    },
  };
}
