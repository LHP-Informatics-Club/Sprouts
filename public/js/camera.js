/*
 * Camera: pan and zoom.
 * "View" coordinates are canvas units (0..VIEW_W × 0..VIEW_H);
 * "world" coordinates are where spots and lines live. camera = centre (x, y) + zoom z.
 */

/** Pointer event → view coordinates. */
function eventToView(e) {
  const r = canvas.getBoundingClientRect();
  return [(e.clientX - r.left) * VIEW_W / r.width, (e.clientY - r.top) * VIEW_H / r.height];
}

/** View coordinates → world coordinates. */
const viewToWorld = (q) => [(q[0] - VIEW_W / 2) / camera.z + camera.x, (q[1] - VIEW_H / 2) / camera.z + camera.y];

/** Zoom to `z`, keeping the world point under view point `q` in place. */
function zoomAt(q, z) {
  const w = viewToWorld(q);
  camera.z = Math.min(4, Math.max(.15, z));
  camera.x = w[0] - (q[0] - VIEW_W / 2) / camera.z;
  camera.y = w[1] - (q[1] - VIEW_H / 2) / camera.z;
}

/** Bounding box of everything drawn: [x0, y0, x1, y1]. */
function boardBounds() {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  const add = (x, y) => {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  };
  spots.forEach((s) => add(s.x, s.y));
  lines.forEach((l) => l.p.forEach((q) => add(q[0], q[1])));
  return [x0, y0, x1, y1];
}

/** Centre and zoom so the whole drawing is visible. */
function fitView() {
  const [x0, y0, x1, y1] = boardBounds();
  camera = {
    x: (x0 + x1) / 2,
    y: (y0 + y1) / 2,
    z: Math.max(.15, Math.min(1.5, .85 * Math.min(VIEW_W / (x1 - x0 + 90), VIEW_H / (y1 - y0 + 90)))),
  };
  draw();
}
