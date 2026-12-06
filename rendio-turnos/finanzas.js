// finanzas.js — La app del perfil «finanzas» (0187 + 0188, 29-nov-2026).
//
// PARA QUIÉN. La persona de finanzas, que es quien paga. Harold: «el
// papel de ella es solo contadora, temas financieros; es importante que no tenga
// toda la información de la ruta, sino solo lo que le compete» … «normalmente
// entrará desde un celular, para adjuntar el pago».
//
// QUÉ VE. Solo la Caja: lo que hay por pagar, a quién, cuánto y a qué cuenta;
// lo que ya pagó, con su comprobante; y el Resumen (el Tablero del jefe: entró,
// salió, por carro). Desde el 6-dic-2026 (0195), también los Cobros: las cuentas
// de cobro de los tripulantes y sus comprobantes, SOLO para mirar
// (finanzas-cobros.js). No hay rutas, ni mapa, ni chats: esta pantalla no carga
// nada de eso y la base tampoco se lo entrega.
//
// QUÉ HACE. Paga en su banco como siempre y aquí adjunta el comprobante. LA APP
// NO MUEVE PLATA.
//
// Las delegadas de una misma persona se juntan en un solo pago («6 delegadas de
// la semana»): se pagan con una transferencia y un comprobante.
//
// Contrato: window.Finanzas = { init(profile) }. La monta core.js (enterApp)
// cuando el perfil es `finanzas`, dentro de #finanzas-ui. Con #preview-finanzas
// (solo en localhost) trae datos de muestra y no guarda nada.
(function () {
  'use strict';

  const st = { profile: null, tab: 'pend', step: 'list', sel: '', data: undefined, err: '', req: 0, bound: false,
    timer: null, busy: false, msg: '', file: null, fileUrl: '', paidFrom: '', paidOn: '', cash: false, menu: false,
    push: '', instalo: false };
  const A = () => window.ApiCaja || null;
  const root = () => document.getElementById('finanzas-ui');
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const svg = (id) => '<svg class="icon"><use href="#' + id + '"/></svg>';
  const say = (m) => { if (typeof window.toast === 'function') window.toast(m, 3200); };
  const errText = (e) => (e && e.message) || 'No se pudo completar';
  const esMuestra = () => String((st.profile && st.profile.id) || '').indexOf('preview-') === 0;
  const money = (n) => (A() ? A().money(n) : '$ ' + n);
  const SALIO = 'rendio.finanzas.salio_de';

  // ── Notificaciones e instalar (1-dic-2026) ─────────────────────────────────
  // Harold: «debe tener la posibilidad de activar notificaciones, porque es
  // necesario, y poder instalar, según el SO que tenga». Usa lo de ui-push.js
  // (pushStatus, pushRowTap, rendioInstall): el mismo camino del conductor y del
  // jefe. Cada pago nuevo le llega como «Pago por hacer» (0191).
  //   · iPhone: los avisos solo llegan con la app en la pantalla de inicio; antes
  //     de eso se le ofrece instalarla (el paso a paso de Safari).
  //   · Android y computador: «Instalar» abre el instalador del navegador; si el
  //     navegador no lo ofrece, se le dice dónde está en el menú.
  const AVISO_TXT = { on: 'Activas · probar', off: 'Apagadas', blocked: 'Bloqueadas', install: 'Instala la app', na: 'No disponibles' };
  const instalada = () => { try { return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true; } catch (e) { return false; } };
  const sistema = () => {
    const ua = navigator.userAgent || '';
    if (/iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios';
    return /Android/i.test(ua) ? 'android' : 'pc';
  };
  const puedeInstalar = () => !st.instalo && !instalada() && !!window.rendioInstall;
  async function leerAvisos() {
    let s = 'na';
    try { if (typeof pushStatus === 'function') s = await pushStatus(); } catch (e) { s = 'na'; }
    if (s !== st.push) { st.push = s; if (st.step === 'list') paint(); }
  }
  async function tocarAvisos() {
    st.menu = false; paint();
    if (typeof pushRowTap !== 'function') { say('Cierra la app y vuelve a abrirla para activar los avisos.'); return; }
    try { await pushRowTap(); } catch (e) { /* pushRowTap ya dice qué pasó */ }
    leerAvisos();
  }
  function instalar() {
    st.menu = false; paint();
    const so = sistema();
    let hay = false;
    try { hay = !!deferredInstallPrompt; } catch (e) { hay = false; }   // ui-push.js
    if (window.rendioInstall && (hay || so === 'ios')) { window.rendioInstall.prompt(); return; }
    const t = so === 'android'
      ? 'En Chrome: toca el menú ⋮ (arriba a la derecha) y elige «Instalar aplicación» o «Agregar a la pantalla principal».'
      : so === 'ios'
        ? 'En Safari: toca Compartir y luego «Agregar a inicio».'
        : 'En Chrome o Edge: toca el ícono de instalar al final de la barra de direcciones, o el menú ⋮ › «Instalar Rendio».';
    if (typeof window.toast === 'function') window.toast(t, 7000);
  }
  // Una sola franja arriba de «Por pagar», la que más falta haga.
  function avisoApp() {
    const s = st.push; const so = sistema();
    let ic = 'i-bell'; let txt = ''; let btn = ''; let act = '';
    if (s === 'install') {
      ic = 'i-phone'; txt = '<b>Instala Rendio en tu iPhone</b> para que te avise cada pago nuevo.'; btn = 'Cómo'; act = 'instalar';
    } else if (s === 'off') {
      txt = '<b>Activa las notificaciones</b> para que te avise cada pago nuevo.'; btn = 'Activar'; act = 'avisos';
    } else if (s === 'blocked') {
      txt = 'Las notificaciones de Rendio están <b>bloqueadas</b>. '
        + (so === 'pc' ? 'Permítelas en el candado de la barra de direcciones' : 'Actívalas en Ajustes › Notificaciones › Rendio')
        + ' y vuelve a abrir la app.';
    } else if (puedeInstalar()) {
      ic = 'i-download'; txt = '<b>Instala Rendio</b> en tu ' + (so === 'pc' ? 'computador' : 'celular') + ' para abrirla como una app.'; btn = 'Instalar'; act = 'instalar';
    }
    if (!txt) return '';
    return '<div class="fz-aviso' + (s === 'blocked' ? ' bloq' : '') + '">' + svg(ic) + '<span>' + txt + '</span>'
      + (btn ? '<button class="fz-mini" data-fz="' + act + '">' + esc(btn) + '</button>' : '') + '</div>';
  }

  // ── Resumen (el Tablero del jefe, 1-dic-2026) ──────────────────────────────
  // Es la MISMA pantalla (admin-caja-tablero.js): el nodo #caja-tablero-ui se
  // trae aquí, porque este perfil nunca abre la consola del jefe. Lee sus datos
  // con finanzas_dashboard_rows (0191), sin nombres de tripulantes ni conductores.
  let tbNode = null;
  function montarTablero() {
    const r = root(); const slot = r && r.querySelector('[data-fz-slot="tb"]'); if (!slot) return;
    if (!tbNode) tbNode = document.getElementById('caja-tablero-ui');
    if (!tbNode || typeof window.renderCajaTablero !== 'function') {
      slot.outerHTML = vacio('El resumen no está en esta versión', 'Cierra la app y vuelve a abrirla.');
      return;
    }
    slot.replaceWith(tbNode);
  }

  // ── Cobros (0195, 6-dic-2026) ──────────────────────────────────────────────
  // Harold: «me preguntó si ella podía ver las cuentas de cobro y comprobantes…
  // para que tenga un balance y revise todo esto». Las cuentas de cobro de los
  // tripulantes y sus comprobantes, SOLO para mirar (finanzas-cobros.js). Como el
  // Resumen, es un nodo propio que se trae a esta pantalla; cuando abre el detalle
  // de una cuenta, aquí se esconden el encabezado y las pestañas.
  const C = () => window.FinanzasCobros || null;
  const enCobros = () => st.tab === 'cob' && st.step === 'list';
  function montarCobros() {
    const r = root(); const slot = r && r.querySelector('[data-fz-slot="cob"]'); if (!slot) return;
    if (!C()) { slot.outerHTML = vacio('Los cobros no están en esta versión', 'Cierra la app y vuelve a abrirla.'); return; }
    C().montar(slot, { muestra: esMuestra(), cambio: paint });
  }

  // ── Datos de muestra (solo #preview-finanzas en localhost) ─────────────────
  function muestra() {
    const hoy = A().todayISO();
    const p = (name, method, account, extra) => Object.assign({ name, phone: '', method, bank: '', account, holder: name, doc: '', photoPath: '' }, extra || {});
    const felix = p('Félix R.', 'nequi', '300 000 0000');
    const r = (id, o) => Object.assign({ id, kind: 'delegation', kindNote: '', payeeId: 'y-' + o.payTo.name, amount: 0, vehicle: null,
      note: '', serviceDate: '', dueOn: '', source: 'manual', sourceRef: '', sourceLabel: '', attachmentPath: '', status: 'pending',
      requestedBy: 'Julián', requestedAt: new Date().toISOString(), paidBy: '', paidAt: '', paidOn: '', paidFrom: '', proofPath: '',
      batch: '', cancelledBy: '', cancelledAt: '', cancelReason: '' }, o);
    return { role: 'finanzas', cancelled: [], paid: [], pending: [
      r('m1', { kind: 'repair', payTo: p('Taller El Punto', 'savings', '000 000 0000', { bank: 'Bancolombia', doc: '900 000 000' }), amount: 250000,
        vehicle: { plate: 'ABC123', code: 'C1' }, note: 'Cambio de pastas delanteras', dueOn: hoy }),
      r('m2', { payTo: felix, amount: 40000, source: 'delegation', serviceDate: hoy, sourceLabel: 'Vuelta de las 4:40 a. m.' }),
      r('m3', { payTo: felix, amount: 45000, source: 'delegation', serviceDate: hoy, sourceLabel: 'Vuelta de las 9:30 p. m.' }),
      r('m4', { payTo: felix, amount: 40000, source: 'delegation', serviceDate: hoy, sourceLabel: 'Vuelta de las 5:10 a. m.' }),
      r('m5', { kind: 'other', kindNote: 'Parqueadero del aeropuerto', payTo: p('Camilo T.', 'cash', ''), amount: 18000 }),
      r('m6', { kind: 'advance', payTo: p('Laura M.', 'daviplata', '311 000 0000'), amount: 200000, note: 'Se descuenta de la quincena' }),
    ] };
  }

  // ── Agrupar: las delegadas de la misma persona son un solo pago ────────────
  function grupos(list) {
    const out = []; const porPersona = {};
    (list || []).forEach((r) => {
      if (r.kind === 'delegation') {
        const k = 'd:' + r.payeeId;
        if (!porPersona[k]) { porPersona[k] = { key: k, deleg: true, payTo: r.payTo, items: [], total: 0 }; out.push(porPersona[k]); }
        porPersona[k].items.push(r); porPersona[k].total += r.amount; porPersona[k].payTo = r.payTo;
      } else out.push({ key: 'r:' + r.id, deleg: false, payTo: r.payTo, items: [r], total: r.amount });
    });
    out.forEach((g) => g.items.sort((a, b) => String(a.serviceDate || a.requestedAt).localeCompare(String(b.serviceDate || b.requestedAt))));
    return out;
  }
  const grupo = () => grupos(st.data && st.data.pending).find((g) => g.key === st.sel) || null;
  const titulo = (g) => (g.deleg ? g.payTo.name : A().kindLabel(g.items[0]));
  function detalle(g) {
    if (g.deleg) return g.items.length === 1 ? '1 delegada' : g.items.length + ' delegadas';
    const r = g.items[0];
    return [g.payTo.name, r.vehicle ? 'carro ' + (r.vehicle.plate || r.vehicle.code) : ''].filter(Boolean).join(' · ');
  }
  const esHoy = (g) => g.items.some((r) => r.dueOn && r.dueOn <= A().todayISO());

  // ── Cargar ─────────────────────────────────────────────────────────────────
  function load(silent) {
    const P = A(); const req = ++st.req;
    if (!P) { st.data = null; st.err = 'Falta api-caja.js en esta versión de la app.'; paint(); return Promise.resolve(); }
    if (esMuestra()) { if (!st.data) st.data = muestra(); paint(); return Promise.resolve(); }
    return Promise.resolve().then(() => P.overview()).then((v) => {
      if (req !== st.req) return;
      st.data = v == null ? null : v; st.err = '';
      if (st.step !== 'list' && !grupo()) { st.step = 'list'; soltarArchivo(); }
      // En «Cobros» la relectura callada de cada minuto no repinta: quien está
      // escribiendo en el buscador no pierde el foco (el contador de «Por pagar»
      // se pone al día al cambiar de pestaña).
      if (st.step === 'list' && !(silent && enCobros())) paint();
    }, (e) => {
      if (req !== st.req) return;
      if (silent && st.data) return;
      st.data = null; st.err = errText(e); paint();
    });
  }
  function startTimer() {
    stopTimer();
    st.timer = setInterval(() => { if (!document.hidden && st.step === 'list' && !st.busy) load(true); }, 60000);
  }
  function stopTimer() { if (st.timer) { clearInterval(st.timer); st.timer = null; } }

  // ── Pantallas ──────────────────────────────────────────────────────────────
  function vacio(tit, sub, retry) {
    return '<div class="fz-empty"><b>' + esc(tit) + '</b>' + (sub ? '<span>' + esc(sub) + '</span>' : '')
      + (retry ? '<button class="fz-btn ghost" data-fz="refresh">' + svg('i-refresh') + 'Reintentar</button>' : '') + '</div>';
  }
  function cabeza() {
    const nombre = String((st.profile && st.profile.full_name) || '').trim().split(/\s+/)[0] || '';
    return '<header class="fz-top"><div><small>' + (nombre ? 'Hola, ' + esc(nombre) : 'Hola') + '</small><b>' + (st.tab === 'cob' ? 'Cobros' : 'Caja') + '</b></div>'
      + '<div class="fz-top-r"><span class="fz-rol">Finanzas</span>'
      + '<button class="fz-ic" data-fz="menu" aria-label="Mi cuenta">' + svg('i-user') + '</button></div></header>'
      + (st.menu ? '<div class="fz-menu">'
        + '<button data-fz="avisos">' + svg('i-bell') + 'Notificaciones<small>' + esc(AVISO_TXT[st.push] || '…') + '</small></button>'
        + (puedeInstalar() ? '<button data-fz="instalar">' + svg('i-download') + 'Instalar la app</button>' : '')
        + (typeof window.openCambiarMiClave === 'function' ? '<button data-fz="clave">' + svg('i-lock') + 'Cambiar mi clave</button>' : '')
        + '<button data-fz="salir">' + svg('i-exit') + 'Salir</button></div>' : '');
  }
  function tabs() {
    const n = st.data ? grupos(st.data.pending).length : 0;
    return '<nav class="fz-tabs"><button data-fz="tab" data-tab="pend" class="' + (st.tab === 'pend' ? 'on' : '') + '">' + svg('i-list')
      + 'Por pagar' + (n ? '<i>' + n + '</i>' : '') + '</button>'
      + '<button data-fz="tab" data-tab="paid" class="' + (st.tab === 'paid' ? 'on' : '') + '">' + svg('i-check') + 'Pagados</button>'
      + '<button data-fz="tab" data-tab="cob" class="' + (st.tab === 'cob' ? 'on' : '') + '">' + svg('i-inbox') + 'Cobros</button>'
      + '<button data-fz="tab" data-tab="res" class="' + (st.tab === 'res' ? 'on' : '') + '">' + svg('i-chart') + 'Resumen</button></nav>';
  }
  function tarjeta(g) {
    return '<button class="fz-card' + (esHoy(g) ? ' hoy' : '') + '" data-fz="open" data-key="' + esc(g.key) + '">'
      + '<span><b>' + esc(titulo(g)) + '</b><small>' + esc(detalle(g)) + (esHoy(g) ? ' · para hoy' : '') + '</small></span>'
      + '<strong>' + money(g.total) + '</strong></button>';
  }
  function listaPend() {
    const gs = grupos(st.data.pending);
    if (!gs.length) return vacio('No hay pagos pendientes', 'Cuando Julián pida un pago, aparece aquí.');
    const total = gs.reduce((s, g) => s + g.total, 0);
    const hoy = gs.filter(esHoy).length;
    gs.sort((a, b) => (esHoy(b) ? 1 : 0) - (esHoy(a) ? 1 : 0));
    return '<div class="fz-total"><span>Por pagar</span><b>' + money(total) + '</b><em>' + (gs.length === 1 ? '1 pago' : gs.length + ' pagos')
      + (hoy ? ' · ' + hoy + ' para hoy' : '') + '</em></div>' + gs.map(tarjeta).join('');
  }
  function listaPagados() {
    const list = st.data.paid || [];
    if (!list.length) return vacio('Todavía no hay pagos hechos', 'Lo que marque como pagado queda aquí con su comprobante.');
    // Un pago (una transferencia) puede cubrir varios pedidos: se juntan por lote.
    const lotes = []; const idx = {};
    list.forEach((r) => {
      const k = r.batch || r.id;
      if (!idx[k]) { idx[k] = { key: k, items: [], total: 0, r }; lotes.push(idx[k]); }
      idx[k].items.push(r); idx[k].total += r.amount;
    });
    let html = ''; let dia = '';
    lotes.forEach((l) => {
      const d = l.r.paidOn || A().dayOf(l.r.paidAt);
      if (d !== dia) { dia = d; html += '<h3 class="fz-cap">' + esc(d === A().todayISO() ? 'Hoy' : A().fmtDayLong(d)) + '</h3>'; }
      const n = l.items.length;
      const que = l.r.kind === 'delegation' ? (n === 1 ? '1 delegada' : n + ' delegadas') : A().kindLabel(l.r);
      html += '<div class="fz-card ok"><span><b>' + esc(l.r.payTo.name) + '</b><small>' + esc(que) + ' · ' + esc(A().timeOf(l.r.paidAt))
        + (l.r.paidFrom ? ' · ' + esc(l.r.paidFrom) : '') + '</small>'
        + (l.r.proofPath ? '<button class="fz-link" data-fz="ver" data-path="' + esc(l.r.proofPath) + '">' + svg('i-doc') + 'Ver comprobante</button>'
          : '<small class="fz-sin">Sin comprobante (efectivo)</small>')
        + '</span><strong>' + money(l.total) + '</strong></div>';
    });
    return html;
  }
  function fila(lbl, val, copiar) {
    if (!val) return '';
    return '<div class="fz-row"><span>' + esc(lbl) + '</span><b>' + esc(val) + '</b>'
      + (copiar ? '<button class="fz-copy" data-fz="copy" data-val="' + esc(val) + '">' + svg('i-doc') + 'Copiar</button>' : '') + '</div>';
  }
  function pantallaDetalle(g) {
    const r0 = g.items[0]; const pt = g.payTo;
    const cuenta = fila('Medio', A().methodLabel(pt.method)) + fila('Banco', pt.bank) + fila('Número', pt.account, true)
      + fila('Titular', pt.holder && pt.holder !== pt.name ? pt.holder : '') + fila('Cédula o NIT', pt.doc, true)
      + fila('Celular', pt.method === 'nequi' || pt.method === 'daviplata' ? '' : pt.phone);
    const sinCuenta = !pt.method || (pt.method !== 'cash' && !pt.account);
    const items = g.items.map((r) => '<div><span>' + esc(g.deleg ? A().fmtDayLong(r.serviceDate) || 'Delegada' : A().kindLabel(r))
      + (g.deleg && r.sourceLabel ? '<small>' + esc(r.sourceLabel) + '</small>' : '') + '</span><b>' + money(r.amount) + '</b></div>').join('');
    return '<button class="fz-back" data-fz="back">' + svg('i-back') + 'Por pagar</button>'
      + '<h2>Pagar a ' + esc(pt.name) + '</h2><p class="fz-sub">' + esc(g.deleg ? detalle(g) : A().kindLabel(r0)) + '</p>'
      + '<div class="fz-items">' + items + '</div>'
      + (!g.deleg && (r0.note || r0.vehicle) ? '<div class="fz-note">' + esc([r0.vehicle ? 'Carro ' + (r0.vehicle.plate || r0.vehicle.code) : '', r0.note].filter(Boolean).join(' · ')) + '</div>' : '')
      + '<h3 class="fz-cap">A dónde se le paga</h3>'
      + (sinCuenta ? '<div class="fz-warn">' + svg('i-warn') + '<span><b>Faltan los datos de la cuenta.</b> Pídaselos a ' + esc(r0.requestedBy || 'quien pidió el pago') + ' antes de pagar.</span></div>' : '')
      + (cuenta ? '<div class="fz-rows">' + cuenta + '</div>' : '')
      + (pt.photoPath ? '<button class="fz-link" data-fz="ver" data-path="' + esc(pt.photoPath) + '">' + svg('i-doc') + 'Ver la foto de la cuenta</button>' : '')
      + (!g.deleg && r0.attachmentPath ? '<button class="fz-link" data-fz="ver" data-path="' + esc(r0.attachmentPath) + '">' + svg('i-doc') + 'Ver la cotización o factura</button>' : '')
      + '<p class="fz-quien">Lo pidió ' + esc(r0.requestedBy || 'el jefe') + (r0.requestedAt ? ' · ' + esc(A().fmtDayLong(A().dayOf(r0.requestedAt))) : '') + '</p>'
      + '<div class="fz-gran"><span>Total a pagar</span><b>' + money(g.total) + '</b></div>'
      + '<button class="fz-btn" data-fz="pagar">' + (pt.method === 'cash' ? 'Ya pagué' : 'Ya pagué · adjuntar comprobante') + '</button>';
  }
  function pantallaComprobante(g) {
    const efectivo = g.payTo.method === 'cash';
    const tiene = !!st.file;
    const esImagen = tiene && /^image\//.test(st.file.type || '') && !/heic|heif/i.test(st.file.type || '');
    const caja = tiene
      ? (esImagen && st.fileUrl ? '<img src="' + esc(st.fileUrl) + '" alt="Comprobante">' : '<span>' + svg('i-doc') + esc(st.file.name || 'Archivo adjunto') + '</span>') + '<i>' + svg('i-check') + '</i>'
      : '<span>' + (st.cash ? 'Pago en efectivo: sin comprobante' : 'Todavía no hay comprobante') + '</span>';
    const listo = tiene || (efectivo && st.cash);
    return '<button class="fz-back" data-fz="back">' + svg('i-back') + esc(g.payTo.name) + '</button>'
      + '<h2>Comprobante</h2>'
      + '<div class="fz-foto' + (tiene ? ' has' : '') + '">' + caja + '</div>'
      + '<div class="fz-duo"><button class="fz-btn ghost" data-fz="cam">' + svg('i-cam') + 'Tomar foto</button>'
      + '<button class="fz-btn ghost" data-fz="gal">' + svg('i-doc') + 'Galería</button></div>'
      + '<input type="file" hidden accept="image/*,application/pdf" capture="environment" data-fz-file="cam">'
      + '<input type="file" hidden accept="image/*,application/pdf" data-fz-file="gal">'
      + (efectivo ? '<label class="fz-chk"><input type="checkbox" data-fz-f="cash"' + (st.cash ? ' checked' : '') + '> Fue en efectivo y no hay comprobante</label>' : '')
      + '<div class="fz-rows"><div class="fz-row"><span>Valor pagado</span><b>' + money(g.total) + '</b></div>'
      + '<label class="fz-row"><span>Salió de</span><input type="text" maxlength="60" placeholder="Ahorros, Nequi…" data-fz-f="from" value="' + esc(st.paidFrom) + '"></label>'
      + '<label class="fz-row"><span>Fecha del pago</span><input type="date" data-fz-f="on" max="' + esc(A().todayISO()) + '" value="' + esc(st.paidOn || A().todayISO()) + '"></label></div>'
      + (st.msg ? '<div class="fz-warn">' + svg('i-warn') + '<span>' + esc(st.msg) + '</span></div>' : '')
      + '<button class="fz-btn" data-fz="marcar"' + (listo && !st.busy ? '' : ' disabled') + '>' + (st.busy ? 'Guardando…' : 'Marcar pagado') + '</button>';
  }
  function cuerpo() {
    if (st.tab === 'res' && st.step === 'list') return '<div data-fz-slot="tb"></div>';
    if (enCobros()) return '<div data-fz-slot="cob"></div>';
    if (st.data === undefined) return '<div class="fz-empty"><span>Cargando…</span></div>';
    if (st.data === null) return vacio('No se pudo cargar', st.err || 'Puede que la Caja todavía no esté lista en esta base, o que la sesión se haya cerrado.', true);
    const g = st.step === 'list' ? null : grupo();
    if (st.step === 'detail' && g) return pantallaDetalle(g);
    if (st.step === 'proof' && g) return pantallaComprobante(g);
    return st.tab === 'paid' ? listaPagados() : avisoApp() + listaPend();
  }
  function paint() {
    const r = root(); if (!r) return;
    // El detalle de una cuenta de cobro (0195) también es pantalla completa.
    const enLista = (st.step === 'list' || !grupo()) && !(enCobros() && C() && C().enDetalle());
    r.innerHTML = '<div class="fz-app">' + (enLista ? cabeza() : '')
      + (esMuestra() ? '<div class="fz-demo">Vista de muestra: estos datos no son reales y nada se guarda.</div>' : '')
      + '<main class="fz-body' + (enLista ? '' : ' in') + '">' + cuerpo() + '</main>' + (enLista ? tabs() : '') + '</div>';
    if (enLista && st.tab === 'res') montarTablero();
    if (enCobros()) montarCobros();
  }

  // ── Acciones ───────────────────────────────────────────────────────────────
  function soltarArchivo() {
    if (st.fileUrl) { try { URL.revokeObjectURL(st.fileUrl); } catch (e) { /* nada */ } }
    st.file = null; st.fileUrl = ''; st.msg = ''; st.cash = false; st.busy = false;
  }
  async function copiar(val) {
    try { await navigator.clipboard.writeText(val); say('Copiado'); }
    catch (e) {
      const t = document.createElement('textarea'); t.value = val; t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select();
      try { document.execCommand('copy'); say('Copiado'); } catch (_) { say('No se pudo copiar: ' + val); }
      t.remove();
    }
  }
  // La ventana se abre ANTES de pedir el enlace: si no, el navegador la bloquea.
  async function ver(path) {
    if (esMuestra()) { say('En la muestra no hay archivos'); return; }
    const w = window.open('', '_blank');
    try { const url = await A().signedUrl(path, 600); if (w) w.location = url; else location.href = url; }
    catch (e) { if (w) w.close(); say('No se pudo abrir: ' + errText(e)); }
  }
  async function marcar() {
    const g = grupo(); if (!g || st.busy) return;
    const efectivo = g.payTo.method === 'cash' && st.cash;
    if (!st.file && !efectivo) { st.msg = 'Adjunte el comprobante antes de marcar el pago.'; paint(); return; }
    st.busy = true; st.msg = ''; paint();
    try {
      const ids = g.items.map((r) => r.id);
      if (esMuestra()) {
        const ahora = new Date().toISOString();
        st.data.pending = st.data.pending.filter((r) => ids.indexOf(r.id) < 0);
        g.items.forEach((r) => st.data.paid.unshift(Object.assign({}, r, { status: 'paid', paidAt: ahora, paidOn: st.paidOn || A().todayISO(),
          paidFrom: st.paidFrom, paidBy: 'Sofía', proofPath: st.file ? 'muestra' : '', batch: 'lote-' + g.key })));
      } else {
        let path = null;
        if (st.file) path = await A().upload(st.file, 'pagos');
        await A().markPaid({ ids, proofPath: path, paidFrom: st.paidFrom.trim(), paidOn: st.paidOn || A().todayISO(), cash: !st.file && efectivo });
        try { if (st.paidFrom.trim()) localStorage.setItem(SALIO, st.paidFrom.trim()); } catch (e) { /* nada */ }
      }
      soltarArchivo(); st.step = 'list'; st.sel = ''; st.tab = 'paid';
      say('Pago registrado: ' + money(g.total) + ' a ' + g.payTo.name);
      paint(); load(true);
    } catch (e) {
      st.busy = false; st.msg = errText(e); paint();
    }
  }
  async function salir() {
    stopTimer();
    try { if (window.Api && window.Api.signOut) await window.Api.signOut(); } catch (e) { /* nada */ }
    location.hash = ''; location.reload();
  }
  function onClick(ev) {
    const b = ev.target.closest('[data-fz]'); if (!b || !root().contains(b)) return;
    const a = b.getAttribute('data-fz');
    if (a !== 'menu' && st.menu) st.menu = false;
    if (a === 'menu') { st.menu = !st.menu; paint(); }
    else if (a === 'salir') salir();
    else if (a === 'clave') { st.menu = false; paint(); try { window.openCambiarMiClave({}); } catch (e) { say('No se pudo abrir'); } }
    else if (a === 'refresh') { st.data = undefined; paint(); load(); }
    else if (a === 'tab') {
      const t = b.getAttribute('data-tab');
      st.tab = t === 'paid' || t === 'res' || t === 'cob' ? t : 'pend'; paint(); window.scrollTo(0, 0);
      if (st.tab === 'res' && typeof window.renderCajaTablero === 'function') window.renderCajaTablero();
      if (st.tab === 'cob' && C()) C().recargar(true);          // lo que ya tenía, si lleva un rato, se vuelve a leer
    }
    else if (a === 'avisos') tocarAvisos();
    else if (a === 'instalar') instalar();
    else if (a === 'open') { st.sel = b.getAttribute('data-key'); st.step = 'detail'; paint(); window.scrollTo(0, 0); }
    else if (a === 'back') {
      if (st.step === 'proof') { st.step = 'detail'; soltarArchivo(); } else { st.step = 'list'; st.sel = ''; }
      paint(); window.scrollTo(0, 0);
    } else if (a === 'pagar') {
      st.step = 'proof'; soltarArchivo();
      st.paidOn = A().todayISO();
      try { st.paidFrom = localStorage.getItem(SALIO) || ''; } catch (e) { st.paidFrom = ''; }
      paint(); window.scrollTo(0, 0);
    } else if (a === 'cam' || a === 'gal') { const i = root().querySelector('[data-fz-file="' + a + '"]'); if (i) i.click(); }
    else if (a === 'copy') copiar(b.getAttribute('data-val') || '');
    else if (a === 'ver') ver(b.getAttribute('data-path') || '');
    else if (a === 'marcar') marcar();
  }
  function onChange(ev) {
    const t = ev.target;
    if (t.matches('[data-fz-file]')) {
      const f = t.files && t.files[0]; if (!f) return;
      try { A().fileInfo(f); } catch (e) { st.msg = errText(e); t.value = ''; paint(); return; }
      soltarArchivo(); st.file = f;
      try { st.fileUrl = URL.createObjectURL(f); } catch (e) { st.fileUrl = ''; }
      paint();
    } else if (t.matches('[data-fz-f="cash"]')) { st.cash = !!t.checked; paint(); }
    else if (t.matches('[data-fz-f="on"]')) { st.paidOn = t.value; }
  }
  function onInput(ev) { if (ev.target.matches('[data-fz-f="from"]')) st.paidFrom = ev.target.value; }

  function init(profile) {
    st.profile = profile || {};
    const r = root(); if (!r) return;
    if (!st.bound) {
      st.bound = true;
      r.addEventListener('click', onClick); r.addEventListener('change', onChange); r.addEventListener('input', onInput);
      document.addEventListener('visibilitychange', () => {
        if (document.hidden || !st.profile) return;
        leerAvisos();                                  // pudo activarlas en los ajustes del teléfono
        if (st.step === 'list' && st.tab !== 'res') load(true);
        if (enCobros() && C() && !C().enDetalle()) C().recargar(true);
      });
      window.addEventListener('appinstalled', () => { st.instalo = true; if (st.step === 'list') paint(); });
    }
    st.step = 'list'; st.sel = ''; st.tab = 'pend'; st.data = undefined; st.menu = false; soltarArchivo();
    if (C()) C().reiniciar();
    paint(); load(); startTimer(); leerAvisos();
  }

  // Para el Tablero: «ver» lo pendiente lleva a la pestaña «Por pagar». Devuelve
  // false si esta app no está abierta (el jefe en su consola).
  function ir(tab) {
    if (!st.profile || !root() || !root().offsetParent) return false;
    st.tab = tab === 'paid' || tab === 'res' || tab === 'cob' ? tab : 'pend'; st.step = 'list'; st.sel = ''; paint(); window.scrollTo(0, 0);
    return true;
  }

  window.Finanzas = { init, ir };
})();
