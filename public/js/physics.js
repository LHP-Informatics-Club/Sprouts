/*
 * Line physics: lines and spots gently push each other apart so the drawing stays readable.
 * A move is never allowed to create a crossing: every nudge is undone if it would.
 */

/** Does polyline p cross any line other than `self`? */
const crossesOtherLines = (p, self) =>
  lines.some((l) => l != self && l.p.some((q, i) => i && p.some((r, j) => j && segmentsCross(p[j - 1], r, l.p[i - 1], q))));

/** Re-sample a line at even spacing (about `spacing` units), unless that would cause a crossing. */
function resample(line, spacing = 12) {
  const p = line.p, cumulative = [0];
  let total = 0;
  for (let i = 1; i < p.length; i++) cumulative.push(total += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  line.L = total;
  const n = Math.max(3, Math.round(total / spacing) + 1), out = [p[0]];
  for (let k = 1, j = 1; k < n - 1; k++) {
    const t = total * k / (n - 1);
    while (cumulative[j] < t) j++;
    const u = (t - cumulative[j - 1]) / ((cumulative[j] - cumulative[j - 1]) || 1);
    out.push([p[j - 1][0] + (p[j][0] - p[j - 1][0]) * u, p[j - 1][1] + (p[j][1] - p[j - 1][1]) * u]);
  }
  out.push(p[p.length - 1]);
  if (!crossesOtherLines(out, line)) line.p = out;
}

// How strongly a stroke being drawn pushes things away. Gentle on purpose: only things within ~25 units move.
//   lines: radius, strength, pull-back, max distance from where they were
//   spots: same (max stays below the 19 used to "catch" a spot, so a target can always be reached)
const STROKE_LINE_RADIUS = 25, STROKE_LINE_K = .117, STROKE_LINE_BACK = 0, STROKE_LINE_MAX = 17;
const STROKE_SPOT_RADIUS = 20, STROKE_SPOT_K = .1, STROKE_SPOT_BACK = 0, STROKE_SPOT_MAX = 5;

/**
 * One relaxation step. Returns the largest move made.
 * @param heatFactor    scales every force (the system cools down over time)
 * @param activeStroke  the stroke being drawn, if any: things make room around it but never cross it
 */
function relax(heatFactor = 1, activeStroke) {
  let maxMove = 0;

  // Spatial hash of the interior points of every line, for fast neighbour lookups.
  const hash = new Map(), CELL = 40;
  lines.forEach((l, e) => {
    const A = spots[l.a], B = spots[l.b], z = l.p[l.p.length - 1];
    l.p[0][0] = A.x; l.p[0][1] = A.y;   // line ends stay glued to their spots
    z[0] = B.x; z[1] = B.y;
    l.p.forEach((q, i) => {
      if (i && i < l.p.length - 1) {
        const k = Math.floor(q[0] / CELL) * 65536 + Math.floor(q[1] / CELL);
        if (!hash.has(k)) hash.set(k, []);
        hash.get(k).push([e, i]);
      }
    });
  });

  /** Call f([line, pointIndex]) for every line point in the 3×3 cells around (x, y). */
  const near = (x, y, f) => {
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        const L = hash.get((cx + a) * 65536 + cy + b);
        if (L) L.forEach(f);
      }
    }
  };

  /** Is segment AB free of crossings (with nearby lines and with the active stroke)? */
  const segmentOK = (A, B) => {
    let ok = true;
    near((A[0] + B[0]) / 2, (A[1] + B[1]) / 2, ([f, j]) => {
      if (!ok) return;
      const q = lines[f].p;
      if (segmentsCross(A, B, q[j - 1], q[j]) || segmentsCross(A, B, q[j], q[j + 1])) ok = false;
    });
    if (ok && activeStroke) {   // never cross the stroke
      const P = activeStroke.path;
      for (let i = 0; i < P.length - 1; i++) if (segmentsCross(A, B, P[i], P[i + 1])) { ok = false; break; }
    }
    return ok;
  };

  /**
   * Move o[kx], o[ky] by (fx, fy) scaled by the heat, capped at 9 units and, with a leash
   * [x, y, max], kept within `max` of (x, y). Undone if test() fails afterwards.
   */
  const push = (o, kx, ky, fx, fy, test, leash) => {
    fx *= heatFactor; fy *= heatFactor;
    if (leash) {
      const tx = o[kx] + fx - leash[0], ty = o[ky] + fy - leash[1], d = Math.hypot(tx, ty);
      if (d > leash[2]) {
        fx = leash[0] + tx * leash[2] / d - o[kx];
        fy = leash[1] + ty * leash[2] / d - o[ky];
      }
    }
    const m = Math.hypot(fx, fy);
    if (m < .06) return;
    if (m > 9) { fx *= 9 / m; fy *= 9 / m; }
    o[kx] += fx; o[ky] += fy;
    if (test()) maxMove = Math.max(maxMove, Math.hypot(fx, fy));
    else { o[kx] -= fx; o[ky] -= fy; }
  };

  /** Repulsion of (x, y) away from (ox, oy): strength k, zero beyond radius r. */
  const repel = (x, y, ox, oy, r, k) => {
    const dx = x - ox, dy = y - oy, dd = Math.hypot(dx, dy);
    return dd < r && dd > .01 ? [dx * k * (r - dd) / dd, dy * k * (r - dd) / dd] : [0, 0];
  };

  // The active stroke (every other point) and where everything was when it started.
  const strokePts = activeStroke ? activeStroke.path.filter((_, i) => i % 2 == 0 || i == activeStroke.path.length - 1) : [];
  const base = activeStroke && activeStroke.base;

  // 1. Interior points of every line: smooth the line, keep away from other lines and spots.
  lines.forEach((l, e) => {
    const p = l.p, n = p.length;
    const baseLine = base && base.lines[e] && base.lines[e].length == n ? base.lines[e] : null;
    for (let i = 1; i < n - 1; i++) {
      const q = p[i];
      let fx = .5 * ((p[i - 1][0] + p[i + 1][0]) / 2 - q[0]), fy = .5 * ((p[i - 1][1] + p[i + 1][1]) / 2 - q[1]);
      near(q[0], q[1], ([f, j]) => {
        if (f == e && Math.abs(j - i) < 5) return;
        const o = lines[f].p[j], r = repel(q[0], q[1], o[0], o[1], 34, .5);
        fx += r[0]; fy += r[1];
      });
      spots.forEach((s, si) => {
        if (l.a == si || l.b == si) return;
        const r = repel(q[0], q[1], s.x, s.y, 44, .4);
        fx += r[0]; fy += r[1];
      });
      if (baseLine) {   // pushed by the stroke, gently pulled back to where it was
        for (const o of strokePts) {
          const r = repel(q[0], q[1], o[0], o[1], STROKE_LINE_RADIUS, STROKE_LINE_K);
          fx += r[0]; fy += r[1];
        }
        fx -= STROKE_LINE_BACK * (q[0] - baseLine[i][0]);
        fy -= STROKE_LINE_BACK * (q[1] - baseLine[i][1]);
      }
      push(q, 0, 1, fx, fy,
        () => segmentOK(p[i - 1], q) && segmentOK(q, p[i + 1]),
        baseLine ? [baseLine[i][0], baseLine[i][1], STROKE_LINE_MAX] : undefined);
    }
  });

  // 2. Spots: drift home, follow their lines, keep away from lines and other spots.
  spots.forEach((s, si) => {
    if (s.hx === undefined) { s.hx = s.x; s.hy = s.y; }
    if (activeStroke && si === activeStroke.s) return;   // the spot being drawn from stays put
    let fx = .05 * (s.hx - s.x), fy = .05 * (s.hy - s.y);
    lines.forEach((l) => {
      if (l.a == si) { const o = l.p[1]; fx += .12 * (o[0] - s.x); fy += .12 * (o[1] - s.y); }
      if (l.b == si) { const o = l.p[l.p.length - 2]; fx += .12 * (o[0] - s.x); fy += .12 * (o[1] - s.y); }
    });
    near(s.x, s.y, ([f, j]) => {
      const L = lines[f];
      if (L.a == si || L.b == si) return;
      const o = L.p[j], r = repel(s.x, s.y, o[0], o[1], 44, .4);
      fx += r[0]; fy += r[1];
    });
    spots.forEach((t, ti) => {
      if (ti != si) {
        const r = repel(s.x, s.y, t.x, t.y, 90, .25);
        fx += r[0]; fy += r[1];
      }
    });
    if (base && base.spots[si]) {
      for (const o of strokePts) {
        const r = repel(s.x, s.y, o[0], o[1], STROKE_SPOT_RADIUS, STROKE_SPOT_K);
        fx += r[0]; fy += r[1];
      }
      fx -= STROKE_SPOT_BACK * (s.x - base.spots[si][0]);
      fy -= STROKE_SPOT_BACK * (s.y - base.spots[si][1]);
    }
    // Keep the ends of the spot's lines on the spot.
    const syncEnds = () => lines.forEach((l) => {
      if (l.a == si) { l.p[0][0] = s.x; l.p[0][1] = s.y; }
      if (l.b == si) { const z = l.p[l.p.length - 1]; z[0] = s.x; z[1] = s.y; }
    });
    push(s, 'x', 'y', fx, fy,
      () => {
        syncEnds();
        return lines.every((l) =>
          (l.a != si || segmentOK(l.p[0], l.p[1])) &&
          (l.b != si || segmentOK(l.p[l.p.length - 2], l.p[l.p.length - 1])));
      },
      base && base.spots[si] ? [base.spots[si][0], base.spots[si][1], STROKE_SPOT_MAX] : undefined);
    syncEnds();
  });

  // 3. Now and then, re-sample lines that were stretched or squeezed a lot.
  if (!activeStroke && ++relaxFrames % 30 == 0) {
    lines.forEach((l) => { if (!l.L || Math.abs(pathLength(l.p) - l.L) > .25 * l.L) resample(l); });
  }
  return maxMove;
}

