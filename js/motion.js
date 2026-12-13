// Evide motion: spring physics for cards and the launch sequence.
// Cards behave like a badge hanging from its top edge: they tilt toward the pointer,
// follow a drag with a little lag and swing, and spring back with a few damped swings.

const reduce = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export const PHYS = '.hero, .card, .ev-card, .me';

// Spring settings per property: [stiffness, damping]. Rotation is a loose pendulum.
const SPRING = { x: [210, 19], y: [210, 19], r: [95, 6.6], rx: [190, 17], ry: [190, 17], s: [320, 24] };
const PROPS = Object.keys(SPRING);
const bodies = new Map();
let raf = 0;
let last = 0;

function body(el) {
  let b = bodies.get(el);
  if (!b) {
    b = { el, hold: 0, v: {}, t: {} };
    for (const p of PROPS) { b[p] = p === 's' ? 1 : 0; b.v[p] = 0; b.t[p] = p === 's' ? 1 : 0; }
    bodies.set(el, b);
    el.classList.add('is-live');
  }
  return b;
}

function wake() {
  if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); }
}

function render(b) {
  b.el.style.transform = `perspective(1100px) translate3d(${b.x.toFixed(2)}px, ${b.y.toFixed(2)}px, 0) rotate(${b.r.toFixed(3)}deg) rotateX(${b.rx.toFixed(3)}deg) rotateY(${b.ry.toFixed(3)}deg) scale(${b.s.toFixed(4)})`;
}

function tick(now) {
  const dt = Math.min(0.032, (now - last) / 1000);
  last = now;
  for (const b of bodies.values()) {
    if (!b.el.isConnected) { bodies.delete(b.el); continue; }
    if (b.hold > now) { render(b); continue; }
    let moving = false;
    for (let step = 0; step < 2; step++) {
      const h = dt / 2;
      for (const p of PROPS) {
        const [k, c] = SPRING[p];
        const a = -k * (b[p] - b.t[p]) - c * b.v[p];
        b.v[p] += a * h;
        b[p] += b.v[p] * h;
      }
    }
    for (const p of PROPS) if (Math.abs(b[p] - b.t[p]) > 0.01 || Math.abs(b.v[p]) > 0.05) moving = true;
    const atRest = PROPS.every(p => b.t[p] === (p === 's' ? 1 : 0));
    if (!moving && atRest && !b.held) {
      b.el.style.transform = '';
      b.el.classList.remove('is-live');
      bodies.delete(b.el);
    } else render(b);
  }
  raf = bodies.size ? requestAnimationFrame(tick) : 0;
}

/** Start a card from an offset and let the springs bring it home. */
export function kick(el, { x = 0, y = 0, r = 0, rx = 0, ry = 0, s = 1, delay = 0, vr = 0 } = {}) {
  if (!el || reduce()) return;
  const b = body(el);
  Object.assign(b, { x, y, r, rx, ry, s });
  b.v.r += vr;
  b.hold = performance.now() + delay;
  render(b);
  if (delay) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay, fill: 'backwards', easing: 'ease-out' });
  wake();
}

/* ---------- pointer interaction ---------- */
const rubber = (d, limit) => (d * limit) / (Math.abs(d) + limit);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
let drag = null;
let hovered = null;
let suppressClick = false;

function tiltLimit(el) { return el.classList.contains('hero') ? 5 : 4; }

