/* Smooth batched rAF + exponential inertia damping engine for stacked pushback sheets */

const HEADER_HEIGHT = 72;
const DAMPING = 11;
const EPS = 0.0004;

export function initStackSheets() {
  const sheets = Array.from(document.querySelectorAll('.stack-sheet'));
  if (!sheets.length) return;

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const entries = sheets.map((wrapper, idx) => ({
    wrapper,
    inner: wrapper.querySelector('.stack-sheet__inner'),
    veil: wrapper.querySelector('.stack-sheet__veil'),
    isLast: idx === sheets.length - 1,
    current: 0,
    target: 0,
  }));

  const updateOffsets = () => {
    const vh = window.innerHeight;
    const tops = entries.map((e) => {
      const h = e.wrapper.offsetHeight;
      return Math.round(h <= vh - HEADER_HEIGHT ? HEADER_HEIGHT : vh - h);
    });
    entries.forEach((e, i) => {
      const val = `${tops[i]}px`;
      if (e.wrapper.style.top !== val) e.wrapper.style.top = val;
    });
  };

  const apply = (e, p) => {
    if (!e.inner) return;
    if (p <= EPS) {
      e.inner.style.transform = 'translate3d(0, 0, 0) scale(1)';
      e.inner.style.opacity = '1';
      if (e.veil) e.veil.style.opacity = '0';
      return;
    }
    const eased = p * p * (3 - 2 * p);
    const scale = 1 - eased * 0.038;
    const ty = eased * -10;
    const op = 1 - eased * 0.28;
    e.inner.style.transform = `translate3d(0, ${ty}px, 0) scale(${scale})`;
    e.inner.style.opacity = String(op);
    if (e.veil) e.veil.style.opacity = String(eased * 0.56);
  };

  const sample = () => {
    const vh = window.innerHeight;
    const span = Math.max(vh - HEADER_HEIGHT, 1);
    entries.forEach((e, i) => {
      if (e.isLast || reduced) {
        e.target = 0;
        return;
      }
      const next = entries[i + 1]?.wrapper;
      if (!next) {
        e.target = 0;
        return;
      }
      const raw = (vh - next.getBoundingClientRect().top) / span;
      e.target = raw < 0 ? 0 : raw > 1 ? 1 : raw;
    });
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

    entries.forEach((e) => {
      const diff = e.target - e.current;
      if (Math.abs(diff) <= EPS) {
        e.current = e.target;
      } else {
        e.current += diff * alpha;
        moving = true;
      }
      apply(e, e.current);
    });

    if (moving) {
      rafId = requestAnimationFrame(tick);
    } else {
      last = 0;
    }
  };

  const schedule = () => {
    if (!rafId) rafId = requestAnimationFrame(tick);
  };

  const ro = new ResizeObserver(() => {
    updateOffsets();
    schedule();
  });
  entries.forEach((e) => ro.observe(e.wrapper));

  updateOffsets();
  sample();
  entries.forEach((e) => {
    e.current = e.target;
    apply(e, e.current);
  });

  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', () => {
    updateOffsets();
    schedule();
  }, { passive: true });
}
