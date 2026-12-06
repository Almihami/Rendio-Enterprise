// «Cambiar hora» en el CELULAR, con Chromium de verdad (Playwright) a 390×844 y 360×740.
// Mismo montaje que _capturas-rutas-v2.mjs: servidor estático local, #preview-admin y el día
// de PRUEBA de fixtures/rutas-v2-dia.js; nada sale del equipo.
//   cd rendio-backend && node scripts/_capturas-cambiar-hora-celular.mjs [carpeta de salida]
// Mide lo que jsdom no puede: si la hoja cabe, si los campos de hora quedan a la vista y se
// pueden tocar, y si el aviso flotante («… Deshacer») los tapa.
import { chromium } from '/Users/harold/Documents/Rendio-Drivers/.e2e-tools/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const APP = new URL('../../rendio-turnos/', import.meta.url).pathname;
const FIX = new URL('./fixtures/rutas-v2-dia.js', import.meta.url).pathname;
const OUT = (process.argv[2] || new URL('./_capturas-hora/', import.meta.url).pathname).replace(/\/?$/, '/');
const SERVE = '/Users/harold/Documents/Rendio-Drivers/.claude/serve.mjs';
mkdirSync(OUT, { recursive: true });
async function levantar(port) {
  const p = spawn(process.execPath, [SERVE, APP, String(port), 'nosw'], { stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((ok) => { const t = setTimeout(() => ok(null), 8000);
    p.stdout.on('data', (d) => { if (/http:\/\/localhost/.test(String(d))) { clearTimeout(t); ok(p); } }); p.on('exit', () => { clearTimeout(t); ok(null); }); });
}
let PORT = null, srv = null;
for (const port of [5196, 5296, 5396, 5496]) { srv = await levantar(port); if (srv) { PORT = port; break; } }
if (!srv) throw new Error('no hubo puerto libre');
const INYECCION = () => {
  let real;
  window.RV2Fixture.instalarFetch(window);
  Object.defineProperty(window, 'Api', { configurable: true, get() { return real; },
    set(v) {
      Object.keys(v).forEach((k) => { const f = v[k]; if (typeof f === 'function' && f.constructor && f.constructor.name === 'AsyncFunction') v[k] = async (...a) => { try { return await f(...a); } catch (_) { return null; } }; });
      v.getSettings = async () => ({ route_traffic_factor: 1 }); v.listDrivers = async () => []; v.listAdmins = async () => []; v.listDriverRules = async () => [];
      window.__rv2log = window.RV2Fixture.instalar(v); real = v;
    } });
};
// El Chrome del equipo (el Chromium propio de Playwright no está descargado aquí).
const browser = await chromium.launch({ channel: 'chrome' });
let bien = 0; const mal = [];
const t = (n, ok, d = '') => { if (ok) bien++; else mal.push(n); console.log(`  ${ok ? '✓' : '✗'} ${n}${!ok && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : ''}`); };

async function abrir(width, height) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, locale: 'es-CO', timezoneId: 'America/Bogota', hasTouch: true, isMobile: true });
  await ctx.route('**/*', (route) => { const u = route.request().url(); return (u.startsWith(`http://localhost:${PORT}`) || /fonts\.(googleapis|gstatic)\.com/.test(u)) ? route.continue() : route.abort(); });
  await ctx.addInitScript({ path: FIX }); await ctx.addInitScript(INYECCION);
  const page = await ctx.newPage(); const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  await page.goto(`http://localhost:${PORT}/#preview-admin`, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('#app-shell.admin-shell') && typeof window.setTab === 'function', null, { timeout: 15000 });
  await page.evaluate(() => window.setTab('routes'));
  await page.waitForSelector('#rv2-list .rv2-row', { timeout: 15000 });
  await page.evaluate(() => document.fonts && document.fonts.ready);
  await page.waitForTimeout(350);
  return { ctx, page, errores };
}
// Lo que se ve de la hoja «Cambiar hora»: cajas de la hoja, los campos, el pie y el aviso flotante.
const medirHoja = (page) => page.evaluate(() => {
  const caja = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), b: Math.round(r.bottom), r: Math.round(r.right) }; };
  const visible = (e) => !!e && !e.hidden && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0;
  const sh = document.querySelector('#rv2-sheet'), to = document.querySelector('#rv2-toast');
  const ins = [...document.querySelectorAll('#rv2-sheet .rj-h-in')];
  // ¿Qué hay ENCIMA del centro de cada campo? (si no es el campo, algo lo tapa)
  const tapado = ins.map((i) => { const r = i.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return e === i ? null : (e ? (e.id || e.className || e.tagName) : 'fuera de pantalla'); });
  const cruza = (a, b) => !!a && !!b && a.x < b.r && b.x < a.r && a.y < b.b && b.y < a.b;
  const T = visible(to) ? caja(to) : null;
  return { alto: innerHeight, ancho: innerWidth, hoja: visible(sh) ? caja(sh) : null, campos: ins.map(caja), valores: ins.map((i) => i.value), tapado,
    aviso: T, avisoTxt: T ? to.textContent.trim() : null, avisoTapaCampo: ins.some((i) => cruza(T, caja(i))),
    pie: [...document.querySelectorAll('#rv2-sheet .rv2-sh-foot .rv2-btn')].map(caja),
    desbordeHoja: sh ? sh.scrollWidth - sh.clientWidth : null, msg: (document.querySelector('#rv2-h-msg') || {}).hidden === false ? document.querySelector('#rv2-h-msg').textContent : null };
});
const fila = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; }, sel);

