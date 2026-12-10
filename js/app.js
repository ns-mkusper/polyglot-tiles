import { LANGS, mergeTiles, BLANKS } from "./langs.js";
import { SIZE, RACK, premiumAt, newGame, evaluate, play, pass, swap, resolveChallenge, acceptEnd, undoLast } from "./game.js";
import { lookup } from "./dict.js";
import { newRoom, live } from "./net.js";

const STORE = "polyglot-tiles-game";
const LIVE = "polyglot-tiles-live"; // this device's seat in a live game: {room, seat}
const app = document.getElementById("app");
const nav = document.getElementById("topnav");
const modalRoot = document.getElementById("modal-root");

let g = null;
let ui = freshUi();
// Live game connection: {room, seat, api, status, online: Set<seat>}
let net = null;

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

function modal(content, onClose, cls = "") {
  const close = () => { modalRoot.replaceChildren(); onClose?.(); };
  modalRoot.replaceChildren(h("div", { class: "overlay", onclick: (e) => e.target === e.currentTarget && close() },
    h("div", { class: `modal ${cls}` }, content)));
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

// Save a change to the game and, in a live game, send it to the other players.
function commit() {
  g.seq = (g.seq || 0) + 1;
  save();
  net?.api?.send(g);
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
const coverAfterMove = () => (g.over || g.live ? false : g.remote ? "send" : g.hide ? "handoff" : false);

// ---------- live games ----------
const inviteUrl = () => `${location.origin}${location.pathname}#join=${net.room}`;

async function copyInvite() {
  const url = inviteUrl();
  if (navigator.share) {
    try { return await navigator.share({ title: "Polyglot Tiles", text: "Join my Polyglot Tiles game!", url }); }
    catch (e) { if (e.name === "AbortError") return; }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast("Invite link copied.");
  } catch {
    modal([h("h3", {}, "Invite link"), h("textarea", { class: "linkbox", readonly: true, rows: 3 }, url)]);
  }
}

function stopNet() {
  net?.api?.close();
  net = null;
}

// A state from another player: take it and redraw.
function receive(next) {
  const prevLog = g?.log.length ?? 0;
  const keep = ui.placed;
  if (drag) { drag.ghost?.remove(); drag = null; }
  g = next;
  save();
  ui = freshUi();
  // Words you were trying out stay on the board, as long as their squares are still free.
  if (g.live && net?.seat != null && !g.over) {
    const rack = g.players[net.seat].rack;
    ui.placed = keep.flatMap((p) => {
      const t = rack.find((x) => x.id === p.tile.id);
      if (!t || g.board[p.r][p.c]) return [];
      if (t.blank) t.l = p.tile.l;
      return [{ r: p.r, c: p.c, tile: t }];
    });
  }
  render();
  if (g.log.length > prevLog) toast(g.log[g.log.length - 1]);
}

// ---------- passing messages: hurry-up nudges and undo requests ----------
function onEvent(e) {
  if (!g || (e.to != null && e.to !== net?.seat)) return;
  const from = g.players[e.from]?.name || "Someone";
  if (e.kind === "nudge") showNudge(from);
  else if (e.kind === "undo-request") askUndo(e);
  else if (e.kind === "undo-declined") toast(`${from} said no to the undo.`);
}

function sendEvent(e) {
  return !!net?.api?.event({ ...e, from: net.seat });
}

let lastNudge = 0;
function nudge() {
  if (Date.now() - lastNudge < 10000) return toast("Give them a few seconds…");
  if (!net.online.has(g.turn)) return toast(`${me().name} isn't online right now.`);
  lastNudge = Date.now();
  sendEvent({ kind: "nudge", to: g.turn });
  toast(`⏰ Nudged ${me().name}.`);
}

// A fake countdown that changes nothing. Purely social pressure.
function showNudge(from) {
  navigator.vibrate?.([120, 60, 120]);
  document.querySelector(".nudge")?.remove();
  const count = h("div", { class: "nudge-count" }, "10");
  const msg = h("div", { class: "nudge-msg" }, `${from} is tapping their foot. Hurry up!`);
  const el = h("div", { class: "nudge" }, h("div", { class: "nudge-clock" }, "⏰"), msg, count);
  document.body.append(el);
  let n = 10;
  const tick = setInterval(() => {
    n--;
    if (n > 0) { count.textContent = n; return; }
    clearInterval(tick);
    count.textContent = "0";
    msg.textContent = "…nothing happens. But seriously, hurry up 😄";
    setTimeout(() => el.remove(), 2500);
  }, 600);
}

const describeLast = () => `${g.lastMove.words.map((w) => w.toUpperCase()).join(", ")} (${g.lastMove.score} points)`;

function requestUndo() {
  const m = g.lastMove;
  if (!g.live) {
    if (!confirm(`Let ${g.players[m.player].name} take back ${describeLast()}?`)) return;
    return doUndo();
  }
  if (!net.online.has(g.turn)) return toast(`${me().name} needs to be online to agree to an undo.`);
  sendEvent({ kind: "undo-request", to: g.turn, words: m.words, mover: m.player });
  toast(`Asked ${me().name} to let you take back your move.`);
}

function askUndo(e) {
  const m = g.lastMove;
  // Only valid if that move is still the latest one.
  if (!m || m.player !== e.mover || m.words.join() !== e.words.join() || !myTurn()) return;
  const name = g.players[e.from].name;
  const close = modal([
    h("h3", {}, "Undo request"),
    h("p", {}, `${name} wants to take back ${describeLast()}.`),
    h("div", { class: "row" },
      h("button", { class: "btn primary", onclick: () => { close(); doUndo(); } }, "Allow"),
      h("button", { class: "btn", onclick: () => { close(); sendEvent({ kind: "undo-declined", to: e.from }); } }, "No")),
  ]);
}

function doUndo() {
  const res = undoLast(g);
  if (res.error) return toast(res.error);
  ui = freshUi();
  ui.hidden = coverAfterMove();
  commit();
  render();
  toast(g.log[g.log.length - 1]);
}

const liveHooks = () => ({
  game: () => g,
  seat: () => net?.seat ?? null,
  onState: receive,
  onStatus: (text) => { if (net) { net.status = text; drawLive(); } },
  onOnline: (seats) => { if (net) { net.online = new Set(seats); drawLive(); } },
  onEvent,
});

// Connect to a live game's room. seat is this device's seat, or null for a first-time joiner.
async function startLive(room, seat) {
  stopNet();
  net = { room, seat, status: "Connecting…", online: new Set() };
  if (seat != null) localStorage.setItem(LIVE, JSON.stringify({ room, seat }));
  const mine = net;
  try {
    const api = await live(room, {
      ...liveHooks(),
      onWelcome: (s, hubGame) => {
        const first = mine.seat == null;
        mine.seat = s;
        localStorage.setItem(LIVE, JSON.stringify({ room, seat: s }));
        // Moves made here while we were cut off are newer than the other copy: send them on.
        if (g?.room === room && (g.seq || 0) > (hubGame.seq || 0)) { mine.api?.send(g); render(); }
        else receive(hubGame);
        if (first) toast(`You joined as ${g.players[s].name}.`);
      },
      onClaim: (s) => {
        if (g.claimed?.includes(s)) return;
        g.claimed = [...(g.claimed || []), s]; // travels with the next update; no new seq needed
        save();
      },
      onFull: (why) => {
        mine.status = why === "replaced"
          ? "This game was opened in another tab or window. Reload to play here instead."
          : "Every seat in this game is taken, or this seat is already open in another tab.";
        g ? drawLive() : renderJoining();
      },
    });
    if (net === mine) mine.api = api; else api.close();
  } catch (e) {
    mine.status = e.message;
    g ? drawLive() : renderJoining();
  }
}

function renderJoining() {
  nav.replaceChildren(h("button", { class: "btn small ghost", onclick: () => { stopNet(); g = null; renderSetup(); } }, "Cancel"));
  app.replaceChildren(h("section", { class: "handoff card" },
    h("h2", {}, "Joining game…"),
    h("p", { class: "muted", id: "live-status" }, net?.status || "")));
}

// The live-connection card, redrawn in place so a status change doesn't disturb the rest of the page.
function liveCard() {
  return h("div", { class: "card live", id: "live-card" });
}

function drawLive() {
  const st = document.getElementById("live-status");
  if (st) st.textContent = net?.status || "";
  const card = document.getElementById("live-card");
  if (!card || !net || !g) return;
  card.replaceChildren(
    h("div", { class: "live-head" }, h("b", {}, "Live game"), h("span", { class: "muted" }, net.status)),
    h("div", { class: "live-players" }, g.players.map((p, i) =>
      h("span", { class: `who${net.online.has(i) ? " on" : ""}` },
        p.name, i === net.seat && h("small", {}, " (you)")))),
    h("button", { class: "btn small", onclick: copyInvite }, navigator.share ? "📤 Invite link" : "🔗 Copy invite link"));
}

const myTurn = () => !g.live || net?.seat === g.turn;
const viewerIndex = () => (g.live && net?.seat != null ? net.seat : g.turn);
const viewer = () => g.players[viewerIndex()];

// Rack order is kept on this device only: shuffling and rearranging never touch the shared game,
// so you can do it any time and nobody else sees it.
const orderKey = () => `polyglot-tiles-order-${g.room || g.id || "local"}`;
function rackOrdered() {
  const order = JSON.parse(localStorage.getItem(orderKey()) || "{}")[viewerIndex()] || [];
  const pos = new Map(order.map((id, i) => [id, i]));
  return viewer().rack
    .map((t, i) => [t, pos.has(t.id) ? pos.get(t.id) : 1000 + i]) // newly drawn tiles go at the end
    .sort((a, b) => a[1] - b[1])
    .map(([t]) => t);
}
function setOrder(ids) {
  const all = JSON.parse(localStorage.getItem(orderKey()) || "{}");
  all[viewerIndex()] = ids;
  localStorage.setItem(orderKey(), JSON.stringify(all));
}
function shuffleRack() {
  const ids = rackOrdered().map((t) => t.id);
  for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
  setOrder(ids);
  render();
}
// Tiles can be arranged and tried on the board whenever the game is on, even on someone else's turn.
const canArrange = () => g && !g.over && !ui.swapMode && !ui.busy;
const canPlace = () => canArrange() && !(myTurn() && g.pendingEnd);

// ---------- setup screen ----------
const MODE_HELP = {
  live: "Online and in real time. Put yourself as Player 1. You'll get an invite link to send once; moves then appear on everyone's screen instantly. Everyone needs the game open at the same time (you can close it and come back later). Nothing is stored on a server.",
  local: "Between turns the screen hides the racks until the next player taps to reveal theirs.",
  open: "Everyone can see every rack. Good for learning or playing solo.",
  remote: "Put yourself as Player 1. After each move you send a link to the next player (by text, chat, email…). They open it, play, and send one back. The link holds the whole game, racks included, so it's on the honour system.",
};

function renderSetup() {
  nav.replaceChildren();
  const saved = localStorage.getItem(STORE);
  const state = { langs: new Set(["en", "es"]), players: 2, names: ["Player 1", "Player 2", "Player 3", "Player 4"], penalty: "turn", mode: "live" };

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

  const modeHelp = h("p", { class: "muted" }, MODE_HELP.live);
  const presets = [["en", "es"], ["en", "pl"], ["en", "de"], ["en", "fr"], ["es", "pl"]];

  app.replaceChildren(h("section", { class: "setup card" },
    h("h2", {}, "New game"),
    saved && h("button", { class: "btn primary wide", onclick: () => resume(JSON.parse(saved)) }, "Resume saved game"),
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
      h("option", { value: "live" }, "Online, live: invite friends with a link"),
      h("option", { value: "local" }, "One device, passed around (racks hidden)"),
      h("option", { value: "open" }, "One device, racks always visible"),
      h("option", { value: "remote" }, "Online, not at the same time: send a link after each turn")),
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
        g.seq = 0;
        stopNet();
        if (state.mode === "live") { g.live = true; g.room = newRoom(); g.claimed = [0]; }
        ui = freshUi();
        ui.hidden = state.mode === "local" ? "handoff" : false;
        save();
        if (g.live) startLive(g.room, 0); // before render(), so the page knows which seat is ours
        render();
        if (g.live) {
          modal([
            h("h3", {}, "Invite the other players"),
            h("p", {}, "Send this link once. Whoever opens it joins the game, and moves appear on everyone's screen as they happen. Keep this page open while you play."),
            h("div", { class: "row" }, h("button", { class: "btn primary", onclick: copyInvite }, navigator.share ? "📤 Send invite" : "🔗 Copy invite link")),
          ]);
        }
      },
    }, "Start game"),
  ));
  drawLangs();
  drawNames();
}

