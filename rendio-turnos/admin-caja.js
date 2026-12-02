// admin-caja.js — Admin › Caja › «Por pagar» y «Pedir pago» (0188, 29-nov-2026).
// Habla con la base por window.ApiCaja (api-caja.js).
//
// QUÉ ES. Lo que antes se pedía por el grupo de WhatsApp («delegada X, pagar a
// Félix», con la cuenta y el valor) ahora se pide aquí y le aparece a la persona
// de finanzas en su lista. Ella paga desde el banco y deja el comprobante.
//
//   · «Por pagar»: lo pendiente (con a dónde se paga, o el aviso de que faltan
//     los datos), lo pagado con su comprobante y lo anulado. Arriba, el CONTROL
//     DE DELEGADAS: por día y por persona compara las vueltas delegadas contra
//     los pagos pedidos y dice dónde falta un valor o dónde sobra un pedido.
//     Harold: «pilas con que se pierda algo, no lo podemos permitir».
//   · «Pedir pago»: qué es (con «Otro» hay que escribir qué es: «no podemos
//     dejarlo así»), a quién, cuánto, el carro, y a dónde se le paga (medio,
//     banco, número, titular, cédula o NIT, foto). La cuenta se llena la primera
//     vez; después sale sola al escribir el nombre.
//
// Todo el módulo vive detrás del interruptor CAJA de config.js: apagado, no se
// registra, la consola no muestra el espacio y nada de esto existe para el jefe.
(function () {
  'use strict';

  const A = () => window.ApiCaja || null;
  if (!A() || !A().on()) return;

  const HOY = () => A().todayISO();
  const formVacio = () => ({ kind: '', kindNote: '', name: '', payeeId: '', phone: '', amount: '', vehicleId: '', dueOn: '', serviceDate: '',
    note: '', method: '', bank: '', account: '', holder: '', doc: '', cambiarCuenta: false, fotoCuenta: null, adjunto: null });
  const st = { tab: 'pend', data: undefined, err: '', req: 0, bound: {}, timer: null, check: undefined, anular: '', motivo: '', busy: '',
    aviso: '', fd: undefined, f: formVacio(), enviando: false, ferr: '', listo: null, cuentas: undefined };
  const rootOf = (v) => document.getElementById(v === 'caja-pedir' ? 'caja-pedir-ui' : 'caja-ui');
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const svg = (id) => '<svg class="icon"><use href="#' + id + '"/></svg>';
  const say = (m) => { if (typeof window.toast === 'function') window.toast(m, 3200); };
  const errText = (e) => (e && e.message) || 'No se pudo completar';
  const money = (n) => A().money(n);
  const ir = (tab) => { if (typeof setTab === 'function') setTab(tab); };
  const esJefe = () => { try { return state.profile.role === 'admin'; } catch (e) { return false; } };

  // ── Datos ──────────────────────────────────────────────────────────────────
  function load(silent) {
    const req = ++st.req;
    if (!esJefe()) { st.data = null; st.err = 'Solo el jefe ve la Caja.'; paintLista(); return Promise.resolve(); }
    const d = new Date(HOY() + 'T12:00:00Z');
    let desde = new Date(d.getTime() - 14 * 86400000).toISOString().slice(0, 10);
    const hasta = new Date(d.getTime() + 2 * 86400000).toISOString().slice(0, 10);
    // El control de delegadas no mira antes de CAJA_CONTROL_DESDE (config.js): lo
    // delegado antes se pagó por el grupo de WhatsApp y no tiene pedido aquí, así
    // que saldría como «falta el valor» y alguien podría pedirlo y pagarlo dos veces.
    const inicio = String((window.RENDIO_CONFIG && window.RENDIO_CONFIG.CAJA_CONTROL_DESDE) || '');
    if (/^\d{4}-\d{2}-\d{2}$/.test(inicio) && inicio > desde) desde = inicio;
    const control = desde <= hasta ? A().delegationsCheck(desde, hasta).catch(() => null) : Promise.resolve([]);
    return Promise.all([A().overview(), control,
      A().financeAccounts().catch(() => null)]).then(([v, c, ctas]) => {
      if (req !== st.req) return;
      st.data = v == null ? null : v; st.check = c; st.cuentas = ctas; st.err = '';
      paintLista();
    }, (e) => {
      if (req !== st.req) return;
      if (silent && st.data) return;
      st.data = null; st.err = errText(e); paintLista();
    });
  }
  function loadForm() {
    return A().form().then((v) => { st.fd = v == null ? null : v; paintPedir(); }, () => { st.fd = null; paintPedir(); });
  }
  function startTimer() { stopTimer(); st.timer = setInterval(() => { if (!document.hidden && !st.anular && !st.busy) load(true); }, 60000); }
  function stopTimer() { if (st.timer) { clearInterval(st.timer); st.timer = null; } }

  // ── «Por pagar» ────────────────────────────────────────────────────────────
  function vacio(tit, sub, retry) {
    return '<div class="cj-empty"><b>' + esc(tit) + '</b>' + (sub ? '<span>' + esc(sub) + '</span>' : '')
      + (retry ? '<button class="set-btn ghost" data-cj="refresh">' + svg('i-refresh') + 'Reintentar</button>' : '') + '</div>';
  }
  function cuentaTxt(pt) {
    if (pt.method === 'cash') return 'Efectivo';
    if (!pt.method || !pt.account) return '';
    return [A().methodLabel(pt.method), pt.bank, pt.account].filter(Boolean).join(' · ');
  }
  function detalleTxt(r) {
    return [r.kind === 'delegation' && r.serviceDate ? A().fmtDayLong(r.serviceDate) : '', r.sourceLabel,
      r.vehicle ? 'carro ' + (r.vehicle.plate || r.vehicle.code) : '', r.note].filter(Boolean).join(' · ');
  }
  function fila(r) {
    const cuenta = cuentaTxt(r.payTo);
    let estado; let acts = '';
    if (r.status === 'pending') {
      estado = cuenta ? '<span class="cj-tag">' + esc(cuenta) + '</span>' : '<span class="cj-tag warn">Faltan los datos de pago</span>';
      acts = st.anular === r.id
        ? '<div class="cj-anular"><input class="set-input" type="text" maxlength="200" placeholder="¿Por qué se anula? (opcional)" data-cj-f="motivo" value="' + esc(st.motivo) + '">'
          + '<button class="set-btn danger" data-cj="anular-ok" data-id="' + esc(r.id) + '"' + (st.busy ? ' disabled' : '') + '>' + (st.busy === r.id ? 'Anulando…' : 'Anular') + '</button>'
          + '<button class="set-btn ghost" data-cj="anular-no">No</button></div>'
        : '<button class="set-btn ghost" data-cj="anular" data-id="' + esc(r.id) + '">Anular</button>';
    } else if (r.status === 'paid') {
      estado = '<span class="cj-tag ok">Pagado ' + esc(A().fmtDay(r.paidOn)) + (r.paidBy ? ' · ' + esc(r.paidBy) : '') + '</span>'
        + (r.paidFrom ? '<span class="cj-tag">' + esc(r.paidFrom) + '</span>' : '');
      acts = r.proofPath ? '<button class="set-btn ghost" data-cj="ver" data-path="' + esc(r.proofPath) + '">' + svg('i-doc') + 'Comprobante</button>'
        : '<span class="cj-mini">Efectivo, sin comprobante</span>';
    } else {
      estado = '<span class="cj-tag muted">Anulado' + (r.cancelledBy ? ' · ' + esc(r.cancelledBy) : '') + '</span>'
        + (r.cancelReason ? '<span class="cj-mini">' + esc(r.cancelReason) + '</span>' : '');
    }
    const det = detalleTxt(r);
    return '<div class="cj-row"><div class="cj-who"><b>' + esc(A().kindLabel(r)) + ' · ' + esc(r.payTo.name) + '</b>'
      + (det ? '<span>' + esc(det) + '</span>' : '')
      + '<span class="cj-mini">Lo pidió ' + esc(r.requestedBy || 'el jefe') + ' · ' + esc(A().fmtDay(A().dayOf(r.requestedAt))) + '</span></div>'
      + '<div class="cj-st">' + estado + (r.attachmentPath ? '<button class="cj-link" data-cj="ver" data-path="' + esc(r.attachmentPath) + '">Ver adjunto</button>' : '') + '</div>'
      + '<div class="cj-amt">' + money(r.amount) + '</div><div class="cj-acts">' + acts + '</div></div>';
  }
  function controlHTML() {
    const c = st.check;
    if (!c || !c.length) return '';
    const filas = c.map((x, i) => {
      const falta = x.delegated - x.requested;
      const quien = esc(x.name || 'Sin nombre') + ' · ' + esc(A().fmtDayLong(x.day));
      return falta > 0
        ? '<div class="cj-ctl-row"><span><b>' + quien + '</b>' + (falta === 1 ? 'Falta el valor de 1 delegada' : 'Falta el valor de ' + falta + ' delegadas')
          + ' (' + x.delegated + ' delegadas, ' + x.requested + ' con pago pedido)</span>'
          + '<button class="set-btn" data-cj="pedir-deleg" data-i="' + i + '">Pedir el pago</button></div>'
        : '<div class="cj-ctl-row"><span><b>' + quien + '</b>' + (falta === -1 ? 'Sobra 1 pago pedido' : 'Sobran ' + (-falta) + ' pagos pedidos')
          + ': se pidió y esa vuelta ya no está delegada. Revísalo y anúlalo si no va.</span></div>';
    }).join('');
    return '<div class="cj-ctl"><div class="cj-ctl-h">' + svg('i-warn') + '<b>Delegadas que no cuadran con los pagos pedidos</b></div>' + filas + '</div>';
  }
  // Quién entra con el perfil finanzas. La cuenta se CREA en Personal (nace como
  // conductor y se convierte); aquí se le restablece la clave o se suspende.
  function cuentasHTML() {
    const c = st.cuentas;
    let cuerpo;
    if (c == null) cuerpo = '<span class="cj-mini">No se pudieron leer las cuentas de finanzas.</span>';
    else if (!c.length) cuerpo = '<span class="cj-mini">Todavía no hay ninguna: nadie de finanzas ve estos pagos. Se crea en Turnos › Personal, eligiendo «Crear como: Finanzas».</span>';
    else cuerpo = c.map((p) => '<div class="cj-cta"><span><b>' + esc(p.name) + '</b>' + esc(p.email)
      + (p.active ? '' : ' · <em>suspendida</em>') + (p.mustChange ? ' · cambia la clave al entrar' : '') + '</span>'
      + '<div class="cj-acts"><button class="set-btn ghost" data-cj="clave" data-id="' + esc(p.id) + '" data-name="' + esc(p.name) + '">Restablecer clave</button>'
      + '<button class="set-btn ghost" data-cj="estado" data-id="' + esc(p.id) + '" data-name="' + esc(p.name) + '" data-on="' + (p.active ? '1' : '0') + '">'
      + (p.active ? 'Suspender' : 'Reactivar') + '</button></div></div>').join('');
    return '<div class="cj-ctas"><h2>Quién entra como Finanzas</h2>' + cuerpo
      + '<button class="cj-link" data-cj="ir-personal">Crear una cuenta en Personal</button></div>';
  }
  function listaHTML() {
    if (st.data === undefined) return '<div class="cj-empty"><span>Cargando…</span></div>';
    if (st.data === null) return vacio('No se pudo cargar la Caja', st.err || 'Puede faltar la migración 0188 en esta base, o la sesión.', true);
    const d = st.data; const cuenta = { pend: d.pending.length, paid: d.paid.length, cancelled: d.cancelled.length };
    const rows = st.tab === 'paid' ? d.paid : st.tab === 'cancelled' ? d.cancelled : d.pending;
    const total = d.pending.reduce((s, r) => s + r.amount, 0);
    const sinDatos = d.pending.filter((r) => !cuentaTxt(r.payTo)).length;
    const pill = (k, t) => '<button data-cj="tab" data-tab="' + k + '" class="' + (st.tab === k ? 'on' : '') + '">' + t + ' <i>' + cuenta[k] + '</i></button>';
    const vacios = { pend: ['No hay pagos pendientes', 'Lo que pidas en «Pedir pago» o al delegar una vuelta con su valor aparece aquí.'],
      paid: ['Todavía no hay pagos hechos', 'Aquí queda cada pago con quién lo hizo y su comprobante.'], cancelled: ['No hay pagos anulados', ''] };
    return controlHTML()
      + '<div class="cj-kpis"><div><span>Pendiente</span><b>' + money(total) + '</b><em>' + (cuenta.pend === 1 ? '1 pago' : cuenta.pend + ' pagos') + '</em></div>'
      + (sinDatos ? '<div class="warn"><span>Sin datos de pago</span><b>' + sinDatos + '</b><em>finanzas no puede pagarlos así</em></div>' : '') + '</div>'
      + '<div class="cj-filters">' + pill('pend', 'Pendientes') + pill('paid', 'Pagados') + pill('cancelled', 'Anulados') + '</div>'
      + (rows.length ? '<div class="cj-list">' + rows.map(fila).join('') + '</div>' : vacio(vacios[st.tab][0], vacios[st.tab][1]))
      + cuentasHTML();
  }
  function paintLista() {
    const r = rootOf('caja'); if (!r) return;
    const n = st.data ? st.data.pending.length : 0;
    r.innerHTML = '<div class="cj-wrap"><div class="sh-phead"><div><h1>Por pagar' + (n ? '<span class="sh-ct">' + n + '</span>' : '') + '</h1>'
      + '<p>Los pagos se piden aquí y le aparecen a finanzas, que paga desde el banco y deja el comprobante. <b>La app no mueve plata.</b></p></div>'
      + '<div class="cj-acts"><button class="set-btn ghost" data-cj="refresh">' + svg('i-refresh') + 'Actualizar</button>'
      + '<button class="set-btn" data-cj="ir-pedir">' + svg('i-plus') + 'Pedir un pago</button></div></div>' + listaHTML() + '</div>';
  }

  // ── «Pedir pago» ───────────────────────────────────────────────────────────
  const KINDS = ['repair', 'part', 'advance', 'refund', 'delegation', 'other'];
  const kindName = (k) => (A().KINDS.find((x) => x[0] === k) || [])[1] || k;
  const soloDigitos = (s) => String(s || '').replace(/\D/g, '');
  function guardado() {   // el beneficiario ya guardado que coincide con el nombre escrito
    const n = st.f.name.trim().toLowerCase();
    if (!n || !st.fd) return null;
    return st.fd.payees.find((p) => p.name.trim().toLowerCase() === n) || null;
  }
  const tieneCuenta = (p) => !!p && (p.method === 'cash' || (!!p.method && !!p.account));
  // Lo que falta para poder pedir. Vacío = se puede. Lo repite la base.
  function falta() {
    const f = st.f; const g = guardado();
    if (!f.kind) return 'Elige qué es el pago';
    if (f.kind === 'other' && f.kindNote.trim().length < 3) return 'Escribe qué es: «Otro» no se puede dejar solo';
    if (f.name.trim().length < 2) return 'Escribe a quién se le paga';
    if (!(Number(soloDigitos(f.amount)) > 0)) return 'Escribe el valor';
    if (f.kind === 'delegation' && !f.serviceDate) return 'Di qué día fue la delegada';
    if (!tieneCuenta(g) || f.cambiarCuenta) {
      if (!f.method) return 'Di cómo recibe la plata';
      if (f.method !== 'cash' && f.account.trim().length < 4) return 'Escribe el número de la cuenta';
    }
    return '';
  }
  function campo(lbl, attr, val, extra) {
    return '<label class="cj-f"><span>' + lbl + '</span><input class="set-input" data-cj-f="' + attr + '" value="' + esc(val) + '" ' + (extra || 'type="text"') + '></label>';
  }
  function cuentaForm() {
    const f = st.f; const g = guardado();
    if (tieneCuenta(g) && !f.cambiarCuenta) {
      return '<div class="cj-sec"><h2>A dónde se le paga</h2><div class="cj-saved">' + svg('i-check') + '<span><b>' + esc(cuentaTxt(g)) + '</b>'
        + (g.holder ? esc(g.holder) : '') + (g.doc ? ' · ' + esc(g.doc) : '') + '</span>'
        + '<button class="cj-link" data-cj="cambiar-cuenta">Cambiar la cuenta</button></div></div>';
    }
    const pills = A().METHODS.map((m) => '<button data-cj="metodo" data-m="' + m[0] + '" class="' + (f.method === m[0] ? 'on' : '') + '">' + esc(m[1]) + '</button>').join('');
    const efectivo = f.method === 'cash';
    return '<div class="cj-sec"><h2>A dónde se le paga' + (g ? '' : ' <em>solo la primera vez; después sale sola</em>') + '</h2>'
      + '<div class="cj-pills">' + pills + '</div>'
      + (efectivo ? '<p class="cj-mini">En efectivo no hace falta cuenta. Finanzas lo marca pagado sin comprobante.</p>'
        : '<div class="cj-grid">' + campo(f.method === 'nequi' || f.method === 'daviplata' ? 'Número de celular' : 'Número de la cuenta', 'account', f.account, 'type="text" inputmode="numeric" maxlength="40"')
          + (f.method === 'savings' || f.method === 'checking' || f.method === 'other' ? campo('Banco', 'bank', f.bank, 'type="text" maxlength="60"') : '')
          + campo('Titular', 'holder', f.holder, 'type="text" maxlength="100" placeholder="Si es otro nombre"')
          + campo('Cédula o NIT', 'doc', f.doc, 'type="text" inputmode="numeric" maxlength="30"') + '</div>'
          + '<label class="cj-file"><span>Foto de la cuenta o del QR <em>opcional</em></span><input class="set-input" type="file" accept="image/*,application/pdf" data-cj-file="fotoCuenta">'
          + (f.fotoCuenta ? '<small>' + esc(f.fotoCuenta.name) + '</small>' : '') + '</label>')
      + '</div>';
  }
  function pedirHTML() {
    if (!esJefe()) return vacio('Solo el jefe pide pagos', '');
    if (st.fd === undefined) return '<div class="cj-empty"><span>Cargando…</span></div>';
    if (st.fd === null) return vacio('No se pudo abrir el formulario', 'Puede faltar la migración 0188 en esta base, o la sesión.', true);
    if (st.listo) {
      return '<div class="cj-done"><i>' + svg('i-check') + '</i><b>Pago pedido</b><span>' + esc(money(st.listo.amount)) + ' a ' + esc(st.listo.payTo.name)
        + '. Ya le aparece a finanzas en su lista.</span><div class="cj-acts"><button class="set-btn" data-cj="otro">Pedir otro</button>'
        + '<button class="set-btn ghost" data-cj="ir-lista">Ver «Por pagar»</button></div></div>';
    }
    const f = st.f; const g = guardado();
    const kinds = KINDS.map((k) => '<button data-cj="kind" data-k="' + k + '" class="' + (f.kind === k ? 'on' : '') + '">' + esc(kindName(k)) + '</button>').join('');
    const carros = '<option value="">Ninguno</option>' + st.fd.vehicles.map((v) => '<option value="' + esc(v.id) + '"' + (f.vehicleId === v.id ? ' selected' : '') + '>'
      + esc(v.plate || v.code) + '</option>').join('');
    const lista = st.fd.payees.map((p) => '<option value="' + esc(p.name) + '">').join('');
    const pendiente = falta();
    const valor = Number(soloDigitos(f.amount));
    return '<div class="cj-form">'
      + '<div class="cj-sec"><h2>Qué es</h2><div class="cj-pills">' + kinds + '</div>'
      + (f.kind === 'other' ? '<label class="cj-f wide"><span>¿Qué es? <em>obligatorio</em></span><input class="set-input" type="text" maxlength="120" placeholder="Por ejemplo: parqueadero del aeropuerto" data-cj-f="kindNote" value="' + esc(f.kindNote) + '"></label>' : '')
      + '</div>'
      + '<div class="cj-sec"><h2>A quién y cuánto</h2><div class="cj-grid">'
      + '<label class="cj-f"><span>A quién se le paga</span><input class="set-input" type="text" maxlength="120" list="cj-payees" autocomplete="off" placeholder="Nombre de la persona o del taller" data-cj-f="name" value="' + esc(f.name) + '">'
      + '<datalist id="cj-payees">' + lista + '</datalist><em id="cj-nuevo">' + (f.name.trim().length < 2 ? '' : g ? 'Ya está guardado' : 'Nuevo: se guarda para la próxima') + '</em></label>'
      + '<label class="cj-f"><span>Valor</span><input class="set-input" type="text" inputmode="numeric" maxlength="12" placeholder="250000" data-cj-f="amount" value="' + esc(soloDigitos(f.amount)) + '">'
      + '<em id="cj-valor">' + (valor ? esc(money(valor)) : '') + '</em></label>'
      + (f.kind === 'delegation' ? campo('Día de la delegada', 'serviceDate', f.serviceDate, 'type="date" max="' + esc(HOY()) + '"') : '')
      + '<label class="cj-f"><span>Carro <em>opcional</em></span><select class="set-input" data-cj-f="vehicleId">' + carros + '</select></label>'
      + campo('Para cuándo <em>opcional</em>', 'dueOn', f.dueOn, 'type="date" min="' + esc(HOY()) + '"')
      + '<label class="cj-f wide"><span>Nota <em>opcional</em></span><input class="set-input" type="text" maxlength="300" placeholder="Cambio de pastas delanteras" data-cj-f="note" value="' + esc(f.note) + '"></label>'
      + '</div></div>'
      + cuentaForm()
      + '<div class="cj-sec"><label class="cj-file"><span>Cotización o factura <em>opcional</em></span><input class="set-input" type="file" accept="image/*,application/pdf" data-cj-file="adjunto">'
      + (f.adjunto ? '<small>' + esc(f.adjunto.name) + '</small>' : '') + '</label></div>'
      + (st.ferr ? '<div class="cj-err">' + svg('i-warn') + esc(st.ferr) + '</div>' : '')
      + '<div class="cj-foot"><span class="cj-mini" id="cj-falta">' + esc(pendiente) + '</span>'
      + '<button class="set-btn" data-cj="enviar" id="cj-enviar"' + (pendiente || st.enviando ? ' disabled' : '') + '>' + (st.enviando ? 'Pidiendo…' : 'Pedir pago') + '</button></div></div>';
  }
  function paintPedir() {
    const r = rootOf('caja-pedir'); if (!r) return;
    r.innerHTML = '<div class="cj-wrap"><div class="sh-phead"><div><h1>Pedir un pago</h1>'
      + '<p>Para lo que no nace de delegar una vuelta: un arreglo, un repuesto, un adelanto. Le llega a finanzas con la cuenta lista para pagar.</p></div>'
      + '<div class="cj-acts"><button class="set-btn ghost" data-cj="ir-lista">' + svg('i-doc') + 'Ver «Por pagar»</button></div></div>' + pedirHTML() + '</div>';
  }
  // Mientras se escribe NO se repinta (se perdería el foco): solo se refrescan
  // las ayudas y el botón.
  function refrescarAyudas() {
    const r = rootOf('caja-pedir'); if (!r) return;
    const q = (id) => r.querySelector('#' + id);
    const pend = falta(); const g = guardado(); const valor = Number(soloDigitos(st.f.amount));
    if (q('cj-falta')) q('cj-falta').textContent = pend;
    if (q('cj-enviar')) q('cj-enviar').disabled = !!pend || st.enviando;
    if (q('cj-valor')) q('cj-valor').textContent = valor ? money(valor) : '';
    if (q('cj-nuevo')) q('cj-nuevo').textContent = st.f.name.trim().length < 2 ? '' : g ? 'Ya está guardado' : 'Nuevo: se guarda para la próxima';
  }
  async function enviar() {
    if (falta() || st.enviando) return;
    const f = st.f; const g = guardado();
    st.enviando = true; st.ferr = ''; paintPedir();
    try {
      const conCuenta = !tieneCuenta(g) || f.cambiarCuenta;
      // Si ya está guardado, viaja con su nombre tal como quedó escrito la primera
      // vez (no con las mayúsculas de hoy).
      const payee = { name: g ? g.name : f.name.trim() };
      if (g) payee.id = g.id;
      if (conCuenta) {
        payee.method = f.method;
        payee.account = f.method === 'cash' ? '' : f.account.trim();
        payee.bank = f.method === 'cash' ? '' : f.bank.trim();
        payee.holder = f.holder.trim(); payee.doc = f.doc.trim();
        if (f.method === 'nequi' || f.method === 'daviplata') payee.phone = f.account.trim();
        if (f.fotoCuenta && f.method !== 'cash') payee.photoPath = await A().upload(f.fotoCuenta, 'cuentas');
      }
      // Viene del control de delegadas: el teléfono con que se delegó, para que la
      // base reconozca a la misma persona.
      if (f.phone && !payee.phone) payee.phone = f.phone;
      let adj = '';
      if (f.adjunto) adj = await A().upload(f.adjunto, 'pedidos');
      const r = await A().request({ kind: f.kind, kindNote: f.kind === 'other' ? f.kindNote.trim() : '', amount: Number(soloDigitos(f.amount)),
        payee, vehicleId: f.vehicleId || '', note: f.note.trim(), dueOn: f.dueOn || '', serviceDate: f.kind === 'delegation' ? f.serviceDate : '',
        attachmentPath: adj });
      st.listo = r; st.f = formVacio(); st.enviando = false; st.fd = undefined;
      say('Pago pedido: ' + money(r.amount) + ' a ' + r.payTo.name);
      paintPedir(); loadForm(); load(true);
    } catch (e) {
      st.enviando = false; st.ferr = errText(e); paintPedir();
    }
  }

  // ── Eventos ────────────────────────────────────────────────────────────────
  async function ver(path) {
    const w = window.open('', '_blank');   // antes de esperar el enlace: si no, el navegador la bloquea
    try { const url = await A().signedUrl(path, 600); if (w) w.location = url; else location.href = url; }
    catch (e) { if (w) w.close(); say('No se pudo abrir: ' + errText(e)); }
  }
  async function anular(id) {
    if (st.busy) return;
    st.busy = id; paintLista();
    try { await A().cancel(id, st.motivo.trim()); st.anular = ''; st.motivo = ''; st.busy = ''; say('Pago anulado'); await load(true); paintLista(); }
    catch (e) { st.busy = ''; say('No se pudo anular: ' + errText(e)); paintLista(); }
  }
  // Suspender deja la cuenta sin entrar a la Caja (la base lo revisa en cada
  // lectura); reactivar la devuelve. Va por la función de siempre (0081).
  async function cambiarEstado(id, nombre, activa) {
    const pregunta = activa ? '¿Suspender a ' + nombre + '? Deja de ver los pagos hasta que la reactives.' : '¿Reactivar a ' + nombre + '?';
    if (typeof window.confirm === 'function' && !window.confirm(pregunta)) return;
    try {
      if (typeof usrSetStatus !== 'function') throw new Error('hazlo desde Personal');
      await usrSetStatus(id, activa ? 'suspended' : 'active', activa ? 'Suspendida desde Caja' : null);
      say(activa ? nombre + ' quedó suspendida' : nombre + ' quedó activa'); load(true);
    } catch (e) { say('No se pudo: ' + errText(e)); }
  }
  function onClick(ev) {
    const b = ev.target.closest('[data-cj]'); if (!b) return;
    const a = b.getAttribute('data-cj'); const f = st.f;
    if (a === 'refresh') { st.data = undefined; paintLista(); load(); if (st.fd === null) { st.fd = undefined; paintPedir(); loadForm(); } }
    else if (a === 'tab') { st.tab = b.getAttribute('data-tab'); st.anular = ''; paintLista(); }
    else if (a === 'ir-pedir') ir('caja-pedir');
    else if (a === 'ir-lista') ir('caja');
    else if (a === 'ir-personal') {
      // Personal vive en el espacio Turnos: primero se pasa el menú para allá (el
      // mismo clic que daría el jefe), para no dejar la pantalla de un espacio con
      // el menú del otro.
      const t = document.querySelector('#adm-wstabs button[data-ws="turnos"]');
      if (t) t.click();
      ir('workers');
    }
    else if (a === 'clave') {
      if (typeof openRestablecerClave === 'function') openRestablecerClave(b.getAttribute('data-id'), b.getAttribute('data-name'), () => load(true));
      else say('Restablécela desde Personal');
    } else if (a === 'estado') cambiarEstado(b.getAttribute('data-id'), b.getAttribute('data-name'), b.getAttribute('data-on') === '1');
    else if (a === 'ver') ver(b.getAttribute('data-path') || '');
    else if (a === 'anular') { st.anular = b.getAttribute('data-id'); st.motivo = ''; paintLista(); }
    else if (a === 'anular-no') { st.anular = ''; paintLista(); }
    else if (a === 'anular-ok') anular(b.getAttribute('data-id'));
    else if (a === 'pedir-deleg') {
      const x = (st.check || [])[Number(b.getAttribute('data-i'))]; if (!x) return;
      st.f = Object.assign(formVacio(), { kind: 'delegation', name: x.name || '', phone: x.phone || '', serviceDate: x.day });
      st.listo = null; st.ferr = ''; ir('caja-pedir');
    } else if (a === 'kind') { f.kind = b.getAttribute('data-k'); paintPedir(); }
    else if (a === 'metodo') { f.method = b.getAttribute('data-m'); paintPedir(); }
    else if (a === 'cambiar-cuenta') {
      const g = guardado();
      Object.assign(f, { cambiarCuenta: true, method: (g && g.method) || '', bank: (g && g.bank) || '', account: (g && g.account) || '',
        holder: (g && g.holder) || '', doc: (g && g.doc) || '' });
      paintPedir();
    } else if (a === 'otro') { st.listo = null; st.f = formVacio(); st.ferr = ''; paintPedir(); }
    else if (a === 'enviar') enviar();
  }
  function onInput(ev) {
    const t = ev.target; const k = t.getAttribute && t.getAttribute('data-cj-f'); if (!k) return;
    if (k === 'motivo') { st.motivo = t.value; return; }
    if (k === 'amount') { const d = soloDigitos(t.value); if (d !== t.value) t.value = d; st.f.amount = d; }
    else st.f[k] = t.value;
    refrescarAyudas();
  }
  function onChange(ev) {
    const t = ev.target;
    const kf = t.getAttribute && t.getAttribute('data-cj-file');
    if (kf) {
      const file = t.files && t.files[0];
      try { if (file) A().fileInfo(file); st.f[kf] = file || null; st.ferr = ''; }
      catch (e) { st.f[kf] = null; t.value = ''; st.ferr = errText(e); }
      paintPedir(); return;
    }
    const k = t.getAttribute && t.getAttribute('data-cj-f');
    // Al terminar de escribir el nombre se repinta: aparece la cuenta guardada o
    // los campos para llenarla.
    if (k === 'name') { st.f.name = t.value; st.f.cambiarCuenta = false; paintPedir(); }
    else if (k === 'vehicleId' || k === 'serviceDate' || k === 'dueOn') { st.f[k] = t.value; refrescarAyudas(); }
  }
  function bind(v) {
    const r = rootOf(v); if (!r || st.bound[v]) return;
    st.bound[v] = true;
    r.addEventListener('click', onClick); r.addEventListener('input', onInput); r.addEventListener('change', onChange);
  }

  function renderCaja(vista) {
    if (vista === 'caja-pedir') { bind('caja-pedir'); paintPedir(); if (st.fd === undefined || st.fd === null) { st.fd = undefined; loadForm(); } stopTimer(); return; }
    bind('caja'); paintLista(); load(); startTimer();
  }
  window.renderCaja = renderCaja;
  window.stopCajaTimer = stopTimer;

  // El espacio «Caja» del menú nace oculto (index.html): se muestra aquí.
  const boton = document.getElementById('adm-ws-caja');
  if (boton) boton.hidden = false;
  // …y «Finanzas» entra a la lista «Crear como» de Personal (usuarios.js crea la
  // cuenta como conductor y la convierte).
  const roles = document.getElementById('new-driver-role');
  if (roles && !roles.querySelector('option[value="finanzas"]')) {
    const o = document.createElement('option'); o.value = 'finanzas'; o.textContent = 'Finanzas (solo ve la Caja)';
    roles.appendChild(o);
  }
})();
