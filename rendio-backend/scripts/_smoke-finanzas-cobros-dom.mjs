// Finanzas › Cobros (0195) — prueba jsdom de la pantalla.
//
//   cd rendio-backend && node scripts/_smoke-finanzas-cobros-dom.mjs
//
// Carga index.html + api-caja.js + api-cobro.js + admin-cobro.js + finanzas-cobros.js
// + finanzas.js y entra como doña Astrid (perfil finanzas). `window.sb` es un cliente
// de PRUEBA que anota TODO lo que la app le pide y contesta con
// fixtures/finanzas-cobros.json, que es lo que la base local respondió de verdad
// (_verify-0195-pglite.mjs --fixture): la forma de los datos no está inventada aquí.
//
// Comprueba:
//   · la cuarta pestaña «Cobros», el balance (facturado, cobrado, falta) y la lista
//     de cuentas (tripulante, periodo, valor, estado), con filtros y buscador;
//   · el detalle de una cuenta y sus comprobantes, abiertos SOLO con enlace firmado
//     del bucket privado `payment-proofs` (nunca un enlace público);
//   · que es de solo lectura: ni un botón de aprobar, rechazar o marcar pagado, y a
//     la base no sale ni una sola escritura;
//   · cambiar de mes, el Excel (el mismo del jefe), los errores y la vista de muestra.
//
// LO QUE NO CUBRE: cómo se ve (jsdom no hace layout: eso lo mide
// _capturas-finanzas-cobros.mjs en un navegador de verdad), la base (permisos:
// _verify-0195-pglite.mjs) ni Supabase real (PostgREST, Storage, la sesión).
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';

const APP = new URL('../../rendio-turnos/', import.meta.url).pathname;
const read = (f) => readFileSync(APP + f, 'utf8');
const FX = JSON.parse(readFileSync(new URL('./fixtures/finanzas-cobros.json', import.meta.url), 'utf8'));
let ok = 0, bad = 0;
const t = (n, c, d) => { if (c) { ok++; console.log('  ✓ ' + n); } else { bad++; console.log('  ✗ ' + n + (d != null && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : '')); } };
const wait = (ms = 25) => new Promise((r) => setTimeout(r, ms));
const cl = (x) => JSON.parse(JSON.stringify(x));
const AHORA = Date.parse(FX.hoy + 'T15:00:00Z');                 // 10:00 a. m. en Bogotá del día del fixture

// Lo que NUNCA debe pedirle a la base una pantalla de solo lectura.
const ESCRITURAS = /^(insert|update|upsert|delete|upload|remove|move|copy|getPublicUrl|createSignedUploadUrl)$/;

function clienteDePrueba(o, log) {
  const meses = o.meses || FX.meses;
  const vacio = (ym) => { const b = cl(FX.meses['2026-09']); b.month = ym + '-01'; b.monthEnd = ym + '-28'; return b; };
  const rpc = async (fn, args) => {
    log.push(['rpc', fn, cl(args || {})]);
    if (o.rpcError && fn === 'finanzas_billing_balance') return { data: null, error: o.rpcError };
    if (fn === 'finanzas_billing_balance') { const ym = String((args && args.p_month) || FX.hoy).slice(0, 7); return { data: cl(meses[ym] || vacio(ym)), error: null }; }
    if (fn === 'payout_overview') return { data: { role: 'finanzas', pending: [], paid: [], cancelled: [] }, error: null };
    return { data: null, error: { code: '42501', message: 'No tienes permiso para esto' } };   // como la base (0195)
  };
  const from = (tabla) => {
    const f = { tabla, eq: {}, op: 'select' };
    const q = {
      select: (cols) => { f.cols = cols; return q; },
      eq: (k, v) => { f.eq[k] = v; return q; },
      limit: () => q, order: () => q, is: () => q, maybeSingle: () => q, single: () => q,
      then: (res, rej) => {
        log.push(['from', tabla, f.op, cl(f.eq)]);
        let data = [];
        if (tabla === 'billing_proofs' && f.op === 'select') {
          data = FX.archivos.filter((a) => a.auxiliar_profile_id === f.eq.auxiliar_profile_id && Date.parse(a.submitted_at) === Date.parse(f.eq.submitted_at))
            .map((a) => ({ storage_path: a.storage_path, content_type: o.pdf ? 'application/pdf' : a.content_type }));
        }
        return Promise.resolve({ data, error: null }).then(res, rej);
      },
    };
    ['insert', 'update', 'upsert', 'delete'].forEach((m) => { q[m] = () => { f.op = m; log.push(['from', tabla, m]); return q; }; });
    return q;
  };
  let n = 0;
  const storage = { from: (bucket) => new Proxy({}, { get: (_, m) => (...a) => {
    log.push(['storage', bucket, String(m), ...a.filter((x) => typeof x !== 'object')]);
    if (m === 'createSignedUrl') {
      if (o.firmaError) return Promise.resolve({ data: null, error: { message: 'Object not found' } });
      return Promise.resolve({ data: { signedUrl: 'https://almacen.prueba/storage/v1/object/sign/' + bucket + '/' + a[0] + '?token=firma' + (++n) }, error: null });
    }
    if (m === 'getPublicUrl') return { data: { publicUrl: 'https://almacen.prueba/PUBLICO/' + a[0] } };
    return Promise.resolve({ data: null, error: { message: 'no permitido' } });
  } }) };
  return { rpc, from, storage, auth: { getSession: async () => ({ data: { session: { user: { id: 'u-astrid' } } } }) } };
}

