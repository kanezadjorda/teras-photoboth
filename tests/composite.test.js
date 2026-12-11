import { describe, it, expect } from 'vitest';
import {
  calculateCoverFit,
  calculateContainFit,
  calculateCropGuideRect,
  getSlotPhotoIndex,
  getSlotForPhotoIndex,
  getUniquePhotoCount,
  getSlotRotation,
  getSlotPhotoSize,
  renderComposite
} from '../src/shared/composite.js';
import { getTemplateUrl, getPhotoUrl, SERVER_ORIGIN } from '../src/shared/api.js';

describe('Composite Engine - calculateCoverFit', () => {
  it('handles identical aspect ratios with no crop', () => {
    const result = calculateCoverFit(1920, 1080, 1920, 1080);
    expect(result).toEqual({ sx: 0, sy: 0, sw: 1920, sh: 1080 });
  });

  it('crops left and right when source is wider than target slot', () => {
    // 16:9 source (1920x1080) into 1:1 slot (500x500)
    const result = calculateCoverFit(1920, 1080, 500, 500);
    expect(result.sh).toBe(1080);
    expect(result.sw).toBe(1080);
    expect(result.sx).toBe(420); // (1920 - 1080) / 2
    expect(result.sy).toBe(0);
  });

  it('crops top and bottom when source is taller than target slot', () => {
    // 9:16 source (1080x1920) into 1:1 slot (500x500)
    const result = calculateCoverFit(1080, 1920, 500, 500);
    expect(result.sw).toBe(1080);
    expect(result.sh).toBe(1080);
    expect(result.sx).toBe(0);
    expect(result.sy).toBe(420); // (1920 - 1080) / 2
  });

  it('handles typical 4R slot dimensions accurately', () => {
    // 1920x1080 camera into standard slot 500x380 (aspect ~ 1.315)
    // 1920/1080 = 1.777 > 1.315 -> wider, crop sides
    const result = calculateCoverFit(1920, 1080, 500, 380);
    expect(result.sh).toBe(1080);
    expect(result.sw).toBe(Math.round(1080 * (500 / 380)));
    expect(result.sx).toBe(Math.round((1920 - result.sw) / 2));
    expect(result.sy).toBe(0);
  });

  it('throws error for non-positive dimensions', () => {
    expect(() => calculateCoverFit(0, 1080, 500, 500)).toThrow();
    expect(() => calculateCoverFit(1920, -10, 500, 500)).toThrow();
    expect(() => calculateCoverFit(1920, 1080, 0, 500)).toThrow();
  });
});

describe('Slot Photo Index Logic (Double Strip / Shared Slots)', () => {
  it('correctly retrieves 1-based photo index with fallback to slot position', () => {
    expect(getSlotPhotoIndex({ x: 0, y: 0, w: 100, h: 100, photo_index: 2 }, 0)).toBe(2);
    expect(getSlotPhotoIndex({ x: 0, y: 0, w: 100, h: 100, photo_index: '3' }, 0)).toBe(3);
    // Fallback when missing or invalid
    expect(getSlotPhotoIndex({ x: 0, y: 0, w: 100, h: 100 }, 0)).toBe(1);
    expect(getSlotPhotoIndex({ x: 0, y: 0, w: 100, h: 100 }, 3)).toBe(4);
    expect(getSlotPhotoIndex({ x: 0, y: 0, w: 100, h: 100, photo_index: 0 }, 1)).toBe(2);
  });

  it('calculates unique photo count for double strip (6 slots, 3 photos)', () => {
    // 6-slot template where left strip is 1,2,3 and right strip is 1,2,3
    const doubleStripSlots = [
      { x: 50, y: 50, w: 500, h: 400, photo_index: 1 },
      { x: 50, y: 500, w: 500, h: 400, photo_index: 2 },
      { x: 50, y: 950, w: 500, h: 400, photo_index: 3 },
      { x: 650, y: 50, w: 500, h: 400, photo_index: 1 },
      { x: 650, y: 500, w: 500, h: 400, photo_index: 2 },
      { x: 650, y: 950, w: 500, h: 400, photo_index: 3 }
    ];

    expect(getUniquePhotoCount(doubleStripSlots)).toBe(3);
  });

  it('calculates unique photo count for standard 1:1 slots without explicit photo_index', () => {
    const standardSlots = [
      { x: 100, y: 100, w: 1000, h: 400 },
      { x: 100, y: 600, w: 1000, h: 400 },
      { x: 100, y: 1100, w: 1000, h: 400 },
      { x: 100, y: 1600, w: 1000, h: 400 }
    ];

    expect(getUniquePhotoCount(standardSlots)).toBe(4);
  });

  it('handles empty or undefined slot arrays with default photo count', () => {
    expect(getUniquePhotoCount([])).toBe(3);
    expect(getUniquePhotoCount(null)).toBe(3);
  });

  it('resolves active slot by 0-based shotIndex including shared photo_index templates (PRD F-34)', () => {
    const doubleStripSlots = [
      { x: 50, y: 50, w: 500, h: 500, photo_index: 1 },
      { x: 50, y: 600, w: 500, h: 350, photo_index: 2 },
      { x: 650, y: 50, w: 500, h: 500, photo_index: 1 },
      { x: 650, y: 600, w: 500, h: 350, photo_index: 2 }
    ];

    expect(getSlotForPhotoIndex(doubleStripSlots, 0)).toEqual(doubleStripSlots[0]);
    expect(getSlotForPhotoIndex(doubleStripSlots, 1)).toEqual(doubleStripSlots[1]);
    expect(getSlotForPhotoIndex([], 0)).toBeNull();
  });
});

