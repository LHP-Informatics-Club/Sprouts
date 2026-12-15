// Server settings (most can be overridden with environment variables).
const crypto = require('crypto');

const FIREBASE_DB_URL = (process.env.FIREBASE_DB_URL || 'https://sprouts-36491-default-rtdb.asia-southeast1.firebasedatabase.app').replace(/\/$/, '');

// Accounts: password hashes live in Firebase under /accounts, which must be closed to the public.
// FIREBASE_AUTH = Firebase "database secret" (server only). SESSION_SECRET signs login tokens (optional).
const FIREBASE_AUTH = process.env.FIREBASE_AUTH || '';
const SESSION_SECRET = process.env.SESSION_SECRET ||
  (FIREBASE_AUTH ? crypto.createHash('sha256').update('sprouts-session|' + FIREBASE_AUTH).digest('hex') : crypto.randomBytes(32).toString('hex'));

module.exports = {
  PORT: process.env.PORT || 3000,
  CORS_ORIGIN: process.env.CORS_ORIGIN || '*',
  FIREBASE_DB_URL,
  FIREBASE_AUTH,
  SESSION_SECRET,

  START_ELO: 500,
  K_FACTOR: 32,
  LEADERBOARD_SIZE: 10,

  PID_RE: /^[A-Za-z0-9_-]{8,64}$/,       // player id kept in the browser
  USER_RE: /^[A-Za-z0-9_]{3,16}$/,       // account usernames
  TOKEN_MS: 30 * 24 * 3600 * 1000,       // login tokens last 30 days

  START_DELAY_MS: 3800,                  // intro (countdown + lottery) before the first clock starts
  SEARCH_MAX_MS: 120000,                 // safety net: nobody waits in the queue forever
  RATED_N: [3, 5, 7],                    // rated games: number of spots…
  RATED_TM: [1, 3, 5],                   // …and minutes per player
};
