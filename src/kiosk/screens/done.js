/**
 * Layar Kiosk: Layar Selesai (Soft File & QR Galeri Web + Add-on Cetak Tambahan) (PRD F-20, F-30)
 * Menampilkan instruksi pengambilan cetakan, QR Code dinamis untuk galeri digital,
 * dan penawaran Add-on Cetak Tambahan (QRIS) bersebelahan secara responsif.
 */

import QRCode from 'qrcode';
import { api, getPhotoUrl, SERVER_ORIGIN } from '../../shared/api.js';
import { formatRupiah, preventDoubleClick } from '../../shared/ui.js';
import { TIMEOUTS, DEFAULTS } from '../../shared/constants.js';
import { printPhoto } from '../../shared/print.js';

export function createDoneScreen({
  session = null,
  sessionNo = '0001',
  galleryBaseUrl = '',
  compositeUrl = '',
  useAddon,
  onFinished
}) {
  let isMounted = false;
  let timerInterval = null;
  let isTimerPaused = false;
  let remainingSeconds = TIMEOUTS.DONE_SCREEN_SECONDS;

  // Add-on state
  let currentAddon = null;
  let selectedQty = 1;
  let activeOrder = null;
  let sseSource = null;
  let orderPollInterval = null;
  let qrisCountdownInterval = null;
  let qrisRemainingSeconds = 180;

  return {
    mount(container) {
      isMounted = true;

      // URL galeri untuk token sesi
      const token = session?.token || '';
      const fallbackOrigin = window?.location?.protocol === 'file:' ? SERVER_ORIGIN : (window?.location?.origin || SERVER_ORIGIN);
      const base = (galleryBaseUrl || fallbackOrigin).replace(/\/+$/, '');
      const galleryUrl = token ? `${base}/s/${token}` : '';

      container.innerHTML = `
        <div class="w-full min-h-screen bg-[#FAFAFA] flex flex-col items-center justify-center p-3 sm:p-5 md:p-8 select-none font-sans">
          <div class="card-sb max-w-5xl w-full flex flex-col items-center text-center p-4 sm:p-6 md:p-8 bg-white border border-[#E5E5E5] space-y-4 sm:space-y-6 my-auto">
            
            <!-- Badge Sesi Selesai -->
            <div class="chip-sb text-xs py-1 px-3 font-mono text-[#0A0A0A] bg-[#FAFAFA] border border-[#D4D4D8] uppercase tracking-wider">
              SESI SELESAI &bull; TERIMA KASIH
            </div>

            <!-- Pesan Utama -->
            <div class="space-y-1">
              <h1 class="text-h2 font-semibold text-[#0A0A0A] tracking-tight leading-tight uppercase">
                AMBIL HASIL CETAKANMU DI PRINTER!
              </h1>
              <p class="text-body-sm text-[#737373] max-w-xl mx-auto leading-relaxed">
                Foto utama Anda telah selesai dicetak. Silakan ambil lembaran cetak dari tray keluaran printer.
              </p>
            </div>

            <!-- Grid Dua Kolom Bersebelahan (Side-by-Side: QR Galeri & Add-on Cetak) -->
            <div id="done-grid-container" class="w-full grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 text-left items-stretch">
              
              <!-- Kolom Kiri: Galeri Digital (Soft File) -->
              <div class="border border-[#E5E5E5] bg-[#FAFAFA] p-4 sm:p-5 flex flex-col justify-between">
                <div>
                  <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E5E5] pb-3 mb-4">
                    <span class="font-mono text-xs uppercase tracking-wider text-[#737373]">NOMOR SESI:</span>
                    <span class="font-mono font-semibold text-base sm:text-lg text-[#0A0A0A] tracking-wider">#${sessionNo}</span>
                  </div>

                  <div class="flex flex-col sm:flex-row items-center gap-4">
                    <!-- QR Code Container -->
                    <div class="border border-[#E5E5E5] bg-white p-2 shrink-0 flex items-center justify-center w-[140px] h-[140px] sm:w-[150px] sm:h-[150px] shadow-none">
                      <img id="qr-image" src="" alt="QR Code Galeri" class="w-full h-full object-contain hidden" />
                      <div id="qr-loading" class="text-caption font-mono text-[#737373] text-center">
                        MEMBUAT QR...
                      </div>
                    </div>

                    <!-- Petunjuk Scan -->
                    <div class="space-y-2 text-center sm:text-left flex-1 min-w-0">
                      <div class="text-body-sm font-semibold uppercase text-[#0A0A0A]">
                        UNDUH SOFT FILE DIGITAL
                      </div>
                      <p class="text-caption text-[#737373] leading-relaxed">
                        Arahkan kamera HP Anda ke kode QR di samping untuk membuka halaman galeri privat. Anda dapat mengunduh foto komposit 4R dan foto satuan berkualitas tinggi tanpa perlu login.
                      </p>
                      ${galleryUrl ? `
                        <div class="pt-1">
                          <span class="font-mono text-[10px] text-[#737373] bg-white px-2 py-1 border border-[#E5E5E5] inline-block truncate max-w-full">
                            ${galleryUrl}
                          </span>
                        </div>
                      ` : ''}
                    </div>
                  </div>
                </div>

                <div class="mt-4 pt-3 border-t border-[#E5E5E5] flex items-center justify-between text-[11px] font-mono text-[#737373]">
                  <span>PENYIMPANAN: CLOUDFLARE R2</span>
                  <span class="text-[#16A34A] font-semibold">SIAP DIUNDUH</span>
                </div>
              </div>

              <!-- Kolom Kanan: Add-on Cetak Tambahan (QRIS) -->
              <div id="addon-column-wrapper" class="border border-[#E5E5E5] bg-[#FAFAFA] p-4 sm:p-5 flex flex-col justify-between">
                <div id="addon-content">
                  <div class="font-mono text-xs text-[#737373] py-8 text-center">
                    Memeriksa ketersediaan add-on cetak tambahan...
                  </div>
                </div>
              </div>

            </div>

            <!-- Countdown Timer & Tombol Selesai -->
            <div class="w-full flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 pt-2 border-t border-[#E5E5E5]">
              <div class="font-mono text-xs text-[#737373] flex items-center justify-center sm:justify-start gap-2">
                <span id="countdown-indicator" class="w-2 h-2 bg-[#2BB673] inline-block shrink-0"></span>
                <span>KEMBALI KE AWAL DALAM <strong id="done-countdown" class="text-xs font-semibold text-[#0A0A0A]">${remainingSeconds}</strong> DETIK</span>
              </div>

              <button
                id="btn-done-finish"
                class="btn-sb-primary btn-kiosk px-6 sm:px-8 text-xs font-mono uppercase tracking-wider w-full sm:w-auto cursor-pointer"
              >
                SELESAI SEKARANG &rarr;
              </button>
            </div>

          </div>
        </div>
      `;

      const countdownEl = container.querySelector('#done-countdown');
      const indicatorEl = container.querySelector('#countdown-indicator');
      const finishBtn = container.querySelector('#btn-done-finish');
      const qrImgEl = container.querySelector('#qr-image');
      const qrLoadingEl = container.querySelector('#qr-loading');
      const addonWrapper = container.querySelector('#addon-column-wrapper');
      const addonContent = container.querySelector('#addon-content');

      // 1. Render QR Code Galeri Digital
      if (galleryUrl) {
        QRCode.toDataURL(galleryUrl, {
          margin: 1,
          width: 150,
          color: { dark: '#0A0A0A', light: '#FFFFFF' }
        })
          .then((dataUrl) => {
            if (!isMounted) return;
            if (qrImgEl && qrLoadingEl) {
              qrImgEl.src = dataUrl;
              qrImgEl.classList.remove('hidden');
              qrLoadingEl.classList.add('hidden');
            }
          })
          .catch((err) => {
            console.warn('[DoneScreen] Gagal generate QR:', err);
            if (qrLoadingEl) qrLoadingEl.textContent = 'SCAN DI CETAKAN';
          });
      } else {
        if (qrLoadingEl) qrLoadingEl.textContent = 'SCAN DI CETAKAN';
      }

      // 2. Load Add-on status and active configuration
      initAddonSection();

      async function initAddonSection() {
        if (!addonContent || !isMounted) return;

        const hideAddonColumn = () => {
          if (addonWrapper) addonWrapper.classList.add('hidden');
          const gridContainer = container.querySelector('#done-grid-container');
          if (gridContainer) {
            gridContainer.className = 'w-full max-w-xl mx-auto';
          }
        };

        try {
          // Cek apakah sesi ini sudah pernah membeli add-on sebelumnya
          if (session?.id) {
            const existingRes = await api.getSessionAddon(session.id).catch(() => ({}));
            if (existingRes?.data && (existingRes.data.status === 'lunas' || existingRes.data.status === 'dicetak')) {
              renderAddonCompletedState(existingRes.data.jumlah, true);
              return;
            }
          }

          // Cek apakah opsi add-on diaktifkan untuk sesi/event/standby saat ini
          let shouldShowAddon = typeof useAddon === 'boolean' ? useAddon : undefined;
          if (shouldShowAddon === undefined && session?.gunakan_addon !== undefined) {
            shouldShowAddon = Number(session.gunakan_addon) === 1;
          }
          if (shouldShowAddon === undefined) {
            const activeEventRes = await api.getActiveEvent().catch(() => ({ data: null }));
            if (activeEventRes?.data) {
              shouldShowAddon = Number(activeEventRes.data.gunakan_addon) === 1;
            } else {
              const settingsRes = await api.getSettings().catch(() => ({ data: {} }));
              const flag = settingsRes?.data?.enable_addons;
              shouldShowAddon = flag !== '0' && flag !== 'false';
            }
          }

          if (!shouldShowAddon) {
            hideAddonColumn();
            return;
          }

          // Ambil add-on aktif
          const res = await api.getAddons(true);
          const activeList = res.success && Array.isArray(res.data) ? res.data : [];

          if (activeList.length === 0) {
            // Jika tidak ada item add-on yang tersedia, sembunyikan kolom kanan
            hideAddonColumn();
            return;
          }

          currentAddon = activeList[0];
          selectedQty = 1;
          renderAddonOfferState();
        } catch (err) {
          console.warn('[DoneScreen] Gagal memuat add-on:', err);
          hideAddonColumn();
        }
      }

      // Render State Awal: Penawaran & Selector Lembar (Quantity Stepper)
      function renderAddonOfferState() {
        if (!addonContent || !currentAddon || !isMounted) return;

        const maxQty = currentAddon.max_kuota || 5;
        const totalHarga = selectedQty * currentAddon.harga_satuan;

        addonContent.innerHTML = `
          <div class="space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E5E5] pb-3">
              <span class="font-mono text-xs uppercase tracking-wider text-[#737373]">CETAK TAMBAHAN:</span>
              <span class="chip-sb border border-[#0A0A0A] bg-white text-[#0A0A0A] font-mono font-semibold text-xs">
                ${formatRupiah(currentAddon.harga_satuan)} / LBR
              </span>
            </div>

            <div class="flex items-start gap-4">
              <!-- Thumbnail Pratinjau Foto -->
              ${
                compositeUrl
                  ? `
                  <div class="w-16 h-24 border border-[#E5E5E5] bg-white p-0.5 shrink-0 overflow-hidden relative">
                    <img src="${compositeUrl}" alt="Preview" class="w-full h-full object-cover" />
                    <div class="absolute bottom-0 right-0 bg-[#0A0A0A] text-[#FAFAFA] text-[8px] font-mono px-1">4R</div>
                  </div>
                `
                  : ''
              }

              <div class="space-y-1 flex-1 min-w-0">
                <h3 class="text-body-sm font-semibold uppercase text-[#0A0A0A]">
                  ${currentAddon.nama || 'CETAK FOTO TAMBAHAN 4R'}
                </h3>
                <p class="text-caption text-[#737373] leading-relaxed">
                  Ingin lembar ekstra untuk teman atau keluarga? Dapatkan cetakan tambahan berkualitas tinggi tanpa perlu foto ulang.
                </p>
              </div>
            </div>

            <!-- Selector Jumlah Lembar (Quantity Stepper) -->
            <div class="border border-[#E5E5E5] bg-white p-3 space-y-2">
              <div class="flex items-center justify-between text-caption font-mono uppercase text-[#737373]">
                <span>PILIH JUMLAH LEMBAR:</span>
                <span>MAKS. ${maxQty} LEMBAR</span>
              </div>

              <div class="flex items-stretch gap-2">
                <button
                  id="btn-qty-minus"
                  type="button"
                  class="btn-sb-secondary min-h-[56px] w-14 flex items-center justify-center font-mono font-bold text-lg select-none cursor-pointer ${
                    selectedQty <= 1 ? 'opacity-40 cursor-not-allowed' : ''
                  }"
                  ${selectedQty <= 1 ? 'disabled' : ''}
                >
                  &minus;
                </button>

                <div class="flex-1 min-h-[56px] border border-[#0A0A0A] bg-[#FAFAFA] flex items-center justify-center font-mono font-bold text-base sm:text-lg text-[#0A0A0A]">
                  <span id="qty-display">${selectedQty} LEMBAR</span>
                </div>

                <button
                  id="btn-qty-plus"
                  type="button"
                  class="btn-sb-secondary min-h-[56px] w-14 flex items-center justify-center font-mono font-bold text-lg select-none cursor-pointer ${
                    selectedQty >= maxQty ? 'opacity-40 cursor-not-allowed' : ''
                  }"
                  ${selectedQty >= maxQty ? 'disabled' : ''}
                >
                  &#43;
                </button>
              </div>

              <!-- Total Kalkulasi -->
              <div class="pt-2 border-t border-[#E5E5E5] flex items-center justify-between font-mono text-xs">
                <span class="text-[#737373] uppercase">TOTAL PEMBAYARAN:</span>
                <span id="addon-total-price" class="font-bold text-sm text-[#0A0A0A]">
                  ${formatRupiah(totalHarga)}
                </span>
              </div>
            </div>

            <!-- Tombol Pesan Add-on (CTA) -->
            <button
              id="btn-order-addon"
              type="button"
              class="btn-sb-primary btn-kiosk w-full min-h-[60px] py-3 text-xs font-mono uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer"
            >
              PESAN ${selectedQty} LEMBAR (${formatRupiah(totalHarga)}) &rarr;
            </button>

            <p class="text-[10px] font-mono text-[#737373] text-center uppercase tracking-wide">
              &bull; 1 KALI KESEMPATAN PEMESANAN PER SESI &bull;
            </p>
          </div>
        `;

        // Pasang event listener Stepper
        const minusBtn = addonContent.querySelector('#btn-qty-minus');
        const plusBtn = addonContent.querySelector('#btn-qty-plus');
        const orderBtn = addonContent.querySelector('#btn-order-addon');

        minusBtn?.addEventListener('click', () => {
          if (selectedQty > 1) {
            selectedQty -= 1;
            renderAddonOfferState();
          }
        });

        plusBtn?.addEventListener('click', () => {
          if (selectedQty < maxQty) {
            selectedQty += 1;
            renderAddonOfferState();
          }
        });

        if (orderBtn) {
          orderBtn.addEventListener(
            'click',
            preventDoubleClick(orderBtn, handleStartAddonOrder, 'MEMBUAT QRIS...')
          );
        }
      }

      // Handler Memulai Order Add-on & Generate QRIS
      async function handleStartAddonOrder() {
        if (!session?.id || !currentAddon) return;

        // 1. Jeda timer hitung mundur layar selesai agar customer tidak terputus saat scan
        pauseAutoReturnTimer();

        try {
          const res = await api.createAddonOrder({
            sessionId: session.id,
            addonId: currentAddon.id,
            jumlah: selectedQty
          });

          if (!res.success || !res.data) {
            throw new Error(res.error || 'Gagal membuat transaksi add-on');
          }

          activeOrder = res.data;
          renderAddonQrisState(activeOrder);
        } catch (err) {
          alert(`Gagal membuat pesanan add-on: ${err.message}`);
          resumeAutoReturnTimer();
        }
      }

      // Render State Pembayaran: QRIS & Countdown 3 Menit
      async function renderAddonQrisState(order) {
        if (!addonContent || !isMounted) return;

        qrisRemainingSeconds = TIMEOUTS.PAYMENT_SECONDS || 180;

        addonContent.innerHTML = `
          <div class="space-y-4">
            <div class="flex items-center justify-between border-b border-[#E5E5E5] pb-3">
              <span class="font-mono text-xs uppercase tracking-wider text-[#737373]">BAYAR VIA QRIS:</span>
              <span class="chip-sb bg-[#0A0A0A] text-[#FAFAFA] font-mono text-xs animate-pulse">
                MENUNGGU BAYAR
              </span>
            </div>

            <div class="flex flex-col sm:flex-row items-center gap-4">
              <!-- QRIS Code Container -->
              <div class="border border-[#0A0A0A] bg-white p-2 shrink-0 flex items-center justify-center w-[150px] h-[150px]">
                <img id="addon-qris-img" src="" alt="QRIS Addon" class="w-full h-full object-contain hidden" />
                <div id="addon-qris-loading" class="text-caption font-mono text-[#737373] text-center">
                  MEMUAT QRIS...
                </div>
              </div>

              <!-- Info & Nominal -->
              <div class="space-y-2 text-center sm:text-left flex-1 min-w-0">
                <div class="font-mono text-base font-bold text-[#0A0A0A]">
                  ${formatRupiah(order.nominal)}
                </div>
                <p class="text-caption text-[#737373]">
                  Scan kode QRIS di samping menggunakan GoPay, OVO, Dana, BCA, atau aplikasi perbankan Anda untuk mencetak <strong>${order.jumlah} lembar tambahan</strong>.
                </p>
                <div class="font-mono text-xs text-[#DC2626]">
                  WAKTU PEMBAYARAN: <span id="qris-countdown">${qrisRemainingSeconds}</span> DETIK
                </div>
              </div>
            </div>

            <!-- Tombol Batalkan Pesanan Add-on -->
            <button
              id="btn-cancel-addon-order"
              type="button"
              class="btn-sb-secondary w-full py-2.5 text-xs font-mono uppercase tracking-wider cursor-pointer"
            >
              BATALKAN PESANAN CETAK TAMBAHAN
            </button>
          </div>
        `;

        const qrisImgEl = addonContent.querySelector('#addon-qris-img');
        const qrisLoadingEl = addonContent.querySelector('#addon-qris-loading');
        const qrisCountdownEl = addonContent.querySelector('#qris-countdown');
        const cancelBtn = addonContent.querySelector('#btn-cancel-addon-order');

        // Render QR Image
        const qrString = order.qr_string || order.qr_url;
        if (qrString) {
          if (order.qr_url && order.qr_url.startsWith('data:image')) {
            if (qrisImgEl && qrisLoadingEl) {
              qrisImgEl.src = order.qr_url;
              qrisImgEl.classList.remove('hidden');
              qrisLoadingEl.classList.add('hidden');
            }
          } else {
            QRCode.toDataURL(qrString, {
              margin: 1,
              width: 150,
              color: { dark: '#0A0A0A', light: '#FFFFFF' }
            })
              .then((dataUrl) => {
                if (!isMounted) return;
                if (qrisImgEl && qrisLoadingEl) {
                  qrisImgEl.src = dataUrl;
                  qrisImgEl.classList.remove('hidden');
                  qrisLoadingEl.classList.add('hidden');
                }
              })
              .catch((err) => {
                console.warn('[Addon QR] Gagal membuat QRIS:', err);
              });
          }
        }

        // Cancel Listener
        cancelBtn?.addEventListener('click', async () => {
          stopAddonListeners();
          try {
            await api.cancelAddonOrder(order.order_id);
          } catch (e) {
            // ignore
          }
          activeOrder = null;
          resumeAutoReturnTimer();
          renderAddonOfferState();
        });

        // Hitung Mundur QRIS (3 Menit)
        if (qrisCountdownInterval) clearInterval(qrisCountdownInterval);
        qrisCountdownInterval = setInterval(() => {
          if (!isMounted) return;
          qrisRemainingSeconds -= 1;
          if (qrisCountdownEl) qrisCountdownEl.textContent = qrisRemainingSeconds;

          if (qrisRemainingSeconds <= 0) {
            stopAddonListeners();
            alert('Waktu pembayaran QRIS cetak tambahan telah habis.');
            activeOrder = null;
            resumeAutoReturnTimer();
            renderAddonOfferState();
          }
        }, 1000);

        // Mulai Polling & SSE Listener untuk mendeteksi lunas
        startAddonPaymentListeners(order);
      }

      // Listener Status Pembayaran Add-on (SSE + Polling)
      function startAddonPaymentListeners(order) {
        stopAddonListeners();

        // 1. SSE Listener
        if (typeof EventSource !== 'undefined') {
          try {
            sseSource = new EventSource(`http://localhost:${DEFAULTS.SERVER_PORT}/api/sse`);
            sseSource.addEventListener('addon_paid', (event) => {
              try {
                const data = JSON.parse(event.data);
                if (data.orderId === order.order_id || data.sessionId === session?.id) {
                  handlePaymentSuccess(order);
                }
              } catch (e) {
                // ignore
              }
            });
          } catch (e) {
            // fallback to polling
          }
        }

        // 2. Fallback Polling setiap 2.5 detik
        orderPollInterval = setInterval(async () => {
          if (!isMounted) return;
          try {
            const statusRes = await api.getAddonOrderStatus(order.order_id);
            if (statusRes.success && (statusRes.data.payment_status === 'lunas' || statusRes.data.order_status === 'lunas')) {
              handlePaymentSuccess(order);
            } else if (statusRes.data?.payment_status === 'gagal' || statusRes.data?.payment_status === 'batal') {
              stopAddonListeners();
              alert('Pembayaran add-on tidak berhasil atau dibatalkan.');
              resumeAutoReturnTimer();
              renderAddonOfferState();
            }
          } catch (err) {
            // ignore network jitter
          }
        }, TIMEOUTS.PAYMENT_POLL_INTERVAL_MS || 2500);
      }

      function stopAddonListeners() {
        if (qrisCountdownInterval) {
          clearInterval(qrisCountdownInterval);
          qrisCountdownInterval = null;
        }
        if (orderPollInterval) {
          clearInterval(orderPollInterval);
          orderPollInterval = null;
        }
        if (sseSource) {
          sseSource.close();
          sseSource = null;
        }
      }

      // Handler Ketika Pembayaran Lunas
      async function handlePaymentSuccess(order) {
        stopAddonListeners();
        renderAddonPrintingState(order);

        // Eksekusi Silent Print untuk Lembaran Ekstra via printPhoto
        const qtyToPrint = order.jumlah || selectedQty || 1;
        let finalCompositeUrl = compositeUrl;

        // Jika compositeUrl tidak ada di memori, ambil dari endpoint foto sesi
        if (!finalCompositeUrl && session?.id) {
          try {
            const photosRes = await api.getSessionPhotos(session.id);
            const compPhoto = photosRes.data?.photos?.find((p) => p.urutan === 0 || p.tipe === 'composite');
            if (compPhoto) {
              finalCompositeUrl = getPhotoUrl(compPhoto.path_file);
            }
          } catch (err) {
            console.warn('[Addon Print] Gagal mengambil foto komposit sesi:', err);
          }
        }

        try {
          console.log(`[Addon Print] Memulai cetak ${qtyToPrint} lembar tambahan via printPhoto...`);
          const printResult = await printPhoto({
            compositeUrl: finalCompositeUrl,
            copies: qtyToPrint
          });
          console.log('[Addon Print] Hasil cetak add-on:', printResult);
        } catch (printErr) {
          console.error('[Addon Print] Error saat mencetak salinan tambahan:', printErr);
        }

        // Update status order menjadi dicetak di server
        try {
          await api.markAddonPrinted(order.order_id);
        } catch (e) {
          // ignore
        }

        // Tampilkan State Selesai & Kunci Add-on (Tanpa Repeat Order)
        setTimeout(() => {
          renderAddonCompletedState(qtyToPrint);
        }, 1500);
      }

      // Render State Sedang Mencetak
      function renderAddonPrintingState(order) {
        if (!addonContent || !isMounted) return;

        addonContent.innerHTML = `
          <div class="space-y-4 py-4 text-center">
            <div class="chip-sb text-xs py-1 px-3 font-mono text-[#16A34A] bg-[#16A34A]/10 border border-[#16A34A]/40 uppercase tracking-wider inline-block">
              PEMBAYARAN DITERIMA LUNAS
            </div>

            <h3 class="text-body font-semibold uppercase text-[#0A0A0A]">
              SEDANG MENCETAK ${order.jumlah || selectedQty} SALINAN TAMBAHAN...
            </h3>

            <p class="text-caption text-[#737373] max-w-sm mx-auto">
              Mohon tunggu, printer sedang mengeluarkan lembaran foto ekstra Anda. Jangan matikan printer.
            </p>

            <div class="w-full h-1.5 bg-[#E5E5E5] overflow-hidden relative my-3">
              <div class="h-full bg-[#0A0A0A] animate-pulse w-full"></div>
            </div>

            <div class="font-mono text-xs text-[#737373] uppercase tracking-wider">
              MEMPROSES SPOOLER PRINTER...
            </div>
          </div>
        `;
      }

      // Render State Selesai: Dikunci (No Repeat Order)
      function renderAddonCompletedState(qty = 1, alreadyDone = false) {
        if (!addonContent || !isMounted) return;

        addonContent.innerHTML = `
          <div class="space-y-4 py-3 text-left">
            <div class="flex items-center justify-between border-b border-[#E5E5E5] pb-3">
              <span class="font-mono text-xs uppercase tracking-wider text-[#737373]">STATUS ADD-ON:</span>
              <span class="chip-sb border border-[#16A34A]/40 text-[#16A34A] bg-[#16A34A]/10 font-mono font-semibold text-xs">
                SELESAI DICETAK
              </span>
            </div>

            <div class="border border-[#16A34A]/30 bg-[#16A34A]/5 p-4 space-y-2">
              <div class="flex items-center gap-2 text-body-sm font-semibold uppercase text-[#0A0A0A]">
                <span class="w-2.5 h-2.5 bg-[#16A34A] inline-block shrink-0"></span>
                <span>CETAKAN TAMBAHAN TELAH SELESAI (${qty} LEMBAR)</span>
              </div>
              <p class="text-caption text-[#737373] leading-relaxed">
                ${
                  alreadyDone
                    ? 'Sesi ini telah menyelesaikan pemesanan cetak foto ekstra.'
                    : 'Lembaran cetak ekstra Anda telah selesai diproses oleh printer. Silakan ambil di tray printer.'
                }
              </p>
            </div>

            <div class="p-3 border border-[#E5E5E5] bg-white font-mono text-[11px] text-[#737373] text-center uppercase tracking-wide">
              &bull; TERIMA KASIH TELAH MENGGUNAKAN LAYANAN KAMI &bull;
            </div>
          </div>
        `;

        // Reset hitung mundur ke awal dan jalankan kembali
        remainingSeconds = TIMEOUTS.DONE_SCREEN_SECONDS;
        resumeAutoReturnTimer();
      }

      // Manajemen Pause / Resume Timer Layar Selesai
      function pauseAutoReturnTimer() {
        isTimerPaused = true;
        if (countdownEl) countdownEl.textContent = 'DIJEDA';
        if (indicatorEl) {
          indicatorEl.className = 'w-2 h-2 bg-[#CA8A04] inline-block shrink-0';
        }
      }

      function resumeAutoReturnTimer() {
        isTimerPaused = false;
        if (countdownEl) countdownEl.textContent = remainingSeconds;
        if (indicatorEl) {
          indicatorEl.className = 'w-2 h-2 bg-[#2BB673] inline-block shrink-0';
        }
      }

      // Handle Tombol Selesai
      const handleFinish = () => {
        if (!isMounted) return;
        isMounted = false;
        if (timerInterval) clearInterval(timerInterval);
        stopAddonListeners();
        if (typeof onFinished === 'function') {
          onFinished();
        }
      };

      finishBtn?.addEventListener('click', handleFinish);

      // Mulai hitung mundur auto-return layar selesai
      timerInterval = setInterval(() => {
        if (!isMounted || isTimerPaused) return;
        remainingSeconds -= 1;
        if (countdownEl) {
          countdownEl.textContent = remainingSeconds;
        }

        if (remainingSeconds <= 0) {
          handleFinish();
        }
      }, 1000);
    },

    unmount() {
      isMounted = false;
      if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
      }
      if (qrisCountdownInterval) {
        clearInterval(qrisCountdownInterval);
        qrisCountdownInterval = null;
      }
      if (orderPollInterval) {
        clearInterval(orderPollInterval);
        orderPollInterval = null;
      }
      if (sseSource) {
        sseSource.close();
        sseSource = null;
      }
    }
  };
}
