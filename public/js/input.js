/* Pointer input on the board (draw, pan, pinch-zoom) and the toolbar under it. */

/** May the local user draw right now? */
const canPlay = () => started && !gameOver && !(mySeat >= 0 && turn != mySeat) && !(botActive && turn == 1);

/** Index of a playable spot under world point w (with a generous touch radius), or -1. */
const spotAt = (w) => canPlay()
  ? spots.findIndex((p) => lives(p) > 0 && Math.hypot(p.x - w[0], p.y - w[1]) < Math.max(SPOT_R + 8, 16 / camera.z))
  : -1;

canvas.onpointerdown = (e) => {
  canvas.setPointerCapture(e.pointerId);
  const q = eventToView(e);
  pointers.set(e.pointerId, q);

  if (pointers.size > 1) {   // second finger: cancel any stroke, start pinch-zoom
    if (stroke) { stroke = null; warm(); }
    panStart = null;
    const [a, b] = [...pointers.values()];
    pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
    draw();
    return;
  }

  const s = spotAt(viewToWorld(q));
  if (s >= 0) {              // start a stroke from this spot
    stroke = { s, path: [[spots[s].x, spots[s].y]], base: captureStrokeBase() };
    heat = Math.max(heat, .8);
    wake();
  } else {                   // drag the view
    panStart = { q, x: camera.x, y: camera.y };
    canvas.style.cursor = 'grabbing';
  }
  draw();
};

canvas.onpointermove = (e) => {
  const q = eventToView(e);
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, q);

  if (pointers.size > 1 && pinch) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    zoomAt(m, camera.z * d / pinch.d);
    camera.x -= (m[0] - pinch.m[0]) / camera.z;
    camera.y -= (m[1] - pinch.m[1]) / camera.z;
    pinch = { d, m };
    draw();
    return;
  }
  if (panStart) {
    camera.x = panStart.x - (q[0] - panStart.q[0]) / camera.z;
    camera.y = panStart.y - (q[1] - panStart.q[1]) / camera.z;
    draw();
    return;
  }

  const w = viewToWorld(q);
  if (!stroke) {             // just hovering
    const h = spotAt(w);
    if (h != hoverSpot) {
      hoverSpot = h;
      canvas.style.cursor = h < 0 ? 'grab' : 'pointer';
      draw();
    }
    return;
  }
  stroke.q = w;
  extendStroke(w);
  draw();
  if (stroke) {              // let the old lines and spots make room around the stroke
    heat = Math.max(heat, .8);
    wake();
  }
};

canvas.onpointerup = canvas.onpointercancel = (e) => {
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinch = null;
  panStart = null;
  stroke = null;             // a stroke that did not reach a spot is dropped
  canvas.style.cursor = 'grab';
  draw();
  warm();
};

canvas.onpointerleave = () => {
  if (hoverSpot >= 0 && !stroke) {
    hoverSpot = -1;
    draw();
  }
};

canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  zoomAt(eventToView(e), camera.z * Math.exp(-e.deltaY * .0015));
  draw();
}, { passive: false });

addEventListener('resize', draw);

// ---- Toolbar ----

$('zoomInBtn').onclick = () => { zoomAt([VIEW_W / 2, VIEW_H / 2], camera.z * 1.3); draw(); };
$('zoomOutBtn').onclick = () => { zoomAt([VIEW_W / 2, VIEW_H / 2], camera.z / 1.3); draw(); };
$('fitBtn').onclick = fitView;
$('undoBtn').onclick = undo;

$('rematchBtn').onclick = () => {
  if (!gameOver || phase != 'play') return;
  if (!online) {
    const kind = lastGameKind;
    backToLobby();
    if (kind == 'bot') startBot();
    else { ready = [true, true]; startCountdown(); }
    return;
  }
  if (!rematchAllowed || !socket) return;
  socket.emit('rematch', { on: rematchState != 1 });   // click again to withdraw the request
};

/** "Đầu hàng" needs two clicks within 3 s; after the game it becomes "Về sảnh". */
$('resignBtn').onclick = () => {
  if (gameOver || phase != 'play') { backToLobby(1); return; }
  if (!resignArmed) {
    resignArmed = true;
    setTimeout(() => { resignArmed = false; renderStatus(); }, 3000);
    renderStatus();
    return;
  }
  resignArmed = false;
  const player = botActive ? 0 : mySeat >= 0 ? mySeat : turn;
  if (online) { socket.emit('game_action', { t: 'resign', i: player }); return; }
  resign(player);
};

$('muteBtn').onclick = () => { setMute(!muted); sound('ready'); };
$('themeBtn').onclick = () => setTheme(document.documentElement.dataset.theme == 'dark' ? 'light' : 'dark');
