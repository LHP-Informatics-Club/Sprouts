/*
 * Who I am: a random player id kept in this browser, my display name, my Elo,
 * the leaderboard, and the Firebase mirror used to pre-check names.
 */

// ---- Player id (stays in this browser) ----
const pid = (() => {
  let v = storageGet('sp-pid') || '';
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(v)) {
    v = [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join('');
    storageSet('sp-pid', v);
  }
  return v;
})();

const randomGuestName = () => 'Player' + (100 + Math.floor(Math.random() * 900));

let validName = randomGuestName();   // the last name the server accepted
const savedName = storageGet('sp-name');
if (savedName) validName = savedName;

let myPub = '';                      // my public id (to highlight me in lists)
let leaderboardData = [];

$('profileName').value = validName;
playerNames[0] = validName;
$('name0').value = validName;

/** The name typed in the profile box (or the last valid one). */
const typedName = () => ($('profileName').value.trim() || validName).slice(0, 16);

/** Show `name` as my name everywhere (player 1's card only while in the lobby, if lobbyOnly). */
function showOwnName(name, lobbyOnly) {
  validName = name;
  $('profileName').value = validName;
  playerNames[0] = validName;
  if (!lobbyOnly || phase == 'lobby') $('name0').value = validName;
}

let nameErrorTimer = 0;
function showNameError(msg) {
  const el = $('nameError'), input = $('profileName');
  el.textContent = msg;
  input.classList.add('error');
  sound('bad');
  clearTimeout(nameErrorTimer);
  nameErrorTimer = setTimeout(() => {
    el.textContent = '';
    input.classList.remove('error');
  }, 3200);
}

// ---------------------------------------------------------------------------
// Firebase: a live copy of every guest profile, only used to pre-check names
// (the leaderboard comes from the server and lists accounts only).
// ---------------------------------------------------------------------------

const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyDAE6xnVe4Cr6DDpO67ucpuC5jtePC1KWQ',
  databaseURL: 'https://sprouts-36491-default-rtdb.asia-southeast1.firebasedatabase.app/',
  projectId: 'sprouts-36491',
};
let fbDb = null;
let allFbUsers = {};

function initFirebase() {
  try {
    if (window.firebase && FIREBASE_CONFIG.databaseURL) {
      firebase.initializeApp(FIREBASE_CONFIG);
      fbDb = firebase.database();
      $('fbBadge').textContent = '🔥 Firebase Live';
    }
  } catch (e) {}
  if (fbDb) {
    fbDb.ref('users').on('value', (snap) => {
      allFbUsers = snap.val() || {};
    });
  }
}

/** Is this name used by another guest? (Logged-in players keep their username.) */
function isFbNameTaken(candidate) {
  if (account) return false;
  const low = candidate.toLowerCase();
  for (const [key, user] of Object.entries(allFbUsers)) {
    if (key !== pid && user && user.name && user.name.toLowerCase() === low) return true;
  }
  return false;
}

function syncToFirebase(rec) {
  if (account || !fbDb || !rec || !rec.pub) return;
  try {
    fbDb.ref('users/' + pid).update({ pub: rec.pub, name: rec.name, elo: rec.elo, games: rec.games || 0, updatedAt: Date.now() });
  } catch (e) {}
}

/** Refuse a name another guest already uses; true if it was refused. */
function rejectTakenName(candidate) {
  if (!isFbNameTaken(candidate)) return false;
  $('profileName').value = validName;
  showNameError('⚠️ Tên "' + candidate + '" đã có người dùng!');
  return true;
}

// Saving the name typed in the profile box (Enter / leaving the box).
$('profileName').onchange = () => {
  const candidate = typedName();
  if (rejectTakenName(candidate)) return;
  if (socket && socket.connected) {
    socket.emit('set_name', { pid, name: candidate });   // the server answers with 'profile' or 'name_error'
  } else {
    validName = candidate;
    storageSet('sp-name', validName);
    playerNames[0] = validName;
    $('name0').value = validName;
  }
};

// ---------------------------------------------------------------------------
// Leaderboard
// ---------------------------------------------------------------------------

function renderLeaderboard() {
  const body = $('lbBody');
  body.replaceChildren();
  if (!leaderboardData.length) {
    const td = body.insertRow().insertCell();
    td.colSpan = 4;
    td.textContent = 'Chưa có dữ liệu';
    return;
  }
  leaderboardData.forEach((u, i) => {
    const tr = body.insertRow();
    if (u.pub && u.pub === myPub) tr.className = 'me';
    [i + 1, (u.online ? '🟢 ' : '') + u.name, u.elo, u.games || 0].forEach((v, k) => {
      const td = tr.insertCell();
      td.textContent = v;
      if (k == 2) td.style.fontWeight = '700';
    });
  });
}
