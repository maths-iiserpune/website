/* Liquid SVG MorphingText tuned for 18px navbar chapter headings */

const DURATION = 760;

export function createMorphingText(el, initialText = '') {
  if (!el) return () => {};

  const t1 = document.createElement('span');
  const t2 = document.createElement('span');
  t1.textContent = initialText;
  t1.style.opacity = initialText ? '1' : '0';
  t2.style.opacity = '0';
  t2.setAttribute('aria-hidden', 'true');
  el.replaceChildren(t1, t2);

  let shown = initialText;
  let rafId = 0;

  return function setText(nextText) {
    const to = nextText || '';
    const from = shown || '';
    if (to === from) return;
    shown = to;

    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      el.style.filter = 'none';
      t1.textContent = to;
      t1.style.opacity = to ? '1' : '0';
      t1.style.filter = 'none';
      t1.style.transform = 'none';
      t2.textContent = '';
      t2.style.opacity = '0';
      return;
    }

    t1.textContent = from;
    t2.textContent = to;
    const useThreshold = Boolean(from && to);
    el.style.filter = useThreshold ? 'url(#navbar-liquid-morph)' : 'none';

    const start = performance.now();
    const frame = (now) => {
      const linear = Math.min(1, (now - start) / DURATION);
      const t = 0.5 - 0.5 * Math.cos(Math.PI * linear);
      const inv = 1 - t;

      if (from) {
        t1.style.opacity = Math.pow(inv, 0.72).toFixed(3);
        t1.style.filter = `blur(${(5.5 * Math.pow(t, 0.85)).toFixed(2)}px)`;
        t1.style.transform = `translate3d(0, ${(-t * 5).toFixed(2)}px, 0) scale(${(1 - t * 0.035).toFixed(4)})`;
      } else {
        t1.style.opacity = '0';
      }

      if (to) {
        t2.style.opacity = Math.pow(t, 0.72).toFixed(3);
        t2.style.filter = `blur(${(5.5 * Math.pow(inv, 0.85)).toFixed(2)}px)`;
        t2.style.transform = `translate3d(0, ${(inv * 6).toFixed(2)}px, 0) scale(${(0.965 + t * 0.035).toFixed(4)})`;
      } else {
        t2.style.opacity = '0';
      }

      if (useThreshold && linear > 0.86) {
        el.style.filter = 'none';
      }

      if (linear < 1) {
        rafId = requestAnimationFrame(frame);
      } else {
        rafId = 0;
        el.style.filter = 'none';
        t1.textContent = to;
        t1.style.opacity = to ? '1' : '0';
        t1.style.filter = 'none';
        t1.style.transform = 'translate3d(0, 0, 0) scale(1)';
        t2.textContent = '';
        t2.style.opacity = '0';
        t2.style.filter = 'none';
        t2.style.transform = 'translate3d(0, 0, 0) scale(1)';
      }
    };

    rafId = requestAnimationFrame(frame);
  };
}
