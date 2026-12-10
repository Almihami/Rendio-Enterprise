// api-cobro.js — Facturario: la cuenta de cobro mensual del tripulante (0090).
// Paquete P12a (rediseño del auxiliar, 27-sep-2026 · AJUSTES §5 y §8).
//
// Todo lo que habla con Supabase para Pagos pasa por aquí. Expone
// window.ApiCobro con dos mitades:
//   · tripulante: mi cuenta, historial, métodos de pago, avisos, preferencias y
//     subir el comprobante al bucket PRIVADO `payment-proofs`;
//   · jefe: listar cuentas, editar la cuenta de un tripulante, métodos y
//     configuración de la organización, revisar / aprobar / rechazar con motivo,
//     marcar pagado, corregir o descontar una cuenta de cobro.
//
// Las reglas (corte → aviso → vence → vencido → último día → pausa) viven en la
// BASE (0090, igual que cbSimulate de cobro-engine.jsx). Aquí no se calcula
// ningún estado: solo se lee y se da forma. `toSim()` entrega la cuenta con la
// forma exacta de cbSimulate para que las pantallas porten el diseño tal cual.
//
// Sin monto cargado por el jefe, myAccount() devuelve null: la pantalla dice
// «Todavía no tienes mensualidad registrada». Nunca un monto inventado.
//
// 0094 (29-sep-2026): tarifa por SECTOR (la mensualidad efectiva es la propia →
// la del sector; la calcula la base), VACACIONES por período de cobro (valor por
// viaje del sector × viajes) y el BALANCE del mes.
//   · 30-sep: la mensualidad por defecto de la organización YA NO se usa («todos
//     tienen su propio valor»): sin valor propio ni del sector no hay cobro. Los
//     «Valores por defecto» son solo los plazos y el titular (default_amount_cop
//     ni se lee ni se escribe: la columna queda como estaba).
//   · 30-sep: se cobra la DIFERENCIA. Un cobro de vacaciones vale valor por viaje
//     × max(declarados, reservados); lo reservado de más con la cuenta ya
//     cerrada entra en el próximo cobro como línea aparte. myAccount() trae, por
//     período (vacations.current/next), tripsBilled, extraPendingCOP, freeTrips
//     y statementLive, y extrasPending; la cuenta de cobro trae extras[] (las
//     líneas «Viajes extra de vacaciones de …») y extrasCOP. Lo calcula la base.
//   · revisión 1-oct: la cuenta de cobro trae discountRequestedCOP (el descuento
//     que puso el jefe; discountCOP es el aplicado, que no pasa del monto). La
//     base también recalcula sola al rechazar un comprobante y baja la línea de
//     un viaje extra cancelado si la cuenta que la trae sigue viva: aquí no
//     cambia nada (solo se lee de nuevo).
//   · tripulante: setVacation({period:'current'|'next', startsOn, endsOn, trips}),
//     cancelVacation(period). myAccount() trae sector, perTripCOP y vacations.
//   · jefe: adminSectorRates(), adminSaveSectorRate(), adminUseSectorRate(),
//     adminSetSector(), adminSetVacation(), adminCancelVacation(), adminBalance(mes).
//   · reglas (las valida la base): el tripulante no cambia un cobro vencido ni
//     declara menos viajes de los que ya hizo; «nada que pagar» se salda solo en
//     $0 (pago automático) y solo el jefe lo reabre.
//
// IIFE; solo exporta window.ApiCobro. `window.sb` se lee en cada llamada (no al
// cargar), así el archivo se puede evaluar antes de que exista el cliente.
(function () {
  'use strict';

  const BUCKET = 'payment-proofs';
  const PAUSE_CODE = 'RB402';
  // El texto fijo de la base (guard_billing_pause, 0090). Si cambia allá, cambia aquí.
  const PAUSE_MESSAGE = 'Tus reservas están pausadas por un cobro pendiente. Tus viajes ya confirmados siguen en pie.';
  // CB_REASONS del diseño (cobro-engine.jsx), tal cual. La base los valida.
  const REASONS = Object.freeze(['No se lee el comprobante', 'El monto no coincide',
    'No es a la cuenta de Rendio', 'La fecha es anterior al cobro']);
  // Los avisos que «Requieren acción» en Cb2Notifs.
  const ACTION_KEYS = Object.freeze(['vencido', 'ultimoDia', 'bloqueado', 'rechazado', 'venceHoy']);

  const client = () => {
    const c = window.sb;
    if (!c) throw new Error('Sin conexión con el servidor');
    return c;
  };
  const rpc = async (fn, args) => {
    const { data, error } = await client().rpc(fn, args || {});
    if (error) throw error;
    return data;
  };

  let _last = null;          // última respuesta de myAccount (o null)
  let _lastAt = 0;

  // ==========================================================================
  // Formato (idéntico a cobro-engine.jsx: cbMoney, cbFmt, cbPl)
  // ==========================================================================
  const MES_CORTO = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];
  const MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
    'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const DIA = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  // 'AAAA-MM-DD' → partes, sin pasar por la zona horaria del teléfono.
  const parts = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? { y: +m[1], mo: +m[2], d: +m[3] } : null;
  };
  function money(n) {
    if (n == null || !isFinite(n)) return '';
    return '$' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }
  function fmtDay(iso) {                       // «19 de oct»
    const p = parts(iso); if (!p) return '';
    return p.d + ' de ' + MES_CORTO[p.mo - 1];
  }
  function fmtDayLong(iso) {                   // «lun, 19 de oct»
    const p = parts(iso); if (!p) return '';
    const wd = new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay();
    return DIA[wd] + ', ' + fmtDay(iso);
  }
  function monthName(iso, cap) {               // «octubre» / «Octubre»
    const p = parts(iso); if (!p) return '';
    const s = MES[p.mo - 1];
    return cap ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  }
  function monthLabel(iso) {                   // «Octubre 2026»
    const p = parts(iso); if (!p) return '';
    return monthName(iso, true) + ' ' + p.y;
  }
  const pl = (n, s, p) => n + ' ' + (n === 1 ? s : p);

  // ==========================================================================
  // Estado para las pantallas
  // ==========================================================================

  // El estado que usa el contrato AuxPagos.summary(): la precedencia de cbBanner
  // (en revisión → rechazado sin pausa → estado base).
  function statusOf(cur) {
    if (!cur) return null;
    if (cur.comp === 'review') return 'review';
    if (cur.comp === 'rejected' && !cur.blocked && !cur.paid) return 'rejected';
    return cur.base;
  }

  // La cuenta con la forma de cbSimulate (sim) y CB_CFG (cfg). Los días son
  // índices relativos al corte (día 0), como en el diseño; las fechas reales van
  // aparte en `dates` para no tener que reconstruirlas.
  //   alerts (opcional): filas de alerts() para llenar sim.aux.
  function toSim(account, alerts) {
    const cur = account && account.current;
    if (!cur) return null;
    const i = cur.idx || {};
    const periodStart = cur.periodStart;
    const aux = (alerts || [])
      .filter(a => a.statementId === cur.id || a.statement_id === cur.id)
      .map(a => ({
        key: a.key,
        day: a.dayIndex != null ? a.dayIndex : a.day_index,
        ...(a.payload || {}),
        id: a.id,
        title: a.title, body: a.body, tone: a.tone, createdAt: a.createdAt || a.created_at,
      }))
      .sort((x, y) => (x.day - y.day) || String(x.createdAt || '').localeCompare(String(y.createdAt || '')));
    const sim = {
      paid: !!cur.paid,
      paidDay: cur.paid ? i.paidDay : null,
      review: !!cur.review,
      reviewDay: i.reviewDay != null ? i.reviewDay : null,
      rejected: cur.rejected || null,
      blocked: !!cur.blocked,
      blockedSince: i.blockedSince != null ? i.blockedSince : null,
      today: i.today,
      due: i.due,
      blockDay: i.blockDay,
      base: cur.base,
      comp: cur.comp,
      adminStatus: cur.adminStatus,
      aux,
      adm: [],
      daysToDue: cur.daysToDue,
      daysToBlock: cur.daysToBlock,
    };
    const cfg = {
      plazo: cur.dueDays,
      aviso: cur.noticeDays,
      gracia: cur.graceDays,
      monto: cur.amountDueCOP,
      montoNext: account.amountNextCOP || null,
    };
    const dates = {
      periodStart, periodEnd: cur.periodEnd, nextCut: cur.nextCut,
      due: cur.dueDate, notice: cur.noticeDate, lastGrace: cur.lastGraceDate, block: cur.blockDate,
      paid: cur.paidOn, review: cur.reviewOn, today: cur.today,
      // cbFmt(d) del diseño = fecha del día d contado desde el corte.
      at: (d) => addDays(periodStart, d),
    };
    return { sim, cfg, dates, reference: account.reference, statementId: cur.id };
  }

  function addDays(iso, n) {
    const p = parts(iso); if (!p || n == null) return null;
    const t = new Date(Date.UTC(p.y, p.mo - 1, p.d + n));
    return t.toISOString().slice(0, 10);
  }

  // 0196: ¿es «paga tu primera mensualidad»? (cuenta nueva; lo lanza la base al
  // insertar una reserva, con el mismo código de la pausa y su propio hint).
  function isFirstPaymentError(e) {
    if (!e) return false;
    if (e.hint === 'billing_first_payment') return true;
    return typeof e.message === 'string' && e.message.indexOf('Para pedir tu primer traslado') === 0;
  }
  // ¿Este error es la pausa por cobro? (lo lanza la base al insertar una reserva)
  function isPausedError(e) {
    if (!e) return false;
    if (isFirstPaymentError(e)) return false;   // 0196: mismo código, otra hoja
    if (e.code === PAUSE_CODE) return true;
    if (e.hint === 'billing_paused') return true;
    return typeof e.message === 'string' && e.message.indexOf('Tus reservas están pausadas por un cobro pendiente') === 0;
  }

  // ==========================================================================
  // Tripulante
  // ==========================================================================

  // Mi cuenta de cobro o null («Todavía no tienes mensualidad registrada»).
  // Forma: ver aux_billing_my_account (0090). `current` es la cuenta de cobro
  // que manda: la más vieja sin pagar o, si todo está al día, la última.
  async function myAccount() {
    const data = await rpc('aux_billing_my_account');
    let acc = data || null;
    // 0196: la cuenta nueva que todavía no paga su primera mensualidad. Si aún no
    // tiene cuenta de cobro, la base manda la que se le abriría hoy (misma forma);
    // si ya la tiene (envió comprobante), es la de siempre. firstPayment la marca.
    let fs = null;
    try { fs = await firstState(); } catch (_) { fs = _first || null; }
    if (fs && fs.pending === true) {
      const v = fs.account && typeof fs.account === 'object' ? fs.account : null;
      if (!acc) acc = v;
      else if (v && (!acc.current || acc.current.paid)) acc = Object.assign({}, acc, { current: v.current });
      if (acc) acc = Object.assign({}, acc, { firstPayment: true });
    }
    _last = acc;
    _lastAt = Date.now();
    return _last;
  }

  // ── 0196 · Primera mensualidad ────────────────────────────────────────────
  // Una cuenta que nace con el programa encendido no puede pedir traslados hasta
  // que el jefe apruebe su primera mensualidad. La base dice si es el caso
  // (aux_first_payment_state). Quien no debe, no vuelve a deber: se pregunta una
  // vez por sesión; quien debe, cada vez que se lee la cuenta. Con una base sin
  // 0196 (la función no existe) nadie debe nada.
  let _first;                 // undefined = no se sabe · objeto = lo último que dijo la base
  let _firstDone = false;
  const noFn = (e) => !!e && (e.code === 'PGRST202' || e.code === '42883' || /could not find the function|does not exist/i.test(e.message || ''));
  async function firstState(o) {
    if (_firstDone && !(o && o.force)) return _first;
    let data = null;
    try { data = await rpc('aux_first_payment_state'); }
    catch (e) {
      if (!noFn(e)) throw e;
      data = { pending: false, missing: true };
    }
    _first = data && typeof data === 'object' ? data : { pending: false };
    _firstDone = _first.pending !== true;
    return _first;
  }
  // Lo último que se supo (sin ir a la red): el objeto si DEBE, o null.
  const firstInfo = () => (_first && _first.pending === true ? _first : null);
  const firstPending = () => !!firstInfo();
  // Otra sesión: lo de antes no vale.
  function firstReset() { _first = undefined; _firstDone = false; }
  // Lo último que se leyó, sin ir a la red (null si no hay cuenta o no se ha leído).
  const last = () => _last;
  const lastAt = () => _lastAt;
  // ¿Tiene mensualidad? (para «Incluido en tu mensualidad»). Sin leer aún → false.
  const hasAccount = () => !!_last;

  async function history() {
    const data = await rpc('aux_billing_history');
    return Array.isArray(data) ? data : [];
  }

  // Métodos de pago de mi organización (solo los activos; RLS).
  async function methods() {
    const { data, error } = await client().from('billing_payment_methods')
      .select('id, kind, label, account_type, account_number, holder_name, holder_nit, position')
      .eq('active', true)
      .order('position', { ascending: true })
      .order('created_at', { ascending: true });
    if (error) throw error;
    return (data || []).map(m => ({
      id: m.id, kind: m.kind, label: m.label, accountType: m.account_type || null,
      number: m.account_number, holderName: m.holder_name || null, holderNit: m.holder_nit || null,
    }));
  }

  const alertRow = a => ({
    id: a.id, statementId: a.statement_id, proofId: a.proof_id || null, key: a.key,
    day: a.day, dayIndex: a.day_index, title: a.title, body: a.body, tone: a.tone,
    payload: a.payload || {}, pushed: !!a.pushed, createdAt: a.created_at,
    action: ACTION_KEYS.indexOf(a.key) >= 0,
  });

  // Mis avisos de cobro (el «Centro»), el más nuevo primero.
  async function alerts(opts) {
    const lim = (opts && opts.limit) || 60;
    const { data, error } = await client().from('billing_alerts')
      .select('id, statement_id, proof_id, key, day, day_index, title, body, tone, payload, pushed, created_at')
      .eq('audience', 'aux')
      .order('created_at', { ascending: false })
      .limit(lim);
    if (error) throw error;
    return (data || []).map(alertRow);
  }

  async function markAlertsSeen() { await rpc('aux_billing_mark_seen'); if (_last) _last.unread = 0; }

  // Preferencias de Cb2Me. Los avisos de mora y de pausa siempre llegan (la base).
  async function setPrefs(p) {
    const r = await rpc('aux_billing_set_prefs', {
      p_push: p && p.push != null ? !!p.push : null,
      p_reminder: p && p.reminder != null ? !!p.reminder : null,
    });
    if (_last && r) _last.prefs = r;
    return r;
  }

  const EXT = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
    'image/heic': 'heic', 'image/heif': 'heif', 'application/pdf': 'pdf' };
  const MAX_BYTES = 10 * 1024 * 1024;

  // Sube el comprobante y lo manda a revisión.
  //   file: File/Blob (de <input type=file accept="image/*,application/pdf" capture>)
  //   o: { statementId, viaLabel ('Bancolombia' | 'Nequi' | 'Otro banco' | …), methodId?, declaredAmountCOP? }
  // Devuelve { proofId, statement }. El archivo va a
  //   payment-proofs/{org}/{mi profile id}/{statementId}/{marca}.{ext}
  // OJO: si la subida sale bien y el registro falla, el archivo queda huérfano
  // en el bucket (el cliente no puede borrar ahí, a propósito); reintentar sube
  // otro archivo con otra marca.
  // El archivo del comprobante (del tripulante o, desde 0115, del jefe): foto o
  // PDF de hasta 10 MB. Devuelve la extensión y el tipo con que se sube.
  function proofFile(file) {
    const type = String(file.type || '').toLowerCase();
    const ext = EXT[type] || (/\.([a-z0-9]{2,5})$/i.exec(file.name || '') || [])[1];
    if (!EXT[type] && !/^(jpe?g|png|webp|heic|heif|pdf)$/i.test(ext || '')) {
      throw new Error('El comprobante tiene que ser una foto (JPG, PNG) o un PDF');
    }
    if (file.size != null && file.size > MAX_BYTES) throw new Error('El archivo pesa más de 10 MB');
    // Algunos teléfonos entregan el HEIC o el PDF sin tipo: se deduce de la extensión
    // (el bucket solo acepta imágenes y PDF).
    const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
      heic: 'image/heic', heif: 'image/heif', pdf: 'application/pdf' };
    return { ext: String(ext || 'jpg').toLowerCase(), ctype: type || MIME[String(ext || '').toLowerCase()] || 'image/jpeg' };
  }
  const proofStamp = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);

  async function uploadProof(file, o) {
    o = o || {};
    if (!file) throw new Error('Falta la foto del comprobante');
    if (!o.viaLabel) throw new Error('Falta desde dónde pagaste');
    const { ext, ctype } = proofFile(file);
    // 0196: primera mensualidad. La cuenta de cobro nace aquí, al pagar (corte =
    // hoy): antes de esto no existe nada en cobros. Reintentar da la misma.
    if (!o.statementId && firstPending()) {
      const fo = await rpc('aux_billing_first_open');
      const st = fo && fo.statement;
      if (!st || !st.id) throw new Error('No pudimos abrir tu cuenta de cobro. Intenta de nuevo.');
      o = Object.assign({}, o, { statementId: st.id });
      if (_last) _last = Object.assign({}, _last, { current: st });
    }
    if (!o.statementId) throw new Error('Falta la cuenta de cobro');
    const acc = _last && _last.organizationId ? _last : await myAccount();
    if (!acc) throw new Error('Todavía no tienes mensualidad registrada');
    const { data: s } = await client().auth.getSession();
    const uid = s && s.session && s.session.user && s.session.user.id;
    if (!uid) throw new Error('Tu sesión se cerró: vuelve a entrar');
    const path = [acc.organizationId, uid, o.statementId, proofStamp() + '.' + ext].join('/');
    const up = await client().storage.from(BUCKET)
      .upload(path, file, { contentType: ctype, upsert: false });
    if (up && up.error) throw up.error;
    const r = await rpc('aux_billing_submit_proof', {
      p_statement_id: o.statementId,
      p_storage_path: path,
      p_via_label: o.viaLabel,
      p_method_id: o.methodId || null,
      p_content_type: ctype,
      p_size_bytes: file.size != null ? Math.round(file.size) : null,
      p_declared_amount_cop: o.declaredAmountCOP != null ? Math.round(o.declaredAmountCOP) : null,
    });
    if (_last && r && r.statement && _last.current && _last.current.id === r.statement.id) {
      _last.current = r.statement;
    }
    return r;
  }

  // Enlace temporal para ver un comprobante (el tripulante el suyo, el jefe los de su org).
  async function proofUrl(path, seconds) {
    const { data, error } = await client().storage.from(BUCKET).createSignedUrl(path, seconds || 600);
    if (error) throw error;
    return data && data.signedUrl;
  }
  // 28-oct: el archivo de un comprobante del Balance, que trae quién y cuándo pero no
  // la ruta. El jefe lee los billing_proofs de su org (p_billing_proofs_select_admin).
  async function adminProofFile(auxId, submittedAt) {
    if (!auxId || !submittedAt) return null;
    const { data, error } = await client().from('billing_proofs').select('storage_path, content_type')
      .eq('auxiliar_profile_id', auxId).eq('submitted_at', submittedAt).limit(1);
    if (error) throw error;
    const r = Array.isArray(data) ? data[0] : null;
    return r && r.storage_path ? { path: r.storage_path, contentType: r.content_type || null } : null;
  }

  async function reasons() {
    try { const r = await rpc('billing_reject_reasons'); return Array.isArray(r) && r.length ? r : REASONS.slice(); }
    catch (_) { return REASONS.slice(); }
  }

  // ── Vacaciones (0094) ────────────────────────────────────────────────────
  // En vacaciones el cobro de ese período vale  valor por viaje del sector ×
  // viajes  en vez de la mensualidad. La base valida todo (fechas dentro del
  // cobro, 0 a 200 viajes, cuenta sin pagar ni en revisión, sector con valor por
  // viaje) y recalcula la cuenta de cobro si ya está abierta.
  const PERIODS = Object.freeze(['current', 'next']);
  const isoDay = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
  // El cálculo que se muestra antes de confirmar (el que manda es el de la base).
  function vacationTotal(perTripCOP, trips) {
    const v = Number(perTripCOP), n = Number(trips);
    if (!isFinite(v) || !isFinite(n) || v <= 0 || n < 0) return null;
    return Math.round(v) * Math.round(n);
  }
  function vacArgs(o) {
    o = o || {};
    if (PERIODS.indexOf(o.period) < 0) throw new Error('Elige el cobro: este o el siguiente');
    const trips = Number(o.trips);
    if (!isFinite(trips) || trips < 0 || trips > 200 || Math.round(trips) !== trips) throw new Error('Los viajes van de 0 a 200');
    const s = isoDay(o.startsOn), e = isoDay(o.endsOn);
    if (!s || !e) throw new Error('Faltan las fechas de las vacaciones');
    if (s > e) throw new Error('Revisa las fechas: el regreso no puede ser antes de la salida');
    return { p_period: o.period, p_starts: s, p_ends: e, p_trips: trips };
  }
  // Devuelve { vacation, period, statement }. Deja la cuenta leída al día.
  async function setVacation(o) {
    const r = await rpc('aux_billing_set_vacation', vacArgs(o));
    _lastAt = 0;
    return r;
  }
  async function cancelVacation(period) {
    if (PERIODS.indexOf(period) < 0) throw new Error('Elige el cobro: este o el siguiente');
    const r = await rpc('aux_billing_cancel_vacation', { p_period: period });
    _lastAt = 0;
    return r;
  }

  // ==========================================================================
  // Jefe
  // ==========================================================================
  let _org = null;
  async function myOrg() {
    if (_org) return _org;
    _org = await rpc('current_user_org');
    return _org;
  }

  // Todos los tripulantes de la org, con o sin cuenta. Primero los que tienen
  // comprobante por revisar, luego pausados, en mora, pendientes, al día y sin cuenta.
  // 0139: los externos sin app (los cargó Coordinación) no se cobran: no salen aquí.
  async function adminList() {
    const d = await rpc('admin_billing_list');
    const rows = Array.isArray(d) ? d : [];
    let ext = null;
    try { ext = window.Api && window.Api.listExternalAuxIds ? await window.Api.listExternalAuxIds() : null; } catch (_) { ext = null; }
    return ext && ext.aux && ext.aux.size ? rows.filter((r) => !ext.aux.has(r.auxiliarProfileId)) : rows;
  }
  async function adminDetail(auxId) { return rpc('admin_billing_detail', { p_aux: auxId }); }

  // Guardado completo del formulario. Plazos null = los de la organización.
  // Cambiar monto o plazos NO toca cuentas de cobro ya abiertas (usar adminAdjust).
  async function adminSaveAccount(auxId, f) {
    f = f || {};
    const n = v => (v === '' || v == null ? null : Math.round(Number(v)));
    return rpc('admin_billing_save_account', {
      p_aux: auxId,
      p_amount_cop: n(f.amountCOP),
      p_cut_day: n(f.cutDay),
      p_due_days: n(f.dueDays),
      p_notice_days: n(f.noticeDays),
      p_grace_days: n(f.graceDays),
      p_active: f.active !== false,
      p_amount_next_cop: n(f.amountNextCOP),
      p_starts_on: f.startsOn || null,
    });
  }
  async function adminOpenStatement(auxId, periodStart) {
    return rpc('admin_billing_open_statement', { p_aux: auxId, p_period_start: periodStart || null });
  }
  // Corregir el monto o descontar (p. ej. el canje «3 días de mensualidad» de Puntos).
  async function adminAdjust(statementId, f) {
    f = f || {};
    return rpc('admin_billing_adjust_statement', {
      p_statement_id: statementId,
      p_amount_cop: f.amountCOP != null ? Math.round(f.amountCOP) : null,
      p_discount_cop: f.discountCOP != null ? Math.round(f.discountCOP) : null,
      p_discount_note: f.discountNote != null ? String(f.discountNote) : null,
    });
  }
  async function adminProofs(status) {
    const d = await rpc('admin_billing_proofs', { p_status: status === undefined ? 'review' : status });
    return Array.isArray(d) ? d : [];
  }
  async function adminApprove(proofId) {
    return rpc('admin_billing_review_proof', { p_proof_id: proofId, p_approve: true, p_reason: null });
  }
  // El motivo es obligatorio y tiene que ser uno de REASONS.
  async function adminReject(proofId, reason) {
    if (REASONS.indexOf(reason) < 0) throw new Error('Elige el motivo del rechazo');
    return rpc('admin_billing_review_proof', { p_proof_id: proofId, p_approve: false, p_reason: reason });
  }
  async function adminMarkPaid(statementId, f) {
    f = f || {};
    return rpc('admin_billing_mark_paid', {
      p_statement_id: statementId,
      p_via_label: f.viaLabel || null,
      p_amount_cop: f.amountCOP != null ? Math.round(f.amountCOP) : null,
      p_paid_on: f.paidOn || null,
      p_note: f.note || null,
    });
  }
  // 0115: «Marcar pagado» con el comprobante que sube el jefe. El archivo va a la
  // carpeta del tripulante (payment-proofs/{org}/{su profile id}/{cuenta}/…), así
  // él lo ve en su app como enviado, revisado y aprobado. Sin archivo = adminMarkPaid.
  // OJO: como en uploadProof, si la subida sale y el registro falla, el archivo
  // queda huérfano en el bucket; reintentar sube otro.
  async function adminMarkPaidWithProof(statementId, profileId, file, f) {
    f = f || {};
    if (!file) return adminMarkPaid(statementId, f);
    if (!statementId) throw new Error('Falta la cuenta de cobro');
    if (!profileId) throw new Error('Falta el tripulante');
    const { ext, ctype } = proofFile(file);
    const org = await myOrg();
    if (!org) throw new Error('Tu sesión se cerró: vuelve a entrar');
    const path = [org, profileId, statementId, 'admin-' + proofStamp() + '.' + ext].join('/');
    const up = await client().storage.from(BUCKET)
      .upload(path, file, { contentType: ctype, upsert: false });
    if (up && up.error) throw up.error;
    return rpc('admin_billing_mark_paid_with_proof', {
      p_statement_id: statementId,
      p_storage_path: path,
      p_content_type: ctype,
      p_size_bytes: file.size != null ? Math.round(file.size) : null,
      p_via_label: f.viaLabel || null,
      p_amount_cop: f.amountCOP != null ? Math.round(f.amountCOP) : null,
      p_paid_on: f.paidOn || null,
      p_note: f.note || null,
    });
  }
  // 0115: abrir varias a la vez la cuenta de cobro del corte vigente.
  //   o.fromToday: los días para pagar cuentan desde hoy (si no, desde su corte).
  //   o.notify:    la push «está lista» (por defecto sí).
  // Devuelve { today, opened: [{auxiliarProfileId, name, dueDate, blocked…}], skipped: [{auxiliarProfileId, name, reason}] }.
  async function adminOpenMany(auxIds, o) {
    o = o || {};
    const ids = Array.isArray(auxIds) ? auxIds.filter(Boolean) : [];
    if (!ids.length) throw new Error('Elige al menos un tripulante');
    return rpc('admin_billing_open_statements', { p_auxes: ids, p_from_today: !!o.fromToday, p_notify: o.notify !== false });
  }
  // 0115: «Plazo desde hoy»: misma cuenta de cobro, los días para pagar vuelven a
  // contar desde hoy y se quita la pausa.
  async function adminRestartTerms(statementId) {
    return rpc('admin_billing_restart_terms', { p_statement_id: statementId });
  }

  // 0196: cuentas nuevas que deben su primera mensualidad («por activar») y si el
  // programa está encendido. null = la base no lo trae (sin 0196): no se pinta nada.
  async function adminFirstPayments() {
    let d = null;
    try { d = await rpc('admin_billing_first_payments'); }
    catch (e) { if (noFn(e)) return null; throw e; }
    if (!d || typeof d !== 'object') return null;
    return { enabled: d.enabled === true, pending: (Array.isArray(d.pending) ? d.pending : []).filter(x => x && x.auxiliarProfileId) };
  }
  async function adminFirstSet(on) { return rpc('admin_billing_first_payment_set', { p_enabled: !!on }); }
  // «Dejar pedir sin pagar»: cortesía, o la segunda cuenta de alguien que ya paga.
  async function adminFirstWaive(aux) {
    if (!aux) throw new Error('Falta el tripulante');
    return rpc('admin_billing_first_payment_waive', { p_aux: aux });
  }

  // Configuración de la organización (plazos por defecto, titular y NIT). La
  // mensualidad por defecto ya no se usa (30-sep): ni se lee ni se escribe.
  // 0123: + el día de apertura (early_open_day). Con una base sin 0123 se lee como
  // antes y la pantalla no muestra el campo (hasEarly = false).
  async function adminSettings() {
    const COLS = 'organization_id, due_days, notice_days, grace_days, holder_name, holder_nit, updated_at';
    let hasEarly = true;
    let { data, error } = await client().from('billing_settings').select(COLS + ', early_open_day').maybeSingle();
    if (error && (error.code === '42703' || /early_open_day/.test(error.message || ''))) {
      hasEarly = false;
      ({ data, error } = await client().from('billing_settings').select(COLS).maybeSingle());
    }
    if (error) throw error;
    if (!data) return { exists: false, dueDays: 5, noticeDays: 2, graceDays: 3, holderName: null, holderNit: null, earlyOpenDay: hasEarly ? 21 : null, hasEarly };
    return {
      exists: true, dueDays: data.due_days, noticeDays: data.notice_days,
      graceDays: data.grace_days, holderName: data.holder_name, holderNit: data.holder_nit, updatedAt: data.updated_at,
      earlyOpenDay: hasEarly ? (data.early_open_day != null ? data.early_open_day : null) : null, hasEarly,
    };
  }
  // El upsert solo lleva estas columnas: default_amount_cop se queda como esté.
  async function adminSaveSettings(f) {
    f = f || {};
    const org = await myOrg();
    const n = v => (v === '' || v == null ? null : Math.round(Number(v)));
    const row = {
      organization_id: org,
      due_days: n(f.dueDays) != null ? n(f.dueDays) : 5,
      notice_days: n(f.noticeDays) != null ? n(f.noticeDays) : 2,
      grace_days: n(f.graceDays) != null ? n(f.graceDays) : 3,
      holder_name: f.holderName || null,
      holder_nit: f.holderNit || null,
    };
    // 0123: solo si la pantalla lo manda (la base lo tiene); vacío = apagado.
    if ('earlyOpenDay' in f) row.early_open_day = n(f.earlyOpenDay);
    const { data, error } = await client().from('billing_settings')
      .upsert(row, { onConflict: 'organization_id' }).select().single();
    if (error) throw error;
    return data;
  }

  async function adminMethods() {
    const { data, error } = await client().from('billing_payment_methods')
      .select('id, kind, label, account_type, account_number, holder_name, holder_nit, position, active')
      .order('position', { ascending: true }).order('created_at', { ascending: true });
    if (error) throw error;
    return (data || []).map(m => ({
      id: m.id, kind: m.kind, label: m.label, accountType: m.account_type || null, number: m.account_number,
      holderName: m.holder_name || null, holderNit: m.holder_nit || null, position: m.position, active: m.active,
    }));
  }
  async function adminSaveMethod(m) {
    m = m || {};
    const row = {
      kind: m.kind || 'bank', label: m.label, account_type: m.accountType || null, account_number: m.number,
      holder_name: m.holderName || null, holder_nit: m.holderNit || null,
      position: m.position != null ? m.position : 0, active: m.active !== false,
    };
    let q;
    if (m.id) q = client().from('billing_payment_methods').update(row).eq('id', m.id);
    else q = client().from('billing_payment_methods').insert({ ...row, organization_id: await myOrg() });
    const { data, error } = await q.select().single();
    if (error) throw error;
    return data;
  }
  async function adminSetMethodActive(id, active) {
    const { error } = await client().from('billing_payment_methods').update({ active: !!active }).eq('id', id);
    if (error) throw error;
  }
  async function adminDeleteMethod(id) {
    const { error } = await client().from('billing_payment_methods').delete().eq('id', id);
    if (error) throw error;
  }

  // Avisos del jefe (Centro): comprobantes por revisar, mora y bloqueos.
  async function adminAlerts(opts) {
    const lim = (opts && opts.limit) || 60;
    const { data, error } = await client().from('billing_alerts')
      .select('id, auxiliar_profile_id, statement_id, proof_id, key, day, day_index, title, body, tone, payload, pushed, created_at')
      .eq('audience', 'admin')
      .order('created_at', { ascending: false })
      .limit(lim);
    if (error) throw error;
    return (data || []).map(a => ({ ...alertRow(a), auxiliarProfileId: a.auxiliar_profile_id }));
  }

  // ── Tarifas por sector, sector a mano, vacaciones y balance (0094) ───────
  // { sectors: [{sector, rateId, monthlyCOP, perTripCOP, polygon (0109), fromResidences,
  //   residences, crew, crewManual, crewOwn}], crewWithoutSector, crewTotal }
  async function adminSectorRates() {
    const d = await rpc('admin_billing_sector_rates');
    return d && typeof d === 'object' ? d : { sectors: [], crewWithoutSector: 0, crewTotal: 0 };
  }
  // Los dos vacíos = se borra la tarifa del sector.
  async function adminSaveSectorRate(sector, f) {
    f = f || {};
    const n = v => (v === '' || v == null ? null : Math.round(Number(v)));
    if (!String(sector || '').trim()) throw new Error('Falta el nombre del sector');
    return rpc('admin_billing_save_sector_rate', {
      p_sector: String(sector).trim(), p_monthly_cop: n(f.monthlyCOP), p_per_trip_cop: n(f.perTripCOP),
    });
  }
  // «Que paguen la del sector»: quita el valor propio a todos los de ese sector
  // (solo si el sector tiene mensualidad; rige desde el próximo corte).
  // Devuelve { sector, monthlyCOP, cleared }.
  async function adminUseSectorRate(sector) {
    if (!String(sector || '').trim()) throw new Error('Falta el nombre del sector');
    return rpc('admin_billing_use_sector_rate', { p_sector: String(sector).trim() });
  }
  // ── Sectores de cobro dibujados (0109) ────────────────────────────────────
  // Dibujar crea el sector si no existe (sin valores). polygon = [[lat, lng], …];
  // null borra el dibujo (y el sector, si tampoco tiene valores).
  async function adminSectorShape(sector, polygon) {
    if (!String(sector || '').trim()) throw new Error('Falta el nombre del sector');
    return rpc('admin_billing_sector_shape', { p_sector: String(sector).trim(), p_polygon: polygon || null });
  }
  // Se llevan la tarifa, el dibujo y a quienes lo tenían a mano. → { sector, manualMoved }
  async function adminSectorRename(oldName, newName) {
    if (!String(newName || '').trim()) throw new Error('Escribe el nombre del sector');
    return rpc('admin_billing_sector_rename', { p_old: String(oldName || '').trim(), p_new: String(newName).trim() });
  }
  // Se van la tarifa y el dibujo; quien lo tenía a mano vuelve a «el de donde vive».
  // → { sector, manualCleared }
  async function adminSectorDelete(sector) {
    if (!String(sector || '').trim()) throw new Error('Falta el nombre del sector');
    return rpc('admin_billing_sector_delete', { p_sector: String(sector).trim() });
  }
  // Sector a mano en la cuenta del tripulante ('' o null = el de su residencia).
  async function adminSetSector(auxId, sector) {
    return rpc('admin_billing_set_sector', { p_aux: auxId, p_sector: sector == null ? null : String(sector).trim() || null });
  }
  async function adminSetVacation(auxId, o) {
    return rpc('admin_billing_set_vacation', Object.assign({ p_aux: auxId }, vacArgs(o)));
  }
  async function adminCancelVacation(auxId, period) {
    if (PERIODS.indexOf(period) < 0) throw new Error('Elige el cobro: este o el siguiente');
    return rpc('admin_billing_cancel_vacation', { p_aux: auxId, p_period: period });
  }
  // Balance de un mes ('AAAA-MM' o 'AAAA-MM-DD'; vacío = el mes de hoy en Bogotá).
  // Cada fila trae tripsDeclared · tripsBooked · tripsBilled, extraBilledCOP,
  // extraPendingCOP y extrasIncludedCOP; totals los suma; withoutValue = cuentas
  // activas sin valor (ni propio ni del sector).
  async function adminBalance(month) {
    const m = /^(\d{4})-(\d{2})/.exec(String(month || ''));
    return rpc('admin_billing_balance', { p_month: m ? m[1] + '-' + m[2] + '-01' : null });
  }

  // ── Finanzas (0195, 6-dic-2026): el mismo balance, solo para mirar ───────
  // El perfil finanzas no puede llamar admin_billing_balance (es del jefe). La
  // base le entrega LA MISMA respuesta, de su organización, con esta función. Los
  // archivos los abre con adminProofFile + proofUrl (enlace firmado): la base le
  // deja leer los comprobantes de su organización y nada más.
  async function finanzasBalance(month) {
    const m = /^(\d{4})-(\d{2})/.exec(String(month || ''));
    return rpc('finanzas_billing_balance', { p_month: m ? m[1] + '-' + m[2] + '-01' : null });
  }

  // ¿Cuándo corrió el reloj diario por última vez? null = nunca (decirlo, no esconderlo).
  async function adminLastRun() {
    const { data, error } = await client().from('billing_job_runs')
      .select('run_on, ran_at, opened, alerts, paused').order('run_on', { ascending: false }).limit(1);
    if (error) throw error;
    const r = data && data[0];
    return r ? { runOn: r.run_on, ranAt: r.ran_at, opened: r.opened, alerts: r.alerts, paused: r.paused } : null;
  }

  window.ApiCobro = {
    // constantes
    BUCKET, PAUSE_CODE, PAUSE_MESSAGE, REASONS, ACTION_KEYS,
    // formato (cbMoney / cbFmt / cbPl)
    money, fmtDay, fmtDayLong, monthName, monthLabel, pl, addDays,
    // estado
    statusOf, toSim, isPausedError, isFirstPaymentError,
    // tripulante
    myAccount, last, lastAt, hasAccount, history, methods, alerts, markAlertsSeen, setPrefs,
    uploadProof, proofUrl, reasons,
    // primera mensualidad (0196)
    firstState, firstInfo, firstPending, firstReset,
    // vacaciones (0094)
    PERIODS, vacationTotal, setVacation, cancelVacation,
    // jefe
    adminList, adminDetail, adminSaveAccount, adminOpenStatement, adminAdjust,
    adminProofs, adminApprove, adminReject, adminMarkPaid, adminProofFile,
    // jefe (0115)
    adminMarkPaidWithProof, adminOpenMany, adminRestartTerms,
    adminSettings, adminSaveSettings, adminMethods, adminSaveMethod, adminSetMethodActive, adminDeleteMethod,
    adminAlerts, adminLastRun,
    // jefe (0196)
    adminFirstPayments, adminFirstSet, adminFirstWaive,
    // jefe (0094)
    adminSectorRates, adminSaveSectorRate, adminUseSectorRate, adminSectorShape, adminSectorRename, adminSectorDelete, adminSetSector, adminSetVacation, adminCancelVacation, adminBalance,
    // finanzas (0195): solo lectura
    finanzasBalance,
  };
})();
