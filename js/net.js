// Live play over WebRTC with PeerJS. The free PeerJS cloud server only introduces the
// browsers to each other; after that the game state flows directly between them.
//
// Star topology: the player who created the game hosts the room (seat 0) and relays every
// update to the other players. Whoever's turn it is changes the game locally and sends the
// whole state; a higher `seq` wins, so a stale copy never overwrites a newer one.

const PEERJS = "https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js";
const RETRY_MS = 3000;
const CONNECT_TIMEOUT_MS = 15000;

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

// cb: { game(), onState(g), onStatus(text), onOnline(seats) }
export async function host(room, cb) {
  const Peer = await loadPeer();
  const conns = new Map(); // DataConnection -> seat
  const claimedKey = `polyglot-tiles-claimed-${room}`;
  const claimed = new Set(JSON.parse(localStorage.getItem(claimedKey) || "[]"));
  let peer = null, closed = false, timer = null;

  const broadcast = (msg, except) => { for (const c of conns.keys()) if (c !== except && c.open) c.send(msg); };
  const announce = () => {
    const online = [0, ...conns.values()];
    cb.onOnline(online);
    broadcast({ t: "online", online });
  };

  // Seat for a newcomer: the seat it asks for if free, else a seat nobody has had yet, else any seat
  // whose player is offline (someone rejoining from a new device). null when every seat is taken.
  const pickSeat = (want) => {
    const n = cb.game().players.length;
    const busy = new Set(conns.values());
    const free = Array.from({ length: n - 1 }, (_, i) => i + 1).filter((s) => !busy.has(s));
    if (free.includes(want)) return want;
    return free.find((s) => !claimed.has(s)) ?? free[0] ?? null;
  };

  const onConnection = (conn) => {
    conn.on("data", (m) => {
      if (closed) return;
      if (m.t === "hello") {
        const seat = pickSeat(m.seat);
        if (seat == null) return conn.send({ t: "full" });
        conns.set(conn, seat);
        claimed.add(seat);
        localStorage.setItem(claimedKey, JSON.stringify([...claimed]));
        conn.send({ t: "welcome", seat, g: cb.game() });
        announce();
      } else if (m.t === "state" && conns.has(conn) && m.g.seq > (cb.game().seq || 0)) {
        cb.onState(m.g);
        broadcast({ t: "state", g: m.g }, conn);
      }
    });
    const drop = () => { if (conns.delete(conn)) announce(); };
    conn.on("close", drop);
    conn.on("error", drop);
  };

  const start = () => {
    if (closed) return;
    cb.onStatus("Opening room…");
    peer = new Peer(room, { debug: 0 });
    peer.on("open", () => cb.onStatus("Room open"));
    peer.on("connection", onConnection);
    peer.on("disconnected", () => { if (!closed && !peer.destroyed) peer.reconnect(); });
    peer.on("error", (e) => {
      if (closed) return;
      // After a reload the server can hold on to our room id for a little while: just retry.
      cb.onStatus(e.type === "unavailable-id" ? "Reopening room…" : "Offline, retrying…");
      peer.destroy();
      clearTimeout(timer);
      timer = setTimeout(start, RETRY_MS);
    });
  };
  start();
  cb.onOnline([0]);

  return {
    send: (g) => broadcast({ t: "state", g }),
    close: () => { closed = true; clearTimeout(timer); peer?.destroy(); },
  };
}

// cb: { game(), seat(), onWelcome(seat, g), onState(g), onStatus(text), onOnline(seats), onFull() }
export async function join(room, cb) {
  const Peer = await loadPeer();
  let peer = null, conn = null, closed = false, timer = null;

  const retry = (status) => {
    if (closed) return;
    cb.onStatus(status);
    cb.onOnline([]);
    clearTimeout(timer);
    timer = setTimeout(start, RETRY_MS);
  };

  const start = () => {
    if (closed) return;
    peer?.destroy();
    cb.onStatus("Connecting…");
    const p = (peer = new Peer({ debug: 0 }));
    p.on("open", () => {
      const c = (conn = p.connect(room, { reliable: true, serialization: "json" }));
      // The host was found but no direct link came up: usually a network or browser that blocks WebRTC.
      const stuck = setTimeout(() => {
        if (c === conn && !c.open) retry("Can't reach the host directly. This network or browser may block peer-to-peer connections; still trying…");
      }, CONNECT_TIMEOUT_MS);
      c.on("open", () => { clearTimeout(stuck); c.send({ t: "hello", seat: cb.seat() }); });
      c.on("data", (m) => {
        if (closed || c !== conn) return;
        if (m.t === "welcome") { cb.onStatus("Connected"); cb.onWelcome(m.seat, m.g); }
        else if (m.t === "state" && m.g.seq > (cb.game()?.seq || 0)) cb.onState(m.g);
        else if (m.t === "online") cb.onOnline(m.online);
        else if (m.t === "full") { closed = true; p.destroy(); cb.onFull(); }
      });
      c.on("close", () => { if (c === conn) retry("Lost the host, reconnecting…"); });
    });
    p.on("error", (e) => {
      if (p !== peer) return;
      retry(e.type === "peer-unavailable" ? "Waiting for the host to open the game…" : "Offline, retrying…");
    });
  };
  start();

  return {
    send: (g) => { if (conn?.open) conn.send({ t: "state", g }); },
    close: () => { closed = true; clearTimeout(timer); peer?.destroy(); },
  };
}
