const CACHE_NAME = 'xico-music-v58';
const ASSETS = [
  './',
  './index.html',
  './styles.css?v=58',
  './data.js?v=58',
  './localdb.js?v=58',
  './audio.js?v=58',
  './app.js?v=58',
  './assets/images/songs/katchi-sera.jpg',
  './assets/images/songs/sithira-puthiri.jpg',
  './assets/images/songs/faded.jpg',
  './assets/images/songs/alone.jpg',
  './assets/images/songs/darkside.jpg',
  './assets/images/songs/on-my-way.jpg',
  './assets/images/moods/mood-tamil.jpg',
  './assets/images/moods/mood-peaceful.jpg',
  './assets/images/moods/mood-romantic.jpg',
  './assets/images/moods/mood-vibe.jpg',
  './assets/images/moods/mood-night.jpg',
  './manifest.json',
  './assets/images/app-icon-192.png',
  './assets/images/app-icon-512.png',
  './assets/images/app-logo.png',
  './assets/images/songs/aasamalli.jpg',
  './assets/images/songs/aasa-kooda.jpg',
  './assets/images/songs/mudhal-nee-mudivum-nee.jpg',
  './assets/images/songs/kalyani.jpg',
  './assets/images/songs/radhimaa.jpg',
  './assets/images/songs/magale.jpg',
  './assets/images/songs/annakiliye.jpg',
  './assets/images/songs/aeroplane.jpg',
  './assets/images/songs/pesamale.jpg',
  './assets/images/songs/rathinamo.jpg',
  './assets/images/cover-munbe-vaa.png',
  './assets/images/avatar-maya.png',
  './assets/images/hero-midnight.png',
  './assets/images/cover-blurred-lights.png',
  './assets/images/cover-velvet-horizon.png',
  './assets/images/cover-quiet-skyline.png',
  './assets/images/artist-ar-rahman.png',
  './assets/images/artist-kiasmos.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  // Let videos and MP3 audio stream directly (supports HTTP Range requests cleanly)
  if (/\.(mp4|webm|mov|mp3|wav|m4a|ogg|flac)$/i.test(url.pathname)) {
    return;
  }
  const isImage = /\.(png|jpe?g|webp|svg|ico)$/i.test(url.pathname);

  if (isImage) {
    event.respondWith(
      caches.match(event.request).then((cached) =>
        cached || fetch(event.request).then((res) => {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          return res;
        })
      )
    );
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((res) => {
        const clone = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        return res;
      })
      .catch(() => caches.match(event.request).then((cached) => cached || caches.match('./index.html')))
  );
});
