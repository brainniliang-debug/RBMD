"use strict";

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d", { alpha: true });

const menu = document.getElementById("menu");
const pauseOverlay = document.getElementById("pause");
const gameOverOverlay = document.getElementById("game-over");
const startButton = document.getElementById("start-button");
const resumeButton = document.getElementById("resume-button");
const restartButton = document.getElementById("restart-button");
const menuBest = document.getElementById("menu-best");
const finalScore = document.getElementById("final-score");
const newBest = document.getElementById("new-best");
const gameStatus = document.getElementById("game-status");

// Web Audio API — Korobeiniki (Tetris Type A, 160 BPM)
const audio = (() => {
  const S8 = 60 / 160 / 2; // one eighth-note in seconds
  const SONG = [
    // Section A
    [659.25,3],[493.88,1],[523.25,2],[587.33,3],[523.25,1],[493.88,2],[440,2],
    [440,1],[523.25,1],[659.25,2],[587.33,1],[523.25,1],
    [493.88,3],[523.25,1],[587.33,2],[659.25,2],[523.25,2],[440,2],[440,4],
    // Section B
    [587.33,3],[698.46,1],[880,2],[783.99,1],[698.46,1],
    [659.25,3],[523.25,1],[659.25,2],[587.33,1],[523.25,1],
    [493.88,3],[523.25,1],[587.33,2],[659.25,2],[523.25,2],[440,2],[440,4],
  ];
  const LOOP_DUR = SONG.reduce((s, [, d]) => s + d * S8, 0);

  let actx = null, master = null, active = false, muted = false;
  let loopAnchor = 0, rescheduleId = null;

  function ensureCtx() {
    if (!actx) {
      actx = new (window.AudioContext || window.webkitAudioContext)();
      master = actx.createGain();
      master.gain.value = 0.08;
      master.connect(actx.destination);
    }
  }

  function schedule(startAt) {
    clearTimeout(rescheduleId);
    loopAnchor = startAt;
    let t = startAt;
    for (const [freq, beats] of SONG) {
      const dur = beats * S8;
      const osc = actx.createOscillator();
      const g = actx.createGain();
      osc.type = "square";
      osc.frequency.value = freq;
      osc.connect(g);
      g.connect(master);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.5, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur * 0.88);
      osc.start(t);
      osc.stop(t + dur);
      t += dur;
    }
    rescheduleId = setTimeout(
      () => { if (active) schedule(loopAnchor + LOOP_DUR); },
      (LOOP_DUR - 0.25) * 1000,
    );
  }

  return {
    start() {
      if (active) return;
      ensureCtx();
      if (actx.state === "suspended") actx.resume();
      active = true;
      master.gain.value = muted ? 0 : 0.08;
      schedule(actx.currentTime + 0.1);
    },
    stop() {
      active = false;
      clearTimeout(rescheduleId);
      if (master && actx) {
        master.gain.cancelScheduledValues(actx.currentTime);
        master.gain.linearRampToValueAtTime(0, actx.currentTime + 0.08);
      }
    },
    pause() {
      if (!active) return;
      clearTimeout(rescheduleId);
      actx && actx.suspend();
    },
    resume() {
      if (!active) return;
      actx && actx.resume().then(() => {
        const remaining = LOOP_DUR - (actx.currentTime - loopAnchor);
        rescheduleId = setTimeout(
          () => { if (active) schedule(loopAnchor + LOOP_DUR); },
          Math.max(0, (remaining - 0.25) * 1000),
        );
      });
    },
    toggleMute() {
      muted = !muted;
      if (master && actx) {
        master.gain.cancelScheduledValues(actx.currentTime);
        master.gain.linearRampToValueAtTime(muted ? 0 : 0.08, actx.currentTime + 0.05);
      }
      return muted;
    },
    isMuted() { return muted; },
  };
})();

const MUTE_BTN = { x: 548, y: 10, w: 44, h: 30 };

const COLS = 10;
const ROWS = 20;
const CELL = 24;
const BOARD_X = 150;
const BOARD_Y = 60;
const BOARD_W = COLS * CELL;
const BOARD_H = ROWS * CELL;
const STORAGE_KEY = "mrbd-tetris-best";

const COLORS = {
  I: "#61e8ff",
  J: "#5888ff",
  L: "#ffad42",
  O: "#ffe66d",
  S: "#7cff89",
  T: "#c77dff",
  Z: "#ff668c",
};

