// In-memory state shared by the server modules.
module.exports = {
  io: null,                   // the Socket.IO server (set at start-up)

  ratings: new Map(),         // pid -> { pub, name, elo, games, wins }
  users: {},                  // socket.id -> { pid, auth?, uname? }
  accounts: new Map(),        // lower-case username -> { u, salt, hash, pid, created } (or { pending: true })
  accountPids: new Set(),     // pids that belong to an account

  waitingPlayers: new Map(),  // "n_tm" mode key -> socket waiting for an opponent
  privateRooms: {},           // 6-char code -> { p1: socket.id, n, tm }
  rooms: {},                  // socket.id -> room (both players point to the same room)
};
