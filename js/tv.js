// Pantalla general (TV) + motor del juego.
// La TV es la única que decide: los móviles escriben propuestas y "acciones"; la TV las aplica.
import { getDB, isLocalMode } from "./db.js";
import {
  SONGS, COUNTRIES, TEAM_COLORS, TEAM_NAMES, DEFAULT_SETTINGS, MODES, arr, flagHTML, placeText,
  deckFor, shuffle, insertSorted, slotIsCorrect, matchTitle, matchArtist, roomFromURL, escapeHTML,
  handicap, cardsToWinFor, hintText, handicapBadges,
  keepAwake, localBanner,
  VERSION, publishedVersion, updateAndReload, selfUpdate,
} from "./common.js";

const SPIN_MS = 3800;
const $app = document.getElementById("app");
const $overlay = document.getElementById("overlay");
const $toast = document.getElementById("toast");

let db, code, base, state = null;
const processed = new Set();

// ================= Inicio =================
const urlRoom = roomFromURL();
selfUpdate().then((updating) => { if (!updating) renderStart(urlRoom); });

// Cada minuto: ¿se ha publicado una versión nueva? Sin partida en marcha, la tele se actualiza sola.
setInterval(async () => {
  const v = await publishedVersion();
  if (!v || v <= VERSION) return;
  if (!state || state.meta.phase !== "playing") selfUpdate(); // como mucho una vez por versión
  else toast("Hay una versión nueva del juego: al terminar esta partida, la pantalla se actualizará");
}, 60000);

function renderStart(room) {
  $app.innerHTML = `
    <div class="start-screen">
      <div class="logo big">Euro<span>Bongue</span></div>
      <p class="tagline">El juego de líneas temporales con canciones de Eurovisión</p>
      <button class="btn huge" id="go">${room ? `Volver a la partida ${room}` : "Crear partida"}</button>
      ${room ? `<button class="btn ghost" id="new">Crear una partida nueva</button>` : ""}
      <p class="hint">Esta pantalla es la "mesa": muestra las cartas y hace sonar la música.<br>Ponla en la tele o en un ordenador con altavoces.</p>
      <p class="version">versión ${VERSION} · ${SONGS.length} canciones</p>
    </div>`;
  document.getElementById("go").onclick = () => boot(room);
  const n = document.getElementById("new");
  if (n) n.onclick = async () => {
    // la sala anterior se cierra: sus móviles verán "La sala se ha cerrado"
    const d = await getDB();
    if (room && (await d.get(`rooms/${room}/meta`))) await d.remove(`rooms/${room}`);
    boot(null);
  };
}

async function boot(room) {
  unlockAudio(); // el clic del usuario permite que luego suene la música
  keepAwake();
  db = await getDB();
  localBanner(db);
  if (!room || !(await db.get(`rooms/${room}/meta`))) room = await createRoom();
  code = room;
  base = `rooms/${code}`;
  const url = new URL(location.href);
  url.searchParams.set("room", code);
  history.replaceState(null, "", url);
  unsub = db.on(base, (v) => { state = v; onState(); });
  timers.push(setInterval(tick, 250));
  // latido: los móviles saben así que la pantalla sigue abierta
  const beat = () => state && db.update(base, { "meta/alive": Date.now() });
  timers.push(setInterval(beat, 10000));
  // si la pestaña se cierra o se cae la red, Firebase lo marca al momento
  db.onConnected?.((ok) => {
    if (!ok || !base) return;
    db.update(base, { "meta/tvOff": null, "meta/alive": Date.now() });
    db.onDisconnectSet(`${base}/meta/tvOff`, Date.now());
  });
}

let unsub = null;
const timers = [];

// Cierra la sala para todos: la borra de la base de datos y vuelve a la portada.
async function closeRoom() {
  if (!confirm(`¿Cerrar la sala ${code}? Los móviles verán que se ha cerrado.`)) return;
  const old = base;
  timers.splice(0).forEach(clearInterval);
  if (unsub) unsub();
  unsub = null; base = null; state = null;
  stopSong();
  $overlay.className = ""; $overlay.innerHTML = "";
  if (old) await db.onDisconnectSet(`${old}/meta/tvOff`, null).catch(() => {});
  await db.remove(old);
  const url = new URL(location.href);
  url.searchParams.delete("room");
  history.replaceState(null, "", url);
  renderStart(null);
}
window.closeRoom = closeRoom;

async function createRoom() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  let c;
  for (let i = 0; i < 20; i++) {
    c = Array.from({ length: 4 }, () => letters[Math.floor(Math.random() * letters.length)]).join("");
    if (!(await db.get(`rooms/${c}/meta`))) break;
  }
  await db.set(`rooms/${c}`, {
    meta: { created: Date.now(), phase: "lobby", numTeams: 2, catalog: SONGS.length, version: VERSION },
    settings: DEFAULT_SETTINGS,
    teams: TEAM_NAMES.map((name, i) => ({ name, color: TEAM_COLORS[i], tokens: 0 })),
  });
  return c;
}

