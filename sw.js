/* Ma Cueillette : service worker (appli utilisable sans réseau).
   Chemins relatifs : le site est servi sous /Champignons-/ (GitHub Pages).
   Change V quand ce fichier, les icônes ou le manifest changent : index.html, lui, arrive tout seul (réseau d'abord). */
'use strict';
const V = 'v2';
const P = 'cueillette-';            // préfixe : l'origine github.io est partagée avec tes autres dépôts
const APP = P + 'app-' + V;         // l'appli + Leaflet + polices
const WEB = P + 'web-' + V;         // images et fiches Wikipédia, météo Open-Meteo
const TILES = P + 'tiles';          // tuiles vues en naviguant (limitées à MAX_TILES)
const ZONES = P + 'zones';          // zones gardées volontairement depuis la page : jamais purgées ici
const KEEP = [APP, WEB, TILES, ZONES];
const MAX_TILES = 3000, MAX_WEB = 400;

const LOCAL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png'];
const FONTS_CSS = 'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600;700&family=Inter:wght@400;500;600;700&display=swap';
const EXTERNAL = [
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css',
  FONTS_CSS
];

const isTileHost = h => h === 'data.geopf.fr' || h === 'tile.openstreetmap.org' || h.endsWith('.tile.openstreetmap.org');
const isMeteoHost = h => h === 'api.open-meteo.com' || h === 'archive-api.open-meteo.com';
const isWikiHost = h => h === 'upload.wikimedia.org' || h === 'wikipedia.org' || h.endsWith('.wikipedia.org');
const isAssetHost = h => h === 'fonts.googleapis.com' || h === 'fonts.gstatic.com' || h === 'cdnjs.cloudflare.com';

const offline = () => new Response('', { status: 504, statusText: 'Hors ligne' });
const offlinePage = () => new Response('<!DOCTYPE html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ma Cueillette</title><body style="margin:0;padding:24px;background:#121813;color:#E9EEE5;font:16px/1.5 system-ui,sans-serif"><h1 style="font-size:24px">Pas de réseau</h1><p>L\'application n\'est pas encore gardée sur ce téléphone. Ouvre-la une fois avec du réseau, ensuite elle marchera aussi en forêt.</p></body></html>',
  { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });

/* Requête en mode cors (credentials omis) : une réponse opaque (no-cors) compte ~7 Mo dans le quota de Chrome,
   on ne les met donc jamais en cache. */
const corsFetch = (req, extra) => fetch(req.url || req, Object.assign({ mode: 'cors', credentials: 'omit' }, extra || {}));

/* Une réponse issue d'une redirection ne peut pas servir une navigation : on la recopie. */
async function clean(r) {
  if (!r.redirected) return r;
  return new Response(await r.blob(), { status: r.status, statusText: r.statusText, headers: r.headers });
}

/* ---------- installation : pré-cache, une ressource à la fois, sans jamais échouer ---------- */
self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(precache());
});

async function precache() {
  const c = await caches.open(APP);
  for (const u of LOCAL) {
    try { const r = await fetch(new Request(u, { cache: 'reload' })); if (r.ok) await c.put(u, await clean(r)); } catch (x) { /* on continue */ }
  }
  for (const u of EXTERNAL) {
    try {
      const r = await corsFetch(u, { cache: 'reload' });
      if (!r.ok) continue;
      if (u === FONTS_CSS) { const css = await r.clone().text(); await c.put(u, r); await precacheFonts(c, css); }
      else await c.put(u, r);
    } catch (x) { /* ressource externe absente : l'installation continue */ }
  }
}

