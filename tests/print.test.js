import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { printPhoto } from '../src/shared/print.js';

describe('Unified Print Helper (PRD F-12, F-30)', () => {
  let originalDocument;
  let originalWindow;
  let containerElements = [];

  beforeEach(() => {
    containerElements = [];
    vi.useFakeTimers();

    // Mock document & DOM
    const mockDoc = {
      getElementById: vi.fn((id) => {
        return containerElements.find((el) => el.id === id) || null;
      }),
      createElement: vi.fn((tag) => {
        const el = {
          tagName: tag.toUpperCase(),
          id: '',
          innerHTML: '',
          childNodes: [],
          parentNode: null,
          remove: vi.fn(function () {
            if (this.parentNode) {
              const idx = this.parentNode.childNodes.indexOf(this);
              if (idx >= 0) this.parentNode.childNodes.splice(idx, 1);
              this.parentNode = null;
            }
          }),
          querySelectorAll: vi.fn((sel) => {
            if (sel === 'img') {
              // Parse out img tags from innerHTML
              const matches = (el.innerHTML || '').match(/<img[^>]*>/g) || [];
              return matches.map((m) => {
                const srcMatch = m.match(/src="([^"]*)"/);
                return {
                  complete: true,
                  naturalWidth: 1200,
                  src: srcMatch ? srcMatch[1] : '',
                  decode: vi.fn().mockResolvedValue(undefined)
                };
              });
            }
            return [];
          })
        };
        return el;
      }),
      body: {
        childNodes: [],
        appendChild: vi.fn((child) => {
          child.parentNode = mockDoc.body;
          mockDoc.body.childNodes.push(child);
          containerElements.push(child);
          return child;
        })
      }
    };

    globalThis.document = mockDoc;
    globalThis.window = {
      print: vi.fn(),
      photobooth: {
        printSilent: vi.fn().mockResolvedValue({ success: true })
      }
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    delete globalThis.document;
    delete globalThis.window;
  });

  it('rejects with error when compositeUrl is missing or invalid', async () => {
    const resEmpty = await printPhoto({ compositeUrl: '' });
    expect(resEmpty.success).toBe(false);
    expect(resEmpty.error).toMatch(/tidak valid/i);

    const resNull = await printPhoto({ compositeUrl: null });
    expect(resNull.success).toBe(false);

    const resSpaces = await printPhoto({ compositeUrl: '   ' });
    expect(resSpaces.success).toBe(false);
  });

  it('creates DOM container with the correct number of copies (.print-page)', async () => {
    const printPromise = printPhoto({
      compositeUrl: 'data:image/jpeg;base64,mockdata',
      copies: 3
    });

    await vi.runAllTimersAsync();
    const res = await printPromise;

    expect(res.success).toBe(true);
    expect(globalThis.document.createElement).toHaveBeenCalledWith('div');
    expect(globalThis.document.body.appendChild).toHaveBeenCalled();

    const created = containerElements.find((el) => el.id === 'photobooth-print-container');
    expect(created).toBeDefined();
    expect(created.innerHTML).toContain('print-page');

    // Count print-page instances
    const pageMatches = created.innerHTML.match(/class="print-page"/g) || [];
    expect(pageMatches.length).toBe(3);
  });

  it('invokes window.photobooth.printSilent with single copy (N pages in CSS)', async () => {
    const printPromise = printPhoto({
      compositeUrl: 'http://localhost:3000/photos/sample.jpg',
      copies: 2
    });

    await vi.runAllTimersAsync();
    await printPromise;

    expect(globalThis.window.photobooth.printSilent).toHaveBeenCalledWith(
      expect.objectContaining({
        copies: 1,
        margins: { marginType: 'none' },
        color: true,
        printBackground: true
      })
    );
  });

  it('falls back to window.print() if window.photobooth is unavailable', async () => {
    delete globalThis.window.photobooth;

    const printPromise = printPhoto({
      compositeUrl: 'http://localhost:3000/photos/sample.jpg',
      copies: 1
    });

    await vi.runAllTimersAsync();
    const res = await printPromise;

    expect(res.success).toBe(true);
    expect(globalThis.window.print).toHaveBeenCalled();
  });

  it('cleans up print container after 3.5 seconds delay to prevent spooler truncation', async () => {
    const printPromise = printPhoto({
      compositeUrl: 'data:image/jpeg;base64,mockdata',
      copies: 1
    });

    // Advance 200ms (during decoding and printing)
    await vi.advanceTimersByTimeAsync(200);
    const created = containerElements.find((el) => el.id === 'photobooth-print-container');
    expect(created).toBeDefined();
    expect(created.remove).not.toHaveBeenCalled();

    // Advance past 3500ms
    await vi.advanceTimersByTimeAsync(3600);
    await printPromise;

    expect(created.remove).toHaveBeenCalled();
  });
});
