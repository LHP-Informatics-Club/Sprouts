// Persistence in the Firebase Realtime Database, through its REST API.
//   /users/<pid>        public profiles (name, Elo, games)
//   /accounts/<name>    password hashes; needs FIREBASE_AUTH and must be closed to the public
const { FIREBASE_DB_URL, FIREBASE_AUTH } = require('./config');
const { ratings, accounts, accountPids } = require('./store');

// ---- Profiles ----

async function loadProfiles() {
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

/** Save a profile (fire and forget). Anonymous ids are never saved. */
async function saveProfile(pid, rec) {
  if (!FIREBASE_DB_URL || !pid || pid.startsWith('anon_')) return;
  try {
    await fetch(`${FIREBASE_DB_URL}/users/${encodeURIComponent(pid)}.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rec),
    });
  } catch (e) {}
}

// ---- Accounts ----

const accountUrl = (key) => `${FIREBASE_DB_URL}/accounts${key ? '/' + encodeURIComponent(key) : ''}.json?auth=${encodeURIComponent(FIREBASE_AUTH)}`;

let accountsOk = !FIREBASE_AUTH;   // without a secret we run memory-only (accounts vanish on restart)
let accountsReady = Promise.resolve();

async function loadAccounts() {
  if (!FIREBASE_AUTH) { console.warn('[accounts] FIREBASE_AUTH is not set: accounts are kept in memory only and are lost on restart.'); return; }
  try {
    const res = await fetch(accountUrl());
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    for (const [key, rec] of Object.entries(data || {})) {
      if (rec && rec.hash && rec.salt && rec.pid) { accounts.set(key, rec); accountPids.add(rec.pid); }
    }
    accountsOk = true;
    console.log(`Loaded ${accounts.size} accounts.`);
  } catch (e) { console.warn('[accounts] load failed, will retry:', e.message); }
}

/** Create an account record; never overwrites an existing one. True on success. */
async function saveAccount(key, rec) {
  if (!FIREBASE_AUTH) return true;
  try {
    // if-match: null_etag => only create when nothing exists there yet
    const res = await fetch(accountUrl(key), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'if-match': 'null_etag' },
      body: JSON.stringify(rec),
    });
    return res.ok;
  } catch (e) { return false; }
}

/** Start loading profiles and accounts (accounts are retried every 30 s until they load). */
function startFirebase() {
  loadProfiles();
  accountsReady = loadAccounts();
  if (FIREBASE_AUTH) setInterval(() => { if (!accountsOk) loadAccounts(); }, 30000).unref();
}

module.exports = {
  startFirebase,
  saveProfile,
  saveAccount,
  /** Resolves once the first attempt to load the accounts has finished. */
  accountsReady: () => accountsReady,
  /** Are the accounts loaded (or kept in memory only)? */
  accountsLoaded: () => accountsOk,
};
