// Pantalla del móvil de cada jugador.
import { getDB } from "./db.js";
import {
  SONGS, COUNTRIES, ALL_COUNTRIES, DEFAULT_SETTINGS, MODES, arr, flagHTML, placeText, deckFor,
  roomFromURL, escapeHTML, keepAwake, localBanner,
  VERSION, updateAndReload, selfUpdate,
  HINTS, handicap, cardsToWinFor, hintText, handicapBadges,
} from "./common.js";

const $app = document.getElementById("app");
const $toast = document.getElementById("toast");
const params = new URLSearchParams(location.search);
let db, code = roomFromURL(), base, state = null, pid = null;

// ---------- utilidades de pintado sin perder lo que se está escribiendo ----------
function section(id, html) {
  let el = document.getElementById(id);
  if (!el) return;
  if (el._html !== html) { el.innerHTML = html; el._html = html; }
}
function layout(name, html) {
  if ($app.dataset.layout !== name) { $app.innerHTML = html; $app.dataset.layout = name; }
}
const settings = () => ({ ...DEFAULT_SETTINGS, ...(state?.settings || {}) });
const me = () => state?.players?.[pid];
const myTeam = () => me()?.team;
const isHost = () => state?.meta?.hostId === pid;
const isCaptainOf = (t) => state?.teams?.[t]?.captain === pid;
const team = (i) => state.teams[i];
const tl = (i) => arr(state.teams?.[i]?.timeline);

function act(type, extra = {}) {
  return db.push(`${base}/actions`, { type, pid, ts: Date.now(), ...extra });
}

// ---------- arranque ----------
init();
const LAST_ROOM = "eurobongue-lastroom";

async function init() {
  if (await selfUpdate()) return;
  db = await getDB();
  localBanner(db);
  watchConnection();
  if (!code) { renderCodeEntry(); return; }
  base = `rooms/${code}`;
  let exists;
  try { exists = await withTimeout(db.get(`${base}/meta`), 10000); }
  catch { renderCodeEntry("No se puede conectar. Revisa la conexión a internet y vuelve a intentarlo.", code); return; }
  if (!exists) {
    if (localStorage.getItem(LAST_ROOM) === code) localStorage.removeItem(LAST_ROOM);
    renderCodeEntry(`No hay ninguna sala abierta con el código ${code}. Mira el código en la pantalla de juego.`);
    return;
  }
  pid = localStorage.getItem(pidKey());
  db.on(base, (v) => { state = v; render(); });
  setInterval(() => state && render(), 3000); // revisa si la pantalla sigue viva
  document.addEventListener("click", keepAwake, { once: true });
}

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
}

function pidKey() { return `eurobongue-pid-${code}${params.get("p") || ""}`; }

// URL de play.html para otra sala (o ninguna), manteniendo el modo local de pruebas
function playURL(room) {
  const u = new URL("play.html", location.href);
  if (room) u.searchParams.set("room", room);
  if (params.has("local")) u.searchParams.set("local", "");
  if (params.get("p")) u.searchParams.set("p", params.get("p"));
  return u.toString().replace("local=&", "local&").replace(/local=$/, "local");
}