function resume(saved) {
  g = saved;
  ui = freshUi();
  ui.hidden = coverAfterMove();
  if (g.live) {
    const seat = JSON.parse(localStorage.getItem(LIVE) || "null");
    if (seat?.room !== g.room) { g.live = false; toast("This device's seat in that live game was lost; continuing offline."); }
    else startLive(g.room, seat.seat);
  }
  render();
}

// ---------- game screen ----------
const me = () => g.players[g.turn];
const placedAt = (r, c) => ui.placed.find((p) => p.r === r && p.c === c);
const rackShown = () => rackOrdered().filter((t) => !ui.placed.some((p) => p.tile.id === t.id));

function render() {
  if (!g) return renderSetup();
  modalRoot.replaceChildren();
  nav.replaceChildren(
    !g.live && h("button", { class: "btn small ghost", onclick: shareLink, title: "Copy a link containing the whole game, to continue on another device" }, "🔗 Share link"),
    h("button", { class: "btn small ghost", onclick: () => { stopNet(); g = null; renderSetup(); } }, "New game"));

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
  const canChallenge = g.lastMove && g.lastMove.player !== g.turn && !g.over && myTurn();
  const practice = !myTurn() && !g.over;

  app.replaceChildren(h("div", { class: "game" },
    h("div", { class: "board-wrap" }, renderBoard()),
    h("aside", { class: "side" },
      g.live && liveCard(),
      renderScores(),
      canChallenge && h("div", { class: "card last-move" },
        h("div", {}, h("b", {}, g.players[g.lastMove.player].name), ` played ${g.lastMove.words.map((w) => w.toUpperCase()).join(", ")} for ${g.lastMove.score}.`),
        h("div", { class: "row" },
          h("button", { class: "btn warn", disabled: ui.busy || ui.placed.length > 0, onclick: challenge }, ui.busy ? "Checking…" : "⚖️ Challenge"),
          g.pendingEnd && h("button", { class: "btn", disabled: ui.busy, onclick: () => { acceptEnd(g); commit(); render(); } }, "Accept & end game"),
          !g.live && h("button", { class: "btn", disabled: ui.busy, onclick: requestUndo, title: "Let them take the move back" }, "↩️ Undo"))),
      h("div", { class: "card log" }, h("h3", {}, "Moves"),
        h("ol", { reversed: true }, g.log.slice().reverse().map((l) => h("li", {}, l)))),
    ),
    h("div", { class: "controls" },
      h("div", { class: "preview" },
        g.over ? h("span", {}, h("b", {}, "Game over "),
            h("button", { class: "btn small", onclick: showReview }, "🏆 Review"),
            g.remote && h("button", { class: "btn small", onclick: sendLink }, "📤 Send final board"))
          : ev ? (ev.error ? h("span", { class: "muted" }, ev.error)
            : h("span", {}, practice && h("span", { class: "muted" }, "If you played this: "),
              ev.words.map((w) => h("span", { class: "word" }, w.word.toUpperCase(), h("small", {}, w.score))),
              ev.bingo && h("span", { class: "word bingo" }, "BINGO +50"), h("b", {}, ` = ${ev.score}`)))
            : practice ? h("span", { class: "muted" }, `${me().name}'s turn. You can try out words in the meantime.`)
            : h("span", { class: "muted" }, `${me().name}: drag a tile onto the board, or tap a tile then a square.`)),
      renderRack(),
      !g.over && (practice ? renderPracticeButtons() : renderButtons(ev))),
  ));
  drawLive();
  // Announce the result once per game on this device.
  if (g.over && localStorage.getItem("polyglot-tiles-announced") !== (g.room || g.id || "")) {
    localStorage.setItem("polyglot-tiles-announced", g.room || g.id || "");
    showReview();
  }
}

