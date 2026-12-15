/*
 * The client's shared state. These are plain globals: every other script reads and writes them.
 */

// ---- Board constants (world units) ----
const VIEW_W = 900;           // logical canvas size at zoom 1
const VIEW_H = 600;
const SPOT_R = 11;            // spot radius
const PIXEL_RATIO = 2;        // the canvas is drawn at 2× for sharpness

// ---- The position ----
let spots;                    // [{x, y, d: line ends attached, hx, hy: home position}]
let lines;                    // [{p: [[x, y]…], a: from spot, b: to spot, c: player who drew it, L: rest length}]
let turn;                     // player to move (0 or 1)
let undoStack;                // JSON snapshots for Undo
let stroke = null;            // stroke being drawn: {s: start spot, path, q: pointer, bad, bot, base}
let hoverSpot = -1;

// ---- Match flow ----
let phase = 'lobby';          // 'lobby' → 'count' (intro banner) → 'play'
let ready = [false, false];   // both players pressed Ready
let started = false;          // the lottery is over: moves can be made and clocks run
let gameOver;
let timedOut = false;         // how the game ended…
let resigned = false;
let forfeited = false;        // …the opponent left
let endShown = false;         // end-of-game effects already played
let resignArmed = false;      // first click on "Đầu hàng" arms it, the second confirms
let eloMsg = '';              // extra text after the result (Elo change…)
let lotteryToken = 0;         // bumping it cancels a running lottery
let countdownTimer = 0;
let lastGameKind = 'local';   // 'local' or 'bot', so Rematch knows what to restart

// ---- Clocks ----
let timeLimit = 0;            // ms per player, 0 = unlimited
let clockMs = [0, 0];         // time left for each player
let lastTick = 0;             // performance.now() of the previous clock tick
let lastSecond = -1;          // last whole second announced (warning beeps)

// ---- Online (server-refereed) games ----
let online = false;
let mySeat = -1;              // 0 or 1 online, -1 otherwise
let serverOffset = 0;         // server clock − local clock (ms)
let rttBest = 1e9;            // best round trip seen while syncing the clock
let clockBase = [0, 0];       // clocks as of turnStartedAt
let turnStartedAt = 0;        // server time the current turn began
let startAtLocal = 0;         // local time the server starts the first clock
let rematchAllowed = false;
let rematchState = 0;         // 0 = nobody asked, 1 = I asked, 2 = the opponent asked

// ---- Bot ----
let botLevel = 3;
let botActive = false;        // player 2 is the bot
let botBusy = false;          // a bot move is scheduled or running
let botThinking = false;      // show "Bot đang suy nghĩ…"
let botRetries = 0;
let dryRun = false;           // moves are only being tried by the bot's search

// ---- Line physics ----
let heat = 0;                 // how strongly lines still move (cools down to 0)
let animating = false;        // an animation frame is scheduled
let relaxFrames = 0;

// ---- View ----
let camera = { x: 0, y: 0, z: 1 };
let panStart = null;          // drag-to-pan start
let pinch = null;             // two-finger zoom: {d: distance, m: midpoint}
const pointers = new Map();   // active pointers (id → view position)

const playerNames = ['Player 1', 'Player 2'];
