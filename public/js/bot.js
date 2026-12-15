/*
 * Bot (PvE). Candidate moves come from the face structure; each is drawn either along a grid
 * path between two spots or as a small loop on one spot, through the normal move rules.
 * An alpha-beta search with iterative deepening picks between them.
 */

// Levels 1-5: `d` = how many moves ahead the bot looks, `ks` = candidate moves tried at each
// depth, `ms` = thinking-time limit.
const BOT_LEVELS = [
  { d: 1, ks: [6], ms: 600, txt: 'Chỉ tính nước đi của mình: chốt ván khi có thể, còn lại chọn nước có vẻ tốt nhất.' },
  { d: 2, ks: [6, 4], ms: 900, txt: 'Tính cả nước bạn đáp trả, nên biết tránh để bạn đi nước cuối cùng.' },
  { d: 3, ks: [6, 4, 3], ms: 1600, txt: 'Đoán trước chuỗi 3 nước. Suy nghĩ tới ~1,5 giây mỗi nước.' },
  { d: 4, ks: [6, 4, 3, 3], ms: 2600, txt: 'Đọc sâu 4 nước, đặc biệt mạnh ở những nước cuối ván. Suy nghĩ tới ~2,5 giây.' },
  { d: 5, ks: [6, 4, 3, 3, 2], ms: 4000, txt: 'Đọc sâu 5 nước, dự đoán cả những nước chốt ván. Suy nghĩ tới ~4 giây mỗi nước.' },
];
const botLevelConfig = (n) => BOT_LEVELS[Math.min(5, Math.max(1, Math.round(n))) - 1];

function startBot() {
  botActive = true;
  lastGameKind = 'bot';
  playerNames[1] = '🤖 Bot Lv' + botLevel;
  $('name1').value = playerNames[1];
  ready = [true, true];
  startCountdown();
}

// ---------------------------------------------------------------------------
// Candidate moves
// ---------------------------------------------------------------------------

/** Rough count of the moves available (pairs of live spots sharing a face, plus loops). */
function mobility() {
  let m = 0;
  for (const set of faceSets(spots, lines).values()) {
    let live = 0;
    for (const s of set) {
      const l = lives(spots[s]);
      if (l > 1) m++;
      if (l > 0) live++;
    }
    m += live * (live - 1) / 2;
  }
  return m;
}

/** Every [a, b] pair of spots that share a face and could be joined ([a, a] = a loop). */
function botCandidates() {
  const out = [], seen = new Set();
  for (const set of faceSets(spots, lines).values()) {
    const live = [...set].filter((i) => lives(spots[i]) > 0);
    for (let a = 0; a < live.length; a++) {
      const self = live[a] + '-' + live[a];
      if (lives(spots[live[a]]) > 1 && !seen.has(self)) {
        seen.add(self);
        out.push([live[a], live[a]]);
      }
      for (let b = a + 1; b < live.length; b++) {
        const x = Math.min(live[a], live[b]), y = Math.max(live[a], live[b]), key = x + '-' + y;
        if (!seen.has(key)) {
          seen.add(key);
          out.push([x, y]);
        }
      }
    }
  }
  return out;
}

