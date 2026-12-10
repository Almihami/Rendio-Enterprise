// 0190 · REFERIDOS POR ESCALERA en la app (1-dic-2026) — prueba jsdom.
//
// Carga la app real (index.html + api.js + api-aux.js + api-puntos.js +
// api-referidos.js + aux-rx-ui.js + aux-shell.js + … + aux-rx-perfil.js +
// aux-rx-puntos.js + aux-rx-referidos.js + auxiliar.js) con los escenarios de
// fixtures/aux-escenarios.js. Ninguna llamada sale a la red: window.sb es una
// trampa y ApiReferidos.state/use se reemplazan por un doble que hace la misma
// cuenta que la base (0190): la escalera, a qué cuenta va y cuánto descuenta.
//
// Comprueba:
//   · APAGADO (así nace): nada en Inicio, Perfil «Todavía no disponible», la
//     pantalla lo dice, enabled() false y summary() null;
//   · ENCENDIDO: la tarjeta «Tu bono» en Inicio (rx-bono con 5 puntos) y la fila
//     de Perfil con cuántos hay para usar; nunca con un viaje en curso;
//   · la pantalla es la del diseño: héroe rx-inv-hero + rx-bono-dots.lg, vitrina
//     rx-shelf (un premio por fila: con 1, con 3 y con 5 → 10·50·100), código, compartir,
//     «Invitaste a» con el estado de cada referido;
//   · los pesos salen de la mensualidad real (y sin mensualidad no promete pesos);
//   · usar: hoja rx-sh con la cuenta completa → ApiReferidos.use(n) → la hoja se
//     cierra, la pantalla toma el estado que devolvió la base y la fiesta llega a
//     los 240 ms; un error de la base se muestra en la hoja y no hay fiesta;
//   · con 2 solo se usa 1 (y se guarda el otro), subir a 3, bajar a 1, pedir 2 no
//     abre nada, términos y condiciones, dejar de usarlos, comprobante en revisión (bloqueado),
//     sin cuenta de cobro, 100 % (queda pagada);
//   · compartir el código (copiar, WhatsApp, enlace);
//   · lo que llega de la red se concilia por key (lo que estaba no vuelve a entrar);
//   · con los referidos encendidos, el bono de Puntos no se pinta dos veces;
//   · el registro pide «¿Te invitó alguien?» con solo los referidos encendidos;
//   · el enlace #/referidos abre la pantalla;
//   · el jefe (#referidos-ui): lista, filtros, buscar, registrar a mano, quitar,
//     sacar de la cuenta, programa (interruptor + los tres premios).
//
// LO QUE NO CUBRE: jsdom no hace layout ni corre animaciones CSS (no prueba cómo
// se VE en 390 px claro/nocturno: eso son las capturas del navegador), ni el
// portapapeles, navigator.share o WhatsApp reales, ni la base de verdad (0190 la
// prueba _verify-0190.mjs).
//
//   cd rendio-backend && node scripts/_smoke-rx-referidos-dom.mjs
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';

const APP = new URL('../../rendio-turnos/', import.meta.url).pathname;
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const read = (f) => readFileSync(APP + f, 'utf8');
const readFix = (f) => readFileSync(FIX + f, 'utf8');
let ok = 0, bad = 0;
const rechazos = [];
process.on('unhandledRejection', (e) => { rechazos.push((e && e.stack ? e.stack.split('\n').slice(0, 2).join(' · ') : String(e))); });
const t = (n, c, d) => { if (c) { ok++; console.log('  ✓ ' + n); } else { bad++; console.log('  ✗ ' + n + (d != null && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : '')); } };
const wait = (ms = 30) => new Promise(r => setTimeout(r, ms));
const clone = (x) => JSON.parse(JSON.stringify(x));
const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
const hace = (h) => new Date(Date.now() - h * 3600e3).toISOString();

// 9-dic-2026: tres premios (con 1, con 3 y con 5). La lista va por posición y un 0 es «sin premio».
const LADDER = [10, 0, 50, 0, 100];

