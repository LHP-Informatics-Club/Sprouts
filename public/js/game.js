/*
 * Match flow: lobby → countdown → lottery → play → game over, plus clocks and the status line.
 */

// ---------------------------------------------------------------------------
// Phases
// ---------------------------------------------------------------------------

function setPhase(p) {
  phase = p;
  document.body.dataset.phase = p;
  renderLobby();
}

/** Enable/disable the lobby controls for the current phase and seat. */
function renderLobby() {
  const inLobby = phase == 'lobby';
  renderMatchmaking();
  [0, 1].forEach((i) => {
    const btn = $('ready' + i), notMine = mySeat >= 0 && i != mySeat;
    btn.hidden = phase == 'play';
    btn.classList.toggle('on', ready[i]);
    btn.textContent = ready[i] ? '✓ Ready' : 'Ready';
    btn.disabled = !inLobby || notMine;
    $('name' + i).disabled = !inLobby || ready[i] || notMine;
  });
  const locked = !inLobby || mySeat == 1;
  $('spotCount').disabled = $('minutes').disabled = locked;
  document.querySelectorAll('.pill').forEach((p) => (p.disabled = locked));
  $('freeSpots').disabled = $('freeMinutes').disabled = !inLobby;
  ['botBtn', 'localBtn', 'friendBtn'].forEach((id) => ($(id).disabled = !inLobby || mySeat >= 0));
}

function setReady(i, value) {
  ready[i] = value;
  sound(value ? 'ready' : 'unready');
  renderLobby();
  renderStatus();
  if (phase == 'lobby' && ready[0] && ready[1] && mySeat != 1) {
    if (!online) startCountdown();
  }
}

/**
 * Short "Ván đấu bắt đầu!" intro, then a new game.
 * @param preset  online: the server's match_start data (spots and first player)
 */
function startCountdown(preset) {
  $('roomModal').hidden = true;
  setPhase('count');
  const el = $('countdown'), b = document.createElement('b');
  b.textContent = '⚔️ Ván đấu bắt đầu!';
  el.replaceChildren(b);
  el.hidden = false;
  sound('chime');
  renderStatus();
  countdownTimer = setTimeout(() => {
    el.hidden = true;
    if (preset) newGame(preset);
    else if (mySeat != 1) newGame();
  }, 1050);
}

/** Back to the lobby and clear the board. With leaveServer, also leave an online match. */
function backToLobby(leaveServer) {
  if (leaveServer) {
    if (online) leaveOnline(true);
  }
  clearTimeout(countdownTimer);
  botActive = false;
  botBusy = false;
  startAtLocal = 0;
  botThinking = false;
  if (String(playerNames[1]).startsWith('🤖')) {
    playerNames[1] = 'Player 2';
    $('name1').value = 'Player 2';
  }
  lotteryToken++;
  $('lottery').hidden = $('countdown').hidden = $('banner').hidden = true;
  spots = [];
  lines = [];
  undoStack = [];
  particles.length = 0;
  gameOver = timedOut = resigned = forfeited = started = false;
  rematchAllowed = false;
  rematchState = 0;
  eloMsg = '';
  stroke = null;
  ready = [false, false];
  setPhase('lobby');
  renderStatus();
  draw();
}

/** Stop a running lottery and let play go on. */
function skipLottery() {
  lotteryToken++;
  $('lottery').hidden = true;
  started = true;
}

function resign(player) {
  if (gameOver || phase != 'play') return;
  skipLottery();
  turn = player;
  resigned = true;
  gameOver = true;
  timedOut = false;
  stroke = null;
  renderStatus();
  draw();
}

function renderRematch() {
  const btn = $('rematchBtn');
  btn.hidden = !(gameOver && phase == 'play' && (!online || (rematchAllowed && mySeat >= 0)));
  btn.textContent = !online ? '🔁 Tái đấu'
    : rematchState == 1 ? '⏳ Chờ đối thủ… (bấm để hủy)'
    : rematchState == 2 ? '✅ Chấp nhận tái đấu'
    : '🔁 Tái đấu';
}

