import { api } from '../../shared/api.js';
import { pageHeader } from '../ui-helpers.js';

export function createEventsScreen({ onStatusChange } = {}) {
  let container = null;

  async function loadEvents(el) {
    const tableBody = el.querySelector('#events-table-body');
    const activeNameEl = el.querySelector('#active-event-name');
    const activePathEl = el.querySelector('#active-event-path');
    const activeChipEl = el.querySelector('#active-event-chip');
    const activeOptionsEl = el.querySelector('#active-event-options');

    try {
      const [res, settingsRes] = await Promise.all([
        api.getEvents(),
        api.getSettings().catch(() => ({ data: {} }))
      ]);
      if (!res.success || !res.data) {
        if (tableBody) {
          tableBody.innerHTML = `<tr><td colspan="6" class="p-4 text-center text-raw-error font-body">Gagal memuat daftar event</td></tr>`;
        }
        return;
      }

      const events = res.data;
      const activeEvent = events.find((e) => e.aktif === 1) || null;
      const standbyAddonEnabled =
        settingsRes?.data?.enable_addons !== '0' && settingsRes?.data?.enable_addons !== 'false';

      if (activeEvent) {
        const isPackage = Number(activeEvent.mode_paket) === 1;
        const useAddon = Number(activeEvent.gunakan_addon) === 1;
        if (activeNameEl) activeNameEl.textContent = activeEvent.nama;
        if (activePathEl) activePathEl.textContent = `Folder Sinkronisasi Drive: ${activeEvent.folder_path}`;
        if (activeChipEl) {
          activeChipEl.textContent = isPackage
            ? 'MODE PAKET EVENT (TANPA QRIS)'
            : 'SESI KIOSK TERSAMBUNG (QRIS)';
          activeChipEl.className = 'chip-sb border border-[#2BB673]/40 text-[#0A0A0A] bg-[#2BB673]/10 self-start md:self-auto px-3 py-1 font-mono text-xs';
        }
        if (activeOptionsEl) {
          activeOptionsEl.innerHTML = `
            <label class="inline-flex items-center gap-2 cursor-pointer select-none font-mono text-xs uppercase text-[#0A0A0A]">
              <input type="checkbox" id="active-check-package" class="w-4 h-4 accent-[#0A0A0A] rounded-none" data-event-id="${activeEvent.id}" ${isPackage ? 'checked' : ''} />
              <span>MODE PAKET EVENT (TANPA BAYAR QRIS)</span>
            </label>
            <label class="inline-flex items-center gap-2 cursor-pointer select-none font-mono text-xs uppercase text-[#0A0A0A]">
              <input type="checkbox" id="active-check-addon" class="w-4 h-4 accent-[#0A0A0A] rounded-none" data-event-id="${activeEvent.id}" ${useAddon ? 'checked' : ''} />
              <span>PAKAI ADD-ON CETAK TAMBAHAN</span>
            </label>
          `;
        }
      } else {
        if (activeNameEl) activeNameEl.textContent = 'TIDAK ADA EVENT AKTIF (STANDBY / REGULER)';
        if (activePathEl) activePathEl.textContent = 'Folder Default: ./data/photos (Sesi foto baru tersimpan di folder default)';
        if (activeChipEl) {
          activeChipEl.textContent = 'STANDBY (TANPA EVENT KHUSUS)';
          activeChipEl.className = 'chip-sb border border-[#FFD166]/40 text-[#0A0A0A] bg-[#FFD166]/10 self-start md:self-auto px-3 py-1 font-mono text-xs';
        }
        if (activeOptionsEl) {
          activeOptionsEl.innerHTML = `
            <span class="chip-sb border border-[#E5E5E5] bg-white text-[#737373] font-mono text-[11px]">PEMBAYARAN: QRIS REGULER</span>
            <label class="inline-flex items-center gap-2 cursor-pointer select-none font-mono text-xs uppercase text-[#0A0A0A]">
              <input type="checkbox" id="standby-check-addon" class="w-4 h-4 accent-[#0A0A0A] rounded-none" ${standbyAddonEnabled ? 'checked' : ''} />
              <span>PAKAI ADD-ON CETAK TAMBAHAN (MODE STANDBY)</span>
            </label>
          `;
        }
      }

      if (!tableBody) return;
      if (events.length === 0) {
        tableBody.innerHTML = `<tr><td colspan="6" class="p-4 text-center text-[#737373] font-mono text-xs">Belum ada event terdaftar</td></tr>`;
        return;
      }

      tableBody.innerHTML = events
        .map((e) => {
          const isActive = e.aktif === 1;
          const isPackage = Number(e.mode_paket) === 1;
          const useAddon = Number(e.gunakan_addon) === 1;
          const statusChip = isActive
            ? '<span class="chip-sb border border-[#2BB673]/40 text-[#0A0A0A] bg-[#2BB673]/10 font-medium">AKTIF SAAT INI</span>'
            : '<span class="chip-sb text-[#737373] border border-[#E5E5E5]">NONAKTIF</span>';

          const actionBtn = isActive
            ? `<button type="button" class="btn-sb-destructive text-xs px-3 py-1 font-mono uppercase btn-deactivate-event" data-event-id="${e.id}" data-event-name="${e.nama}">
                NONAKTIFKAN
              </button>`
            : `<button type="button" class="btn-sb-primary text-xs px-3 py-1 font-mono uppercase btn-activate-event" data-event-id="${e.id}" data-event-name="${e.nama}">
                JADIKAN AKTIF
              </button>`;

          return `
            <tr class="hover:bg-[#FAFAFA] border-b border-[#E5E5E5] transition-colors">
              <td class="p-3 sm:p-4 font-semibold text-[#0A0A0A] font-mono text-xs sm:text-sm uppercase">${e.nama}</td>
              <td class="p-3 sm:p-4 text-[#737373] font-mono text-[11px] sm:text-xs break-all">${e.folder_path}</td>
              <td class="p-3 sm:p-4 whitespace-nowrap">
                <div class="flex flex-col gap-1.5">
                  <label class="inline-flex items-center gap-1.5 cursor-pointer select-none font-mono text-[11px] text-[#0A0A0A]">
                    <input type="checkbox" class="row-check-package w-3.5 h-3.5 accent-[#0A0A0A] rounded-none" data-event-id="${e.id}" ${isPackage ? 'checked' : ''} />
                    <span>${isPackage ? 'PAKET (TANPA QRIS)' : 'BAYAR QRIS'}</span>
                  </label>
                  <label class="inline-flex items-center gap-1.5 cursor-pointer select-none font-mono text-[11px] text-[#737373]">
                    <input type="checkbox" class="row-check-addon w-3.5 h-3.5 accent-[#0A0A0A] rounded-none" data-event-id="${e.id}" ${useAddon ? 'checked' : ''} />
                    <span>PAKAI ADD-ON</span>
                  </label>
                </div>
              </td>
              <td class="p-3 sm:p-4 text-[#0A0A0A] font-medium font-mono text-xs sm:text-sm whitespace-nowrap">${e.total_sessions || 0} SESI</td>
              <td class="p-3 sm:p-4">${statusChip}</td>
              <td class="p-3 sm:p-4 text-center whitespace-nowrap">${actionBtn}</td>
            </tr>
          `;
        })
        .join('');
    } catch (err) {
      console.warn('Gagal memuat events:', err.message);
    }
  }

  async function handleDeactivateEvent(eventId, eventName, btn) {
    if (!eventId) return;
    if (!confirm(`Nonaktifkan event "${eventName}"? Sesi kiosk berikutnya akan beralih ke folder default tanpa event khusus.`)) {
      return;
    }
    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'MENONAKTIFKAN...';
    }
    try {
      const res = await api.deactivateEvent(eventId);
      if (!res.success) {
        throw new Error(res.error || 'Gagal menonaktifkan event');
      }
      await loadEvents(container);
      onStatusChange?.();
      alert(`Event "${eventName}" telah dinonaktifkan. Kiosk sekarang berada di mode standby/reguler.`);
    } catch (err) {
      alert('Gagal menonaktifkan event: ' + err.message);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  }

  function setupEventListeners(el) {
    const modal = el.querySelector('#event-modal-overlay');
    const btnCreate = el.querySelector('#btn-create-event-modal');
    const btnCancel = el.querySelector('#btn-cancel-event-modal');
    const createForm = el.querySelector('#create-event-form');
    const btnBrowse = el.querySelector('#btn-browse-event-folder');
    const tableBody = el.querySelector('#events-table-body');
    const activeOptionsEl = el.querySelector('#active-event-options');

    btnCreate?.addEventListener('click', () => {
      const nameInput = el.querySelector('#input-event-name');
      const folderInput = el.querySelector('#input-event-folder');
      const checkPackage = el.querySelector('#check-event-package');
      const checkAddon = el.querySelector('#check-event-addon');
      const checkActivate = el.querySelector('#check-event-activate');
      if (nameInput) nameInput.value = '';
      if (folderInput) folderInput.value = './data/photos/' + new Date().toISOString().slice(0, 10);
      if (checkPackage) checkPackage.checked = true;
      if (checkAddon) checkAddon.checked = false;
      if (checkActivate) checkActivate.checked = true;
      modal?.classList.remove('hidden');
      nameInput?.focus();
    });

    btnCancel?.addEventListener('click', () => modal?.classList.add('hidden'));

    modal?.addEventListener('click', (e) => {
      if (e.target === modal) modal.classList.add('hidden');
    });

    btnBrowse?.addEventListener('click', async () => {
      const folderInput = el.querySelector('#input-event-folder');
      if (window.photobooth?.selectFolder) {
        try {
          const selected = await window.photobooth.selectFolder(folderInput?.value || '');
          if (selected && folderInput) folderInput.value = selected;
        } catch (err) {
          console.warn('Gagal memilih folder:', err);
          alert('Gagal membuka jendela pilih folder: ' + err.message + '\n\nSilakan restart aplikasi Electron jika baru saja memperbarui kode backend Electron.');
        }
      } else {
        alert('Fitur pemilihan folder otomatis aktif di aplikasi desktop Electron. Anda dapat mengetikkan lokasi folder secara manual.');
      }
    });

    createForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nama = el.querySelector('#input-event-name')?.value?.trim();
      const folder_path = el.querySelector('#input-event-folder')?.value?.trim();
      const mode_paket = Boolean(el.querySelector('#check-event-package')?.checked);
      const gunakan_addon = Boolean(el.querySelector('#check-event-addon')?.checked);
      const set_active = Boolean(el.querySelector('#check-event-activate')?.checked);
      const submitBtn = el.querySelector('#btn-submit-event');

      if (!nama || !folder_path) return;

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'MENYIMPAN...';
      }

      try {
        const res = await api.createEvent({
          nama,
          folder_path,
          set_active,
          mode_paket,
          gunakan_addon
        });
        if (!res.success) throw new Error(res.error || 'Gagal membuat event');
        modal?.classList.add('hidden');
        await loadEvents(el);
        onStatusChange?.();
        alert(`Event "${nama}" berhasil dibuat!`);
      } catch (err) {
        alert('Gagal membuat event: ' + err.message);
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'SIMPAN & BUAT EVENT';
        }
      }
    });

    tableBody?.addEventListener('click', async (e) => {
      const activateBtn = e.target.closest('.btn-activate-event');
      if (activateBtn) {
        const eventId = activateBtn.getAttribute('data-event-id');
        const eventName = activateBtn.getAttribute('data-event-name');
        if (eventId && confirm(`Jadikan event "${eventName}" sebagai event operasional aktif? Sesi kiosk berikutnya akan menyimpan foto ke folder event ini.`)) {
          activateBtn.disabled = true;
          activateBtn.textContent = 'MENGAKTIFKAN...';
          try {
            const res = await api.activateEvent(eventId);
            if (!res.success) throw new Error(res.error || 'Gagal mengaktifkan event');
            await loadEvents(el);
            onStatusChange?.();
            alert(`Event "${eventName}" sekarang aktif!`);
          } catch (err) {
            alert('Gagal mengaktifkan event: ' + err.message);
          }
        }
        return;
      }

      const deactivateBtn = e.target.closest('.btn-deactivate-event');
      if (deactivateBtn) {
        const eventId = deactivateBtn.getAttribute('data-event-id');
        const eventName = deactivateBtn.getAttribute('data-event-name');
        handleDeactivateEvent(eventId, eventName, deactivateBtn);
      }
    });

    async function handleOptionToggle(eventId, payload, checkboxEl) {
      if (!eventId || !checkboxEl) return;
      checkboxEl.disabled = true;
      try {
        const res = await api.updateEventOptions(eventId, payload);
        if (!res.success) throw new Error(res.error || 'Gagal memperbarui opsi event');
        await loadEvents(el);
        onStatusChange?.();
      } catch (err) {
        checkboxEl.checked = !checkboxEl.checked;
        alert('Gagal memperbarui opsi event: ' + err.message);
      } finally {
        checkboxEl.disabled = false;
      }
    }

    tableBody?.addEventListener('change', (e) => {
      const pkgCheck = e.target.closest('.row-check-package');
      if (pkgCheck) {
        const eventId = pkgCheck.getAttribute('data-event-id');
        handleOptionToggle(eventId, { mode_paket: pkgCheck.checked ? 1 : 0 }, pkgCheck);
        return;
      }
      const addonCheck = e.target.closest('.row-check-addon');
      if (addonCheck) {
        const eventId = addonCheck.getAttribute('data-event-id');
        handleOptionToggle(eventId, { gunakan_addon: addonCheck.checked ? 1 : 0 }, addonCheck);
      }
    });

    activeOptionsEl?.addEventListener('change', async (e) => {
      const pkgCheck = e.target.closest('#active-check-package');
      if (pkgCheck) {
        const eventId = pkgCheck.getAttribute('data-event-id');
        handleOptionToggle(eventId, { mode_paket: pkgCheck.checked ? 1 : 0 }, pkgCheck);
        return;
      }
      const addonCheck = e.target.closest('#active-check-addon');
      if (addonCheck) {
        const eventId = addonCheck.getAttribute('data-event-id');
        handleOptionToggle(eventId, { gunakan_addon: addonCheck.checked ? 1 : 0 }, addonCheck);
        return;
      }
      const standbyCheck = e.target.closest('#standby-check-addon');
      if (standbyCheck) {
        standbyCheck.disabled = true;
        try {
          await api.updateSettings({ enable_addons: standbyCheck.checked ? '1' : '0' });
          await loadEvents(el);
          onStatusChange?.();
        } catch (err) {
          standbyCheck.checked = !standbyCheck.checked;
          alert('Gagal menyimpan opsi add-on standby: ' + err.message);
        } finally {
          standbyCheck.disabled = false;
        }
      }
    });
  }

  return {
    mount(parent) {
      container = document.createElement('div');
      container.innerHTML = `
        ${pageHeader({
          title: 'EVENT',
          description: 'Folder penyimpanan foto per kegiatan (disinkronkan Google Drive)',
          actionsHtml: '<button id="btn-create-event-modal" class="btn-sb-primary w-full sm:w-auto px-4 py-2 text-xs font-mono uppercase tracking-wider">+ BUAT EVENT BARU</button>'
        })}

        <!-- Banner Event Aktif -->
        <div class="card-sb p-4 sm:p-6 border border-[#E5E5E5] bg-[#FAFAFA] mb-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div class="min-w-0">
            <span class="text-caption font-mono uppercase text-[#737373] tracking-wider font-medium">EVENT OPERASIONAL AKTIF SAAT INI</span>
            <h3 id="active-event-name" class="text-h3 font-semibold text-[#0A0A0A] uppercase mt-1 break-words">
              MEMUAT EVENT...
            </h3>
            <p id="active-event-path" class="font-mono text-xs text-[#737373] mt-1 break-all">
              Folder: -
            </p>
            <div id="active-event-options" class="mt-3 flex flex-wrap items-center gap-4"></div>
          </div>
          <span id="active-event-chip" class="chip-sb border border-[#2BB673]/40 text-[#0A0A0A] bg-[#2BB673]/10 self-start lg:self-auto px-3 py-1 font-mono text-xs shrink-0">
            SESI KIOSK TERSAMBUNG KE EVENT INI
          </span>
        </div>

        <!-- Tabel Daftar Event -->
        <div class="card-sb bg-white p-0 overflow-hidden mb-6 border border-[#E5E5E5]">
          <div class="overflow-x-auto">
            <table class="w-full text-left border-collapse text-xs font-mono">
              <thead>
                <tr class="bg-[#FAFAFA] text-[#737373] border-b border-[#E5E5E5] uppercase">
                  <th class="p-3 sm:p-4 font-medium w-1/4 min-w-[160px]">NAMA EVENT</th>
                  <th class="p-3 sm:p-4 font-medium min-w-[200px]">FOLDER DRIVE / LOKAL</th>
                  <th class="p-3 sm:p-4 font-medium min-w-[170px]">PEMBAYARAN & ADD-ON</th>
                  <th class="p-3 sm:p-4 font-medium w-28 sm:w-36 min-w-[100px]">TOTAL SESI</th>
                  <th class="p-3 sm:p-4 font-medium w-36 sm:w-44 min-w-[130px]">STATUS</th>
                  <th class="p-3 sm:p-4 font-medium text-center w-36 sm:w-44 min-w-[130px]">AKSI</th>
                </tr>
              </thead>
              <tbody id="events-table-body" class="divide-y divide-[#E5E5E5]">
                <tr>
                  <td colspan="6" class="p-4 text-center text-[#737373] font-mono text-xs">Memuat daftar event...</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- Modal Buat Event Baru StudioBlank -->
        <div id="event-modal-overlay" class="hidden fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 overflow-y-auto backdrop-blur-xs">
          <div class="card-sb border border-[#E5E5E5] bg-white max-w-lg w-full p-5 sm:p-6 space-y-4 my-auto">
            <div class="border-b border-[#E5E5E5] pb-3 flex flex-wrap items-center justify-between gap-2">
              <span class="chip-sb text-xs font-mono text-[#737373] border border-[#E5E5E5]">SESI OPERASIONAL</span>
              <span class="text-body font-semibold uppercase text-[#0A0A0A]">BUAT EVENT BARU</span>
            </div>

            <form id="create-event-form" class="space-y-4">
              <div>
                <label class="block text-caption font-mono uppercase text-[#737373] mb-1">NAMA EVENT / KEGIATAN</label>
                <input
                  type="text"
                  id="input-event-name"
                  class="input-sb font-mono text-xs w-full"
                  placeholder="Contoh: Wedding Sheila & Rian"
                  required
                />
                <p class="text-caption text-[#737373] mt-1">Nama sesi kegiatan untuk identifikasi laporan dan transaksi.</p>
              </div>

              <div>
                <label class="block text-caption font-mono uppercase text-[#737373] mb-1">FOLDER OUTPUT / GOOGLE DRIVE SYNC</label>
                <div class="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    id="input-event-folder"
                    class="input-sb font-mono text-xs w-full"
                    placeholder="./data/photos/2026-10-sheila-rian"
                    required
                  />
                  <button
                    type="button"
                    id="btn-browse-event-folder"
                    class="btn-sb-secondary w-full sm:w-auto px-3 py-2 text-xs font-mono whitespace-nowrap"
                  >
                    PILIH FOLDER
                  </button>
                </div>
                <p class="text-caption text-[#737373] mt-1">
                  Pilih folder lokal yang disinkronkan oleh aplikasi Google Drive for Desktop di komputer ini.
                </p>
              </div>

              <div class="space-y-2.5 pt-2 border-t border-[#E5E5E5]">
                <label for="check-event-package" class="flex items-start sm:items-center gap-2 cursor-pointer">
                  <input type="checkbox" id="check-event-package" class="w-4 h-4 mt-0.5 sm:mt-0 accent-[#0A0A0A] rounded-none shrink-0" checked />
                  <span class="text-caption font-mono uppercase text-[#0A0A0A]">
                    MODE PAKET EVENT (TAMU FOTO TANPA BAYAR QRIS)
                  </span>
                </label>
                <label for="check-event-addon" class="flex items-start sm:items-center gap-2 cursor-pointer">
                  <input type="checkbox" id="check-event-addon" class="w-4 h-4 mt-0.5 sm:mt-0 accent-[#0A0A0A] rounded-none shrink-0" />
                  <span class="text-caption font-mono uppercase text-[#0A0A0A]">
                    PAKAI ADD-ON CETAK TAMBAHAN DI LAYAR SELESAI
                  </span>
                </label>
                <label for="check-event-activate" class="flex items-start sm:items-center gap-2 cursor-pointer">
                  <input type="checkbox" id="check-event-activate" class="w-4 h-4 mt-0.5 sm:mt-0 accent-[#0A0A0A] rounded-none shrink-0" checked />
                  <span class="text-caption font-mono uppercase text-[#0A0A0A]">
                    JADIKAN EVENT AKTIF SEGERA UNTUK KIOSK
                  </span>
                </label>
              </div>

              <div class="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 sm:gap-3 pt-3 border-t border-[#E5E5E5]">
                <button type="button" id="btn-cancel-event-modal" class="btn-sb-secondary px-5 py-2 text-xs font-mono uppercase tracking-wider">
                  BATAL
                </button>
                <button type="submit" id="btn-submit-event" class="btn-sb-primary px-5 py-2 text-xs font-mono uppercase tracking-wider">
                  SIMPAN & BUAT EVENT
                </button>
              </div>
            </form>
          </div>
        </div>
      `;

      parent.appendChild(container);
      setupEventListeners(container);
      loadEvents(container);
    },
    refresh() {
      if (container) {
        loadEvents(container);
      }
    },
    unmount() {
      container?.remove();
      container = null;
    }
  };
}

