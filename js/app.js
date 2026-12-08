import { LANGS, mergeTiles, BLANKS } from "./langs.js";
import { SIZE, RACK, premiumAt, newGame, evaluate, play, pass, swap, resolveChallenge, acceptEnd } from "./game.js";
import { lookup } from "./dict.js";

const STORE = "polyglot-tiles-game";
const app = document.getElementById("app");
const nav = document.getElementById("topnav");
const modalRoot = document.getElementById("modal-root");

let g = null;
let ui = freshUi();

function freshUi() {
  return { selected: null, placed: [], swapMode: false, swapSel: new Set(), hidden: false, busy: false };
}

// ---------- tiny DOM helper ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}

function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("show"), 2600);
}

function modal(content, onClose) {
  const close = () => { modalRoot.replaceChildren(); onClose?.(); };
  modalRoot.replaceChildren(h("div", { class: "overlay", onclick: (e) => e.target === e.currentTarget && close() },
    h("div", { class: "modal" }, content)));
  return close;
}

const tileEl = (t, { class: cls = "", ...extra } = {}) =>
  h("div", { ...extra, class: `tile${t.blank ? " blank" : ""} ${cls}` },
    h("span", { class: "letter" }, (t.l || "").toUpperCase()),
    !t.blank && h("span", { class: "pts" }, t.v));

// ---------- persistence & share links ----------
function save() {
  if (g) localStorage.setItem(STORE, JSON.stringify(g));
}

