// Finanzas › Cobros (0195) en el CELULAR, con Chrome de verdad (Playwright).
//
//   cd rendio-backend && node scripts/_capturas-finanzas-cobros.mjs [carpeta de salida]
//
// Sirve la app de este checkout en localhost y entra como una cuenta de finanzas
// de PRUEBA por el camino real (sesión guardada → perfil → su app), sin el atajo
// #preview. NADA sale del equipo: lo que la app le pide a Supabase lo contesta
// este script con fixtures/finanzas-cobros.json (lo que respondió la base local,
// _verify-0195-pglite.mjs --fixture) y un «comprobante» dibujado; cualquier otra
// salida a internet se corta (solo pasan las fuentes de Google).
//
// Mide lo que jsdom no puede, a 390×844, 375×667 y 360×740: que nada se salga de
// ancho, que el balance y las tarjetas se lean enteros, que los botones se puedan
// tocar, que la barra de pestañas no tape el final, que la foto del comprobante
// cargue con el enlace firmado y que «Ver comprobante» abra ese enlace.
// Y de paso anota TODO lo que la app pidió: ninguna escritura.
import { chromium } from '/Users/harold/Documents/Rendio-Drivers/.e2e-tools/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';

const APP = new URL('../../rendio-turnos/', import.meta.url).pathname;
const FX = JSON.parse(readFileSync(new URL('./fixtures/finanzas-cobros.json', import.meta.url), 'utf8'));
const OUT = (process.argv[2] || new URL('./_capturas-finanzas-cobros/', import.meta.url).pathname).replace(/\/?$/, '/');
const SERVE = '/Users/harold/Documents/Rendio-Drivers/.claude/serve.mjs';
mkdirSync(OUT, { recursive: true });

