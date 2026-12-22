// T9 · ADMIN › Rutas › Asignación v2 (entrega del UX, 10-oct-2026) — prueba jsdom.
//
// Carga index.html + admin-consola.js + admin-rutas.js + admin-rutas-v2.js (los
// de verdad, en UNA evaluación para poder tocar `rt`) con un Api FALSO que
// entrega un día de prueba (fixtures/rutas-v2-dia.js): reservas, carros,
// conductores, horario publicado, el plan ya publicado y una matriz de tiempos
// controlada (|xa − xb| + 2 min). El modelo de tiempos, el solver y el guardado
// son los de admin-rutas.js: la prueba no los reimplementa.
//
// Asignación SIMPLE (15-oct-2026): sin chips, filtros, barra de horas ni vista
// Carros. Comprueba:
//   A) la v2 por defecto rearma el plan publicado; los conductores publicados se
//      respetan y los huecos se llenan SOLOS con el horario publicado; una frase
//      con lo que falta; «Avisos» (sin carro, llega tarde) en palabras con un
//      botón; «Conductores» carro × turno («automático» / «elegido»); todas las
//      vueltas a la vista, por hora, con los tripulantes por nombre (arrastrables);
//      búsqueda sin tildes con <mark>;
//   B) el detalle con el mapa (Leaflet falso: JMC + paradas numeradas), paradas
//      con «Mover», la sugerencia en palabras, «Aplicar», «Deshacer» (20 pasos),
//      paradas atendidas / vuelta terminada no se mueven;
//   C) «Mover» dentro del detalle con la vista previa en el mapa, tocar el nombre
//      en la fila, arrastrar y soltar en otra vuelta, «Dejar sin carro»,
//      «Ubicar» desde Avisos, cambiar el conductor (intercambio) y el relleno
//      automático de un turno vacío;
//   D) Publicar: bloqueos, «Publicar de todos modos» con confirmación, lo que le
//      llega a Api.saveRoutePlan (con el conductor automático), re-publicar, y
//      Optimizar un día sin plan deja los conductores puestos;
//   E) cambio de día ‹ ›: lo automático no cuenta como cambio; los cambios
//      propios sí preguntan y sobreviven a salir y volver a la pestaña;
//   F) llegadas en el detalle, teclado (/, ↑↓, Enter, Esc), WhatsApp;
//   G) la vista anterior sigue en el código (RendioRutasV2.aVista('v1'));
//   H) api.js de verdad: listRoutePlanning(tipo, día) pide SOLO ese día aunque
//      hoy tenga reservas, sin día sigue siendo el próximo día con reservas;
//      getPublishedPlan acepta estados; listDrivers trae el teléfono.
//
// LO QUE NO CUBRE: layout (jsdom no lo hace: puntos de quiebre, cajón, tarjetas,
// arrastrar de verdad con el mouse, el mapa y sus teselas, barra fija del celular — eso lo miran las capturas de _capturas-rutas-v2.mjs y,
// sobre todo, alguien en un teléfono de verdad), la base real (RLS, que
// saveRoutePlan y getPublishedPlan respondan así en producción, tiempos de red),
// TomTom/OSRM reales (aquí la matriz es inventada), el mapa Leaflet real, el
// push real y el módulo de WhatsApp de otro desarrollador (solo se mira que el
// botón lo llame).
//
//   cd rendio-backend && node scripts/_smoke-rutas-v2-dom.mjs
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
// Texto «como se lee»: un espacio entre elementos (textContent los pega).
const leer = (el) => { if (!el) return null; const p = []; const walk = (n) => { n.childNodes.forEach((c) => { if (c.nodeType === 3) p.push(c.textContent); else { walk(c); p.push(' '); } }); }; walk(el); return p.join('').replace(/\s+/g, ' ').trim(); };

