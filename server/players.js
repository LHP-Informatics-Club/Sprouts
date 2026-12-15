// Players: profiles (name, Elo), unique display names and the leaderboard.
const crypto = require('crypto');
const { PID_RE, START_ELO, LEADERBOARD_SIZE } = require('./config');
const store = require('./store');
const { ratings, users, accountPids, accounts } = store;
const { saveProfile } = require('./firebase');

/** Strip control characters, trim, at most 16 characters. */
const cleanName = (x) => String(x == null ? '' : x).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 16);

/** Does an account, or another player (different pid), already use this name? (case-insensitive) */
function isNameTaken(candidate, excludePid) {
  if (!candidate) return false;
  const low = candidate.toLowerCase();
  const acc = accounts.get(low);
  if (acc && acc.pid !== excludePid) return true;   // usernames are reserved forever
  for (const [pid, rec] of ratings.entries()) {
    if (pid !== excludePid && rec && rec.name && rec.name.toLowerCase() === low) return true;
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

const newProfile = (name) => ({ pub: crypto.randomBytes(4).toString('hex'), name, elo: START_ELO, games: 0, wins: 0 });

/**
 * Find (or create) the profile of the player on this socket, and apply the name in `data.name`
 * unless another player has it. Returns { rec, nameConflict, attemptedName }.
 */
function identify(socket, data) {
  const d = data && typeof data === 'object' ? data : {};
  let u = users[socket.id];
  if (!u) {
    let pid = typeof d.pid === 'string' && PID_RE.test(d.pid) ? d.pid : 'anon_' + socket.id;
    if (accountPids.has(pid)) pid = 'anon_' + socket.id;   // an account's profile can only be used after logging in
    u = users[socket.id] = { pid };
  }
  let rec = ratings.get(u.pid);
  if (!rec) {
    rec = newProfile(generateUniqueDefaultName(u.pid));
    ratings.set(u.pid, rec);
    saveProfile(u.pid, rec);
  }
  if (d.name !== undefined && !u.auth) {   // logged-in players keep their username as display name
    const desired = cleanName(d.name);
    if (desired && desired.toLowerCase() !== rec.name.toLowerCase()) {
      if (isNameTaken(desired, u.pid)) return { rec, nameConflict: true, attemptedName: desired };
      rec.name = desired;
      saveProfile(u.pid, rec);
    } else if (desired) {
      rec.name = desired;   // allow case-only tweaks of their own name
      saveProfile(u.pid, rec);
    }
  }
  return { rec, nameConflict: false };
}

/** Forget a guest profile nobody uses any more (unplayed, or anonymous). */
function cleanupPid(pid) {
  if (!pid || accountPids.has(pid)) return;
  if (Object.values(users).some((x) => x.pid === pid)) return;
  const r = ratings.get(pid);
  if (r && (r.games === 0 || pid.startsWith('anon_'))) ratings.delete(pid);
}

const recOf = (socketId) => (users[socketId] ? ratings.get(users[socketId].pid) : null);
const pidOf = (socketId) => (users[socketId] ? users[socketId].pid : null);
const profileOf = (rec) => ({ pub: rec.pub, name: rec.name, elo: rec.elo, games: rec.games });

/** Top players: registered accounts only (never guests) that have played or are online. */
function getLeaderboard() {
  const online = new Set(Object.values(users).map((u) => u.pid));
  return [...ratings.entries()]
    .filter(([pid, r]) => accountPids.has(pid) && (r.games > 0 || online.has(pid)))
    .map(([pid, r]) => ({ pub: r.pub, name: r.name, elo: r.elo, games: r.games, online: online.has(pid) }))
    .sort((a, b) => b.elo - a.elo || b.games - a.games)
    .slice(0, LEADERBOARD_SIZE);
}
const broadcastLeaderboard = () => store.io.emit('leaderboard_update', getLeaderboard());

module.exports = {
  newProfile, isNameTaken, identify, cleanupPid,
  recOf, pidOf, profileOf,
  getLeaderboard, broadcastLeaderboard,
};
