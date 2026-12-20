// Purgō Portal service worker: lets the app open and quote with no signal.
// Network first, cache as fallback, so a new release is picked up straight away
// and the last good copy is used when there is no signal.
const VERSION = 'purgo-e64b883c10';
const SHELL = ['./', 'index.html', 'purgo.css?v=2c239cd440', 'purgo.js?v=48dc8e124b', 'measure.js?v=aebc3038fa', 'portfolio.js?v=2a55b6f808', 'portal.js?v=07b512175d', 'accounts.js?v=2a65a2e6c4', 'mail.js?v=71f000e80a', 'jobs.js?v=b6750530c3', 'invoices.js?v=49043cef7d', 'reminders.js?v=b27dbacd9a', 'home.js?v=2130668431', 'today.js?v=ecd4bc715a', 'growth.js?v=8f76452283', 'letters.js?v=e78dab31c1', 'website.js?v=afe6545b23', 'config.js', 'vendor/supabase-2.117.3.js',
  'postcodes.json', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/favicon-32.png',
  'icons/apple-touch-icon.png', 'fonts/plus-jakarta-sans.woff2', 'brand/emblem-light.png', 'brand/wordmark-light.png',
  'brand/logo-navy.png', 'brand/logo-light.png', 'brand/letter-logo.png'];

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, {cache: 'reload'})))));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // database calls go straight to the network
  if (req.mode === 'navigate' && !/\/(index\.html)?$/.test(url.pathname)) return; // other pages (e.g. a customer's quote link) aren't the app
  const key = req.mode === 'navigate' ? 'index.html' : req;
  e.respondWith(
    fetch(req).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(key, copy)); }
      return r;
    }).catch(() => caches.match(key).then(hit => hit || caches.match(req, {ignoreSearch: true})))
  );
});
