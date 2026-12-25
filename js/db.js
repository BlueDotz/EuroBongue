// Capa de datos en tiempo real.
// - Firebase Realtime Database cuando hay configuración.
// - Modo local (localStorage) para probar en varias pestañas del mismo navegador.
import { firebaseConfig } from "./firebase-config.js";

const FB_VERSION = "10.12.2";
let dbPromise = null;

export function isLocalMode() {
  const forced = new URLSearchParams(location.search).has("local");
  return forced || !firebaseConfig.apiKey || firebaseConfig.apiKey === "PEGAR_AQUI";
}

export function getDB() {
  if (!dbPromise) dbPromise = isLocalMode() ? Promise.resolve(localDB()) : firebaseDB();
  return dbPromise;
}

async function firebaseDB() {
  const app = await import(`https://www.gstatic.com/firebasejs/${FB_VERSION}/firebase-app.js`);
  const fdb = await import(`https://www.gstatic.com/firebasejs/${FB_VERSION}/firebase-database.js`);
  const fapp = app.initializeApp(firebaseConfig);
  const db = fdb.getDatabase(fapp);
  const r = (p) => fdb.ref(db, p);
  return {
    mode: "firebase",
    on(path, cb) { return fdb.onValue(r(path), (snap) => cb(snap.val())); },
    async get(path) { return (await fdb.get(r(path))).val(); },
    set(path, v) { return fdb.set(r(path), v); },
    update(path, obj) { return fdb.update(r(path), obj); },
    push(path, v) { return fdb.push(r(path), v); },
    remove(path) { return fdb.remove(r(path)); },
    onDisconnectSet(path, v) { return fdb.onDisconnect(r(path)).set(v); },
    // avisa cada vez que se pierde o se recupera la conexión con Firebase
    onConnected(cb) { return fdb.onValue(r(".info/connected"), (snap) => cb(!!snap.val())); },
  };
}

// ---------- Modo local ----------
function localDB() {
  const KEY = "eurobongue-localdb";
  const listeners = new Set();
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const parts = (p) => p.split("/").filter(Boolean);
  const getAt = (root, p) => parts(p).reduce((o, k) => (o == null ? undefined : o[k]), root);
  function setAt(root, p, v) {
    const ks = parts(p);
    let o = root;
    for (let i = 0; i < ks.length - 1; i++) {
      if (typeof o[ks[i]] !== "object" || o[ks[i]] === null) o[ks[i]] = {};
      o = o[ks[i]];
    }
    const last = ks[ks.length - 1];
    if (v === null || v === undefined) delete o[last];
    else o[last] = JSON.parse(JSON.stringify(v));
  }
  function notify() {
    const root = load();
    for (const l of listeners) {
      const v = getAt(root, l.path);
      const s = JSON.stringify(v ?? null);
      if (s !== l.last) { l.last = s; l.cb(v == null ? null : JSON.parse(s)); }
    }
  }
  function write(fn) {
    const root = load();
    fn(root);
    localStorage.setItem(KEY, JSON.stringify(root));
    queueMicrotask(notify);
  }
  window.addEventListener("storage", (e) => { if (e.key === KEY) notify(); });
  let counter = 0;
  return {
    mode: "local",
    on(path, cb) {
      const l = { path, cb, last: undefined };
      listeners.add(l);
      queueMicrotask(notify);
      return () => listeners.delete(l);
    },
    async get(path) { const v = getAt(load(), path); return v == null ? null : v; },
    async set(path, v) { write((root) => setAt(root, path, v)); },
    async update(path, obj) { write((root) => { for (const [k, v] of Object.entries(obj)) setAt(root, path + "/" + k, v); }); },
    async push(path, v) {
      const key = Date.now().toString(36) + (counter++).toString(36) + Math.random().toString(36).slice(2, 6);
      write((root) => setAt(root, path + "/" + key, v));
      return { key };
    },
    async remove(path) { write((root) => setAt(root, path, null)); },
    onDisconnectSet() { return Promise.resolve(); },
    onConnected(cb) { queueMicrotask(() => cb(true)); return () => {}; },
  };
}