// ================= Estado =================
function teamsOf(s = state) { return arr(s?.teams); }
function playersOf(s = state) { return Object.entries(s?.players || {}).map(([id, p]) => ({ id, ...p })); }
function settings() { return { ...DEFAULT_SETTINGS, ...(state?.settings || {}) }; }
function timeline(i) { return arr(state.teams?.[i]?.timeline); }

function onState() {
  if (!state) return;
  housekeeping();
  processNextAction();
  syncMusic();
  render();
}

// Anfitrión y capitanes siempre válidos.
function housekeeping() {
  const players = playersOf().sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
  const up = {};
  if (players.length && !players.find((p) => p.id === state.meta.hostId)) up["meta/hostId"] = players[0].id;
  const n = state.meta.numTeams || 2;
  for (let i = 0; i < n; i++) {
    const members = players.filter((p) => p.team === i);
    const cap = state.teams?.[i]?.captain;
    if (members.length && !members.find((p) => p.id === cap)) up[`teams/${i}/captain`] = members[0].id;
    if (!members.length && cap) up[`teams/${i}/captain`] = null;
  }
  if (Object.keys(up).length) db.update(base, up);
}

function processNextAction() {
  const acts = Object.entries(state.actions || {}).sort((a, b) => (a[1].ts || 0) - (b[1].ts || 0));
  const next = acts.find(([k]) => !processed.has(k));
  if (!next) return;
  const [key, a] = next;
  processed.add(key);
  try { handleAction(a); } catch (e) { console.error(e); }
  db.remove(`${base}/actions/${key}`);
}

function isCaptain(pid, team) { return state.teams?.[team]?.captain === pid; }
function playerTeam(pid) { return state.players?.[pid]?.team; }

function handleAction(a) {
  const phase = state.meta.phase;
  const turn = state.turn;
  switch (a.type) {
    case "start":
      if (phase === "lobby" && a.pid === state.meta.hostId) startGame();
      break;
    case "claimCaptain": {
      const t = playerTeam(a.pid);
      if (t != null) db.update(base, { [`teams/${t}/captain`]: a.pid });
      break;
    }
    case "confirm":
      if (phase === "playing" && turn && ["listen", "answer"].includes(turn.stage) && isCaptain(a.pid, turn.team)) resolveTurn();
      break;
    case "skip":
      if (phase === "playing" && turn && ["listen", "answer"].includes(turn.stage) && isCaptain(a.pid, turn.team)) {
        const tokens = state.teams[turn.team].tokens || 0;
        if (tokens >= 1) {
          newCard(turn.team, { [`teams/${turn.team}/tokens`]: tokens - 1 });
          toast(`${state.teams[turn.team].name} gasta 1 token y salta la canción`);
        }
      }
      break;
    case "hostSkip":
      // el anfitrión cambia la canción sin gastar tokens (p. ej. si sale un anuncio)
      if (phase === "playing" && turn && ["spin", "listen", "answer"].includes(turn.stage) && a.pid === state.meta.hostId) hostSkip();
      break;
    case "exchange": {
      const t = playerTeam(a.pid);
      if (phase !== "playing" || t == null || !isCaptain(a.pid, t)) break;
      if (turn && turn.team === t && turn.stage !== "reveal") break; // durante su propio turno, no
      exchange(t);
      break;
    }
    case "next":
      if (phase === "playing" && turn?.stage === "reveal" && (a.pid === state.meta.hostId || isCaptain(a.pid, turn.team))) nextTurn();
      break;
    case "restart":
      if (phase === "finished" && a.pid === state.meta.hostId) restart();
      break;
    case "end":
      if (phase === "playing" && a.pid === state.meta.hostId) finish({ "meta/endedEarly": true });
      break;
  }
}

// ================= Reglas =================
function startGame() {
  const s = settings();
  const n = state.meta.numTeams || 2;
  let deck = shuffle(deckFor(s));
  const up = { "meta/phase": "playing", "meta/winner": null, "meta/endedEarly": null, "meta/catalog": SONGS.length, "meta/version": VERSION, settings: s, flash: null };
  for (let i = 0; i < 4; i++) {
    if (i < n) {
      const c = deck.pop();
      up[`teams/${i}/timeline`] = [c];
      up[`teams/${i}/lastCard`] = c;
      up[`teams/${i}/tokens`] = Math.min(s.maxTokens, s.startTokens + handicap(s, i).tokens);
    } else {
      up[`teams/${i}/timeline`] = null;
    }
  }
  // solo juegan los equipos que tienen alguien (si no, nadie podría responder en su turno)
  const withPlayers = new Set(playersOf().map((p) => p.team));
  let order = Array.from({ length: n }, (_, i) => i).filter((i) => withPlayers.has(i));
  if (!order.length) order = Array.from({ length: n }, (_, i) => i);
  const first = Math.floor(Math.random() * order.length); // posición en `order`
  up.game = { deck, order, turnIdx: first, turnNo: 0 };
  up.turn = null;
  db.update(base, up).then(() => newCard(order[first], {}, deck, 0));
}

