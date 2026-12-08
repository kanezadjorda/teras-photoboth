import { api } from '../shared/api.js';
import { ADMIN_ROUTES, DEFAULTS, TIMEOUTS } from '../shared/constants.js';
import { getCameraDevices } from '../shared/camera.js';
import { parseAdminRoute, toAdminHash } from './router.js';
import { createHomeScreen } from './screens/home.js';
import { createEventsScreen } from './screens/events.js';
import { createReportsScreen } from './screens/reports.js';
import { createSettingsScreen } from './screens/settings.js';
import { createTemplateEditor } from './screens/template-editor.js';
import { createAddonsScreen } from './screens/addons.js';

const SSE_URL = `http://localhost:${DEFAULTS.SERVER_PORT}/api/sse`;
const SSE_EVENTS = [
  'session_created',
  'session_updated',
  'payment_paid',
  'payment_expired',
  'payment_cancelled',
  'addon_order_created',
  'addon_paid',
  'addon_printed'
];

const SIDEBAR_COLLAPSED_KEY = 'admin_sidebar_collapsed';

const NAV_ITEMS = [
  {
    route: ADMIN_ROUTES.HOME,
    label: 'BERANDA',
    icon: `<svg class="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6"/></svg>`
  },
  {
    route: ADMIN_ROUTES.EVENTS,
    label: 'EVENT',
    icon: `<svg class="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="0" stroke-width="1.75"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" d="M16 2v4M8 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01"/></svg>`
  },
  {
    route: ADMIN_ROUTES.REPORTS,
    label: 'LAPORAN',
    icon: `<svg class="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"/></svg>`
  },
  {
    route: ADMIN_ROUTES.TEMPLATES,
    label: 'TEMPLATE',
    icon: `<svg class="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="0" stroke-width="1.75"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" d="M3 10h18M10 21V10"/></svg>`
  },
  {
    route: ADMIN_ROUTES.ADDONS,
    label: 'ADD-ONS',
    icon: `<svg class="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="0" stroke-width="1.75"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" d="M12 7v10M7 12h10"/></svg>`
  },
  {
    route: ADMIN_ROUTES.SETTINGS,
    label: 'PENGATURAN',
    icon: `<svg class="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"/><circle cx="12" cy="12" r="3" stroke-width="1.75"/></svg>`
  }
];