async function encode(obj) {
  const stream = new Blob([JSON.stringify(obj)]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function decode(str) {
  const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return JSON.parse(await new Response(stream).text());
}

const gameUrl = async () => `${location.origin}${location.pathname}#g=${await encode(g)}`;

async function shareLink() {
  const url = await gameUrl();
  try {
    await navigator.clipboard.writeText(url);
    toast(g.over ? "Game link copied." : `Game link copied: send it to ${me().name}.`);
  } catch {
    modal([h("h3", {}, "Game link"), h("textarea", { class: "linkbox", readonly: true, rows: 5 }, url)]);
  }
}

// Use the phone/OS share sheet when there is one, else copy to the clipboard.
async function sendLink() {
  if (!navigator.share) return shareLink();
  try {
    await navigator.share({ title: "Polyglot Tiles", text: g.over ? "Final board of our Polyglot Tiles game" : `Your turn in Polyglot Tiles, ${me().name}!`, url: await gameUrl() });
  } catch (e) {
    if (e.name !== "AbortError") shareLink();
  }
}

// Which cover screen to show: "handoff" (pass the device), "send" (send a link), or none.
const coverAfterMove = () => (g.over ? false : g.remote ? "send" : g.hide ? "handoff" : false);

// ---------- setup screen ----------
const MODE_HELP = {
  local: "Between turns the screen hides the racks until the next player taps to reveal theirs.",
  open: "Everyone can see every rack. Good for learning or playing solo.",
  remote: "Put yourself as Player 1. After each move you send a link to the next player (by text, chat, email…). They open it, play, and send one back. The link holds the whole game, racks included, so it's on the honour system.",
};

function renderSetup() {
  nav.replaceChildren();
  const saved = localStorage.getItem(STORE);
  const state = { langs: new Set(["en", "es"]), players: 2, names: ["Player 1", "Player 2", "Player 3", "Player 4"], penalty: "turn", mode: "local" };

  const preview = h("div", { class: "bag-preview" });
  const langBox = h("div", { class: "langs" });
  const namesBox = h("div", { class: "names" });

  const drawLangs = () => {
    langBox.replaceChildren(...Object.entries(LANGS).map(([code, L]) =>
      h("button", {
        class: `chip${state.langs.has(code) ? " on" : ""}`,
        onclick: () => {
          if (state.langs.has(code) && state.langs.size > 1) state.langs.delete(code);
          else state.langs.add(code);
          drawLangs();
        },
      }, `${L.flag} ${L.name}`)));
    const set = mergeTiles([...state.langs]);
    preview.replaceChildren(
      h("div", { class: "muted" }, `Tile bag: ${set.reduce((s, t) => s + t.count, 0)} letters + ${BLANKS} blanks`),
      h("div", { class: "bag-tiles" }, set.map((t) =>
        h("div", { class: "bag-item" }, tileEl({ l: t.l, v: t.points }, { class: "small" }), h("span", {}, `×${t.count}`)))));
  };

  const drawNames = () => {
    namesBox.replaceChildren(...Array.from({ length: state.players }, (_, i) =>
      h("input", { value: state.names[i], maxlength: 16, oninput: (e) => (state.names[i] = e.target.value) })));
  };

  const modeHelp = h("p", { class: "muted" }, MODE_HELP.local);
  const presets = [["en", "es"], ["en", "pl"], ["en", "de"], ["en", "fr"], ["es", "pl"]];

  app.replaceChildren(h("section", { class: "setup card" },
    h("h2", {}, "New game"),
    saved && h("button", { class: "btn primary wide", onclick: () => { g = JSON.parse(saved); ui = freshUi(); ui.hidden = coverAfterMove(); render(); } }, "Resume saved game"),
    h("h3", {}, "Languages"),
    h("p", { class: "muted" }, "A word is valid if it exists in any of the chosen languages."),
    h("div", { class: "presets" }, presets.map((p) =>
      h("button", { class: "btn small", onclick: () => { state.langs = new Set(p); drawLangs(); } }, p.map((c) => LANGS[c].flag).join(" + ")))),
    langBox,
    preview,
    h("h3", {}, "Players"),
    h("select", { onchange: (e) => { state.players = +e.target.value; drawNames(); } },
      [2, 3, 4].map((n) => h("option", { value: n }, `${n} players`))),
    namesBox,
    h("h3", {}, "Challenges"),
    h("p", { class: "muted" }, "The game never tells you whether a word is valid. Play anything you like; the next player can challenge your move. If any word is not in the dictionary, the move is withdrawn and scores nothing."),
    h("label", {}, "If a challenge fails, the challenger ",
      h("select", { onchange: (e) => (state.penalty = e.target.value) },
        h("option", { value: "turn" }, "loses their turn"),
        h("option", { value: "10" }, "loses 10 points"),
        h("option", { value: "none" }, "loses nothing"))),
    h("h3", {}, "Where are you playing?"),
    h("select", { onchange: (e) => { state.mode = e.target.value; modeHelp.textContent = MODE_HELP[state.mode]; } },
      h("option", { value: "local" }, "One device, passed around (racks hidden)"),
      h("option", { value: "open" }, "One device, racks always visible"),
      h("option", { value: "remote" }, "Separate devices: send a link after each turn")),
    modeHelp,
    h("button", {
      class: "btn primary wide",
      onclick: () => {
        if (saved && !confirm("Start a new game? The saved game will be replaced.")) return;
        const names = state.names.slice(0, state.players).map((n, i) => n.trim() || `Player ${i + 1}`);
        g = newGame({ langs: [...state.langs], names, penalty: state.penalty });
        g.id = Math.random().toString(36).slice(2, 10);
        g.hide = state.mode !== "open";
        g.remote = state.mode === "remote";
        ui = freshUi();
        ui.hidden = state.mode === "local" ? "handoff" : false;
        save();
        render();
      },
    }, "Start game"),
  ));
  drawLangs();
  drawNames();
}

// ---------- game screen ----------
const me = () => g.players[g.turn];
const placedAt = (r, c) => ui.placed.find((p) => p.r === r && p.c === c);
const rackShown = () => me().rack.filter((t) => !ui.placed.some((p) => p.tile.id === t.id));

function render() {
  if (!g) return renderSetup();
  modalRoot.replaceChildren();
  nav.replaceChildren(
    h("button", { class: "btn small ghost", onclick: shareLink, title: "Copy a link containing the whole game, to continue on another device" }, "🔗 Share link"),
    h("button", { class: "btn small ghost", onclick: () => { g = null; renderSetup(); } }, "New game"));

  if (ui.hidden === "send" && !g.over) {
    app.replaceChildren(h("section", { class: "handoff card" },
      h("h2", {}, `Now send the game to ${me().name}`),
      g.log.length > 0 && h("p", { class: "muted" }, g.log[g.log.length - 1]),
      h("p", {}, `It's ${me().name}'s turn. Send them this game's link; when they've played they'll send you a new one. Open it and the game continues here.`),
      h("div", { class: "row" },
        h("button", { class: "btn primary", onclick: sendLink }, navigator.share ? "📤 Send link" : "🔗 Copy link"),
        navigator.share && h("button", { class: "btn", onclick: shareLink }, "Copy link")),
      h("p", { class: "muted" }, "Only open the newest link: an older one would rewind the game."),
      h("button", { class: "btn small ghost", onclick: () => { ui.hidden = "handoff"; render(); } }, `${me().name} is here with me`)));
    return;
  }

  if (ui.hidden && !g.over) {
    app.replaceChildren(h("section", { class: "handoff card" },
      h("h2", {}, `${me().name}'s turn`),
      g.log.length > 0 && h("p", { class: "muted" }, g.log[g.log.length - 1]),
      h("p", {}, g.remote ? `This turn belongs to ${me().name}. Only they should reveal the rack.` : `Pass the device to ${me().name}.`),
      h("button", { class: "btn primary", onclick: () => { ui.hidden = false; render(); } }, `I'm ${me().name}: show my tiles`)));
    return;
  }

  const ev = ui.placed.length ? evaluate(g, ui.placed) : null;
  const canChallenge = g.lastMove && g.lastMove.player !== g.turn && !g.over;

  app.replaceChildren(h("div", { class: "game" },
    h("div", { class: "board-wrap" }, renderBoard()),
    h("aside", { class: "side" },
      renderScores(),
      canChallenge && h("div", { class: "card last-move" },
        h("div", {}, h("b", {}, g.players[g.lastMove.player].name), ` played ${g.lastMove.words.map((w) => w.toUpperCase()).join(", ")} for ${g.lastMove.score}.`),
        h("div", { class: "row" },
          h("button", { class: "btn warn", disabled: ui.busy || ui.placed.length > 0, onclick: challenge }, ui.busy ? "Checking…" : "⚖️ Challenge"),
          g.pendingEnd && h("button", { class: "btn", disabled: ui.busy, onclick: () => { acceptEnd(g); save(); render(); } }, "Accept & end game"))),
      h("div", { class: "card log" }, h("h3", {}, "Moves"),
        h("ol", { reversed: true }, g.log.slice().reverse().map((l) => h("li", {}, l)))),
    ),
    h("div", { class: "controls" },
      h("div", { class: "preview" },
        g.over ? h("span", {}, h("b", {}, "Game over "), g.remote && h("button", { class: "btn small", onclick: sendLink }, "📤 Send final board"))
          : ev ? (ev.error ? h("span", { class: "muted" }, ev.error)
            : h("span", {}, ev.words.map((w) => h("span", { class: "word" }, w.word.toUpperCase(), h("small", {}, w.score))),
              ev.bingo && h("span", { class: "word bingo" }, "BINGO +50"), h("b", {}, ` = ${ev.score}`)))
            : h("span", { class: "muted" }, `${me().name}: drag a tile onto the board, or tap a tile then a square.`)),
      renderRack(),
      !g.over && renderButtons(ev)),
  ));
}

function renderScores() {
  return h("div", { class: "card scores" },
    g.players.map((p, i) => h("div", { class: `score${i === g.turn && !g.over ? " active" : ""}` },
      h("span", {}, p.name), h("b", {}, p.score))),
    h("div", { class: "muted meta" },
      `${g.bag.length} tiles in bag · ${g.langs.map((c) => LANGS[c].flag).join(" ")}`));
}

function renderBoard() {
  const last = new Set((g.lastMove?.placed || []).map((p) => `${p.r},${p.c}`));
  const cells = [];
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      const fixed = g.board[r][c];
      const pend = placedAt(r, c);
      const pr = premiumAt(r, c);
      let content;
      if (fixed) content = tileEl(fixed, { class: last.has(`${r},${c}`) ? "recent" : "" });
      else if (pend) content = tileEl(pend.tile, { class: "pending", onpointerdown: (e) => startDrag(e, pend.tile) });
      else content = h("span", { class: "plabel" }, r === 7 && c === 7 ? "★" : { tw: "TW", dw: "DW", tl: "TL", dl: "DL" }[pr] || "");
      cells.push(h("div", { class: `cell ${pr}`, "data-r": r, "data-c": c, onclick: () => clickCell(r, c) }, content));
    }
  }
  return h("div", { class: "board" }, cells);
}