// Saca una carta nueva para `team` (turno nuevo, salto o canción no disponible).
function newCard(team, extra = {}, deck = arr(state.game.deck), turnNo = state.game.turnNo || 0) {
  if (!deck.length) { finish(extra); return; }
  deck = deck.slice();
  const card = deck.pop();
  // pista del handicap: fija o una al azar en cada turno
  let hint = handicap(settings(), team).hint;
  if (hint === "random") hint = ["country", "artist", "title"][Math.floor(Math.random() * 3)];
  db.update(base, {
    ...extra,
    "game/deck": deck,
    "game/turnNo": turnNo + 1,
    turn: { team, card, stage: "spin", turnNo: turnNo + 1, left: null, ytIndex: 0, hint: hint === "none" ? null : hint },
  });
}

function resolveTurn(timeout = false) {
  const turn = state.turn;
  const s = settings();
  const team = state.teams[turn.team];
  const tl = timeline(turn.team);
  const song = SONGS[turn.card];
  let slot = turn.choice?.slot;
  let placed = false;

  if (slot == null && timeout) {
    // sin elección del capitán: la posición más votada por el equipo
    const votes = {};
    for (const v of Object.values(turn.proposals || {})) votes[v] = (votes[v] || 0) + 1;
    const best = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
    if (best) slot = Number(best[0]);
  }
  placed = slotIsCorrect(tl, slot, turn.card);

  const g = turn.guess || {};
  const h = handicap(s, turn.team);
  // lo que da la pista cuenta como acertado
  const countryOk = g.country === song.cc || turn.hint === "country";
  const titleOk = matchTitle(g.title, song.title) || turn.hint === "title";
  const artistOk = matchArtist(g.artist, song.artist) || turn.hint === "artist";
  let gain = 0;
  const notes = [];
  if (h.expert && placed && !countryOk) {
    placed = false;
    notes.push("Modo experto: el año estaba bien, pero hacía falta acertar también el país");
  }
  if (countryOk && (titleOk || artistOk)) {
    gain += 1; notes.push("+1 token por país y " + (titleOk ? "título" : "cantante"));
    if (song.place === 0) { gain += 1; notes.push("+1 token extra: ¡era una nul points!"); }
  }
  if (turn.winnerBet) {
    if (song.place === 1) { gain += 1; notes.push("+1 token: ¡sí fue ganadora!"); }
    else { gain -= 1; notes.push("−1 token: no fue la ganadora"); }
  }
  const before = team.tokens || 0;
  const tokens = Math.max(0, Math.min(s.maxTokens, before + gain));
  if (before + gain > s.maxTokens) notes.push(`Máximo ${s.maxTokens} tokens`);

  const newTl = placed ? insertSorted(tl, turn.card) : tl;
  const up = {
    [`teams/${turn.team}/tokens`]: tokens,
    "turn/stage": "reveal",
    "turn/left": null,
    "turn/wait": null,
    "turn/result": { placed, slot: slot ?? null, countryOk, titleOk, artistOk, delta: tokens - before, notes, timeout },
  };
  if (placed) { up[`teams/${turn.team}/timeline`] = newTl; up[`teams/${turn.team}/lastCard`] = turn.card; }
  if (newTl.length >= cardsToWinFor(s, turn.team)) up["meta/winner"] = turn.team;
  db.update(base, up);
}

function nextTurn() {
  if (state.meta.winner != null) { finish(); return; }
  const g = state.game;
  const order = arr(g.order);
  const withPlayers = new Set(playersOf().map((p) => p.team));
  let turnIdx = (g.turnIdx + 1) % order.length;
  for (let k = 0; k < order.length && !withPlayers.has(order[turnIdx]); k++) turnIdx = (turnIdx + 1) % order.length;
  db.update(base, { "game/turnIdx": turnIdx }).then(() => newCard(order[turnIdx]));
}

function hostSkip() {
  const turn = state.turn;
  if (!turn) return;
  newCard(turn.team);
  toast("Canción cambiada por el anfitrión");
}
window.hostSkip = () => {
  const t = state?.turn;
  if (state?.meta?.phase === "playing" && t && ["spin", "listen", "answer"].includes(t.stage)) hostSkip();
};

