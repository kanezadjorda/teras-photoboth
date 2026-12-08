import { api } from '../../shared/api.js';
import { preventDoubleClick } from '../../shared/ui.js';
import { pageHeader, formatRupiah } from '../ui-helpers.js';

export function createAddonsScreen() {
  let container = null;
  let activeAddons = [];
  let editingAddon = null;

  async function loadAddons() {
    if (!container) return;
    try {
      const res = await api.getAddons(false);
      activeAddons = res.success && Array.isArray(res.data) ? res.data : [];
      renderTable();
    } catch (err) {
      console.error('[Addons] Gagal memuat data add-on:', err);
    }
  }

  function renderTable() {
    if (!container) return;
    const tableBody = container.querySelector('#addons-table-body');
    if (!tableBody) return;

    if (activeAddons.length === 0) {
      tableBody.innerHTML = `
        <tr>
          <td colspan="5" class="p-8 text-center font-mono text-xs text-[#737373]">
            Belum ada add-on yang dikonfigurasi. Klik "+ TAMBAH ADD-ON" untuk membuat.
          </td>
        </tr>
      `;
      return;
    }

    tableBody.innerHTML = activeAddons
      .map((addon) => {
        return `
          <tr class="border-b border-[#E5E5E5] hover:bg-[#FAFAFA] transition-colors" data-addon-id="${addon.id}">
            <td class="p-3 sm:p-4 font-mono font-semibold text-xs sm:text-sm text-[#0A0A0A]">
              ${addon.nama}
            </td>
            <td class="p-3 sm:p-4 font-mono text-xs text-[#737373] uppercase">
              ${addon.tipe === 'extra_print' ? 'Cetak Foto Tambahan' : addon.tipe}
            </td>
            <td class="p-3 sm:p-4 font-mono font-semibold text-xs sm:text-sm text-[#0A0A0A]">
              ${formatRupiah(addon.harga_satuan)} <span class="text-caption text-[#737373] font-normal">/ lbr</span>
            </td>
            <td class="p-3 sm:p-4 font-mono text-xs text-[#0A0A0A]">
              Maks. ${addon.max_kuota || 5} Lembar
            </td>
            <td class="p-3 sm:p-4 text-right space-x-2">
              <button
                class="btn-edit-addon btn-sb-secondary px-3 py-1.5 text-xs font-mono uppercase tracking-wider cursor-pointer"
                data-id="${addon.id}"
              >
                EDIT
              </button>
              <button
                class="btn-delete-addon border border-[#DC2626]/40 text-[#DC2626] bg-[#DC2626]/5 hover:bg-[#DC2626] hover:text-white px-3 py-1.5 text-xs font-mono uppercase tracking-wider cursor-pointer transition-colors"
                data-id="${addon.id}"
              >
                HAPUS
              </button>
            </td>
          </tr>
        `;
      })
      .join('');

    attachRowListeners();
  }

  function attachRowListeners() {
    if (!container) return;

    // Edit Addon
    container.querySelectorAll('.btn-edit-addon').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        const target = activeAddons.find((a) => a.id === id);
        if (target) {
          openModal(target);
        }
      });
    });

    // Delete Addon
    container.querySelectorAll('.btn-delete-addon').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const target = activeAddons.find((a) => a.id === id);
        if (!target) return;

        if (confirm(`Apakah Anda yakin ingin menghapus add-on "${target.nama}"?`)) {
          try {
            await api.deleteAddon(id);
            await loadAddons();
          } catch (err) {
            alert(`Gagal menghapus: ${err.message}`);
          }
        }
      });
    });
  }

  function openModal(addon = null) {
    if (!container) return;
    editingAddon = addon;
    const modal = container.querySelector('#addon-modal');
    const modalTitle = container.querySelector('#addon-modal-title');
    const inputNama = container.querySelector('#input-addon-nama');
    const inputHarga = container.querySelector('#input-addon-harga');
    const inputMaxKuota = container.querySelector('#input-addon-max-kuota');
    const errorEl = container.querySelector('#addon-modal-error');

    if (errorEl) errorEl.classList.add('hidden');

    if (addon) {
      if (modalTitle) modalTitle.textContent = 'EDIT ADD-ON';
      if (inputNama) inputNama.value = addon.nama || '';
      if (inputHarga) inputHarga.value = addon.harga_satuan || 15000;
      if (inputMaxKuota) inputMaxKuota.value = addon.max_kuota || 5;
    } else {
      if (modalTitle) modalTitle.textContent = 'TAMBAH ADD-ON BARU';
      if (inputNama) inputNama.value = 'Cetak Tambahan 4R';
      if (inputHarga) inputHarga.value = '15000';
      if (inputMaxKuota) inputMaxKuota.value = '5';
    }

    if (modal) modal.classList.remove('hidden');
    setTimeout(() => inputNama?.focus(), 100);
  }

  function closeModal() {
    editingAddon = null;
    if (container) {
      const modal = container.querySelector('#addon-modal');
      if (modal) modal.classList.add('hidden');
    }
  }

  return {
    mount(parent) {
      container = document.createElement('div');
      container.innerHTML = `
        ${pageHeader({
          title: 'MODUL ADD-ONS',
          description: 'Kelola harga satuan dan aturan cetak foto ekstra untuk customer di layar selesai',
          actionsHtml: `
            <button
              id="btn-open-add-addon"
              type="button"
              class="btn-sb-primary px-4 py-2 text-xs font-mono uppercase tracking-wider cursor-pointer"
            >
              + TAMBAH ADD-ON
            </button>
          `
        })}

        <!-- Card Petunjuk & Ringkasan Fitur -->
        <div class="card-sb mb-6 p-4 sm:p-5 bg-white border border-[#E5E5E5] flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div class="space-y-1">
            <h3 class="text-body font-semibold text-[#0A0A0A] uppercase tracking-tight">
              DAFTAR ITEM CETAK EKSTRA (QRIS)
            </h3>
            <p class="text-body-sm text-[#737373]">
              Kelola daftar layanan & harga add-on cetak foto ekstra. Tampil atau tidaknya penawaran add-on di layar Selesai Kiosk diatur melalui opsi checkbox pada menu <strong>Event</strong> atau <strong>Pengaturan</strong>.
            </p>
          </div>
          <div class="chip-sb shrink-0 border border-[#2BB673]/40 text-[#0A0A0A] bg-[#2BB673]/10 text-xs">
            TERINTEGRASI SISTEM CETAK 4R
          </div>
        </div>

        <!-- Tabel Add-on -->
        <section class="card-sb bg-white border border-[#E5E5E5] overflow-hidden">
          <div class="overflow-x-auto">
            <table class="w-full text-left border-collapse">
              <thead>
                <tr class="border-b border-[#E5E5E5] bg-[#FAFAFA] text-[#737373] text-[11px] font-mono uppercase tracking-wider">
                  <th class="p-3 sm:p-4">NAMA ADD-ON</th>
                  <th class="p-3 sm:p-4">TIPE LAYANAN</th>
                  <th class="p-3 sm:p-4">HARGA SATUAN</th>
                  <th class="p-3 sm:p-4">BATAS KUOTA</th>
                  <th class="p-3 sm:p-4 text-right">AKSI</th>
                </tr>
              </thead>
              <tbody id="addons-table-body">
                <tr>
                  <td colspan="5" class="p-8 text-center font-mono text-xs text-[#737373]">
                    Memuat data add-on...
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <!-- Modal Tambah / Edit Add-on -->
        <div
          id="addon-modal"
          class="hidden fixed inset-0 z-50 bg-[#0A0A0A]/60 flex items-center justify-center p-4 backdrop-blur-none"
        >
          <div class="card-sb bg-white border border-[#0A0A0A] max-w-lg w-full p-6 space-y-5">
            <div class="flex items-center justify-between border-b border-[#E5E5E5] pb-3">
              <h2 id="addon-modal-title" class="text-h3 font-semibold uppercase text-[#0A0A0A]">
                TAMBAH ADD-ON
              </h2>
              <button id="btn-close-modal" type="button" class="text-[#737373] hover:text-[#0A0A0A] font-mono text-lg cursor-pointer">
                &times;
              </button>
            </div>

            <div id="addon-modal-error" class="hidden p-3 bg-[#DC2626]/10 border border-[#DC2626]/40 text-[#DC2626] font-mono text-xs">
            </div>

            <form id="form-addon" class="space-y-4">
              <div>
                <label class="block text-caption font-mono uppercase text-[#737373] mb-1 font-medium">
                  NAMA ADD-ON
                </label>
                <input
                  id="input-addon-nama"
                  type="text"
                  class="w-full border border-[#D4D4D8] px-3 py-2 text-sm font-mono text-[#0A0A0A] focus:outline-none focus:border-[#0A0A0A]"
                  placeholder="Misal: Cetak Ekstra Kertas 4R"
                  required
                />
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label class="block text-caption font-mono uppercase text-[#737373] mb-1 font-medium">
                    HARGA SATUAN PER LEMBAR (RP)
                  </label>
                  <input
                    id="input-addon-harga"
                    type="number"
                    min="0"
                    step="1000"
                    class="w-full border border-[#D4D4D8] px-3 py-2 text-sm font-mono text-[#0A0A0A] focus:outline-none focus:border-[#0A0A0A]"
                    placeholder="15000"
                    required
                  />
                  <span class="text-[11px] text-[#737373] mt-1 block font-mono">Dikalikan kuota pesanan customer</span>
                </div>

                <div>
                  <label class="block text-caption font-mono uppercase text-[#737373] mb-1 font-medium">
                    BATAS KUOTA MAKSIMAL (LEMBAR)
                  </label>
                  <input
                    id="input-addon-max-kuota"
                    type="number"
                    min="1"
                    max="20"
                    class="w-full border border-[#D4D4D8] px-3 py-2 text-sm font-mono text-[#0A0A0A] focus:outline-none focus:border-[#0A0A0A]"
                    placeholder="5"
                    required
                  />
                  <span class="text-[11px] text-[#737373] mt-1 block font-mono">Batas atas selector di kiosk</span>
                </div>
              </div>

              <div class="flex items-center justify-end gap-3 pt-4 border-t border-[#E5E5E5]">
                <button
                  id="btn-cancel-modal"
                  type="button"
                  class="btn-sb-secondary px-4 py-2 text-xs font-mono uppercase tracking-wider cursor-pointer"
                >
                  BATAL
                </button>
                <button
                  id="btn-save-addon"
                  type="button"
                  class="btn-sb-primary px-5 py-2 text-xs font-mono uppercase tracking-wider cursor-pointer"
                >
                  SIMPAN
                </button>
              </div>
            </form>
          </div>
        </div>
      `;

      parent.appendChild(container);

      // Bind open modal
      container.querySelector('#btn-open-add-addon')?.addEventListener('click', () => openModal(null));
      container.querySelector('#btn-close-modal')?.addEventListener('click', closeModal);
      container.querySelector('#btn-cancel-modal')?.addEventListener('click', closeModal);

      // Save Addon
      const saveBtn = container.querySelector('#btn-save-addon');
      if (saveBtn) {
        saveBtn.addEventListener(
          'click',
          preventDoubleClick(
            saveBtn,
            async () => {
              const inputNama = container.querySelector('#input-addon-nama');
              const inputHarga = container.querySelector('#input-addon-harga');
              const inputMaxKuota = container.querySelector('#input-addon-max-kuota');
              const errorEl = container.querySelector('#addon-modal-error');

              const nama = inputNama?.value?.trim();
              const harga = parseInt(inputHarga?.value, 10);
              const maxKuota = parseInt(inputMaxKuota?.value, 10) || 5;

              if (!nama) {
                if (errorEl) {
                  errorEl.textContent = 'Nama add-on wajib diisi.';
                  errorEl.classList.remove('hidden');
                }
                return;
              }

              if (isNaN(harga) || harga < 0) {
                if (errorEl) {
                  errorEl.textContent = 'Harga harus berupa angka valid (>= 0).';
                  errorEl.classList.remove('hidden');
                }
                return;
              }

              try {
                if (editingAddon) {
                  await api.updateAddon(editingAddon.id, {
                    nama,
                    harga_satuan: harga,
                    max_kuota: maxKuota,
                    aktif: 1
                  });
                } else {
                  await api.createAddon({
                    nama,
                    tipe: 'extra_print',
                    harga_satuan: harga,
                    max_kuota: maxKuota,
                    aktif: 1
                  });
                }
                closeModal();
                await loadAddons();
              } catch (err) {
                if (errorEl) {
                  errorEl.textContent = err.message || 'Gagal menyimpan add-on';
                  errorEl.classList.remove('hidden');
                }
              }
            },
            'MENYIMPAN...'
          )
        );
      }

      loadAddons();
    },

    unmount() {
      container = null;
      editingAddon = null;
    }
  };
}
