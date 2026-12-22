// FIX-rendio-orden-ruta-21dic · prueba jsdom de la fila «La armó el sistema» y de la hoja
// «Cambiar hora» (SW v311): «Deben estar» en JMC, quién se presenta antes, subir/bajar, aviso antes
// de guardar con el caso real (presentaciones 16:50, 17:00, 17:02 y «Deben estar» 17:05), el texto de
// después de guardar con la respuesta real de la base (`tarde` con holgura negativa, cero o positiva)
// y la respuesta con o sin `orden`/`tarde` (función vieja = sin esos campos).
//
// Mismo estilo y mismos fixtures que _smoke-ruta-julian-dom.mjs. Sin rutas de esta máquina.
//   cd rendio-backend && node scripts/smoke-hora-orden-dom.test.mjs     (necesita `jsdom` instalado)
process.env.TZ = 'America/Bogota';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('../../rendio-turnos/', import.meta.url)).replace(/\\/g, '/');
const FIX = fileURLToPath(new URL('./fixtures/', import.meta.url)).replace(/\\/g, '/');
const read = (f) => readFileSync(APP + f, 'utf8');
let ok = 0, bad = 0;
const t = (n, c, d) => { if (c) { ok++; console.log('  ✓ ' + n); } else { bad++; console.log('  ✗ ' + n + (d != null && d !== '' ? ' → ' + d : '')); } };
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : null);
const DAY = '2026-10-12';
const at = (hm) => `${DAY}T${hm}:00-05:00`;

// La ruta del caso: la armó el sistema, 3 personas, con las horas que dejó el guardado de las 13:00.
const NOMBRES = { rH: 'Alejandra Romero Mejía', rM: 'Javier Gomez Neira', rN: 'Lina Correa Arroyave' };
const PRES = { rH: '17:00', rM: '17:02', rN: '16:50' };
const sola = () => ({ id: 'ra-sola', type: 'sal', status: 'planned', startAt: at('16:00'), deadlineAt: at('17:05'), pool: true, autoCreated: true, paraTomar: false, manualDay: DAY,
  vehicleId: null, planCar: null, carro: 'Carro', placa: null, cap: 4, driverProfileId: null, conductor: 'Sin conductor', delegated: false, atendidas: [],
  pendientes: [['H', 'Alejandra Romero Mejía', '16:00'], ['M', 'Javier Gomez Neira', '16:15'], ['N', 'Lina Correa Arroyave', '16:30']]
    .map(([k, name, hm], i) => ({ stopId: 'st-' + k, rid: 'res-' + k, order: i + 1, status: 'pending', etaAt: at(hm), name })) });

