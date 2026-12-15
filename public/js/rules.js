/*
 * The rules of a move: a stroke grows in small steps that may not cross anything,
 * and a move is made when it reaches a spot that can take another line.
 */

const STEP = 5;               // a stroke grows in steps of this length

/** JSON snapshot of the position (for Undo and for the bot's trial moves). */
const snapshot = () => JSON.stringify({ spots, lines, turn });

/** Full state sent to the server after an online move. */
const packState = () => JSON.stringify({ spots, lines, turn, over: gameOver, tout: timedOut, clk: clockMs, lim: timeLimit, n: +$('spotCount').value });

/**
 * May the current stroke continue with segment a→b?
 * @param fromSpot  the stroke's start spot (it may touch it)
 * @param toSpot    the spot being reached, or -1 for an ordinary step
 */
function isLegalStep(a, b, fromSpot, toSpot) {
  const P = stroke.path;
  // No crossing any line, nor the stroke itself.
  for (const l of lines) for (let i = 0; i < l.p.length - 1; i++) if (segmentsCross(a, b, l.p[i], l.p[i + 1])) return false;
  for (let i = 0; i < P.length - 2; i++) if (segmentsCross(a, b, P[i], P[i + 1])) return false;
  // No passing through another spot.
  for (let k = 0; k < spots.length; k++) {
    if (k != fromSpot && k != toSpot && distToSegment([spots[k].x, spots[k].y], a, b) < SPOT_R + 3) return false;
  }
  // Away from spots, no running along a line (or along the stroke) either.
  if (toSpot < 0 && !spots.some((q) => Math.hypot(q.x - b[0], q.y - b[1]) < SPOT_R + 10)) {
    for (const l of lines) for (let i = 0; i < l.p.length - 1; i++) if (distToSegment(b, l.p[i], l.p[i + 1]) < 5) return false;
    for (let i = 0; i < P.length - 8; i++) if (distToSegment(b, P[i], P[i + 1]) < 5) return false;
  }
  return true;
}

/** Grow the current stroke towards world point q; make the move if it reaches a spot. */
function extendStroke(q) {
  const P = stroke.path, wasBad = stroke.bad;
  stroke.bad = false;
  for (;;) {
    const a = P[P.length - 1], d = Math.hypot(q[0] - a[0], q[1] - a[1]);
    if (d < STEP) break;
    const b = [a[0] + (q[0] - a[0]) * STEP / d, a[1] + (q[1] - a[1]) * STEP / d];
    if (!isLegalStep(a, b, stroke.s, -1)) {
      stroke.bad = true;
      if (!wasBad && !stroke.bot) sound('bad');   // the 'blocked' buzz is for the player's own stroke only
      break;
    }
    P.push(b);
  }
  for (let k = 0; k < spots.length; k++) {
    const S = spots[k], c = [S.x, S.y], a = P[P.length - 1];
    if (Math.hypot(S.x - q[0], S.y - q[1]) > SPOT_R + 8) continue;
    const total = pathLength(P) + Math.hypot(a[0] - c[0], a[1] - c[1]);
    // A loop back to the start spot needs 2 lives and a longer stroke.
    const ok = k == stroke.s ? lives(S) > 1 && total >= 80 : lives(S) > 0 && total >= 60;
    if (ok && isLegalStep(a, c, stroke.s, k)) {
      P.push(c);
      commitMove(k);
      return;
    }
  }
}

/** The stroke reached spot k: split it at its middle with a new spot and pass the turn. */
function commitMove(k) {
  if (!dryRun) {
    clockTick();
    if (gameOver) { stroke = null; return; }
  }
  const P = stroke.path, s = stroke.s, newSpot = spots.length, prevDegrees = spots.map((q) => q.d);
  if (!dryRun) undoStack.push(snapshot());

  // Find the point halfway along the stroke.
  let L = pathLength(P) / 2, i = 0, mid = P[P.length - 1];
  for (; i < P.length - 1; i++) {
    const d = Math.hypot(P[i + 1][0] - P[i][0], P[i + 1][1] - P[i][1]);
    if (L <= d) {
      const t = L / d;
      mid = [P[i][0] + (P[i + 1][0] - P[i][0]) * t, P[i][1] + (P[i + 1][1] - P[i][1]) * t];
      break;
    }
    L -= d;
  }

  const first = { p: [...P.slice(0, i + 1), mid], a: s, b: newSpot, c: turn };
  const second = { p: [mid, ...P.slice(i + 1)], a: newSpot, b: k, c: turn };
  spots[s].d++;
  spots[k].d++;
  spots.push({ x: mid[0], y: mid[1], d: 2, hx: mid[0], hy: mid[1] });
  lines.push(first, second);
  resample(first, 10);
  resample(second, 10);
  if (dryRun) { stroke = null; return; }

  moveFx(prevDegrees, playerColor(turn));
  stroke = null;
  turn ^= 1;
  lastTick = performance.now();
  if (online) {   // online: the server referees (clock, end of game)
    clockBase = clockMs.slice();
    turnStartedAt = serverNow();
    socket.emit('game_action', { t: 'state', s: packState() });
  } else {
    gameOver = !movesLeft(spots, lines);
  }
  renderStatus();
  draw();
  warm();
}

function undo() {
  if (online || mySeat >= 0 || phase != 'play' || !undoStack.length || timedOut || !started) return;
  ({ spots, lines, turn } = JSON.parse(undoStack.pop()));
  gameOver = false;
  endShown = false;
  stroke = null;
  renderStatus();
  draw();
  warm();
}