function renderCodeEntry(err = "", prefill = "") {
  $app.dataset.layout = "code";
  // sin sala válida, la dirección deja de llevar el código viejo
  if (code && !prefill) history.replaceState(null, "", playURL(null));
  const last = localStorage.getItem(LAST_ROOM);
  $app.innerHTML = `
    <div class="screen center">
      <div class="logo big">Euro<span>Bongue</span></div>
      ${err ? `<p class="error">${escapeHTML(err)}</p>` : ""}
      <p>Escanea con la cámara el QR de la pantalla de juego, o escribe aquí el código de 4 letras que aparece junto al QR.</p>
      <form id="f" class="stack">
        <input id="c" maxlength="4" placeholder="CÓDIGO" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" class="code-input" value="${escapeHTML(prefill)}">
        <button class="btn huge" id="go" disabled>Entrar</button>
      </form>
      ${last && last !== code ? `<button class="btn ghost" id="last">Volver a la sala ${escapeHTML(last)}</button>` : ""}
      <p class="hint">¿No tienes código? Abre la pantalla de juego en la tele o el ordenador: allí se crea la sala.</p>
      <a class="btn ghost small" href="index.html" style="text-decoration:none">Inicio</a>
    </div>`;
  const inp = document.getElementById("c"), go = document.getElementById("go");
  const clean = () => inp.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
  const upd = () => { inp.value = clean(); go.disabled = inp.value.length !== 4; };
  inp.oninput = upd; upd();
  document.getElementById("f").onsubmit = (e) => {
    e.preventDefault();
    if (clean().length === 4) location.href = playURL(clean());
  };
  const l = document.getElementById("last");
  if (l) l.onclick = () => (location.href = playURL(last));
}

// ---------- salir de la sala ----------
async function leaveRoom() {
  const inGame = state?.meta?.phase === "playing";
  if (!confirm(inGame ? "¿Salir de la partida? Tu equipo sigue jugando sin ti." : "¿Salir de la sala?")) return;
  if (pid && state?.players?.[pid]) await db.remove(`${base}/players/${pid}`).catch(() => {});
  localStorage.removeItem(pidKey());
  localStorage.removeItem(LAST_ROOM);
  location.href = playURL(null);
}
const leaveBtn = () => `<button class="btn ghost small leave" id="leave">Salir de la sala</button>`;
function bindLeave() { const b = document.getElementById("leave"); if (b) b.onclick = leaveRoom; }

// ---------- conexión y pantalla de juego ----------
let online = true, offlineSince = 0;
function watchConnection() {
  db.onConnected?.((ok) => {
    online = ok;
    offlineSince = ok ? 0 : offlineSince || Date.now();
    setTimeout(showNetbar, ok ? 0 : 3000);
  });
}
function showNetbar() {
  let bar = document.getElementById("netbar");
  const bad = !online && offlineSince && Date.now() - offlineSince >= 2500;
  if (bad && !bar) {
    bar = document.createElement("div");
    bar.id = "netbar"; bar.className = "netbar";
    bar.textContent = "Sin conexión a internet · reconectando…";
    document.body.appendChild(bar);
  }
  if (!bad && bar) bar.remove();
}

// La tele escribe meta/alive cada 10 s y meta/tvOff si se cierra.
let aliveSeen = { v: undefined, at: Date.now() };
function tvGone() {
  const m = state.meta;
  if (m.alive !== aliveSeen.v) aliveSeen = { v: m.alive, at: Date.now() };
  if (m.tvOff) return true;
  if (m.alive == null) return false; // pantalla de una versión sin latido
  return Date.now() - aliveSeen.at > 70000;
}

// ---------- render principal ----------
function render() {
  if (!state || !state.meta) {
    localStorage.removeItem(LAST_ROOM);
    localStorage.removeItem(pidKey());
    renderCodeEntry(`La sala ${code} se ha cerrado. Para seguir jugando, entra en la sala nueva con su código.`);
    return;
  }
  const tvVersion = state.meta.version || 0;
  if (tvVersion !== VERSION) {
    // la tele y este móvil tienen versiones distintas del juego
    const tvOld = tvVersion < VERSION;
    layout("outdated" + tvOld, tvOld
      ? `<div class="screen center"><h2>La pantalla tiene una versión antigua</h2>
         <p class="hint">Recargad la página de la tele. Si sigue igual, cerradla y abridla otra vez.</p>
         <p class="hint">Versión de la tele: ${tvVersion || "antigua"} · este móvil: ${VERSION}</p></div>`
      : `<div class="screen center"><h2>Hay una versión nueva del juego</h2>
         <p class="hint">Actualiza para tener las mismas canciones que la pantalla.</p>
         <button class="btn huge" id="upd">Actualizar</button></div>`);
    const u = document.getElementById("upd");
    if (u) u.onclick = () => updateAndReload();
    return;
  }
  if (!pid || !me()) { renderJoin(); return; }
  localStorage.setItem(LAST_ROOM, code);
  if (tvGone()) {
    layout("tvgone", `
      <div class="screen center">
        <div class="logo">Euro<span>Bongue</span></div>
        <h2>La pantalla de juego no está conectada</h2>
        <p>Puede que se haya cerrado, que esté recargando o que haya perdido internet.</p>
        <p class="hint">Si se vuelve a abrir la sala <b>${code}</b> (en la tele: "Volver a la partida ${code}"), seguiréis donde lo dejasteis. Esta pantalla se actualiza sola.</p>
        ${leaveBtn()}
      </div>`);
    bindLeave();
    return;
  }
  const phase = state.meta.phase;
  if (phase === "lobby") renderLobby();
  else if (phase === "finished") renderFinished();
  else renderGame();
}