describe('Crop Guide Pure Geometry Helpers (PRD F-34)', () => {
  it('calculates contain-fit dimensions for wider and taller containers', () => {
    // Container wider than 16:9 camera -> height-constrained
    expect(calculateContainFit(1920, 1080, 1400, 720)).toEqual({ width: 1280, height: 720 });
    // Container taller than 16:9 camera (portrait monitor) -> width-constrained
    expect(calculateContainFit(1920, 1080, 640, 1000)).toEqual({ width: 640, height: 360 });
    // Invalid dimensions return null
    expect(calculateContainFit(0, 1080, 1000, 700)).toBeNull();
    expect(calculateContainFit(1920, 1080, 0, 700)).toBeNull();
  });

  it('calculates crop guide percentages matching renderComposite cover-fit', () => {
    // 16:9 camera (1920x1080) into 1:1 square slot (500x500) -> sw=1080, sx=420
    const square = calculateCropGuideRect(1920, 1080, { w: 500, h: 500 });
    expect(square.widthPct).toBeCloseTo(56.25, 2);
    expect(square.leftPct).toBeCloseTo(21.875, 2);
    expect(square.heightPct).toBe(100);
    expect(square.topPct).toBe(0);
    expect(square.hasCrop).toBe(true);

    // 16:9 camera into 3:4 portrait slot (300x400) -> sw=810, sx=555
    const portrait = calculateCropGuideRect(1920, 1080, { w: 300, h: 400 });
    expect(portrait.widthPct).toBeCloseTo(42.1875, 2);
    expect(portrait.leftPct).toBeCloseTo(28.90625, 2);
    expect(portrait.heightPct).toBe(100);
    expect(portrait.hasCrop).toBe(true);

    // 16:9 camera into matching 16:9 slot -> no crop
    const matched = calculateCropGuideRect(1920, 1080, { w: 1600, h: 900 });
    expect(matched.leftPct).toBe(0);
    expect(matched.topPct).toBe(0);
    expect(matched.widthPct).toBe(100);
    expect(matched.heightPct).toBe(100);
    expect(matched.hasCrop).toBe(false);

    // Portrait camera (1080x1920) into landscape 4:3 slot (400x300) -> crops top & bottom
    const verticalCrop = calculateCropGuideRect(1080, 1920, { w: 400, h: 300 });
    expect(verticalCrop.widthPct).toBe(100);
    expect(verticalCrop.leftPct).toBe(0);
    expect(verticalCrop.heightPct).toBeCloseTo((810 / 1920) * 100, 2);
    expect(verticalCrop.topPct).toBeCloseTo((555 / 1920) * 100, 2);
    expect(verticalCrop.hasCrop).toBe(true);

    // Invalid slot returns null
    expect(calculateCropGuideRect(1920, 1080, null)).toBeNull();
    expect(calculateCropGuideRect(1920, 1080, { w: 0, h: 400 })).toBeNull();
  });
});

describe('Composite Rendering with Shared Slots', () => {

  it('correctly maps shared photos to multiple slots in renderComposite', () => {
    const drawCalls = [];
    const mockContext = {
      fillStyle: '',
      fillRect: () => {},
      save: () => {},
      beginPath: () => {},
      rect: () => {},
      clip: () => {},
      drawImage: (img, sx, sy, sw, sh, dx, dy, dw, dh) => {
        drawCalls.push({ img, dx, dy });
      },
      restore: () => {}
    };

    const mockCanvas = {
      getContext: () => mockContext,
      width: 0,
      height: 0
    };

    const photoA = { width: 1000, height: 1000, id: 'photoA' };
    const photoB = { width: 1000, height: 1000, id: 'photoB' };

    const slots = [
      { x: 10, y: 10, w: 200, h: 200, photo_index: 1 },
      { x: 10, y: 250, w: 200, h: 200, photo_index: 2 },
      { x: 250, y: 10, w: 200, h: 200, photo_index: 1 } // Shared with slot 1
    ];

    renderComposite({
      targetCanvas: mockCanvas,
      slots,
      photos: [photoA, photoB]
    });

    expect(drawCalls.length).toBe(3);
    // Slot 1 uses photoA
    expect(drawCalls[0].img).toBe(photoA);
    expect(drawCalls[0].dx).toBe(10);
    expect(drawCalls[0].dy).toBe(10);

    // Slot 2 uses photoB
    expect(drawCalls[1].img).toBe(photoB);
    expect(drawCalls[1].dx).toBe(10);
    expect(drawCalls[1].dy).toBe(250);

    // Slot 3 ALSO uses photoA (shared photo_index: 1)
    expect(drawCalls[2].img).toBe(photoA);
    expect(drawCalls[2].dx).toBe(250);
    expect(drawCalls[2].dy).toBe(10);
  });
});