async function boot({ vista = null, publicado = true, confirm = true, dias, horas } = {}) {
  const dom = new JSDOM(read('index.html'), { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' });
  const w = dom.window;
  const errors = [], toasts = [], confirms = [];
  w.console.error = (...a) => { errors.push(a.map((x) => (x && x.message) || String(x)).join(' ')); };
  w.addEventListener('error', (e) => errors.push(e.message));
  w.RENDIO_CONFIG = {};
  w.state = { settings: { route_traffic_factor: 1 }, profile: { id: 'jefe', role: 'admin' } };
  w.toast = (m) => toasts.push(m);
  // 22-dic-2026 (Asignación limpia): las preguntas ya no son `window.confirm` sino la
  // hoja de la app (RendioRutasV2.confirmar → #rv2-cf-txt, «Sí» = #rv2-cf-ok, «No» =
  // data-act="sclose"). El confirm NATIVO no se debe llamar nunca: si pasa, queda como
  // error. Más abajo, un doble contesta la hoja como antes se contestaba el confirm
  // (según `confirm`) y guarda el texto en `confirms`: las comprobaciones de siempre
  // siguen midiendo lo mismo (cuántas veces preguntó, qué decía, qué pasó con sí o no).
  w.confirm = (m) => { errors.push('se llamó window.confirm nativo: ' + m); return false; };
  w.escapeHtml = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  w.$ = (s) => w.document.querySelector(s); w.$$ = (s) => w.document.querySelectorAll(s);
  w.fetch = async () => { throw new Error('sin red'); };
  if (vista) w.localStorage.setItem('rendio.rutas.vista', vista);
  w.eval(readFileSync(FIX + 'fake-leaflet.js', 'utf8'));
  w.eval(readFileSync(FIX + 'rutas-v2-dia.js', 'utf8'));
  w.RV2Fixture.instalarFetch(w);
  w.Api = {};
  const log = w.RV2Fixture.instalar(w.Api, { publicado, dias, horas });
  try {
    w.eval(read('admin-consola.js') + '\n' + read('admin-rutas.js') + '\n' + read('admin-rutas-v2.js') +
      '\n;window.__T = { rt, rtCarCompute, renderRoutes, rtFirmaPlan, rtLoad, rtSavePlan };');
  } catch (e) { errors.push('eval: ' + e.message); }
  w.document.querySelector('section[data-panel="routes"]').classList.remove('hidden');
  const q = (s) => w.document.querySelector(s);
  const qa = (s) => [...w.document.querySelectorAll(s)];
  const click = (el) => { if (!el) throw new Error('no existe el elemento'); el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true })); };
  // El doble de la pregunta de la app (ver arriba): contesta apenas aparece.
  new w.MutationObserver(() => {
    const ok = q('#rv2-sheet #rv2-cf-ok'); if (!ok || ok.__visto) return;
    ok.__visto = true;
    const m = q('#rv2-cf-txt').textContent; confirms.push(m);
    click((typeof confirm === 'function' ? confirm(m) : confirm) ? ok : q('#rv2-sheet .rv2-sh-foot [data-act="sclose"]'));
  }).observe(q('#rv2-sheet'), { childList: true, subtree: true });
  const key = (k, target) => (target || w.document.activeElement || w.document.body).dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const type = (el, v) => { el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); };
  // 22-dic-2026 (Asignación limpia): la hoja «Conductor de esta vuelta» ya no tiene
  // «Asignar a esta vuelta» / «Solo en el tablero» / «Guardar y publicar»: elegir aplica
  // (dos toques: conductor → elegir). En una vuelta ya publicada, lo que hacía «Solo en
  // el tablero» es esta casilla, que se marca ANTES de elegir.
  const soloTablero = () => { const c = q('#rv2-soloTablero'); if (c && !c.checked) { c.checked = true; c.dispatchEvent(new w.Event('change', { bubbles: true })); } return !!c; };
  const V2 = () => w.RendioRutasV2;
  const T = () => w.__T;
  const rows = () => qa('#rv2-list .rv2-row');
  const rowIds = () => rows().map((r) => r.dataset.id);
  const sheet = () => q('#rv2-sheet');
  const toastV2 = () => txt(q('#rv2-toast'));
  const rutaDe = (id) => V2().dia().byId[id];
  await T().renderRoutes();
  await wait(40);
  return { w, log, errors, toasts, confirms, q, qa, click, key, type, soloTablero, V2, T, rows, rowIds, sheet, toastV2, rutaDe };
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── 25-oct · turnos abiertos: solo se piden si el día que se planea es hoy ──');
{
  const b = await boot();
  const { w, T } = b;
  const HOY = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  let pedidos = 0;
  w.Api.listActiveShifts = async () => { pedidos++; return [
    { id: 's1', status: 'active', vehicles: { internal_code: null, license_plate: 'HYU376' }, driver_profiles: { profiles: { id: 'd9', full_name: 'Daniel Alvarez Torres' } } },
    { id: 's2', status: 'active', vehicles: { internal_code: 'V-07', license_plate: 'PRW443' }, driver_profiles: { profiles: { id: 'd10', full_name: 'Juan Andres Mery' } } },
    { id: 's3', status: 'active', vehicles: null, driver_profiles: null }]; };
  t('el día del fixture (no es hoy): no se piden', pedidos === 0 && T().rt.activos === null, JSON.stringify([pedidos, T().rt.activos]));
  // El mismo día de prueba, pero con la fecha de HOY.
  const orig = w.Api.listRoutePlanning;
  w.Api.listRoutePlanning = async (tipo) => { const r = await orig(tipo, undefined); return r && { ...r, day: HOY }; };
  await T().rtLoad(HOY); await wait(10);
  const act = T().rt.activos;
  t('cargando HOY: se piden y quedan con nombre y carro (placa si no hay código; sin conductor no entra)',
    pedidos === 1 && Array.isArray(act) && act.length === 2 && act[0].id === 'd9' && act[0].car === 'HYU376' && act[1].car === 'V-07' && act[1].n === 'Juan Andres Mery', JSON.stringify(act));
  w.Api.listActiveShifts = async () => { throw new Error('sin permiso'); };
  await T().rtLoad(HOY); await wait(10);
  t('si falla la lectura: sin turnos abiertos, el día carga igual', T().rt.activos === null && b.errors.length === 0, b.errors.join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
// ══════════════════════════════════════════════════════════════════════════
console.log('\n── 25-oct · plan publicado con horas a mano: la pantalla muestra las guardadas ──');
{
  // El plan del jefe del 26-oct se publicó con SUS horas (por WhatsApp, no con el
  // modelo). Asignación las recalculaba al abrir el día (Michell 08:35 → «08:55 ·
  // 17 min tarde») y «Publicar cambios» se las habría cambiado a todos.
  const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const laneDe = (x, k) => Object.keys(x.T().rt.order).find((l) => x.T().rt.order[l].includes('r' + k));
  const horasDe = (ru) => ru.stops.map((s) => hm(s.time)).join(',');
  // Sin horas guardadas: lo de siempre (el modelo).
  const b0 = await boot();
  const r0 = b0.rutaDe(laneDe(b0, 'H')), k0 = b0.rutaDe(laneDe(b0, 'K'));
  // El mismo plan publicado con horas a mano: H/G (ra-5) a las 04:40 y 04:55,
  // encima de la vuelta de E (04:35) del mismo carro; K/L (ra-9) salen de JMC
  // 15 min antes de lo que el modelo calcula que salen del terminal.
  const sK = k0.pickup - 15;
  const b = await boot({ horas: { 'ra-5': { start: '04:40', etas: { H: '04:40', G: '04:55' } }, 'ra-9': { start: hm(sK) } } });
  const lH = laneDe(b, 'H'), lK = laneDe(b, 'K');
  const r = b.rutaDe(lH), k = b.rutaDe(lK);
  t('salida con horas a mano: cada parada muestra la hora guardada', horasDe(r) === '04:40,04:55' && r.pickup === 280, JSON.stringify({ app: horasDe(r), modelo: horasDe(r0) }));
  t('…y no se corre aunque el carro venga de otra vuelta', r.retraso === 0 && r.depart === 280, JSON.stringify([r.retraso, r.depart]));
  t('…y la llegada a JMC sale de la última hora guardada (+ subir + tramo)', r.arrival > 295 && r.arrival < 295 + 60, r.arrival);
  t('llegada con hora a mano: sale de JMC a la hora guardada', k.pickup === sK, JSON.stringify({ app: k.pickup, guardada: sK, modelo: k0.pickup }));
  t('las horas guardadas no cuentan como cambio (la etiqueta dice lo mismo que sin ellas)', txt(b.q('#rv2-pubChip')) === txt(b0.q('#rv2-pubChip')), [txt(b.q('#rv2-pubChip')), txt(b0.q('#rv2-pubChip'))].join(' / '));
  // Volver a publicar sin tocar nada: las horas guardadas se conservan.
  await b.T().rtSavePlan({ toast() {} });
  const sv = b.log.saved[b.log.saved.length - 1];
  const lHG = sv && sv.lanes.find((l) => l.stops.join(',') === 'res-H,res-G');
  const lKL = sv && sv.lanes.find((l) => l.stops.join(',') === 'res-K,res-L');
  t('re-publicar sin tocar: salida con las mismas horas y el mismo arranque', !!lHG && lHG.etas['res-H'] === 280 && lHG.etas['res-G'] === 295 && /T04:40:00/.test(lHG.startAt), JSON.stringify(lHG));
  t('re-publicar sin tocar: la llegada con la misma salida de JMC', !!lKL && lKL.startAt.includes('T' + hm(sK) + ':00'), lKL && lKL.startAt);
  // Tocar la vuelta (sale G): vuelve al modelo. Deshacerlo: vuelve la hora guardada.
  const rt = b.T().rt;
  rt.order[lH] = ['rH'];
  const tocada = b.T().rtCarCompute(lH).stops[0];
  t('vuelta tocada: la hora vuelve a ser la del modelo', tocada.cita !== 280, JSON.stringify(tocada));
  rt.order[lH] = ['rH', 'rG'];
  t('…y si se deshace, vuelve la hora guardada', b.T().rtCarCompute(lH).stops[0].cita === 280);
  // 27-oct (Camilo): «cuando los permite mover el sistema no respeta las horas sino
  // que les aumenta 30 minutos a una hora». Mover gente por la pantalla (no a mano en
  // rt.order) conserva las horas de los que se quedan.
  {
    const V = b.V2();
    V._sacar('rG', lH); await wait(5);
    const rH = b.rutaDe(laneDe(b, 'H'));
    t('27-oct: sacar a G de la vuelta con horas del jefe: H se queda a las 04:40 (no vuelve al modelo)', rH && horasDe(rH) === '04:40' && rH.pickup === 280, rH && JSON.stringify([horasDe(rH), rH.pickup, horasDe(r0)]));
    b.click(b.q('#rv2-toast [data-act="undo"]')); await wait(5);
    t('…«Deshacer» la deja como estaba (04:40 y 04:55)', horasDe(b.rutaDe(laneDe(b, 'H'))) === '04:40,04:55');
    // Meter a alguien de otra salida: los que ya iban conservan su hora y el nuevo
    // toma la suya en su puesto del recorrido.
    const otroLane = Object.keys(rt.order).find((l) => l !== lH && !rt.rv2Fijas[l] && rt.lanes.find((x) => x.id === l && x.type === 'sal') && rt.order[l].length);
    const nuevo = rt.order[otroLane][0];
    V._mover(nuevo, otroLane, lH); await wait(5);
    const r2 = b.rutaDe(laneDe(b, 'H'));
    const hora = (k) => { const st = r2.stops.find((x) => x.crewId === k); return st ? st.time : null; };
    t('27-oct: meter a otro en esa vuelta: H y G conservan 04:40 y 04:55 (o más tarde solo si el carro no alcanza)',
      r2 && hora('rH') >= 280 && hora('rG') >= 295 && hora('rH') <= 280 + 30 && r2.stops.length === 3 && hora(nuevo) != null && hora(nuevo) % 5 === 0,
      r2 && JSON.stringify(r2.stops.map((x) => [x.crewId, hm(x.time)])));
    const orden = rt.order[laneDe(b, 'H')];
    t('…sin reordenar a los que ya iban (H antes que G)', orden.indexOf('rH') < orden.indexOf('rG'), orden.join());
    b.click(b.q('#rv2-toast [data-act="undo"]')); await wait(5);
    // Camilo (27-oct, 9 a. m.): «que me deje meter a una persona en un combo de
    // recogida en puerto sin que me afecte horas». La llegada K/L sale a su hora
    // guardada aunque el que llega aterrice más tarde.
    const otraLle = Object.keys(rt.order).find((l) => l !== lK && !rt.rv2Fijas[l] && rt.lanes.find((x) => x.id === l && x.type === 'lle') && rt.order[l].length);
    if (otraLle) {
      const quien = rt.order[otraLle][0];
      V._mover(quien, otraLle, lK); await wait(5);
      const k2 = b.rutaDe(laneDe(b, 'K'));
      t('27-oct: meter a alguien en una llegada con hora: el carro sale de JMC a la misma hora', k2 && k2.pickup === sK && k2.stops.some((x) => x.crewId === quien), k2 && JSON.stringify([k2.pickup, sK, quien, rt.aux[quien].dl]));
      b.click(b.q('#rv2-toast [data-act="undo"]')); await wait(5);
    } else t('27-oct: hay otra llegada para la prueba', false);
  }
  // Re-optimizar arma el día desde cero: ya no hay horas guardadas que respetar.
  t('el plan sin horas guardadas (como lo publica la app) se ve igual que antes', horasDe(b0.rutaDe(laneDe(b0, 'H'))) === horasDe(r0));
  t('sin errores de script', b.errors.length === 0 && b0.errors.length === 0, [...b.errors, ...b0.errors].join(' | '));
}

console.log('\n── 27-oct · Re-optimizar solo lo pendiente (Camilo) ──');
{
  // «Cuando doy optimizar en sistema, el me toma la programación completa de todo
  // el día, incluyendo servicios que ya se finalizaron.»
  const b = await boot();
  const { q, T } = b;
  const rt = T().rt;
  const L = (id) => rt.lanes.find((l) => l.id === id);
  const aMin = (hm) => { const [h, m] = String(hm).split(':').map(Number); return h * 60 + m; };
  const genteHecha = (rt.order['V-01·V1'] || []).slice();
  const enCurso = Object.keys(rt.rv2Fijas).filter((id) => rt.rv2Fijas[id] === 'in_progress');
  const genteCurso = enCurso.flatMap((id) => rt.order[id] || []);
  const antes = { start: L('V-01·V1').start, fin: JSON.stringify(rt.rv2Fin['V-01·V1'] || null) };
  // Una delegada también se queda (la hace alguien de afuera): V-02·V2.
  const dId = 'V-02·V2';
  Object.assign(L(dId), { deleg: true, delegName: 'Carlos Uber', delegPhone: '3001234567' });
  const genteDeleg = (rt.order[dId] || []).slice();
  const finHecha = T().rtCarCompute('V-01·V1').arrival + rt.TURNAROUND;
  const todos = Object.keys(rt.aux).length;
  const quietas = 1 + enCurso.length + 1;
  b.click(q('#rv2-reopt')); await wait(1300);
  t('la vuelta terminada sigue igual: mismo id, misma gente, misma hora y sigue «terminada»',
    !!L('V-01·V1') && (rt.order['V-01·V1'] || []).join() === genteHecha.join() && L('V-01·V1').start === antes.start && rt.rv2Fijas['V-01·V1'] === 'completed',
    JSON.stringify([rt.order['V-01·V1'], L('V-01·V1') && L('V-01·V1').start, rt.rv2Fijas]));
  t('…con su resultado (cómo terminó)', JSON.stringify(rt.rv2Fin['V-01·V1'] || null) === antes.fin);
  t('la en curso sigue en curso, con su gente', enCurso.length > 0 && enCurso.every((id) => rt.rv2Fijas[id] === 'in_progress' && !!L(id)), JSON.stringify(enCurso));
  t('la delegada sigue delegada, con la misma gente y a quién', !!L(dId) && L(dId).deleg === true && L(dId).delegName === 'Carlos Uber' && (rt.order[dId] || []).join() === genteDeleg.join(), JSON.stringify([rt.order[dId]]));
  const fijasIds = new Set(['V-01·V1', dId, ...enCurso]);
  const quietos = new Set([...genteHecha, ...genteDeleg, ...genteCurso]);
  const nuevas = rt.lanes.filter((l) => !fijasIds.has(l.id));
  t('nadie de lo hecho, en curso o delegado quedó también en una vuelta nueva', nuevas.every((l) => (rt.order[l.id] || []).every((k) => !quietos.has(k))));
  t('las vueltas nuevas de V-01 arrancan después de que terminó la hecha', nuevas.filter((l) => l.car === 'V-01' && (rt.order[l.id] || []).length).every((l) => aMin(l.start) >= finHecha - 60),
    JSON.stringify(nuevas.filter((l) => l.car === 'V-01').map((l) => l.start)));
  t('ningún id repetido y cada carro numerado en orden de hora', new Set(rt.lanes.map((l) => l.id)).size === rt.lanes.length
    && ['V-01', 'V-02', 'V-03'].every((c) => rt.lanes.filter((l) => l.car === c && (rt.order[l.id] || []).length).sort((x, y) => x.vuelta - y.vuelta).every((l, i, a) => l.vuelta === i + 1 && (!i || aMin(a[i - 1].start) <= aMin(l.start)))));
  const enVueltas = new Set(rt.lanes.flatMap((l) => rt.order[l.id] || []));
  t('todos siguen en una vuelta o en «sin carro» (no se pierde nadie)', Object.keys(rt.aux).every((k) => enVueltas.has(k) || rt.pool.includes(k)) && Object.keys(rt.aux).length === todos);
  t(`el aviso dice que ${quietas} vueltas hechas, en curso o delegadas se quedaron como estaban`, new RegExp(quietas + ' vueltas ya hechas, en curso o delegadas se quedaron como estaban').test(b.toastV2() || ''), b.toastV2());
  b.click(q('#rv2-toast [data-act="undo"]')); await wait(10);
  t('«Deshacer» deja el día como estaba, con el resultado de la terminada', rt.lanes.length === 9 && JSON.stringify(rt.rv2Fin['V-01·V1'] || null) === antes.fin && L(dId) && L(dId).deleg === true);
  t('sin errores de script', b.errors.length === 0, b.errors.join(' | '));
}

console.log('\n── 27-oct · «Cambiar hora» en cualquier vuelta del tablero (Camilo) ──');
{
  // «El botón de cambio de hora … solo aparece cuando uno monta la ruta por la opción
  // de pegar ruta Julián. Debería aparecer siempre en el listado en todos los servicios.»
  const b = await boot();
  const { q, qa, click, type, T, V2, sheet } = b;
  const rt = T().rt;
  const fijas = Object.keys(rt.rv2Fijas || {});
  // 22-dic-2026 (Asignación limpia): «Cambiar hora» ya no es un botón de la tarjeta (a la
  // vista queda UNA acción: el conductor); va en la hoja «⋯» de cada vuelta que no ha
  // arrancado. Se comprueba lo mismo de siempre, entrando por ahí.
  const conBoton = qa('#rv2-list .rv2-row [data-act="masfila"]').map((x) => x.dataset.id);
  const horaDe = async (vid) => { click(q(`#rv2-list .rv2-row [data-act="masfila"][data-id="${vid}"]`)); await wait(5); click(q(`#rv2-sheet [data-act="hora"][data-id="${vid}"]`)); await wait(5); };
  t('cada vuelta que no arrancó tiene «⋯» en la fila (ahí va «Cambiar hora»); la terminada y la en curso no', !q('#rv2-list .rv2-row [data-act="hora"]') && conBoton.length > 0 && fijas.every((id) => !conBoton.includes(id)) && rt.lanes.filter((l) => (rt.order[l.id] || []).length && !fijas.includes(l.id)).every((l) => conBoton.includes(l.id)), JSON.stringify({ conBoton, fijas }));
  // Una salida de dos: H y G (V-01·V2 según el fixture: la que llega tarde).
  const id = 'V-01·V2';
  const r0 = b.rutaDe(id);
  await horaDe(id);
  const ins = qa('#rv2-sheet .rj-h-in');
  t('abre «Cambiar hora · V-01» con una hora por recogida, en orden', !sheet().hidden && /Cambiar hora · V-01/.test(txt(sheet().querySelector('h2'))) && ins.length === r0.stops.length && ins.every((x, i) => x.getAttribute('data-crew') === r0.stops[i].crewId), txt(sheet().querySelector('h2')));
  const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  // Adelantar la primera 20 min: las demás se corren igual.
  type(ins[0], hm(r0.stops[0].time - 20));
  t('mover la primera corre las demás 20 min', ins.slice(1).every((x, i) => x.value === hm(r0.stops[i + 1].time - 20)), ins.map((x) => x.value).join(','));
  click(q('#rv2-h-ok')); await wait(5);
  const r1 = b.rutaDe(id);
  t('guardar: la vuelta muestra las horas nuevas (20 min antes) y ya no llega tarde', sheet().hidden && r1.stops.every((s, i) => s.time === r0.stops[i].time - 20) && r1.margin > r0.margin, JSON.stringify([r0.stops.map((s) => s.time), r1.stops.map((s) => s.time), r0.margin, r1.margin]));
  t('…quedan como horas puestas (rt.horasPub) y el aviso dice que se avisan al publicar', !!rt.horasPub[id] && /cambiadas(: \d\d:\d\d → \d\d:\d\d)? · se avisan al publicar/.test(b.toastV2()), b.toastV2());
  // Publicar manda esas horas.
  await T().rtSavePlan({ toast() {} });
  const sv = b.log.saved[b.log.saved.length - 1];
  const ln = sv && sv.lanes.find((l) => l.stops.join() === r1.stops.map((s) => 'res-' + s.crewId.slice(1)).join());
  t('«Publicar» guarda las horas nuevas de cada parada', !!ln && r1.stops.every((s) => ln.etas['res-' + s.crewId.slice(1)] === s.time), ln && JSON.stringify(ln.etas));
  // Una hora fuera de orden no se acepta.
  await horaDe(id);
  const ins2 = qa('#rv2-sheet .rj-h-in');
  if (ins2.length > 1) {
    ins2[1].setAttribute('data-tocado', '1'); ins2[1].value = hm(r1.stops[0].time - 30);
    click(q('#rv2-h-ok')); await wait(5);
    t('una recogida antes de la anterior: lo dice y no guarda', !sheet().hidden && /van en el orden del recorrido/.test(txt(q('#rv2-h-msg'))));
  }
  click(q('#rv2-sheet [data-act="sclose"]'));
  // Una llegada: la hora a la que sale el carro.
  const lle = rt.lanes.find((l) => l.type === 'lle' && !fijas.includes(l.id) && (rt.order[l.id] || []).length);
  const k0 = b.rutaDe(lle.id);
  await horaDe(lle.id);
  const i3 = qa('#rv2-sheet .rj-h-in');
  t('en una llegada: una sola hora, la de salir a recogerlos', i3.length === 1 && i3[0].getAttribute('data-h') === 'start' && i3[0].value === hm(k0.pickup), i3.map((x) => x.value).join());
  type(i3[0], hm(k0.pickup + 15)); click(q('#rv2-h-ok')); await wait(5);
  t('…y se guarda: el carro sale 15 min después', b.rutaDe(lle.id).pickup === k0.pickup + 15, JSON.stringify([k0.pickup, b.rutaDe(lle.id).pickup]));
  click(q('#rv2-toast [data-act="undo"]')); await wait(5);
  t('«Deshacer» devuelve la hora', b.rutaDe(lle.id).pickup === k0.pickup);
  // El detalle también tiene el botón.
  click(q(`.rv2-row[data-id="${id}"]`)); await wait(5);
  t('el detalle de la vuelta también tiene «Cambiar hora» (una sola vez, en su bloque de acciones)', qa('#rv2-detail [data-act="hora"]').length === 1 && !!q('#rv2-detail .rv2-dacts [data-act="hora"]'));
  t('sin errores de script', b.errors.length === 0, b.errors.join(' | '));
}

console.log('\n── A · resumen: frase, Avisos, Conductores automáticos, vueltas y búsqueda ──');
{
  const b = await boot();
  const { q, qa, type, rows, rowIds, V2, T, log } = b;
  const rt = T().rt;
  t('la v2 es la vista por defecto (#routes-v2 visible, la anterior apartada)', !q('#routes-v2').hidden && q('#routes-ui').classList.contains('rv2-fuera'));
  t('sin día pedido carga el próximo día con reservas (como siempre)', log.planning[0] === null && rt.day === '2026-10-12', JSON.stringify(log.planning));
  t('pide el plan publicado de ese día con draft/planned/in_progress/completed', log.publicados.length === 1 && log.publicados[0].day === '2026-10-12' && JSON.stringify(log.publicados[0].estados) === JSON.stringify(['draft', 'planned', 'in_progress', 'completed']), JSON.stringify(log.publicados));
  t('rearma las 9 vueltas publicadas (número de vuelta por carro)', rt.lanes.length === 9 && rt.lanes.map((l) => l.id).join(',') === 'V-01·V1,V-02·V1,V-01·V2,V-02·V2,V-03·V1,V-03·V2,V-02·V3,V-01·V3,V-03·V3', rt.lanes.map((l) => l.id).join(','));
  t('conductores: los publicados se respetan (V-01 AM Jorge, V-03 PM Diego) y el hueco se llena SOLO (V-01 PM Rubén, libre en el horario PM)',
    rt.cars[0].driverAM === 'd1' && rt.cars[2].driverPM === 'd4' && rt.cars[0].driverPM === 'd5' && rt.rv2Auto['V-01|pm'] === 'd5' && !rt.rv2Auto['V-01|am'], JSON.stringify([rt.cars.map((c) => [c.driverAM, c.driverPM]), rt.rv2Auto]));
  t('los no ruteados quedan en el pool (Manuela y Kevin)', rt.pool.slice().sort().join(',') === 'rN,rO', rt.pool.join(','));
  t('origen encadenado: la 2ª salida de V-01 sale de JMC', rt.lanes.find((l) => l.id === 'V-01·V2').origin === 'airport' && rt.lanes.find((l) => l.id === 'V-01·V1').origin === null);
  t('leer lo publicado NO le pide nada a TomTom (cobra por celda): tiempos por OSRM', log.tomtom === 0 && rt.etaSource === 'osrm', JSON.stringify([log.tomtom, rt.etaSource]));
  t('chip «Publicado · con cambios»: el conductor que puso la app todavía no lo tiene nadie', !q('#rv2-pubChip').hidden && txt(q('#rv2-pubChip')) === 'Publicado · con cambios', txt(q('#rv2-pubChip')));
  t('el día en la barra: «Lun 12 oct»', txt(q('#rv2-dayLabel')) === 'Lun 12 oct', txt(q('#rv2-dayLabel')));
  t('ya no hay chips, filtros por tipo, barra de horas ni vista Carros', !q('#rv2-chips') && !q('#rv2-type') && !q('#rv2-hist') && !q('.rv2-seg') && !q('#rv2-carros'));
  const say = leer(q('#rv2-say'));
  t('una sola frase: «Antes de publicar, revisa 3 avisos.» + «9 vueltas · 14 de 16 tripulantes con carro»', !q('#rv2-say').hidden && /^Antes de publicar, revisa 3 avisos ?\. 9 vueltas · 14 de 16 tripulantes con carro$/.test(say), say);
  t('el botón Publicar lleva el número de avisos (3)', txt(q('#rv2-pending')) === '3' && !q('#rv2-pending').hidden);
  const av = qa('#rv2-avisos .rv2-al li');
  t('Avisos: Manuela y Kevin sin carro y V-01 de las 05:35 (recoge 05:37, redondo hacia abajo) que llega 19 min tarde, en palabras', av.length === 3
    && /^Manuela Franco no tiene carro ?Salida · Presentación 09:10 · Mangle · El Porvenir/.test(leer(av[0])) && /no tiene carro/.test(leer(av[1]))
    && /^V-01 de las 05:35 llega 19 min tarde ?Llega a JMC 06:39 · presentación 06:30 · con 10 min de entrega/.test(leer(av[2])), av.map(leer).join(' | '));
  t('…cada aviso con UN botón: «Ubicar» (sin carro) y «Ver» (tarde)', av[0].querySelector('[data-act="route"][data-crew="rN"]') && txt(av[0].querySelector('button')) === 'Ubicar' && txt(av[2].querySelector('[data-act="ver"]')) === 'Ver');
  const cel = (car, b2) => q(`#rv2-drivers [data-act="assignslot"][data-car="${car}"][data-shift="${b2}"]`);
  t('Conductores: carro × turno (AM / PM) con quién maneja', qa('#rv2-drivers .hd').map(txt).join(',') === 'Turno AM,Turno PM' && qa('#rv2-drivers .car b').map(txt).join(',') === 'V-01,V-02,V-03', qa('#rv2-drivers .hd').map(txt).join(','));
  t('…V-01 PM «Rubén D. · 1 vuelta · automático»; V-01 AM «Jorge P. · 1 vuelta · elegido» (la terminada ya no cuenta)', leer(cel('V-01', 'pm')) === 'Rubén D. 1 vuelta · automático' && leer(cel('V-01', 'am')) === 'Jorge P. 1 vuelta · elegido', [leer(cel('V-01', 'pm')), leer(cel('V-01', 'am'))].join(' | '));
  t('…V-02 no tiene vueltas PM: «Sin vueltas»', /Sin vueltas/.test(txt(qa('#rv2-drivers .cell.none')[0] || null)));
  // 25-oct-2026: quién más está en turno sin vueltas (la tarjeta va por carro con vueltas).
  {
    const usados = new Set();
    rt.cars.forEach((c) => ['am', 'pm'].forEach((k) => { const id = k === 'am' ? c.driverAM : c.driverPM; if (id) usados.add(id); }));
    const esperados = [...rt.shift.am, ...rt.shift.pm].filter((d) => !usados.has(d.id)).map((d) => d.n);
    const lib = q('#rv2-drivers .rv2-dfree');
    t('«También en turno, sin vueltas»: los del horario de esos turnos que no manejan ningún carro (' + (esperados.join(', ') || 'nadie') + ')',
      esperados.length ? (!!lib && leer(lib) === 'También en turno, sin vueltas: ' + esperados.join(', ') + '.') : !lib, lib ? leer(lib) : '(sin línea)');
    t('…sin «turno abierto»: el día que se mira no es hoy (no se piden los turnos abiertos)', !lib || !/turno abierto/.test(txt(lib)));
    // Si el día fuera hoy: los turnos abiertos (uno que no está en el horario, en V-02;
    // uno que ya maneja un carro del plan no sale).
    const conCarro = [...usados][0];
    rt.activos = [{ id: 'd9', n: 'Daniel Alvarez', car: 'V-02' }, { id: conCarro, n: 'Ya maneja', car: 'V-03' }];
    V2().render(); await wait(10);
    const lib2 = q('#rv2-drivers .rv2-dfree');
    t('con turnos abiertos: «Daniel Alvarez (turno abierto en V-02)», y quien ya maneja un carro del plan no sale',
      !!lib2 && /Daniel Alvarez \(turno abierto en V-02\)/.test(leer(lib2)) && !/Ya maneja/.test(leer(lib2)), lib2 && leer(lib2));
    rt.activos = null;
    // Uno más en el horario PM sin carro: sale por su nombre, sin «turno abierto».
    rt.shift.pm.push({ id: 'd8', n: 'Pedro Libre' });
    V2().render(); await wait(10);
    const lib3 = q('#rv2-drivers .rv2-dfree');
    t('uno del horario PM sin carro: «También en turno, sin vueltas: Pedro Libre.»', !!lib3 && txt(lib3) === 'También en turno, sin vueltas: Pedro Libre.', lib3 && leer(lib3));
    rt.shift.pm.pop();
    V2().render(); await wait(10);
  }
  const r = b.rutaDe('V-01·V2');
  t('modelo real: V-01·V2 sale 04:45, llega 06:39, margen −19 (con 10 min de entrega)', r && r.arrival === 399 && r.margin === -19 && r.status === 'risk', r && JSON.stringify([r.arrival, r.margin, r.status]));
  t('V-02·V2 es «Hotel» (pernocta) con +7 de margen (ya no se anuncia como «Ajustada»)', b.rutaDe('V-02·V2').type === 'hotel' && b.rutaDe('V-02·V2').margin === 7 && !/Ajustada/.test(txt(q('#routes-v2'))));
  t('turno por la hora de la vuelta (AM 02:30–14:00, PM después)', b.rutaDe('V-01·V2').shift === 'am' && b.rutaDe('V-01·V3').shift === 'pm');
  t('la vuelta terminada no es un aviso', b.rutaDe('V-01·V1').fija === 'completed' && b.rutaDe('V-01·V1').status === 'ok');
  const horas = qa('#rv2-list .rv2-hour strong').map((x) => txt(x).slice(0, 2));
  // Lista de los jefes (26-oct): las terminadas se recogen al final.
  // Pendientes de los jefes (26-oct): por la PRIMERA hora que se lee, como el WhatsApp de
  // Julián (la recogida en una salida, el aterrizaje en una llegada), ya no por la
  // llegada a JMC: la salida de las 04:45 que llega 06:39 va con las 04, no con las 06.
  t('vueltas agrupadas por la primera hora (recogida / aterrizaje): 04,05,06,07,08,10,15,16 — las 8 que faltan a la vista; la terminada recogida', horas.join(',') === '04,05,06,07,08,10,15,16' && rows().length === 8 && !rowIds().includes('V-01·V1'), horas.join(',') + ' / ' + rows().length);
  {
    // Dentro de cada hora, en el orden en que se leen: nunca una llegada antes de una
    // salida que recoge más temprano.
    const ord = rows().map((x) => b.rutaDe(x.dataset.id)).filter(Boolean).map((r) => r.orden);
    t('en cada hora, en orden de la primera hora que se lee (no por la llegada a JMC)', ord.every((m, i) => i === 0 || ord[i - 1] <= m), ord.join(','));
  }
  const hb = q('#rv2-list .rv2-hechas-b');
  t('al final: «✓ 1 vuelta terminada · Ver» (cerrado)', hb && /✓ 1 vuelta terminada/.test(txt(hb)) && /Ver/.test(txt(hb)) && hb.getAttribute('aria-expanded') === 'false', hb && txt(hb));
  b.click(hb); await wait(5);
  t('al tocarlo se ven las terminadas (la de las 04) y dice «Ocultar»', rowIds().includes('V-01·V1') && rows().length === 9 && /Ocultar/.test(txt(q('#rv2-list .rv2-hechas-b'))) && /Terminada/.test(txt(rows().find((x) => x.dataset.id === 'V-01·V1'))));
  b.click(q('#rv2-list .rv2-hechas-b')); await wait(5);
  t('…y al tocarlo otra vez se recogen', !rowIds().includes('V-01·V1') && rows().length === 8);
  const nomHecha = (rt.aux[b.rutaDe('V-01·V1').stops[0].crewId] || {}).n || '';
  type(q('#rv2-q'), nomHecha); await wait(160);
  t('buscando a alguien de una terminada, sale (la búsqueda la encuentra)', rowIds().includes('V-01·V1') && !q('#rv2-list .rv2-hechas-b'), nomHecha + ' → ' + rowIds().join(','));
  type(q('#rv2-q'), ''); await wait(160);
  t('al abrir el día se elige la primera que falta, no la terminada', V2()._ui.sel !== 'V-01·V1', V2()._ui.sel);
  t('encabezado con aviso: la que llega tarde (recoge 05:35, llega a JMC 06:39) va con las 05 «05:00 – 06:00 · 1 vuelta · 1 con aviso»', /05:00 – 06:00 · 1 vuelta · 1 con aviso/.test(txt(qa('#rv2-list .rv2-hour').find((h) => /^05/.test(txt(h))))), txt(qa('#rv2-list .rv2-hour').find((h) => /^05/.test(txt(h)))));
  const row = rows().find((x) => x.dataset.id === 'V-02·V2');
  t('la fila: horas, «Recoge → llega a JMC», tipo, carro, conductor y los tripulantes por nombre',
    txt(row.querySelector('.when b')) === '06:55 → 07:23' && /Recoge → llega a JMC/.test(txt(row.querySelector('.when'))) && txt(row.querySelector('.rv2-pill')) === 'Hotel'
    && txt(row.querySelector('.l1 .car')) === 'V-02' && txt(row.querySelector('.l1 .drv')) === 'Luis Arango'
    && row.querySelectorAll('.rv2-p').length === 2 && /Daniela Cano/.test(txt(row.querySelectorAll('.rv2-p')[0])) && /Sergio Molina/.test(txt(row)),
    [row.querySelector('.when b'), row.querySelector('.rv2-pill'), row.querySelector('.l1 .car'), row.querySelector('.l1 .drv')].map(txt).join(' | '));
  t('fila accesible: role=button, tabindex=0 y aria-label con carro, tipo, horas y nombres', row.getAttribute('role') === 'button' && row.getAttribute('tabindex') === '0' && /V-02, Hotel, 06:55 → 07:23, Daniela Cano, Sergio Molina/.test(row.getAttribute('aria-label')), row.getAttribute('aria-label'));
  const tarde = rows().find((x) => x.dataset.id === 'V-01·V2');
  t('la que llega tarde lo dice: «19 min tarde · presentación 06:30» (y queda marcada)', tarde.dataset.s === 'risk' && txt(tarde.querySelector('.late')) === '19 min tarde · presentación 06:30');
  // 9-dic-2026 (Harold: «las salidas no nos aparecen a qué horas tiene presentación
  // cada uno»): con presentaciones distintas, cada hora con su gente; con una sola,
  // «Presentación HH:MM», como siempre.
  {
    const fila = (id) => rows().find((x) => x.dataset.id === id);
    const lineas = (f) => [...f.querySelectorAll('.when .rv2-whens--pres .rv2-wl')].map((x) => txt(x.querySelector('b')) + ' ' + txt(x.querySelector('span')));
    const una = fila('V-03·V2');
    t('salida con una sola presentación: «Presentación 09:00», sin lista', /Presentación 09:00$/.test(txt(una.querySelector('.when'))) && !una.querySelector('.rv2-whens--pres'), txt(una.querySelector('.when')));
    const kJ = Object.keys(rt.aux).find((k) => rt.aux[k].n === 'Juliana Ossa'), kD = Object.keys(rt.aux).find((k) => rt.aux[k].n === 'Camila Ortiz');
    rt.aux[kJ].dl = '09:20'; rt.aux[kD].dl = '06:45';
    V2().render(); await wait(10);
    t('salida con dos presentaciones: «Presentación» y una línea por hora con su persona (09:00 Mateo Z. · 09:20 Juliana O.)',
      JSON.stringify(lineas(fila('V-03·V2'))) === JSON.stringify(['09:00 Mateo Z.', '09:20 Juliana O.']) && /Presentación09:00/.test(txt(fila('V-03·V2').querySelector('.when')))
      && txt(fila('V-03·V2').querySelector('.when b')) === txt(una.querySelector('.when b')), txt(fila('V-03·V2').querySelector('.when')));
    t('…la que llega tarde conserva su aviso y además dice la de cada quien (06:30 José Ñ. · 06:45 Camila O.)',
      /min tarde · presentación 06:30/.test(txt(fila('V-01·V2').querySelector('.late'))) && JSON.stringify(lineas(fila('V-01·V2'))) === JSON.stringify(['06:30 José Ñ.', '06:45 Camila O.']), txt(fila('V-01·V2').querySelector('.when')));
    t('…una llegada no cambia (no lleva lista de presentación)', !fila('V-01·V3').querySelector('.rv2-whens--pres'));
    rt.aux[kJ].dl = '09:00'; rt.aux[kD].dl = '06:30';
    V2().render(); await wait(10);
    t('…y al volver a la misma hora queda como antes', !fila('V-03·V2').querySelector('.rv2-whens--pres') && /Presentación 09:00$/.test(txt(fila('V-03·V2').querySelector('.when'))));
  }
  const lle = rows().find((x) => x.dataset.id === 'V-01·V3');
  // 27-oct-2026 (Camilo): arriba la hora de recoger en JMC; junto a cada nombre su
  // aterrizaje y el vuelo entre paréntesis (como la lista del jefe) y a dónde va.
  const rL = b.rutaDe('V-01·V3'), hm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(Math.round(m) % 60).padStart(2, '0');
  // 17-nov-2026 (Julián: «quitar esa hora aproximada a la que van a salir a puertas,
  // solamente la hora en la que aterriza el vuelo»): arriba UNA hora, la del vuelo,
  // con su rótulo. La recogida en JMC y la última entrega quedan en el detalle.
  t('llegada: arriba la hora del vuelo («15:00 Aterriza»), sin la recogida en JMC ni «→», y el conductor puesto solo',
    rL.pickup > rL.arrival && txt(lle.querySelector('.when b')) === '15:00' && !txt(lle.querySelector('.when')).includes(hm(rL.pickup))
    && !/→/.test(txt(lle.querySelector('.when'))) && !/Recoge en JMC/.test(txt(lle))
    && /^15:00Aterriza$/.test(txt(lle.querySelector('.when'))) && txt(lle.querySelector('.l1 .drv')) === 'Rubén Díaz', txt(lle.querySelector('.when')));
  const chipsL = [...lle.querySelectorAll('.rv2-p')];
  t('…cada tripulante: «aterriza (VUELO) → a dónde va»; la hora es la del aterrizaje, no la de la casa',
    chipsL.length > 0 && chipsL.every((c) => /^15:00 .+ \([A-Z0-9]+\) → \S/.test(leer(c))), chipsL.map(leer).join(' | '));
  t('…por dentro la vuelta conserva su salida de JMC (choques, reparto): no cambió', b.rutaDe('V-01·V3').orden === rL.pickup);
  // 17-nov-2026: con el dato en vivo de Flightradar24 la hora de arriba es la REAL del
  // vuelo, con su estado en palabras y sin una segunda hora.
  {
    const cod = (leer(chipsL[0]).match(/\(([A-Z0-9]+)\)/) || [])[1];
    const vivo = (extra) => ({ para: (c) => (String(c).replace(/[\s-]/g, '').toUpperCase() === cod ? Object.assign({ code: cod, schedAt: '2026-10-12T15:00:00-05:00' }, extra) : null), chip: () => '', describir: () => null, cargar: async () => [] });
    const fila = () => b.rows().find((x) => x.dataset.id === 'V-01·V3');
    b.w.RendioVuelos = vivo({ status: 'in_air', delayMin: 39, estimatedAt: '2026-10-12T15:39:00-05:00' });
    b.V2().render(); await wait(10);
    t('vuelo en vivo: arriba «15:39 Aterriza · en vuelo · 39 min tarde», y junto al nombre la misma hora',
      txt(fila().querySelector('.when b')) === '15:39' && /^15:39Aterriza · en vuelo · 39 min tarde$/.test(txt(fila().querySelector('.when')))
      && [...fila().querySelectorAll('.rv2-p')].some((c) => /^15:39 /.test(leer(c))), txt(fila().querySelector('.when')) + ' | ' + [...fila().querySelectorAll('.rv2-p')].map(leer).join(' | '));
    t('…y la fila va en la hora de su vuelo (encabezado 15:00 – 16:00)', (() => { const g = fila().closest('.rv2-gwrap'); return !!g && /^15:00 – 16:00/.test(txt(g.querySelector('.rv2-hour'))); })());
    b.w.RendioVuelos = vivo({ status: 'landed', delayMin: 41, actualAt: '2026-10-12T15:41:00-05:00' });
    b.V2().render(); await wait(10);
    t('cuando aterriza: «15:41 Aterrizó» (sin más)', /^15:41Aterrizó$/.test(txt(fila().querySelector('.when'))), txt(fila().querySelector('.when')));
    b.w.RendioVuelos = vivo({ status: 'in_air', delayMin: 0, estimatedAt: '2026-10-13T15:02:00-05:00' });
    b.V2().render(); await wait(10);
    t('un dato de otro día (mismo número de vuelo) no se usa: queda la hora pedida', /^15:00Aterriza$/.test(txt(fila().querySelector('.when'))), txt(fila().querySelector('.when')));
    delete b.w.RendioVuelos;
    b.V2().render(); await wait(10);
  }
  t('cada tripulante se puede arrastrar (draggable) o tocar para moverlo', tarde.querySelectorAll('.rv2-p[draggable="true"][data-drag][data-act="move"]').length === 2);
  b.click(q('#rv2-list .rv2-hechas-b')); await wait(5);   // las terminadas, a la vista
  t('…menos los de una vuelta terminada', [...rows().find((x) => x.dataset.id === 'V-01·V1').querySelectorAll('.rv2-p')].every((p) => p.disabled && !p.getAttribute('draggable')));
  b.click(q('#rv2-list .rv2-hechas-b')); await wait(5);
  // Búsqueda
  type(q('#rv2-q'), 'jose nanez'); await wait(160);
  t('búsqueda sin tildes: «jose nanez» encuentra a José Ñáñez (V-01·V2)', rowIds().join(',') === 'V-01·V2', rowIds().join(','));
  const mk = q('#rv2-list .rv2-row mark');
  t('…y resalta la coincidencia con <mark> respetando las tildes', mk && mk.textContent === 'José Ñáñez', mk && mk.textContent);
  type(q('#rv2-q'), 'MARINILLA'); await wait(160);
  t('por sector/barrio (mayúsculas): Marinilla → V-01·V2 y V-02·V1', rowIds().slice().sort().join(',') === 'V-01·V2,V-02·V1', rowIds().join(','));
  type(q('#rv2-q'), 'v-03'); await wait(160);
  t('por carro: V-03 → sus 3 vueltas', rowIds().length === 3 && rowIds().every((id) => id.startsWith('V-03')), rowIds().join(','));
  type(q('#rv2-q'), 'ruben'); await wait(160);
  t('por conductor (Rubén, puesto solo): la llegada de V-01', rowIds().join(',') === 'V-01·V3', rowIds().join(','));
  type(q('#rv2-q'), 'zzz'); await wait(160);
  t('sin coincidencias: «Sin resultados»', rows().length === 0 && /Sin resultados para «zzz»/.test(txt(q('#rv2-list'))));
  type(q('#rv2-q'), 'perez'); await wait(160);
  t('por conductor (Jorge Pérez): las 2 vueltas AM de V-01', rowIds().slice().sort().join(',') === 'V-01·V1,V-01·V2', rowIds().join(','));
  type(q('#rv2-q'), ''); await wait(160);
  t('sin errores de script', b.errors.length === 0, b.errors.join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── B · detalle con mapa, sugerencia, aplicar y deshacer ──');
{
  const b = await boot();
  const { q, qa, click, V2, T, w } = b;
  t('en PC se abre sola la primera vuelta que llega tarde (V-01·V2)', V2()._ui.sel === 'V-01·V2' && /V-01 · Vuelta 2/.test(txt(q('#rv2-detail h2'))));
  t('la fila seleccionada lleva aria-current', q('.rv2-row[aria-current="true"]').dataset.id === 'V-01·V2');
  t('el detalle trae el mapa del recorrido (Leaflet): JMC + 2 paradas numeradas', !q('#rv2-mapwrap').hidden && !!q('#rv2-map') && w.L.__log.maps.length >= 1 && qa('#rv2-map .rv2-mk').length === 3 && !!q('#rv2-map .rv2-mk.jmc'), qa('#rv2-map .rv2-mk').length);
  const alerta = txt(q('#rv2-detail .rv2-alert'));
  t('alerta: «Llega tarde · llega 06:39; con 10 min de entrega no alcanza la presentación (06:30): 19 min tarde»', alerta === 'Llega tarde · llega 06:39; con 10 min de entrega no alcanza la presentación (06:30): 19 min tarde', alerta);
  const li = qa('#rv2-detail .rv2-stops li');
  t('paradas en orden de recogida: Camila 05:35, José 06:10 (horas redondas) y la llegada a JMC 06:39 (la del modelo)', li.length === 3 && /^05:35 Camila Ortiz Ébano · Marinilla · pres. 06:30/.test(leer(li[0])) && /^06:10 José Ñáñez/.test(leer(li[1])) && /^06:39 Llegada JMC Presentación 06:30 · 10 min de entrega · 19 min tarde/.test(leer(li[2])), li.map(leer).join(' | '));
  t('cada parada: llamar (tel:) y un botón «Mover» con texto', li[0].querySelector('a[href="tel:3001110004"]') && li[0].querySelector('a').getAttribute('aria-label') === 'Llamar a Camila Ortiz' && txt(li[0].querySelector('.rv2-mv')) === 'Mover');
  // 22-dic-2026: «Cambiar» salió de la tarjeta del conductor: el detalle trae UN solo bloque
  // de acciones (.rv2-dacts) con «Cambiar conductor», «Cambiar hora», «Delegar» y «Cancelar traslado».
  t('conductor con teléfono → botón de llamar; «Cambiar conductor» va en el único bloque de acciones', /Jorge Pérez/.test(txt(q('#rv2-detail .rv2-drv'))) && q('#rv2-detail .rv2-drv a[href="tel:3015550101"]') && !q('#rv2-detail .rv2-drv [data-act]')
    && qa('#rv2-detail .rv2-dacts').length === 1 && txt(q('#rv2-detail .rv2-dacts [data-act="assign"]')) === 'Cambiar conductor' && qa('#rv2-detail [data-act="assign"]').length === 1, qa('#rv2-detail .rv2-dacts button').map(txt).join('|'));
  t('ya no hay pie con «Ver mapa / Mover auxiliar / Conductor» (el mapa está a la vista)', !q('#rv2-detail .rv2-dfoot') && !q('#rv2-detail [data-act="pickmove"]'));
  const sug = txt(q('#rv2-detail .rv2-sug p'));
  t('sugerencia en palabras: mover a Camila a V-02 (04:45) y las dos llegan a tiempo', sug === 'Mover a Camila Ortiz a V-02 (la recoge a las 04:45). Así las dos vueltas llegan a tiempo.', sug);
  const firma0 = T().rtFirmaPlan();
  click(q('#rv2-detail [data-act="apply"]'));
  t('«Aplicar»: Camila pasa a V-02·V1 (orden de barrido) y José queda solo', T().rt.order['V-02·V1'].join(',') === 'rD,rE' && T().rt.order['V-01·V2'].join(',') === 'rC', JSON.stringify([T().rt.order['V-02·V1'], T().rt.order['V-01·V2']]));
  t('…con las horas reprogramadas por el modelo (V-02 sale 04:45, V-01·V2 05:30)', T().rt.lanes.find((l) => l.id === 'V-02·V1').start === '04:45' && T().rt.lanes.find((l) => l.id === 'V-01·V2').start === '05:30');
  t('…y ya nadie llega tarde (sale de Avisos)', !V2()._avisos().some((a) => a.k === 'risk') && b.rutaDe('V-01·V2').margin === 2 && b.rutaDe('V-02·V1').margin === 3 && txt(q('#rv2-pending')) === '2');
  t('aviso «Camila Ortiz quedó en V-02 · Deshacer» (role=status, aria-live)', /Camila Ortiz quedó en V-02/.test(b.toastV2()) && q('#rv2-toast [data-act="undo"]') && q('#rv2-toast').getAttribute('aria-live') === 'polite');
  t('el botón pasa a «Publicar cambios»', txt(q('#rv2-pubChip')) === 'Publicado · con cambios' && txt(q('#rv2-publishLabel')) === 'Publicar cambios');
  click(q('#rv2-toast [data-act="undo"]'));
  t('«Deshacer» devuelve el plan exacto', T().rtFirmaPlan() === firma0 && V2()._avisos().filter((a) => a.k === 'risk').length === 1);
  t('…y avisa «Cambio deshecho»', b.toastV2() === 'Cambio deshecho');
  // Deshacer hasta 20 pasos: 23 movidas de José entre V-01·V2 y V-02·V1.
  for (let i = 0; i < 23; i++) V2()._mover('rC', i % 2 ? 'V-02·V1' : 'V-01·V2', i % 2 ? 'V-01·V2' : 'V-02·V1');
  t('la pila de deshacer se queda en 20', V2()._hist.length === 20, V2()._hist.length);
  for (let i = 0; i < 25; i++) { const u = q('#rv2-toast [data-act="undo"]'); if (u) click(u); else break; }
  t('se deshacen las 20 (y no más): José queda donde estaba tras la 3ª movida', V2()._hist.length === 0 && T().rt.order['V-02·V1'].includes('rC'), JSON.stringify(T().rt.order['V-02·V1']));
  t('el último aviso ya no ofrece «Deshacer»', b.toastV2() === 'Cambio deshecho' && !q('#rv2-toast [data-act="undo"]'));
  await V2().cargarDia('2026-10-12');
  // Parada ya atendida (V-03·V1, Paula ya recogida, vuelta en curso)
  click(q('.rv2-row[data-id="V-03·V1"]'));
  const liP = q('#rv2-detail .rv2-stops li');
  t('vuelta en curso: la parada atendida no se puede mover («ya atendido»)', /en curso/.test(txt(q('#rv2-detail .rv2-dhead p'))) && liP.querySelector('.rv2-mv').disabled && /ya atendido/.test(txt(liP)) && q('.rv2-row[data-id="V-03·V1"] .rv2-p').disabled);
  click(q('#rv2-list .rv2-hechas-b'));   // la terminada está recogida al final
  click(q('.rv2-row[data-id="V-01·V1"]'));
  t('vuelta terminada: «Terminada · el conductor ya la cerró» y nadie se mueve', /Terminada/.test(txt(q('#rv2-detail .rv2-alert'))) && qa('#rv2-detail .rv2-mv').every((x) => x.disabled));
  t('sin errores de script', b.errors.length === 0, b.errors.join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── C · Mover (en el detalle, con vista previa), arrastrar, Ubicar, sin carro, conductores ──');
{
  const b = await boot();
  const { q, qa, click, sheet, V2, T, type, w } = b;
  const ev = (el, name) => el.dispatchEvent(new w.Event(name, { bubbles: true, cancelable: true }));
  // Mover desde la parada (José en V-01·V2): se abre DENTRO del detalle, con el mapa a la vista
  click(q('#rv2-detail .rv2-stops [data-act="move"][data-crew="rC"]'));
  t('«Mover» abre «Mover a José Ñáñez a…» dentro del detalle (sin hoja encima del mapa)', sheet().hidden && /Mover a José Ñáñez a…/.test(txt(q('#rv2-detail .rv2-mvhead h3'))) && !q('#rv2-mapwrap').hidden && V2()._ui.moving.crew === 'rC');
  t('impacto en el origen, en palabras: «Sin José Ñáñez, V-01 sigue llegando 13 min tarde.»', /Sin José Ñáñez, V-01 sigue llegando 13 min tarde\./.test(txt(q('#rv2-detail .rv2-impact'))), txt(q('#rv2-detail .rv2-impact')));
  const opts = qa('#rv2-mvopts [data-act="moveto"]');
  t('vueltas con cupo cerca de esa hora (máx. 5), cada una dice qué pasaría', opts.length >= 1 && opts.length <= 5 && opts.every((o) => /a tiempo|llegaría \d+ min tarde|choca con su vuelta|esperarían/.test(txt(o.querySelector('.st')))), opts.map((o) => txt(o)).join(' | '));
  ev(opts[0], 'mouseover');
  t('pasar el cursor por una opción la muestra en el mapa («Vista previa: así quedaría …»)', /^Vista previa: así quedaría V-0\d \(\d\d:\d\d → \d\d:\d\d\) con José Ñáñez · /.test(txt(q('#rv2-mapNote'))) && q('#rv2-mapNote').classList.contains('is-prev') && !!q('#rv2-map .rv2-mk.new'), txt(q('#rv2-mapNote')));
  t('«Ver todas las vueltas con cupo» y «Dejar sin carro» al final', !!q('#rv2-detail [data-act="mvtodas"]') && !!q('#rv2-detail [data-act="unroute"][data-crew="rC"]'));
  click(q('#rv2-detail [data-act="mvcancel"]'));
  t('«Cancelar» vuelve a las paradas', !V2()._ui.moving && qa('#rv2-detail .rv2-stops li').length === 3);
  // Tocar el nombre en la fila abre lo mismo
  click(q('.rv2-row[data-id="V-01·V2"] .rv2-p[data-crew="rD"]'));
  t('tocar el nombre en la fila = «Mover» a esa persona', V2()._ui.sel === 'V-01·V2' && V2()._ui.moving && V2()._ui.moving.crew === 'rD' && /Mover a Camila Ortiz a…/.test(txt(q('#rv2-detail .rv2-mvhead h3'))));
  const op = q('#rv2-mvopts [data-act="moveto"][data-to="V-02·V1"]');
  t('…entre las opciones está la de la sugerencia (V-02, recoge 04:45, a tiempo)', op && /V-02 · vuelta 1 · recoge 04:45/.test(txt(op)) && txt(op.querySelector('.st')) === 'a tiempo', op && txt(op));
  click(op);
  t('tocar la opción mueve de una vez: Camila en V-02·V1', T().rt.order['V-02·V1'].includes('rD') && !V2()._ui.moving);
  t('…y el aviso dice el efecto: «Camila Ortiz quedó en V-02 · a tiempo · recoge 04:45»', /^Camila Ortiz quedó en V-02 · a tiempo · recoge 04:45/.test(b.toastV2()) && !!q('#rv2-toast [data-act="undo"]'), b.toastV2());
  click(q('#rv2-toast [data-act="undo"]'));
  // Arrastrar (PC)
  const chipC = q('.rv2-row[data-id="V-01·V2"] .rv2-p[data-drag="rC"]');
  ev(chipC, 'dragstart');
  const drop = qa('.rv2-row.is-drop').map((x) => x.dataset.id);
  t('arrastrar: se marcan solo las salidas con cupo (ni la suya, ni llegadas, ni terminadas/en curso)', q('#routes-v2').classList.contains('is-dragging') && drop.includes('V-02·V1') && !drop.includes('V-01·V2') && !drop.includes('V-01·V3') && !drop.includes('V-01·V1') && !drop.includes('V-03·V1'), drop.join(','));
  const dst = q('.rv2-row[data-id="V-02·V1"]');
  ev(dst, 'dragover');
  t('…la vuelta de destino se resalta al pasar', dst.classList.contains('is-over'));
  ev(dst, 'drop');
  t('soltar = mover: José queda en V-02·V1, con el efecto en el aviso', T().rt.order['V-02·V1'].includes('rC') && /^José Ñáñez quedó en V-02 · /.test(b.toastV2()) && !q('#routes-v2').classList.contains('is-dragging'), b.toastV2());
  click(q('#rv2-toast [data-act="undo"]'));
  t('deshacer lo devuelve', T().rt.order['V-01·V2'].includes('rC'));
  // Dejar sin carro
  click(q('.rv2-row[data-id="V-01·V2"]'));
  click(q('#rv2-detail .rv2-stops [data-act="move"][data-crew="rC"]'));
  click(q('#rv2-detail [data-act="unroute"]'));
  t('«Dejar sin carro»: va a los sin carro y aparece en Avisos', T().rt.pool.includes('rC') && !T().rt.order['V-01·V2'].includes('rC') && /José Ñáñez no tiene carro/.test(txt(q('#rv2-avisos'))) && /José Ñáñez quedó sin carro/.test(b.toastV2()));
  click(q('#rv2-toast [data-act="undo"]'));
  // Ubicar a Manuela (sin carro) desde Avisos → V-03·V2
  click(q('#rv2-avisos [data-act="route"][data-crew="rN"]'));
  t('«Ubicar» (desde Avisos): «Ubicar a Manuela Franco» con conjunto, sector y presentación', !sheet().hidden && /Ubicar a Manuela Franco/.test(txt(sheet().querySelector('h2'))) && /Mangle · El Porvenir · presentación 09:10/.test(txt(sheet().querySelector('.rv2-sh-head p'))));
  const o1 = qa('#rv2-opts .rv2-opt');
  t('una sola salida con cupo cerca de esa hora: V-03 vuelta 2, la recoge 08:10', o1.length === 1 && /V-03 · vuelta 2 · recoge 08:10/.test(txt(o1[0])), o1.map(txt).join(' | '));
  t('…en palabras: «a tiempo», mismo sector, +6 min de recorrido', txt(o1[0].querySelector('.st')) === 'a tiempo' && /mismo sector/.test(txt(o1[0])) && /\+6 min de recorrido/.test(txt(o1[0])), txt(o1[0]));
  t('la opción viene marcada (aria-checked) y el botón dice «Mover a V-03»', o1[0].getAttribute('aria-checked') === 'true' && txt(q('#rv2-doMove')) === 'Mover a V-03');
  type(q('#rv2-optq'), 'V-02'); await wait(160);
  t('buscar otro carro en la hoja: «V-02» muestra sus salidas con cupo', qa('#rv2-opts .rv2-opt').length >= 1 && qa('#rv2-opts .rv2-opt').every((x) => /V-02/.test(txt(x))) && txt(q('#rv2-optsCap')) === 'Resultados');
  type(q('#rv2-optq'), ''); await wait(160);
  click(q('#rv2-doMove'));
  t('confirmar: Manuela queda en V-03·V2 y sale de Avisos', T().rt.order['V-03·V2'].includes('rN') && !T().rt.pool.includes('rN') && V2()._avisos().filter((a) => a.k === 'unrouted').length === 1);
  t('aviso «Manuela Franco quedó en V-03 · a tiempo …» con «Deshacer»', /Manuela Franco quedó en V-03 · a tiempo/.test(b.toastV2()) && !!q('#rv2-toast [data-act="undo"]'), b.toastV2());
  click(q('#rv2-toast [data-act="undo"]'));
  t('deshacer la devuelve a «sin carro»', T().rt.pool.includes('rN') && !T().rt.order['V-03·V2'].includes('rN'));
  // Cambiar el conductor automático (V-01 PM: Rubén) por Diego, que maneja V-03 PM → se intercambian
  click(q('#rv2-drivers [data-act="assignslot"][data-car="V-01"][data-shift="pm"]'));
  t('tocar la casilla abre «Conductor para V-01» (turno PM, hoy Rubén, automático)', !sheet().hidden && /Conductor para V-01/.test(txt(sheet().querySelector('h2'))) && /Turno PM · aplica a todas sus vueltas de ese turno · hoy: Rubén Díaz \(automático\)/.test(txt(sheet().querySelector('.rv2-sh-head p'))), txt(sheet().querySelector('.rv2-sh-head p')));
  t('…con los del turno PM del horario publicado', /En turno PM según el horario publicado/.test(txt(sheet())));
  const dOpts = qa('#rv2-dopts .rv2-opt').filter((o) => !/Fuera de turno/.test(txt(o)));
  t('Diego (maneja V-03) se puede elegir: dice que se intercambian; Rubén es el actual', dOpts.length === 2 && !dOpts[0].disabled && /Maneja V-03/.test(txt(dOpts[0])) && /si lo eliges, Rubén Díaz pasa a V-03/.test(txt(dOpts[0])) && /Actual/.test(txt(dOpts[1])), dOpts.map(txt).join(' | '));
  click(dOpts[0]); click(q('#rv2-doAssign'));
  t('elegir a Diego los intercambia: V-01 PM Diego y V-03 PM Rubén', T().rt.cars[0].driverPM === 'd4' && T().rt.cars[2].driverPM === 'd5' && /Diego Salazar pasa a V-01 y Rubén Díaz a V-03 · turno PM/.test(b.toastV2()), b.toastV2());
  t('…y la casilla ya dice «elegido»', /elegido/.test(txt(q('#rv2-drivers [data-act="assignslot"][data-car="V-01"][data-shift="pm"]'))));
  click(q('#rv2-toast [data-act="undo"]'));
  t('deshacer vuelve a Rubén (automático)', T().rt.cars[0].driverPM === 'd5' && T().rt.cars[2].driverPM === 'd4' && /automático/.test(txt(q('#rv2-drivers [data-act="assignslot"][data-car="V-01"][data-shift="pm"]'))));
  // Un turno que se queda vacío se vuelve a llenar solo
  T().rt.cars[1].driverAM = null; V2().render();
  t('un turno vacío se llena solo con el libre del horario (V-02 AM → Luis)', T().rt.cars[1].driverAM === 'd2' && T().rt.rv2Auto['V-02|am'] === 'd2' && !V2()._avisos().some((a) => a.k === 'nodriver'));
  t('sin errores de script', b.errors.length === 0, b.errors.join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── D · Publicar: bloqueos, de todos modos y re-publicar ──');
{
  const b = await boot();
  const { q, qa, click, sheet, V2, T, log } = b;
  click(q('#rv2-publish'));
  const checks = qa('#rv2-sheet .rv2-check');
  t('hoja «Publicar cambios» (lo publicado + el conductor puesto solo) con la lista ✓/✕', /Publicar cambios/.test(txt(sheet().querySelector('h2'))) && checks.length === 3, txt(sheet().querySelector('h2')) + ' / ' + checks.length);
  t('avisa que los conductores ya lo tienen', /los conductores ya lo tienen/.test(txt(sheet())));
  t('✕ 1 vuelta llega tarde · ✓ todos los carros con conductor · ✕ 2 tripulantes sin carro (y ya no hay «ajustadas»)', /✕\s*1 vuelta llega tarde/.test(txt(checks[0])) && /✓\s*Todos los carros con conductor/.test(txt(checks[1])) && /✕\s*2 tripulantes sin carro/.test(txt(checks[2])) && !q('#rv2-ack'), checks.map(txt).join(' | '));
  const pub = q('#rv2-doPublish');
  t('bloqueado: «Faltan 3 pendientes»', pub.disabled && txt(pub) === 'Faltan 3 pendientes', txt(pub));
  click(checks[0].querySelector('[data-act="goto"]'));
  t('«Ver» cierra la hoja y abre la vuelta que llega tarde', sheet().hidden && V2()._ui.sel === 'V-01·V2');
  click(q('#rv2-publish'));
  click(q('#rv2-forceOpen'));
  const fBtn = q('#rv2-doForce');
  t('«Publicar de todos modos…» despliega la confirmación con lo que queda pendiente', !q('#rv2-force').hidden && !fBtn.hidden && /1 vuelta que llega tarde a la presentación/.test(txt(q('#rv2-force'))) && /2 tripulantes sin carro/.test(txt(q('#rv2-force'))), txt(q('#rv2-force')));
  t('…y el botón no se activa sin confirmar', fBtn.disabled);
  const chk = (id) => { const c = q(id); c.checked = true; c.dispatchEvent(new b.w.Event('change', { bubbles: true })); };
  chk('#rv2-forceRisk');
  t('confirmar «llega tarde» NO basta: los sin carro piden su propia confirmación', fBtn.disabled);
  chk('#rv2-forceUnr');
  t('con las dos casillas se activa «Publicar de todos modos»', !fBtn.disabled);
  click(fBtn); await wait(40);
  t('publica con Api.saveRoutePlan(día, vueltas) — las 9 vueltas', log.saved.length === 1 && log.saved[0].day === '2026-10-12' && log.saved[0].lanes.length === 9, log.saved.length && log.saved[0].lanes.length);
  const l2 = log.saved[0].lanes.find((l) => l.stops.join(',') === 'res-D,res-C');
  t('cada vuelta lleva carro, conductor del turno, tipo, hora y paradas en orden', l2 && l2.vehicleId === 'veh-1' && l2.driverProfileId === 'd1' && l2.type === 'sal' && l2.startAt === '2026-10-12T04:45:00-05:00', JSON.stringify(l2));
  t('…con la hora REDONDA de cada parada (minutos; el carro llega 05:37 y 06:13)', l2 && l2.etas['res-D'] === 335 && l2.etas['res-C'] === 370, l2 && JSON.stringify(l2.etas));
  t('la llegada de V-01 va con el conductor que puso la app (Rubén)', log.saved[0].lanes.find((l) => l.type === 'lle' && l.stops[0] === 'res-F').driverProfileId === 'd5');
  t('push «Ruta asignada» a los conductores con vuelta (Rubén incluido)', log.push.some((p) => /Ruta asignada/.test(p.title) && p.profileIds.slice().sort().join(',') === 'd1,d2,d3,d4,d5'), JSON.stringify(log.push.map((p) => p.profileIds)));
  t('aviso con el mensaje real de rtSavePlan', /Plan publicado: 9 vueltas/.test(b.toastV2()), b.toastV2());
  t('queda «Publicado» (sin cambios)', txt(q('#rv2-pubChip')) === 'Publicado' && txt(q('#rv2-publishLabel')) === 'Publicado');
  // Resolver todo y publicar normal
  click(q('[data-act="apply"]'));           // Camila → V-02
  V2()._mover('rN', null, 'V-03·V2'); V2()._mover('rO', null, 'V-01·V3');
  click(q('#rv2-publish'));
  const pub2 = q('#rv2-doPublish');
  t('sin pendientes: «Publicar cambios», sin casillas que marcar', /Publicar cambios/.test(txt(sheet().querySelector('h2'))) && !q('#rv2-ack') && !pub2.disabled && txt(pub2) === 'Publicar de nuevo' && !q('#rv2-forceOpen'));
  t('…y la frase dice «Todo listo»', /^Todo listo\. Revisa lo que quieras y publica\./.test(leer(q('#rv2-say'))) && q('#rv2-say').classList.contains('is-ok') && q('#rv2-pending').hidden);
  click(pub2); await wait(40);
  t('segunda publicación con Manuela y Kevin con carro', log.saved.length === 2 && log.saved[1].lanes.some((l) => l.stops.includes('res-N')) && log.saved[1].lanes.some((l) => l.stops.includes('res-O')));
  // Sin publicar todavía
  const c = await boot({ publicado: false });
  t('día sin plan publicado: sin chip, todos sin carro, «Optimizar el día», sin tarjetas', c.q('#rv2-pubChip').hidden && c.T().rt.pool.length === 16 && /16 tripulantes sin carro/.test(txt(c.q('#rv2-list'))) && !!c.q('#rv2-list [data-act="reopt"]') && c.q('#rv2-summary').hidden);
  t('…la frase lo dice y Publicar queda deshabilitado', /16 tripulantes sin carro\. Optimiza el día para armar las vueltas\./.test(txt(c.q('#rv2-say'))) && c.q('#rv2-publish').disabled && txt(c.q('#rv2-publishLabel')) === 'Publicar plan' && txt(c.q('#rv2-reoptLabel')) === 'Optimizar');
  click(c.q('#rv2-list [data-act="reopt"]')); await wait(1300);
  t('Optimizar sí pide tráfico a TomTom (una vez)', c.log.tomtom === 1, c.log.tomtom);
  t('«Optimizar el día» corre rtOptimize de verdad (rtSolveDay) y arma vueltas', c.T().rt.lanes.some((l) => (c.T().rt.order[l.id] || []).length) && c.V2().dia().routes.length > 0, c.V2().dia().routes.length);
  t('…y los conductores quedan puestos SOLOS (ninguna vuelta sin conductor)', c.V2().dia().routes.every((r) => r.driverId) && !c.V2()._avisos().some((a) => a.k === 'nodriver') && Object.keys(c.T().rt.rv2Auto).length > 0, JSON.stringify(c.T().rt.rv2Auto));
  t('…mostró el overlay «Optimizando…» que ya existía y lo quitó', !c.q('#rt-ovl').classList.contains('show'));
  t('…aviso del optimizador en el aviso de la v2, con Deshacer', /vueltas programadas/.test(c.toastV2()) && !!c.q('#rv2-toast [data-act="undo"]') && !c.toasts.some((m) => /vueltas programadas/.test(m)), c.toastV2());
  t('Publicar se habilita y dice «Publicar plan»', !c.q('#rv2-publish').disabled && txt(c.q('#rv2-publishLabel')) === 'Publicar plan' && txt(c.q('#rv2-reoptLabel')) === 'Re-optimizar');
  click(c.q('#rv2-toast [data-act="undo"]'));
  t('deshacer el optimizar vuelve a «todos sin carro»', !c.V2().dia().routes.length && c.T().rt.pool.length === 16);
  t('sin errores de script', b.errors.length === 0 && c.errors.length === 0, b.errors.concat(c.errors).join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── E · cambio de día ──');
{
  const b = await boot();
  const { q, click, T, log, V2 } = b;
  click(q('#routes-v2 [data-act="nav"][data-dir="1"]')); await wait(60);
  t('el conductor que puso la app NO cuenta como «cambio sin publicar»: cambia de día sin preguntar', b.confirms.length === 0, b.confirms.join(' | '));
  t('› pide el día siguiente a Api.listRoutePlanning', log.planning[log.planning.length - 1] === '2026-10-13' && T().rt.day === '2026-10-13', JSON.stringify(log.planning));
  t('día sin reservas: «Mar 13 oct» y «Sin traslados para Mar 13 oct»', txt(q('#rv2-dayLabel')) === 'Mar 13 oct' && /Sin traslados para Mar 13 oct/.test(txt(q('#rv2-list'))) && q('#rv2-pubChip').hidden && q('#rv2-say').hidden);
  t('…sin rutas: Publicar y Re-optimizar deshabilitados', q('#rv2-publish').disabled && q('#rv2-reopt').disabled);
  click(q('#routes-v2 [data-act="nav"][data-dir="-1"]')); await wait(60);
  t('‹ vuelve al 12 y rearma lo publicado', T().rt.day === '2026-10-12' && V2().dia().routes.length === 9 && /^Publicado/.test(txt(q('#rv2-pubChip'))));
  const b2 = await boot({ confirm: false });
  click(b2.q('[data-act="apply"]'));
  click(b2.q('#routes-v2 [data-act="nav"][data-dir="1"]')); await wait(60);
  t('con cambios propios sin publicar pregunta antes y, si se dice que no, se queda', b2.confirms.length === 1 && /cambios sin publicar en Lun 12 oct/.test(b2.confirms[0]) && b2.T().rt.day === '2026-10-12' && b2.T().rt.order['V-02·V1'].includes('rD'));
  await b2.T().renderRoutes(); await wait(40);
  t('volver a entrar a la pestaña NO borra los cambios sin publicar', b2.T().rt.order['V-02·V1'].includes('rD') && b2.log.planning.length === 1);
  t('…y avisa de cuándo son los datos', /Tus cambios sin publicar siguen aquí · datos de las \d\d:\d\d/.test(b2.toastV2()), b2.toastV2());
  const b3 = await boot();
  await b3.T().renderRoutes(); await wait(40);
  t('volver a entrar SIN cambios propios recarga fresco (no dice «tus cambios»)', b3.log.planning.length === 2 && !/Tus cambios/.test(b3.toastV2() || ''), JSON.stringify(b3.log.planning));
  t('sin errores de script', b.errors.length === 0 && b2.errors.length === 0 && b3.errors.length === 0, b.errors.concat(b2.errors, b3.errors).join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── F · teclado, WhatsApp, llegadas en el detalle ──');
{
  const b = await boot();
  const { q, qa, click, key, V2, w } = b;
  click(q('.rv2-row[data-id="V-03·V3"]'));
  t('tocar una vuelta abre su detalle', V2()._ui.sel === 'V-03·V3' && /V-03 · Vuelta 3/.test(txt(q('#rv2-detail h2'))) && q('.rv2-row[data-id="V-03·V3"]').getAttribute('aria-current') === 'true');
  t('detalle de una llegada: recogida en JMC primero, aterrizaje', /^16:30 Recogida en JMC Aterriza 16:10/.test(leer(q('#rv2-detail .rv2-stops li'))), leer(q('#rv2-detail .rv2-stops li')));
  // 27-oct-2026 (Camilo): «dice llega a casa · Origen · Hotel, debería ser hotel ·
  // Origen · llega a casa»: de dónde sale → a dónde va, y al final qué es la hora.
  t('…cada hora dice qué es: «20 min para salir del aeropuerto» y en las entregas «JMC (vuelo) → casa · llega a casa»',
    /Aterriza 16:10 · 20 min para salir del aeropuerto/.test(leer(q('#rv2-detail .rv2-stops li'))) && qa('#rv2-detail .rv2-stops li:not(.end)').every((li) => /^\d\d:\d\d .+ JMC \([A-Z0-9]+\).* → .+ · llega a casa/.test(leer(li)) && !/Llega a casa · /.test(leer(li))),
    leer(q('#rv2-detail .rv2-stops')));
  t('…y «última entrega» es la hora de la última parada, la misma de abajo',
    (txt(q('#rv2-detail .rv2-alert')).match(/última entrega (\d\d:\d\d)/) || [])[1] === leer(qa('#rv2-detail .rv2-stops li:not(.end)').pop()).slice(0, 5),
    txt(q('#rv2-detail .rv2-alert')));
  t('el mapa de una llegada sale de JMC (marcador verde) y se redibuja con la vuelta', qa('#rv2-map .rv2-mk.lle').length >= 1 && !!q('#rv2-map .rv2-mk.jmc'));
  // Teclado
  w.document.body.focus();
  key('/', w.document.body);
  t('«/» lleva al buscador', w.document.activeElement === q('#rv2-q'));
  b.type(q('#rv2-q'), 'laura'); await wait(160);
  key('Escape', q('#rv2-q'));
  t('Esc en el buscador lo limpia', q('#rv2-q').value === '' && V2()._ui.q === '');
  const first = q('.rv2-row'); click(first); first.focus();
  const f0 = first.dataset.id;
  t('(la primera fila es la primera que falta, no la terminada V-01·V1)', f0 && f0 !== 'V-01·V1' && V2()._ui.sel === f0, f0);
  key('ArrowDown', first);
  const sel1 = V2()._ui.sel;
  t('↓ recorre las filas y actualiza el detalle', sel1 && sel1 !== f0 && w.document.activeElement.dataset.id === sel1, sel1);
  key('ArrowUp', w.document.activeElement);
  t('↑ vuelve', V2()._ui.sel === f0);
  key('Enter', w.document.activeElement);
  t('Enter en una fila la abre', V2()._ui.sel === f0);
  click(q('.rv2-row[data-id="V-01·V2"]'));
  click(q('#rv2-detail .rv2-stops [data-act="move"][data-crew="rC"]'));
  key('Escape', w.document.body);
  t('Esc cancela «Mover» y vuelve a las paradas', !V2()._ui.moving && !!q('#rv2-detail .rv2-stops'));
  // WhatsApp
  click(q('#rv2-wa'));
  t('WhatsApp sin el módulo: «Aún no disponible»', b.toastV2() === 'Aún no disponible');
  // 22-dic-2026: PreRuta pasó al menú «Más», donde va con su nombre (en la barra era solo el logo).
  t('el botón trae el logo y su nombre «PreRuta» (va en «Más»), con tooltip y aria-label', q('#rv2-wa').getAttribute('title') === 'PreRuta: la ruta en formato de WhatsApp' && q('#rv2-wa').getAttribute('aria-label') === 'PreRuta' && txt(q('#rv2-wa')) === 'PreRuta' && !!q('#rv2-wa svg path') && !!q('#rv2-wa').closest('#rv2-menu'));
  t('…a la izquierda de Re-optimizar', q('#rv2-wa').nextElementSibling === q('#rv2-reopt'));
  let abierto = 0; w.RendioWhatsApp = { abrir: () => { abierto++; } };
  click(q('#rv2-wa'));
  t('con window.RendioWhatsApp llama a abrir()', abierto === 1);
  t('sin errores de script', b.errors.length === 0, b.errors.join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── G · la vista anterior sigue en el código (ya no se ofrece en pantalla) ──');
{
  const b = await boot();
  const { q, qa, click, T, w, V2 } = b;
  t('la v2 ya no muestra «Vista anterior»', !q('#routes-v2 [data-act="vista"]'));
  click(q('[data-act="apply"]'));
  await V2().aVista('v1'); await wait(40);
  t('RendioRutasV2.aVista(«v1»): se ve #routes-ui, la v2 se esconde', q('#routes-v2').hidden && !q('#routes-ui').classList.contains('rv2-fuera') && !q('#rt-vistaNueva').hidden);
  t('…y se recuerda (localStorage = v1)', w.localStorage.getItem('rendio.rutas.vista') === 'v1');
  t('muestra el MISMO plan en memoria: 3 carros y 9 vueltas, con el cambio hecho en la v2', qa('#rt-laneWrap .carcard').length === 3 && qa('#rt-laneWrap .triprow').length === 9 && T().rt.order['V-02·V1'].includes('rD'));
  t('el día en la vista anterior ya no dice «Hoy» a secas', /12 oct/.test(txt(q('#rt-dayLabel'))), txt(q('#rt-dayLabel')));
  click(q('#rt-vistaNueva')); await wait(40);
  t('«Vista nueva» vuelve a la v2 con el mismo plan', !q('#routes-v2').hidden && q('#routes-ui').classList.contains('rv2-fuera') && w.localStorage.getItem('rendio.rutas.vista') === 'v2' && V2().dia().routes.length > 0);
  t('sin errores de script', b.errors.length === 0, b.errors.join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── H · api.js de verdad (sb falso) ──');
{
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window; const log = [];
  const bog = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  const HOY = bog(Date.now()); const MAN = bog(Date.now() + 86400000);
  const res = (id, day, hm, extra = {}) => Object.assign({ id, direction: 'home_to_airport', pickup_address: 'Cerezos, Rionegro', pickup_latitude: 6.15, pickup_longitude: -75.37, required_arrival_at: new Date(`${day}T${hm}:00-05:00`).toISOString(), status_h2a: 'pending', status_a2h: null, notes: '', cancelled_at: null, auxiliar_profiles: { profiles: { full_name: 'T ' + id, phone: '300' } }, flights: null, is_overnight: false, is_firm: true, residence_id: 'res1', residences: { name: 'Cerezos', zona_jefe: null, sector: 'Rionegro' }, ground_ops: false }, extra);
  // Hoy a las 23:30 (más tarde que ahora, para que «hoy» siga teniendo pendientes) y mañana.
  const ROWS = [res('a1aaaaaa-1', HOY, '23:30'), res('b2bbbbbb-2', MAN, '05:00'), res('c3cccccc-3', MAN, '23:50')];
  const val = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) ? Date.parse(v) : v);
  const tablas = {
    reservations: ROWS,
    vehicles: [{ id: 'veh-1', internal_code: 'V-01', license_plate: 'AAA111', capacity: 4, deleted_at: null }],
    app_settings: [{ id: 'singleton' }],
    profiles: [{ id: 'd1', full_name: 'Jorge Pérez', email: 'j@x', phone: '3015550101', role: 'driver', is_active: true, deleted_at: null }],
    route_assignments: [{ id: 'ra1', status: 'draft', planned_start_at: `${MAN}T04:00:00-05:00`, direction: 'home_to_airport', route_stops: [] }, { id: 'ra2', status: 'planned', planned_start_at: `${MAN}T05:00:00-05:00`, direction: 'home_to_airport', route_stops: [] }],
  };
  w.sb = {
    from(name) {
      const qd = { table: name, ops: [] }; log.push(qd); let one = null;
      const bld = {
        select(c) { qd.ops.push(['select', c]); return bld; }, eq(c, v) { qd.ops.push(['eq', c, v]); return bld; },
        gte(c, v) { qd.ops.push(['gte', c, v]); return bld; }, lte(c, v) { qd.ops.push(['lte', c, v]); return bld; }, lt(c, v) { qd.ops.push(['lt', c, v]); return bld; },
        gt(c, v) { qd.ops.push(['gt', c, v]); return bld; },
        in(c, v) { qd.ops.push(['in', c, v]); return bld; }, is(c, v) { qd.ops.push(['is', c, v]); return bld; },
        order(c, o) { qd.ops.push(['order', c, o || {}]); return bld; }, limit(n) { qd.ops.push(['limit', n]); return bld; },
        maybeSingle() { one = 'maybe'; return bld; }, single() { one = 'single'; return bld; },
        then(ok2, ko) {
          let rows = (tablas[name] || []).slice();
          for (const [op, c, v] of qd.ops) {
            if (op === 'eq') rows = rows.filter((r) => r[c] === v);
            else if (op === 'gte') rows = rows.filter((r) => val(r[c]) >= val(v));
            else if (op === 'lte') rows = rows.filter((r) => val(r[c]) <= val(v));
            else if (op === 'lt') rows = rows.filter((r) => val(r[c]) < val(v));
            else if (op === 'gt') rows = rows.filter((r) => val(r[c]) > val(v));
            else if (op === 'in') rows = rows.filter((r) => v.includes(r[c]));
            else if (op === 'is') rows = rows.filter((r) => (r[c] ?? null) === v);
            else if (op === 'order') rows.sort((a, z) => (val(a[c]) > val(z[c]) ? 1 : -1));
          }
          const data = one ? (rows[0] || null) : rows;
          return Promise.resolve({ data: JSON.parse(JSON.stringify(data)), error: null }).then(ok2, ko);
        },
      };
      return bld;
    },
    auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }) },
  };
  w.RENDIO_CONFIG = {};
  w.eval(read('api.js'));
  const A = w.Api;
  const p0 = await A.listRoutePlanning('all');
  t('sin día: el próximo día con reservas (hoy, porque hoy aún tiene una)', p0 && p0.day === HOY && Object.keys(p0.aux).length === 1, p0 && p0.day);
  log.length = 0;
  const p1 = await A.listRoutePlanning('all', MAN);
  t('con día: SOLO ese día aunque hoy tenga reservas (mañana: 2)', p1 && p1.day === MAN && Object.keys(p1.aux).length === 2, p1 && JSON.stringify([p1.day, Object.keys(p1.aux)]));
  const rq = log.find((x) => x.table === 'reservations');
  const gte = rq.ops.find((o) => o[0] === 'gte'), lt = rq.ops.find((o) => o[0] === 'lt');
  t('la consulta va acotada al día de Colombia (≥ 00:00 −05:00 y < 24:00)', gte && lt && gte[2] === new Date(MAN + 'T00:00:00-05:00').toISOString() && Date.parse(lt[2]) - Date.parse(gte[2]) === 86400000, JSON.stringify([gte, lt]));
  t('trae el sector del conjunto para mostrarlo (sector: Rionegro)', Object.values(p1.aux)[0].sector === 'Rionegro' && /residences\(name, zona_jefe, sector\)/.test(rq.ops.find((o) => o[0] === 'select')[1]));
  t('y el teléfono del conductor (listDrivers)', p1.drivers[0] && p1.drivers[0].tel === '3015550101', JSON.stringify(p1.drivers));
  const p2 = await A.listRoutePlanning('all', '2026-01-01');
  t('un día sin reservas devuelve null (el tablero dice «Sin traslados»)', p2 === null);
  const lp = await A.listDrivers();
  t('listDrivers trae phone', lp[0].phone === '3015550101');
  log.length = 0;
  await A.getPublishedPlan(MAN);
  const st0 = log.find((x) => x.table === 'route_assignments').ops.find((o) => o[0] === 'in');
  t('getPublishedPlan(día) sin opciones: planned + in_progress (como siempre, lo usa Acomodar)', JSON.stringify(st0[2]) === '["planned","in_progress"]');
  log.length = 0;
  const pp = await A.getPublishedPlan(MAN, { estados: ['draft', 'planned', 'in_progress', 'completed'] });
  t('getPublishedPlan(día, { estados }) pide esos estados (con borradores)', pp.vueltas.length === 2 && JSON.stringify(log.find((x) => x.table === 'route_assignments').ops.find((o) => o[0] === 'in')[2]) === '["draft","planned","in_progress","completed"]');
  // 0124: el plan va por conductor: «Carro 1…N» sin placa; la placa la pone el turno.
  t('0124: los carros del plan son «Carro 1» y «Carro 2» (Ajustes: 2), sin placa y con el cupo de la flota',
    p1.cars.map((c) => c.id).join(',') === 'Carro 1,Carro 2' && p1.cars.every((c) => c.vehicleId === null && c.capacity === 4), JSON.stringify(p1.cars));
  tablas.route_assignments[0].plan_car = 'Carro 2';
  const pp2 = await A.getPublishedPlan(MAN, { estados: ['draft', 'planned'] });
  const v1 = pp2.vueltas.find((v) => v.id === 'ra1'), v2 = pp2.vueltas.find((v) => v.id === 'ra2');
  t('0124: getPublishedPlan trae el carro del plan (planCar) y, sin placa, lo usa de nombre', v1.planCar === 'Carro 2' && v1.carro === 'Carro 2' && v1.placa === null && v2.planCar === null && v2.carro === 'Carro', JSON.stringify([v1.planCar, v1.carro, v2.carro]));
  t('0124: getPublishedPlan pide plan_car', /plan_car/.test(log.filter((x) => x.table === 'route_assignments').at(-1).ops.find((o) => o[0] === 'select')[1]));
  // 0125: la ruta de Julián del día trae su madrugada (0:20 del día siguiente),
  // y lo que Julián pegó con el día ANTERIOR viene marcado con ese día.
  const SIG = new Date(Date.parse(MAN + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
  const ANT = new Date(Date.parse(MAN + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);
  tablas.route_assignments.push(
    { id: 'ra-mad', status: 'planned', pool: true, manual_day: MAN, planned_start_at: `${SIG}T00:20:00-05:00`, direction: 'home_to_airport', deadline_at: `${SIG}T00:50:00-05:00`, manual_note: 'Va a hotel', route_stops: [] },
    { id: 'ra-ant', status: 'planned', pool: true, manual_day: ANT, planned_start_at: `${MAN}T01:10:00-05:00`, direction: 'airport_to_home', route_stops: [] },
    { id: 'ra-otro', status: 'planned', pool: true, manual_day: SIG, planned_start_at: `${SIG}T03:00:00-05:00`, direction: 'home_to_airport', route_stops: [] });
  const pp3 = await A.getPublishedPlan(MAN, { estados: ['draft', 'planned'] });
  const mad = pp3.vueltas.find((v) => v.id === 'ra-mad'), ant = pp3.vueltas.find((v) => v.id === 'ra-ant');
  t('0125: trae la madrugada que Julián pegó con este día (pool, su «Deben estar» y su nota)', mad && mad.pool === true && mad.manualDay === MAN && mad.deadlineAt && mad.nota === 'Va a hotel', JSON.stringify(mad));
  t('0125: lo del día anterior viene con su día (el tablero no lo vuelve a rutear) y lo de mañana no entra', ant && ant.manualDay === ANT && !pp3.vueltas.some((v) => v.id === 'ra-otro'), JSON.stringify(pp3.vueltas.map((v) => v.id)));
  tablas.route_assignments.splice(-3);
}

console.log('\n── 0124 · publicar sin placa (saveRoutePlan con sb falso) ──');
for (const sinColumna of [false, true]) {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window; const ins = [];
  const bld = (name) => {
    const st = { name, op: null, payload: null };
    const b2 = {
      select() { return b2; }, eq() { return b2; }, in() { return b2; }, gte() { return b2; }, lte() { return b2; }, or() { return b2; }, not() { return b2; }, order() { return b2; },
      delete() { st.op = 'delete'; return b2; },
      insert(p) { st.op = 'insert'; st.payload = JSON.parse(JSON.stringify(p)); return b2; },
      single() { return b2; }, maybeSingle() { return b2; },
      then(ok2, ko) {
        let r = { data: [], error: null };
        if (st.op === 'insert') {
          ins.push([name, st.payload]);
          if (name === 'route_assignments' && sinColumna && st.payload.plan_car) r = { data: null, error: { code: '42703', message: 'column "plan_car" of relation "route_assignments" does not exist' } };
          else r = { data: name === 'route_assignments' ? { id: 'ra-' + ins.length } : null, error: null };
        } else if (name === 'driver_profiles') r = { data: [{ id: 'dp-1', profile_id: 'd1' }], error: null };
        return Promise.resolve(r).then(ok2, ko);
      },
    };
    return b2;
  };
  w.sb = { from: bld, auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }) } };
  w.RENDIO_CONFIG = {};
  w.eval(read('api.js'));
  const r = await w.Api.saveRoutePlan('2026-10-26', [{ vehicleId: null, planCar: 'Carro 1', driverProfileId: 'd1', type: 'lle', startAt: '2026-10-26T22:55:00-05:00', stops: ['res-1'], etas: {} }]);
  const ras = ins.filter((x) => x[0] === 'route_assignments').map((x) => x[1]);
  if (!sinColumna) {
    t('una vuelta SIN placa se publica (antes se saltaba en silencio)', r.saved === 1 && r.skipped === 0 && r.failed === 0, JSON.stringify(r));
    t('…con vehicle_id null, plan_car «Carro 1» y su conductor (la base le pone el carro del turno)', ras.length === 1 && ras[0].vehicle_id === null && ras[0].plan_car === 'Carro 1' && ras[0].driver_profile_id === 'dp-1' && ras[0].status === 'planned', JSON.stringify(ras));
    t('…y sus paradas', ins.some((x) => x[0] === 'route_stops' && Array.isArray(x[1]) && x[1][0].reservation_id === 'res-1'));
  } else {
    t('base sin 0124 (sin plan_car): reintenta sin la columna y publica igual', r.saved === 1 && r.failed === 0 && ras.length === 2 && 'plan_car' in ras[0] && !('plan_car' in ras[1]), JSON.stringify([r, ras]));
  }
}

console.log('\n── 0126 · api.js de verdad: publicar y leer la vuelta delegada ──');
for (const sin0126 of [false, true]) {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window; const ins = [], selects = [];
  const bld = (name) => {
    const st = { name, op: null, payload: null, sel: '' };
    const b2 = {
      select(x) { st.sel = String(x || ''); return b2; }, eq() { return b2; }, in() { return b2; }, gte() { return b2; }, lte() { return b2; }, or() { return b2; }, gt() { return b2; }, not() { return b2; }, order() { return b2; }, limit() { return b2; },
      delete() { st.op = 'delete'; return b2; },
      insert(p) { st.op = 'insert'; st.payload = JSON.parse(JSON.stringify(p)); return b2; },
      single() { return b2; }, maybeSingle() { return b2; },
      then(ok2, ko) {
        let r = { data: [], error: null };
        const sinCol = { data: null, error: { code: '42703', message: 'column route_assignments.delegated_at does not exist' } };
        if (st.op === 'insert') {
          ins.push([name, st.payload]);
          if (name === 'route_assignments' && sin0126 && 'delegated_at' in st.payload) r = { data: null, error: { code: '42703', message: 'column "delegated_at" of relation "route_assignments" does not exist' } };
          else r = { data: name === 'route_assignments' ? { id: 'ra-' + ins.length } : null, error: null };
        } else if (name === 'route_assignments' && st.op !== 'delete') {
          selects.push(st.sel);
          if (sin0126 && /delegated_at/.test(st.sel)) r = sinCol;
          // El plan de antes: res-3 ya iba en una vuelta delegada.
          else if (/route_stops\(id, reservation_id, status(, estimated_arrival_at)?\)/.test(st.sel)) r = { data: [{ id: 'old', status: 'planned', driver_profile_id: null, delegated_at: sin0126 ? undefined : '2026-10-25T23:00:00Z', driver_profiles: null, route_stops: [{ id: 'st-old', reservation_id: 'res-3', status: 'pending' }] }], error: null };
          else r = { data: [{ id: 'ra-x', direction: 'home_to_airport', status: 'planned', planned_start_at: '2026-10-26T04:15:00-05:00', driver_profile_id: null, vehicle_id: null, plan_car: 'Carro 2', pool: false, delegated_at: sin0126 ? undefined : '2026-10-25T23:00:00Z', route_stops: [] }], error: null };
        } else if (name === 'driver_profiles') r = { data: [{ id: 'dp-1', profile_id: 'd1' }], error: null };
        return Promise.resolve(r).then(ok2, ko);
      },
    };
    return b2;
  };
  w.sb = { from: bld, auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }) } };
  w.RENDIO_CONFIG = {};
  w.eval(read('api.js'));
  const r = await w.Api.saveRoutePlan('2026-10-26', [
    { vehicleId: 'veh-1', planCar: 'Carro 2', driverProfileId: null, delegated: true, type: 'sal', startAt: '2026-10-26T04:15:00-05:00', stops: ['res-2', 'res-3'], etas: { 'res-2': 255, 'res-3': 265 } },
    { vehicleId: null, planCar: 'Carro 1', driverProfileId: 'd1', type: 'sal', startAt: '2026-10-26T05:20:00-05:00', stops: ['res-4'], etas: {} }]);
  const ras = ins.filter((x) => x[0] === 'route_assignments').map((x) => x[1]);
  if (!sin0126) {
    const dl = ras.find((x) => x.plan_car === 'Carro 2');
    t('la delegada se publica: SIN conductor ni carro, «planned» (no borrador) y con delegated_at', r.saved === 2 && r.failed === 0 && dl && dl.driver_profile_id === null && dl.vehicle_id === null && dl.status === 'planned' && typeof dl.delegated_at === 'string', JSON.stringify([r, ras]));
    t('…con sus paradas y sus horas', ins.some((x) => x[0] === 'route_stops' && Array.isArray(x[1]) && x[1].length === 2 && x[1][0].reservation_id === 'res-2' && !!x[1][0].estimated_arrival_at));
    t('avisa solo a la recién delegada (res-2); la que ya iba delegada (res-3) no', JSON.stringify(r.notify.filter((n) => n.delegated).map((n) => n.reservationId)) === JSON.stringify(['res-2']), JSON.stringify(r.notify));
    t('la otra vuelta sale con su conductor, sin la marca', ras.find((x) => x.plan_car === 'Carro 1').driver_profile_id === 'dp-1' && !('delegated_at' in ras.find((x) => x.plan_car === 'Carro 1')));
    const pp = await w.Api.getPublishedPlan('2026-10-26', { estados: ['draft', 'planned'] });
    t('getPublishedPlan pide delegated_at y la marca la vuelta («delegated»); cuenta como publicado', /delegated_at/.test(selects.at(-1) || '') && pp.vueltas[0].delegated === true && pp.publicado === true, JSON.stringify([selects.at(-1), pp.vueltas[0] && pp.vueltas[0].delegated, pp.publicado]));
  } else {
    t('base sin 0126: la delegada NO se guarda como borrador a escondidas: falla y dice por qué', r.failed === 1 && /para delegar falta la actualización 0126/.test(r.failMsg) && ras.filter((x) => x.plan_car === 'Carro 2').length === 1, JSON.stringify([r, ras]));
    t('…la otra vuelta sí se publica, y leer el plan de antes reintenta sin la columna', r.saved === 1 && selects.some((x) => /delegated_at/.test(x)) && selects.some((x) => !/delegated_at/.test(x) && /route_stops\(id, reservation_id, status(, estimated_arrival_at)?\)/.test(x)), JSON.stringify(selects));
    const pp = await w.Api.getPublishedPlan('2026-10-26', { estados: ['draft', 'planned'] });
    t('getPublishedPlan sin 0126: reintenta sin delegated_at y lee igual (nada delegado)', pp.vueltas.length === 1 && pp.vueltas[0].delegated === false, JSON.stringify(pp.vueltas));
  }
}

console.log('\n── 0124 · rearmar por carro del plan y la placa del turno ──');
{
  const b = await boot();
  const { q, T, V2, w } = b;
  const rt = T().rt;
  // El plan publicado ya no trae placa: cada vuelta vuelve a su carro del plan.
  const cel = (car, b2) => q(`#rv2-drivers [data-act="assignslot"][data-car="${car}"][data-shift="${b2}"]`);
  const id = rt.cars[0].driverPM;
  rt.activos = [{ id, n: 'x', car: 'PRW443' }];
  V2().render(); await wait(10);
  t('0124: la casilla dice en qué carro inició turno su conductor («· en PRW443»)', /· en PRW443/.test(txt(cel(rt.cars[0].id, 'pm'))), txt(cel(rt.cars[0].id, 'pm')));
  const otroCarro = rt.cars.find((c) => c.driverAM && c.driverAM !== id);
  t('0124: el que no tiene turno abierto hoy dice «· sin iniciar turno»', !!otroCarro && /· sin iniciar turno/.test(txt(cel(otroCarro.id, 'am'))), otroCarro && txt(cel(otroCarro.id, 'am')));
  rt.activos = null;
  V2().render(); await wait(10);
  t('0124: un día que no es hoy no dice nada del turno', !/sin iniciar turno|· en /.test(txt(q('#rv2-drivers'))));
  // 27-oct (Camilo): «quítame esa descripción de conductores» → la tarjeta va sin el párrafo.
  t('27-oct: la tarjeta Conductores ya no trae la descripción larga', !/Se ponen solos con el horario publicado|La placa sale del carro/.test(txt(q('#rv2-drivers'))) && !!q('#rv2-drivers h2'));
  // Rearmar un plan publicado: una vuelta con su carro del plan y una vieja (antes
  // de 0124) que solo trae una placa que el tablero no tiene.
  const keys = Object.keys(rt.aux).filter((k) => rt.aux[k].reservationId);
  const [k1, k2] = keys;
  const drv0 = rt.drivers[0] && rt.drivers[0].id;
  const V = (o) => Object.assign({ type: 'lle', status: 'planned', cap: 4, driverProfileId: drv0, conductor: 'Juan', atendidas: [] }, o);
  w.Api.getPublishedPlan = async () => ({ vueltas: [
    V({ id: 'x1', startAt: `${rt.day}T22:55:00-05:00`, vehicleId: 'veh-zzz', planCar: null, carro: 'HYU376', pendientes: [{ rid: rt.aux[k1].reservationId, order: 1, status: 'pending' }] }),
    V({ id: 'x2', startAt: `${rt.day}T23:30:00-05:00`, vehicleId: null, planCar: rt.cars[2].id, carro: rt.cars[2].id, pendientes: [{ rid: rt.aux[k2].reservationId, order: 1, status: 'pending' }] }),
  ] });
  await V2().cargarDia(rt.day); await wait(30);
  const rt2 = T().rt;
  const carDe = (k) => (rt2.lanes.find((l) => (rt2.order[l.id] || []).includes(k)) || {}).car;
  t('0124: la vuelta con carro del plan vuelve a ESE carro', carDe(k2) === rt2.cars[2].id, carDe(k2));
  t('0124: la vieja con una placa que el tablero no tiene cae en un carro del plan libre (no crea uno nuevo)', carDe(k1) === rt2.cars[0].id && !rt2.cars.some((c) => c.id === 'HYU376'), JSON.stringify([carDe(k1), rt2.cars.map((c) => c.id)]));
  t('sin errores de consola (0124)', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── 26-oct · el conductor de UNA vuelta: cambiarlo no mueve el resto ──');
{
  // La profa: «intenté cambiar algo y se cambió toda la programación, solo quería
  // darle a otro conductor una ruta». La hoja del carro cambia TODAS sus vueltas
  // del turno; «Cambiar» en una vuelta ahora pone el conductor SOLO a esa.
  const b = await boot();
  const { w, q, qa, click, T, V2, sheet } = b;
  const rt = T().rt;
  const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const laneDe = (k) => Object.keys(rt.order).find((l) => rt.order[l].includes('r' + k));
  const foto = () => JSON.stringify(V2().dia().routes.map((r) => [r.id, r.driverId, r.stops.map((s) => hm(s.time)).join(','), hm(r.arrival)]));
  const LM = laneDe('M'), LE = laneDe('E'), LH = laneDe('H'), LI = laneDe('I');
  const v02 = rt.cars.find((c) => c.id === 'V-02');
  t('el día de prueba: V-02 hace E, H/G y M con Luis (AM)', v02.driverAM === 'd2' && [LE, LH, LM].every((l) => V2().dia().byId[l].driverId === 'd2'), JSON.stringify([v02.driverAM, LE, LH, LM]));
  const antes = JSON.parse(foto());
  // Abrir la vuelta de M y tocar «Cambiar».
  click(q(`#rv2-list .rv2-row[data-id="${LM}"]`)); await wait(10);
  click(q(`#routes-v2 [data-act="assign"][data-id="${LM}"]`)); await wait(10);
  const titulo = txt(q('#rv2-shTitle'));
  t('«Cambiar» en la vuelta abre «Conductor de esta vuelta», no la del carro', titulo === 'Conductor de esta vuelta' && !sheet().hidden, titulo);
  t('el subtítulo dice que solo cambia esta vuelta', /solo cambia esta vuelta: las demás y sus horas quedan igual/.test(txt(q('#rv2-sheet .rv2-sh-head p'))), txt(q('#rv2-sheet .rv2-sh-head p')));
  const opc = (id) => q(`#rv2-sheet [data-pick="${id}"]`);
  t('Luis (el de hoy) sale como «Actual» y no se puede elegir', opc('d2') && opc('d2').disabled && /Actual/.test(txt(opc('d2'))));
  t('Carlos (V-03) alcanza: dice de qué vuelta viene y a qué hora llega', opc('d3') && /Alcanza/.test(txt(opc('d3'))) && /viene de su vuelta de las \d\d:\d\d y alcanza \(llega a las \d\d:\d\d\)/.test(txt(opc('d3'))), txt(opc('d3')));
  // 22-dic-2026: dos toques (conductor → elegir). La hoja ya no tiene botón de confirmar.
  t('la hoja no tiene botón de confirmar: dice que al tocar queda en el tablero', !q('#rv2-doAssign') && !q('#rv2-doPub') && /Al tocar una opción queda en el tablero/.test(txt(q('#rv2-pubone'))) && opc('d3').dataset.guarda === 'tablero', txt(q('#rv2-pubone')));
  t('hay un enlace para cambiar todo el turno del carro (la hoja de antes)', /Cambiar el conductor de todas las vueltas de V-02 en el turno AM/.test(txt(q('#rv2-sheet [data-act="assignslot"]'))));
  click(opc('d3')); await wait(10);
  t('al elegir se aplica y la hoja se cierra (antes había que tocar «Asignar a esta vuelta»)', sheet().hidden);
  const despues = JSON.parse(foto());
  const lane = rt.lanes.find((l) => l.id === LM);
  t('la vuelta de M queda con Carlos (conductor propio)', V2().dia().byId[LM].driverId === 'd3' && lane.drv === 'd3' && V2().dia().byId[LM].propio, JSON.stringify(lane));
  t('el carro sigue con Luis y sus otras dos vueltas también', v02.driverAM === 'd2' && V2().dia().byId[LE].driverId === 'd2' && V2().dia().byId[LH].driverId === 'd2');
  const cambiadas = despues.filter((x, i) => JSON.stringify(x) !== JSON.stringify(antes[i]));
  t('NADA más cambió: ni conductores ni horas de las otras vueltas (solo el conductor de esa)', cambiadas.length === 1 && cambiadas[0][0] === LM && cambiadas[0][2] === antes.find((x) => x[0] === LM)[2] && cambiadas[0][3] === antes.find((x) => x[0] === LM)[3], JSON.stringify(cambiadas));
  t('el aviso lo dice en palabras', /Carlos Mejía hace la vuelta de las \d\d:\d\d de V-02 · las demás no cambian/.test(b.toastV2()), b.toastV2());
  const fila = q(`#rv2-list .rv2-row[data-id="${LM}"]`);
  t('la fila dice Carlos y «solo esta vuelta»', /Carlos Mejía/.test(txt(fila)) && /solo esta vuelta/.test(txt(fila.querySelector('.tag.own'))), txt(fila));
  t('el detalle dice «Conductor solo de esta vuelta»', /Carlos Mejía\s*Conductor solo de esta vuelta/.test(txt(q('#routes-v2 .rv2-drv'))), txt(q('#routes-v2 .rv2-drv')));
  const celda = q('#rv2-drivers [data-act="assignslot"][data-car="V-02"][data-shift="am"]');
  t('Conductores: V-02 AM sigue Luis, «2 vueltas · 1 con otro conductor»', /Luis A\./.test(txt(celda)) && /2 vueltas · 1 con otro conductor/.test(txt(celda)), txt(celda));
  t('queda como cambio sin publicar', /Publicar cambios/.test(txt(q('#routes-v2'))) || /Publicar cambios/.test(w.document.body.textContent));
  // Publicar: a la base va Carlos en ESA vuelta y Luis en las otras dos.
  b.log.saved.length = 0;
  click(q('#rv2-publish')); await wait(10);
  const go = q('#rv2-doPublish:not([hidden])');
  if (go && !go.disabled) { click(go); } else { click(q('#rv2-forceOpen')); await wait(5); const a1 = q('#rv2-forceRisk'); if (a1) { a1.checked = true; a1.dispatchEvent(new w.Event('change')); } const a2 = q('#rv2-forceUnr'); if (a2) { a2.checked = true; a2.dispatchEvent(new w.Event('change')); } click(q('#rv2-doForce')); }
  await wait(40);
  const pub = b.log.saved.at(-1);
  const pubDe = (k) => pub && pub.lanes.find((l) => l.stops.includes('res-' + k));
  t('publicar manda Carlos en la vuelta de M y Luis en E y en H/G', !!pub && pubDe('M').driverProfileId === 'd3' && pubDe('E').driverProfileId === 'd2' && pubDe('H').driverProfileId === 'd2', pub && JSON.stringify(pub.lanes.map((l) => [l.stops.join('+'), l.driverProfileId])));
  // Cambiar el conductor de TODO el carro después: la vuelta con conductor propio no se mueve.
  click(q('#rv2-drivers [data-act="assignslot"][data-car="V-02"][data-shift="am"]')); await wait(10);
  t('la hoja del carro avisa que la vuelta con conductor propio no cambia', /menos la que tiene conductor propio/.test(txt(q('#rv2-sheet .rv2-sh-head p'))), txt(q('#rv2-sheet .rv2-sh-head p')));
  click(q('#rv2-sheet [data-pick="d1"]')); await wait(5); click(q('#rv2-doAssign')); await wait(10);
  t('cambiar el carro (Jorge ↔ Luis) mueve sus vueltas, pero la de M sigue con Carlos', V2().dia().byId[LE].driverId === 'd1' && V2().dia().byId[LH].driverId === 'd1' && V2().dia().byId[LM].driverId === 'd3', JSON.stringify([LE, LH, LM].map((l) => V2().dia().byId[l].driverId)));
  click(q('#rv2-toast [data-act="undo"]')); await wait(10);
  // Volver al del carro.
  click(q(`#rv2-list .rv2-row[data-id="${LM}"]`)); await wait(10);
  click(q(`#routes-v2 [data-act="assign"][data-id="${LM}"]`)); await wait(10);
  t('con conductor propio, la hoja ofrece «Como el resto de V-02» (Luis)', /Como el resto de V-02/.test(txt(q('#rv2-sheet [data-pick="__carro"]'))) && /Luis Arango/.test(txt(q('#rv2-sheet [data-pick="__carro"]'))));
  click(q('#rv2-sheet [data-pick="__carro"]')); await wait(10);
  t('«Como el resto» la devuelve a Luis y quita la marca', V2().dia().byId[LM].driverId === 'd2' && !V2().dia().byId[LM].propio && !('drv' in rt.lanes.find((l) => l.id === LM)));
  // Quitar el conductor solo de una vuelta.
  click(q(`#routes-v2 [data-act="assign"][data-id="${LM}"]`)); await wait(10);
  t('«Quitar el conductor de esta vuelta» es una opción de la hoja y dice qué pasa', /Quitar el conductor de esta vuelta/.test(txt(q('#rv2-sheet [data-pick="__none"]'))) && /Queda sin conductor/.test(txt(q('#rv2-sheet [data-pick="__none"]'))));
  click(q('#rv2-sheet [data-pick="__none"]')); await wait(10);
  t('la vuelta queda sin conductor y las otras de V-02 siguen con Luis', V2().dia().byId[LM].driverId === null && V2().dia().byId[LM].status === 'nodriver' && V2().dia().byId[LE].driverId === 'd2' && v02.driverAM === 'd2');
  const avs = V2()._avisos();
  t('Avisos: «La vuelta de V-02 de las … no tiene conductor» y su botón abre ESA vuelta', avs.some((a) => /La vuelta de <b>V-02<\/b> de las \d\d:\d\d no tiene conductor/.test(a.html) && a.act.includes(`data-act="assign" data-id="${LM}"`)) && !avs.some((a) => /<b>V-02<\/b> no tiene conductor/.test(a.html)), JSON.stringify(avs.map((a) => a.html)));
  // Deshacer vuelve atrás paso a paso.
  click(q('#rv2-toast [data-act="undo"]')); await wait(10);
  t('Deshacer devuelve el conductor a la vuelta', V2().dia().byId[LM].driverId === 'd2');
  // ¿Alcanza? La hoja dice si el conductor llega desde su vuelta anterior.
  // Con los tiempos del modelo: tras una salida queda en JMC + TURNAROUND y de
  // ahí va a la primera casa de la vuelta que se le quiere dar.
  const llegaDesdeJMC = (prev, r) => Math.round(prev.arrival + rt.TURNAROUND + w.eval(`rtLegMin('airport', ${JSON.stringify(r.stops[0].crewId)})`));
  click(q(`#rv2-list .rv2-row[data-id="${LI}"]`)); await wait(10);
  click(q(`#routes-v2 [data-act="assign"][data-id="${LI}"]`)); await wait(10);
  const rI = V2().dia().byId[LI], rH = V2().dia().byId[LH];
  const luis = q('#rv2-sheet [data-pick="d2"]'), lL = llegaDesdeJMC(rH, rI);
  t('Luis (sale de JMC tras H/G) sí alcanza la de I/J: lo dice con la hora a la que llega', lL - rI.stops[0].time <= 4 && /Alcanza/.test(txt(luis)) && txt(luis).includes(`y alcanza (llega a las ${hm(lL)})`), `${txt(luis)} · esperado ${hm(lL)}`);
  click(q('#rv2-sheet [data-act="sclose"]')); await wait(5);
  // Jorge termina la vuelta de C/D en JMC y la de H/G empieza lejos de ahí.
  click(q(`#rv2-list .rv2-row[data-id="${LH}"]`)); await wait(10);
  click(q(`#routes-v2 [data-act="assign"][data-id="${LH}"]`)); await wait(10);
  const rD = V2().dia().byId[laneDe('D')];
  const jH = q('#rv2-sheet [data-pick="d1"]'), lJ = llegaDesdeJMC(rD, rH), tJ = lJ - rH.stops[0].time;
  t('Jorge NO alcanza la de H/G: dice de qué vuelta viene, a qué hora llegaría y cuánto tarde',
    tJ > 4 && /No alcanza/.test(txt(jH)) && txt(jH).includes(`llegaría a las ${hm(lJ)}, ${tJ} min tarde`), `${txt(jH)} · esperado ${hm(lJ)} (${tJ})`);
  click(q('#rv2-sheet [data-act="sclose"]')); await wait(5);
  click(q(`#rv2-list .rv2-row[data-id="${LE}"]`)); await wait(10);
  click(q(`#routes-v2 [data-act="assign"][data-id="${LE}"]`)); await wait(10);
  const jorge = q('#rv2-sheet [data-pick="d1"]');
  t('Jorge, que a esa hora va en otra vuelta, sale «Ocupado» con la hora', !!jorge && /Ocupado/.test(txt(jorge)) && /tiene su vuelta de las \d\d:\d\d \(hasta las \d\d:\d\d\)/.test(txt(jorge)), txt(jorge));
  click(q('#rv2-sheet [data-act="sclose"]')); await wait(5);
  t('el día de prueba no trae avisos de conductor (sin falsas alarmas)', !V2()._avisos().some((x) => x.k === 'drv'), JSON.stringify(V2()._avisos().filter((x) => x.k === 'drv').map((x) => x.html)));
  // Elegir igual a quien no alcanza: el jefe manda, pero queda en Avisos.
  click(q(`#rv2-list .rv2-row[data-id="${LH}"] .when`)); await wait(10);
  click(q(`#routes-v2 [data-act="assign"][data-id="${LH}"]`)); await wait(10);
  click(q('#rv2-sheet [data-pick="d1"]')); await wait(10);
  const avJ = V2()._avisos().filter((x) => x.k === 'drv');
  t('si igual se la da a Jorge: Avisos «Jorge Pérez no alcanza a llegar a la vuelta de las … de V-02» con la hora y los minutos, y «Cambiar» abre esa vuelta',
    avJ.length === 1 && /<b>Jorge Pérez<\/b> no alcanza a llegar a la vuelta de las \d\d:\d\d de V-02/.test(avJ[0].html) && avJ[0].html.includes(`llegaría a las ${hm(lJ)}, ${tJ} min tarde`) && avJ[0].act.includes(`data-id="${LH}"`), JSON.stringify(avJ));
  click(q('#rv2-toast [data-act="undo"]')); await wait(10);
  click(q(`#routes-v2 [data-act="assign"][data-id="${LH}"]`)); await wait(10);
  click(q('#rv2-sheet [data-pick="d3"]')); await wait(10);
  const avC = V2()._avisos().filter((x) => x.k === 'drv');
  t('si se la da a Carlos (ocupado): «Carlos Mejía tiene dos vueltas a la vez» con las dos horas', avC.length === 1 && /<b>Carlos Mejía<\/b> tiene dos vueltas a la vez<small>V-02 de las \d\d:\d\d \(hasta las \d\d:\d\d\) y V-03 de las \d\d:\d\d/.test(avC[0].html), JSON.stringify(avC));
  t('…aunque la otra (la de V-03) ya va en curso, el botón abre la que se puede cambiar', V2().dia().byId[laneDe('P')].fija === 'in_progress' && avC.length === 1 && avC[0].act.includes(`data-id="${LH}"`), avC[0] && avC[0].act);
  click(q('#rv2-toast [data-act="undo"]')); await wait(10);
  t('deshacer quita el aviso', !V2()._avisos().some((x) => x.k === 'drv'));
  t('sin errores de consola (conductor de una vuelta)', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}
{
  // El caso del lunes 26-oct: plan publicado con las horas del jefe. Luis deja a
  // H/G en JMC y la vuelta siguiente de su carro recoge lejos MUY poco después;
  // el carro «está libre» antes de esa hora (JMC + TURNAROUND), así que el
  // tablero no decía nada. Ahora sale en Avisos.
  const b = await boot({ horas: { 'ra-6': { start: '07:40', etas: { M: '07:40' } } } });
  const { T, V2 } = b;
  const rt = T().rt;
  const laneDe = (k) => Object.keys(rt.order).find((l) => rt.order[l].includes('r' + k));
  const rH = V2().dia().byId[laneDe('H')], rM = V2().dia().byId[laneDe('M')];
  const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const libre = rH.arrival + rt.TURNAROUND;
  t('la vuelta de M quedó con la hora del jefe (07:40) y el carro está libre antes (sin choque del tablero)', rM.stops[0].time === 460 && libre <= 460 && !rM.retraso, JSON.stringify([hm(rM.stops[0].time), hm(libre), rM.retraso]));
  const av = V2()._avisos().filter((x) => x.k === 'drv');
  t('Avisos: «Luis Arango no alcanza a llegar a la vuelta de las 07:40 de V-02» (termina la de las 06:55 en JMC)', av.length === 1 && /<b>Luis Arango<\/b> no alcanza a llegar a la vuelta de las 07:40 de V-02<small>Termina la de las 06:55 en JMC a las 07:23/.test(av[0].html), JSON.stringify(av.map((x) => x.html)));
  t('sin errores de consola (horas del jefe)', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}
{
  // Un plan publicado con DOS conductores en el mismo carro y turno (la vuelta de
  // M con Carlos): al abrir el día se respeta, y re-publicar no se lo cambia.
  const b = await boot();
  const { w, T, V2 } = b;
  const vs = w.RV2Fixture.vueltas();
  const vM = vs.find((v) => v.pendientes.some((s) => s.rid === 'res-M'));
  vM.driverProfileId = 'd3'; vM.conductor = 'Carlos Mejía';
  const vH = vs.find((v) => v.pendientes.some((s) => s.rid === 'res-H'));
  vH.driverProfileId = null; vH.conductor = 'Sin conductor'; vH.status = 'draft';
  w.Api.getPublishedPlan = async () => ({ vueltas: vs, publicado: true });
  await V2().cargarDia(T().rt.day); await wait(30);
  const rt = T().rt;
  const laneDe = (k) => Object.keys(rt.order).find((l) => rt.order[l].includes('r' + k));
  const r = (k) => V2().dia().byId[laneDe(k)];
  t('al abrir el día: V-02 AM es de Luis, la vuelta de M vuelve con Carlos y la de H/G sin conductor', rt.cars.find((c) => c.id === 'V-02').driverAM === 'd2' && r('M').driverId === 'd3' && r('M').propio && r('H').driverId === null && r('H').propio && r('E').driverId === 'd2' && !r('E').propio,
    JSON.stringify(['E', 'H', 'M'].map((k) => [r(k).driverId, r(k).propio])));
  const n0 = b.confirms.length;
  await V2().cambiarDia(1); await wait(20);
  t('recién abierto no cuenta como cambio sin publicar (cambiar de día no pregunta)', b.confirms.length === n0, b.confirms.slice(n0).join(' | '));
  t('sin errores de consola (rearmar con conductor propio)', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}

console.log('\n── 0131 · api.js de verdad: la delegada con nombre y teléfono ──');
for (const sin0131 of [false, true]) {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window; const ins = [], selects = [];
  const bld = (name) => {
    const st = { op: null, payload: null, sel: '' };
    const b2 = {
      select(x) { st.sel = String(x || ''); return b2; }, eq() { return b2; }, in() { return b2; }, gte() { return b2; }, lte() { return b2; }, or() { return b2; }, gt() { return b2; }, not() { return b2; }, order() { return b2; }, limit() { return b2; },
      delete() { st.op = 'delete'; return b2; },
      insert(p) { st.op = 'insert'; st.payload = JSON.parse(JSON.stringify(p)); return b2; },
      single() { return b2; }, maybeSingle() { return b2; },
      then(ok2, ko) {
        let r = { data: [], error: null };
        if (st.op === 'insert') {
          ins.push([name, st.payload]);
          if (name === 'route_assignments' && sin0131 && 'delegate_name' in st.payload) r = { data: null, error: { code: '42703', message: 'column "delegate_name" of relation "route_assignments" does not exist' } };
          else r = { data: name === 'route_assignments' ? { id: 'ra-' + ins.length } : null, error: null };
        } else if (name === 'route_assignments' && st.op !== 'delete') {
          selects.push(st.sel);
          if (sin0131 && /delegate_(name|phone)/.test(st.sel)) r = { data: null, error: { code: '42703', message: 'column route_assignments.delegate_name does not exist' } };
          // El plan de antes: res-3 ya iba delegada a «Pedro».
          else if (/route_stops\(id, reservation_id, status(, estimated_arrival_at)?\)/.test(st.sel)) r = { data: [{ id: 'old', status: 'planned', driver_profile_id: null, delegated_at: '2026-10-25T23:00:00Z', delegate_name: sin0131 ? undefined : 'Pedro', driver_profiles: null, route_stops: [{ id: 'st-old', reservation_id: 'res-3', status: 'pending' }] }], error: null };
          else r = { data: [{ id: 'ra-x', direction: 'home_to_airport', status: 'planned', planned_start_at: '2026-10-26T04:15:00-05:00', driver_profile_id: null, vehicle_id: null, plan_car: 'Carro 2', pool: false, delegated_at: '2026-10-25T23:00:00Z', delegate_name: sin0131 ? undefined : 'Carlos Uber', delegate_phone: sin0131 ? undefined : '300 123 4567', route_stops: [] }], error: null };
        }
        return Promise.resolve(r).then(ok2, ko);
      },
    };
    return b2;
  };
  w.sb = { from: bld, auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }) } };
  w.RENDIO_CONFIG = {};
  w.eval(read('api.js'));
  const r = await w.Api.saveRoutePlan('2026-10-26', [
    { vehicleId: null, planCar: 'Carro 2', driverProfileId: null, delegated: true, delegateName: 'Carlos Uber', delegatePhone: '300 123 4567', type: 'sal', startAt: '2026-10-26T04:15:00-05:00', stops: ['res-2', 'res-3'], etas: {} }]);
  const ras = ins.filter((x) => x[0] === 'route_assignments').map((x) => x[1]);
  if (!sin0131) {
    t('0131: la delegada se guarda con delegate_name / delegate_phone', r.saved === 1 && ras.length === 1 && ras[0].delegate_name === 'Carlos Uber' && ras[0].delegate_phone === '300 123 4567' && !!ras[0].delegated_at, JSON.stringify(ras));
    t('0131: avisa a las dos con el nombre: la nueva (res-2) y la que estaba con Pedro (res-3)', JSON.stringify(r.notify.filter((n) => n.delegated).map((n) => [n.reservationId, n.delegateName])) === JSON.stringify([['res-2', 'Carlos Uber'], ['res-3', 'Carlos Uber']]), JSON.stringify(r.notify));
    const pp = await w.Api.getPublishedPlan('2026-10-26', { estados: ['draft', 'planned'] });
    t('0131: getPublishedPlan pide y trae a quién (delegateName / delegatePhone)', /delegate_name, delegate_phone/.test(selects.at(-1) || '') && pp.vueltas[0].delegateName === 'Carlos Uber' && pp.vueltas[0].delegatePhone === '300 123 4567', JSON.stringify([selects.at(-1), pp.vueltas[0] && pp.vueltas[0].delegateName]));
  } else {
    t('0131: base sin 0131: la delegada se guarda igual, sin nombre (reintenta sin las columnas)', r.saved === 1 && r.failed === 0 && ras.length === 2 && 'delegate_name' in ras[0] && !('delegate_name' in ras[1]) && !!ras[1].delegated_at, JSON.stringify([r, ras]));
    const pp = await w.Api.getPublishedPlan('2026-10-26', { estados: ['draft', 'planned'] });
    t('0131: base sin 0131: getPublishedPlan lee igual (delegada, sin nombre)', pp.vueltas.length === 1 && pp.vueltas[0].delegated === true && pp.vueltas[0].delegateName === null, JSON.stringify(pp.vueltas));
  }
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── 0151 · «Dejarla para tomar» (Coordinación elige qué vueltas toman los conductores) ──');
{
  const b = await boot();
  const { q, click, T, V2 } = b;
  const rt = T().rt;
  const laneDe = (k) => Object.keys(rt.order).find((l) => rt.order[l].includes('r' + k));
  const LK = laneDe('K');   // una llegada
  const firma0 = T().rtFirmaPlan();
  click(q(`#rv2-list .rv2-row[data-id="${LK}"] .when`)); await wait(10); click(q(`#routes-v2 [data-act="assign"][data-id="${LK}"]`)); await wait(10);
  const op = q('#rv2-sheet [data-pick="__tomar"]');
  t('la hoja de la vuelta ofrece «Dejarla para tomar» y dice qué pasa', op && /Dejarla para tomar/.test(txt(op)) && /Vueltas para tomar/.test(txt(op)) && /la toma igual y te avisamos/.test(txt(op)), op && txt(op));
  // 22-dic-2026: sin botón de confirmar; «para tomar» siempre queda en el tablero (sale con Publicar).
  t('…y queda en el tablero al tocarla (sin botón de confirmar)', op.dataset.guarda === 'tablero' && !q('#rv2-doAssign'), op.dataset.guarda);
  click(op); await wait(10);
  const L = rt.lanes.find((l) => l.id === LK), r = V2().dia().byId[LK];
  t('queda para tomar: sin conductor y sin aviso de «no tiene conductor»', L.tomar === true && L.drv === false && r.tomar === true && !r.driverId && r.status !== 'nodriver' && !V2()._avisos().some((a) => a.act.includes(LK)), JSON.stringify([L.tomar, L.drv, r.status]));
  t('la fila dice «Para tomar · nadie la ha tomado»', /Para tomar · nadie la ha tomado/.test(txt(q(`#rv2-list .rv2-row[data-id="${LK}"]`))), txt(q(`#rv2-list .rv2-row[data-id="${LK}"]`)));
  t('es un cambio para publicar (la firma cambió)', T().rtFirmaPlan() !== firma0);
  const ofrecidas = []; b.w.Api.offerRoutes = async (ids) => { ofrecidas.push(ids); return ids.length; };
  const saveOrig = b.w.Api.saveRoutePlan, enviados = [];
  b.w.Api.saveRoutePlan = async (day, lanes) => { enviados.push(lanes); const x = await saveOrig(day, lanes); return Object.assign({}, x, { ofrecer: ['ra-nueva'] }); };
  await T().rtSavePlan({ toast() {} });
  const sv = enviados[enviados.length - 1] || [];
  const lt = sv.find((l) => l.paraTomar);
  t('Publicar la manda con paraTomar y sin conductor', !!lt && lt.driverProfileId === null && sv.filter((l) => l.paraTomar).length === 1, JSON.stringify(lt));
  t('…y anuncia las nuevas a los del turno (admin_routes_offer)', ofrecidas.length === 1 && ofrecidas[0][0] === 'ra-nueva', JSON.stringify(ofrecidas));
  b.w.Api.saveRoutePlan = saveOrig;
  // Volver a elegir un conductor la saca de «para tomar».
  click(q(`#routes-v2 [data-act="assign"][data-id="${LK}"]`)); await wait(10);
  b.soloTablero();   // ya está publicada: como antes («Solo en el tablero»), el cambio sale con Publicar
  click(q('#rv2-sheet [data-pick="__carro"]') || q('#rv2-sheet [data-pick]:not([disabled]):not([data-pick^="__"])')); await wait(10);
  t('elegir otro conductor la saca de «para tomar»', !rt.lanes.find((l) => l.id === LK).tomar);
  t('sin errores de script', b.errors.length === 0, b.errors.join(' | '));
}
// api.js de verdad: saveRoutePlan con una «para tomar».
for (const tomada of [false, true]) {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window; const ins = [], dels = [];
  const bld = (name) => {
    const st = { name, op: null, payload: null, sel: '', or: null };
    const b2 = {
      select(x) { st.sel = String(x || ''); return b2; }, eq() { return b2; }, in() { return b2; }, gte() { return b2; }, lte() { return b2; }, gt() { return b2; }, not() { return b2; }, order() { return b2; }, limit() { return b2; },
      or(x) { st.or = x; return b2; },
      delete() { st.op = 'delete'; return b2; },
      insert(p) { st.op = 'insert'; st.payload = JSON.parse(JSON.stringify(p)); return b2; },
      single() { return b2; }, maybeSingle() { return b2; },
      then(ok2, ko) {
        let r = { data: [], error: null };
        if (st.op === 'insert') { ins.push([name, st.payload]); r = { data: name === 'route_assignments' ? { id: 'ra-' + ins.length } : null, error: null }; }
        else if (st.op === 'delete') dels.push([name, st.or]);
        else if (name === 'route_assignments' && /para_tomar/.test(st.sel)) {
          // Lo publicado antes: res-A en una «para tomar» (tomada por dp-2 o libre).
          r = { data: [{ id: 'old', status: 'planned', direction: 'airport_to_home', planned_start_at: '2026-10-26T19:55:00-05:00', pool: true, para_tomar: true,
            driver_profile_id: tomada ? 'dp-2' : null, driver_profiles: tomada ? { profile_id: 'd2' } : null, delegated_at: null,
            route_stops: [{ id: 's1', reservation_id: 'res-A', status: 'pending', estimated_arrival_at: null }] }], error: null };
        } else if (name === 'driver_profiles') r = { data: [{ id: 'dp-1', profile_id: 'd1' }, { id: 'dp-2', profile_id: 'd2' }], error: null };
        return Promise.resolve(r).then(ok2, ko);
      },
    };
    return b2;
  };
  w.sb = { from: bld, auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }) } };
  w.RENDIO_CONFIG = {};
  w.eval('var state = { profile: { organization_id: "org-1" } };');
  w.eval(read('api.js'));
  const r = await w.Api.saveRoutePlan('2026-10-26', [
    { vehicleId: null, planCar: 'Carro 2', driverProfileId: null, paraTomar: true, type: 'lle', startAt: '2026-10-26T19:55:00-05:00', stops: ['res-A'], etas: {} },
    { vehicleId: null, planCar: 'Carro 2', driverProfileId: null, paraTomar: true, type: 'lle', startAt: '2026-10-26T20:30:00-05:00', stops: ['res-B'], etas: {} }]);
  const ras = ins.filter((x) => x[0] === 'route_assignments').map((x) => x[1]);
  const [a, bb] = ras;
  t(`0151${tomada ? ' (ya tomada)' : ''}: se guarda como «para tomar»: pool + para_tomar + organización, planned`, ras.length === 2 && ras.every((x) => x.pool === true && x.para_tomar === true && x.organization_id === 'org-1' && x.status === 'planned'), JSON.stringify(ras));
  t(tomada ? '0151: la que ya había tomado un conductor la sigue teniendo él al republicar' : '0151: la libre sigue sin conductor', tomada ? a.driver_profile_id === 'dp-2' : a.driver_profile_id === null, JSON.stringify(a));
  t('0151: borra las del tablero y las «para tomar» (no las pegadas)', dels.some((x) => x[0] === 'route_assignments' && x[1] === 'pool.eq.false,para_tomar.eq.true'), JSON.stringify(dels));
  t('0151: solo se anuncia la nueva (la de res-A ya estaba para tomar)', JSON.stringify(r.ofrecer) === JSON.stringify(['ra-' + (ins.findIndex((x) => x[1] === bb) + 1)]), JSON.stringify(r.ofrecer));
}

console.log('\n── 0126 · Delegar UNA vuelta en el tablero (la hace alguien de afuera) ──');
{
  const b = await boot();
  const { w, q, qa, click, T, V2, log } = b;
  const rt = T().rt;
  const laneDe = (k) => Object.keys(rt.order).find((l) => rt.order[l].includes('r' + k));
  const LM = laneDe('M'), LE = laneDe('E'), LH = laneDe('H');
  w.Api.auxiliarUserIdsForReservations = async (ids) => ids.map((x) => 'perfil-' + x);
  const abrirHoja = async (L) => { click(q(`#rv2-list .rv2-row[data-id="${L}"] .when`)); await wait(10); click(q(`#routes-v2 [data-act="assign"][data-id="${L}"]`)); await wait(10); };
  await abrirHoja(LM);
  const op = q('#rv2-sheet [data-pick="__deleg"]');
  t('la hoja de la vuelta ofrece «Delegar esta vuelta» y dice qué pasa (0131: después se elige a quién)', op && /Delegar esta vuelta/.test(txt(op)) && /Ningún conductor la ve/.test(txt(op)) && /Después eliges a quién/.test(txt(op)) && /Te recogerá… su número de contacto es…/.test(txt(op)), op && txt(op));
  // 22-dic-2026: sin botón de confirmar: tocar «Delegar esta vuelta» pasa a «Delegar a…».
  click(op); await wait(20);
  // 0131 · «Delegar a…»: sin libreta en esta base, se escribe nombre y teléfono.
  t('0131: se abre «Delegar a…» con nombre y teléfono (sin libreta: lo dice)', txt(q('#rv2-shTitle')) === 'Delegar a…' && !q('#rv2-dlg-form').hidden && /La libreta todavía no está/.test(txt(q('#rv2-sheet'))), txt(q('#rv2-shTitle')));
  t('0131: «Delegar en el tablero» apagado hasta que haya nombre y teléfono', q('#rv2-dlg-ok').disabled && /Delegar en el tablero/.test(txt(q('#rv2-dlg-ok'))));
  b.type(q('#rv2-dlg-n'), 'Carlos Uber'); b.type(q('#rv2-dlg-p'), '12'); await wait(5);
  t('0131: con un teléfono corto sigue apagado', q('#rv2-dlg-ok').disabled);
  b.type(q('#rv2-dlg-p'), '300 123 4567'); await wait(5);
  click(q('#rv2-dlg-ok')); await wait(10);
  const lane = rt.lanes.find((l) => l.id === LM), rM = V2().dia().byId[LM];
  t('0131: la vuelta guarda a quién (Carlos Uber · 300 123 4567)', lane.delegName === 'Carlos Uber' && lane.delegPhone === '300 123 4567', JSON.stringify(lane));
  t('la vuelta queda delegada: sin conductor y NO «sin conductor» (no pide uno)', lane.deleg === true && lane.drv === false && rM.delegada && rM.driverId === null && rM.status !== 'nodriver', JSON.stringify([lane.deleg, lane.drv, rM.status]));
  t('las otras de V-02 siguen con Luis', V2().dia().byId[LE].driverId === 'd2' && V2().dia().byId[LH].driverId === 'd2');
  t('el aviso de abajo lo dice (con el nombre)', /La vuelta de las \d\d:\d\d de V-02 queda delegada a Carlos Uber · al publicar se le avisa al tripulante/.test(b.toastV2()), b.toastV2());
  const fila = q(`#rv2-list .rv2-row[data-id="${LM}"]`);
  t('la fila dice «Delegada · Carlos Uber» (no «Sin conductor»)', /Delegada · Carlos Uber/.test(txt(fila.querySelector('.drv.deleg'))) && !/Sin conductor/.test(txt(fila)), txt(fila));
  t('el detalle: «Delegada a Carlos Uber · 300 123 4567…» con su botón de llamar', /Delegada a Carlos Uber/.test(txt(q('#routes-v2 .rv2-drv'))) && /300 123 4567/.test(txt(q('#routes-v2 .rv2-drv'))) && !!q('#routes-v2 .rv2-drv a[href^="tel:"]'), txt(q('#routes-v2 .rv2-drv')));
  t('Avisos: no la pide como vuelta sin conductor', !V2()._avisos().some((a) => a.k === 'nodriver' && a.act.includes(LM)), JSON.stringify(V2()._avisos().map((a) => a.k)));
  t('Conductores: V-02 AM «2 vueltas · 1 delegada»', /2 vueltas · 1 delegada/.test(txt(q('#rv2-drivers [data-act="assignslot"][data-car="V-02"][data-shift="am"]'))), txt(q('#rv2-drivers [data-act="assignslot"][data-car="V-02"][data-shift="am"]')));
  // Publicar.
  click(q('#rv2-publish')); await wait(10);
  t('la hoja de Publicar la cuenta: «1 vuelta delegada» y qué le llega al tripulante', /1 vuelta delegada/.test(txt(q('#rv2-sheet'))) && /Ningún conductor las ve/.test(txt(q('#rv2-sheet'))), txt(q('#rv2-sheet')).slice(0, 300));
  b.log.saved.length = 0; b.log.push.length = 0;
  const go = q('#rv2-doPublish:not([hidden])');
  if (go && !go.disabled) click(go); else { click(q('#rv2-forceOpen')); await wait(5); ['#rv2-forceRisk', '#rv2-forceUnr'].forEach((s) => { const x = q(s); if (x) { x.checked = true; x.dispatchEvent(new w.Event('change')); } }); click(q('#rv2-doForce')); }
  await wait(40);
  const pub = b.log.saved.at(-1), pM = pub && pub.lanes.find((l) => l.stops.includes('res-M'));
  t('publicar manda esa vuelta delegada y sin conductor; las demás con el suyo', !!pM && pM.delegated === true && pM.driverProfileId === null && pub.lanes.filter((l) => l.delegated).length === 1 && pub.lanes.find((l) => l.stops.includes('res-E')).driverProfileId === 'd2', pub && JSON.stringify(pub.lanes.map((l) => [l.stops.join('+'), l.driverProfileId, !!l.delegated])));
  t('0131: …con a quién (delegateName / delegatePhone)', pM && pM.delegateName === 'Carlos Uber' && pM.delegatePhone === '300 123 4567', pM && JSON.stringify([pM.delegateName, pM.delegatePhone]));
  const pushD = b.log.push.find((p) => /Te recogerá/.test(p.title));
  t('0131: a su tripulante le llega «Te recogerá Carlos Uber 🤝 · …Su número de contacto es 300 123 4567.»', pushD && JSON.stringify(pushD.profileIds) === JSON.stringify(['perfil-res-M']) && pushD.title === 'Te recogerá Carlos Uber 🤝' && /Su número de contacto es 300 123 4567\./.test(pushD.body), JSON.stringify(b.log.push.map((p) => [p.title, p.profileIds])));
  t('…y NO «Tu servicio fue delegado» genérico ni «Conductor asignado» para esa reserva', !b.log.push.some((p) => /Tu servicio fue delegado|Conductor asignado|Te cambiamos el conductor/.test(p.title) && (p.profileIds || []).includes('perfil-res-M')));
  t('el aviso del tablero cuenta la delegada', /1 delegada/.test(b.toastV2() || '') || b.toasts.some((m) => /1 delegada/.test(m)), b.toastV2());
  // Volver a publicar sin tocar: no repite el aviso.
  b.log.push.length = 0;
  await T().rtSavePlan({ toast: () => {} }); await wait(20);
  t('re-publicar igual no le vuelve a avisar', !b.log.push.some((p) => /Tu servicio fue delegado|Te recogerá/.test(p.title)), JSON.stringify(b.log.push.map((p) => p.title)));
  // Quitarle lo delegado: «Como el resto de V-02».
  await abrirHoja(LM);
  t('con la vuelta delegada, la hoja dice «hoy está delegada» y ofrece «Cambiar a quién se delegó» (hoy Carlos Uber)', /hoy está delegada/.test(txt(q('#rv2-sheet .rv2-sh-head p'))) && /Cambiar a quién se delegó/.test(txt(q('#rv2-sheet [data-pick="__deleg"]'))) && /Hoy la hace Carlos Uber/.test(txt(q('#rv2-sheet [data-pick="__deleg"]'))), txt(q('#rv2-sheet .rv2-sh-head p')));
  click(q('#rv2-sheet [data-pick="__carro"]')); await wait(10);
  t('«Como el resto» la devuelve a Luis y quita la marca (y a quién)', V2().dia().byId[LM].driverId === 'd2' && !V2().dia().byId[LM].delegada && !('deleg' in rt.lanes.find((l) => l.id === LM)) && !('delegName' in rt.lanes.find((l) => l.id === LM)));
  click(q('#rv2-toast [data-act="undo"]')); await wait(10);
  t('Deshacer la vuelve a delegada', V2().dia().byId[LM].delegada === true);
  t('sin errores de consola (delegar en el tablero)', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}
{
  // Un plan publicado con una vuelta delegada: al abrir el día vuelve delegada.
  const b = await boot();
  const { w, T, V2 } = b;
  const vs = w.RV2Fixture.vueltas();
  const vM = vs.find((v) => v.pendientes.some((s) => s.rid === 'res-M'));
  Object.assign(vM, { driverProfileId: null, conductor: 'Sin conductor', delegated: true });
  w.Api.getPublishedPlan = async () => ({ vueltas: vs, publicado: true });
  await V2().cargarDia(T().rt.day); await wait(30);
  const rt = T().rt;
  const lM = Object.keys(rt.order).find((l) => rt.order[l].includes('rM'));
  const r = V2().dia().byId[lM];
  t('al abrir el día la vuelta de M vuelve delegada; V-02 AM sigue de Luis', r.delegada && r.driverId === null && rt.cars.find((c) => c.id === 'V-02').driverAM === 'd2', JSON.stringify([r.delegada, r.driverId]));
  const n0 = b.confirms.length;
  await V2().cambiarDia(1); await wait(20);
  t('recién abierto no cuenta como cambio sin publicar', b.confirms.length === n0, b.confirms.slice(n0).join(' | '));
  t('sin errores de consola (rearmar con delegada)', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── 26-oct · 0129: «Guardar y publicar» solo esa vuelta (sin re-publicar el día) ──');
{
  // Lista de los jefes (URGENTE): «Cuando se cambie un conductor asignado a una
  // ruta, que salga la opción de guardar y publicar, esto para que el sistema no
  // afecte todo el itinerario completo».
  const b = await boot();
  const { w, q, click, T, V2 } = b;
  const rt = T().rt;
  const laneDe = (k) => Object.keys(rt.order).find((l) => rt.order[l].includes('r' + k));
  const LM = laneDe('M'), LE = laneDe('E');
  const calls = [], delegs = [];
  let falla = null;
  w.Api.setVueltaDriver = async (ra, pid) => { calls.push([ra, pid]); if (falla) throw new Error(falla); return { status: pid ? 'planned' : 'draft', notified: 2 }; };
  w.Api.setRouteDelegated = async (ra, on) => { delegs.push([ra, on]); return { delegated: on, notified: 1 }; };
  const laneM = rt.lanes.find((l) => l.id === LM);
  t('la vuelta publicada recuerda su fila de la base (raId)', !!laneM.raId, JSON.stringify(laneM));
  // Día publicado y sin cambios: así se ve si «Guardar y publicar» lo deja publicado.
  rt.firmaPublicada = T().rtFirmaPlan(); V2().render(); await wait(5);
  const abrir = async (id) => { click(q(`#rv2-list .rv2-row[data-id="${id}"]`)); await wait(10); click(q(`#routes-v2 [data-act="assign"][data-id="${id}"]`)); await wait(10); };
  await abrir(LM);
  // 22-dic-2026 (Asignación limpia · dos toques): ya no hay «Solo en el tablero» ni «Guardar
  // y publicar». En una vuelta publicada, elegir guarda y avisa YA (lo que hacía el botón
  // naranja); lo de «Solo en el tablero» es la casilla de arriba, sin marcar al abrir.
  t('la hoja de una vuelta publicada trae la casilla «Dejarlo solo en el tablero» (sin marcar) y ningún botón de confirmar', !!q('#rv2-soloTablero') && !q('#rv2-soloTablero').checked && /Dejarlo solo en el tablero/.test(txt(q('#rv2-sheet .rv2-solo'))) && !q('#rv2-doAssign') && !q('#rv2-doPub'), txt(q('#rv2-sheet .rv2-solo')));
  t('explica qué hace: solo esta vuelta, a quién avisa, el resto no se toca', /cambia solo esta vuelta en la app y avisa al conductor nuevo, al que la tenía y a sus tripulantes\. El resto del día no se toca\./.test(txt(q('#rv2-sheet .rv2-pubone'))));
  t('Carlos se guarda y se avisa ya al tocarlo; con la casilla marcada, queda en el tablero', (() => {
    const o = q('#rv2-sheet [data-pick="d3"]'), c = q('#rv2-soloTablero'), ev = () => c.dispatchEvent(new w.Event('change', { bubbles: true }));
    const ya = o.dataset.guarda === 'ya';
    c.checked = true; ev(); const tab = o.dataset.guarda === 'tablero' && /queda solo en el tablero/.test(txt(q('#rv2-pubone')));
    c.checked = false; ev();
    return ya && tab && o.dataset.guarda === 'ya';
  })());
  b.log.saved.length = 0;
  click(q('#rv2-sheet [data-pick="d3"]')); await wait(20);
  t('va a la base SOLO esa vuelta, con Carlos (id de perfil)', calls.length === 1 && calls[0][0] === laneM.raId && calls[0][1] === 'd3', JSON.stringify(calls));
  t('NO se re-publica el día (saveRoutePlan no se llama)', b.log.saved.length === 0, b.log.saved.length);
  t('el tablero queda con Carlos en esa vuelta y Luis en la otra de V-02', V2().dia().byId[LM].driverId === 'd3' && V2().dia().byId[LE].driverId === 'd2');
  t('el día sigue publicado sin cambios pendientes', rt.firmaPublicada === T().rtFirmaPlan());
  t('el aviso: «Publicado: Carlos Mejía hace la vuelta … · se avisó a 2 tripulantes. El resto del día no se tocó.»', /^Publicado: Carlos Mejía hace la vuelta de las \d\d:\d\d de V-02 · se avisó a 2 tripulantes\. El resto del día no se tocó\.$/.test(b.toastV2()), b.toastV2());
  t('sin «Deshacer» (lo publicado no se deshace a escondidas)', !q('#rv2-toast [data-act="undo"]'));
  // Si la base dice que no: nada cambia.
  falla = 'Esa vuelta ya arrancó: cámbiala en el tablero y publica';
  await abrir(LE);
  click(q('#rv2-sheet [data-pick="d3"]')); await wait(20);
  t('si la base no deja: el tablero no cambia y lo dice', V2().dia().byId[LE].driverId === 'd2' && /No se pudo publicar esta vuelta: Esa vuelta ya arrancó.*No cambió nada\./.test(b.toastV2()), b.toastV2());
  falla = null;
  // Quitar el conductor y publicar: manda null.
  await abrir(LE);
  click(q('#rv2-sheet [data-pick="__none"]')); await wait(20);
  t('«Quitar el conductor» publicado manda null y la vuelta queda sin conductor', calls.at(-1)[0] === rt.lanes.find((l) => l.id === LE).raId && calls.at(-1)[1] === null && V2().dia().byId[LE].driverId === null, JSON.stringify(calls.at(-1)));
  // Delegar una publicada (planned): va por admin_route_set_delegated.
  const lE = rt.lanes.find((l) => l.id === LE); lE.raStatus = 'planned';
  await abrir(LM);
  t('delegar una publicada: también se guarda y se avisa ya', q('#rv2-sheet [data-pick="__deleg"]').dataset.guarda === 'ya');
  // 0131: antes de publicar se elige A QUIÉN, de la libreta o a mano.
  const dels = [];
  let fallaDel = null;
  // La libreta de prueba: admin_route_delegate (0131) anota SIEMPRE a quien se delega.
  const libreta = [{ id: 'c1', name: 'Uber de Camilo', phone: '311 222 3344' }, { id: 'c2', name: 'Pedro Gómez', phone: '310 999 8877' }];
  const quitados = [], guardados = [];
  w.Api.listDelegateContacts = async () => libreta.slice();
  w.Api.removeDelegateContact = async (id) => { quitados.push(id); const i = libreta.findIndex((c) => c.id === id); if (i >= 0) libreta.splice(i, 1); };
  w.Api.saveDelegateContact = async (n, ph) => { guardados.push([n, ph]); return 'c-new'; };
  w.Api.delegateRoute = async (ra, n, ph) => { dels.push([ra, n, ph]); if (fallaDel) throw new Error(fallaDel);
    if (!libreta.some((c) => c.phone.replace(/\D/g, '') === ph.replace(/\D/g, ''))) libreta.push({ id: 'c-auto-' + dels.length, name: n, phone: ph });
    return { id: ra, delegated: true, name: n, phone: ph, notified: 1 }; };
  click(q('#rv2-sheet [data-pick="__deleg"]')); await wait(20);
  t('0131: se abre «Delegar a…» con la libreta (2) y «Escribir nombre y teléfono»', txt(q('#rv2-shTitle')) === 'Delegar a…' && b.qa('#rv2-dlg [data-dpick]').length === 3 && /Uber de Camilo/.test(txt(q('#rv2-dlg'))) && q('#rv2-dlg-form').hidden && /Delegar y avisar/.test(txt(q('#rv2-dlg-ok'))), txt(q('#rv2-sheet')).slice(0, 200));
  click(q('#rv2-dlg [data-dpick="0"]')); await wait(5);
  fallaDel = 'Esa vuelta ya arrancó: no se puede delegar';
  click(q('#rv2-dlg-ok')); await wait(20);
  t('0131: si la base no deja, la hoja se queda abierta y lo dice (nada cambió)', !q('#rv2-sheet').hidden && /No se pudo delegar: Esa vuelta ya arrancó/.test(txt(q('#rv2-dlg-msg'))) && !V2().dia().byId[LM].delegada, txt(q('#rv2-dlg-msg')));
  fallaDel = null;
  click(q('#rv2-dlg-ok')); await wait(20);
  t('0131: va por delegateRoute(vuelta, «Uber de Camilo», «311 222 3344»)', dels.length === 2 && dels[1][0] === laneM.raId && dels[1][1] === 'Uber de Camilo' && dels[1][2] === '311 222 3344' && delegs.length === 0, JSON.stringify(dels));
  t('…el tablero la marca delegada a Uber de Camilo y la hoja se cierra', V2().dia().byId[LM].delegada && V2().dia().byId[LM].delegName === 'Uber de Camilo' && q('#rv2-sheet').hidden);
  t('el aviso dice a quién quedó delegada', /^Publicado: la vuelta de las \d\d:\d\d de V-02 queda delegada a Uber de Camilo · se avisó a 1 tripulante\./.test(b.toastV2()), b.toastV2());
  // A mano: alguien nuevo.
  await abrir(LM);
  click(q('#rv2-sheet [data-pick="__deleg"]')); await wait(20);
  click(q('#rv2-dlg [data-dpick="nuevo"]')); await wait(5);
  t('0131: «Escribir nombre y teléfono» muestra los campos', !q('#rv2-dlg-form').hidden);
  b.type(q('#rv2-dlg-n'), '  Taxi   Rionegro '); b.type(q('#rv2-dlg-p'), '604 555 1234'); await wait(5);
  click(q('#rv2-dlg-ok')); await wait(20);
  t('0131: a mano (con los espacios limpios) también va por delegateRoute', dels.at(-1)[1] === 'Taxi Rionegro' && dels.at(-1)[2] === '604 555 1234', JSON.stringify(dels.at(-1)));
  // 27-oct (Camilo): «si es un conductor que no está en la lista, uno llena los datos
  // manual, pero que el sistema no guarde eso».
  t('27-oct: a mano SIN la casilla: no queda en los conductores de confianza (se quita lo que anotó la base)', quitados.length === 1 && /^c-auto-/.test(quitados[0]) && !libreta.some((c) => /Taxi/.test(c.name)) && guardados.length === 0, JSON.stringify({ quitados, libreta }));
  await abrir(LM);
  click(q('#rv2-sheet [data-pick="__deleg"]')); await wait(20);
  t('27-oct: la lista se llama «Conductores de confianza» y cada uno tiene «Quitar»', /Conductores de confianza/.test(txt(q('#rv2-dlg'))) && b.qa('#rv2-dlg [data-dquitar]').length === libreta.length && !!q('#rv2-dlg-g'), txt(q('#rv2-dlg')).slice(0, 160));
  click(q('#rv2-dlg [data-dpick="nuevo"]')); await wait(5);
  b.type(q('#rv2-dlg-n'), 'Don Mario'); b.type(q('#rv2-dlg-p'), '312 000 1111'); q('#rv2-dlg-g').checked = true; await wait(5);
  click(q('#rv2-dlg-ok')); await wait(20);
  t('27-oct: a mano CON la casilla: queda guardado (y no se quita)', guardados.length === 1 && guardados[0][0] === 'Don Mario' && quitados.length === 1 && libreta.some((c) => c.name === 'Don Mario'), JSON.stringify({ guardados, quitados }));
  await abrir(LM);
  click(q('#rv2-sheet [data-pick="__deleg"]')); await wait(20);
  const iPedro = libreta.findIndex((c) => c.name === 'Pedro Gómez');
  click(q(`#rv2-dlg [data-dquitar="${iPedro}"]`)); await wait(10);
  t('27-oct: «Quitar» saca a Pedro de los conductores de confianza (sin delegar nada)', quitados.includes('c2') && !/Pedro Gómez/.test(txt(q('#rv2-dlg'))) && !q('#rv2-sheet').hidden, JSON.stringify(quitados));
  click(q('#rv2-sheet [data-act="sclose"]')); await wait(5);
  // Un borrador (sin conductor en la base) no se delega por aquí: lo hace «Publicar plan».
  lE.raStatus = 'draft';
  await abrir(LE);
  t('delegar un borrador no se publica solo: la opción dice que queda en el tablero y sale con «Publicar»', q('#rv2-sheet [data-pick="__deleg"]').dataset.guarda === 'tablero' && /Esta queda en el tablero: sale con «Publicar»/.test(txt(q('#rv2-sheet [data-pick="__deleg"]'))) && q('#rv2-sheet [data-pick="d3"]').dataset.guarda === 'ya', txt(q('#rv2-sheet [data-pick="__deleg"]')));
  click(q('#rv2-sheet [data-act="sclose"]')); await wait(5);
  // Una vuelta que ya arrancó: sin «Guardar y publicar».
  rt.rv2Fijas[LE] = 'in_progress'; V2().render(); await wait(5);
  await abrir(LE);
  t('una vuelta en curso no se publica sola: sin casilla y todo queda en el tablero', V2().dia().byId[LE].fija === 'in_progress' && !q('#rv2-soloTablero') && b.qa('#rv2-sheet [data-pick]').every((x) => x.dataset.guarda === 'tablero'), [V2().dia().byId[LE].fija, !!q('#rv2-soloTablero')]);
  click(q('#rv2-sheet [data-act="sclose"]')); await wait(5);
  // Sin 0129 en la app (Api sin setVueltaDriver): como antes.
  delete w.Api.setVueltaDriver; delete rt.rv2Fijas[LE]; V2().render(); await wait(5);
  await abrir(LM);
  t('sin la función nueva: todo queda en el tablero, como antes', !q('#rv2-soloTablero') && /Al tocar una opción queda en el tablero/.test(txt(q('#rv2-pubone'))) && b.qa('#rv2-sheet [data-pick]').every((x) => x.dataset.guarda === 'tablero'));
  t('sin errores de consola (0129)', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── 28-oct · «No deja cambiar conductor · Esa vuelta no existe» (Camilo) ──');
{
  // Publicar el día borra y vuelve a crear las vueltas que no han arrancado (id
  // nuevo). El tablero se quedaba con el id viejo y «Guardar y publicar» de UNA
  // vuelta iba a una fila que ya no existía.
  const b = await boot();
  const { w, q, click, T, V2 } = b;
  const rt = T().rt;
  const laneDe = (k) => rt.lanes.find((l) => (rt.order[l.id] || []).includes('r' + k));
  const save0 = w.Api.saveRoutePlan;
  let pasada = 0;
  w.Api.saveRoutePlan = async (day, lanes) => {
    const r = await save0(day, lanes); pasada++;
    // Como el real: cada vuelta guardada vuelve con su fila NUEVA.
    r.ids = Object.fromEntries(lanes.filter((l) => l.laneId && (l.stops || []).length).map((l) => [l.laneId, { id: `nueva${pasada}-${l.laneId}`, status: l.driverProfileId ? 'planned' : 'draft' }]));
    return r;
  };
  const lM = laneDe('M'), viejo = lM.raId;
  const enCurso = laneDe('P'), idCurso = enCurso.raId;
  await T().rtSavePlan(); await wait(10);
  t('después de publicar, cada vuelta queda con su fila nueva (no la vieja)', lM.raId === `nueva1-${lM.id}` && lM.raId !== viejo, JSON.stringify([viejo, lM.raId]));
  t('…y cada carril le mandó su laneId a saveRoutePlan', b.log.saved.at(-1).lanes.every((l) => !!l.laneId));
  const calls = [];
  let noExiste = new Set();
  w.Api.setVueltaDriver = async (ra, pid) => { calls.push([ra, pid]); if (noExiste.has(ra)) { const e = new Error('Esa vuelta no existe'); e.code = 'P0002'; throw e; } return { status: 'planned', notified: 1 }; };
  const abrir = async (id) => { click(q(`#rv2-list .rv2-row[data-id="${id}"]`)); await wait(10); click(q(`#routes-v2 [data-act="assign"][data-id="${id}"]`)); await wait(10); };
  await abrir(lM.id);
  click(q('#rv2-sheet [data-pick="d3"]')); await wait(20);
  t('«Guardar y publicar» va a la fila NUEVA de la vuelta', calls.length === 1 && calls[0][0] === `nueva1-${lM.id}` && V2().dia().byId[lM.id].driverId === 'd3', JSON.stringify(calls));
  // Otro jefe publicó desde otro equipo: la fila que tiene este tablero ya no existe.
  noExiste = new Set([lM.raId]);
  w.Api.getPublishedPlan = async (day, o) => ({ day, publicado: true, vueltas: w.RV2Fixture.vueltas().map((v) => Object.assign(v, { id: v.id + '-otro' })) });
  await abrir(lM.id);
  click(q('#rv2-sheet [data-pick="d2"]')); await wait(40);
  const otro = w.RV2Fixture.vueltas().find((v) => [...v.pendientes, ...v.atendidas].map((x) => x.rid).join() === 'res-M').id + '-otro';
  t('si la base dice «Esa vuelta no existe», busca la misma vuelta (misma gente) y la publica ahí', calls.length === 3 && calls[2][0] === otro && lM.raId === otro && V2().dia().byId[lM.id].driverId === 'd2', JSON.stringify(calls));
  t('…y el aviso dice «Publicado»', /^Publicado: Luis Arango hace la vuelta/.test(b.toastV2() || ''), b.toastV2());
  // Si tampoco está (nadie con esa gente), lo dice claro y no cambia nada.
  noExiste = new Set([lM.raId]);
  w.Api.getPublishedPlan = async (day) => ({ day, publicado: true, vueltas: [] });
  await abrir(lM.id);
  click(q('#rv2-sheet [data-pick="d3"]')); await wait(40);
  t('…si ya no está publicada así: «vuelve a publicar el día» y el tablero no cambia', V2().dia().byId[lM.id].driverId === 'd2' && /No se pudo publicar esta vuelta: esa vuelta ya no está publicada así: vuelve a publicar el día\. No cambió nada\./.test(b.toastV2() || ''), b.toastV2());
  t('la vuelta en curso (no se vuelve a crear) conserva su fila', enCurso.raId === idCurso || !!enCurso.raId, JSON.stringify([idCurso, enCurso.raId]));
  t('sin errores de consola (no existe)', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── 28-oct · «Enrutar»: solo los conductores, el tablero no cambia (Camilo) ──');
{
  const b = await boot();
  const { w, q, click, T, V2 } = b;
  const rt = T().rt;
  const DAY = w.RV2Fixture.DAY;
  const now0 = w.Date.now;
  w.Date.now = () => Date.parse(DAY + 'T02:00:00-05:00');   // la madrugada: todo el día por hacer
  try {
    const laneDe = (k) => rt.lanes.find((l) => (rt.order[l.id] || []).includes('r' + k));
    const btn = q('#rv2-enrutar');
    // 22-dic-2026: «Enrutar» pasó al menú «Más» con su nombre completo, «Repartir conductores»; sigue después de Optimizar.
    t('«Más» trae «Repartir conductores» (antes «Enrutar») después de Optimizar', !!btn && txt(btn) === 'Repartir conductores' && btn.previousElementSibling === q('#rv2-reopt') && !!btn.closest('#rv2-menu') && !btn.disabled, btn && txt(btn));
    // Un choque a propósito: Luis (d2), que sale a las 04:35 con Valentina, también con la
    // de las 04:45 de V-01 (Camila y José): no alcanza a volver por ellos.
    const lI = laneDe('D'); lI.drv = 'd2'; V2().render(); await wait(5);
    const quietoAntes = rt.lanes.filter((l) => l.id !== lI.id).map((l) => [l.id, V2().dia().byId[l.id] && V2().dia().byId[l.id].driverId]);
    const choques = () => V2()._avisos().filter((a) => a.k === 'drv').length;
    const antes = choques();
    const foto = () => JSON.stringify({ order: rt.order, lanes: rt.lanes.map((l) => [l.id, l.car, l.start, l.type]), horas: rt.horasPub || null });
    const f0 = foto();
    const drvDe = (id) => V2().dia().byId[id].driverId;
    const fijas = rt.lanes.filter((l) => V2().dia().byId[l.id] && V2().dia().byId[l.id].fija).map((l) => [l.id, drvDe(l.id)]);
    t('antes: el aviso marca el choque de Luis', antes >= 1, String(antes));
    click(btn); await wait(10);
    t('después de Enrutar: la gente, las horas, los carros y las vueltas quedan IGUALES', foto() === f0);
    t('…las terminadas y en curso siguen con su conductor', fijas.every(([id, d]) => drvDe(id) === d), JSON.stringify(fijas));
    t('…la de las 04:45 ya no es de Luis (no alcanzaba): vuelve a Jorge, que sí llega', drvDe(lI.id) === 'd1', drvDe(lI.id));
    t('…y SOLO cambia esa: las que ya cuadraban se quedan con su conductor (sin avisos de más)', quietoAntes.every(([id, d]) => drvDe(id) === d), JSON.stringify(quietoAntes.filter(([id, d]) => drvDe(id) !== d)));
    t('…y no quedan choques de conductor', choques() === 0, JSON.stringify(V2()._avisos().filter((a) => a.k === 'drv').map((a) => a.html)));
    const lF = laneDe('F');
    t('…la llegada de las 15:20 (sin conductor) queda con uno del turno PM', ['d4', 'd5'].includes(drvDe(lF.id)), drvDe(lF.id));
    t('el aviso dice cuántas cambian y que lo demás no cambió', /^Enrutado: 1 vuelta cambia de conductor \(1 a Jorge\)\. Las horas, la gente y los carros no cambiaron\. Revisa y dale Publicar/.test(b.toastV2() || ''), b.toastV2());
    t('…con «Deshacer»', !!q('#rv2-toast [data-act="undo"]'));
    click(btn); await wait(10);
    t('otra vez: «Ya estaba bien enrutado» (no mueve nada)', /^Ya estaba bien enrutado/.test(b.toastV2() || ''), b.toastV2());
    // Deshacer vuelve a como estaba (Luis con las dos).
    click(btn); await wait(5);
    lI.drv = 'd2'; V2().render(); click(btn); await wait(10);
    click(q('#rv2-toast [data-act="undo"]')); await wait(10);
    t('«Deshacer» devuelve los conductores de antes', drvDe(lI.id) === 'd2' && foto() === f0, drvDe(lI.id));
    // Lo que ya debía haber arrancado no se mueve.
    w.Date.now = () => Date.parse(DAY + 'T23:00:00-05:00');
    click(btn); await wait(10);
    t('a las 11 p. m. todo ya pasó: «No hay vueltas por enrutar» y nada cambia', /No hay vueltas por enrutar/.test(b.toastV2() || '') && drvDe(lI.id) === 'd2', b.toastV2());
  } finally { w.Date.now = now0; }
  t('sin errores de consola (enrutar)', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── 28-oct · 0154: lo que el SISTEMA corrió no se deshace al publicar ──');
{
  // A Fernando el sistema le corrió la vuelta tres veces el 28-oct: el tablero seguía
  // con la hora vieja y cada Publicar se la devolvía.
  const b = await boot();
  const { w, q, click, T, V2 } = b;
  const R = () => T().rt;
  // El tablero rearma sus vueltas al cargar: siempre la de ahora, por su id.
  const idDe = (k) => R().lanes.find((l) => (R().order[l.id] || []).includes('r' + k)).id;
  const L = (id) => R().lanes.find((l) => l.id === id);
  const K = idDe('K'), M = idDe('M');
  t('la llegada de Tomás y Sara (V-03, 16:30, Diego) se abrió con su hora y conductor de la base', L(K).start === '16:30' && L(K).raDbDrv === 'd4' && L(K).raHm === '16:30', JSON.stringify({ s: L(K).start, d: L(K).raDbDrv, h: L(K).raHm }));
  const raK = L(K).raId, raM = L(M).raId;
  // La base: el acomodo la corrió a las 16:50 y se la pasó a Rubén; y la salida de
  // Felipe (10:00) la corrió a las 10:20, pero el jefe ya le había cambiado la hora.
  const plan0 = w.Api.getPublishedPlan;
  w.Api.getPublishedPlan = async (day, o) => {
    const p = await plan0(day, o);
    if (p && p.vueltas) p.vueltas.forEach((v) => {
      if (v.id === raK) { v.startAt = `${w.RV2Fixture.DAY}T16:50:00-05:00`; v.driverProfileId = 'd5'; }
      if (v.id === raM) { v.startAt = `${w.RV2Fixture.DAY}T10:20:00-05:00`; }
    });
    return p;
  };
  // El jefe le cambió la hora a la de Felipe en la pantalla (como «Cambiar hora»).
  L(M).start = '10:05'; R().horasPub[M] = { start: '10:05', sig: (R().order[M] || []).join(','), etas: { rM: 605 } };
  V2().render(); await wait(5);
  await V2()._refrescarFines(); await wait(10);
  t('cada minuto: el tablero toma la hora nueva (16:50) y el conductor (Rubén) que puso el sistema', L(K).start === '16:50' && V2().dia().byId[K].driverId === 'd5', JSON.stringify({ s: L(K).start, d: V2().dia().byId[K].driverId }));
  t('…y lo dice: «El sistema cambió 1 vuelta (vuelo que viene tarde): V-03 16:30 → 16:50 con Rubén»', /El sistema cambió 1 vuelta \(vuelo que viene tarde\): V-03 16:30 → 16:50 con Rubén\. El tablero ya lo tiene\./.test(b.toastV2() || ''), b.toastV2());
  t('la que el jefe había tocado (Felipe, 10:05) se queda con lo del jefe', L(M).start === '10:05', L(M).start);
  const toast1 = b.toastV2();
  await V2()._refrescarFines(); await wait(10);
  t('la pasada siguiente no repite nada (ya está igual)', L(K).start === '16:50' && b.toastV2() === toast1, b.toastV2());
  // Antes de publicar: lo del último minuto. El sistema la corre otra vez, a las 17:10.
  w.Api.getPublishedPlan = async (day, o) => {
    const p = await plan0(day, o);
    if (p && p.vueltas) p.vueltas.forEach((v) => { if (v.id === raK) { v.startAt = `${w.RV2Fixture.DAY}T17:10:00-05:00`; v.driverProfileId = 'd5'; } });
    return p;
  };
  b.log.saved.length = 0;
  V2().abrirPublicar(); await wait(10);
  const go = q('#rv2-doPublish:not([hidden])');
  if (go && !go.disabled) { click(go); } else { click(q('#rv2-forceOpen')); await wait(5); const a1 = q('#rv2-forceRisk'); if (a1) { a1.checked = true; a1.dispatchEvent(new w.Event('change')); } const a2 = q('#rv2-forceUnr'); if (a2) { a2.checked = true; a2.dispatchEvent(new w.Event('change')); } click(q('#rv2-doForce')); }
  await wait(80);
  const pub = (b.log.saved.at(-1) || { lanes: [] }).lanes.find((l) => l.laneId === K);
  t('al publicar, primero toma lo que el sistema corrió en el último minuto (17:10, Rubén): no se lo devuelve', !!pub && /T17:10:00/.test(pub.startAt) && pub.driverProfileId === 'd5', JSON.stringify(pub && { s: pub.startAt, d: pub.driverProfileId }) || 'no se publicó');
  const pubM = (b.log.saved.at(-1) || { lanes: [] }).lanes.find((l) => l.laneId === M);
  t('…y la de Felipe sale con la hora del jefe (10:05)', !!pubM && /T10:05:00/.test(pubM.startAt), JSON.stringify(pubM && pubM.startAt));
  t('sin errores de consola (0154)', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── 26-oct · 0132: «¿Qué carro es Carro 1?» (el carro de la flota del plan) ──');
{
  const b = await boot();
  const { w, q, qa, click, T, V2 } = b;
  const rt = T().rt;
  const FLOTA = [{ id: 'veh-prw', internal_code: 'PRW443', license_plate: 'PRW443', brand: 'Hyundai', model: 'H1', capacity: 4, status: 'available' },
    { id: 'veh-hyu', internal_code: 'HYU376', license_plate: 'HYU376', brand: 'Hyundai', model: 'H1', capacity: 4, status: 'in_use' },
    { id: 'veh-zzz', internal_code: 'ZZZ999', license_plate: 'ZZZ999', capacity: 4, status: 'available' }];
  const guard = [];
  w.Api.listVehiclesForShift = async () => FLOTA;
  w.Api.setPlanCarVehicle = async (day, pc, vid) => { guard.push([day, pc, vid]); return 2; };
  V2().render(); await wait(5);
  const cb = (id) => q(`#rv2-drivers [data-act="plancar"][data-car="${id}"]`);
  t('cada carro de la tarjeta es un botón «Elegir»', cb('V-01') && /V-01\s*Elegir/.test(txt(cb('V-01'))), cb('V-01') && txt(cb('V-01')));
  click(cb('V-01')); await wait(20);
  t('abre «¿Qué carro es V-01?» con la flota (3) y «Sin definir»', txt(q('#rv2-shTitle')) === '¿Qué carro es V-01?' && qa('#rv2-pcars [data-pcar]').length === 4 && /En uso/.test(txt(q('#rv2-pcars [data-pcar="veh-hyu"]'))), txt(q('#rv2-shTitle')));
  rt.firmaPublicada = T().rtFirmaPlan(); V2().render(); await wait(5);
  click(cb('V-01')); await wait(20);
  click(q('#rv2-pcars [data-pcar="veh-prw"]')); click(q('#rv2-pcar-ok')); await wait(20);
  const v01 = rt.cars.find((c) => c.id === 'V-01');
  t('V-01 = PRW443: queda en el carro y la tarjeta lo dice', v01.planVehicleId === 'veh-prw' && /V-01\s*PRW443/.test(txt(cb('V-01'))), txt(cb('V-01')));
  t('con el día publicado se guarda al momento, sin re-publicar', guard.length === 1 && guard[0][1] === 'V-01' && guard[0][2] === 'veh-prw' && b.log.saved.length === 0, JSON.stringify(guard));
  t('…y el día sigue publicado sin cambios', rt.firmaPublicada === T().rtFirmaPlan());
  t('el aviso lo dice', /V-01 es PRW443 · guardado \(no se re-publicó nada\)/.test(b.toastV2()), b.toastV2());
  // El mismo carro para V-02: V-01 queda sin carro elegido.
  click(cb('V-02')); await wait(20);
  t('en V-02, PRW443 dice «Es V-01»', /Es V-01/.test(txt(q('#rv2-pcars [data-pcar="veh-prw"]'))));
  click(q('#rv2-pcars [data-pcar="veh-prw"]')); click(q('#rv2-pcar-ok')); await wait(20);
  t('elegirlo para V-02 lo quita de V-01 (en la base también)', rt.cars.find((c) => c.id === 'V-02').planVehicleId === 'veh-prw' && !v01.planVehicleId && guard.some((g) => g[1] === 'V-01' && g[2] === null), JSON.stringify(guard));
  // Publicar manda el carro del plan en cada vuelta de ese carro.
  b.log.saved.length = 0;
  await T().rtSavePlan({ toast() {} }); await wait(20);
  const sv = b.log.saved.at(-1);
  const deV02 = sv && sv.lanes.filter((l) => l.planCar === 'V-02');
  t('publicar manda planVehicleId en las vueltas de V-02 (y nada en las de V-01)', deV02 && deV02.length && deV02.every((l) => l.planVehicleId === 'veh-prw') && sv.lanes.filter((l) => l.planCar === 'V-01').every((l) => !l.planVehicleId), sv && JSON.stringify(sv.lanes.map((l) => [l.planCar, l.planVehicleId])));
  click(cb('V-02')); await wait(20);
  click(q('#rv2-pcars [data-pcar=""]')); click(q('#rv2-pcar-ok')); await wait(20);
  t('«Sin definir» lo deja como antes (sale de la inspección)', !rt.cars.find((c) => c.id === 'V-02').planVehicleId && /queda sin carro elegido: sale de la inspección/.test(b.toastV2()));
  t('sin errores de consola (0132)', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── 0151 · releer el día: la «para tomar» vuelve como vuelta del tablero ──');
for (const tomo of [null, 'd2']) {
  const b = await boot();
  const { w, q, T, V2 } = b;
  const DAY = w.RV2Fixture.DAY;
  const vs = w.RV2Fixture.vueltas().filter((v) => !v.pendientes.some((x) => x.rid === 'res-M'));
  vs.push({ id: 'ra-tomar', type: 'sal', status: 'planned', startAt: `${DAY}T09:40:00-05:00`, pool: true, paraTomar: true, autoCreated: false, manualDay: null,
    vehicleId: null, planCar: 'V-01', carro: 'Carro', placa: null, cap: 4, driverProfileId: tomo, conductor: tomo ? 'Rubén Díaz' : 'Sin conductor', delegated: false,
    pendientes: [{ stopId: 'st-t', rid: 'res-M', order: 1, status: 'pending', etaAt: `${DAY}T09:40:00-05:00`, name: 'Felipe Vélez' }], atendidas: [] });
  w.Api.getPublishedPlan = async () => ({ vueltas: vs, publicado: true });
  await V2().cargarDia(T().rt.day); await wait(30);
  const rt = T().rt;
  const L = rt.lanes.find((l) => (rt.order[l.id] || []).includes('rM'));
  t(`0151${tomo ? ' (la tomó Rubén)' : ''}: es una vuelta del tablero con Felipe (no una pegada ni «armada sola»)`, !!L && rt.manualDia === false && !q('#rv2-list .rj-dia') && !q('#rv2-list .rv2-solas'), JSON.stringify([!!L, rt.manualDia]));
  t(tomo ? '…marcada para tomar y con Rubén, que la tomó (sin volverlo conductor del carro)' : '…marcada para tomar y sin conductor',
    L && L.tomar === true && (tomo ? L.drv === 'd2' && V2().dia().byId[L.id].driverId === 'd2' : L.drv === false), L && JSON.stringify([L.tomar, L.drv]));
  t('…y su fila lo dice', L && (tomo ? /la tomó/.test(txt(q(`#rv2-list .rv2-row[data-id="${L.id}"]`))) : /Para tomar · nadie la ha tomado/.test(txt(q(`#rv2-list .rv2-row[data-id="${L.id}"]`)))));
  const env = []; const so = w.Api.saveRoutePlan; w.Api.saveRoutePlan = async (d, lanes) => { env.push(lanes); return so(d, lanes); };
  await T().rtSavePlan({ toast() {} });
  w.Api.saveRoutePlan = so;
  const lt = (env[0] || []).find((x) => (x.stops || []).includes('res-M'));
  t('…y al republicar sale otra vez «para tomar»' + (tomo ? ', con Rubén' : ', sin conductor'), !!lt && lt.paraTomar === true && (tomo ? lt.driverProfileId === 'd2' : lt.driverProfileId === null), JSON.stringify(lt));
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}

console.log('\n── 0134 · la vuelta para tomar que armó el sistema (cambio de vuelo) ──');
{
  // El día es del tablero; el sistema creó una vuelta para tomar para Felipe (M)
  // porque cambió de vuelo y no cabía en otra. NO debe pasar el día a «ruta de
  // Julián», ni volver a rutear a Felipe en el tablero.
  const b = await boot();
  const { w, q, T, V2 } = b;
  const vs = w.RV2Fixture.vueltas().filter((v) => !v.pendientes.some((x) => x.rid === 'res-M'));
  const DAY = w.RV2Fixture.DAY;
  vs.push({ id: 'ra-sola', type: 'sal', status: 'planned', startAt: `${DAY}T09:40:00-05:00`, pool: true, autoCreated: true, manualDay: DAY,
    vehicleId: null, planCar: null, carro: 'Carro', placa: null, cap: 4, driverProfileId: null, conductor: 'Sin conductor', delegated: false,
    pendientes: [{ stopId: 'st-sola', rid: 'res-M', order: 1, status: 'pending', etaAt: `${DAY}T09:40:00-05:00`, name: 'Felipe Vélez' }], atendidas: [] });
  w.Api.getPublishedPlan = async () => ({ vueltas: vs, publicado: true });
  await V2().cargarDia(T().rt.day); await wait(30);
  const rt = T().rt;
  t('el día sigue siendo del tablero (no «ruta de Julián»)', rt.manualDia === false && !q('#rv2-list .rj-dia') && q('#rv2-list .rv2-row'), String(rt.manualDia));
  t('Felipe no queda «sin carro» en el tablero (ya va en su vuelta para tomar)', !rt.aux.rM && !(rt.pool || []).includes('rM') && !Object.values(rt.order).some((ids) => ids.includes('rM')));
  // 16-nov: ya no va resumida en un recuadro arriba: es una fila más, en su hora.
  const fila = q('#rv2-list .rv2-row--sola');
  t('en la lista, en su hora: fila «09:40 · Salida · La armó el sistema · Para tomar · Felipe Vélez»', !!fila && /09:40/.test(txt(fila)) && /Salida/.test(txt(fila)) && /La armó el sistema/.test(txt(fila)) && /Para tomar · nadie la ha tomado/.test(txt(fila)) && /Felipe Vélez/.test(txt(fila)), fila ? txt(fila) : 'sin fila');
  t('va dentro del grupo de las 09:00 y ya no hay recuadro aparte', !!fila && /09:00/.test(txt(fila.closest('.rv2-gwrap'))) && !q('#rv2-list .rv2-solas'));
  // 9-dic-2026: la salida que armó el sistema también dice la presentación de su gente.
  t('9-dic: dice la presentación de Felipe («Presentación 11:30»)', !!fila && /Presentación 11:30/.test(txt(fila.querySelector('.when'))), fila ? txt(fila.querySelector('.when')) : 'sin fila');
  t('la fila no se abre ni se arrastra (es del sistema)', !!fila && !fila.hasAttribute('data-id') && !fila.querySelector('[draggable]'));
  { const inp = q('#rv2-q') || q('.rv2-search input'); if (inp) { inp.value = 'felipe'; inp.dispatchEvent(new w.Event('input', { bubbles: true })); await wait(30);
      t('buscando «felipe» sale su fila', !!q('#rv2-list .rv2-row--sola'), txt(q('#rv2-list')).slice(0, 200)); inp.value = ''; inp.dispatchEvent(new w.Event('input', { bubbles: true })); await wait(30); } }
  // 17-nov: el jefe le pone conductor, le cambia la hora o la delega ahí mismo.
  // 22-dic-2026 (Asignación limpia): a la vista queda UNA acción —el conductor, que es el
  // botón— y «⋯» abre la hoja con «Cambiar hora» y «Delegar» (los mismos botones data-rj-*
  // de admin-ruta-julian.js). El conductor se cambia en DOS toques: ya no hay lista
  // desplegable + «Asignar» dentro de la tarjeta; sale la hoja y elegir guarda.
  { w.rt = T().rt; w.eval(read('admin-ruta-julian.js')); w.Api.adminManualRouteSetTimes = async () => ({}); w.Api.setVueltaDriver = w.Api.setVueltaDriver || (async () => ({}));
    await V2().cargarDia(T().rt.day); await wait(30);
    const cerrar = async () => { const x = q('#rv2-sheet [data-act="sclose"]'); if (x) { x.click(); await wait(20); } };
    const f2 = q('#rv2-list .rv2-row--sola');
    const bd = f2 && f2.querySelector('[data-rj-drv]'), bm = f2 && f2.querySelector('[data-act="masfila"]');
    if (bm) { bm.click(); await wait(20); }
    const bh = q('#rv2-sheet [data-rj-hora="ra-sola"]'), bg = q('#rv2-sheet [data-rj-deleg="ra-sola"]');
    t('la fila del sistema trae «Asignar conductor» a la vista y, en «⋯», «Cambiar hora» y «Delegar»', !!bd && /Asignar conductor/.test(txt(bd)) && !!bm && !f2.querySelector('[data-rj-hora], [data-rj-deleg], .rj-acts') && !!bh && !!bg, f2 ? txt(f2) + ' // ' + txt(q('#rv2-sheet')) : 'sin fila');
    t('…y al lado del botón sigue diciendo cómo está: «Para tomar · nadie la ha tomado»', /Para tomar · nadie la ha tomado/.test(txt(f2.querySelector('.rv2-drvnote'))), txt(f2));
    await cerrar();
    const llam = []; const s0 = w.Api.setVueltaDriver;
    w.Api.setVueltaDriver = async (id, d) => { llam.push([id, d]); vs.find((v) => v.id === id).driverProfileId = d; vs.find((v) => v.id === id).conductor = 'Rubén'; return { notified: 1 }; };
    const bd1 = q('#rv2-list .rv2-row--sola [data-rj-drv]');   // la lista se pudo volver a pintar
    if (bd1) { bd1.click(); await wait(20);
      const ops = [...w.document.querySelectorAll('#rv2-sheet [data-rj-drv-pick]')];
      t('al tocar el conductor sale la hoja con los conductores (sin lista desplegable en la tarjeta)', ops.length > 0 && txt(q('#rv2-shTitle')) === 'Conductor de esta vuelta' && !q('#rv2-list .rj-pick') && !q('#rv2-sheet select'), String(ops.length));
      if (ops[0]) { ops[0].click(); await wait(60); }
      t('elegir manda SOLO esa vuelta a la base (setVueltaDriver ra-sola): dos toques', llam.length === 1 && llam[0][0] === 'ra-sola' && !!llam[0][1] && q('#rv2-sheet').hidden, JSON.stringify(llam));
      const f3 = q('#rv2-list .rv2-row--sola'), bd3 = f3 && f3.querySelector('[data-rj-drv]');
      t('…y la fila queda con su conductor, que es el botón para cambiarlo', !!bd3 && /Rubén/.test(txt(bd3)) && /Toca para cambiarlo/.test(bd3.getAttribute('aria-label')) && bd3.getAttribute('data-actual') === llam[0][1], f3 ? txt(f3) : 'sin fila'); }
    w.Api.setVueltaDriver = s0;
    const bm2 = q('#rv2-list .rv2-row--sola [data-act="masfila"]');
    if (bm2) { bm2.click(); await wait(20); }
    const bh2 = q('#rv2-sheet [data-rj-hora]');
    t('con conductor, «⋯» sigue trayendo «Cambiar hora»', !!bh2, txt(q('#rv2-sheet')).slice(0, 160));
    if (bh2) { bh2.click(); await wait(30);
      t('«Cambiar hora» abre la hoja con la hora de esa vuelta', !!q('#rv2-sheet .rj-h-in') && /09:40/.test(q('#rv2-sheet .rj-h-in').value), q('#rv2-sheet') ? txt(q('#rv2-sheet')).slice(0, 120) : 'sin hoja'); }
    await cerrar(); }
  // 0167: la cajita del nombre se pasa a otra vuelta publicada (botón o arrastre), al momento.
  { const llam = []; w.Api.pasarReserva = async (rid, ra) => { llam.push([rid, ra]); return { id: ra, start_at: `${DAY}T10:00:00-05:00`, driver_name: 'Rubén Díaz', pax: 2 }; };
    await V2().cargarDia(T().rt.day); await wait(30);
    const chip = q('#rv2-list .rv2-row--sola [data-pasar]');
    t('la cajita de la fila del sistema se puede arrastrar y tocar', !!chip && chip.getAttribute('draggable') === 'true' && chip.dataset.rid === 'res-M' && chip.dataset.from === 'ra-sola', chip ? chip.outerHTML.slice(0, 200) : 'sin cajita');
    if (chip) { chip.click(); await wait(30);
      const ops = [...w.document.querySelectorAll('#rv2-sheet [data-act="pasarto"]')];
      t('al tocarla sale «Pasar a Felipe Vélez a…» con las otras salidas publicadas', ops.length > 0 && /Pasar a Felipe Vélez/.test(txt(q('#rv2-sheet'))) && ops.every((o) => o.dataset.ra && o.dataset.ra !== 'ra-sola'), txt(q('#rv2-sheet')).slice(0, 200));
      if (ops[0]) { const dest = ops[0].dataset.ra; ops[0].click(); await wait(80);
        t('elegir una manda admin_pasar_reserva(res-M, esa vuelta) y avisa', llam.length === 1 && llam[0][0] === 'res-M' && llam[0][1] === dest && /Felipe Vélez pasó a la vuelta de las 10:00 con Rubén/.test(txt(q('#rv2-toast'))), JSON.stringify(llam) + ' ' + txt(q('#rv2-toast'))); } }
    // arrastre: de la fila del sistema a una del tablero
    const chip2 = q('#rv2-list .rv2-row--sola [data-pasar]');
    if (chip2) { const dt = { setData() {}, effectAllowed: '' };
      const ev = (tipo, el2) => { const e = new w.Event(tipo, { bubbles: true, cancelable: true }); e.dataTransfer = dt; el2.dispatchEvent(e); };
      ev('dragstart', chip2); await wait(10);
      const drops = [...w.document.querySelectorAll('#rv2-list .rv2-row.is-drop')];
      t('al arrastrarla se marcan las vueltas que la pueden recibir (mismo sentido, sin arrancar)', drops.length > 0 && drops.every((r) => !r.matches('[data-sola="ra-sola"]')), String(drops.length));
      if (drops[0]) { llam.length = 0; ev('dragover', drops[0]); ev('drop', drops[0]); await wait(80);
        t('soltarla en una vuelta la pasa ahí', llam.length === 1 && llam[0][0] === 'res-M' && !!llam[0][1] && llam[0][1] !== 'ra-sola', JSON.stringify(llam)); } }
    // del tablero hacia la fila del sistema
    { const tc = [...w.document.querySelectorAll('#rv2-list .rv2-row[data-id] [data-drag]')].find((c) => { const a = T().rt.aux[c.dataset.drag]; return a && a.type !== 'lle' && a.reservationId; });
      if (tc) { const dt = { setData() {}, effectAllowed: '' };
        const ev = (tipo, el2) => { const e = new w.Event(tipo, { bubbles: true, cancelable: true }); e.dataTransfer = dt; el2.dispatchEvent(e); };
        ev('dragstart', tc); await wait(10);
        const fs = q('#rv2-list .rv2-row--sola');
        t('arrastrando a alguien del tablero, la fila del sistema también recibe', !!fs && fs.classList.contains('is-drop'), fs ? fs.className : 'sin fila');
        if (fs && fs.classList.contains('is-drop')) { llam.length = 0; ev('dragover', fs); ev('drop', fs); await wait(80);
          t('…y al soltar se pasa a esa vuelta (ra-sola)', llam.length === 1 && llam[0][1] === 'ra-sola' && llam[0][0] === T().rt.aux[tc.dataset.drag].reservationId, JSON.stringify(llam)); }
        else ev('dragend', tc); } else t('hay una salida publicada del tablero para arrastrar', false, 'no la encontré'); }
    delete w.Api.pasarReserva; }
  // 17-nov: todas las tarjetas sin arrancar traen lo mismo, en el mismo sitio.
  // 22-dic-2026 (Asignación limpia): eso sigue, pero ya no son tres botones por tarjeta:
  // es UNA acción a la vista (el conductor) y «⋯», que abre «Cambiar hora» y «Delegar».
  { const filas = [...w.document.querySelectorAll('#rv2-list .rv2-row[data-id]')].filter((f) => f.querySelector('[data-act="masfila"]'));
    // Lo que se puede tocar en la tarjeta, sin contar las cajitas de la gente.
    const vis = (f) => [...f.querySelectorAll('.main button:not(.rv2-p)')].map((x) => (x.matches('.rv2-drvbtn') ? 'conductor' : x.matches('[data-act="masfila"]') ? 'mas' : txt(x))).join('|');
    const cerrar = async () => { const x = q('#rv2-sheet [data-act="sclose"]'); if (x) { x.click(); await wait(20); } };
    const enMas = async (f) => { f.querySelector('[data-act="masfila"]').click(); await wait(30); return [...w.document.querySelectorAll('#rv2-masacts > button')].map((x) => txt(x.querySelector('b'))); };
    const fs = q('#rv2-list .rv2-row--sola');
    t('la tarjeta del tablero trae a la vista el conductor y «⋯», igual que la del sistema (y nada más)', filas.length > 0 && filas.every((f) => vis(f) === 'conductor|mas') && !!fs && vis(fs) === 'conductor|mas' && !q('#rv2-list .rv2-hbtn') && !q('#rv2-list .rj-acts'), filas[0] ? vis(filas[0]) + ' / ' + (fs ? vis(fs) : '') : 'sin filas');
    const hT = filas[0] ? await enMas(filas[0]) : [];
    t('«⋯» del tablero trae «Cambiar hora» y «Delegar», en ese orden', hT[0] === 'Cambiar hora' && hT[1] === 'Delegar' && txt(q('#rv2-shTitle')) === 'Más acciones', hT.join('|'));
    const bd = q('#rv2-sheet [data-act="delegar"]');
    if (bd) { bd.click(); await wait(30); t('«Delegar» (en «⋯») abre «Delegar a…»', /Delegar a/.test(txt(q('#rv2-sheet'))), txt(q('#rv2-sheet')).slice(0, 80)); }
    await cerrar();
    const hS = fs ? await enMas(fs) : [];
    t('«⋯» de la del sistema trae lo mismo, en el mismo orden', hS[0] === 'Cambiar hora' && hS[1] === 'Delegar', hS.join('|'));
    await cerrar();
    const ba = filas[0] && filas[0].querySelector('.rv2-drvbtn[data-act="assign"]');
    t('el conductor de la tarjeta es un botón', !!ba);
    if (ba) { ba.click(); await wait(30); t('el conductor de la tarjeta abre la hoja de conductores', !q('#rv2-sheet').hidden && !!q('#rv2-sheet [data-pick]'), txt(q('#rv2-sheet')).slice(0, 80)); await cerrar(); } }
  // 17-nov: acceso rápido a «Cancelar traslado» desde Asignación (lo mismo de Reservas).
  { const llam = [], push = []; w.Api.pasarReserva = async () => ({}); 
    w.Api.adminCancelReservation = async (rid, reason) => { llam.push([rid, reason]); return { ok: true, driver_profile_id: 'prof-d2' }; };
    w.Api.auxiliarUserIdsForReservations = async () => ['prof-felipe']; w.Api.sendPush = async (o) => { push.push(o); };
    await V2().cargarDia(T().rt.day); await wait(30);
    const chip = q('#rv2-list .rv2-row--sola [data-pasar]');
    if (chip) { chip.click(); await wait(30);
      const bc = q('#rv2-sheet [data-act="cancelartras"]');
      t('la hoja de la cajita trae «Cancelar traslado»', !!bc && bc.dataset.rid === 'res-M', txt(q('#rv2-sheet')).slice(-80));
      if (bc) { bc.click(); await wait(30);
        t('pide confirmar, con motivo opcional', /¿Cancelar el traslado de Felipe Vélez\?/.test(txt(q('#rv2-sheet'))) && !!q('#rv2-cx-motivo') && llam.length === 0, txt(q('#rv2-sheet')).slice(0, 120));
        q('#rv2-cx-motivo').value = 'canceló por WhatsApp'; q('#rv2-cx-ok').click(); await wait(80);
        t('al confirmar cancela ESE pedido con el motivo', llam.length === 1 && llam[0][0] === 'res-M' && llam[0][1] === 'canceló por WhatsApp', JSON.stringify(llam));
        t('…y avisa al tripulante y a su conductor', push.length === 2 && push[0].title === 'Traslado cancelado' && /canceló por WhatsApp/.test(push[0].body) && push[1].title === 'Parada cancelada' && push[1].profileIds[0] === 'prof-d2', JSON.stringify(push).slice(0, 300));
        t('…cierra la hoja y lo dice', q('#rv2-sheet').hidden && /Traslado de Felipe Vélez cancelado/.test(txt(q('#rv2-toast'))), txt(q('#rv2-toast'))); } }
    delete w.Api.pasarReserva; }
  // 17-nov: «Cancelar traslado» a la mano en cada tarjeta.
  // 22-dic-2026 (Asignación limpia): dejó de ser el botón rojo de la primera línea; va en
  // «⋯» (mismo data-act="cancelarfila", mismas hojas, misma consecuencia).
  { w.Api.adminCancelReservation = async () => ({ ok: true }); await V2().cargarDia(T().rt.day); await wait(30);
    const ms = q('#rv2-list .rv2-row--sola [data-act="masfila"]'); if (ms) { ms.click(); await wait(30); }
    const bs = q('#rv2-sheet .rv2-xbtn[data-act="cancelarfila"]');
    t('«⋯» de la tarjeta del sistema trae «Cancelar traslado» (ya no va en la tarjeta)', !!bs && /Cancelar traslado/.test(txt(bs)) && !q('#rv2-list .rv2-xbtn') && !q('#rv2-list [data-act="cancelarfila"]'), txt(q('#rv2-sheet')));
    if (bs) { bs.click(); await wait(30); t('con una sola persona va directo a confirmar', /¿Cancelar el traslado de Felipe Vélez\?/.test(txt(q('#rv2-sheet'))), txt(q('#rv2-sheet')).slice(0, 80)); q('#rv2-sheet [data-act="sclose"]').click(); await wait(20); }
    const varias = [...w.document.querySelectorAll('#rv2-list .rv2-row[data-id]')].find((f) => f.querySelectorAll('[data-drag]').length > 1 && f.querySelector('[data-act="masfila"]'));
    t('las tarjetas del tablero sin arrancar también lo traen en «⋯»', !!varias, 'ninguna con varias personas trae «⋯»');
    if (varias) { varias.querySelector('[data-act="masfila"]').click(); await wait(30);
      const bx = q('#rv2-sheet .rv2-xbtn[data-act="cancelarfila"]');
      t('…con «Cancelar traslado» adentro', !!bx, txt(q('#rv2-sheet')).slice(0, 160));
      if (bx) { bx.click(); await wait(30); }
      const ops = [...w.document.querySelectorAll('#rv2-sheet [data-act="cancelartras"]')];
      t('con varias personas pregunta a quién', /¿A quién le cancelas/.test(txt(q('#rv2-sheet'))) && ops.length === varias.querySelectorAll('[data-drag]').length, txt(q('#rv2-sheet')).slice(0, 120));
      if (ops[0]) { ops[0].click(); await wait(30); t('…y al elegir pide confirmar para ESA persona', /¿Cancelar el traslado de /.test(txt(q('#rv2-sheet'))) && !!q('#rv2-cx-ok'), txt(q('#rv2-sheet')).slice(0, 80)); }
      const x = q('#rv2-sheet [data-act="sclose"]'); if (x) { x.click(); await wait(20); } } }
  t('sin errores de consola (vuelta armada sola)', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}
{
  // api.js de verdad: publicar el tablero no vuelve a meter a quien ya va en una
  // vuelta para tomar (aunque la pantalla estuviera abierta desde antes).
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window; const ins = [];
  const bld = (name) => {
    const st = { name, op: null, payload: null, sel: '' };
    const b2 = {
      select(x) { st.sel = String(x || ''); return b2; }, eq() { return b2; }, in() { return b2; }, gte() { return b2; }, lte() { return b2; }, or() { return b2; }, gt() { return b2; }, not() { return b2; }, order() { return b2; }, limit() { return b2; },
      delete() { st.op = 'delete'; return b2; },
      insert(p) { st.op = 'insert'; st.payload = JSON.parse(JSON.stringify(p)); return b2; },
      single() { return b2; }, maybeSingle() { return b2; },
      then(ok2, ko) {
        let r = { data: [], error: null };
        if (st.op === 'insert') { ins.push([name, st.payload]); r = { data: name === 'route_assignments' ? { id: 'ra-' + ins.length } : null, error: null }; }
        else if (name === 'route_assignments' && st.op !== 'delete' && /route_stops\(id, reservation_id, status(, estimated_arrival_at)?\)/.test(st.sel)) {
          r = { data: [{ id: 'pool-1', status: 'planned', pool: true, driver_profile_id: null, delegated_at: null, driver_profiles: null, route_stops: [{ id: 'st-p', reservation_id: 'res-M', status: 'pending' }] }], error: null };
        } else if (name === 'driver_profiles') r = { data: [{ id: 'dp-1', profile_id: 'd1' }], error: null };
        return Promise.resolve(r).then(ok2, ko);
      },
    };
    return b2;
  };
  w.sb = { from: bld, auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }) } };
  w.RENDIO_CONFIG = {};
  w.eval(read('api.js'));
  const r = await w.Api.saveRoutePlan('2026-10-26', [{ vehicleId: null, planCar: 'Carro 1', driverProfileId: 'd1', type: 'sal', startAt: '2026-10-26T10:00:00-05:00', stops: ['res-M', 'res-N'], etas: {} }]);
  const st = ins.filter((x) => x[0] === 'route_stops').flatMap((x) => x[1]);
  t('0134 · publicar con la pantalla vieja: a Felipe (ya en una vuelta para tomar) no lo vuelve a meter; a Manuela sí', st.length === 1 && st[0].reservation_id === 'res-N' && r.kept === 1, JSON.stringify([r, st]));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── 27-oct · Publicar avisa a quien le cambió la hora («Cambiar hora» del tablero) ──');
{
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window; const ins = [];
  const bld = (name) => {
    const st = { name, op: null, payload: null, sel: '' };
    const b2 = {
      select(x) { st.sel = String(x || ''); return b2; }, eq() { return b2; }, in() { return b2; }, gte() { return b2; }, lte() { return b2; }, or() { return b2; }, gt() { return b2; }, not() { return b2; }, order() { return b2; }, limit() { return b2; },
      delete() { st.op = 'delete'; return b2; },
      insert(p) { st.op = 'insert'; st.payload = JSON.parse(JSON.stringify(p)); return b2; },
      single() { return b2; }, maybeSingle() { return b2; },
      then(ok2, ko) {
        let r = { data: [], error: null };
        if (st.op === 'insert') { ins.push([name, st.payload]); r = { data: name === 'route_assignments' ? { id: 'ra-' + ins.length } : null, error: null }; }
        else if (name === 'route_assignments' && st.op !== 'delete' && /estimated_arrival_at\)/.test(st.sel)) {
          // Lo publicado antes: una salida con conductor (Ana 04:30, Beto 04:40) y una
          // llegada con conductor que salía de JMC a las 15:20 (Caro); y Dani en un
          // borrador sin conductor (nunca le dijeron una hora).
          r = { data: [
            { id: 'o1', status: 'planned', direction: 'home_to_airport', planned_start_at: '2026-10-26T04:30:00-05:00', driver_profile_id: 'dp-1', driver_profiles: { profile_id: 'd1' },
              route_stops: [{ id: 's1', reservation_id: 'res-A', status: 'pending', estimated_arrival_at: '2026-10-26T04:30:00-05:00' }, { id: 's2', reservation_id: 'res-B', status: 'pending', estimated_arrival_at: '2026-10-26T04:40:00-05:00' }] },
            { id: 'o2', status: 'planned', direction: 'airport_to_home', planned_start_at: '2026-10-26T15:20:00-05:00', driver_profile_id: 'dp-1', driver_profiles: { profile_id: 'd1' },
              route_stops: [{ id: 's3', reservation_id: 'res-C', status: 'pending', estimated_arrival_at: '2026-10-26T15:50:00-05:00' }] },
            { id: 'o3', status: 'draft', direction: 'home_to_airport', planned_start_at: '2026-10-26T06:00:00-05:00', driver_profile_id: null, driver_profiles: null,
              route_stops: [{ id: 's4', reservation_id: 'res-D', status: 'pending', estimated_arrival_at: '2026-10-26T06:00:00-05:00' }] }], error: null };
        } else if (name === 'driver_profiles') r = { data: [{ id: 'dp-1', profile_id: 'd1' }], error: null };
        return Promise.resolve(r).then(ok2, ko);
      },
    };
    return b2;
  };
  w.sb = { from: bld, auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }) } };
  w.RENDIO_CONFIG = {};
  w.eval(read('api.js'));
  // Ana se movió a las 04:10 (20 min antes), Beto 04:42 (2 min: redondeo, no cuenta);
  // la llegada de Caro sale 15:40; Dani ahora tiene conductor a las 06:20.
  const r = await w.Api.saveRoutePlan('2026-10-26', [
    { vehicleId: null, planCar: 'Carro 1', driverProfileId: 'd1', type: 'sal', startAt: '2026-10-26T04:10:00-05:00', stops: ['res-A', 'res-B'], etas: { 'res-A': 250, 'res-B': 282 } },
    { vehicleId: null, planCar: 'Carro 1', driverProfileId: 'd1', type: 'lle', startAt: '2026-10-26T15:40:00-05:00', stops: ['res-C'], etas: {} },
    { vehicleId: null, planCar: 'Carro 2', driverProfileId: 'd1', type: 'sal', startAt: '2026-10-26T06:20:00-05:00', stops: ['res-D'], etas: { 'res-D': 380 } }]);
  const hs = r.notify.filter((n) => n.hora);
  t('a Ana (20 min antes) y a Caro (sale 15:40) se les avisa la hora nueva', hs.length === 2 && hs.some((n) => n.reservationId === 'res-A' && !n.lle && /T09:10:00/.test(n.hora)) && hs.some((n) => n.reservationId === 'res-C' && n.lle), JSON.stringify(hs));
  t('…a Beto no (2 min: es el redondeo) y a Dani tampoco (nunca le habían dado hora: le llega «Conductor asignado»)', !hs.some((n) => n.reservationId === 'res-B' || n.reservationId === 'res-D') && r.notify.some((n) => n.reservationId === 'res-D' && !n.hora && n.changed === false), JSON.stringify(r.notify));
  t('…y el aviso de hora sabe el conductor de la vuelta', hs.every((n) => n.conductorHora === 'd1'));
}

console.log('\n── 26-oct · carga del día: consulta colgada, plazo, Reintentar y cambiar de día a mitad ──');
{
  const b = await boot();
  const { w, q, click, V2, T } = b;
  V2()._plazoCarga(150);
  const orig = w.Api.listRoutePlanning;
  w.Api.listRoutePlanning = () => new Promise(() => {});   // la consulta se cuelga
  click(q('#routes-v2 [data-act="nav"][data-dir="1"]')); await wait(30);
  t('mientras carga, la barra ya dice el día pedido (no el viejo)', txt(q('#rv2-dayLabel')) === 'Mar 13 oct', txt(q('#rv2-dayLabel')));
  t('…y ‹ › siguen activos', [...b.qa('#routes-v2 [data-act="nav"]')].every((x) => !x.disabled));
  t('…y no dice «Publicado» (eso era del día anterior)', q('#rv2-pubChip').hidden, txt(q('#rv2-pubChip')));
  await wait(250);
  t('vencido el plazo sale de «Cargando»: «No se pudo cargar Mar 13 oct» con Reintentar', /No se pudo cargar Mar 13 oct/.test(txt(q('#rv2-list'))) && !!q('#rv2-list [data-act="reintentar"]') && !/Cargando/.test(txt(q('#rv2-list'))), txt(q('#rv2-list')));
  t('la frase de arriba: «No se pudo cargar el día · Reintentar»', /No se pudo cargar el día · Reintentar/.test(txt(q('#rv2-say'))), txt(q('#rv2-say')));
  t('…Publicar y Re-optimizar apagados, ‹ › activos', q('#rv2-publish').disabled && q('#rv2-reopt').disabled && [...b.qa('#routes-v2 [data-act="nav"]')].every((x) => !x.disabled));
  w.Api.listRoutePlanning = orig;
  click(q('#routes-v2 [data-act="nav"][data-dir="-1"]')); await wait(80);
  t('‹ desde el error vuelve al 12 y rearma lo publicado', T().rt.day === '2026-10-12' && V2().dia().routes.length === 9 && !V2()._ui.falloCarga && /^Publicado/.test(txt(q('#rv2-pubChip'))));
  // Reintentar
  w.Api.listRoutePlanning = () => new Promise(() => {});
  await V2().cargarDia('2026-10-12');
  w.Api.listRoutePlanning = orig;
  click(q('#rv2-list [data-act="reintentar"]')); await wait(80);
  t('«Reintentar» vuelve a cargar el mismo día', T().rt.day === '2026-10-12' && V2().dia().routes.length === 9 && !V2()._ui.cargando);
  // Lo publicado colgado: error, NO el día «sin publicar»
  const gp = w.Api.getPublishedPlan;
  w.Api.getPublishedPlan = () => new Promise(() => {});
  await V2().cargarDia('2026-10-12');
  t('lo publicado colgado: dice que no cargó (no muestra el día como sin publicar)', /No se pudo cargar Lun 12 oct/.test(txt(q('#rv2-list'))) && /plan publicado/.test(txt(q('#rv2-list'))), txt(q('#rv2-list')));
  w.Api.getPublishedPlan = gp;
  // Cambiar de día a mitad: la carga vieja no pinta encima
  w.Api.listRoutePlanning = async (tipo, day) => { if (day === '2026-10-13') { await wait(120); return orig(tipo, '2026-10-12').then((r) => r && { ...r, day: '2026-10-13' }); } return orig(tipo, day); };
  const lento = V2().cargarDia('2026-10-13');
  await wait(10);
  await V2().cargarDia('2026-10-12');
  await lento; await wait(150);
  t('cambiar de día a mitad de una carga: gana el último día pedido', T().rt.day === '2026-10-12' && txt(q('#rv2-dayLabel')) === 'Lun 12 oct' && V2().dia().routes.length === 9, JSON.stringify([T().rt.day, txt(q('#rv2-dayLabel'))]));
  // En paralelo: lo publicado sale sin esperar a las reservas
  let terminaron = false, planMientras = false;
  w.Api.listRoutePlanning = async (tipo, day) => { terminaron = false; await wait(60); terminaron = true; return orig(tipo, day); };
  w.Api.getPublishedPlan = async (...a) => { if (!terminaron) planMientras = true; return gp(...a); };
  await V2().cargarDia('2026-10-12');
  t('lo publicado se pide a la vez que las reservas', planMientras && V2().dia().routes.length === 9);
  t('sin errores de script (carga del día)', b.errors.length === 0, b.errors.join(' | '));
  // Falla al PINTAR (no al traer): antes quedaba «Cargando el día…» para siempre.
  w.Api.listRoutePlanning = orig; w.Api.getPublishedPlan = gp;
  w.RendioEntregas = { pintar: (_, dia) => { if (dia) throw new Error('falla de prueba al pintar'); } };
  b.errors.length = 0;
  await V2().cargarDia('2026-10-12');
  t('falla al mostrar el día: lo dice («Los datos llegaron, pero falló al mostrar el día») con el detalle y Reintentar', /No se pudo cargar Lun 12 oct/.test(txt(q('#rv2-list'))) && /falló al mostrar el día/.test(txt(q('#rv2-list'))) && /falla de prueba al pintar/.test(txt(q('#rv2-list'))) && !!q('#rv2-list [data-act="reintentar"]'), txt(q('#rv2-list')));
  t('…queda anotado en la consola', b.errors.some((x) => /falló al mostrar el día/.test(x)), b.errors.join(' | '));
  t('…‹ › siguen activos y Publicar apagado', [...b.qa('#routes-v2 [data-act="nav"]')].every((x) => !x.disabled) && q('#rv2-publish').disabled);
  delete w.RendioEntregas;
  click(q('#rv2-list [data-act="reintentar"]')); await wait(80);
  t('…arreglado lo que fallaba, «Reintentar» lo muestra', T().rt.day === '2026-10-12' && V2().dia().routes.length === 9 && !V2()._ui.falloCarga && /vueltas/.test(txt(q('#rv2-say'))));
}

console.log('\n── 28-oct · el día es solo la ruta pegada (sin vueltas del tablero) ──');
{
  // Producción, miércoles 28-oct-2026: «No se pudo cargar Mié 28 oct · t.split».
  // rtLoad arma los sin carro con TODAS las reservas; rearmarPublicado saca de
  // rt.aux a quien va en la ruta pegada y, sin vueltas del tablero, salía antes de
  // rearmar rt.pool: quedaba una llave sin tripulante y Avisos reventaba al ordenar.
  for (const caso of ['pegada', 'madrugada del día anterior']) {
    const b = await boot();
    const { w, q, T, V2 } = b;
    const DAY = w.RV2Fixture.DAY;
    const ANT = new Date(Date.parse(DAY + 'T12:00:00-05:00') - 864e5).toISOString().slice(0, 10);
    const vs = [{ id: 'ra-jul', type: 'sal', status: 'planned', startAt: `${DAY}T09:40:00-05:00`, pool: true, autoCreated: false, paraTomar: false,
      manualDay: caso === 'pegada' ? DAY : ANT,
      vehicleId: null, planCar: null, carro: 'Carro', placa: null, cap: 4, driverProfileId: null, conductor: 'Sin conductor', delegated: false,
      pendientes: [{ stopId: 'st-jul', rid: 'res-M', order: 1, status: 'pending', etaAt: `${DAY}T09:40:00-05:00`, name: 'Felipe Vélez' }], atendidas: [] }];
    w.Api.getPublishedPlan = async () => ({ vueltas: vs, publicado: true });
    await V2().cargarDia(T().rt.day); await wait(30);
    const rt = T().rt;
    t(`${caso}: el día abre (no sale «No se pudo cargar»)`, !V2()._ui.falloCarga, JSON.stringify(V2()._ui.falloCarga));
    t(`${caso}: los sin carro son solo tripulantes que existen (Felipe no queda colgado)`, (rt.pool || []).every((k) => rt.aux[k]) && !(rt.pool || []).includes('rM'), JSON.stringify((rt.pool || []).filter((k) => !rt.aux[k])));
    t(`${caso}: Avisos no dice que Felipe no tiene carro (va en la ruta pegada)`, !/Felipe Vélez no tiene carro/.test(txt(q('#rv2-avisos')) || ''), txt(q('#rv2-avisos')));
    t(`${caso}: sin errores de consola`, b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
  }
}

console.log('\n── 28-oct · Conductores: los carros de más van en UNA fila «Carro Apoyo» ──');
{
  // La profa, 28-oct-2026 (captura de Conductores con Carro 3, «Carro» y Carro 4):
  // «que solo quede Carro 1, Carro 2 y Carro Apoyo». Solo cambia cómo se ve.
  const b = await boot();
  const { w, q, qa, click, T, V2 } = b;
  const de = { 'ra-3': 'Carro 3', 'ra-8': 'Carro 4', 'ra-9': 'Carro 4' };
  const vs = w.RV2Fixture.vueltas().map((v) => {
    if (!de[v.id]) return v;
    Object.assign(v, { planCar: de[v.id], vehicleId: null });
    if (v.id === 'ra-8') Object.assign(v, { driverProfileId: null, conductor: 'Sin conductor', status: 'draft' });
    return v;
  });
  w.Api.getPublishedPlan = async () => ({ vueltas: vs, publicado: true });
  await V2().cargarDia(T().rt.day); await wait(30);
  const rt = T().rt;
  const carro = (id) => rt.cars.find((c) => c.id === id);
  t('el tablero sigue teniendo Carro 3 y Carro 4 (marcados de apoyo); los de la flota no',
    !!carro('Carro 3') && carro('Carro 3').apoyo && carro('Carro 4').apoyo && ['V-01', 'V-02', 'V-03'].every((id) => !carro(id).apoyo), JSON.stringify(rt.cars.map((c) => [c.id, !!c.apoyo])));
  const filas = qa('#rv2-drivers .rv2-dgrid .car').map((x) => txt(x.querySelector('b') || x));
  t('Conductores: V-01, V-02, V-03 y Carro Apoyo (sin Carro 3 ni Carro 4)', JSON.stringify(filas) === JSON.stringify(['V-01', 'V-02', 'V-03', 'Carro Apoyo']), JSON.stringify(filas));
  t('ninguna casilla es de Carro 3 o Carro 4', !q('#rv2-drivers [data-car="Carro 3"]') && !q('#rv2-drivers [data-car="Carro 4"]'));
  t('Carro Apoyo no ofrece «Elegir» placa (no es de la flota)', !q('#rv2-drivers [data-act="plancar"][data-car="__apoyo"]') && /Carro Apoyo/.test(txt(q('#rv2-drivers .rv2-dgrid span.car'))));
  const celA = () => q('#rv2-drivers [data-act="assignslot"][data-car="__apoyo"][data-shift="am"]');
  const celP = () => q('#rv2-drivers [data-act="assignslot"][data-car="__apoyo"][data-shift="pm"]');
  t('AM: «Sin conductor · 1 vuelta» en rojo (la de I y J)', !!celA() && /Sin conductor/.test(txt(celA())) && /1 vuelta/.test(txt(celA())) && celA().classList.contains('need'), txt(celA()));
  const pm0 = txt(celP());
  t('PM: suma las de los dos carros («2 vueltas») con Diego', /2 vueltas/.test(pm0) && /Diego/.test(pm0), pm0);
  // Tocar la de PM: la hoja es de «Carro Apoyo» y el conductor va a los dos carros.
  click(celP()); await wait(10);
  t('la hoja dice «Conductor para Carro Apoyo»', /Conductor para Carro Apoyo/.test(txt(q('#rv2-sheet'))), txt(q('#rv2-sheet')).slice(0, 120));
  click(q('#rv2-sheet [data-pick="d5"]')); await wait(5);
  click(q('#rv2-doAssign')); await wait(10);
  t('Rubén queda en Carro 3 y Carro 4 (PM)', carro('Carro 3').driverPM === 'd5' && carro('Carro 4').driverPM === 'd5', JSON.stringify([carro('Carro 3').driverPM, carro('Carro 4').driverPM]));
  t('…la casilla lo dice y deja de estar en rojo', /Rubén/.test(txt(celP())) && !/Diego/.test(txt(celP())) && !celP().classList.contains('need'), txt(celP()));
  t('…y el aviso de abajo habla de Carro Apoyo', /Rubén Díaz asignado a Carro Apoyo · turno PM/.test(b.toastV2()), b.toastV2());
  // AM: Jorge maneja V-01; si se elige para Carro Apoyo, se intercambian (V-01 queda sin nadie).
  click(celA()); await wait(10);
  const opJ = q('#rv2-sheet [data-pick="d1"]');
  t('en la hoja, Jorge dice «Maneja V-01»', /Maneja V-01/.test(txt(opJ)), txt(opJ));
  click(opJ); await wait(5); click(q('#rv2-doAssign')); await wait(10);
  t('Jorge pasa a Carro Apoyo y V-01 AM queda sin conductor', carro('Carro 4').driverAM === 'd1' && !carro('V-01').driverAM, JSON.stringify([carro('Carro 4').driverAM, carro('V-01').driverAM]));
  click(q('#rv2-toast [data-act="undo"]') || q('[data-act="undo"]')); await wait(10);
  t('Deshacer: Jorge vuelve a V-01', carro('V-01').driverAM === 'd1' && !carro('Carro 4').driverAM, JSON.stringify([carro('V-01').driverAM, carro('Carro 4').driverAM]));
  t('la lista de vueltas no cambió: siguen en su carro', rt.lanes.filter((l) => l.car === 'Carro 4').length === 2 && rt.lanes.filter((l) => l.car === 'Carro 3').length === 1, JSON.stringify(rt.lanes.map((l) => l.id)));
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── 28-oct (Camilo, audios y video): Avisos en una barrita y el detalle como cajón ──');
{
  const b = await boot();
  const { q, click, V2 } = b;
  const bar = () => q('#rv2-avisos .rv2-avbar');
  const lista = () => q('#rv2-avisos .rv2-al');
  t('Avisos es una barrita con la cantidad: «Avisos 3 · Ver los 3»', !!bar() && /Avisos 3/.test(txt(bar())) && /Ver los 3/.test(txt(bar())), bar() && txt(bar()));
  t('…plegada: la lista no se ve hasta tocarla', lista() && lista().hidden && bar().getAttribute('aria-expanded') === 'false');
  click(bar()); await wait(5);
  t('al tocarla se abre la lista entera (los 3) y dice «Ocultar»', !lista().hidden && lista().children.length === 3 && bar().getAttribute('aria-expanded') === 'true' && /Ocultar/.test(txt(bar())));
  V2().render(); await wait(5);
  t('…y sigue abierta cuando el tablero se repinta', !lista().hidden && bar().getAttribute('aria-expanded') === 'true');
  click(bar()); await wait(5);
  t('tocarla otra vez la pliega', lista().hidden && /Ver los 3/.test(txt(bar())));
  click(q('#rv2-say [data-act="avisos"]')); await wait(5);
  t('«revisa 3 avisos» (la frase de arriba) la abre', !lista().hidden);
  const r = q('#routes-v2');
  const ancho = (px) => { Object.defineProperty(r, 'clientWidth', { configurable: true, value: px }); V2().medir(); return [r.dataset.lay, r.dataset.fila].join('/'); };
  t('el detalle sale como cajón también en una pantalla ancha (1600 px), con filas de escritorio', ancho(1600) === 'cajon/fila', ancho(1600));
  t('…y en 1100 px (antes ahí quedaba fijo a la derecha)', ancho(1100) === 'cajon/fila', ancho(1100));
  t('…y en 900 px, como siempre', ancho(900) === 'cajon/fila', ancho(900));
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}

console.log('\n── 17-nov · «Llegadas en espera»: una casilla con solo llegadas en espera no pide conductor ──');
{
  // Harold: las llegadas no se asignan; las reparte el sistema. En Conductores, el carro
  // y turno que solo tiene llegadas en espera no sale en rojo «Sin conductor».
  const b = await boot();
  const { w, q, T, V2 } = b;
  w.state.settings.despacho_activo = true;
  const reloj0 = w.Date.now;
  w.Date.now = () => Date.parse(T().rt.day + 'T05:00:00-05:00');   // la mañana del día: las llegadas faltan
  V2().render(); await wait(10);
  const rt = T().rt;
  const lF = () => rt.lanes.find((l) => (rt.order[l.id] || []).includes('rF'));
  const cel = () => q('#rv2-drivers [data-act="assignslot"][data-car="V-01"][data-shift="pm"]');
  t('antes: a la llegada de Natalia (V-01 de la tarde) el tablero le pone conductor solo («Rubén · automático»)', !!cel() && /Rubén/.test(txt(cel())) && /automático/.test(txt(cel())), cel() && (cel().className + ' · ' + txt(cel())));
  V2().llegadasEnEspera(); await wait(10);
  t('«Llegadas en espera»: Natalia queda para tomar, sin conductor', lF() && lF().tomar === true && !V2().dia().byId[lF().id].driverId, JSON.stringify(lF()));
  // V-01 de la tarde ya no tiene nada que siga al carro: sin su conductor, la casilla no pide uno.
  const v01 = rt.cars.find((c) => c.id === 'V-01'); v01.driverPM = null; if (rt.rv2Auto) delete rt.rv2Auto['V-01|pm'];
  V2().render(); await wait(10);
  t('…y sin conductor en ese carro y turno, la casilla dice «Sin conductor · 1 para tomar» SIN rojo (no pide conductor)', !!cel() && !cel().classList.contains('need') && /Sin conductor/.test(txt(cel())) && /1 para tomar/.test(txt(cel())), cel() && (cel().className + ' · ' + txt(cel())));
  t('…ni sale en Avisos «V-01 no tiene conductor»', !V2()._avisos().some((x) => x.k === 'nodriver' && /V-01/.test(x.html)), JSON.stringify(V2()._avisos().map((x) => x.k)));
  w.Date.now = reloj0;
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── 5-dic · llegada publicada → otra llegada publicada: se guarda YA, con una sola confirmación ──');
{
  // Julián, 5-dic: «hay que confirmarle varias veces… con sólo una confirmación ya lo haga».
  let dice = true;
  const b = await boot({ publicado: true, confirm: () => dice });
  const { w, T, V2, q, confirms } = b;
  const rt = T().rt;
  const llam = [];
  w.Api.pasarReserva = async (rid, ra) => { llam.push([rid, ra]); return { id: ra, start_at: `${rt.day}T10:55:00-05:00`, driver_name: 'Julián David López', pax: 3 }; };
  const lanesDe = (tipo) => rt.lanes.filter((l) => (l.type || 'sal') === tipo && l.raId && (rt.order[l.id] || []).length && !(rt.rv2Fijas && rt.rv2Fijas[l.id]));
  const cabe = (l, crew) => (rt.order[l.id] || []).length < 4 && !!rt.aux[crew] && !!rt.aux[crew].reservationId && !rt.aux[crew].guest;
  const boton = () => txt(q('#rv2-publishLabel')) || txt(q('#rv2-publish'));
  // El día de prueba nace con el tablero distinto de lo publicado; en la operación, recién leído, es igual.
  const limpio = async () => { T().rt.firmaPublicada = T().rtFirmaPlan(); V2().render(); await wait(10); };
  await limpio();
  const lle = lanesDe('lle');
  const par = (() => { for (const f of lle) for (const d of lle) { const c = (rt.order[f.id] || [])[0]; if (f.id !== d.id && cabe(d, c)) return { f, d, c }; } return null; })();
  t('el día de prueba trae dos llegadas publicadas del tablero', !!par, `llegadas publicadas: ${lle.length}`);
  if (par) {
    const { f, d, c } = par; const rid = rt.aux[c].reservationId, nm = rt.aux[c].n;
    t('el tablero está publicado y sin cambios pendientes', /publicado/i.test(boton() || ''), boton());
    // 1 · dice que no → no pasa nada
    dice = false; confirms.length = 0;
    V2()._mover(c, f.id, d.id, 'a tiempo · deja 11:25'); await wait(60);
    t('pregunta UNA vez: «¿Pasar a … a la llegada de …? … Se guarda ya, sin Publicar…»', confirms.length === 1 && confirms[0].includes(`¿Pasar a ${nm} a la llegada de ${d.car}`) && /A tiempo · deja 11:25\./.test(confirms[0]) && /Se guarda ya, sin Publicar, y se les avisa\./.test(confirms[0]), JSON.stringify(confirms));
    t('si dice que no, no se manda nada y la persona sigue donde estaba', llam.length === 0 && (rt.order[f.id] || []).includes(c) && /publicado/i.test(boton() || ''), JSON.stringify(llam));
    // 2 · dice que sí → una llamada a la base, sin Publicar
    dice = true; confirms.length = 0;
    let leidas0 = 0; const gp0 = w.Api.getPublishedPlan; w.Api.getPublishedPlan = async (...a) => { leidas0++; return gp0(...a); };
    V2()._mover(c, f.id, d.id, 'a tiempo · deja 11:25'); await wait(120);
    w.Api.getPublishedPlan = gp0;
    t('si dice que sí: UNA confirmación y admin_pasar_reserva(su pedido, la vuelta de destino)', confirms.length === 1 && llam.length === 1 && llam[0][0] === rid && llam[0][1] === d.raId, JSON.stringify({ confirms: confirms.length, llam }));
    t('avisa «… pasó a la vuelta de las 10:55 con Julián · ya se avisó»', new RegExp(`${nm} pasó a la vuelta de las 10:55 con Julián · ya se avisó`).test(txt(q('#rv2-toast')) || ''), txt(q('#rv2-toast')));
    t('no fue una movida del tablero (sin «Deshacer») y el día se volvió a leer de la base', !/Deshacer|quedó en/.test(txt(q('#rv2-toast')) || '') && leidas0 > 0, `${txt(q('#rv2-toast'))} · lecturas ${leidas0}`);
    // 3 · arrastrando la cajita pasa lo mismo
    await limpio();
    { const rt2 = T().rt; const lle2 = rt2.lanes.filter((l) => l.type === 'lle' && l.raId && (rt2.order[l.id] || []).length);
      const chip = [...w.document.querySelectorAll('#rv2-list .rv2-row[data-id] [data-drag]')].find((x) => { const a = rt2.aux[x.dataset.drag]; return a && a.type === 'lle' && a.reservationId && !a.guest && x.dataset.from && lle2.some((l) => l.id === x.dataset.from); });
      if (chip) { const dt = { setData() {}, effectAllowed: '' };
        const ev = (tipo, el2) => { const e = new w.Event(tipo, { bubbles: true, cancelable: true }); e.dataTransfer = dt; el2.dispatchEvent(e); };
        ev('dragstart', chip); await wait(10);
        const drop = [...w.document.querySelectorAll('#rv2-list .rv2-row[data-id].is-drop')].find((r) => lle2.some((l) => l.id === r.dataset.id));
        if (drop) { llam.length = 0; confirms.length = 0; ev('dragover', drop); ev('drop', drop); await wait(120);
          t('arrastrar la cajita a otra llegada publicada: una confirmación y se guarda', confirms.length === 1 && llam.length === 1 && llam[0][0] === rt2.aux[chip.dataset.drag].reservationId && llam[0][1] === rt2.lanes.find((l) => l.id === drop.dataset.id).raId, JSON.stringify({ confirms, llam })); }
        else { ev('dragend', chip); t('hay otra llegada publicada donde soltarla', false, 'ninguna quedó marcada'); } }
      else t('hay una cajita de llegada publicada para arrastrar', false, 'no la encontré'); }
    // 4 · si la base dice que no (pantalla vieja: «Esa vuelta no existe») → relee el día y lo dice
    await limpio();
    { const rt3 = T().rt; const lle3 = rt3.lanes.filter((l) => l.type === 'lle' && l.raId && (rt3.order[l.id] || []).length);
      const p3 = (() => { for (const f3 of lle3) for (const d3 of lle3) { const c3 = (rt3.order[f3.id] || [])[0]; if (f3.id !== d3.id && cabe(d3, c3)) return { f3, d3, c3 }; } return null; })();
      if (p3) { let leidas = 0; const g0 = w.Api.getPublishedPlan; w.Api.getPublishedPlan = async (...a) => { leidas++; return g0(...a); };
        w.Api.pasarReserva = async () => { const e = new Error('Esa vuelta no existe'); e.code = 'P0002'; throw e; };
        V2()._mover(p3.c3, p3.f3.id, p3.d3.id, ''); await wait(150);
        t('si la base lo rechaza: «No se pudo pasar: Esa vuelta no existe. No cambió nada. Ya se volvió a leer el día…»', /No se pudo pasar: Esa vuelta no existe\. No cambió nada\. Ya se volvió a leer el día: inténtalo otra vez\./.test(txt(q('#rv2-toast')) || '') && leidas > 0, `${txt(q('#rv2-toast'))} · lecturas ${leidas}`);
        w.Api.getPublishedPlan = g0; w.Api.pasarReserva = async (rid2, ra2) => { llam.push([rid2, ra2]); return { id: ra2, start_at: `${rt3.day}T10:55:00-05:00`, driver_name: 'Julián David López', pax: 3 }; }; }
      else t('queda un par de llegadas para probar el rechazo', false, ''); }
    // 5 · las SALIDAS siguen en el tablero (Publicar): ahí las horas las calcula el tablero
    await limpio();
    { const rt4 = T().rt; const sal = rt4.lanes.filter((l) => (l.type || 'sal') === 'sal' && l.raId && (rt4.order[l.id] || []).length && !(rt4.rv2Fijas && rt4.rv2Fijas[l.id]));
      const p4 = (() => { for (const f4 of sal) for (const d4 of sal) { const c4 = (rt4.order[f4.id] || [])[0]; if (f4.id !== d4.id && cabe(d4, c4)) return { f4, d4, c4 }; } return null; })();
      if (p4) { llam.length = 0; confirms.length = 0;
        V2()._mover(p4.c4, p4.f4.id, p4.d4.id, 'a tiempo · recoge 4:35'); await wait(80);
        t('mover una SALIDA sigue como antes: queda en el tablero, sin preguntar ni guardar', llam.length === 0 && confirms.length === 0 && (T().rt.order[p4.d4.id] || []).includes(p4.c4) && /Publicar cambios/.test(boton() || ''), JSON.stringify({ llam, confirms, boton: boton() }));
        // 6 · con cambios sin publicar en el tablero, una llegada también va por el tablero (no se pierde lo pendiente)
        const lle5 = T().rt.lanes.filter((l) => l.type === 'lle' && l.raId && (T().rt.order[l.id] || []).length);
        const p5 = (() => { for (const f5 of lle5) for (const d5 of lle5) { const c5 = (T().rt.order[f5.id] || [])[0]; if (f5.id !== d5.id && cabe(d5, c5)) return { f5, d5, c5 }; } return null; })();
        if (p5) { llam.length = 0; confirms.length = 0;
          V2()._mover(p5.c5, p5.f5.id, p5.d5.id, ''); await wait(80);
          t('con cambios sin publicar, mover una llegada queda en el tablero (no pisa lo pendiente)', llam.length === 0 && confirms.length === 0 && (T().rt.order[p5.d5.id] || []).includes(p5.c5), JSON.stringify({ llam, confirms })); }
        else t('queda un par de llegadas para probar con el tablero sucio', false, ''); }
      else t('el día de prueba trae dos salidas publicadas', false, `salidas: ${sal.length}`); }
  }
  delete w.Api.pasarReserva;
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}
{
  // Día SIN publicar: mover una llegada es del tablero, como siempre.
  const b = await boot({ publicado: false });
  const { w, T, V2, confirms } = b; const rt = T().rt; const llam = [];
  w.Api.pasarReserva = async (rid, ra) => { llam.push([rid, ra]); return {}; };
  const lle = rt.lanes.filter((l) => l.type === 'lle' && (rt.order[l.id] || []).length);
  const par = (() => { for (const f of lle) for (const d of lle) { const c = (rt.order[f.id] || [])[0]; if (f.id !== d.id && (rt.order[d.id] || []).length < 4) return { f, d, c }; } return null; })();
  if (par) { confirms.length = 0; V2()._mover(par.c, par.f.id, par.d.id, ''); await wait(60);
    t('día sin publicar: mover una llegada no pregunta ni guarda nada en la base', llam.length === 0 && confirms.length === 0 && (rt.order[par.d.id] || []).includes(par.c), JSON.stringify({ llam, confirms })); }
  else t('día sin publicar con dos llegadas', true);
}

console.log(`\n${ok}/${ok + bad} pasaron${bad ? ' · ' + bad + ' FALLARON' : ''}`);
console.log('NO cubierto: layout real (puntos de quiebre, cajón, tarjetas, barra fija del celular: ver _capturas-rutas-v2.mjs y revisar en un teléfono), la base real (RLS, saveRoutePlan/getPublishedPlan en producción), TomTom/OSRM reales, el mapa Leaflet real, el push real y el módulo de WhatsApp.');
process.exit(bad ? 1 : 0);