function onMove(e) {
  if (reduce()) return;
  if (drag && e.pointerId === drag.id) {
    const b = body(drag.el);
    const dx = e.clientX - drag.x0;
    const dy = e.clientY - drag.y0;
    const now = performance.now();
    const ddt = Math.max(1, now - drag.lt);
    drag.vx = drag.vx * 0.6 + ((e.clientX - drag.lx) / ddt) * 1000 * 0.4;
    drag.lx = e.clientX; drag.lt = now;
    if (!drag.moved && Math.hypot(dx, dy) > 7) {
      drag.moved = true;
      try { drag.el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      document.body.classList.add('is-dragging-card');
    }
    if (drag.moved) {
      b.t.x = rubber(dx, 90);
      b.t.y = rubber(dy, drag.touch ? 24 : 60);
      b.t.r = clamp(-dx * 0.04 - drag.vx * 0.004, -drag.maxR, drag.maxR);
      b.t.rx = 0; b.t.ry = 0;
      wake();
    }
    return;
  }
  if (e.pointerType !== 'mouse') return;
  const el = e.target.closest && e.target.closest(PHYS);
  if (hovered && hovered !== el) { const hb = body(hovered); hb.t.rx = 0; hb.t.ry = 0; hovered = null; wake(); }
  if (!el || el.closest('dialog')) return;
  hovered = el;
  const rect = el.getBoundingClientRect();
  const px = (e.clientX - rect.left) / rect.width;
  const py = (e.clientY - rect.top) / rect.height;
  const lim = tiltLimit(el);
  const b = body(el);
  b.t.rx = (0.5 - py) * lim;
  b.t.ry = (px - 0.5) * lim * 1.3;
  wake();
}

function onDown(e) {
  if (reduce() || (e.pointerType === 'mouse' && e.button !== 0)) return;
  const el = e.target.closest && e.target.closest(PHYS);
  if (!el || el.closest('dialog')) return;
  const b = body(el);
  b.hold = 0;
  b.held = true;
  b.t.s = 0.982;
  const rect = el.getBoundingClientRect();
  drag = { el, id: e.pointerId, x0: e.clientX, y0: e.clientY, lx: e.clientX, lt: performance.now(), vx: 0, moved: false, touch: e.pointerType !== 'mouse', px: (e.clientX - rect.left) / rect.width, maxR: el.classList.contains('hero') ? 4 : 7 };
  wake();
}

function release(e, cancelled) {
  if (!drag || (e && e.pointerId !== drag.id)) return;
  const { el, moved, vx, px } = drag;
  const b = body(el);
  b.held = false;
  b.t.x = 0; b.t.y = 0; b.t.r = 0; b.t.s = 1;
  if (moved) {
    // Let go: carry the hand's speed into a swing.
    b.v.r += clamp(-vx * 0.03, -140, 140);
    b.v.x += clamp(vx * 0.18, -500, 500);
    if (!cancelled) suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 350);
  } else if (!cancelled) {
    // A poke: the side you touch swings away, like tapping a hanging badge.
    b.v.r += (px - 0.5) * -150;
    b.v.y += 70;
  }
  document.body.classList.remove('is-dragging-card');
  drag = null;
  wake();
}

export function initCardPhysics() {
  document.addEventListener('pointerdown', onDown, { passive: true });
  document.addEventListener('pointermove', onMove, { passive: true });
  document.addEventListener('pointerup', e => release(e, false), { passive: true });
  document.addEventListener('pointercancel', e => release(e, true), { passive: true });
  document.addEventListener('pointerleave', () => { if (hovered) { const hb = body(hovered); hb.t.rx = 0; hb.t.ry = 0; hovered = null; wake(); } });
  // A drag is not a tap: stop the click that follows it from opening the editor.
  document.addEventListener('click', e => {
    if (suppressClick && e.target.closest && e.target.closest(PHYS)) { e.preventDefault(); e.stopPropagation(); suppressClick = false; }
  }, true);
}

/** Cards fall into place with a small swing, one after another. */
export function cascade(root, { start = 0 } = {}) {
  if (!root || reduce()) return;
  const hero = root.querySelector('.hero');
  if (hero) kick(hero, { y: -46, r: -5, s: 0.97, delay: start });
  [...root.querySelectorAll('.card, .ev-card, .me')].slice(0, 14).forEach((el, i) => {
    kick(el, { y: 34, r: i % 2 ? 2.4 : -2.4, s: 0.98, delay: start + 120 + i * 55 });
  });
}

/* ---------- launch sequence ---------- */
const wait = ms => new Promise(r => setTimeout(r, ms));

