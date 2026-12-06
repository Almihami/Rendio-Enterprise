// finanzas-cobros.js — La pestaña «Cobros» de la app de finanzas (0195, 6-dic-2026).
//
// PARA QUIÉN. La persona de finanzas. Harold: «me preguntó si ella podía ver las
// cuentas de cobro y comprobantes, y me parece que es una buena idea, para que
// tenga un balance y revise todo esto».
//
// QUÉ VE. El balance del mes de las mensualidades (facturado, cobrado y lo que
// falta por cobrar), la lista de cuentas de cobro (tripulante, periodo, valor y
// estado) y, al tocar una, su detalle con los comprobantes que subió el
// tripulante. Cada archivo se abre con un enlace FIRMADO que vence a los 10
// minutos: el bucket `payment-proofs` es privado y aquí nunca se arma un enlace
// público.
//
// QUÉ NO HACE. No cambia nada: no aprueba ni rechaza comprobantes, no marca
// pagado, no corrige cuentas. Eso sigue siendo del jefe, en Cuentas de cobro. La
// base tampoco se lo permite (0195 solo da lectura).
//
// DE DÓNDE SALE. Del MISMO balance del jefe (Cuentas de cobro › Balance del mes):
// la base entrega la misma respuesta (ApiCobro.finanzasBalance), y los estados,
// sus nombres y el Excel son los de admin-cobro.js (renderCobro.balance). Aquí
// solo cambia la forma: tarjetas para el celular en vez de la tabla de 15 columnas.
//
// Contrato: window.FinanzasCobros = { montar(hueco, {muestra, cambio}),
// enDetalle(), recargar(silencioso), reiniciar() }. La monta finanzas.js en su
// pestaña «Cobros». Con #preview-finanzas (solo en localhost) trae datos de
// muestra rotulados y no abre ningún archivo.
(function () {
  'use strict';

  const ATRAS = 24;                        // hasta cuántos meses atrás se puede mirar
  const URL_SEG = 600;                     // el enlace firmado vive 10 minutos…
  const URL_FRESCA_MS = 8 * 60e3;          // …y a los 8 se firma otro
  const VIEJO_MS = 30e3;                   // al volver a la pestaña se vuelve a leer si pasó esto

  const st = { mes: '', bal: undefined, err: '', falta: false, req: 0, cargando: false, leido: 0, filtro: 'todas', q: '', sel: '',
    files: {}, busy: false, opts: {}, node: null, vista: '' };

  const A = () => window.ApiCobro || null;
  const B = () => (window.renderCobro && window.renderCobro.balance) || null;   // estados y Excel del jefe
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const svg = (id) => '<svg class="icon"><use href="#' + id + '"/></svg>';
  const say = (m, ms) => { if (typeof window.toast === 'function') window.toast(m, ms || 3200); };
  const num = (v) => (v == null || v === '' || !isFinite(Number(v)) ? null : Number(v));
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const pl = (n, uno, varios) => n + ' ' + (n === 1 ? uno : varios);
  const money = (n) => (n == null ? '—' : window.ApiCaja ? window.ApiCaja.money(n) : A().money(n));
  const dia = (iso) => (A() && A().fmtDay(iso)) || '—';
  const hoyISO = () => { try { return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }); } catch (e) { return new Date().toISOString().slice(0, 10); } };
  const mesHoy = () => hoyISO().slice(0, 7);
  const sumarMes = (ym, n) => { const d = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5) - 1 + n, 1)); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'); };
  const mesMin = () => sumarMes(mesHoy(), -ATRAS);
  // Un mes adelante: desde el día de apertura (0123) ya existen las cuentas del
  // próximo corte, abiertas por adelantado, y hay quien las paga antes.
  const mesMax = () => sumarMes(mesHoy(), 1);
  const nombreMes = (ym) => (A() && A().monthLabel(ym + '-01')) || ym;

  // ── Lo que hay cargado ─────────────────────────────────────────────────────
  const filas = () => (isObj(st.bal) && Array.isArray(st.bal.rows) ? st.bal.rows.filter(isObj) : []);
  const pagos = () => (isObj(st.bal) && Array.isArray(st.bal.payments) ? st.bal.payments.filter(isObj) : []);
  const fila = () => (st.sel ? filas().find((x) => x.statementId === st.sel) || null : null);
  const enDetalle = () => !!fila();
  const estado = (x) => B().estado(x);
  const enMora = (x) => !x.paid && (x.base === 'vencido' || x.base === 'bloqueado');
  const FILTROS = [
    ['todas', 'Todas', () => true],
    ['sinpagar', 'Sin pagar', (x) => !x.paid],
    ['revisar', 'Por revisar', (x) => estado(x) === 'review'],
    ['mora', 'En mora', enMora],
    ['aldia', 'Al día', (x) => !!x.paid],
  ];
  // Primero lo que pide ojo (por revisar, pausadas, en mora) y al final lo pagado.
  const ORDEN = { review: 0, bloqueado: 1, vencido: 2, rejected: 3, venceHoy: 4, porVencer: 5, pendiente: 6, pagado: 9 };
  function visibles() {
    const f = (FILTROS.find((x) => x[0] === st.filtro) || FILTROS[0])[2];
    const q = norm(st.q).trim();
    return filas().filter((x) => f(x) && (!q || norm(x.name).indexOf(q) >= 0 || norm(x.reference).indexOf(q) >= 0))
      .sort((a, b) => ((ORDEN[estado(a)] != null ? ORDEN[estado(a)] : 7) - (ORDEN[estado(b)] != null ? ORDEN[estado(b)] : 7))
        || String(a.name || '').localeCompare(String(b.name || ''), 'es'));
  }
  // Los comprobantes y pagos de UNA cuenta de cobro (la base los trae todos juntos),
  // del más viejo al más nuevo. Cuando el jefe marca pagado adjuntando el
  // comprobante, los dos quedan con la MISMA hora y la base no promete en qué
  // orden vienen (se vio en producción el 6-dic): aquí va siempre primero el
  // comprobante y después el pago.
  const hora = (p) => { const t = Date.parse(p.at); return isFinite(t) ? t : 0; };
  const movimientos = (x) => pagos().filter((p) => p.auxiliarProfileId === x.auxiliarProfileId && p.periodStart === x.periodStart)
    .map((p, i) => [p, i])
    .sort((a, b) => (hora(a[0]) - hora(b[0])) || ((a[0].kind === 'proof' ? 0 : 1) - (b[0].kind === 'proof' ? 0 : 1)) || (a[1] - b[1]))
    .map((y) => y[0]);

  // ── Datos de muestra (solo #preview-finanzas en localhost) ─────────────────
  function muestra(ym) {
    const ini = ym + '-01';
    const fin = ym + '-' + String(new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5), 0)).getUTCDate()).padStart(2, '0');
    const d = (n) => ym + '-' + String(n).padStart(2, '0');
    const r = (i, name, o) => Object.assign({ statementId: 'm-st-' + i, auxiliarProfileId: 'm-aux-' + i, name, reference: 'AUX-00' + (10 + i),
      sector: 'Sector de muestra', modality: 'mensual', periodStart: ini, periodEnd: fin, dueDate: d(6), amountCOP: 470000, discountCOP: 0,
      discountNote: null, netCOP: 470000, status: 'pendiente', base: 'pendiente', comp: 'none', blocked: false, paid: false, paidOn: null,
      paidVia: null, paidViaLabel: null, paidAmountCOP: null, paidAutomatic: false, approvedBy: null, daysLate: 0, proofsCount: 0,
      privateCOP: 0, privateCount: 0, extrasIncludedCOP: 0 }, o || {});
    const rows = [
      r(1, 'Laura M.', { paid: true, base: 'pagado', comp: 'approved', status: 'pagado', paidOn: d(3), paidVia: 'proof', paidViaLabel: 'Bancolombia', paidAmountCOP: 470000, approvedBy: 'Julián', proofsCount: 1 }),
      r(2, 'Camilo T.', { comp: 'review', status: 'review', proofsCount: 1 }),
      r(3, 'Daniela R.', { base: 'vencido', status: 'vencido', comp: 'rejected', daysLate: 2, dueDate: d(4), proofsCount: 1 }),
      r(4, 'Felipe G.', { paid: true, base: 'pagado', status: 'pagado', paidOn: d(5), paidVia: 'manual', paidViaLabel: 'Efectivo', paidAmountCOP: 440000, approvedBy: 'Julián',
        discountCOP: 30000, discountNote: 'Canje de puntos', netCOP: 440000 }),
      r(5, 'Sara P.', {}),
      r(6, 'Tomás V.', { base: 'bloqueado', status: 'bloqueado', blocked: true, daysLate: 6, dueDate: d(2) }),
    ];
    const pr = (i, o) => Object.assign({ kind: 'proof', at: d(3) + 'T15:0' + i + ':00+00:00', date: d(3), auxiliarProfileId: 'm-aux-' + i,
      name: rows[i - 1].name, reference: rows[i - 1].reference, periodStart: ini, viaLabel: 'Bancolombia', amountCOP: 470000,
      status: 'review', rejectReason: null, reviewedAt: null, by: null, note: null }, o || {});
    const payments = [
      pr(1, { status: 'approved', by: 'Julián' }),
      { kind: 'payment', at: d(3) + 'T16:00:00+00:00', date: d(3), auxiliarProfileId: 'm-aux-1', name: 'Laura M.', reference: 'AUX-0011', periodStart: ini,
        viaLabel: 'Bancolombia', amountCOP: 470000, status: 'proof', rejectReason: null, by: 'Julián', note: null, automatic: false },
      pr(2, { viaLabel: 'Nequi' }),
      pr(3, { status: 'rejected', rejectReason: 'El monto no coincide', amountCOP: 400000, by: 'Julián' }),
      { kind: 'payment', at: d(5) + 'T14:00:00+00:00', date: d(5), auxiliarProfileId: 'm-aux-4', name: 'Felipe G.', reference: 'AUX-0014', periodStart: ini,
        viaLabel: 'Efectivo', amountCOP: 440000, status: 'manual', rejectReason: null, by: 'Julián', note: 'Pagó en efectivo', automatic: false },
    ];
    const s = (f, k) => rows.filter(f).reduce((a, x) => a + (x[k] || 0), 0);
    const c = (f) => rows.filter(f).length;
    return { month: ini, monthEnd: fin, today: hoyISO(), organizationName: 'Muestra', rows, payments, bySector: [], withoutStatement: [], withoutAccount: 0, withoutValue: 0,
      totals: { statements: rows.length, billedGrossCOP: s(() => true, 'amountCOP'), discountsCOP: s(() => true, 'discountCOP'), netCOP: s(() => true, 'netCOP'),
        collectedCOP: s((x) => x.paid, 'paidAmountCOP'), paidCount: c((x) => x.paid), pendingCOP: s((x) => !x.paid, 'netCOP'), pendingCount: c((x) => !x.paid),
        reviewCOP: s((x) => x.status === 'review', 'netCOP'), reviewCount: c((x) => x.status === 'review'),
        overdueCOP: s(enMora, 'netCOP'), overdueCount: c(enMora) } };
  }

  // ── Cargar ─────────────────────────────────────────────────────────────────
  function noExiste(e) {
    const code = String((e && e.code) || '');
    return /^(PGRST202|42883)$/.test(code) || /Could not find the function|does not exist/i.test(String((e && e.message) || ''));
  }
  function cargar(silencioso) {
    const req = ++st.req; const mes = st.mes;
    if (st.opts.muestra) { st.bal = muestra(mes); st.err = ''; st.falta = false; st.leido = Date.now(); paint(); return Promise.resolve(); }
    const a = A();
    if (!a || typeof a.finanzasBalance !== 'function' || !B()) { st.bal = null; st.falta = false; st.err = 'Cierra la app y vuelve a abrirla.'; paint(); return Promise.resolve(); }
    st.cargando = true;
    if (!silencioso) { st.bal = undefined; paint(); }
    return Promise.resolve().then(() => a.finanzasBalance(mes)).then((v) => {
      if (req !== st.req) return;
      st.cargando = false;
      const antes = enDetalle();
      st.bal = isObj(v) ? v : null; st.err = ''; st.falta = false; st.leido = Date.now();
      if (!isObj(v)) st.err = 'La respuesta llegó vacía.';
      if (antes && !enDetalle()) { st.sel = ''; avisar(); } else paint();
    }, (e) => {
      if (req !== st.req) return;
      st.cargando = false;
      if (silencioso && isObj(st.bal)) return;                   // se queda lo que había
      st.bal = null; st.falta = noExiste(e);
      st.err = st.falta ? '' : ((e && e.message) || 'Revisa tu conexión y vuelve a intentar.');
      paint();
    });
  }
  // Al volver a la pestaña: se vuelve a leer callado si lo que hay ya tiene un rato.
  function recargar(silencioso) {
    if (!st.node || !st.mes || st.cargando) return;              // ya hay una lectura en camino
    if (silencioso && isObj(st.bal) && Date.now() - st.leido < VIEJO_MS) return;
    cargar(!!silencioso && isObj(st.bal));
  }

  // ── Los archivos: siempre con enlace firmado ───────────────────────────────
  const llave = (p) => p.auxiliarProfileId + '|' + p.at;
  const fresca = (f) => !!(f && f.url && Date.now() - (f.at || 0) < URL_FRESCA_MS);
  const esPdf = (f) => /pdf/i.test(String((f && f.contentType) || '')) || /\.pdf$/i.test(String((f && f.path) || ''));
  async function firmar(aux, at, f0) {
    const a = A();
    let path = f0 && f0.path; let contentType = f0 && f0.contentType;
    if (!path) {
      const r = await a.adminProofFile(aux, at);                 // qué archivo es (tabla billing_proofs, solo lectura)
      if (!r || !r.path) throw new Error('sin archivo');
      path = r.path; contentType = r.contentType || null;
    }
    const url = await a.proofUrl(path, URL_SEG);                 // createSignedUrl del bucket privado
    if (!url) throw new Error('sin enlace');
    return { path, contentType, url, at: Date.now() };
  }
  function cargarArchivos(x) {
    if (st.opts.muestra) return;
    movimientos(x).filter((p) => p.kind === 'proof' && p.at).forEach((p) => {
      const k = llave(p); const f0 = st.files[k];
      if (f0 && (f0.busy || fresca(f0))) return;
      st.files[k] = Object.assign({}, f0, { busy: true });
      firmar(p.auxiliarProfileId, p.at, f0).then((f) => { st.files[k] = f; }, () => { st.files[k] = { err: true, path: (f0 && f0.path) || '', at: Date.now() }; })
        .then(() => { if (st.sel === x.statementId) paint(); });
    });
  }
  // Tocar «Ver comprobante». Con el enlace recién firmado es un enlace normal; si
  // ya venció se firma otro. La ventana se abre YA, con el toque: abierta después
  // de esperar la firma, el navegador la bloquea.
  async function ver(el, ev) {
    const k = el.getAttribute('data-k') || ''; const f0 = st.files[k];
    if (st.opts.muestra) { ev.preventDefault(); say('En la muestra no hay archivos'); return; }
    if (el.tagName === 'A' && fresca(f0) && el.getAttribute('href') === f0.url) return;
    ev.preventDefault();
    const i = k.indexOf('|'); if (i < 0) return;
    const w = window.open('', '_blank');
    try {
      const f = await firmar(k.slice(0, i), k.slice(i + 1), f0);
      st.files[k] = f;
      if (w) { w.opener = null; w.location.href = f.url; }
      else say('El navegador no dejó abrir el comprobante: permite las ventanas emergentes de Rendio y vuelve a tocarlo', 6000);
      if (enDetalle()) paint();
    } catch (e) {
      if (w) w.close();
      say('No se pudo abrir el comprobante. Revisa tu conexión y reintenta.');
    }
  }

  // ── Pintar ─────────────────────────────────────────────────────────────────
  const tag = (k) => '<i class="fz-tag t-' + esc(B().tono(k)) + '">' + esc(B().etiqueta(k)) + '</i>';
  function vacio(tit, sub, reintentar) {
    return '<div class="fz-empty"><b>' + esc(tit) + '</b>' + (sub ? '<span>' + esc(sub) + '</span>' : '')
      + (reintentar ? '<button class="fz-btn ghost" data-fzc="refrescar">' + svg('i-refresh') + 'Reintentar</button>' : '') + '</div>';
  }
  function mesNav() {
    return '<div class="fz-mes"><button type="button" data-fzc="mes" data-d="-1" aria-label="Mes anterior"' + (st.mes <= mesMin() ? ' disabled' : '') + '>' + svg('i-prev') + '</button>'
      + '<b data-fzc-mes>' + esc(nombreMes(st.mes)) + '</b>'
      + '<button type="button" data-fzc="mes" data-d="1" aria-label="Mes siguiente"' + (st.mes >= mesMax() ? ' disabled' : '') + '>' + svg('i-next') + '</button>'
      + '<button type="button" data-fzc="refrescar" aria-label="Volver a leer">' + svg('i-refresh') + '</button></div>';
  }
  // El balance: lo que dice la base (los mismos totales del Balance del jefe).
  function balance() {
    const T = isObj(st.bal.totals) ? st.bal.totals : {};
    const n = (k) => num(T[k]) || 0;
    const neto = n('netCOP'); const cobrado = n('collectedCOP');
    const pct = neto > 0 ? Math.max(0, Math.min(100, Math.round((cobrado / neto) * 100))) : 0;
    const f = (cls, lbl, sub, val, k) => '<div class="fz-bal-f' + (cls ? ' ' + cls : '') + '"><span>' + esc(lbl) + (sub ? '<em>' + esc(sub) + '</em>' : '') + '</span><b data-fzc-n="' + k + '">' + esc(val) + '</b></div>';
    const pie = [n('reviewCount') ? 'Por revisar: ' + money(n('reviewCOP')) + ' (' + n('reviewCount') + ')' : '',
      n('overdueCount') ? 'En mora: ' + money(n('overdueCOP')) + ' (' + n('overdueCount') + ')' : ''].filter(Boolean).join(' · ');
    return '<div class="fz-bal" data-fzc-bal>'
      + f('', 'Facturado', pl(n('statements'), 'cuenta de cobro', 'cuentas de cobro'), money(n('billedGrossCOP')), 'facturado')
      + (n('discountsCOP') ? f('', 'Descuentos', 'neto a cobrar ' + money(neto), '− ' + money(n('discountsCOP')), 'descuentos') : '')
      + f('ok', 'Cobrado', pl(n('paidCount'), 'pagada', 'pagadas') + (neto > 0 ? ' · ' + pct + ' %' : ''), money(cobrado), 'cobrado')
      + '<div class="fz-bal-bar"><i style="width:' + pct + '%"></i></div>'
      + f('falta', 'Falta por cobrar', pl(n('pendingCount'), 'sin pagar', 'sin pagar'), money(n('pendingCOP')), 'falta')
      + (pie ? '<p class="fz-bal-pie">' + esc(pie) + '</p>' : '') + '</div>';
  }
  // Una línea que dice en qué va la cuenta, con palabras.
  function resumen(x) {
    const k = estado(x);
    if (x.paid) return 'Pagó el ' + dia(x.paidOn) + (x.paidAutomatic ? ' · saldada sola' : x.paidViaLabel ? ' · ' + x.paidViaLabel : '');
    if (k === 'review') return 'Comprobante por revisar';
    const mora = num(x.daysLate) || 0;
    const vence = mora ? 'Venció el ' + dia(x.dueDate) + ' · ' + pl(mora, 'día de mora', 'días de mora') : 'Vence el ' + dia(x.dueDate);
    return (k === 'rejected' ? 'Comprobante rechazado · ' : '') + vence;
  }
  function tarjeta(x) {
    const np = num(x.proofsCount) || 0;
    return '<button type="button" class="fz-card fz-cob" data-fzc="abrir" data-id="' + esc(x.statementId) + '">'
      + '<span><b>' + esc(x.name || 'Sin nombre') + '</b>'
      + '<small>' + esc([x.reference, dia(x.periodStart) + ' – ' + dia(x.periodEnd)].filter(Boolean).join(' · ')) + '</small></span>'
      + '<strong>' + esc(money(num(x.netCOP))) + '</strong>'
      // El estado va debajo, a todo el ancho: en el celular no cabe al lado del valor.
      + '<small class="fz-cob-l">' + tag(estado(x)) + '<span>' + esc(resumen(x)) + '</span>'
      + (np ? '<span class="fz-cob-n" title="' + esc(pl(np, 'comprobante', 'comprobantes')) + '" aria-label="' + esc(pl(np, 'comprobante', 'comprobantes')) + '">' + svg('i-doc') + np + '</span>' : '') + '</small></button>';
  }
  function tarjetas() {
    const v = visibles();
    if (!v.length) return vacio(st.q ? 'Nadie con ese nombre en este filtro' : 'Ninguna cuenta en este filtro', '');
    return v.map(tarjeta).join('');
  }
  function sinCuenta() {
    const miss = Array.isArray(st.bal.withoutStatement) ? st.bal.withoutStatement.filter(isObj) : [];
    if (!miss.length) return '';
    const porque = (x) => ((typeof x.noValue === 'boolean' ? x.noValue : x.effectiveAmountCOP == null) ? 'Sin valor cargado: no se le abre cobro'
      : x.cutPending ? 'Su corte es el ' + dia(x.cutThisMonth) : 'Su corte fue el ' + dia(x.cutThisMonth) + ' y todavía no tiene cuenta de cobro');
    return '<details class="fz-det" data-fzc-sin><summary>Sin cuenta de cobro este mes<i>' + miss.length + '</i></summary><div class="fz-items">'
      + miss.map((x) => '<div><span>' + esc(x.name || 'Sin nombre') + '<small>' + esc([x.reference, porque(x)].filter(Boolean).join(' · ')) + '</small></span></div>').join('')
      + '</div></details>';
  }
  function lista() {
    let h = mesNav();
    if (st.bal === undefined) return h + '<div class="fz-empty"><span>Cargando los cobros…</span></div>';
    if (st.bal === null) {
      return h + (st.falta ? vacio('Los cobros todavía no están disponibles', 'A esta base le falta una actualización para mostrarlos.', true)
        : vacio('No se pudieron cargar los cobros', st.err, true));
    }
    const rows = filas();
    h += balance();
    if (!rows.length) return h + vacio('Ninguna cuenta de cobro se abrió en ' + nombreMes(st.mes).toLowerCase(), '') + sinCuenta();
    h += '<label class="fz-busca">' + svg('i-search') + '<input type="search" data-fzc-q placeholder="Busca por nombre o referencia" autocomplete="off" value="' + esc(st.q) + '"></label>'
      + '<div class="fz-chips">' + FILTROS.map((f) => '<button type="button" data-fzc="filtro" data-v="' + f[0] + '" class="' + (st.filtro === f[0] ? 'on' : '') + '">'
        + esc(f[1]) + '<i>' + rows.filter(f[2]).length + '</i></button>').join('') + '</div>'
      + '<div class="fz-cob-lista" data-fzc-filas>' + tarjetas() + '</div>'
      + sinCuenta()
      + (B() && typeof B().excel === 'function' ? '<button type="button" class="fz-btn ghost" data-fzc="excel"' + (st.busy ? ' disabled' : '') + '>' + svg('i-download') + (st.busy ? 'Armando el Excel…' : 'Descargar Excel del mes') + '</button>' : '')
      + '<p class="fz-quien">Solo consulta. Aprobar o rechazar un comprobante lo hace el jefe, en Cuentas de cobro.</p>';
    return h;
  }
  function renglon(lbl, val, cls) {
    if (val == null || val === '') return '';
    return '<div class="fz-row"><span>' + esc(lbl) + '</span><b' + (cls ? ' class="' + cls + '"' : '') + '>' + esc(val) + '</b></div>';
  }
  function archivo(p) {
    const k = llave(p); const f = st.files[k];
    if (st.opts.muestra) return '<div class="fz-comp-img">En la muestra no hay archivos</div>';
    if (!f || (f.busy && !f.url)) return '<div class="fz-comp-img">Cargando el archivo…</div>';
    if (f.err || !f.url) return '<div class="fz-comp-img">No se pudo cargar el archivo.<button type="button" class="fz-link" data-fzc="ver" data-k="' + esc(k) + '">' + svg('i-doc') + 'Intentar abrirlo</button></div>';
    const a = '<a href="' + esc(f.url) + '" target="_blank" rel="noopener" data-fzc="ver" data-k="' + esc(k) + '"';
    if (esPdf(f)) return '<div class="fz-comp-img">' + a + ' class="fz-link">' + svg('i-doc') + 'Abrir el PDF</a></div>';
    return '<div class="fz-comp-img">' + a + '><img src="' + esc(f.url) + '" alt="Comprobante de ' + esc(p.name || '') + '" data-fzc-img></a></div>';
  }
  function movimiento(p) {
    const esComp = p.kind === 'proof';
    const k = esComp ? llave(p) : '';
    const f = esComp ? st.files[k] : null;
    const st2 = B().pago(p);
    const tono = esComp ? (p.status === 'approved' ? 'ok' : p.status === 'rejected' ? 'error' : 'info') : 'ok';
    return '<div class="fz-comp" data-fzc-mov="' + esc(p.kind) + '">'
      + (esComp ? archivo(p) : '')
      + '<div class="fz-comp-b"><b>' + esc(esComp ? 'Comprobante' : 'Pago registrado') + ' · ' + esc(dia(p.date)) + '</b>'
      + '<span>' + esc([p.viaLabel, num(p.amountCOP) != null ? (esComp ? 'dice que pagó ' : '') + money(num(p.amountCOP)) : ''].filter(Boolean).join(' · ') || 'Sin más datos') + '</span>'
      + '<span><i class="fz-tag t-' + tono + '">' + esc(st2) + '</i>' + (p.rejectReason ? ' ' + esc(p.rejectReason) : '')
      + (p.by ? ' · ' + esc(p.by) : (!esComp ? ' · Automático' : '')) + '</span>'
      + (p.note ? '<span>' + esc(p.note) + '</span>' : '')
      + (esComp && f && f.url && !st.opts.muestra ? '<a class="fz-link" href="' + esc(f.url) + '" target="_blank" rel="noopener" data-fzc="ver" data-k="' + esc(k) + '">' + svg('i-doc') + 'Ver comprobante</a>' : '')
      + '</div></div>';
  }
  function detalle(x) {
    const k = estado(x); const movs = movimientos(x);
    const vac = x.modality === 'vacaciones';
    const desc = num(x.discountCOP) || 0; const mora = num(x.daysLate) || 0;
    const viajes = num(x.tripsBilled) != null ? num(x.tripsBilled) : num(x.tripsDeclared);
    const incluye = [num(x.privateCOP) ? money(num(x.privateCOP)) + ' de ' + pl(num(x.privateCount) || 0, 'traslado privado', 'traslados privados') : '',
      num(x.extrasIncludedCOP) ? money(num(x.extrasIncludedCOP)) + ' de viajes extra de un cobro anterior' : ''].filter(Boolean).join(' y ');
    return '<button type="button" class="fz-back" data-fzc="volver">' + svg('i-back') + 'Cobros</button>'
      + '<h2>' + esc(x.name || 'Sin nombre') + '</h2>'
      + '<p class="fz-sub">' + esc([x.reference, x.sector, nombreMes(String(x.periodStart || '').slice(0, 7))].filter(Boolean).join(' · ')) + '</p>'
      + '<div class="fz-cob-est">' + tag(k) + '<span>' + esc(resumen(x)) + '</span></div>'
      + '<div class="fz-rows">'
      + renglon('Periodo', dia(x.periodStart) + ' – ' + dia(x.periodEnd))
      + renglon('Modalidad', vac ? 'Vacaciones' + (viajes != null && num(x.perTripCOP) != null ? ' · ' + pl(viajes, 'viaje', 'viajes') + ' × ' + money(num(x.perTripCOP)) : '') : '')
      + renglon(desc ? 'Valor' : 'Valor a pagar', money(num(x.amountCOP)))
      + (desc ? renglon('Descuento', '− ' + money(desc) + (x.discountNote ? ' · ' + x.discountNote : '')) + renglon('Valor a pagar', money(num(x.netCOP))) : '')
      + renglon('Vence', dia(x.dueDate))
      + (x.paid ? renglon('Pagó el', dia(x.paidOn)) + renglon('Valor pagado', num(x.paidAmountCOP) != null ? money(num(x.paidAmountCOP)) : '')
        + renglon('Medio', x.paidAutomatic ? 'Saldada sola ($0)' : x.paidViaLabel || (x.paidVia === 'manual' ? 'A mano' : 'Comprobante'))
        + renglon('Aprobó', x.paidAutomatic ? 'Automático' : x.approvedBy || '')
        : renglon('Días de mora', mora ? String(mora) : '', 'mal'))
      + '</div>'
      + (incluye ? '<div class="fz-note">El valor incluye ' + esc(incluye) + '.</div>' : '')
      + (x.blocked && !x.paid ? '<div class="fz-warn">' + svg('i-warn') + '<span>Tiene las <b>reservas pausadas</b> por este cobro.</span></div>' : '')
      + '<h3 class="fz-cap">Comprobantes y pagos</h3>'
      + (movs.length ? movs.map(movimiento).join('') : vacio('Sin comprobantes ni pagos', x.paid ? '' : 'El tripulante todavía no ha subido el comprobante de esta cuenta.'))
      + '<p class="fz-quien">Solo consulta. Aprobar o rechazar un comprobante lo hace el jefe, en Cuentas de cobro.</p>';
  }
  const vistaDe = () => (fila() ? 'det:' + st.sel : 'lista');
  function paint() {
    const n = st.node; if (!n) return;
    st.vista = vistaDe();
    if (!A() || !B()) { n.innerHTML = vacio('Los cobros no están en esta versión', 'Cierra la app y vuelve a abrirla.'); return; }
    const x = fila();
    n.innerHTML = x ? detalle(x) : lista();
  }
  // Entrar o salir del detalle cambia el marco de la app (encabezado y pestañas):
  // lo repinta finanzas.js, que vuelve a montar este nodo.
  function avisar() { if (typeof st.opts.cambio === 'function') st.opts.cambio(); else paint(); }

  // ── Acciones ───────────────────────────────────────────────────────────────
  async function excel() {
    if (st.busy || !isObj(st.bal)) return;
    if (st.opts.muestra) { say('En la muestra no se descarga nada'); return; }
    st.busy = true; paint();
    let r = null;
    try { r = await B().excel(st.bal); } catch (e) { say('No se pudo armar el Excel: ' + ((e && e.message) || 'error')); }
    st.busy = false; paint();
    if (r && r.file) say('Excel listo: ' + r.file);
  }
  function onClick(ev) {
    const el = ev.target.closest ? ev.target.closest('[data-fzc]') : null;
    if (!el || !st.node || !st.node.contains(el) || el.disabled) return;
    const a = el.getAttribute('data-fzc');
    if (a === 'ver') { ver(el, ev); return; }
    if (a === 'mes') {
      const m = sumarMes(st.mes, Number(el.getAttribute('data-d')) || 0);
      if (m < mesMin() || m > mesMax()) return;
      st.mes = m; st.filtro = 'todas'; st.q = ''; st.sel = ''; cargar(false);
    } else if (a === 'refrescar') { st.files = {}; cargar(false); }
    else if (a === 'filtro') { st.filtro = el.getAttribute('data-v') || 'todas'; paint(); }
    else if (a === 'abrir') {
      st.sel = el.getAttribute('data-id') || '';
      const x = fila(); if (!x) { st.sel = ''; return; }
      avisar(); window.scrollTo(0, 0); cargarArchivos(x);
    } else if (a === 'volver') { st.sel = ''; avisar(); window.scrollTo(0, 0); }
    else if (a === 'excel') excel();
  }
  // Escribir en el buscador solo cambia las tarjetas: el campo no pierde el foco.
  function onInput(ev) {
    const t = ev.target; if (!t || !t.matches || !t.matches('[data-fzc-q]')) return;
    st.q = t.value;
    const c = st.node && st.node.querySelector('[data-fzc-filas]');
    if (c) c.innerHTML = tarjetas();
  }
  // Una foto que el navegador no sabe mostrar (HEIC en Android o en el computador):
  // se dice, y el archivo se sigue pudiendo abrir.
  function onError(ev) {
    const t = ev.target; if (!t || !t.matches || !t.matches('img[data-fzc-img]')) return;
    const caja = t.closest('.fz-comp-img'); if (!caja) return;
    caja.textContent = 'Este archivo no se puede mostrar aquí. Ábrelo con «Ver comprobante».';
  }

  function montar(hueco, opts) {
    st.opts = opts || {};
    if (!st.node) {
      st.node = document.createElement('div');
      st.node.id = 'fz-cobros';
      st.node.addEventListener('click', onClick);
      st.node.addEventListener('input', onInput);
      st.node.addEventListener('error', onError, true);
    }
    if (hueco && hueco !== st.node) hueco.replaceWith(st.node);
    if (!st.mes) st.mes = mesHoy();
    if (st.bal === undefined && !st.cargando) cargar(false);
    // Si finanzas.js solo repintó su marco, lo que ya está pintado se deja quieto
    // (el buscador conserva lo escrito y la lista no salta).
    else if (st.vista !== vistaDe() || !st.node.firstChild) paint();
  }
  // Otra persona entra en la misma pestaña del navegador: nada de lo anterior se queda.
  function reiniciar() {
    st.req++;                                                   // lo que venga en camino ya no cuenta
    st.cargando = false; st.mes = ''; st.bal = undefined; st.err = ''; st.falta = false; st.leido = 0;
    st.filtro = 'todas'; st.q = ''; st.sel = ''; st.files = {}; st.busy = false; st.vista = '';
    if (st.node) st.node.innerHTML = '';
  }

  window.FinanzasCobros = { montar, enDetalle, recargar, reiniciar, _state: () => st };
})();