async function levantar(port) {
  const p = spawn(process.execPath, [SERVE, APP, String(port), 'nosw'], { stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((ok) => { const t = setTimeout(() => ok(null), 8000);
    p.stdout.on('data', (d) => { if (/http:\/\/localhost/.test(String(d))) { clearTimeout(t); ok(p); } }); p.on('exit', () => { clearTimeout(t); ok(null); }); });
}
let PORT = null, srv = null;
for (const port of [5611, 5711, 5811, 5911]) { srv = await levantar(port); if (srv) { PORT = port; break; } }
if (!srv) throw new Error('no hubo puerto libre');

// La base de la app de este checkout (config.js): solo para saber a quién le habla.
const REF = (/SUPABASE_URL:\s*'https:\/\/([a-z0-9]+)\.supabase\.co'/.exec(readFileSync(APP + 'config.js', 'utf8')) || [])[1];
if (!REF) throw new Error('no encontré SUPABASE_URL en config.js');
const UID = '00000000-0000-4000-8000-0000000000f1';
const HOY = Date.parse(FX.hoy + 'T15:00:00Z');                    // 10:00 a. m. en Bogotá del día del fixture
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
// Una sesión de mentira (sin firma: ningún servidor la ve). Vence en 2099.
const SESION = { access_token: [b64({ alg: 'none', typ: 'JWT' }), b64({ sub: UID, role: 'authenticated', exp: 4070908800 }), 'prueba'].join('.'),
  token_type: 'bearer', expires_in: 3600, expires_at: 4070908800, refresh_token: 'prueba',
  user: { id: UID, aud: 'authenticated', role: 'authenticated', email: 'finanzas@prueba.local', app_metadata: {}, user_metadata: {} } };
const PERFIL = { id: UID, full_name: 'Astrid Prueba', email: 'finanzas@prueba.local', phone: null, role: 'finanzas', organization_id: 'org-prueba',
  is_active: true, deleted_at: null, must_change_password: false, suspended_reason: null, welcome_seen_at: null, announcements_seen: [] };
const COMPROBANTE = (quien, valor) => `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280" viewBox="0 0 720 1280">
  <rect width="720" height="1280" fill="#F3F6FA"/><rect x="40" y="60" width="640" height="1160" rx="28" fill="#fff" stroke="#D5DCE6"/>
  <circle cx="360" cy="230" r="64" fill="#16936A"/><path d="M330 232l22 22 42-46" fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="360" y="370" text-anchor="middle" font-family="Arial" font-size="40" font-weight="700" fill="#211D18">Transferencia exitosa</text>
  <text x="360" y="430" text-anchor="middle" font-family="Arial" font-size="26" fill="#6B6258">COMPROBANTE DE PRUEBA · datos ficticios</text>
  <text x="90" y="570" font-family="Arial" font-size="28" fill="#6B6258">Valor</text><text x="630" y="570" text-anchor="end" font-family="Arial" font-size="34" font-weight="700" fill="#211D18">${valor}</text>
  <text x="90" y="660" font-family="Arial" font-size="28" fill="#6B6258">De</text><text x="630" y="660" text-anchor="end" font-family="Arial" font-size="28" fill="#211D18">${quien}</text>
  <text x="90" y="750" font-family="Arial" font-size="28" fill="#6B6258">Para</text><text x="630" y="750" text-anchor="end" font-family="Arial" font-size="28" fill="#211D18">Cuenta de ahorros *0000</text>
  <text x="90" y="840" font-family="Arial" font-size="28" fill="#6B6258">Fecha</text><text x="630" y="840" text-anchor="end" font-family="Arial" font-size="28" fill="#211D18">6 dic 2026</text></svg>`;

const browser = await chromium.launch({ channel: 'chrome' });    // el Chrome del equipo
let bien = 0; const mal = [];
const t = (n, ok, d = '') => { if (ok) bien++; else mal.push(n); console.log(`  ${ok ? '✓' : '✗'} ${n}${!ok && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : ''}`); };

async function abrir(width, height, movil = true) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, locale: 'es-CO', timezoneId: 'America/Bogota', hasTouch: movil, isMobile: movil });
  const pedidos = [], cortados = [];
  const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
  const json = (route, cuerpo, status = 200) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(cuerpo) });
  await ctx.routeWebSocket(/.*/, (ws) => { cortados.push('ws ' + ws.url()); ws.close(); });
  await ctx.route('**/*', async (route) => {
    const req = route.request(); const u = new URL(req.url()); const m = req.method();
    if (u.origin === `http://localhost:${PORT}`) return route.continue();
    if (/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) return route.continue();
    if (u.hostname !== REF + '.supabase.co') { cortados.push(m + ' ' + u.origin); return route.abort(); }
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    pedidos.push(m + ' ' + u.pathname);
    let cuerpo = {}; try { cuerpo = JSON.parse(req.postData() || '{}'); } catch (_) { /* sin cuerpo */ }
    if (m === 'GET' && u.pathname === '/rest/v1/profiles') return json(route, PERFIL);
    if (m === 'POST' && u.pathname === '/rest/v1/rpc/payout_overview') return json(route, { role: 'finanzas', pending: [], paid: [], cancelled: [] });
    if (m === 'POST' && u.pathname === '/rest/v1/rpc/finanzas_billing_balance') {
      const ym = String(cuerpo.p_month || FX.hoy).slice(0, 7);
      const vacio = JSON.parse(JSON.stringify(FX.meses['2026-09'])); vacio.month = ym + '-01';
      return json(route, FX.meses[ym] || vacio);
    }
    if (m === 'GET' && u.pathname === '/rest/v1/billing_proofs') {
      const aux = (u.searchParams.get('auxiliar_profile_id') || '').replace(/^eq\./, ''), at = (u.searchParams.get('submitted_at') || '').replace(/^eq\./, '');
      return json(route, FX.archivos.filter((a) => a.auxiliar_profile_id === aux && Date.parse(a.submitted_at) === Date.parse(at)).map((a) => ({ storage_path: a.storage_path, content_type: a.content_type })));
    }
    const firma = /^\/storage\/v1\/object\/sign\/(payment-proofs\/.+)$/.exec(decodeURIComponent(u.pathname));
    if (firma && m === 'POST') return json(route, { signedURL: '/object/sign/' + firma[1] + '?token=firma-de-prueba' });
    if (firma && m === 'GET' && u.searchParams.get('token')) {
      const quien = /laura/.test(firma[1]) ? 'Laura Pagada' : /rita/.test(firma[1]) ? 'Rita Rechazada' : 'Vecina de El Olivar';
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'image/svg+xml' }, body: COMPROBANTE(quien, /rita/.test(firma[1]) ? '$ 400.000' : '$ 470.000') });
    }
    pedidos.push('SIN RESPUESTA ' + m + ' ' + u.pathname);
    return json(route, { message: 'no existe en la prueba' }, 404);
  });
  await ctx.addInitScript(({ ref, sesion, hoy }) => {
    try { localStorage.setItem('sb-' + ref + '-auth-token', JSON.stringify(sesion)); } catch (_) { /* */ }
    // El reloj en el día del fixture: la pestaña abre en diciembre de 2026.
    const R = Date; const salto = hoy - R.now();
    class D extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + salto); } static now() { return R.now() + salto; } }
    window.Date = D;
  }, { ref: REF, sesion: SESION, hoy: HOY });
  const page = await ctx.newPage(); const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'load' });
  await page.waitForSelector('#finanzas-ui .fz-tabs', { timeout: 20000 });
  await page.evaluate(() => document.fonts && document.fonts.ready);
  await page.waitForTimeout(300);
  return { ctx, page, errores, pedidos, cortados };
}
const tocar = (page, sel, movil) => (movil ? page.tap(sel) : page.click(sel));
// Cajas y desbordes de lo que hay en pantalla.
const medir = (page) => page.evaluate(() => {
  const caja = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), b: Math.round(r.bottom), r: Math.round(r.right) }; };
  const q = (s) => document.querySelector(s), qa = (s) => [...document.querySelectorAll(s)];
  const dentro = (hijo, papa) => !!hijo && !!papa && hijo.x >= papa.x - 1 && hijo.r <= papa.r + 1;
  const cruza = (a, b) => !!a && !!b && a.x < b.r - 1 && b.x < a.r - 1 && a.y < b.b - 1 && b.y < a.b - 1;
  const unRenglon = (e) => { const r = e.getClientRects(); return r.length <= 1; };
  const W = innerWidth;
  const bal = caja(q('.fz-bal'));
  const filasBal = qa('.fz-bal-f').map((f) => ({ lbl: caja(f.querySelector('span')), val: caja(f.querySelector('b')), fila: caja(f), unRenglon: unRenglon(f.querySelector('b')) }));
  const tarjetas = qa('#fz-cobros .fz-cob').map((c) => ({ caja: caja(c), nombre: caja(c.querySelector('b')), valor: caja(c.querySelector('strong')), tag: caja(c.querySelector('.fz-tag')),
    valorUnRenglon: unRenglon(c.querySelector('strong')), tagUnRenglon: unRenglon(c.querySelector('.fz-tag')) }));
  const tabs = qa('.fz-tabs button').map((x) => ({ caja: caja(x), txt: x.textContent.trim(), corta: x.scrollWidth > x.clientWidth + 1 }));
  return { W, H: innerHeight, desborde: document.documentElement.scrollWidth - W, bal, filasBal, tarjetas, tabs, barra: caja(q('.fz-tabs')),
    mes: qa('.fz-mes button').map(caja), chips: qa('.fz-chips button').map(caja), busca: caja(q('.fz-busca input')),
    buscaLetra: q('.fz-busca input') ? parseFloat(getComputedStyle(q('.fz-busca input')).fontSize) : null,
    balDentro: !!bal && bal.x >= 0 && bal.r <= W, filasBalOk: filasBal.every((f) => dentro(f.val, bal) && dentro(f.lbl, bal) && !cruza(f.lbl, f.val) && f.unRenglon),
    tarjetasOk: tarjetas.every((c) => c.caja.x >= 0 && c.caja.r <= W && dentro(c.nombre, c.caja) && dentro(c.valor, c.caja) && dentro(c.tag, c.caja) && !cruza(c.nombre, c.valor) && c.valorUnRenglon && c.tagUnRenglon),
    excel: caja(q('[data-fzc="excel"]')), pie: caja(q('#fz-cobros > .fz-quien')) };
});
const medirDetalle = (page) => page.evaluate(() => {
  const caja = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), b: Math.round(r.bottom), r: Math.round(r.right) }; };
  const q = (s) => document.querySelector(s), qa = (s) => [...document.querySelectorAll(s)];
  const W = innerWidth; const img = q('#fz-cobros .fz-comp-img img');
  const filas = qa('#fz-cobros .fz-rows .fz-row').map((r) => ({ lbl: caja(r.querySelector('span')), val: caja(r.querySelector('b')), fila: caja(r) }));
  const ver = qa('#fz-cobros a.fz-link').find((a) => /Ver comprobante/.test(a.textContent));
  return { W, desborde: document.documentElement.scrollWidth - W, hayMarco: !!q('.fz-top') || !!q('.fz-tabs'), volver: caja(q('.fz-back')), titulo: caja(q('#fz-cobros h2')),
    filasOk: filas.length > 0 && filas.every((f) => f.lbl.x >= 0 && f.val.r <= W && f.lbl.r <= f.val.x + 1), filas: filas.length,
    img: img ? { cargo: img.complete && img.naturalWidth > 0, caja: caja(img), src: img.currentSrc || img.src } : null, cajaImg: caja(q('#fz-cobros .fz-comp-img')),
    ver: ver ? { caja: caja(ver), href: ver.href, target: ver.target, rel: ver.rel } : null,
    texto: q('#fz-cobros').textContent.replace(/\s+/g, ' ').trim() };
});
const nombres = (page) => page.evaluate(() => [...document.querySelectorAll('#fz-cobros .fz-cob > span > b')].map((b) => b.textContent.trim()));

