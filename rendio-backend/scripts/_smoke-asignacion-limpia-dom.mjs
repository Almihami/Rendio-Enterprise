// «Asignación limpia» (22-dic-2026) — prueba jsdom de la pantalla del JEFE (Rutas del día).
//
// Mismo arnés de _smoke-rutas-v2-dom.mjs y _smoke-ruta-julian-dom.mjs: index.html +
// admin-consola.js + admin-rutas.js + admin-rutas-v2.js + admin-ruta-julian.js (los de
// verdad, en una sola evaluación) con un Api FALSO (fixtures/rutas-v2-dia.js). El día de
// prueba se arma con las TRES clases de fila que ve el jefe: vueltas del tablero, una que
// armó el sistema y dos pegadas (una delegada y una tomada).
//
// Comprueba lo que pidió el rediseño:
//   A) la barra: a la vista quedan «Pegar ruta», «Más» y «Publicar» (el único de color);
//      «Más» abre y cierra (botón, Escape, tocar afuera, elegir), trae los 6 de siempre
//      con sus ids y en su orden (PreRuta justo antes de Optimizar), sin duplicados,
//      respeta `hidden` y `disabled`, y lleva el número de «Cambios de tripulantes»;
//   B) cada tarjeta deja a la vista UNA acción (el conductor) y «⋯» («Más acciones»);
//      lo demás va en la hoja de «⋯» con los MISMOS data-act / data-rj-* de antes;
//   C) cambiar el conductor de una vuelta son DOS toques en las tres clases de fila
//      (y dónde queda guardado: ya, o en el tablero hasta «Publicar»);
//   D) cero cuadros del navegador: ni `confirm(` ni `alert(` en el código, y un doble de
//      window.confirm / alert / prompt que FALLA si alguien lo llama; las preguntas salen
//      en la hoja de la app con el mismo texto y la misma consecuencia;
//   E) el detalle: un solo bloque de acciones;
//   F) lo que no se debía mover sigue en su sitio (#rv2-reparto, la vista anterior,
//      los dos «Publicar») y lo muerto no volvió.
//
//   cd rendio-backend && node scripts/_smoke-asignacion-limpia-dom.mjs
process.env.TZ = 'America/Bogota';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';

const APP = new URL('../../rendio-turnos/', import.meta.url).pathname;
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const read = (f) => readFileSync(APP + f, 'utf8');
let ok = 0, bad = 0;
const t = (n, c, d) => { if (c) { ok++; console.log('  ✓ ' + n); } else { bad++; console.log('  ✗ ' + n + (d != null && d !== '' ? ' → ' + d : '')); } };
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : null);
const nativos = [];   // toda llamada a un cuadro del navegador, de cualquier arranque