function renderRack() {
  return h("div", { class: "rack" }, rackShown().map((t) =>
    tileEl(t, {
      class: (ui.swapMode ? ui.swapSel.has(t.id) : ui.selected === t.id) ? "selected" : "",
      "data-id": t.id,
      onpointerdown: (e) => startDrag(e, t),
      onclick: () => {
        if (g.over || g.pendingEnd || takeSuppressedClick()) return;
        if (ui.swapMode) {
          ui.swapSel.has(t.id) ? ui.swapSel.delete(t.id) : ui.swapSel.add(t.id);
        } else {
          ui.selected = ui.selected === t.id ? null : t.id;
        }
        render();
      },
    })));
}

function renderButtons(ev) {
  if (g.pendingEnd) return h("p", { class: "muted" }, "Challenge the last move or accept to end the game.");
  if (ui.swapMode) {
    return h("div", { class: "row" },
      h("button", { class: "btn primary", disabled: !ui.swapSel.size, onclick: () => {
        const res = swap(g, [...ui.swapSel]);
        if (res.error) return toast(res.error);
        endTurn();
      } }, `Swap ${ui.swapSel.size || ""}`),
      h("button", { class: "btn", onclick: () => { ui.swapMode = false; ui.swapSel.clear(); render(); } }, "Cancel"));
  }
  return h("div", { class: "row" },
    h("button", { class: "btn primary", disabled: !ev || !!ev.error, onclick: doPlay }, "Play"),
    h("button", { class: "btn", disabled: !ui.placed.length, onclick: () => { ui.placed = []; render(); } }, "Recall"),
    h("button", { class: "btn", onclick: () => {
      const r = me().rack;
      for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; }
      save(); render();
    } }, "Shuffle"),
    h("button", { class: "btn", disabled: g.bag.length < RACK, title: g.bag.length < RACK ? `Needs ${RACK}+ tiles in the bag` : "", onclick: () => { ui.placed = []; ui.swapMode = true; render(); } }, "Swap"),
    h("button", { class: "btn ghost", onclick: () => { if (confirm("Pass your turn?")) { pass(g); endTurn(); } } }, "Pass"));
}

