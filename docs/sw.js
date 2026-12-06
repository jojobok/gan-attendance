// Service worker מינימלי: שומר את מעטפת האפליקציה לפתיחה מהירה.
// דיווחי נוכחות לעולם לא נשמרים כאן ולא נשלחים "אופליין" – הם חייבים להגיע לשרת כדי לקבל את שעון השרת.
const CACHE = 'gan-att-shell-v4';
const SHELL = ['./', './index.html', './app.js', './config.js', './vendor/supabase-2.119.2.js', './manifest.webmanifest', './icon.svg', './logo.png', './icon-192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n !== CACHE).map(n => caches.delete(n))))));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // Supabase וכו' – תמיד מהרשת
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
