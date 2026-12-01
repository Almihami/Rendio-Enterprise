// EL ANUNCIO DE UNA SOLA VEZ (0180) Y EL SORTEO DE NAVIDAD (0189): a quién le sale y
// cuántas veces, los términos, la franja de Inicio y la celebración del ganador.
//
// Desde el 30-nov-2026 el anuncio es el del SORTEO (14 · 77 · 00), con otra clave:
// a quien ya vio la expectativa («Próximamente») le sale igual, una vez.
//
// Harold, 26-nov-2026: «solo sale una vez por usuario, o sea lo abren hoy y ya
// mañana no les sale y no pueden volverlo a ver».
//
// Arranca la app del tripulante entera (rediseño encendido) en jsdom y entra a
// Inicio como lo hace una persona. Comprueba la REGLA; el aspecto (tamaños, telón,
// la ruleta de las fichas) NO lo ve jsdom: eso se mira en el navegador.
//
//   cd rendio-backend/scripts && node _smoke-anuncio-navidad-dom.mjs
//
import { JSDOM } from 'jsdom';
import { readFileSync } from 'fs';

const APP = '../../rendio-turnos/';
const dom = new JSDOM(readFileSync(new URL(APP + 'index.html', import.meta.url), 'utf8'),
  { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' });
const { window } = dom;
global.window = window; global.document = window.document;
window.RENDIO_CONFIG = { OTP_LENGTH: 8 }; window.toast = () => {}; window.L = undefined;
window.escapeHtml = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const errores = [];
window.console.error = (...a) => { errores.push(a.map(x => (x && x.message) || String(x)).join(' ')); };
window.console.warn = () => {};

let ok = 0, bad = 0;
const t = (n, c, d = '') => { if (c) { ok++; console.log('  ✓ ' + n); } else { bad++; console.log('  ✗ ' + n + (d ? ' → ' + d : '')); } };

// Las ilustraciones: jsdom no baja imágenes, así que se decide aquí si «cargan».
let imagenesCargan = true;
window.Image = class { set src(_v) { setTimeout(() => { const f = imagenesCargan ? this.onload : this.onerror; if (f) f(); }, 5); } };

const subidas = [];            // llamadas a la cuenta
let cuentaFalla = false;
window.Api = {
  listMyReservations: async () => [],
  listResidences: async () => [],
  getMyAuxiliarPlace: async () => null,
  getSettings: async () => ({ aux_wait_minutes: 5, aux_min_lead_hours: 6, _loaded: true }),
  markWelcomeSeen: async () => new Date().toISOString(),
  markAnnouncementSeen: async (k) => {
    subidas.push(k);
    if (cuentaFalla) throw new Error('sin señal');
    // Como la base (0180): devuelve la lista completa, con lo que ya tenía.
    const ya = (window.Auxiliar && window.Auxiliar.state && window.Auxiliar.state.profile && window.Auxiliar.state.profile.announcements_seen) || {};
    return Object.assign({}, ya, { [k]: new Date().toISOString() });
  },
};
// El sorteo (0189), de mentira: lo que la base le contestaría a la app.
let SORTEO = null;                 // null = no hay sorteo que mostrar
const reclamos = [];
let alReclamar = null;             // qué contesta la base cuando la app avisa «me está saliendo»
const vivo = (...ganados) => ({ key: 'navidad-2026', mine: null,
  codes: ['14', '77', '00'].map(c => ({ code: c, won: ganados.includes(c) })), finished: ganados.length === 3 });
window.ApiSorteo = {
  state: async () => (SORTEO ? JSON.parse(JSON.stringify(SORTEO)) : null),
  claim: async (id) => { reclamos.push(id); if (alReclamar) SORTEO = alReclamar(id); return SORTEO ? JSON.parse(JSON.stringify(SORTEO)) : null; },
};
window.state = { settings: {} }; global.state = window.state;
window.localStorage.setItem('rendio.aux.rx', '1');
const PANTALLAS = ['aux-rx-inicio.js', 'aux-rx-viajes.js', 'aux-rx-avisos.js', 'aux-rx-viaje.js', 'aux-rx-pedir.js', 'aux-rx-perfil.js',
  'aux-rx-pagos.js', 'aux-rx-puntos.js', 'aux-rx-coord.js', 'aux-rx-vuelo.js'];
for (const f of ['aux-rx-ui.js', 'aux-shell.js', 'api-aux.js', 'aux-residencias.js', 'aux-privado.js', 'aux-presentacion.js', 'aux-anuncio.js', ...PANTALLAS, 'aux-rx-sorteo.js', 'auxiliar.js']) {
  window.eval(readFileSync(new URL(APP + f, import.meta.url), 'utf8'));
}

const AN = window.AuxAnuncio;
const K = AN._.ANUNCIO.key;
const ui = () => window.document.getElementById('auxiliar-ui');
const popup = () => ui().querySelector('.rx-sheet.rx-nv');
const hoja = () => ui().querySelector('.rx-sheet-bg');
const txt = (el) => (el ? el.textContent : '').replace(/\s+/g, ' ').trim();
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const VISTA = { welcome_seen_at: '2026-10-01T00:00:00Z' };       // ya pasó la bienvenida
const perfil = (id, mas) => Object.assign({ id, full_name: 'Laura Ejemplo', role: 'auxiliar', announcements_seen: {} }, VISTA, mas || {});
const entrar = async (p) => { await window.Auxiliar.init(p); await wait(60); };
const esperarAnuncio = () => wait(1150);                          // 0,9 s + carga + margen
const cerrarTodo = async () => { const sh = window.AuxShell; if (hoja()) { sh.closeSheet(); await wait(300); } };
const llaveTel = (id) => AN._.LS + K + '.' + id;

console.log('\n1 · La primera vez que entra a Inicio');
await entrar(perfil('perfil-laura'));
t('entra a Inicio (rediseño encendido, sin bienvenida)', !!ui().querySelector('.rx-tabview[data-scr="home"]') && !ui().querySelector('.rx-ob'));
t('no aparece de inmediato: la app primero', !popup());
await esperarAnuncio();
t('a los 0,9 s aparece el popup', !!popup());
const p1 = popup();
t('es una tarjeta centrada sobre el velo (no una hoja de abajo)', !!p1 && p1.parentNode.classList.contains('rx-nv-bg') && p1.getAttribute('role') === 'dialog');
const texto = txt(p1);
t('es el anuncio del sorteo, no el de expectativa', K === 'navidad-2026-sorteo' && !/Próximamente|te premia/.test(texto), K + ' · ' + texto);
t('dice «Sorteo de Navidad · Gana la mensualidad de enero»', /Sorteo de Navidad\s*Gana la mensualidad de enero/.test(texto), texto);
t('trae las tres parejas de fichas: 14 · 77 · 00', [...p1.querySelectorAll('.rx-sr-par')].map(x => x.textContent).join(' ') === '14 77 00');
t('las fichas dicen cuáles son para quien no las ve', (p1.querySelector('.rx-sr-fichas').getAttribute('aria-label') || '').includes('14, 77 y 00'));
t('explica cómo se gana (tres puntos)', p1.querySelectorAll('.rx-sr-pts li').length === 3 && /primera persona a la que le sale, ganas/.test(texto));
t('no dice fechas ni días en que salen los números', !/\b(10|20|31) de diciembre|día 10|día 20|día 31/.test(texto), texto);
t('tiene «Entendido» y el botón «Términos y condiciones»', txt(p1.querySelector('button.rx-sr-ok')) === 'Entendido' && txt(p1.querySelector('button[data-nv="bases"]')) === 'Términos y condiciones');
t('tiene X para cerrar con su nombre', !!p1.querySelector('button.rx-sr-x[aria-label="Cerrar"]'));
t('queda marcado en la CUENTA al aparecer (una llamada, con la clave)', subidas.length === 1 && subidas[0] === K, JSON.stringify(subidas));
t('y en el teléfono', !!window.localStorage.getItem(llaveTel('perfil-laura')));
await wait(30);
t('el perfil en memoria ya lo trae visto', !!(window.Auxiliar.state.profile.announcements_seen || {})[K]);

console.log('\n2 · Cerrarlo');
p1.querySelector('button.rx-sr-ok').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await wait(320);
t('«Entendido» lo cierra', !popup() && !hoja());

console.log('\n2b · Quien ya vio la expectativa («Próximamente») lo ve igual');
await entrar(perfil('perfil-vio-expectativa', { announcements_seen: { 'navidad-2026-expectativa': '2026-11-27T10:00:00Z' } }));
await esperarAnuncio();
t('le sale el anuncio del sorteo', !!popup() && /Gana la mensualidad de enero/.test(txt(popup())));
t('y su marca de la expectativa sigue ahí', !!(window.Auxiliar.state.profile.announcements_seen || {})['navidad-2026-expectativa']);
await cerrarTodo();

console.log('\n3 · Volver a entrar: ya no sale');
const n3 = subidas.length;
await entrar(perfil('perfil-laura', { announcements_seen: { [K]: '2026-11-26T20:00:00Z' } }));
await esperarAnuncio();
t('la misma cuenta entra otra vez y no le sale', !popup());
t('ni vuelve a llamar a la cuenta', subidas.length === n3, JSON.stringify(subidas));

console.log('\n4 · Otro teléfono (sin la marca local) con la cuenta ya marcada');
window.localStorage.removeItem(llaveTel('perfil-laura'));
await entrar(perfil('perfil-laura', { announcements_seen: { [K]: '2026-11-26T20:00:00Z' } }));
await esperarAnuncio();
t('no le sale: manda la cuenta, no el teléfono', !popup());

console.log('\n5 · La marca quedó solo en el teléfono (no hubo señal al marcar)');
window.localStorage.setItem(llaveTel('perfil-sinsenal'), '2026-11-26T20:00:00Z');
const antes5 = subidas.length;
await entrar(perfil('perfil-sinsenal'));
await esperarAnuncio();
t('no le sale otra vez en ese teléfono', !popup());
t('y la marca se sube a la cuenta', subidas.length === antes5 + 1 && subidas[subidas.length - 1] === K);

console.log('\n6 · Otra persona en el mismo teléfono');
await entrar(perfil('perfil-otra'));
await esperarAnuncio();
t('a ella sí le sale (la marca es por cuenta)', !!popup());
// cerrar con la X
popup().querySelector('button.rx-sr-x').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await wait(320);
t('la X lo cierra', !popup());

console.log('\n7 · Sin señal al marcar: no se le repite en ese teléfono');
cuentaFalla = true;
await entrar(perfil('perfil-caida'));
await esperarAnuncio();
t('le sale aunque la cuenta no responda', !!popup());
t('queda marcado en el teléfono', !!window.localStorage.getItem(llaveTel('perfil-caida')));
await cerrarTodo();
cuentaFalla = false;
const antes7 = subidas.length;
await entrar(perfil('perfil-caida'));
await esperarAnuncio();
t('al volver a entrar no sale, y reintenta guardar en la cuenta', !popup() && subidas.length === antes7 + 1);

console.log('\n8 · Cuándo NO debe salir');
const noSale = async (nombre, antes, despues) => {
  const id = 'perfil-no-' + Math.random().toString(36).slice(2, 8);
  const n0 = subidas.length;
  const deshacer = await antes(id);
  await esperarAnuncio();
  t(nombre, !popup() && subidas.length === n0 && !window.localStorage.getItem(llaveTel(id)),
    `popup=${!!popup()} subidas=${subidas.length - n0} tel=${!!window.localStorage.getItem(llaveTel(id))}`);
  await cerrarTodo();
  if (typeof deshacer === 'function') deshacer();
  if (despues) await despues();
};
await noSale('con un viaje en curso', async (id) => {
  const A = window.Auxiliar, RI = window.AuxRxInicio;
  await entrar(perfil(id, { announcements_seen: { [K]: 'x' } }));     // entra sin que el reloj arranque
  A.state.profile.announcements_seen = {};
  const up = A.upcoming, live = RI.isLive;
  A.upcoming = () => [{ id: 'v1', status: 'onway' }]; RI.isLive = () => true;
  AN.alEntrar();
  return () => { A.upcoming = up; RI.isLive = live; };
});
await noSale('con otra hoja abierta encima', async (id) => {
  await entrar(perfil(id, { announcements_seen: { [K]: 'x' } }));
  window.Auxiliar.state.profile.announcements_seen = {};
  window.AuxShell.sheet('<div class="otra">Otra hoja</div>');
  AN.alEntrar();
});
await noSale('fuera de las fechas', async (id) => {
  const a = AN._.ANUNCIO; const d = a.desde, h = a.hasta;
  a.desde = '2020-01-01'; a.hasta = '2020-01-02';
  await entrar(perfil(id));
  return () => { a.desde = d; a.hasta = h; };
});
await noSale('apagado', async (id) => {
  const a = AN._.ANUNCIO; a.activo = false;
  await entrar(perfil(id));
  return () => { a.activo = true; };
});
await noSale('a quien debe cambiar su contraseña', async (id) => { await entrar(perfil(id, { must_change_password: true })); });
await noSale('con «Hay una versión nueva · Actualizar» en pantalla (lo perdería al recargar)', async (id) => {
  const aviso = window.document.createElement('div'); aviso.id = 'sw-update-toast';
  window.document.body.appendChild(aviso);
  await entrar(perfil(id));
  return () => aviso.remove();
});
await noSale('fuera de Inicio (en otra pestaña)', async (id) => {
  await entrar(perfil(id, { announcements_seen: { [K]: 'x' } }));
  window.Auxiliar.state.profile.announcements_seen = {};
  window.AuxShell.setTab('viajes'); await wait(60);
  AN.alEntrar();
  return () => { window.AuxShell.setTab('inicio'); };
});

console.log('\n8b · Lo que lo frenaba se quita: sale en la siguiente ocasión');
{
  // Caso real visto en el navegador: Inicio avisa mientras otra cosa todavía está
  // encima (la bienvenida yéndose). El aviso llega con una hoja abierta y la hoja
  // se cierra antes de que suene el reloj: debe salir.
  await entrar(perfil('perfil-frenado', { announcements_seen: { [K]: 'x' } }));
  window.Auxiliar.state.profile.announcements_seen = {};
  window.AuxShell.sheet('<div class="otra">Otra hoja</div>');
  AN.alEntrar();
  await wait(150);
  window.AuxShell.closeSheet();
  await esperarAnuncio();
  t('avisó con algo encima, eso se cerró a tiempo: sale', !!popup());
  await cerrarTodo();
  // Y si el reloj sonó con el freno todavía puesto, sale con el siguiente aviso.
  await entrar(perfil('perfil-frenado-2', { announcements_seen: { [K]: 'x' } }));
  window.Auxiliar.state.profile.announcements_seen = {};
  window.AuxShell.sheet('<div class="otra">Otra hoja</div>');
  AN.alEntrar();
  await esperarAnuncio();
  t('con la hoja todavía abierta no sale', !popup());
  await cerrarTodo();
  AN.alEntrar();                                   // el siguiente repaso de Inicio
  await esperarAnuncio();
  t('y sale con el siguiente aviso de Inicio', !!popup());
  await cerrarTodo();
}

console.log('\n9 · Una base sin 0180 (el perfil llega sin la columna)');
const sinCol = perfil('perfil-sin-0180'); delete sinCol.announcements_seen;
await entrar(sinCol);
await esperarAnuncio();
t('le sale igual', !!popup());
await cerrarTodo();
await entrar(Object.assign(perfil('perfil-sin-0180'), { announcements_seen: undefined }));
await esperarAnuncio();
t('y no se repite: aguanta con la marca del teléfono', !popup());

console.log('\n10 · Otra hoja reemplaza al anuncio');
await entrar(perfil('perfil-reemplazo'));
await esperarAnuncio();
const p10 = popup();
window.AuxShell.sheet('<div class="otra">Otra hoja</div>');
await wait(30);
t('la hoja recupera su forma normal (sin las clases del anuncio)', !!p10 && !p10.classList.contains('rx-nv') && !p10.parentNode.classList.contains('rx-nv-bg') && !!p10.querySelector('.otra'));
await cerrarTodo();

// ── El sorteo (0189) ────────────────────────────────────────────────────────
const SR = window.AuxSorteo;
const VISTO = { announcements_seen: { [K]: 'x' } };        // sin el anuncio de por medio
const franja = () => ui().querySelector('.rx-sr-franja');
const ganador = () => ui().querySelector('.rx-sheet .rx-sr-win');
const cargarSorteo = async () => { await SR.load({ force: true }); await wait(60); };

console.log('\n11 · Términos y condiciones');
await entrar(perfil('perfil-bases'));
await esperarAnuncio();
popup().querySelector('button[data-nv="bases"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await wait(40);
const hb = ui().querySelector('.rx-sheet');
const tb = txt(hb);
t('el botón abre los términos en una hoja normal (ya no es la tarjeta centrada)', !!hb.querySelector('.rx-sr-bases') && !hb.classList.contains('rx-nv') && !hb.parentNode.classList.contains('rx-nv-bg'));
t('la regla de Harold: Rionegro, enero completo', /Rionegro\s*Enero completo/.test(tb), tb);
t('y los alrededores (Marinilla, El Carmen, veredas…), el 50 %', /Alrededores\s*Marinilla, El Carmen de Viboral, veredas y demás sectores\s*50 % de enero/.test(tb), tb);
t('siete cláusulas numeradas', hb.querySelectorAll('.rx-sr-bl > li').length === 7);
t('dice que gana a quien le APARECE el número, sin pedir subirse', /a la que le aparezca cada número/.test(tb) && !/tome su traslado|se suba|a bordo/.test(tb));
t('no dice en qué días salen', !/\b(10|20) de diciembre/.test(tb));
hb.querySelector('button[data-rx="sheet-close"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await wait(320);
t('«Entendido» cierra la hoja', !hoja());

console.log('\n12 · Volver a verlo, solo si lo busca');
const n12 = subidas.length;
t('está vigente', AN.vigente() === true);
t('ver() lo abre aunque ya lo vio', (await AN.ver()) === true && !!popup());
t('y no vuelve a escribir en la cuenta', subidas.length === n12);
await cerrarTodo();
t('abrir los términos y cerrarlos no lo deja trabado: se puede volver a ver', await (async () => {
  await AN.ver(); popup().querySelector('button[data-nv="bases"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(40); await cerrarTodo();
  const r = await AN.ver(); const okk = r === true && !!popup(); await cerrarTodo(); return okk;
})());

console.log('\n13 · La franja fija de Inicio');
SORTEO = null;
await entrar(perfil('perfil-franja', VISTO)); await cargarSorteo();
t('sin sorteo (la base no manda nada) no hay franja: nada inventado', !franja());
SORTEO = vivo(); await cargarSorteo();
let f = franja();
t('con el sorteo andando aparece en Inicio', !!f && f.tagName === 'BUTTON');
t('dice «3 por salir · Gana la mensualidad de enero» y trae 14 · 77 · 00',
  /3 por salir/.test(txt(f)) && /Gana la mensualidad de enero/.test(txt(f)) && [...f.querySelectorAll('.rx-sr-fp')].map(x => x.textContent).join(' ') === '14 77 00', txt(f));
t('ninguna ficha apagada todavía', f.querySelectorAll('.rx-sr-fp.off').length === 0);
f.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await wait(80);
t('al tocarla se abre otra vez el anuncio', !!popup() && /Gana la mensualidad de enero/.test(txt(popup())));
await cerrarTodo();
SORTEO = vivo('14'); await cargarSorteo(); f = franja();
t('cuando gana el primero: «Quedan 2 · El 14 ya tiene ganador», su ficha apagada y con chulo',
  /Quedan 2/.test(txt(f)) && /El 14 ya tiene ganador/.test(txt(f)) && f.querySelectorAll('.rx-sr-fp.off').length === 1
  && f.querySelector('.rx-sr-fp.off').textContent === '14' && !!f.querySelector('.rx-sr-fp.off > i'), txt(f));
t('no dice quién ganó', !/Laura|Ejemplo/.test(txt(f) + (f.getAttribute('aria-label') || '')));
SORTEO = vivo('14', '77'); await cargarSorteo(); f = franja();
t('cuando gana el segundo: «Queda 1 · Solo falta el 00»', /Queda 1/.test(txt(f)) && /Solo falta el 00/.test(txt(f)) && f.querySelectorAll('.rx-sr-fp.off').length === 2, txt(f));
SORTEO = vivo('14', '77', '00'); await cargarSorteo(); f = franja();
t('cuando gana el tercero: «Terminó · Ya salieron los tres premios», ya no es un botón',
  !!f && f.tagName === 'DIV' && /Terminó/.test(txt(f)) && /Ya salieron los tres premios/.test(txt(f)) && /Gracias por participar/.test(txt(f)), f && txt(f));
SORTEO = null; await cargarSorteo();
t('cuando la base deja de mandarlo (3 días después), se quita sola', !franja());
{
  SORTEO = vivo(); await cargarSorteo();
  const A = window.Auxiliar, RI = window.AuxRxInicio, up = A.upcoming, live = RI.isLive;
  A.upcoming = () => [{ id: 'v1', status: 'onway', type: 'sal' }]; RI.isLive = () => true;
  window.AuxShell.render(); await wait(60);
  t('con un viaje en curso no sale (como las demás tarjetas)', !franja());
  A.upcoming = up; RI.isLive = live; window.AuxShell.render(); await wait(60);
}

console.log('\n14 · La celebración del ganador');
const KG = SR._.K_GANO;
const gano = (cuando) => Object.assign(vivo('14'), { mine: { code: '14', wonAt: cuando || '2026-12-10T10:00:00Z' } });
SORTEO = vivo('14');
await entrar(perfil('perfil-no-gano', VISTO)); await cargarSorteo(); await wait(80);
t('a quien no ganó no le sale nada', !ganador() && !hoja());
SORTEO = gano();
const n14 = subidas.length;
await entrar(perfil('perfil-gano', VISTO)); await cargarSorteo(); await wait(120);
const g = ganador();
t('al ganador se le abre el telón', !!g && !!g.querySelector('img.rx-nv-telon') && !!g.querySelector('img.rx-nv-cenefa') && g.querySelectorAll('.rx-nv-pano').length === 2);
t('las dos fichas caen en SU número (1 y 4)', !!g && [...g.querySelectorAll('.rx-sr-tira')].map(x => x.lastElementChild.textContent).join('') === '14');
t('cada ficha deja escrita su posición final (sin animación se ve el número, no el primero de la tira)',
  !!g && [...g.querySelectorAll('.rx-sr-tira')].every(x => { const n = x.children.length - 1; return x.style.transform === 'translateY(-' + (n * 70) + 'px)'; }));
t('dice «Tu código ¡ganó!» y que Coordinación le escribe', !!g && /Tu código\s*¡ganó!/.test(txt(g)) && /Coordinación te escribe para aplicarlo/.test(txt(g)), g && txt(g));
t('no promete un valor ni «enero completo»: eso lo dicen los términos', !!g && !/completo|50 %|\$/.test(txt(g)));
t('trae «Entendido» y «Términos y condiciones»', !!g && txt(g.querySelector('button.rx-sr-wb')) === 'Entendido' && !!g.querySelector('button[data-sr="bases"]'));
t('queda marcada en la cuenta al aparecer', subidas.length === n14 + 1 && subidas[subidas.length - 1] === KG, JSON.stringify(subidas.slice(n14)));
g.querySelector('button[data-sr="bases"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await wait(40);
t('desde ahí también se abren los términos', !!ui().querySelector('.rx-sheet .rx-sr-bases') && !ganador());
await cerrarTodo();
await cargarSorteo(); SR._.mirar(); await wait(120);
t('no se repite: una sola vez', !ganador() && !hoja());
await entrar(perfil('perfil-gano', { announcements_seen: { [K]: 'x', [KG]: '2026-12-10T10:01:00Z' } })); await cargarSorteo(); await wait(120);
t('ni al volver a entrar con la cuenta ya marcada', !ganador());
{
  // Con el viaje en curso SÍ sale: es justo cuando el conductor va por él.
  const A = window.Auxiliar, RI = window.AuxRxInicio, up = A.upcoming, live = RI.isLive;
  SORTEO = gano('2026-12-10T11:00:00Z');
  await entrar(perfil('perfil-gano-en-curso', VISTO));
  A.upcoming = () => [{ id: 'v1', status: 'onway', type: 'sal' }]; RI.isLive = () => true;
  await cargarSorteo(); await wait(120);
  t('con el viaje en curso sí sale (es cuando el conductor va por él)', !!ganador());
  await cerrarTodo(); A.upcoming = up; RI.isLive = live;
}
{
  // Entra sin haber ganado, abre otra hoja, y AHÍ la base dice «ganaste».
  SORTEO = vivo('14');
  await entrar(perfil('perfil-gano-con-hoja', VISTO)); await cargarSorteo();
  window.AuxShell.sheet('<div class="otra">Otra hoja</div>');
  SORTEO = gano('2026-12-10T12:00:00Z');
  await cargarSorteo(); await wait(120);
  t('con otra hoja abierta espera', !ganador() && !!ui().querySelector('.rx-sheet .otra'));
  await cerrarTodo(); await wait(150);            // la hoja termina de irse
  SR._.mirar(); await wait(120);
  t('y sale en el siguiente repaso', !!ganador());
  await cerrarTodo();
}
{
  SORTEO = gano('2026-12-10T13:00:00Z');
  await entrar(perfil('perfil-gano-clave', Object.assign({ must_change_password: true }, VISTO))); await cargarSorteo(); await wait(120);
  t('a quien debe cambiar su contraseña no se le abre encima', !ganador());
}

console.log('\n15 · «Me está saliendo el código»: la app le avisa a la base');
{
  const A = window.Auxiliar, up = A.upcoming, mv = A.meetVisible;
  SORTEO = vivo();
  await entrar(perfil('perfil-le-sale', VISTO)); await cargarSorteo();
  alReclamar = () => SORTEO;                       // la base todavía no dice nada
  let visible = false;
  A.meetVisible = () => visible;
  A.upcoming = () => [{ id: 'viaje-23', meetCode: '23', status: 'onway', type: 'sal' }];
  visible = true; reclamos.length = 0; SR._.mirar(); await wait(60);
  t('un código cualquiera (23) no avisa nada', reclamos.length === 0);
  A.upcoming = () => [{ id: 'viaje-14', meetCode: '14', status: 'assigned', type: 'sal' }];
  visible = false; SR._.mirar(); await wait(60);
  t('el 14 que todavía NO se ve en pantalla tampoco', reclamos.length === 0);
  visible = true;
  alReclamar = () => gano('2026-12-10T14:00:00Z');   // la base contesta «ganaste»
  SR._.mirar(); await wait(160);
  t('cuando el 14 ya se ve, la app le avisa a la base con ese traslado', reclamos.length === 1 && reclamos[0] === 'viaje-14', JSON.stringify(reclamos));
  t('la base contesta «ganaste» y se abre la celebración', !!ganador());
  await cerrarTodo();
  SR._.mirar(); await wait(60);
  t('ya ganó: no sigue avisando', reclamos.length === 1);
  A.upcoming = up; A.meetVisible = mv; alReclamar = null;
}
{
  // El número ya tiene ganador (otra persona): un 14 viejo en pantalla no avisa.
  const A = window.Auxiliar, up = A.upcoming, mv = A.meetVisible;
  SORTEO = vivo('14');
  await entrar(perfil('perfil-14-viejo', VISTO)); await cargarSorteo();
  A.meetVisible = () => true; A.upcoming = () => [{ id: 'viaje-x', meetCode: '14', status: 'onway', type: 'sal' }];
  reclamos.length = 0; SR._.mirar(); await wait(60);
  t('un 14 en pantalla cuando el 14 ya tiene ganador no avisa ni celebra', reclamos.length === 0 && !ganador());
  A.upcoming = up; A.meetVisible = mv;
}

t('sin errores de consola', errores.length === 0, errores.slice(0, 3).join(' | '));
console.log(`\n${bad ? '✗' : '✓'} ${ok} bien, ${bad} mal`);
process.exit(bad ? 1 : 0);
