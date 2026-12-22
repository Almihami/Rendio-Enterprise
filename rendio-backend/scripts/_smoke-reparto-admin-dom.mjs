// «Reparto en vivo» en Asignación (admin-reparto.js DE VERDAD, con index.html y
// el motor reparto-motor.js de verdad) — 0201, 22-dic-2026.
//
// Comprueba:
//   · sin 0201 en la base ({falta}) o con otro día a la vista, el panel NO sale;
//   · el caso del 22-dic: los conductores salen en el orden en que llegan a JMC,
//     hay UNA propuesta con sus dos cambios y el porqué, y la frase lo resume;
//   · «Aplicar» manda SOLO {ra, a} de esa propuesta a admin_reparto_aplicar,
//     refleja el cambio en el tablero (RendioRutasV2.reflejar con el PERFIL del
//     conductor) y avisa; si la base rechaza una vuelta, lo dice;
//   · «Ahora no» la esconde sin llamar a la base;
//   · lo que nadie alcanza sale como «sin solución» con «Ver» (abre la vuelta);
//   · ajustes: se leen, se guardan, y apagar el reparto apaga los cambios automáticos;
//   · plegar, y que no se inventa nada cuando falla la red.
//
// NO cubre: la base (_verify-0201-pglite.mjs), el motor (_test-reparto.mjs), ni
// cómo se ve (jsdom no hace layout: eso se mira en el navegador).
//
//   cd rendio-backend && node scripts/_smoke-reparto-admin-dom.mjs
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';

const APP = new URL('../../rendio-turnos/', import.meta.url).pathname;
const read = (f) => readFileSync(APP + f, 'utf8');
let ok = 0, bad = 0;
const t = (n, c, d) => { if (c) { ok++; console.log('  ✓ ' + n); } else { bad++; console.log('  ✗ ' + n + (d != null && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : '')); } };
const wait = (ms = 25) => new Promise((r) => setTimeout(r, ms));

// ── La foto del 22-dic a las 5:40 a. m. (nombres ficticios) ──────────────────
const AHORA = Date.parse('2026-12-22T05:40:00-05:00');
const en = (min) => new Date(AHORA + min * 60000).toISOString();
const AIR = { lat: 6.17, lng: -75.43 };
const pt = (dLat, dLng = 0) => ({ lat: AIR.lat + dLat, lng: AIR.lng + dLng });
const air = Object.assign({ air: true }, AIR);
const cond = (dp, o = {}) => Object.assign({ dp, perfil: 'P-' + dp, nombre: dp, corto: dp, turno: true, apoyo: false, cupo: 4, placa: 'AAA00' + dp.length, tel: '300', gps: null }, o);
// Como las entrega reparto_vuelta (0201): la salida termina en JMC; la llegada empieza allí.
const base = { dp: null, delegada: false, jefe: true, cedida: false, borrador: false, estado: 'pendiente', inicio: null, limite: null, fin_est: null, pax: 1, quien: '', zona: '', vuelo: null, tomable_desde: null };
const sal = (o) => Object.assign({}, base, { tipo: 'sal', pool: false, ini: pt(0.05), fin: air, dur: 20, jmc_ini: 18, fin_jmc: 0 }, o);
const lle = (o) => Object.assign({}, base, { tipo: 'lle', pool: true, ini: air, fin: pt(0.05), dur: 22, jmc_ini: 0, fin_jmc: 18 }, o);
const foto22 = () => ({
  org: 'ORG', ahora: new Date(AHORA).toISOString(), aeropuerto: AIR,
  cfg: { horizonte: 30, esperaMax: 15, trafico: 1.05 }, modo: { despacho: true, vivo: false, auto: false, toma: true },
  medido: { viajes: 812, conjuntos: 64 },
  conductores: [
    cond('Andres', { gps: Object.assign(pt(0.04), { seg: 40, air: false }) }),
    cond('Bruno', { gps: Object.assign(pt(0.06), { seg: 40, air: false }) }),
  ],
  vueltas: [
    sal({ ra: 'A-0545', dp: 'Andres', t0: en(5), dur: 20, limite: en(45), ini: pt(0.04), jmc_ini: 15, quien: 'Carla' }),
    sal({ ra: 'A-0700', dp: 'Andres', t0: en(80), dur: 42, limite: en(140), ini: pt(0.02, 0.12), jmc_ini: 38, quien: 'Fabi' }),
    sal({ ra: 'B-0600', dp: 'Bruno', t0: en(20), dur: 22, limite: en(80), pax: 3, ini: pt(0.06), jmc_ini: 20, quien: 'Dora, Eva, Gil' }),
    sal({ ra: 'B-0810', dp: 'Bruno', t0: en(150), dur: 45, limite: en(200), pax: 2, ini: pt(-0.05), jmc_ini: 20, quien: 'Hugo, Ines' }),
    lle({ ra: 'L-0600', t0: en(20), dur: 55, pax: 2, fin: pt(0.03, 0.1), fin_jmc: 32, quien: 'Ana, Bea', vuelo: 'AV9314' }),
  ],
});

