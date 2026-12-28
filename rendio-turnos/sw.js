// Service Worker — Rendio
// Estrategia:
//   - Assets estáticos (HTML/JS/CSS/SVG/PNG): stale-while-revalidate.
//     La app sirve rápido desde caché, pero descarga la versión fresca en
//     background y actualiza el caché para la próxima visita.
//   - Llamadas a Supabase: NUNCA cachear (datos sensibles + necesitan estar
//     frescos siempre). Pasan directo a la red.

const CACHE_VERSION = 'rendio-turnos-v328';
const OFFLINE_URL = '/offline.html';
const APP_SHELL = [
  '/',
  '/index.html',
  '/offline.html',
  // Librerías locales (2026-08-25 en dev; venían de main). Van en el shell
  // para que la app abra sin red y —sobre todo— para que no dependa de que
  // un CDN de terceros responda: cuando no respondía, la app salía cruda.
  // ExcelJS NO va acá a propósito: es 1 MB y solo lo usa el admin al
  // descargar el horario; se cachea solo cuando alguien lo pide.
  '/vendor/tailwind-3.4.17.js',
  '/vendor/supabase-js-2.111.0.min.js',
  '/vendor/leaflet/leaflet.js',
  '/vendor/leaflet/leaflet.css',
  '/vendor/leaflet/images/marker-icon.png',
  '/vendor/leaflet/images/marker-icon-2x.png',
  '/vendor/leaflet/images/marker-shadow.png',
  '/config.js',
  '/supabase-client.js',
  '/scheduler.js',
  '/api.js',
  // Rediseño del auxiliar (27-sep-2026, P0): APIs nuevas. Si un archivo de esta
  // lista falta en el servidor, cache.addAll falla y el SW no se instala: por
  // eso P0 dejó todos los archivos creados (vacíos) antes de registrarlos.
  '/api-aux.js',
  // Chat del turno (0173): jefes ↔ conductores en turno.
  '/api-chat-turno.js',
  '/api-op.js',
  '/chat-turno.js',
  '/api-cobro.js',
  '/api-puntos.js',
  '/api-referidos.js',
  '/api-pines.js',
  '/api-sorteo.js',
  '/api-encuesta.js',
  // Caja (0188): pedir pagos y la app del perfil finanzas.
  '/api-caja.js',
  // Estado de vuelos (0099).
  '/api-vuelos.js',
  '/vuelos-ui.js',
  '/admin-vuelos.js',
  '/admin-vuelos.css',
  '/api-jefe.js',
  '/api-ajustes.js',
  // Cámara dentro de la app para Android (24-oct-2026), antes de shift-flow.
  '/camara-app.js',
  '/shift-flow.js',
  '/aparatos.js',
  '/core.js',
  '/usuarios.js',
  '/admin-turnos-activos.js',
  '/admin-inspecciones.js',
  '/admin-repuestos.js',
  '/horario.js',
  '/admin-solicitudes.js',
  '/admin-disponibilidad.js',
  '/admin-personal.js',
  '/admin-calibracion.js',
  '/admin-tiempos-reales.js',
  '/admin-zonas.js',
  '/admin-conjuntos.js',
  '/zonas-dibujo.js',
  '/mapa-zonas.js',
  '/admin-flota.js',
  '/admin-balance.js',
  '/admin-ajuste-horas.js',
  '/admin-revision.js',
  '/driver-home.js',
  '/admin-recompensas.js',
  '/driver-horas.js',
  '/driver-perfil.js',
  '/driver-celular.js',
  '/driver-disponibilidad.js',
  '/driver-entrega.js',
  '/driver-tabs.js',
  '/admin-consola.js',
  '/admin-rutas.js',
  '/admin-rutas-v2.js',
  '/admin-ruta-julian.js',
  '/admin-entregas.js',
  '/admin-cambios.js',
  '/admin-reservas.js',
  '/admin-calificaciones.js',
  '/admin-pedido-externo.js',
  '/admin-tripulantes.js',
  '/admin-privados.js',
  '/admin-operacion.js',
  '/aux-rx-ui.js',
  '/aux-pausa.js',
  '/aux-shell.js',
  '/aux-registro.js',
  '/aux-residencias.js',
  '/aux-privado.js',
  '/aux-celebracion.js',
  '/aux-presentacion.js',
  '/aux-anuncio.js',
  '/aux-encuesta.js',
  '/aux-rx-inicio.js',
  '/aux-rx-viajes.js',
  '/aux-rx-avisos.js',
  '/aux-rx-viaje.js',
  '/aux-cierre.js',
  '/aux-rx-pedir.js',
  '/aux-rx-perfil.js',
  '/aux-rx-pagos.js',
  '/aux-rx-puntos.js',
  '/aux-rx-referidos.js',
  '/aux-rx-coord.js',
  '/aux-rx-vuelo.js',
  '/aux-rx-pines.js',
  '/aux-rx-sorteo.js',
  '/admin-chat.js',
  '/admin-coordinacion.js',
  '/admin-cobro.js',
  '/admin-puntos.js',
  '/admin-referidos.js',
  '/admin-pines.js',
  '/admin-encuesta.js',
  '/admin-caja.js',
  '/admin-caja-tablero.js',
  '/finanzas-cobros.js',
  '/finanzas.js',
  '/admin-acomodar.js',
  '/admin-cadena.js',
  '/admin-whatsapp.js',
  '/admin-asignacion-lista.js',
  '/auxiliar.js',
  '/driver-rutas.js',
  '/driver-op.js',
  '/driver-op-inicio.js',
  '/driver-gps-turno.js',
  '/driver-apoyo-turno.js',
  '/despacho-llegadas.js',
  '/ui-push.js',
  '/styles.css',
  '/rc-conductor.css',
  '/rc-auxiliar.css',
  '/rx-auxiliar.css',
  '/rx-aux-app.css',
  '/rx-aux-shell.css',
  '/rx-aux-inicio.css',
  '/rx-aux-anuncio.css',
  '/rx-aux-encuesta.css',
  '/rx-aux-viaje.css',
  '/rx-aux-pedir.css',
  '/rx-aux-select.css',
  '/rx-aux-perfil.css',
  '/rx-aux-pagos.css',
  '/rx-aux-puntos.css',
  '/rx-aux-referidos.css',
  '/rx-aux-pines.css',
  '/rx-aux-sorteo.css',
  '/rx-aux-coord.css',
  '/rx-aux-onboard.css',
  '/rt-conductor.css',
  '/rt-conductor-app.css',
  '/login-rx.css',
  '/aux-pausa.css',
  '/aparatos.css',
  '/admin-coordinacion.css',
  '/chat-turno.css',
  '/driver-op.css',
  '/admin-cobro.css',
  '/admin-calificaciones.css',
  '/admin-puntos.css',
  '/admin-referidos.css',
  '/admin-pines.css',
  '/admin-encuesta.css',
  '/admin-caja.css',
  '/admin-caja-tablero.css',
  '/finanzas.css',
  '/admin-inspecciones.css',
  '/admin-whatsapp.css',
  '/admin-conjuntos.css',
  '/admin-tiempos-reales.css',
  '/vuelos.css',
  '/admin-rutas-v2.css',
  '/admin-asignacion-lista.css',
  '/manifest.json',
  '/assets/navidad/telon.svg',
  '/assets/navidad/cenefa.svg',
  '/assets/pines/pinguino-saludo.webp',
  '/assets/pines/pinguino-gafas.webp',
  '/assets/pines/alas-r.webp',
  '/assets/pines/vaso-cafe.webp',
  '/assets/pines/gorra-piloto.webp',
  '/assets/pines/cola-avion.webp',
  '/assets/rendio-r.svg',
  '/assets/logo-enterprise.png',
  '/assets/logo-icon.svg',
  '/assets/logo-icon.png',
  '/assets/icon-192.png',
  '/assets/icon-512.png',
  '/assets/icon-180.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// --- Web Push (Fase 5) ---
// El servidor (Edge Function send-push) envía un payload JSON { title, body, url }.
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { body: event.data && event.data.text() }; }
  const title = data.title || 'Rendio';
  const options = {
    body: data.body || '',
    icon: '/assets/icon-192.png',
    badge: '/assets/icon-192.png',
    data: { url: data.url || '/' },
    tag: data.tag || undefined,
  };
  // Además de la notificación del sistema, avisa a las ventanas abiertas: el
  // rediseño del tripulante pinta el aviso dentro de la app (banner de 4 s) y
  // recarga sus viajes. Conductor y admin ignoran el mensaje.
  const avisarVentanas = self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then((wins) => wins.forEach((w) => {
      try { w.postMessage({ type: 'rendio-push', title, body: options.body, url: options.data.url }); } catch (_) {}
    }))
    .catch(() => {});
  event.waitUntil(Promise.all([self.registration.showNotification(title, options), avisarVentanas]));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if ('focus' in w) { w.navigate ? w.navigate(url) : null; return w.focus(); }
      }
      return self.clients.openWindow ? self.clients.openWindow(url) : null;
    })
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // No cachear nada que no sea del propio origen (Supabase, CDNs externos, etc.)
  if (url.origin !== self.location.origin) return;

  // GET only
  if (event.request.method !== 'GET') return;

  // Navegación (HTML): si la red falla Y no hay cache, sirve offline.html.
  // Así el usuario nunca ve "pantalla en blanco / sin conexión" del navegador.
  if (event.request.mode === 'navigate') {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        const networkFetch = fetch(event.request)
          .then((resp) => {
            if (resp && resp.status === 200 && resp.type === 'basic') {
              const clone = resp.clone();
              caches.open(CACHE_VERSION).then((cache) => cache.put(event.request, clone));
            }
            return resp;
          })
          .catch(() => cached || caches.match(OFFLINE_URL));
        return cached || networkFetch;
      })
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      const networkFetch = fetch(event.request)
        .then((resp) => {
          if (resp && resp.status === 200 && resp.type === 'basic') {
            const clone = resp.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(event.request, clone));
          }
          return resp;
        })
        .catch(() => cached); // si la red falla, sirve lo cacheado

      return cached || networkFetch;
    })
  );
});