// ---------- unirse ----------
let joinTeam = null;
function renderJoin() {
  const n = state.meta.numTeams || 2;
  const players = Object.values(state.players || {});
  layout("join", `
    <div class="screen">
      <div class="logo">Euro<span>Bongue</span></div>
      <p class="muted">Sala <b>${code}</b></p>
      <label class="field">Tu nombre<input id="name" maxlength="16" autocomplete="off" placeholder="Ej.: Ruslana"></label>
      <p class="label">Elige equipo</p>
      <div id="teamPick" class="team-pick"></div>
      <button class="btn huge" id="join" disabled>Unirme</button>
      <p class="hint">Consejo: en el iPhone, pulsa Compartir → "Añadir a pantalla de inicio" para tenerlo como app.</p>
      <button class="btn ghost small" id="other">Entrar en otra sala</button>
    </div>`);
  document.getElementById("other").onclick = () => (location.href = playURL(null));
  const nameEl = document.getElementById("name");
  if (!nameEl.value) nameEl.value = localStorage.getItem("eurobongue-name") || "";
  if (joinTeam != null && joinTeam >= n) joinTeam = null;
  section("teamPick", arr(state.teams).slice(0, n).map((t, i) => {
    const count = players.filter((p) => p.team === i).length;
    return `<button class="team-btn ${joinTeam === i ? "sel" : ""}" data-t="${i}" style="--c:${t.color}">
      <b>${escapeHTML(t.name)}</b><small>${count} jugador${count === 1 ? "" : "es"}</small></button>`;
  }).join(""));
  const btn = document.getElementById("join");
  const valid = () => (btn.disabled = !(nameEl.value.trim() && joinTeam != null));
  document.querySelectorAll(".team-btn").forEach((b) => (b.onclick = () => {
    joinTeam = Number(b.dataset.t);
    document.querySelectorAll(".team-btn").forEach((x) => x.classList.toggle("sel", x === b));
    valid();
  }));
  nameEl.oninput = valid;
  valid();
  btn.onclick = async () => {
    const name = nameEl.value.trim().slice(0, 16);
    if (!name || joinTeam == null) return;
    pid = pid || "p" + Math.random().toString(36).slice(2, 10);
    localStorage.setItem(pidKey(), pid);
    localStorage.setItem("eurobongue-name", name);
    if (state.meta.phase !== "lobby" && state.meta.phase !== "playing" && state.meta.phase !== "finished") return;
    await db.set(`${base}/players/${pid}`, { name, team: joinTeam, joinedAt: Date.now() });
    keepAwake();
  };
}

