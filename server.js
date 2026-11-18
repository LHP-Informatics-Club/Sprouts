const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const FIREBASE_DB_URL = (process.env.FIREBASE_DB_URL || 'https://sprouts-36491-default-rtdb.asia-southeast1.firebasedatabase.app').replace(/\/$/, '');
const START_ELO = 500;
const K_FACTOR = 32;
const LEADERBOARD_SIZE = 10;
const REPORT_GRACE_MS = 8000;
const PID_RE = /^[A-Za-z0-9_-]{8,64}$/;

const app = express();
app.disable('x-powered-by');
const server = http.createServer(app);

app.get('/healthz', (req, res) => res.status(200).send('ok'));
app.get(['/', '/index.html'], (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.use(express.static(path.join(__dirname, 'public')));

const io = new Server(server, {
  cors: { origin: process.env.CORS_ORIGIN || '*', methods: ['GET', 'POST'] },
  transports: ['websocket', 'polling'],
  pingInterval: 25000,
  pingTimeout: 30000,
  connectTimeout: 45000,
  maxHttpBufferSize: 5e6
});

const ratings = new Map();
const waitingPlayers = new Map(); // modeKey -> socket
const privateRooms = {};          // 6-char code -> { p1: socket.id, n, tm }
let rooms = {};
let users = {};

// --- Firebase REST Helpers ---
async function fbLoadAll() {
  if (!FIREBASE_DB_URL) return;
  try {
    const res = await fetch(`${FIREBASE_DB_URL}/users.json`);
    const data = await res.json();
    if (data && typeof data === 'object') {
      for (const [pid, rec] of Object.entries(data)) {
        if (rec && typeof rec.elo === 'number') ratings.set(pid, rec);
      }
      console.log(`Loaded ${ratings.size} profiles from Firebase.`);
    }
  } catch (e) { console.warn('Firebase load skipped:', e.message); }
}

async function fbSaveUser(pid, rec) {
  if (!FIREBASE_DB_URL || !pid || pid.startsWith('anon_')) return;
  try {
    await fetch(`${FIREBASE_DB_URL}/users/${encodeURIComponent(pid)}.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rec)
    });
  } catch (e) {}
}

fbLoadAll();

const cleanName = (x) => String(x == null ? '' : x).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 16);

// Check if any other account (different pid) already owns this name (case-insensitive)
function isNameTaken(candidate, excludePid) {
  if (!candidate) return false;
  const low = candidate.toLowerCase();
  for (const [pid, rec] of ratings.entries()) {
    if (pid !== excludePid && rec && rec.name && rec.name.toLowerCase() === low) {
      return true;
    }
  }
  return false;
}

function generateUniqueDefaultName(excludePid) {
  for (let i = 0; i < 50; i++) {
    const candidate = 'Player' + (100 + Math.floor(Math.random() * 900));
    if (!isNameTaken(candidate, excludePid)) return candidate;
  }
  return 'Player_' + crypto.randomBytes(2).toString('hex');
}

function identify(socket, data) {
  const d = data && typeof data === 'object' ? data : {};
  let u = users[socket.id];
  if (!u) {
    const pid = typeof d.pid === 'string' && PID_RE.test(d.pid) ? d.pid : 'anon_' + socket.id;
    u = users[socket.id] = { pid };
  }
  let rec = ratings.get(u.pid);
  if (!rec) {
    rec = {
      pub: crypto.randomBytes(4).toString('hex'),
      name: generateUniqueDefaultName(u.pid),
      elo: START_ELO,
      games: 0,
      wins: 0
    };
    ratings.set(u.pid, rec);
    fbSaveUser(u.pid, rec);
  }
  if (d.name !== undefined) {
    const desired = cleanName(d.name);
    if (desired && desired.toLowerCase() !== rec.name.toLowerCase()) {
      if (isNameTaken(desired, u.pid)) {
        return { rec, nameConflict: true, attemptedName: desired };
      }
      rec.name = desired;
      fbSaveUser(u.pid, rec);
    } else if (desired) {
      rec.name = desired; // Allow case-only tweaks of their own name
      fbSaveUser(u.pid, rec);
    }
  }
  return { rec, nameConflict: false };
}

const recOf = (socketId) => (users[socketId] ? ratings.get(users[socketId].pid) : null);
const pidOf = (socketId) => (users[socketId] ? users[socketId].pid : null);
const profileOf = (rec) => ({ pub: rec.pub, name: rec.name, elo: rec.elo, games: rec.games });

function getLeaderboard() {
  const online = new Set(Object.values(users).map((u) => u.pid));
  return [...ratings.entries()]
    .filter(([pid, r]) => r.games > 0 || online.has(pid))
    .map(([pid, r]) => ({ pub: r.pub, name: r.name, elo: r.elo, games: r.games, online: online.has(pid) }))
    .sort((a, b) => b.elo - a.elo || b.games - a.games)
    .slice(0, LEADERBOARD_SIZE);
}
const broadcastLeaderboard = () => io.emit('leaderboard_update', getLeaderboard());

// Modes that currently have a player waiting for an opponent
function queueList() {
  const out = [];
  for (const [k, s] of waitingPlayers.entries()) {
    if (!s || !s.connected) { waitingPlayers.delete(k); continue; }
    const [n, tm] = k.split('_').map(Number), r = recOf(s.id);
    if (r) out.push({ n, tm, name: r.name, elo: r.elo, pub: r.pub });
  }
  return out.sort((a, b) => a.n - b.n || a.tm - b.tm);
}
const broadcastQueue = () => io.emit('queue_update', queueList());

function generateSpots(n) {
  const spots = [];
  const W = 900, H = 600;
  for (let t = 0; spots.length < n && t < 2000; t++) {
    const p = { x: (Math.random() - 0.5) * (W - 140), y: (Math.random() - 0.5) * (H - 140), d: 0 };
    if (spots.every((s) => Math.hypot(s.x - p.x, s.y - p.y) > (t > 1000 ? 70 : 130))) spots.push(p);
  }
  return spots;
}

function finishRoom(room, winnerRole, reason) {
  if (room.finished) return;
  room.finished = true;
  clearTimeout(room.timer);

  if (room.isPrivate) {
    io.to(room.id).emit('elo_result', { void: true, privateMsg: 'Ván giao hữu kết thúc!', winner: winnerRole, reason: reason });
    return;
  }

  const wId = winnerRole === 0 ? room.p1 : room.p2;
  const lId = winnerRole === 0 ? room.p2 : room.p1;
  const W = recOf(wId), L = recOf(lId);
  if (!W || !L) return;

  const expected = 1 / (1 + Math.pow(10, (L.elo - W.elo) / 400));
  const gain = Math.max(1, Math.round(K_FACTOR * (1 - expected)));
  const newL = Math.max(0, L.elo - gain);
  const loss = L.elo - newL;
  W.elo += gain; W.games++; W.wins++;
  L.elo = newL; L.games++;

  fbSaveUser(pidOf(wId), W);
  fbSaveUser(pidOf(lId), L);

  const elo = [0, 0], delta = [0, 0];
  elo[winnerRole] = W.elo;      delta[winnerRole] = gain;
  elo[winnerRole ^ 1] = L.elo;  delta[winnerRole ^ 1] = -loss;

  io.to(room.id).emit('elo_result', { winner: winnerRole, reason, elo, delta });
  [room.p1, room.p2].forEach((id) => {
    const s = io.sockets.sockets.get(id), r = recOf(id);
    if (s && r) s.emit('profile', profileOf(r));
  });
  broadcastLeaderboard();
}

function voidRoom(room) {
  if (room.finished) return;
  room.finished = true;
  clearTimeout(room.timer);
  io.to(room.id).emit('elo_result', { void: true, privateMsg: 'Không tính Elo (Lỗi đồng bộ).', winner: 0, reason: 'nomoves' });
}

function startRematch(room) {
  const p1 = io.sockets.sockets.get(room.p1), p2 = io.sockets.sockets.get(room.p2);
  const r1 = recOf(room.p1), r2 = recOf(room.p2);
  if (!p1 || !p2 || !r1 || !r2) return;
  clearTimeout(room.timer);
  room.finished = false; room.reports = [null, null]; room.timer = null; room.reason = 'normal'; room.rm = [false, false];
  const md = { roomId: room.id, spots: generateSpots(room.n), lines: [], turn: Math.random() < 0.5 ? 0 : 1, tm: room.tm,
    p1Name: r1.name, p2Name: r2.name, elo: [r1.elo, r2.elo], isPrivate: room.isPrivate };
  p1.emit('match_start', { ...md, role: 0, opponent: r2.name });
  p2.emit('match_start', { ...md, role: 1, opponent: r1.name });
}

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
  const other = io.sockets.sockets.get(otherId);
  if (other) { other.leave(room.id); other.emit('opponent_left'); }
}

io.on('connection', (socket) => {
  socket.emit('leaderboard_update', getLeaderboard());
  socket.emit('queue_update', queueList());

  socket.on('set_name', (data) => {
    const { rec, nameConflict, attemptedName } = identify(socket, data);
    if (nameConflict) {
      socket.emit('name_error', {
        msg: `Tên "${attemptedName}" đã có người dùng!`,
        currentName: rec.name
      });
    }
    socket.emit('profile', profileOf(rec));
    broadcastLeaderboard();
  });

  // --- MULTI-MODE QUICK MATCHMAKING ---
  socket.on('find_match', (data) => {
    const { rec, nameConflict, attemptedName } = identify(socket, data);
    if (nameConflict) {
      return socket.emit('name_error', {
        msg: `Tên "${attemptedName}" đã có người dùng!`,
        currentName: rec.name
      });
    }
    socket.emit('profile', profileOf(rec));

    if (rooms[socket.id]) {
      if (rooms[socket.id].finished) leaveRoom(socket);
      else return socket.emit('match_error', { msg: 'Bạn đang trong một ván đấu.' });
    }
    const n = Number(data.n) || 5;
    const tm = Number(data.tm) || 3;
    const modeKey = `${n}_${tm}`;

    let wp = waitingPlayers.get(modeKey);
    if (wp && !wp.connected) {
      waitingPlayers.delete(modeKey);
      wp = null;
    }

    if (wp && wp.id !== socket.id) {
      if (users[wp.id] && users[wp.id].pid === users[socket.id].pid) {
        return socket.emit('match_error', { msg: 'Tài khoản này đang tìm trận ở tab khác.' });
      }
      waitingPlayers.delete(modeKey);
      
      broadcastQueue();
      const p1 = wp;
      const p2 = socket;
      const roomId = 'room_' + p1.id + '_' + p2.id;
      p1.join(roomId);
      p2.join(roomId);
      const room = { id: roomId, p1: p1.id, p2: p2.id, finished: false, reports: [null, null], timer: null, reason: 'normal', isPrivate: false, n, tm, rm: [false, false] };
      rooms[p1.id] = room;
      rooms[p2.id] = room;

      const r1 = recOf(p1.id), r2 = recOf(p2.id);
      const matchData = { roomId, spots: generateSpots(n), lines: [], turn: Math.random() < 0.5 ? 0 : 1, tm: tm, p1Name: r1.name, p2Name: r2.name, elo: [r1.elo, r2.elo], isPrivate: false };
      p1.emit('match_start', { ...matchData, role: 0, opponent: r2.name });
      p2.emit('match_start', { ...matchData, role: 1, opponent: r1.name });
    } else {
      waitingPlayers.set(modeKey, socket);
      broadcastQueue();
      socket.emit('waiting_for_match');
    }
  });

  socket.on('cancel_match', () => {
    for(let [k,v] of waitingPlayers.entries()){ if(v.id === socket.id) waitingPlayers.delete(k); } broadcastQueue();
  });

  // --- PRIVATE ROOMS (6-CHAR CODE) VIA SOCKET.IO ---
  socket.on('host_private', (data) => {
    identify(socket, data);
    if(rooms[socket.id] && !rooms[socket.id].finished) leaveRoom(socket);
    privateRooms[data.code] = { p1: socket.id, n: Number(data.n) || 5, tm: Number(data.tm) || 3 };
  });

  socket.on('join_private', (data) => {
    identify(socket, data);
    const code = data.code;
    const pr = privateRooms[code];
    if (!pr) return socket.emit('private_error', { msg: 'Không tìm thấy phòng ' + code });
    if (pr.p1 === socket.id) return socket.emit('private_error', { msg: 'Bạn không thể tự vào phòng của mình.' });

    const p1Socket = io.sockets.sockets.get(pr.p1);
    if (!p1Socket) {
      delete privateRooms[code];
      return socket.emit('private_error', { msg: 'Chủ phòng đã thoát.' });
    }

    delete privateRooms[code];
    const p1 = p1Socket;
    const p2 = socket;

    const roomId = 'priv_' + p1.id + '_' + p2.id;
    p1.join(roomId);
    p2.join(roomId);

    const { rec: r1 } = identify(p1, {});
    const { rec: r2 } = identify(p2, {});

    const room = { id: roomId, p1: p1.id, p2: p2.id, finished: false, reports: [null, null], timer: null, reason: 'normal', isPrivate: true, n: pr.n, tm: pr.tm, rm: [false, false] };
    rooms[p1.id] = room;
    rooms[p2.id] = room;

    const matchData = { roomId, spots: generateSpots(pr.n), lines: [], turn: Math.random() < 0.5 ? 0 : 1, tm: pr.tm, p1Name: r1.name, p2Name: r2.name, elo: [r1.elo, r2.elo], isPrivate: true };
    p1.emit('match_start', { ...matchData, role: 0, opponent: r2.name });
    p2.emit('match_start', { ...matchData, role: 1, opponent: r1.name });
  });

  socket.on('game_action', (data) => {
    const room = rooms[socket.id];
    if (room && data && typeof data === 'object') socket.to(room.id).emit('game_action', data);
  });

  socket.on('game_over', (data) => {
    const room = rooms[socket.id];
    if (!room || room.finished || !data) return;
    const w = data.winner;
    if (w !== 0 && w !== 1) return;
    const role = room.p1 === socket.id ? 0 : 1;
    room.reports[role] = w;
    if (['resign', 'timeout', 'nomoves'].includes(data.reason)) room.reason = data.reason;

    const [a, b] = room.reports;
    if (a !== null && b !== null) {
      if (a === b) finishRoom(room, a, room.reason);
      else voidRoom(room);
    } else if (!room.timer) {
      room.timer = setTimeout(() => {
        const only = room.reports[0] !== null ? room.reports[0] : room.reports[1];
        if (only !== null) finishRoom(room, only, room.reason);
      }, REPORT_GRACE_MS);
    }
  });

  // Both players must ask for a rematch (either can withdraw the request)
  socket.on('rematch', (data) => {
    const room = rooms[socket.id];
    if (!room || !room.finished) return;
    const role = room.p1 === socket.id ? 0 : 1;
    const other = io.sockets.sockets.get(role === 0 ? room.p2 : room.p1);
    if (!other) return;
    room.rm = room.rm || [false, false];
    room.rm[role] = !!(data && data.on);
    if (room.rm[0] && room.rm[1]) return startRematch(room);
    socket.emit('rematch_state', { me: room.rm[role], opp: room.rm[role ^ 1] });
    other.emit('rematch_state', { me: room.rm[role ^ 1], opp: room.rm[role] });
  });

  socket.on('leave_match', () => leaveRoom(socket));

  socket.on('disconnect', () => {
    for(let [k,v] of waitingPlayers.entries()){ if(v.id === socket.id) waitingPlayers.delete(k); } broadcastQueue();
    for(let k in privateRooms){ if(privateRooms[k].p1 === socket.id) delete privateRooms[k]; }
    leaveRoom(socket);
    
    const u = users[socket.id];
    delete users[socket.id];
    if (u) {
      const stillOnline = Object.values(users).some((x) => x.pid === u.pid);
      const r = ratings.get(u.pid);
      if (r && !stillOnline && (r.games === 0 || u.pid.startsWith('anon_'))) ratings.delete(u.pid);
    }
    broadcastLeaderboard();
  });
});

server.listen(PORT, '0.0.0.0', () => console.log(`Server running on port ${PORT}`));