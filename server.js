// Sprouts Online server: serves the page (public/) and runs matchmaking, accounts and the
// referee over Socket.IO. The modules live in server/.
const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const { PORT, CORS_ORIGIN } = require('./server/config');
const store = require('./server/store');
const { startFirebase } = require('./server/firebase');
const onConnection = require('./server/sockets');

const PUBLIC_DIR = path.join(__dirname, 'public');

const app = express();
app.disable('x-powered-by');
app.get('/healthz', (req, res) => res.status(200).send('ok'));
app.get(['/', '/index.html'], (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));
app.use(express.static(PUBLIC_DIR));

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: CORS_ORIGIN, methods: ['GET', 'POST'] },
  transports: ['websocket', 'polling'],
  pingInterval: 25000,
  pingTimeout: 30000,
  connectTimeout: 45000,
  maxHttpBufferSize: 5e6,
});
store.io = io;

startFirebase();
io.on('connection', onConnection);

server.listen(PORT, '0.0.0.0', () => console.log(`Server running on port ${PORT}`));
