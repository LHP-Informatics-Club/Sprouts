/*
 * Lobby: the Rated / Free tabs and their options, the matchmaking queue, friend rooms,
 * the ready buttons and player names, and the simple modals.
 */

let lobbyMode = 'rated';      // 'rated' | 'free'
let searching = false;        // waiting in the matchmaking queue
let searchTimer = 0;
let queueData = [];           // modes that have someone waiting: [{n, tm, name, elo, pub}]

/** "Ván này: 5 chấm · 3 phút mỗi người · không tính Elo" */
function gameSummary() {
  const minutes = $('minutes').value;
  return 'Ván này: ' + $('spotCount').value + ' chấm · ' + (+minutes ? minutes + ' phút mỗi người' : 'không giới hạn thời gian') + ' · không tính Elo';
}

// ---------------------------------------------------------------------------
// Rated / Free tabs. The game always reads its options from the hidden
// #spotCount / #minutes inputs; each tab copies its own choices there.
// ---------------------------------------------------------------------------

/** Copy the free options (number inputs, clamped) into the game options. */
function applyFreeOptions() {
  const n = clampInt($('freeSpots').value, 2, 12, 5), t = clampInt($('freeMinutes').value, 0, 60, 3);
  $('freeSpots').value = n;
  $('freeMinutes').value = t;
  $('spotCount').value = n;
  $('minutes').value = t;
}

/** Copy the active rated pills into the game options. */
function syncRatedOptions() {
  const n = document.querySelector('#spotPills .pill.active'), t = document.querySelector('#minutePills .pill.active');
  if (n) $('spotCount').value = n.dataset.spots;
  if (t) $('minutes').value = t.dataset.minutes;
}

function setLobbyTab(mode) {
  lobbyMode = mode;
  $('tabRated').classList.toggle('active', mode == 'rated');
  $('tabFree').classList.toggle('active', mode == 'free');
  $('ratedPanel').hidden = mode != 'rated';
  $('freePanel').hidden = mode != 'free';
  if (mode == 'rated') syncRatedOptions();
  else applyFreeOptions();
}

$('tabRated').onclick = () => { if (phase == 'lobby' && !searching) setLobbyTab('rated'); };
$('tabFree').onclick = () => { if (phase == 'lobby' && !searching) setLobbyTab('free'); };
$('freeSpots').onchange = $('freeMinutes').onchange = applyFreeOptions;

/** Game options changed: an offline game must be confirmed with Ready again. */
function onGameOptionsChanged() {
  if (!online) {
    ready = [false, false];
    renderLobby();
    renderStatus();
  }
}

/** Make one pill group behave like radio buttons writing into a hidden input. */
function bindPillGroup(groupId, inputId, dataKey) {
  const pills = document.querySelectorAll('#' + groupId + ' .pill');
  pills.forEach((btn) => (btn.onclick = () => {
    if ($(inputId).disabled) return;
    pills.forEach((x) => x.classList.remove('active'));
    btn.classList.add('active');
    $(inputId).value = btn.dataset[dataKey];
    onGameOptionsChanged();
  }));
}
bindPillGroup('minutePills', 'minutes', 'minutes');
bindPillGroup('spotPills', 'spotCount', 'spots');

/** Select a rated mode (used when joining someone in the queue). */
function selectRatedMode(n, tm) {
  document.querySelectorAll('#spotPills .pill').forEach((x) => x.classList.toggle('active', x.dataset.spots == n));
  document.querySelectorAll('#minutePills .pill').forEach((x) => x.classList.toggle('active', x.dataset.minutes == tm));
  $('spotCount').value = n;
  $('minutes').value = tm;
}

// ---------------------------------------------------------------------------
// Free games: bot, friend room, same device
// ---------------------------------------------------------------------------

$('botBtn').onclick = () => {
  if (phase != 'lobby' || mySeat >= 0) return;
  applyFreeOptions();
  openLevelModal();
};

$('localBtn').onclick = () => {
  if (phase != 'lobby' || mySeat >= 0) return;
  applyFreeOptions();
  lastGameKind = 'local';
  ready = [true, true];
  startCountdown();
};

$('friendBtn').onclick = () => {
  applyFreeOptions();
  $('roomInfo').textContent = gameSummary();
  $('roomModal').hidden = false;
};

// ---- Friend rooms (6-character code) ----
const ROOM_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // no look-alikes (0/O, 1/I/L)
let currentRoom = '';
const randomRoomCode = () => [...crypto.getRandomValues(new Uint8Array(6))].map((x) => ROOM_ALPHABET[x % ROOM_ALPHABET.length]).join('');
const setRoomMsg = (text) => ($('roomMsg').textContent = text);

async function copyText(text, input) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    try {
      input.select();
      return document.execCommand('copy');
    } catch (e2) {
      return false;
    }
  }
}

$('createRoomBtn').onclick = () => {
  if (!socket || !socket.connected) return setRoomMsg('Lỗi: Cần kết nối máy chủ để tạo phòng.');
  applyFreeOptions();
  currentRoom = randomRoomCode();
  socket.emit('host_private', { code: currentRoom, n: +$('spotCount').value, tm: +$('minutes').value, pid, name: validName });
  $('roomCode').value = currentRoom;
  $('roomShare').hidden = false;
  setRoomMsg('Phòng đã mở! Gửi mã 6 ký tự cho bạn.');
};

$('joinRoomBtn').onclick = () => {
  if (!socket || !socket.connected) return setRoomMsg('Lỗi: Cần kết nối máy chủ để vào phòng.');
  const code = $('roomInput').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 6) return setRoomMsg('Mã phòng gồm 6 ký tự.');
  currentRoom = code;
  setRoomMsg('Đang tìm phòng ' + code + '…');
  socket.emit('join_private', { code, pid, name: validName });
};

