// Socket.IO event handlers, one connection at a time.
const crypto = require('crypto');
const { USER_RE, RATED_N, RATED_TM } = require('./config');
const store = require('./store');
const { ratings, users, accounts, accountPids, waitingPlayers, privateRooms, rooms } = store;
const fb = require('./firebase');
const security = require('./security');
const players = require('./players');
const { profileOf, identify, broadcastLeaderboard } = players;
const roomsLib = require('./rooms');
const { broadcastQueue, leaveRoom, launch } = roomsLib;
const { clampInt } = require('./game');

const nameTakenMsg = (name) => `Tên "${name}" đã có người dùng!`;

function onConnection(socket) {
  registerClock(socket);
  socket.emit('leaderboard_update', players.getLeaderboard());
  socket.emit('queue_update', roomsLib.queueList());

  socket.on('set_name', (data) => {
    const { rec, nameConflict, attemptedName } = identify(socket, data);
    if (nameConflict) socket.emit('name_error', { msg: nameTakenMsg(attemptedName), currentName: rec.name });
    socket.emit('profile', profileOf(rec));
    broadcastLeaderboard();
  });

  registerAccounts(socket);
  registerMatchmaking(socket);
  registerPrivateRooms(socket);
  registerGame(socket);

  socket.on('disconnect', () => {
    roomsLib.dequeue(socket);
    broadcastQueue();
    for (const k in privateRooms) if (privateRooms[k].p1 === socket.id) delete privateRooms[k];
    leaveRoom(socket);
    const u = users[socket.id];
    delete users[socket.id];
    if (u) players.cleanupPid(u.pid);
    broadcastLeaderboard();
  });
}