/* Fichiers de polices : seulement les jeux latin et latin-ext (le français n'a besoin de rien d'autre). */
async function precacheFonts(c, css) {
  const urls = new Set();
  const re = /\/\*\s*([\w-]+)\s*\*\/\s*@font-face\s*\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(css))) {
    if (m[1] !== 'latin' && m[1] !== 'latin-ext') continue;
    const u = m[2].match(/url\((['"]?)(https:\/\/fonts\.gstatic\.com\/[^'")]+)\1\)/);
    if (u) urls.add(u[2]);
  }
  if (!urls.size) { // feuille sans commentaires de jeux : on prend les premières polices
    const all = css.match(/https:\/\/fonts\.gstatic\.com\/[^'")\s]+/g) || [];
    all.slice(0, 8).forEach(u => urls.add(u));
  }
  for (const u of urls) {
    try { if (await c.match(u)) continue; const r = await corsFetch(u); if (r.ok) await c.put(u, r); } catch (x) { /* on continue */ }
  }
}

/* ---------- activation : nettoyage des anciennes versions ---------- */
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(n => n.startsWith(P) && !KEEP.includes(n)).map(n => caches.delete(n)));
    await self.clients.claim();
    await trim(TILES, MAX_TILES);
    await trim(WEB, MAX_WEB);
  })());
});

/* ---------- limite des caches (les plus anciennes entrées partent d'abord) ---------- */
const adds = {}, trimming = {};
function noteAdd(name, max) {
  adds[name] = (adds[name] || 0) + 1;
  if (adds[name] === 1 || adds[name] % 100 === 0) return trim(name, max);
}
function trim(name, max) {
  if (trimming[name]) return trimming[name];
  trimming[name] = (async () => {
    try {
      const c = await caches.open(name);
      const keys = await c.keys();
      if (keys.length <= max) return;
      const n = keys.length - Math.floor(max * 0.9);
      for (let i = 0; i < n; i += 50) await Promise.all(keys.slice(i, Math.min(i + 50, n)).map(k => c.delete(k)));
    } catch (x) { /* rien */ } finally { trimming[name] = null; }
  })();
  return trimming[name];
}

const withTimeout = (p, ms) => new Promise((ok, ko) => {
  const t = setTimeout(() => ko(new Error('timeout')), ms);
  p.then(v => { clearTimeout(t); ok(v); }, x => { clearTimeout(t); ko(x); });
});

/* ---------- aiguillage des requêtes ---------- */
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;
  let url;
  try { url = new URL(req.url); } catch (x) { return; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
  const h = url.hostname;
  const scopePath = new URL(self.registration.scope).pathname;
  if (req.mode === 'navigate') {
    if (url.origin === self.location.origin && url.pathname.startsWith(scopePath)) e.respondWith(page(e));
    return;
  }
  if (isTileHost(h)) { e.respondWith(tile(e)); return; }
  if (isMeteoHost(h)) { if (/latitude=-?\d+\.(\d[1-9]|\d{3,})/.test(url.search)) return; /* position précise : jamais en cache */ e.respondWith(networkFirst(e, WEB, MAX_WEB, 8000)); return; }
  if (isWikiHost(h)) { e.respondWith(cacheFirst(e, WEB, MAX_WEB)); return; }
  if (isAssetHost(h)) { e.respondWith(cacheFirst(e, APP, 0)); return; }
  if (url.origin === self.location.origin && url.pathname.startsWith(scopePath) && !url.pathname.endsWith('/sw.js')) e.respondWith(local(e));
});

/* Navigation : réseau d'abord (les mises à jour de index.html arrivent vite), repli sur le cache.
   Si le réseau traîne (forêt, une barre), on sert la copie gardée au bout de 5 s. */
