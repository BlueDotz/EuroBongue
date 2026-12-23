// Pantalla del móvil de cada jugador.
import { getDB } from "./db.js";
import {
  SONGS, COUNTRIES, ALL_COUNTRIES, DEFAULT_SETTINGS, MODES, arr, flagHTML, placeText, deckFor,
  roomFromURL, escapeHTML, keepAwake, localBanner,
  VERSION, updateAndReload, selfUpdate,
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
async function init() {
  if (await selfUpdate()) return;
  db = await getDB();
  localBanner(db);
  if (!code) { renderCodeEntry(); return; }
  base = `rooms/${code}`;
  const exists = await db.get(`${base}/meta`);
  if (!exists) { renderCodeEntry(`No existe la sala ${code}`); return; }
  pid = localStorage.getItem(pidKey());
  db.on(base, (v) => { state = v; render(); });
  document.addEventListener("click", keepAwake, { once: true });
}

function pidKey() { return `eurobongue-pid-${code}${params.get("p") || ""}`; }

function renderCodeEntry(err = "") {
  $app.dataset.layout = "code";
  $app.innerHTML = `
    <div class="screen center">
      <div class="logo big">Euro<span>Bongue</span></div>
      <p>Escanea el QR de la pantalla o escribe el código de la sala.</p>
      ${err ? `<p class="error">${escapeHTML(err)}</p>` : ""}
      <form id="f" class="stack">
        <input id="c" maxlength="4" placeholder="CÓDIGO" autocapitalize="characters" autocomplete="off" class="code-input">
        <button class="btn">Entrar</button>
      </form>
    </div>`;
  document.getElementById("f").onsubmit = (e) => {
    e.preventDefault();
    const c = document.getElementById("c").value.toUpperCase().replace(/[^A-Z]/g, "");
    if (c.length === 4) { const u = new URL(location.href); u.searchParams.set("room", c); location.href = u; }
  };
}

// ---------- render principal ----------
function render() {
  if (!state) { renderCodeEntry("La sala se ha cerrado"); return; }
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
    </div>`);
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
    </div>`);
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
      <label class="check"><input type="checkbox" id="easy" ${s.easy ? "checked" : ""}> Modo fácil (solo decir si es anterior o posterior)</label>
      <div class="grid2">
        <label class="field">Cartas para ganar<select id="cardsToWin">${[6, 8, 10, 12, 15].map((v) => opt(v, s.cardsToWin, v)).join("")}</select></label>
        <label class="field">Tokens iniciales<select id="startTokens">${[0, 1, 2, 3].map((v) => opt(v, s.startTokens, v)).join("")}</select></label>
        <label class="field">Escucha antes de contar<select id="listenSeconds">${[0, 10, 15, 20, 30].map((v) => opt(v, s.listenSeconds, v + " s")).join("")}</select></label>
        <label class="field">Cuenta atrás<select id="answerSeconds">${[30, 45, 60, 90].map((v) => opt(v, s.answerSeconds, v + " s")).join("")}</select></label>
        <label class="field">Tokens por carta<select id="exchangeCost">${[2, 3, 4, 5].map((v) => opt(v, s.exchangeCost, v)).join("")}</select></label>
        <label class="field">Máximo de tokens<select id="maxTokens">${[3, 4, 5, 6].map((v) => opt(v, s.maxTokens, v)).join("")}</select></label>
      </div>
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
  bind("mode", String); bind("decade"); bind("easy"); bind("cardsToWin"); bind("startTokens");
  bind("listenSeconds"); bind("answerSeconds"); bind("exchangeCost"); bind("maxTokens");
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
  section("gend", isHost() ? `<button class="btn ghost end-game" id="endGame">Terminar partida</button>` : "");
  const eg = document.getElementById("endGame");
  if (eg) eg.onclick = () => { if (confirm("¿Terminar la partida ahora? Gana el equipo con más cartas.")) act("end"); };
  section("ghead", `
    <div class="game-head" style="--c:${tm.color}">
      <div><b>${escapeHTML(tm.name)}</b>${isCaptainOf(mine) ? " ⭐" : ""}<small>${escapeHTML(me().name)}${isHost() ? " · anfitrión" : ""}</small></div>
      <div class="stats"><span>🂠 ${tl(mine).length}/${s.cardsToWin}</span><span>🪙 ${tokens}</span></div>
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
    if (s.easy) renderEasyChoice(t); else renderSlots(t);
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

function renderEasyChoice(t) {
  const team_ = team(t.team);
  const line = tl(t.team);
  const ref = team_.lastCard ?? line[line.length - 1];
  const cap = isCaptainOf(t.team);
  const dir = t.choice?.dir;
  section("gmain", `
    <p class="label">¿La canción es anterior o posterior a esta?</p>
    <div class="ptl">${miniCard(ref, "ref")}</div>
    <div class="row easy">
      <button class="btn ${dir === "before" ? "" : "ghost"}" data-dir="before" ${cap ? "" : "disabled"}>⬅ Anterior</button>
      <button class="btn ${dir === "after" ? "" : "ghost"}" data-dir="after" ${cap ? "" : "disabled"}>Posterior ➡</button>
    </div>
    ${cap ? "" : `<p class="hint">Decide el capitán.</p>`}`);
  document.querySelectorAll("[data-dir]").forEach((b) => (b.onclick = () => {
    if (state.turn?.turnNo === t.turnNo) db.update(base, { "turn/choice": { dir: b.dataset.dir } });
  }));
}

function renderGuess(t) {
  const cap = isCaptainOf(t.team);
  const g = t.guess || {};
  if (!cap) {
    section("gguess", `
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
  const ready = s.easy ? !!t.choice?.dir : t.choice?.slot != null;
  section("gactions", `
    <button class="btn huge" id="confirm" ${ready ? "" : "disabled"}>${ready ? "Confirmar respuesta" : s.easy ? "Elige anterior o posterior" : "Elige dónde colocarla"}</button>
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
    ${isHost() ? `<button class="btn huge" id="again">Jugar otra vez</button>` : `<p class="hint">El anfitrión puede empezar otra partida.</p>`}`);
  const a = document.getElementById("again");
  if (a) a.onclick = () => act("restart");
}
