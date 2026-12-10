// Capturas del cambio del 9-dic-2026 (Harold: «las horas de las llegadas están segmentadas, nos aparece
// a qué horas llegan; pero las salidas no nos aparecen a qué horas tiene presentación cada uno»): en
// Asignación, una salida con gente de presentaciones distintas muestra cada hora con su persona, y con
// una sola queda «Presentación HH:MM», como antes. Mismo arranque que _capturas-llegadas-red-1117.mjs
// (día de PRUEBA 12-oct, sin red, reloj del navegador a las 6:00 a. m. de ese día).
//   cd rendio-backend && node scripts/_capturas-presentacion-salidas-1209.mjs
import { chromium } from '/Users/harold/Documents/Rendio-Drivers/.e2e-tools/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const APP = new URL('../../rendio-turnos/', import.meta.url).pathname;
const FIX = new URL('./fixtures/rutas-v2-dia.js', import.meta.url).pathname;
const OUT = '/Users/harold/Documents/Rendio-Drivers/capturas-presentacion-salidas-2026-12-09/';
const SERVE = '/Users/harold/Documents/Rendio-Drivers/.claude/serve.mjs';
mkdirSync(OUT, { recursive: true });
async function levantar(port) {
  const p = spawn(process.execPath, [SERVE, APP, String(port), 'nosw'], { stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((ok) => {
    const t = setTimeout(() => ok(null), 8000);
    p.stdout.on('data', (d) => { if (/http:\/\/localhost/.test(String(d))) { clearTimeout(t); ok(p); } });
    p.on('exit', () => { clearTimeout(t); ok(null); });
  });
}
let PORT = null, srv = null;
for (const port of [5219, 5319, 5419, 5519]) { srv = await levantar(port); if (srv) { PORT = port; break; } }
if (!srv) throw new Error('no hubo puerto libre para el servidor');
const INYECCION = () => {
  let real;
  window.RV2Fixture.instalarFetch(window);
  Object.defineProperty(window, 'Api', {
    configurable: true,
    get() { return real; },
    set(v) {
      Object.keys(v).forEach((k) => { const f = v[k]; if (typeof f === 'function' && f.constructor && f.constructor.name === 'AsyncFunction') v[k] = async (...a) => { try { return await f(...a); } catch (_) { return null; } }; });
      v.getSettings = async () => ({ route_traffic_factor: 1 });
      v.listDrivers = async () => []; v.listAdmins = async () => []; v.listDriverRules = async () => [];
      window.__rv2log = window.RV2Fixture.instalar(v);
      real = v;
    },
  });
};
// Sin el Chromium de Playwright en la caché, el Chrome instalado (perfil temporal, sin ventana).
const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
const errores = [], fallas = [];
const ok = (n, c, d) => { console.log(`  ${c ? '✓' : '✗'} ${n}${c ? '' : ' → ' + JSON.stringify(d)}`); if (!c) fallas.push(n); };
async function abrir(width, height) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: width < 768 ? 2 : 1, locale: 'es-CO', timezoneId: 'America/Bogota', hasTouch: width < 768, isMobile: width < 768 });
  await ctx.route('**/*', (route) => { const u = route.request().url(); return u.startsWith(`http://localhost:${PORT}`) || /fonts\.(googleapis|gstatic)\.com/.test(u) ? route.continue() : route.abort(); });
  await ctx.addInitScript({ path: FIX });
  await ctx.addInitScript(INYECCION);
  const page = await ctx.newPage();
  await page.clock.setFixedTime(new Date('2026-10-12T06:00:00-05:00'));
  page.on('pageerror', (e) => errores.push(`${width}: ${e.message}`));
  await page.goto(`http://localhost:${PORT}/#preview-admin`, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('#app-shell.admin-shell') && typeof window.setTab === 'function', null, { timeout: 15000 });
  await page.evaluate(() => window.setTab('routes'));
  await page.waitForSelector('#rv2-list .rv2-row', { timeout: 15000 });
  await page.evaluate(() => document.fonts && document.fonts.ready);
  await page.waitForTimeout(400);
  return { ctx, page };
}
const leer = (page) => page.evaluate(() => [...document.querySelectorAll('#rv2-list .rv2-row')].map((f) => {
  const w = f.querySelector('.when');
  return { id: f.dataset.id || f.dataset.sinv || '', tipo: (f.querySelector('.rv2-pill') || {}).textContent,
    cuando: w ? w.innerText.replace(/\n+/g, ' | ') : '', lineas: [...f.querySelectorAll('.when .rv2-whens--pres .rv2-wl')].map((x) => x.innerText.replace(/\s+/g, ' ').trim()),
    gente: [...f.querySelectorAll('.rv2-p .nm')].map((x) => x.textContent),
    cabe: f.scrollWidth <= f.clientWidth + 1, whenCabe: w ? w.scrollWidth <= w.clientWidth + 1 : null };
}));
// En el día de prueba todas las salidas tienen una sola presentación: se le cambia a dos personas la suya
// (como si la hubieran pedido así) para ver la vuelta con dos horas.
const dosHoras = (page) => page.evaluate(() => {
  const k = (n) => Object.keys(rt.aux).find((x) => rt.aux[x].n === n);
  rt.aux[k('Juliana Ossa')].dl = '09:20'; rt.aux[k('Camila Ortiz')].dl = '06:45';
  window.RendioRutasV2.render();
});
for (const [w, h, pre] of [[1440, 900, 'pc'], [390, 844, 'cel']]) {
  console.log(`\n== ${pre} ${w}×${h}`);
  const { ctx, page } = await abrir(w, h);
  const antes = await leer(page);
  const una = antes.find((f) => f.gente.includes('Mateo Zapata') && f.gente.includes('Juliana Ossa'));
  ok('con una sola presentación la salida queda como antes: «Presentación 09:00», sin lista', !!una && /Presentación 09:00/.test(una.cuando) && !una.lineas.length, una);
  await page.evaluate(() => { const f = [...document.querySelectorAll('#rv2-list .rv2-row')].find((x) => /Mateo Zapata/.test(x.textContent)); if (f) f.scrollIntoView({ block: 'center' }); });
  await page.waitForTimeout(300); await page.screenshot({ path: `${OUT}${pre}-0-antes-una-hora.png` });
  await dosHoras(page); await page.waitForTimeout(300);
  const filas = await leer(page);
  filas.filter((f) => f.tipo !== 'Llegada').forEach((f) => console.log('  ', JSON.stringify(f)));
  const dos = filas.find((f) => f.gente.includes('Mateo Zapata') && f.gente.includes('Juliana Ossa'));
  ok('la salida de Mateo (09:00) y Juliana (09:20) muestra las dos presentaciones con su persona', !!dos && JSON.stringify(dos.lineas) === JSON.stringify(['09:00 Mateo Z.', '09:20 Juliana O.']) && /Presentación/.test(dos.cuando), dos);
  const tarde = filas.find((f) => f.gente.includes('Camila Ortiz'));
  ok('la que llega tarde conserva su aviso y dice la de cada quien (06:30 José Ñ. · 06:45 Camila O.)', !!tarde && /min tarde · presentación 06:30/.test(tarde.cuando) && JSON.stringify(tarde.lineas) === JSON.stringify(['06:30 José Ñ.', '06:45 Camila O.']), tarde);
  ok('las llegadas no cambian (ninguna lleva lista de presentación)', filas.filter((f) => f.tipo === 'Llegada').every((f) => !f.lineas.length));
  ok('ninguna fila se desborda', filas.every((f) => f.cabe && f.whenCabe !== false), filas.filter((f) => !f.cabe || f.whenCabe === false));
  ok('la página no se desborda a lo ancho', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
  await page.evaluate(() => { const f = [...document.querySelectorAll('#rv2-list .rv2-row')].find((x) => /Mateo Zapata/.test(x.textContent)); if (f) f.scrollIntoView({ block: 'center' }); });
  await page.waitForTimeout(300); await page.screenshot({ path: `${OUT}${pre}-1-salida-dos-presentaciones.png` });
  await page.evaluate(() => { const f = [...document.querySelectorAll('#rv2-list .rv2-row')].find((x) => /Camila Ortiz/.test(x.textContent)); if (f) f.scrollIntoView({ block: 'center' }); });
  await page.waitForTimeout(300); await page.screenshot({ path: `${OUT}${pre}-2-llega-tarde-dos-presentaciones.png` });
  await ctx.close();
}
console.log('\nerrores de página:', errores.length ? errores : 'ninguno');
console.log(fallas.length ? `✗ ${fallas.length} fallas` : '✓ todo bien', '· capturas en', OUT);
await browser.close();
srv.kill();
process.exit(fallas.length || errores.length ? 1 : 0);