for (const [W, H, tag] of [[390, 844, 'iphone'], [375, 667, 'iphone-se'], [360, 740, 'android-chico']]) {
  console.log(`\n── ${W}×${H} ──`);
  const { ctx, page, errores, pedidos, cortados } = await abrir(W, H);
  let m = await medir(page);
  t('entra por el camino real (sesión → perfil finanzas) y muestra sus cuatro pestañas', m.tabs.map((x) => x.txt).join('|') === 'Por pagar|Pagados|Cobros|Resumen', m.tabs.map((x) => x.txt));
  t('las cuatro caben en la barra, sin cortarse, y cada una mide 44 px o más de alto', m.tabs.every((x) => !x.corta && x.caja.x >= 0 && x.caja.r <= m.W + 1 && x.caja.h >= 44), m.tabs.map((x) => x.caja));
  await page.screenshot({ path: `${OUT}${tag}-0-por-pagar.png` });

  // 1 · La pestaña Cobros
  await page.tap('.fz-tabs [data-tab="cob"]'); await page.waitForSelector('#fz-cobros .fz-bal'); await page.waitForTimeout(200);
  m = await medir(page);
  await page.screenshot({ path: `${OUT}${tag}-1-cobros.png` });
  t('nada se sale de ancho (sin desplazamiento horizontal)', m.desborde <= 0, m.desborde);
  t('el balance cabe entero en el ancho de la pantalla', m.balDentro, m.bal);
  t('facturado, descuentos, cobrado y falta: cada valor en un renglón, dentro del recuadro y sin montarse en su rótulo', m.filasBal.length === 4 && m.filasBalOk, m.filasBal);
  t('el balance se ve sin bajar la pantalla', m.bal.y >= 0 && m.bal.b <= m.H, { bal: m.bal, alto: m.H });
  t('las flechas de mes y «volver a leer» miden 44 px', m.mes.length === 3 && m.mes.every((c) => c.w >= 44 && c.h >= 44), m.mes);
  t('el buscador mide 44 px o más y su letra 16 px (iOS no hace zoom al escribir)', m.busca.h >= 44 && m.buscaLetra >= 16, { busca: m.busca, letra: m.buscaLetra });
  t('los cinco filtros caben en el ancho y miden 40 px o más de alto', m.chips.length === 5 && m.chips.every((c) => c.h >= 40 && c.x >= 0 && c.r <= m.W), m.chips);
  t('hay 6 tarjetas; nombre, estado y valor dentro de cada una, sin montarse, y el valor en un solo renglón', m.tarjetas.length === 6 && m.tarjetasOk, m.tarjetas.filter((c) => !c.valorUnRenglon || !c.tagUnRenglon));
  t('cada tarjeta se puede tocar (60 px o más de alto)', m.tarjetas.every((c) => c.caja.h >= 60), m.tarjetas.map((c) => c.caja.h));
  // Al final de la lista, la barra de pestañas no tapa nada.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(150);
  m = await medir(page);
  await page.screenshot({ path: `${OUT}${tag}-2-cobros-final.png` });
  t('al bajar hasta el final, la barra de pestañas no tapa ni el botón del Excel ni la nota de «solo consulta»', !!m.excel && !!m.pie && m.excel.b <= m.barra.y && m.pie.b <= m.barra.y, { excel: m.excel, pie: m.pie, barra: m.barra });
  t('el botón del Excel mide 44 px o más', m.excel.h >= 44, m.excel);
  await page.evaluate(() => window.scrollTo(0, 0));

  // 2 · Filtro y buscador con el teclado de verdad
  await page.tap('.fz-chips [data-v="mora"]'); await page.waitForTimeout(120);
  t('el filtro «En mora» deja 2 cuentas', (await nombres(page)).join('|') === 'Bruno Pausado|Rita Rechazada', await nombres(page));
  await page.tap('.fz-chips [data-v="todas"]'); await page.waitForTimeout(120);
  await page.tap('.fz-busca input'); await page.keyboard.type('rita', { delay: 30 }); await page.waitForTimeout(150);
  t('escribir «rita» en el buscador deja 1 cuenta y el campo no pierde el foco ni lo escrito',
    (await nombres(page)).join() === 'Rita Rechazada' && await page.evaluate(() => document.activeElement && document.activeElement.matches('[data-fzc-q]') && document.activeElement.value === 'rita'), await nombres(page));
  await page.screenshot({ path: `${OUT}${tag}-3-buscar.png` });
  await page.fill('.fz-busca input', ''); await page.waitForTimeout(120);

  // 3 · El detalle con su comprobante
  await page.tap('#fz-cobros .fz-cob:first-child'); await page.waitForSelector('#fz-cobros .fz-back');
  await page.waitForFunction(() => { const i = document.querySelector('#fz-cobros .fz-comp-img img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(200);
  let d = await medirDetalle(page);
  await page.screenshot({ path: `${OUT}${tag}-4-detalle.png` });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(120);
  await page.screenshot({ path: `${OUT}${tag}-4b-detalle-final.png` });
  await page.evaluate(() => window.scrollTo(0, 0));
  t('tocar la primera tarjeta abre su detalle a pantalla completa (sin encabezado ni pestañas)', !d.hayMarco && /Vecina de El Olivar/.test(d.texto) && !!d.volver, d.texto.slice(0, 80));
  t('el detalle no se sale de ancho y sus renglones (rótulo · valor) no se montan', d.desborde <= 0 && d.filasOk, { desborde: d.desborde, filas: d.filas });
  t('la foto del comprobante CARGA con el enlace firmado del bucket privado', !!d.img && d.img.cargo && /\/storage\/v1\/object\/sign\/payment-proofs\/.+token=/.test(d.img.src), d.img);
  t('la foto cabe en el ancho y no pasa de 440 px de alto', !!d.img && d.img.caja.x >= 0 && d.img.caja.r <= d.W && d.img.caja.h <= 441 && d.img.caja.h > 100, d.img && d.img.caja);
  t('«Ver comprobante» está, se puede tocar (36 px o más) y lleva al mismo archivo firmado, en otra pestaña', !!d.ver && d.ver.caja.h >= 36 && d.ver.href === d.img.src && d.ver.target === '_blank' && /noopener/.test(d.ver.rel), d.ver);
  const emergente = ctx.waitForEvent('page', { timeout: 8000 }).catch(() => null);
  await page.locator('#fz-cobros a.fz-link', { hasText: 'Ver comprobante' }).scrollIntoViewIfNeeded();
  await page.locator('#fz-cobros a.fz-link', { hasText: 'Ver comprobante' }).tap();
  const otra = await emergente;
  if (otra) await otra.waitForLoadState('load').catch(() => {});
  t('tocarlo abre el comprobante en otra pestaña, con el enlace firmado', !!otra && /\/storage\/v1\/object\/sign\/payment-proofs\/.+token=/.test(otra.url()), otra ? otra.url() : 'no abrió nada');
  if (otra) { await otra.screenshot({ path: `${OUT}${tag}-5-comprobante-abierto.png` }).catch(() => {}); await otra.close(); }
  // Lo único que se puede tocar en el detalle: volver y abrir el archivo.
  const tocables = await page.evaluate(() => [...document.querySelectorAll('#fz-cobros button, #fz-cobros a, #fz-cobros input, #fz-cobros select, #fz-cobros textarea')].map((e) => e.getAttribute('data-fzc') || e.tagName));
  t('en el detalle lo único que se puede tocar es volver y abrir el comprobante (nada para aprobar, rechazar ni marcar pagado)',
    /Solo consulta/.test(d.texto) && tocables.length >= 2 && tocables.every((x) => x === 'volver' || x === 'ver'), tocables);
  await page.evaluate(() => window.scrollTo(0, 0)); await page.tap('.fz-back'); await page.waitForSelector('#fz-cobros .fz-bal');
  t('«Cobros» vuelve a la lista con sus 6 tarjetas', (await nombres(page)).length === 6);

  // 4 · Una pagada, una rechazada y otro mes
  await page.locator('#fz-cobros .fz-cob', { hasText: 'Laura Pagada' }).tap(); await page.waitForSelector('#fz-cobros .fz-back');
  await page.waitForFunction(() => { const i = document.querySelector('#fz-cobros .fz-comp-img img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 8000 }).catch(() => {});
  d = await medirDetalle(page);
  await page.screenshot({ path: `${OUT}${tag}-6-detalle-pagada.png` });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(120);
  await page.screenshot({ path: `${OUT}${tag}-6b-detalle-pagada-final.png` });
  t('la cuenta pagada muestra quién aprobó, su comprobante y el pago, sin salirse de ancho', d.desborde <= 0 && d.filasOk && /Aprobó\s*Julián Jefe/.test(d.texto) && /Pago registrado/.test(d.texto) && !!d.img && d.img.cargo, d.texto.slice(0, 200));
  await page.evaluate(() => window.scrollTo(0, 0)); await page.tap('.fz-back'); await page.waitForSelector('#fz-cobros .fz-bal');
  await page.locator('#fz-cobros .fz-cob', { hasText: 'Rita Rechazada' }).tap(); await page.waitForSelector('#fz-cobros .fz-back'); await page.waitForTimeout(400);
  d = await medirDetalle(page);
  await page.screenshot({ path: `${OUT}${tag}-7-detalle-rechazada.png` });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(120);
  await page.screenshot({ path: `${OUT}${tag}-7b-detalle-rechazada-final.png` });
  t('la rechazada dice el motivo y los días de mora, sin salirse de ancho', d.desborde <= 0 && d.filasOk && /El monto no coincide/.test(d.texto) && /Días de mora\s*3/.test(d.texto), d.texto.slice(0, 200));
  await page.evaluate(() => window.scrollTo(0, 0)); await page.tap('.fz-back'); await page.waitForSelector('#fz-cobros .fz-bal');
  await page.tap('[data-fzc="mes"][data-d="-1"]'); await page.waitForFunction(() => /Noviembre 2026/.test(document.querySelector('[data-fzc-mes]').textContent)); await page.waitForSelector('#fz-cobros .fz-bal'); await page.waitForTimeout(150);
  m = await medir(page);
  await page.screenshot({ path: `${OUT}${tag}-8-noviembre.png` });
  t('‹ pasa a noviembre: 1 cuenta, balance sin desbordes', m.tarjetas.length === 1 && m.desborde <= 0 && m.filasBalOk, m.tarjetas.length);
  await page.tap('[data-fzc="mes"][data-d="1"]'); await page.waitForTimeout(250); await page.tap('[data-fzc="mes"][data-d="1"]'); await page.waitForFunction(() => /Enero 2027/.test(document.querySelector('[data-fzc-mes]').textContent)); await page.waitForTimeout(200);
  m = await medir(page);
  await page.screenshot({ path: `${OUT}${tag}-9-mes-sin-cuentas.png` });
  t('un mes sin cuentas lo dice y no se sale de ancho', m.desborde <= 0 && await page.evaluate(() => /Ninguna cuenta de cobro se abrió en enero 2027/.test(document.querySelector('#fz-cobros').textContent)));

  // 5 · Lo que la app pidió
  const sinResp = pedidos.filter((p) => /^SIN RESPUESTA/.test(p));
  const escrituras = pedidos.filter((p) => /^(PATCH|PUT|DELETE) /.test(p) || (/^POST /.test(p) && !/^POST \/rest\/v1\/rpc\/(finanzas_billing_balance|payout_overview)$/.test(p) && !/^POST \/storage\/v1\/object\/sign\/payment-proofs\//.test(p)));
  t('a la base solo le pidió leer: perfil, pagos de la Caja, el balance, cuál archivo y la firma del enlace', sinResp.length === 0 && escrituras.length === 0, { sinResp, escrituras });
  t('pidió el balance con la función de finanzas y nunca con una del jefe', pedidos.some((p) => p === 'POST /rest/v1/rpc/finanzas_billing_balance') && !pedidos.some((p) => /rpc\/admin_/.test(p)), [...new Set(pedidos)]);
  t('sin errores de JavaScript en la página', errores.length === 0, errores);
  if (cortados.length) console.log('    · cortado en la prueba (no salió del equipo): ' + [...new Set(cortados)].join(', '));
  await ctx.close();
}

// En un computador la app es una columna al centro: que tampoco se rompa.
console.log('\n── 1280×800 (computador) ──');
{
  const { ctx, page, errores } = await abrir(1280, 800, false);
  await page.click('.fz-tabs [data-tab="cob"]'); await page.waitForSelector('#fz-cobros .fz-bal'); await page.waitForTimeout(200);
  const m = await medir(page);
  await page.screenshot({ path: `${OUT}pc-1-cobros.png` });
  t('en computador la lista queda en la columna del centro, sin desbordes', m.desborde <= 0 && m.balDentro && m.filasBalOk && m.tarjetasOk && m.bal.w <= 520, { bal: m.bal, desborde: m.desborde });
  await page.click('#fz-cobros .fz-cob:first-child'); await page.waitForSelector('#fz-cobros .fz-back');
  await page.waitForFunction(() => { const i = document.querySelector('#fz-cobros .fz-comp-img img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 8000 }).catch(() => {});
  const d = await medirDetalle(page);
  await page.screenshot({ path: `${OUT}pc-2-detalle.png` });
  t('y el detalle carga la foto', !!d.img && d.img.cargo && d.desborde <= 0, d.img);
  t('sin errores de JavaScript', errores.length === 0, errores);
  await ctx.close();
}

await browser.close(); srv.kill();
console.log(`\n${bien} comprobaciones bien, ${mal.length} mal. Capturas en ${OUT}`);
if (mal.length) { console.log('MAL:\n  - ' + mal.join('\n  - ')); process.exit(1); }
process.exit(0);