function exchange(t) {
  const s = settings();
  const team = state.teams[t];
  if ((team.tokens || 0) < s.exchangeCost) return;
  const deck = arr(state.game.deck).slice();
  if (!deck.length) return;
  const card = deck.pop();
  const tl = insertSorted(timeline(t), card);
  const up = {
    "game/deck": deck,
    [`teams/${t}/tokens`]: team.tokens - s.exchangeCost,
    [`teams/${t}/timeline`]: tl,
    [`teams/${t}/lastCard`]: card,
    flash: { type: "exchange", team: t, card, ts: Date.now() },
  };
  const won = tl.length >= cardsToWinFor(s, t);
  if (won) up["meta/winner"] = t;
  db.update(base, up);
  if (won && state.turn?.stage !== "reveal") setTimeout(() => finish(), 6000);
}

function finish(extra = {}) {
  let winner = state.meta.winner;
  if (winner == null) {
    // se acabó la baraja: gana quien tenga más cartas (desempata por tokens)
    const n = state.meta.numTeams || 2;
    const ranking = Array.from({ length: n }, (_, i) => i)
      .sort((a, b) => timeline(b).length - timeline(a).length || (state.teams[b].tokens || 0) - (state.teams[a].tokens || 0));
    winner = ranking[0];
  }
  db.update(base, { ...extra, "meta/phase": "finished", "meta/winner": winner, "turn/stage": "done", "turn/left": null, "turn/wait": null });
}

function restart() {
  const up = { "meta/phase": "lobby", "meta/winner": null, "meta/endedEarly": null, game: null, turn: null, flash: null };
  for (let i = 0; i < 4; i++) { up[`teams/${i}/timeline`] = null; up[`teams/${i}/tokens`] = 0; up[`teams/${i}/lastCard`] = null; }
  db.update(base, up);
}

// ================= Reloj =================
let clock = { key: null, end: 0, lastLeft: null };
function tick() {
  if (!state || state.meta.phase !== "playing" || !state.turn) return;
  const t = state.turn;
  const key = `${t.turnNo}:${t.stage}`;
  const s = settings();
  if (clock.key !== key) {
    const dur = t.stage === "spin" ? SPIN_MS / 1000 : t.stage === "listen" ? s.listenSeconds : t.stage === "answer" ? s.answerSeconds : 0;
    const left = t.left != null && t.stage !== "spin" ? t.left : dur; // si la TV se recarga, continúa
    clock = { key, end: Date.now() + left * 1000, lastLeft: null, waitSince: 0 };
  }
  if (!["spin", "listen", "answer"].includes(t.stage)) return;
  // Primera fase con música: esperamos a que suene la canción (no los anuncios ni la carga).
  const firstMusicStage = s.listenSeconds > 0 ? "listen" : "answer";
  if (t.stage === firstMusicStage) {
    const full = t.stage === "listen" ? s.listenSeconds : s.answerSeconds;
    const resumed = t.left != null && t.left < full && !t.wait; // la TV se recargó con el reloj ya en marcha
    if (!resumed && !musicStartedFor(t.card)) {
      if (!clock.waitSince) clock.waitSince = Date.now();
      if (Date.now() - clock.waitSince < MAX_WAIT_MS) {
        clock.end = Date.now() + full * 1000;
        if (!t.wait || t.left !== full) db.update(base, { "turn/wait": true, "turn/left": full });
        return;
      }
      toast("La canción tarda en cargar: empieza la cuenta atrás igualmente");
      markStarted(t.card);
    }
    if (t.wait) db.update(base, { "turn/wait": null });
  }
  const left = Math.max(0, Math.ceil((clock.end - Date.now()) / 1000));
  if (t.stage !== "spin" && left !== clock.lastLeft) {
    clock.lastLeft = left;
    if (t.left !== left) db.update(base, { "turn/left": left });
  }
  if (Date.now() >= clock.end && clock.key === key) {
    clock.key = key + ":done";
    if (t.stage === "spin") {
      if (s.listenSeconds > 0) db.update(base, { "turn/stage": "listen", "turn/left": s.listenSeconds });
      else db.update(base, { "turn/stage": "answer", "turn/left": s.answerSeconds });
    } else if (t.stage === "listen") {
      db.update(base, { "turn/stage": "answer", "turn/left": s.answerSeconds });
    } else if (t.stage === "answer") {
      resolveTurn(true);
    }
  }
}

// ================= Música =================
// 1) Previsualización de iTunes (30 s, sin anuncios, en bucle).
// 2) Si no hay o falla: YouTube con el vídeo tapado (puede tener anuncios: la cuenta atrás espera).
const MAX_WAIT_MS = 45000; // como mucho esperamos esto a que empiece a sonar
const SILENT = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=";
const audio = new Audio();
audio.preload = "auto";
audio.loop = true;
let player = null, playerReady = false, ytQueue = null, nowPlaying = null, muted = false, startedCard = null;

function musicStartedFor(card) { return startedCard === card; }
function markStarted(card) { startedCard = card; }

function unlockAudio() {
  // Este clic del usuario desbloquea el sonido para el resto de la partida.
  audio.src = SILENT;
  audio.play().catch(() => {});
  if (window.YT && window.YT.Player) { createPlayer(); return; }
  window.onYouTubeIframeAPIReady = createPlayer;
  const s = document.createElement("script");
  s.src = "https://www.youtube.com/iframe_api";
  document.head.appendChild(s);
}