// mezcla: al día publicado del fixture se le suman la vuelta del sistema y las pegadas.
async function boot({ publicado = true, mezcla = true, conVuelta = true } = {}) {
  const dom = new JSDOM(read('index.html'), { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' });
  const w = dom.window;
  const errors = [], toasts = [];
  w.console.error = (...a) => { errors.push(a.map((x) => (x && x.message) || String(x)).join(' ')); };
  w.addEventListener('error', (e) => errors.push(e.message));
  w.RENDIO_CONFIG = {};
  w.state = { settings: { route_traffic_factor: 1 }, profile: { id: 'jefe', role: 'admin' } };
  w.toast = (m) => toasts.push(m);
  // Los cuadros del navegador: si alguien los llama, queda anotado y la prueba falla.
  ['confirm', 'alert', 'prompt'].forEach((k) => { w[k] = (m) => { nativos.push(k + ': ' + m); return k === 'confirm' ? false : null; }; });
  w.escapeHtml = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  w.$ = (s) => w.document.querySelector(s); w.$$ = (s) => w.document.querySelectorAll(s);
  w.fetch = async () => { throw new Error('sin red'); };
  w.eval(readFileSync(FIX + 'fake-leaflet.js', 'utf8'));
  w.eval(readFileSync(FIX + 'rutas-v2-dia.js', 'utf8'));
  w.RV2Fixture.instalarFetch(w);
  w.Api = {};
  const log = w.RV2Fixture.instalar(w.Api, { publicado });
  const DAY = w.RV2Fixture.DAY;
  Object.assign(log, { drv: [], horas: [], deleg: [], quitar: [], cancel: [], pasar: [], wa: 0 });
  const NOMBRE = { d1: 'Jorge Pérez', d2: 'Luis Arango', d3: 'Carlos Mejía', d4: 'Diego Salazar', d5: 'Rubén Díaz' };
  const p = (rid, name, j, at) => ({ stopId: 'pm-' + rid, rid, order: j + 1, status: 'pending', etaAt: `${DAY}T${at}:00-05:00`, name });
  let sueltas = !mezcla ? [] : [
    // La armó el sistema (cambio de vuelo): para tomar, nadie la ha tomado.
    { id: 'ra-sola', type: 'sal', status: 'planned', startAt: `${DAY}T09:40:00-05:00`, pool: true, autoCreated: true, manualDay: DAY,
      vehicleId: null, planCar: null, carro: 'Carro', placa: null, cap: 4, driverProfileId: null, conductor: 'Sin conductor', delegated: false,
      pendientes: [{ stopId: 'st-sola', rid: 'res-M', order: 1, status: 'pending', etaAt: `${DAY}T09:40:00-05:00`, name: 'Felipe Vélez' }], atendidas: [] },
    // Pegada y delegada a alguien de afuera.
    { id: 'pool-m1', type: 'sal', status: 'planned', startAt: `${DAY}T08:10:00-05:00`, pool: true, manualDay: DAY, deadlineAt: `${DAY}T08:50:00-05:00`, nota: '',
      vehicleId: null, planCar: null, carro: 'Carro', placa: null, cap: 4, driverProfileId: null, conductor: 'Sin conductor',
      delegated: true, delegateName: 'Felix Covault (Placa LLU676)', delegatePhone: '',
      pendientes: [p('res-I', 'Mateo Zapata', 0, '08:10'), p('res-J', 'Juliana Ossa', 1, '08:15')], atendidas: [] },
    // Pegada y tomada por un conductor de la app.
    { id: 'pool-m2', type: 'sal', status: 'planned', startAt: `${DAY}T08:30:00-05:00`, pool: true, manualDay: DAY, deadlineAt: `${DAY}T09:00:00-05:00`, nota: '',
      vehicleId: null, planCar: null, carro: 'Carro', placa: null, cap: 4, driverProfileId: 'd5', conductor: 'Rubén Díaz', delegated: false,
      pendientes: [p('res-N', 'Manuela Franco', 0, '08:30')], atendidas: [] },
  ];
  if (mezcla) {
    const pub0 = w.Api.getPublishedPlan;
    w.Api.getPublishedPlan = async (day, o) => {
      const r = await pub0(day, o);
      if (day !== DAY) return r;
      // Lo pegado sacó a Mateo y Juliana de su vuelta del tablero (ra-8) y Felipe va en la del sistema.
      const tablero = r.vueltas.filter((v) => v.id !== 'ra-8' && !v.pendientes.some((s) => s.rid === 'res-M'));
      return { ...r, vueltas: tablero.concat(sueltas.filter((v) => v.pool)) };
    };
  }
  if (conVuelta) w.Api.setVueltaDriver = async (id, d) => {
    log.drv.push([id, d]);
    const v = sueltas.find((x) => x.id === id); if (v) Object.assign(v, { driverProfileId: d, conductor: d ? NOMBRE[d] || 'Conductor' : 'Sin conductor', delegated: false });
    return { status: d ? 'planned' : 'draft', notified: 1 };
  };
  w.Api.adminManualRouteSetTimes = async (id, a) => { log.horas.push([id, a]); return { notified: 1 }; };
  w.Api.setRouteDelegated = async (id, on) => { log.deleg.push([id, on]); return { id, delegated: on, notified: 1 }; };
  w.Api.delegateRoute = async () => ({ delegated: true, notified: 0 });
  w.Api.adminCancelReservation = async (rid) => { log.cancel.push(rid); return { ok: true }; };
  w.Api.pasarReserva = async (...a) => { log.pasar.push(a); return {}; };
  w.Api.adminManualRouteClear = async (day) => { log.quitar.push(day); sueltas = sueltas.filter((v) => v.autoCreated); return 2; };
  w.RendioWhatsApp = { abrir() { log.wa++; } };
  try {
    w.eval(read('admin-consola.js') + '\n' + read('admin-rutas.js') + '\n' + read('admin-rutas-v2.js') + '\n' + read('admin-ruta-julian.js') +
      '\n;window.__T = { rt, renderRoutes, rtLoad, rtSavePlan, rtFirmaPlan };');
  } catch (e) { errors.push('eval: ' + e.message); }
  w.document.querySelector('section[data-panel="routes"]').classList.remove('hidden');
  const q = (s) => w.document.querySelector(s);
  const qa = (s) => [...w.document.querySelectorAll(s)];
  // Cada clic de la prueba cuenta como un toque del jefe (para «dos toques»).
  const x = { toques: 0 };
  const click = (el) => { if (!el) throw new Error('no existe el elemento'); x.toques++; el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true })); };
  const key = (k, target) => (target || w.document.activeElement || w.document.body).dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const sheet = () => q('#rv2-sheet');
  const cerrar = async () => { const b = q('#rv2-sheet:not([hidden]) [data-act="sclose"]'); if (b) { click(b); await wait(20); } };
  // La pregunta de la app (la que reemplazó a window.confirm): su texto, o null si no hay.
  const pregunta = () => (!sheet().hidden && q('#rv2-sheet #rv2-cf-txt') ? q('#rv2-cf-txt').textContent : null);
  const responder = async (si) => { click(si ? q('#rv2-cf-ok') : q('#rv2-sheet .rv2-sh-foot [data-act="sclose"]')); await wait(80); };
  await w.__T.renderRoutes();
  await wait(60);
  return { w, log, errors, toasts, q, qa, click, key, sheet, cerrar, pregunta, responder, x, DAY, V2: () => w.RendioRutasV2, T: () => w.__T, toastV2: () => txt(q('#rv2-toast')) };
}
const tablero = (b) => b.qa('#rv2-list .rv2-row[data-id]');
const sola = (b) => b.q('#rv2-list .rv2-row--sola');
const pegada = (b, id) => b.q(`#rv2-list .rv2-row--julian[data-julian="${id}"]`);
// Lo que se puede tocar en una tarjeta SIN contar las cajitas de los tripulantes (son el
// contenido de la vuelta: se tocan o se arrastran para moverlos, como siempre).
const acciones = (f) => [...f.querySelectorAll('button, a[href], select, input, textarea')].filter((e) => !e.matches('.rv2-p'));

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── A · La barra: «Pegar ruta», «Más» y «Publicar» ──');
const A = await boot();
{
  const { w, q, qa, click, key, log } = A;
  const bar = q('#routes-v2 .rv2-bar');
  const ORDEN = ['rv2-wa', 'rv2-reopt', 'rv2-enrutar', 'rv2-espera', 'rv2-xlsx', 'rv2-cambios'];
  const sueltos = [...bar.children].filter((c) => c.tagName === 'BUTTON').map((c) => c.id);
  t('en la barra quedan sueltos solo dos botones: «Pegar ruta» y «Publicar»', JSON.stringify(sueltos) === JSON.stringify(['rv2-julian', 'rv2-publish']), JSON.stringify(sueltos));
  t('…«Pegar ruta» dice eso (antes «Ruta de Julián») y conserva su id', txt(q('#rv2-julian')) === 'Pegar ruta', txt(q('#rv2-julian')));
  const antes = (a, c) => !!(a.compareDocumentPosition(c) & w.Node.DOCUMENT_POSITION_FOLLOWING);
  t('…en este orden: Pegar ruta → Más → Publicar', antes(q('#rv2-julian'), q('#rv2-mas')) && antes(q('#rv2-mas'), q('#rv2-publish')) && q('#rv2-mas').parentElement.parentElement === bar);
  t('«Publicar» es el único botón de color de la barra', qa('#routes-v2 .rv2-bar .rv2-btn--cta').length === 1 && q('#routes-v2 .rv2-bar .rv2-btn--cta').id === 'rv2-publish');
  t('siguen el título, el día ‹ ›, el chip de publicado y el buscador', !!bar.querySelector('.rv2-title') && bar.querySelectorAll('[data-act="nav"]').length === 2 && !!bar.querySelector('#rv2-pubChip') && !!bar.querySelector('.rv2-search input'));
  const mas = q('#rv2-mas'), menu = q('#rv2-menu');
  t('«Más»: botón con ícono ⋯ y el texto «Más», que anuncia un menú cerrado', !!mas.querySelector('svg') && txt(mas.querySelector('span')) === 'Más' && mas.getAttribute('aria-haspopup') === 'menu' && mas.getAttribute('aria-expanded') === 'false' && mas.getAttribute('aria-controls') === 'rv2-menu' && /Más acciones del día/.test(mas.getAttribute('aria-label')) && menu.hidden);
  const ids = qa('#rv2-menu .rv2-mi').map((e) => e.id);
  t('el menú trae los 6 de siempre, con sus ids y en su orden', JSON.stringify(ids) === JSON.stringify(ORDEN), JSON.stringify(ids));
  t('…PreRuta justo ANTES de Optimizar (lo exigen las pruebas de siempre)', q('#rv2-wa').nextElementSibling === q('#rv2-reopt'));
  t('…son los MISMOS elementos movidos: cada id existe una sola vez y ninguno quedó suelto en la barra', ORDEN.every((id) => qa(`[id="${id}"]`).length === 1 && q('#' + id).closest('#rv2-menu') && q('#' + id).parentElement !== bar), ORDEN.map((id) => id + ':' + qa(`[id="${id}"]`).length).join(' '));
  t('…cada uno con su nombre a la vista', txt(q('#rv2-wa')) === 'PreRuta' && /^(Re-optimizar|Optimizar)$/.test(txt(q('#rv2-reoptLabel'))) && txt(q('#rv2-enrutar')) === 'Repartir conductores' && /espera/i.test(txt(q('#rv2-espera'))) && txt(q('#rv2-xlsx')) === 'Excel del día' && /^Cambios de tripulantes/.test(txt(q('#rv2-cambios'))), ORDEN.map((id) => txt(q('#' + id))).join(' | '));
  // Abrir y cerrar.
  click(mas);
  t('tocar «Más» lo abre (aria-expanded) y el foco pasa a la primera opción', !menu.hidden && mas.getAttribute('aria-expanded') === 'true' && w.document.activeElement === q('#rv2-wa'), w.document.activeElement && w.document.activeElement.id);
  t('«Llegadas en espera» no aplica en este día: sigue oculto con el menú abierto', q('#rv2-espera').hidden);
  key('ArrowDown'); key('ArrowDown'); key('ArrowDown');
  t('con las flechas se recorre y se salta lo oculto (PreRuta → Optimizar → Repartir → Excel)', w.document.activeElement === q('#rv2-xlsx'), w.document.activeElement && w.document.activeElement.id);
  key('Escape');
  t('Escape lo cierra y el foco vuelve a «Más»', menu.hidden && mas.getAttribute('aria-expanded') === 'false' && w.document.activeElement === mas);
  click(mas); click(mas);
  t('tocar «Más» otra vez lo cierra', menu.hidden && mas.getAttribute('aria-expanded') === 'false');
  click(mas); click(q('#rv2-list'));
  t('tocar afuera lo cierra', menu.hidden);
  click(mas); click(menu);
  t('tocar el fondo oscuro (la hoja del celular) lo cierra', menu.hidden);
  click(mas); click(q('#rv2-wa')); await wait(10);
  t('elegir una opción hace lo suyo (PreRuta abre su módulo, una vez) y cierra el menú', log.wa === 1 && menu.hidden && mas.getAttribute('aria-expanded') === 'false', String(log.wa));
  // «Repartir conductores» sigue haciendo lo de «Enrutar»: su hoja.
  click(mas); click(q('#rv2-enrutar')); await wait(20);
  t('«Repartir conductores» (antes «Enrutar») abre lo mismo de antes y cierra el menú', menu.hidden && (!A.sheet().hidden || !!A.toastV2()), A.toastV2());
  await A.cerrar();
  // El número de «Cambios de tripulantes» se ve con el menú cerrado.
  const cb = q('#rv2-cambios'), bd = cb.querySelector('.rv2-badge'), n = q('#rv2-masN');
  t('sin cambios nuevos, «Más» no lleva número', n.hidden && !mas.classList.contains('is-new'));
  bd.textContent = '3'; bd.hidden = false; cb.classList.add('is-new'); await wait(20);
  t('con 3 cambios sin ver, «Más» lleva el 3 y lo dice a quien no ve', !n.hidden && txt(n) === '3' && mas.classList.contains('is-new') && /3 cambios nuevos de tripulantes/.test(mas.getAttribute('aria-label')), mas.getAttribute('aria-label'));
  bd.hidden = true; cb.classList.remove('is-new'); await wait(20);
  t('…y al verlos se le quita', n.hidden && !mas.classList.contains('is-new') && mas.getAttribute('aria-label') === 'Más acciones del día');
  // Un día sin traslados: Optimizar queda apagado y el menú lo respeta.
  click(q('#routes-v2 [data-act="nav"][data-dir="1"]')); await wait(80);
  t('día sin traslados: «Optimizar» queda apagado dentro del menú (y «Publicar» también)', q('#rv2-reopt').disabled && q('#rv2-publish').disabled && A.T().rt.day !== A.DAY, A.T().rt.day);
  click(mas);
  const foco = w.document.activeElement;
  t('…al abrir, el foco salta lo apagado', !menu.hidden && foco && foco.classList.contains('rv2-mi') && !foco.disabled && !foco.hidden, foco && foco.id);
  click(q('#rv2-reopt')); await wait(20);
  t('…tocar la opción apagada no cierra el menú ni hace nada', !menu.hidden && A.sheet().hidden && A.T().rt.lanes.every((l) => !(A.T().rt.order[l.id] || []).length));
  key('Escape');
  click(q('#routes-v2 [data-act="nav"][data-dir="-1"]')); await wait(80);
  t('sin errores de consola', A.errors.length === 0, A.errors.slice(0, 3).join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── B · Cada tarjeta: UNA acción a la vista (el conductor) y «⋯» ──');
{
  const b = A;
  const { q, qa, click } = b;
  const filas = qa('#rv2-list .rv2-row');
  const editables = filas.filter((f) => f.querySelector('.rv2-masbtn'));
  t('el día de prueba trae las tres clases de fila (tablero, la que armó el sistema, pegadas)', tablero(b).length >= 5 && !!sola(b) && !!pegada(b, 'pool-m1') && !!pegada(b, 'pool-m2'), String(filas.length));
  const mal = filas.map((f) => { const a = acciones(f); const k = a.map((e) => (e.matches('.rv2-drvbtn') ? 'conductor' : e.matches('.rv2-masbtn') ? 'mas' : e.className || e.tagName)).join('+'); return k === 'conductor+mas' || k === '' ? null : (f.dataset.id || f.dataset.julian || 'sistema') + '=' + k; }).filter(Boolean);
  t('en TODAS las tarjetas lo que se toca es el conductor y «⋯», nada más (las que ya arrancaron, nada)', mal.length === 0 && editables.length >= 7, mal.join(' ; ') + ' · editables ' + editables.length);
  t('ya no hay botones sueltos de hora, delegar ni cancelar en las tarjetas', !q('#rv2-list .rv2-row [data-act="hora"], #rv2-list .rv2-row [data-act="delegar"], #rv2-list .rv2-row [data-act="cancelarfila"], #rv2-list .rv2-row [data-rj-hora], #rv2-list .rv2-row [data-rj-deleg], #rv2-list .rj-acts, #rv2-list .rv2-xbtn, #rv2-list .rv2-hbtn, #rv2-list .rj-pick, #rv2-list select'));
  t('«⋯» se llama «Más acciones» y anuncia que abre una hoja', editables.every((f) => { const m = f.querySelector('.rv2-masbtn'); return m.getAttribute('aria-label') === 'Más acciones' && m.getAttribute('aria-haspopup') === 'dialog' && m.dataset.act === 'masfila' && /^Más acciones de /.test(m.title); }));
  // Tablero.
  const ft = q('#rv2-list .rv2-row[data-id="V-01·V2"]');
  const dt = ft.querySelector('.rv2-drvbtn');
  t('tablero: el conductor es un botón con su nombre («toca para cambiarlo»)', dt.tagName === 'BUTTON' && dt.dataset.act === 'assign' && dt.dataset.id === 'V-01·V2' && /Jorge Pérez/.test(txt(dt)) && /^Conductor de .*: Jorge Pérez\. Toca para cambiarlo$/.test(dt.getAttribute('aria-label')), dt.getAttribute('aria-label'));
  click(ft.querySelector('.rv2-masbtn')); await wait(20);
  const at = qa('#rv2-masacts > button');
  t('tablero · «⋯» abre la hoja «Más acciones» de esa vuelta', !b.sheet().hidden && txt(q('#rv2-shTitle')) === 'Más acciones' && /V-01/.test(txt(q('#rv2-sheet .rv2-sh-head p'))), txt(q('#rv2-sheet .rv2-sh-head')));
  t('…con lo demás, con los data-act de siempre: Cambiar hora, Delegar, Mover a cada persona y Cancelar traslado',
    JSON.stringify(at.map((e) => e.dataset.act)) === JSON.stringify(['hora', 'delegar', 'move', 'move', 'cancelarfila']) && at[0].dataset.id === 'V-01·V2' && at[1].dataset.id === 'V-01·V2' && at[2].dataset.from === 'V-01·V2' && !!at[2].dataset.crew && !!at[4].dataset.g
    && JSON.stringify(at.map((e) => txt(e.querySelector('b')).replace(/^Mover a .*/, 'Mover a…'))) === JSON.stringify(['Cambiar hora', 'Delegar', 'Mover a…', 'Mover a…', 'Cancelar traslado']), at.map((e) => e.dataset.act + ':' + txt(e.querySelector('b'))).join(' | '));
  t('…el conductor NO se repite ahí (ya está a la vista)', !q('#rv2-masacts [data-act="assign"]'));
  b.key('Escape'); await wait(20);
  t('…Escape la cierra', b.sheet().hidden);
  click(ft.querySelector('.rv2-masbtn')); await wait(20); click(q('#rv2-masacts [data-act="hora"]')); await wait(30);
  t('…«Cambiar hora» desde «⋯» abre la hoja de la hora de esa vuelta (la de siempre)', !b.sheet().hidden && /hora/i.test(txt(q('#rv2-shTitle'))) && !q('#rv2-masacts') && !!q('#rv2-sheet input'), txt(q('#rv2-shTitle')));
  await b.cerrar();
  // La que armó el sistema.
  const fs = sola(b), ds = fs.querySelector('.rv2-drvbtn');
  t('sistema: a la vista «Asignar conductor» (botón) y al lado cómo está («Para tomar · nadie la ha tomado»)', ds.tagName === 'BUTTON' && txt(ds) === 'Asignar conductor' && ds.dataset.rjDrv === 'ra-sola' && /^Asignar conductor a /.test(ds.getAttribute('aria-label')) && /Para tomar · nadie la ha tomado/.test(txt(fs.querySelector('.rv2-drvnote'))), txt(fs));
  click(fs.querySelector('.rv2-masbtn')); await wait(20);
  const as = qa('#rv2-masacts > button');
  t('sistema · «⋯»: Cambiar hora y Delegar (los data-rj-* de siempre), pasar a la persona y Cancelar traslado',
    !!q('#rv2-masacts [data-rj-hora="ra-sola"]') && !!q('#rv2-masacts [data-rj-deleg="ra-sola"][data-on="1"]') && !!q('#rv2-masacts [data-act="pasar"][data-rid="res-M"][data-from="ra-sola"]') && !!q('#rv2-masacts [data-act="cancelarfila"]') && !q('#rv2-masacts [data-rj-drv]'), as.map((e) => txt(e.querySelector('b'))).join(' | '));
  click(q('#rv2-masacts [data-rj-hora="ra-sola"]')); await wait(30);
  t('…«Cambiar hora» desde «⋯» abre la hoja con la hora de esa vuelta (09:40)', !!q('#rv2-sheet .rj-h-in') && /09:40/.test(q('#rv2-sheet .rj-h-in').value), txt(b.sheet()).slice(0, 120));
  await b.cerrar();
  // Las pegadas.
  const p1 = pegada(b, 'pool-m1'), p2 = pegada(b, 'pool-m2');
  t('pegada tomada: «Tomada por Rubén Díaz» ES el botón del conductor', p2.querySelector('.rv2-drvbtn').tagName === 'BUTTON' && /Tomada por Rubén Díaz/.test(txt(p2.querySelector('.rv2-drvbtn'))) && p2.querySelector('.rv2-drvbtn').dataset.rjDrv === 'pool-m2' && p2.querySelector('.rv2-drvbtn').dataset.actual === 'd5', txt(p2));
  t('pegada delegada: «Delegada · Felix Covault…» ES el botón del conductor', /Delegada · Felix Covault/.test(txt(p1.querySelector('.rv2-drvbtn'))) && p1.querySelector('.rv2-drvbtn').dataset.rjDrv === 'pool-m1', txt(p1));
  click(p2.querySelector('.rv2-masbtn')); await wait(20);
  t('pegada tomada · «⋯»: Cambiar hora, Delegar, pasar a la persona y Cancelar traslado',
    JSON.stringify(qa('#rv2-masacts > button').map((e) => txt(e.querySelector('b')))) === JSON.stringify(['Cambiar hora', 'Delegar', 'Pasar a Manuela Franco a otra vuelta', 'Cancelar traslado']) && !!q('#rv2-masacts [data-rj-hora="pool-m2"]') && !!q('#rv2-masacts [data-rj-deleg="pool-m2"][data-on="1"]') && !!q('#rv2-masacts [data-act="pasar"][data-rid="res-N"]'), qa('#rv2-masacts > button').map((e) => txt(e.querySelector('b'))).join(' | '));
  await b.cerrar();
  click(p1.querySelector('.rv2-masbtn')); await wait(20);
  t('pegada delegada · «⋯»: Cambiar hora, Cambiar a quién, Devolver, pasar a cada persona y Cancelar traslado',
    JSON.stringify(qa('#rv2-masacts > button').map((e) => txt(e.querySelector('b')))) === JSON.stringify(['Cambiar hora', 'Cambiar a quién', 'Devolver', 'Pasar a Mateo Zapata a otra vuelta', 'Pasar a Juliana Ossa a otra vuelta', 'Cancelar traslado']) && !!q('#rv2-masacts [data-rj-deleg="pool-m1"][data-on="0"]'), qa('#rv2-masacts > button').map((e) => txt(e.querySelector('b'))).join(' | '));
  await b.cerrar();
  t('la hoja de «⋯» cierra con su botón «Cerrar»', b.sheet().hidden);
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── C · Cambiar el conductor de una vuelta: DOS toques ──');
{
  const b = A;
  const { q, qa, click, log, x, T, V2 } = b;
  // 1) Tablero, vuelta ya publicada: al tocar la opción se guarda y se avisa ya.
  const ID = 'V-02·V1';
  const lane = T().rt.lanes.find((l) => l.id === ID);
  log.drv.length = 0; log.saved.length = 0; x.toques = 0;
  click(q(`#rv2-list .rv2-row[data-id="${ID}"] .rv2-drvbtn`)); await wait(20);
  const op = q('#rv2-sheet [data-pick="d3"]');
  t('toque 1 · el conductor de la tarjeta abre «Conductor de esta vuelta»', x.toques === 1 && !b.sheet().hidden && txt(q('#rv2-shTitle')) === 'Conductor de esta vuelta' && !!op, txt(q('#rv2-shTitle')));
  t('…sin botón de confirmar: dice que al tocar una opción se guarda y se avisa ya', !q('#rv2-doAssign') && !q('#rv2-doPub') && !q('#rv2-sheet [role="radio"]') && /Al tocar una opción se guarda y se avisa ya/.test(txt(q('#rv2-pubone'))) && op.dataset.guarda === 'ya', txt(q('#rv2-pubone')));
  t('…«Solo en el tablero» sigue existiendo: es una casilla, sin marcar al abrir', !!q('#rv2-soloTablero') && !q('#rv2-soloTablero').checked && /Dejarlo solo en el tablero/.test(txt(q('#rv2-sheet .rv2-solo'))));
  click(op); await wait(40);
  t('toque 2 · elegir a Carlos guarda SOLO esa vuelta en la base y cierra la hoja', x.toques === 2 && log.drv.length === 1 && log.drv[0][0] === lane.raId && log.drv[0][1] === 'd3' && b.sheet().hidden && log.saved.length === 0, JSON.stringify([x.toques, log.drv, log.saved.length]));
  t('…la tarjeta queda con Carlos y el aviso dice que se publicó solo esa', /Carlos Mejía/.test(txt(q(`#rv2-list .rv2-row[data-id="${ID}"] .rv2-drvbtn`))) && /^Publicado: Carlos Mejía hace la vuelta/.test(b.toastV2()) && !q('#rv2-toast [data-act="undo"]'), b.toastV2());
  // 2) La misma hoja con la casilla: queda en el tablero y sale con «Publicar».
  log.drv.length = 0; x.toques = 0;
  click(q(`#rv2-list .rv2-row[data-id="${ID}"] .rv2-drvbtn`)); await wait(20);
  const c = q('#rv2-soloTablero'); c.checked = true; c.dispatchEvent(new b.w.Event('change', { bubbles: true }));
  t('con la casilla marcada, cada opción dice que queda en el tablero', q('#rv2-sheet [data-pick="d1"]').dataset.guarda === 'tablero' && /queda solo en el tablero/.test(txt(q('#rv2-pubone'))), txt(q('#rv2-pubone')));
  click(q('#rv2-sheet [data-pick="d1"]')); await wait(40);
  t('…y elegir NO va a la base: queda en el tablero, con «Deshacer», pendiente de «Publicar»', log.drv.length === 0 && V2().dia().byId[ID].driverId === 'd1' && !!q('#rv2-toast [data-act="undo"]') && T().rt.firmaPublicada !== T().rtFirmaPlan(), JSON.stringify(log.drv) + ' ' + b.toastV2());
  click(q('#rv2-toast [data-act="undo"]')); await wait(30);
  t('…«Deshacer» lo devuelve', V2().dia().byId[ID].driverId === 'd3', V2().dia().byId[ID].driverId);
  // 3) La que armó el sistema.
  log.drv.length = 0; x.toques = 0;
  click(sola(b).querySelector('.rv2-drvbtn')); await wait(20);
  const os = qa('#rv2-sheet [data-rj-drv-pick]').filter((e) => !e.disabled && e.dataset.rjDrvPick !== '__none');
  t('sistema · toque 1: sale la hoja con los conductores (sin lista desplegable ni «Asignar»)', x.toques === 1 && txt(q('#rv2-shTitle')) === 'Conductor de esta vuelta' && os.length > 0 && !q('#rv2-sheet select') && !q('#rv2-sheet [data-rj-drv-ok]'), String(os.length));
  const elegido = os[0].dataset.rjDrvPick;
  click(os[0]); await wait(80);
  t('sistema · toque 2: guarda esa vuelta en la base (setVueltaDriver ra-sola) y cierra', x.toques === 2 && JSON.stringify(log.drv) === JSON.stringify([['ra-sola', elegido]]) && b.sheet().hidden, JSON.stringify(log.drv));
  const ds = sola(b) && sola(b).querySelector('.rv2-drvbtn');
  t('…y la tarjeta queda con su conductor, que es el botón para cambiarlo', !!ds && ds.dataset.actual === elegido && /Toca para cambiarlo/.test(ds.getAttribute('aria-label')) && !sola(b).querySelector('.rv2-drvnote'), sola(b) ? txt(sola(b)) : 'sin fila');
  // 4) La pegada.
  log.drv.length = 0; x.toques = 0;
  click(pegada(b, 'pool-m2').querySelector('.rv2-drvbtn')); await wait(20);
  const quitar = q('#rv2-sheet [data-rj-drv-pick="__none"]');
  const o2 = qa('#rv2-sheet [data-rj-drv-pick]').find((e) => !e.disabled && e.dataset.rjDrvPick !== '__none' && e.dataset.rjDrvPick !== 'd5');
  t('pegada · toque 1: la hoja trae los conductores y «Sin conductor» (porque ya tiene uno)', x.toques === 1 && !!o2 && !!quitar, txt(b.sheet()).slice(0, 160));
  const e2 = o2.dataset.rjDrvPick;
  click(o2); await wait(80);
  t('pegada · toque 2: guarda esa vuelta en la base (setVueltaDriver pool-m2) y cierra', x.toques === 2 && JSON.stringify(log.drv) === JSON.stringify([['pool-m2', e2]]) && b.sheet().hidden, JSON.stringify(log.drv));
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}
{
  // 5) Día SIN publicar: se arma con «Optimizar» DESDE EL MENÚ y el conductor queda en el tablero.
  const b = await boot({ publicado: false, mezcla: false });
  const { q, click, x, V2, log } = b;
  t('día sin publicar: «Optimizar» está encendido dentro de «Más»', !q('#rv2-reopt').disabled && !!q('#rv2-reopt').closest('#rv2-menu') && txt(q('#rv2-reoptLabel')) === 'Optimizar', txt(q('#rv2-reoptLabel')));
  click(q('#rv2-mas')); click(q('#rv2-reopt')); await wait(1300);
  t('…y desde ahí arma el día (también en el celular: ya no se esconde)', q('#rv2-menu').hidden && V2().dia().routes.length > 0, String(V2().dia().routes.length));
  const fila = tablero(b).find((f) => f.querySelector('.rv2-drvbtn'));
  const id = fila.dataset.id, antes = V2().dia().byId[id].driverId;
  log.drv.length = 0; x.toques = 0;
  click(fila.querySelector('.rv2-drvbtn')); await wait(20);
  const op = b.qa('#rv2-sheet [data-pick]').find((e) => !e.disabled && !/^__/.test(e.dataset.pick) && e.dataset.pick !== antes);
  t('sin publicar · toque 1: la hoja dice que queda en el tablero (no hay casilla: no hay nada publicado)', x.toques === 1 && !!op && op.dataset.guarda === 'tablero' && !q('#rv2-soloTablero') && /Al tocar una opción queda en el tablero/.test(txt(q('#rv2-pubone'))), txt(q('#rv2-pubone')));
  const nuevo = op.dataset.pick;
  click(op); await wait(40);
  t('sin publicar · toque 2: queda en el tablero, sin ir a la base, y se puede deshacer', x.toques === 2 && V2().dia().byId[id].driverId === nuevo && log.drv.length === 0 && b.sheet().hidden && !!q('#rv2-toast [data-act="undo"]'), JSON.stringify([V2().dia().byId[id].driverId, nuevo, log.drv]));
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── D · Cero cuadros del navegador: las preguntas son de la app ──');
{
  ['admin-rutas-v2.js', 'admin-ruta-julian.js'].forEach((f) => {
    const lineas = read(f).split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => /\b(confirm|alert|prompt)\(/.test(l));
    t(`${f}: ni confirm( ni alert( ni prompt( en el código`, lineas.length === 0, lineas.slice(0, 4).map(([n, l]) => n + ': ' + l.trim().slice(0, 80)).join(' ¦ '));
  });
  const b = await boot();
  const { q, click, log, T, V2 } = b;
  // «Quitar la ruta» (antes window.confirm).
  click(q('#rv2-list [data-rj-dia="quitar"]')); await wait(30);
  t('«Quitar la ruta» pregunta en la hoja de la app, con el texto de siempre', /^¿Quitar la ruta de Julián del lun 12 oct\? Se borran sus vueltas que no han arrancado \(también las ya tomadas\) y esos tripulantes quedan sin carro en el tablero/.test(b.pregunta() || '') && txt(q('#rv2-shTitle')) === 'Confirma antes de seguir', b.pregunta());
  t('…con «No, dejar como está» y «Sí, quitar la ruta», y la hoja queda descrita por la pregunta', txt(q('#rv2-sheet .rv2-sh-foot [data-act="sclose"]')) === 'No, dejar como está' && txt(q('#rv2-cf-ok')) === 'Sí, quitar la ruta' && b.sheet().getAttribute('aria-describedby') === 'rv2-cf-txt');
  await b.responder(false);
  t('decir que no: no borra nada y la hoja se cierra', log.quitar.length === 0 && b.sheet().hidden && !!pegada(b, 'pool-m1'));
  click(q('#rv2-list [data-rj-dia="quitar"]')); await wait(30); b.key('Escape'); await wait(60);
  t('Escape es «no»', log.quitar.length === 0 && b.sheet().hidden && b.pregunta() === null);
  click(q('#rv2-list [data-rj-dia="quitar"]')); await wait(30); await b.responder(true); await wait(60);
  t('decir que sí: la quita (la misma consecuencia de antes)', JSON.stringify(log.quitar) === JSON.stringify([b.DAY]) && !pegada(b, 'pool-m1') && !pegada(b, 'pool-m2'), JSON.stringify(log.quitar));
  // Cambiar de día con cambios propios sin publicar (antes window.confirm).
  const fila = tablero(b).find((f) => f.querySelector('.rv2-drvbtn'));
  click(fila.querySelector('.rv2-drvbtn')); await wait(20);
  const c = q('#rv2-soloTablero'); c.checked = true; c.dispatchEvent(new b.w.Event('change', { bubbles: true }));
  click(b.qa('#rv2-sheet [data-pick]').find((e) => !e.disabled && !/^__/.test(e.dataset.pick))); await wait(40);
  click(q('#routes-v2 [data-act="nav"][data-dir="1"]')); await wait(40);
  t('cambiar de día con cambios sin publicar pregunta en la hoja de la app', b.pregunta() === 'Hay cambios sin publicar en Lun 12 oct. Si cambias de día se pierden. ¿Cambiar de todos modos?' && txt(q('#rv2-cf-ok')) === 'Sí, cambiar de día', b.pregunta());
  await b.responder(false);
  t('…«no»: se queda en el día', T().rt.day === b.DAY && b.sheet().hidden, T().rt.day);
  click(q('#routes-v2 [data-act="nav"][data-dir="1"]')); await wait(40); await b.responder(true); await wait(60);
  t('…«sí»: cambia de día', T().rt.day === '2026-10-13', T().rt.day);
  // Una pregunta encima de otra hoja: al contestar se vuelve a la hoja que había.
  const b2 = await boot();
  b2.click(tablero(b2).find((f) => f.querySelector('.rv2-masbtn')).querySelector('.rv2-masbtn')); await wait(20);
  let resp = 'pendiente';
  b2.V2().confirmar('¿Seguro que quieres seguir?', { si: 'Sí, seguir' }).then((r) => { resp = r; });
  await wait(20);
  t('una pregunta encima de la hoja «⋯» la tapa mientras se contesta', b2.pregunta() === '¿Seguro que quieres seguir?' && !b2.q('#rv2-masacts'));
  await b2.responder(false);
  t('…al contestar se vuelve a la hoja que había, tal cual (y «no» = false)', resp === false && !b2.sheet().hidden && !!b2.q('#rv2-masacts') && txt(b2.q('#rv2-shTitle')) === 'Más acciones' && !b2.sheet().hasAttribute('aria-describedby'), String(resp));
  await b2.cerrar();
  let r2 = 'pendiente';
  b2.V2().confirmar('¿Otra?').then((r) => { r2 = r; }); await wait(20); await b2.responder(true);
  t('…sin hoja debajo, «sí» = true y la hoja se cierra', r2 === true && b2.sheet().hidden, String(r2));
  t('sin errores de consola', b.errors.length === 0 && b2.errors.length === 0, b.errors.concat(b2.errors).slice(0, 3).join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── E · El detalle: un solo bloque de acciones ──');
{
  const b = await boot();
  const { q, qa, click } = b;
  click(q('#rv2-list .rv2-row[data-id="V-01·V2"]')); await wait(30);
  const acts = qa('#rv2-detail .rv2-dacts button');
  t('el detalle trae UN bloque de acciones: Cambiar conductor, Cambiar hora, Delegar y Cancelar traslado', qa('#rv2-detail .rv2-dacts').length === 1 && JSON.stringify(acts.map(txt)) === JSON.stringify(['Cambiar conductor', 'Cambiar hora', 'Delegar', 'Cancelar traslado']) && JSON.stringify(acts.map((e) => e.dataset.act)) === JSON.stringify(['assign', 'hora', 'delegar', 'cancelarfila']), acts.map(txt).join(' | '));
  t('…sin botones repetidos en otras partes del detalle ni el pie de antes', qa('#rv2-detail [data-act="assign"]').length === 1 && qa('#rv2-detail [data-act="hora"]').length === 1 && !q('#rv2-detail .rv2-drv button') && !q('#rv2-detail .rv2-dfoot') && !q('#rv2-detail .rv2-caprow'));
  t('…y el botón de cerrar (en el celular, «Volver a la lista»)', qa('#rv2-detail [data-act="close"]').length >= 1 && qa('#rv2-detail [data-act="close"]').every((e) => !!e.getAttribute('aria-label')), qa('#rv2-detail [data-act="close"]').map((e) => e.getAttribute('aria-label')).join(' | '));
  click(q('#rv2-detail .rv2-dacts [data-act="assign"]')); await wait(20);
  t('«Cambiar conductor» del detalle abre la misma hoja de dos toques', txt(q('#rv2-shTitle')) === 'Conductor de esta vuelta' && !q('#rv2-doAssign'));
  await b.cerrar();
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── F · Lo que no se debía mover, y lo muerto ──');
{
  const b = await boot();
  const { q, qa } = b;
  const rp = q('#rv2-reparto');
  t('#rv2-reparto (Reparto en vivo, de otro módulo) sigue en su sitio: dentro de #routes-v2, justo debajo de #rv2-say', !!rp && rp.parentElement === q('#routes-v2') && rp.previousElementSibling === q('#rv2-say') && rp.classList.contains('rp'), rp && rp.previousElementSibling && rp.previousElementSibling.id);
  const css = read('admin-rutas-v2.css');
  t('…y admin-rutas-v2.css no le pone estilos', !/rv2-reparto/.test(css) && !/(^|[\s,>+~])\.rp[\s.{:,[-]/m.test(css));
  t('la «Vista anterior» (#routes-ui) sigue en la página', !!q('#routes-ui') && !!q('#routes-ui').closest('section[data-panel="routes"]'));
  t('los dos «Publicar» siguen: el de la barra y el fijo de abajo del celular', !!q('#routes-v2 .rv2-bar > #rv2-publish') && !!q('#routes-v2 .rv2-mbar > #rv2-publishM') && q('#rv2-publish').disabled === q('#rv2-publishM').disabled);
  t('la hoja, el fondo y el aviso siguen fuera de #routes-v2 (encima de todo)', ['#rv2-sheet', '#rv2-scrim', '#rv2-toast'].every((s) => q(s) && !q(s).closest('#routes-v2')));
  const v2 = read('admin-rutas-v2.js'), rj = read('admin-ruta-julian.js');
  t('lo muerto no volvió · pantalla: ni data-act="vista", ni «Autoasignar todos», ni «Cambiar pedido»', !q('[data-act="vista"]') && !q('[data-act="autoassign"]') && !q('[data-act="cambiarpedido"]') && !q('.rv2-hbtn') && !q('.rv2-dfoot'));
  // (data-rj-pick es otra cosa y sigue viva: el «¿Quién es?» al pegar la ruta.)
  const muerto = [[v2, /autoassign|autoAssign\b|cambiarpedido|CambiarPedido|_isoCercaDe|rv2-hbtn|rv2-dfoot|rv2-caprow/], [css, /rv2-hbtn|rv2-dfoot|rv2-caprow|\.rj-pick/], [rj, /class="rj-pick|\.rj-pick|data-rj-drv-ok|data-rj-drv-x/]].map(([s, re]) => (s.match(re) || [])[0]).filter(Boolean);
  t('lo muerto no volvió · código: autoassign, cambiarpedido, .rv2-hbtn, .rv2-dfoot, .rv2-caprow, .rj-pick y el «Asignar» de la tarjeta', muerto.length === 0, muerto.join(' '));
  t('la vista anterior sigue teniendo cómo entrar desde el código (RendioRutasV2.aVista)', typeof b.V2().aVista === 'function');
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}

t('en TODA la prueba nadie llamó a window.confirm / alert / prompt', nativos.length === 0, nativos.slice(0, 3).join(' ¦ '));

console.log(`\n${ok}/${ok + bad} pasaron${bad ? ' · ' + bad + ' FALLARON' : ''}`);
console.log('NO cubierto: el layout (jsdom no dibuja): que la barra no se desborde ni tape nada a 360/390/640 px, el corte en dos renglones por debajo de ~1340 px de ancho útil, la ventanita de «Más» en computador y su hoja de abajo en el celular, áreas de toque ≥ 40/44 px, el detalle a pantalla completa en el celular, que el aviso no tape la barra de «Publicar» ni la zona segura del iPhone; el freno de 400 ms contra el doble toque (solo aplica a toques de verdad: e.isTrusted); el teclado y los lectores de pantalla reales; la base real (RLS, que setVueltaDriver y compañía respondan así), el push y el módulo «Reparto en vivo» (solo se mira que su sección siga en su sitio).');
process.exit(bad ? 1 : 0);