async function boot(o = {}) {
  const dom = new JSDOM(read('index.html'), { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' });
  const w = dom.window;
  // El reloj quieto en el día del fixture: la pantalla abre en diciembre de 2026.
  w.eval(`(function () { const R = Date, F = ${AHORA}; window.__ahora = F;
    class D extends R { constructor(...a) { if (a.length) super(...a); else super(window.__ahora); } static now() { return window.__ahora; } }
    window.Date = D; })();`);
  if (o.excel) { try { w.eval(read('vendor/exceljs-4.4.0.min.js')); } catch (e) { console.log('  (ExcelJS no cargó en jsdom: ' + e.message + ')'); } }
  w.URL.createObjectURL = () => 'blob:prueba';
  w.URL.revokeObjectURL = () => {};
  w.HTMLAnchorElement.prototype.click = function () { (w.__descargas = w.__descargas || []).push(this.download); };
  w.scrollTo = () => {};
  const errors = [], toasts = [], log = [];
  w.console.error = (...a) => { errors.push(a.map((x) => (x && x.message) || String(x)).join(' ')); };
  w.addEventListener('error', (e) => errors.push(e.message));
  w.RENDIO_CONFIG = { CAJA: true };
  const siv = w.setInterval.bind(w);
  w.setInterval = (fn, ms, ...r) => { if (ms === 60000) (w.__minuto = w.__minuto || []).push(fn); return siv(fn, ms, ...r); };
  w.open = (u, n) => { const v = { u, n, opener: w, location: { href: '' }, closed: false, close() { this.closed = true; } }; (w.__abiertas = w.__abiertas || []).push(v); return v; };
  w.toast = (m) => toasts.push(m);
  w.sb = clienteDePrueba(o, log);
  const perfil = o.perfil || { id: 'u-astrid', role: 'finanzas', full_name: 'Astrid Prueba' };
  w.eval('var state = { profile: ' + JSON.stringify(perfil) + ', activeTab: "" };');
  for (const f of ['api-caja.js', 'api-cobro.js', 'admin-cobro.js', 'finanzas-cobros.js', 'finanzas.js']) {
    if (o.sin === f) continue;
    try { w.eval(read(f)); } catch (e) { errors.push(f + ': ' + e.message); }
  }
  w.document.getElementById('finanzas-root').classList.remove('hidden');
  w.Finanzas.init(perfil);
  await wait();
  const R = () => w.document.getElementById('finanzas-ui');
  const q = (s) => R().querySelector(s);
  const qa = (s) => [...R().querySelectorAll(s)];
  const click = (el) => { const ev = new w.MouseEvent('click', { bubbles: true, cancelable: true }); el.dispatchEvent(ev); return ev; };
  const type = (el, v) => { el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); };
  const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const tab = async (k) => { click(q(`.fz-tabs [data-tab="${k}"]`)); await wait(); };
  const tarjetas = () => qa('#fz-cobros .fz-cob');
  const abrir = async (nombre) => { const c = tarjetas().find((x) => txt(x.querySelector('b')) === nombre); click(c); await wait(40); };
  const rpcs = (fn) => log.filter((x) => x[0] === 'rpc' && (!fn || x[1] === fn));
  return { w, R, q, qa, click, type, txt, tab, tarjetas, abrir, log, rpcs, toasts, errors };
}
const nombres = (b) => b.tarjetas().map((c) => b.txt(c.querySelector('b')));
const numero = (b, k) => b.txt(b.q(`[data-fzc-n="${k}"]`));
const D = '$ '.length ? '$ ' : '$ ';   // ApiCaja.money: «$ 470.000»

// ── 1 · Entrar y ver el balance ─────────────────────────────────────────────
console.log('\n1 · Astrid entra: la pestaña «Cobros» y el balance del mes');
{
  const b = await boot();
  t('sin errores al cargar', b.errors.length === 0, b.errors.join(' | '));
  t('la app tiene cuatro pestañas: Por pagar · Pagados · Cobros · Resumen', b.qa('.fz-tabs button').map((x) => b.txt(x)).join('|') === 'Por pagar|Pagados|Cobros|Resumen', b.qa('.fz-tabs button').map((x) => b.txt(x)).join('|'));
  t('antes de tocar «Cobros» no se pide nada de cobros', b.rpcs('finanzas_billing_balance').length === 0);
  await b.tab('cob');
  t('al tocarla pide el balance de este mes a la función de finanzas (no a la del jefe)',
    b.rpcs('finanzas_billing_balance').length === 1 && b.rpcs('finanzas_billing_balance')[0][2].p_month === '2026-12-01' && b.rpcs('admin_billing_balance').length === 0, b.rpcs());
  t('el encabezado dice «Cobros» y la pestaña queda marcada', b.txt(b.q('.fz-top b')) === 'Cobros' && b.q('.fz-tabs [data-tab="cob"]').classList.contains('on'));
  t('muestra el mes: «Diciembre 2026»', b.txt(b.q('[data-fzc-mes]')) === 'Diciembre 2026', b.txt(b.q('[data-fzc-mes]')));
  t('Facturado: $ 2.820.000 · 6 cuentas de cobro', numero(b, 'facturado') === D + '2.820.000' && /6 cuentas de cobro/.test(b.txt(b.q('[data-fzc-bal]'))), numero(b, 'facturado'));
  t('Descuentos: − $ 30.000 (y dice el neto a cobrar: $ 2.790.000)', numero(b, 'descuentos') === '− ' + D + '30.000' && /neto a cobrar \$ 2\.790\.000/.test(b.txt(b.q('[data-fzc-bal]'))), b.txt(b.q('[data-fzc-bal]')));
  t('Cobrado: $ 940.000 · 2 pagadas · 34 %', numero(b, 'cobrado') === D + '940.000' && /2 pagadas · 34 %/.test(b.txt(b.q('[data-fzc-bal]'))), b.txt(b.q('[data-fzc-bal]')));
  t('la barra va al 34 %', b.q('.fz-bal-bar i').style.width === '34%', b.q('.fz-bal-bar i').style.width);
  t('Falta por cobrar: $ 1.850.000 · 4 sin pagar', numero(b, 'falta') === D + '1.850.000' && /4 sin pagar/.test(b.txt(b.q('[data-fzc-bal]'))), numero(b, 'falta'));
  t('y abajo: por revisar $ 470.000 (1) · en mora $ 940.000 (2)', b.txt(b.q('.fz-bal-pie')) === 'Por revisar: $ 470.000 (1) · En mora: $ 940.000 (2)', b.txt(b.q('.fz-bal-pie')));
  t('el orden del balance es facturado → cobrado → falta', b.qa('[data-fzc-n]').map((x) => x.getAttribute('data-fzc-n')).join() === 'facturado,descuentos,cobrado,falta');

  console.log('\n2 · La lista de cuentas de cobro');
  t('una tarjeta por cuenta (6), primero lo que pide ojo y al final lo pagado',
    nombres(b).join('|') === 'Vecina de El Olivar|Bruno Pausado|Rita Rechazada|Pedro Pendiente|Elena Efectivo|Laura Pagada', nombres(b).join('|'));
  const de = (n) => b.tarjetas().find((c) => b.txt(c.querySelector('b')) === n);
  t('cada tarjeta trae tripulante, referencia, periodo, valor y estado', b.tarjetas().every((c) => b.txt(c.querySelector('b')) && /AUX-\d+ · 1 de dic – 31 de dic/.test(b.txt(c.querySelector('small')))
    && /^\$ \d/.test(b.txt(c.querySelector('strong'))) && c.querySelector('.fz-tag')), b.txt(b.tarjetas()[0]));
  t('la vecina: «Por revisar» · Comprobante por revisar · 1 comprobante', b.txt(de('Vecina de El Olivar').querySelector('.fz-tag')) === 'Por revisar' && /Comprobante por revisar/.test(b.txt(de('Vecina de El Olivar'))) && b.txt(de('Vecina de El Olivar').querySelector('.fz-cob-n')) === '1', b.txt(de('Vecina de El Olivar')));
  t('Bruno: «Pausado» · venció el 1 de dic · 5 días de mora', b.txt(de('Bruno Pausado').querySelector('.fz-tag')) === 'Pausado' && /Venció el 1 de dic · 5 días de mora/.test(b.txt(de('Bruno Pausado'))), b.txt(de('Bruno Pausado')));
  t('Rita: «Rechazado» · comprobante rechazado · venció el 3 de dic · 3 días de mora', b.txt(de('Rita Rechazada').querySelector('.fz-tag')) === 'Rechazado' && /Comprobante rechazado · Venció el 3 de dic · 3 días de mora/.test(b.txt(de('Rita Rechazada'))), b.txt(de('Rita Rechazada')));
  t('Pedro: «Vence hoy» y su valor ya con el descuento ($ 440.000)', b.txt(de('Pedro Pendiente').querySelector('.fz-tag')) === 'Vence hoy' && b.txt(de('Pedro Pendiente').querySelector('strong')) === D + '440.000', b.txt(de('Pedro Pendiente')));
  t('Elena: «Al día» · pagó el 5 de dic · Efectivo', b.txt(de('Elena Efectivo').querySelector('.fz-tag')) === 'Al día' && /Pagó el 5 de dic · Efectivo/.test(b.txt(de('Elena Efectivo'))), b.txt(de('Elena Efectivo')));
  t('Laura: «Al día» · pagó el 6 de dic · Bancolombia', /Pagó el 6 de dic · Bancolombia/.test(b.txt(de('Laura Pagada'))), b.txt(de('Laura Pagada')));
  t('los estados son los mismos del Balance del jefe (salen de admin-cobro.js)', typeof b.w.renderCobro.balance.estado === 'function'
    && b.tarjetas().every((c) => ['Por revisar', 'Pausado', 'Rechazado', 'Vence hoy', 'Al día'].includes(b.txt(c.querySelector('.fz-tag')))));
  const chips = () => b.qa('.fz-chips button').map((x) => b.txt(x));
  t('filtros con su conteo: Todas 6 · Sin pagar 4 · Por revisar 1 · En mora 2 · Al día 2', chips().join('|') === 'Todas6|Sin pagar4|Por revisar1|En mora2|Al día2', chips().join('|'));
  b.click(b.q('.fz-chips [data-v="mora"]')); await wait();
  t('«En mora» deja a Bruno y a Rita', nombres(b).join('|') === 'Bruno Pausado|Rita Rechazada', nombres(b).join('|'));
  b.click(b.q('.fz-chips [data-v="aldia"]')); await wait();
  t('«Al día» deja a Elena y a Laura', nombres(b).join('|') === 'Elena Efectivo|Laura Pagada', nombres(b).join('|'));
  b.click(b.q('.fz-chips [data-v="todas"]')); await wait();
  const campo = b.q('[data-fzc-q]');
  b.type(campo, 'rita');
  t('el buscador filtra por nombre («rita» → 1) sin repintar el campo', nombres(b).join() === 'Rita Rechazada' && b.q('[data-fzc-q]') === campo && campo.value === 'rita', nombres(b).join());
  b.type(campo, 'aux-0004');
  t('…y por referencia', nombres(b).length === 1, nombres(b).join());
  b.type(campo, 'zzz');
  t('si nadie coincide, lo dice', /Nadie con ese nombre/.test(b.txt(b.q('[data-fzc-filas]'))));
  b.type(campo, '');
  // La relectura callada de cada minuto no le quita el campo de las manos.
  (b.w.__minuto || []).forEach((fn) => fn()); await wait(40);
  t('la relectura de cada minuto no repinta la lista mientras está en «Cobros»', b.q('[data-fzc-q]') === campo);
  t('«Sin cuenta de cobro este mes»: 1 (Nora), con el porqué', /Nora Sin Cuenta/.test(b.txt(b.q('[data-fzc-sin]'))) && /Su corte fue el 1 de dic y todavía no tiene cuenta de cobro/.test(b.txt(b.q('[data-fzc-sin]'))), b.txt(b.q('[data-fzc-sin]')));

  console.log('\n3 · El detalle de una cuenta y su comprobante');
  await b.abrir('Vecina de El Olivar');
  t('abre a pantalla completa: sin encabezado ni pestañas, con «Cobros» para volver', !b.q('.fz-top') && !b.q('.fz-tabs') && b.txt(b.q('.fz-back')) === 'Cobros');
  t('título con el nombre; debajo referencia, sector y mes', b.txt(b.q('#fz-cobros h2')) === 'Vecina de El Olivar' && /AUX-\d+ · Rionegro · Diciembre 2026/.test(b.txt(b.q('#fz-cobros .fz-sub'))), b.txt(b.q('#fz-cobros .fz-sub')));
  const filas = () => Object.fromEntries(b.qa('#fz-cobros .fz-rows .fz-row').map((r) => [b.txt(r.querySelector('span')), b.txt(r.querySelector('b'))]));
  t('periodo, valor a pagar y vencimiento', filas().Periodo === '1 de dic – 31 de dic' && filas()['Valor a pagar'] === D + '470.000' && filas().Vence === '6 de dic', filas());
  const movs = () => b.qa('#fz-cobros .fz-comp');
  t('un comprobante: «Comprobante · 6 de dic · Bancolombia · dice que pagó $ 470.000 · En revisión»', movs().length === 1
    && /Comprobante · 6 de dic/.test(b.txt(movs()[0])) && /Bancolombia · dice que pagó \$ 470\.000/.test(b.txt(movs()[0])) && /En revisión/.test(b.txt(movs()[0])), b.txt(movs()[0]));
  const busca = b.log.filter((x) => x[0] === 'from');
  const vecina = FX.archivos.find((a) => /vecina\.jpg$/.test(a.storage_path));
  t('busca cuál es el archivo en billing_proofs, solo leyendo, por tripulante y hora', busca.length === 1 && busca[0][1] === 'billing_proofs' && busca[0][2] === 'select'
    && busca[0][3].auxiliar_profile_id === vecina.auxiliar_profile_id && !!busca[0][3].submitted_at, busca);
  const firmas = () => b.log.filter((x) => x[0] === 'storage');
  t('pide UN enlace firmado de 10 minutos al bucket privado payment-proofs', firmas().length === 1 && firmas()[0][1] === 'payment-proofs' && firmas()[0][2] === 'createSignedUrl'
    && firmas()[0][3] === vecina.storage_path && firmas()[0][4] === 600, firmas());
  const img = b.q('#fz-cobros .fz-comp-img img');
  t('la foto del comprobante se muestra con ese enlace firmado', !!img && img.getAttribute('src').includes('/object/sign/payment-proofs/' + vecina.storage_path + '?token=firma1'), img && img.getAttribute('src'));
  const ver = b.qa('#fz-cobros a.fz-link').find((a) => /Ver comprobante/.test(b.txt(a)));
  t('«Ver comprobante» es un enlace al archivo firmado, en otra pestaña y sin opener', !!ver && ver.getAttribute('href') === img.getAttribute('src') && ver.target === '_blank' && /noopener/.test(ver.rel), ver && ver.outerHTML.slice(0, 200));
  const ev = b.click(ver);
  t('con el enlace recién firmado, tocarlo abre el enlace tal cual (sin firmar otro)', !ev.defaultPrevented && firmas().length === 1);
  // 9 minutos después el enlace ya no sirve: se firma otro al tocar.
  b.w.__ahora += 9 * 60e3;
  const ev2 = b.click(b.qa('#fz-cobros a.fz-link').find((a) => /Ver comprobante/.test(b.txt(a)))); await wait(40);
  const ab = (b.w.__abiertas || []).at(-1);
  t('pasados 9 minutos, tocarlo firma un enlace NUEVO y lo abre en otra pestaña', ev2.defaultPrevented && firmas().length === 2 && !!ab && /token=firma2/.test(ab.location.href) && ab.opener === null, [firmas().length, ab && ab.location.href]);
  t('nunca se arma un enlace público ni se toca otro bucket', firmas().every((x) => x[1] === 'payment-proofs' && x[2] === 'createSignedUrl') && !b.R().innerHTML.includes('PUBLICO') && !b.R().innerHTML.includes('/object/public/'));
  t('dice que es solo consulta', /Solo consulta\. Aprobar o rechazar un comprobante lo hace el jefe/.test(b.txt(b.q('#fz-cobros'))));
  // Una foto que el navegador no sabe mostrar (HEIC): lo dice y se puede abrir.
  b.q('#fz-cobros .fz-comp-img img').dispatchEvent(new b.w.Event('error'));
  t('si la foto no se puede mostrar, lo dice y «Ver comprobante» sigue ahí', /no se puede mostrar aquí/.test(b.txt(b.q('#fz-cobros .fz-comp-img'))) && b.qa('#fz-cobros a.fz-link').some((a) => /Ver comprobante/.test(b.txt(a))));
  b.click(b.q('.fz-back')); await wait();
  t('«Cobros» vuelve a la lista, con encabezado y pestañas', !!b.q('.fz-top') && !!b.q('.fz-tabs') && b.tarjetas().length === 6);

  console.log('\n4 · Las otras cuentas');
  await b.abrir('Laura Pagada');
  t('Laura: pagó el 6 de dic, $ 470.000, por Bancolombia, aprobó Julián Jefe', filas()['Pagó el'] === '6 de dic' && filas()['Valor pagado'] === D + '470.000' && filas().Medio === 'Bancolombia' && filas()['Aprobó'] === 'Julián Jefe', filas());
  t('…con su comprobante «Aprobado · Julián Jefe» y el pago registrado', movs().length === 2 && /Comprobante · 6 de dic/.test(b.txt(movs()[0])) && /Aprobado · Julián Jefe/.test(b.txt(movs()[0]))
    && /Pago registrado · 6 de dic/.test(b.txt(movs()[1])) && /Con comprobante/.test(b.txt(movs()[1])), movs().map((m) => b.txt(m)));
  t('el pago registrado no trae archivo; el comprobante sí', !movs()[1].querySelector('.fz-comp-img') && !!movs()[0].querySelector('.fz-comp-img img'));
  b.click(b.q('.fz-back')); await wait();
  await b.abrir('Elena Efectivo');
  t('Elena: pagada a mano en efectivo, con la nota del jefe y sin archivos', filas().Medio === 'Efectivo' && movs().length === 1 && /Pago registrado · 5 de dic/.test(b.txt(movs()[0])) && /Marcado a mano · Julián Jefe/.test(b.txt(movs()[0]))
    && /Pagó en efectivo/.test(b.txt(movs()[0])) && !b.q('#fz-cobros .fz-comp-img'), movs().map((m) => b.txt(m)));
  b.click(b.q('.fz-back')); await wait();
  await b.abrir('Rita Rechazada');
  t('Rita: 3 días de mora y su comprobante «Rechazado · El monto no coincide» (decía $ 400.000)', filas()['Días de mora'] === '3' && /dice que pagó \$ 400\.000/.test(b.txt(movs()[0])) && /Rechazado El monto no coincide · Julián Jefe/.test(b.txt(movs()[0])), [filas(), b.txt(movs()[0])]);
  b.click(b.q('.fz-back')); await wait();
  await b.abrir('Pedro Pendiente');
  t('Pedro: valor $ 470.000, descuento − $ 30.000 · Canje de puntos, a pagar $ 440.000', filas().Valor === D + '470.000' && filas().Descuento === '− ' + D + '30.000 · Canje de puntos' && filas()['Valor a pagar'] === D + '440.000', filas());
  t('…y todavía sin comprobante: lo dice', /Sin comprobantes ni pagos/.test(b.txt(b.q('#fz-cobros'))) && /todavía no ha subido el comprobante/.test(b.txt(b.q('#fz-cobros'))));
  b.click(b.q('.fz-back')); await wait();
  await b.abrir('Bruno Pausado');
  t('Bruno: avisa que tiene las reservas pausadas por este cobro', /reservas pausadas/.test(b.txt(b.q('#fz-cobros .fz-warn'))) && filas()['Días de mora'] === '5', filas());
  b.click(b.q('.fz-back')); await wait();

  console.log('\n5 · Solo lectura');
  const html = () => b.R().innerHTML;
  const PROHIBIDO = ['Aprobar</', 'Rechazar</', 'Marcar pagado', 'Editar cuenta', 'Abrir cuenta', 'Plazo desde hoy', 'data-cb='];
  const vistos = [];
  for (const n of ['Vecina de El Olivar', 'Rita Rechazada', 'Laura Pagada']) { await b.abrir(n); vistos.push(html()); b.click(b.q('.fz-back')); await wait(); }
  vistos.push(html());
  t('ni en la lista ni en los detalles hay botones de aprobar, rechazar, marcar pagado o editar', vistos.every((h) => PROHIBIDO.every((p) => !h.includes(p))), PROHIBIDO.filter((p) => vistos.some((h) => h.includes(p))));
  t('el único campo para escribir es el buscador', b.qa('#fz-cobros input, #fz-cobros textarea, #fz-cobros select').length === 1 && !!b.q('#fz-cobros [data-fzc-q]'));
  const usados = [...new Set(b.rpcs().map((x) => x[1]))].sort();
  t('a la base solo se le pidió leer: finanzas_billing_balance y payout_overview', usados.join() === 'finanzas_billing_balance,payout_overview', usados);
  t('ninguna función del jefe (admin_billing_…) se llamó', !b.rpcs().some((x) => /^admin_/.test(x[1])));
  t('ninguna escritura en tablas ni en el almacenamiento', !b.log.some((x) => (x[0] === 'from' && x[2] !== 'select') || (x[0] === 'storage' && ESCRITURAS.test(x[2]))), b.log.filter((x) => (x[0] === 'from' && x[2] !== 'select') || (x[0] === 'storage' && x[2] !== 'createSignedUrl')));
  t('sin errores de la página en todo el recorrido', b.errors.length === 0, b.errors.join(' | '));

  console.log('\n6 · Otros meses');
  b.click(b.q('[data-fzc="mes"][data-d="-1"]')); await wait();
  t('‹ pide noviembre y lo muestra: 1 cuenta, toda cobrada', b.rpcs('finanzas_billing_balance').at(-1)[2].p_month === '2026-11-01' && b.txt(b.q('[data-fzc-mes]')) === 'Noviembre 2026'
    && nombres(b).join() === 'Laura Pagada' && numero(b, 'falta') === D + '0' && numero(b, 'cobrado') === D + '470.000' && !b.q('[data-fzc-n="descuentos"]'), [nombres(b), numero(b, 'falta')]);
  b.click(b.q('[data-fzc="mes"][data-d="1"]')); await wait();
  b.click(b.q('[data-fzc="mes"][data-d="1"]')); await wait();
  t('› llega hasta el mes siguiente (enero: las que se abren por adelantado) y ahí se detiene', b.txt(b.q('[data-fzc-mes]')) === 'Enero 2027' && b.q('[data-fzc="mes"][data-d="1"]').disabled, b.txt(b.q('[data-fzc-mes]')));
  t('un mes sin cuentas lo dice, con el balance en $ 0', /Ninguna cuenta de cobro se abrió en enero 2027/.test(b.txt(b.q('#fz-cobros'))) && numero(b, 'facturado') === D + '0' && b.tarjetas().length === 0, b.txt(b.q('#fz-cobros')));
  for (let i = 0; i < 30; i++) { const p = b.q('[data-fzc="mes"][data-d="-1"]'); if (p.disabled) break; b.click(p); await wait(5); }
  t('hacia atrás llega hasta 24 meses y ahí se detiene', b.txt(b.q('[data-fzc-mes]')) === 'Diciembre 2024' && b.q('[data-fzc="mes"][data-d="-1"]').disabled, b.txt(b.q('[data-fzc-mes]')));
  await b.tab('pend');
  t('las otras pestañas siguen como estaban: «Por pagar» dice «Caja» y su lista', b.txt(b.q('.fz-top b')) === 'Caja' && /No hay pagos pendientes/.test(b.txt(b.R())) && !b.q('#fz-cobros'));
}

// ── 7 · El Excel ────────────────────────────────────────────────────────────
console.log('\n7 · «Descargar Excel del mes» (el mismo archivo del Balance del jefe)');
{
  const b = await boot({ excel: true });
  await b.tab('cob');
  t('ExcelJS cargó en jsdom', !!b.w.ExcelJS && typeof b.w.ExcelJS.Workbook === 'function');
  b.click(b.q('[data-fzc="excel"]')); await wait(500);
  const x = b.w.renderCobro._state().xlsx;
  t('descarga cuentas_de_cobro_2026-12.xlsx y avisa', !!x && x.file === 'cuentas_de_cobro_2026-12.xlsx' && (b.w.__descargas || []).includes(x.file) && /Excel listo: cuentas_de_cobro_2026-12\.xlsx/.test(b.toasts.at(-1) || ''), [x && x.file, b.toasts.at(-1)]);
  const wb = new b.w.ExcelJS.Workbook(); let leido = true;
  try { await wb.xlsx.load(x.buf); } catch (e) { leido = false; }
  t('trae las 4 hojas del jefe: Resumen, Por tripulante, Por sector, Pagos', leido && wb.worksheets.map((s) => s.name).join('|') === 'Resumen|Por tripulante|Por sector|Pagos', leido && wb.worksheets.map((s) => s.name).join('|'));
  const celdas = []; if (leido) wb.getWorksheet('Por tripulante').eachRow((r) => r.eachCell((c) => celdas.push(String(c.value))));
  t('«Por tripulante» trae a las 6 personas del mes', ['Bruno Pausado', 'Elena Efectivo', 'Laura Pagada', 'Pedro Pendiente', 'Rita Rechazada', 'Vecina de El Olivar'].every((n) => celdas.includes(n)), celdas.slice(0, 40));
  t('armar el Excel no le pide nada más a la base', b.rpcs('finanzas_billing_balance').length === 1 && !b.rpcs().some((r) => /^admin_/.test(r[1])));
  t('sin errores', b.errors.length === 0, b.errors.join(' | '));
}

// ── 8 · Cuando algo falla ───────────────────────────────────────────────────
console.log('\n8 · Cuando algo falla, lo dice (y no inventa números)');
{
  let b = await boot({ rpcError: { code: 'PGRST202', message: 'Could not find the function public.finanzas_billing_balance(p_month) in the schema cache' } });
  await b.tab('cob');
  t('base sin la 0195: «Los cobros todavía no están disponibles», sin balance ni lista', /Los cobros todavía no están disponibles/.test(b.txt(b.q('#fz-cobros'))) && !b.q('[data-fzc-bal]') && b.tarjetas().length === 0, b.txt(b.q('#fz-cobros')));
  b = await boot({ rpcError: { code: '42501', message: 'No tienes permiso para esto' } });
  await b.tab('cob');
  t('sin permiso: muestra el mensaje de la base y «Reintentar»', /No se pudieron cargar los cobros/.test(b.txt(b.q('#fz-cobros'))) && /No tienes permiso para esto/.test(b.txt(b.q('#fz-cobros'))) && !!b.q('#fz-cobros [data-fzc="refrescar"]') && !b.q('[data-fzc-bal]'));
  const n0 = b.rpcs('finanzas_billing_balance').length;
  b.click(b.qa('#fz-cobros [data-fzc="refrescar"]').at(-1)); await wait();
  t('«Reintentar» vuelve a pedirlo', b.rpcs('finanzas_billing_balance').length === n0 + 1);
  b = await boot({ firmaError: true });
  await b.tab('cob'); await b.abrir('Vecina de El Olivar');
  t('si el archivo no se puede firmar: «No se pudo cargar el archivo», sin foto rota', /No se pudo cargar el archivo/.test(b.txt(b.q('#fz-cobros .fz-comp-img'))) && !b.q('#fz-cobros .fz-comp-img img'));
  b = await boot({ pdf: true });
  await b.tab('cob'); await b.abrir('Vecina de El Olivar');
  t('un comprobante en PDF sale como «Abrir el PDF» (enlace firmado), no como foto', /Abrir el PDF/.test(b.txt(b.q('#fz-cobros .fz-comp-img'))) && !b.q('#fz-cobros .fz-comp-img img') && /object\/sign\/payment-proofs/.test(b.q('#fz-cobros .fz-comp-img a').getAttribute('href')));
  b = await boot({ sin: 'finanzas-cobros.js' });
  await b.tab('cob');
  t('si falta el archivo de la pestaña, lo dice y no rompe la app', /Los cobros no están en esta versión/.test(b.txt(b.R())) && b.errors.length === 0, b.errors.join(' | '));
}

// ── 9 · Variantes de la cuenta que la base puede traer ──────────────────────
console.log('\n9 · Vacaciones, privados y saldo automático');
{
  const meses = cl(FX.meses);
  const r = meses['2026-12'].rows;
  Object.assign(r.find((x) => x.name === 'Pedro Pendiente'), { modality: 'vacaciones', tripsDeclared: 4, tripsBilled: 5, perTripCOP: 20000, privateCOP: 50000, privateCount: 1, extrasIncludedCOP: 40000 });
  Object.assign(r.find((x) => x.name === 'Elena Efectivo'), { paidAutomatic: true, paidAmountCOP: 0, paidViaLabel: null, approvedBy: null });
  const b = await boot({ meses });
  await b.tab('cob'); await b.abrir('Pedro Pendiente');
  const filas = Object.fromEntries(b.qa('#fz-cobros .fz-rows .fz-row').map((x) => [b.txt(x.querySelector('span')), b.txt(x.querySelector('b'))]));
  t('vacaciones: «Vacaciones · 5 viajes × $ 20.000»', filas.Modalidad === 'Vacaciones · 5 viajes × $ 20.000', filas);
  t('dice lo que el valor incluye (privados y viajes extra)', /El valor incluye \$ 50\.000 de 1 traslado privado y \$ 40\.000 de viajes extra de un cobro anterior\./.test(b.txt(b.q('#fz-cobros .fz-note'))), b.txt(b.q('#fz-cobros .fz-note')));
  b.click(b.q('.fz-back')); await wait(); await b.abrir('Elena Efectivo');
  const f2 = Object.fromEntries(b.qa('#fz-cobros .fz-rows .fz-row').map((x) => [b.txt(x.querySelector('span')), b.txt(x.querySelector('b'))]));
  t('una cuenta saldada sola en $0 dice «Saldada sola ($0)» y «Automático»', f2.Medio === 'Saldada sola ($0)' && f2['Aprobó'] === 'Automático' && f2['Valor pagado'] === D + '0', f2);
}

// ── 9b · Comprobante y pago con la misma hora ───────────────────────────────
console.log('\n9b · Comprobante y pago a la misma hora (el jefe marcó pagado adjuntando el comprobante)');
{
  for (const alReves of [false, true]) {
    const meses = cl(FX.meses);
    const pg = meses['2026-12'].payments;
    const comp = pg.find((x) => x.kind === 'proof' && x.name === 'Laura Pagada'), pago = pg.find((x) => x.kind === 'payment' && x.name === 'Laura Pagada');
    pago.at = comp.at;                                           // nacieron en el mismo instante
    if (alReves) { pg.splice(pg.indexOf(pago), 1); pg.splice(pg.indexOf(comp), 0, pago); }   // la base los manda al revés
    const b = await boot({ meses });
    await b.tab('cob'); await b.abrir('Laura Pagada');
    const movs = b.qa('#fz-cobros .fz-comp').map((m) => m.getAttribute('data-fzc-mov'));
    t('venga como venga de la base (' + (alReves ? 'pago primero' : 'comprobante primero') + '), se ve primero el comprobante y después el pago', movs.join() === 'proof,payment', movs);
  }
}

// ── 10 · La vista de muestra ────────────────────────────────────────────────
console.log('\n10 · Vista de muestra (#preview-finanzas, solo en localhost)');
{
  const b = await boot({ perfil: { id: 'preview-finanzas', role: 'finanzas', full_name: 'Sofía Demo' } });
  await b.tab('cob');
  t('trae datos de muestra, con el rótulo de que no son reales', /estos datos no son reales/.test(b.txt(b.q('.fz-demo'))) && b.tarjetas().length === 6);
  t('no le pide nada a la base', b.log.length === 0, b.log);
  await b.abrir('Camilo T.');
  t('en la muestra no hay archivos: lo dice y no firma nada', /En la muestra no hay archivos/.test(b.txt(b.q('#fz-cobros .fz-comp-img'))) && b.log.length === 0);
  b.click(b.q('.fz-back')); await wait();
  b.click(b.q('[data-fzc="excel"]')); await wait(40);
  t('ni descarga nada', /En la muestra no se descarga nada/.test(b.toasts.at(-1) || '') && !(b.w.__descargas || []).length);
  t('sin errores', b.errors.length === 0, b.errors.join(' | '));
}

console.log(`\n${ok} comprobaciones bien, ${bad} mal.`);
// La app deja temporizadores vivos (la relectura de cada minuto): se sale a mano.
process.exit(bad ? 1 : 0);