function page(e) {
  const req = e.request, scope = self.registration.scope, sp = new URL(scope).pathname, path = new URL(req.url).pathname;
  const isApp = path === sp || path === sp + 'index.html';
  const net = fetch(req);
  e.waitUntil(net.then(r => {
    if (!(isApp && r.ok && r.type === 'basic' && !r.redirected)) return;
    const a = r.clone(), b = r.clone();
    return caches.open(APP).then(c => Promise.all([c.put(scope, a), c.put(scope + 'index.html', b)]));
  }).catch(() => {}));
  const cached = () => caches.open(APP).then(async c =>
    (await c.match(req, { ignoreSearch: true })) || (await c.match(scope + 'index.html')) || (await c.match(scope)));
  return withTimeout(net, 5000)
    .then(r => r.status >= 500 ? cached().then(h => h || r) : r)
    .catch(() => cached().then(h => h || net.catch(() => offlinePage())));
}

/* Tuiles : cache d'abord (zones gardées, puis tuiles vues), sinon réseau en cors puis mise en cache. */
async function tile(e) {
  const req = e.request, u = req.url;
  try {
    const z = await (await caches.open(ZONES)).match(u, { ignoreVary: true });
    if (z) return z;
  } catch (x) { /* rien */ }
  let tc = null;
  try {
    tc = await caches.open(TILES);
    const t = await tc.match(u, { ignoreVary: true });
    if (t) return t;
  } catch (x) { /* rien */ }
  let r = null;
  try { r = await corsFetch(req, { signal: req.signal }); } catch (x) { r = null; }
  if (r) {
    // Seules les tuiles affichées par la carte (balises <img>) vont dans le cache limité.
    // Les téléchargements de zones (fetch depuis la page) sont rangés par la page dans ZONES.
    if (r.ok && tc && req.destination === 'image') {
      const copy = r.clone();
      e.waitUntil(tc.put(u, copy).then(() => noteAdd(TILES, MAX_TILES)).catch(() => {}));
    }
    return r;
  }
  // Dernier recours : no-cors (réponse opaque, affichée mais jamais mise en cache).
  if (req.mode === 'no-cors') { try { return await fetch(req); } catch (x) { /* hors ligne */ } }
  return offline();
}

/* Cache d'abord : polices, Leaflet, images Wikipédia. */
async function cacheFirst(e, name, max) {
  const req = e.request;
  try {
    const hit = await (await caches.open(name)).match(req.url, { ignoreVary: true });
    if (hit) return hit;
  } catch (x) { /* rien */ }
  let r = null;
  try { r = await corsFetch(req, { signal: req.signal }); } catch (x) { r = null; }
  if (r) {
    if (r.ok) {
      const copy = r.clone();
      e.waitUntil(caches.open(name).then(c => c.put(req.url, copy)).then(() => max && noteAdd(name, max)).catch(() => {}));
    }
    return r;
  }
  if (req.mode === 'no-cors') { try { return await fetch(req); } catch (x) { /* hors ligne */ } }
  return offline();
}

/* Réseau d'abord : météo Open-Meteo. Repli sur la dernière réponse gardée pour la même adresse. */
function networkFirst(e, name, max, ms) {
  const req = e.request;
  const net = fetch(req);
  e.waitUntil(net.then(r => {
    if (!r.ok) return;
    const copy = r.clone();
    return caches.open(name).then(c => c.put(req.url, copy)).then(() => noteAdd(name, max));
  }).catch(() => {}));
  const cached = () => caches.open(name).then(c => c.match(req.url, { ignoreVary: true })).catch(() => null);
  return withTimeout(net, ms)
    .then(r => r.status >= 500 ? cached().then(h => h || r) : r)
    .catch(() => cached().then(h => h || net.catch(() => offline())));
}

/* Fichiers du site (icônes, manifest…) : copie gardée tout de suite, mise à jour en arrière-plan. */
async function local(e) {
  const req = e.request;
  let c = null, hit = null;
  try { c = await caches.open(APP); hit = await c.match(req); } catch (x) { /* rien */ }
  const net = fetch(req).then(r => {
    if (r.ok && r.type === 'basic' && c) { const copy = r.clone(); return c.put(req, copy).then(() => r, () => r); }
    return r;
  });
  if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
  try { return await net; } catch (x) { return offline(); }
}