// ---------- end of game: winner and review ----------
function showReview() {
  const H = g.history || [];
  const names = g.players.map((p) => p.name);
  const top = Math.max(...g.players.map((p) => p.score));
  const winners = g.players.filter((p) => p.score === top);
  const end = H.find((e) => e.type === "end");
  const plays = H.filter((e) => e.type === "play" && !e.withdrawn);
  const words = (e) => e.words.map((w) => w.word.toUpperCase()).join(", ");
  const best = plays.reduce((b, e) => (!b || e.score > b.score ? e : b), null);
  const longest = plays.flatMap((e) => e.words.map((w) => ({ ...w, player: e.player })))
    .reduce((b, w) => (!b || w.word.length > b.word.length ? w : b), null);

  const stats = g.players.map((p, i) => {
    const mine = plays.filter((e) => e.player === i);
    const ch = H.filter((e) => e.type === "challenge" && e.player === i);
    const top1 = mine.reduce((b, e) => (!b || e.score > b.score ? e : b), null);
    return {
      name: p.name, score: p.score, moves: mine.length,
      avg: mine.length ? Math.round(mine.reduce((s2, e) => s2 + e.score, 0) / mine.length) : 0,
      best: top1, bingos: mine.filter((e) => e.bingo).length,
      challenges: `${ch.filter((e) => e.upheld).length}/${ch.length}`,
      leftover: end?.adjustments?.[i] || 0,
    };
  }).sort((a, b) => b.score - a.score);

  const line = (e) => {
    const who = names[e.player];
    switch (e.type) {
      case "play": return h("li", { class: e.withdrawn ? "struck" : "" }, h("b", {}, who), " ",
        e.words.flatMap((w, k) => [k ? ", " : "", wordTag(w.word)]), ` · ${e.score}`,
        e.bingo && " 🎉", e.withdrawn && h("small", {}, e.withdrawn === "undo" ? " (taken back)" : " (withdrawn after a challenge)"));
      case "pass": return h("li", { class: "muted" }, `${who} passed`);
      case "swap": return h("li", { class: "muted" }, `${who} swapped ${e.n} tile${e.n === 1 ? "" : "s"}`);
      case "challenge": return h("li", {}, `⚖️ ${who} challenged ${names[e.against]}: `,
        e.upheld ? `${e.bad.join(", ")} not found ✅` : "every word was valid ❌");
      case "undo": return h("li", { class: "muted" }, `↩️ ${who} took a move back`);
      case "end": return h("li", { class: "muted" }, "Leftover tiles: ",
        e.adjustments.map((a, i) => `${names[i]} ${a > 0 ? "+" : ""}${a}`).join(", "));
      default: return null;
    }
  };

  // Which languages each word is in: looked up after the review opens, then filled in.
  const tags = [];
  const wordTag = (w) => { const el = h("span", { class: "wtag" }, w.toUpperCase()); tags.push([w, el]); return el; };
  const langBox = h("div", { class: "lang-stats" }, h("p", { class: "muted" }, "Checking the dictionaries…"));

  modal([
    h("div", { class: "review-head" },
      h("div", { class: "trophy" }, winners.length > 1 ? "🤝" : "🏆"),
      h("h2", {}, winners.length > 1 ? `${winners.map((p) => p.name).join(" & ")} tie!` : `${winners[0].name} wins!`),
      h("p", { class: "muted" }, `with ${top} points`)),
    h("table", { class: "review-table review-stats" },
      h("thead", {}, h("tr", {}, ["", "Score", "Moves", "Avg", "Best move", "Bingos", "Challenges"].map((x) => h("th", {}, x)))),
      h("tbody", {}, stats.map((st, i) => h("tr", {},
        h("td", {}, i === 0 ? "🥇 " : i === 1 ? "🥈 " : i === 2 ? "🥉 " : "", st.name),
        h("td", {}, h("b", {}, st.score), st.leftover ? h("small", { class: "muted" }, ` (${st.leftover > 0 ? "+" : ""}${st.leftover} tiles)`) : null),
        h("td", {}, st.moves), h("td", {}, st.avg),
        h("td", {}, st.best ? `${words(st.best)} (${st.best.score})` : "—"),
        h("td", {}, st.bingos), h("td", {}, st.challenges))))),
    (best || longest) && h("div", { class: "highlights" },
      best && h("div", {}, "💥 Best move: ", h("b", {}, words(best)), ` by ${names[best.player]} for ${best.score}`),
      longest && h("div", {}, "📏 Longest word: ", h("b", {}, longest.word.toUpperCase()), ` (${longest.word.length} letters) by ${names[longest.player]}`)),
    h("h3", {}, "Words & languages"),
    langBox,
    h("h3", {}, "Every move"),
    H.length ? h("ol", { class: "review-moves" }, H.map(line))
      : h("ol", { class: "review-moves" }, g.log.map((l) => h("li", {}, l))),
    h("div", { class: "row" }, h("button", { class: "btn primary", onclick: () => modalRoot.replaceChildren() }, "Close")),
  ], null, "review");
  fillLanguages(plays, langBox, tags);
}