// ---------------------------------------------------------------------------
// New game and the "who goes first" lottery
// ---------------------------------------------------------------------------

/** Start a game. Offline: random spots and first player. Online: `preset` from the server. */
function newGame(preset) {
  if (!preset) cancelSearch();
  const n = preset ? preset.spots.length : +$('spotCount').value;
  spots = [];
  lines = [];
  undoStack = [];
  gameOver = timedOut = false;
  stroke = null;
  resigned = forfeited = endShown = false;
  eloMsg = '';
  lastSecond = -1;
  particles.length = 0;
  setPhase('play');
  timeLimit = Math.round(Math.max(0, +$('minutes').value || 0) * 60000);
  clockMs = [timeLimit, timeLimit];
  turn = preset ? preset.turn : Math.random() < .5 ? 0 : 1;
  if (preset) preset.spots.forEach((p) => spots.push({ x: p.x, y: p.y, d: 0, hx: p.x, hy: p.y }));
  // Random spots, well apart (the distance is relaxed if it takes too many tries).
  for (let t = 0; spots.length < n && t < 2000; t++) {
    const p = { x: (Math.random() - .5) * (VIEW_W - 140), y: (Math.random() - .5) * (VIEW_H - 140), d: 0 };
    if (spots.every((s) => Math.hypot(s.x - p.x, s.y - p.y) > (t > 1000 ? 70 : 130))) spots.push(p);
  }
  camera = { x: 0, y: 0, z: 1 };
  renderStatus();
  draw();
  runLottery(turn);
}

/** Roulette between the two names that slows down and stops on `target`. */
function runLottery(target) {
  const overlay = $('lottery'), names = [$('lotteryName0'), $('lotteryName1')], result = $('lotteryResult');
  const token = ++lotteryToken;
  started = false;
  overlay.hidden = false;
  result.textContent = '';
  names.forEach((el, i) => {
    el.textContent = playerNames[i];
    el.classList.remove('lit', 'win-pick');
  });
  let steps = 14, t = 0;
  if ((steps - 1) % 2 !== target) steps++;   // the last highlight must land on the target
  renderStatus();

  const step = () => {
    if (token !== lotteryToken) return;
    const lit = t % 2;
    sound('tick');
    names.forEach((el, i) => el.classList.toggle('lit', i === lit));
    t++;
    if (t < steps) {
      const progress = t / steps;
      setTimeout(step, 38 + Math.pow(progress, 2.3) * 220);   // slows down towards the end
      return;
    }
    names[target].classList.add('win-pick');
    result.style.color = playerColor(target);
    result.textContent = '✨ ' + playerNames[target] + ' đi trước!';
    sound('go');
    // Online, wait until the server starts the clock.
    const wait = Math.min(3500, Math.max(900, startAtLocal ? startAtLocal - Date.now() : 0));
    setTimeout(() => {
      if (token !== lotteryToken) return;
      overlay.hidden = true;
      names[target].classList.remove('win-pick');
      started = true;
      lastTick = performance.now();
      showBanner('🚀 ' + playerNames[target] + ' đi trước!', playerColor(target), 1600);
      renderStatus();
      draw();
    }, wait);
  };
  step();
}

// ---------------------------------------------------------------------------
// Clocks
// ---------------------------------------------------------------------------

function renderClocks() {
  const playing = phase == 'play';
  const running = playing && !!timeLimit && started && !gameOver;
  [0, 1].forEach((i) => {
    const el = $('clock' + i);
    el.textContent = !playing ? '' : timeLimit ? formatClock(clockMs[i]) : '∞';
    el.classList.toggle('low', running && turn == i && clockMs[i] < 30000);
  });
  $('sheet').classList.toggle('warn', running && clockMs[turn] < 10000);
}

/** Beep in the last 10 seconds and once at 30 seconds (once per whole second). */
function announceSecond(sec, audible = true) {
  if (sec == lastSecond) return;
  lastSecond = sec;
  if (!audible) return;
  if (sec <= 10) sound('low', sec <= 3);
  else if (sec == 30) sound('warn');
}