export function createAdminShell({ onLock }) {
  let container = null;
  let contentEl = null;
  let currentScreen = null;
  let pollTimer = null;
  let sse = null;
  let lastWaitingSessionId = null;

  const refreshTopBar = () => {
    updateEventStatus();
    updateCameraStatus();
    updatePrinterStatus();
  };

  const screenFactories = {
    [ADMIN_ROUTES.HOME]: () => createHomeScreen({ onStatusChange: refreshTopBar }),
    [ADMIN_ROUTES.EVENTS]: () => createEventsScreen({ onStatusChange: refreshTopBar }),
    [ADMIN_ROUTES.REPORTS]: () => createReportsScreen(),
    [ADMIN_ROUTES.TEMPLATES]: () =>
      createTemplateEditor({ onBack: () => { window.location.hash = toAdminHash(ADMIN_ROUTES.HOME); } }),
    [ADMIN_ROUTES.ADDONS]: () => createAddonsScreen(),
    [ADMIN_ROUTES.SETTINGS]: () => createSettingsScreen()
  };

  function renderRoute() {
    const route = parseAdminRoute(window.location.hash);
    currentScreen?.unmount?.();
    contentEl.innerHTML = '';
    currentScreen = screenFactories[route]();
    currentScreen.mount(contentEl);
    highlightNav(route);
  }

  function highlightNav(route) {
    if (!container) return;
    const navLinks = container.querySelectorAll('[data-route]');
    navLinks.forEach((link) => {
      const isActive = link.getAttribute('data-route') === route;
      if (isActive) {
        link.classList.remove('text-[#A3A3A3]', 'hover:bg-[#171717]', 'hover:text-white');
        link.classList.add('bg-[#FAFAFA]', 'text-[#0A0A0A]', 'font-semibold');
        link.setAttribute('aria-current', 'page');
      } else {
        link.classList.remove('bg-[#FAFAFA]', 'text-[#0A0A0A]', 'font-semibold');
        link.classList.add('text-[#A3A3A3]', 'hover:bg-[#171717]', 'hover:text-white');
        link.removeAttribute('aria-current');
      }
    });
  }

  async function updateEventStatus() {
    if (!container) return;
    const topbarEvent = container.querySelector('#topbar-event');
    if (!topbarEvent) return;
    try {
      const res = await api.getEvents();
      const activeEvent = res.data?.find((e) => e.aktif === 1);
      if (activeEvent) {
        topbarEvent.textContent = `EVENT: ${activeEvent.nama.toUpperCase()}`;
        topbarEvent.className = 'chip-sb border border-[#2BB673]/40 text-[#0A0A0A] bg-[#2BB673]/10 text-xs';
      } else {
        topbarEvent.textContent = 'EVENT: TANPA EVENT';
        topbarEvent.className = 'chip-sb border border-[#FFD166]/40 text-[#0A0A0A] bg-[#FFD166]/10 text-xs';
      }
    } catch (err) {
      topbarEvent.textContent = 'EVENT: ERROR';
      topbarEvent.className = 'chip-sb border border-[#E5484D]/40 text-[#E5484D] bg-[#E5484D]/10 text-xs';
    }
  }

  async function updateCameraStatus() {
    if (!container) return;
    const topbarCamera = container.querySelector('#topbar-camera');
    if (!topbarCamera) return;
    try {
      const devices = await getCameraDevices();
      if (!devices || devices.length === 0) {
        topbarCamera.textContent = 'KAMERA: TIDAK ADA';
        topbarCamera.className = 'chip-sb border border-[#E5484D]/40 text-[#E5484D] bg-[#E5484D]/10 text-xs';
        return;
      }
      const savedCamId = typeof localStorage !== 'undefined' ? localStorage.getItem('selected_camera_id') : null;
      let selectedDev = devices.find((d) => d.deviceId === savedCamId);
      if (!selectedDev) {
        selectedDev = devices.find((d) => d.isExternal) || devices[0];
      }
      if (selectedDev.isExternal) {
        topbarCamera.textContent = 'KAMERA: EKSTERNAL';
        topbarCamera.className = 'chip-sb border border-[#2BB673]/40 text-[#0A0A0A] bg-[#2BB673]/10 text-xs';
      } else {
        topbarCamera.textContent = 'KAMERA: LAPTOP';
        topbarCamera.className = 'chip-sb border border-[#2BB673]/40 text-[#0A0A0A] bg-[#2BB673]/10 text-xs';
      }
    } catch (err) {
      topbarCamera.textContent = 'KAMERA: ERROR';
      topbarCamera.className = 'chip-sb border border-[#E5484D]/40 text-[#E5484D] bg-[#E5484D]/10 text-xs';
    }
  }

  async function updatePrinterStatus() {
    if (!container) return;
    const topbarPrinter = container.querySelector('#topbar-printer');
    if (!topbarPrinter) return;
    try {
      let printers = [];
      if (window.photobooth?.getPrinters) {
        printers = await window.photobooth.getPrinters();
      }
      if (!printers || printers.length === 0) {
        topbarPrinter.textContent = 'PRINTER: TIDAK ADA';
        topbarPrinter.className = 'chip-sb border border-[#E5484D]/40 text-[#E5484D] bg-[#E5484D]/10 text-xs';
      } else {
        topbarPrinter.textContent = 'PRINTER: OK';
        topbarPrinter.className = 'chip-sb border border-[#2BB673]/40 text-[#0A0A0A] bg-[#2BB673]/10 text-xs';
      }
    } catch (err) {
      topbarPrinter.textContent = 'PRINTER: ERROR';
      topbarPrinter.className = 'chip-sb border border-[#E5484D]/40 text-[#E5484D] bg-[#E5484D]/10 text-xs';
    }
  }

  async function pollWaitingSession() {
    try {
      const res = await api.getCurrentSession();
      const waitingId = res.data?.status === 'waiting_payment' ? res.data.id : null;
      if (waitingId !== lastWaitingSessionId) {
        lastWaitingSessionId = waitingId;
        currentScreen?.refresh?.();
      }
    } catch (err) {
      console.warn('[Admin] Gagal mengecek sesi aktif:', err.message);
    }
  }


  function connectServerEvents() {
    try {
      sse = new EventSource(SSE_URL);
      const handleServerEvent = () => {
        pollWaitingSession();
        currentScreen?.refresh?.();
      };
      SSE_EVENTS.forEach((name) => sse.addEventListener(name, handleServerEvent));
    } catch (err) {
      console.warn('[Admin] SSE tidak tersedia:', err.message);
    }
  }

  return {
    mount(parent) {
      container = document.createElement('div');
      container.className = 'flex min-h-screen';
      container.innerHTML = renderLayout();
      parent.appendChild(container);
      contentEl = container.querySelector('#admin-content');

      const sidebar = container.querySelector('#admin-sidebar');
      const backdrop = container.querySelector('#sidebar-backdrop');
      const toggleBtn = container.querySelector('#btn-toggle-sidebar');
      const closeBtn = container.querySelector('#btn-close-sidebar');

      let isSidebarCollapsed = false;
      try {
        isSidebarCollapsed = localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
      } catch (_) {
        isSidebarCollapsed = false;
      }
      applySidebarCollapse(isSidebarCollapsed);

      const toggleCollapse = () => {
        isSidebarCollapsed = !isSidebarCollapsed;
        try {
          localStorage.setItem(SIDEBAR_COLLAPSED_KEY, isSidebarCollapsed ? 'true' : 'false');
        } catch (_) {}
        applySidebarCollapse(isSidebarCollapsed);
      };

      container.querySelector('#btn-collapse-sidebar')?.addEventListener('click', toggleCollapse);

      const openSidebar = () => {
        sidebar?.classList.remove('-translate-x-full');
        backdrop?.classList.remove('hidden');
      };

      const closeSidebar = () => {
        sidebar?.classList.add('-translate-x-full');
        backdrop?.classList.add('hidden');
      };

      toggleBtn?.addEventListener('click', openSidebar);
      closeBtn?.addEventListener('click', closeSidebar);
      backdrop?.addEventListener('click', closeSidebar);

      container.querySelectorAll('[data-route]').forEach((link) => {
        link.addEventListener('click', () => {
          if (window.innerWidth < 768) {
            closeSidebar();
          }
        });
      });

      container.querySelector('#btn-lock-panel').addEventListener('click', () => onLock?.());
      window.addEventListener('hashchange', renderRoute);

      if (!window.location.hash) {
        window.location.hash = toAdminHash(ADMIN_ROUTES.HOME);
      }
      renderRoute();
      refreshTopBar();
      pollWaitingSession();
      pollTimer = setInterval(pollWaitingSession, TIMEOUTS.PAYMENT_POLL_INTERVAL_MS);
      connectServerEvents();
    },
    unmount() {
      window.removeEventListener('hashchange', renderRoute);
      clearInterval(pollTimer);
      sse?.close();
      currentScreen?.unmount?.();
      currentScreen = null;
      container?.remove();
      container = null;
    }
  };

  function applySidebarCollapse(isCollapsed) {
    if (!container) return;
    const sidebar = container.querySelector('#admin-sidebar');
    const headerEl = container.querySelector('#sidebar-header');
    const brandFull = container.querySelector('#sidebar-brand-full');
    const brandMini = container.querySelector('#sidebar-brand-mini');
    const collapseBtn = container.querySelector('#btn-collapse-sidebar');
    const navEl = container.querySelector('#sidebar-nav');
    const navTexts = container.querySelectorAll('.nav-text');
    const navItems = container.querySelectorAll('.nav-item');
    const lockText = container.querySelector('#btn-lock-text');
    const lockBtn = container.querySelector('#btn-lock-panel');

    if (isCollapsed) {
      // MODE TERTUTUP (COLLAPSED): Hanya icon/logo modul yang muncul
      sidebar?.classList.remove('md:w-60');
      sidebar?.classList.add('md:w-16');

      headerEl?.classList.remove('justify-between', 'px-4');
      headerEl?.classList.add('justify-center', 'px-2');

      brandFull?.classList.add('hidden');
      brandMini?.classList.add('hidden');

      if (collapseBtn) {
        collapseBtn.setAttribute('title', 'Buka Sidebar');
        collapseBtn.setAttribute('aria-label', 'Buka Sidebar');
        collapseBtn.innerHTML = `
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 5l7 7-7 7M5 5l7 7-7 7"/>
          </svg>
        `;
      }

      navEl?.classList.remove('px-2');
      navEl?.classList.add('px-1.5');

      navTexts.forEach((el) => el.classList.add('hidden'));
      navItems.forEach((el) => {
        el.classList.add('justify-center', 'px-0');
        el.classList.remove('px-3.5');
      });

      lockText?.classList.add('hidden');
      lockBtn?.classList.add('px-0', 'justify-center');
    } else {
      // MODE TERBUKA (EXPANDED): Icon dan teks judul modul muncul bersama
      sidebar?.classList.remove('md:w-16');
      sidebar?.classList.add('md:w-60');

      headerEl?.classList.remove('justify-center', 'px-2');
      headerEl?.classList.add('justify-between', 'px-4');

      brandFull?.classList.remove('hidden');
      brandMini?.classList.add('hidden');

      if (collapseBtn) {
        collapseBtn.setAttribute('title', 'Tutup Sidebar');
        collapseBtn.setAttribute('aria-label', 'Tutup Sidebar');
        collapseBtn.innerHTML = `
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 19l-7-7 7-7m8 14l-7-7 7-7"/>
          </svg>
        `;
      }

      navEl?.classList.remove('px-1.5');
      navEl?.classList.add('px-2');

      navTexts.forEach((el) => el.classList.remove('hidden'));
      navItems.forEach((el) => {
        el.classList.remove('justify-center', 'px-0');
        el.classList.add('px-3.5');
      });

      lockText?.classList.remove('hidden');
      lockBtn?.classList.remove('px-0', 'justify-center');
    }
  }
}

