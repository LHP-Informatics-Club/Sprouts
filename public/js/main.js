/* Start-up: runs last, once every other script is loaded. */

initFirebase();
connectSocket();

setTheme(storageGet('sp-theme') || 'dark');
setInterval(clockTick, 200);

spots = [];
lines = [];
undoStack = [];
turn = 0;
gameOver = false;
setMute(muted);
renderAuth();
setLobbyTab('rated');
{
  const savedLevel = +storageGet('sp-bot2');
  if (savedLevel >= 1 && savedLevel <= 5) botLevel = savedLevel;
}
setPhase('lobby');
renderStatus();
draw();