// ---------- sala de espera ----------
function renderLobby() {
  const t = myTeam();
  layout("lobby", `
    <div class="screen">
      <div id="lhead"></div>
      <div id="lteam"></div>
      <div id="lhost"></div>
      ${leaveBtn()}
    </div>`);
  bindLeave();
  const tm = team(t);
  const members = Object.entries(state.players || {}).filter(([, p]) => p.team === t);
  section("lhead", `
    <div class="logo">Euro<span>Bongue</span></div>
    <div class="me-card" style="--c:${tm.color}">
      <div>Hola, <b>${escapeHTML(me().name)}</b>${isHost() ? " · <span class='badge'>Anfitrión</span>" : ""}</div>
      <div class="team-title">${escapeHTML(tm.name)} ${isCaptainOf(t) ? "<span class='badge'>⭐ Capitán</span>" : ""}</div>
    </div>`);
  section("lteam", `
    <div class="panel">
      <label class="field">Nombre del equipo<input id="tname" maxlength="20" value="${escapeHTML(tm.name)}"></label>
      <p class="label">Miembros</p>
      <ul class="members">${members.map(([id, p]) => `<li>${tm.captain === id ? "⭐ " : ""}${escapeHTML(p.name)}</li>`).join("")}</ul>
      <div class="row">
        ${!isCaptainOf(t) ? `<button class="btn small ghost" id="cap">Hacerme capitán</button>` : ""}
      </div>
      <p class="label">Cambiar de equipo</p>
      <div class="seg teams-seg">${arr(state.teams).slice(0, state.meta.numTeams || 2).map((x, i) => `<button data-team="${i}" class="${i === t ? "sel" : ""}" style="--c:${x.color}">${escapeHTML(x.name)}</button>`).join("")}</div>
      ${!isHost() ? `<p class="hint">Esperando a que el anfitrión empiece la partida…</p>` : ""}
    </div>`);
  const tname = document.getElementById("tname");
  tname.onchange = () => tname.value.trim() && db.update(base, { [`teams/${t}/name`]: tname.value.trim().slice(0, 20) });
  const cap = document.getElementById("cap");
  if (cap) cap.onclick = () => act("claimCaptain");
  document.querySelectorAll("[data-team]").forEach((b) => (b.onclick = () => db.update(base, { [`players/${pid}/team`]: Number(b.dataset.team) })));
  if (isHost()) renderHostSettings(); else section("lhost", "");
}