// Count each player's words by language for the review. A word found in several
// of the game's languages counts toward each of them.
async function fillLanguages(plays, box, tags) {
  const unique = [...new Set([...plays.flatMap((e) => e.words.map((w) => w.word)), ...tags.map(([w]) => w)]
    .map((w) => w.toLowerCase()))];
  let found;
  try {
    found = new Map(await Promise.all(unique.map(async (w) => [w, await lookup(w, g.langs)])));
  } catch {
    box.replaceChildren(h("p", { class: "muted" }, "Couldn't load the dictionaries to sort words by language."));
    return;
  }
  const flags = (ls) => ls.length ? ls.map((c) => LANGS[c].flag).join("") : "❓";
  for (const [w, el] of tags) el.append(h("small", { class: "wflag" }, " " + flags(found.get(w.toLowerCase()))));

  const counted = [...new Set(plays.flatMap((e) => e.words.map((w) => w.word.toLowerCase())))];
  const shared = counted.filter((w) => found.get(w).length > 1);
  const none = counted.some((w) => !found.get(w).length);
  const rows = g.players.map((p, i) => {
    const ws = plays.filter((e) => e.player === i).flatMap((e) => e.words.map((x) => x.word.toLowerCase()));
    const per = Object.fromEntries(g.langs.map((c) => [c, 0]));
    let none = 0;
    for (const w of ws) {
      const ls = found.get(w);
      ls.forEach((c) => per[c]++);
      if (!ls.length) none++;
    }
    return { name: p.name, total: ws.length, per, none };
  });
  box.replaceChildren(h("table", { class: "review-table" },
    h("thead", {}, h("tr", {}, ["", "Words", ...g.langs.map((c) => `${LANGS[c].flag} ${LANGS[c].name}`), none && "❓"].filter((x) => x !== false).map((x) => h("th", {}, x)))),
    h("tbody", {}, rows.map((r) => h("tr", {},
      h("td", {}, r.name), h("td", {}, h("b", {}, r.total)),
      g.langs.map((c) => h("td", {}, r.per[c])),
      none && h("td", {}, r.none))))),
    h("p", { class: "muted small-note" },
      shared.length ? `Words in more than one language count for each: ${shared.map((w) => w.toUpperCase()).join(", ")}. ` : "",
      none ? "❓ = not in any of the game's dictionaries (never challenged)." : ""));
}

