// Game rules on the server: starting spots, a sanity check on states sent by players, and the
// referee's "can anyone still move?" test (shared with the browser).
const { movesLeft } = require('../public/js/planar');

/** n random spots, well apart (same layout rules as the browser). */
function generateSpots(n) {
  const spots = [];
  const W = 900, H = 600;
  for (let t = 0; spots.length < n && t < 2000; t++) {
    const p = { x: (Math.random() - 0.5) * (W - 140), y: (Math.random() - 0.5) * (H - 140), d: 0 };
    if (spots.every((s) => Math.hypot(s.x - p.x, s.y - p.y) > (t > 1000 ? 70 : 130))) spots.push(p);
  }
  return spots;
}

/** Light sanity check on a state sent by a player (shape and size only). */
function validState(o) {
  if (!o || !Array.isArray(o.spots) || !Array.isArray(o.lines)) return false;
  if (o.spots.length < 1 || o.spots.length > 400 || o.lines.length > 800) return false;
  const num = (v) => typeof v === 'number' && isFinite(v) && Math.abs(v) < 1e6;
  if (!o.spots.every((s) => s && num(s.x) && num(s.y) && Number.isInteger(s.d) && s.d >= 0 && s.d <= 3)) return false;
  let pts = 0;
  for (const l of o.lines) {
    if (!l || !Array.isArray(l.p) || l.p.length < 3 || !Number.isInteger(l.a) || !Number.isInteger(l.b)) return false;
    if (l.a < 0 || l.b < 0 || l.a >= o.spots.length || l.b >= o.spots.length) return false;
    pts += l.p.length;
    if (pts > 60000) return false;
    if (!l.p.every((q) => Array.isArray(q) && num(q[0]) && num(q[1]))) return false;
  }
  return true;
}

const clampInt = (v, a, b, d) => { v = Math.round(Number(v)); return isFinite(v) ? Math.min(b, Math.max(a, v)) : d; };

module.exports = { generateSpots, validState, movesLeft, clampInt };
