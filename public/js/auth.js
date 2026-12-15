/* Accounts (username + password, handled by the server). Rated games need one. */

let account = null;           // logged-in username, or null for a guest
let authMode = 'login';       // 'login' | 'register'
let identified = false;       // the server sent my profile for this connection

const getToken = () => storageGet('sp-token') || '';

function setAuthMsg(text, ok) {
  const el = $('authMsg');
  el.textContent = text || '';
  el.classList.toggle('ok', !!ok);
}

function renderAuth() {
  const register = authMode == 'register';
  $('accountBtn').textContent = account ? '🚪 Đăng xuất' : '👤 Đăng nhập';
  $('accountBtn').dataset.tip = account ? 'Đang đăng nhập: ' + account : 'Đăng nhập hoặc tạo tài khoản để giữ Elo';
  $('profileName').readOnly = !!account;   // logged-in players are known by their username
  $('authPass2').hidden = !register;
  $('authSubmit').textContent = register ? 'Tạo tài khoản' : 'Đăng nhập';
  $('tabLogin').classList.toggle('active', !register);
  $('tabRegister').classList.toggle('active', register);
  $('authPass').autocomplete = register ? 'new-password' : 'current-password';
  renderMatchmaking();
}

function openAuth(mode) {
  if (!socket || !socket.connected) { showNameError('⚠️ Chưa kết nối máy chủ'); return; }
  authMode = mode;
  renderAuth();
  setAuthMsg('');
  $('authModal').hidden = false;
  setTimeout(() => $('authUser').focus(), 50);
}

function logout() {
  if (phase != 'lobby' || searching) {
    showNameError('⚠️ Hãy thoát trận / hủy tìm trận trước khi đăng xuất');
    return;
  }
  if (socket) socket.emit('logout');
}

$('accountBtn').onclick = () => (account ? logout() : openAuth('login'));
$('tabLogin').onclick = () => { authMode = 'login'; setAuthMsg(''); renderAuth(); };
$('tabRegister').onclick = () => { authMode = 'register'; setAuthMsg(''); renderAuth(); };

$('authForm').onsubmit = (e) => {
  e.preventDefault();
  const user = $('authUser').value.trim(), pass = $('authPass').value;
  if (!/^[A-Za-z0-9_]{3,16}$/.test(user)) return setAuthMsg('Tên đăng nhập gồm 3–16 ký tự: chữ, số hoặc dấu _');
  if (authMode == 'register') {
    if (pass.length < 6 || pass.length > 72) return setAuthMsg('Mật khẩu phải từ 6 đến 72 ký tự.');
    if (pass !== $('authPass2').value) return setAuthMsg('Hai mật khẩu chưa khớp.');
  }
  if (!socket || !socket.connected) return setAuthMsg('Chưa kết nối máy chủ.');
  $('authSubmit').disabled = true;
  setAuthMsg('Đang xử lý…', true);
  socket.emit(authMode == 'register' ? 'register' : 'login', { username: user, password: pass });
};
