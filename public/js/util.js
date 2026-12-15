/* Small helpers used everywhere. */

/** Shorthand for document.getElementById. */
const $ = (id) => document.getElementById(id);

/* localStorage can throw (private mode, storage disabled…): these never do. */
function storageGet(key) {
  try { return localStorage.getItem(key); } catch (e) { return null; }
}
function storageSet(key, value) {
  try { localStorage.setItem(key, value); } catch (e) {}
}
function storageRemove(key) {
  try { localStorage.removeItem(key); } catch (e) {}
}

/** Round v and clamp it to [min, max]; `fallback` when v is not a number. */
function clampInt(v, min, max, fallback) {
  v = Math.round(+v);
  return isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

/** Milliseconds → "m:ss" (rounded up to the second). */
function formatClock(ms) {
  const s = Math.ceil(ms / 1000);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

/** Current value of a CSS custom property (follows the theme). */
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** Colour of player 0 or 1. */
const playerColor = (player) => cssVar(player ? '--p2' : '--p1');