/** Make sure an animation frame is scheduled. */
function wake() {
  if (!animating) {
    animating = true;
    requestAnimationFrame(physicsFrame);
  }
}

/** Heat the system up (after a move, undo…) so the lines settle again. */
function warm() {
  relaxFrames = 0;
  heat = 1;
  wake();
}

/** Copy of every line point and spot position, taken when a stroke starts. */
const captureStrokeBase = () => ({
  lines: lines.map((l) => l.p.map((q) => [q[0], q[1]])),
  spots: spots.map((s) => [s.x, s.y]),
});

/**
 * One animation frame of the physics. The lines cool down: strong moves at first, then smaller
 * and smaller until everything stops (no endless shaking).
 */
function physicsFrame() {
  animating = false;
  if (!lines.length) return;
  const pointCount = lines.reduce((t, l) => t + l.p.length, 0);

  if (stroke) {   // drawing: the old lines and spots keep making room around the stroke
    if (!stroke.base) return;
    heat = Math.max(heat, .8);
    let m = 0;
    const iterations = pointCount < 900 ? 3 : 1;
    for (let q = 0; q < iterations; q++) m = Math.max(m, relax(heat, stroke));
    draw();
    if (m > .03) wake();
    return;
  }

  if (heat < .08) return;
  let m = 0;
  const iterations = pointCount < 900 ? 4 : 2;
  for (let q = 0; q < iterations; q++) m = Math.max(m, relax(heat));
  heat *= .982;
  if (m < .02 && heat < .6) heat = 0;
  draw();
  if (heat >= .08) wake();
}