$('copyRoomBtn').onclick = () => copyText(currentRoom, $('roomCode'));

// ---------------------------------------------------------------------------
// Rated matchmaking
// ---------------------------------------------------------------------------

const setQueueMsg = (text) => { $('queueMsg').textContent = text || ''; };

/** Refresh the "find match" button, the server status and the queue list. */
function renderMatchmaking() {
  const connected = !!socket && socket.connected, btn = $('findMatchBtn');
  btn.textContent = searching ? '✕ Hủy tìm trận' : '⚡ Tìm trận xếp hạng';
  if (!searching && searchTimer) { clearInterval(searchTimer); searchTimer = 0; }
  btn.classList.toggle('cancel', searching);
  btn.disabled = !connected || !identified || (!searching && (mySeat >= 0 || phase != 'lobby'));
  if (!searching && !account) btn.textContent = '🔒 Đăng nhập để chơi xếp hạng';
  $('profileName').disabled = searching;
  $('serverStatus').textContent = !socket ? '⚪ Chế độ Offline'
    : connected ? '🟢 Máy chủ Online' + (account ? ' · 👤 ' + account : ' · Khách')
    : '🟠 Đang kết nối…';
  renderQueue();
}

/** The list of players waiting; clicking one joins the same mode. */
function renderQueue() {
  const box = $('queueList');
  box.replaceChildren();
  if (!queueData.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'Chưa ai chờ — hãy là người đầu tiên!';
    box.append(empty);
    return;
  }
  queueData.forEach((q) => {
    const btn = document.createElement('button'), mine = !!q.pub && q.pub === myPub;
    btn.type = 'button';
    btn.className = 'pill';
    btn.textContent = q.n + ' chấm · ' + q.tm + ' phút · ' + q.name + ' (' + q.elo + ')' + (mine ? ' · bạn' : '');
    btn.disabled = mine || phase != 'lobby' || mySeat >= 0 || !socket || !socket.connected;
    btn.onclick = () => {
      if (searching) { searching = false; socket.emit('cancel_match'); }
      selectRatedMode(q.n, q.tm);
      renderMatchmaking();
      $('findMatchBtn').click();
    };
    box.append(btn);
  });
}

function cancelSearch() {
  if (!searching) return;
  searching = false;
  if (socket) socket.emit('cancel_match');
  setQueueMsg('');
  renderMatchmaking();
}

/** Count the seconds while searching; give up after 60 s. */
function startSearchTimer() {
  clearInterval(searchTimer);
  const t0 = Date.now();
  searchTimer = setInterval(() => {
    const s = Math.floor((Date.now() - t0) / 1000);
    if (s >= 60) { searchTimeout(); return; }
    if (searching) setQueueMsg('🔍 Đang tìm đối thủ… ' + s + 's / 60s');
  }, 1000);
}

/** Nobody found: offer to retry or to play the bot. */
function searchTimeout() {
  clearInterval(searchTimer);
  searchTimer = 0;
  if (!searching) return;
  searching = false;
  if (socket) socket.emit('cancel_match');
  setQueueMsg('');
  renderMatchmaking();
  $('noMatchModal').hidden = false;
  sound('bad');
}

$('findMatchBtn').onclick = () => {
  if (!socket || !socket.connected) return;
  if (!searching && !account) {
    setQueueMsg('🔒 Chơi xếp hạng cần có tài khoản.');
    openAuth('login');
    return;
  }
  if (!searching) {
    const candidate = typedName();
    if (rejectTakenName(candidate)) return;
    syncRatedOptions();
    searching = true;
    setQueueMsg('🔍 Đang tìm đối thủ…');
    startSearchTimer();
    socket.emit('find_match', { pid, name: candidate, tm: +$('minutes').value, n: +$('spotCount').value });
  } else {
    searching = false;
    socket.emit('cancel_match');
    setQueueMsg('');
  }
  renderMatchmaking();
};

$('noMatchRetry').onclick = () => {
  $('noMatchModal').hidden = true;
  $('findMatchBtn').click();
};

$('noMatchBot').onclick = () => {
  $('noMatchModal').hidden = true;
  if (phase != 'lobby' || mySeat >= 0) return;
  $('freeSpots').value = $('spotCount').value;
  $('freeMinutes').value = $('minutes').value;
  setLobbyTab('free');
  openLevelModal();
};

// ---------------------------------------------------------------------------
// Player cards: Ready buttons and names (same-device games)
// ---------------------------------------------------------------------------

[0, 1].forEach((i) => {
  $('ready' + i).onclick = () => {
    if (phase == 'lobby' && !online) setReady(i, !ready[i]);
  };
  $('name' + i).oninput = (e) => {
    const value = e.target.value.trim() || 'Player ' + (i + 1);
    if (!online && i === 1 && value.toLowerCase() === playerNames[0].toLowerCase()) {   // two players, two names
      sound('bad');
      return;
    }
    playerNames[i] = value;
    renderStatus();
    if (online) socket.emit('game_action', { t: 'name', i, v: playerNames[i] });
  };
});

// ---------------------------------------------------------------------------
// Modals
// ---------------------------------------------------------------------------

$('helpBtn').onclick = () => ($('helpModal').hidden = false);
document.querySelectorAll('[data-close]').forEach((btn) => (btn.onclick = () => ($(btn.dataset.close).hidden = true)));
document.querySelectorAll('.modal-bg').forEach((bg) => (bg.onclick = (e) => { if (e.target === bg) bg.hidden = true; }));