describe('Asset URL Helpers (Packaged Electron file:// compatibility)', () => {
  it('resolves template and photo filenames or root-relative paths to local Express server origin', () => {
    expect(getTemplateUrl('strip-3.png')).toBe(`${SERVER_ORIGIN}/templates/strip-3.png`);
    expect(getTemplateUrl('/templates/tpl_123.png')).toBe(`${SERVER_ORIGIN}/templates/tpl_123.png`);
    expect(getTemplateUrl('templates/tpl_123.png')).toBe(`${SERVER_ORIGIN}/templates/tpl_123.png`);
    expect(getPhotoUrl('20261118-0001.jpg')).toBe(`${SERVER_ORIGIN}/photos/20261118-0001.jpg`);
    expect(getPhotoUrl('/photos/20261118-0001.jpg')).toBe(`${SERVER_ORIGIN}/photos/20261118-0001.jpg`);
  });

  it('preserves absolute http, data, and blob URLs and handles empty values', () => {
    expect(getTemplateUrl('data:image/png;base64,abc')).toBe('data:image/png;base64,abc');
    expect(getPhotoUrl('https://cdn.example.com/photo.jpg')).toBe('https://cdn.example.com/photo.jpg');
    expect(getPhotoUrl('blob:http://localhost/123')).toBe('blob:http://localhost/123');
    expect(getTemplateUrl('')).toBe('');
    expect(getPhotoUrl(null)).toBe('');
  });
});




describe('Slot photo rotation', () => {
  it('normalizes rotation to 0, 90, 180 or 270 clockwise degrees', () => {
    expect(getSlotRotation({ rotation: 90 })).toBe(90);
    expect(getSlotRotation({ rotation: '180' })).toBe(180);
    expect(getSlotRotation({ rotation: -90 })).toBe(270);
    expect(getSlotRotation({ rotation: 450 })).toBe(90);
    expect(getSlotRotation({ rotation: 45 })).toBe(0);
    expect(getSlotRotation({})).toBe(0);
    expect(getSlotRotation(null)).toBe(0);
  });

  it('swaps the photo area for quarter turns so the camera fills an upright frame', () => {
    const wideSlot = { x: 0, y: 0, w: 1000, h: 400 };
    expect(getSlotPhotoSize(wideSlot)).toEqual({ w: 1000, h: 400 });
    expect(getSlotPhotoSize({ ...wideSlot, rotation: 90 })).toEqual({ w: 400, h: 1000 });
    expect(getSlotPhotoSize({ ...wideSlot, rotation: 180 })).toEqual({ w: 1000, h: 400 });
    expect(getSlotPhotoSize({ ...wideSlot, rotation: 270 })).toEqual({ w: 400, h: 1000 });
  });

  it('shapes the capture crop guide after the rotated photo area', () => {
    const rect = calculateCropGuideRect(1920, 1080, { x: 0, y: 0, w: 1000, h: 400, rotation: 90 });
    expect(rect.slotAspect).toBeCloseTo(0.4);
    // A tall 2:5 crop of a 16:9 frame keeps the full height.
    expect(rect.heightPct).toBe(100);
    expect(rect.widthPct).toBeCloseTo((Math.round(1080 * 0.4) / 1920) * 100);
  });

  it('draws a rotated slot photo turned around the slot centre with swapped size', () => {
    const calls = [];
    const ctx = {
      fillStyle: '',
      fillRect: () => {},
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      rect: () => {},
      clip: () => {},
      translate: (x, y) => calls.push(['translate', x, y]),
      rotate: (rad) => calls.push(['rotate', rad]),
      scale: (x, y) => calls.push(['scale', x, y]),
      drawImage: (img, sx, sy, sw, sh, dx, dy, dw, dh) => calls.push(['drawImage', sw, sh, dx, dy, dw, dh])
    };
    const photo = { width: 1920, height: 1080 };

    renderComposite({
      targetCanvas: { getContext: () => ctx, width: 0, height: 0 },
      slots: [{ x: 100, y: 200, w: 1000, h: 400, rotation: 90 }],
      photos: [photo]
    });

    expect(calls[0]).toEqual(['translate', 600, 400]);
    expect(calls[1]).toEqual(['rotate', Math.PI / 2]);
    // Source crop is the upright 400x1000 (2:5) area; drawn 400 wide x 1000 tall before rotating.
    expect(calls[2]).toEqual(['drawImage', Math.round(1080 * 0.4), 1080, -200, -500, 400, 1000]);
  });
});