// Buttons on someone else's turn (live games): arrange your tiles, try words, nudge, ask to undo.
function renderPracticeButtons() {
  const mine = g.lastMove && g.lastMove.player === net?.seat;
  return h("div", { class: "row" },
    h("button", { class: "btn primary", disabled: true, title: "Not your turn yet" }, "Play"),
    h("button", { class: "btn", disabled: !ui.placed.length, onclick: () => { ui.placed = []; render(); } }, "Recall"),
    h("button", { class: "btn", onclick: shuffleRack }, "Shuffle"),
    mine && h("button", { class: "btn", onclick: requestUndo, title: "Ask to take back the move you just played" }, "↩️ Undo"),
    h("button", { class: "btn ghost", onclick: nudge, title: "Tell them to hurry up (it doesn't actually do anything)" }, "⏰ Hurry up"));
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
        if (takeSuppressedClick()) return;
        if (ui.swapMode) {
          ui.swapSel.has(t.id) ? ui.swapSel.delete(t.id) : ui.swapSel.add(t.id);
        } else {
          if (!canPlace()) return;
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
    h("button", { class: "btn", onclick: shuffleRack }, "Shuffle"),
    h("button", { class: "btn", disabled: g.bag.length < RACK, title: g.bag.length < RACK ? `Needs ${RACK}+ tiles in the bag` : "", onclick: () => { ui.placed = []; ui.swapMode = true; render(); } }, "Swap"),
    h("button", { class: "btn ghost", onclick: () => { if (confirm("Pass your turn?")) { pass(g); endTurn(); } } }, "Pass"));
}