async function boot() {
  const dom = new JSDOM(read('index.html'), { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' });
  const w = dom.window;
  const errors = [];
  w.console.error = (...a) => { errors.push(a.map((x) => (x && x.message) || String(x)).join(' ')); };
  w.addEventListener('error', (e) => errors.push(e.message));
  w.RENDIO_CONFIG = {};
  w.state = { settings: { route_traffic_factor: 1 }, profile: { id: 'jefe', role: 'admin' } };
  w.toast = () => {};
  w.confirm = () => true;
  w.escapeHtml = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  w.$ = (s) => w.document.querySelector(s); w.$$ = (s) => w.document.querySelectorAll(s);
  w.fetch = async () => { throw new Error('sin red'); };
  w.eval(readFileSync(FIX + 'fake-leaflet.js', 'utf8'));
  w.eval(readFileSync(FIX + 'rutas-v2-dia.js', 'utf8'));
  w.RV2Fixture.instalarFetch(w);
  w.Api = {};
  const log = w.RV2Fixture.instalar(w.Api, { publicado: true });
  // Las tres personas del caso, con su presentación.
  const plan0 = w.Api.listRoutePlanning;
  w.Api.listRoutePlanning = async (tipo, day) => {
    const r = await plan0(tipo, day);
    if (r) Object.keys(NOMBRES).forEach((k) => { if (r.aux[k]) { r.aux[k].n = NOMBRES[k]; r.aux[k].dl = PRES[k]; r.aux[k].type = 'sal'; } });
    return r;
  };
  const vs = w.RV2Fixture.vueltas().filter((v) => !v.pendientes.some((x) => ['res-H', 'res-M', 'res-N'].includes(x.rid)));
  vs.push(sola());
  w.Api.getPublishedPlan = async () => ({ vueltas: vs, publicado: true });
  const llam = [];
  w.__resp = null;   // lo que contesta la base; null = la función vieja ({ notified })
  w.Api.adminManualRouteSetTimes = async (id, args) => {
    llam.push([id, JSON.parse(JSON.stringify(args))]);
    const v = vs.find((x) => x.id === id);
    // Lo que hace la base nueva (0200): pone las horas y renumera por hora. La vieja solo pone las horas.
    (args.stops || []).forEach((s) => { const p = v.pendientes.find((x) => x.stopId === s.stop_id); if (p) p.etaAt = s.at; });
    if (args.deadline) v.deadlineAt = args.deadline;
    if (w.__renumera) { v.pendientes.sort((a, b) => Date.parse(a.etaAt) - Date.parse(b.etaAt)); v.pendientes.forEach((p, i) => { p.order = i + 1; }); }
    return typeof w.__resp === 'function' ? w.__resp(v) : (w.__resp || { notified: 3 });
  };
  w.Api.setVueltaDriver = async () => ({});
  w.eval(read('admin-consola.js') + '\n' + read('admin-rutas.js') + '\n' + read('admin-rutas-v2.js') + '\n' + read('admin-ruta-julian.js') +
    '\n;window.__T = { rt, renderRoutes, rtLoad };');
  w.document.querySelector('section[data-panel="routes"]').classList.remove('hidden');
  const q = (s) => w.document.querySelector(s);
  const qa = (s) => [...w.document.querySelectorAll(s)];
  const click = (el) => { if (!el) throw new Error('no existe el elemento'); el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true })); };
  await w.__T.renderRoutes();
  await wait(60);
  return { w, log, llam, vs, errors, q, qa, click, V2: () => w.RendioRutasV2, toast: () => txt(q('#rv2-toast')) };
}

const B = await boot();
const { w, q, qa, click, llam, vs, errors } = B;
const fila = () => q('#rv2-list .rv2-row--sola');
const ins = () => qa('#rv2-sheet .rj-h-in');
// 22-dic-2026 (Asignación limpia): «Cambiar hora» ya no es un botón de la tarjeta (a la
// vista queda el conductor); va en la hoja «⋯» de la fila. Es el mismo botón data-rj-hora.
const abrirHora = async () => { click(fila().querySelector('[data-act="masfila"]')); await wait(20); click(q('#rv2-sheet [data-rj-hora]')); await wait(30); };
const poner = (el, v) => { el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); };
const orden = () => qa('#rv2-sheet .rj-h-row .rj-h-p span').map((s) => (txt(s) || '').split(' ')[0]);
const chips = () => qa('#rv2-list .rv2-row--sola .rv2-p .nm').map((n) => txt(n).split(' ')[0]);

console.log('\n── 1 · La fila de la ruta del sistema ──');
{
  t('la fila existe, es del sistema y está «Para tomar»', !!fila() && /La armó el sistema/.test(txt(fila())) && /Para tomar · nadie la ha tomado/.test(txt(fila())), fila() && txt(fila()));
  t('dice la hora y el «Deben estar» en JMC: «16:00 → 17:05», «Recoge → deben estar en JMC»', /16:00 → 17:05/.test(txt(fila().querySelector('.when'))) && /Recoge → deben estar en JMC/.test(txt(fila().querySelector('.when'))) && !/la ruta llega/.test(txt(fila())), txt(fila().querySelector('.when')));
  const w1 = txt(fila().querySelector('.when'));
  t('«Lina se presenta 16:50 · deben estar 17:05»', /Lina se presenta 16:50 · deben estar 17:05/.test(w1), w1);
  t('«Alejandra se presenta 17:00…» y «Javier se presenta 17:02…» también (llega 5 y 3 min después)', /Alejandra se presenta 17:00 · deben estar 17:05/.test(w1) && /Javier se presenta 17:02 · deben estar 17:05/.test(w1), w1);
  t('la presentación de cada quien sigue ahí («Presentación»: 16:50, 17:00, 17:02)', /Presentación.*16:50.*17:00.*17:02/.test(w1), w1);
  const hora = txt(fila().closest('.rv2-gwrap').querySelector('.rv2-hour'));
  t('la fila va marcada en riesgo (borde rojo) y el grupo de las 16:00 dice «con aviso»', fila().dataset.s === 'risk' && /1 con aviso/.test(hora), fila().dataset.s + ' · ' + hora);
  t('la etiqueta explica la regla: el que entra de último se recoge de primero', /el que llega de último se recoge de primero, para no moverle la hora a los demás/.test(fila().querySelector('.rj-tag').getAttribute('title')));
  t('…y una línea visible lo dice (la tarjeta tiene más de una persona)', /se recoge de primero: no le mueve la hora a los demás/.test(txt(fila().querySelector('.rj-regla'))));
  t('el orden de las fichas es el de la base: Alejandra, Javier, Lina', chips().join() === 'Alejandra,Javier,Lina', chips().join());
}

