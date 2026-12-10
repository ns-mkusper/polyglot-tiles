// Pure game logic: board, bag, move geometry, scoring, challenges.
import { mergeTiles, BLANKS } from "./langs.js";

export const SIZE = 15;
export const RACK = 7;
export const BINGO = 50;
const CENTER = 7;

// Premium squares, given for one quadrant and mirrored to the other three.
const PREMIUM = (() => {
  const grid = Array.from({ length: SIZE }, () => Array(SIZE).fill(""));
  const quad = {
    tw: [[0, 0], [0, 7], [7, 0]],
    dw: [[1, 1], [2, 2], [3, 3], [4, 4], [7, 7]],
    tl: [[1, 5], [5, 1], [5, 5]],
    dl: [[0, 3], [2, 6], [3, 0], [3, 7], [6, 2], [6, 6], [7, 3]],
  };
  for (const [kind, cells] of Object.entries(quad)) {
    for (const [r, c] of cells) {
      for (const [rr, cc] of [[r, c], [SIZE - 1 - r, c], [r, SIZE - 1 - c], [SIZE - 1 - r, SIZE - 1 - c]]) {
        grid[rr][cc] = kind;
      }
    }
  }
  return grid;
})();

export const premiumAt = (r, c) => PREMIUM[r][c];

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function newGame({ langs, names, penalty }) {
  const set = mergeTiles(langs);
  const bag = [];
  let id = 0;
  for (const { l, count, points } of set) for (let i = 0; i < count; i++) bag.push({ id: id++, l, v: points });
  for (let i = 0; i < BLANKS; i++) bag.push({ id: id++, l: "", v: 0, blank: true });
  shuffle(bag);
  const g = {
    v: 1,
    langs,
    alphabet: set.map((t) => t.l),
    values: Object.fromEntries(set.map((t) => [t.l, t.points])),
    penalty, // "turn" | "10" | "none"
    board: Array.from({ length: SIZE }, () => Array(SIZE).fill(null)),
    bag,
    players: names.map((name) => ({ name, score: 0, rack: [] })),
    turn: 0,
    scoreless: 0,
    lastMove: null,
    pendingEnd: false,
    over: false,
    log: [],
    history: [], // structured moves, for the end-of-game review
  };
  g.players.forEach((p) => draw(g, p));
  return g;
}

function draw(g, p) {
  const drawn = [];
  while (p.rack.length < RACK && g.bag.length) {
    const t = g.bag.pop();
    p.rack.push(t);
    drawn.push(t.id);
  }
  return drawn;
}

// Off-board squares (row -1, row 15, …) are simply empty.
const tileAt = (g, pending, r, c) => g.board[r]?.[c] || pending.get(`${r},${c}`) || null;