function clickCell(r, c) {
  if (g.over || g.pendingEnd || ui.swapMode || takeSuppressedClick()) return;
  const pend = placedAt(r, c);
  if (pend) {
    ui.placed = ui.placed.filter((p) => p !== pend);
    if (pend.tile.blank) pend.tile.l = "";
    return render();
  }
  if (g.board[r][c] || ui.selected == null) return;
  placeTile(me().rack.find((t) => t.id === ui.selected), r, c);
}

function placeTile(tile, r, c) {
  const place = () => { ui.placed.push({ r, c, tile }); ui.selected = null; render(); };
  if (!tile.blank) return place();
  modal([
    h("h3", {}, "Choose a letter for the blank"),
    h("div", { class: "blank-grid" }, g.alphabet.map((l) =>
      h("button", { class: "btn letter-btn", onclick: () => { tile.l = l; place(); } }, l.toUpperCase()))),
  ], render);
}

// ---------- drag & drop (pointer events, so it works with mouse and touch) ----------
// Drag a rack tile onto the board, a pending tile to another square or back to the rack,
// or a rack tile along the rack to rearrange it. A press that doesn't move stays a tap.
let drag = null;
let suppressClick = false;

function takeSuppressedClick() {
  const s = suppressClick;
  suppressClick = false;
  return s;
}

// Any new press starts fresh: a drag that the browser didn't follow with a click must not eat the next tap.
window.addEventListener("pointerdown", () => { suppressClick = false; }, true);

function startDrag(e, tile) {
  if (e.button > 0 || g.over || g.pendingEnd || ui.swapMode || ui.busy) return;
  try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
  drag = { tile, el: e.currentTarget, id: e.pointerId, x0: e.clientX, y0: e.clientY, ghost: null, over: null };
}

function dropTarget(x, y) {
  const el = document.elementFromPoint(x, y);
  const cell = el?.closest(".cell");
  if (cell) {
    const r = +cell.dataset.r, c = +cell.dataset.c;
    const pend = placedAt(r, c);
    if (g.board[r][c] || (pend && pend.tile !== drag.tile)) return null;
    return { el: cell, r, c };
  }
  const rackTile = el?.closest(".rack .tile");
  if (rackTile) {
    const box = rackTile.getBoundingClientRect();
    return { el: rackTile, near: +rackTile.dataset.id, after: x > box.left + box.width / 2 };
  }
  const rack = el?.closest(".rack");
  return rack ? { el: rack } : null;
}