console.log('\n── 2 · La hoja «Cambiar hora» ──');
{
  await abrirHora();
  t('una hora por persona en orden de hora, y el «Deben estar»: 16:00, 16:15, 16:30, 17:05', ins().map((x) => x.value).join() === '16:00,16:15,16:30,17:05', ins().map((x) => x.value).join());
  t('cada persona con su presentación («se presenta 16:50» para Lina)', /Lina Correa Arroyave\s*se presenta 16:50/.test(txt(q('#rv2-sheet'))) && /Alejandra Romero Mejía\s*se presenta 17:00/.test(txt(q('#rv2-sheet'))) && /Javier Gomez Neira\s*se presenta 17:02/.test(txt(q('#rv2-sheet'))), txt(q('#rv2-sheet')));
  t('dice que el orden de recogida es el de las horas', /El orden de recogida es el de las horas/.test(txt(q('#rj-h-orden'))));
  t('«Subir» de la primera y «Bajar» de la última están apagados', q('#rv2-sheet .rj-h-row:first-child [data-rj="sube"]').disabled && q('#rv2-sheet .rj-h-row:last-child [data-rj="baja"]').disabled);
  t('el aviso no se ve todavía', q('#rj-h-aviso').hidden);

  // El caso real: guardar tal cual → avisa quién y pide confirmación.
  click(q('#rv2-sheet [data-rj="hora-ok"]')); await wait(30);
  const av = txt(q('#rj-h-aviso'));
  t('al guardar tal cual NO llama a la base: muestra el aviso', !q('#rj-h-aviso').hidden && llam.length === 0, av);
  t('…dice quién: Lina (15 min), Alejandra (5), Javier (3), con la llegada 17:05', /Lina se presenta 16:50 · deben estar 17:05 \(15 min después\)/.test(av) && /Alejandra se presenta 17:00 · deben estar 17:05 \(5 min después\)/.test(av) && /Javier se presenta 17:02 · deben estar 17:05 \(3 min después\)/.test(av), av);
  t('…el encabezado y las líneas lo llaman «Deben estar», no «la ruta llega»', /Con «Deben estar» a las 17:05, alguien se presenta antes/.test(av) && !/la ruta llega/.test(av), av);
  t('…Lina primero (la que más pierde)', av.indexOf('Lina') < av.indexOf('Alejandra') && av.indexOf('Alejandra') < av.indexOf('Javier'), av);
  t('…y el botón pasa a «Guardar de todos modos»', txt(q('#rv2-sheet [data-rj="hora-ok"]')) === 'Guardar de todos modos');
  // Corregir: se quita el aviso y se puede seguir editando.
  click(q('#rv2-sheet [data-rj="hora-corregir"]')); await wait(10);
  t('«Corregir» esconde el aviso y devuelve «Guardar y avisar»', q('#rj-h-aviso').hidden && txt(q('#rv2-sheet [data-rj="hora-ok"]')) === 'Guardar y avisar' && !q('#rv2-sheet').hidden);

  // Subir a Lina dos veces: cambia su hora con la de la vecina y su fila sube.
  click(q('#rv2-sheet .rj-h-row:nth-child(3) [data-rj="sube"]')); await wait(10);
  t('subir a Lina una vez: Alejandra 16:00, Lina 16:15, Javier 16:30', orden().join() === 'Alejandra,Lina,Javier' && ins().map((x) => x.value).slice(0, 3).join() === '16:00,16:15,16:30', orden().join() + ' · ' + ins().map((x) => x.value).join());
  click(q('#rv2-sheet .rj-h-row:nth-child(2) [data-rj="sube"]')); await wait(10);
  t('subirla otra vez: Lina 16:00, Alejandra 16:15, Javier 16:30', orden().join() === 'Lina,Alejandra,Javier' && ins().map((x) => x.value).slice(0, 3).join() === '16:00,16:15,16:30', orden().join() + ' · ' + ins().map((x) => x.value).join());
  t('«Subir» de la primera queda apagado; los botones siguen a su persona', q('#rv2-sheet .rj-h-row:first-child [data-rj="sube"]').disabled && !q('#rv2-sheet .rj-h-row:first-child [data-rj="baja"]').disabled);
  click(q('#rv2-sheet .rj-h-row:nth-child(1) [data-rj="baja"]')); await wait(10);
  t('bajar a Lina: vuelve Alejandra, Lina, Javier', orden().join() === 'Alejandra,Lina,Javier', orden().join());
  click(q('#rv2-sheet .rj-h-row:nth-child(2) [data-rj="sube"]')); await wait(10);
  // Lo que de verdad quiere el jefe: Lina 16:00, Alejandra 16:15, Javier 16:30 y la llegada a las 16:50.
  poner(ins()[3], '16:50');
  click(q('#rv2-sheet [data-rj="hora-ok"]')); await wait(60);
  t('con «Deben estar» 16:50 (no pasa de ninguna presentación) guarda de una vez, sin aviso', llam.length === 1, JSON.stringify(llam));
  const [id, a] = llam[0] || [];
  t('manda esa vuelta con las paradas en el nuevo orden y sus horas, y el «Deben estar»', id === 'ra-sola' && JSON.stringify(a) === JSON.stringify({ stops: [{ stop_id: 'st-N', at: at('16:00') }, { stop_id: 'st-H', at: at('16:15') }, { stop_id: 'st-M', at: at('16:30') }], deadline: at('16:50') }), JSON.stringify(a));
  // Función vieja: contesta sin orden/llegada/tarde. No falla y avisa que el orden de la lista no cambió.
  t('con la función vieja (sin `orden` ni `tarde`): no falla, avisa que falta la 0200 y se cierra la hoja', q('#rv2-sheet').hidden && /falta la actualización 0200/.test(B.toast()) && errors.length === 0, B.toast() + ' · ' + errors.join('|'));
  await wait(120);
  t('…y la lista se volvió a leer: la base vieja no renumeró, así que las fichas siguen en su orden (Alejandra, Javier, Lina)', chips().join() === 'Alejandra,Javier,Lina', chips().join());
}