function renderHostSettings() {
  const s = settings();
  const n = state.meta.numTeams || 2;
  const deck = deckFor(s).length;
  const need = n * (s.cardsToWin - 1) + n;
  const players = Object.values(state.players || {});
  const teamsWithPlayers = new Set(players.map((p) => p.team)).size;
  const opt = (v, cur, label) => `<option value="${v}" ${String(v) === String(cur) ? "selected" : ""}>${label}</option>`;
  section("lhost", `
    <div class="panel host">
      <h3>Configuración (anfitrión)</h3>
      <p class="label">Número de equipos</p>
      <div class="seg">${[2, 3, 4].map((k) => `<button data-n="${k}" class="${k === n ? "sel" : ""}">${k}</button>`).join("")}</div>
      <label class="field">Canciones
        <select id="mode">${Object.entries(MODES).map(([k, v]) => opt(k, s.mode, v)).join("")}</select>
      </label>
      ${s.mode === "decade" ? `<label class="field">Década<select id="decade">${[1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020].map((d) => opt(d, s.decade, `Años ${String(d).slice(2)}`)).join("")}</select></label>` : ""}
      <div class="grid2">
        <label class="field">Cartas para ganar<select id="cardsToWin">${[6, 8, 10, 12, 15].map((v) => opt(v, s.cardsToWin, v)).join("")}</select></label>
        <label class="field">Tokens iniciales<select id="startTokens">${[0, 1, 2, 3].map((v) => opt(v, s.startTokens, v)).join("")}</select></label>
        <label class="field">Escucha antes de contar<select id="listenSeconds">${[0, 10, 15, 20, 30].map((v) => opt(v, s.listenSeconds, v + " s")).join("")}</select></label>
        <label class="field">Cuenta atrás<select id="answerSeconds">${[30, 45, 60, 90].map((v) => opt(v, s.answerSeconds, v + " s")).join("")}</select></label>
        <label class="field">Tokens por carta<select id="exchangeCost">${[2, 3, 4, 5].map((v) => opt(v, s.exchangeCost, v)).join("")}</select></label>
        <label class="field">Máximo de tokens<select id="maxTokens">${[3, 4, 5, 6].map((v) => opt(v, s.maxTokens, v)).join("")}</select></label>
      </div>
      <h3>Handicap por equipo</h3>
      <p class="hint">Para igualar la partida. Déjalo todo a 0 y sin pista si no hace falta.</p>
      ${arr(state.teams).slice(0, n).map((tm, i) => {
        const h = handicap(s, i);
        return `<div class="hc-team" style="--c:${tm.color}">
          <b>${escapeHTML(tm.name)}</b>
          <div class="grid2">
            <label class="field">Cartas menos para ganar<select id="hc-${i}-less" data-hc="${i}" data-k="less">${[0, 1, 2, 3, 4].map((v) => opt(v, h.less, v ? `−${v} (gana con ${Math.max(3, s.cardsToWin - v)})` : "Ninguna")).join("")}</select></label>
            <label class="field">Tokens extra al empezar<select id="hc-${i}-tokens" data-hc="${i}" data-k="tokens">${[0, 1, 2, 3].map((v) => opt(v, h.tokens, v ? `+${v}` : "Ninguno")).join("")}</select></label>
            <label class="field">Pista en cada canción<select id="hc-${i}-hint" data-hc="${i}" data-k="hint">${Object.entries(HINTS).map(([k, v]) => opt(k, h.hint, v)).join("")}</select></label>
            <label class="check"><input type="checkbox" id="hc-${i}-expert" data-hc="${i}" data-k="expert" ${h.expert ? "checked" : ""}> 🎓 Modo experto (también hay que acertar el país)</label>
          </div>
        </div>`;
      }).join("")}
      <p class="muted">${deck} canciones disponibles${deck < need ? ` · <span class="error">pocas para ${s.cardsToWin} cartas por equipo: puede acabarse la baraja</span>` : ""}</p>
      <button class="btn huge" id="start" ${teamsWithPlayers < 1 ? "disabled" : ""}>¡Empezar partida!</button>
    </div>`);
  document.querySelectorAll(".seg button[data-n]").forEach((b) => (b.onclick = () => {
    const k = Number(b.dataset.n);
    const up = { "meta/numTeams": k };
    // quien esté en un equipo que desaparece pasa al primero
    for (const [id, p] of Object.entries(state.players || {})) if (p.team >= k) up[`players/${id}/team`] = 0;
    db.update(base, up);
  }));
  const bind = (id, conv = Number) => {
    const el = document.getElementById(id);
    if (el) el.onchange = () => db.update(base, { [`settings/${id}`]: el.type === "checkbox" ? el.checked : conv(el.value) });
  };
  bind("mode", String); bind("decade"); bind("cardsToWin"); bind("startTokens");
  bind("listenSeconds"); bind("answerSeconds"); bind("exchangeCost"); bind("maxTokens");
  document.querySelectorAll("[data-hc]").forEach((el) => (el.onchange = () => {
    const k = el.dataset.k;
    const v = el.type === "checkbox" ? el.checked : k === "hint" ? el.value : Number(el.value);
    db.update(base, { [`settings/hc/${el.dataset.hc}/${k}`]: v });
  }));
  document.getElementById("start").onclick = () => act("start");
}

