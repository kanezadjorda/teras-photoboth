import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createIdleTimer } from '../src/shared/ui.js';
import { createInstructionsScreen } from '../src/kiosk/screens/instructions.js';
import { INSTRUCTIONS_COPY, EVENT_INSTRUCTIONS_COPY } from '../src/shared/copy.js';

describe('createIdleTimer Helper (PRD F-29)', () => {
  let listeners = {};
  let mockWindow;

  beforeEach(() => {
    vi.useFakeTimers();
    listeners = {};
    mockWindow = {
      addEventListener: vi.fn((evt, cb) => {
        listeners[evt] = cb;
      }),
      removeEventListener: vi.fn((evt) => {
        delete listeners[evt];
      }),
      dispatchEvent: vi.fn((evt) => {
        if (listeners[evt.type]) listeners[evt.type](evt);
      })
    };
    vi.stubGlobal('window', mockWindow);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('triggers onTimeout callback after specified timeout seconds', () => {
    const onTimeout = vi.fn();
    const timer = createIdleTimer({ timeoutSeconds: 60, onTimeout });

    timer.start();
    expect(onTimeout).not.toHaveBeenCalled();

    // Fast-forward 59 seconds
    vi.advanceTimersByTime(59000);
    expect(onTimeout).not.toHaveBeenCalled();

    // Fast-forward to 60 seconds
    vi.advanceTimersByTime(1000);
    expect(onTimeout).toHaveBeenCalledTimes(1);

    timer.stop();
  });

  it('resets timeout when user interaction happens', () => {
    const onTimeout = vi.fn();
    const timer = createIdleTimer({ timeoutSeconds: 60, onTimeout });

    timer.start();

    // Advance 40 seconds
    vi.advanceTimersByTime(40000);

    // Simulate user activity event
    if (listeners['pointerdown']) {
      listeners['pointerdown']({ type: 'pointerdown' });
    }

    // Advance another 40 seconds (total 80s, but reset at 40s -> only 40s elapsed since reset)
    vi.advanceTimersByTime(40000);
    expect(onTimeout).not.toHaveBeenCalled();

    // Advance remaining 20 seconds to reach 60s since reset
    vi.advanceTimersByTime(20000);
    expect(onTimeout).toHaveBeenCalledTimes(1);

    timer.stop();
  });

  it('stops timer cleanly and does not fire after stop()', () => {
    const onTimeout = vi.fn();
    const timer = createIdleTimer({ timeoutSeconds: 60, onTimeout });

    timer.start();
    vi.advanceTimersByTime(30000);

    timer.stop();
    vi.advanceTimersByTime(60000);

    expect(onTimeout).not.toHaveBeenCalled();
  });

  it('triggers onWarning countdown in the last warningSeconds before onTimeout', () => {
    const onWarning = vi.fn();
    const onWarningClear = vi.fn();
    const onTimeout = vi.fn();
    const timer = createIdleTimer({
      timeoutSeconds: 60,
      warningSeconds: 10,
      onWarning,
      onWarningClear,
      onTimeout
    });

    timer.start();

    vi.advanceTimersByTime(49000);
    expect(onWarning).not.toHaveBeenCalled();

    // At 50s -> 10 seconds remaining
    vi.advanceTimersByTime(1000);
    expect(onWarning).toHaveBeenLastCalledWith(10);

    // At 55s -> 5 seconds remaining
    vi.advanceTimersByTime(5000);
    expect(onWarning).toHaveBeenLastCalledWith(5);
    expect(onTimeout).not.toHaveBeenCalled();

    // At 60s -> timeout fires, warning never called with 0
    vi.advanceTimersByTime(5000);
    expect(onTimeout).toHaveBeenCalledTimes(1);
    expect(onWarning).toHaveBeenCalledTimes(10);
    expect(onWarning).toHaveBeenLastCalledWith(1);
    expect(onWarningClear).not.toHaveBeenCalled();

    timer.stop();
  });

  it('clears warning and resets countdown on user activity during warning window', () => {
    const onWarning = vi.fn();
    const onWarningClear = vi.fn();
    const onTimeout = vi.fn();
    const timer = createIdleTimer({
      timeoutSeconds: 60,
      warningSeconds: 10,
      onWarning,
      onWarningClear,
      onTimeout
    });

    timer.start();

    // Enter warning window at 52s (8s remaining)
    vi.advanceTimersByTime(52000);
    expect(onWarning).toHaveBeenLastCalledWith(8);

    // User clicks/moves mouse -> warning cleared, full 60s reset
    listeners['pointerdown']({ type: 'pointerdown' });
    expect(onWarningClear).toHaveBeenCalledTimes(1);

    // 49s later, still no new warning or timeout
    vi.advanceTimersByTime(49000);
    expect(onTimeout).not.toHaveBeenCalled();
    expect(onWarning).toHaveBeenCalledTimes(3); // 10, 9, 8 only

    // 1s later (50s after reset), warning starts fresh at 10
    vi.advanceTimersByTime(1000);
    expect(onWarning).toHaveBeenLastCalledWith(10);

    timer.stop();
    expect(onWarningClear).toHaveBeenCalledTimes(2);
  });
});

describe('Layar Tata Cara / Instructions Screen (PRD F-26, F-29)', () => {
  let listeners = {};
  let backBtn, nextBtn, idleWarningBanner, idleCountdownEl;

  beforeEach(() => {
    vi.useFakeTimers();
    listeners = {};
    const mockWindow = {
      addEventListener: vi.fn((evt, cb) => {
        listeners[evt] = cb;
      }),
      removeEventListener: vi.fn((evt) => {
        delete listeners[evt];
      })
    };

    const createMockElement = (tag, id = '') => {
      const elListeners = {};
      const el = {
        tagName: tag.toUpperCase(),
        id,
        className: '',
        innerHTML: '',
        textContent: '',
        dataset: {},
        classList: { add: vi.fn(), remove: vi.fn() },
        appendChild: vi.fn((child) => child),
        removeChild: vi.fn(),
        parentNode: { removeChild: vi.fn() },
        querySelector: vi.fn((sel) => {
          if (sel === '#btn-instructions-back') return backBtn;
          if (sel === '#btn-instructions-next') return nextBtn;
          if (sel === '#instructions-idle-warning') return idleWarningBanner;
          if (sel === '#instructions-idle-countdown') return idleCountdownEl;
          return null;
        }),
        addEventListener: vi.fn((evt, cb) => {
          elListeners[evt] = cb;
        }),
        removeEventListener: vi.fn((evt) => {
          delete elListeners[evt];
        }),
        click: vi.fn((e) => {
          if (elListeners['click']) {
            elListeners['click'](e || { preventDefault: vi.fn(), stopPropagation: vi.fn() });
          }
        })
      };
      return el;
    };

    backBtn = createMockElement('button', 'btn-instructions-back');
    nextBtn = createMockElement('button', 'btn-instructions-next');
    idleWarningBanner = createMockElement('div', 'instructions-idle-warning');
    idleCountdownEl = createMockElement('strong', 'instructions-idle-countdown');

    const mockDocument = {
      createElement: vi.fn((tag) => createMockElement(tag))
    };

    vi.stubGlobal('window', mockWindow);
    vi.stubGlobal('document', mockDocument);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders all 4 steps and copy correctly', () => {
    const onNext = vi.fn();
    const onBack = vi.fn();
    const onTimeout = vi.fn();

    const parent = {
      appendChild: vi.fn()
    };

    const screen = createInstructionsScreen({ onNext, onBack, onTimeout });
    screen.mount(parent);

    expect(parent.appendChild).toHaveBeenCalled();
    const container = parent.appendChild.mock.calls[0][0];
    expect(container.innerHTML).toContain(INSTRUCTIONS_COPY.title);
    expect(container.innerHTML).toContain(INSTRUCTIONS_COPY.subtitle);
    expect(container.innerHTML).toContain(INSTRUCTIONS_COPY.btnBack);
    expect(container.innerHTML).toContain(INSTRUCTIONS_COPY.btnNext);

    for (const step of INSTRUCTIONS_COPY.steps) {
      expect(container.innerHTML).toContain(step.title);
      expect(container.innerHTML).toContain(step.desc);
    }

    backBtn.click();
    expect(onBack).toHaveBeenCalledTimes(1);

    nextBtn.click();
    expect(onNext).toHaveBeenCalledTimes(1);

    screen.unmount();
  });

  it('shows warning banner during last 10s and hides it when user interacts', () => {
    const onTimeout = vi.fn();
    const parent = { appendChild: vi.fn() };

    const screen = createInstructionsScreen({
      onNext: vi.fn(),
      onBack: vi.fn(),
      onTimeout
    });

    screen.mount(parent);

    // At 49s, warning still hidden
    vi.advanceTimersByTime(49000);
    expect(idleWarningBanner.classList.remove).not.toHaveBeenCalled();

    // At 50s -> warning visible with countdown 10
    vi.advanceTimersByTime(1000);
    expect(idleWarningBanner.classList.remove).toHaveBeenCalledWith('hidden');
    expect(idleCountdownEl.textContent).toBe('10');

    // At 53s -> countdown 7
    vi.advanceTimersByTime(3000);
    expect(idleCountdownEl.textContent).toBe('7');

    // User moves/clicks -> warning hidden and timeout reset
    listeners['pointerdown']({ type: 'pointerdown' });
    expect(idleWarningBanner.classList.add).toHaveBeenCalledWith('hidden');

    vi.advanceTimersByTime(50000);
    expect(onTimeout).not.toHaveBeenCalled();
    expect(idleCountdownEl.textContent).toBe('10');

    // Remaining 10s elapse -> triggers onTimeout
    vi.advanceTimersByTime(10000);
    expect(onTimeout).toHaveBeenCalledTimes(1);

    screen.unmount();
  });

  it('triggers onTimeout when 60s idle timeout expires', () => {
    const onTimeout = vi.fn();
    const parent = { appendChild: vi.fn() };

    const screen = createInstructionsScreen({
      onNext: vi.fn(),
      onBack: vi.fn(),
      onTimeout
    });

    screen.mount(parent);
    expect(onTimeout).not.toHaveBeenCalled();

    vi.advanceTimersByTime(60000);
    expect(onTimeout).toHaveBeenCalledTimes(1);

    screen.unmount();
  });

  it('renders 3 steps without QRIS payment when isEventMode is true', () => {
    const onNext = vi.fn();
    const onBack = vi.fn();
    const onTimeout = vi.fn();
    const parent = { appendChild: vi.fn() };

    const screen = createInstructionsScreen({
      onNext,
      onBack,
      onTimeout,
      isEventMode: true
    });
    screen.mount(parent);

    const container = parent.appendChild.mock.calls[0][0];
    expect(container.innerHTML).toContain(EVENT_INSTRUCTIONS_COPY.subtitle);
    expect(container.innerHTML).toContain(EVENT_INSTRUCTIONS_COPY.btnNext);
    expect(container.innerHTML).toContain('lg:grid-cols-3');
    expect(container.innerHTML).not.toContain('BAYAR QRIS');

    for (const step of EVENT_INSTRUCTIONS_COPY.steps) {
      expect(container.innerHTML).toContain(step.title);
      expect(container.innerHTML).toContain(step.desc);
    }

    nextBtn.click();
    expect(onNext).toHaveBeenCalledTimes(1);

    screen.unmount();
  });
});

