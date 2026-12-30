// Guarda só os arquivos do app, para ele abrir sem internet.
// Contas e saldos nunca são guardados: vêm sempre do servidor.
const CACHE = 'app'
// O servidor responde "Vary: Origin", mas o conteúdo é o mesmo para qualquer origem.
const SEM_VARY = { ignoreVary: true }

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  if (e.request.mode === 'navigate') e.respondWith(pagina(e))
  else if (url.pathname.startsWith('/assets/')) e.respondWith(caches.match(e.request, SEM_VARY).then((r) => r || fetch(e.request)))
})

/** Rede primeiro, para a versão nova entrar assim que for publicada. A cópia só vale sem internet ou com sinal muito lento. */
async function pagina(e) {
  const rede = fetch(e.request).then(async (r) => {
    if (r.ok) e.waitUntil(guardar(r.clone()).catch(() => {}))
    return r
  })
  e.waitUntil(rede.catch(() => {}))
  const copia = await caches.match('/', SEM_VARY)
  if (!copia) return rede
  const lenta = new Promise((ok) => setTimeout(() => ok(copia), 5000))
  return Promise.race([rede.catch(() => copia), lenta])
}

async function guardar(resposta) {
  const html = await resposta.clone().text()
  const arquivos = [...html.matchAll(/assets\/[^"]+/g)].map((m) => '/' + m[0])
  const cache = await caches.open(CACHE)
  // Os arquivos entram antes da página: ela nunca aponta para algo que falta.
  for (const a of arquivos) if (!(await cache.match(a, SEM_VARY))) await cache.add(a)
  await cache.put('/', resposta)
  for (const k of await cache.keys()) {
    const p = new URL(k.url).pathname
    if (p.startsWith('/assets/') && !arquivos.includes(p)) await cache.delete(k)
  }
}