function boot(opts = {}) {
  const dom = new JSDOM(read('index.html'), { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' + (opts.hash || '#/rutas') });
  const w = dom.window;
  const log = { foto: 0, aplicar: [], reflejar: [], abrirVuelta: [], toasts: [], guardar: [], ajustes: 0, historial: 0, errores: [] };
  w.addEventListener('error', (e) => log.errores.push(e.message));
  // El reloj del navegador de mentira es el de la foto: «hoy» es el 22-dic.
  const RealDate = w.Date;
  w.Date.now = () => AHORA + (opts.corre || 0);
  w.eval(`(() => { const R = Date; const ahora = ${AHORA}; window.Date = class extends R { constructor(...a) { if (a.length) super(...a); else super(ahora); } static now() { return ahora; } }; })();`);
  void RealDate;
  let ajustes = Object.assign({ despacho_activo: true, reparto_vivo: false, reparto_auto_cambios: false, reparto_conductor_toma: true }, opts.ajustes || {});
  w.ApiReparto = {
    fotoJefe: async () => { log.foto++; return typeof opts.foto === 'function' ? opts.foto(log.foto) : (opts.foto || { data: foto22() }); },
    aplicar: async (cambios) => { log.aplicar.push(JSON.parse(JSON.stringify(cambios))); if (opts.aplicar) return opts.aplicar(cambios); return { aplicados: cambios.length, total: cambios.length, detalle: cambios.map((c) => ({ ra: c.ra, ok: true })) }; },
    ajustes: async () => { log.ajustes++; return { data: Object.assign({}, ajustes) }; },
    guardarAjustes: async (c) => { log.guardar.push(Object.assign({}, c)); if (opts.guardarFalla) throw new Error('Solo un jefe puede cambiar esto'); ajustes = Object.assign({}, ajustes, c); return Object.assign({}, ajustes); },
    historial: async () => { log.historial++; return { data: opts.historial || [] }; },
  };
  w.RendioRutasV2 = {
    diaActual: () => opts.dia || '2026-12-22',
    toast: (m) => log.toasts.push(m),
    reflejar: (ra, pid) => { log.reflejar.push([ra, pid]); return opts.reflejar !== false; },
    abrirVuelta: (ra) => { log.abrirVuelta.push(ra); return opts.abre !== false; },
  };
  const doc = w.document;
  // Asignación a la vista (en la app lo hace el router + admin-rutas-v2.js).
  doc.querySelector('[data-panel="routes"]').classList.remove('hidden');
  doc.getElementById('routes-v2').hidden = false;
  w.eval(read('reparto-motor.js'));
  w.eval(read('admin-reparto.js'));
  const $ = (s) => doc.querySelector(s), $$ = (s) => [...doc.querySelectorAll(s)];
  const caja = () => doc.getElementById('rv2-reparto');
  const click = (el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  return { w, doc, log, $, $$, caja, click, txt: () => caja().textContent.replace(/\s+/g, ' ').trim() };
}

console.log('\n── 0201 · El panel solo sale cuando hay de qué hablar ──');
{
  const a = boot({ foto: { falta: true } });
  await a.w.AdminReparto.cargar(); await wait();
  t('el contenedor existe en index.html, dentro de Asignación', !!a.caja() && !!a.caja().closest('#routes-v2'));
  t('sin 0201 en la base ({falta}): el panel no sale', a.caja().hidden === true && a.caja().innerHTML === '');
  const b = boot({ dia: '2026-12-25' });
  await b.w.AdminReparto.cargar(); await wait();
  t('con otro día a la vista: no sale ni lee la base', b.caja().hidden === true && b.log.foto === 0, b.log.foto);
  const c = boot({ foto: { error: new Error('sin red') } });
  await c.w.AdminReparto.cargar(); await wait();
  t('si falla la red y no hay lectura previa: lo dice y no inventa conductores', !c.caja().hidden && /No se pudo leer el reparto/.test(c.txt()) && c.$$('.rp-cond').length === 0, c.txt());
  t('nada rompió la página', a.log.errores.length + b.log.errores.length + c.log.errores.length === 0, [a.log.errores, b.log.errores, c.log.errores]);
}

console.log('\n── El caso del 22-dic a las 5:40 ──');
{
  const a = boot();
  await a.w.AdminReparto.cargar(); await wait();
  t('el panel se ve', a.caja().hidden === false);
  const conds = a.$$('.rp-cond b').map((x) => x.textContent.trim());
  t('conductores en el orden en que llegan a JMC: primero Andres', conds.length === 2 && conds[0] === 'Andres' && conds[1] === 'Bruno', conds);
  t('cada uno dice qué está haciendo y a qué hora está en JMC', a.$$('.rp-cond small').every((x) => x.textContent.trim().length > 5) && /JMC \d+:\d\d/.test(a.$('.rp-cond .rp-cond-h').textContent), a.$$('.rp-cond').map((x) => x.textContent.replace(/\s+/g, ' ')));
  const props = a.$$('.rp-prop');
  t('hay UNA propuesta', props.length === 1, props.length);
  const cambios = a.$$('.rp-prop .rp-cambio');
  t('…con sus dos cambios (la llegada para Andres y la salida de las 7:00 para Bruno)', cambios.length === 2 && /Llegada 6:00 · Ana, Bea/.test(cambios.map((x) => x.textContent).join('|')) && /Salida 7:00 · Fabi/.test(cambios.map((x) => x.textContent).join('|')), cambios.map((x) => x.textContent.replace(/\s+/g, ' ')));
  t('…cada cambio dice a quién pasa', /Andres\s*→\s*Bruno/.test(a.$('.rp-prop').textContent.replace(/\s+/g, ' ')), a.$('.rp-prop').textContent.replace(/\s+/g, ' '));
  t('…y por qué («Para que Andres pueda recoger a Ana, Bea»)', /Para que Andres pueda recoger a Ana, Bea/.test(a.txt()), a.txt());
  t('la frase de arriba resume: 1 cambio propuesto y lo que ahorra o cubre', /1 cambio propuesto/.test(a.$('.rp-frase').textContent) && /(min de espera|con conductor)/.test(a.$('.rp-frase').textContent), a.$('.rp-frase').textContent);
  t('el botón dice cuántos cambios aplica', /Aplicar los 2 cambios/.test(a.$('[data-rp="aplicar"]').textContent), a.$('[data-rp="aplicar"]').textContent);
  t('dice en qué modo está («Solo propone: tú aplicas»)', /Solo propone: tú aplicas/.test(a.$('.rp-modo').textContent));
  t('no hay un «sin solución» repetido para lo que ya está en la propuesta', a.$$('.rp-riesgo').length === 0, a.$$('.rp-riesgo').map((x) => x.textContent));

  a.click(a.$('[data-rp="aplicar"]')); await wait(40);
  const env = a.log.aplicar[0] || [];
  t('«Aplicar» llama UNA vez a la base con {ra, a} de los dos cambios', a.log.aplicar.length === 1 && env.length === 2 && env.every((c) => Object.keys(c).sort().join() === 'a,ra'), a.log.aplicar);
  t('…la llegada va para Andres y la de las 7:00 para Bruno', env.find((c) => c.ra === 'L-0600').a === 'Andres' && env.find((c) => c.ra === 'A-0700').a === 'Bruno', env);
  t('…el tablero abierto lo refleja con el PERFIL del conductor (no un «Publicar» que lo devuelva)', a.log.reflejar.length === 2 && a.log.reflejar.some((r) => r[0] === 'A-0700' && r[1] === 'P-Bruno') && a.log.reflejar.some((r) => r[0] === 'L-0600' && r[1] === 'P-Andres'), a.log.reflejar);
  t('…avisa «Listo: 2 cambios aplicados y avisados»', /Listo: 2 cambios aplicados/.test(a.log.toasts.join('|')), a.log.toasts);
  t('…y vuelve a leer el reparto', a.log.foto >= 2, a.log.foto);
  t('nada rompió la página', a.log.errores.length === 0, a.log.errores);
}

console.log('\n── Cuando la base no deja ──');
{
  const a = boot({ aplicar: (c) => ({ aplicados: 1, total: 2, detalle: [{ ra: c[0].ra, ok: true }, { ra: c[1].ra, ok: false, error: 'Esa vuelta ya arrancó' }] }) });
  await a.w.AdminReparto.cargar(); await wait();
  a.click(a.$('[data-rp="aplicar"]')); await wait(40);
  t('aplica lo que se pudo y dice cuál no y por qué', /1 cambio aplicado; uno no se pudo: Esa vuelta ya arrancó/.test(a.log.toasts.join('|')) && a.log.reflejar.length === 1, a.log.toasts);
  const b = boot({ aplicar: () => { throw new Error('Solo un jefe puede aplicar el reparto'); } });
  await b.w.AdminReparto.cargar(); await wait();
  b.click(b.$('[data-rp="aplicar"]')); await wait(40);
  t('si la base lo rechaza todo: dice el motivo y no refleja nada', /No se aplicó: Solo un jefe/.test(b.log.toasts.join('|')) && b.log.reflejar.length === 0, b.log.toasts);
  t('…y el botón vuelve a quedar disponible', !!b.$('[data-rp="aplicar"]') && !b.$('[data-rp="aplicar"]').disabled);
}

console.log('\n── «Ahora no» y plegar ──');
{
  const a = boot();
  await a.w.AdminReparto.cargar(); await wait();
  a.click(a.$('[data-rp="nomas"]')); await wait();
  t('«Ahora no» quita la propuesta sin llamar a la base', a.$$('.rp-prop').length === 0 && a.log.aplicar.length === 0);
  await a.w.AdminReparto.cargar(); await wait();
  t('…y no vuelve al refrescar (media hora)', a.$$('.rp-prop').length === 0);
  t('…pero lo que queda en riesgo sí se ve, con «Ver»', a.$$('.rp-riesgo').length >= 1 && !!a.$('.rp-riesgo [data-rp="ver"]'), a.txt());
  a.click(a.$('.rp-riesgo [data-rp="ver"]')); await wait();
  t('«Ver» abre esa vuelta en el tablero', a.log.abrirVuelta.length === 1 && !!a.log.abrirVuelta[0], a.log.abrirVuelta);
  a.click(a.$('[data-rp="plegar"]')); await wait();
  t('plegar esconde el cuerpo y deja la frase', a.$('#rp-cuerpo').hidden === true && a.$('[data-rp="plegar"]').getAttribute('aria-expanded') === 'false' && !!a.$('.rp-frase'));
  a.click(a.$('[data-rp="plegar"]')); await wait();
  t('…y vuelve a abrir', a.$('#rp-cuerpo').hidden === false);
}

console.log('\n── Nadie alcanza: lo decide un jefe ──');
{
  const f = foto22(); f.conductores = []; f.vueltas = [f.vueltas[4]];
  const a = boot({ foto: { data: f } });
  await a.w.AdminReparto.cargar(); await wait();
  t('sin conductores: lo dice', /No hay conductores en turno/.test(a.txt()), a.txt());
  t('la llegada sale como «ningún conductor la alcanza», con «Delegar o cambiar la hora»', /Llegada de 6:00 · Ana, Bea: ningún conductor la alcanza/.test(a.txt()) && !!a.$('.rp-apuro [data-rp="ver"]'), a.txt());
  t('la frase pide decidir', /1 vuelta necesita que decidas/.test(a.$('.rp-frase').textContent) && a.caja().classList.contains('t-riesgo'), a.$('.rp-frase').textContent);
  a.click(a.$('.rp-apuro [data-rp="ver"]')); await wait();
  t('«Delegar o cambiar la hora» abre esa vuelta en el tablero', a.log.abrirVuelta[0] === 'L-0600', a.log.abrirVuelta);
  t('no ofrece «Aplicar» (no hay a quién)', !a.$('[data-rp="aplicar"]'));
}

console.log('\n── El 22-dic con los tiempos REALES: no hay cruce gratis, decide el jefe ──');
{
  // Las duraciones que midió la base esa mañana (gente ficticia). La salida de las 7:00 es
  // lejos y llega a JMC casi sobre la presentación: quitársela a Andres la hace llegar tarde.
  const P = { olivar: { lat: 6.1634, lng: -75.3747 }, marinilla: { lat: 6.1908, lng: -75.3285 }, carmen: { lat: 6.0837, lng: -75.3341 }, r39: { lat: 6.176, lng: -75.39 }, alegria: { lat: 6.15, lng: -75.38 }, cambulo: { lat: 6.152, lng: -75.376 } };
  const J = { lat: 6.1715, lng: -75.427 }, enJ = Object.assign({ air: true }, J);
  const f = { org: 'ORG', ahora: new Date(AHORA).toISOString(), aeropuerto: J, cfg: { horizonte: 30, esperaMax: 15, trafico: 1.05, factorJmc: 0.8 },
    modo: { despacho: true, vivo: true, auto: false, toma: true }, medido: { viajes: 943, conjuntos: 48 },
    conductores: [cond('Andres'), cond('Bruno', { gps: { lat: 6.1542, lng: -75.3889, seg: 10, air: false } })],
    vueltas: [
      sal({ ra: 'A-prev', dp: 'Andres', estado: 'hecha', t0: en(-75), fin_est: en(-47), dur: 25, ini: P.olivar, fin: enJ, jmc_ini: 22 }),
      sal({ ra: 'S-0545', dp: 'Andres', t0: en(5), limite: en(45), dur: 15.2, jmc_ini: 14.4, ini: P.r39, fin: enJ, quien: 'Lau' }),
      sal({ ra: 'S-0600', dp: 'Bruno', t0: en(20), limite: en(80), dur: 38.8, jmc_ini: 23.3, ini: P.olivar, fin: enJ, pax: 3, quien: 'Juli, Juan, Tati' }),
      lle({ ra: 'L-0600', t0: en(20), dur: 39.6, fin_jmc: 42.2, ini: enJ, fin: P.marinilla, pax: 2, quien: 'Ana, Bea' }),
      sal({ ra: 'S-0700', dp: 'Andres', t0: en(80), limite: en(140), dur: 43.6, jmc_ini: 41.8, ini: P.carmen, fin: enJ, quien: 'Fabi' }),
      sal({ ra: 'S-0810', dp: 'Bruno', t0: en(150), limite: en(200), dur: 43.4, jmc_ini: 20.8, ini: P.alegria, fin: enJ, pax: 2, quien: 'Dani, Leo' }),
      lle({ ra: 'L-0821', dp: 'Andres', t0: en(161), dur: 16.3, fin_jmc: 15.1, ini: enJ, fin: P.cambulo, quien: 'Cata' }),
    ] };
  const a = boot({ foto: { data: f } });
  await a.w.AdminReparto.cargar(); await wait();
  t('los conductores dicen a dónde van («Va por la salida de 5:45»)', /Va por la salida de 5:45/.test(a.$$('.rp-cond small')[0].textContent), a.$$('.rp-cond small').map((x) => x.textContent));
  t('no se propone ningún cruce (costaría una presentación)', a.$$('.rp-prop').length === 0, a.$$('.rp-prop').map((x) => x.textContent.replace(/\s+/g, ' ')));
  const ap = a.$$('.rp-apuro');
  t('la llegada sale en «Necesitan que decidas», diciendo quién llega primero y cuánto esperan', ap.length === 1 && /Ana, Bea \(6:00\): el que llega primero es Bruno, a las 6:4\d — esperarían 4\d min/.test(ap[0].textContent), ap.map((x) => x.textContent.replace(/\s+/g, ' ')));
  const op = a.$('.rp-apuro .rp-op');
  t('…con la otra opción y LO QUE CUESTA: con Andres esperan menos, pero la salida de 7:00 llega tarde a presentarse', !!op && /Con Andres esperan \d+ min/.test(op.textContent) && /la salida de 7:00 \(Fabi\)/.test(op.textContent) && /después de la presentación/.test(op.textContent), op && op.textContent.replace(/\s+/g, ' '));
  t('…esa opción se marca como que cuesta (no es el botón principal)', op.classList.contains('is-cuesta') && !op.querySelector('.rp-btn--cta'));
  t('…y tres salidas: dejarla con Bruno, dársela a Andres, o delegar', /Dejarla con Bruno/.test(ap[0].textContent) && /Dársela a Andres/.test(ap[0].textContent) && /Delegar o cambiar la hora/.test(ap[0].textContent));
  t('la frase de arriba: «1 vuelta necesita que decidas»', /1 vuelta necesita que decidas/.test(a.$('.rp-frase').textContent));
  t('dice que el sistema reparte las llegadas y los cambios los decide el jefe', /El sistema reparte las llegadas · los cambios los decides tú/.test(a.$('.rp-modo').textContent), a.$('.rp-modo').textContent);
  a.click(a.$('.rp-apuro [data-rp="apuro"][data-i="-1"]')); await wait(40);
  t('«Dejarla con Bruno» asigna SOLO esa llegada a Bruno', a.log.aplicar.length === 1 && JSON.stringify(a.log.aplicar[0]) === JSON.stringify([{ ra: 'L-0600', a: 'Bruno' }]), a.log.aplicar);
  // Ya decidió: la foto que vuelve trae la llegada con Bruno (siguen esperando), pero no se le vuelve a pedir.
  f.vueltas.find((v) => v.ra === 'L-0600').dp = 'Bruno';
  await a.w.AdminReparto.cargar(); await wait(40);
  t('lo que el jefe ya decidió no se le vuelve a pedir: sale de «Necesitan que decidas»', a.$$('.rp-apuro').length === 0 && !/necesita que decidas/.test(a.$('.rp-frase').textContent), a.$('.rp-frase').textContent);
  t('…y queda abajo, en «Para revisar», con su espera', /Para revisar/.test(a.txt()) && /Ana, Bea/.test(a.txt()), a.txt().slice(0, 500));
  const c2 = boot({ foto: { data: f } });
  await c2.w.AdminReparto.cargar(); await wait();
  t('si la llegada YA la tiene Bruno y nadie ha decidido: se ofrece «Entendido, la dejo con Bruno»', c2.$$('.rp-apuro').length === 1 && !!c2.$('.rp-apuro [data-rp="apuro-ok"]') && !c2.$('.rp-apuro [data-rp="apuro"][data-i="-1"]'), c2.$$('.rp-apuro').map((x) => x.textContent.replace(/\s+/g, ' ')));
  c2.click(c2.$('.rp-apuro [data-rp="apuro-ok"]')); await wait(20);
  t('«Entendido» la quita de arriba sin tocar la base', c2.$$('.rp-apuro').length === 0 && c2.log.aplicar.length === 0);
  f.vueltas.find((v) => v.ra === 'L-0600').dp = null;
  const b = boot({ foto: { data: f } });
  await b.w.AdminReparto.cargar(); await wait();
  b.click(b.$('.rp-apuro [data-rp="apuro"][data-i="0"]')); await wait(40);
  t('«Dársela a Andres» manda esa llegada a Andres (y lo que haya que mover con ella)', b.log.aplicar.length === 1 && b.log.aplicar[0].some((c) => c.ra === 'L-0600' && c.a === 'Andres'), b.log.aplicar);
}

console.log('\n── Todo a tiempo ──');
{
  const f = foto22(); f.vueltas = [f.vueltas[0]];
  const a = boot({ foto: { data: f } });
  await a.w.AdminReparto.cargar(); await wait();
  t('sin propuestas ni riesgos: «Todo va a tiempo»', /Todo va a tiempo/.test(a.$('.rp-frase').textContent) && a.caja().classList.contains('t-ok') && a.$$('.rp-prop').length === 0, a.$('.rp-frase').textContent);
}

console.log('\n── Ajustes del reparto ──');
{
  const a = boot({ ajustes: { reparto_vivo: true, reparto_auto_cambios: true } });
  await a.w.AdminReparto.cargar(); await wait();
  a.click(a.$('[data-rp="ajustes"]')); await wait(40);
  const chk = (k) => a.$(`[data-rp="ajuste"][data-k="${k}"]`);
  t('abre los tres interruptores con lo que hay en la base', a.log.ajustes === 1 && chk('reparto_vivo').checked && chk('reparto_auto_cambios').checked && chk('reparto_conductor_toma').checked);
  t('dice de cuántos viajes medidos salen los tiempos', /812 viajes medidos/.test(a.txt()), a.txt());
  const v = chk('reparto_vivo'); v.checked = false; v.dispatchEvent(new a.w.Event('change', { bubbles: true })); await wait(40);
  t('apagar el reparto apaga también los cambios automáticos', a.log.guardar.length === 1 && a.log.guardar[0].reparto_vivo === false && a.log.guardar[0].reparto_auto_cambios === false, a.log.guardar);
  t('…y «aplica los cambios» queda sin poder encenderse', chk('reparto_auto_cambios').disabled === true && chk('reparto_auto_cambios').checked === false);
  t('…avisa que guardó', /Ajuste guardado/.test(a.log.toasts.join('|')), a.log.toasts);

  const b = boot({ ajustes: { despacho_activo: false } });
  await b.w.AdminReparto.cargar(); await wait();
  b.click(b.$('[data-rp="ajustes"]')); await wait(40);
  t('con el reparto automático apagado en Ajustes: las dos primeras no se pueden encender y lo explica',
    b.$('[data-rp="ajuste"][data-k="reparto_vivo"]').disabled && b.$('[data-rp="ajuste"][data-k="reparto_auto_cambios"]').disabled && !b.$('[data-rp="ajuste"][data-k="reparto_conductor_toma"]').disabled && /está apagado en Ajustes/.test(b.txt()), b.txt());

  const c = boot({ guardarFalla: true });
  await c.w.AdminReparto.cargar(); await wait();
  c.click(c.$('[data-rp="ajustes"]')); await wait(40);
  const t3 = c.$('[data-rp="ajuste"][data-k="reparto_conductor_toma"]'); t3.checked = false; t3.dispatchEvent(new c.w.Event('change', { bubbles: true })); await wait(40);
  t('si no se puede guardar: dice por qué y el interruptor vuelve a como está en la base', /No se guardó: Solo un jefe/.test(c.log.toasts.join('|')) && c.$('[data-rp="ajuste"][data-k="reparto_conductor_toma"]').checked === true, c.log.toasts);
}

console.log('\n── El rastro de quién cambió qué ──');
{
  const a = boot({ historial: [
    { id: 1, route_assignment_id: 'A-0700', direction: 'home_to_airport', planned_start_at: en(80), from_driver: 'Andres', to_driver: 'Bruno', origen: 'propuesta', created_at: en(-3) },
    { id: 2, route_assignment_id: 'L-0600', direction: 'airport_to_home', planned_start_at: en(20), from_driver: null, to_driver: 'Andres', origen: 'conductor', created_at: en(-2) },
  ] });
  await a.w.AdminReparto.cargar(); await wait();
  a.click(a.$('[data-rp="historial"]')); await wait(40);
  const filas = a.$$('.rp-hist li').map((x) => x.textContent.replace(/\s+/g, ' ').trim());
  t('abre los cambios de conductor de hoy', a.log.historial === 1 && filas.length === 2, filas);
  t('…cada uno dice la vuelta, de quién a quién y quién lo hizo', /Salida de las 7:00: Andres → Bruno/.test(filas[0]) && /propuesta aplicada/.test(filas[0]) && /Llegada de las 6:00: sin conductor → Andres/.test(filas[1]) && /un conductor/.test(filas[1]), filas);
}

console.log('\n── El aviso «💡» abre el panel ──');
{
  const a = boot();
  await a.w.AdminReparto.cargar(); await wait();
  a.click(a.$('[data-rp="plegar"]')); await wait();
  let bajo = 0; a.caja().scrollIntoView = () => { bajo++; };
  await a.w.AdminReparto.abrir(); await wait();
  t('AdminReparto.abrir() lo despliega, lo refresca y lo trae a la vista', a.$('#rp-cuerpo').hidden === false && bajo === 1 && a.log.foto >= 2, [bajo, a.log.foto]);
  const core = read('core.js');
  t('core.js lo llama con #/rutas?reparto=1', /params\.get\('reparto'\)/.test(core) && /AdminReparto\.abrir\(\)/.test(core));
  t('la base manda ese enlace en el aviso de la propuesta', /#\/rutas\?reparto=1/.test(readFileSync(new URL('../supabase/migrations/0201_reparto_en_vivo.sql', import.meta.url), 'utf8')));
}

console.log('\n── En la app ──');
{
  const html = read('index.html'), sw = read('sw.js');
  const pos = (s) => html.indexOf(s);
  t('index.html carga el motor y la API antes del panel', pos('src="reparto-motor.js"') > 0 && pos('src="api-reparto.js"') > pos('src="reparto-motor.js"') && pos('src="admin-reparto.js"') > pos('src="api-reparto.js"'));
  t('…el panel después del tablero (usa RendioRutasV2)', pos('src="admin-reparto.js"') > pos('src="admin-rutas-v2.js"'));
  t('…y su hoja de estilos', /href="admin-reparto\.css"/.test(html));
  t('el service worker guarda los cuatro archivos', ['/reparto-motor.js', '/api-reparto.js', '/admin-reparto.js', '/admin-reparto.css'].every((f) => sw.includes(`'${f}'`)));
  const js = read('admin-reparto.js');
  t('el panel no usa diálogos nativos', !/window\.confirm|window\.alert|\bconfirm\(|\balert\(|prompt\(/.test(js));
  t('el panel no decide: usa el motor compartido', /RendioReparto\.planear/.test(js) && !/haversine|kmh/.test(js));
}

console.log(bad ? `\n${bad} fallaron, ${ok} bien` : `\n✓ ${ok} comprobaciones del panel de reparto`);
process.exit(bad ? 1 : 0);