function clickCell(r, c) {
  if (!canPlace() || takeSuppressedClick()) return;
  const pend = placedAt(r, c);
  if (pend) {
    ui.placed = ui.placed.filter((p) => p !== pend);
    if (pend.tile.blank) pend.tile.l = "";
    return render();
  }
  if (g.board[r][c] || ui.selected == null) return;
  placeTile(viewer().rack.find((t) => t.id === ui.selected), r, c);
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
  if (e.button > 0 || !canArrange()) return;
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
    if (!canPlace()) return render();
    if (pend) { pend.r = t.r; pend.c = t.c; return render(); }
    return placeTile(d.tile, t.r, t.c);
  }
  if (pend) {
    ui.placed = ui.placed.filter((p) => p !== pend);
    if (d.tile.blank) d.tile.l = "";
  }
  moveInRack(d.tile.id, t.near, t.after);
  render();
});

window.addEventListener("pointercancel", (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  drag.ghost?.remove();
  drag = null;
  render();
});

function moveInRack(id, nearId, after) {
  if (id === nearId) return;
  const ids = rackOrdered().map((t) => t.id);
  ids.splice(ids.indexOf(id), 1);
  let j = nearId == null ? ids.length : ids.indexOf(nearId);
  if (j < 0) j = ids.length;
  else if (after) j++;
  ids.splice(j, 0, id);
  setOrder(ids);
}

function doPlay() {
  const res = play(g, ui.placed);
  if (res.error) return toast(res.error);
  endTurn();
}

function endTurn() {
  ui = freshUi();
  ui.hidden = coverAfterMove();
  commit();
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
  commit();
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
  const j = location.hash.match(/^#join=([\w-]+)$/);
  if (j) {
    const room = j[1];
    history.replaceState(null, "", location.pathname);
    const local = JSON.parse(localStorage.getItem(STORE) || "null");
    const seat = JSON.parse(localStorage.getItem(LIVE) || "null");
    if (local?.room === room && seat?.room === room) return resume(local); // already in this game
    if (local && !local.over && !confirm("Join the live game? It replaces the game saved on this device.")) return renderSetup();
    stopNet();
    g = null;
    localStorage.removeItem(STORE);
    localStorage.removeItem(LIVE);
    startLive(room, null);
    return renderJoining();
  }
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

window.addEventListener("hashchange", () => /^#(g|join)=/.test(location.hash) && boot());
boot();