// ---------- partida ----------
let guessTurn = null;
function renderGame() {
  const t = state.turn;
  const mine = myTeam();
  const active = t?.team === mine;
  const s = settings();
  layout("game", `
    <div class="screen game">
      <div id="ghead"></div>
      <div id="gstatus"></div>
      <div id="gmain"></div>
      <div id="gguess"></div>
      <div id="gactions"></div>
      <div id="gend"></div>
    </div>`);
  const tm = team(mine);
  const tokens = tm.tokens || 0;
  const canHostSkip = isHost() && t && ["spin", "listen", "answer"].includes(t.stage);
  section("gend", `
    ${canHostSkip ? `<button class="btn ghost" id="hostSkip">⏭ Saltar esta canción (si hay anuncio o no suena)</button>` : ""}
    ${isHost() ? `<button class="btn ghost end-game" id="endGame">Terminar partida</button>` : ""}
    ${leaveBtn()}`);
  bindLeave();
  const hs = document.getElementById("hostSkip");
  if (hs) hs.onclick = () => { if (confirm("¿Cambiar esta canción por otra? No gasta tokens.")) act("hostSkip"); };
  const eg = document.getElementById("endGame");
  if (eg) eg.onclick = () => { if (confirm("¿Terminar la partida ahora? Gana el equipo con más cartas.")) act("end"); };
  section("ghead", `
    <div class="game-head" style="--c:${tm.color}">
      <div><b>${escapeHTML(tm.name)}</b>${isCaptainOf(mine) ? " ⭐" : ""}<small>${escapeHTML(me().name)}${isHost() ? " · anfitrión" : ""}</small></div>
      <div class="stats"><span>🂠 ${tl(mine).length}/${cardsToWinFor(s, mine)}</span><span>🪙 ${tokens}</span></div>
    </div>`);

  if (!t) { section("gstatus", ""); section("gmain", "<p class='hint'>Preparando…</p>"); section("gguess", ""); section("gactions", ""); return; }
  const activeTeam = team(t.team);
  const stageLabel = t.wait && ["listen", "answer"].includes(t.stage) ? "Cargando la canción…" : { spin: "Sacando carta…", listen: "Escuchad la canción", answer: "¡Colocad la carta!", reveal: "Resultado" }[t.stage] || "";
  section("gstatus", `
    <div class="status" style="--c:${activeTeam.color}">
      <div>${active ? "<b>¡Os toca!</b>" : `Turno de <b>${escapeHTML(activeTeam.name)}</b>`}<small>${stageLabel}</small></div>
      ${t.wait && ["listen", "answer"].includes(t.stage) ? `<div class="pill">⏳</div>` : t.left != null && ["listen", "answer"].includes(t.stage) ? `<div class="pill ${t.stage === "answer" && t.left <= 10 ? "urgent" : ""}">${t.left}s</div>` : ""}
    </div>`);

  if (t.stage === "reveal") { renderRevealPhone(t); return; }
  if (active && ["listen", "answer"].includes(t.stage)) {
    renderSlots(t);
    renderGuess(t);
    renderActiveActions(t);
  } else {
    section("gmain", `<p class="label">Vuestra línea temporal</p><div class="ptl">${tl(mine).map((id) => miniCard(id)).join("")}</div>`);
    section("gguess", "");
    const canExchange = isCaptainOf(mine) && tokens >= s.exchangeCost && arr(state.game?.deck).length > 0;
    section("gactions", isCaptainOf(mine) ? `
      <button class="btn ${canExchange ? "" : "ghost"}" id="exch" ${canExchange ? "" : "disabled"}>Canjear ${s.exchangeCost} tokens por una carta</button>
      ${!canExchange ? `<p class="hint">Necesitáis ${s.exchangeCost} tokens (tenéis ${tokens}).</p>` : ""}` :
      `<p class="hint">Solo el capitán puede canjear tokens.</p>`);
    const ex = document.getElementById("exch");
    if (ex) ex.onclick = () => { if (confirm(`¿Canjear ${s.exchangeCost} tokens por una carta?`)) act("exchange"); };
  }
}

function miniCard(id, extra = "") {
  const s = SONGS[id];
  return `<div class="mcard ${extra}"><span class="y">${s.year}</span>${flagHTML(s.cc, "mflag")}<span class="t"><b>${escapeHTML(s.title)}</b><small>${escapeHTML(s.artist)}</small></span></div>`;
}