const SHAPES = {
  I: [
    [0, 0, 0, 0],
    [1, 1, 1, 1],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ],
  J: [
    [1, 0, 0],
    [1, 1, 1],
    [0, 0, 0],
  ],
  L: [
    [0, 0, 1],
    [1, 1, 1],
    [0, 0, 0],
  ],
  O: [
    [1, 1],
    [1, 1],
  ],
  S: [
    [0, 1, 1],
    [1, 1, 0],
    [0, 0, 0],
  ],
  T: [
    [0, 1, 0],
    [1, 1, 1],
    [0, 0, 0],
  ],
  Z: [
    [1, 1, 0],
    [0, 1, 1],
    [0, 0, 0],
  ],
};

const state = {
  screen: "menu",
  board: createBoard(),
  piece: null,
  nextType: null,
  bag: [],
  score: 0,
  lines: 0,
  level: 1,
  best: loadBest(),
  rafId: null,
  lastTime: 0,
  gravityElapsed: 0,
};

function createBoard() {
  return Array.from({ length: ROWS }, () => Array(COLS).fill(null));
}

function loadBest() {
  try {
    const value = Number.parseInt(localStorage.getItem(STORAGE_KEY) || "0", 10);
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

function saveBest() {
  try {
    localStorage.setItem(STORAGE_KEY, String(state.best));
  } catch {
    // Storage can be unavailable; the current game remains playable.
  }
}

function refillBag() {
  const types = Object.keys(SHAPES);
  for (let i = types.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [types[i], types[j]] = [types[j], types[i]];
  }
  state.bag.push(...types);
}

function takeType() {
  if (state.bag.length === 0) refillBag();
  return state.bag.shift();
}

function cloneMatrix(matrix) {
  return matrix.map((row) => [...row]);
}

function makePiece(type) {
  const matrix = cloneMatrix(SHAPES[type]);
  return {
    type,
    matrix,
    x: Math.floor((COLS - matrix[0].length) / 2),
    y: 0,
  };
}

function spawnPiece() {
  const type = state.nextType || takeType();
  state.nextType = takeType();
  state.piece = makePiece(type);
  if (collides(state.piece)) finishGame();
}

function collides(piece, dx = 0, dy = 0, matrix = piece.matrix) {
  for (let y = 0; y < matrix.length; y += 1) {
    for (let x = 0; x < matrix[y].length; x += 1) {
      if (!matrix[y][x]) continue;
      const boardX = piece.x + x + dx;
      const boardY = piece.y + y + dy;
      if (boardX < 0 || boardX >= COLS || boardY >= ROWS) return true;
      if (boardY >= 0 && state.board[boardY][boardX]) return true;
    }
  }
  return false;
}

function movePiece(dx, dy) {
  if (!state.piece || collides(state.piece, dx, dy)) return false;
  state.piece.x += dx;
  state.piece.y += dy;
  return true;
}

function rotateMatrix(matrix) {
  return matrix[0].map((_, column) => matrix.map((row) => row[column]).reverse());
}

function rotatePiece() {
  if (!state.piece || state.piece.type === "O") return;
  const rotated = rotateMatrix(state.piece.matrix);
  for (const offset of [0, -1, 1, -2, 2]) {
    if (!collides(state.piece, offset, 0, rotated)) {
      state.piece.x += offset;
      state.piece.matrix = rotated;
      return;
    }
  }
}

function mergePiece() {
  const { piece } = state;
  for (let y = 0; y < piece.matrix.length; y += 1) {
    for (let x = 0; x < piece.matrix[y].length; x += 1) {
      if (!piece.matrix[y][x]) continue;
      const boardY = piece.y + y;
      if (boardY >= 0) state.board[boardY][piece.x + x] = piece.type;
    }
  }
}

function clearLines() {
  let cleared = 0;
  for (let y = ROWS - 1; y >= 0; y -= 1) {
    if (state.board[y].every(Boolean)) {
      state.board.splice(y, 1);
      state.board.unshift(Array(COLS).fill(null));
      cleared += 1;
      y += 1;
    }
  }
  if (cleared > 0) {
    state.score += [0, 100, 300, 500, 800][cleared] * state.level;
    state.lines += cleared;
    state.level = Math.floor(state.lines / 10) + 1;
  }
}

function lockPiece() {
  mergePiece();
  clearLines();
  spawnPiece();
}

function softDrop(fromPlayer = false) {
  if (movePiece(0, 1)) {
    if (fromPlayer) state.score += 1;
  } else {
    lockPiece();
  }
  state.gravityElapsed = 0;
}

function hardDrop() {
  let distance = 0;
  while (movePiece(0, 1)) distance += 1;
  state.score += distance * 2;
  lockPiece();
  state.gravityElapsed = 0;
}

function gravityInterval() {
  return Math.max(100, 800 - (state.level - 1) * 60);
}

function startGame() {
  stopLoop();
  audio.stop();
  state.screen = "playing";
  state.board = createBoard();
  state.piece = null;
  state.nextType = null;
  state.bag = [];
  state.score = 0;
  state.lines = 0;
  state.level = 1;
  state.gravityElapsed = 0;
  hideOverlays();
  spawnPiece();
  canvas.focus();
  render();
  startLoop();
  audio.start();
}

function pauseGame() {
  if (state.screen !== "playing") return;
  state.screen = "paused";
  stopLoop();
  audio.pause();
  pauseOverlay.classList.remove("hidden");
  resumeButton.focus();
  render();
}

function resumeGame() {
  if (state.screen !== "paused") return;
  state.screen = "playing";
  pauseOverlay.classList.add("hidden");
  state.gravityElapsed = 0;
  audio.resume();
  render();
  startLoop();
}

function finishGame() {
  state.screen = "over";
  stopLoop();
  audio.stop();
  const previousBest = state.best;
  if (state.score > state.best) {
    state.best = state.score;
    saveBest();
  }
  finalScore.textContent = String(state.score);
  newBest.classList.toggle("hidden", state.best === previousBest);
  gameOverOverlay.classList.remove("hidden");
  restartButton.focus();
  render();
}

function hideOverlays() {
  menu.classList.add("hidden");
  pauseOverlay.classList.add("hidden");
  gameOverOverlay.classList.add("hidden");
}

function startLoop() {
  if (state.rafId !== null || state.screen !== "playing") return;
  state.lastTime = performance.now();
  state.rafId = requestAnimationFrame(frame);
}

function stopLoop() {
  if (state.rafId !== null) cancelAnimationFrame(state.rafId);
  state.rafId = null;
}

function frame(now) {
  state.rafId = null;
  if (state.screen !== "playing") return;
  const delta = Math.min(now - state.lastTime, 100);
  state.lastTime = now;
  state.gravityElapsed += delta;
  if (state.gravityElapsed >= gravityInterval()) softDrop(false);
  render();
  state.rafId = requestAnimationFrame(frame);
}

function drawBlock(px, py, color, alpha = 1) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.fillRect(px + 1, py + 1, CELL - 2, CELL - 2);
  ctx.fillStyle = "rgba(255,255,255,0.28)";
  ctx.fillRect(px + 3, py + 3, CELL - 6, 3);
  ctx.globalAlpha = 1;
}

function drawBoard() {
  ctx.fillStyle = "#081017";
  ctx.fillRect(BOARD_X - 4, BOARD_Y - 4, BOARD_W + 8, BOARD_H + 8);
  ctx.strokeStyle = "#4e6574";
  ctx.lineWidth = 2;
  ctx.strokeRect(BOARD_X - 4, BOARD_Y - 4, BOARD_W + 8, BOARD_H + 8);

  ctx.strokeStyle = "rgba(150, 200, 220, 0.08)";
  ctx.lineWidth = 1;
  for (let x = 1; x < COLS; x += 1) {
    ctx.beginPath();
    ctx.moveTo(BOARD_X + x * CELL, BOARD_Y);
    ctx.lineTo(BOARD_X + x * CELL, BOARD_Y + BOARD_H);
    ctx.stroke();
  }
  for (let y = 1; y < ROWS; y += 1) {
    ctx.beginPath();
    ctx.moveTo(BOARD_X, BOARD_Y + y * CELL);
    ctx.lineTo(BOARD_X + BOARD_W, BOARD_Y + y * CELL);
    ctx.stroke();
  }

  for (let y = 0; y < ROWS; y += 1) {
    for (let x = 0; x < COLS; x += 1) {
      const type = state.board[y][x];
      if (type) drawBlock(BOARD_X + x * CELL, BOARD_Y + y * CELL, COLORS[type]);
    }
  }
}

function ghostY() {
  let dy = 0;
  while (!collides(state.piece, 0, dy + 1)) dy += 1;
  return state.piece.y + dy;
}

function drawPiece(piece, yOverride = piece.y, alpha = 1) {
  for (let y = 0; y < piece.matrix.length; y += 1) {
    for (let x = 0; x < piece.matrix[y].length; x += 1) {
      if (!piece.matrix[y][x]) continue;
      const py = yOverride + y;
      if (py < 0) continue;
      drawBlock(BOARD_X + (piece.x + x) * CELL, BOARD_Y + py * CELL, COLORS[piece.type], alpha);
    }
  }
}

function drawText(label, value, x, y, align = "left") {
  ctx.textAlign = align;
  ctx.fillStyle = "#8fa6b5";
  ctx.font = "700 16px system-ui";
  ctx.fillText(label, x, y);
  ctx.fillStyle = "#ffffff";
  ctx.font = "800 24px system-ui";
  ctx.fillText(String(value), x, y + 30);
}

function drawNext() {
  const preview = makePiece(state.nextType);
  const matrix = preview.matrix;
  ctx.textAlign = "center";
  ctx.fillStyle = "#8fa6b5";
  ctx.font = "700 16px system-ui";
  ctx.fillText("NEXT", 485, 86);
  const startX = 485 - (matrix[0].length * CELL) / 2;
  const startY = 112;
  for (let y = 0; y < matrix.length; y += 1) {
    for (let x = 0; x < matrix[y].length; x += 1) {
      if (matrix[y][x]) drawBlock(startX + x * CELL, startY + y * CELL, COLORS[preview.type]);
    }
  }
}

function drawMuteButton() {
  const { x, y, w, h } = MUTE_BTN;
  const muted = audio.isMuted();
  ctx.fillStyle = muted ? "rgba(40,50,55,0.85)" : "rgba(20,60,80,0.85)";
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 6);
  ctx.fill();
  ctx.textAlign = "center";
  ctx.font = "700 15px system-ui";
  ctx.fillStyle = muted ? "#4e6574" : "#61e8ff";
  ctx.fillText(muted ? "✕ ♪" : "♪", x + w / 2, y + h * 0.72);
}

