// Live play over WebRTC with PeerJS. The free PeerJS cloud server only introduces the
// browsers to each other; after that the game state flows directly between them.
//
// Every game has a room id. Whichever player gets there first holds the room (the "hub")
// and relays updates between everyone else; the others connect to the hub. Any player who
// already has the game saved can be the hub, so play never depends on one particular person:
// if the hub leaves, the next player to notice takes the room over and the rest follow.
//
// Whoever's turn it is changes the game locally and sends the whole state. Each change bumps
// `seq`, and a higher seq always wins, so a player who moved while cut off catches everyone up
// when they reconnect, and a stale copy never overwrites a newer one.

const PEERJS = "https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js";
const RETRY_MS = 2500;
const CONNECT_TIMEOUT_MS = 15000; // a found room that never answers: likely blocked WebRTC
const PING_MS = 4000;
const DEAD_MS = 12000; // silent this long = gone (closing a tab doesn't always say goodbye)

let loading = null;
function loadPeer() {
  return (loading ||= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = PEERJS;
    s.onload = () => resolve(window.Peer);
    s.onerror = () => { loading = null; reject(new Error("Couldn't load the connection library. Are you online?")); };
    document.head.append(s);
  }));
}

export const newRoom = () => "pgt-" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);

// cb: {
//   game(), seat()                 current local game (or null) and this device's seat (or null)
//   onWelcome(seat, g)             joined a hub: our seat and the hub's copy of the game
//   onState(g)                     a newer game state arrived
//   onClaim(seat)                  (hub) a seat was handed out; remember it in the game
//   onEvent(e)                     a passing message from another player (nudge, undo request…)
//   onStatus(text), onOnline(seats), onFull()
// }
export async function live(room, cb) {
  const Peer = await loadPeer();
  let peer = null, hub = false, up = null, upSeen = 0, closed = false, timer = null;
  const conns = new Map(); // hub only: DataConnection -> {seat, seen}

  const canHub = () => cb.game() != null && cb.seat() != null; // a fresh joiner has nothing to share
  const later = (fn, ms) => { clearTimeout(timer); if (!closed) timer = setTimeout(fn, ms + Math.random() * 800); };
  const reset = () => { const p = peer; peer = null; up = null; hub = false; conns.clear(); p?.destroy(); };
  const next = () => (canHub() ? claimRoom() : joinRoom());

  const online = () => [cb.seat(), ...[...conns.values()].map((v) => v.seat)];
  const broadcast = (msg, except) => { for (const c of conns.keys()) if (c !== except && c.open) c.send(msg); };
  const announce = () => { const o = online(); cb.onOnline(o); broadcast({ t: "online", online: o }); };

  // Seat for a newcomer. A device that already has a seat gets it back: if an older connection still
  // holds it, that one is almost always the same device's dead link (or another tab), so it's replaced.
  // A device without a seat gets one nobody has had yet, else any seat whose player is offline.
  const pickSeat = (want) => {
    const g = cb.game();
    if (want != null) {
      if (want === cb.seat() || !(want >= 0 && want < g.players.length)) return null;
      for (const [c, info] of conns) {
        if (info.seat !== want) continue;
        conns.delete(c);
        if (c.open) c.send({ t: "replaced" });
        setTimeout(() => c.close(), 500);
      }
      return want;
    }
    const busy = new Set(online());
    const free = g.players.map((_, i) => i).filter((s) => !busy.has(s));
    const claimed = new Set(g.claimed || []);
    return free.find((s) => !claimed.has(s)) ?? free[0] ?? null;
  };

  // ----- being the hub -----
  function claimRoom() {
    reset();
    cb.onStatus("Connecting…");
    const p = (peer = new Peer(room, { debug: 0 }));
    p.on("open", () => { if (p !== peer) return; hub = true; cb.onStatus("Connected"); announce(); });
    p.on("connection", (c) => accept(p, c));
    p.on("disconnected", () => { if (p === peer && !p.destroyed) p.reconnect(); });
    p.on("error", (e) => {
      if (p !== peer) return;
      if (e.type === "unavailable-id") joinRoom(); // someone else holds the room: join them
      else { cb.onStatus("Offline, retrying…"); reset(); later(next, RETRY_MS); }
    });
  }

  function accept(p, c) {
    c.on("data", (m) => {
      if (p !== peer || closed) return;
      const info = conns.get(c);
      if (info) info.seen = Date.now();
      if (m.t === "hello") {
        const seat = pickSeat(m.seat);
        if (seat == null) return c.send({ t: "full" });
        conns.set(c, { seat, seen: Date.now() });
        cb.onClaim(seat);
        c.send({ t: "welcome", seat, g: cb.game() });
        announce();
      } else if (m.t === "state" && info && m.g.seq > (cb.game().seq || 0)) {
        cb.onState(m.g);
        broadcast({ t: "state", g: m.g }, c);
      } else if (m.t === "event" && info) {
        cb.onEvent(m.e);
        broadcast(m, c);
      }
    });
    const drop = () => { if (conns.delete(c)) announce(); };
    c.on("close", drop);
    c.on("error", drop);
  }

  // ----- joining the hub -----
  function joinRoom() {
    reset();
    cb.onStatus("Connecting…");
    const p = (peer = new Peer({ debug: 0 }));
    p.on("open", () => {
      if (p !== peer) return;
      const c = (up = p.connect(room, { reliable: true, serialization: "json" }));
      const stuck = setTimeout(() => {
        if (c !== up || c.open) return;
        cb.onStatus("Can't reach the other players directly. This network or browser may block peer-to-peer connections; still trying…");
        reset();
        later(next, RETRY_MS);
      }, CONNECT_TIMEOUT_MS);
      c.on("open", () => { clearTimeout(stuck); upSeen = Date.now(); c.send({ t: "hello", seat: cb.seat() }); });
      c.on("data", (m) => {
        if (c !== up || closed) return;
        upSeen = Date.now();
        if (m.t === "welcome") { cb.onStatus("Connected"); cb.onWelcome(m.seat, m.g); }
        else if (m.t === "state" && m.g.seq > (cb.game()?.seq || 0)) cb.onState(m.g);
        else if (m.t === "online") cb.onOnline(m.online);
        else if (m.t === "event") cb.onEvent(m.e);
        else if (m.t === "full") { closed = true; reset(); cb.onFull("full"); }
        else if (m.t === "replaced") { closed = true; reset(); cb.onFull("replaced"); }
      });
      c.on("close", () => { if (c === up) lost(); });
    });
    p.on("error", (e) => {
      if (p !== peer) return;
      if (e.type === "peer-unavailable") {
        // Nobody holds the room. Take it if we can; a brand-new player has to wait for someone.
        if (canHub()) return claimRoom();
        cb.onStatus("Waiting for another player to open the game…");
      } else {
        cb.onStatus("Offline, retrying…");
      }
      reset();
      later(next, RETRY_MS);
    });
  }

  function lost() {
    reset();
    cb.onOnline(cb.seat() == null ? [] : [cb.seat()]);
    cb.onStatus("Reconnecting…");
    later(next, 300);
  }

  // Heartbeat: notice players who vanished without closing their connection.
  const beat = setInterval(() => {
    if (closed) return;
    const now = Date.now();
    for (const [c, info] of conns) {
      if (now - info.seen > DEAD_MS) { conns.delete(c); c.close(); announce(); }
      else if (c.open) c.send({ t: "ping" });
    }
    if (up?.open) {
      if (now - upSeen > DEAD_MS) lost();
      else up.send({ t: "ping" });
    }
  }, PING_MS);

  next();

  return {
    send: (g) => {
      if (hub) broadcast({ t: "state", g });
      else if (up?.open) up.send({ t: "state", g });
    },
    // A message that isn't part of the game state. Returns false if nobody could be reached.
    event: (e) => {
      if (hub) { broadcast({ t: "event", e }); return conns.size > 0; }
      if (up?.open) { up.send({ t: "event", e }); return true; }
      return false;
    },
    close: () => { closed = true; clearTimeout(timer); clearInterval(beat); reset(); },
  };
}