// Validate the shape of a move and compute the words it forms and their scores.
// `placed` is [{r, c, tile}] with tile.l already set for blanks.
// Returns {error} or {words: [{word, score}], score, bingo}.
export function evaluate(g, placed) {
  if (!placed.length) return { error: "Place some tiles first." };
  const pending = new Map(placed.map((p) => [`${p.r},${p.c}`, p.tile]));
  const rows = new Set(placed.map((p) => p.r));
  const cols = new Set(placed.map((p) => p.c));
  if (rows.size > 1 && cols.size > 1) return { error: "Tiles must be in a single row or column." };

  const boardEmpty = g.board.every((row) => row.every((t) => !t));
  if (boardEmpty) {
    if (!pending.has(`${CENTER},${CENTER}`)) return { error: "The first word must cover the centre ★." };
    if (placed.length < 2) return { error: "The first word needs at least two letters." };
  }

  // Main direction: horizontal if all in one row (and either >1 tile or it forms a horizontal word).
  let horiz = rows.size === 1;
  if (placed.length === 1) {
    const { r, c } = placed[0];
    const hasH = tileAt(g, pending, r, c - 1) || tileAt(g, pending, r, c + 1);
    horiz = !!hasH;
  }

  // Contiguity: no gaps between first and last placed tile along the line.
  const line = placed.map((p) => (horiz ? p.c : p.r));
  const fixed = horiz ? placed[0].r : placed[0].c;
  const lo = Math.min(...line), hi = Math.max(...line);
  for (let i = lo; i <= hi; i++) {
    const [r, c] = horiz ? [fixed, i] : [i, fixed];
    if (!tileAt(g, pending, r, c)) return { error: "Tiles must form one continuous word (no gaps)." };
  }

  const words = [];
  const scan = (r, c, dr, dc) => {
    while (tileAt(g, pending, r - dr, c - dc)) { r -= dr; c -= dc; }
    let word = "", sum = 0, mult = 1, len = 0, newTiles = 0;
    while (r >= 0 && c >= 0 && r < SIZE && c < SIZE && tileAt(g, pending, r, c)) {
      const t = tileAt(g, pending, r, c);
      let v = t.v;
      if (pending.has(`${r},${c}`)) {
        newTiles++;
        const pr = PREMIUM[r][c];
        if (pr === "dl") v *= 2;
        if (pr === "tl") v *= 3;
        if (pr === "dw") mult *= 2;
        if (pr === "tw") mult *= 3;
      }
      word += t.l; sum += v; len++;
      r += dr; c += dc;
    }
    return len >= 2 && newTiles ? { word, score: sum * mult } : null;
  };

  const [dr, dc] = horiz ? [0, 1] : [1, 0];
  const main = scan(placed[0].r, placed[0].c, dr, dc);
  if (main) words.push(main);
  for (const p of placed) {
    const cross = scan(p.r, p.c, dc, dr);
    if (cross) words.push(cross);
  }
  if (!words.length) return { error: "A word needs at least two letters." };

  if (!boardEmpty) {
    const touches = placed.some(({ r, c }) =>
      [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => g.board[r + a]?.[c + b]));
    if (!touches) return { error: "Your word must connect to tiles already on the board." };
  }

  const bingo = placed.length === RACK;
  const score = words.reduce((s, w) => s + w.score, 0) + (bingo ? BINGO : 0);
  return { words, score, bingo };
}

const current = (g) => g.players[g.turn];
const hist = (g, e) => (g.history ||= []).push(e);
// Mark a player's most recent play as no longer counting ("challenge" or "undo").
function markWithdrawn(g, player, why) {
  const e = (g.history || []).findLast((h) => h.type === "play" && h.player === player && !h.withdrawn);
  if (e) e.withdrawn = why;
}
const nextTurn = (g) => { g.turn = (g.turn + 1) % g.players.length; };
const rackValue = (p) => p.rack.reduce((s, t) => s + t.v, 0);

export function play(g, placed) {
  const ev = evaluate(g, placed);
  if (ev.error) return ev;
  const p = current(g);
  const ids = new Set(placed.map((x) => x.tile.id));
  p.rack = p.rack.filter((t) => !ids.has(t.id));
  for (const { r, c, tile } of placed) g.board[r][c] = tile;
  p.score += ev.score;
  const drawn = draw(g, p);
  g.lastMove = {
    player: g.turn,
    placed: placed.map(({ r, c, tile }) => ({ r, c, id: tile.id })),
    words: ev.words.map((w) => w.word),
    score: ev.score,
    drawn,
    scorelessBefore: g.scoreless,
  };
  g.scoreless = 0;
  hist(g, { type: "play", player: g.turn, words: ev.words, score: ev.score, bingo: ev.bingo });
  g.log.push(`${p.name} played ${ev.words.map((w) => w.word.toUpperCase()).join(", ")} for ${ev.score}${ev.bingo ? " (bingo!)" : ""}.`);
  if (!p.rack.length && !g.bag.length) {
    g.pendingEnd = true;
    g.log.push(`${p.name} has used all their tiles. The next player may challenge or accept.`);
  }
  nextTurn(g);
  return ev;
}

export function pass(g) {
  g.log.push(`${current(g).name} passed.`);
  hist(g, { type: "pass", player: g.turn });
  g.lastMove = null;
  scorelessTurn(g);
}