// ---------------------------------------------------------------------------
// Clock: clients estimate the server time with 'ts'; we measure each player's latency
// (credited on the game clock) with a 'pg' probe every 5 s.
// ---------------------------------------------------------------------------
function registerClock(socket) {
  socket.on('ts', (_, cb) => { if (typeof cb === 'function') cb(Date.now()); });
  const probe = () => {
    const t = Date.now();
    socket.emit('pg', () => { socket.lat = (Date.now() - t) / 2; });
  };
  probe();
  const probeInterval = setInterval(probe, 5000);
  socket.on('disconnect', () => clearInterval(probeInterval));
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------
function registerAccounts(socket) {
  const authError = (msg, silent) => socket.emit('auth_error', { msg, silent: !!silent });

  /** Why this player may not log in/out right now ('' if they may). */
  const busyMsg = () => {
    const r = rooms[socket.id];
    if (r && !r.finished) return 'Hãy thoát khỏi ván đấu trước.';
    for (const s of waitingPlayers.values()) if (s.id === socket.id) return 'Hãy hủy tìm trận trước.';
    return '';
  };

  /** Switch this socket to the account's profile. */
  async function startSession(acct) {
    roomsLib.dequeue(socket);
    for (const k in privateRooms) if (privateRooms[k].p1 === socket.id) delete privateRooms[k];
    if (rooms[socket.id]) leaveRoom(socket);
    const old = users[socket.id];
    users[socket.id] = { pid: acct.pid, auth: true, uname: acct.u };
    if (old && old.pid !== acct.pid) players.cleanupPid(old.pid);
    let rec = ratings.get(acct.pid);
    if (!rec) {
      rec = players.newProfile(acct.u);
      ratings.set(acct.pid, rec);
      fb.saveProfile(acct.pid, rec);
    } else if (rec.name !== acct.u) {
      rec.name = acct.u;
      fb.saveProfile(acct.pid, rec);
    }
    socket.emit('auth_ok', { username: acct.u, token: security.signToken(acct.u, acct.pid) });
    socket.emit('profile', profileOf(rec));
    broadcastQueue();
    broadcastLeaderboard();
  }

  const credentials = (data) => {
    const d = data && typeof data === 'object' ? data : {};
    return { username: String(d.username == null ? '' : d.username).trim(), pw: d.password };
  };

  socket.on('register', async (data) => {
    try {
      await fb.accountsReady();
      if (!fb.accountsLoaded()) return authError('Máy chủ đang khởi động, hãy thử lại sau ít phút.');
      const busy = busyMsg(); if (busy) return authError(busy);
      const { username, pw } = credentials(data);
      if (!USER_RE.test(username)) return authError('Tên đăng nhập gồm 3–16 ký tự: chữ, số hoặc dấu _');
      if (typeof pw !== 'string' || pw.length < 6 || pw.length > 72) return authError('Mật khẩu phải từ 6 đến 72 ký tự.');
      if (!security.allowRegistration(security.ipOf(socket))) return authError('Bạn tạo tài khoản quá nhanh. Hãy thử lại sau.');
      const low = username.toLowerCase();
      if (accounts.has(low)) return authError('Tên đăng nhập đã tồn tại.');
      if (players.isNameTaken(username, null)) return authError('Tên này đang được người chơi khác sử dụng.');
      accounts.set(low, { pending: true });   // reserve the name while hashing
      let acct;
      try {
        const { salt, hash } = await security.hashPassword(pw);
        acct = { u: username, salt, hash, pid: crypto.randomBytes(16).toString('hex'), created: Date.now() };
        if (!(await fb.saveAccount(low, acct))) throw new Error('save failed');
      } catch (e) {
        accounts.delete(low);
        return authError('Không tạo được tài khoản (có thể tên đã tồn tại). Hãy thử lại.');
      }
      accounts.set(low, acct);
      accountPids.add(acct.pid);
      await startSession(acct);
    } catch (e) { authError('Lỗi máy chủ, hãy thử lại.'); }
  });

  socket.on('login', async (data) => {
    try {
      await fb.accountsReady();
      if (!fb.accountsLoaded()) return authError('Máy chủ đang khởi động, hãy thử lại sau ít phút.');
      const busy = busyMsg(); if (busy) return authError(busy);
      const { username, pw } = credentials(data), ip = security.ipOf(socket), low = username.toLowerCase();
      const bad = 'Sai tên đăng nhập hoặc mật khẩu.';
      if (!USER_RE.test(username) || typeof pw !== 'string' || pw.length > 72) return authError(bad);
      if (security.throttled('ui:' + low + '|' + ip) || security.throttled('u:' + low) || security.throttled('ip:' + ip)) {
        return authError('Thử sai quá nhiều lần. Vui lòng đợi 10 phút.');
      }
      const acct = accounts.get(low);
      const ok = acct && !acct.pending
        ? await security.checkPassword(pw, acct)
        : (await security.checkPassword(pw, security.DUMMY_ACCOUNT), false);   // same work either way
      // 6 misses per (user, address) locks that address out; the per-user and per-address caps are higher so a
      // stranger can't lock the real owner out of their own account just by guessing at it.
      if (!ok) {
        security.noteFail('ui:' + low + '|' + ip, 6);
        security.noteFail('u:' + low, 40);
        security.noteFail('ip:' + ip, 25);
        return authError(bad);
      }
      await startSession(acct);
    } catch (e) { authError('Lỗi máy chủ, hãy thử lại.'); }
  });

  socket.on('resume', async (data) => {
    try {
      await fb.accountsReady();
      const p = security.readToken(data && data.token), acct = p && accounts.get(String(p.u).toLowerCase());
      if (!fb.accountsLoaded() || !acct || acct.pending || acct.pid !== p.pid || busyMsg()) return authError('', true);
      await startSession(acct);
    } catch (e) { authError('', true); }
  });

  socket.on('logout', () => {
    const u = users[socket.id];
    if (!u || !u.auth) return;
    const busy = busyMsg(); if (busy) return authError(busy);
    delete users[socket.id];
    players.cleanupPid(u.pid);
    socket.emit('auth_out');
    broadcastLeaderboard();
  });
}

// ---------------------------------------------------------------------------
// Rated matchmaking (one queue per mode)
// ---------------------------------------------------------------------------
function registerMatchmaking(socket) {
  socket.on('find_match', (data) => {
    // Rated games are for registered accounts only (guests can still play friend rooms, bot and local games)
    const who = users[socket.id];
    if (!who || !who.auth) {
      return socket.emit('match_error', { msg: 'Chế độ xếp hạng cần đăng nhập. Hãy đăng nhập hoặc đăng ký tài khoản.', needLogin: true });
    }
    const { rec, nameConflict, attemptedName } = identify(socket, data);
    if (nameConflict) return socket.emit('name_error', { msg: nameTakenMsg(attemptedName), currentName: rec.name });
    socket.emit('profile', profileOf(rec));

    if (rooms[socket.id]) {
      if (rooms[socket.id].finished) leaveRoom(socket);
      else return socket.emit('match_error', { msg: 'Bạn đang trong một ván đấu.' });
    }
    const n = Number(data.n) || 5;
    const tm = Number(data.tm) || 3;
    if (!RATED_N.includes(n) || !RATED_TM.includes(tm)) return socket.emit('match_error', { msg: 'Chế độ xếp hạng chỉ có 3/5/7 chấm và 1/3/5 phút.' });
    const modeKey = `${n}_${tm}`;

    let waiting = waitingPlayers.get(modeKey);
    if (waiting && !waiting.connected) {
      waitingPlayers.delete(modeKey);
      waiting = null;
    }

    if (waiting && waiting.id !== socket.id) {
      if (users[waiting.id] && users[waiting.id].pid === users[socket.id].pid) {
        return socket.emit('match_error', { msg: 'Tài khoản này đang tìm trận ở tab khác.' });
      }
      waitingPlayers.delete(modeKey);
      broadcastQueue();
      launch(roomsLib.createRoom(waiting, socket, { prefix: 'room_', isPrivate: false, n, tm }));
    } else {
      socket.waitSince = Date.now();
      waitingPlayers.set(modeKey, socket);
      broadcastQueue();
      socket.emit('waiting_for_match');
    }
  });

  socket.on('cancel_match', () => {
    roomsLib.dequeue(socket);
    broadcastQueue();
  });
}

// ---------------------------------------------------------------------------
// Friend rooms (6-character code)
// ---------------------------------------------------------------------------
function registerPrivateRooms(socket) {
  socket.on('host_private', (data) => {
    identify(socket, data);
    if (rooms[socket.id] && !rooms[socket.id].finished) leaveRoom(socket);
    if (!data || !/^[A-Z0-9]{6}$/.test(String(data.code))) return;
    privateRooms[data.code] = { p1: socket.id, n: clampInt(data.n, 2, 12, 5), tm: clampInt(data.tm, 0, 60, 3) };
  });

  socket.on('join_private', (data) => {
    identify(socket, data);
    const code = data.code;
    const pr = privateRooms[code];
    if (!pr) return socket.emit('private_error', { msg: 'Không tìm thấy phòng ' + code });
    if (pr.p1 === socket.id) return socket.emit('private_error', { msg: 'Bạn không thể tự vào phòng của mình.' });

    const host = store.io.sockets.sockets.get(pr.p1);
    if (!host) {
      delete privateRooms[code];
      return socket.emit('private_error', { msg: 'Chủ phòng đã thoát.' });
    }
    delete privateRooms[code];

    const room = roomsLib.createRoom(host, socket, { prefix: 'priv_', isPrivate: true, n: pr.n, tm: pr.tm });
    identify(host, {});     // make sure both players have a profile
    identify(socket, {});
    launch(room);
  });
}

// ---------------------------------------------------------------------------
// In-game: moves, resign, names, rematch, leaving
// ---------------------------------------------------------------------------
function registerGame(socket) {
  socket.on('game_action', (data) => {
    const room = rooms[socket.id];
    if (!room || !data || typeof data !== 'object') return;
    if (data.t === 'state') return roomsLib.handleMove(socket, room, data);
    if (data.t === 'resign') {
      if (!room.finished) roomsLib.finishRoom(room, (room.p1 === socket.id ? 0 : 1) ^ 1, 'resign');
      return;
    }
    if (data.t === 'name') socket.to(room.id).emit('game_action', { t: 'name', i: data.i === 1 ? 1 : 0, v: String(data.v == null ? '' : data.v).slice(0, 16) });
  });

  // Both players must ask for a rematch (either can withdraw the request).
  socket.on('rematch', (data) => {
    const room = rooms[socket.id];
    if (!room || !room.finished) return;
    const role = room.p1 === socket.id ? 0 : 1;
    const other = store.io.sockets.sockets.get(role === 0 ? room.p2 : room.p1);
    if (!other) return;
    room.rm = room.rm || [false, false];
    room.rm[role] = !!(data && data.on);
    if (room.rm[0] && room.rm[1]) return launch(room);
    socket.emit('rematch_state', { me: room.rm[role], opp: room.rm[role ^ 1] });
    other.emit('rematch_state', { me: room.rm[role ^ 1], opp: room.rm[role] });
  });

  socket.on('leave_match', () => leaveRoom(socket));
}

module.exports = onConnection;
