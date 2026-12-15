/* Drawing the board on the canvas. */

const canvas = $('board');
const ctx = canvas.getContext('2d');
canvas.width = VIEW_W * PIXEL_RATIO;
canvas.height = VIEW_H * PIXEL_RATIO;

function draw() {
  // Clear in screen space, then switch to world space.
  ctx.setTransform(PIXEL_RATIO, 0, 0, PIXEL_RATIO, 0, 0);
  ctx.clearRect(0, 0, VIEW_W, VIEW_H);
  ctx.setTransform(
    PIXEL_RATIO * camera.z, 0, 0, PIXEL_RATIO * camera.z,
    PIXEL_RATIO * (VIEW_W / 2 - camera.x * camera.z),
    PIXEL_RATIO * (VIEW_H / 2 - camera.y * camera.z)
  );
  ctx.lineCap = ctx.lineJoin = 'round';
  const ink = cssVar('--ink'), paper = cssVar('--paper');

  drawGrid();
  ctx.lineWidth = 3.5;

  const strokePath = (p) => {
    ctx.beginPath();
    p.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
    ctx.stroke();
  };

  // Lines, in the colour of the player who drew them.
  for (const l of lines) {
    ctx.strokeStyle = playerColor(l.c);
    strokePath(l.p);
  }

  // The stroke being drawn, plus a dotted hint to the pointer (red when blocked).
  if (stroke) {
    ctx.strokeStyle = playerColor(turn);
    strokePath(stroke.path);
    if (stroke.q) {
      ctx.strokeStyle = stroke.bad ? '#e03131' : playerColor(turn);
      ctx.setLineDash([2, 7]);
      strokePath([stroke.path[stroke.path.length - 1], stroke.q]);
      ctx.setLineDash([]);
    }
  }

  drawParticles();
  drawSpots(ink, paper);
}

/** Background grid, coarser when zoomed far out. */
function drawGrid() {
  const step = 30 * camera.z < 9 ? 150 : 30;
  const halfW = VIEW_W / 2 / camera.z, halfH = VIEW_H / 2 / camera.z;
  ctx.lineWidth = 1 / camera.z;
  ctx.strokeStyle = cssVar('--grid');
  ctx.beginPath();
  for (let x = Math.ceil((camera.x - halfW) / step) * step; x <= camera.x + halfW; x += step) {
    ctx.moveTo(x, camera.y - halfH);
    ctx.lineTo(x, camera.y + halfH);
  }
  for (let y = Math.ceil((camera.y - halfH) / step) * step; y <= camera.y + halfH; y += step) {
    ctx.moveTo(camera.x - halfW, y);
    ctx.lineTo(camera.x + halfW, y);
  }
  ctx.stroke();
}

/** Expanding rings and flying sparks (see effects.js). */
function drawParticles() {
  const now = performance.now();
  for (const f of particles) {
    const k = Math.min(1, (now - f.t) / f.life);   // 0 → 1 over the particle's life
    ctx.globalAlpha = 1 - k;
    if (f.ring) {
      ctx.beginPath();
      ctx.arc(f.x, f.y, SPOT_R + k * 46, 0, 7);
      ctx.strokeStyle = f.col;
      ctx.lineWidth = 4 * (1 - k) + 1;
      ctx.stroke();
    } else {
      ctx.fillStyle = f.col;
      ctx.beginPath();
      ctx.arc(f.x + f.vx * k * 40, f.y + f.vy * k * 40, 3 * (1 - k) + 1, 0, 7);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  ctx.lineWidth = 3.5;
}

/** Spots: hollow with their remaining lives written inside, solid when used up. */
function drawSpots(ink, paper) {
  ctx.font = '700 12px Inter,sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  spots.forEach((s, i) => {
    const l = lives(s);
    if (i == hoverSpot || (stroke && i == stroke.s)) {   // halo
      ctx.beginPath();
      ctx.arc(s.x, s.y, SPOT_R + 7, 0, 7);
      ctx.fillStyle = playerColor(turn) + '33';
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(s.x, s.y, SPOT_R, 0, 7);
    ctx.fillStyle = l ? paper : ink;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = ink;
    ctx.stroke();
    ctx.lineWidth = 3.5;
    if (l) {
      ctx.fillStyle = ink;
      ctx.fillText(l, s.x, s.y + 1);
    }
  });
}
