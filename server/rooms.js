// Matches: the matchmaking queue, starting a match, server-side clocks, moves, results, leaving.
const { K_FACTOR, START_DELAY_MS, SEARCH_MAX_MS } = require('./config');
const store = require('./store');
const { waitingPlayers, rooms } = store;
const { recOf, pidOf, profileOf, broadcastLeaderboard } = require('./players');
const { saveProfile } = require('./firebase');
const { generateSpots, validState, movesLeft } = require('./game');

const socketById = (id) => store.io.sockets.sockets.get(id);

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

/** Modes that currently have a player waiting for an opponent. */
function queueList() {
  const out = [];
  for (const [k, s] of waitingPlayers.entries()) {
    if (!s || !s.connected) { waitingPlayers.delete(k); continue; }
    const [n, tm] = k.split('_').map(Number), r = recOf(s.id);
    if (r) out.push({ n, tm, name: r.name, elo: r.elo, pub: r.pub });
  }
  return out.sort((a, b) => a.n - b.n || a.tm - b.tm);
}
const broadcastQueue = () => store.io.emit('queue_update', queueList());

/** Take this socket out of the queue (every mode). */
function dequeue(socket) {
  for (const [k, v] of waitingPlayers.entries()) if (v.id === socket.id) waitingPlayers.delete(k);
}

// Nobody waits forever.
setInterval(() => {
  let changed = false;
  for (const [k, s] of waitingPlayers.entries()) {
    if (!s.connected || Date.now() - (s.waitSince || 0) > SEARCH_MAX_MS) {
      waitingPlayers.delete(k);
      if (s.connected) s.emit('search_timeout');
      changed = true;
    }
  }
  if (changed) broadcastQueue();
}, 15000).unref();

// ---------------------------------------------------------------------------
// Rooms
// ---------------------------------------------------------------------------

/** Put two sockets in a new room and start the match. */
function createRoom(p1, p2, { prefix, isPrivate, n, tm }) {
  const roomId = prefix + p1.id + '_' + p2.id;
  p1.join(roomId);
  p2.join(roomId);
  const room = { id: roomId, p1: p1.id, p2: p2.id, finished: false, reports: [null, null], timer: null, reason: 'normal', isPrivate, n, tm, rm: [false, false] };
  rooms[p1.id] = room;
  rooms[p2.id] = room;
  return room;
}

/** End the match: update Elo (rated) and tell both players. */
function finishRoom(room, winnerRole, reason) {
  if (room.finished) return;
  room.finished = true;
  clearTimeout(room.timer);
  clearTimeout(room.ct);

  if (room.isPrivate) {
    store.io.to(room.id).emit('elo_result', { void: true, privateMsg: 'Ván giao hữu kết thúc!', winner: winnerRole, reason: reason });
    return;
  }

  const wId = winnerRole === 0 ? room.p1 : room.p2;
  const lId = winnerRole === 0 ? room.p2 : room.p1;
  const W = recOf(wId), L = recOf(lId);
  if (!W || !L) return;

  // Elo: the winner gains at least 1; the loser never drops below 0.
  const expected = 1 / (1 + Math.pow(10, (L.elo - W.elo) / 400));
  const gain = Math.max(1, Math.round(K_FACTOR * (1 - expected)));
  const newL = Math.max(0, L.elo - gain);
  const loss = L.elo - newL;
  W.elo += gain; W.games++; W.wins++;
  L.elo = newL; L.games++;

  saveProfile(pidOf(wId), W);
  saveProfile(pidOf(lId), L);

  const elo = [0, 0], delta = [0, 0];
  elo[winnerRole] = W.elo;      delta[winnerRole] = gain;
  elo[winnerRole ^ 1] = L.elo;  delta[winnerRole ^ 1] = -loss;

  store.io.to(room.id).emit('elo_result', { winner: winnerRole, reason, elo, delta });
  [room.p1, room.p2].forEach((id) => {
    const s = socketById(id), r = recOf(id);
    if (s && r) s.emit('profile', profileOf(r));
  });
  broadcastLeaderboard();
}

// The server owns the clock: it knows whose turn it is and when it began, and it ends the game on timeout.
const latencyOf = (id) => { const sk = socketById(id); return Math.min(300, (sk && sk.lat) || 0); };