/**
 * The icon arrives, എവിടെ is written stroke by stroke (each glyph is revealed by a thick
 * pen stroke that follows its outline, clipped to the letter), then the cover lifts away.
 */
export async function playIntro({ onReveal = () => {} } = {}) {
  const ov = document.getElementById('intro');
  if (!ov) { onReveal(); return; }
  if (reduce()) { ov.remove(); onReveal(); return; }
  ov.classList.add('is-playing');
  const logo = ov.querySelector('.intro-logo');
  const word = ov.querySelector('.intro-word');
  const inks = [...ov.querySelectorAll('.iw-ink')];
  const fills = [...ov.querySelectorAll('.iw-fill path')];
  let skipped = false;
  const skip = () => { skipped = true; };
  ov.addEventListener('pointerdown', skip, { once: true });
  window.addEventListener('keydown', skip, { once: true });

  // The beckon plays once, frame by frame, only if all 30 frames have loaded; otherwise the still hand stays.
  const frames = new Image();
  frames.src = 'assets/img/hand-beckon.webp';
  const framesReady = (frames.decode ? frames.decode() : Promise.reject()).then(() => true, () => false);
  const BECKON_AT = 560;
  const BECKON_MS = 1500;
  let beckonEnd = 0;
  setTimeout(async () => {
    const ok = await Promise.race([framesReady, wait(250).then(() => false)]);
    if (!ok || skipped || !logo.isConnected) return;
    logo.classList.add('has-frames');
    logo.animate([{ backgroundPosition: '0% 0' }, { backgroundPosition: '100% 0' }], { duration: BECKON_MS, easing: 'steps(30, jump-none)', fill: 'forwards' });
  }, BECKON_AT);
  beckonEnd = BECKON_AT + BECKON_MS + 120;

  const ease = 'cubic-bezier(.2,.8,.2,1)';
  logo.animate([
    { opacity: 0, transform: 'translateY(14px) scale(.6) rotate(-12deg)' },
    { opacity: 1, transform: 'translateY(0) scale(1.06) rotate(2deg)', offset: 0.65 },
    { opacity: 1, transform: 'none' }
  ], { duration: 640, easing: ease, fill: 'forwards' });

  const lens = inks.map(p => p.getTotalLength());
  const total = lens.reduce((a, b) => a + b, 0) || 1;
  const drawTime = 1150;
  let at = 360;
  inks.forEach((p, i) => {
    const d = Math.max(160, (lens[i] / total) * drawTime);
    p.style.strokeDasharray = `${lens[i]} ${lens[i]}`;
    p.style.strokeDashoffset = `${lens[i]}`;
    p.animate([{ strokeDashoffset: lens[i] }, { strokeDashoffset: 0 }], { duration: d, delay: at, easing: 'cubic-bezier(.45,.05,.4,1)', fill: 'forwards' });
    at += d * 0.82;
  });
  fills.forEach(f => f.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 320, delay: at + 60, easing: 'ease-out', fill: 'forwards' }));

  const until = Math.max(at + 520, beckonEnd);
  for (let t = 0; t < until && !skipped; t += 40) await wait(40);

  const dur = skipped ? 380 : 760;
  const curve = 'cubic-bezier(.76,0,.24,1)';
  onReveal();
  [logo, word].forEach((el, i) => el.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateY(-40px)', opacity: 0 }], { duration: dur * 0.7, delay: i * 40, easing: curve, fill: 'forwards' }));
  const lift = ov.animate([
    { transform: 'translateY(0)', borderBottomLeftRadius: '0 0', borderBottomRightRadius: '0 0' },
    { transform: 'translateY(-100%)', borderBottomLeftRadius: '50% 14vh', borderBottomRightRadius: '50% 14vh' }
  ], { duration: dur, delay: skipped ? 0 : 120, easing: curve, fill: 'forwards' });
  try { await lift.finished; } catch { /* ignore */ }
  ov.remove();
}