/** Shortest free path from spot a to spot b (at least ~70 long), found on a grid; or null. */
function routeBetween(a, b) {
  const A = spots[a], B = spots[b];
  let [x0, y0, x1, y1] = boardBounds();
  x0 -= 170; y0 -= 170; x1 += 170; y1 += 170;
  let cell = 7;
  while ((x1 - x0) / cell * ((y1 - y0) / cell) > 250000) cell += 2;   // keep the grid small enough
  const w = Math.ceil((x1 - x0) / cell), h = Math.ceil((y1 - y0) / cell), N = w * h;
  const blocked = new Uint8Array(N);

  /** Block every cell whose centre lies within r of (x, y). */
  const mark = (x, y, r) => {
    const i0 = Math.max(0, Math.floor((x - r - x0) / cell)), i1 = Math.min(w - 1, Math.floor((x + r - x0) / cell));
    const j0 = Math.max(0, Math.floor((y - r - y0) / cell)), j1 = Math.min(h - 1, Math.floor((y + r - y0) / cell));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dx = x0 + (i + .5) * cell - x, dy = y0 + (j + .5) * cell - y;
        if (dx * dx + dy * dy <= r * r) blocked[j * w + i] = 1;
      }
    }
  };
  const nearEnds = (x, y) => Math.hypot(x - A.x, y - A.y) < SPOT_R + 12 || Math.hypot(x - B.x, y - B.y) < SPOT_R + 12;

  // Lines (thinner near the two end spots, so the path can get out) and the other spots.
  for (const l of lines) {
    for (let i = 0; i < l.p.length - 1; i++) {
      const p = l.p[i], q = l.p[i + 1], k = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 3));
      for (let u = 0; u <= k; u++) {
        const x = p[0] + (q[0] - p[0]) * u / k, y = p[1] + (q[1] - p[1]) * u / k;
        mark(x, y, nearEnds(x, y) ? cell * .6 : 9);
      }
    }
  }
  spots.forEach((s, i) => { if (i != a && i != b) mark(s.x, s.y, SPOT_R + 10); });

  /** Free cells in a ring just outside spot s: where a path may leave it. */
  const seeds = (s) => {
    const out = [], ci = Math.floor((s.x - x0) / cell), cj = Math.floor((s.y - y0) / cell), r = Math.ceil((SPOT_R + 12) / cell);
    for (let j = cj - r; j <= cj + r; j++) {
      for (let i = ci - r; i <= ci + r; i++) {
        if (i < 0 || j < 0 || i >= w || j >= h || blocked[j * w + i]) continue;
        const dd = Math.hypot(x0 + (i + .5) * cell - s.x, y0 + (j + .5) * cell - s.y);
        if (dd >= SPOT_R + 4 && dd <= SPOT_R + 11) out.push(j * w + i);
      }
    }
    return out;
  };

  /** Breadth-first search from the seed cells: distance and parent of every reachable cell. */
  const bfs = (seedCells) => {
    const dist = new Int32Array(N).fill(-1), parent = new Int32Array(N).fill(-1), queue = [];
    for (const i of seedCells) { dist[i] = 0; queue.push(i); }
    for (let qi = 0; qi < queue.length; qi++) {
      const i = queue[qi], x = i % w, y = (i / w) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (blocked[j] || dist[j] >= 0) continue;
        dist[j] = dist[i] + 1;
        parent[j] = i;
        queue.push(j);
      }
    }
    return { dist, parent };
  };

  // Meet in the middle: the cell with the smallest total distance from both spots.
  const fromA = bfs(seeds(A)), fromB = bfs(seeds(B));
  let best = -1, bestTotal = 1e9;
  for (let i = 0; i < N; i++) {
    if (fromA.dist[i] < 0 || fromB.dist[i] < 0) continue;
    const t = fromA.dist[i] + fromB.dist[i];
    if (t * cell >= 70 && t < bestTotal) { bestTotal = t; best = i; }
  }
  if (best < 0) return null;

  const walkBack = (parent, i) => {
    const out = [];
    for (; i >= 0; i = parent[i]) out.push([x0 + ((i % w) + .5) * cell, y0 + (((i / w) | 0) + .5) * cell]);
    return out;
  };
  const toA = walkBack(fromA.parent, best).reverse(), toB = walkBack(fromB.parent, best);
  toB.shift();
  return simplifyPath([[A.x, A.y], ...toA, ...toB, [B.x, B.y]]);
}