function renderLayout() {
  const navHtml = NAV_ITEMS.map((item) => `
      <a href="#/${item.route}" data-route="${item.route}" title="${item.label}"
         class="nav-item group relative flex items-center h-10 px-3.5 font-mono text-xs uppercase tracking-wider text-[#A3A3A3] hover:text-white hover:bg-[#171717] transition-all duration-150
                focus-visible:outline focus-visible:outline-1 focus-visible:outline-white">
        <span class="nav-icon shrink-0 flex items-center justify-center">${item.icon}</span>
        <span class="nav-text ml-3 truncate transition-opacity duration-150">${item.label}</span>
      </a>
    `).join('');

  return `
    <!-- Mobile Backdrop -->
    <div id="sidebar-backdrop" class="fixed inset-0 bg-black/60 z-40 hidden md:hidden backdrop-blur-xs"></div>

    <!-- Responsive Sidebar Drawer on mobile, collapsible on md+ -->
    <aside id="admin-sidebar" class="fixed inset-y-0 left-0 z-50 w-60 md:w-60 bg-[#0A0A0A] text-[#FAFAFA] flex flex-col transition-all duration-200 -translate-x-full md:translate-x-0 md:h-screen md:sticky md:top-0 md:shrink-0 border-r border-[#262626]">
      <div id="sidebar-header" class="h-16 px-4 border-b border-[#262626] flex items-center justify-between">
        <div id="sidebar-brand-full" class="min-w-0">
          <p class="font-semibold text-sm uppercase leading-tight text-white tracking-tight">TERAS<br/>PHOTOBOOTH</p>
          <p class="font-mono text-[9px] text-[#A3A3A3] mt-0.5 tracking-wider uppercase">PANEL OPERATOR</p>
        </div>
        <div id="sidebar-brand-mini" class="hidden font-mono font-bold text-xs tracking-tighter text-white py-1">
          TP
        </div>
        <button id="btn-collapse-sidebar" class="hidden md:flex items-center justify-center w-8 h-8 text-[#A3A3A3] hover:text-white hover:bg-[#171717] border border-[#262626] transition-colors cursor-pointer shrink-0" title="Tutup Sidebar" aria-label="Buka atau tutup sidebar">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 19l-7-7 7-7m8 14l-7-7 7-7"/>
          </svg>
        </button>
        <button id="btn-close-sidebar" class="md:hidden text-[#A3A3A3] hover:text-white p-1 font-mono text-base" aria-label="Tutup menu">✕</button>
      </div>
      <nav id="sidebar-nav" class="flex-1 py-4 px-2 space-y-1 overflow-y-auto" aria-label="Menu admin">
        ${navHtml}
      </nav>
      <div class="p-3 border-t border-[#262626]">
        <button id="btn-lock-panel" class="btn-sb-secondary w-full py-2.5 text-xs font-mono uppercase tracking-wider flex items-center justify-center gap-2" title="KUNCI PANEL">
          <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/>
          </svg>
          <span id="btn-lock-text">KUNCI PANEL</span>
        </button>
      </div>
    </aside>

    <div class="flex-1 min-w-0 flex flex-col w-full bg-[#FAFAFA]">
      <header class="sticky top-0 z-40 bg-white border-b border-[#E5E5E5] px-4 sm:px-6 lg:px-8 py-3 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        <div class="flex items-center gap-2 sm:gap-3 md:hidden">
          <!-- Mobile Drawer Toggle -->
          <button id="btn-toggle-sidebar" class="btn-sb-secondary px-3 py-1.5 h-9 text-xs font-mono flex items-center gap-1.5 cursor-pointer" aria-label="Buka menu navigasi">
            <span>☰</span>
            <span>MENU</span>
          </button>
        </div>
        <div class="flex flex-wrap items-center gap-1.5 sm:gap-2 md:gap-3 ml-auto">
          <span id="topbar-camera" class="chip-sb text-[10px] sm:text-xs">KAMERA: ...</span>
          <span id="topbar-printer" class="chip-sb text-[10px] sm:text-xs">PRINTER: ...</span>
          <span id="topbar-event" class="chip-sb text-[10px] sm:text-xs max-w-[200px] sm:max-w-xs truncate">EVENT: ...</span>
        </div>
      </header>
      <main id="admin-content" class="flex-1 p-4 sm:p-6 lg:p-8 xl:p-10 w-full max-w-7xl 2xl:max-w-[1600px] mx-auto"></main>
    </div>
  `;
}

