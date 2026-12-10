// admin-cobro.js — Admin › Rutas › Equipo › Cuentas de cobro (Facturario, 0090).
// Rediseño del auxiliar (27-sep-2026), paquete P12b. Habla con la base por
// window.ApiCobro (api-cobro.js, P12a).
//
// QUÉ ES. La mensualidad de cada tripulante, del lado del jefe (AJUSTES §5):
//   · la lista de tripulantes de la organización con el estado de su cuenta de
//     cobro (por revisar, pausado, en mora, pendiente, al día, sin cuenta);
//   · los comprobantes por revisar, con la imagen (enlace firmado del bucket
//     PRIVADO payment-proofs), para aprobar o rechazar con un motivo de la lista
//     fija (CB_REASONS);
//   · editar la cuenta de un tripulante (monto, día de corte, plazos que pisan los
//     de la organización, monto desde el próximo mes, activa), abrir su cuenta de
//     cobro, corregirla o descontarle (el canje de Puntos pasa por aquí) y
//     «marcar pagado» (efectivo, transferencia que llegó sin comprobante…);
//   · los métodos de pago que ve el tripulante (banco, tipo, número, titular, NIT,
//     Nequi) y los valores por defecto de la organización.
//
// Las reglas (corte → aviso → vence → vencido → último día → pausa) viven en la
// base y las corre un reloj diario a las 7:00 a. m. Si ese reloj nunca corrió,
// la pantalla lo DICE (no es lo mismo que «todo al día»).
//
// Nada inventado: sin monto cargado la cuenta dice que falta; sin métodos, que el
// tripulante no ve a dónde pagar.
//
// 0094 (pedido de la dueña, 29-sep-2026):
//   · «Tarifas por sector» (panel junto a Métodos de pago y Valores por defecto):
//     mensualidad y valor por viaje (vacaciones) de cada sector de las residencias
//     de la organización, más los que ya tienen tarifa o se pusieron a mano, con
//     cuántos tripulantes caen en cada uno y cuántos no tienen sector.
//   · En la cuenta de cada tripulante: su sector (de su residencia o a mano) y el
//     «Valor propio»: vacío = el del sector (30-sep: ya no hay mensualidad por defecto).
//   · Vacaciones: chip y filtro en la lista; el jefe también las marca o cancela.
//   · «Balance» del mes (vista aparte): totales, por sector, por tripulante (con la
//     marca roja de «reservó más de lo que declaró»), pagos, y «Descargar Excel»
//     (window.ExcelJS, el patrón de admin-balance.js): Resumen, Por tripulante,
//     Por sector y Pagos. Los estados salen de la base (admin_billing_balance).
//
// 30-sep (respuestas de la dueña):
//   · «Todos tienen su propio valor»: la mensualidad es el valor propio → la del
//     sector. La de la organización ya no existe (el panel «Valores por defecto»
//     queda con los plazos y el titular). Sin valor no se abre cobro: chip «Sin
//     valor», su filtro, y en el Balance «N tripulantes sin valor cargado». En el
//     editor, «Valor propio» es el campo principal; vacío = la del sector.
//   · «Si reserva más viajes de los que declaró, se le cobra la diferencia»: la
//     base recalcula sola (o deja un cargo pendiente para el próximo cobro). Aquí
//     se pinta: chips «Extra pendiente» / «Incluye extra», en Vacaciones e
//     Historial declarados · reservados · cobrados · extra, y en el Balance y el
//     Excel las columnas Declarados · Reservados · Cobrados · Extra cobrado ·
//     Extra pendiente (la marca roja ahora es «tiene extra» y dice cuánto).
//
// 12-oct-2026 (0103): el TRASLADO PRIVADO aprobado se cobra en la cuenta de cobro.
// La base lo trae como una línea más de `extras` (kind 'private', «Traslado
// privado · 24 de oct · $50.000»), ya sumada al monto; lo que aún no entra en
// ninguna cuenta viene en extrasPending.private. Aquí: chips «Privado» /
// «Privado pendiente» en la lista, la línea en el Historial, el aviso de los
// pendientes, y en el Balance y su Excel «Traslados privados» aparte de los
// viajes extra de vacaciones.
//
// 22-oct-2026 (0115, notas de voz de la dueña): en producción el reloj diario no
// corría y las cuentas de octubre no se abrieron solas.
//   · «Abrir varias»: casillas por fila, filtro por día de corte, «marcar todos los
//     de esta lista», días para pagar desde hoy o desde su corte (avisa cuántas
//     quedarían vencidas/pausadas con la fecha del corte) y si avisar por push. La
//     base dice a quién no se le abrió y por qué.
//   · «Abrir cuenta de cobro» de una fila: si con la fecha de su corte quedaría
//     vencida, pregunta y la abre con los días desde hoy (antes la dejaba pausada).
//     También sale cuando ya pagó la anterior y la de su corte no se abrió.
//   · «Plazo desde hoy» en una vencida o pausada: misma cuenta, vuelve a contar.
//   · «Marcar pagado» con «Comprobante (opcional)»: el archivo va a la carpeta del
//     tripulante y en su app sale enviado → revisado → aprobado.
//
// 25-oct-2026 (0123, nota de voz de la dueña): «el 21 el sistema abre las cuentas
// de todos, pero a cada uno le cuenta los días de vencimiento desde su corte».
//   · El botón «Abrir» abre la que le toca (la base dice cuál: openCut/openEarly):
//     la de su corte, o desde el día de apertura (el 21) la del próximo corte POR
//     ADELANTADO, sin vencer ni pausar. Ya no abre octubre a quien cobra desde
//     noviembre (eso era «la del mes pasado queda vencida»).
//   · La anticipada se ve en la lista con «Por adelantado»; se puede marcar pagada.
//   · «Valores por defecto» › «Día de apertura» (vacío = cada uno en su corte).
//
// Contrato con core.js: window.renderCobro() al entrar a la pestaña y
// window.stopCobroTimer() al salir (core.setTab los llama con typeof). La entrada
// «Cuentas de cobro» de la consola aparece sola cuando renderCobro existe.
//
// Enlace profundo #/cobro?aux=<auxiliar_profile_id> (la URL de las push del jefe,
// 0090): core.applyDeepLink no lo conoce, así que este módulo lo resuelve (en
// hashchange y, en frío, cuando core termina de entrar), igual que Coordinación.
(function () {
  'use strict';

  const CB_POLL_MS = 30000;   // comprobantes nuevos mientras la pestaña está abierta

  const cb = {
    list: undefined,          // undefined = nunca cargó · null = falló · []
    proofs: undefined,
    settings: undefined,
    methods: undefined,
    lastRun: undefined,       // undefined = no se sabe · null = nunca corrió
    first: undefined,         // 0196: undefined = no se sabe · null = la base no lo trae · {enabled, ids:Set}
    loading: false,
    filter: 'todos',
    q: '',
    open: null,               // auxiliarProfileId con el editor abierto
    mode: null,               // 'edit' | 'paid' | 'adjust' | 'hist'
    form: {},                 // valores del formulario abierto
    detail: {},               // auxId → admin_billing_detail
    rejecting: null,          // proofId con los motivos abiertos
    reason: null,
    panel: null,              // 'methods' | 'settings' | null
    mform: null,              // método en edición (nuevo: {})
    sform: null,              // valores por defecto en edición
    urls: {},                 // proofId → {url, at} | {err:true, at}
    signed: {},               // 28-oct: ruta del archivo → {url, at} (lo último firmado, para abrir sin volver a firmar)
    busy: null,
    poll: null,
    bound: false,
    pendingAux: null,
    // 0109: sectores de cobro dibujados (el mapa es el de mapa-zonas.js).
    zmapa: null,              // crearMapaZonas; su elemento se vuelve a poner tras cada paint()
    zres: undefined,          // conjuntos del catálogo, para pintarlos en el mapa
    zren: null,               // llave del sector que se está renombrando
    zrenVal: '',
    sig: '',
    // 0094
    view: 'cuentas',          // 'cuentas' | 'balance'
    rates: undefined,         // admin_billing_sector_rates (undefined = no cargó · null = falló)
    rform: {},                // clave del sector → {monthlyCOP, perTripCOP} en edición
    rnew: { sector: '', monthlyCOP: '', perTripCOP: '' },
    bal: undefined,           // admin_billing_balance del mes (undefined = no cargó · null = falló)
    balMonth: null,           // 'AAAA-MM' (null = el de hoy)
    balLoading: false,
    xlsx: null,               // último Excel generado {file, buf} (para pruebas)
    // 0115
    sel: null,                // «Abrir varias»: null = apagado · {ids:Set, cut:'todos'|n, fromToday, notify}
    selRes: null,             // lo que respondió la base al abrir varias ({opened, skipped})
    file: null,               // comprobante que adjunta el jefe en «Marcar pagado» (File)
  };

  // ── utilidades ───────────────────────────────────────────────────────────
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const say = (m) => { if (typeof window.toast === 'function') window.toast(m); };
  const api = () => (window.ApiCobro && typeof window.ApiCobro === 'object') ? window.ApiCobro : null;
  const root = () => document.getElementById('cobro-ui');
  const isObj = (v) => !!v && typeof v === 'object' && typeof v.then !== 'function' && !Array.isArray(v);
  const num = (v) => (v == null || v === '' || !isFinite(Number(v)) ? null : Number(v));
  const digits = (v) => { const s = String(v == null ? '' : v).replace(/[^\d]/g, ''); return s ? Number(s) : null; };
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const hoyISO = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });

  // Formato del facturario (cobro-engine: cbMoney / cbFmt), propio para no
  // depender de que ApiCobro esté cargado.
  const MC = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];
  const MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const parts = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? { y: +m[1], mo: +m[2], d: +m[3] } : null; };
  const money = (n) => (n == null || !isFinite(n) ? '—' : '$' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'));
  const fmtDay = (iso) => { const p = parts(iso); return p ? p.d + ' de ' + MC[p.mo - 1] : '—'; };
  const monthLabel = (iso) => { const p = parts(iso); if (!p) return ''; const s = MES[p.mo - 1]; return s.charAt(0).toUpperCase() + s.slice(1) + ' ' + p.y; };
  const pl = (n, s, p) => n + ' ' + (n === 1 ? s : p);
  const icon = (id) => '<svg class="icon"><use href="#' + id + '"/></svg>';
  const REASONS = () => {
    const a = api();
    return a && Array.isArray(a.REASONS) && a.REASONS.length ? a.REASONS.slice()
      : ['No se lee el comprobante', 'El monto no coincide', 'No es a la cuenta de Rendio', 'La fecha es anterior al cobro'];
  };

  // Estado de una fila (la precedencia de la base: por revisar primero).
  const TONES = {
    review: ['Por revisar', 'info'], bloqueado: ['Pausado', 'block'], vencido: ['En mora', 'error'],
    venceHoy: ['Vence hoy', 'warn'], porVencer: ['Por vencer', 'warn'], pendiente: ['Pendiente', 'neutral'],
    pagado: ['Al día', 'ok'], rejected: ['Rechazado', 'error'], sinCuenta: ['Sin cuenta', 'muted'],
    sinCorte: ['Sin cuenta de cobro abierta', 'muted'], inactiva: ['Cuenta apagada', 'muted'],
  };
  // Sin valor (30-sep): cuenta activa sin valor propio ni mensualidad de su
  // sector → la base no le abre cobro. Lo dice la base (noValue; quien solo
  // tiene un valor «desde el próximo corte» no cuenta); con una base vieja, sin
  // monto efectivo.
  function noValue(r) {
    const acc = isObj(r && r.account) ? r.account : null;
    if (!acc || acc.active === false) return false;
    return typeof acc.noValue === 'boolean' ? acc.noValue : acc.effectiveAmountCOP == null;
  }
  // Viajes extra de vacaciones (30-sep): lo que entra en su próximo cobro y lo
  // que su cuenta abierta ya trae de un cobro anterior.
  const pendOf = (r) => (r && isObj(r.extrasPending) ? (num(r.extrasPending.amountCOP) || 0) : 0);
  // 0103: las líneas de la cuenta abierta separadas por tipo (vacaciones / privado).
  const curExtras = (r) => (r && isObj(r.current) && Array.isArray(r.current.extras) ? r.current.extras.filter(isObj) : []);
  const sumAmt = (xs) => xs.reduce((a, x) => a + (num(x.amountCOP) || 0), 0);
  const incOf = (r) => {
    if (!(r && isObj(r.current))) return 0;
    const xs = curExtras(r);
    return xs.length ? sumAmt(xs.filter(x => x.kind !== 'private')) : (num(r.current.extrasCOP) || 0);
  };
  const privIncOf = (r) => sumAmt(curExtras(r).filter(x => x.kind === 'private'));
  const privPendOf = (r) => (r && isObj(r.extrasPending) && isObj(r.extrasPending.private) ? (num(r.extrasPending.private.amountCOP) || 0) : 0);
  function stateOf(r) {
    const acc = isObj(r.account) ? r.account : null;
    const cur = isObj(r.current) ? r.current : null;
    if (!acc) return 'sinCuenta';
    if (acc.active === false) return 'inactiva';
    if (r.proofInReview || (cur && cur.comp === 'review')) return 'review';
    if (!cur) return 'sinCorte';
    if (cur.blocked) return 'bloqueado';
    if (cur.comp === 'rejected' && !cur.paid) return 'rejected';
    return cur.base || 'pendiente';
  }
  // Vacaciones de una fila (0094): {cur, next}, cada uno el período de
  // billing_vac_period_json ({periodStart, periodEnd, canChange, why, tripsBooked, vacation}).
  function vacOfRow(r) {
    const v = r && isObj(r.vacation) ? r.vacation : null;
    return { cur: v && isObj(v.current) ? v.current : null, next: v && isObj(v.next) ? v.next : null };
  }
  const hasVac = (p) => !!(p && isObj(p.vacation));
  // Permiso del JEFE (0094): adminCanChange / adminWhy si la base los trae (el
  // jefe sí cambia un cobro vencido y reabre el que quedó saldado solo en $0);
  // si no, los del tripulante.
  const admCan = (p) => !!p && (typeof p.adminCanChange === 'boolean' ? p.adminCanChange : !!p.canChange);
  const admWhy = (p) => (p ? ('adminWhy' in p ? p.adminWhy : p.why) : null);
  // ¿Este cobro es de vacaciones? Las activas, o la foto de la cuenta abierta
  // (vacaciones canceladas con la cuenta ya pagada: se cobró así y así se dice).
  function vacNow(r) {
    const v = vacOfRow(r);
    if (hasVac(v.cur)) return true;
    const c = isObj(r.current) ? r.current : null;
    return !!(c && c.modality === 'vacaciones' && v.cur && c.periodStart === v.cur.periodStart);
  }
  const FILTERS = [
    ['todos', 'Todos', () => true],
    ['revisar', 'Por revisar', (s) => s === 'review'],
    ['pausados', 'Pausados', (s, r) => s === 'bloqueado' || !!(r.account && r.account.paused)],
    ['mora', 'En mora', (s) => s === 'vencido' || s === 'rejected'],
    ['pendientes', 'Pendientes', (s) => s === 'pendiente' || s === 'porVencer' || s === 'venceHoy'],
    ['aldia', 'Al día', (s) => s === 'pagado'],
    ['vacaciones', 'Vacaciones', (s, r) => vacNow(r) || hasVac(vacOfRow(r).next)],
    ['sinvalor', 'Sin valor', (s, r) => noValue(r)],
    ['sincuenta', 'Sin cuenta', (s) => s === 'sinCuenta' || s === 'sinCorte' || s === 'inactiva'],
  ];
  const VAC_WHY = {
    paid: 'Ese cobro ya está pagado: sus vacaciones ya no cambian el monto.',
    review: 'Hay un comprobante en revisión en ese cobro: apruébalo o recházalo primero.',
    notStarted: 'Ese cobro todavía no corre (la cuenta cobra desde más adelante).',
    inactive: 'La cuenta está apagada.',
  };

  // Sectores y tarifas conocidos (del panel de tarifas si ya cargó; si no, de la lista).
  const skey = (s) => norm(s).trim();
  function knownSectors() {
    const out = new Map();
    const add = (s) => { const k = skey(s); if (k && !out.has(k)) out.set(k, String(s).trim()); };
    if (isObj(cb.rates) && Array.isArray(cb.rates.sectors)) cb.rates.sectors.forEach(x => isObj(x) && add(x.sector));
    (cb.list || []).forEach(r => { if (r && r.sector) add(r.sector); });
    return [...out.values()].sort((a, b) => a.localeCompare(b, 'es'));
  }
  function rateFor(sector) {
    const k = skey(sector); if (!k) return null;
    if (isObj(cb.rates) && Array.isArray(cb.rates.sectors)) {
      const x = cb.rates.sectors.find(y => isObj(y) && skey(y.sector) === k);
      return x ? { monthlyCOP: num(x.monthlyCOP), perTripCOP: num(x.perTripCOP) } : null;
    }
    const r = (cb.list || []).find(y => y && y.sector && skey(y.sector) === k && isObj(y.sectorRate));
    return r ? { monthlyCOP: num(r.sectorRate.monthlyCOP), perTripCOP: num(r.sectorRate.perTripCOP) } : null;
  }
  const vacLine = (v) => pl(num(v.trips) || 0, 'viaje', 'viajes') + ' × ' + money(num(v.perTripCOP)) + ' = ' + money(num(v.totalCOP));
  // «Declarados 3 · Reservados 5 · Cobrados 5 · Extra pendiente $20.000» de un
  // período (billing_vac_period_json): solo lo que la base trae.
  function vacCounts(p, vac) {
    if (!p) return '';
    const out = [];
    if (vac) out.push('Declarados ' + (num(vac.trips) || 0));
    if (num(p.tripsBooked) != null) out.push('Reservados ' + num(p.tripsBooked));
    if (num(p.tripsBilled) != null) out.push('Cobrados ' + num(p.tripsBilled));
    if (num(p.extraPendingCOP)) out.push('Extra pendiente ' + money(num(p.extraPendingCOP)) + ' (' + pl(num(p.extraPendingTrips) || 0, 'viaje', 'viajes') + ', entra en el próximo cobro)');
    return out.join(' · ');
  }

  // ── 0115: abrir varias y «plazo desde hoy» ───────────────────────────────
  const addDays = (iso, n) => {
    const p = parts(iso); if (!p) return null;
    return new Date(Date.UTC(p.y, p.mo - 1, p.d + n)).toISOString().slice(0, 10);
  };
  // 0123: la base dice qué abre el botón (openCut, openEarly) o por qué no
  // (openReason). Sin esos campos (base vieja), como antes.
  const hasTarget = (acc) => isObj(acc) && 'openCut' in acc;
  const earlyOf = (r) => { const acc = isObj(r.account) ? r.account : null; return !!(hasTarget(acc) && acc.openCut && acc.openEarly); };
  // La cuenta de una fila se abrió antes de su corte y su período no ha empezado.
  const isEarly = (cur) => isObj(cur) && !!cur.periodStart && String(cur.periodStart) > hoyISO();
  const mesOf = (iso) => MES[((parts(iso) || { mo: 1 }).mo) - 1];
  // ¿Se le puede abrir una cuenta de cobro? (la base lo vuelve a revisar y dice
  // por qué no). «Ya la tiene» = su cuenta más reciente es de ese corte o posterior.
  function whyNotOpen(r) {
    const acc = isObj(r.account) ? r.account : null;
    if (!acc) return 'Sin cuenta';
    if (acc.active === false) return 'Cuenta apagada';
    if (noValue(r)) return 'Sin valor';
    if (hasTarget(acc)) return acc.openCut ? null : (acc.openReason || 'No hay cuenta que abrir');
    const cur = isObj(r.current) ? r.current : null;
    // Sin el corte vigente (base vieja): como antes, solo a quien no tiene ninguna.
    if (cur && !acc.currentCut) return 'Ya tiene cuenta de cobro';
    if (cur && String(cur.periodStart) >= String(acc.currentCut)) return 'Ya tiene la del ' + fmtDay(acc.currentCut);
    return null;
  }
  const canOpen = (r) => !whyNotOpen(r);
  // Con la fecha de su corte, ¿cómo quedaría hoy? (mismas cuentas que la base:
  // vence = corte + días para pagar; pausa = vence + gracia + 1).
  function lateOf(r) {
    const acc = isObj(r.account) ? r.account : {};
    // 0123: la que se va a abrir (la anticipada vence en el futuro: nunca «vencida»).
    const cut = hasTarget(acc) && acc.openCut ? acc.openCut : acc.currentCut, hoy = hoyISO();
    const due = addDays(cut, num(acc.effectiveDueDays) != null ? num(acc.effectiveDueDays) : 5);
    const block = addDays(due, (num(acc.effectiveGraceDays) != null ? num(acc.effectiveGraceDays) : 3) + 1);
    return { cut, due, block, vencida: !!due && due < hoy, pausada: !!block && block <= hoy,
      dueFromToday: addDays(hoy, num(acc.effectiveDueDays) != null ? num(acc.effectiveDueDays) : 5) };
  }
  function selRows() {
    const rows = rowsFiltered();
    if (!cb.sel || cb.sel.cut === 'todos') return rows;
    return rows.filter(r => isObj(r.account) && Number(r.account.cutDay) === Number(cb.sel.cut));
  }
  const selPicked = () => (cb.list || []).filter(r => cb.sel && cb.sel.ids.has(r.auxiliarProfileId) && canOpen(r));

  // ── datos ────────────────────────────────────────────────────────────────
  async function tryCall(fn) { try { return { v: await fn() }; } catch (e) { return { e }; } }
  async function loadAll(quiet) {
    const a = api();
    if (!a) { cb.list = null; cb.proofs = null; paint(); return; }
    if (cb.loading) return;
    cb.loading = true;
    if (!quiet) paint();
    const [l, p, r, fp] = await Promise.all([tryCall(() => a.adminList()), tryCall(() => a.adminProofs('review')), tryCall(() => a.adminLastRun()),
      // 0196: cuentas nuevas que deben su primera mensualidad (sin la base o sin permiso: no se pinta nada).
      tryCall(() => (typeof a.adminFirstPayments === 'function' ? a.adminFirstPayments() : null))]);
    cb.loading = false;
    if (!fp.e) cb.first = isObj(fp.v) ? { enabled: fp.v.enabled === true, ids: new Set((fp.v.pending || []).map(x => x.auxiliarProfileId)) } : null;
    else if (cb.first === undefined) cb.first = null;
    if (l.e) { if (!quiet || cb.list === undefined) cb.list = null; }
    else cb.list = Array.isArray(l.v) ? l.v.filter(isObj) : [];
    // 0115: de lo marcado en «Abrir varias», fuera a quien ya no se le puede abrir.
    if (cb.sel && Array.isArray(cb.list)) {
      [...cb.sel.ids].forEach(id => { const r = cb.list.find(x => x.auxiliarProfileId === id); if (!r || !canOpen(r)) cb.sel.ids.delete(id); });
    }
    if (p.e) { if (!quiet || cb.proofs === undefined) cb.proofs = null; }
    else cb.proofs = Array.isArray(p.v) ? p.v.filter(isObj) : [];
    cb.lastRun = r.e ? undefined : (isObj(r.v) ? r.v : null);
    if (cb.pendingAux) focusAux(cb.pendingAux);
    loadUrls();                                     // también sin cambios: renueva los enlaces
    const sig = JSON.stringify([cb.list, cb.proofs, cb.lastRun, cb.first ? [cb.first.enabled, [...cb.first.ids].sort()] : null]);
    if (quiet && sig === cb.sig) return;
    cb.sig = sig;
    // Mientras escribe en un formulario, el sondeo no le borra lo que lleva.
    if (quiet && (cb.open || cb.panel || cb.rejecting || typing())) return;
    paint();
  }
  async function loadPanel() {
    const a = api(); if (!a) return;
    if (cb.panel === 'methods') {
      const r = await tryCall(() => a.adminMethods());
      cb.methods = r.e ? null : (Array.isArray(r.v) ? r.v.filter(isObj) : []);
    } else if (cb.panel === 'settings') {
      const r = await tryCall(() => a.adminSettings());
      cb.settings = r.e ? null : (isObj(r.v) ? r.v : null);
      if (isObj(cb.settings) && !cb.sform) cb.sform = settingsForm(cb.settings);
    } else if (cb.panel === 'rates') {
      await loadRates();
    }
    paint();
  }
  // Tarifas por sector (0094). Sin RPC (base sin 0094) → null: el panel lo dice.
  async function loadRates() {
    const a = api();
    if (!a || typeof a.adminSectorRates !== 'function') { cb.rates = null; return; }
    const r = await tryCall(() => a.adminSectorRates());
    cb.rates = r.e ? null : (isObj(r.v) ? r.v : null);
    // 0109: los conjuntos, para el mapa. Sin ellos el mapa sale igual, sin puntos.
    if (cb.zres === undefined) {
      const z = window.Api && typeof window.Api.listResidencesZones === 'function'
        ? await tryCall(() => window.Api.listResidencesZones()) : { e: true };
      cb.zres = z.e || !Array.isArray(z.v) ? null : z.v;
    }
    cb.rform = {};
    if (isObj(cb.rates) && Array.isArray(cb.rates.sectors)) {
      cb.rates.sectors.filter(isObj).forEach(s => {
        cb.rform[skey(s.sector)] = { monthlyCOP: s.monthlyCOP != null ? String(s.monthlyCOP) : '', perTripCOP: s.perTripCOP != null ? String(s.perTripCOP) : '' };
      });
    }
  }
  // Balance del mes (0094).
  const balMonthNow = () => cb.balMonth || hoyISO().slice(0, 7);
  async function loadBal() {
    const a = api();
    if (!a || typeof a.adminBalance !== 'function') { cb.bal = null; paint(); return; }
    if (cb.balLoading) return;
    cb.balLoading = true;
    const m = balMonthNow();
    paint();
    const r = await tryCall(() => a.adminBalance(m));
    cb.balLoading = false;
    if (m !== balMonthNow()) { loadBal(); return; }       // cambió el mes mientras tanto
    cb.bal = r.e ? null : (isObj(r.v) ? r.v : null);
    if (cb.view === 'balance') paint();
  }
  // Enlaces firmados de los comprobantes por revisar (10 min). 28-oct: se vuelven a
  // firmar a los 8 min mientras la pantalla siga abierta (antes se firmaban una vez y,
  // con Cobro abierto un rato, la foto daba «"exp" claim timestamp check failed»).
  const URL_SECS = 600, URL_RENEW_MS = 8 * 60e3;
  function loadUrls() {
    const a = api(); if (!a || typeof a.proofUrl !== 'function' || !Array.isArray(cb.proofs)) return;
    cb.proofs.forEach(p => {
      if (!p.id || !p.path) return;
      const u0 = cb.urls[p.id];
      if (u0 && (u0.busy || Date.now() - (u0.at || 0) < URL_RENEW_MS)) return;
      // Al renovar sigue la foto de antes hasta que llega el enlace nuevo.
      cb.urls[p.id] = Object.assign({}, u0, { busy: true, loading: !(u0 && u0.url) });
      Promise.resolve().then(() => a.proofUrl(p.path, URL_SECS)).then(u => {
        cb.urls[p.id] = u ? { url: u, at: Date.now() } : { err: true, at: Date.now() };
        if (u) cb.signed[p.path] = cb.urls[p.id];
      }).catch(() => { cb.urls[p.id] = { err: true, at: Date.now() }; }).then(() => paintProofImg(p.id));
    });
  }
  const freshUrl = (u) => !!(u && u.url && Date.now() - (u.at || 0) < URL_RENEW_MS);
  // Historial: firma los archivos de sus comprobantes al abrirlo, así «Ver» es un enlace
  // normal (sin ventanas emergentes).
  function signHist(aux) {
    const a = api(), d = cb.detail[aux];
    if (!a || typeof a.proofUrl !== 'function' || !isObj(d) || !Array.isArray(d.proofs)) return;
    const paths = d.proofs.filter(isObj).map(p => p.path).filter(p => p && !freshUrl(cb.signed[p]));
    if (!paths.length) return;
    Promise.all(paths.map(p => Promise.resolve().then(() => a.proofUrl(p, URL_SECS))
      .then(u => { if (u) cb.signed[p] = { url: u, at: Date.now() }; }).catch(() => {})))
      .then(() => { if (cb.open === aux && cb.mode === 'hist' && !typing()) paint(); });
  }
  // 28-oct: abrir un comprobante cuyo enlace ya venció (o que no lo tiene: el balance)
  // firma uno en ese momento. La ventana se abre YA, con el toque: abierta después de
  // esperar la firma, el navegador la bloquea.
  async function openProof(path, find) {
    const a = api(); if (!a || typeof a.proofUrl !== 'function') return;
    const w = window.open('', '_blank');
    try {
      if (!path && find) { const f = await find(); path = f && f.path; }
      if (!path) throw new Error('sin archivo');
      const u = await a.proofUrl(path, URL_SECS);
      if (!u) throw new Error('sin enlace');
      cb.signed[path] = { url: u, at: Date.now() };
      if (w) { w.opener = null; w.location.href = u; }
      else say('El navegador no dejó abrir el comprobante: permite las ventanas emergentes de Rendio y vuelve a tocarlo');
    } catch (_) {
      if (w) w.close();
      say('No se pudo abrir el comprobante. Revisa tu conexión y reintenta.');
    }
  }
  function typing() {
    const el = document.activeElement;
    const r = root();
    return !!(el && r && r.contains(el) && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  }

  // ── pintura ──────────────────────────────────────────────────────────────
  function rowsFiltered() {
    const f = FILTERS.find(x => x[0] === cb.filter) || FILTERS[0];
    const q = norm(cb.q).trim();
    return (cb.list || []).filter(r => f[2](stateOf(r), r)).filter(r => {
      if (!q) return true;
      const acc = r.account || {};
      return norm([r.name, r.email, r.phone, acc.reference].join(' ')).includes(q);
    });
  }
  function tag(state) {
    const t = TONES[state] || TONES.pendiente;
    return '<span class="cb-tag t-' + t[1] + '">' + esc(t[0]) + '</span>';
  }
  function clockHTML() {
    if (cb.lastRun === undefined) return '';
    if (cb.lastRun === null) {
      return '<div class="cb-note warn">' + icon('i-warn') + '<div><b>El reloj diario todavía no ha corrido.</b>'
        + '<span>Los estados se calculan al abrir esta pantalla, pero mientras el reloj no corra no se abren las cuentas de cobro del mes, no salen los avisos y nadie se pausa solo.</span></div></div>';
    }
    const d = String(cb.lastRun.runOn || '');
    const atras = parts(d) && parts(hoyISO()) ? Math.round((Date.parse(hoyISO()) - Date.parse(d)) / 86400e3) : 0;
    if (atras > 1) {
      return '<div class="cb-note warn">' + icon('i-warn') + '<div><b>El reloj diario no corre desde el ' + esc(fmtDay(d)) + '.</b>'
        + '<span>Sin él no se abren las cuentas del mes, no salen los avisos ni las pausas automáticas.</span></div></div>';
    }
    return '<div class="cb-clock">' + icon('i-clock') + 'Reloj diario: corrió el ' + esc(fmtDay(d))
      + ' · ' + esc(pl(num(cb.lastRun.opened) || 0, 'cuenta abierta', 'cuentas abiertas')) + ', ' + esc(pl(num(cb.lastRun.alerts) || 0, 'aviso', 'avisos'))
      + ', ' + esc(pl(num(cb.lastRun.paused) || 0, 'pausa', 'pausas')) + '</div>';
  }

  function proofsHTML() {
    if (cb.proofs === undefined) return '';
    if (cb.proofs === null) return '<div class="cb-sec"><h2>Comprobantes por revisar</h2><div class="cb-empty"><b>No pudimos cargar los comprobantes.</b><button class="set-btn ghost" data-cb="reload">Reintentar</button></div></div>';
    if (!cb.proofs.length) return '<div class="cb-sec"><h2>Comprobantes por revisar</h2><div class="cb-empty sm"><b>Nada por revisar.</b></div></div>';
    return '<div class="cb-sec"><h2>Comprobantes por revisar <span class="sh-ct">' + cb.proofs.length + '</span></h2><div class="cb-proofs">'
      + cb.proofs.map(proofHTML).join('') + '</div></div>';
  }
  function proofImg(p) {
    const u = cb.urls[p.id];
    const pdf = /pdf/i.test(String(p.contentType || '')) || /\.pdf$/i.test(String(p.path || ''));
    if (!u || u.loading) return '<div class="cb-proof-img">Cargando el archivo…</div>';
    if (u.err) return '<div class="cb-proof-img">No se pudo abrir el archivo.</div>';
    // El toque firma un enlace nuevo (openProof); el href queda para «abrir en otra pestaña».
    const a = '<a href="' + esc(u.url) + '" target="_blank" rel="noopener" data-cb="proof-open" data-path="' + esc(p.path) + '">';
    if (pdf) return '<div class="cb-proof-img">' + a + icon('i-doc') + 'Abrir el PDF</a></div>';
    return '<div class="cb-proof-img">' + a + '<img src="' + esc(u.url) + '" alt="Comprobante de ' + esc(p.name || '') + '"></a></div>';
  }
  // 28-oct: «Ver» de un comprobante ya revisado (historial y balance). Con el enlace
  // firmado a la mano es un enlace normal; sin él, un botón que lo firma al tocarlo.
  function proofLink(attrs, path) {
    const s = path ? cb.signed[path] : null;
    return s && s.url
      ? ' <a class="cb-see" href="' + esc(s.url) + '" target="_blank" rel="noopener" ' + attrs + '>' + icon('i-doc') + 'Ver</a>'
      : ' <button type="button" class="cb-see" ' + attrs + '>' + icon('i-doc') + 'Ver</button>';
  }
  function proofHTML(p) {
    const st = isObj(p.statement) ? p.statement : {};
    const due = num(st.amountDueCOP);
    const decl = num(p.declaredAmountCOP);
    const differs = decl != null && due != null && decl !== due;
    const rej = cb.rejecting === p.id;
    return '<div class="cb-proof" data-proof="' + esc(p.id) + '">'
      + proofImg(p)
      + '<div class="cb-proof-b">'
      + '<div class="cb-proof-h"><b>' + esc(p.name || 'Tripulante') + '</b><span>' + esc([p.reference, monthLabel(st.periodStart)].filter(Boolean).join(' · ')) + '</span></div>'
      + '<div class="cb-kvs">'
      + '<div><span>Cuenta del mes</span><b>' + esc(money(due)) + '</b></div>'
      + '<div><span>Dice que pagó</span><b class="' + (differs ? 'bad' : '') + '">' + esc(decl != null ? money(decl) : '—') + '</b></div>'
      + '<div><span>Pagó por</span><b>' + esc(p.viaLabel || '—') + '</b></div>'
      + '<div><span>Lo envió</span><b>' + esc(fmtDay(p.submittedOn || String(p.submittedAt || '').slice(0, 10))) + '</b></div>'
      + '<div><span>Vence</span><b>' + esc(fmtDay(st.dueDate)) + '</b></div>'
      + '</div>'
      + (st.blocked ? '<div class="cb-mini warn">Tiene las reservas pausadas: al aprobar se reactivan.</div>' : '')
      + (rej
        ? '<div class="cb-reasons"><b>¿Por qué lo rechazas?</b>' + REASONS().map(r => '<label><input type="radio" name="cb-reason" value="' + esc(r) + '"' + (cb.reason === r ? ' checked' : '') + ' data-cbr> ' + esc(r) + '</label>').join('')
          + '<div class="cb-acts"><button class="set-btn danger" data-cb="reject-go" data-id="' + esc(p.id) + '"' + (!cb.reason || cb.busy ? ' disabled' : '') + '>Rechazar</button>'
          + '<button class="set-btn ghost" data-cb="reject-cancel">Cancelar</button></div>'
          + '<span class="cb-mini">La fecha límite no cambia. El tripulante recibe el motivo y puede subir otro.</span></div>'
        : '<div class="cb-acts"><button class="set-btn" data-cb="approve" data-id="' + esc(p.id) + '"' + (cb.busy ? ' disabled' : '') + '>' + icon('i-check') + 'Aprobar</button>'
          + '<button class="set-btn ghost" data-cb="reject" data-id="' + esc(p.id) + '"' + (cb.busy ? ' disabled' : '') + '>Rechazar</button></div>')
      + '</div></div>';
  }
  function paintProofImg(id) {
    const r = root(); if (!r) return;
    const el = r.querySelector('.cb-proof[data-proof="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"] .cb-proof-img');
    const p = (cb.proofs || []).find(x => x.id === id);
    if (el && p) el.outerHTML = proofImg(p);
  }

  // Chip de vacaciones: las de este cobro; si no, «Vacaciones en <mes>» (el siguiente).
  function vacChip(r) {
    const v = vacOfRow(r);
    if (vacNow(r)) return ' <span class="cb-tag t-info" data-cb-chip="vac">Vacaciones</span>';
    if (hasVac(v.next)) return ' <span class="cb-tag t-muted" data-cb-chip="vac-next">Vacaciones en ' + esc(MES[(parts(v.next.periodStart) || { mo: 1 }).mo - 1]) + '</span>';
    return '';
  }
  // «Valor propio» (0094): su cuenta tiene monto propio y por eso NO paga la
  // mensualidad de su sector (las cuentas de 0090 casi todas tienen monto).
  function ownChip(r) {
    const acc = isObj(r.account) ? r.account : null;
    if (!acc || acc.amountSource !== 'own' || acc.sectorMonthlyCOP == null || !r.sector) return '';
    return ' <span class="cb-tag t-muted" data-cb-chip="own" title="' + esc('No paga la del sector ' + r.sector + ' (' + money(num(acc.sectorMonthlyCOP)) + ')') + '">Valor propio</span>';
  }
  // 0123: abierta antes de su corte (el plazo y la notificación empiezan ese día).
  function earlyChip(r) {
    const cur = isObj(r.current) ? r.current : null;
    if (!isEarly(cur)) return '';
    return ' <span class="cb-tag t-info" data-cb-chip="early" title="' + esc('Se abrió antes de su corte: se puede pagar desde ya. Los días para pagar y la notificación empiezan el ' + fmtDay(cur.periodStart) + '.') + '">Por adelantado</span>';
  }
  // «Sin valor» (30-sep): no se le abre cobro hasta que tenga uno.
  // 0196: cuenta nueva que todavía no paga su primera mensualidad (con el programa
  // encendido no puede pedir traslados hasta que se le apruebe el pago).
  const firstDue = (r) => !!(cb.first && cb.first.enabled && r && cb.first.ids.has(r.auxiliarProfileId));
  function firstChip(r) {
    if (!firstDue(r)) return '';
    return ' <span class="cb-tag t-block" data-cb-chip="first" title="Cuenta nueva: no puede pedir traslados hasta que apruebes su primera mensualidad. Su mes empieza el día que paga.">Por activar</span>';
  }
  function noValChip(r) {
    if (!noValue(r)) return '';
    return ' <span class="cb-tag t-warn" data-cb-chip="noval" title="' + esc(r.sector ? 'Sin valor propio y el sector ' + r.sector + ' no tiene mensualidad' : 'Sin valor propio y sin sector con mensualidad') + '">Sin valor</span>';
  }
  // Viajes extra de vacaciones (30-sep): lo pendiente para su próximo cobro y lo
  // que su cuenta abierta ya incluye de un cobro anterior.
  function extraChip(r) {
    const pend = pendOf(r), inc = incOf(r);
    let h = '';
    if (pend) h += ' <span class="cb-tag t-warn" data-cb-chip="extra-pend" title="Viajes de vacaciones de más: entran en su próximo cobro">Extra pendiente ' + esc(money(pend)) + '</span>';
    if (inc) h += ' <span class="cb-tag t-info" data-cb-chip="extra-inc" title="' + esc((curExtras(r).filter(x => x.kind !== 'private').map(x => x.label).filter(Boolean)).join(' · ') || 'Viajes extra de un cobro anterior') + '">Incluye extra ' + esc(money(inc)) + '</span>';
    // 0103: traslados privados aprobados (en su cuenta abierta, o esperando una).
    const pInc = privIncOf(r), pPend = privPendOf(r);
    if (pInc) h += ' <span class="cb-tag t-info" data-cb-chip="priv-inc" title="' + esc(curExtras(r).filter(x => x.kind === 'private').map(x => x.label).filter(Boolean).join(' · ')) + '">Privado ' + esc(money(pInc)) + '</span>';
    if (pPend) h += ' <span class="cb-tag t-muted" data-cb-chip="priv-pend" title="' + esc(((r.extrasPending.private.items || []).filter(isObj).map(x => x.label).filter(Boolean)).join(' · ') + ' · entra en una próxima cuenta de cobro') + '">Privado pendiente ' + esc(money(pPend)) + '</span>';
    return h;
  }
  function rowHTML(r) {
    const st = stateOf(r);
    const acc = isObj(r.account) ? r.account : null;
    const cur = isObj(r.current) ? r.current : null;
    const open = cb.open === r.auxiliarProfileId;
    const amount = cur ? num(cur.amountDueCOP) : acc ? num(acc.effectiveAmountCOP) : null;
    let when = '';
    if (!acc) when = firstDue(r) ? 'Cuenta nueva: aún no paga' : 'Sin mensualidad';
    else if (!cur && noValue(r)) when = 'Sin valor: no se le abre cobro';
    // 0123: lo que dice la base de lo que le toca abrir.
    else if (!cur && hasTarget(acc) && acc.openCut) when = acc.openEarly ? 'La de ' + mesOf(acc.openCut) + ' ya se puede abrir' : 'Su corte del ' + fmtDay(acc.openCut) + ' no se abrió';
    else if (!cur && hasTarget(acc)) when = acc.openReason || 'Sin cuenta de cobro abierta';
    // 0115: su corte de este mes ya debía estar abierto (el reloj no lo abrió) ≠ todavía no le toca.
    else if (!cur && acc.currentCut && acc.active !== false && (!acc.startsOn || String(acc.startsOn) <= String(acc.currentCut))) when = 'Su corte del ' + fmtDay(acc.currentCut) + ' no se abrió';
    else if (!cur) when = acc.nextCut ? 'Primer corte el ' + fmtDay(acc.nextCut) : 'Sin cuenta de cobro abierta';
    else if (cur.paid) when = 'Pagó el ' + fmtDay(cur.paidOn);
    else if (cur.blocked) when = 'Pausado desde el ' + fmtDay(cur.blockedOn || cur.blockDate);
    else when = (isEarly(cur) ? 'Por adelantado · vence el ' : 'Vence el ') + fmtDay(cur.dueDate);
    const acts = [];
    acts.push('<button class="set-btn ghost" data-cb="mode" data-m="edit" data-aux="' + esc(r.auxiliarProfileId) + '">' + (acc ? 'Editar cuenta' : 'Crear cuenta') + '</button>');
    if (cur && !cur.paid) {
      acts.push('<button class="set-btn ghost" data-cb="mode" data-m="paid" data-aux="' + esc(r.auxiliarProfileId) + '">Marcar pagado</button>');
      acts.push('<button class="set-btn ghost" data-cb="mode" data-m="adjust" data-aux="' + esc(r.auxiliarProfileId) + '">Ajustar</button>');
      // 0115: vencida o pausada (p. ej. abierta tarde): los días para pagar vuelven a contar desde hoy.
      if (cur.blocked || (cur.dueDate && String(cur.dueDate) < hoyISO())) {
        acts.push('<button class="set-btn ghost" data-cb="restart" data-aux="' + esc(r.auxiliarProfileId) + '"' + (cb.busy ? ' disabled' : '') + '>Plazo desde hoy</button>');
      }
    }
    // 0115: también cuando ya pagó la anterior y la de su corte no se abrió.
    if (canOpen(r)) acts.push('<button class="set-btn ghost" data-cb="open-st" data-aux="' + esc(r.auxiliarProfileId) + '"' + (cb.busy ? ' disabled' : '') + '>'
      + esc(earlyOf(r) ? 'Abrir la de ' + mesOf(r.account.openCut) + ' (por adelantado)' : 'Abrir cuenta de cobro') + '</button>');
    if (acc && acc.active !== false && isObj(r.vacation)) acts.push('<button class="set-btn ghost" data-cb="mode" data-m="vac" data-aux="' + esc(r.auxiliarProfileId) + '">Vacaciones</button>');
    if (acc) acts.push('<button class="set-btn ghost" data-cb="mode" data-m="hist" data-aux="' + esc(r.auxiliarProfileId) + '">Historial</button>');
    // 0196: cortesía, o la segunda cuenta de alguien que ya paga.
    if (firstDue(r)) acts.push('<button class="set-btn ghost" data-cb="first-waive" data-aux="' + esc(r.auxiliarProfileId) + '"' + (cb.busy ? ' disabled' : '') + '>Dejar pedir sin pagar</button>');
    // Sector: solo si la base ya lo trae (0094); sin él, «Sin sector» sería un invento.
    const sec = 'sector' in r ? (r.sector || 'Sin sector') : null;
    // 0115: eligiendo a quiénes abrirles la cuenta: la casilla (o por qué no) en
    // lugar de los botones, y sin editor abierto.
    if (cb.sel) {
      const no = whyNotOpen(r);
      const on = !no && cb.sel.ids.has(r.auxiliarProfileId);
      const pick = no
        ? '<div class="cb-rowacts cb-pick off"><span>' + esc(no) + '</span></div>'
        : '<div class="cb-rowacts cb-pick"><label><input type="checkbox" data-cbpick="' + esc(r.auxiliarProfileId) + '"' + (on ? ' checked' : '') + '><span>'
          + esc(earlyOf(r) ? 'Abrir la de ' + mesOf(r.account.openCut) + ' (por adelantado)' : 'Abrir') + '</span></label></div>';
      return '<div class="cb-row' + (on ? ' picked' : '') + (no ? ' nope' : '') + '" data-aux="' + esc(r.auxiliarProfileId) + '">'
        + '<div class="cb-main">'
        + '<div class="cb-who"><b>' + esc(r.name || 'Sin nombre') + (r.isActive === false ? ' <span class="cb-tag t-muted">Suspendida</span>' : '') + '</b>'
        + '<span>' + esc([acc && acc.reference, acc && acc.cutDay != null ? 'Corte día ' + acc.cutDay : null, sec].filter(Boolean).join(' · ')) + '</span></div>'
        + '<div class="cb-st">' + tag(st) + earlyChip(r) + firstChip(r) + noValChip(r) + '</div>'
        + '<div class="cb-amt"><b>' + esc(amount != null ? money(amount) : '—') + '</b><span>' + esc(when) + '</span></div>'
        + pick
        + '</div></div>';
    }
    return '<div class="cb-row' + (open ? ' open' : '') + '" data-aux="' + esc(r.auxiliarProfileId) + '">'
      + '<div class="cb-main">'
      + '<div class="cb-who"><b>' + esc(r.name || 'Sin nombre') + (r.isActive === false ? ' <span class="cb-tag t-muted">Suspendida</span>' : '') + '</b>'
      + '<span>' + esc([acc && acc.reference, sec, r.phone || r.email].filter(Boolean).join(' · ')) + '</span></div>'
      + '<div class="cb-st">' + tag(st) + earlyChip(r) + (acc && acc.paused && st !== 'bloqueado' ? ' <span class="cb-tag t-block">Reservas pausadas</span>' : '') + firstChip(r) + vacChip(r) + ownChip(r) + noValChip(r) + extraChip(r) + '</div>'
      + '<div class="cb-amt"><b>' + esc(amount != null ? money(amount) : '—') + '</b><span>' + esc(when) + '</span></div>'
      + '<div class="cb-rowacts">' + acts.join('') + '</div>'
      + '</div>'
      + (open ? editorHTML(r) : '')
      + '</div>';
  }

  // ── editores de una fila ─────────────────────────────────────────────────
  // 0115: lo que dice debajo del campo del comprobante (el input se vacía al repintar).
  const fileHint = () => (cb.file
    ? 'Adjunto: ' + (cb.file.name || 'archivo') + '. El tripulante lo ve en su app como enviado, revisado y aprobado.'
    : 'Foto o PDF. Si lo adjuntas, el tripulante lo ve en su app como enviado, revisado y aprobado.');
  const field = (label, key, o) => {
    o = o || {};
    const v = cb.form[key];
    return '<label class="cb-f' + (o.wide ? ' wide' : '') + '"><span>' + esc(label) + '</span>'
      + '<input class="set-input" data-cbf="' + esc(key) + '" type="' + (o.type || 'text') + '"' + (o.inputmode ? ' inputmode="' + o.inputmode + '"' : '')
      + (o.max ? ' max="' + esc(o.max) + '"' : '') + ' value="' + esc(v == null ? '' : v) + '" placeholder="' + esc(o.ph || '') + '" autocomplete="off">'
      + (o.hint ? '<em>' + esc(o.hint) + '</em>' : '') + '</label>';
  };
  // «Vacío = …» del valor propio: la del sector (el escrito o el de su
  // residencia); sin ella, que escriba su valor (la mensualidad de la
  // organización ya no existe: 30-sep).
  function amtPhOf(r) {
    if (!('sector' in r)) return 'Ej. 180000';
    const secName = String(cb.form.sector || '').trim() || r.residenceSector || null;
    const sr = secName ? rateFor(secName) : null;
    return sr && sr.monthlyCOP != null ? 'Vacío = la del sector ' + secName + ': ' + money(sr.monthlyCOP)
      : secName ? 'El sector ' + secName + ' no tiene mensualidad: escribe su valor'
      : 'Sin sector con mensualidad: escribe su valor';
  }
  // Llegaron las tarifas (o cambió el sector escrito) con el editor abierto: se
  // actualizan en su lugar la lista de sectores y el «vacío = …», sin repintar
  // (no se le borra lo que va escribiendo).
  function patchEditHints() {
    const rt = root(); const r = cb.open && cb.mode === 'edit' ? rowOf(cb.open) : null;
    if (!rt || !r || !('sector' in r)) return;
    const dl = rt.querySelector('.cb-row.open #cb-sectors');
    if (dl) dl.innerHTML = knownSectors().map(s => '<option value="' + esc(s) + '"></option>').join('');
    const inp = rt.querySelector('.cb-row.open [data-cbf="amountCOP"]');
    if (inp) inp.setAttribute('placeholder', amtPhOf(r));
  }
  function editorHTML(r) {
    const acc = isObj(r.account) ? r.account : null;
    const cur = isObj(r.current) ? r.current : null;
    const busy = cb.busy === r.auxiliarProfileId;
    const foot = (label, act, extra) => '<div class="cb-ed-foot">' + (extra || '')
      + '<button class="set-btn ghost" data-cb="close">Cancelar</button>'
      + '<button class="set-btn" data-cb="' + act + '" data-aux="' + esc(r.auxiliarProfileId) + '"' + (busy ? ' disabled' : '') + '>' + esc(label) + '</button></div>';
    if (cb.mode === 'edit') {
      const def = isObj(cb.settings) ? cb.settings : null;
      // El valor de la organización: el de sus ajustes si ya se leyeron; si no, el
      // «efectivo» de la cuenta cuando ella no tiene uno propio (ahí es el de la org).
      const ph = (k, fb) => {
        const own = k.charAt(0).toLowerCase() + k.slice(1);
        if (def && def[own] != null) return 'De la organización: ' + def[own];
        if (acc && acc[own] == null && acc['effective' + k] != null) return 'De la organización: ' + acc['effective' + k];
        return fb;
      };
      // 0094: el sector (de su residencia o a mano) y el valor propio opcional.
      const conSector = 'sector' in r;
      const amtPh = amtPhOf(r);
      const secHint = !conSector ? '' : r.residenceName
        ? 'Vive en ' + r.residenceName + (r.residenceSector ? ' (sector ' + r.residenceSector + ')' : ' (conjunto sin sector)') + '. Vacío = el de su residencia.'
        : r.residenceSector ? 'Vive en casa: el mapa la pone en el sector ' + r.residenceSector + '. Vacío = ese.'
        : 'Vive en casa (sin conjunto): asígnale uno a mano.';
      const secs = conSector ? knownSectors() : [];
      const secM = acc ? num(acc.sectorMonthlyCOP) : null;
      const ownHint = !conSector ? ''
        : acc && acc.amountCOP != null && secM != null && r.sector
          ? 'Tiene valor propio: no paga la del sector ' + r.sector + ' (' + money(secM) + '). Bórralo para que pague la del sector.'
          : 'Lo que paga cada mes. Vacío = la mensualidad de su sector; sin ninguna, no se le abre cobro.';
      return '<div class="cb-ed">'
        + '<p class="cb-ed-t">' + (acc ? 'Cuenta ' + esc(acc.reference || '') : 'Crear la cuenta de cobro de ' + esc(r.name || 'este tripulante')) + '</p>'
        + '<div class="cb-grid">'
        + field(conSector ? 'Valor propio (COP)' : 'Mensualidad (COP)', 'amountCOP', { inputmode: 'numeric', ph: amtPh, hint: ownHint })
        + (conSector
          ? '<label class="cb-f"><span>Sector</span><input class="set-input" data-cbf="sector" list="cb-sectors" value="' + esc(cb.form.sector || '') + '" placeholder="'
            + esc(r.residenceSector ? 'De su residencia: ' + r.residenceSector : 'Sin sector: escribe o elige uno') + '" autocomplete="off">'
            + '<em>' + esc(secHint) + '</em></label>'
            + '<datalist id="cb-sectors">' + secs.map(s => '<option value="' + esc(s) + '"></option>').join('') + '</datalist>'
          : '')
        + field('Día de corte', 'cutDay', { inputmode: 'numeric', ph: acc ? '' : 'El día en que ingresó', hint: '1 a 31. El cobro se genera ese día cada mes.' })
        + field('Días para pagar', 'dueDays', { inputmode: 'numeric', ph: ph('DueDays', 'Los de la organización') })
        + field('Aviso (días antes)', 'noticeDays', { inputmode: 'numeric', ph: ph('NoticeDays', 'Los de la organización') })
        + field('Gracia (días)', 'graceDays', { inputmode: 'numeric', ph: ph('GraceDays', 'Los de la organización') })
        + field('Desde el próximo corte (opcional)', 'amountNextCOP', { inputmode: 'numeric', ph: 'Nuevo monto' })
        + field('Cobra desde', 'startsOn', { type: 'date' })
        + '<label class="cb-f cb-chk"><input type="checkbox" data-cbf="active"' + (cb.form.active !== false ? ' checked' : '') + '><span>Cuenta activa</span></label>'
        + '</div>'
        + '<p class="cb-mini">Los plazos vacíos toman los de la organización. Cambiar el monto, el sector o los plazos NO mueve la cuenta de cobro ya abierta: para eso está «Ajustar».</p>'
        + foot('Guardar cuenta', 'save-acc')
        + '</div>';
    }
    if (cb.mode === 'vac' && acc) return vacEditorHTML(r, foot);
    if (cb.mode === 'paid' && cur) {
      return '<div class="cb-ed">'
        + '<p class="cb-ed-t">Marcar pagada la cuenta de ' + esc(monthLabel(cur.periodStart)) + ' · ' + esc(money(num(cur.amountDueCOP))) + '</p>'
        + '<div class="cb-grid">'
        + field('Medio', 'viaLabel', { ph: 'Efectivo, transferencia…' })
        + field('Monto recibido (COP)', 'amountCOP', { inputmode: 'numeric' })
        + field('Fecha del pago', 'paidOn', { type: 'date', max: hoyISO() })
        + field('Nota (opcional)', 'note', { wide: true })
        // 0115: el comprobante que adjunta el jefe (no si ya hay uno del tripulante en revisión).
        + (r.proofInReview || cur.comp === 'review' ? ''
          : '<label class="cb-f wide"><span>Comprobante (opcional)</span>'
            + '<input class="set-input" type="file" accept="image/*,application/pdf" data-cbfile>'
            + '<em data-cbfile-hint>' + esc(fileHint()) + '</em></label>')
        + '</div>'
        + '<p class="cb-mini">Queda al día' + (cur.blocked ? ' y sus reservas se reactivan' : '') + '. Si tenía un comprobante en revisión, queda aprobado con este pago. Al tripulante le llega el aviso.</p>'
        + foot('Marcar pagado', 'save-paid')
        + '</div>';
    }
    if (cb.mode === 'adjust' && cur) {
      return '<div class="cb-ed">'
        + '<p class="cb-ed-t">Ajustar la cuenta de ' + esc(monthLabel(cur.periodStart)) + '</p>'
        + '<div class="cb-grid">'
        + field('Monto de este mes (COP)', 'amountCOP', { inputmode: 'numeric' })
        + field('Descuento (COP)', 'discountCOP', { inputmode: 'numeric', ph: '0' })
        + field('Motivo del descuento', 'discountNote', { wide: true, ph: 'Ej. canje de Rendio Points: 3 días' })
        + '</div>'
        + '<p class="cb-mini">El tripulante ve el monto con el descuento aplicado. Las fechas no cambian.</p>'
        + (isRefNote(cur.discountNote) ? '<p class="cb-mini" data-cb-refnote><b>Esta cuenta tiene el descuento por referidos</b> (' + esc(cur.discountNote) + '): lo pone el sistema y no se suma con otro. Para cambiarlo, saca los referidos de la cuenta en Equipo › Referidos.</p>' : '')
        + foot('Guardar ajuste', 'save-adjust')
        + '</div>';
    }
    if (cb.mode === 'hist') {
      const d = cb.detail[r.auxiliarProfileId];
      let body;
      if (d === undefined) body = '<div class="cb-empty sm">Cargando…</div>';
      else if (d === null) body = '<div class="cb-empty sm"><b>No pudimos cargar el historial.</b></div>';
      else {
        const sts = Array.isArray(d.statements) ? d.statements.filter(isObj) : [];
        const prs = Array.isArray(d.proofs) ? d.proofs.filter(isObj) : [];
        body = sts.length ? '<table class="cb-hist"><thead><tr><th>Mes</th><th>Monto</th><th>Estado</th><th>Pago</th><th>Comprobantes</th></tr></thead><tbody>'
          + sts.map(s => {
            const ps = prs.filter(p => p.statementId === s.id);
            const stt = s.comp === 'review' ? 'review' : s.blocked ? 'bloqueado' : s.comp === 'rejected' && !s.paid ? 'rejected' : s.base;
            // 30-sep: los viajes extra de un cobro anterior que trae (ya van en el monto).
            const exs = Array.isArray(s.extras) ? s.extras.filter(isObj) : [];
            // Revisión 1-oct: el descuento que puso el jefe se guarda; si el cobro de
            // vacaciones quedó por debajo, se aplica hasta el monto (y vuelve si sube).
            const dReq = num(s.discountRequestedCOP), dApl = num(s.discountCOP);
            const dCut = dReq != null && dApl != null && dReq > dApl ? ' (puso ' + money(dReq) + '; se aplica hasta el monto)' : '';
            return '<tr><td>' + esc(monthLabel(s.periodStart)) + '</td><td>' + esc(money(num(s.amountDueCOP)))
              + (num(s.discountCOP) > 0 ? '<em data-cb-hist-disc>− ' + esc(money(num(s.discountCOP))) + (s.discountNote ? ' · ' + esc(s.discountNote) : '') + esc(dCut) + '</em>' : '')
              + exs.map(x => '<em data-cb-hist-extra>Incluye: ' + esc(x.label || ('Viajes extra: ' + money(num(x.amountCOP)))) + '</em>').join('') + '</td>'
              + '<td>' + tag(stt) + '</td><td>' + (s.paid ? esc(fmtDay(s.paidOn)) + ' · ' + esc(s.paidViaLabel || (s.paidVia === 'manual' ? 'a mano' : 'comprobante')) : '—') + '</td>'
              + '<td>' + (ps.length ? ps.map(p => '<span data-cb-hist-proof>' + esc(p.status === 'approved' ? 'Aprobado' : p.status === 'rejected' ? 'Rechazado: ' + (p.rejectReason || '') : 'En revisión')
                + (p.path ? proofLink('data-cb="proof-open" data-path="' + esc(p.path) + '"', p.path) : '') + '</span>').join('<br>') : '—') + '</td></tr>';
          }).join('') + '</tbody></table>'
          : '<div class="cb-empty sm">Todavía no tiene cuentas de cobro.</div>';
        // Viajes extra de vacaciones que todavía no entran en ninguna cuenta.
        const pendAll = (Array.isArray(d.extraCharges) ? d.extraCharges.filter(isObj) : []).filter(x => x.pending);
        const pend = pendAll.filter(x => x.kind !== 'private');
        // 0103: privados aprobados que esperan cuenta (su mes no ha abierto, o la de su mes ya estaba pagada o vencida).
        const pPend = pendAll.filter(x => x.kind === 'private');
        if (pPend.length) {
          body += '<div class="cb-note" data-cb-hist-ppend>' + icon('i-info') + '<div><b>Privado pendiente para una próxima cuenta: '
            + esc(money(pPend.reduce((a, x) => a + (num(x.amountCOP) || 0), 0))) + '</b>'
            + '<span>' + pPend.map(x => esc(x.label || '')).join(' · ') + '. Aprobado; entra en la cuenta del mes del viaje cuando abra, o en la siguiente si esa ya estaba pagada o vencida.</span></div></div>';
        }
        if (pend.length) {
          body += '<div class="cb-note warn" data-cb-hist-pend>' + icon('i-warn') + '<div><b>Extra pendiente para su próximo cobro: '
            + esc(money(pend.reduce((a, x) => a + (num(x.amountCOP) || 0), 0))) + '</b>'
            + '<span>' + pend.map(x => esc(x.label || '')).join(' · ') + '. Reservó más viajes de los que declaró con ese cobro ya cerrado.</span></div></div>';
        }
      }
      return '<div class="cb-ed">' + body + '<div class="cb-ed-foot"><button class="set-btn ghost" data-cb="close">Cerrar</button></div></div>';
    }
    return '';
  }

  // Vacaciones de un tripulante (0094): las activas de este cobro y del
  // siguiente (con «Cancelar»: el jefe siempre puede) y el formulario para
  // marcarlas con el cálculo en vivo «N viajes × $V = $T».
  function vacPeriodOf(r, k) { const v = vacOfRow(r); return k === 'next' ? v.next : v.cur; }
  function vacCalcText(r) {
    const per = r && isObj(r.sectorRate) ? num(r.sectorRate.perTripCOP) : null;
    const n = digits(cb.form.trips);
    if (per == null || n == null) return '';
    // Se cobra la diferencia: con más reservados que los que escribe, se cobran los reservados.
    const p = vacPeriodOf(r, cb.form.period);
    const booked = p ? num(p.tripsBooked) : null;
    return pl(n, 'viaje', 'viajes') + ' × ' + money(per) + (r.sector ? ' (sector ' + r.sector + ')' : '') + ' = ' + money(per * n)
      + (booked != null && booked > n ? ' · tiene ' + pl(booked, 'viaje reservado', 'viajes reservados') + ': se cobran ' + booked + ' = ' + money(per * booked) : '');
  }
  function vacEditorHTML(r, foot) {
    const aux = r.auxiliarProfileId;
    const v = vacOfRow(r);
    const per = isObj(r.sectorRate) ? num(r.sectorRate.perTripCOP) : null;
    const pSel = vacPeriodOf(r, cb.form.period);
    const lines = [['current', 'Este cobro', v.cur], ['next', 'El siguiente', v.next]].filter(x => !!x[2]).map(([k, lbl, p]) => {
      const vac = isObj(p.vacation) ? p.vacation : null;
      const booked = num(p.tripsBooked);
      const over = vac && booked != null && booked > (num(vac.trips) || 0);
      // Se cobra la diferencia (30-sep): cuánto de más, cobrado o pendiente.
      const xt = num(p.extraTrips) || 0, xc = num(p.extraCOP) || 0;
      const counts = vac ? vacCounts(p, vac) : '';
      return '<div class="cb-method" data-cb-vac="' + k + '"><div><b>' + esc(lbl + ' · ' + fmtDay(p.periodStart) + ' – ' + fmtDay(p.periodEnd)) + '</b>'
        + '<span>' + esc(vac
          ? 'Vacaciones: ' + vacLine(vac) + ' · del ' + fmtDay(vac.startsOn) + ' al ' + fmtDay(vac.endsOn) + (vac.setBy === 'admin' ? ' · las marcó Coordinación' : ' · las marcó el tripulante')
          : 'Mensualidad') + '</span>'
        + (counts ? '<span data-cb-vac-counts>' + esc(counts) + '</span>' : '')
        + (booked != null ? '<span class="' + (over ? 'cb-bad' : '') + '">' + esc(pl(booked, 'viaje reservado', 'viajes reservados') + (over ? ' · más de lo declarado' + (xt && xc ? ': se le cobran ' + pl(xt, 'viaje', 'viajes') + ' de más (' + money(xc) + ')' : '') : '')) + '</span>' : '')
        + '</div>'
        + (vac ? '<button class="set-btn ghost" data-cb="vac-cancel" data-p="' + k + '" data-aux="' + esc(aux) + '"' + (cb.busy ? ' disabled' : '') + '>Cancelar vacaciones</button>' : '')
        + '</div>';
    }).join('');
    let form;
    if (per == null) {
      form = '<div class="cb-note warn">' + icon('i-warn') + '<div><b>' + esc(r.sector ? 'El sector ' + r.sector + ' no tiene valor por viaje.' : 'No tiene sector.') + '</b>'
        + '<span>' + esc(r.sector ? 'Cárgalo en «Tarifas por sector» para poder marcar vacaciones.' : 'Asígnale uno en «Editar cuenta» y carga su valor por viaje en «Tarifas por sector».') + '</span></div></div>';
    } else {
      const p = pSel;
      const why = p && !admCan(p) ? (VAC_WHY[admWhy(p)] || 'Ese cobro ya no se puede cambiar.') : '';
      // Lo que el tripulante no puede y el jefe sí (la base lo avisa en canChange/why).
      const info = !p || why ? ''
        : p.statementZero ? 'Ese cobro quedó saldado solo en $0 (vacaciones sin viajes). Si lo cambias, se reabre con el monto nuevo y hay que pagarlo (si ya pasó la fecha, se pausa).'
        : p.statementOverdue ? 'Ese cobro está vencido: el tripulante ya no lo puede cambiar; tú sí. El monto nuevo corre con las mismas fechas.'
        : num(p.tripsTaken) ? 'Ya hizo ' + pl(num(p.tripsTaken), 'viaje', 'viajes') + ' en ese cobro: el tripulante no puede declarar menos.' : '';
      const opt = (k, lbl) => { const pp = vacPeriodOf(r, k); return pp ? '<option value="' + k + '"' + (cb.form.period === k ? ' selected' : '') + '>' + esc(lbl + ' (desde el ' + fmtDay(pp.periodStart) + ')') + '</option>' : ''; };
      form = '<p class="cb-ed-t">Marcar vacaciones</p>'
        + '<div class="cb-grid">'
        + '<label class="cb-f"><span>Cobro</span><select class="set-input" data-cbf="period">' + opt('current', 'Este cobro') + opt('next', 'El siguiente') + '</select></label>'
        + field('Desde', 'startsOn', { type: 'date' })
        + field('Hasta', 'endsOn', { type: 'date' })
        + field('Viajes que va a tomar', 'trips', { inputmode: 'numeric', hint: '0 a 200. Cada ida o regreso es uno.' })
        + '</div>'
        + '<p class="cb-mini" data-cb-vac-calc>' + esc(vacCalcText(r)) + '</p>'
        + (why ? '<p class="cb-mini warn" data-cb-vac-why>' + esc(why) + '</p>' : '')
        + (info ? '<p class="cb-mini warn" data-cb-vac-info>' + esc(info) + '</p>' : '')
        + '<p class="cb-mini">Ese cobro vale viajes × valor por viaje en vez de la mensualidad. Si ya está abierto, su monto se recalcula; al tripulante le llega el aviso.</p>';
    }
    const busy = cb.busy === aux;
    return '<div class="cb-ed">'
      + '<p class="cb-ed-t">Vacaciones de ' + esc(r.name || 'este tripulante') + '</p>'
      + (lines ? '<div class="cb-methods">' + lines + '</div>' : '')
      + form
      + (per == null
        ? '<div class="cb-ed-foot"><button class="set-btn ghost" data-cb="close">Cerrar</button></div>'
        : '<div class="cb-ed-foot"><button class="set-btn ghost" data-cb="close">Cancelar</button>'
          + '<button class="set-btn" data-cb="save-vac" data-aux="' + esc(aux) + '"' + (busy || (pSel && !admCan(pSel)) ? ' disabled' : '') + '>Marcar vacaciones</button></div>')
      + '</div>';
  }
  // Valores del formulario para un cobro: los de sus vacaciones o los límites del cobro.
  function vacForm(r, k) {
    const p = vacPeriodOf(r, k);
    const vac = p && isObj(p.vacation) ? p.vacation : null;
    if (!p) return { period: k, startsOn: '', endsOn: '', trips: '0' };
    if (vac) return { period: k, startsOn: vac.startsOn || '', endsOn: vac.endsOn || '', trips: String(num(vac.trips) || 0) };
    return { period: k, startsOn: p.periodStart || '', endsOn: p.periodEnd || '', trips: String(num(p.tripsBooked) || 0) };
  }

  // ── paneles de la organización ───────────────────────────────────────────
  const KINDS = [['bank', 'Banco'], ['nequi', 'Nequi'], ['daviplata', 'Daviplata'], ['other', 'Otro']];
  function methodsHTML() {
    if (cb.methods === undefined) return '<div class="cb-panel"><div class="cb-empty sm">Cargando…</div></div>';
    if (cb.methods === null) return '<div class="cb-panel"><div class="cb-empty sm"><b>No pudimos cargar los métodos de pago.</b></div></div>';
    const f = cb.mform;
    const mf = (label, key, o) => {
      o = o || {};
      const v = f ? f[key] : '';
      return '<label class="cb-f' + (o.wide ? ' wide' : '') + '"><span>' + esc(label) + '</span><input class="set-input" data-cbm="' + key + '" value="' + esc(v == null ? '' : v) + '" placeholder="' + esc(o.ph || '') + '" autocomplete="off"></label>';
    };
    return '<div class="cb-panel">'
      + '<div class="cb-panel-h"><b>Métodos de pago</b><span>Es lo que el tripulante ve en «Cómo pagar». Sin métodos activos, la app le dice que todavía no están cargados.</span></div>'
      + (cb.methods.length ? '<div class="cb-methods">' + cb.methods.map(m => '<div class="cb-method' + (m.active === false ? ' off' : '') + '">'
        + '<div><b>' + esc(m.label) + (m.accountType ? ' · ' + esc(m.accountType) : '') + '</b><span>' + esc(m.number) + (m.holderName ? ' · ' + esc(m.holderName) : '') + (m.holderNit ? ' · NIT ' + esc(m.holderNit) : '') + '</span></div>'
        + '<button class="set-btn ghost" data-cb="m-edit" data-id="' + esc(m.id) + '">Editar</button>'
        + '<button class="set-btn ghost" data-cb="m-toggle" data-id="' + esc(m.id) + '" data-on="' + (m.active === false ? '0' : '1') + '">' + (m.active === false ? 'Activar' : 'Desactivar') + '</button>'
        + '<button class="set-btn ghost" data-cb="m-del" data-id="' + esc(m.id) + '">Borrar</button>'
        + '</div>').join('') + '</div>' : '<div class="cb-empty sm"><b>No hay métodos de pago.</b><span>El tripulante no tiene a dónde transferir.</span></div>')
      + (f ? '<div class="cb-ed">'
        + '<p class="cb-ed-t">' + (f.id ? 'Editar método' : 'Nuevo método') + '</p>'
        + '<div class="cb-grid">'
        + '<label class="cb-f"><span>Tipo</span><select class="set-input" data-cbm="kind">' + KINDS.map(([k, l]) => '<option value="' + k + '"' + ((f.kind || 'bank') === k ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label>'
        + mf('Nombre que ve el tripulante', 'label', { ph: 'Ej. Bancolombia' })
        + mf('Tipo de cuenta', 'accountType', { ph: 'Ahorros, corriente… (opcional)' })
        + mf('Número', 'number', { ph: 'El número de la cuenta o el celular' })
        + mf('Titular (opcional)', 'holderName', { ph: 'Si no, el de la organización' })
        + mf('NIT (opcional)', 'holderNit')
        + '</div>'
        + '<div class="cb-ed-foot"><button class="set-btn ghost" data-cb="m-cancel">Cancelar</button><button class="set-btn" data-cb="m-save"' + (cb.busy ? ' disabled' : '') + '>Guardar método</button></div>'
        + '</div>'
        : '<div class="cb-acts"><button class="set-btn ghost" data-cb="m-new">' + icon('i-plus') + 'Agregar método</button></div>')
      + '</div>';
  }
  // La mensualidad por defecto ya no existe (30-sep): «todos tienen su propio valor».
  function settingsForm(s) {
    return { dueDays: s.dueDays != null ? String(s.dueDays) : '',
      noticeDays: s.noticeDays != null ? String(s.noticeDays) : '', graceDays: s.graceDays != null ? String(s.graceDays) : '',
      earlyOpenDay: s.earlyOpenDay != null ? String(s.earlyOpenDay) : '',
      holderName: s.holderName || '', holderNit: s.holderNit || '' };
  }
  function settingsHTML() {
    if (cb.settings === undefined) return '<div class="cb-panel"><div class="cb-empty sm">Cargando…</div></div>';
    if (cb.settings === null) return '<div class="cb-panel"><div class="cb-empty sm"><b>No pudimos cargar los valores por defecto.</b></div></div>';
    const f = cb.sform || settingsForm(cb.settings);
    const sf = (label, key, o) => {
      o = o || {};
      return '<label class="cb-f' + (o.wide ? ' wide' : '') + '"><span>' + esc(label) + '</span><input class="set-input" data-cbs="' + key + '"' + (o.inputmode ? ' inputmode="' + o.inputmode + '"' : '')
        + ' value="' + esc(f[key] == null ? '' : f[key]) + '" placeholder="' + esc(o.ph || '') + '" autocomplete="off">' + (o.hint ? '<em>' + esc(o.hint) + '</em>' : '') + '</label>';
    };
    return '<div class="cb-panel">'
      + '<div class="cb-panel-h"><b>Valores por defecto de la organización</b><span>Los plazos que usa la cuenta de un tripulante cuando no tiene los suyos, y el titular de las cuentas. La mensualidad no va aquí: cada tripulante tiene su valor propio (o paga la de su sector, en «Tarifas por sector»).</span></div>'
      + '<div class="cb-grid">'
      + sf('Días para pagar', 'dueDays', { inputmode: 'numeric', hint: 'Desde el corte hasta la fecha límite.' })
      + sf('Aviso (días antes)', 'noticeDays', { inputmode: 'numeric', hint: '0 = sin recordatorio.' })
      + sf('Gracia (días)', 'graceDays', { inputmode: 'numeric', hint: 'Después de vencer, antes de pausar.' })
      // 0123: ese día se abre a todos la del próximo corte (sin la columna en la base, no sale).
      + (cb.settings.hasEarly ? sf('Día de apertura', 'earlyOpenDay', { inputmode: 'numeric', ph: 'Vacío = cada uno en su corte', hint: 'Ese día se abre a todos la cuenta de su próximo corte (a los de corte 1, la del 1). Los días para pagar y los avisos cuentan desde su corte.' }) : '')
      + sf('Titular de las cuentas', 'holderName', { ph: 'Razón social' })
      + sf('NIT', 'holderNit')
      + '</div>'
      + '<div class="cb-ed-foot"><button class="set-btn" data-cb="s-save"' + (cb.busy ? ' disabled' : '') + '>Guardar</button></div>'
      + firstPanelHTML()
      + '</div>';
  }
  // 0196: el programa «la cuenta nueva paga antes de pedir». Solo si la base lo trae.
  function firstPanelHTML() {
    if (!cb.first) return '';
    const on = cb.first.enabled, n = cb.first.ids.size;
    return '<div class="cb-first" data-cb-first="' + (on ? 'on' : 'off') + '">'
      + '<div class="cb-panel-h"><b>Cuentas nuevas: primera mensualidad</b>'
      + '<span>Encendido, quien cree su cuenta no puede pedir traslados hasta que apruebes su primer pago: la app le muestra el valor de su sector y cómo pagar, y su mes empieza el día que paga. Las cuentas que ya existen no cambian.'
      + (on && n ? ' Hoy hay ' + pl(n, 'cuenta por activar', 'cuentas por activar') + '.' : '') + '</span></div>'
      + '<div class="cb-acts"><span class="cb-tag ' + (on ? 't-ok' : 't-muted') + '">' + (on ? 'Encendido' : 'Apagado') + '</span>'
      + '<button class="set-btn ghost" data-cb="first-toggle"' + (cb.busy ? ' disabled' : '') + '>' + (on ? 'Apagar' : 'Encender') + '</button></div>'
      + '</div>';
  }

  // ── Sectores dibujados (0109) ────────────────────────────────────────────
  // El mapa es la pieza compartida de mapa-zonas.js (la misma de Calibración ›
  // Zonas). paint() reescribe todo el HTML, así que el elemento del mapa vive
  // aparte y se vuelve a poner en su lugar ([data-cb-zmapa]) después de cada
  // paint(): Leaflet sigue pegado a él y lo que se está dibujando no se pierde.
  const zSectors = () => (isObj(cb.rates) && Array.isArray(cb.rates.sectors) ? cb.rates.sectors.filter(isObj) : []);
  const zDrawn = () => zSectors().filter(s => Array.isArray(s.polygon) && s.polygon.length >= 3)
    .map(s => ({ name: s.sector, polygon: s.polygon }));
  function zColor(name) {
    const i = zSectors().findIndex(x => skey(x.sector) === skey(name));
    const pal = typeof MAPA_ZONAS_COLORES !== 'undefined' ? MAPA_ZONAS_COLORES : ['#E2551A'];
    return i < 0 ? '#A39A8D' : pal[i % pal.length];
  }
  const zEditing = () => (cb.zmapa ? cb.zmapa.editando() : null);
  function zMapaHTML() {
    if (typeof crearMapaZonas !== 'function') return '';
    return '<div class="cb-zonas">' + zBarHTML() + '<div data-cb-zmapa></div>'
      + '<p class="cb-mini">Los puntos son los conjuntos, del color del sector donde caen; gris = fuera de los sectores dibujados. '
      + 'Quien vive en casa con pin también es del sector que la contiene. El sector puesto a mano en la cuenta de un tripulante gana sobre el dibujo.</p></div>';
  }
  function zBarHTML() {
    const ed = zEditing();
    if (!ed) return '<div class="zn-editbar hidden" data-cb-zbar></div>';
    const n = ed.puntos;
    return '<div class="zn-editbar" data-cb-zbar><div class="zn-editbar-t">Marcando <b>' + esc(ed.name) + '</b> · ' + esc(pl(n, 'punto', 'puntos'))
      + '<small>' + (n < 3 ? 'Toca el mapa para poner las esquinas del sector (mínimo 3).'
        : 'Toca el mapa para agregar una esquina. Arrastra un punto para moverlo; tócalo para quitarlo.') + '</small></div>'
      + '<button class="set-btn ghost sm" data-cb="z-deshacer"' + (ed.puedeDeshacer ? '' : ' disabled') + '>Deshacer</button>'
      + '<button class="set-btn ghost sm" data-cb="z-cancelar">Cancelar</button>'
      + '<button class="set-btn sm" data-cb="z-guardar"' + (ed.listo && !cb.busy ? '' : ' disabled') + '>Guardar dibujo</button></div>';
  }
  function zBar() {
    const r = root(); const b = r && r.querySelector('[data-cb-zbar]');
    if (b) b.outerHTML = zBarHTML();
  }
  function zMontar() {
    const r = root(); const ph = r && r.querySelector('[data-cb-zmapa]');
    if (!ph || typeof crearMapaZonas !== 'function') return;
    if (!cb.zmapa) cb.zmapa = crearMapaZonas({ onCambio: zBar, aviso: say, sinAnimacion: true });
    ph.replaceWith(cb.zmapa.el);
    const dib = zDrawn();
    cb.zmapa.pintar({
      zonas: dib.map(z => ({ name: z.name, polygon: z.polygon, color: zColor(z.name) })),
      puntos: (Array.isArray(cb.zres) ? cb.zres : []).map(x => {
        const e = typeof zonaEfectiva === 'function' ? zonaEfectiva(null, dib, x.latitude, x.longitude) : { zona: null, en: [] };
        const doble = !e.zona && e.en.length > 1;
        return { lat: x.latitude, lng: x.longitude, color: e.zona ? zColor(e.zona) : '#A39A8D', doble,
          texto: x.name + ' · ' + (e.zona || (doble ? 'en dos sectores: ' + e.en.join(', ') : 'fuera de los sectores dibujados')) };
      }),
    });
    cb.zmapa.ajustar();
  }
  // Las acciones del mapa van debajo del nombre, como enlaces: la columna de
  // botones (Guardar · Que paguen la del sector) queda como estaba.
  function zActsHTML(s, k, drawn) {
    if (typeof crearMapaZonas !== 'function') return '';
    const off = cb.busy || zEditing() ? ' disabled' : '';
    return '<span class="cb-zacts"><button data-cb="z-dibujar" data-k="' + esc(k) + '"' + off + '>' + (drawn ? 'Editar dibujo' : 'Dibujar') + '</button>'
      + (s.rateId ? '<button data-cb="z-ren" data-k="' + esc(k) + '"' + off + '>Renombrar</button>'
        + '<button data-cb="z-quitar" data-k="' + esc(k) + '"' + off + '>Quitar</button>' : '') + '</span>';
  }
  function zRenHTML(s) {
    return '<div class="cb-zren"><input class="set-input" data-cbz="ren" value="' + esc(cb.zrenVal) + '" maxlength="80" aria-label="Nuevo nombre de ' + esc(s.sector) + '" autocomplete="off">'
      + '<button class="set-btn sm" data-cb="z-ren-ok"' + (cb.busy ? ' disabled' : '') + '>Guardar</button>'
      + '<button class="set-btn ghost sm" data-cb="z-ren-no">Cancelar</button></div>';
  }
  const zSector = (k) => zSectors().find(x => skey(x.sector) === k) || null;
  function zDibujar(k) {
    const s = zSector(k);
    if (!s || !cb.zmapa) return;
    cb.zren = null;
    cb.zmapa.editar(s.sector, zColor(s.sector), Array.isArray(s.polygon) ? s.polygon : null);
    paint();
  }
  async function zGuardar() {
    const ed = zEditing();
    if (!ed || !ed.listo) return;
    const a = api(); if (!a || typeof a.adminSectorShape !== 'function') return;
    const puntos = cb.zmapa.dibujo();
    const ok = await run('z', () => a.adminSectorShape(ed.name, puntos), 'Dibujo de ' + ed.name + ' guardado');
    if (!ok) return;
    if (skey((cb.rnew || {}).sector) === skey(ed.name)) cb.rnew = { sector: '', monthlyCOP: '', perTripCOP: '' };
    cb.zmapa.terminar();
    await loadRates(); paint(); loadAll(true);
  }
  async function zRenombrar() {
    const s = zSector(cb.zren);
    if (!s) return;
    const nuevo = String(cb.zrenVal || '').trim().replace(/\s+/g, ' ');
    if (!nuevo) { say('Escribe el nombre del sector'); return; }
    if (nuevo === s.sector) { cb.zren = null; paint(); return; }
    if (zSectors().some(x => x !== s && skey(x.sector) === skey(nuevo))) { say('Ya hay un sector con ese nombre'); return; }
    const a = api(); if (!a || typeof a.adminSectorRename !== 'function') return;
    const ok = await run('z', () => a.adminSectorRename(s.sector, nuevo), s.sector + ' ahora se llama ' + nuevo);
    if (!ok) return;
    cb.zren = null;
    await loadRates(); paint(); loadAll(true);
  }
  async function zQuitar(k) {
    const s = zSector(k);
    if (!s) return;
    const a = api(); if (!a || typeof a.adminSectorDelete !== 'function') return;
    const man = num(s.crewManual) || 0;
    if (typeof window.confirm === 'function' && !window.confirm('¿Quitar el sector ' + s.sector + '?\n\nSe borran su dibujo y su tarifa.'
      + (man ? '\n' + pl(man, 'tripulante que lo tenía', 'tripulantes que lo tenían') + ' a mano ' + (man === 1 ? 'vuelve' : 'vuelven') + ' al sector de donde vive.' : '')
      + '\n\nRige desde el próximo corte: las cuentas de cobro ya abiertas no cambian.')) return;
    const ok = await run('z', () => a.adminSectorDelete(s.sector), 'Sector ' + s.sector + ' quitado');
    if (!ok) return;
    await loadRates(); paint(); loadAll(true);
  }

  // «Tarifas por sector» (0094).
  function ratesHTML() {
    if (cb.rates === undefined) return '<div class="cb-panel"><div class="cb-empty sm">Cargando…</div></div>';
    if (cb.rates === null) return '<div class="cb-panel"><div class="cb-empty sm"><b>No pudimos cargar las tarifas por sector.</b><span>Puede que la base todavía no tenga las tarifas (0094).</span></div></div>';
    const d = cb.rates;
    const ss = Array.isArray(d.sectors) ? d.sectors.filter(isObj) : [];
    const none = num(d.crewWithoutSector) || 0, total = num(d.crewTotal) || 0;
    const inp = (k, f, v) => '<input class="set-input" data-cbt="' + f + '" data-k="' + esc(k) + '" inputmode="numeric" value="' + esc(v == null ? '' : v) + '" placeholder="Sin valor" autocomplete="off">';
    const rows = ss.map(s => {
      const k = skey(s.sector);
      const f = cb.rform[k] || { monthlyCOP: '', perTripCOP: '' };
      // 0109: «Dibujado» delante; lo demás, como en 0094 (cuántos conjuntos caen
      // adentro o llevan ese rótulo, o «Puesto a mano» si no sale de ninguno).
      const drawn = Array.isArray(s.polygon) && s.polygon.length >= 3;
      const origin = [drawn ? 'Dibujado' : '',
        num(s.residences) ? pl(num(s.residences), 'conjunto', 'conjuntos') : (drawn || s.fromResidences ? '' : 'Puesto a mano'),
        num(s.crewManual) ? pl(num(s.crewManual), 'asignado a mano', 'asignados a mano') : ''].filter(Boolean).join(' · ');
      // Con valor propio NO pagan esta mensualidad (0094): decirlo, y ofrecer
      // quitárselo a todos si el sector ya tiene mensualidad guardada.
      const own = num(s.crewOwn) || 0;
      const ownTxt = own ? pl(own, 'con valor propio', 'con valor propio') + ' (no ' + (own === 1 ? 'usa' : 'usan') + ' esta mensualidad)' : '';
      const useBtn = own && num(s.monthlyCOP) != null
        ? '<button class="set-btn ghost" data-cb="rate-use" data-k="' + esc(k) + '"' + (cb.busy ? ' disabled' : '') + '>Que paguen la del sector</button>' : '';
      const nameTd = cb.zren === k ? zRenHTML(s)
        : (drawn && typeof crearMapaZonas === 'function'
          ? '<button type="button" class="cb-zver" data-cb="z-ver" data-k="' + esc(k) + '" title="Ver en el mapa"' + (zEditing() ? ' disabled' : '') + '><i class="cb-zsw" style="background:' + zColor(s.sector) + '"></i>' + esc(s.sector) + '</button>'
          : '<b>' + (drawn ? '<i class="cb-zsw" style="background:' + zColor(s.sector) + '"></i>' : '') + esc(s.sector) + '</b>')
          + (origin ? '<em>' + esc(origin) + '</em>' : '') + zActsHTML(s, k, drawn);
      return '<tr data-cb-sector="' + esc(k) + '"><td>' + nameTd + '</td>'
        + '<td>' + esc(pl(num(s.crew) || 0, 'tripulante', 'tripulantes')) + (ownTxt ? '<em class="warn" data-cb-own>' + esc(ownTxt) + '</em>' : '') + '</td>'
        + '<td>' + inp(k, 'monthlyCOP', f.monthlyCOP) + '</td>'
        + '<td>' + inp(k, 'perTripCOP', f.perTripCOP) + '</td>'
        + '<td><button class="set-btn ghost" data-cb="rate-save" data-k="' + esc(k) + '"' + (cb.busy ? ' disabled' : '') + '>Guardar</button>' + useBtn + '</td></tr>';
    }).join('');
    const nf = cb.rnew || {};
    const newRow = '<tr class="cb-rate-new"><td><input class="set-input" data-cbt-new="sector" value="' + esc(nf.sector || '') + '" placeholder="Sector nuevo" autocomplete="off"></td><td>—</td>'
      + '<td><input class="set-input" data-cbt-new="monthlyCOP" inputmode="numeric" value="' + esc(nf.monthlyCOP || '') + '" placeholder="Mensualidad" autocomplete="off"></td>'
      + '<td><input class="set-input" data-cbt-new="perTripCOP" inputmode="numeric" value="' + esc(nf.perTripCOP || '') + '" placeholder="Por viaje" autocomplete="off"></td>'
      + '<td><button class="set-btn ghost" data-cb="rate-add"' + (cb.busy ? ' disabled' : '') + '>' + icon('i-plus') + 'Agregar</button></td></tr>';
    return '<div class="cb-panel">'
      + '<div class="cb-panel-h"><b>Tarifas por sector</b><span>Cada sector se dibuja en el mapa: quien vive adentro (conjunto o casa con pin) es de ese sector. Son aparte de las zonas de tiempos (Calibración › Zonas de tiempos). La mensualidad del sector es la que paga quien vive ahí, salvo que su cuenta tenga un valor propio (las cuentas creadas antes de las tarifas casi todas lo tienen: el conteo lo dice). El valor por viaje es el de las vacaciones: ese cobro vale viajes × valor en vez de la mensualidad. Vacío = sin valor: nadie cobra con un valor inventado.</span></div>'
      + '<p class="cb-mini' + (none ? ' warn' : '') + '" data-cb-rates-sum>' + esc(pl(total, 'tripulante', 'tripulantes') + ' · ' + pl(none, 'sin sector', 'sin sector')
        + (none ? ': asígnaselo en su cuenta (Editar cuenta › Sector).' : '.')) + '</p>'
      + zMapaHTML()
      + '<table class="cb-hist cb-rates"><thead><tr><th>Sector</th><th>Tripulantes</th><th>Mensualidad (COP)</th><th>Valor por viaje (COP)</th><th></th></tr></thead><tbody>'
      + (rows || '<tr><td colspan="5" class="cb-empty-td">Todavía no hay sectores. Escribe uno abajo: con su valor, o solo el nombre para dibujarlo primero.</td></tr>')
      + newRow + '</tbody></table>'
      + '<p class="cb-mini">Cambiar una tarifa no mueve las cuentas de cobro ya abiertas: rige desde el próximo corte. Las vacaciones ya marcadas guardan el valor por viaje de cuando se marcaron.</p>'
      + '</div>';
  }

  // «Balance» del mes (0094): lo que dice admin_billing_balance, sin recalcular estados.
  const BAL_STATE = (x) => (x.paid ? 'pagado' : x.comp === 'review' ? 'review' : x.blocked ? 'bloqueado'
    : x.comp === 'rejected' ? 'rejected' : (x.base || x.status || 'pendiente'));
  const stLabel = (k) => (TONES[k] || TONES.pendiente)[0];
  function balMonthLabel(b) { return monthLabel((isObj(b) && b.month) || balMonthNow() + '-01'); }
  function balHTML() {
    const b = cb.bal;
    const m = balMonthNow();
    let h = '<div class="cb-tools cb-bal-tools"><label class="cb-f"><span>Mes</span><input class="set-input" type="month" data-cbb="month" value="' + esc(m) + '" max="' + esc(hoyISO().slice(0, 7)) + '"></label>'
      + '<div class="cb-acts"><button class="set-btn" data-cb="bal-xlsx"' + (!isObj(b) || cb.busy ? ' disabled' : '') + '>' + icon('i-doc') + 'Descargar Excel</button>'
      + '<button class="set-btn ghost" data-cb="bal-reload">' + icon('i-refresh') + 'Refrescar</button></div></div>';
    if (b === undefined) return h + '<div class="cb-empty">Cargando el balance…</div>';
    if (b === null) return h + '<div class="cb-empty"><b>No pudimos cargar el balance.</b><span>Puede que la base todavía no tenga el balance (0094).</span><button class="set-btn ghost" data-cb="bal-reload">Reintentar</button></div>';
    const T = isObj(b.totals) ? b.totals : {};
    const rows = Array.isArray(b.rows) ? b.rows.filter(isObj) : [];
    const secs = Array.isArray(b.bySector) ? b.bySector.filter(isObj) : [];
    const pays = Array.isArray(b.payments) ? b.payments.filter(isObj) : [];
    const miss = Array.isArray(b.withoutStatement) ? b.withoutStatement.filter(isObj) : [];
    const n = (k) => num(T[k]) || 0;
    const kv = (lbl, val, sub, cls) => '<div data-cb-tot="' + esc(lbl) + '"><span>' + esc(lbl) + '</span><b' + (cls ? ' class="' + cls + '"' : '') + '>' + esc(val) + '</b>' + (sub ? '<em>' + esc(sub) + '</em>' : '') + '</div>';
    h += '<div class="cb-panel cb-bal"><div class="cb-panel-h"><b>' + esc(balMonthLabel(b)) + (b.organizationName ? ' · ' + esc(b.organizationName) : '') + '</b>'
      + '<span>Las cuentas de cobro que se abrieron en el mes (corte entre el ' + esc(fmtDay(b.month)) + ' y el ' + esc(fmtDay(b.monthEnd)) + '). Cobrado = lo que quedó registrado en los pagos.</span></div>'
      + '<div class="cb-kvs cb-bal-kvs">'
      + kv('Facturado (bruto)', money(n('billedGrossCOP')), pl(n('statements'), 'cuenta de cobro', 'cuentas de cobro'))
      + kv('Descuentos', money(n('discountsCOP')), balRefSub(rows))
      + kv('Neto a cobrar', money(n('netCOP')))
      + kv('Cobrado', money(n('collectedCOP')), pl(n('paidCount'), 'pagada', 'pagadas'))
      + kv('Pendiente', money(n('pendingCOP')), pl(n('pendingCount'), 'sin pagar', 'sin pagar'))
      + kv('En revisión', money(n('reviewCOP')), pl(n('reviewCount'), 'comprobante', 'comprobantes'))
      + kv('En mora', money(n('overdueCOP')), pl(n('overdueCount'), 'cuenta', 'cuentas') + ' (con las pausadas)', n('overdueCount') ? 'bad' : '')
      + kv('Pausadas', money(n('pausedCOP')), pl(n('pausedCount'), 'cuenta', 'cuentas'), n('pausedCount') ? 'bad' : '')
      + kv('Mensualidades', money(n('monthlyNetCOP')), pl(n('monthlyCount'), 'cuenta', 'cuentas'))
      + kv('Vacaciones', money(n('vacationsNetCOP')), pl(n('vacationsCount'), 'cuenta', 'cuentas') + ' · ' + n('vacationsTripsDeclared') + ' viajes declarados, ' + n('vacationsTripsBooked') + ' reservados')
      // 30-sep: se cobra la diferencia (la marca roja = «tiene extra», con cuánto).
      + kv('Tienen viajes extra', String(n('overBookedCount')), n('overBookedCount') ? pl(n('extraTrips'), 'viaje', 'viajes') + ' de más · ' + money(n('extraCOP')) : '', n('overBookedCount') ? 'bad' : '')
      + kv('Extra cobrado', money(n('extraBilledCOP')), 'Viajes de más que ya entraron en una cuenta')
      + kv('Extra pendiente', money(n('extraPendingCOP')), 'Entra en el próximo cobro', n('extraPendingCOP') ? 'bad' : '')
      + kv('Extra de cobros anteriores', money(n('extrasIncludedCOP')), pl(n('extrasIncludedCount'), 'cuenta lo incluye', 'cuentas lo incluyen'))
      // 0103: los traslados privados aprobados (ya van dentro del monto).
      + ('privateCOP' in T ? kv('Traslados privados', money(n('privateCOP')), pl(n('privateCount'), 'privado cobrado', 'privados cobrados') + ' · ' + pl(n('privateStatements'), 'cuenta', 'cuentas')) : '')
      + kv('Sin cuenta de cobro este mes', String(miss.length), num(b.withoutAccount) ? pl(num(b.withoutAccount), 'tripulante sin cuenta', 'tripulantes sin cuenta') : '')
      + ('withoutValue' in b ? kv('Sin valor cargado', String(num(b.withoutValue) || 0), num(b.withoutValue) ? pl(num(b.withoutValue), 'tripulante sin valor cargado', 'tripulantes sin valor cargado') + ': no se les abre cobro' : '', num(b.withoutValue) ? 'bad' : '') : '')
      + '</div></div>';
    // Por sector
    h += '<div class="cb-sec"><h2>Por sector</h2>' + (secs.length
      ? '<div class="cb-scroll"><table class="cb-hist cb-bal-sec"><thead><tr><th>Sector</th><th>Tripulantes</th><th>Cuentas</th><th>Neto</th><th>Cobrado</th><th>Pendiente</th><th>Vacaciones</th><th>Tarifa vigente</th></tr></thead><tbody>'
        + secs.map(s => '<tr><td><b>' + esc(s.sector || 'Sin sector') + '</b></td><td>' + esc(num(s.crew) || 0) + '</td><td>' + esc(num(s.statements) || 0) + '</td>'
          + '<td>' + esc(money(num(s.netCOP))) + '</td><td>' + esc(money(num(s.collectedCOP))) + '</td><td>' + esc(money(num(s.pendingCOP))) + '</td>'
          + '<td>' + esc(num(s.vacationsCount) || 0) + '</td>'
          + '<td>' + esc(s.sector ? [num(s.monthlyCOP) != null ? money(num(s.monthlyCOP)) + '/mes' : 'Sin mensualidad', num(s.perTripCOP) != null ? money(num(s.perTripCOP)) + '/viaje' : 'Sin valor por viaje'].join(' · ') : '—') + '</td></tr>').join('')
        + '</tbody></table></div>'
      : '<div class="cb-empty sm">Ninguna cuenta de cobro se abrió en este mes.</div>') + '</div>';
    // Por tripulante (30-sep: Declarados · Reservados · Cobrados · Extra cobrado · Extra pendiente)
    h += '<div class="cb-sec"><h2>Por tripulante <span class="sh-ct">' + rows.length + '</span></h2>' + (rows.length
      ? '<div class="cb-scroll"><table class="cb-hist cb-bal-rows"><thead><tr><th>Tripulante</th><th>Sector</th><th>Modalidad</th><th>Declarados</th><th>Reservados</th><th>Cobrados</th><th>Extra cobrado</th><th>Extra pendiente</th><th>Monto</th><th>Descuento</th><th>Neto</th><th>Estado</th><th>Pagó</th><th>Medio · aprobó</th><th>Días de mora</th></tr></thead><tbody>'
        + rows.map(x => {
          const vac = x.modality === 'vacaciones';
          const over = !!x.overBooked;
          const xb = num(x.extraBilledCOP) || 0, xp = num(x.extraPendingCOP) || 0, inc = num(x.extrasIncludedCOP) || 0;
          const extraTxt = over ? 'Tiene extra: ' + pl(num(x.extraTrips) || 0, 'viaje', 'viajes') + ' · ' + money(num(x.extraCOP)) : '';
          return '<tr data-cb-bal="' + esc(x.statementId || '') + '"' + (over ? ' class="over"' : '') + '><td><b>' + esc(x.name || 'Sin nombre') + '</b><em>' + esc([x.reference, fmtDay(x.periodStart) + ' – ' + fmtDay(x.periodEnd)].filter(Boolean).join(' · ')) + '</em></td>'
            + '<td>' + esc(x.sector || 'Sin sector') + '</td>'
            + '<td>' + (vac ? '<span class="cb-tag t-info">Vacaciones</span>' + (x.vacationStatus === 'cancelled' ? '<em>Canceladas después de pagar</em>' : '') : 'Mensual')
            + (over ? '<em class="cb-bad" data-cb-bal-extra title="Reservó más viajes de los que declaró">' + esc(extraTxt) + '</em>' : '') + '</td>'
            + '<td>' + esc(vac ? String(num(x.tripsDeclared) || 0) : '—') + '</td>'
            + '<td' + (over ? ' class="cb-bad"' : '') + '>' + esc(String(num(x.tripsBooked) || 0)) + '</td>'
            + '<td>' + esc(vac && num(x.tripsBilled) != null ? String(num(x.tripsBilled)) : '—') + '</td>'
            + '<td' + (xb ? ' class="cb-bad"' : '') + '>' + esc(vac ? money(xb) : '—') + '</td>'
            + '<td' + (xp ? ' class="cb-bad"' : '') + '>' + esc(vac ? money(xp) : '—') + '</td>'
            + '<td>' + esc(money(num(x.amountCOP))) + (inc ? '<em data-cb-bal-inc>Incluye ' + esc(money(inc)) + ' de viajes extra de un cobro anterior</em>' : '')
            + (num(x.privateCOP) ? '<em data-cb-bal-priv title="' + esc((Array.isArray(x.privateIncluded) ? x.privateIncluded.filter(isObj).map(y => y.label).filter(Boolean) : []).join(' · ')) + '">Incluye ' + esc(money(num(x.privateCOP))) + ' de ' + esc(pl(num(x.privateCount) || 0, 'traslado privado', 'traslados privados')) + '</em>' : '') + '</td>'
            + '<td>' + (num(x.discountCOP) ? esc(money(num(x.discountCOP))) + (x.discountNote ? '<em>' + esc(x.discountNote) + '</em>' : '') : '—') + '</td>'
            + '<td><b>' + esc(money(num(x.netCOP))) + '</b></td>'
            + '<td>' + tag(BAL_STATE(x)) + '</td>'
            + '<td>' + esc(x.paid ? fmtDay(x.paidOn) : '—') + '</td>'
            + '<td>' + esc(x.paid ? [x.paidViaLabel || (x.paidVia === 'manual' ? 'A mano' : 'Comprobante'), x.paidAutomatic ? 'Automático' : x.approvedBy].filter(Boolean).join(' · ') : '—') + '</td>'
            + '<td' + (num(x.daysLate) ? ' class="cb-bad"' : '') + '>' + esc(num(x.daysLate) || 0) + '</td></tr>';
        }).join('') + '</tbody></table></div>'
      : '<div class="cb-empty sm">Ninguna cuenta de cobro se abrió en este mes.</div>') + '</div>';
    // Sin cuenta de cobro este mes
    if (miss.length) {
      h += '<div class="cb-sec"><h2>Sin cuenta de cobro este mes <span class="sh-ct">' + miss.length + '</span></h2><div class="cb-methods">'
        + miss.map(x => '<div class="cb-method"><div><b>' + esc(x.name || 'Sin nombre') + '</b><span>' + esc([x.reference, x.sector || 'Sin sector',
          (typeof x.noValue === 'boolean' ? x.noValue : x.effectiveAmountCOP == null) ? 'Sin valor (ni propio ni del sector): no se le abre cobro' : x.cutPending ? 'Su corte es el ' + fmtDay(x.cutThisMonth) : 'Su corte (' + fmtDay(x.cutThisMonth) + ') todavía no abrió la cuenta: ¿corrió el reloj?'].filter(Boolean).join(' · ')) + '</span></div></div>').join('')
        + '</div></div>';
    }
    // Pagos
    h += '<div class="cb-sec"><h2>Comprobantes y pagos <span class="sh-ct">' + pays.length + '</span></h2>' + (pays.length
      ? '<div class="cb-scroll"><table class="cb-hist cb-bal-pays"><thead><tr><th>Fecha</th><th>Tripulante</th><th>Qué</th><th>Medio</th><th>Monto</th><th>Estado</th><th>Quién</th></tr></thead><tbody>'
        + pays.map(p => '<tr><td>' + esc(fmtDay(p.date)) + '</td><td>' + esc(p.name || '—') + '<em>' + esc(monthLabel(p.periodStart)) + '</em></td>'
          + '<td>' + esc(p.kind === 'proof' ? 'Comprobante' : 'Pago')
          + (p.kind === 'proof' && p.auxiliarProfileId && p.at ? proofLink('data-cb="proof-open-at" data-aux="' + esc(p.auxiliarProfileId) + '" data-at="' + esc(p.at) + '"') : '')
          + '</td><td>' + esc(p.viaLabel || '—') + '</td>'
          + '<td>' + esc(num(p.amountCOP) != null ? money(num(p.amountCOP)) : '—') + '</td>'
          + '<td>' + esc(payState(p)) + (p.rejectReason ? '<em>' + esc(p.rejectReason) + '</em>' : '') + '</td>'
          + '<td>' + esc(p.by || (p.kind === 'payment' ? 'Automático' : '—')) + '</td></tr>').join('')
        + '</tbody></table></div>'
      : '<div class="cb-empty sm">Sin comprobantes ni pagos de las cuentas de este mes.</div>') + '</div>';
    return h;
  }
  const payState = (p) => (p.kind === 'proof'
    ? (p.status === 'approved' ? 'Aprobado' : p.status === 'rejected' ? 'Rechazado' : 'En revisión')
    : p.automatic ? 'Saldado solo ($0)' : (p.status === 'manual' ? 'Marcado a mano' : 'Con comprobante'));

  // Excel del balance (window.ExcelJS; el patrón de admin-balance.js).
  // 0195: `dato` = el balance que ya tiene en pantalla la pestaña «Cobros» de
  // finanzas (misma forma); sin él, el del jefe.
  async function balExcel(dato) {
    const X = window.ExcelJS;
    if (!X || typeof X.Workbook !== 'function') { say('No se pudo cargar la librería de Excel. Revisa tu conexión y reintenta.'); return null; }
    const b = isObj(dato) ? dato : cb.bal; if (!isObj(b)) return null;
    const T = isObj(b.totals) ? b.totals : {};
    const rows = Array.isArray(b.rows) ? b.rows.filter(isObj) : [];
    const secs = Array.isArray(b.bySector) ? b.bySector.filter(isObj) : [];
    const pays = Array.isArray(b.payments) ? b.payments.filter(isObj) : [];
    const miss = Array.isArray(b.withoutStatement) ? b.withoutStatement.filter(isObj) : [];
    const mes = balMonthLabel(b);
    const wb = new X.Workbook();
    const border = { style: 'thin', color: { argb: 'FFDDDDDD' } };
    const AB = { top: border, bottom: border, left: border, right: border };
    const HEAD = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F1F1F' } };
    const TOT = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
    const VAC = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2ECFB' } };
    const PESOS = '"$" #,##0';
    const F = { name: 'Arial', size: 10 };
    const RED = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFB91C1C' } };
    const sello = 'Generado el ' + new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' })
      + ' · cuentas de cobro que se abrieron entre el ' + fmtDay(b.month) + ' y el ' + fmtDay(b.monthEnd) + ' · estados calculados por la base';
    const titulo = (ws, ult, texto) => {
      ws.mergeCells('A1:' + ult + '1');
      const t1 = ws.getCell('A1'); t1.value = texto;
      t1.font = { name: 'Arial', size: 14, bold: true, color: { argb: 'FFFFFFFF' } }; t1.fill = HEAD; t1.alignment = { vertical: 'middle' };
      ws.getRow(1).height = 26;
      ws.mergeCells('A2:' + ult + '2');
      const t2 = ws.getCell('A2'); t2.value = sello;
      t2.font = { name: 'Arial', size: 9, color: { argb: 'FF555555' } }; t2.alignment = { vertical: 'middle', wrapText: true };
      ws.getRow(2).height = 18;
    };
    const headRow = (ws, n, hs) => {
      hs.forEach((h, i) => { const c = ws.getRow(n).getCell(i + 1); c.value = h; c.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = HEAD; c.alignment = { vertical: 'middle', wrapText: true }; c.border = AB; });
      ws.getRow(n).height = 28;
    };
    // money: índices (0-based) de columnas en pesos.
    const dataRow = (ws, n, vals, money, o) => {
      o = o || {};
      const rr = ws.getRow(n);
      vals.forEach((v, i) => {
        const c = rr.getCell(i + 1);
        c.value = v == null ? '' : v;
        c.font = o.bold ? { name: 'Arial', size: 10, bold: true } : F;
        if (money.indexOf(i) >= 0) { c.numFmt = PESOS; c.alignment = { vertical: 'middle', horizontal: 'right' }; }
        else c.alignment = { vertical: 'middle', wrapText: true };
        c.border = AB;
        if (o.fill) c.fill = o.fill;
      });
      return rr;
    };
    const sumCell = (c, col, from, to, v) => { c.value = to >= from ? { formula: 'SUM(' + col + from + ':' + col + to + ')', result: v } : 0; c.numFmt = PESOS; };
    const n = (k) => num(T[k]) || 0;

    // ---- Hoja 1: Resumen ----
    const ws1 = wb.addWorksheet('Resumen', { views: [{ showGridLines: false, state: 'frozen', ySplit: 3 }] });
    ws1.columns = [{ width: 40 }, { width: 18 }, { width: 16 }, { width: 44 }];
    titulo(ws1, 'D', 'Cuentas de cobro · ' + mes + (b.organizationName ? ' · ' + b.organizationName : ''));
    headRow(ws1, 3, ['Concepto', 'Valor', 'Cuentas', 'Nota']);
    const R1 = [
      ['Facturado (bruto)', n('billedGrossCOP'), n('statements'), 'Monto de las cuentas de cobro abiertas en el mes'],
      ['Descuentos', n('discountsCOP'), null, 'Referidos, canjes de puntos y ajustes'],
      // 0190: lo que descontó la escalera de referidos (va dentro de «Descuentos»).
      ...(balRef(rows).count ? [['   De eso, por referidos', balRef(rows).cop, balRef(rows).count, 'Lo puso el sistema por los referidos que usó cada tripulante: no es plata por cobrar']] : []),
      ['Neto a cobrar', n('netCOP'), n('statements'), ''],
      ['Cobrado', n('collectedCOP'), n('paidCount'), 'Lo que quedó registrado en los pagos'],
      ['Pendiente', n('pendingCOP'), n('pendingCount'), 'Neto sin pagar (incluye revisión y mora)'],
      ['En revisión', n('reviewCOP'), n('reviewCount'), 'Con comprobante esperando aprobación'],
      ['En mora', n('overdueCOP'), n('overdueCount'), 'Vencidas o pausadas, sin pagar'],
      ['Pausadas', n('pausedCOP'), n('pausedCount'), 'Reservas nuevas frenadas'],
      ['Mensualidades', n('monthlyNetCOP'), n('monthlyCount'), ''],
      ['Vacaciones', n('vacationsNetCOP'), n('vacationsCount'), 'Viajes × valor por viaje del sector (max. de declarados y reservados)'],
      // 30-sep: se cobra la diferencia.
      ['Viajes extra cobrados', n('extraBilledCOP'), null, 'Viajes de vacaciones de más que ya entraron en una cuenta'],
      ['Viajes extra pendientes', n('extraPendingCOP'), null, 'Entran en el próximo cobro de cada tripulante'],
      ['Viajes extra de cobros anteriores', n('extrasIncludedCOP'), n('extrasIncludedCount'), 'Ya incluidos en el monto de estas cuentas'],
      // 0103: traslados privados aprobados.
      ...('privateCOP' in T ? [['Traslados privados', n('privateCOP'), n('privateStatements'), pl(n('privateCount'), 'privado aprobado', 'privados aprobados') + ', ya incluidos en el monto de estas cuentas']] : []),
    ];
    let r = 4;
    R1.forEach(v => {
      const rr = dataRow(ws1, r++, v, [1]);
      if (v[0] === 'Viajes extra pendientes' && v[1]) rr.getCell(2).font = RED;
    });
    [['Viajes declarados en vacaciones', n('vacationsTripsDeclared')], ['Viajes reservados en esos cobros', n('vacationsTripsBooked')],
      ['Tienen viajes extra', n('overBookedCount')], ['Viajes de más (cobrados o pendientes)', n('extraTrips')],
      ['Sin cuenta de cobro este mes', miss.length],
      ['Tripulantes sin cuenta de cobro', num(b.withoutAccount) || 0],
      ...('withoutValue' in b ? [['Tripulantes sin valor cargado', num(b.withoutValue) || 0]] : [])].forEach(([k, v]) => {
      const rr = dataRow(ws1, r++, [k, v, null, k === 'Tripulantes sin valor cargado' ? 'Sin valor propio ni del sector: no se les abre cobro' : ''], []);
      rr.getCell(2).alignment = { vertical: 'middle', horizontal: 'right' };
      if ((k === 'Tienen viajes extra' || k === 'Tripulantes sin valor cargado') && v) rr.getCell(2).font = RED;
    });

    // ---- Hoja 2: Por tripulante ----
    // 30-sep: Declarados · Reservados · Cobrados · Extra cobrado · Extra pendiente.
    const ws2 = wb.addWorksheet('Por tripulante', { views: [{ showGridLines: false, state: 'frozen', ySplit: 3 }] });
    ws2.columns = [{ width: 28 }, { width: 11 }, { width: 18 }, { width: 13 }, { width: 22 }, { width: 11 }, { width: 11 }, { width: 11 },
      { width: 13 }, { width: 13 }, { width: 11 }, { width: 13 }, { width: 16 }, { width: 12 }, { width: 24 }, { width: 13 }, { width: 14 },
      { width: 12 }, { width: 12 }, { width: 20 }, { width: 13 }, { width: 22 }, { width: 10 }];
    titulo(ws2, 'W', 'Por tripulante · ' + mes);
    headRow(ws2, 3, ['Tripulante', 'Referencia', 'Sector', 'Modalidad', 'Período', 'Declarados', 'Reservados', 'Cobrados',
      'Extra cobrado', 'Extra pendiente', '¿Tiene extra?', 'Monto', 'Incluye extra de cobros anteriores', 'Descuento', 'Motivo del descuento',
      'Neto', 'Estado', 'Vence', 'Pagó el', 'Medio', 'Monto pagado', 'Aprobó', 'Días de mora']);
    r = 4;
    const MON2 = [8, 9, 11, 12, 13, 15, 20];
    rows.forEach(x => {
      const vac = x.modality === 'vacaciones';
      const rr = dataRow(ws2, r++, [x.name || 'Sin nombre', x.reference || '', x.sector || 'Sin sector', vac ? (x.vacationStatus === 'cancelled' ? 'Vacaciones (canceladas después de pagar)' : 'Vacaciones') : 'Mensual',
        fmtDay(x.periodStart) + ' – ' + fmtDay(x.periodEnd), vac ? num(x.tripsDeclared) || 0 : '', num(x.tripsBooked) || 0,
        vac && num(x.tripsBilled) != null ? num(x.tripsBilled) : '', vac ? num(x.extraBilledCOP) || 0 : '', vac ? num(x.extraPendingCOP) || 0 : '',
        x.overBooked ? 'Sí: ' + pl(num(x.extraTrips) || 0, 'viaje', 'viajes') : 'No',
        num(x.amountCOP) || 0, num(x.extrasIncludedCOP) || 0, num(x.discountCOP) || 0, x.discountNote || '', num(x.netCOP) || 0, stLabel(BAL_STATE(x)), fmtDay(x.dueDate),
        x.paid ? fmtDay(x.paidOn) : '', x.paid ? (x.paidViaLabel || (x.paidVia === 'manual' ? 'A mano' : 'Comprobante')) : '',
        x.paid && num(x.paidAmountCOP) != null ? num(x.paidAmountCOP) : '', x.paid ? (x.paidAutomatic || !x.approvedBy ? 'Automático' : x.approvedBy) : '', num(x.daysLate) || 0],
        MON2, vac ? { fill: VAC } : {});
      if (x.overBooked) { rr.getCell(7).font = RED; rr.getCell(11).font = RED; }
      if (num(x.extraPendingCOP)) rr.getCell(10).font = RED;
      if (num(x.daysLate)) rr.getCell(23).font = RED;
    });
    const last2 = r - 1;
    const t2 = dataRow(ws2, r, ['Total', '', '', '', '', '', '', '', null, null, '', null, null, null, '', null, '', '', '', '', null, '', ''], MON2, { bold: true, fill: TOT });
    sumCell(t2.getCell(9), 'I', 4, last2, n('extraBilledCOP'));
    sumCell(t2.getCell(10), 'J', 4, last2, n('extraPendingCOP'));
    sumCell(t2.getCell(12), 'L', 4, last2, n('billedGrossCOP'));
    sumCell(t2.getCell(13), 'M', 4, last2, n('extrasIncludedCOP'));
    sumCell(t2.getCell(14), 'N', 4, last2, n('discountsCOP'));
    sumCell(t2.getCell(16), 'P', 4, last2, n('netCOP'));
    sumCell(t2.getCell(21), 'U', 4, last2, n('collectedCOP'));

    // ---- Hoja 3: Por sector ----
    const ws3 = wb.addWorksheet('Por sector', { views: [{ showGridLines: false, state: 'frozen', ySplit: 3 }] });
    ws3.columns = [{ width: 24 }, { width: 12 }, { width: 11 }, { width: 15 }, { width: 15 }, { width: 15 }, { width: 12 }, { width: 18 }, { width: 18 }];
    titulo(ws3, 'I', 'Por sector · ' + mes);
    headRow(ws3, 3, ['Sector', 'Tripulantes', 'Cuentas', 'Neto', 'Cobrado', 'Pendiente', 'Vacaciones', 'Mensualidad vigente', 'Valor por viaje vigente']);
    r = 4;
    secs.forEach(s => {
      dataRow(ws3, r++, [s.sector || 'Sin sector', num(s.crew) || 0, num(s.statements) || 0, num(s.netCOP) || 0, num(s.collectedCOP) || 0, num(s.pendingCOP) || 0,
        num(s.vacationsCount) || 0, num(s.monthlyCOP) != null ? num(s.monthlyCOP) : 'Sin valor', num(s.perTripCOP) != null ? num(s.perTripCOP) : 'Sin valor'], [3, 4, 5, 7, 8]);
    });
    const last3 = r - 1;
    const t3 = dataRow(ws3, r, ['Total', null, null, null, null, null, null, '', ''], [3, 4, 5], { bold: true, fill: TOT });
    t3.getCell(2).value = secs.reduce((a, s) => a + (num(s.crew) || 0), 0);
    t3.getCell(3).value = secs.reduce((a, s) => a + (num(s.statements) || 0), 0);
    sumCell(t3.getCell(4), 'D', 4, last3, n('netCOP'));
    sumCell(t3.getCell(5), 'E', 4, last3, n('collectedCOP'));
    sumCell(t3.getCell(6), 'F', 4, last3, n('pendingCOP'));
    t3.getCell(7).value = secs.reduce((a, s) => a + (num(s.vacationsCount) || 0), 0);

    // ---- Hoja 4: Pagos ----
    const ws4 = wb.addWorksheet('Pagos', { views: [{ showGridLines: false, state: 'frozen', ySplit: 3 }] });
    ws4.columns = [{ width: 12 }, { width: 14 }, { width: 28 }, { width: 11 }, { width: 16 }, { width: 20 }, { width: 14 }, { width: 18 }, { width: 28 }, { width: 22 }, { width: 30 }];
    titulo(ws4, 'K', 'Comprobantes y pagos · ' + mes);
    headRow(ws4, 3, ['Fecha', 'Qué', 'Tripulante', 'Referencia', 'Cobro de', 'Medio', 'Monto', 'Estado', 'Motivo del rechazo', 'Quién', 'Nota']);
    r = 4;
    pays.forEach(p => {
      dataRow(ws4, r++, [fmtDay(p.date), p.kind === 'proof' ? 'Comprobante' : 'Pago', p.name || '', p.reference || '', monthLabel(p.periodStart),
        p.viaLabel || '', num(p.amountCOP) != null ? num(p.amountCOP) : '', payState(p), p.rejectReason || '', p.by || (p.kind === 'payment' ? 'Automático' : ''), p.note || ''], [6]);
    });

    const buf = await wb.xlsx.writeBuffer();
    const file = 'cuentas_de_cobro_' + String(b.month || balMonthNow()).slice(0, 7) + '.xlsx';
    cb.xlsx = { file, buf };
    try {
      const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = file;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(a.href); } catch (_) { /* */ } }, 1000);
    } catch (e) { say('No se pudo descargar el Excel: ' + ((e && e.message) || 'error del navegador')); return null; }
    return cb.xlsx;
  }

  // ── 0115: el panel «Abrir varias» ────────────────────────────────────────
  function selHTML() {
    const s = cb.sel; if (!s) return '';
    // Los días de corte de la lista (con el buscador y el filtro), con cuántos se pueden abrir.
    const base = rowsFiltered();
    const cuts = new Map();
    base.forEach(r => {
      const d = isObj(r.account) && r.account.cutDay != null ? Number(r.account.cutDay) : null;
      if (d == null) return;
      cuts.set(d, (cuts.get(d) || 0) + (canOpen(r) ? 1 : 0));
    });
    const totalOpen = base.filter(canOpen).length;
    const chips = '<button class="' + (s.cut === 'todos' ? 'on' : '') + '" data-cb="sel-cut" data-v="todos">Todos <i>' + totalOpen + '</i></button>'
      + [...cuts.keys()].sort((a, b) => a - b).map(d => '<button class="' + (Number(s.cut) === d ? 'on' : '') + '" data-cb="sel-cut" data-v="' + d + '">Día ' + d + ' <i>' + cuts.get(d) + '</i></button>').join('');
    const vis = selRows().filter(canOpen);
    const allOn = vis.length > 0 && vis.every(r => s.ids.has(r.auxiliarProfileId));
    const picked = selPicked();
    const n = picked.length;
    // 0123: las del próximo corte (por adelantado) no vencen ni cuentan desde hoy.
    const early = picked.filter(earlyOf), rest = picked.filter(r => !earlyOf(r));
    const lates = rest.map(lateOf);
    const venc = lates.filter(x => x.vencida && !x.pausada).length, paus = lates.filter(x => x.pausada).length;
    const dues = lates.map(x => x.dueFromToday).filter(Boolean).sort();
    let terms = '';
    if (n && !rest.length) {
      terms = (early.length === 1 ? 'Es del próximo corte (por adelantado): se puede pagar desde ya; ' : 'Son del próximo corte (por adelantado): se pueden pagar desde ya; ')
        + 'los días para pagar y la notificación empiezan el día de su corte.';
    } else if (n) {
      if (s.fromToday) {
        terms = dues[0] === dues[dues.length - 1] ? 'Vencen el ' + fmtDay(dues[0]) + '.' : 'Vencen entre el ' + fmtDay(dues[0]) + ' y el ' + fmtDay(dues[dues.length - 1]) + '.';
      } else if (venc || paus) {
        terms = 'Ojo: su corte ya pasó. ' + [venc ? pl(venc, 'quedaría vencida', 'quedarían vencidas') : '', paus ? pl(paus, 'quedaría con las reservas pausadas', 'quedarían con las reservas pausadas') : ''].filter(Boolean).join(' y ')
          + ' de una vez. Con «desde hoy» tienen sus días para pagar completos.';
      } else terms = 'Vencen según su día de corte.';
      if (early.length) terms += ' ' + pl(early.length, 'es', 'son') + ' del próximo corte (por adelantado): esa' + (early.length === 1 ? '' : 's') + ' empieza' + (early.length === 1 ? '' : 'n') + ' a contar el día de su corte.';
    }
    return '<div class="cb-panel cb-sel">'
      + '<div class="cb-panel-h"><b>Abrir cuentas de cobro</b><span>Marca a quiénes. A cada uno se le abre la que le toca: la de su corte de este mes o, si esa ya la tiene (o todavía no le cobra), la del próximo corte por adelantado. Solo se puede marcar a quien tiene una por abrir.</span></div>'
      + '<div class="cb-sel-row"><span class="cb-sel-l">Día de corte</span><div class="cb-filters">' + chips + '</div></div>'
      + '<label class="cb-f cb-chk"><input type="checkbox" data-cbsel="all"' + (allOn ? ' checked' : '') + (vis.length ? '' : ' disabled') + '><span>Marcar ' + (vis.length === 1 ? 'el que se puede' : 'los ' + vis.length + ' que se pueden') + ' abrir en esta lista</span></label>'
      + '<div class="cb-sel-terms"><span class="cb-sel-l">Días para pagar</span>'
      + '<label><input type="radio" name="cb-sel-terms" data-cbsel="today"' + (s.fromToday ? ' checked' : '') + '><span>Desde hoy</span></label>'
      + '<label><input type="radio" name="cb-sel-terms" data-cbsel="cut"' + (!s.fromToday ? ' checked' : '') + '><span>Desde su día de corte (como el reloj)</span></label></div>'
      + '<label class="cb-f cb-chk"><input type="checkbox" data-cbsel="notify"' + (s.notify ? ' checked' : '') + '><span>Avisarles con una notificación («Tu cuenta de cobro está lista»). Las del próximo corte la reciben el día de su corte.</span></label>'
      + (terms ? '<p class="cb-mini' + (!s.fromToday && (venc || paus) ? ' warn' : '') + '" data-cbsel-terms>' + esc(terms) + '</p>' : '')
      + '<div class="cb-ed-foot"><button class="set-btn ghost" data-cb="sel-off">Cancelar</button>'
      + '<button class="set-btn" data-cb="sel-go"' + (n && !cb.busy ? '' : ' disabled') + '>' + esc(n ? 'Abrir ' + pl(n, 'cuenta de cobro', 'cuentas de cobro') : 'Marca a quiénes abrir') + '</button></div>'
      + '</div>';
  }
  // Repinta solo el panel (no la lista): marcar casillas no salta la pantalla.
  function paintSel() {
    const rt = root(); const el = rt && rt.querySelector('.cb-sel');
    if (el) el.outerHTML = selHTML();
    if (rt) rt.querySelectorAll('[data-cbpick]').forEach(i => {
      const on = !!(cb.sel && cb.sel.ids.has(i.getAttribute('data-cbpick')));
      i.checked = on;
      const row = i.closest('.cb-row'); if (row) row.classList.toggle('picked', on);
    });
  }
  function selResHTML() {
    const x = cb.selRes; if (!isObj(x)) return '';
    const op = Array.isArray(x.opened) ? x.opened : [], sk = Array.isArray(x.skipped) ? x.skipped : [];
    const paus = op.filter(o => o && o.blocked).length;
    const tem = op.filter(o => o && o.early).length;
    return '<div class="cb-note' + (sk.length || paus ? ' warn' : '') + ' cb-selres">' + icon(sk.length || paus ? 'i-warn' : 'i-check') + '<div>'
      + '<b>' + esc(op.length ? (op.length === 1 ? 'Se abrió 1 cuenta de cobro.' : 'Se abrieron ' + op.length + ' cuentas de cobro.') : 'No se abrió ninguna cuenta de cobro.') + '</b>'
      + (tem ? '<span>' + esc(pl(tem, 'es', 'son') + ' del próximo corte, por adelantado: ya se ' + (tem === 1 ? 'puede' : 'pueden') + ' pagar o marcar pagada' + (tem === 1 ? '' : 's') + '; el plazo y la notificación empiezan el día de su corte.') + '</span>' : '')
      + (paus ? '<span>' + esc(pl(paus, 'quedó', 'quedaron') + ' con las reservas pausadas por la fecha de su corte: usa «Plazo desde hoy» en su fila.') + '</span>' : '')
      + (sk.length ? '<span>' + esc('No se ' + (sk.length === 1 ? 'abrió 1' : 'abrieron ' + sk.length) + ':') + '</span><ul class="cb-selres-l">'
        + sk.map(s => '<li>' + esc((s && s.name) || 'Tripulante') + ' — ' + esc((s && s.reason) || 'sin motivo') + '</li>').join('') + '</ul>' : '')
      + '</div><button class="set-btn ghost" data-cb="selres-off">Listo</button></div>';
  }

  function paint() {
    const r = root(); if (!r) return;
    bind();
    const list = cb.list;
    const n = Array.isArray(list) ? list.length : 0;
    let h = '<div class="cb-wrap">'
      + '<div class="sh-phead"><div><h1>Cuentas de cobro <span class="sh-ct">' + n + '</span></h1>'
      + '<p>La mensualidad de cada tripulante. Un reloj diario (7:00 a. m.) abre el cobro de cada mes, manda los avisos y <b>pausa las reservas nuevas</b> de quien no pague a tiempo; lo que ya pidió sigue en pie. Con un comprobante en revisión no se pausa, y aprobar o marcar pagado reactiva.</p></div>'
      + '<div class="cb-acts"><button class="set-btn ghost' + (cb.panel === 'methods' ? ' on' : '') + '" data-cb="panel" data-v="methods">Métodos de pago</button>'
      + '<button class="set-btn ghost' + (cb.panel === 'rates' ? ' on' : '') + '" data-cb="panel" data-v="rates">Tarifas por sector</button>'
      + '<button class="set-btn ghost' + (cb.panel === 'settings' ? ' on' : '') + '" data-cb="panel" data-v="settings">Valores por defecto</button>'
      + '<button class="set-btn ghost" data-cb="reload">' + icon('i-refresh') + 'Refrescar</button></div></div>'
      // 0094: las cuentas o el balance del mes (los filtros en píldora de siempre).
      + '<div class="cb-filters cb-views"><button class="' + (cb.view !== 'balance' ? 'on' : '') + '" data-cb="view" data-v="cuentas">Cuentas</button>'
      + '<button class="' + (cb.view === 'balance' ? 'on' : '') + '" data-cb="view" data-v="balance">Balance del mes</button></div>'
      + clockHTML();
    if (cb.panel === 'methods') h += methodsHTML();
    else if (cb.panel === 'rates') h += ratesHTML();
    else if (cb.panel === 'settings') h += settingsHTML();
    if (!api()) {
      h += '<div class="cb-empty"><b>El facturario no está disponible en esta versión.</b></div></div>';
      r.innerHTML = h; zMontar(); return;
    }
    if (cb.view === 'balance') { h += balHTML() + '</div>'; r.innerHTML = h; zMontar(); return; }
    h += proofsHTML();
    if (list === undefined) h += '<div class="cb-empty">Cargando las cuentas…</div>';
    else if (list === null) h += '<div class="cb-empty"><b>No pudimos cargar las cuentas de cobro.</b><span>Puede que la base todavía no tenga el facturario (0090).</span><button class="set-btn ghost" data-cb="reload">Reintentar</button></div>';
    else if (!list.length) h += '<div class="cb-empty"><b>Todavía no hay tripulantes en la organización.</b></div>';
    else {
      const counts = FILTERS.map(f => list.filter(x => f[2](stateOf(x), x)).length);
      const rows = cb.sel ? selRows() : rowsFiltered();
      const nOpen = list.filter(canOpen).length;
      h += selResHTML()
        + '<div class="cb-tools"><div class="cb-search">' + icon('i-search') + '<input id="cb-search" type="text" placeholder="Busca por nombre, correo, teléfono o referencia" value="' + esc(cb.q) + '" autocomplete="off"></div>'
        + (cb.sel ? '' : '<button class="set-btn ghost cb-sel-on" data-cb="sel-on"' + (nOpen ? '' : ' disabled title="Nadie tiene una cuenta de cobro por abrir"') + '>Abrir varias <i>' + nOpen + '</i></button>')
        + '<div class="cb-filters">' + FILTERS.map((f, i) => '<button class="' + (cb.filter === f[0] ? 'on' : '') + '" data-cb="filter" data-v="' + f[0] + '">' + esc(f[1]) + ' <i>' + counts[i] + '</i></button>').join('') + '</div></div>'
        + selHTML()
        + (rows.length ? '<div class="cb-list">' + rows.map(rowHTML).join('') + '</div>' : '<div class="cb-empty"><b>Nadie en este filtro.</b></div>');
    }
    h += '</div>';
    r.innerHTML = h;
    zMontar();
  }

  // ── acciones ─────────────────────────────────────────────────────────────
  const rowOf = (aux) => (cb.list || []).find(r => r.auxiliarProfileId === aux) || null;
  function openMode(aux, mode) {
    if (cb.open === aux && cb.mode === mode) { cb.open = null; cb.mode = null; paint(); return; }
    const r = rowOf(aux); if (!r) return;
    const acc = isObj(r.account) ? r.account : null;
    const cur = isObj(r.current) ? r.current : null;
    cb.open = aux; cb.mode = mode;
    if (mode === 'edit') {
      cb.form = acc ? {
        amountCOP: acc.amountCOP != null ? String(acc.amountCOP) : '', cutDay: acc.cutDay != null ? String(acc.cutDay) : '',
        dueDays: acc.dueDays != null ? String(acc.dueDays) : '', noticeDays: acc.noticeDays != null ? String(acc.noticeDays) : '',
        graceDays: acc.graceDays != null ? String(acc.graceDays) : '', amountNextCOP: acc.amountNextCOP != null ? String(acc.amountNextCOP) : '',
        startsOn: acc.startsOn || '', active: acc.active !== false,
      } : { amountCOP: '', cutDay: '', dueDays: '', noticeDays: '', graceDays: '', amountNextCOP: '', startsOn: '', active: true };
      cb.form.sector = r.manualSector || '';
      if (cb.settings === undefined) {
        const a = api();
        if (a) tryCall(() => a.adminSettings()).then(x => { cb.settings = x.e ? null : (isObj(x.v) ? x.v : null); if (cb.open === aux && cb.mode === 'edit' && !typing()) paint(); });
      }
      // Las tarifas (para la lista de sectores y el «vacío = la del sector»).
      if ('sector' in r && cb.rates === undefined) {
        loadRates().then(() => { if (cb.open === aux && cb.mode === 'edit') { if (typing()) patchEditHints(); else paint(); } });
      }
    } else if (mode === 'vac') {
      // Abre en el cobro que tiene vacaciones; si ninguno, en el primero que se pueda cambiar.
      const v = vacOfRow(r);
      const k = hasVac(v.cur) ? 'current' : hasVac(v.next) ? 'next'
        : admCan(v.cur) ? 'current' : v.next ? 'next' : 'current';
      cb.form = vacForm(r, k);
    } else if (mode === 'paid') {
      cb.form = { viaLabel: '', amountCOP: cur && cur.amountDueCOP != null ? String(cur.amountDueCOP) : '', paidOn: hoyISO(), note: '' };
      cb.file = null;
    } else if (mode === 'adjust') {
      cb.form = { amountCOP: cur && cur.amountCOP != null ? String(cur.amountCOP) : '', discountCOP: cur && num(cur.discountCOP) ? String(cur.discountCOP) : '', discountNote: (cur && cur.discountNote) || '' };
    } else if (mode === 'hist') {
      cb.form = {};
      const a = api();
      cb.detail[aux] = undefined;
      if (a) tryCall(() => a.adminDetail(aux)).then(x => { cb.detail[aux] = x.e ? null : (isObj(x.v) ? x.v : null); if (cb.open === aux && cb.mode === 'hist') paint(); signHist(aux); });
    }
    paint();
    const el = root() && root().querySelector('.cb-row.open input');
    if (el && mode !== 'hist') { try { el.focus(); } catch (_) { /* */ } }
  }
  async function run(key, fn, okMsg) {
    if (cb.busy) return;
    cb.busy = key; paint();
    let err = null, v;
    try { v = await fn(); } catch (e) { err = e; }
    cb.busy = null;
    if (err) { say((err && err.message) || 'No se pudo guardar'); paint(); return null; }
    if (okMsg) say(okMsg);
    return v === undefined ? true : v;
  }
  async function saveAcc(aux) {
    const f = cb.form;
    const r = rowOf(aux);
    const amount = digits(f.amountCOP);
    // 0094 / 30-sep: vacío vale solo si su sector (el escrito o el de su
    // residencia) tiene mensualidad. La de la organización ya no cuenta.
    const conSector = !!r && 'sector' in r;
    const secNow = String(f.sector || '').trim();
    const secBefore = String((r && r.manualSector) || '').trim();
    const secChanged = conSector && skey(secNow) !== skey(secBefore);
    const secRate = conSector ? rateFor(secNow || r.residenceSector) : null;
    // Sin 0094 (filas sin sector) manda lo que diga la base del monto efectivo,
    // salvo que lo efectivo fuera el propio que se está borrando.
    const acc0 = r && isObj(r.account) ? r.account : null;
    const hasEff = !conSector && !!acc0 && acc0.effectiveAmountCOP != null && acc0.amountCOP == null;
    if (amount == null && f.active !== false && !hasEff && !(secRate && secRate.monthlyCOP != null)) {
      say(conSector ? 'Falta el valor: escribe su valor propio (o carga la mensualidad de su sector en «Tarifas por sector»)' : 'Falta la mensualidad: escribe el monto');
      return;
    }
    if (secNow.length > 80) { say('El nombre del sector es muy largo (máximo 80)'); return; }
    if (amount != null && amount <= 0) { say('La mensualidad tiene que ser mayor que cero'); return; }
    const cut = digits(f.cutDay);
    if (cut != null && (cut < 1 || cut > 31)) { say('El día de corte va de 1 a 31'); return; }
    for (const k of ['dueDays', 'noticeDays', 'graceDays']) { const d = digits(f[k]); if (d != null && d > 28) { say('Los plazos van de 0 a 28 días'); return; } }
    const a = api(); if (!a) return;
    const ok = await run(aux, async () => {
      await a.adminSaveAccount(aux, {
        amountCOP: amount, cutDay: cut, dueDays: digits(f.dueDays), noticeDays: digits(f.noticeDays), graceDays: digits(f.graceDays),
        active: f.active !== false, amountNextCOP: digits(f.amountNextCOP), startsOn: f.startsOn || null,
      });
      // El sector va aparte (necesita la cuenta creada).
      if (secChanged) {
        if (typeof a.adminSetSector !== 'function') throw new Error('La cuenta quedó guardada, pero esta versión no guarda el sector');
        await a.adminSetSector(aux, secNow || null);
      }
    }, 'Cuenta guardada');
    if (ok) { cb.open = null; cb.mode = null; if (secChanged) cb.rates = undefined; loadAll(false); }
  }
  // Vacaciones marcadas por el jefe (0094).
  async function saveVac(aux) {
    const r = rowOf(aux); if (!r) return;
    const f = cb.form;
    const trips = digits(f.trips);
    if (!parts(f.startsOn) || !parts(f.endsOn)) { say('Faltan las fechas de las vacaciones'); return; }
    if (f.startsOn > f.endsOn) { say('Revisa las fechas: el regreso no puede ser antes de la salida'); return; }
    if (trips == null || trips > 200) { say('Los viajes van de 0 a 200'); return; }
    const a = api(); if (!a || typeof a.adminSetVacation !== 'function') return;
    const res = await run(aux, () => a.adminSetVacation(aux, { period: f.period === 'next' ? 'next' : 'current', startsOn: f.startsOn, endsOn: f.endsOn, trips }));
    if (!res) return;
    const v = isObj(res) && isObj(res.vacation) ? res.vacation : null;
    say((v ? 'Vacaciones marcadas: ' + vacLine(v) : 'Vacaciones marcadas') + (isObj(res) && res.reopened ? ' · el cobro se reabrió' : ''));
    cb.open = null; cb.mode = null; loadAll(false);
  }
  async function cancelVac(aux, period) {
    const r = rowOf(aux); if (!r) return;
    const p = vacPeriodOf(r, period);
    const vac = p && isObj(p.vacation) ? p.vacation : null;
    if (!vac) return;
    if (typeof window.confirm === 'function' && !window.confirm('¿Cancelar las vacaciones de ' + (r.name || 'este tripulante') + '? '
      + (p.statementZero ? 'Ese cobro quedó saldado solo en $0: se reabre con la mensualidad y hay que pagarlo.'
        : p.statementPaid ? 'Ese cobro ya está pagado: su monto no cambia (sigue como cobro de vacaciones).'
        : 'Ese cobro vuelve a la mensualidad.'))) return;
    const a = api(); if (!a || typeof a.adminCancelVacation !== 'function') return;
    const ok = await run(aux, () => a.adminCancelVacation(aux, period), 'Vacaciones canceladas');
    if (ok) { cb.open = null; cb.mode = null; loadAll(false); }
  }
  // Tarifas por sector (0094). Los dos vacíos = se borra la tarifa.
  function rateVals(f) {
    const m = digits(f.monthlyCOP), p = digits(f.perTripCOP);
    if ((m != null && (m <= 0 || m > 10000000)) || (p != null && (p <= 0 || p > 10000000))) { say('Los valores van de $1 a $10.000.000'); return null; }
    return { monthlyCOP: m, perTripCOP: p };
  }
  async function saveRate(k) {
    const s = isObj(cb.rates) && Array.isArray(cb.rates.sectors) ? cb.rates.sectors.find(x => isObj(x) && skey(x.sector) === k) : null;
    if (!s) return;
    const v = rateVals(cb.rform[k] || {}); if (!v) return;
    const a = api(); if (!a || typeof a.adminSaveSectorRate !== 'function') return;
    const gone = v.monthlyCOP == null && v.perTripCOP == null;
    const ok = await run('r', () => a.adminSaveSectorRate(s.sector, v), gone ? 'Tarifa de ' + s.sector + ' borrada' : 'Tarifa de ' + s.sector + ' guardada');
    if (ok) { await loadRates(); paint(); loadAll(true); }
  }
  // «Que paguen la del sector» (0094): quita el valor propio a todos los de ese
  // sector. Rige desde el próximo corte (las cuentas de cobro abiertas no cambian).
  async function useRate(k) {
    const s = isObj(cb.rates) && Array.isArray(cb.rates.sectors) ? cb.rates.sectors.find(x => isObj(x) && skey(x.sector) === k) : null;
    if (!s || num(s.monthlyCOP) == null) return;
    const own = num(s.crewOwn) || 0;
    const a = api(); if (!a || typeof a.adminUseSectorRate !== 'function') return;
    if (typeof window.confirm === 'function' && !window.confirm('¿Quitar el valor propio a ' + pl(own, 'tripulante', 'tripulantes') + ' de ' + s.sector
      + '? Desde su próximo corte pagan la del sector: ' + money(num(s.monthlyCOP)) + '. Las cuentas de cobro ya abiertas no cambian.')) return;
    const r = await run('r', () => a.adminUseSectorRate(s.sector));
    if (!r) return;
    const n = isObj(r) ? num(r.cleared) : null;
    say(n == null ? 'Listo: pagan la del sector desde su próximo corte'
      : n === 0 ? 'Nadie de ' + s.sector + ' tenía valor propio'
      : pl(n, 'cuenta', 'cuentas') + ' de ' + s.sector + (n === 1 ? ' pasa' : ' pasan') + ' a la del sector desde su próximo corte');
    await loadRates(); paint(); loadAll(true);
  }
  async function addRate() {
    const f = cb.rnew || {};
    const name = String(f.sector || '').trim();
    if (!name) { say('Escribe el nombre del sector'); return; }
    if (name.length > 80) { say('El nombre del sector es muy largo (máximo 80)'); return; }
    const v = rateVals(f); if (!v) return;
    if (v.monthlyCOP == null && v.perTripCOP == null) {
      // 0109: solo el nombre = dibujarlo primero (se crea al guardar el dibujo).
      if (!cb.zmapa) { say('Escribe la mensualidad o el valor por viaje'); return; }
      if (zSectors().some(x => skey(x.sector) === skey(name))) { say('Ese sector ya existe: usa «Dibujar» en su fila'); return; }
      cb.zren = null;
      const pal = typeof MAPA_ZONAS_COLORES !== 'undefined' ? MAPA_ZONAS_COLORES : ['#E2551A'];
      cb.zmapa.editar(name, pal[zSectors().length % pal.length], null);
      paint();
      say('Marca en el mapa las esquinas de ' + name);
      return;
    }
    const a = api(); if (!a || typeof a.adminSaveSectorRate !== 'function') return;
    const ok = await run('r', () => a.adminSaveSectorRate(name, v), 'Tarifa de ' + name + ' guardada');
    if (ok) { cb.rnew = { sector: '', monthlyCOP: '', perTripCOP: '' }; await loadRates(); paint(); loadAll(true); }
  }
  async function excelAct() {
    if (cb.busy) return;
    cb.busy = 'x';
    let r = null;
    try { r = await balExcel(); } catch (e) { say('No se pudo armar el Excel: ' + ((e && e.message) || 'error')); }
    cb.busy = null;
    if (r) say('Excel listo: ' + r.file);
    paint();
  }
  async function savePaid(aux) {
    const r = rowOf(aux); const cur = r && isObj(r.current) ? r.current : null;
    if (!cur) return;
    const f = cb.form;
    if (f.paidOn && f.paidOn > hoyISO()) { say('La fecha del pago no puede ser futura'); return; }
    const a = api(); if (!a) return;
    const vals = { viaLabel: String(f.viaLabel || '').trim() || null, amountCOP: digits(f.amountCOP), paidOn: f.paidOn || null, note: String(f.note || '').trim() || null };
    // 0115: con el comprobante adjunto, se sube a su carpeta y queda aprobado con el pago.
    const file = cb.file;
    if (file && typeof a.adminMarkPaidWithProof !== 'function') { say('Esta versión no adjunta comprobantes: quita el archivo'); return; }
    const ok = await run(aux, () => (file ? a.adminMarkPaidWithProof(cur.id, r.profileId, file, vals) : a.adminMarkPaid(cur.id, vals)),
      (r.name ? r.name + ' quedó al día' : 'Quedó al día') + (file ? ' · con su comprobante' : ''));
    if (ok) { cb.open = null; cb.mode = null; cb.file = null; loadAll(false); }
  }
  // 0115: «Plazo desde hoy»: misma cuenta de cobro, los días para pagar vuelven a
  // contar desde hoy y se le quita la pausa.
  async function restartTerms(aux) {
    const r = rowOf(aux); const cur = r && isObj(r.current) ? r.current : null;
    if (!cur || cur.paid) return;
    const a = api(); if (!a || typeof a.adminRestartTerms !== 'function') return;
    const nueva = lateOf(r).dueFromToday;
    const mesDe = MES[((parts(cur.periodStart) || { mo: 1 }).mo) - 1];
    if (typeof window.confirm === 'function' && !window.confirm('¿Darle a ' + (r.name || 'este tripulante') + ' plazo desde hoy? Su cuenta de '
      + mesDe + ' vencería el ' + fmtDay(nueva) + (cur.blocked ? ', se le quita la pausa' : '') + ' y le llega la notificación.')) return;
    const res = await run(aux, () => a.adminRestartTerms(cur.id));
    if (!res) return;
    say((r.name ? r.name + ': ' : '') + 'vence el ' + fmtDay(isObj(res) && res.dueDate ? res.dueDate : nueva));
    loadAll(false);
  }
  // 0196: dejar pedir a una cuenta nueva sin su primera mensualidad.
  async function firstWaive(aux) {
    const r = rowOf(aux);
    const a = api(); if (!a || typeof a.adminFirstWaive !== 'function' || !firstDue(r)) return;
    if (typeof window.confirm === 'function' && !window.confirm('¿Dejar que ' + (r.name || 'este tripulante') + ' pida traslados sin pagar su primera mensualidad?\n\n'
      + 'Queda como cualquier cuenta de siempre: le cobras cuando le abras su cuenta de cobro.')) return;
    const res = await run(aux, () => a.adminFirstWaive(aux));
    if (!res) return;
    say((r.name ? r.name + ': ' : '') + 'ya puede pedir traslados');
    loadAll(false);
  }
  async function firstToggle() {
    const a = api(); if (!a || typeof a.adminFirstSet !== 'function' || !cb.first) return;
    const on = !cb.first.enabled;
    if (typeof window.confirm === 'function' && !window.confirm(on
      ? '¿Encender «primera mensualidad»?\n\nDesde ahora, quien cree su cuenta no podrá pedir traslados hasta que apruebes su primer pago. Las cuentas que ya existen no cambian.'
      : '¿Apagar «primera mensualidad»?\n\nLas cuentas nuevas vuelven a poder pedir traslados sin haber pagado.')) return;
    const res = await run('first', () => a.adminFirstSet(on));
    if (!res) return;
    say(on ? 'Primera mensualidad: encendido' : 'Primera mensualidad: apagado');
    loadAll(false);
  }
  // 0115: abrir varias a la vez (el panel «Abrir varias»).
  function selOn() {
    cb.sel = { ids: new Set(), cut: 'todos', fromToday: true, notify: true };
    cb.selRes = null; cb.open = null; cb.mode = null;
    paint();
  }
  async function selGo() {
    const s = cb.sel; if (!s) return;
    const picked = selPicked();
    if (!picked.length) { say('Marca a quiénes abrirles la cuenta'); return; }
    const a = api(); if (!a || typeof a.adminOpenMany !== 'function') { say('Esta versión no abre varias a la vez'); return; }
    const nEarly = picked.filter(earlyOf).length;
    if (typeof window.confirm === 'function' && !window.confirm('¿Abrir ' + pl(picked.length, 'cuenta de cobro', 'cuentas de cobro') + '? '
      + (nEarly === picked.length ? ''
        : (s.fromToday ? 'Los días para pagar cuentan desde hoy. ' : 'Los días para pagar cuentan desde su día de corte. ')
          + (s.notify ? 'A cada uno le llega la notificación. ' : 'Sin notificación: lo ven al entrar a Pagos. '))
      + (nEarly ? pl(nEarly, 'es', 'son') + ' del próximo corte (por adelantado): el plazo y la notificación empiezan el día de su corte.' : ''))) return;
    const res = await run('sel', () => a.adminOpenMany(picked.map(r => r.auxiliarProfileId), { fromToday: s.fromToday, notify: s.notify }));
    if (!res) return;
    cb.sel = null;
    cb.selRes = isObj(res) ? res : { opened: [], skipped: [] };
    const n = Array.isArray(cb.selRes.opened) ? cb.selRes.opened.length : 0;
    say(n === 1 ? 'Se abrió 1 cuenta de cobro' : 'Se abrieron ' + n + ' cuentas de cobro');
    loadAll(false);
  }
  // 0190: el descuento por referidos lo escribe la base con el motivo
  // «Referidos (2) · 30 %» (aux_referrals_label) y el jefe no lo puede editar.
  function isRefNote(s) { return /^Referidos \(\d+\) · \d+ %$/.test(String(s || '')); }
  function balRef(rows) {
    const l = (rows || []).filter(x => isRefNote(x.discountNote) && num(x.discountCOP) > 0);
    return { count: l.length, cop: l.reduce((s, x) => s + (num(x.discountCOP) || 0), 0) };
  }
  function balRefSub(rows) {
    const r = balRef(rows);
    return r.count ? 'De eso, referidos: ' + money(r.cop) + ' (' + pl(r.count, 'cuenta', 'cuentas') + ')' : '';
  }
  async function saveAdjust(aux) {
    const r = rowOf(aux); const cur = r && isObj(r.current) ? r.current : null;
    if (!cur) return;
    const f = cb.form;
    const amount = digits(f.amountCOP), disc = digits(f.discountCOP);
    if (amount != null && amount <= 0) { say('El monto tiene que ser mayor que cero'); return; }
    const base = amount != null ? amount : num(cur.amountCOP);
    if (disc != null && base != null && disc > base) { say('El descuento no puede ser mayor que el monto'); return; }
    const a = api(); if (!a) return;
    const ok = await run(aux, () => a.adminAdjust(cur.id, { amountCOP: amount, discountCOP: disc == null ? 0 : disc, discountNote: String(f.discountNote || '').trim() || null }), 'Cuenta de cobro ajustada');
    if (ok) { cb.open = null; cb.mode = null; loadAll(false); }
  }
  async function openStatement(aux) {
    const a = api(); if (!a) return;
    // 0115: si su corte ya pasó tanto que con esa fecha quedaría vencida (o
    // pausada), se abre con los días para pagar desde hoy (preguntando antes).
    const r = rowOf(aux);
    // 0123: la del próximo corte, por adelantado: sin vencer ni pausar, y la
    // notificación sale el día de su corte (la abre la misma función de «varias»).
    if (r && earlyOf(r) && typeof a.adminOpenMany === 'function') {
      const res = await run(aux, () => a.adminOpenMany([aux], { fromToday: false, notify: false }));
      if (!res) return;
      const op = isObj(res) && Array.isArray(res.opened) ? res.opened[0] : null;
      const sk = isObj(res) && Array.isArray(res.skipped) ? res.skipped : [];
      say(op ? 'Se abrió la de ' + mesOf(op.periodStart) + ' por adelantado: vence el ' + fmtDay(op.dueDate)
        : 'No se abrió: ' + ((sk[0] && sk[0].reason) || 'sin motivo'));
      loadAll(false);
      return;
    }
    const late = r ? lateOf(r) : null;
    if (late && late.vencida && typeof a.adminOpenMany === 'function') {
      if (typeof window.confirm === 'function' && !window.confirm('Su corte fue el ' + fmtDay(late.cut) + ': con esa fecha '
        + (late.pausada ? 'quedaría vencida y con las reservas pausadas' : 'quedaría vencida') + ' de una vez. Se abre con los días para pagar desde hoy: vence el '
        + fmtDay(late.dueFromToday) + ' y le llega la notificación. ¿Abrir?')) return;
      const res = await run(aux, () => a.adminOpenMany([aux], { fromToday: true, notify: true }));
      if (!res) return;
      const sk = isObj(res) && Array.isArray(res.skipped) ? res.skipped : [];
      say(sk.length ? 'No se abrió: ' + ((sk[0] && sk[0].reason) || 'sin motivo') : 'Cuenta de cobro abierta: vence el ' + fmtDay(late.dueFromToday));
      loadAll(false);
      return;
    }
    const ok = await run(aux, () => a.adminOpenStatement(aux), 'Cuenta de cobro abierta');
    if (ok) loadAll(false);
  }
  async function approve(id) {
    const p = (cb.proofs || []).find(x => x.id === id);
    const a = api(); if (!a || !p) return;
    const ok = await run(id, () => a.adminApprove(id), (p.name ? p.name + ' quedó al día' : 'Comprobante aprobado'));
    if (ok) loadAll(false);
  }
  async function rejectGo(id) {
    const reason = cb.reason;
    if (!reason || REASONS().indexOf(reason) < 0) { say('Elige el motivo del rechazo'); return; }
    const a = api(); if (!a) return;
    const ok = await run(id, () => a.adminReject(id, reason), 'Comprobante rechazado');
    if (ok) { cb.rejecting = null; cb.reason = null; loadAll(false); }
  }
  async function saveMethod() {
    const f = cb.mform || {};
    if (!String(f.label || '').trim() || !String(f.number || '').trim()) { say('Falta el nombre o el número'); return; }
    const a = api(); if (!a) return;
    const ok = await run('m', () => a.adminSaveMethod({
      id: f.id || undefined, kind: f.kind || 'bank', label: String(f.label).trim(), accountType: String(f.accountType || '').trim() || null,
      number: String(f.number).trim(), holderName: String(f.holderName || '').trim() || null, holderNit: String(f.holderNit || '').trim() || null,
      position: f.position != null ? f.position : (cb.methods || []).length, active: f.active !== false,
    }), 'Método guardado');
    if (ok) { cb.mform = null; loadPanel(); }
  }
  async function toggleMethod(id, on) {
    const a = api(); if (!a) return;
    const ok = await run('m', () => a.adminSetMethodActive(id, !on), on ? 'Método desactivado' : 'Método activado');
    if (ok) loadPanel();
  }
  async function delMethod(id) {
    const m = (cb.methods || []).find(x => x.id === id);
    if (typeof window.confirm === 'function' && !window.confirm('¿Borrar ' + ((m && m.label) || 'este método') + '? El tripulante deja de verlo.')) return;
    const a = api(); if (!a) return;
    const ok = await run('m', () => a.adminDeleteMethod(id), 'Método borrado');
    if (ok) loadPanel();
  }
  async function saveSettings() {
    const f = cb.sform || {};
    for (const k of ['dueDays', 'noticeDays', 'graceDays']) { const d = digits(f[k]); if (d != null && d > 28) { say('Los plazos van de 0 a 28 días'); return; } }
    const hasEarly = isObj(cb.settings) && cb.settings.hasEarly;
    const eod = hasEarly ? digits(f.earlyOpenDay != null ? f.earlyOpenDay : settingsForm(cb.settings).earlyOpenDay) : null;
    if (eod != null && (eod < 1 || eod > 28)) { say('El día de apertura va del 1 al 28'); return; }
    const a = api(); if (!a) return;
    const row = {
      dueDays: digits(f.dueDays), noticeDays: digits(f.noticeDays), graceDays: digits(f.graceDays),
      holderName: String(f.holderName || '').trim() || null, holderNit: String(f.holderNit || '').trim() || null,
    };
    if (hasEarly) row.earlyOpenDay = eod;
    const ok = await run('s', () => a.adminSaveSettings(row), 'Valores guardados');
    if (ok) { cb.sform = null; cb.settings = undefined; loadPanel(); loadAll(true); }
  }

  function onClick(e) {
    const el = e.target && e.target.closest ? e.target.closest('[data-cb]') : null;
    if (!el || el.disabled) return;
    const k = el.getAttribute('data-cb');
    const aux = el.getAttribute('data-aux');
    const id = el.getAttribute('data-id');
    switch (k) {
      case 'reload': cb.urls = {}; cb.signed = {}; loadAll(false); if (cb.panel) loadPanel(); if (cb.view === 'balance') { cb.bal = undefined; loadBal(); } break;
      case 'filter': cb.filter = el.getAttribute('data-v') || 'todos'; paint(); break;
      case 'panel': {
        const v = el.getAttribute('data-v');
        cb.panel = cb.panel === v ? null : v;
        cb.mform = null; cb.sform = null;
        if (cb.zmapa && zEditing()) cb.zmapa.terminar();   // cerrar el panel suelta el dibujo a medias
        cb.zren = null;
        if (cb.panel === 'methods') cb.methods = undefined;
        if (cb.panel === 'settings') cb.settings = undefined;
        if (cb.panel === 'rates') cb.rates = undefined;
        paint(); if (cb.panel) loadPanel();
        break;
      }
      case 'view': {
        const v = el.getAttribute('data-v') === 'balance' ? 'balance' : 'cuentas';
        if (v === cb.view) break;
        cb.view = v; cb.open = null; cb.mode = null;
        paint();
        if (v === 'balance' && cb.bal === undefined) loadBal();
        break;
      }
      case 'bal-reload': cb.bal = undefined; loadBal(); break;
      case 'bal-xlsx': excelAct(); break;
      case 'save-vac': saveVac(aux); break;
      case 'vac-cancel': cancelVac(aux, el.getAttribute('data-p') === 'next' ? 'next' : 'current'); break;
      case 'rate-save': saveRate(el.getAttribute('data-k')); break;
      case 'rate-add': addRate(); break;
      case 'rate-use': useRate(el.getAttribute('data-k')); break;
      case 'z-ver': { const s = zSector(el.getAttribute('data-k')); if (s && cb.zmapa) cb.zmapa.enfocar(s.sector); break; }
      case 'z-dibujar': zDibujar(el.getAttribute('data-k')); break;
      case 'z-deshacer': if (cb.zmapa) cb.zmapa.deshacer(); break;
      case 'z-cancelar': if (cb.zmapa) cb.zmapa.terminar(); paint(); break;
      case 'z-guardar': zGuardar(); break;
      case 'z-ren': { const s = zSector(el.getAttribute('data-k')); if (s) { cb.zren = skey(s.sector); cb.zrenVal = s.sector; paint(); } break; }
      case 'z-ren-ok': zRenombrar(); break;
      case 'z-ren-no': cb.zren = null; paint(); break;
      case 'z-quitar': zQuitar(el.getAttribute('data-k')); break;
      case 'mode': openMode(aux, el.getAttribute('data-m')); break;
      case 'close': cb.open = null; cb.mode = null; cb.file = null; paint(); break;
      // 0115
      case 'restart': restartTerms(aux); break;
      case 'first-waive': firstWaive(aux); break;
      case 'first-toggle': firstToggle(); break;
      case 'sel-on': selOn(); break;
      case 'sel-off': cb.sel = null; paint(); break;
      case 'sel-cut': if (cb.sel) { const v = el.getAttribute('data-v'); cb.sel.cut = v === 'todos' ? 'todos' : Number(v); paint(); } break;
      case 'sel-go': selGo(); break;
      case 'selres-off': cb.selRes = null; paint(); break;
      case 'save-acc': saveAcc(aux); break;
      case 'save-paid': savePaid(aux); break;
      case 'save-adjust': saveAdjust(aux); break;
      case 'open-st': openStatement(aux); break;
      case 'approve': approve(id); break;
      // 28-oct
      case 'proof-open': {
        const path = el.getAttribute('data-path');
        const s = cb.signed[path];
        // Enlace de hace menos de 8 min: se abre como cualquier enlace. Vencido: se firma otro.
        if (el.tagName === 'A' && freshUrl(s) && el.getAttribute('href') === s.url) break;
        e.preventDefault(); openProof(path);
        break;
      }
      case 'proof-open-at': {
        const a = api(), at = el.getAttribute('data-at');
        openProof(null, () => (a && typeof a.adminProofFile === 'function' ? a.adminProofFile(aux, at) : null));
        break;
      }
      case 'reject': cb.rejecting = id; cb.reason = null; paint(); break;
      case 'reject-cancel': cb.rejecting = null; cb.reason = null; paint(); break;
      case 'reject-go': rejectGo(id); break;
      case 'm-new': cb.mform = { kind: 'bank' }; paint(); break;
      case 'm-edit': { const m = (cb.methods || []).find(x => x.id === id); if (m) { cb.mform = Object.assign({}, m); paint(); } break; }
      case 'm-cancel': cb.mform = null; paint(); break;
      case 'm-save': saveMethod(); break;
      case 'm-toggle': toggleMethod(id, el.getAttribute('data-on') === '1'); break;
      case 'm-del': delMethod(id); break;
      case 's-save': saveSettings(); break;
      default: break;
    }
  }
  function onInput(e) {
    const t = e.target; if (!t) return;
    if (t.id === 'cb-search') {
      cb.q = t.value;
      const r = root(); const list = r && r.querySelector('.cb-list, .cb-tools + .cb-empty, .cb-sel + .cb-empty');
      const rows = cb.sel ? selRows() : rowsFiltered();
      const html = rows.length ? '<div class="cb-list">' + rows.map(rowHTML).join('') + '</div>' : '<div class="cb-empty"><b>Nadie en este filtro.</b></div>';
      if (list) list.outerHTML = html;
      if (cb.sel) paintSel();
      return;
    }
    // 0115: las casillas de «Abrir varias» (se lee checked: input y change llegan los dos).
    if (t.hasAttribute('data-cbpick')) {
      if (!cb.sel) return;
      const id = t.getAttribute('data-cbpick');
      if (t.checked) cb.sel.ids.add(id); else cb.sel.ids.delete(id);
      paintSel();
      return;
    }
    if (t.hasAttribute('data-cbsel')) {
      if (!cb.sel) return;
      const k = t.getAttribute('data-cbsel');
      if (k === 'all') selRows().filter(canOpen).forEach(r => { if (t.checked) cb.sel.ids.add(r.auxiliarProfileId); else cb.sel.ids.delete(r.auxiliarProfileId); });
      else if (k === 'today' && t.checked) cb.sel.fromToday = true;
      else if (k === 'cut' && t.checked) cb.sel.fromToday = false;
      else if (k === 'notify') cb.sel.notify = !!t.checked;
      paintSel();
      return;
    }
    // 0115: el comprobante que adjunta el jefe en «Marcar pagado».
    if (t.hasAttribute('data-cbfile')) {
      cb.file = t.files && t.files[0] ? t.files[0] : null;
      const hint = t.closest('.cb-f') && t.closest('.cb-f').querySelector('[data-cbfile-hint]');
      if (hint) hint.textContent = fileHint();
      return;
    }
    if (t.hasAttribute('data-cbf')) {
      const k = t.getAttribute('data-cbf');
      cb.form[k] = t.type === 'checkbox' ? t.checked : t.value;
      if (k === 'sector' && cb.mode === 'edit') { patchEditHints(); return; }
      // Vacaciones: cambiar el cobro trae sus fechas; los viajes recalculan en vivo.
      if (cb.mode === 'vac' && cb.open) {
        const r = rowOf(cb.open);
        if (k === 'period' && r && e.type === 'change') { cb.form = vacForm(r, t.value === 'next' ? 'next' : 'current'); paint(); return; }
        const calc = r && t.closest('.cb-ed') && t.closest('.cb-ed').querySelector('[data-cb-vac-calc]');
        if (calc) calc.textContent = vacCalcText(r);
      }
      return;
    }
    if (t.hasAttribute('data-cbt')) {
      const k = t.getAttribute('data-k');
      cb.rform[k] = cb.rform[k] || { monthlyCOP: '', perTripCOP: '' };
      cb.rform[k][t.getAttribute('data-cbt')] = t.value;
      return;
    }
    if (t.hasAttribute('data-cbz')) { cb.zrenVal = t.value; return; }
    if (t.hasAttribute('data-cbt-new')) { cb.rnew = cb.rnew || {}; cb.rnew[t.getAttribute('data-cbt-new')] = t.value; return; }
    if (t.hasAttribute('data-cbb')) {
      // El mes del balance: se pide al confirmar el campo (change), no en cada tecla.
      if (e.type !== 'change') return;
      const m = /^(\d{4})-(\d{2})$/.exec(String(t.value || ''));
      if (!m || m[0] === balMonthNow()) return;
      cb.balMonth = m[0]; cb.bal = undefined;
      loadBal();
      return;
    }
    if (t.hasAttribute('data-cbm')) { cb.mform = cb.mform || {}; cb.mform[t.getAttribute('data-cbm')] = t.value; return; }
    if (t.hasAttribute('data-cbs')) { cb.sform = cb.sform || settingsForm(isObj(cb.settings) ? cb.settings : {}); cb.sform[t.getAttribute('data-cbs')] = t.value; return; }
    if (t.hasAttribute('data-cbr')) {
      cb.reason = t.value;
      const btn = t.closest('.cb-reasons') && t.closest('.cb-reasons').querySelector('[data-cb="reject-go"]');
      if (btn) btn.disabled = !cb.reason || !!cb.busy;
    }
  }
  function bind() {
    const r = root();
    if (!r || cb.bound) return;
    cb.bound = true;
    r.addEventListener('click', onClick);
    r.addEventListener('input', onInput);
    r.addEventListener('change', onInput);
  }

  // ── entrada / salida de la pestaña ───────────────────────────────────────
  function visible() {
    const r = root();
    const sec = r && r.closest('section');
    return !!(r && (!sec || !sec.classList.contains('hidden')));
  }
  function stopCobroTimer() { if (cb.poll) { clearInterval(cb.poll); cb.poll = null; } }
  function renderCobro() {
    paint();
    loadAll(cb.list !== undefined);
    if (cb.panel) loadPanel();
    stopCobroTimer();
    cb.poll = setInterval(() => { if (visible() && document.visibilityState !== 'hidden') loadAll(true); }, CB_POLL_MS);
  }
  function focusAux(aux) {
    if (!aux) return;
    if (!Array.isArray(cb.list)) { cb.pendingAux = aux; return; }
    cb.pendingAux = null;
    if (!rowOf(aux)) return;
    cb.filter = 'todos'; cb.q = '';
    const r = rowOf(aux);
    if (cb.open !== aux) openMode(aux, r && isObj(r.account) ? 'hist' : 'edit');
    else paint();
    const el = root() && root().querySelector('.cb-row[data-aux="' + (window.CSS && CSS.escape ? CSS.escape(aux) : aux) + '"]');
    if (el && typeof el.scrollIntoView === 'function') { try { el.scrollIntoView({ block: 'center' }); } catch (_) { /* */ } }
  }

  // ── enlace profundo #/cobro?aux=<id> (solo el jefe) ──────────────────────
  const esJefe = () => {
    try { return typeof state !== 'undefined' && !!state && !!state.profile && state.profile.role === 'admin'; }
    catch (_) { return false; }
  };
  function leerHash() {
    const m = String(location.hash || '').match(/^#\/cobro(?:\?(.*))?$/i);
    if (!m) return null;
    return { aux: new URLSearchParams(m[1] || '').get('aux') || null };
  }
  function tomarHash() {
    const d = leerHash(); if (!d || !esJefe()) return false;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (_) { /* */ }
    if (d.aux) cb.pendingAux = d.aux;
    if (typeof setTab === 'function') setTab('cobro');                 // core.js (ámbito global)
    else renderCobro();
    if (d.aux && Array.isArray(cb.list)) focusAux(d.aux);
    return true;
  }
  window.addEventListener('hashchange', () => { try { tomarHash(); } catch (_) { /* */ } });
  // En frío: core cae a la consola con setTab('consola'); se espera a ese setTab
  // (state.activeTab cambia) y ahí se abre la pestaña. Tope: 60 s.
  (function cbDeepLinkAlArrancar() {
    if (!leerHash()) return;
    let inicial;
    try { inicial = (typeof state !== 'undefined' && state) ? state.activeTab : undefined; } catch (_) { /* */ }
    let n = 0;
    const iv = setInterval(() => {
      n++;
      let rol = null, entro = false;
      try {
        rol = (typeof state !== 'undefined' && state && state.profile) ? state.profile.role : null;
        entro = !!rol && state.activeTab !== inicial;
      } catch (_) { /* */ }
      if (entro || (!!rol && rol !== 'admin') || n > 240 || !leerHash()) {
        clearInterval(iv);
        if (entro && rol === 'admin') { try { tomarHash(); } catch (_) { /* */ } }
      }
    }, 250);
  })();

  // 0195 (6-dic-2026): la pestaña «Cobros» de finanzas (finanzas-cobros.js) muestra
  // este mismo balance en formato de celular y sin nada que cambie. Los estados,
  // sus nombres y el Excel salen de AQUÍ, para que no haya dos versiones.
  renderCobro.balance = {
    estado: BAL_STATE,                                  // fila del balance → clave del estado
    etiqueta: stLabel,                                  // clave → «Al día», «En mora», «Por revisar»…
    tono: (k) => (TONES[k] || TONES.pendiente)[1],      // clave → ok · error · warn · info · block · neutral · muted
    pago: payState,                                     // fila de «Comprobantes y pagos» → su estado en palabras
    excel: (b) => balExcel(b),                          // el mismo archivo de cuatro hojas
  };
  renderCobro.focus = focusAux;
  renderCobro._state = () => cb;       // para pruebas
  window.renderCobro = renderCobro;
  window.stopCobroTimer = stopCobroTimer;
})();