console.log('\n── 3 · Con la base nueva (0200): orden y `tarde` ──');
{
  w.__renumera = true;
  // Otra vez 16:00, 16:15, 16:30 con 17:05 para ver el aviso de la base.
  const s = vs.find((v) => v.id === 'ra-sola');
  s.deadlineAt = at('17:05');
  [['H', '16:00', 1], ['M', '16:15', 2], ['N', '16:30', 3]].forEach(([k, hm, o]) => { const p = s.pendientes.find((x) => x.stopId === 'st-' + k); p.etaAt = at(hm); p.order = o; });
  s.pendientes.sort((a, b) => a.order - b.order);
  await B.V2().cargarDia(DAY); await wait(80);
  await abrirHora();
  const antes = llam.length;
  click(q('#rv2-sheet .rj-h-row:nth-child(3) [data-rj="sube"]')); click(q('#rv2-sheet .rj-h-row:nth-child(2) [data-rj="sube"]')); await wait(10);
  click(q('#rv2-sheet [data-rj="hora-ok"]')); await wait(20);
  t('con «Deben estar» 17:05 y los tres con presentación antes: pide confirmación', !q('#rj-h-aviso').hidden && llam.length === antes);
  // La respuesta REAL de la base en el caso (QA, caso E): Lina −4, Alejandra +6, Javier +8 (llegada 16:54, colchón 10).
  w.__resp = () => ({ id: 'ra-sola', notified: 3, driver_notified: false, orden: [{ stop_id: 'st-N', stop_order: 1 }, { stop_id: 'st-H', stop_order: 2 }, { stop_id: 'st-M', stop_order: 3 }],
    llegada: at('16:54'), tarde: [
      { stop_id: 'st-H', nombre: 'Alejandra', presentacion: at('17:00'), llegada: at('16:54'), holgura_min: 6 },
      { stop_id: 'st-N', nombre: 'Lina', presentacion: at('16:50'), llegada: at('16:54'), holgura_min: -4 },
      { stop_id: 'st-M', nombre: 'Javier', presentacion: at('17:02'), llegada: at('16:54'), holgura_min: 8 }] });
  click(q('#rv2-sheet [data-rj="hora-ok"]')); await wait(150);
  t('«Guardar de todos modos» guarda', llam.length === antes + 1);
  const tt = B.toast();
  t('con la respuesta real: solo Lina sale «después de su presentación»: «Lina llega 4 min después de su presentación (16:50)»', /Lina llega 4 min después de su presentación \(16:50\)/.test(tt), tt);
  t('Alejandra y Javier (holgura +6 y +8) salen «a tiempo, con solo N min de margen»', /Alejandra llega a tiempo, con solo 6 min de margen \(17:00\)/.test(tt) && /Javier llega a tiempo, con solo 8 min de margen \(17:02\)/.test(tt), tt);
  t('H-1: nadie con holgura cero o positiva sale como «después de su presentación»', !/(Alejandra|Javier) llega \d+ min después/.test(tt) && (tt.match(/después de su presentación/g) || []).length === 1, tt);
  t('…y Lina va primero en el aviso (la única tarde)', tt.indexOf('Lina') < tt.indexOf('Alejandra') && tt.indexOf('Alejandra') < tt.indexOf('Javier'), tt);
  t('no dice «falta la 0200» (la base sí devolvió el orden)', !/falta la actualización 0200/.test(B.toast()));
  t('la lista queda pintada en el orden nuevo (Lina, Alejandra, Javier), releída de la base', chips().join() === 'Lina,Alejandra,Javier', chips().join());
  const w3 = txt(fila().querySelector('.when'));
  t('y la fila lee la hora del primero: «16:00 → 17:05»', /16:00 → 17:05/.test(w3), w3);
  // `tarde` vacía, sin reordenar: mensaje normal.
  w.__resp = { notified: 3, tarde: [] };
  await abrirHora();
  poner(ins()[3], '16:45');
  click(q('#rv2-sheet [data-rj="hora-ok"]')); await wait(150);
  t('sin nadie tarde: el aviso normal, sin nada de más', /horas cambiadas|ahora a las/.test(B.toast()) && !/después de su presentación/.test(B.toast()) && !/0200/.test(B.toast()), B.toast());
  t('sin errores de script', errors.length === 0, errors.join(' | '));
}