window.addEventListener("pointermove", (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  if (!drag.ghost) {
    if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 6) return;
    drag.ghost = tileEl(drag.tile, { class: "ghost" });
    document.body.append(drag.ghost);
    drag.el.classList.add("dragging");
  }
  e.preventDefault();
  drag.ghost.style.transform = `translate(${e.clientX - 22}px, ${e.clientY - 22}px)`;
  const t = dropTarget(e.clientX, e.clientY);
  if (t?.el !== drag.over) {
    drag.over?.classList.remove("drop-hover");
    drag.over = t?.el || null;
    drag.over?.classList.add("drop-hover");
  }
}, { passive: false });

window.addEventListener("pointerup", (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag;
  drag = null;
  if (!d.ghost) return; // it was a tap: the click handler takes it from here
  suppressClick = true;
  d.ghost.remove();
  const t = dropTarget(e.clientX, e.clientY);
  const pend = ui.placed.find((p) => p.tile === d.tile);
  ui.selected = null;
  if (!t) return render();
  if (t.r != null) {
    if (pend) { pend.r = t.r; pend.c = t.c; return render(); }
    return placeTile(d.tile, t.r, t.c);
  }
  if (pend) {
    ui.placed = ui.placed.filter((p) => p !== pend);
    if (d.tile.blank) d.tile.l = "";
  }
  moveInRack(d.tile.id, t.near, t.after);
  save();
  render();
});

window.addEventListener("pointercancel", (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  drag.ghost?.remove();
  drag = null;
  render();
});

function moveInRack(id, nearId, after) {
  const rack = me().rack;
  if (id === nearId) return;
  const [t] = rack.splice(rack.findIndex((x) => x.id === id), 1);
  let j = nearId == null ? rack.length : rack.findIndex((x) => x.id === nearId);
  if (j < 0) j = rack.length;
  else if (after) j++;
  rack.splice(j, 0, t);
}

function doPlay() {
  const res = play(g, ui.placed);
  if (res.error) return toast(res.error);
  endTurn();
}

function endTurn() {
  ui = freshUi();
  ui.hidden = coverAfterMove();
  save();
  render();
}

async function challenge() {
  ui.busy = true;
  render();
  let results;
  try {
    results = await Promise.all(g.lastMove.words.map(async (word) => ({ word, langs: await lookup(word, g.langs) })));
  } catch (e) {
    ui.busy = false;
    render();
    return toast(`Dictionary failed to load: ${e.message}`);
  }
  ui.busy = false;
  const out = resolveChallenge(g, results);
  save();
  const lostTurn = !out.upheld && g.penalty === "turn";
  const done = () => {
    if (lostTurn && !g.over) { ui = freshUi(); ui.hidden = coverAfterMove(); }
    render();
  };
  modal([
    h("h3", {}, out.upheld ? "Challenge upheld ✅" : "Challenge failed ❌"),
    h("ul", { class: "verdict" }, results.map((r) => h("li", {},
      h("b", {}, r.word.toUpperCase()), " ",
      r.langs.length ? `✔ ${r.langs.map((c) => `${LANGS[c].flag} ${LANGS[c].name}`).join(", ")}` : "✘ not found"))),
    h("p", { class: "muted" }, g.log[g.log.length - 1]),
    h("button", { class: "btn primary", onclick: done }, "OK"),
  ], done);
}

// ---------- boot ----------
async function boot() {
  const m = location.hash.match(/^#g=(.+)$/);
  if (m) {
    try {
      const incoming = await decode(m[1]);
      const local = JSON.parse(localStorage.getItem(STORE) || "null");
      const behind = local?.id && local.id === incoming.id ? local.log.length - incoming.log.length : 0;
      g = behind > 0 && !confirm(`This link is older than the game saved on this device (it's missing ${behind} log entr${behind === 1 ? "y" : "ies"}). Open the old link anyway?`) ? local : incoming;
      ui = freshUi();
      ui.hidden = g === local ? coverAfterMove() : g.hide && !g.over ? "handoff" : false;
      save();
      history.replaceState(null, "", location.pathname);
      return render();
    } catch {
      toast("That game link is broken.");
    }
  }
  renderSetup();
}

window.addEventListener("hashchange", () => location.hash.startsWith("#g=") && boot());
boot();
