/* Visual effects: pop-up banners and particle bursts. */

const particles = [];         // drawn by drawParticles() in render.js
let particlesRunning = false;
let bannerTimer = 0;

/** Show a pop-up banner over the board for `ms` milliseconds. */
function showBanner(text, color, ms = 1650) {
  const el = $('banner'), b = document.createElement('b');
  b.textContent = text;
  el.style.setProperty('--c', color || 'var(--green)');
  el.style.setProperty('--d', ms + 'ms');
  el.replaceChildren(b);
  el.hidden = false;
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => (el.hidden = true), ms);
}

/**
 * A burst of `n` sparks (and optionally an expanding ring) at world point (x, y).
 * @param speed  spark speed
 * @param life   lifetime in ms
 */
function burst(x, y, col, n = 14, speed = 2.5, life = 700, ring = 1) {
  const t = performance.now();
  if (ring) particles.push({ x, y, col, t, life, ring: 1 });
  for (let i = 0; i < n; i++) {
    const a = Math.random() * 6.283, s = speed * (.4 + Math.random());
    particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, col, t, life: life * (.6 + Math.random() * .6) });
  }
  if (!particlesRunning) {
    particlesRunning = true;
    requestAnimationFrame(particleFrame);
  }
}

function particleFrame() {
  const now = performance.now();
  for (let i = particles.length; i--;) if (now - particles[i].t > particles[i].life) particles.splice(i, 1);
  draw();
  if (particles.length) requestAnimationFrame(particleFrame);
  else particlesRunning = false;
}

/**
 * Effects after a move: a burst on every spot that just used up its last life,
 * a small one on the new spot, and a sound.
 * @param prevDegrees  each spot's line count before the move
 */
function moveFx(prevDegrees, col) {
  let saturated = 0;
  spots.forEach((s, i) => {
    if (i < prevDegrees.length && s.d >= 3 && prevDegrees[i] < 3) {
      saturated++;
      burst(s.x, s.y, col);
    }
  });
  const born = spots[spots.length - 1];
  burst(born.x, born.y, col, 6, 1.2, 500, 0);
  sound(saturated ? 'sat' : 'move');
}

/** Game over: winner banner, fireworks and a win/lose jingle. */
function endFx() {
  const winner = turn ^ 1, col = playerColor(winner), mine = mySeat < 0 || mySeat == winner;
  lotteryToken++;
  if (timedOut) sound('buzz');
  setTimeout(() => sound(mine ? 'win' : 'lose'), timedOut ? 500 : 0);
  const why = resigned ? 'Đầu hàng! ' : timedOut ? 'Hết giờ! ' : forfeited ? 'Đối thủ rời đi! ' : '';
  showBanner('🏆 ' + why + playerNames[winner] + ' chiến thắng!', col, 3600);
  for (let k = 0; k < 6; k++) {
    setTimeout(() => {
      const q = viewToWorld([Math.random() * VIEW_W, Math.random() * VIEW_H]);
      burst(q[0], q[1], col, 18, 3, 1000);
    }, k * 180);
  }
}