console.log('\n── 3b · Holgura cero y sin número ──');
{
  w.__resp = { notified: 3, tarde: [{ stop_id: 'st-H', nombre: 'Alejandra', presentacion: at('17:00'), holgura_min: 0 }, { stop_id: 'st-M', nombre: 'Javier', presentacion: at('17:02') }] };
  const s = vs.find((v) => v.id === 'ra-sola'); s.deadlineAt = at('16:45');
  await B.V2().cargarDia(DAY); await wait(80);
  await abrirHora();
  poner(ins()[3], '16:40');
  click(q('#rv2-sheet [data-rj="hora-ok"]')); await wait(150);
  const t0 = B.toast();
  t('holgura 0: «llega a tiempo, con solo 0 min de margen», no «después»', /Alejandra llega a tiempo, con solo 0 min de margen \(17:00\)/.test(t0) && !/después de su presentación/.test(t0), t0);
  t('sin número en holgura_min: no inventa minutos, dice que revise la presentación', /Javier: revisa su presentación \(17:02\)/.test(t0) && !/Javier llega/.test(t0), t0);
  t('sin errores de script', errors.length === 0, errors.join(' | '));
}

console.log('\n── 3c · Las filas de la hoja salen por hora, no por el orden de la base ──');
{
  w.__resp = null;
  const s = vs.find((v) => v.id === 'ra-sola');
  s.deadlineAt = at('17:05');
  // La base (función vieja) dejó el orden Lina, Alejandra, Javier con horas 16:30, 16:00, 16:15.
  [['N', '16:30', 1], ['H', '16:00', 2], ['M', '16:15', 3]].forEach(([k, hm, o]) => { const p = s.pendientes.find((x) => x.stopId === 'st-' + k); p.etaAt = at(hm); p.order = o; });
  s.pendientes.sort((a, b) => a.order - b.order);
  await B.V2().cargarDia(DAY); await wait(80);
  await abrirHora();
  t('las filas salen por hora: Alejandra 16:00, Javier 16:15, Lina 16:30', orden().join() === 'Alejandra,Javier,Lina' && ins().map((x) => x.value).slice(0, 3).join() === '16:00,16:15,16:30', orden().join() + ' · ' + ins().map((x) => x.value).join());
  t('«Subir» de Javier cambia con Alejandra (la vecina por hora), no con Lina', (click(q('#rv2-sheet .rj-h-row:nth-child(2) [data-rj="sube"]')), true) && orden().join() === 'Javier,Alejandra,Lina' && ins().map((x) => x.value).slice(0, 3).join() === '16:00,16:15,16:30', orden().join() + ' · ' + ins().map((x) => x.value).join());
  click(q('#rv2-sheet [data-act="sclose"]')); await wait(10);
  w.__renumera = false; w.__resp = null;
  // Sin tocar nada, con la función vieja: no cree que el jefe reordenó (no sale «falta la 0200»).
  await B.V2().cargarDia(DAY); await wait(80);
  await abrirHora();
  poner(ins()[3], '17:05');
  poner(ins()[0], '16:05');
  click(q('#rv2-sheet [data-rj="hora-ok"]')); await wait(40);
  if (!q('#rj-h-aviso').hidden) { click(q('#rv2-sheet [data-rj="hora-ok"]')); await wait(150); }
  t('cambiar una hora sin reordenar no dice «falta la 0200», aunque la base tuviera el orden viejo', !/falta la actualización 0200/.test(B.toast()), B.toast());
  t('sin errores de script', errors.length === 0, errors.join(' | '));
}

