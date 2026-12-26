// The web build's service worker, put in place of Godot's after every export (play.sh).
//
// Godot's serves the copy it has saved until every tab of the game is closed, so a new version didn't show up
// on reload. This one asks the server on every load whether a file has changed, and only then downloads it
// again (the engine is 40 MB). With no connection, the saved copy plays.
const CACHE = 'deckbound-v1';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
	event.waitUntil((async () => {
		const old = (await caches.keys()).filter((key) => key !== CACHE);
		await Promise.all(old.map((key) => caches.delete(key)));
		await self.clients.claim();
		if (old.length > 0) {
			// Taking over from Godot's: the page now loading is the old game. Load it again, this once.
			for (const client of await self.clients.matchAll({ type: 'window' })) {
				client.navigate(client.url).catch(() => {});
			}
		}
	})());
});

// What tells one version of a file from another.
function stamp(response) {
	const etag = response.headers.get('ETag');
	return etag ? etag.replace(/^W\//, '') : response.headers.get('Last-Modified');
}

async function newest(event) {
	const cache = await caches.open(CACHE);
	const url = event.request.url;
	const saved = await cache.match(url);
	try {
		if (saved) {
			const now = await fetch(url, { method: 'HEAD', cache: 'no-store' });
			if (!now.ok || (stamp(now) && stamp(now) === stamp(saved))) {
				return saved;
			}
		}
		const response = await fetch(url, { cache: 'no-cache' });
		if (response.ok && !response.redirected) {
			event.waitUntil(cache.put(url, response.clone()));
		}
		return response;
	} catch (e) {
		if (saved) {
			return saved;
		}
		throw e;
	}
}

self.addEventListener('fetch', (event) => {
	if (event.request.method === 'GET' && event.request.url.startsWith(self.registration.scope)) {
		event.respondWith(newest(event));
	}
});