function armClock(room) {
  clearTimeout(room.ct);
  if (!room.lim || room.finished) return;
  const left = room.clk[room.turn] - (Date.now() - room.turnAt);
  const who = room.turn;
  room.ct = setTimeout(() => { if (!room.finished && room.turn === who) finishRoom(room, who ^ 1, 'timeout'); },
    Math.max(0, left) + latencyOf(who === 0 ? room.p1 : room.p2) + 60);
}

/** (Re)start a match for a room: fresh spots, random first player, server-side clocks. */
function launch(room) {
  const p1 = socketById(room.p1), p2 = socketById(room.p2);
  const r1 = recOf(room.p1), r2 = recOf(room.p2);
  if (!p1 || !p2 || !r1 || !r2) return;
  clearTimeout(room.timer);
  clearTimeout(room.ct);
  room.finished = false; room.reports = [null, null]; room.timer = null; room.reason = 'normal'; room.rm = [false, false];
  room.lim = Math.round(room.tm * 60000);
  room.clk = [room.lim, room.lim];
  room.turn = Math.random() < 0.5 ? 0 : 1;
  room.moves = 0;
  room.startAt = Date.now() + START_DELAY_MS;
  room.turnAt = room.startAt;
  const spots = generateSpots(room.n);
  room.lastState = JSON.stringify({ spots: spots.map((s) => ({ ...s, hx: s.x, hy: s.y })), lines: [], turn: room.turn, lim: room.lim, clk: room.clk, n: room.n });
  armClock(room);
  const md = {
    roomId: room.id, spots, lines: [], turn: room.turn, tm: room.tm, p1Name: r1.name, p2Name: r2.name,
    elo: [r1.elo, r2.elo], isPrivate: room.isPrivate, startAt: room.startAt, now: Date.now(),
  };
  p1.emit('match_start', { ...md, role: 0, opponent: r2.name });
  p2.emit('match_start', { ...md, role: 1, opponent: r1.name });
}

/** One move from a player: check it, charge the clock, hand the authoritative state to both sides, referee the end. */
function handleMove(socket, room, data) {
  const role = room.p1 === socket.id ? 0 : 1;
  const resync = () => socket.emit('game_action', { t: 'state', s: room.lastState, ts: room.turnAt, resync: 1 });
  if (room.finished) return;
  if (role !== room.turn || Date.now() < room.startAt - 500) return resync();
  let o;
  try { o = JSON.parse(data.s); } catch (e) { return resync(); }
  if (!validState(o)) return resync();
  const now = Date.now();
  if (room.lim) {
    room.clk[role] -= Math.max(0, now - room.turnAt - latencyOf(socket.id));   // credit the mover's one-way latency
    if (room.clk[role] <= 0) return finishRoom(room, role ^ 1, 'timeout');
  }
  room.turn ^= 1;
  room.turnAt = now;
  room.moves++;
  o.turn = room.turn; o.clk = room.clk.slice(); o.lim = room.lim; o.over = false; o.tout = false;
  room.lastState = JSON.stringify(o);
  socket.to(room.id).emit('game_action', { t: 'state', s: room.lastState, ts: now });
  socket.emit('move_ack', { clk: room.clk.slice(), turn: room.turn, ts: now, moves: room.moves });
  if (!movesLeft(o.spots, o.lines)) return finishRoom(room, role, 'nomoves');   // the player who cannot move loses
  armClock(room);
}

/** A player leaves their room (on purpose or by disconnecting): an unfinished match is forfeited. */
function leaveRoom(socket) {
  const room = rooms[socket.id];
  if (!room) return;
  const role = room.p1 === socket.id ? 0 : 1;
  const otherId = role === 0 ? room.p2 : room.p1;

  if (!room.finished) {
    const rep = room.reports[role] !== null ? room.reports[role] : room.reports[role ^ 1];
    if (rep !== null) finishRoom(room, rep, 'normal');
    else finishRoom(room, role ^ 1, 'forfeit');
    room.finished = true;
  }
  delete rooms[room.p1];
  delete rooms[room.p2];
  socket.leave(room.id);
  const other = socketById(otherId);
  if (other) { other.leave(room.id); other.emit('opponent_left'); }
}

module.exports = {
  queueList, broadcastQueue, dequeue,
  createRoom, finishRoom, launch, handleMove, leaveRoom,
};
