/*
 * Connection to the game server (Socket.IO): clock sync, accounts, matchmaking, friend rooms
 * and online games. Without the server (page opened offline) `socket` stays null.
 */

let socket = null;

const serverNow = () => Date.now() + serverOffset;

/** Estimate the server clock: 5 pings, keep the one with the shortest round trip. */
function syncTime() {
  rttBest = 1e9;
  for (let i = 0; i < 5; i++) {
    setTimeout(() => {
      if (!socket || !socket.connected) return;
      const c0 = Date.now();
      socket.emit('ts', null, (serverTime) => {
        const c1 = Date.now(), rtt = c1 - c0;
        if (rtt <= rttBest) {
          rttBest = rtt;
          serverOffset = serverTime - (c0 + rtt / 2);
        }
      });
    }, i * 300);
  }
}

/** Leave the current online match (and tell the server when `notify`). */
function leaveOnline(notify) {
  if (!online) return;
  online = false;
  if (notify && socket) socket.emit('leave_match');
  mySeat = -1;
  playerNames[0] = validName;
  playerNames[1] = 'Player 2';
  $('name0').value = playerNames[0];
  $('name1').value = playerNames[1];
  [0, 1].forEach((i) => ($('elo' + i).hidden = true));
  renderLobby();
}

/** Create the socket and attach every handler (in one go, so no event can be missed). */
function connectSocket() {
  socket = typeof io !== 'undefined' ? io({ transports: ['websocket', 'polling'], reconnectionDelayMax: 5000 }) : null;
  setInterval(() => { if (socket && socket.connected && !online) syncTime(); }, 30000);
  if (!socket) return;

  // ---- Connection ----
  socket.on('connect', () => {
    identified = false;
    const token = getToken();
    if (token) socket.emit('resume', { token });
    else socket.emit('set_name', { pid, name: typedName() });
    syncTime();
    renderMatchmaking();
  });
  socket.on('connect_error', renderMatchmaking);
  socket.on('pg', (cb) => { if (typeof cb === 'function') cb(); });   // latency probe from the server
  socket.on('disconnect', () => {
    identified = false;
    searching = false;
    if (online) {
      leaveOnline(false);
      backToLobby();
      setQueueMsg('⚠️ Mất kết nối máy chủ.');
    }
    renderMatchmaking();
  });

  // ---- Accounts ----
  socket.on('auth_ok', (d) => {
    account = d.username;
    storageSet('sp-token', d.token);
    $('authModal').hidden = true;
    $('authPass').value = $('authPass2').value = '';
    $('authSubmit').disabled = false;
    setAuthMsg('');
    renderAuth();
    setQueueMsg('✅ Đã đăng nhập: ' + account);
    sound('ready');
  });
  socket.on('auth_error', (m) => {
    if (m && m.silent) {   // a saved login that is no longer valid: continue as a guest
      storageRemove('sp-token');
      account = null;
      renderAuth();
      socket.emit('set_name', { pid, name: typedName() });
      return;
    }
    $('authSubmit').disabled = false;
    setAuthMsg((m && m.msg) || 'Có lỗi xảy ra.');
    sound('bad');
  });
  socket.on('auth_out', () => {
    account = null;
    storageRemove('sp-token');
    showOwnName(storageGet('sp-name') || randomGuestName(), true);
    renderAuth();
    setQueueMsg('Đã đăng xuất.');
    socket.emit('set_name', { pid, name: validName });
  });

  // ---- Profile and names ----
  socket.on('profile', (p) => {
    myPub = p.pub;
    showOwnName(p.name, true);
    if (!account) storageSet('sp-name', validName);
    $('myElo').textContent = p.elo;
    syncToFirebase(p);
    renderLeaderboard();
    identified = true;
    renderMatchmaking();
  });
  socket.on('name_error', (m) => {
    searching = false;
    renderMatchmaking();
    setQueueMsg('');
    if (m && m.currentName) showOwnName(m.currentName);
    showNameError('⚠️ ' + ((m && m.msg) || 'Tên này đã có người sử dụng!'));
  });
  socket.on('leaderboard_update', (d) => {
    leaderboardData = Array.isArray(d) ? d.slice(0, 10) : [];
    renderLeaderboard();
  });

  // ---- Matchmaking and rooms ----
  socket.on('queue_update', (d) => {
    queueData = Array.isArray(d) ? d : [];
    renderQueue();
  });
  socket.on('waiting_for_match', () => setQueueMsg('⏳ Đang chờ người chơi khác cùng chế độ…'));
  socket.on('search_timeout', () => { if (searching) searchTimeout(); });
  socket.on('match_error', (m) => {
    searching = false;
    setQueueMsg('⚠️ ' + ((m && m.msg) || 'Lỗi ghép trận.'));
    renderMatchmaking();
    if (m && m.needLogin) openAuth('login');
  });
  socket.on('private_error', (m) => setRoomMsg(m.msg || 'Lỗi kết nối phòng.'));

  // ---- Online game ----
  socket.on('match_start', (d) => {
    backToLobby();
    searching = false;
    setQueueMsg('');
    online = true;
    mySeat = d.role;
    playerNames[0] = String(d.p1Name).slice(0, 16);
    playerNames[1] = String(d.p2Name).slice(0, 16);
    $('name0').value = playerNames[0];
    $('name1').value = playerNames[1];
    $('spotCount').value = d.spots.length;
    $('minutes').value = d.tm;
    [0, 1].forEach((i) => {
      const el = $('elo' + i);
      el.textContent = 'Elo ' + d.elo[i];
      el.hidden = d.isPrivate;
    });
    ready = [true, true];
    renderLobby();
    const limit = Math.round((+d.tm || 0) * 60000);
    clockBase = [limit, limit];
    turnStartedAt = d.startAt || serverNow();
    startAtLocal = d.startAt ? d.startAt - serverOffset : 0;
    startCountdown(d);
  });

  // The server confirmed my move: its clocks are the truth.
  socket.on('move_ack', (m) => {
    if (!online || !m || !Array.isArray(m.clk)) return;
    clockBase = m.clk;
    turnStartedAt = m.ts;
    lastSecond = -1;
    if (m.turn === 0 || m.turn === 1) turn = m.turn;
  });

  socket.on('game_action', (m) => {
    if (!online || !m || typeof m !== 'object') return;
    if (m.t == 'name' && (m.i === 0 || m.i === 1)) {
      playerNames[m.i] = String(m.v).slice(0, 16);
      $('name' + m.i).value = playerNames[m.i];
      renderStatus();
    } else if (m.t == 'resign' && (m.i === 0 || m.i === 1)) {
      resign(m.i);
    } else if (m.t == 'state') {   // the opponent's move (or a resync)
      const o = JSON.parse(m.s), prevDegrees = spots.map((q) => q.d);
      ({ spots, lines, turn } = o);
      timeLimit = o.lim;
      gameOver = timedOut = false;
      clockBase = o.clk;
      clockMs = o.clk.slice();
      turnStartedAt = m.ts || serverNow();
      lastSecond = -1;
      undoStack = [];
      stroke = null;
      lastTick = performance.now();
      if (m.lot) {
        clearTimeout(countdownTimer);
        $('countdown').hidden = true;
        resigned = endShown = false;
        lastSecond = -1;
        camera = { x: 0, y: 0, z: 1 };
        setPhase('play');
        runLottery(turn);
      } else {
        skipLottery();
        if (spots.length > prevDegrees.length) moveFx(prevDegrees, playerColor(turn ^ 1));
      }
      renderStatus();
      draw();
      warm();
    }
  });

  socket.on('elo_result', (r) => {
    if (!online || mySeat < 0 || !r) return;
    rematchAllowed = true;
    rematchState = 0;
    if (phase == 'play' && !gameOver) {
      gameOver = true;
      turn = r.winner ^ 1;
      stroke = null;
      skipLottery();
      resigned = r.reason == 'resign';
      timedOut = r.reason == 'timeout';
      forfeited = r.reason == 'forfeit';
    }
    if (r.void) {   // friend room: no Elo
      eloMsg = r.privateMsg || 'Không tính Elo.';
      renderStatus();
      draw();
      return;
    }
    [0, 1].forEach((i) => {
      const el = $('elo' + i);
      el.textContent = 'Elo ' + r.elo[i];
      el.hidden = false;
    });
    const delta = r.delta[mySeat];
    eloMsg = 'Elo: ' + r.elo[mySeat] + ' (' + (delta >= 0 ? '+' : '') + delta + ')';
    $('myElo').textContent = r.elo[mySeat];
    renderStatus();
    draw();
  });

  socket.on('rematch_state', (m) => {
    if (!online || !m) return;
    const was = rematchState;
    rematchState = m.me ? 1 : m.opp ? 2 : 0;
    if (rematchState == 2 && was != 2) sound('ready');
    renderRematch();
  });

  socket.on('opponent_left', () => {
    if (!online) return;
    rematchAllowed = false;
    rematchState = 0;
    if (gameOver && phase == 'play') {
      eloMsg = (eloMsg ? eloMsg + '  ' : '') + 'Đối thủ đã rời phòng.';
      renderStatus();
      return;
    }
    if (phase == 'play' && !gameOver) {
      forfeited = true;
      gameOver = true;
      turn = mySeat ^ 1;
      timedOut = resigned = false;
      stroke = null;
      skipLottery();
      renderStatus();
      draw();
    } else if (phase == 'count') {
      leaveOnline(false);
      backToLobby();
      setQueueMsg('Đối thủ đã thoát.');
    }
  });
}
