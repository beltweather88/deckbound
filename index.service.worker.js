// The web build's service worker, put in place of Godot's after every export (play.sh).
//
// Godot's serves the copy it has saved until every tab of the game is closed, so a new version didn't show up
// on reload. This one asks the server on every load what is in each file now, and downloads only what has changed
// (the engine is 40 MB). With no connection, the saved copy plays.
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

// What the files are now: name -> SHA-256 of what is in it (index.stamps.json, made with every build: play.sh). The server's own word for
// a version changes with every build and every publish, even for the engine, which is half of it all and hardly ever does.
async function stamps() {
	const response = await fetch(new URL('index.stamps.json', self.registration.scope), { cache: 'no-store' });
	if (!response.ok) {
		throw new Error('no stamps');
	}
	return response.json();
}

async function sha(buffer) {
	const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
	return Array.from(sum, (b) => b.toString(16).padStart(2, '0')).join('');
}

// Keeps it, but only if it is what the stamp says: a server may go on sending an old copy for a while after an update.
async function keep(cache, url, response, stamp) {
	const body = await response.arrayBuffer();
	if (stamp && await sha(body) !== stamp) {
		return false;
	}
	const headers = new Headers(response.headers);
	headers.delete('Content-Encoding');
	headers.set('Content-Length', body.byteLength);
	if (stamp) {
		headers.set('X-Stamp', stamp);
	}
	await cache.put(url, new Response(body, { headers }));
	return true;
}

// The land (tools/far_land.py): what is in a file is in its name, so what is saved is right for good; only the older one of the same place goes.
const FAR = /\/index\.far\.(\w+)\.\w+\.bin$/;

async function far(event) {
	const cache = await caches.open(CACHE);
	const url = event.request.url;
	const saved = await cache.match(url);
	if (saved) {
		return saved;
	}
	const response = await fetch(url);
	if (response.ok && !response.redirected) {
		const copy = response.clone();
		event.waitUntil((async () => {
			const place = FAR.exec(new URL(url).pathname)[1];
			for (const old of await cache.keys()) {
				const was = FAR.exec(new URL(old.url).pathname);
				if (was && was[1] === place) {
					await cache.delete(old);
				}
			}
			await cache.put(url, copy);
		})().catch(() => {}));
	}
	return response;
}

async function newest(event) {
	const cache = await caches.open(CACHE);
	const url = event.request.url;
	const saved = await cache.match(url);
	try {
		const name = new URL(url).pathname.split('/').pop() || 'index.html';
		const stamp = (await stamps().catch(() => ({})))[name];
		if (saved && stamp) {
			// (what was saved before there were stamps is looked at once)
			if (saved.headers.get('X-Stamp') === stamp || !saved.headers.has('X-Stamp') && await keep(cache, url, saved.clone(), stamp)) {
				return saved;
			}
		}
		const response = await fetch(url, { cache: 'no-cache' });
		if (response.ok && !response.redirected) {
			event.waitUntil(keep(cache, url, response.clone(), stamp).catch(() => {}));
		}
		return response.ok || !saved ? response : saved;
	} catch (e) {
		if (saved) {
			return saved;
		}
		throw e;
	}
}

self.addEventListener('fetch', (event) => {
	if (event.request.method === 'GET' && event.request.url.startsWith(self.registration.scope)
		&& !event.request.url.startsWith(self.registration.scope + 'saves/')) {
		event.respondWith(FAR.test(new URL(event.request.url).pathname) ? far(event) : newest(event));
	}
});
