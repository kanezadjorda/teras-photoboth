import { describe, it, expect } from 'vitest';
import { ADMIN_ROUTES } from '../src/shared/constants.js';

describe('Admin Shell Sidebar Modules & Navigation (PRD F-13, F-14)', () => {
  it('defines valid routes and labels for all admin modules', () => {
    const requiredModules = [
      ADMIN_ROUTES.HOME,
      ADMIN_ROUTES.EVENTS,
      ADMIN_ROUTES.REPORTS,
      ADMIN_ROUTES.TEMPLATES,
      ADMIN_ROUTES.ADDONS,
      ADMIN_ROUTES.SETTINGS
    ];

    expect(requiredModules).toHaveLength(6);
    requiredModules.forEach((mod) => {
      expect(typeof mod).toBe('string');
      expect(mod.length).toBeGreaterThan(0);
    });
  });

  it('verifies that each admin route hash maps correctly', () => {
    expect(ADMIN_ROUTES.HOME).toBe('beranda');
    expect(ADMIN_ROUTES.EVENTS).toBe('event');
    expect(ADMIN_ROUTES.REPORTS).toBe('laporan');
    expect(ADMIN_ROUTES.TEMPLATES).toBe('template');
    expect(ADMIN_ROUTES.ADDONS).toBe('addon');
    expect(ADMIN_ROUTES.SETTINGS).toBe('pengaturan');
  });
});