function createPlayer() {
  if (player) return;
  player = new YT.Player("yt", {
    width: 240, height: 135,
    playerVars: { controls: 0, disablekb: 1, modestbranding: 1, rel: 0, playsinline: 1, fs: 0, iv_load_policy: 3 },
    events: {
      onReady: () => { playerReady = true; if (ytQueue != null) { const i = ytQueue; ytQueue = null; playYT(i); } },
      onError: onYTError,
    },
  });
}

function playSong(card) {
  stopSong();
  const song = SONGS[card];
  nowPlaying = { card, src: song.pv ? "pv" : "yt", idx: 0, fresh: false, ytFrom: null };
  placeMusicBox();
  if (song.pv) playPreview(song.pv); else playYT(0);
}

function playPreview(url) {
  audio.src = url;
  audio.muted = muted;
  audio.play().catch((e) => {
    if (e.name === "NotAllowedError") toast("El navegador ha bloqueado el sonido: pulsa 🔊 abajo a la derecha");
    else onPreviewError();
  });
}

audio.addEventListener("playing", () => {
  if (nowPlaying?.src === "pv" && audio.src !== SILENT) markStarted(nowPlaying.card);
});
audio.addEventListener("error", () => { if (nowPlaying?.src === "pv" && audio.src !== SILENT) onPreviewError(); });

async function onPreviewError() {
  const np = nowPlaying;
  if (!np || np.src !== "pv") return;
  const song = SONGS[np.card];
  if (!np.fresh && song.it) {
    // la URL guardada pudo cambiar: pedimos la actual a iTunes
    np.fresh = true;
    try {
      const r = await fetch(`https://itunes.apple.com/lookup?id=${song.it}&country=${song.st || "es"}`);
      const url = (await r.json()).results?.[0]?.previewUrl;
      if (url && nowPlaying === np) { playPreview(url); return; }
    } catch (e) { /* seguimos con YouTube */ }
  }
  if (nowPlaying !== np) return;
  np.src = "yt";
  playYT(0);
}

function playYT(idx) {
  if (!nowPlaying) return;
  nowPlaying.src = "yt";
  nowPlaying.idx = idx;
  nowPlaying.ytFrom = null;
  if (!playerReady) { ytQueue = idx; return; }
  player.loadVideoById({ videoId: SONGS[nowPlaying.card].yt[idx], startSeconds: settings().startOffset });
  if (muted) player.mute(); else player.unMute();
  player.setVolume(100);
}

// YouTube: damos la canción por empezada cuando el vídeo avanza de verdad
// (durante un anuncio el tiempo del vídeo no se mueve).
setInterval(() => {
  const np = nowPlaying;
  if (!np || np.src !== "yt" || !playerReady || startedCard === np.card) return;
  if (player.getPlayerState?.() !== 1) return;
  const vid = player.getVideoData?.()?.video_id;
  if (vid !== SONGS[np.card].yt[np.idx]) return;
  const time = player.getCurrentTime?.() || 0;
  if (np.ytFrom == null) np.ytFrom = time;
  else if (time - np.ytFrom >= 1) markStarted(np.card);
}, 500);

function stopSong() {
  nowPlaying = null;
  ytQueue = null;
  audio.pause();
  if (playerReady) player.stopVideo();
  placeMusicBox();
}

function onYTError() {
  const np = nowPlaying;
  if (!np || np.src !== "yt") return;
  const song = SONGS[np.card];
  if (np.idx + 1 < song.yt.length) { playYT(np.idx + 1); return; }
  // no hay forma de que suene: carta nueva gratis
  const t = state.turn;
  if (t && t.card === np.card && ["listen", "answer"].includes(t.stage)) {
    toast("Esa canción no se puede reproducir. ¡Carta nueva gratis!");
    newCard(t.team);
  }
}

let musicKey = null;
function syncMusic() {
  const t = state.turn;
  const playing = state.meta.phase === "playing" && t && ["listen", "answer", "reveal"].includes(t.stage);
  const key = playing ? `${t.turnNo}:${t.card}` : null;
  if (key === musicKey) return;
  musicKey = key;
  if (key) playSong(t.card); else stopSong();
}

// para depurar desde la consola
window.ebDebug = () => ({
  now: nowPlaying, started: startedCard,
  audio: { src: audio.src.slice(0, 80), paused: audio.paused, time: audio.currentTime, muted: audio.muted },
  yt: { ready: playerReady, state: player?.getPlayerState?.(), video: player?.getVideoData?.()?.title, time: player?.getCurrentTime?.() },
});