for (const [W, H, tag] of [[390, 844, 'iphone'], [375, 667, 'iphone-se'], [360, 740, 'android-chico']]) {
  console.log(`\n── ${W}×${H} ──`);
  const { ctx, page, errores } = await abrir(W, H);
  // Una SALIDA del tablero con 2+ personas y su botón «Cambiar hora».
  const sal = await page.evaluate(() => {
    const rt = window.RendioRutasV2.dia();
    const r = rt.routes.find((x) => x.type === 'salida' && x.stops.length >= 2 && !x.fija && document.querySelector(`.rv2-row[data-id="${CSS.escape(x.id)}"] [data-act="hora"]`));
    return r ? { id: r.id, n: r.stops.length, horas: r.stops.map((s) => s.time) } : null;
  });
  t('hay una salida de 2+ personas con «Cambiar hora» en su tarjeta', !!sal, 'no la encontré');
  if (!sal) { await ctx.close(); continue; }
  const btn = `.rv2-row[data-id="${sal.id}"] [data-act="hora"]`;
  const b0 = await page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { h: Math.round(r.height), w: Math.round(r.width) }; }, btn);
  t(`el botón «Cambiar hora» de la tarjeta se puede tocar (alto ${b0.h} px)`, b0.h >= 40, b0);

  // 1 · Abrir la hoja limpia
  await page.locator(btn).scrollIntoViewIfNeeded(); await page.tap(btn); await page.waitForSelector('#rv2-sheet .rj-h-in'); await page.waitForTimeout(250);
  let m = await medirHoja(page);
  await page.screenshot({ path: `${OUT}${tag}-1-hoja.png` });
  t('la hoja cabe en la pantalla y no se sale de ancho', m.hoja && m.hoja.y >= 0 && m.hoja.b <= m.alto + 1 && m.desbordeHoja <= 0, m.hoja);
  t(`trae un campo de hora por persona (${sal.n}), a la vista y sin nada encima`, m.campos.length === sal.n && m.tapado.every((x) => x === null) && m.campos.every((c) => c.y >= 0 && c.b <= m.alto), { tapado: m.tapado, campos: m.campos });
  t('cada campo mide 44 px de alto o más y letra de 16 px (iOS no hace zoom)', m.campos.every((c) => c.h >= 44) && await page.evaluate(() => [...document.querySelectorAll('#rv2-sheet .rj-h-in')].every((i) => parseFloat(getComputedStyle(i).fontSize) >= 16)), m.campos);
  t('«Cancelar» y «Guardar en el tablero» a la vista, de 44 px o más', m.pie.length === 2 && m.pie.every((p) => p.h >= 44 && p.b <= m.alto), m.pie);

  // 2 · Cambiar la primera 10 min ANTES: las demás se corren igual; guardar; la tarjeta cambia
  const antes = m.valores.slice();
  const menos = (hm, d) => { const [h, mi] = hm.split(':').map(Number); const x = (h * 60 + mi + d + 1440) % 1440; return String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0'); };
  await page.fill('#rv2-sheet .rj-h-in[data-i="0"]', menos(antes[0], -10)); await page.waitForTimeout(120);
  m = await medirHoja(page);
  t('al adelantar 10 min la primera, las demás se adelantan igual', m.valores.every((v, i) => v === menos(antes[i], -10)), { antes, ahora: m.valores });
  await page.screenshot({ path: `${OUT}${tag}-2-cambiada.png` });
  await page.tap('#rv2-h-ok'); await page.waitForTimeout(300);
  const txt = await fila(page, `.rv2-row[data-id="${sal.id}"]`);
  t('«Guardar en el tablero» cierra la hoja y la tarjeta muestra la hora nueva', (await page.evaluate(() => document.querySelector('#rv2-sheet').hidden)) && txt.includes(menos(antes[0], -10)), txt && txt.slice(0, 160));
  await page.screenshot({ path: `${OUT}${tag}-3-guardada.png` });

  // 3 · EL CASO DEL VIDEO: con el aviso «… Deshacer» todavía en pantalla, abrir «Cambiar hora» otra vez
  m = await medirHoja(page);
  t('tras guardar queda el aviso con «Deshacer» en pantalla', !!m.aviso && /Deshacer/.test(m.avisoTxt || ''), m.avisoTxt);
  t('el aviso dice de qué hora a qué hora cambió', (m.avisoTxt || '').includes(`cambiadas: ${antes[0]} → ${menos(antes[0], -10)}`), m.avisoTxt);
  t('sin hoja abierta el aviso está abajo, encima del botón Publicar', !!m.aviso && m.aviso.y > m.alto / 2, m.aviso);
  await page.locator(btn).scrollIntoViewIfNeeded(); await page.tap(btn); await page.waitForSelector('#rv2-sheet .rj-h-in'); await page.waitForTimeout(250);
  m = await medirHoja(page);
  await page.screenshot({ path: `${OUT}${tag}-4-hoja-con-aviso.png` });
  t('con el aviso en pantalla, NINGÚN campo de hora queda tapado', m.tapado.every((x) => x === null) && !m.avisoTapaCampo, { tapado: m.tapado, aviso: m.aviso, campos: m.campos });
  t('…ni los botones del pie', !m.aviso || m.pie.every((p) => !(m.aviso.y < p.b && p.y < m.aviso.b)), { aviso: m.aviso, pie: m.pie });
  t('el aviso sigue a la vista (con su «Deshacer»), arriba de la pantalla y sin tocar la hoja', !!m.aviso && m.aviso.y >= 0 && m.aviso.b <= m.hoja.y && m.aviso.x >= 0 && m.aviso.r <= m.ancho, { aviso: m.aviso, hoja: m.hoja });

  // 4 · Poner la segunda ANTES que la primera: lo dice claro y no guarda
  const v = m.valores.slice();
  await page.fill('#rv2-sheet .rj-h-in[data-i="1"]', menos(v[0], -5)); await page.waitForTimeout(80);
  await page.tap('#rv2-h-ok'); await page.waitForTimeout(200);
  m = await medirHoja(page);
  await page.screenshot({ path: `${OUT}${tag}-5-orden.png` });
  t('si la segunda queda antes que la primera, lo explica y el mensaje se ve', !!m.msg && /orden del recorrido/.test(m.msg) && m.hoja.b <= m.alto + 1, m.msg);
  await page.tap('#rv2-sheet [data-act="sclose"]'); await page.waitForTimeout(150);

  // 4b · Una salida de UNA sola persona (un solo campo: antes el aviso lo tapaba entero)
  const una = await page.evaluate(() => { const rt = window.RendioRutasV2.dia(); const r = rt.routes.find((x) => x.type === 'salida' && x.stops.length === 1 && !x.fija && document.querySelector(`.rv2-row[data-id="${CSS.escape(x.id)}"] [data-act="hora"]`)); return r ? r.id : null; });
  if (una) { const bu = `.rv2-row[data-id="${una}"] [data-act="hora"]`;
    await page.locator(bu).scrollIntoViewIfNeeded(); await page.tap(bu); await page.waitForSelector('#rv2-sheet .rj-h-in'); await page.waitForTimeout(200);
    const v1 = (await medirHoja(page)).valores[0];
    await page.fill('#rv2-sheet .rj-h-in', menos(v1, -5)); await page.tap('#rv2-h-ok'); await page.waitForTimeout(250);   // deja un aviso vivo
    await page.locator(bu).scrollIntoViewIfNeeded(); await page.tap(bu); await page.waitForSelector('#rv2-sheet .rj-h-in'); await page.waitForTimeout(250);
    m = await medirHoja(page); await page.screenshot({ path: `${OUT}${tag}-5b-una-persona-con-aviso.png` });
    t('salida de una persona, con aviso vivo: su único campo se ve y se puede tocar', m.campos.length === 1 && m.tapado[0] === null && !m.avisoTapaCampo && !!m.aviso, { tapado: m.tapado, aviso: m.aviso, campos: m.campos });
    await page.tap('#rv2-sheet [data-act="sclose"]'); await page.waitForTimeout(150);
    m = await medirHoja(page);
    t('al cerrar la hoja el aviso vuelve abajo', !m.aviso || m.aviso.y > m.alto / 2, m.aviso); }

  // 5 · Una LLEGADA: un solo campo («Sale a recogerlos»)
  const lle = await page.evaluate(() => { const rt = window.RendioRutasV2.dia(); const r = rt.routes.find((x) => x.type === 'llegada' && !x.fija && document.querySelector(`.rv2-row[data-id="${CSS.escape(x.id)}"] [data-act="hora"]`)); return r ? r.id : null; });
  if (lle) { const bl = `.rv2-row[data-id="${lle}"] [data-act="hora"]`;
    await page.locator(bl).scrollIntoViewIfNeeded(); await page.tap(bl); await page.waitForSelector('#rv2-sheet .rj-h-in'); await page.waitForTimeout(250);
    m = await medirHoja(page); await page.screenshot({ path: `${OUT}${tag}-6-llegada.png` });
    t('llegada: un campo, a la vista, sin nada encima', m.campos.length === 1 && m.tapado[0] === null && m.hoja.b <= m.alto + 1, { tapado: m.tapado, aviso: m.aviso });
    await page.tap('#rv2-sheet [data-act="sclose"]'); }
  t('sin errores de la página', errores.length === 0, errores.slice(0, 3).join(' | '));
  await ctx.close();
}
await browser.close(); srv.kill();
console.log(`\n${bien} bien, ${mal.length} mal · capturas en ${OUT}`);
process.exit(mal.length ? 1 : 0);
