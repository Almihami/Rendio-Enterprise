// api-caja.js — Caja (0188): pedir un pago, pagarlo y dejar el comprobante.
// 29-nov-2026. Habla con las funciones de la 0188; nadie más toca esas tablas.
//
// QUÉ ES. El jefe pide un pago (una delegada con su valor, un arreglo, un
// repuesto, un adelanto, un reembolso u «otro», que obliga a decir qué es) y dice
// a quién y a dónde se le paga. La persona de finanzas lo ve en su lista, paga
// desde el banco y deja aquí el comprobante. LA APP NO MUEVE PLATA.
//
// Contrato: window.ApiCaja = { on(), overview(), form(), request(o),
//   requestDelegation(o), cancel(id, motivo), markPaid(o), delegationsCheck(desde,
//   hasta), dashboardRows(mesDesde, mesHasta), setFinanzas(id), financeAccounts(), upload(file, carpeta), signedUrl(path, seg),
//   money(n), fmtDay(iso), fmtDayLong(iso), todayISO(), KINDS, METHODS,
//   kindLabel(r), methodLabel(m) }.
//
// Lecturas: devuelven null si no hay sesión o si la base todavía no tiene la
// 0188 (la pantalla lo dice; no es lo mismo que «no hay pagos»). Acciones: lanzan
// un Error con un texto que se le puede mostrar a la persona.
(function () {
  'use strict';

  const BUCKET = 'payout-proofs';
  const TZ = 'America/Bogota';
  const client = () => window.sb || null;

  // Interruptor (config.js). Encendido solo en dev hasta que el dueño diga.
  const on = () => !!(window.RENDIO_CONFIG && window.RENDIO_CONFIG.CAJA === true);

  const KINDS = [
    ['delegation', 'Delegada'], ['repair', 'Arreglo'], ['part', 'Repuesto'],
    ['advance', 'Adelanto'], ['refund', 'Reembolso'], ['other', 'Otro'],
  ];
  const METHODS = [
    ['nequi', 'Nequi'], ['daviplata', 'Daviplata'], ['savings', 'Cuenta de ahorros'],
    ['checking', 'Cuenta corriente'], ['cash', 'Efectivo'], ['other', 'Otro medio'],
  ];
  const label = (list, k) => { const f = list.find((x) => x[0] === k); return f ? f[1] : ''; };
  // «Otro» se muestra con lo que escribieron: nunca sale solo.
  const kindLabel = (r) => (r && r.kind === 'other' && r.kindNote ? r.kindNote : label(KINDS, r && r.kind) || 'Pago');
  const methodLabel = (m) => label(METHODS, m);

  function isMissing(e) {
    if (!e) return false;
    const code = String(e.code || '');
    if (/^(PGRST202|PGRST205|PGRST204|42883|42P01|42703)$/.test(code)) return true;
    return /Could not find the (function|table)|schema cache|does not exist/i.test(String(e.message || ''));
  }
  function toError(e) {
    const err = new Error((e && (e.message || e.hint || e.details)) || 'No pudimos completar la operación');
    if (e && e.code) err.code = e.code;
    return err;
  }
  async function hasSession() {
    const sb = client();
    if (!sb || !sb.auth) return false;
    try { const { data } = await sb.auth.getSession(); return !!(data && data.session); } catch (e) { return false; }
  }
  async function readRpc(fn, args) {
    if (!(await hasSession())) return null;
    const { data, error } = await client().rpc(fn, args || {});
    if (error) { if (isMissing(error)) return null; throw toError(error); }
    return data;
  }
  async function actRpc(fn, args) {
    if (!(await hasSession())) throw new Error('Tu sesión se cerró. Vuelve a entrar.');
    const { data, error } = await client().rpc(fn, args || {});
    if (error) {
      if (isMissing(error)) throw new Error('La Caja todavía no está disponible en esta base');
      throw toError(error);
    }
    return data;
  }

  // ── Formato ────────────────────────────────────────────────────────────────
  const MES_CORTO = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];
  const DIA = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  const parts = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? { y: +m[1], mo: +m[2], d: +m[3] } : null; };
  function money(n) {
    if (n == null || !isFinite(n)) return '';
    return '$ ' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');   // con espacio duro: el valor no se parte en dos renglones
  }
  function fmtDay(iso) { const p = parts(iso); return p ? p.d + ' de ' + MES_CORTO[p.mo - 1] : ''; }
  function fmtDayLong(iso) {
    const p = parts(iso); if (!p) return '';
    return DIA[new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay()] + ', ' + fmtDay(iso);
  }
  // El día de hoy en Bogotá (AAAA-MM-DD), sin depender del reloj del teléfono.
  function todayISO() {
    try { return new Date().toLocaleDateString('en-CA', { timeZone: TZ }); } catch (e) { return new Date().toISOString().slice(0, 10); }
  }
  // La fecha (en Bogotá) de un instante: para agrupar «pagado el…».
  function dayOf(ts) {
    if (!ts) return '';
    try { return new Date(ts).toLocaleDateString('en-CA', { timeZone: TZ }); } catch (e) { return String(ts).slice(0, 10); }
  }
  function timeOf(ts) {
    if (!ts) return '';
    try { return new Date(ts).toLocaleTimeString('es-CO', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; }
  }

  // ── De la base a la pantalla ───────────────────────────────────────────────
  const int = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : 0; };
  function mapPayTo(p) {
    p = p || {};
    return { name: p.name || '', phone: p.phone || '', method: p.pay_method || '', bank: p.bank || '',
      account: p.account_number || '', holder: p.holder_name || '', doc: p.holder_doc || '',
      photoPath: p.account_photo_path || '' };
  }
  function mapPayee(p) { return Object.assign({ id: p.id }, mapPayTo(p)); }
  function mapReq(r) {
    return {
      id: r.id, kind: r.kind, kindNote: r.kind_note || '', payeeId: r.payee_id, payTo: mapPayTo(r.pay_to),
      amount: int(r.amount_cop), vehicle: r.vehicle ? { plate: r.vehicle.plate || '', code: r.vehicle.code || '' } : null,
      note: r.note || '', serviceDate: r.service_date || '', dueOn: r.due_on || '',
      source: r.source, sourceRef: r.source_ref || '', sourceLabel: r.source_label || '',
      attachmentPath: r.attachment_path || '', status: r.status,
      requestedBy: r.requested_by_name || '', requestedAt: r.requested_at || '',
      paidBy: r.paid_by_name || '', paidAt: r.paid_at || '', paidOn: r.paid_on || '', paidFrom: r.paid_from || '',
      proofPath: r.proof_path || '', batch: r.payment_batch || '',
      cancelledBy: r.cancelled_by_name || '', cancelledAt: r.cancelled_at || '', cancelReason: r.cancel_reason || '',
      created: r.created === true,
    };
  }

  // ── Lecturas ───────────────────────────────────────────────────────────────
  async function overview() {
    const d = await readRpc('payout_overview');
    if (d == null) return null;
    return { role: d.role || '', pending: (d.pending || []).map(mapReq), paid: (d.paid || []).map(mapReq),
      cancelled: (d.cancelled || []).map(mapReq) };
  }
  async function form() {
    const d = await readRpc('admin_payout_form');
    if (d == null) return null;
    return { payees: (d.payees || []).map(mapPayee),
      vehicles: (d.vehicles || []).map((v) => ({ id: v.id, plate: v.plate || '', code: v.code || '' })) };
  }
  // Lo que no cuadra entre vueltas delegadas y pagos pedidos, por día y persona.
  async function delegationsCheck(desde, hasta) {
    const d = await readRpc('admin_payout_delegations_check', { p_from: desde, p_to: hasta });
    if (d == null) return null;
    return (d || []).map((x) => ({ day: x.day, name: x.name || '', phone: x.phone || '',
      delegated: int(x.delegated), requested: int(x.requested) }));
  }

  // ── Acciones del jefe ──────────────────────────────────────────────────────
  // payee: { id? , name, phone?, method?, bank?, account?, holder?, doc?, photoPath? }
  // Solo viajan los datos que el llamador puso: lo que no viene, la base lo deja
  // como estaba (delegar otra vez sin escribir la cuenta no la borra).
  function payeeArgs(y) {
    const out = {};
    const put = (k, v) => { if (v !== undefined) out[k] = v == null ? '' : String(v); };
    if (y.id) out.id = y.id;
    out.name = String(y.name || '').trim();
    put('phone', y.phone); put('pay_method', y.method); put('bank', y.bank); put('account_number', y.account);
    put('holder_name', y.holder); put('holder_doc', y.doc); put('account_photo_path', y.photoPath);
    return out;
  }
  // o: { kind, kindNote?, amount, payee (objeto) | payeeId, vehicleId?, note?, serviceDate?, dueOn?,
  //      attachmentPath?, source?, sourceRef?, sourceLabel? }
  async function request(o) {
    o = o || {};
    const p = { kind: o.kind, amount_cop: String(Math.round(Number(o.amount) || 0)) };
    if (o.kindNote) p.kind_note = String(o.kindNote).trim();
    if (o.payee) p.payee = payeeArgs(o.payee); else if (o.payeeId) p.payee_id = o.payeeId;
    if (o.vehicleId) p.vehicle_id = o.vehicleId;
    if (o.note) p.note = String(o.note).trim();
    if (o.serviceDate) p.service_date = o.serviceDate;
    if (o.dueOn) p.due_on = o.dueOn;
    if (o.attachmentPath) p.attachment_path = o.attachmentPath;
    if (o.source) p.source = o.source;
    if (o.sourceRef) p.source_ref = String(o.sourceRef);
    if (o.sourceLabel) p.source_label = String(o.sourceLabel);
    return mapReq(await actRpc('admin_payout_request', { p }));
  }
  // La delegada con su valor. `ref` es la clave de la vuelta (día|carro|hora):
  // delegar otra vez la misma vuelta actualiza el pedido en vez de duplicarlo.
  // o: { name, phone?, amount, day, ref, label? }
  function requestDelegation(o) {
    return request({ kind: 'delegation', source: 'delegation', sourceRef: o.ref, sourceLabel: o.label || '',
      serviceDate: o.day, amount: o.amount, payee: { name: o.name, phone: o.phone || undefined } });
  }
  async function cancel(id, motivo) {
    return mapReq(await actRpc('admin_payout_cancel', { p_id: id, p_reason: motivo || '' }));
  }
  async function setFinanzas(id) { await actRpc('admin_set_finanzas', { p_id: id }); }
  // Las cuentas con perfil finanzas de la organización (el jefe las ve por la
  // política de siempre sobre `profiles`). null si la base aún no tiene la 0187.
  async function financeAccounts() {
    if (!(await hasSession())) return null;
    const { data, error } = await client().from('profiles')
      .select('id, full_name, email, is_active, must_change_password')
      .eq('role', 'finanzas').is('deleted_at', null).order('full_name');
    if (error) {
      if (isMissing(error) || /invalid input value for enum/i.test(String(error.message || ''))) return null;
      throw toError(error);
    }
    return (data || []).map((p) => ({ id: p.id, name: p.full_name || '', email: p.email || '',
      active: p.is_active !== false, mustChange: p.must_change_password === true }));
  }

  // ── Marcar pagado (finanzas o el jefe) ─────────────────────────────────────
  // o: { ids: [uuid…], proofPath?, paidFrom?, paidOn? (AAAA-MM-DD), cash? }
  async function markPaid(o) {
    o = o || {};
    const d = await actRpc('payout_mark_paid', {
      p_ids: o.ids || [], p_proof_path: o.proofPath || null, p_paid_from: o.paidFrom || null,
      p_paid_on: o.paidOn || null, p_cash: o.cash === true });
    return { paid: int(d && d.paid), batch: (d && d.batch) || '', paidOn: (d && d.paid_on) || '' };
  }

  // ── Archivos ───────────────────────────────────────────────────────────────
  const EXT = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
    'image/heic': 'heic', 'image/heif': 'heif', 'application/pdf': 'pdf' };
  const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
    heic: 'image/heic', heif: 'image/heif', pdf: 'application/pdf' };
  const MAX_BYTES = 10 * 1024 * 1024;
  const FOLDERS = ['pagos', 'pedidos', 'cuentas'];
  // Una foto (JPG, PNG, HEIC…) o un PDF de hasta 10 MB. Lanza si no sirve.
  function fileInfo(file) {
    if (!file) throw new Error('Elige una foto o un PDF');
    const type = String(file.type || '').toLowerCase();
    const ext = EXT[type] || (/\.([a-z0-9]{2,5})$/i.exec(file.name || '') || [])[1];
    if (!EXT[type] && !/^(jpe?g|png|webp|heic|heif|pdf)$/i.test(ext || '')) {
      throw new Error('Tiene que ser una foto (JPG, PNG) o un PDF');
    }
    if (file.size != null && file.size > MAX_BYTES) throw new Error('El archivo pesa más de 10 MB');
    const e = String(ext || 'jpg').toLowerCase();
    return { ext: e, ctype: type || MIME[e] || 'image/jpeg' };
  }
  let _org = null;
  async function myOrg() {
    if (_org) return _org;
    _org = await actRpc('current_user_org');
    return _org;
  }
  // Sube el archivo a payout-proofs/{organización}/{carpeta}/{marca}.{ext} y
  // devuelve la ruta. Carpetas: 'pagos' (comprobante), 'pedidos' (cotización o
  // factura) y 'cuentas' (foto de la cuenta o del QR).
  // OJO: si después falla el registro, el archivo queda huérfano en el bucket (la
  // app no puede borrar ahí, a propósito); reintentar sube otro con otra marca.
  async function upload(file, carpeta) {
    const f = fileInfo(file);
    if (FOLDERS.indexOf(carpeta) < 0) throw new Error('Carpeta desconocida');
    const org = await myOrg();
    if (!org) throw new Error('No pudimos saber tu organización. Vuelve a entrar.');
    const path = [org, carpeta, Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8) + '.' + f.ext].join('/');
    const { error } = await client().storage.from(BUCKET).upload(path, file, { contentType: f.ctype, upsert: false });
    if (error) throw toError(error);
    return path;
  }
  async function signedUrl(path, seconds) {
    const { data, error } = await client().storage.from(BUCKET).createSignedUrl(path, seconds || 600);
    if (error) throw toError(error);
    return data && data.signedUrl;
  }

  // ── Tablero (solo el jefe) ────────────────────────────────────────────────
  // Lo ya registrado, crudo, entre dos meses («AAAA-MM»). NO crea nada en la base:
  // lee con los permisos de siempre del jefe (cobros, tanqueos, turnos, carros) y
  // los pedidos de pago de la Caja. PostgREST corta en 1000 filas, así que cada
  // lectura se trae por páginas. Devuelve null sin sesión.
  async function leerTodo(armar) {
    const out = [];
    for (let desde = 0; desde < 20000; desde += 1000) {
      const { data, error } = await armar().order('id').range(desde, desde + 999);
      if (error) { if (isMissing(error)) return out; throw toError(error); }
      out.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    return out;
  }
  const BOGOTA = 'T00:00:00-05:00';
  async function dashboardRows(ymDesde, ymHasta) {
    if (!(await hasSession())) return null;
    const sb = client();
    const [y, m] = String(ymHasta).split('-').map(Number);
    const sig = new Date(Date.UTC(y, m, 1));                       // primer día del mes siguiente
    const d1 = ymDesde + '-01';
    const d2 = ymHasta + '-' + String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0');
    const m1 = ymHasta + '-01';
    const t2 = sig.getUTCFullYear() + '-' + String(sig.getUTCMonth() + 1).padStart(2, '0') + '-01' + BOGOTA;
    const PAGO = 'kind, kind_note, amount_cop, status, paid_on, service_date, proof_path, vehicle_id, pay_to, requested_at';
    // Finanzas (0191): la RLS no le deja leer mensualidades, tanqueos, turnos ni
    // carros; la base le entrega lo mismo en una sola función, sin nombres.
    let rol = ''; try { rol = state.profile.role; } catch (e) { /* sin sesión */ }
    const leer = rol === 'finanzas'
      ? sb.rpc('finanzas_dashboard_rows', { p_desde: d1, p_hasta: d2 }).then(({ data, error }) => {
        if (error) throw toError(error);
        const x = data || {};
        return [x.payments, x.fuel, x.paid, x.pending, x.deleg, x.shifts, x.statements, x.vehicles].map((a) => a || []);
      })
      : Promise.all([
        leerTodo(() => sb.from('billing_payments').select('amount_cop, paid_on').gte('paid_on', d1).lte('paid_on', d2)),
        leerTodo(() => sb.from('fuel_receipts').select('amount_cop, created_at, vehicle_id').gte('created_at', d1 + BOGOTA).lt('created_at', t2)),
        leerTodo(() => sb.from('payout_requests').select(PAGO).eq('status', 'paid').gte('paid_on', d1).lte('paid_on', d2)),
        leerTodo(() => sb.from('payout_requests').select(PAGO).eq('status', 'pending')),
        leerTodo(() => sb.from('payout_requests').select(PAGO).eq('kind', 'delegation').neq('status', 'cancelled').gte('service_date', m1).lte('service_date', d2)),
        leerTodo(() => sb.from('shifts').select('vehicle_id, opening_km, closing_km').eq('status', 'closed').gte('end_at', m1 + BOGOTA).lt('end_at', t2)),
        leerTodo(() => sb.from('billing_statements').select('status, amount_cop, discount_cop').gte('period_start', m1).lte('period_start', d2)),
        // Con los retirados: un carro que ya no está también gastó en meses pasados.
        leerTodo(() => sb.from('vehicles').select('id, internal_code, license_plate, deleted_at')),
      ]);
    const [pagos, tanqueos, pagados, pendientes, delegadas, turnos, cuentas, carros] = await leer;
    const pago = (r) => ({ kind: r.kind, kindNote: r.kind_note || '', amount: Number(r.amount_cop) || 0, paidOn: r.paid_on || '',
      serviceDate: r.service_date || '', proof: !!r.proof_path, vehicle: r.vehicle_id || null,
      name: (r.pay_to && r.pay_to.name) || '', requestedDay: dayOf(r.requested_at) });
    return {
      payments: pagos.map((r) => ({ amount: Number(r.amount_cop) || 0, day: r.paid_on || '' })),
      fuel: tanqueos.map((r) => ({ amount: Number(r.amount_cop) || 0, day: dayOf(r.created_at), vehicle: r.vehicle_id || null })),
      paid: pagados.map(pago), pending: pendientes.map(pago), deleg: delegadas.map(pago),
      shifts: turnos.map((r) => ({ vehicle: r.vehicle_id || null, km: r.closing_km != null && r.opening_km != null ? r.closing_km - r.opening_km : null })),
      statements: cuentas.map((r) => ({ status: r.status, amount: Math.max(0, (Number(r.amount_cop) || 0) - (Number(r.discount_cop) || 0)) })),
      vehicles: carros.map((r) => ({ id: r.id, code: r.internal_code || '', plate: r.license_plate || '', retired: !!r.deleted_at })),
    };
  }

  window.ApiCaja = { on, overview, form, request, requestDelegation, cancel, markPaid, delegationsCheck, dashboardRows,
    setFinanzas, financeAccounts, upload, signedUrl, fileInfo, money, fmtDay, fmtDayLong, todayISO, dayOf, timeOf,
    KINDS, METHODS, kindLabel, methodLabel };
})();
