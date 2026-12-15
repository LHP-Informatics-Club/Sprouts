// Passwords, login tokens and brute-force limits.
const crypto = require('crypto');
const { SESSION_SECRET, TOKEN_MS } = require('./config');

// ---- Password hashing (scrypt, per-user salt) ----

const scrypt = (pw, salt) => new Promise((resolve, reject) =>
  crypto.scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? reject(e) : resolve(k))));

async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const k = await scrypt(pw, salt);
  return { salt: salt.toString('hex'), hash: k.toString('hex') };
}

async function checkPassword(pw, rec) {
  const k = await scrypt(pw, Buffer.from(rec.salt, 'hex')), h = Buffer.from(rec.hash, 'hex');
  return h.length === k.length && crypto.timingSafeEqual(h, k);
}

/** Checked against when the account does not exist, so both cases take the same time. */
const DUMMY_ACCOUNT = { salt: '00'.repeat(16), hash: '00'.repeat(64) };

// ---- Stateless login tokens (HMAC-signed) ----

const sign = (body) => crypto.createHmac('sha256', SESSION_SECRET).update(body).digest();

function signToken(u, pid) {
  const body = Buffer.from(JSON.stringify({ u, pid, exp: Date.now() + TOKEN_MS })).toString('base64url');
  return body + '.' + sign(body).toString('base64url');
}

/** The token's payload { u, pid, exp }, or null if it is forged or expired. */
function readToken(t) {
  if (typeof t !== 'string' || t.length > 600) return null;
  const [body, mac] = t.split('.');
  if (!body || !mac) return null;
  const good = sign(body), given = Buffer.from(mac, 'base64url');
  if (given.length !== good.length || !crypto.timingSafeEqual(given, good)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p && p.exp > Date.now() ? p : null;
  } catch (e) { return null; }
}

// ---- Brute-force limits ----

const fails = new Map();     // key -> { n: misses, until: locked until }
const regLog = new Map();    // ip -> registration times in the last hour

const throttled = (key) => { const f = fails.get(key); return !!f && f.until > Date.now(); };

/** Count a miss; after `limit` misses the key is locked for 10 minutes. */
function noteFail(key, limit) {
  const f = fails.get(key) || { n: 0, until: 0 };
  if (++f.n >= limit) { f.until = Date.now() + 10 * 60 * 1000; f.n = 0; }
  fails.set(key, f);
}

/** At most 5 new accounts per address per hour. */
function allowRegistration(ip) {
  const now = Date.now(), list = (regLog.get(ip) || []).filter((t) => now - t < 3600e3);
  if (list.length >= 5) { regLog.set(ip, list); return false; }
  list.push(now);
  regLog.set(ip, list);
  return true;
}

setInterval(() => {   // forget old entries
  const now = Date.now();
  for (const [k, f] of fails) if (f.until < now && f.n === 0) fails.delete(k);
  for (const [k, l] of regLog) if (!l.some((t) => now - t < 3600e3)) regLog.delete(k);
}, 600000).unref();

const ipOf = (socket) => String(socket.handshake.headers['x-forwarded-for'] || socket.handshake.address || '').split(',')[0].trim();

module.exports = {
  hashPassword, checkPassword, DUMMY_ACCOUNT,
  signToken, readToken,
  throttled, noteFail, allowRegistration, ipOf,
};
