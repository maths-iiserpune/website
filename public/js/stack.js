/* Smooth batched rAF + exponential inertia damping engine for stacked pushback sheets.
 *
 * Short sections (shorter than COMPACT_RATIO of the visible area below the sticky
 * navbar) are automatically switched to natural scrolling (`.stack-sheet--compact`)
 * with a bottom corner bleed (`.has-next-sheet`) so they never pin awkwardly or
 * leave the previous layer exposed underneath.
 *
 * Pushback progress is measured strictly from actual geometric overlap between a
 * sticky sheet and the next visible sheet gliding over it, so no sheet ever starts
 * dimmed or scaled down on initial load.
 */

const getHeaderHeight = () => {
  const val = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-height'));
  return Number.isFinite(val) && val > 0 ? val : 70;
};
const COMPACT_RATIO = 0.72;
const DAMPING = 11;
const EPS = 0.0004;

function isVisible(el) {
  return Boolean(el && !el.hidden && el.offsetParent !== null);
}

let activeCleanup = null;

export function initStackSheets() {
  if (typeof activeCleanup === 'function') {
    activeCleanup();
    activeCleanup = null;
  }

  const sheets = Array.from(document.querySelectorAll('.stack-sheet'));
  if (!sheets.length) return;

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const entries = sheets.map((wrapper) => ({
    wrapper,
    inner: wrapper.querySelector('.stack-sheet__inner'),
    veil: wrapper.querySelector('.stack-sheet__veil'),
    compact: false,
    visible: false,
    isLastVisible: false,
    nextVisible: null,
    current: 0,
    target: 0,
  }));

  const updateOffsets = () => {
    const vh = window.innerHeight;
    const headerH = getHeaderHeight();
    const available = Math.max(vh - headerH, 1);
    const minStickyHeight = available * COMPACT_RATIO;

    const visibleEntries = [];
    for (const e of entries) {
      e.visible = isVisible(e.wrapper);
      if (e.visible) visibleEntries.push(e);
    }

    visibleEntries.forEach((e, i) => {
      e.isLastVisible = i === visibleEntries.length - 1;
      e.nextVisible = e.isLastVisible ? null : visibleEntries[i + 1].wrapper;

      const h = e.wrapper.offsetHeight;
      let nextEl = e.wrapper.nextElementSibling || (e.wrapper.parentElement ? e.wrapper.parentElement.nextElementSibling : null);
      while (nextEl && nextEl.hidden) nextEl = nextEl.nextElementSibling;
      const sameParentNext = Boolean(e.nextVisible && nextEl === e.nextVisible);
      e.compact = e.isLastVisible || h < minStickyHeight;

      e.wrapper.classList.toggle('stack-sheet--compact', e.compact);
      e.wrapper.classList.toggle('has-next-sheet', sameParentNext);

      if (e.compact) {
        if (e.wrapper.style.top) e.wrapper.style.top = '';
      } else {
        const topVal = `${Math.round(h <= available ? headerH : vh - h)}px`;
        if (e.wrapper.style.top !== topVal) e.wrapper.style.top = topVal;
      }
    });
  };

  const apply = (e, p) => {
    if (!e.inner) return;
    if (p <= EPS || e.compact) {
      e.inner.style.transform = 'translate3d(0, 0, 0) scale(1)';
      e.inner.style.opacity = '1';
      if (e.veil) e.veil.style.opacity = '0';
      return;
    }
    const eased = p * p * (3 - 2 * p);
    const scale = 1 - eased * 0.038;
    const ty = eased * -10;
    const op = 1 - eased * 0.24;
    e.inner.style.transform = `translate3d(0, ${ty}px, 0) scale(${scale})`;
    e.inner.style.opacity = String(op);
    if (e.veil) e.veil.style.opacity = String(eased * 0.5);
  };

  const sample = () => {
    const vh = window.innerHeight;
    const span = Math.max(vh - getHeaderHeight(), 1);

    for (const e of entries) {
      if (!e.visible || e.compact || e.isLastVisible || !e.nextVisible || reduced) {
        e.target = 0;
        continue;
      }
      const sheetRect = e.wrapper.getBoundingClientRect();
      const nextRect = e.nextVisible.getBoundingClientRect();
      const overlap = Math.max(0, sheetRect.bottom - nextRect.top);
      const maxOverlap = Math.max(Math.min(sheetRect.height, span), 1);
      const raw = overlap / maxOverlap;
      e.target = raw < 0 ? 0 : raw > 1 ? 1 : raw;
    }
  };

  let rafId = 0;
  let last = 0;

  const tick = (now) => {
    rafId = 0;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
    last = now;
    sample();

    const alpha = 1 - Math.exp(-DAMPING * dt);
    let moving = false;

    for (const e of entries) {
      const diff = e.target - e.current;
      if (Math.abs(diff) <= EPS) {
        e.current = e.target;
      } else {
        e.current += diff * alpha;
        moving = true;
      }
      apply(e, e.current);
    }

    if (moving) {
      rafId = requestAnimationFrame(tick);
    } else {
      last = 0;
    }
  };

  const schedule = () => {
    if (!rafId) rafId = requestAnimationFrame(tick);
  };

  const handleResize = () => {
    updateOffsets();
    schedule();
  };

  const ro = new ResizeObserver(handleResize);
  entries.forEach((e) => ro.observe(e.wrapper));

  updateOffsets();
  sample();
  entries.forEach((e) => {
    e.current = e.target;
    apply(e, e.current);
  });

  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', handleResize, { passive: true });
  window.addEventListener('stack:refresh', handleResize);

  activeCleanup = () => {
    if (rafId) cancelAnimationFrame(rafId);
    ro.disconnect();
    window.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', handleResize);
    window.removeEventListener('stack:refresh', handleResize);
  };
}