/** A small loop leaving spot a at angle `angle` and coming back to it; `radius` = loop size. */
function loopPath(a, angle, radius) {
  const A = spots[a], L = SPOT_R + 12, f = .35;
  const pt = (ang, r) => [A.x + r * Math.cos(ang), A.y + r * Math.sin(ang)];
  const q1 = pt(angle - f, L), q2 = pt(angle + f, L);
  const D2 = L * Math.cos(f) + Math.sqrt(Math.max(0, radius * radius - Math.pow(L * Math.sin(f), 2)));
  const centre = [A.x + Math.cos(angle) * D2, A.y + Math.sin(angle) * D2];
  const rel = (q) => {
    const d = Math.atan2(q[1] - centre[1], q[0] - centre[0]) - angle;
    return ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  };
  const d1 = rel(q1), d2 = rel(q2), pts = [[A.x, A.y], q1];
  for (let k = 1; k < 18; k++) {
    const d = d1 + (d2 - d1) * k / 18;
    pts.push([centre[0] + radius * Math.cos(angle + d), centre[1] + radius * Math.sin(angle + d)]);
  }
  pts.push(q2, [A.x, A.y]);
  return pts;
}

/** Draw a curve from spot s through `pts` using the normal rules; true if a move was made. */
function driveStroke(s, pts) {
  stroke = { s, path: [[spots[s].x, spots[s].y]], bot: true };
  let ok = false;
  for (const q of pts) {
    extendStroke(q);
    if (!stroke) { ok = true; break; }
    if (stroke.bad) break;
  }
  stroke = null;
  return ok;
}