/** Runs every 200 ms (and right before a move): count down the clock of the player to move. */
function clockTick() {
  const now = performance.now();
  if (started && !gameOver && timeLimit) {
    if (online) {
      // Online the clock is computed from server timestamps, never by local counting, so both screens agree.
      clockMs[turn] = Math.max(0, clockBase[turn] - Math.max(0, serverNow() - turnStartedAt));
      clockMs[turn ^ 1] = clockBase[turn ^ 1];
      announceSecond(Math.ceil(clockMs[turn] / 1000), clockMs[turn] > 0);
    } else {
      clockMs[turn] -= now - lastTick;
      if (clockMs[turn] <= 0) {
        clockMs[turn] = 0;
        gameOver = timedOut = true;
        stroke = null;
        renderStatus();
        draw();
      } else {
        announceSecond(Math.ceil(clockMs[turn] / 1000));
      }
    }
  }
  lastTick = now;
  renderClocks();
}

// ---------------------------------------------------------------------------
// Status line and toolbar
// ---------------------------------------------------------------------------

/** The status message, as a list of DOM nodes. */
function statusParts() {
  const text = (x) => document.createTextNode(x);
  const name = (p) => {
    const b = document.createElement('b');
    b.style.color = playerColor(p);
    b.textContent = playerNames[p];
    return b;
  };
  const moves = lines.length / 2;

  if (gameOver) {
    if (resigned) return [name(turn), text(' đầu hàng. '), name(turn ^ 1), text(' thắng!')];
    if (forfeited) return [name(turn), text(' rời trận. '), name(turn ^ 1), text(' thắng!')];
    if (timedOut) return [name(turn), text(' hết giờ. '), name(turn ^ 1), text(' thắng!')];
    return [name(turn ^ 1), text(' thắng sau ' + moves + ' nước đi!')];
  }
  if (phase != 'play') {
    return [text(phase == 'count' ? 'Chuẩn bị vào trận…'
      : ready[0] || ready[1] ? 'Đang chờ người chơi còn lại bấm Ready…'
      : 'Chọn chế độ chơi bên dưới để bắt đầu')];
  }
  if (!started) return [text('🎲 Đang bốc thăm lượt đi đầu…')];
  if (botThinking) return [text('🤖 Bot Lv' + botLevel + ' đang suy nghĩ…')];
  if (mySeat >= 0 && turn != mySeat) return [text('Đợi '), name(turn), text(' đi nước tiếp theo…')];
  return [text('Lượt của '), name(turn), text(' · Nước đi: ' + moves)];
}

/** Refresh the status line, player cards, clocks and toolbar; trigger end effects and the bot. */
function renderStatus() {
  const winner = gameOver ? turn ^ 1 : -1;
  [0, 1].forEach((i) => {
    $('player' + i).classList.toggle('on', gameOver ? winner == i : started && turn == i);
    const tag = [mySeat == i ? 'bạn' : '', winner == i ? 'thắng' : ''].filter(Boolean).join(' · ');
    const tagEl = $('tag' + i);
    tagEl.textContent = tag;
    tagEl.hidden = !tag;
  });

  const el = $('status');
  el.replaceChildren(...statusParts());
  if (gameOver && eloMsg) el.append(document.createTextNode('  ' + eloMsg));

  renderClocks();
  $('undoBtn').hidden = online || mySeat >= 0 || botActive;
  $('undoBtn').disabled = phase != 'play' || !undoStack.length || !started || timedOut;
  renderRematch();
  $('resignBtn').textContent = gameOver ? 'Về sảnh' : resignArmed ? 'Chắc chắn?' : 'Đầu hàng';
  $('resignBtn').disabled = phase != 'play' || (!gameOver && !started);

  if (gameOver && phase == 'play' && !endShown) {
    endShown = true;
    endFx();
  }
  botKick();
}

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  storageSet('sp-theme', theme);
  $('themeBtn').textContent = theme == 'dark' ? '☀️' : '🌙';
  if (spots) draw();
}
