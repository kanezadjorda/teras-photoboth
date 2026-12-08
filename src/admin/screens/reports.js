import { api, getPhotoUrl } from '../../shared/api.js';
import { pageHeader, formatRupiah } from '../ui-helpers.js';
import { printPhoto } from '../../shared/print.js';
import { REPORT_PAGINATION } from '../../shared/constants.js';
import {
  buildPaginationMeta,
  formatWibDateTime,
  getVisiblePages,
  getWibTodayString
} from '../../shared/pagination.js';
import QRCode from 'qrcode';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function createReportsScreen() {
  let container = null;
  let isReprinting = false;
  let dropdownMenuEl = null;
  let historyRequestSeq = 0;
  let searchDebounceTimer = null;
  let refreshDebounceTimer = null;

  const state = {
    eventId: '',
    page: REPORT_PAGINATION.DEFAULT_PAGE,
    limit: REPORT_PAGINATION.DEFAULT_LIMIT,
    search: '',
    paymentStatus: 'all',
    dateRange: 'all',
    date: ''
  };

  function hasActiveTableFilters() {
    return Boolean(state.search || state.paymentStatus !== 'all' || state.dateRange !== 'all');
  }

  function syncFilterControls(el) {
    if (!el) return;
    const searchInput = el.querySelector('#input-report-search');
    const paySelect = el.querySelector('#select-report-payment-status');
    const dateRangeSelect = el.querySelector('#select-report-date-range');
    const dateInput = el.querySelector('#input-report-date');
    const limitSelect = el.querySelector('#select-report-limit');
    const resetBtn = el.querySelector('#btn-reset-report-filters');

    if (searchInput && searchInput.value !== state.search) searchInput.value = state.search;
    if (paySelect) paySelect.value = state.paymentStatus;
    if (dateRangeSelect) dateRangeSelect.value = state.dateRange;
    if (dateInput) {
      dateInput.value = state.date;
      dateInput.classList.toggle('hidden', state.dateRange !== 'custom');
    }
    if (limitSelect) limitSelect.value = String(state.limit);
    if (resetBtn) resetBtn.classList.toggle('hidden', !hasActiveTableFilters());
  }

  function closeDropdown() {
    if (dropdownMenuEl) {
      dropdownMenuEl.classList.add('hidden');
      dropdownMenuEl.innerHTML = '';
      dropdownMenuEl.removeAttribute('data-active-session');
    }
  }

  function handleDocumentClick(e) {
    if (!dropdownMenuEl) return;
    if (!e.target.closest('#reports-dropdown-menu') && !e.target.closest('.btn-action-trigger')) {
      closeDropdown();
    }
  }

  async function loadEventFilter(el) {
    const select = el.querySelector('#select-report-event');
    if (!select) return;
    try {
      const res = await api.getEvents();
      if (!res.success || !res.data) return;
      const currentVal = state.eventId || select.value || '';
      const options = [
        '<option value="">SEMUA EVENT</option>',
        ...res.data.map(
          (e) =>
            `<option value="${escapeHtml(e.id)}" ${e.id === currentVal ? 'selected' : ''}>${escapeHtml(e.nama)}${e.aktif ? ' [AKTIF]' : ''}</option>`
        )
      ];
      select.innerHTML = options.join('');
      select.value = currentVal;
    } catch (err) {
      console.warn('Gagal memuat filter event:', err.message);
    }
  }

  async function loadDailyReport() {
    if (!container) return;
    try {
      const res = await api.getDailyReport(state.eventId);
      if (!res.success || !res.data || !container) return;
      const { today, all_time } = res.data;

      const todaySessionsEl = container.querySelector('#report-today-sessions');
      const todayPaidEl = container.querySelector('#report-today-paid');
      const todayRevenueEl = container.querySelector('#report-today-revenue');

      const alltimeSessionsEl = container.querySelector('#report-alltime-sessions');
      const alltimePaidEl = container.querySelector('#report-alltime-paid');
      const alltimeRevenueEl = container.querySelector('#report-alltime-revenue');

      if (todaySessionsEl) todaySessionsEl.textContent = `${today.total_sessions} SESI`;
      if (todayPaidEl) todayPaidEl.textContent = `${today.paid_sessions} LUNAS`;
      if (todayRevenueEl) todayRevenueEl.textContent = formatRupiah(today.revenue);

      if (alltimeSessionsEl) alltimeSessionsEl.textContent = `${all_time.total_sessions} SESI`;
      if (alltimePaidEl) alltimePaidEl.textContent = `${all_time.paid_sessions} LUNAS`;
      if (alltimeRevenueEl) alltimeRevenueEl.textContent = formatRupiah(all_time.revenue);
    } catch (err) {
      console.warn('Gagal memuat laporan harian:', err.message);
    }
  }

  function renderPagination(meta) {
    if (!container) return;
    const summaryEl = container.querySelector('#history-pagination-summary');
    const controlsEl = container.querySelector('#history-pagination-controls');

    if (summaryEl) {
      summaryEl.textContent =
        meta.total === 0
          ? '0 TRANSAKSI'
          : `MENAMPILKAN ${meta.start_item}–${meta.end_item} DARI ${meta.total} TRANSAKSI`;
    }

    if (!controlsEl) return;

    if (meta.total_pages <= 1) {
      controlsEl.innerHTML = '';
      return;
    }

    const pages = getVisiblePages(meta.page, meta.total_pages);
    const navBtnBase =
      'px-2.5 py-1.5 border font-mono text-[11px] uppercase tracking-wider transition-colors';
    const enabledClass = 'bg-white text-[#0A0A0A] border-[#D4D4D8] hover:border-[#0A0A0A] cursor-pointer';
    const disabledClass = 'bg-[#F4F4F5] text-[#A1A1AA] border-[#E5E5E5] cursor-not-allowed';

    const prevBtn = `<button type="button" data-page="${meta.page - 1}" ${meta.has_prev ? '' : 'disabled'} class="${navBtnBase} ${meta.has_prev ? enabledClass : disabledClass}">← SEBELUMNYA</button>`;

    const pageBtns = pages
      .map((item) => {
        if (item === '...') {
          return '<span class="px-1.5 text-[#737373] select-none">...</span>';
        }
        const isCurrent = item === meta.page;
        const btnClass = isCurrent
          ? 'bg-[#0A0A0A] text-[#FAFAFA] border-[#0A0A0A] font-semibold cursor-default'
          : enabledClass;
        return `<button type="button" data-page="${item}" ${isCurrent ? 'aria-current="page"' : ''} class="min-w-[32px] px-2 py-1.5 border font-mono text-[11px] transition-colors ${btnClass}">${item}</button>`;
      })
      .join('');

    const nextBtn = `<button type="button" data-page="${meta.page + 1}" ${meta.has_next ? '' : 'disabled'} class="${navBtnBase} ${meta.has_next ? enabledClass : disabledClass}">BERIKUTNYA →</button>`;

    controlsEl.innerHTML = `${prevBtn}${pageBtns}${nextBtn}`;
  }

  async function loadHistory() {
    if (!container) return;
    const tableBody = container.querySelector('#history-table-body');
    if (!tableBody) return;

    const reqId = ++historyRequestSeq;

    try {
      const res = await api.getHistory({
        eventId: state.eventId,
        page: state.page,
        limit: state.limit,
        search: state.search,
        paymentStatus: state.paymentStatus,
        dateRange: state.dateRange,
        date: state.date
      });

      if (reqId !== historyRequestSeq || !container) return;

      if (!res.success || !Array.isArray(res.data)) {
        tableBody.innerHTML = `
          <tr>
            <td colspan="8" class="p-4 text-center text-raw-error font-body">Gagal memuat riwayat transaksi</td>
          </tr>
        `;
        renderPagination(buildPaginationMeta({ page: 1, limit: state.limit, total: 0 }));
        return;
      }

      const rows = res.data;
      const meta =
        res.meta ||
        buildPaginationMeta({
          page: state.page,
          limit: state.limit,
          total: rows.length
        });

      if (rows.length === 0 && meta.total > 0 && meta.total_pages >= 1 && state.page > meta.total_pages) {
        state.page = meta.total_pages;
        return loadHistory();
      }

      renderPagination(meta);

      if (rows.length === 0) {
        const emptyText = hasActiveTableFilters()
          ? 'Tidak ada transaksi yang cocok dengan filter saat ini'
          : 'Belum ada riwayat transaksi sesi';
        tableBody.innerHTML = `
          <tr>
            <td colspan="8" class="p-6 text-center text-black/60 font-body">${emptyText}</td>
          </tr>
        `;
        return;
      }

      tableBody.innerHTML = rows
        .map((r) => {
          const sessionNo = escapeHtml(r.formatted_session_no || String(r.session_no).padStart(4, '0'));
          const eventName = escapeHtml(r.event_nama || 'Event Reguler');
          const dateStr = escapeHtml(formatWibDateTime(r.dibuat_pada));
          const templateName = escapeHtml(r.template_nama || 'Belum Dipilih');
          const nominalStr = formatRupiah(r.nominal);
          const addonBadge =
            r.addon_count > 0
              ? `<span class="inline-block border border-[#0A0A0A] bg-[#0A0A0A] text-[#FAFAFA] text-[9px] font-mono px-1.5 py-0.5 uppercase tracking-wider ml-1.5 align-middle" title="Termasuk pembayaran Add-on">+ADD-ON</span>`
              : '';

          let sessionBadge = 'chip-sb border border-[#E5E5E5] text-[#737373]';
          if (r.session_status === 'done')
            sessionBadge = 'chip-sb border border-[#2BB673]/40 text-[#0A0A0A] bg-[#2BB673]/10';
          else if (r.session_status === 'cancelled')
            sessionBadge = 'chip-sb border border-[#E5484D]/40 text-[#E5484D] bg-[#E5484D]/10';
          else if (r.session_status === 'capturing' || r.session_status === 'reviewing')
            sessionBadge = 'chip-sb border border-[#FFD166]/40 text-[#0A0A0A] bg-[#FFD166]/10';

          let payBadge = 'chip-sb border border-[#E5E5E5] text-[#737373]';
          let payLabel = r.payment_status || '-';
          if (r.payment_status === 'lunas' || r.payment_status === 'paid') {
            payBadge = 'chip-sb border border-[#2BB673]/40 text-[#0A0A0A] bg-[#2BB673]/10';
          } else if (r.payment_status === 'paket_event') {
            payBadge = 'chip-sb border border-[#2BB673]/40 text-[#0A0A0A] bg-[#2BB673]/10';
            payLabel = 'PAKET EVENT';
          } else if (
            r.payment_status === 'batal' ||
            r.payment_status === 'gagal' ||
            r.payment_status === 'failed' ||
            r.payment_status === 'expired' ||
            r.payment_status === 'cancelled'
          ) {
            payBadge = 'chip-sb border border-[#E5484D]/40 text-[#E5484D] bg-[#E5484D]/10';
          } else if (
            r.payment_status === 'menunggu' ||
            r.payment_status === 'unpaid' ||
            r.payment_status === 'pending'
          ) {
            payBadge = 'chip-sb border border-[#FFD166]/40 text-[#0A0A0A] bg-[#FFD166]/10';
          }

          const galleryUrl = r.gallery_url || (r.token ? `${window.location.origin}/s/${r.token}` : '');
          const canReprint = Boolean(r.composite_file || r.composite_path);

          const actionDropdownBtn = `
            <button type="button" 
              class="btn-action-trigger border border-[#0A0A0A] bg-white hover:bg-[#0A0A0A] hover:text-[#FAFAFA] text-[#0A0A0A] px-2.5 py-1 text-[11px] font-mono font-medium uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors cursor-pointer leading-tight h-auto"
              data-session-id="${escapeHtml(r.id)}"
              data-session-no="${sessionNo}"
              data-gallery-url="${escapeHtml(galleryUrl)}"
              data-can-reprint="${canReprint ? '1' : '0'}">
              <span>AKSI</span>
              <svg class="w-3 h-3 text-current pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="square" stroke-linejoin="miter" stroke-width="2" d="M19 9l-7 7-7-7"/></svg>
            </button>
          `;

          return `
            <tr class="hover:bg-[#FAFAFA] border-b border-[#E5E5E5] transition-colors">
              <td class="p-3 sm:p-4 font-semibold text-[#0A0A0A] font-mono text-xs sm:text-sm whitespace-nowrap">${sessionNo}</td>
              <td class="p-3 sm:p-4 text-[#737373] font-mono text-[11px] sm:text-xs">${eventName}</td>
              <td class="p-3 sm:p-4 text-[#737373] font-mono text-[11px] sm:text-xs whitespace-nowrap">${dateStr}</td>
              <td class="p-3 sm:p-4 text-[#0A0A0A] font-mono text-xs sm:text-sm">${templateName}</td>
              <td class="p-3 sm:p-4 font-mono font-medium text-[#0A0A0A] text-xs sm:text-sm whitespace-nowrap">
                ${nominalStr}${addonBadge}
              </td>
              <td class="p-3 sm:p-4 whitespace-nowrap">
                <span class="${sessionBadge} uppercase text-[11px]">${escapeHtml(r.session_status || '-')}</span>
              </td>
              <td class="p-3 sm:p-4 whitespace-nowrap">
                <span class="${payBadge} uppercase text-[11px]">${escapeHtml(payLabel)}</span>
              </td>
              <td class="p-3 sm:p-4 text-center whitespace-nowrap">${actionDropdownBtn}</td>
            </tr>
          `;
        })
        .join('');
    } catch (err) {
      if (reqId !== historyRequestSeq || !container) return;
      console.warn('Gagal memuat history:', err.message);
      tableBody.innerHTML = `
        <tr>
          <td colspan="8" class="p-4 text-center text-raw-error font-body">Kesalahan memuat riwayat: ${escapeHtml(err.message)}</td>
        </tr>
      `;
    }
  }

  async function handleReprint(sessionId, sessionNo, btn) {
    if (isReprinting) return;
    if (!confirm(`Cetak ulang foto untuk Sesi #${sessionNo}?`)) {
      return;
    }
    isReprinting = true;
    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'MENCETAK...';
      btn.classList.add('opacity-50');
    }

    try {
      const res = await api.reprintSession(sessionId);
      if (!res.success || !res.data) {
        throw new Error(res.error || 'Data foto tidak tersedia');
      }

      const printResult = await printPhoto({
        compositeUrl: getPhotoUrl(res.data.compositeUrl),
        copies: 1
      });

      if (!printResult.success) {
        throw new Error(printResult.error || 'Gagal mengirim instruksi cetak ke printer');
      }

      alert(`Instruksi cetak ulang untuk Sesi #${res.data.sessionNo} telah dikirim ke printer!`);
    } catch (err) {
      alert('Gagal mencetak ulang: ' + err.message);
    } finally {
      isReprinting = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
        btn.classList.remove('opacity-50');
      }
    }
  }

  async function reloadAll() {
    if (!container) return;
    await loadEventFilter(container);
    await Promise.all([loadDailyReport(), loadHistory()]);
  }

  function setupEventListeners(el) {
    const filterSelect = el.querySelector('#select-report-event');
    const refreshBtn = el.querySelector('#btn-refresh-history');
    const exportBtn = el.querySelector('#btn-export-csv');
    const searchInput = el.querySelector('#input-report-search');
    const paySelect = el.querySelector('#select-report-payment-status');
    const dateRangeSelect = el.querySelector('#select-report-date-range');
    const dateInput = el.querySelector('#input-report-date');
    const resetBtn = el.querySelector('#btn-reset-report-filters');
    const limitSelect = el.querySelector('#select-report-limit');
    const paginationControls = el.querySelector('#history-pagination-controls');
    const tableScrollEl = el.querySelector('#history-table-scroll');
    const tableBody = el.querySelector('#history-table-body');

    filterSelect?.addEventListener('change', () => {
      state.eventId = filterSelect.value || '';
      state.page = REPORT_PAGINATION.DEFAULT_PAGE;
      closeDropdown();
      Promise.all([loadDailyReport(), loadHistory()]);
    });

    refreshBtn?.addEventListener('click', () => {
      reloadAll();
    });

    exportBtn?.addEventListener('click', () => {
      const url = api.getExportCsvUrl(state.eventId);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', '');
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    });

    searchInput?.addEventListener('input', () => {
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => {
        state.search = searchInput.value.trim();
        state.page = REPORT_PAGINATION.DEFAULT_PAGE;
        syncFilterControls(el);
        closeDropdown();
        loadHistory();
      }, REPORT_PAGINATION.SEARCH_DEBOUNCE_MS);
    });

    paySelect?.addEventListener('change', () => {
      state.paymentStatus = paySelect.value || 'all';
      state.page = REPORT_PAGINATION.DEFAULT_PAGE;
      syncFilterControls(el);
      closeDropdown();
      loadHistory();
    });

    dateRangeSelect?.addEventListener('change', () => {
      state.dateRange = dateRangeSelect.value || 'all';
      if (state.dateRange === 'custom' && !state.date) {
        state.date = getWibTodayString();
      } else if (state.dateRange !== 'custom') {
        state.date = '';
      }
      state.page = REPORT_PAGINATION.DEFAULT_PAGE;
      syncFilterControls(el);
      closeDropdown();
      loadHistory();
    });

    dateInput?.addEventListener('change', () => {
      state.date = dateInput.value || '';
      state.page = REPORT_PAGINATION.DEFAULT_PAGE;
      syncFilterControls(el);
      closeDropdown();
      loadHistory();
    });

    resetBtn?.addEventListener('click', () => {
      clearTimeout(searchDebounceTimer);
      state.search = '';
      state.paymentStatus = 'all';
      state.dateRange = 'all';
      state.date = '';
      state.page = REPORT_PAGINATION.DEFAULT_PAGE;
      syncFilterControls(el);
      closeDropdown();
      loadHistory();
    });

    limitSelect?.addEventListener('change', () => {
      const nextLimit = Number.parseInt(limitSelect.value, 10);
      state.limit = Number.isFinite(nextLimit) ? nextLimit : REPORT_PAGINATION.DEFAULT_LIMIT;
      state.page = REPORT_PAGINATION.DEFAULT_PAGE;
      closeDropdown();
      if (tableScrollEl) tableScrollEl.scrollTop = 0;
      loadHistory();
    });

    paginationControls?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-page]');
      if (!btn || btn.disabled) return;
      const nextPage = Number.parseInt(btn.getAttribute('data-page'), 10);
      if (!Number.isFinite(nextPage) || nextPage < 1 || nextPage === state.page) return;
      state.page = nextPage;
      closeDropdown();
      if (tableScrollEl) tableScrollEl.scrollTop = 0;
      loadHistory();
    });

    tableScrollEl?.addEventListener('scroll', closeDropdown, { passive: true });

    tableBody?.addEventListener('click', (e) => {
      const triggerBtn = e.target.closest('.btn-action-trigger');
      if (!triggerBtn) return;
      e.stopPropagation();

      const sessionId = triggerBtn.getAttribute('data-session-id');
      const sessionNo = triggerBtn.getAttribute('data-session-no');
      const galleryUrl = triggerBtn.getAttribute('data-gallery-url');
      const canReprint = triggerBtn.getAttribute('data-can-reprint') === '1';

      if (!dropdownMenuEl) return;

      // Toggle close jika sesi yang sama diklik ulang
      if (
        !dropdownMenuEl.classList.contains('hidden') &&
        dropdownMenuEl.getAttribute('data-active-session') === sessionId
      ) {
        closeDropdown();
        return;
      }

      dropdownMenuEl.setAttribute('data-active-session', sessionId);

      let menuHtml = '';

      // Opsi 1: Cetak Ulang
      if (canReprint) {
        menuHtml += `
          <button type="button" class="w-full text-left px-3 py-2 hover:bg-[#F4F4F5] flex items-center gap-2 text-[#0A0A0A] menu-action-reprint cursor-pointer transition-colors font-medium">
            <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="square" stroke-linejoin="miter" stroke-width="2" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z"/></svg>
            <span>CETAK ULANG 4R</span>
          </button>
        `;
      } else {
        menuHtml += `
          <div class="px-3 py-2 text-[#A1A1AA] flex items-center gap-2 cursor-not-allowed text-[10px]">
            <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="square" stroke-linejoin="miter" stroke-width="2" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z"/></svg>
            <span>CETAK ULANG (N/A)</span>
          </div>
        `;
      }

      menuHtml += `<div class="border-t border-[#E5E5E5] my-0.5"></div>`;

      // Opsi 2 & 3: Unduh QR & Salin Tautan Galeri
      if (galleryUrl) {
        menuHtml += `
          <button type="button" class="w-full text-left px-3 py-2 hover:bg-[#F4F4F5] flex items-center gap-2 text-[#0A0A0A] menu-action-download-qr cursor-pointer transition-colors font-medium">
            <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="square" stroke-linejoin="miter" stroke-width="2" d="M12 4v12m0 0l-4-4m4 4l4-4M4 18h16"/></svg>
            <span>UNDUH QR GALERI</span>
          </button>
          <button type="button" class="w-full text-left px-3 py-2 hover:bg-[#F4F4F5] flex items-center gap-2 text-[#0A0A0A] menu-action-copy-url cursor-pointer transition-colors font-medium">
            <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="square" stroke-linejoin="miter" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"/></svg>
            <span>SALIN TAUTAN</span>
          </button>
          <a href="${escapeHtml(galleryUrl)}" target="_blank" rel="noopener noreferrer" class="w-full text-left px-3 py-2 hover:bg-[#F4F4F5] flex items-center gap-2 text-[#0A0A0A] cursor-pointer transition-colors font-medium">
            <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="square" stroke-linejoin="miter" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"/></svg>
            <span>BUKA WEB GALERI</span>
          </a>
        `;
      } else {
        menuHtml += `
          <div class="px-3 py-2 text-[#A1A1AA] flex items-center gap-2 cursor-not-allowed text-[10px]">
            <span>GALERI TIDAK TERSEDIA</span>
          </div>
        `;
      }

      dropdownMenuEl.innerHTML = menuHtml;

      // Event Listener: Cetak Ulang
      const reprintBtn = dropdownMenuEl.querySelector('.menu-action-reprint');
      reprintBtn?.addEventListener('click', () => {
        closeDropdown();
        handleReprint(sessionId, sessionNo, triggerBtn);
      });

      // Event Listener: Unduh QR
      const downloadQrBtn = dropdownMenuEl.querySelector('.menu-action-download-qr');
      downloadQrBtn?.addEventListener('click', async () => {
        try {
          downloadQrBtn.textContent = 'MEMPROSES...';
          const dataUrl = await QRCode.toDataURL(galleryUrl, {
            width: 600,
            margin: 2,
            color: { dark: '#0A0A0A', light: '#FFFFFF' }
          });
          const a = document.createElement('a');
          a.href = dataUrl;
          a.download = `qrcode-galeri-sesi-${sessionNo}.png`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          closeDropdown();
        } catch (err) {
          alert('Gagal mengunduh QR Code: ' + err.message);
          closeDropdown();
        }
      });

      // Event Listener: Salin Tautan
      const copyUrlBtn = dropdownMenuEl.querySelector('.menu-action-copy-url');
      copyUrlBtn?.addEventListener('click', async () => {
        try {
          if (navigator?.clipboard?.writeText) {
            await navigator.clipboard.writeText(galleryUrl);
          } else {
            const input = document.createElement('input');
            input.value = galleryUrl;
            document.body.appendChild(input);
            input.select();
            document.execCommand('copy');
            document.body.removeChild(input);
          }
          copyUrlBtn.textContent = '✓ TERSALIN!';
          setTimeout(() => {
            closeDropdown();
          }, 800);
        } catch (err) {
          alert('Gagal menyalin tautan: ' + err.message);
          closeDropdown();
        }
      });

      // Hitung posisi dropdown agar tidak pernah terpotong
      const rect = triggerBtn.getBoundingClientRect();
      const menuWidth = 190;
      let left = rect.right - menuWidth;
      if (left < 10) left = 10;

      let top = rect.bottom + 4;
      const estimatedHeight = 150;
      if (top + estimatedHeight > window.innerHeight && rect.top > estimatedHeight) {
        top = rect.top - estimatedHeight - 4;
      }

      dropdownMenuEl.style.top = `${top}px`;
      dropdownMenuEl.style.left = `${left}px`;
      dropdownMenuEl.classList.remove('hidden');
    });
  }

  return {
    mount(parent) {
      // Inisialisasi floating dropdown menu di document.body
      if (typeof document !== 'undefined') {
        const existing = document.getElementById('reports-dropdown-menu');
        if (existing) existing.remove();

        dropdownMenuEl = document.createElement('div');
        dropdownMenuEl.id = 'reports-dropdown-menu';
        dropdownMenuEl.className =
          'hidden fixed z-[9999] bg-white border border-[#0A0A0A] font-mono text-[11px] shadow-lg min-w-[190px] select-none';
        document.body.appendChild(dropdownMenuEl);

        window.addEventListener('click', handleDocumentClick);
        window.addEventListener('scroll', closeDropdown, true);
      }

      const limitOptionsHtml = REPORT_PAGINATION.LIMIT_OPTIONS.map(
        (opt) => `<option value="${opt}" ${opt === state.limit ? 'selected' : ''}>${opt} / HALAMAN</option>`
      ).join('');

      container = document.createElement('div');
      container.innerHTML = `
        ${pageHeader({
          title: 'LAPORAN',
          description: 'Omset, riwayat transaksi, dan cetak ulang',
          actionsHtml: `
            <div class="flex items-center gap-2 w-full sm:w-auto">
              <span class="text-caption font-mono uppercase text-[#737373] font-medium shrink-0">FILTER:</span>
              <select id="select-report-event" class="input-sb py-1.5 px-3 text-xs font-mono bg-white flex-1 sm:w-48">
                <option value="">SEMUA EVENT</option>
              </select>
            </div>
            <button id="btn-refresh-history" class="btn-sb-secondary flex-1 sm:flex-initial px-4 py-2 text-xs font-mono uppercase tracking-wider">
              REFRESH
            </button>
            <button id="btn-export-csv" class="btn-sb-primary flex-1 sm:flex-initial px-4 py-2 text-xs font-mono uppercase tracking-wider flex items-center justify-center gap-2">
              <span>EKSPOR CSV</span>
            </button>
          `
        })}

        <!-- 4 Kartu Ringkasan -->
        <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 lg:gap-6 mb-6">
          <div class="card-sb p-4 sm:p-6 border border-[#E5E5E5] bg-white">
            <span class="text-caption font-mono uppercase text-[#737373] tracking-wider font-medium">TOTAL SESI HARI INI</span>
            <div class="mt-2 flex flex-wrap items-baseline justify-between gap-2">
              <span id="report-today-sessions" class="text-h2 font-semibold text-[#0A0A0A] tracking-tight">0 SESI</span>
              <span id="report-today-paid" class="font-mono text-xs text-[#737373]">0 LUNAS</span>
            </div>
          </div>

          <div class="card-sb p-4 sm:p-6 border border-[#E5E5E5] bg-white">
            <span class="text-caption font-mono uppercase text-[#737373] tracking-wider font-medium">OMSET HARI INI</span>
            <div class="mt-2">
              <span id="report-today-revenue" class="text-h2 font-semibold text-[#0A0A0A] tracking-tight break-words">RP 0</span>
            </div>
          </div>

          <div class="card-sb p-4 sm:p-6 border border-[#E5E5E5] bg-white">
            <span class="text-caption font-mono uppercase text-[#737373] tracking-wider font-medium">TOTAL SESI (AKUMULASI)</span>
            <div class="mt-2 flex flex-wrap items-baseline justify-between gap-2">
              <span id="report-alltime-sessions" class="text-h2 font-semibold text-[#0A0A0A] tracking-tight">0 SESI</span>
              <span id="report-alltime-paid" class="font-mono text-xs text-[#737373]">0 LUNAS</span>
            </div>
          </div>

          <div class="card-sb p-4 sm:p-6 border border-[#E5E5E5] bg-white">
            <span class="text-caption font-mono uppercase text-[#737373] tracking-wider font-medium">TOTAL OMSET (AKUMULASI)</span>
            <div class="mt-2">
              <span id="report-alltime-revenue" class="text-h2 font-semibold text-[#0A0A0A] tracking-tight break-words">RP 0</span>
            </div>
          </div>
        </div>

        <!-- Tabel Riwayat Transaksi -->
        <div class="card-sb bg-white p-0 overflow-hidden mb-6 border border-[#E5E5E5]">
          <!-- Filter Bar Tabel -->
          <div class="p-3 sm:p-4 bg-[#FAFAFA] border-b border-[#E5E5E5] flex flex-col lg:flex-row lg:items-center gap-2.5 sm:gap-3">
            <div class="flex-1 min-w-0">
              <input
                id="input-report-search"
                type="search"
                placeholder="Cari No. Sesi / Template..."
                aria-label="Cari nomor sesi atau template"
                class="input-sb py-1.5 px-3 text-xs font-mono bg-white"
              />
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <select
                id="select-report-payment-status"
                aria-label="Filter status pembayaran"
                class="input-sb py-1.5 px-3 text-xs font-mono bg-white w-auto"
              >
                <option value="all">SEMUA PEMBAYARAN</option>
                <option value="lunas">LUNAS</option>
                <option value="paket_event">PAKET EVENT</option>
                <option value="menunggu">MENUNGGU</option>
                <option value="gagal">GAGAL / BATAL</option>
              </select>
              <select
                id="select-report-date-range"
                aria-label="Filter periode tanggal"
                class="input-sb py-1.5 px-3 text-xs font-mono bg-white w-auto"
              >
                <option value="all">SEMUA WAKTU</option>
                <option value="today">HARI INI</option>
                <option value="7d">7 HARI TERAKHIR</option>
                <option value="custom">PILIH TANGGAL</option>
              </select>
              <input
                id="input-report-date"
                type="date"
                aria-label="Pilih tanggal spesifik"
                class="input-sb py-1.5 px-3 text-xs font-mono bg-white w-auto hidden"
              />
              <button
                id="btn-reset-report-filters"
                type="button"
                class="btn-sb-secondary btn-sm hidden font-mono uppercase"
              >
                RESET
              </button>
            </div>
          </div>

          <div id="history-table-scroll" class="overflow-x-auto overflow-y-auto max-h-[65vh]">
            <table class="w-full text-left border-collapse text-xs font-mono">
              <thead class="sticky top-0 z-10 bg-[#FAFAFA]">
                <tr class="bg-[#FAFAFA] text-[#737373] border-b border-[#E5E5E5] uppercase">
                  <th class="p-3 sm:p-4 font-medium w-24 sm:w-28 min-w-[90px] bg-[#FAFAFA]">NO SESI</th>
                  <th class="p-3 sm:p-4 font-medium min-w-[140px] bg-[#FAFAFA]">EVENT</th>
                  <th class="p-3 sm:p-4 font-medium w-36 sm:w-44 min-w-[140px] bg-[#FAFAFA]">WAKTU (WIB)</th>
                  <th class="p-3 sm:p-4 font-medium min-w-[140px] bg-[#FAFAFA]">TEMPLATE</th>
                  <th class="p-3 sm:p-4 font-medium w-32 sm:w-36 min-w-[110px] bg-[#FAFAFA]">NOMINAL</th>
                  <th class="p-3 sm:p-4 font-medium w-32 sm:w-36 min-w-[120px] bg-[#FAFAFA]">STATUS SESI</th>
                  <th class="p-3 sm:p-4 font-medium w-32 sm:w-36 min-w-[120px] bg-[#FAFAFA]">PEMBAYARAN</th>
                  <th class="p-3 sm:p-4 font-medium text-center w-28 min-w-[100px] bg-[#FAFAFA]">AKSI</th>
                </tr>
              </thead>
              <tbody id="history-table-body" class="divide-y divide-[#E5E5E5]">
                <tr>
                  <td colspan="8" class="p-4 text-center text-[#737373] font-mono text-xs">
                    Memuat data riwayat transaksi...
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- Footer Paginasi -->
          <div id="history-pagination-bar" class="px-3 sm:px-4 py-3 bg-[#FAFAFA] border-t border-[#E5E5E5] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="flex flex-wrap items-center gap-3">
              <span id="history-pagination-summary" class="font-mono text-[11px] text-[#737373] uppercase">
                0 TRANSAKSI
              </span>
              <select
                id="select-report-limit"
                aria-label="Jumlah baris per halaman"
                class="input-sb py-1 px-2 text-[11px] font-mono bg-white w-auto"
              >
                ${limitOptionsHtml}
              </select>
            </div>
            <div id="history-pagination-controls" class="flex flex-wrap items-center gap-1 font-mono text-[11px]"></div>
          </div>
        </div>
      `;

      parent.appendChild(container);
      syncFilterControls(container);
      setupEventListeners(container);
      reloadAll();
    },
    refresh() {
      if (!container) return;
      clearTimeout(refreshDebounceTimer);
      refreshDebounceTimer = setTimeout(() => {
        if (!container) return;
        Promise.all([loadDailyReport(), loadHistory()]);
      }, REPORT_PAGINATION.REFRESH_DEBOUNCE_MS);
    },
    unmount() {
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
      clearTimeout(refreshDebounceTimer);
      refreshDebounceTimer = null;
      historyRequestSeq += 1;

      if (dropdownMenuEl) {
        dropdownMenuEl.remove();
        dropdownMenuEl = null;
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('click', handleDocumentClick);
        window.removeEventListener('scroll', closeDropdown, true);
      }
      container?.remove();
      container = null;
    }
  };
}