function render() {
  gameStatus.value = state.screen === "menu"
    ? `Menu. Best score ${state.best}.`
    : `${state.screen}. Score ${state.score}. Lines ${state.lines}. Level ${state.level}.`;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (state.screen === "menu") return;

  drawBoard();
  if (state.piece) {
    drawPiece(state.piece, ghostY(), 0.18);
    drawPiece(state.piece);
  }
  drawText("SCORE", state.score, 24, 100);
  drawText("LINES", state.lines, 24, 188);
  drawText("LEVEL", state.level, 24, 276);
  drawText("BEST", state.best, 24, 364);
  drawNext();

  ctx.textAlign = "right";
  ctx.fillStyle = "#637985";
  ctx.font = "700 16px system-ui";
  ctx.fillText("↑ ROTATE  ·  PINCH DROP", 576, 574);
  drawMuteButton();
}

function onKeyDown(event) {
  const { key } = event;
  if (key === "m" || key === "M") { audio.toggleMute(); render(); return; }
  const deviceKeys = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter"];

  if (state.screen === "menu" && key === "Enter") {
    event.preventDefault();
    startGame();
    return;
  }
  if (state.screen === "over" && key === "Enter") {
    event.preventDefault();
    startGame();
    return;
  }
  if (state.screen === "paused" && key === "Enter") {
    event.preventDefault();
    resumeGame();
    return;
  }
  if (state.screen !== "playing") return;

  if (key === "ArrowLeft") movePiece(-1, 0);
  else if (key === "ArrowRight") movePiece(1, 0);
  else if (key === "ArrowDown") softDrop(true);
  else if (key === "ArrowUp" && !event.repeat) rotatePiece();
  else if (key === "Enter" && !event.repeat) hardDrop();
  else if (key === "Escape") {
    // Desktop-only debugging convenience; MRBD middle pinch opens the system menu.
    pauseGame();
  } else return;

  if (deviceKeys.includes(key) || key === "Escape") event.preventDefault();
  render();
}

startButton.addEventListener("click", startGame);
resumeButton.addEventListener("click", resumeGame);
restartButton.addEventListener("click", startGame);
document.addEventListener("keydown", onKeyDown);
canvas.addEventListener("click", (e) => {
  const r = canvas.getBoundingClientRect();
  const cx = (e.clientX - r.left) * (canvas.width / r.width);
  const cy = (e.clientY - r.top) * (canvas.height / r.height);
  const { x, y, w, h } = MUTE_BTN;
  if (cx >= x && cx <= x + w && cy >= y && cy <= y + h) {
    audio.toggleMute();
    render();
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) pauseGame();
});
window.addEventListener("blur", pauseGame);

menuBest.textContent = String(state.best);
startButton.focus();
render();