export function swap(g, ids) {
  const p = current(g);
  if (g.bag.length < RACK) return { error: `Swapping needs at least ${RACK} tiles left in the bag.` };
  const set = new Set(ids);
  const out = p.rack.filter((t) => set.has(t.id));
  p.rack = p.rack.filter((t) => !set.has(t.id));
  draw(g, p);
  out.forEach((t) => { if (t.blank) t.l = ""; g.bag.push(t); });
  shuffle(g.bag);
  hist(g, { type: "swap", player: g.turn, n: out.length });
  g.log.push(`${p.name} swapped ${out.length} tile${out.length === 1 ? "" : "s"}.`);
  g.lastMove = null;
  scorelessTurn(g);
  return {};
}

function scorelessTurn(g) {
  g.scoreless++;
  if (g.scoreless >= g.players.length * 2) {
    g.log.push("Every player has had two scoreless turns in a row.");
    finish(g, null);
  } else {
    nextTurn(g);
  }
}

// Undo the last move after a successful challenge.
function withdraw(g, m) {
  const p = g.players[m.player];
  const drawn = new Set(m.drawn);
  const back = p.rack.filter((t) => drawn.has(t.id));
  p.rack = p.rack.filter((t) => !drawn.has(t.id));
  back.forEach((t) => g.bag.push(t));
  shuffle(g.bag);
  for (const { r, c } of m.placed) {
    const t = g.board[r][c];
    g.board[r][c] = null;
    if (t.blank) t.l = "";
    p.rack.push(t);
  }
  p.score -= m.score;
  g.scoreless = m.scorelessBefore + 1;
  g.pendingEnd = false;
}

// results: [{word, langs: [...]}] from the dictionary lookup.
export function resolveChallenge(g, results) {
  const challenger = current(g);
  const m = g.lastMove;
  const mover = g.players[m.player];
  const bad = results.filter((r) => !r.langs.length).map((r) => r.word.toUpperCase());
  g.lastMove = null;
  hist(g, { type: "challenge", player: g.turn, against: m.player, upheld: bad.length > 0, bad });
  if (bad.length) {
    withdraw(g, m);
    markWithdrawn(g, m.player, "challenge");
    g.log.push(`${challenger.name} challenged: ${bad.join(", ")} not found. ${mover.name}'s move is withdrawn.`);
    return { upheld: true, bad };
  }
  g.log.push(`${challenger.name} challenged, but every word is valid.`);
  if (g.pendingEnd) {
    finish(g, m.player);
    return { upheld: false };
  }
  if (g.penalty === "10") {
    challenger.score -= 10;
    g.log.push(`${challenger.name} loses 10 points.`);
  } else if (g.penalty === "turn") {
    g.log.push(`${challenger.name} loses their turn.`);
    scorelessTurn(g);
  }
  return { upheld: false };
}

// Take back the last play (both players agreed): tiles return to the rack, the drawn tiles go
// back in the bag, the points come off, and it's the same player's turn again.
export function undoLast(g) {
  const m = g.lastMove;
  if (!m) return { error: "There's no move to undo." };
  withdraw(g, m);
  g.scoreless = m.scorelessBefore;
  g.turn = m.player;
  g.lastMove = null;
  markWithdrawn(g, m.player, "undo");
  hist(g, { type: "undo", player: m.player });
  g.log.push(`${g.players[m.player].name} took back ${m.words.map((w) => w.toUpperCase()).join(", ")}.`);
  return {};
}

export function acceptEnd(g) {
  finish(g, g.lastMove.player);
}

function finish(g, outPlayer) {
  let bonus = 0;
  const adjustments = g.players.map(() => 0);
  g.players.forEach((p, i) => {
    if (i === outPlayer) return;
    const v = rackValue(p);
    p.score -= v;
    adjustments[i] = -v;
    bonus += v;
  });
  if (outPlayer !== null) { g.players[outPlayer].score += bonus; adjustments[outPlayer] = bonus; }
  hist(g, { type: "end", out: outPlayer, adjustments });
  g.over = true;
  g.pendingEnd = false;
  g.lastMove = null;
  const top = Math.max(...g.players.map((p) => p.score));
  const winners = g.players.filter((p) => p.score === top).map((p) => p.name);
  g.log.push(`Game over! ${winners.join(" & ")} ${winners.length > 1 ? "tie" : "wins"} with ${top}.`);
}