async function boot({ flag = true } = {}) {
  const dom = new JSDOM(read('index.html'), { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' });
  const w = dom.window;
  const errors = [];
  w.console.error = (...a) => { errors.push(a.map(x => (x && x.stack) || (x && x.message) || String(x)).join(' ')); };
  w.addEventListener('error', (e) => errors.push('window.error: ' + e.message));
  w.RENDIO_CONFIG = {}; w.L = undefined;
  const toasts = [];
  w.toast = (m) => toasts.push(String(m));
  w.escapeHtml = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const red = [];
  const trampa = new Proxy(function () {}, {
    get: (_, k) => { if (k === 'then') return undefined; red.push(String(k)); return trampa; },
    apply: () => { red.push('()'); return trampa; },
  });
  w.sb = trampa;
  w.state = { settings: {} };
  w.eval(readFix('fake-sw.js'));
  w.eval(readFix('fake-leaflet.js'));
  w.localStorage.setItem('rendio.aux.rx', flag ? '1' : '0');
  w.localStorage.setItem('rendio.aux.onboarded', '1');
  for (const id of ['esc-perfil-laura', 'p1']) w.localStorage.setItem('rendio.aux.onboarded.' + id, '1');
  for (const f of ['api.js', 'api-aux.js', 'api-puntos.js', 'api-referidos.js', 'aux-rx-ui.js', 'aux-shell.js', 'aux-residencias.js', 'aux-privado.js', 'aux-presentacion.js',
    'aux-rx-inicio.js', 'aux-rx-viajes.js', 'aux-rx-avisos.js', 'aux-rx-perfil.js', 'aux-rx-puntos.js', 'aux-rx-referidos.js', 'auxiliar.js']) {
    try { w.eval(read(f)); } catch (e) { errors.push(f + ': ' + e.message); }
  }
  try { w.AuxPresentacion && w.AuxPresentacion.markOnboarded && w.AuxPresentacion.markOnboarded(); } catch (_) { /* */ }
  const PURAS = {};
  ['pctFor', 'discountFor', 'maxFor', 'inviteLink', 'inviteText', 'normalizeCode', '_mapState'].forEach(k => { PURAS[k] = w.ApiReferidos[k]; });
  const AUXP = w.AuxPuntos ? { enabled: w.AuxPuntos.enabled, summary: w.AuxPuntos.summary, cancelBonus: w.AuxPuntos.cancelBonus } : null;
  w.eval(readFix('aux-escenarios.js'));
  const E = w.AuxEscenarios, A = w.Auxiliar, AS = w.AuxShell;
  const d = E.montar('historial');
  await A.init(d.profile).catch((e) => errors.push('init: ' + e.message));
  await wait(40);
  red.length = 0;

  // El doble de la base (la misma cuenta de 0190). RD manda.
  const RD = {
    enabled: true, ladder: LADDER.slice(), code: 'MARTA-OLV',
    base: 500000, period: '2027-01-01', open: false, locked: false, reason: '',
    refs: [],                    // [{ name, state, claimedAt, qualifiedAt, period }]
    useErr: null, calls: [], hold: null,
  };
  const count = (s) => RD.refs.filter(r => r.state === s).length;
  function stateNow() {
    if (!RD.enabled) return { enabled: false };
    const inUse = count('using');
    const pct = inUse <= 0 ? 0 : RD.ladder[Math.min(inUse, RD.ladder.length) - 1];
    return {
      enabled: true, ladder: RD.ladder.slice(), code: RD.code,
      available: count('ok'), waiting: count('wait'), inUse, used: count('used'), inUsePct: pct,
      baseCOP: RD.base,
      discountCOP: RD.open && inUse > 0 && RD.base != null ? Math.round(RD.base * pct / 100) : null,
      target: { periodStart: RD.period, statementId: RD.open ? 'st-ene' : null, open: RD.open, applied: RD.open && inUse > 0, locked: RD.locked, reason: RD.reason },
      referrals: clone(RD.refs),
    };
  }
  const later = (v) => (RD.hold ? RD.hold.then(() => clone(v)) : Promise.resolve(clone(v)));
  function ponerReferidos() {
    const P = w.ApiReferidos;
    Object.assign(P, PURAS);
    P.state = () => later(stateNow());
    P.use = async (n) => {
      RD.calls.push(['use', n]);
      if (RD.useErr) throw new Error(RD.useErr);
      // Como la base: solo se usan las cantidades que tienen premio.
      if (n > 0 && !(RD.ladder[Math.min(n, RD.ladder.length) - 1] > 0)) throw new Error('Los referidos se usan de a 1, 3 o 5 en una misma cuenta');
      const inUse = count('using');
      if (n > inUse) RD.refs.filter(r => r.state === 'ok').slice(0, n - inUse).forEach(r => { r.state = 'using'; r.period = RD.open ? RD.period : null; });
      else if (n < inUse) RD.refs.filter(r => r.state === 'using').slice(0, inUse - n).forEach(r => { r.state = 'ok'; r.period = null; });
      // Como la base: con el 100 % en una cuenta ya abierta queda pagada → gastados.
      if (RD.open && n > 0 && RD.ladder[Math.min(n, RD.ladder.length) - 1] >= 100) {
        RD.refs.filter(r => r.state === 'using').forEach(r => { r.state = 'used'; r.period = RD.period; });
        RD.period = '2027-02-01'; RD.open = false;
      }
      return stateNow();
    };
  }
  const gente = (n, estado) => ['Diana R.', 'Juan Pablo R.', 'Sara M.', 'Andrés C.', 'Camila R.', 'Mateo L.', 'Sofía G.'].slice(0, n)
    .map((name, i) => ({ name, state: Array.isArray(estado) ? estado[i] : estado, claimedAt: hace(300 - i), qualifiedAt: hace(200 - i), period: null }));
  const ui = () => w.document.getElementById('auxiliar-ui');
  const q = (s) => ui().querySelector(s);
  const qa = (s) => [...ui().querySelectorAll(s)];
  const click = (el) => el && el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  async function montar(n, o) {
    E.montar(n, o);
    A.state.profile.full_name = 'Marta Ríos Vélez';
    A.rerender();
    await wait(40);
  }
  async function recargar() { await w.AuxReferidos.load({ force: true }); await wait(40); }
  return { w, E, A, AS, d, RD, errors, red, toasts, ui, q, qa, click, montar, ponerReferidos, recargar, gente, AUXP, stateNow };
}

const layer = (b, id) => b.q(`.rx-layer[data-scr="${id}"]:not(.out)`);
const homeEl = (b) => b.q('.rx-tabview[data-scr="home"]');
async function abrir(b) { b.AS.popAll(); b.AS.push('referidos', {}); await wait(80); return layer(b, 'referidos'); }

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── Registro y contrato ──');
const b = await boot();
const { w, A, AS, RD } = b;
t('window.ApiReferidos: state/use + ayudas puras + jefe', ['state', 'use', 'pctFor', 'discountFor', 'maxFor', 'inviteText', 'adminList', 'adminSave', 'adminLink', 'adminUnlink', 'adminRelease'].every(k => typeof w.ApiReferidos[k] === 'function'));
t('window.AuxReferidos: enabled/summary/open/load', ['enabled', 'summary', 'open', 'load', 'refresh'].every(k => typeof w.AuxReferidos[k] === 'function'));
t('pantalla «referidos» registrada en el shell', AS.registered('referidos'));
t('los premios: con 1 → 10, con 3 → 50, con 5 → 100; con 2 y con 4 no hay; más de 5 se queda en 100', JSON.stringify([0, 1, 2, 3, 4, 5, 6].map(n => w.ApiReferidos.pctFor(n))) === '[0,10,0,50,0,100,100]');
t('descuento = round(base × % / 100): 3 de $495.000 = $247.500; con 2 no descuenta nada', w.ApiReferidos.discountFor(3, 495000) === 247500 && w.ApiReferidos.discountFor(5, 495000) === 495000 && w.ApiReferidos.discountFor(2, 495000) === 0 && w.ApiReferidos.discountFor(3, null) === null);
t('los premios del jefe (15 · 0 · 40) mandan', w.ApiReferidos.pctFor(1, [15, 0, 40]) === 15 && w.ApiReferidos.pctFor(2, [15, 0, 40]) === 0 && w.ApiReferidos.pctFor(4, [15, 0, 40]) === 40 && w.ApiReferidos.maxFor([15, 0, 40]) === 3);
t('sin sesión no se finge: state() null y use() avisa', await (async () => {
  const trampa = w.sb;
  w.sb = null;                                   // sin cliente = sin sesión
  const s = await w.ApiReferidos.state().catch(() => 'x');
  const u = await w.ApiReferidos.use(1).then(() => null, (e) => e.message);
  w.sb = trampa;
  return s === null && /sesión/.test(u || '');
})());

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── APAGADO (así nace) ──');
await b.montar('historial');
b.ponerReferidos();
RD.enabled = false;
await b.recargar();
t('enabled() false y summary() null', w.AuxReferidos.enabled() === false && w.AuxReferidos.summary() === null);
AS.setTab('inicio');
await wait(60);
t('Inicio: sin tarjeta «Tu bono»', !homeEl(b).querySelector('[data-ref-card]'));
AS.setTab('perfil');
await wait(60);
let fila = b.q('[data-me="row-invite"]');
t('Perfil: «Invitar colegas · Todavía no disponible · Pronto», sin acción', fila && /Todavía no disponible/.test(txt(fila)) && /Pronto/.test(txt(fila)) && !fila.getAttribute('data-rx'), fila && fila.outerHTML.slice(0, 200));
let L = await abrir(b);
t('la pantalla dice que todavía no está disponible (sin código, sin vitrina)', L && /todavía no está disponible/.test(txt(L)) && !L.querySelector('.rx-shelf') && !L.querySelector('.rx-code'));
AS.popAll();

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── ENCENDIDO · Inicio y Perfil ──');
RD.enabled = true;
RD.refs = b.gente(3, ['ok', 'ok', 'wait']);
await b.recargar();
t('enabled() true', w.AuxReferidos.enabled() === true);
let sm = w.AuxReferidos.summary();
t('summary(): 2 para usar, 1 esperando, máximo 5, mes enero', sm && sm.have === 2 && sm.available === 2 && sm.waiting === 1 && sm.max === 5 && sm.month === 'enero', sm);
AS.setTab('inicio');
await wait(60);
let card = homeEl(b).querySelector('[data-ref-card]');
t('Inicio: la tarjeta del diseño (rx-bono) «Tu bono · 2 de 5»', card && card.classList.contains('rx-bono') && /Tu bono/.test(txt(card.querySelector('.rx-bono-h'))) && /2 de 5/.test(txt(card.querySelector('.rx-bono-h b'))), card && card.outerHTML.slice(0, 300));
t('dice lo que falta para el premio QUE SIGUE: «Te falta 1 colega para el 50 %»', card && txt(card.querySelector('.rx-bono-t')) === 'Te falta 1 colega para el 50 %', card && txt(card.querySelector('.rx-bono-t')));
t('5 puntos, 2 llenos', card && card.querySelectorAll('.rx-bono-dots i').length === 5 && card.querySelectorAll('.rx-bono-dots i.on').length === 2);
b.click(card);
await wait(80);
t('tocar la tarjeta abre la pantalla', !!layer(b, 'referidos'));
AS.popAll();
AS.setTab('perfil');
await wait(60);
fila = b.q('[data-me="row-invite"]');
t('Perfil: «Invitar colegas · 2 referidos para usar» y abre la pantalla', fila && /2 referidos para usar/.test(txt(fila)) && fila.getAttribute('data-rx') === 'ref-open', fila && txt(fila));
t('Perfil: Puntos Rendio sigue «Pronto» (son programas distintos)', /Pronto/.test(txt(b.q('[data-me="row-points"]'))));
b.click(fila);
await wait(80);
t('la fila de Perfil abre la pantalla', !!layer(b, 'referidos'));
AS.popAll();
await b.montar('a-bordo-salida');
AS.setTab('inicio');
await wait(60);
t('con un viaje en curso no hay tarjeta', !!homeEl(b) && !homeEl(b).querySelector('[data-ref-card]'));
await b.montar('historial');
b.ponerReferidos();
await b.recargar();

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── La pantalla (la «Invitar colegas» del diseño) ──');
L = await abrir(b);
t('título «Invitar colegas»', /Invitar colegas/.test(txt(L.querySelector('.rx-head'))));
let hero = L.querySelector('.rx-inv-hero');
t('héroe rx-inv-hero: «Tu bono» + lo que falta + puntos grandes', hero && txt(hero.querySelector('span')) === 'Tu bono' && txt(hero.querySelector('h2')) === 'Te falta 1 colega para el 50 %' && !!hero.querySelector('.rx-bono-dots.lg'), hero && txt(hero));
t('con 2, el subtítulo dice qué puede hacer hoy: usar 1 y guardar el otro', /Hoy puedes usar 1 \(10 % menos\) y el otro te queda guardado/.test(txt(hero.querySelector('.rx-inv-sub'))), txt(hero.querySelector('.rx-inv-sub')));
t('5 puntos con su --k (crecen uno tras otro), 2 llenos', hero.querySelectorAll('.rx-bono-dots i').length === 5 && hero.querySelectorAll('.rx-bono-dots i.on').length === 2 && /--k:\s*4/.test(hero.querySelectorAll('.rx-bono-dots i')[4].getAttribute('style')));
let filas = [...L.querySelectorAll('.rx-shelf')];
t('vitrina rx-shelf: 3 premios 10 · 50 · 100', filas.length === 3 && JSON.stringify(filas.map(f => txt(f.querySelector('.rx-row-tx b')))) === JSON.stringify(['10 % menos', '50 % menos', '100 % menos']), filas.map(f => txt(f.querySelector('.rx-row-tx b'))));
t('cada fila dice lo que cuesta: «1 referido», «3 referidos», «5 referidos»', JSON.stringify(filas.map(f => txt(f.querySelector('button')))) === JSON.stringify(['1 referido', '3 referidos', '5 referidos']) && JSON.stringify(filas.map(f => f.querySelector('button').getAttribute('data-n'))) === '["1","3","5"]', filas.map(f => txt(f.querySelector('button'))));
t('los pesos salen de la mensualidad real: $50.000 · $250.000 · $500.000',
  JSON.stringify(filas.map(f => txt(f.querySelector('.rx-row-tx span')))) === JSON.stringify(['$50.000', '$250.000', '$500.000'].map(m => 'Ahorras ' + m)), filas.map(f => txt(f.querySelector('.rx-row-tx span'))));
t('el rótulo de la vitrina dice a qué cuenta van: «Usar en mi cuenta de enero»', txt(L.querySelector('[data-k="lbl-use"]')) === 'Usar en mi cuenta de enero', txt(L.querySelector('[data-k="lbl-use"]')));
t('con 2 referidos: solo se puede el premio de 1; el de 3 y el de 5 apagados (.no + disabled)',
  JSON.stringify(filas.map(f => [f.classList.contains('no'), f.querySelector('button').disabled])) === JSON.stringify([[false, false], [true, true], [true, true]]));
t('la nota dice que se usan de a 1, 3 o 5 y que no se vencen', /Se usan de a 1, 3 o 5 en una misma cuenta/.test(txt(L.querySelector('.rx-note'))) && /no se vencen/.test(txt(L.querySelector('.rx-note'))), txt(L.querySelector('.rx-note')));
t('al final, el botón «Términos y condiciones» (ghost)', (() => { const x = L.querySelector('[data-rx="ref-terms"]'); return x && x.classList.contains('rx-btn') && x.classList.contains('ghost') && txt(x) === 'Términos y condiciones'; })());
t('código real + Copiar', txt(L.querySelector('.rx-code b')) === 'MARTA-OLV' && !L.querySelector('.rx-code button').disabled);
t('compartir: WhatsApp (principal) y enlace (secundario)', /Enviar por WhatsApp/.test(txt(L.querySelector('.rx-share .rx-btn.pri'))) && /Compartir enlace/.test(txt(L.querySelector('.rx-share .rx-btn.sec'))));
let inv = [...L.querySelectorAll('.rx-group .rx-row')];
t('«Invitaste a»: 3, con su estado', inv.length === 3 && /Diana R\./.test(txt(inv[0])) && /disponible/.test(txt(inv[0])) && /falta su primera mensualidad/.test(txt(inv[2])), inv.map(txt));
t('disponible = «+1»; esperando = punto que late', !!inv[0].querySelector('.rx-plus') && txt(inv[0].querySelector('.rx-plus')) === '+1' && !!inv[2].querySelector('.rx-wait-dot'));
t('sin «Dejar de usar» mientras no use ninguno', !L.querySelector('[data-rx="ref-stop"]'));

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── Usar referidos: hoja → base → fiesta ──');
b.click(filas[1].querySelector('button'));
await wait(40);
t('un premio que no alcanza no abre nada', !b.q('.rx-sheet .rx-sh'));
b.click(filas[0].querySelector('button'));
await wait(60);
let sh = b.q('.rx-sheet .rx-sh');
t('la hoja del diseño (rx-sh) con su ícono y el título del premio', sh && !!sh.querySelector('.rx-sh-ic.pts') && txt(sh.querySelector('h3')) === '10 % de tu mensualidad', sh && txt(sh));
t('la cuenta completa: usas 1, queda 1 guardado, −$50.000, pagas $450.000 en vez de $500.000',
  sh && /Usas 1 referido y te queda 1 guardado/.test(txt(sh.querySelector('p'))) && /Se descuentan \$50\.000 de tu cuenta de enero: pagas \$450\.000 en vez de \$500\.000/.test(txt(sh.querySelector('p'))), sh && txt(sh.querySelector('p')));
t('el gancho: «Con 1 colega más te alcanza para el 50 %. Si esperas, los usas juntos.»', sh && txt(sh.querySelector('[data-ref-hint]')) === 'Con 1 colega más te alcanza para el 50 %. Si esperas, los usas juntos.', sh && txt(sh.querySelector('[data-ref-hint]')));
t('avisa que la cuenta todavía no está abierta y que se puede cambiar', sh && /todavía no está abierta/.test(txt(sh.querySelector('[data-ref-note]'))) && /puedes cambiarlo/.test(txt(sh.querySelector('[data-ref-note]'))));
t('botones: «Usar 1 referido» (pts) y «Ahora no» (ghost, sheet-close)', sh && txt(sh.querySelector('.rx-btn.pts')) === 'Usar 1 referido' && sh.querySelector('.rx-btn.ghost').getAttribute('data-rx') === 'sheet-close');
// La base dice que no.
RD.useErr = 'Tu comprobante de esa cuenta está en revisión: por ahora no se pueden cambiar sus referidos';
b.click(sh.querySelector('.rx-btn.pts'));
await wait(80);
sh = b.q('.rx-sheet .rx-sh');
t('un «no» de la base se ve en la hoja, con sus palabras, y no hay fiesta', sh && !sh.querySelector('.rx-pts-err').hidden && /en revisión/.test(txt(sh.querySelector('.rx-pts-err'))) && !b.q('.rx-over') && !sh.querySelector('.rx-btn.pts').disabled);
RD.useErr = null;
const nodoHero = L.querySelector('.rx-inv-hero');
b.click(sh.querySelector('.rx-btn.pts'));
await wait(60);
t('se le pide a la base «usar 1» (una vez más, tras el error)', JSON.stringify(RD.calls) === '[["use",1],["use",1]]', RD.calls);
t('la hoja se cierra (.out)', !!b.q('.rx-sheet-bg.out') || !b.q('.rx-sheet'));
t('todavía no hay fiesta (llega a los 240 ms)', !b.q('.rx-over'));
await wait(300);
let fiesta = b.q('.rx-over');
t('la fiesta del diseño: rx-over pts + 26 papelitos + visto', fiesta && fiesta.classList.contains('pts') && fiesta.querySelectorAll('.rx-confetti i').length === 26 && !!fiesta.querySelector('.rx-check'), fiesta && fiesta.outerHTML.slice(0, 200));
t('dice qué pasó: «10 % menos en tu cuenta de enero. Entra apenas se abra.»', fiesta && /¡Listo!/.test(txt(fiesta)) && /10 % menos en tu cuenta de enero\. Entra apenas se abra\./.test(txt(fiesta)), fiesta && txt(fiesta));
t('el héroe es el MISMO nodo (se concilia, no vuelve a entrar)', L.querySelector('.rx-inv-hero') === nodoHero);
t('el héroe sigue empujando al premio que sigue y dice lo que usa y lo que guarda', txt(L.querySelector('.rx-inv-hero h2')) === 'Te falta 1 colega para el 50 %' && /Usas 1 y tienes 1 más guardado/.test(txt(L.querySelector('.rx-inv-sub'))), txt(L.querySelector('.rx-inv-hero')));
b.click(fiesta.querySelector('.rx-btn'));
await wait(40);
t('«Genial» cierra la fiesta', !b.q('.rx-over'));
filas = [...L.querySelectorAll('.rx-shelf')];
t('el premio de 1 queda marcado «En uso»; el de 3 y el de 5 siguen apagados',
  filas[0].classList.contains('rx-ref-cur') && txt(filas[0].querySelector('button')) === 'En uso' && filas[0].querySelector('button').disabled
  && filas[1].querySelector('button').disabled && filas[2].querySelector('button').disabled, filas.map(f => txt(f.querySelector('button'))));
inv = [...L.querySelectorAll('.rx-group .rx-row')];
t('«Invitaste a»: uno «En uso · espera tu próxima cuenta» y el otro sigue disponible', /En uso · espera tu próxima cuenta/.test(txt(inv[0])) && /en uso/.test(txt(inv[0].querySelector('.rx-minus'))) && /disponible/.test(txt(inv[1])), inv.map(txt));
t('aparece «Dejar de usar mis referidos» (el botón ghost de siempre)', (() => { const s = L.querySelector('[data-rx="ref-stop"]'); return s && s.classList.contains('rx-btn') && s.classList.contains('ghost'); })());

console.log('\n── Llega el tercero: subir a 3, bajar a 1, dejar de usar ──');
RD.refs[2].state = 'ok';                       // Sara pagó su primera mensualidad
await b.recargar();
filas = [...L.querySelectorAll('.rx-shelf')];
t('con 3 (1 en uso + 2 guardados): se enciende el premio de 3 y el héroe apunta al mes gratis', !filas[1].querySelector('button').disabled && filas[2].querySelector('button').disabled && txt(L.querySelector('.rx-inv-hero h2')) === 'Te faltan 2 colegas para un mes gratis', txt(L.querySelector('.rx-inv-hero h2')));
b.click(filas[1].querySelector('button'));
await wait(60);
sh = b.q('.rx-sheet .rx-sh');
t('subir a 3: «Pasas de usar 1 a usar 3 referidos y no te queda ninguno guardado» · $250.000', sh && /Pasas de usar 1 a usar 3 referidos y no te queda ninguno guardado/.test(txt(sh.querySelector('p'))) && /Se descuentan \$250\.000/.test(txt(sh.querySelector('p'))), sh && txt(sh.querySelector('p')));
t('el gancho apunta al mes gratis: «Con 2 colegas más…»', sh && /Con 2 colegas más te alcanza para un mes gratis/.test(txt(sh.querySelector('[data-ref-hint]'))), sh && txt(sh.querySelector('[data-ref-hint]')));
b.click(sh.querySelector('.rx-btn.pts'));
await wait(360);
t('la base recibe «usar 3»', JSON.stringify(RD.calls[RD.calls.length - 1]) === '["use",3]');
t('la fiesta dice «50 % menos en tu cuenta de enero»', /50 % menos en tu cuenta de enero/.test(txt(b.q('.rx-over'))), txt(b.q('.rx-over')));
b.click(b.q('.rx-over .rx-btn'));
await wait(40);
t('el héroe ahora dice «Usas 3 referidos: 50 % menos en enero»', txt(L.querySelector('.rx-inv-hero h2')) === 'Usas 3 referidos: 50 % menos en enero', txt(L.querySelector('.rx-inv-hero h2')));
filas = [...L.querySelectorAll('.rx-shelf')];
t('el premio de 3 queda «En uso»; el de 1 se puede (bajar); el de 5 apagado', txt(filas[1].querySelector('button')) === 'En uso' && !filas[0].querySelector('button').disabled && filas[2].querySelector('button').disabled);
b.click(filas[0].querySelector('button'));
await wait(60);
sh = b.q('.rx-sheet .rx-sh');
t('bajar a 1: «Pasas de usar 3 a usar 1 referido y te quedan 2 guardados»', sh && /Pasas de usar 3 a usar 1 referido y te quedan 2 guardados/.test(txt(sh.querySelector('p'))) && /Se descuentan \$50\.000/.test(txt(sh.querySelector('p'))), sh && txt(sh.querySelector('p')));
t('y le avisa lo que deja de ganar: «Ya te alcanza para el 50 %: usando 3 juntos ahorras $250.000.»', sh && txt(sh.querySelector('[data-ref-hint]')) === 'Ya te alcanza para el 50 %: usando 3 juntos ahorras $250.000.', sh && txt(sh.querySelector('[data-ref-hint]')));
b.click(sh.querySelector('.rx-btn.pts'));
await wait(360);
t('la base recibe «usar 1»', JSON.stringify(RD.calls[RD.calls.length - 1]) === '["use",1]');
b.click(b.q('.rx-over .rx-btn'));
await wait(40);
t('héroe: usa 1 y tiene 2 guardados', /Usas 1 y tienes 2 más guardados/.test(txt(L.querySelector('.rx-inv-sub'))), txt(L.querySelector('.rx-inv-sub')));
b.click(L.querySelector('[data-rx="ref-stop"]'));
await wait(60);
sh = b.q('.rx-sheet .rx-sh');
t('dejar de usar: hoja que dice que la cuenta vuelve a $500.000 y que quedan guardados', sh && txt(sh.querySelector('h3')) === 'Dejar de usar tus referidos' && /vuelve a su valor completo \(\$500\.000\)/.test(txt(sh.querySelector('p'))) && /quedan guardados/.test(txt(sh.querySelector('p'))), sh && txt(sh));
b.click(sh.querySelector('[data-rx="ref-stop-go"]'));
await wait(120);
t('la base recibe «usar 0», sin fiesta, con un aviso corto', JSON.stringify(RD.calls[RD.calls.length - 1]) === '["use",0]' && !b.q('.rx-over') && b.toasts.concat(b.qa('.rx-toast').map(txt)).some(x => /quedaron guardados/.test(x)), [RD.calls, b.toasts]);
t('vuelve a tener 3 para usar', txt(L.querySelector('.rx-inv-hero h2')) === 'Te faltan 2 colegas para un mes gratis' && /Con los 3 que tienes: 50 % menos/.test(txt(L.querySelector('.rx-inv-sub'))) && !L.querySelector('[data-rx="ref-stop"]'), txt(L.querySelector('.rx-inv-hero')));
// Aunque alguien fuerce el botón, 2 no es un premio: la pantalla no abre nada.
await wait(320);                               // la hoja de «dejar de usar» termina de irse
{ const forzado = w.document.createElement('button');
  forzado.setAttribute('data-rx', 'ref-use'); forzado.setAttribute('data-n', '2');
  L.querySelector('.rx-shelf').appendChild(forzado);
  t('(antes de forzar no hay ninguna hoja abierta)', !b.q('.rx-sheet .rx-sh'));
  b.click(forzado);
  await wait(60);
  t('pedir 2 (que no es un premio) no abre la hoja', !b.q('.rx-sheet .rx-sh'));
  forzado.setAttribute('data-n', '3');
  b.click(forzado);
  await wait(60);
  t('(y el mismo botón pidiendo 3 sí la abre: la prueba de arriba no pasa por casualidad)', !!b.q('.rx-sheet .rx-sh') && /50 % de tu mensualidad/.test(txt(b.q('.rx-sheet .rx-sh h3'))));
  b.click(b.q('.rx-sheet .rx-sh [data-rx="sheet-close"]'));
  await wait(320);
  forzado.remove(); }

console.log('\n── Cuenta ya abierta, 100 %, bloqueos ──');
RD.refs = b.gente(5, 'ok'); RD.open = true; RD.calls.length = 0;
await b.recargar();
filas = [...L.querySelectorAll('.rx-shelf')];
t('con 5: «Ya te alcanza para un mes gratis» y los 3 premios encendidos', txt(L.querySelector('.rx-inv-hero h2')) === 'Ya te alcanza para un mes gratis' && filas.length === 3 && filas.every(f => !f.querySelector('button').disabled));
b.click(filas[2].querySelector('button'));
await wait(60);
sh = b.q('.rx-sheet .rx-sh');
t('100 %: «no pagas mensualidad ese mes» y avisa que queda pagada y no se deshace', sh && /Se descuentan \$500\.000 de tu cuenta de enero: no pagas mensualidad ese mes/.test(txt(sh.querySelector('p'))) && /queda pagada de una vez/.test(txt(sh.querySelector('[data-ref-note]'))) && /no se puede deshacer/.test(txt(sh.querySelector('[data-ref-note]'))), sh && txt(sh));
b.click(sh.querySelector('.rx-btn.pts'));
await wait(360);
fiesta = b.q('.rx-over');
t('fiesta: «Tu cuenta quedó pagada con 5 referidos»', fiesta && /Tu cuenta quedó pagada con 5 referidos/.test(txt(fiesta)), fiesta && txt(fiesta));
b.click(fiesta.querySelector('.rx-btn'));
await wait(40);
inv = [...L.querySelectorAll('.rx-group .rx-row')];
t('los 5 quedan «Usado en tu cuenta de enero» y ya no hay nada que usar', inv.length === 5 && inv.every(r => /Usado en tu cuenta de enero/.test(txt(r))) && [...L.querySelectorAll('.rx-shelf button')].every(x => x.disabled));
t('el héroe vuelve a invitar', txt(L.querySelector('.rx-inv-hero h2')) === 'Invita a un colega y baja tu mensualidad');
// Comprobante en revisión.
RD.refs = b.gente(3, ['using', 'ok', 'ok']); RD.refs[0].period = '2027-02-01';
RD.period = '2027-02-01'; RD.open = true; RD.locked = true;
await b.recargar();
t('comprobante en revisión: lo dice y no deja cambiar nada', /comprobante de febrero está en revisión/.test(txt(L.querySelector('.rx-note'))) && [...L.querySelectorAll('.rx-shelf button')].every(x => x.disabled) && !L.querySelector('[data-rx="ref-stop"]'), txt(L.querySelector('.rx-note')));
// Sin cuenta de cobro.
RD.refs = b.gente(2, 'ok'); RD.locked = false; RD.open = false; RD.period = null; RD.base = null;
RD.reason = 'Todavía no tienes cuenta de cobro. Tus referidos quedan guardados.';
await b.recargar();
t('sin cuenta de cobro: dice por qué (con las palabras de la base) y no deja usar', /Todavía no tienes cuenta de cobro/.test(txt(L.querySelector('.rx-note'))) && [...L.querySelectorAll('.rx-shelf button')].every(x => x.disabled));
t('sin mensualidad conocida NO promete pesos', [...L.querySelectorAll('.rx-shelf .rx-row-tx span')].every(s => !/\$/.test(txt(s))), [...L.querySelectorAll('.rx-shelf .rx-row-tx span')].map(txt));
// Vuelve la cuenta pero sin saber la mensualidad: la hoja tampoco inventa pesos.
RD.reason = ''; RD.period = '2027-02-01';
await b.recargar();
b.click(L.querySelectorAll('.rx-shelf button')[0]);
await wait(60);
sh = b.q('.rx-sheet .rx-sh');
t('la hoja sin mensualidad: «Se descuenta el 10 % de la mensualidad de tu cuenta de febrero» (sin pesos)', sh && /Se descuenta el 10 % de la mensualidad de tu cuenta de febrero/.test(txt(sh.querySelector('p'))) && !/\$/.test(txt(sh.querySelector('p'))), sh && txt(sh.querySelector('p')));
b.click(sh.querySelector('[data-rx="sheet-close"]'));
await wait(260);
RD.base = 500000; RD.period = '2027-01-01';

console.log('\n── Estados del héroe ──');
RD.refs = [];
await b.recargar();
t('sin nadie: «Invita a un colega y baja tu mensualidad» + los premios escritos + «Todavía nadie»', txt(L.querySelector('.rx-inv-hero h2')) === 'Invita a un colega y baja tu mensualidad' && /1 → 10 % · 3 → 50 % · 5 → 100 %\.$/.test(txt(L.querySelector('.rx-inv-sub'))) && /Todavía nadie/.test(txt(L.querySelector('.rx-group'))), txt(L.querySelector('.rx-inv-sub')));
RD.refs = b.gente(1, 'wait');
await b.recargar();
t('uno registrado sin pagar: «Tu colega ya se registró: cuenta cuando pague su primera mensualidad»', txt(L.querySelector('.rx-inv-hero h2')) === 'Tu colega ya se registró: cuenta cuando pague su primera mensualidad');
RD.refs = b.gente(4, 'ok');
await b.recargar();
filas = [...L.querySelectorAll('.rx-shelf')];
t('con 4: «Te falta 1 colega para un mes gratis» · hoy puede usar 3 y guardar 1', txt(L.querySelector('.rx-inv-hero h2')) === 'Te falta 1 colega para un mes gratis' && /Hoy puedes usar 3 \(50 % menos\) y el otro te queda guardado/.test(txt(L.querySelector('.rx-inv-sub')))
  && JSON.stringify(filas.map(f => f.querySelector('button').disabled)) === '[false,false,true]', txt(L.querySelector('.rx-inv-hero')));
RD.ladder = [15, 0, 40];
await b.recargar();
t('si el jefe cambia los premios (15 · 0 · 40): 2 premios, 3 puntos, «el 40 %»', L.querySelectorAll('.rx-shelf').length === 2 && L.querySelectorAll('.rx-inv-hero .rx-bono-dots i').length === 3 && /Ya te alcanza para el 40 %/.test(txt(L.querySelector('.rx-inv-hero h2'))) && /Se usan de a 1 o 3 /.test(txt(L.querySelector('.rx-note'))), txt(L.querySelector('.rx-inv-hero h2')));
RD.ladder = LADDER.slice();

console.log('\n── Términos y condiciones ──');
RD.refs = b.gente(2, 'ok');
await b.recargar();
b.click(L.querySelector('[data-rx="ref-terms"]'));
await wait(60);
let bases = b.q('.rx-sheet .rx-sh.rx-ref-bases');
t('abre la hoja «Términos y condiciones · Programa de referidos»', bases && txt(bases.querySelector('h3')) === 'Términos y condiciones' && txt(bases.querySelector('.rx-ref-bsub')) === 'Programa de referidos', bases && txt(bases).slice(0, 80));
t('10 puntos numerados', bases && bases.querySelectorAll('.rx-ref-bl > li').length === 10 && JSON.stringify([...bases.querySelectorAll('.rx-ref-bl > li > i')].map(txt)) === JSON.stringify(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']));
t('el cuadro de premios sale de la lista del programa: 1 → 10 % menos · 3 → 50 % menos · 5 → Mes gratis',
  bases && JSON.stringify([...bases.querySelectorAll('.rx-ref-bq > div')].map(d => [txt(d.querySelector('b')), txt(d.querySelector('em'))])) === JSON.stringify([['1 referido', '10 % menos'], ['3 referidos', '50 % menos'], ['5 referidos', 'Mes gratis']]), bases && txt(bases.querySelector('.rx-ref-bq')));
t('dicen las reglas que la base aplica: primer viaje, primera mensualidad, de a 1, 3 o 5, no se vencen, solo la mensualidad',
  bases && /antes de su primer viaje/.test(txt(bases)) && /paga su primera mensualidad/.test(txt(bases)) && /Se usan de a 1, 3 o 5 en una misma cuenta de cobro/.test(txt(bases)) && /No se vencen/.test(txt(bases)) && /solo sobre la mensualidad/.test(txt(bases)) && /no se suma con otros descuentos/.test(txt(bases)));
t('«Entendido» la cierra', bases && bases.querySelector('.rx-btn').getAttribute('data-rx') === 'sheet-close' && txt(bases.querySelector('.rx-btn')) === 'Entendido');
b.click(bases.querySelector('.rx-btn'));
await wait(260);

console.log('\n── Compartir el código ──');
RD.refs = b.gente(2, 'ok');
await b.recargar();
let copiado = null, abierto = null;
Object.defineProperty(w.navigator, 'clipboard', { configurable: true, value: { writeText: async (x) => { copiado = x; } } });
w.open = (u) => { abierto = u; return {}; };
b.click(L.querySelector('[data-rx="ref-copy"]'));
await wait(40);
t('Copiar: el código al portapapeles', copiado === 'MARTA-OLV', copiado);
b.click(L.querySelector('[data-rx="ref-wa"]'));
await wait(40);
t('WhatsApp: wa.me con el texto y el código', abierto && /^https:\/\/wa\.me\/\?text=/.test(abierto) && /MARTA-OLV/.test(decodeURIComponent(abierto)), abierto);
copiado = null;
b.click(L.querySelector('[data-rx="ref-share"]'));
await wait(40);
t('Compartir (sin navigator.share): copia el enlace ?ref=MARTA-OLV', /\?ref=MARTA-OLV/.test(copiado || ''), copiado);

console.log('\n── Convivencia con Rendio Points, registro y enlace ──');
// El arnés reemplaza las ayudas de ApiPuntos por dobles asíncronos: el enlace
// igual sale como texto (cae al propio).
t('el enlace de invitar siempre es texto, aunque ApiPuntos.inviteLink no lo devuelva', (() => {
  const orig = w.ApiPuntos.inviteLink;
  w.ApiPuntos.inviteLink = () => Promise.resolve('x');
  const v = w.ApiReferidos.inviteLink('marta-olv');
  w.ApiPuntos.inviteLink = orig;
  return typeof v === 'string' && /\?ref=MARTA-OLV$/.test(v);
})());
// Con Puntos encendido también: el bono de Puntos no se pinta (uno solo, el de la escalera).
AS.popAll();
if (w.AuxPuntos) {
  w.AuxPuntos.enabled = () => true;
  w.AuxPuntos.summary = () => ({ balance: 200, nextRewardPts: 400, nextRewardName: 'x', invitedCount: 2, invitedDone: 1, values: { invite: 40, neighbor: 80 } });
  const html = w.AuxPuntos.pocketHTML({ d: 2 });
  t('Puntos encendido + referidos encendidos: la billetera sí, su bono «Invitar colegas» no', /rx-pocket/.test(html) && !/rx-bono/.test(html), html.slice(0, 160));
  Object.assign(w.AuxPuntos, b.AUXP);
}
t('el registro pide «¿Te invitó alguien?» con SOLO los referidos encendidos', (() => {
  const src = read('aux-registro.js');
  return /aux_points_enabled === true \|\| g\.settings\.aux_referrals_enabled === true/.test(src);
})());
w.location.hash = '#/referidos';
w.dispatchEvent(new w.HashChangeEvent('hashchange'));
await wait(120);
t('el enlace del aviso (#/referidos) abre la pantalla', !!layer(b, 'referidos'));
AS.popAll();

console.log('\n── Otra cuenta en el mismo teléfono ──');
A.state.profile = { ...A.state.profile, id: 'otra-cuenta' };
RD.refs = [];
t('al cambiar de cuenta no queda nada de la anterior hasta que la base conteste', (() => { w.AuxReferidos.enabled(); const c = w.AuxReferidos._st().C; return c.state === undefined || (c.state && c.state.referrals.length === 0); })());
await wait(60);

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── El jefe (#referidos-ui) ──');
for (const f of ['admin-referidos.js']) { try { w.eval(read(f)); } catch (e) { b.errors.push(f + ': ' + e.message); } }
t('window.renderReferidos existe', typeof w.renderReferidos === 'function');
const AD = {
  enabled: false, ladder: LADDER.slice(), calls: [],
  rows: [
    { id: 'r1', referrerAux: 'a-laura', referrerName: 'Laura Gómez', referredAux: 'a-diana', referredName: 'Diana Restrepo', code: 'LAURA-OLV', byHand: false, claimedAt: hace(400), qualifiedAt: hace(300), reservedAt: hace(10), consumedAt: null, statementId: 'st1', period: '2027-01-01', pct: 10, state: 'using' },
    { id: 'r2', referrerAux: 'a-laura', referrerName: 'Laura Gómez', referredAux: 'a-juan', referredName: 'Juan Pablo Ríos', code: 'LAURA-OLV', byHand: true, claimedAt: hace(380), qualifiedAt: hace(290), reservedAt: null, consumedAt: null, statementId: null, period: null, pct: null, state: 'ok' },
    { id: 'r3', referrerAux: 'a-marta', referrerName: 'Marta Ríos', referredAux: 'a-sara', referredName: 'Sara Mejía', code: 'MARTA-OLV', byHand: false, claimedAt: hace(50), qualifiedAt: null, reservedAt: null, consumedAt: null, statementId: null, period: null, pct: null, state: 'wait' },
    { id: 'r4', referrerAux: 'a-marta', referrerName: 'Marta Ríos', referredAux: 'a-andres', referredName: 'Andrés Cano', code: 'MARTA-OLV', byHand: false, claimedAt: hace(900), qualifiedAt: hace(800), reservedAt: hace(700), consumedAt: hace(600), statementId: 'st0', period: '2026-11-01', pct: 10, state: 'used' },
  ],
};
Object.assign(w.ApiReferidos, {
  adminList: async () => clone({ enabled: AD.enabled, ladder: AD.ladder, rows: AD.rows }),
  adminSave: async (p) => { AD.calls.push(['save', clone(p)]); const pos = p.ladder.filter(n => n > 0); if (pos.some((n, i) => i > 0 && n < pos[i - 1])) throw new Error('Un premio no puede dar menos que el anterior'); AD.enabled = p.enabled; AD.ladder = p.ladder; return clone({ enabled: AD.enabled, ladder: AD.ladder, rows: AD.rows }); },
  adminLink: async (referred, referrer) => { AD.calls.push(['link', referred, referrer]); AD.rows.unshift({ id: 'r5', referrerAux: referrer, referrerName: 'Laura Gómez', referredAux: referred, referredName: 'Camila Ruiz', code: 'LAURA-OLV', byHand: true, claimedAt: hace(0), qualifiedAt: null, state: 'wait' }); return { ok: true, qualified: false }; },
  adminUnlink: async (referred) => { AD.calls.push(['unlink', referred]); AD.rows = AD.rows.filter(r => r.referredAux !== referred); return { ok: true }; },
  adminRelease: async (stId) => { AD.calls.push(['release', stId]); AD.rows.filter(r => r.statementId === stId).forEach(r => { r.state = 'ok'; r.statementId = null; r.period = null; r.pct = null; }); return {}; },
});
w.Api = Object.assign(w.Api || {}, { listAuxiliares: async () => [{ id: 'a-laura', name: 'Laura Gómez' }, { id: 'a-camila', name: 'Camila Ruiz' }, { id: 'a-x', name: 'Borrada', deleted: true }] });
w.renderReferidos();
await wait(60);
const J = () => w.document.getElementById('referidos-ui');
const jq = (s) => J().querySelector(s);
const jqa = (s) => [...J().querySelectorAll(s)];
t('encabezado con los tres premios escritos y el estado «Apagado» con su botón «Encenderlo»', /Referidos/.test(txt(jq('.sh-phead h1'))) && /Se usan de a 1, 3 o 5/.test(txt(jq('.sh-phead p'))) && /1 → 10 % · 3 → 50 % · 5 → 100 %/.test(txt(jq('.sh-phead p'))) && !/30 %|80 %/.test(txt(jq('.sh-phead p'))) && /Apagado/.test(txt(jq('.pt-state.off'))) && !!jq('.pt-state [data-rf="view"][data-v="programa"]'), txt(jq('.sh-phead')));
t('4 referidos, cada uno con su estado', jqa('.pt-card.red').length === 4 && JSON.stringify(jqa('.pt-card.red .pt-tag').map(txt)) === JSON.stringify(['En uso', 'Disponible', 'Falta su primer pago', 'Gastado']), jqa('.pt-card.red .pt-tag').map(txt));
t('dice quién invitó, el código, si fue a mano y en qué cuenta está', /Invitado por Laura Gómez · código LAURA-OLV · registrado a mano/.test(txt(jqa('.pt-card.red')[1])) && /Cuenta de enero · 10 %/.test(txt(jqa('.pt-card.red')[0])) && /Se gastó en/.test(txt(jqa('.pt-card.red')[3])) && /Cuenta de noviembre · 10 %/.test(txt(jqa('.pt-card.red')[3])), txt(jqa('.pt-card.red')[1]));
t('acciones según el estado: en uso → «Sacar de la cuenta»; esperando → «Quitar»; gastado → ninguna de las dos',
  !!jqa('.pt-card.red')[0].querySelector('[data-rf="release-open"]') && !jqa('.pt-card.red')[0].querySelector('[data-rf="unlink-open"]')
  && !!jqa('.pt-card.red')[2].querySelector('[data-rf="unlink-open"]') && !jqa('.pt-card.red')[3].querySelector('[data-rf="release-open"],[data-rf="unlink-open"]'));
b.click(jq('[data-rf="filter"][data-v="wait"]'));
await wait(20);
t('filtro «Falta su pago»: 1', jqa('.pt-card.red').length === 1 && /Sara Mejía/.test(txt(jq('.pt-card.red'))));
b.click(jq('[data-rf="filter"][data-v="all"]'));
await wait(20);
const buscador = jq('[data-rf-f="q"]');
buscador.value = 'andres';
buscador.dispatchEvent(new w.Event('input', { bubbles: true }));
await wait(20);
t('buscar «andres» (sin tilde) encuentra a Andrés Cano', jqa('.pt-card.red').length === 1 && /Andrés Cano/.test(txt(jq('.pt-card.red'))));
jq('[data-rf-f="q"]').value = '';
jq('[data-rf-f="q"]').dispatchEvent(new w.Event('input', { bubbles: true }));
await wait(20);
// Sacar de la cuenta (pide confirmar y dice cuántos salen).
b.click(jqa('.pt-card.red')[0].querySelector('[data-rf="release-open"]'));
await wait(20);
t('sacar de la cuenta pide confirmar y dice que sale el referido de esa cuenta', /Sale el referido/.test(txt(jqa('.pt-card.red')[0])) && !!jq('[data-rf="release-go"]'), txt(jqa('.pt-card.red')[0]));
b.click(jq('[data-rf="release-go"]'));
await wait(80);
t('la base recibe la cuenta; los dos quedan «Disponible»', JSON.stringify(AD.calls[AD.calls.length - 1]) === '["release","st1"]' && jqa('.pt-card.red .pt-tag').filter(x => txt(x) === 'Disponible').length === 2, AD.calls);
// Quitar uno mal registrado.
b.click(jqa('.pt-card.red')[2].querySelector('[data-rf="unlink-open"]'));
await wait(20);
b.click(jq('[data-rf="unlink-go"]'));
await wait(80);
t('quitar: la base recibe al invitado y sale de la lista', JSON.stringify(AD.calls[AD.calls.length - 1]) === '["unlink","a-sara"]' && jqa('.pt-card.red').length === 3);
// Registrar a mano.
b.click(jq('[data-rf="link-open"]'));
await wait(60);
t('registrar a mano: dos listas con los tripulantes (sin eliminados)', jqa('.rf-link select').length === 2 && jq('[data-rf-f="referrer"]').querySelectorAll('option').length === 3, jq('.rf-link') && txt(jq('.rf-link')));
b.click(jq('[data-rf="link-go"]'));
await wait(30);
t('sin elegir, lo dice', /Elige quién invitó y a quién/.test(txt(jq('.rf-link .pt-err'))));
const pick = (f, v) => { const s = jq('[data-rf-f="' + f + '"]'); s.value = v; s.dispatchEvent(new w.Event('change', { bubbles: true })); };
pick('referrer', 'a-laura'); pick('referred', 'a-laura');
b.click(jq('[data-rf="link-go"]'));
await wait(30);
t('la misma persona en los dos: lo dice', /no se puede invitar a sí misma/.test(txt(jq('.rf-link .pt-err'))));
pick('referrer', 'a-laura'); pick('referred', 'a-camila');
b.click(jq('[data-rf="link-go"]'));
await wait(100);
t('la base recibe (invitado, quien invitó) y la lista crece', JSON.stringify(AD.calls[AD.calls.length - 1]) === '["link","a-camila","a-laura"]' && jqa('.pt-card.red').length === 4 && !jq('.rf-link'), AD.calls[AD.calls.length - 1]);
t('avisa que cuenta cuando pague', b.toasts.some(x => /cuenta cuando pague su primera mensualidad/.test(x)), b.toasts.slice(-2));
// Programa.
b.click(jq('[data-rf="view"][data-v="programa"]'));
await wait(30);
t('Programa: interruptor apagado + «Los premios» con 3 campos (con 1, con 3 y con 5)', jq('[data-rf-f="enabled"]') && !jq('[data-rf-f="enabled"]').checked && JSON.stringify(jqa('[data-rf-f="step"]').map(i => i.value)) === '["10","50","100"]'
  && JSON.stringify(jqa('.rf-ladder .pt-field > span:first-child').map(txt)) === JSON.stringify(['Con 1 referido', 'Con 3 referidos', 'Con 5 referidos']) && /Los premios/.test(txt(jq('#rf-body'))), jqa('[data-rf-f="step"]').map(i => i.value));
jq('[data-rf-f="enabled"]').checked = true;
const paso = jqa('[data-rf-f="step"]')[1];
paso.value = '5';
paso.dispatchEvent(new w.Event('input', { bubbles: true }));
b.click(jq('[data-rf="save-settings"]'));
await wait(80);
t('un premio que da menos que el anterior no se guarda y lo dice (y no pierde lo escrito)', /no puede dar menos/.test(txt(jq('.pt-msg.bad'))) && jqa('[data-rf-f="step"]')[1].value === '5', txt(jq('.pt-save')));
jqa('[data-rf-f="step"]')[1].value = '0';
jqa('[data-rf-f="step"]')[1].dispatchEvent(new w.Event('input', { bubbles: true }));
{ const antes = AD.calls.length;
  b.click(jq('[data-rf="save-settings"]'));
  await wait(60);
  t('un premio en 0 ni siquiera sale hacia la base: «Cada premio va de 1 a 100 %»', AD.calls.length === antes && /Cada premio va de 1 a 100 %/.test(txt(jq('.pt-msg.bad'))), txt(jq('.pt-save'))); }
jq('[data-rf-f="enabled"]').checked = true;
jqa('[data-rf-f="step"]')[1].value = '50';
jqa('[data-rf-f="step"]')[1].dispatchEvent(new w.Event('input', { bubbles: true }));
b.click(jq('[data-rf="save-settings"]'));
await wait(80);
t('guardar: encendido + los premios como números, con 0 donde no hay premio', JSON.stringify(AD.calls[AD.calls.length - 1]) === '["save",{"enabled":true,"ladder":[10,0,50,0,100]}]' && /Guardado/.test(txt(jq('.pt-msg.ok'))) && /Encendido/.test(txt(jq('.pt-state.on'))), AD.calls[AD.calls.length - 1]);
// Sin 0190.
w.ApiReferidos.adminList = async () => null;
b.click(jq('[data-rf="refresh"]'));
await wait(60);
t('sin la migración 0190 lo dice (nunca una lista inventada)', /No se pudieron leer los referidos/.test(txt(J())) && /0190/.test(txt(J())) && !jq('.pt-card.red'));

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── Cuentas de cobro del jefe: la línea de referidos ──');
{
  const src = read('admin-cobro.js');
  const m = /function isRefNote\(s\) \{ return (\/.*?\/)\.test/.exec(src);
  const re = m ? new RegExp(m[1].slice(1, -1)) : null;
  t('reconoce el motivo que escribe la base («Referidos (3) · 50 %») y no un ajuste a mano', re && re.test('Referidos (3) · 50 %') && re.test('Referidos (1) · 10 %') && re.test('Referidos (5) · 100 %') && !re.test('Premio del sorteo: 50 %') && !re.test('Referidos de mentira'));
}

console.log('\n── Sin errores ──');
t('ningún console.error ni excepción', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
t('ninguna promesa rechazada sin atender', rechazos.length === 0, rechazos.slice(0, 2).join(' | '));
t('nada salió a la red (window.sb intacto)', b.red.length === 0, b.red.slice(0, 6).join(','));

console.log(`\n${ok} ok · ${bad} fallan`);
console.log('NO cubre: layout, animaciones y cómo se ve en 390 px claro/nocturno (jsdom no dibuja), ni el portapapeles/WhatsApp reales, ni la base (eso es _verify-0190.mjs).');
process.exit(bad ? 1 : 0);