function renderSlots(t) {
  const line = tl(t.team);
  const cap = isCaptainOf(t.team);
  const votes = {};
  for (const v of Object.values(t.proposals || {})) votes[v] = (votes[v] || 0) + 1;
  const myVote = t.proposals?.[pid];
  const chosen = t.choice?.slot;
  const slotBtn = (i) => `
    <button class="slot ${chosen === i ? "chosen" : ""} ${myVote === i ? "voted" : ""}" data-slot="${i}">
      ${chosen === i ? "🎵 Aquí la coloca el capitán" : "Colocar aquí"}${votes[i] ? `<span class="votes">${votes[i]} voto${votes[i] > 1 ? "s" : ""}</span>` : ""}
    </button>`;
  let html = `<p class="label">${cap ? "Toca dónde va la canción (tú decides)" : "Vota dónde va la canción; decide el capitán"}</p><div class="ptl">`;
  line.forEach((id, i) => { html += slotBtn(i) + miniCard(id); });
  html += slotBtn(line.length) + "</div>";
  section("gmain", html);
  document.querySelectorAll(".slot").forEach((b) => (b.onclick = () => {
    if (state.turn?.turnNo !== t.turnNo) return;
    const slot = Number(b.dataset.slot);
    const up = { [`turn/proposals/${pid}`]: slot };
    if (cap) up["turn/choice"] = { slot };
    db.update(base, up);
  }));
}

function hcInfo(t) {
  const h = handicap(settings(), t.team);
  return `${t.hint ? `<div class="hint-box">💡 Pista: <b>${escapeHTML(hintText(SONGS[t.card], t.hint))}</b><small>(cuenta como acertado para el token)</small></div>` : ""}
    ${h.expert ? `<div class="hint-box expert">🎓 Modo experto: para quedaros la carta tenéis que acertar también el país</div>` : ""}`;
}

function renderGuess(t) {
  const cap = isCaptainOf(t.team);
  const g = t.guess || {};
  if (!cap) {
    section("gguess", `
      ${hcInfo(t)}
      <div class="panel guess ro">
        <p class="label">Respuesta del capitán (para ganar un token)</p>
        <div>País: <b>${g.country ? COUNTRIES[g.country] || ALL_COUNTRIES.find((c) => c[0] === g.country)?.[1] : "—"}</b></div>
        <div>Título: <b>${escapeHTML(g.title || "—")}</b></div>
        <div>Cantante: <b>${escapeHTML(g.artist || "—")}</b></div>
        ${t.winnerBet ? "<div>🏆 Apuesta: fue ganadora</div>" : ""}
      </div>`);
    guessTurn = null;
    return;
  }
  // capitán: el formulario se crea una vez por turno para no borrar lo que escribe
  if (guessTurn !== t.turnNo || !document.getElementById("gCountry")) {
    guessTurn = t.turnNo;
    const html = `
      ${hcInfo(t)}
      <div class="panel guess">
        <p class="label">Token extra: país + título, o país + cantante</p>
        <select id="gCountry"><option value="">País…</option>${ALL_COUNTRIES.map(([cc, name]) => `<option value="${cc}">${name}</option>`).join("")}</select>
        <input id="gTitle" placeholder="Título de la canción" autocomplete="off">
        <input id="gArtist" placeholder="Cantante o grupo" autocomplete="off">
        <label class="check"><input type="checkbox" id="gWin"> 🏆 Apostar a que fue la ganadora de su año (+1 / −1 token)</label>
      </div>`;
    const el = document.getElementById("gguess");
    el.innerHTML = html; el._html = html;
    const c = document.getElementById("gCountry"), ti = document.getElementById("gTitle"), ar = document.getElementById("gArtist"), w = document.getElementById("gWin");
    c.value = g.country || ""; ti.value = g.title || ""; ar.value = g.artist || ""; w.checked = !!t.winnerBet;
    let timer;
    const push = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (state.turn?.turnNo !== t.turnNo) return;
        db.update(base, { "turn/guess": { country: c.value, title: ti.value.slice(0, 60), artist: ar.value.slice(0, 60) } });
      }, 300);
    };
    c.onchange = push; ti.oninput = push; ar.oninput = push;
    w.onchange = () => state.turn?.turnNo === t.turnNo && db.update(base, { "turn/winnerBet": w.checked });
  }
}

