/**
 * Unified Photobooth Print Helper
 * PRD Reference: F-12 (Automated 4R silent print & copies per session)
 * Manages off-screen DOM print container, image decoding, and silent printing
 */

/**
 * Executes photo printing by preparing the print DOM, ensuring images are loaded,
 * and dispatching to Electron printSilent or browser print fallback.
 *
 * @param {Object} options
 * @param {string} options.compositeUrl - Data URL (base64) or URL of composite image
 * @param {number} [options.copies=1] - Number of copies/pages to print
 * @param {string} [options.printerName] - Specific printer device name (optional)
 * @returns {Promise<{ success: boolean, error?: string }>}
 */
export async function printPhoto({
  compositeUrl,
  copies = 1,
  printerName = null
} = {}) {
  if (!compositeUrl || typeof compositeUrl !== 'string' || !compositeUrl.trim()) {
    console.error('[Print] compositeUrl kosong atau tidak valid.');
    return { success: false, error: 'Gambar komposit kosong atau tidak valid' };
  }

  const validCopies = Math.max(1, parseInt(copies, 10) || 1);

  // 1. Bersihkan kontainer print sebelumnya jika masih ada di DOM
  const existing = typeof document !== 'undefined' ? document.getElementById('photobooth-print-container') : null;
  if (existing) {
    existing.remove();
  }

  // 2. Buat kontainer cetak off-screen di document.body
  let printContainer = null;
  if (typeof document !== 'undefined' && document.body) {
    printContainer = document.createElement('div');
    printContainer.id = 'photobooth-print-container';

    // Render N lembar .print-page sesuai PRD F-12
    let pagesHtml = '';
    for (let i = 0; i < validCopies; i++) {
      pagesHtml += `
        <div class="print-page">
          <img src="${compositeUrl}" alt="Cetak Salinan ${i + 1}" />
        </div>
      `;
    }
    printContainer.innerHTML = pagesHtml;
    document.body.appendChild(printContainer);

    // 3. Pastikan seluruh elemen gambar telah selesai dimuat/didecode browser
    const images = Array.from(printContainer.querySelectorAll('img'));
    await Promise.all(
      images.map((img) => {
        if (img.complete && img.naturalWidth > 0) return Promise.resolve();
        return new Promise((resolve) => {
          if (typeof img.decode === 'function') {
            img.decode().then(resolve).catch(resolve);
          } else {
            img.onload = () => resolve();
            img.onerror = () => resolve();
          }
        });
      })
    );

    // Beri jeda singkat agar layout engine selesai meraster elemen
    await new Promise((r) => setTimeout(r, 150));
  }

  // 4. Ambil printer terpilih jika ada di pengaturan
  let chosenPrinter = printerName;
  if (!chosenPrinter && typeof localStorage !== 'undefined') {
    chosenPrinter = localStorage.getItem('selected_printer_name') || undefined;
  }

  let result = { success: true };

  try {
    if (typeof window !== 'undefined' && window.photobooth?.printSilent) {
      console.log(`[Print] Memanggil printSilent (${validCopies} lembar, printer: ${chosenPrinter || 'default'})...`);
      const electronRes = await window.photobooth.printSilent({
        copies: 1, // PRD F-12: Salinan dirender sebagai N halaman CSS, driver copies = 1
        deviceName: chosenPrinter || undefined,
        margins: { marginType: 'none' },
        color: true,
        printBackground: true
      });
      if (electronRes && electronRes.success === false) {
        result = { success: false, error: electronRes.error };
      }
    } else if (typeof window !== 'undefined' && typeof window.print === 'function') {
      console.log(`[Print] Fallback window.print() (${validCopies} lembar)...`);
      window.print();
    }
  } catch (err) {
    console.error('[Print] Gagal memicu print:', err);
    result = { success: false, error: err.message };
  } finally {
    // 5. Beri tenggang waktu agar spooler printer selesai membaca DOM sebelum kontainer dihapus
    if (printContainer) {
      setTimeout(() => {
        if (printContainer && printContainer.parentNode) {
          printContainer.remove();
        }
      }, 3500);
    }
  }

  return result;
}
