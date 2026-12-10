// Starts the drawn sound visuals (SoundLine, SoundRings, InkWash, …) when they
// come into view. Without this script, with "reduce motion" on, or on a browser
// with no IntersectionObserver, every one of them simply shows finished: the
// hidden starting state in sound-art.css only applies under `html.sd-art-js`.
//
//   .is-on    set once, the first time the visual is on screen: it draws.
//   .is-near  on while it is on or near the screen: its slow breathing runs
//             only then (animation-play-state), so a page of these idles at 0.
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const els = Array.prototype.slice.call(document.querySelectorAll('[data-sd-art]')) as HTMLElement[];

if (els.length && !reduce && 'IntersectionObserver' in window) {
  document.documentElement.classList.add('sd-art-js');

  const once = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add('is-on');
        once.unobserve(e.target);
      }
    },
    { rootMargin: '0px 0px -10% 0px', threshold: 0.05 },
  );
  const near = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) e.target.classList.add('is-near');
        else e.target.classList.remove('is-near');
      }
    },
    { rootMargin: '15% 0px 15% 0px' },
  );
  els.forEach((el) => {
    once.observe(el);
    near.observe(el);
  });
}