console.log('\n── 4 · Sin el dato (rutas viejas) ──');
{
  const s4 = vs.find((v) => v.id === 'ra-sola'); s4.deadlineAt = null;
  [['H', '16:00', 1], ['M', '16:15', 2], ['N', '16:30', 3]].forEach(([k, hm, o]) => { const p = s4.pendientes.find((x) => x.stopId === 'st-' + k); p.etaAt = at(hm); p.order = o; });
  s4.pendientes.sort((a, b) => a.order - b.order);
  await B.V2().cargarDia(DAY); await wait(80);
  const w4 = txt(fila().querySelector('.when'));
  t('sin «Deben estar» la fila queda como antes (solo la hora, sin llegada ni avisos)', /^16:00/.test(w4) && !/16:00 → /.test(w4) && !/se presenta/.test(w4) && fila().dataset.s === 'nodriver', w4 + ' · ' + fila().dataset.s);
  await abrirHora();
  const antes = llam.length;
  click(q('#rv2-sheet [data-rj="hora-ok"]')); await wait(60);
  t('y guardar sin «Deben estar» no pide confirmación: llama a la base', llam.length === antes + 1 && (!q('#rj-h-aviso') || !txt(q('#rj-h-aviso'))), String(llam.length - antes));
  t('sin errores de script', errors.length === 0, errors.join(' | '));
}

console.log(`\n${ok} bien, ${bad} mal`);
process.exit(bad ? 1 : 0);
