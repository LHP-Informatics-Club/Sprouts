/* Plain 2-D geometry on points [x, y]. */

/** Cross product (b − a) × (c − a): > 0 when c is to the left of a→b. */
const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** Do segments ab and cd properly cross? (Touching at an end does not count.) */
const segmentsCross = (a, b, c, d) =>
  orient(a, b, c) * orient(a, b, d) < 0 && orient(c, d, a) * orient(c, d, b) < 0;

/** Distance from point p to segment ab. */
function distToSegment(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
  let t = l ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Total length of a polyline. */
const pathLength = (P) => P.reduce((t, q, i) => (i ? t + Math.hypot(q[0] - P[i - 1][0], q[1] - P[i - 1][1]) : 0), 0);

/** Douglas–Peucker: drop points that stay within `tolerance` of the simplified line. */
function simplifyPath(P, tolerance = 3.5) {
  if (P.length < 3) return P;
  let maxDist = 0, k = 0;
  for (let i = 1; i < P.length - 1; i++) {
    const d = distToSegment(P[i], P[0], P[P.length - 1]);
    if (d > maxDist) { maxDist = d; k = i; }
  }
  if (maxDist <= tolerance) return [P[0], P[P.length - 1]];
  return simplifyPath(P.slice(0, k + 1), tolerance).slice(0, -1).concat(simplifyPath(P.slice(k), tolerance));
}