function renderActiveActions(t) {
  const cap = isCaptainOf(t.team);
  const s = settings();
  if (!cap) {
    section("gactions", `<p class="hint">El capitán confirma la respuesta. ¿No está? <button class="link" id="cap">Hacerme capitán</button></p>`);
    document.getElementById("cap").onclick = () => act("claimCaptain");
    return;
  }
  const tokens = team(t.team).tokens || 0;
  const ready = t.choice?.slot != null;
  section("gactions", `
    <button class="btn huge" id="confirm" ${ready ? "" : "disabled"}>${ready ? "Confirmar respuesta" : "Elige dónde colocarla"}</button>
    <button class="btn ghost" id="skip" ${tokens >= 1 ? "" : "disabled"}>Saltar canción (1 token)</button>`);
  document.getElementById("confirm").onclick = () => {
    // manda lo último que se haya escrito antes de confirmar
    const c = document.getElementById("gCountry");
    if (c) db.update(base, { "turn/guess": { country: c.value, title: document.getElementById("gTitle").value.slice(0, 60), artist: document.getElementById("gArtist").value.slice(0, 60) } })
      .then(() => act("confirm"));
    else act("confirm");
  };
  document.getElementById("skip").onclick = () => { if (confirm("¿Gastar 1 token para saltar esta canción?")) act("skip"); };
}

function renderRevealPhone(t) {
  const r = t.result || {};
  const song = SONGS[t.card];
  const canNext = isHost() || isCaptainOf(t.team);
  section("gmain", `
    <div class="reveal-phone ${r.placed ? "good" : "bad"}">
      <h2>${r.placed ? "¡Bien colocada!" : "¡Fallo!"}</h2>
      <div class="big-card">
        <div class="y">${song.year}</div>${flagHTML(song.cc, "flag")}
        <div><b>${escapeHTML(song.title)}</b></div><div>${escapeHTML(song.artist)}</div>
        <div class="muted">${COUNTRIES[song.cc]} · ${placeText(song)}</div>
      </div>
      ${arr(r.notes).map((x) => `<div class="note">${escapeHTML(x)}</div>`).join("")}
      ${r.delta ? `<div class="note">Tokens: ${r.delta > 0 ? "+" : ""}${r.delta}</div>` : ""}
    </div>`);
  section("gguess", "");
  section("gactions", canNext ? `<button class="btn huge" id="next">${state.meta.winner != null ? "Ver ganador" : "Siguiente turno"}</button>` : "");
  const n = document.getElementById("next");
  if (n) n.onclick = () => act("next");
}

function renderFinished() {
  const w = state.meta.winner;
  layout("finished", `<div class="screen center" id="fin"></div>`);
  section("fin", `
    <div class="douze">12 points go to…</div>
    <h1 style="color:${team(w).color}">${escapeHTML(team(w).name)}</h1>
    ${state.meta.endedEarly ? `<p class="hint">Partida terminada por el anfitrión</p>` : ""}
    <p>${myTeam() === w ? "🎉 ¡Habéis ganado!" : "¡Buena partida!"}</p>
    ${isHost() ? `<button class="btn huge" id="again">Jugar otra vez</button>` : `<p class="hint">El anfitrión puede empezar otra partida.</p>`}
    ${leaveBtn()}`);
  bindLeave();
  const a = document.getElementById("again");
  if (a) a.onclick = () => act("restart");
}