// La caja de música (con el vídeo tapado) se coloca sobre el hueco reservado en la cabecera.
function placeMusicBox() {
  const box = document.getElementById("ytBox");
  const slot = document.getElementById("musicSlot");
  if (!slot || !nowPlaying) { box.style.visibility = "hidden"; return; }
  box.hidden = false;
  const r = slot.getBoundingClientRect();
  Object.assign(box.style, { visibility: "visible", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
}
window.addEventListener("resize", () => placeMusicBox());

window.toggleMute = () => {
  muted = !muted;
  audio.muted = muted;
  if (nowPlaying?.src === "pv" && audio.paused && !muted) audio.play().catch(() => {});
  if (playerReady) muted ? player.mute() : player.unMute();
  render();
};

window.endGame = () => {
  if (state?.meta?.phase === "playing" && confirm("¿Terminar la partida ahora? Gana el equipo con más cartas.")) finish({ "meta/endedEarly": true });
};

// ================= Pintar =================
function qrSVG(text) {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
}

function joinURL() {
  const u = new URL("play.html", location.href);
  u.search = `?room=${code}` + (isLocalMode() && new URLSearchParams(location.search).has("local") ? "&local" : "");
  return u.toString();
}

function render() {
  if (!state) return;
  const phase = state.meta.phase;
  if (phase === "lobby") renderLobby();
  else renderGame();
  renderOverlay();
  renderFlash();
  placeMusicBox();
}

function renderLobby() {
  const n = state.meta.numTeams || 2;
  const players = playersOf();
  const url = joinURL();
  $app.innerHTML = `
    <div class="lobby">
      <div class="lobby-left">
        <div class="logo">Euro<span>Bongue</span></div>
        <div class="qr">${qrSVG(url)}</div>
        <div class="code-label">Escanea para unirte · Sala <b>${code}</b></div>
        <div class="url">${escapeHTML(url.replace(/^https?:\/\//, ""))}</div>
      </div>
      <div class="lobby-right">
        <h2>Equipos</h2>
        <div class="lobby-teams n${n}">
          ${teamsOf().slice(0, n).map((t, i) => `
            <div class="lobby-team" style="--c:${t.color}">
              <h3>${escapeHTML(t.name)}</h3>
              ${handicapBadges(settings(), i).map((b) => `<span class="hc-badge">${b}</span>`).join("")}
              <ul>${players.filter((p) => p.team === i).map((p) => `
                <li>${p.id === t.captain ? "⭐ " : ""}${escapeHTML(p.name)}${p.id === state.meta.hostId ? " <small>(anfitrión)</small>" : ""}</li>`).join("") || `<li class="empty">Esperando jugadores…</li>`}
              </ul>
            </div>`).join("")}
        </div>
        <div class="lobby-info">
          <div><b>Modo:</b> ${escapeHTML(modeLabel())} · <b>${deckFor(settings()).length}</b> canciones</div>
          <div><b>Para ganar:</b> ${settings().cardsToWin} cartas</div>
          <p class="hint">El primero en unirse es el anfitrión: configura la partida y la empieza desde su móvil.</p>
        </div>
        <button class="btn ghost small close-room" onclick="closeRoom()">Cerrar sala</button>
      </div>
    </div>
    ${muteButton()}`;
}

function modeLabel() {
  const s = settings();
  return s.mode === "decade" ? `Años ${String(s.decade).slice(2)}` : MODES[s.mode];
}

function muteButton() {
  return `<button class="mute" onclick="toggleMute()" title="Sonido">${muted ? "🔇" : "🔊"}</button>`;
}

function endButton() {
  const t = state.turn;
  const canSkip = state.meta.phase === "playing" && t && ["spin", "listen", "answer"].includes(t.stage);
  return `<div class="tv-tools">
    ${canSkip ? `<button class="end-btn skip" onclick="hostSkip()" title="Cambiar esta canción por otra">⏭ Saltar canción</button>` : ""}
    <button class="end-btn" onclick="endGame()" title="Terminar partida">⏹ Terminar</button>
  </div>`;
}

function cardHTML(id, extra = "") {
  const s = SONGS[id];
  return `<div class="card ${extra}" title="${escapeHTML(s.artist)} – ${escapeHTML(s.title)}">
    <div class="card-year">${s.year}</div>
    ${flagHTML(s.cc)}
    <div class="card-artist">${escapeHTML(s.artist)}</div>
    <div class="card-title">${escapeHTML(s.title)}</div>
  </div>`;
}

function renderGame() {
  const n = state.meta.numTeams || 2;
  const s = settings();
  const t = state.turn;
  const active = t?.team;
  const stageText = !t ? "" : {
    spin: "Sacando carta…",
    listen: t.wait ? "Cargando la canción…" : "¡Escuchad!",
    answer: "¡A colocar la carta!",
    reveal: "Resultado",
    done: "Fin de la partida",
  }[t.stage] || "";
  const left = t?.left;
  const total = t?.stage === "listen" ? s.listenSeconds : s.answerSeconds;
  $app.innerHTML = `
    <header class="tv-head">
      <div class="logo small">Euro<span>Bongue</span></div>
      <div class="turn-info" style="--c:${active != null ? state.teams[active].color : "#fff"}">
        ${t && state.meta.phase === "playing" ? `<span class="who">Turno de <b>${escapeHTML(state.teams[active].name)}</b></span><span class="stage">${stageText}</span>${t.hint && ["listen", "answer"].includes(t.stage) ? `<span class="tv-hint">💡 ${escapeHTML(hintText(SONGS[t.card], t.hint))}</span>` : ""}` : ""}
      </div>
      <div class="music-slot" id="musicSlot"></div>
      ${t?.wait && ["listen", "answer"].includes(t.stage) ? waitHTML() : left != null && ["listen", "answer"].includes(t?.stage) ? timerHTML(left, total, t.stage) : `<div class="timer-ph"></div>`}
      <div class="head-right">
        <div class="deck-count">🂠 ${arr(state.game?.deck).length}</div>
        <div class="mini-qr">${qrSVG(joinURL())}<span>${code}</span></div>
      </div>
    </header>
    <main class="teams n${n}" style="--n:${n};--cols:${Math.max(8, s.cardsToWin + 1)}">
      ${teamsOf().slice(0, n).map((team, i) => teamRow(team, i, i === active)).join("")}
    </main>
    ${endButton()}${muteButton()}`;
}

function waitHTML() {
  return `<div class="timer wait"><span>⏳</span><small>cargando</small></div>`;
}

function timerHTML(left, total, stage) {
  const pct = total ? left / total : 0;
  const R = 34, C = 2 * Math.PI * R;
  return `<div class="timer ${stage} ${left <= 10 && stage === "answer" ? "urgent" : ""}">
    <svg viewBox="0 0 80 80"><circle cx="40" cy="40" r="${R}" class="bg"/><circle cx="40" cy="40" r="${R}" class="fg" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct)}"/></svg>
    <span>${left}</span><small>${stage === "listen" ? "escucha" : "seg"}</small>
  </div>`;
}

function teamRow(team, i, isActive) {
  const s = settings();
  const tl = arr(team.timeline);
  const t = state.turn;
  const showGhost = isActive && t && ["listen", "answer"].includes(t.stage);
  const slot = t?.choice?.slot;
  const cards = tl.map((id) => cardHTML(id, t?.stage === "reveal" && isActive && t.result?.placed && id === t.card ? "new" : ""));
  if (showGhost && slot != null && slot <= tl.length) cards.splice(slot, 0, `<div class="card ghost"><div class="q">?</div></div>`);
  const tokens = team.tokens || 0;
  return `
    <section class="team-row ${isActive ? "active" : ""}" style="--c:${team.color}">
      <div class="team-head">
        <h3>${escapeHTML(team.name)}</h3>
        ${handicapBadges(s, i).map((b) => `<span class="hc-badge">${b}</span>`).join("")}
        <div class="score"><b>${tl.length}</b>/${cardsToWinFor(s, i)}</div>
        <div class="progress"><i style="width:${Math.min(100, (tl.length / cardsToWinFor(s, i)) * 100)}%"></i></div>
        <div class="tokens" title="Tokens">${Array.from({ length: s.maxTokens }, (_, k) => `<i class="${k < tokens ? "on" : ""}"></i>`).join("")}</div>
      </div>
      <div class="timeline">${cards.join("")}</div>
    </section>`;
}

let overlayKey = null;
function renderOverlay() {
  const t = state.turn;
  const phase = state.meta.phase;
  let key = null;
  if (phase === "finished") key = "finished";
  else if (phase === "playing" && t?.stage === "spin") key = `spin:${t.turnNo}`;
  else if (phase === "playing" && t?.stage === "reveal") key = `reveal:${t.turnNo}`;
  if (key === overlayKey) return;
  overlayKey = key;
  if (!key) { $overlay.innerHTML = ""; $overlay.className = ""; return; }
  if (key.startsWith("spin")) showSpin();
  else if (key.startsWith("reveal")) showReveal();
  else showFinished();
}

function showSpin() {
  const ccs = Object.keys(COUNTRIES);
  const N = 36, stop = 31;
  const items = Array.from({ length: N }, (_, i) => {
    if (i === stop) return `<div class="spin-card final"><div class="logo tiny">Euro<span>Bongue</span></div><div class="q">?</div></div>`;
    const cc = ccs[Math.floor(Math.random() * ccs.length)];
    const yr = 1956 + Math.floor(Math.random() * 70);
    return `<div class="spin-card">${flagHTML(cc)}<div class="card-year">${i % 3 ? "????" : yr}</div></div>`;
  }).join("");
  const team = state.teams[state.turn.team];
  $overlay.className = "show";
  $overlay.innerHTML = `
    <div class="spin-modal" style="--c:${team.color}">
      <h2>Carta para <b>${escapeHTML(team.name)}</b></h2>
      <div class="spin-window"><div class="spin-strip" id="strip">${items}</div><div class="spin-marker"></div></div>
    </div>`;
  const strip = document.getElementById("strip");
  requestAnimationFrame(() => {
    const card = strip.children[0];
    const w = card.getBoundingClientRect().width + 16; // ancho + margen
    const win = strip.parentElement.getBoundingClientRect().width;
    const target = stop * w - (win / 2 - w / 2) + 8;
    strip.style.transition = `transform ${SPIN_MS / 1000 - 0.8}s cubic-bezier(.1,.7,.15,1)`;
    strip.style.transform = `translateX(-${target}px)`;
    setTimeout(() => strip.children[stop].classList.add("pop"), SPIN_MS - 700);
  });
}

function showReveal() {
  const t = state.turn;
  const r = t.result || {};
  const song = SONGS[t.card];
  const team = state.teams[t.team];
  const ok = (b) => (b ? "✅" : "❌");
  const g = t.guess || {};
  $overlay.className = "show reveal-mode";
  $overlay.innerHTML = `
    <div class="reveal ${r.placed ? "good" : "bad"}" style="--c:${team.color}">
      <div class="reveal-card">
        <div class="card-year">${song.year}</div>
        ${flagHTML(song.cc, "flag big")}
        <div class="country">${COUNTRIES[song.cc]}</div>
        <div class="card-artist">${escapeHTML(song.artist)}</div>
        <div class="card-title">«${escapeHTML(song.title)}»</div>
        <div class="place">${placeText(song)}</div>
      </div>
      <div class="reveal-info">
        <h2>${r.placed ? "¡Bien colocada!" : r.timeout && r.slot == null ? "¡Se acabó el tiempo!" : "¡Fallo!"}</h2>
        <p class="team-name">${escapeHTML(team.name)}</p>
        <ul class="checks">
          <li>${ok(r.countryOk)} País${g.country ? `: ${COUNTRIES[g.country] || g.country}` : ""}</li>
          <li>${ok(r.titleOk)} Título${g.title ? `: «${escapeHTML(g.title)}»` : ""}</li>
          <li>${ok(r.artistOk)} Cantante${g.artist ? `: ${escapeHTML(g.artist)}` : ""}</li>
          ${t.winnerBet ? `<li>${ok(song.place === 1)} Apostó a que fue ganadora</li>` : ""}
        </ul>
        ${(r.notes || []).length ? `<div class="notes">${arr(r.notes).map((x) => `<div>${escapeHTML(x)}</div>`).join("")}</div>` : ""}
        ${state.meta.winner != null ? `<div class="winner-soon">🏆 ¡${escapeHTML(state.teams[state.meta.winner].name)} llega a ${cardsToWinFor(settings(), state.meta.winner)} cartas!</div>` : ""}
        <p class="hint">El anfitrión o el capitán pasa al siguiente turno desde el móvil</p>
      </div>
    </div>`;
}

function showFinished() {
  const w = state.meta.winner;
  const team = state.teams[w];
  const n = state.meta.numTeams || 2;
  const ranking = Array.from({ length: n }, (_, i) => i).sort((a, b) => timeline(b).length - timeline(a).length);
  $overlay.className = "show";
  $overlay.innerHTML = `
    <div class="finished" style="--c:${team.color}">
      <div class="confetti">${Array.from({ length: 60 }, () => `<i style="left:${Math.random() * 100}%;animation-delay:${Math.random() * 3}s;background:${TEAM_COLORS[Math.floor(Math.random() * 4)]}"></i>`).join("")}</div>
      <div class="douze">12 points go to…</div>
      <h1>${escapeHTML(team.name)}</h1>
      ${state.meta.endedEarly ? `<p class="hint">Partida terminada antes de tiempo</p>` : ""}
      <ol>${ranking.map((i) => `<li style="--c:${state.teams[i].color}"><b>${escapeHTML(state.teams[i].name)}</b> · ${timeline(i).length} cartas · ${state.teams[i].tokens || 0} tokens</li>`).join("")}</ol>
      <p class="hint">El anfitrión puede empezar otra partida desde su móvil</p>
      <button class="btn ghost small close-room" onclick="closeRoom()">Cerrar sala</button>
    </div>`;
}

let flashTs = 0;
function renderFlash() {
  const f = state.flash;
  if (!f || f.ts === flashTs) return;
  flashTs = f.ts;
  if (Date.now() - f.ts > 10000) return;
  if (f.type === "exchange") {
    const s = SONGS[f.card];
    toast(`${state.teams[f.team].name} canjea ${settings().exchangeCost} tokens por una carta: ${s.year} · ${s.artist}`);
  }
}

let toastTimer;
function toast(msg) {
  $toast.textContent = msg;
  $toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($toast.hidden = true), 5000);
}