/** Points for candidate [a, b], or null if it cannot be drawn. `base` = snapshot to restore. */
function planMove(candidate, base) {
  const [a, b] = candidate;
  if (a != b) return routeBetween(a, b);
  // A loop: try 16 directions and two sizes, starting at a random angle.
  const t0 = Math.random() * 6.283;
  for (let k = 0; k < 16; k++) {
    for (const radius of [24, 34]) {
      const angle = t0 + k * Math.PI / 8, pts = loopPath(a, angle, radius), ok = driveStroke(a, pts);
      ({ spots, lines } = JSON.parse(base));
      if (ok) return pts;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

// Value of a position for the side about to move, when the search stops looking further.
// Every move uses up exactly one "life", so whoever faces an ODD number of remaining moves makes
// the last move and wins. Remaining moves = lives left − survivors; as a guess, one survivor per
// region that still has a live spot.
const LEAF_MODE = 'parity';   // or 'mobility'
function evaluateLeaf() {
  if (LEAF_MODE == 'mobility') return mobility();
  let totalLives = 0;
  for (const s of spots) totalLives += lives(s);
  let regions = 0;
  for (const set of faceSets(spots, lines).values()) if ([...set].some((i) => lives(spots[i]) > 0)) regions++;
  return ((totalLives - Math.max(1, regions)) % 2 ? 40 : -40) + Math.min(20, mobility()) * .1;
}

const searchClock = { end: 0, out: false };   // deadline, and whether it was hit

/**
 * Negamax with alpha-beta, playing moves for real on the board and restoring it after each.
 * +1000 = this move wins (the other side cannot move), -1000 = loses.
 * At the top level returns the best {c, pts, v}; below, a score.
 * @param top    top level of the search
 * @param base0  snapshot of the position (top level)
 * @param order  move scores from the previous, shallower pass (best first)
 */
function botSearch(depth, ply, top, base0, order, alpha = -1e9, beta = 1e9) {
  const candidates = botCandidates();
  if (!candidates.length) return top ? null : -1000;
  const k = botLevelConfig(botLevel).ks[ply] || 3;
  let pick = candidates.sort(() => Math.random() - .5);
  if (top && order) pick.sort((a, b) => (order.get(b.join()) || 0) - (order.get(a.join()) || 0));   // best-first
  pick = pick.slice(0, k);

  let best = -1e9, bestMove = null;
  for (const c of pick) {
    if (Date.now() > searchClock.end) { searchClock.out = true; break; }
    const base = top && base0 ? base0 : snapshot(), pts = planMove(c, base);
    if (!pts) continue;
    let v = null;
    if (driveStroke(c[0], pts)) {
      if (!movesLeft(spots, lines)) v = 1000;
      else if (depth <= 1) v = -evaluateLeaf();
      else v = -botSearch(depth - 1, ply + 1, false, undefined, undefined, -beta, -alpha);   // skip lines that cannot change the choice
    }
    ({ spots, lines } = JSON.parse(base));
    if (searchClock.out) break;
    if (v === null) continue;
    if (top) order && order.set(c.join(), v);
    if (v > best) { best = v; bestMove = { c, pts, v }; }
    if (best > alpha) alpha = best;
    if (alpha >= beta || best >= 1000) break;
  }
  if (top) return bestMove;
  return best > -1e9 ? best : -300;
}

/** Play one move for the side to move; false if nothing could be drawn. */
function botPlay() {
  const config = botLevelConfig(botLevel), base = snapshot();
  let best = null;
  dryRun = true;

  const anyMove = () => {
    for (const c of botCandidates().sort(() => Math.random() - .5)) {
      const pts = planMove(c, base);
      if (!pts) continue;
      const ok = driveStroke(c[0], pts);
      ({ spots, lines } = JSON.parse(base));
      if (ok) return { c, pts };
    }
    return null;
  };

  // Iterative deepening: finish a shallow search first, then look deeper while time remains;
  // keep the last completed result.
  const deadline = Date.now() + (timeLimit ? Math.min(config.ms, Math.max(150, clockMs[1] * .1)) : config.ms);
  const order = new Map();
  for (let d = 1; d <= config.d; d++) {
    searchClock.out = false;
    searchClock.end = d == 1 ? Infinity : deadline;
    const r = botSearch(d, 0, true, base, order);
    if (searchClock.out || !r) break;
    best = r;
    if (r.v >= 1000) break;
  }

  if (!best) best = anyMove();   // the favourites could not be drawn: take any move that can be
  dryRun = false;
  return best ? driveStroke(best.c[0], best.pts) : false;
}

/** Schedule a bot move if it is the bot's turn. */
function botKick() {
  if (botActive && phase == 'play' && started && !gameOver && turn == 1 && !stroke && !botBusy) {
    botBusy = true;
    setTimeout(botMove, 750);
  }
}

function botMove() {
  const botsTurn = () => botActive && phase == 'play' && started && !gameOver && !stroke && turn == 1;
  if (!botsTurn()) { botBusy = false; return; }
  botThinking = true;
  renderStatus();
  draw();
  setTimeout(() => {   // let the "thinking…" message appear before the search blocks the page
    botThinking = false;
    if (!botsTurn()) { botBusy = false; renderStatus(); return; }
    if (botPlay()) { botRetries = 0; botBusy = false; return; }
    if (++botRetries < 5) {   // cramped: let the lines spread out and try again
      heat = 1;
      wake();
      setTimeout(botMove, 1300);
      renderStatus();
      return;
    }
    botRetries = 0;
    botBusy = false;
    gameOver = true;
    turn = 1;
    timedOut = resigned = forfeited = false;
    eloMsg = '🤖 Bot không tìm được nước đi hợp lệ.';
    renderStatus();
    draw();
  }, 40);
}

// ---------------------------------------------------------------------------
// Level picker (pop-up shown by "Đấu với Bot": a 1-5 scale, then Start)
// ---------------------------------------------------------------------------

let selectedLevel = 3;

function setBotLevel(v) {
  botLevel = Math.min(5, Math.max(1, Math.round(+v) || 3));
  storageSet('sp-bot2', botLevel);
}

function pickLevel(n) {
  selectedLevel = n;
  document.querySelectorAll('#levelScale .pill').forEach((p) => p.classList.toggle('active', +p.dataset.level == n));
  $('levelDesc').textContent = 'Mức ' + n + ' — nhìn trước ' + n + ' nước. ' + botLevelConfig(n).txt;
}

function openLevelModal() {
  if (phase != 'lobby' || mySeat >= 0) return;
  $('levelInfo').textContent = gameSummary();
  pickLevel(botLevel);
  $('levelModal').hidden = false;
}

document.querySelectorAll('#levelScale .pill').forEach((p) => (p.onclick = () => pickLevel(+p.dataset.level)));

$('levelStartBtn').onclick = () => {
  $('levelModal').hidden = true;
  if (phase != 'lobby' || mySeat >= 0) return;
  setBotLevel(selectedLevel);
  startBot();
};
