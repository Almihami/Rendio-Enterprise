// shift-flow.js — Inicio de turno (Etapa 1 módulo conductor)
// Wizard de 6 pasos fiel al diseño de /Visual (Conductor.html):
//   1. Selección de vehículo   4. Kilometraje inicial
//   2. Checklist pre-operacional  5. Novedades / observaciones
//   3. Fotos (11: 4 exteriores, tablero, guantera, tarjeta,   6. Confirmar e iniciar
//      2 puertas, kit de carretera y llanta de repuesto)
//
// Persistencia (al confirmar, en orden) — REORDENADO el 2026-09-06:
//   1. shift → shifts  2. inspección → inspections  3. RPC start_shift/abort_shift
//   …el turno ya está asegurado…
//   4. fotos → bucket 'inspections'  5. inspection_photos  6. novedades → incidents
// Los pasos 4-6 van con reintentos y NO pueden tumbar el turno. Ver onConfirm
// para por qué (caso Juan Esteban, producción).
//
// Integración: app.js llama ShiftFlow.init(profile) al entrar como conductor.
(function () {
  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtKm = (n) => Number(n || 0).toLocaleString('es-CO');

  // Checklist diario OFICIAL (27 ítems, 6 secciones). Es el respaldo si la BD no
  // responde; normalmente se cargan desde inspection_checklist_items (0024+0028).
  const CHECKLIST_FALLBACK = [
    { id: 'ext_golpes',   category: 'Exterior',        label: 'No presenta golpes o daños nuevos', detail: 'Si hay golpe, adjunta una foto del daño.' },
    { id: 'ext_vidrios',  category: 'Exterior',        label: 'Vidrios y espejos en buen estado' },
    { id: 'ext_luz_del',  category: 'Exterior',        label: 'Luces delanteras funcionando' },
    { id: 'ext_luz_tra',  category: 'Exterior',        label: 'Luces traseras funcionando' },
    { id: 'ext_direcc',   category: 'Exterior',        label: 'Direccionales funcionando' },
    { id: 'ext_freno',    category: 'Exterior',        label: 'Luces de freno funcionando' },
    { id: 'ext_placa',    category: 'Exterior',        label: 'Placa visible y en buen estado' },
    { id: 'lla_repuesto', category: 'Llantas',         label: 'Llanta de repuesto disponible' },
    { id: 'lla_estado',   category: 'Llantas',         label: 'Llantas sin cortes, deformaciones o desgaste excesivo' },
    { id: 'niv_aceite',   category: 'Niveles y motor', label: 'Nivel de aceite correcto' },
    { id: 'niv_refrig',   category: 'Niveles y motor', label: 'Nivel de refrigerante correcto' },
    { id: 'niv_frenos',   category: 'Niveles y motor', label: 'Nivel de líquido de frenos correcto' },
    { id: 'niv_fugas',    category: 'Niveles y motor', label: 'Sin fugas visibles debajo del vehículo' },
    { id: 'niv_bateria',  category: 'Niveles y motor', label: 'Batería en buen estado visiblemente' },
    { id: 'seg_extintor', category: 'Seguridad',       label: 'Extintor vigente y accesible' },
    { id: 'seg_kit',      category: 'Seguridad',       label: 'Kit de carretera visiblemente completo' },
    { id: 'seg_cintur',   category: 'Seguridad',       label: 'Cinturones de seguridad funcionando' },
    { id: 'seg_pito',     category: 'Seguridad',       label: 'Pito funcionando' },
    { id: 'ope_frenos',   category: 'Operación',       label: 'Frenos responden correctamente' },
    { id: 'ope_direcc',   category: 'Operación',       label: 'Dirección sin anomalías' },
    { id: 'ope_aire',     category: 'Operación',       label: 'Aire acondicionado funcionando' },
    { id: 'ope_tablero',  category: 'Operación',       label: 'Tablero sin alertas encendidas' },
    { id: 'ope_combust',  category: 'Operación',       label: 'Combustible suficiente para la jornada' },
    { id: 'doc_soat',     category: 'Documentación',   label: 'SOAT vigente' },
    { id: 'doc_tecno',    category: 'Documentación',   label: 'Revisión técnico-mecánica vigente' },
    { id: 'doc_tarjeta',  category: 'Documentación',   label: 'Tarjeta de propiedad disponible' },
    { id: 'doc_empresa',  category: 'Documentación',   label: 'Documentos requeridos por la empresa disponibles' },
  ];

  // Checklist activo: se carga desde la BD en init() (Api.listChecklistItems, 0024);
  // fallback a los fijos si la migración no está o la organización no tiene ítems.
  let ckItems = CHECKLIST_FALLBACK;
  // Checklist de todos los días, sin los ítems de nivel preventivo. Sobre esta
  // base se suman los del nivel cuando el carro elegido cruzó un múltiplo de km
  // (0073): así el conductor mide espesor de pastillas el turno que toca, y no
  // todos los días.
  let ckBase = CHECKLIST_FALLBACK;
  let ckTierFor = null;   // vehículo para el que ya se resolvieron los niveles

  // Añade al checklist los ítems de los niveles pendientes del vehículo elegido.
  // Best-effort: si algo falla, el conductor hace su inspección normal.
  async function applyTierChecklist(vehicleId) {
    ckItems = ckBase;
    sf.tierKms = [];
    if (!vehicleId) return;
    try {
      const tiers = await Api.pendingInspectionTiers(vehicleId);
      if (!tiers || !tiers.length) return;
      const kms = tiers.map(t => t.every_km);
      const extra = await Api.listChecklistItemsForTiers(kms);
      if (!extra.length) return;
      sf.tierKms = kms;
      ckItems = ckBase.concat(extra.map(it => ({
        id: it.id,
        label: it.label,
        detail: it.hint || '',
        // Se agrupan aparte para que se note que es la revisión del nivel.
        category: 'Revisión de ' + Number(it.tier_every_km).toLocaleString('es-CO') + ' km',
      })));
    } catch (e) { /* sin 0073 o sin niveles: queda el checklist normal */ }
  }

  // photo_type del enum inspection_photo_type: front|left|right|rear|dashboard (0016)
  // + glovebox|door_left|door_right (0042, fotos "sin basura")
  // + road_kit|property_card|spare_tire (0079, pedido del jefe).
  // El orden es el de una sola vuelta al carro: exterior → puesto de conducción
  // → guantera (donde vive la tarjeta) → puertas → baúl. Las tres últimas son la
  // prueba de tres ítems que el checklist ya pregunta (seg_kit, doc_tarjeta,
  // lla_repuesto): antes se respondían con un toque y nadie las veía.
  const PHOTO_SLOTS = [
    { id: 'front',         label: 'Frontal',              detail: 'Placa visible, parachoques completo' },
    { id: 'rear',          label: 'Trasera',              detail: 'Placa, stops, baúl' },
    { id: 'left',          label: 'Lateral izquierdo',    detail: 'Lado del conductor, retrovisor' },
    { id: 'right',         label: 'Lateral derecho',      detail: 'Lado del pasajero, retrovisor' },
    { id: 'dashboard',     label: 'Interior / tablero',   detail: 'Asientos, tablero y odómetro visibles' },
    { id: 'glovebox',      label: 'Guantera',             detail: 'Ábrela: debe verse vacía, sin basura' },
    { id: 'property_card', label: 'Tarjeta de propiedad', detail: 'Completa y legible: placa y datos del carro' },
    { id: 'door_left',     label: 'Puerta conductor',     detail: 'Bolsillo interno vacío, sin basura' },
    { id: 'door_right',    label: 'Puerta pasajero',      detail: 'Bolsillo interno vacío, sin basura' },
    { id: 'road_kit',      label: 'Kit de carretera',     detail: 'Todo a la vista: gato, cruceta, triángulos, extintor' },
    { id: 'spare_tire',    label: 'Llanta de repuesto',   detail: 'Su compartimiento abierto: que esté y esté sujeta' },
  ];


  const TOTAL_STEPS = 6;
  // Relevo propio (doble turno, D6 del 27-sep-2026): la segunda mitad de una
  // doble lleva inspección corta, sin checklist ni fotos, SOLO si se cumple todo:
  // el jefe publicó esa doble, el conductor cerró normal (con km) un turno con
  // ESTE carro hace menos de RELEVO_MAX_MIN, nadie más lo manejó desde entonces
  // (el odómetro no se movió) y al carro no le toca revisión de nivel (0073).
  // Si algo falla o cambia de carro, inspección completa.
  const RELEVO_MAX_MIN = 180;

  const sf = {
    profile: null,
    driverId: null,       // driver_profiles.id
    step: 0,
    vehicles: [],
    vehicleId: null,
    reuseShiftId: null,   // shift huérfano de un intento interrumpido
    myReservedVehicleId: null, // vehículo que este conductor ya tiene reservado (draft abierto)
    checklist: {},        // itemId -> 'ok' | 'issue'
    photos: {},           // slotId -> { blob, url, size }
    extraPhotos: [],      // fotos adicionales libres: [{ blob, url, size }]
    km: '',
    kmAvisado: null,      // km que ya pasó por el aviso de kilometraje: no se pregunta dos veces
    kmAviso: null,        // constancia en texto cuando el conductor confirmó un km que no cuadra
    severity: null,       // 'leve' | 'media' | 'grave'
    note: '',
    isApt: true,          // estado oficial: APTO (true) / NO APTO (false)
    signed: false,        // firma digital: el conductor confirmó veracidad
    saving: false,
    done: null,           // 'started' | 'aborted'
    _slot: null,          // slot pendiente de captura
    activeShift: null,    // turno activo (para timer + cierre)
    _timer: null,         // intervalo del cronómetro en vivo
    close: null,          // estado del flujo de cierre (ver newCloseState)
    settings: null,       // ajustes (ventana/plazo de inicio diferido)
    noFuelReasons: [],    // catálogo de motivos de "no pude tanquear" (0077)
    completing: false,    // completando la inspección diferida de un turno activo
    luegoCerrar: false,   // …y al guardarla sigue el cierre del turno (plazo «al cerrar», 0105)
    cierrePendiente: null, // el turno que se cierra después de esa inspección
    fastAlCerrar: false,  // el inicio rápido que acaba de arrancar quedó con plazo «al cerrar»
  };

  function newCloseState() {
    // fueled: null = todavía no contestó · true = tanqueó · false = no pudo.
    // Arranca en null a propósito: la pregunta es obligatoria, y un default
    // sería contestar por el conductor.
    return { km: '', novedad: false, novedadText: '', severity: 'media', media: [], receipts: [], attest: false, saving: false, done: null,
             fueled: null, noFuelReasonId: null, noFuelText: '' };
  }

  function sfToast(msg) {
    const t = $('#toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(sfToast._t);
    sfToast._t = setTimeout(() => t.classList.add('hidden'), 3000);
  }

  // ---------- hoja de confirmación (una pregunta, dos salidas) ----------
  // Se monta ENCIMA de lo que haya (el wizard es z-30) en vez de repintar la
  // pantalla de abajo: el conductor vuelve a su campo con lo que tecleó intacto.
  // Devuelve una promesa: true = siguió de largo, false = se devolvió a corregir.
  //
  // POR QUÉ NO confirm() del navegador: no deja mostrar el número grande ni
  // distinguir cuál de los dos botones es el prudente, y a las 2:40 de la mañana
  // el conductor toca "Aceptar" sin leer. Acá el botón grande es el que corrige.
  function hojaConfirmar({ eyebrow, titulo, cuerpoHtml, textoNo, textoSi, icono = '⚠' }) {
    return new Promise((resolve) => {
      const cap = document.createElement('div');
      cap.className = 'fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center';
      cap.innerHTML = `<div class="w-full max-w-lg bg-white rounded-t-3xl sm:rounded-3xl px-5 pt-6 pb-4 shadow-card" style="padding-bottom:calc(16px + env(safe-area-inset-bottom));">
        <div class="w-14 h-14 rounded-full bg-amber-100 text-amber-600 text-2xl flex items-center justify-center mb-4">${icono}</div>
        <p class="text-[11px] font-bold uppercase tracking-wider text-amber-600">${esc(eyebrow)}</p>
        <h2 class="text-xl font-extrabold text-ink leading-tight mt-1">${esc(titulo)}</h2>
        <div class="text-[14.5px] text-slate-600 leading-relaxed mt-2 space-y-1.5">${cuerpoHtml}</div>
        <button data-hoja="no" class="mt-5 w-full bg-brand text-white text-base font-extrabold py-3.5 rounded-xl shadow-brand active:scale-[0.99] transition">${esc(textoNo)}</button>
        <button data-hoja="si" class="mt-2 w-full bg-white border-2 border-slate-200 text-slate-600 text-[15px] font-bold py-3 rounded-xl active:scale-[0.99] transition">${esc(textoSi)}</button>
      </div>`;
      // El fondo NO cierra la hoja: la pregunta se contesta con uno de los dos
      // botones, o un toque perdido decidiría por el conductor.
      const cerrar = (v) => { cap.remove(); resolve(v); };
      cap.querySelector('[data-hoja="no"]').addEventListener('click', () => cerrar(false));
      cap.querySelector('[data-hoja="si"]').addEventListener('click', () => cerrar(true));
      document.body.appendChild(cap);
    });
  }

  // ---------- aviso de kilometraje al abrir turno ----------
  // El 12-sep-2026 un conductor tecleó 128.450 km en un carro que iba en 9.200, y
  // ese mismo par (128.450 → 128.730) ya lo había escrito dos días seguidos en
  // OTRO carro: está escribiendo de memoria en vez de leer el tablero. Un km de
  // apertura inventado descuadra los km recorridos del turno, las recompensas y
  // el mantenimiento por kilometraje del vehículo.
  //
  // NO ES UN MURO, ES UNA PREGUNTA. Si no hay señal, si el vehículo no tiene
  // ningún turno cerrado o si la consulta se demora, el turno arranca igual.
  const KM_TOLERANCIA = 5;    // el carro se mueve un poco entre un cierre y el arranque siguiente
  const KM_ESPERA_MS = 6000;  // en la vía nadie espera más que esto por un aviso

  // ¿Hay algo que avisar? Devuelve null cuando no (sin dato, sin señal, o la
  // diferencia cabe en la tolerancia) y { ultimo, diff } cuando sí.
  async function revisarKmApertura(vehicleId, km) {
    if (!vehicleId || !(km > 0) || !window.Api || !Api.lastVehicleKm) return null;
    let ultimo = null;
    try {
      // La carrera con el reloj es a propósito: una consulta colgada en una celda
      // sin señal no puede dejar al conductor mirando un botón que no responde.
      ultimo = await Promise.race([
        // El .catch va PEGADO a la consulta y no afuera: si el reloj gana la
        // carrera y la consulta se cae después, ese rechazo ya no tiene quien lo
        // atrape y el navegador lo reporta como error no manejado.
        Promise.resolve(Api.lastVehicleKm(vehicleId)).catch(() => null),
        new Promise((res) => setTimeout(() => res(null), KM_ESPERA_MS)),
      ]);
    } catch (e) { return null; }
    if (!ultimo || ultimo.km == null) return null; // sin lectura anterior no hay con qué comparar (Number(null) es 0)
    const ref = Number(ultimo.km);
    if (!(ref >= 0)) return null;
    const diff = km - ref;
    if (Math.abs(diff) <= KM_TOLERANCIA) return null;
    return { ultimo, diff };
  }

  // Pregunta (si hay que preguntar) y devuelve true si se puede seguir. Cuando el
  // conductor confirma, deja la constancia en sf.kmAviso para que quede escrita
  // donde el admin la ve: nadie debería enterarse de esto por el informe de nómina.
  async function confirmarKmApertura(vehicleId, km) {
    // ESTE NÚMERO YA PASÓ POR EL AVISO. No se vuelve a preguntar y, sobre todo,
    // no se borra la constancia: el conductor que vuelve atrás a mirar una foto y
    // sigue de largo otra vez no puede costarle al admin el único rastro de que
    // confirmó un kilometraje que no cuadraba.
    if (sf.kmAvisado != null && km === sf.kmAvisado) return true;
    sf.kmAviso = null;
    try {
      return await preguntarKmApertura(vehicleId, km);
    } catch (e) {
      // NUNCA UN MURO. Si el aviso se rompe por lo que sea, el turno arranca
      // igual: a las 2:40 de la mañana en la vía, un conductor trabado en un
      // botón que dice "Verificando…" es peor que un kilometraje dudoso.
      console.error('aviso de km', e);
      sf.kmAvisado = km;
      return true;
    }
  }

  async function preguntarKmApertura(vehicleId, km) {
    const r = await revisarKmApertura(vehicleId, km);
    if (!r) { sf.kmAvisado = km; return true; }
    const { ultimo, diff } = r;
    const dif = Math.abs(diff);
    const fecha = ultimo.endAt
      ? new Date(ultimo.endAt).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', timeZone: 'America/Bogota' })
      : '';
    const quien = ultimo.driver ? `cuando lo cerró ${ultimo.driver}` : 'en su último cierre';
    const frase = diff > 0
      ? `son <b>${fmtKm(dif)} km</b> de diferencia`
      : `son <b>${fmtKm(dif)} km MENOS</b> que esa lectura, y el odómetro no retrocede`;
    const sigue = await hojaConfirmar({
      eyebrow: 'Revisa el odómetro',
      titulo: 'Ese número no cuadra',
      cuerpoHtml: `<p>Este carro quedó en <b>${fmtKm(ultimo.km)} km</b> ${esc(quien)}${fecha ? ' el ' + esc(fecha) : ''}.</p>
        <p>Estás registrando <b>${fmtKm(km)} km</b> — ${frase}.</p>
        <p class="font-semibold text-ink">¿Seguro que ese es el número del tablero?</p>`,
      textoNo: 'Volver a escribirlo',
      textoSi: 'Sí, es correcto',
    });
    if (!sigue) { sf.kmAvisado = null; return false; }
    sf.kmAvisado = km;
    sf.kmAviso = `Aviso de kilometraje al abrir: el vehículo quedó en ${fmtKm(ultimo.km)} km` +
      `${ultimo.driver ? ' (lo cerró ' + ultimo.driver + ')' : ''}${fecha ? ' el ' + fecha : ''} y el conductor ` +
      `registró ${fmtKm(km)} km — ${diff > 0 ? '+' : '−'}${fmtKm(dif)} km de diferencia. ` +
      `Confirmó en pantalla que esa es la lectura del tablero.`;
    return true;
  }

  // ---------- cronómetro del turno activo ----------
  function fmtElapsed(startAt) {
    const ms = Date.now() - new Date(startAt).getTime();
    if (!(ms >= 0)) return '0h 00m';
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    return `${h}h ${String(m).padStart(2, '0')}m`;
  }
  function fmtInspLeft(due) {
    const ms = new Date(due).getTime() - Date.now();
    if (!(ms > 0)) return '· vencida';
    const m = Math.ceil(ms / 60000);
    return m >= 60 ? `· faltan ${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `· faltan ${m} min`;
  }
  function startElapsedTimer(startAt) {
    stopElapsedTimer();
    sf._timer = setInterval(() => {
      const el = $('#sf-elapsed');
      if (!el) { stopElapsedTimer(); return; }
      el.textContent = fmtElapsed(startAt);
      const il = $('#sf-insp-left');
      if (il && sf.activeShift && sf.activeShift.inspection_due_at) il.textContent = fmtInspLeft(sf.activeShift.inspection_due_at);
    }, 30000);
  }
  function stopElapsedTimer() {
    if (sf._timer) { clearInterval(sf._timer); sf._timer = null; }
  }

  // ¿Con qué regla arrancó ESTE turno? (0105) La guarda la base en el turno
  // (shifts.inspection_at_close), no en Ajustes: si el jefe cambia el modo con
  // gente en ruta, cada uno sigue con la regla que se le dijo al arrancar.
  // getMyOpenShift no trae la columna, así que se pregunta aparte, y solo cuando
  // hay una inspección pendiente. Base sin 0105 → minutos (lo de siempre). Si la
  // pregunta no sale (sin señal), lo que diga Ajustes hoy es la mejor apuesta.
  async function leerInspAlCerrar(shift) {
    if (!shift || !shift.inspection_due_at) return false;
    if (shift.inspection_at_close != null) return !!shift.inspection_at_close;
    try {
      const { data, error } = await window.sb.from('shifts').select('inspection_at_close').eq('id', shift.id).maybeSingle();
      if (!error) return !!(data && data.inspection_at_close);
      if (/inspection_at_close|42703|does not exist/i.test(`${error.code || ''} ${error.message || ''}`)) return false;
    } catch (_) { /* sin cliente o sin red: abajo */ }
    return plazoAlCerrar();
  }

  // ── 0205 · La operación nueva (driver-op.js) ───────────────────────────────────
  // Con el interruptor encendido, la inspección se ve como una lista de 6 pasos con un
  // solo botón, y al firmar se entra directo a la operación. Apagado: todo igual que antes.
  const OPN = () => { try { return !!(window.DriverOp && DriverOp.nueva && DriverOp.nueva()); } catch (e) { return false; } };
  // El turno abierto se recuerda en el teléfono: si la app se abre sin señal, no se le dice
  // «Iniciar turno» a alguien que ya va en la calle.
  const MEM = 'rendio.turno.activo', MEM_H = 20;
  function memTurno(s) { try { if (s) localStorage.setItem(MEM, JSON.stringify({ d: sf.driverId, s })); else localStorage.removeItem(MEM); } catch (e) { /* modo privado */ } }
  function memLeer() {
    try { const m = JSON.parse(localStorage.getItem(MEM) || 'null'); return m && m.d === sf.driverId && m.s && Date.now() - Date.parse(m.s.start_at) < MEM_H * 3600e3 ? m.s : null; }
    catch (e) { return null; }
  }

  // ====================================================================
  // Card en el home del conductor
  // ====================================================================

  async function init(profile) {
    sf.profile = profile;
    try {
      sf.driverId = await Api.getMyDriverProfileId(profile.id);
    } catch (e) {
      console.error(e);
      sf.driverId = null;
    }
    // Checklist configurable (0024): los ítems los define el admin. Fallback a los fijos.
    try {
      const items = await Api.listChecklistItems(true);
      if (items && items.length) ckItems = items.map(it => ({ id: it.id, label: it.label, detail: it.hint || '', category: it.category || 'General' }));
      ckBase = ckItems;
    } catch (e) { /* sin 0024 o sin ítems: queda CHECKLIST_FALLBACK */ }
    // Ajustes (ventana/plazo del inicio diferido). Si falla, el botón no aparece.
    try { sf.settings = await Api.getSettings(); } catch (e) { sf.settings = null; }
    // Motivos de "no pude tanquear" (0077), configurables por el admin igual que
    // el checklist. Si la migración no está, queda [] y el cierre pide el motivo
    // como texto libre en vez de romperse.
    try { sf.noFuelReasons = await Api.listNoFuelReasons(); } catch (e) { sf.noFuelReasons = []; }
    await renderCard();
  }

  async function renderCard() {
    try { await renderCardYa(); }
    finally { try { if (window.DriverOp && DriverOp.revisar) DriverOp.revisar(); } catch (e) { console.error('[operacion]', e); } }
  }
  async function renderCardYa() {
    const box = $('#driver-shift-container');
    if (!box) return;

    if (!sf.driverId) {
      sf.est = 'sinperfil'; sf.activeShift = null;
      box.innerHTML = `<div class="rc-note info" style="margin-top:18px">
        <span class="rc-note-ic">${avIcon('info', 17)}</span>
        <span>El inicio de turno estará disponible cuando tu jefe complete tu perfil de conductor.</span>
      </div>`;
      return;
    }
    if (sf.profile.is_active === false) {
      sf.est = 'suspendido'; sf.activeShift = null;
      box.innerHTML = '';
      return; // suspendido: el banner general ya lo explica
    }

    let open = null, sinRed = false;
    try { open = await Api.getMyOpenShift(sf.driverId); }
    catch (e) { console.error(e); sinRed = true; }
    // 0205: sin señal vale lo último que se supo (solo con la operación nueva).
    if (sinRed && OPN()) { open = sf.activeShift || memLeer(); if (!open) { sf.est = 'error'; } }

    if (open && (open.status === 'active' || open.status === 'closing')) {
      sf.activeShift = open;
      open.inspection_at_close = await leerInspAlCerrar(open);
      sf.est = 'activo'; if (!sinRed) memTurno(open);
      const v = open.vehicles || {};
      const since = new Date(open.start_at).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' });
      // Plazo «al cerrar» (0105): sin cuenta regresiva ni amenaza; un recordatorio.
      const notaInsp = !open.inspection_due_at ? ''
        : open.inspection_at_close ? `<div class="rc-hero-note">
          <b>${avIcon('moon', 14)} Inspección pendiente: la haces al cerrar el turno</b>
          <p>Cuando toques «Cerrar turno», la app te la pide primero. Si prefieres, hazla ya.</p>
          <button id="sf-do-insp" type="button">Hacer inspección ahora</button>
        </div>`
        : `<div class="rc-hero-note">
          <b>${avIcon('clock', 14)} Inspección pendiente <span id="sf-insp-left">${fmtInspLeft(open.inspection_due_at)}</span></b>
          <p>Hazla antes de que se venza o será un strike.</p>
          <button id="sf-do-insp" type="button">Hacer inspección ahora</button>
        </div>`;
      // Tarjeta del rediseño 2026-08-16 (rc-tabs.jsx · TabInicio, estado "en curso").
      box.innerHTML = `<div class="rc-hero live rc-in d1">
        <div class="rc-hero-top">
          <span class="rc-hero-ic">${avIcon('car', 24, 1.6)}</span>
          <span class="rc-hero-tag"><span class="rc-livedot"></span>EN CURSO</span>
        </div>
        <div class="rc-hero-t">Turno en curso</div>
        <div class="rc-hero-s">Inició ${since} · <span id="sf-elapsed">${fmtElapsed(open.start_at)}</span> en ruta${v.internal_code || v.license_plate ? ' · ' + esc(v.internal_code || v.license_plate) : ''}</div>
        ${notaInsp}
        <button id="sf-route-btn" class="rc-hero-btn" type="button"
          style="background:rgba(255,255,255,.18);color:#fff;border:1px solid rgba(255,255,255,.32)">Ruta · Trayectos de hoy</button>
        <button id="sf-close-btn" class="rc-hero-btn" type="button">Cerrar turno</button>
      </div>`;
      startElapsedTimer(open.start_at);
      $('#sf-close-btn').addEventListener('click', () => onCerrarTurno(open));
      $('#sf-do-insp')?.addEventListener('click', () => openCompletion(open));
      $('#sf-route-btn')?.addEventListener('click', () => { if (window.DriverRutas) DriverRutas.open(sf.profile); });
      return;
    }
    stopElapsedTimer();
    if (!sinRed) { sf.est = open ? 'borrador' : 'libre'; sf.activeShift = null; memTurno(null); }

    sf.reuseShiftId = open ? open.id : null;
    sf.myReservedVehicleId = open ? open.vehicle_id : null; // vehículo ya reservado en el draft
    // Tarjeta del rediseño 2026-08-16 (rc-tabs.jsx · TabInicio, estado "iniciar").
    box.innerHTML = `<button id="sf-open-btn" class="rc-hero start rc-in d1" type="button">
      <span class="rc-hero-top">
        <span class="rc-hero-ic">${avIcon('car', 24, 1.6)}</span>
        <span class="rc-hero-tag">${open ? 'SIN TERMINAR' : 'AHORA'}</span>
      </span>
      <span class="rc-hero-t" style="display:block">${open ? 'Continuar inicio de turno' : 'Iniciar turno'}</span>
      <span class="rc-hero-s" style="display:block">${open ? 'Retomas el registro con el mismo turno, sin perder el avance.' : 'Inspección, fotos y kilometraje · unos 6 minutos'}</span>
      <span class="rc-hero-go">${open ? 'Continuar' : 'Empezar'} ${avIcon('arrowRight', 17)}</span>
    </button>`;
    $('#sf-open-btn').addEventListener('click', openWizard);
  }

  // ====================================================================
  // Wizard
  // ====================================================================

  async function openWizard() {
    sf.step = 0;
    sf.completing = false;   // inicio normal (no es completar una inspección diferida)
    sf.luegoCerrar = false; sf.cierrePendiente = null;
    sf.reservado = false; sf.lista = false;   // 0205
    // Si el conductor retoma un draft, preselecciona el vehículo que ya reservó.
    sf.vehicleId = sf.myReservedVehicleId || null;
    sf.checklist = {};
    Object.values(sf.photos).forEach(p => p && p.url && URL.revokeObjectURL(p.url));
    sf.photos = {};
    sf.extraPhotos.forEach(p => p && p.url && URL.revokeObjectURL(p.url));
    sf.extraPhotos = [];
    sf.km = '';
    sf.kmAvisado = null;     // turno nuevo: el aviso de kilometraje se vuelve a evaluar
    sf.kmAviso = null;
    sf.severity = null;
    sf.note = '';
    sf.isApt = true;
    sf.signed = false;
    sf.saving = false;
    sf.done = null;
    sf.secured = false;      // ¿el turno ya quedó registrado? (ver onConfirm)
    sf.fotosFallidas = [];   // fotos que no lograron subir pese a los reintentos
    sf.corta = null;         // relevo propio: { prevShiftId, min, km } (ver RELEVO_MAX_MIN)
    _ultimoGuardado = '';    // borrador nuevo: que la primera grabación sí ocurra

    const wiz = $('#shift-wizard');
    wiz.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    // El wizard es pantalla completa: oculta la barra inferior del conductor (si está)
    // para que no tape el botón Continuar. Se restaura al cerrar.
    const nav = document.getElementById('driver-nav');
    sf._navWasShown = !!(nav && nav.classList.contains('show'));
    if (sf._navWasShown) nav.classList.remove('show');
    document.getElementById('driver-save-bar')?.classList.add('hidden');
    wiz.innerHTML = `<div class="min-h-screen flex items-center justify-center text-sm text-slate-500">Cargando vehículos…</div>`;
    // Los documentos del carro (0095) se piden a la par de los vehículos. Nunca
    // rechaza: si fallan, el paso 1 queda como antes (chip del SOAT de vehicles).
    const docsListos = cargarDocs();
    // 0132: el carro que el plan le pone hoy («Carro 1 = PRW443»): sale primero.
    // Manda lo que elija: si es otro, a los jefes les llega un aviso (la base).
    sf.planVehicleId = null;
    try { sf.planVehicleId = (Api.myPlanVehicleToday && sf.profile) ? await Api.myPlanVehicleToday(sf.profile.id) : null; } catch (_) { sf.planVehicleId = null; }
    try {
      sf.vehicles = await Api.listVehiclesForShift();
    } catch (e) {
      console.error(e);
      closeWizard();
      sfToast('No pudimos cargar los vehículos: ' + (e.message || 'error'));
      return;
    }
    if (!sf.vehicles.length) {
      closeWizard();
      sfToast('No hay vehículos registrados todavía. Habla con tu admin.');
      return;
    }
    // ¿Quedó avance de un intento anterior que se murió a media inspección?
    // Se lo devolvemos en vez de hacerle repetir el checklist y las 11 fotos.
    try {
      if (await restaurarAvance()) {
        const n = Object.keys(sf.photos).length;
        sfToast(n
          ? `Recuperamos tu avance: ${n} foto${n === 1 ? '' : 's'} y el checklist. Sigue donde ibas.`
          : 'Recuperamos tu avance. Sigue donde ibas.');
      }
    } catch (e) { /* sin borrador recuperable: arranca limpio */ }
    // Un rato corto, para que los chips salgan en la primera pintada; si la base
    // se demora más, se pinta sin ellos y cargarDocs los pone cuando lleguen.
    await Promise.race([docsListos, new Promise(r => setTimeout(r, DOCS_ESPERA_MS))]);
    sf.nov = false; sf.lista = OPN();
    render();
  }

  function closeWizard() {
    $('#shift-wizard').classList.add('hidden');
    document.body.style.overflow = '';
    // Restaura la barra inferior si estaba visible antes de abrir el wizard.
    if (sf._navWasShown) document.getElementById('driver-nav')?.classList.add('show');
    sf._navWasShown = false;
    sf.luegoCerrar = false; sf.cierrePendiente = null;   // 0105: la inspección «al cerrar» terminó o se dejó
  }

  function tryExit() {
    const hasProgress = sf.vehicleId || Object.keys(sf.checklist).length || Object.keys(sf.photos).length;
    // Ya no se pierde nada al salir: el avance queda guardado en el teléfono y lo
    // recupera al volver. Decirle "se pierde el avance" sería mentirle.
    const pregunta = sf.luegoCerrar
      ? '¿Salir? Tu avance queda guardado; la inspección te la pedimos otra vez al tocar «Cerrar turno».'
      : '¿Salir del inicio de turno? Tu avance queda guardado y lo retomas al volver.';
    if (sf.done || !hasProgress || confirm(pregunta)) {
      closeWizard();
      renderCard();
    }
  }

  function goBack() {
    // 0205: «atrás» siempre vuelve a la lista de los 6 pasos; desde la lista, se sale.
    if (OPN()) { if (sf.lista) tryExit(); else { sf.lista = true; render(); } return; }
    if (sf.step === 0 || (sf.completing && sf.step === 1)) { tryExit(); return; }
    sf.step -= 1;
    if (sf.corta && (sf.step === 1 || sf.step === 2)) sf.step = 0; // la corta no tiene checklist ni fotos
    if (sf.luegoCerrar && sf.step === 3) sf.step = 2;               // al cerrar no se pide el km (ver goNext)
    render();
  }

  function goNext() {
    if (OPN()) {
      // Del carro se vuelve a la lista (ya dice «Hacer la revisión»); de ahí en adelante cada
      // paso abre el que sigue, y lo que ya estaba hecho no se repite.
      if (sf.step === 0) sf.lista = true;
      if (sf.step === 4) sf.nov = true;
      sf.step = pasoSigue(); render(); return;
    }
    sf.step += 1;
    if (sf.corta && (sf.step === 1 || sf.step === 2)) sf.step = 3;
    // Inspección «al cerrar» (0105): el km de apertura ya quedó al arrancar y el
    // de cierre se pide enseguida en el cierre. Preguntarle aquí «kilometraje
    // inicial» a la 1 a. m. invita a teclear el de cierre en la inspección inicial.
    if (sf.luegoCerrar && sf.step === 3) sf.step = 4;
    render();
  }

  // ¿El jefe le publicó una doble cuya segunda mitad cae ahora? Doble día o
  // doble noche que arrancó hoy, o doble noche que arrancó ayer (la madrugada
  // de hoy es su segunda mitad), o doble día de ayer con la madrugada de hoy
  // sumada por el jefe. Si no se puede leer el horario, no hay corta.
  async function tengoDobleAhora() {
    const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
    const ayer = Scheduler.addDays(hoy, -1);
    const dia = iso => Scheduler.DAYS[(new Date(iso + 'T12:00:00').getDay() + 6) % 7];
    const pide = async (iso) => {
      const sch = await Api.getSchedule(Scheduler.startOfWeekISO(iso));
      return (sch && sch.published) ? Scheduler.doublesOf(sch.data).filter(x => x.id === sf.profile.id) : [];
    };
    const deHoy = await pide(hoy);
    if (deHoy.some(x => x.day === dia(hoy))) return true;
    const deAyer = Scheduler.startOfWeekISO(ayer) === Scheduler.startOfWeekISO(hoy) ? deHoy : await pide(ayer);
    return deAyer.some(x => (x.tipo === 'noche' || (x.tipo === 'dia' && x.madruga)) && x.day === dia(ayer));
  }

  // ¿El turno que arranca es el relevo propio de una doble? Mismo carro y cierre
  // hace menos de RELEVO_MAX_MIN. Si la consulta falla, inspección completa.
  async function detectarRelevoPropio(vehicleId) {
    sf.corta = null;
    if (sf.completing || !sf.driverId) return;
    try {
      const last = await Api.getMyLastClosedShift(sf.driverId);
      if (!last || last.vehicle_id !== vehicleId || !last.end_at) return;
      // Si el odómetro del carro se movió desde su cierre, alguien más lo manejó.
      const v = (sf.vehicles || []).find(x => x.id === vehicleId);
      if (v && v.current_km != null && Number(v.current_km) !== Number(last.closing_km)) return;
      // Si al carro le toca revisión de nivel (0073), va la inspección completa.
      await applyTierChecklist(vehicleId);
      if (sf.tierKms && sf.tierKms.length) return;
      // Y tiene que ser una doble que el jefe publicó: sin doble, completa.
      if (!(await tengoDobleAhora())) return;
      const min = Math.round((Date.now() - new Date(last.end_at).getTime()) / 60000);
      if (min < 0 || min > RELEVO_MAX_MIN) return;
      sf.corta = { prevShiftId: last.id, min, km: last.closing_km };
      if (!sf.km && last.closing_km) sf.km = String(last.closing_km);
    } catch (_) { sf.corta = null; }
  }

  // ---------- chrome compartido ----------

  function headerHtml(eyebrow, title, subtitle) {
    // La inspección «al cerrar» (0105) usa los mismos pasos: que no diga «Inicio de turno».
    if (sf.luegoCerrar) eyebrow = String(eyebrow).replace(/^Inicio de turno/, 'Antes de cerrar el turno');
    return `<div class="px-5 pt-4 pb-2" style="padding-top:calc(16px + env(safe-area-inset-top));">
      <div class="flex items-center justify-between mb-3">
        <button id="sf-back" class="w-9 h-9 rounded-full bg-white border border-slate-200 flex items-center justify-center text-slate-600 active:scale-95 transition" aria-label="Atrás">
          <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7"/></svg>
        </button>
        <button id="sf-exit" class="w-9 h-9 rounded-full bg-white border border-slate-200 flex items-center justify-center text-slate-600 active:scale-95 transition" aria-label="Salir">✕</button>
      </div>
      <p class="text-[11px] font-bold uppercase tracking-wider text-brand-600">${esc(eyebrow)}</p>
      <h1 class="text-2xl font-extrabold text-ink leading-tight mt-1">${esc(title)}</h1>
      ${subtitle ? `<p class="text-sm text-slate-500 mt-1">${esc(subtitle)}</p>` : ''}
      <div class="sf-stepper mt-3">
        ${Array.from({ length: TOTAL_STEPS }).map((_, i) =>
          `<div class="sf-seg ${i < sf.step ? 'done' : i === sf.step ? 'active' : ''}"></div>`).join('')}
      </div>
    </div>`;
  }

  function shellHtml(eyebrow, title, subtitle, bodyHtml, bottomHtml) {
    return `<div class="max-w-lg mx-auto min-h-screen flex flex-col bg-slate-50">
      ${headerHtml(eyebrow, title, subtitle)}
      <div class="flex-1 px-5 py-3 pb-32">${bodyHtml}</div>
      <div class="fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 px-5 py-3 z-10"
           style="padding-bottom:calc(12px + env(safe-area-inset-bottom));">
        <div class="max-w-lg mx-auto">${bottomHtml}</div>
      </div>
    </div>`;
  }

  function bindChrome() {
    $('#sf-back')?.addEventListener('click', goBack);
    $('#sf-exit')?.addEventListener('click', tryExit);
  }

  // ====================================================================
  // Borrador del asistente, guardado en el teléfono (IndexedDB)
  // ====================================================================
  // POR QUÉ: el avance —vehículo, los 27 ítems del checklist, las 11 fotos, el
  // kilometraje— vivía SOLO en la memoria de la página. Safari en iOS descarta la
  // pestaña cuando el conductor bloquea el teléfono o se cambia de app, y al
  // volver el asistente arrancaba EN BLANCO: 12 minutos de trabajo a la basura.
  //
  // Le pasó a Juan Esteban el 6-sep-2026 en su segundo intento (reservó 06:55, la
  // app se recargó sola a las 06:58 y se rindió a las 07:05), y es la forma de
  // 9 de los 26 turnos que se han perdido como borrador en producción. El
  // reordenamiento del guardado cubre los otros 17; esto cubre estos 9.
  //
  // Va en IndexedDB y no en localStorage porque hay que guardar las fotos, que son
  // Blobs (~300 KB cada una ya comprimidas) y localStorage solo admite texto.
  const BD_NOMBRE = 'rendio-turno';
  const BD_META = 'meta', BD_FOTOS = 'fotos';
  const BD_VALIDO_H = 12;   // un borrador de ayer no sirve: el carro y el km cambiaron

  // RENDIMIENTO: la conexión se abre UNA vez y se reutiliza. Abrir IndexedDB en
  // cada guardado costaría una apertura por cada toque del checklist (27) y eso sí
  // se nota en un teléfono. Nunca se cierra mientras la página viva; si el
  // navegador la cierra por su cuenta (onclose), la siguiente llamada la reabre.
  let _bd = null, _bdAbriendo = null;
  function bdAbrir() {
    if (_bd) return Promise.resolve(_bd);
    if (_bdAbriendo) return _bdAbriendo;
    _bdAbriendo = new Promise((res, rej) => {
      if (!window.indexedDB) return rej(new Error('sin IndexedDB'));
      const req = indexedDB.open(BD_NOMBRE, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(BD_META)) db.createObjectStore(BD_META);
        if (!db.objectStoreNames.contains(BD_FOTOS)) db.createObjectStore(BD_FOTOS);
      };
      req.onsuccess = () => { _bd = req.result; _bd.onclose = () => { _bd = null; }; res(_bd); };
      req.onerror = () => rej(req.error || new Error('no abrió IndexedDB'));
    });
    _bdAbriendo.catch(() => {}).then(() => { _bdAbriendo = null; });
    return _bdAbriendo;
  }
  function bdOp(db, store, modo, fn) {
    return new Promise((res, rej) => {
      const tx = db.transaction(store, modo);
      const pet = fn(tx.objectStore(store));
      tx.oncomplete = () => res(pet && pet.result);
      tx.onerror = () => rej(tx.error);
    });
  }
  // Todo el guardado es "mejor esfuerzo": si el navegador no deja (modo privado,
  // sin cuota), el asistente sigue funcionando exactamente como antes.
  async function bdGuardar(store, clave, valor) {
    try { const db = await bdAbrir(); await bdOp(db, store, 'readwrite', s => s.put(valor, clave)); }
    catch (e) { /* sin persistencia: se pierde el avance, como antes */ }
  }
  async function bdLeerTodo() {
    try {
      const db = await bdAbrir();
      const meta = await bdOp(db, BD_META, 'readonly', s => s.get('actual'));
      const fotos = {};
      await new Promise((res) => {
        const tx = db.transaction(BD_FOTOS, 'readonly');
        const cur = tx.objectStore(BD_FOTOS).openCursor();
        cur.onsuccess = () => { const c = cur.result; if (c) { fotos[c.key] = c.value; c.continue(); } else res(); };
        cur.onerror = () => res();
      });

      return { meta, fotos };
    } catch (e) { return { meta: null, fotos: {} }; }
  }
  async function bdBorrarBorrador() {
    try {
      const db = await bdAbrir();
      await bdOp(db, BD_META, 'readwrite', s => s.clear());
      await bdOp(db, BD_FOTOS, 'readwrite', s => s.clear());

    } catch (e) { /* */ }
  }
  async function bdBorrarFotos() {
    try { const db = await bdAbrir(); await bdOp(db, BD_FOTOS, 'readwrite', s => s.clear()); }
    catch (e) { /* */ }
  }

  // Guarda lo barato (todo menos las fotos). Se llama en cada render, pero NO
  // escribe en cada render:
  //   · agrupa los toques seguidos en una sola escritura (marcar los 27 ítems del
  //     checklist son 27 repintados y una sola grabación, no 27);
  //   · si nada cambió de verdad, no escribe nada.
  // Nunca se espera (no es await): el repintado no depende de que grabe.
  let _guardarTimer = null, _ultimoGuardado = '';
  function guardarAvance() {
    if (sf.done || sf.secured) return;         // ya terminó: no hay nada que rescatar
    clearTimeout(_guardarTimer);
    _guardarTimer = setTimeout(escribirAvance, 400);
  }
  function escribirAvance() {
    if (sf.done || sf.secured) return;
    const snap = {
      cuando: Date.now(),
      driverId: sf.driverId,
      shiftId: sf.reuseShiftId,
      vehicleId: sf.vehicleId,
      completing: !!sf.completing,
      step: sf.step,
      checklist: { ...sf.checklist },
      km: sf.km,
      note: sf.note,
      severity: sf.severity,
      isApt: sf.isApt,
      // Los ids de las fotos guardadas: si una no alcanzó a escribirse, no la
      // damos por buena al restaurar.
      slots: Object.keys(sf.photos),
      extras: sf.extraPhotos.length,
    };
    // La marca de tiempo cambia siempre; se compara sin ella para no grabar de
    // gratis cuando el conductor solo navegó entre pasos.
    const huella = JSON.stringify({ ...snap, cuando: 0 });
    if (huella === _ultimoGuardado) return;
    _ultimoGuardado = huella;
    bdGuardar(BD_META, 'actual', snap);
  }

  // Restaura el avance si el borrador es de ESTE conductor, reciente, y del MISMO
  // vehículo. Lo del vehículo no es un detalle: pegarle a la inspección del carro B
  // las fotos que se tomaron del carro A sería peor que no guardar nada.
  async function restaurarAvance() {
    const { meta, fotos } = await bdLeerTodo();
    if (!meta || meta.driverId !== sf.driverId) return false;
    if (!(Date.now() - meta.cuando < BD_VALIDO_H * 3600e3)) { bdBorrarBorrador(); return false; }
    if (!meta.vehicleId) return false;
    // openWizard es siempre el inicio normal; un borrador de "completar inspección
    // diferida" es otro flujo (el turno ya está activo) y no se restaura acá. Y
    // si openWizard abrió, ese turno ya no está abierto: el borrador sobra. Se
    // borra, para que sus fotos no se cuelen en el próximo borrador (0105: la
    // inspección al cerrar el turno hace este camino mucho más común).
    if (meta.completing) { bdBorrarBorrador(); return false; }
    // El vehículo del borrador tiene que seguir siendo suyo (o estar libre).
    const v = (sf.vehicles || []).find(x => x.id === meta.vehicleId);
    if (!v) { bdBorrarBorrador(); return false; }

    sf.vehicleId = meta.vehicleId;
    sf.checklist = meta.checklist || {};
    sf.km = meta.km || '';
    sf.note = meta.note || '';
    sf.severity = meta.severity || null;
    sf.isApt = meta.isApt !== false;
    sf.photos = {};
    for (const [slot, blob] of Object.entries(fotos)) {
      if (slot === '__extras__' || !blob) continue;
      sf.photos[slot] = { blob, url: URL.createObjectURL(blob), size: blob.size };
    }
    const extras = fotos.__extras__;
    sf.extraPhotos = Array.isArray(extras)
      ? extras.filter(Boolean).map(b => ({ blob: b, url: URL.createObjectURL(b), size: b.size }))
      : [];
    // Vuelve al PASO 1 (vehículo), con el carro ya preseleccionado, en vez de
    // saltar directo al kilometraje. No es por prudencia de más: mientras la app
    // estuvo muerta, el barrido pudo liberar el carro y dejarlo sin reserva. Pasar
    // otra vez por este paso vuelve a reservarlo (reserveAndAdvance) y, si otro
    // conductor ya se lo llevó, se entera AHORA y no al final. Los pasos que ya
    // tiene completos se pasan de un toque.
    sf.step = 0;
    const tomadas = Object.keys(sf.photos).length;
    return tomadas > 0 || Object.keys(sf.checklist).length > 0;
  }

  // Lo mismo para completar una inspección diferida (0105): la de «al cerrar el
  // turno» se hace de noche, con 11 fotos, y una recarga no puede botarla. Solo
  // si el borrador es de ESTE turno y ESTE carro; uno de otro turno sobra. Solo
  // las fotos que el borrador declara (meta.slots): ninguna de otro intento.
  async function restaurarAvanceCompletar(shift) {
    const { meta, fotos } = await bdLeerTodo();
    if (!meta || !meta.completing || meta.driverId !== sf.driverId) return false;
    if (meta.shiftId !== shift.id || meta.vehicleId !== shift.vehicle_id
        || !(Date.now() - meta.cuando < BD_VALIDO_H * 3600e3)) { bdBorrarBorrador(); return false; }
    sf.checklist = meta.checklist || {};
    sf.note = meta.note || '';
    sf.severity = meta.severity || null;
    sf.isApt = meta.isApt !== false;
    sf.photos = {};
    for (const slot of (Array.isArray(meta.slots) ? meta.slots : [])) {
      const blob = fotos[slot];
      if (slot !== '__extras__' && blob) sf.photos[slot] = { blob, url: URL.createObjectURL(blob), size: blob.size };
    }
    const extras = fotos.__extras__;
    sf.extraPhotos = Array.isArray(extras)
      ? extras.filter(Boolean).slice(0, meta.extras || 0).map(b => ({ blob: b, url: URL.createObjectURL(b), size: b.size }))
      : [];
    return Object.keys(sf.photos).length > 0 || Object.keys(sf.checklist).length > 0;
  }

  // ── 0205 · La lista de los 6 pasos ─────────────────────────────────────────────
  // Un paso está hecho solo si de verdad está completo (no basta con haber pasado por ahí):
  // si vuelve al checklist y desmarca algo, la lista lo pide otra vez.
  function pasoHecho(i) {
    if (i === 0) return !!sf.completing || (!!sf.vehicleId && sf.myReservedVehicleId === sf.vehicleId && !!sf.reservado);
    if (i === 1) return !!sf.corta || (ckItems.length > 0 && ckItems.every(it => sf.checklist[it.id]));
    if (i === 2) return !!sf.corta || PHOTO_SLOTS.every(s => sf.photos[s.id]);
    if (i === 3) return !!sf.luegoCerrar || !!sf.completing || (Number(sf.km) > 0 && sf.kmAvisado === Number(sf.km));
    if (i === 4) return !!sf.nov && (!issueItems().length || (!!sf.severity && !!sf.note));
    return false;
  }
  function pasoSigue() { for (let i = 0; i < 5; i++) if (!pasoHecho(i)) return i; return 5; }
  function renderLista(wiz) {
    const k = pasoSigue(), v = selectedVehicle(), n = issueItems().length;
    const tomadas = PHOTO_SLOTS.filter(s => sf.photos[s.id]).length, marcados = ckItems.filter(i => sf.checklist[i.id]).length;
    const puede = (x) => x && (x.status === 'available' || x.id === sf.myReservedVehicleId);
    // El carro del plan (o el que ya tenía reservado): un toque y es ese.
    const mio = k === 0 ? [sf.vehicleId, sf.myReservedVehicleId, sf.planVehicleId].map(id => sf.vehicles.find(x => x.id === id)).find(puede) : v;
    const cod = (x) => { const c = (x && (x.internal_code || x.license_plate)) || ''; return /^carro/i.test(c) ? c : `Carro ${c}`; };
    const fast = k === 0 && !!mio && !sf.completing && fastStartEligible();
    const pasos = [
      { n: 'Carro', d: mio ? cod(mio) + (k === 0 ? '' : sf.completing ? '' : ' · cambiar') : 'Escoge el tuyo' },
      { n: 'Revisión', d: sf.corta ? 'No hace falta' : n ? `${n} con novedad` : pasoHecho(1) ? 'Todo en orden' : marcados ? `${marcados} de ${ckItems.length}` : 'Punto por punto' },
      { n: 'Fotos', d: sf.corta ? 'No hacen falta' : tomadas && tomadas < PHOTO_SLOTS.length ? `${tomadas} de ${PHOTO_SLOTS.length}` : `${PHOTO_SLOTS.length} fotos` },
      { n: 'Kilometraje', d: pasoHecho(3) && Number(sf.km) > 0 ? `${fmtKm(sf.km)} km` : 'El del tablero' },
      { n: 'Novedades', d: pasoHecho(4) ? (n ? `${n} reportada${n > 1 ? 's' : ''}` : 'Ninguna') : n ? 'Cuéntanos qué viste' : 'Golpes o fallas' },
      { n: 'Firma', d: sf.luegoCerrar ? 'Y cierras el turno' : sf.completing ? 'Y sigues tu turno' : 'Y entras a la operación' },
    ].map((p, i) => ({ ...p, ok: pasoHecho(i) }));
    const boton = [mio ? `Es este: ${cod(mio)}` : 'Escoger el carro', 'Hacer la revisión', tomadas ? `Tomar las ${PHOTO_SLOTS.length - tomadas} que faltan` : `Tomar las ${PHOTO_SLOTS.length} fotos`,
      'Poner el kilometraje', n ? 'Contar la novedad' : 'No tiene novedades', sf.luegoCerrar ? 'Firmar y seguir al cierre' : sf.completing ? 'Firmar' : 'Firmar y entrar a la operación'][k];
    const aceite = mio && mio.status !== 'blocked' ? maintenanceInfo(mio) : null;
    const nota = [k === 0 && mio ? docsVencidosTexto(mio.id) : '', k === 0 && aceite ? `${aceite.label}.` : '',
      sf.corta ? `Cerraste este carro hace ${sf.corta.min} min: solo el kilometraje y la firma.` : '',
      fast ? `Si vas de afán, sales ya y haces la inspección ${plazoAlCerrar() ? 'al terminar el turno' : `en ${fmtGrace(sf.settings && sf.settings.inspection_grace_minutes)}`}.` : ''].filter(Boolean).join(' ');
    wiz.innerHTML = DriverOp.pasosHTML({ pasos, k, boton, nota, segundo: fast ? { id: 'sf-fast', t: 'Iniciar ahora, inspección después' } : k === 0 && mio ? { id: 'sf-otro', t: 'Es otro carro' } : null });
    const abre = (i) => { sf.step = i; sf.lista = false; render(); };
    $('#sf-back').addEventListener('click', goBack);
    $('#sf-next').addEventListener('click', () => {
      if (k === 0) { if (!mio) { abre(0); return; } sf.vehicleId = mio.id; sf.step = 0; reserveAndAdvance(); return; }
      if (k === 4 && !n) { sf.nov = true; sf.step = pasoSigue(); render(); return; }
      abre(k);
    });
    $('#sf-otro')?.addEventListener('click', () => abre(0));
    $('#sf-fast')?.addEventListener('click', () => { sf.vehicleId = mio.id; onFastStart(); });
    wiz.querySelectorAll('[data-paso]').forEach(b => b.addEventListener('click', () => {
      const i = Number(b.dataset.paso);
      if (i === 0 && sf.completing) return;            // el turno ya va con ese carro
      if ((i === 1 || i === 2) && sf.corta) return;    // relevo propio: no hay checklist ni fotos
      if (i === 3 && (sf.luegoCerrar || sf.completing)) return;
      if (i === 0 && k !== 0) sf.reservado = false;    // va a cambiar de carro: se vuelve a reservar
      abre(i);
    }));
  }

  function render() {
    const wiz = $('#shift-wizard');
    guardarAvance();
    if (sf.done) { renderDone(wiz); return; }
    if (sf.lista && OPN()) {
      if (sf.vehicleId !== ckTierFor) { ckTierFor = sf.vehicleId; applyTierChecklist(sf.vehicleId).then(() => { if (sf.lista && !sf.done) render(); }); }
      renderLista(wiz); wiz.scrollTop = 0; return;
    }
    // Al cambiar de vehículo se recalcula si le toca revisión de nivel (0073).
    // Es asíncrono: se repinta cuando llega, sin frenar el paso actual.
    if (sf.vehicleId !== ckTierFor) {
      ckTierFor = sf.vehicleId;
      applyTierChecklist(sf.vehicleId).then(() => { if (sf.step === 1) render(); });
    }
    switch (sf.step) {
      case 0: renderVehicle(wiz); break;
      case 1: renderChecklist(wiz); break;
      case 2: renderPhotos(wiz); break;
      case 3: renderKm(wiz); break;
      case 4: renderIssues(wiz); break;
      case 5: renderConfirm(wiz); break;
    }
    wiz.scrollTop = 0;
  }

  // ---------- helpers de dominio ----------

  function selectedVehicle() {
    return sf.vehicles.find(v => v.id === sf.vehicleId) || null;
  }

  function issueItems() {
    return ckItems.filter(i => sf.checklist[i.id] === 'issue');
  }

  // ¿El conductor marcó un golpe/daño? (ítem cuyo texto menciona golpe o daño,
  // marcado con novedad). El oficial pide adjuntar foto del golpe.
  function hasGolpe() {
    return ckItems.some(i => /golpe|dañ/i.test(i.label) && sf.checklist[i.id] === 'issue');
  }

  // Slot de foto del golpe (photo_type 'damage', enum ampliado en 0028). Opcional,
  // solo aparece si hay golpe marcado.
  const DAMAGE_SLOT = { id: 'damage', label: 'Foto del golpe / daño', detail: 'Acerca la cámara al daño reportado' };
  function activePhotoSlots() {
    return hasGolpe() ? [...PHOTO_SLOTS, DAMAGE_SLOT] : PHOTO_SLOTS;
  }

  // Ítems del checklist agrupados por sección, conservando el orden de ckItems.
  function checklistBySection() {
    const groups = [];
    const byCat = new Map();
    for (const it of ckItems) {
      const cat = it.category || 'General';
      if (!byCat.has(cat)) { byCat.set(cat, []); groups.push({ category: cat, items: byCat.get(cat) }); }
      byCat.get(cat).push(it);
    }
    return groups;
  }

  function maintenanceInfo(v) {
    const interval = v.maintenance_interval_km || 7000;
    const driven = (v.current_km || 0) - (v.last_maintenance_km || 0);
    const remaining = interval - driven;
    if (remaining <= 0)  return { tone: 'rose',  label: 'Cambio de aceite vencido' };
    if (remaining <= 500) return { tone: 'amber', label: `Cambio de aceite en ${fmtKm(remaining)} km` };
    return null;
  }

  function soatInfo(v) {
    if (!v.soat_expires_at) return null;
    const days = Math.floor((new Date(v.soat_expires_at + 'T00:00:00') - new Date()) / 86400000);
    if (days < 0)   return { tone: 'rose',  label: 'SOAT vencido' };
    if (days <= 30) return { tone: 'amber', label: `SOAT vence en ${days} d.` };
    return null;
  }

  // ---------- documentos del carro (0095) ----------
  // La dueña (30-sep-2026), sobre si el conductor ve los vencidos al iniciar
  // turno: «y los más relevantes». Al elegir carro, además del SOAT, salen los
  // de la vía —técnico-mecánica, seguro, pólizas RC, extintor— cuando están
  // vencidos o por vencer. ES SOLO UN AVISO: nada de esto bloquea el carro.
  //
  // El estado lo calcula la base (driver_vehicle_documents: fecha de Bogotá y la
  // misma ventana del aviso a los jefes). Sin dato, al día o «No aplica» no se
  // pinta. Si la RPC no está (0095 sin aplicar) o falla, sf.docs queda en null y
  // todo sigue como antes: el chip del SOAT con la fecha de vehicles (soatInfo).
  const DOCS_ESPERA_MS = 1500;   // lo que se espera a los documentos antes de pintar sin ellos
  // n = como va en el chip; min = como va dentro de una frase; g = género/número.
  const DOC_CORTO = {
    soat:          { n: 'SOAT',          min: 'el SOAT',          g: 'm' },
    tecnomecanica: { n: 'Tecnomecánica', min: 'la tecnomecánica', g: 'f' },
    seguro:        { n: 'Seguro',        min: 'el seguro',        g: 'm' },
    polizas_rc:    { n: 'Pólizas RC',    min: 'las pólizas RC',   g: 'fp' },
    extintor:      { n: 'Extintor',      min: 'el extintor',      g: 'm' },
  };
  const vencidoSegun = (g) => g === 'f' ? 'vencida' : g === 'fp' ? 'vencidas' : 'vencido';

  const chip = (tone, label) => {
    const cls = tone === 'rose' ? 'bg-rose-100 text-rose-700'
      : tone === 'amber' ? 'bg-amber-100 text-amber-700'
      : 'bg-emerald-100 text-emerald-700';
    return `<span class="text-[11px] font-bold px-2 py-0.5 rounded-full ${cls}">${esc(label)}</span>`;
  };

  // Las filas de un carro, o null si la base no las dio (sin RPC, falló o el
  // carro no vino): entonces manda el respaldo de vehicles.
  function docsDe(vehicleId) {
    if (!Array.isArray(sf.docs)) return null;
    const mias = sf.docs.filter(d => d && d.vehicle_id === vehicleId && DOC_CORTO[d.kind]);
    return mias.length ? mias : null;
  }

  function docChipInfo(d) {
    const m = DOC_CORTO[d.kind];
    if (!m) return null;
    const vence = m.g === 'fp' ? 'vencen' : 'vence';
    if (d.status === 'vencido') return { tone: 'rose', label: `${m.n} ${vencidoSegun(m.g)}` };
    if (d.status === 'hoy') return { tone: 'amber', label: `${m.n} ${vence} hoy` };
    if (d.status === 'por_vencer' && Number(d.days_left) > 0) return { tone: 'amber', label: `${m.n} ${vence} en ${Number(d.days_left)} d.` };
    return null;   // al día, sin dato o «No aplica»: no se pinta
  }

  function docChipsHtml(v) {
    const mias = docsDe(v.id);
    if (!mias) { const si = soatInfo(v); return si ? chip(si.tone, si.label) : ''; }
    return mias.map(docChipInfo).filter(Boolean).map(x => chip(x.tone, x.label)).join('');
  }

  // La nota de antes de arrancar: «Este carro tiene el SOAT y la tecnomecánica
  // vencidos. Puedes salir igual; avísale al jefe.» Solo lo VENCIDO (lo que vence
  // hoy todavía vale hoy) y solo con datos de la base: sin la RPC no hay nota,
  // como antes. No bloquea: no deshabilita ningún botón.
  function docsVencidosTexto(vehicleId) {
    const venc = (docsDe(vehicleId) || []).filter(d => d.status === 'vencido');
    if (!venc.length) return '';
    const partes = venc.map(d => DOC_CORTO[d.kind].min);
    const lista = partes.length === 1 ? partes[0] : `${partes.slice(0, -1).join(', ')} y ${partes[partes.length - 1]}`;
    const adj = venc.length === 1 ? vencidoSegun(DOC_CORTO[venc[0].kind].g)
      : venc.every(d => DOC_CORTO[d.kind].g !== 'm') ? 'vencidas' : 'vencidos';
    return `Este carro tiene ${lista} ${adj}. Puedes salir igual; avísale al jefe.`;
  }
  function docsNotaHtml(vehicleId) {
    const t = docsVencidosTexto(vehicleId);
    return t ? `<div id="sf-docs-nota" class="rounded-xl bg-amber-50 border border-amber-300 px-3.5 py-2.5 text-[12.5px] text-amber-800 flex gap-2"><span>📄</span><span>${esc(t)}</span></div>` : '';
  }

  // La constancia en las notas de la inspección. Sin ella, el jefe veía en
  // Inspecciones «SOAT vigente: OK» (el conductor tocó «Marcar todos OK») de un
  // carro que la app sabía vencido. No bloquea ni manda nada: es la misma línea
  // que deja el aviso de kilometraje. Solo con datos de la base; sin RPC, nada.
  function docsVencidosConstancia(vehicleId) {
    const venc = (docsDe(vehicleId) || []).filter(d => d.status === 'vencido');
    if (!venc.length) return '';
    const partes = venc.map(d => DOC_CORTO[d.kind].min.replace(/^(el|la|los|las) /, ''));
    const lista = partes.length === 1 ? partes[0] : `${partes.slice(0, -1).join(', ')} y ${partes[partes.length - 1]}`;
    return `Documentos del carro vencidos según la app: ${lista}. Es solo un aviso; no bloquea el carro.`;
  }

  // Si los documentos llegan con la pantalla ya pintada, la nota se pone en su
  // hueco sin repintar (el km tecleado y la firma se quedan como están): el del
  // inicio rápido (#fk-docs-slot) o el del paso 6 (#sf-docs-slot, que solo existe
  // cuando la nota aplica: ni al completar una inspección diferida ni con NO APTO).
  function ponerNotaTardia() {
    if (document.getElementById('sf-docs-nota')) return;
    const nota = docsNotaHtml(sf.vehicleId);
    if (!nota) return;
    const fk = document.getElementById('fk-docs-slot');
    if (fk) { fk.innerHTML = nota; fk.hidden = false; return; }
    const cf = document.getElementById('sf-docs-slot');
    if (cf) cf.innerHTML = `<div class="mt-3">${nota}</div>`;
  }

  // Pide los documentos sin frenar el asistente. Si llegan después de pintado el
  // paso 1, se reemplazan SOLO los chips de cada tarjeta (no se repinta la
  // pantalla: el conductor puede estar tocando, reservando o en el inicio rápido),
  // y la nota de vencidos entra en su hueco si esa pantalla ya está abierta.
  // vehicleIds: null = los de su organización (paso 1); [id] = solo ese carro.
  let _docsPedido = 0;
  function cargarDocs(vehicleIds) {
    sf.docs = null;
    const mio = ++_docsPedido;
    if (!window.Api || typeof Api.driverVehicleDocuments !== 'function') return Promise.resolve();
    return Promise.resolve()
      .then(() => Api.driverVehicleDocuments(vehicleIds || null))
      .then((rows) => {
        if (mio !== _docsPedido) return;   // respuesta de una apertura anterior
        sf.docs = Array.isArray(rows) ? rows : null;
        document.querySelectorAll('#shift-wizard [data-doc-chips]').forEach(el => {
          const v = (sf.vehicles || []).find(x => x.id === el.dataset.docChips);
          if (v) el.innerHTML = docChipsHtml(v);
        });
        ponerNotaTardia();
      })
      .catch(() => { /* sin 0095 o sin señal: queda el chip del SOAT de vehicles */ });
  }

  const STATUS_ES = { available: null, in_use: 'En uso', reserved: 'Reservado', maintenance: 'En revisión', blocked: 'Cambio de aceite' };

  // ---------- Paso 1: vehículo ----------

  function renderVehicle(wiz) {
    // 0132: el del plan (si se puede usar) primero; luego los disponibles.
    const rank = v => (v.status === 'available' || v.id === sf.myReservedVehicleId) ? (v.id === sf.planVehicleId ? -1 : 0) : 1;
    const rows = sf.vehicles
      .slice()
      .sort((a, b) => rank(a) - rank(b))
      .map(v => {
        const isMine = v.id === sf.myReservedVehicleId;       // mi propia reserva: seleccionable
        const disabled = v.status !== 'available' && !isMine;
        const isSel = sf.vehicleId === v.id;
        const chips = [];
        if (isMine) chips.push(chip('emerald', 'Tu reserva'));
        if (v.id === sf.planVehicleId) chips.push(chip('emerald', 'Según el plan'));
        else if (STATUS_ES[v.status]) chips.push(chip('rose', STATUS_ES[v.status]));
        // El chip de estado ya dice "Cambio de aceite" si está bloqueado; evita duplicar.
        const mi = (v.status === 'blocked') ? null : maintenanceInfo(v); if (mi) chips.push(chip(mi.tone, mi.label));
        // Documentos (0095): en su propio contenedor para poder ponerlos cuando
        // lleguen sin repintar la tarjeta. display:contents → se acomodan en la
        // misma fila de chips.
        chips.push(`<span class="contents" data-doc-chips="${esc(v.id)}">${docChipsHtml(v)}</span>`);
        const card = `<button data-vehicle="${v.id}" ${disabled ? 'disabled' : ''}
          class="w-full text-left bg-white border-2 ${isSel ? 'border-brand' : 'border-slate-200'} rounded-2xl p-4 flex gap-3 items-start transition ${disabled ? 'opacity-50' : 'active:scale-[0.99]'}">
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="font-bold text-base text-ink">${esc(v.internal_code || v.license_plate)}</span>
              ${chips.join('')}
            </div>
            <p class="text-sm text-slate-600 mt-0.5">${esc([v.brand, v.model].filter(Boolean).join(' ') || 'Vehículo')} · ${v.capacity} pasajeros</p>
            <p class="text-xs text-slate-400 mt-1">Placa ${esc(v.license_plate)} · ${fmtKm(v.current_km)} km</p>
          </div>
          <div class="w-6 h-6 rounded-full border-2 ${isSel ? 'bg-brand border-brand text-white' : 'border-slate-300 text-transparent'} flex items-center justify-center shrink-0 mt-1 text-sm">✓</div>
        </button>`;
        // Carro detenido por cambio de aceite: el conductor puede desbloquearlo
        // bajo su responsabilidad (0041). Se avisa al admin por push.
        if (v.status === 'blocked') {
          return `<div class="space-y-1.5">${card}
            <button data-oil-override="${v.id}" class="w-full text-[12px] font-bold text-amber-800 bg-amber-50 border border-amber-300 rounded-xl py-2.5 active:scale-[0.99] transition">
              🛢️ Desbloquear bajo mi responsabilidad
            </button></div>`;
        }
        return card;
      }).join('');

    const anyAvail = sf.vehicles.some(v => v.status === 'available' || v.id === sf.myReservedVehicleId);
    const noAvailNote = (sf.vehicles.length && !anyAvail)
      ? `<div class="rounded-xl bg-amber-50 border border-amber-300 px-3.5 py-2.5 text-[12px] text-amber-800 mb-2.5">No hay vehículos disponibles ahora (en cambio de aceite, en revisión o en uso). Avísale a tu administrador.</div>`
      : '';
    wiz.innerHTML = shellHtml(
      `Inicio de turno · Paso 1 de ${TOTAL_STEPS}`,
      'Selecciona tu vehículo',
      'Elige el vehículo con el que vas a operar hoy.',
      `${noAvailNote}<div class="space-y-2.5">${rows}</div>`,
      `<button id="sf-next" class="w-full bg-brand text-white text-base font-bold py-3.5 rounded-xl hover:bg-brand-600 active:scale-[0.99] transition shadow-brand disabled:opacity-40 disabled:pointer-events-none" ${sf.vehicleId ? '' : 'disabled'}>
        Continuar a inspección →
      </button>${fastStartEligible() ? `
      <button id="sf-fast" class="w-full mt-2 bg-white border-2 border-brand text-brand-700 text-sm font-bold py-3 rounded-xl active:scale-[0.99] transition disabled:opacity-40 disabled:pointer-events-none" ${sf.vehicleId ? '' : 'disabled'}>⚡ Iniciar ahora · inspección después</button>
      <p class="text-[11px] text-slate-400 text-center mt-1.5">${plazoAlCerrar() ? 'Cambio de turno apurado: arranca ya y haz la inspección al cerrar el turno.' : 'Cambio de turno apurado: arranca ya y haz la inspección dentro del plazo.'}</p>` : ''}`
    );
    bindChrome();
    wiz.querySelectorAll('[data-vehicle]').forEach(btn => {
      btn.addEventListener('click', () => {
        // Si se cambia de carro, las fotos que hubiera son del carro anterior:
        // atarlas a la inspección de este sería falsear la evidencia.
        if (sf.vehicleId && sf.vehicleId !== btn.dataset.vehicle && Object.keys(sf.photos).length) {
          Object.values(sf.photos).forEach(p => p && p.url && URL.revokeObjectURL(p.url));
          sf.photos = {};
          sf.extraPhotos.forEach(p => p && p.url && URL.revokeObjectURL(p.url));
          sf.extraPhotos = [];
          bdBorrarFotos();
          sfToast('Cambiaste de vehículo: hay que tomar las fotos de este carro.');
        }
        sf.vehicleId = btn.dataset.vehicle;
        render();
      });
    });
    wiz.querySelectorAll('[data-oil-override]').forEach(btn => {
      btn.addEventListener('click', () => onOilOverride(btn.dataset.oilOverride));
    });
    $('#sf-next').addEventListener('click', reserveAndAdvance);
    $('#sf-fast')?.addEventListener('click', onFastStart);
  }

  // Desbloqueo del carro por cambio de aceite, bajo responsabilidad del conductor.
  // No reinicia el contador; avisa a los admins por push (0041).
  async function onOilOverride(vehicleId) {
    const v = sf.vehicles.find(x => x.id === vehicleId);
    if (!v) return;
    const label = v.internal_code || v.license_plate || 'este vehículo';
    const ok = confirm(`⚠️ ${label} tiene el CAMBIO DE ACEITE VENCIDO.\n\n`
      + `Si lo desbloqueas, asumes la responsabilidad de operarlo así y se le avisará al administrador. `
      + `El carro seguirá pendiente de cambio de aceite hasta que el admin lo registre.\n\n`
      + `¿Desbloquear y usar este vehículo?`);
    if (!ok) return;
    try {
      const res = await Api.driverOverrideOilBlock(vehicleId);
      // Reflejar el desbloqueo en la lista en caché y seleccionarlo.
      v.status = 'available';
      v.oil_override_at = (res && res.oil_override_at) || 'now';
      sf.vehicleId = vehicleId;
      // Avisar a los admins (push best-effort: nunca rompe el flujo).
      const adminIds = (res && res.admin_ids) || [];
      if (adminIds.length) {
        const who = (sf.profile && sf.profile.full_name) || 'Un conductor';
        try {
          await Api.sendPush({
            profileIds: adminIds,
            title: '🛢️ Carro desbloqueado (aceite pendiente)',
            body: `${who} desbloqueó ${label} bajo su responsabilidad. Programa el cambio de aceite.`,
            url: '/',
          });
        } catch (e) { /* push opcional */ }
      }
      sfToast('Vehículo desbloqueado. Se avisó al administrador.');
      render();
    } catch (e) {
      const msg = (e && e.message) || '';
      if (/NOT_OIL_BLOCK|NOT_DUE/.test(msg)) sfToast('Ese vehículo ya no requiere desbloqueo.');
      else if (/WRONG_ORG|VEHICLE_NOT_FOUND/.test(msg)) sfToast('No se encontró el vehículo.');
      else if (/Failed to fetch|NetworkError/.test(msg)) sfToast('Sin conexión. Inténtalo de nuevo.');
      else sfToast('No se pudo desbloquear: ' + msg);
      try { sf.vehicles = await Api.listVehiclesForShift(); } catch (_) { /* */ }
      render();
    }
  }

  // Reserva dura: al avanzar a la inspección, reserva el vehículo para que otro
  // conductor no lo tome mientras inspeccionas. Si alguien lo tomó primero,
  // avisa y refresca la lista para elegir otro.
  async function reserveAndAdvance() {
    const v = selectedVehicle();
    if (!v) return;
    const btn = $('#sf-next');
    const prev = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Reservando vehículo…'; }
    try {
      const res = await Api.reserveVehicleForShift(v.id);
      sf.reuseShiftId = (res && res.shift_id) || sf.reuseShiftId;
      const prevReserved = sf.myReservedVehicleId;
      sf.myReservedVehicleId = v.id;
      sf.reservado = true;
      await detectarRelevoPropio(v.id);
      if (sf.corta) sfToast(`Relevo propio: cerraste este carro hace ${sf.corta.min} min. Inspección corta, sin checklist ni fotos.`);
      // Reflejar el cambio en la lista en caché (sin otra llamada de red).
      sf.vehicles.forEach(x => {
        if (x.id === v.id) x.status = 'reserved';
        else if (x.id === prevReserved && x.status === 'reserved') x.status = 'available';
      });
      goNext();
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = prev; }
      const msg = (e && e.message) || '';
      if (/RESERVED_BY_ANOTHER|IN_USE_BY_ANOTHER|VEHICLE_IN_USE/.test(msg)) {
        sfToast('Otro conductor acaba de tomar ese vehículo. Elige otro.');
      } else if (/NOT_OPERABLE/.test(msg)) {
        sfToast('Ese vehículo quedó fuera de servicio. Elige otro.');
      } else if (/ALREADY_ON_SHIFT/.test(msg)) {
        sfToast('Ya tienes un turno activo.');
      } else if (/Failed to fetch|NetworkError/.test(msg)) {
        sfToast('Sin conexión. Verifica tu señal e inténtalo de nuevo.');
        return;
      } else {
        sfToast('No se pudo reservar el vehículo: ' + msg);
      }
      // En conflicto: deselecciona y refresca la lista para ver el estado real.
      sf.vehicleId = null;
      try { sf.vehicles = await Api.listVehiclesForShift(); } catch (_) { /* */ }
      render();
    }
  }

  // ---------- Paso 2: checklist ----------

  function renderChecklist(wiz) {
    const completed = ckItems.filter(i => sf.checklist[i.id]).length;
    const issues = issueItems().length;
    const allDone = completed === ckItems.length;

    const itemRow = (item) => {
      const v = sf.checklist[item.id];
      return `<div class="flex items-stretch border ${v === 'issue' ? 'bg-amber-50 border-amber-400' : 'bg-white border-slate-200'} rounded-2xl overflow-hidden">
        <div class="flex-1 px-4 py-3 min-w-0">
          <p class="text-[15px] font-medium text-ink leading-snug">${esc(item.label)}</p>
          ${item.detail ? `<p class="text-xs text-slate-400">${esc(item.detail)}</p>` : ''}
        </div>
        <button data-check="${item.id}" data-val="ok" aria-label="${esc(item.label)} en orden"
          class="w-12 border-l border-slate-200 flex items-center justify-center text-lg ${v === 'ok' ? 'bg-brand text-white' : 'text-slate-300'}">✓</button>
        <button data-check="${item.id}" data-val="issue" aria-label="${esc(item.label)} con novedad"
          class="w-12 border-l border-slate-200 flex items-center justify-center text-lg ${v === 'issue' ? 'bg-amber-500 text-white' : 'text-slate-300'}">⚠</button>
      </div>`;
    };
    const rows = checklistBySection().map(g => `
      <div class="mt-4 first:mt-0">
        <p class="text-[11px] font-bold uppercase tracking-wider text-brand-600 mb-1.5 px-1">${esc(g.category)}</p>
        <div class="space-y-2">${g.items.map(itemRow).join('')}</div>
      </div>`).join('');

    wiz.innerHTML = shellHtml(
      `Inicio de turno · Paso 2 de ${TOTAL_STEPS}`,
      'Inspección pre-operacional',
      'Revisa cada punto por sección. Marca ✓ si está bien o ⚠ si hay novedad.',
      `<div class="flex items-center justify-between mb-1">
        <p class="text-xs text-slate-500">${completed} de ${ckItems.length} revisados${issues ? ` · <span class="text-amber-600 font-semibold">${issues} con novedad</span>` : ''}</p>
        <button id="sf-all-ok" class="text-xs font-bold text-brand-600">Marcar todos OK</button>
      </div>
      ${rows}`,
      `<button id="sf-next" class="w-full bg-brand text-white text-base font-bold py-3.5 rounded-xl hover:bg-brand-600 active:scale-[0.99] transition shadow-brand disabled:opacity-40 disabled:pointer-events-none" ${allDone ? '' : 'disabled'}>
        ${allDone ? 'Continuar a fotos →' : `Falta marcar ${ckItems.length - completed}`}
      </button>`
    );
    bindChrome();
    $('#sf-all-ok').addEventListener('click', () => {
      ckItems.forEach(i => { if (!sf.checklist[i.id]) sf.checklist[i.id] = 'ok'; });
      render();
    });
    wiz.querySelectorAll('[data-check]').forEach(btn => {
      btn.addEventListener('click', () => {
        const { check, val } = btn.dataset;
        sf.checklist[check] = sf.checklist[check] === val ? null : val;
        if (!sf.checklist[check]) delete sf.checklist[check];
        render();
      });
    });
    $('#sf-next').addEventListener('click', goNext);
  }

  // ---------- Paso 3: fotos ----------

  // CÓMO SE COMPRIME CADA FOTO (0096, 11-oct-2026). El bucket iba en 873 MB de
  // 1 GB: 11 fotos por inicio de turno a ~280 KB cada una (1280 px, calidad 0.8).
  //   · RUTINA — las 11 del recorrido al carro: 1280 px y calidad 0.6. Medido:
  //     pesa ~55 % de lo de antes, o sea ~150 KB por foto real (no los 110 que
  //     se buscaban: para eso habría que bajar a calidad ~0.4 y ya se nota).
  //     Se ven para revisar que el carro esté como debe; no son para ampliar.
  //   · LEGIBLE — comprobantes de tanqueo, foto del golpe, adicionales y evidencia
  //     del cierre: hay que poder LEER un valor o ver un daño de cerca, y además
  //     no se borran nunca. 1600 px y calidad 0.7.
  // Medido con una foto de prueba de 12 MP en Chrome: scripts/_medir-compresion-fotos.mjs.
  const FOTO_RUTINA = { maxDim: 1280, quality: 0.6 };
  const FOTO_LEGIBLE = { maxDim: 1600, quality: 0.7 };

  async function compressPhoto(file, perfil = FOTO_RUTINA) {
    const maxDim = (perfil && perfil.maxDim) || FOTO_RUTINA.maxDim;
    const quality = (perfil && perfil.quality) || FOTO_RUTINA.quality;
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = () => rej(new Error('No se pudo leer la imagen'));
        i.src = url;
      });
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', quality));
      if (!blob) throw new Error('No se pudo comprimir la foto');
      return blob;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // De dónde sale cada foto. En Android, de la cámara DENTRO de la app
  // (camara-app.js: con la del teléfono Android a veces cerraba Chrome y la app
  // se reiniciaba con la foto perdida). En iPhone, o si esa cámara falla, el
  // input de siempre, que sigue entregando por su 'change'. `alListo` recibe el
  // JPEG ya reducido al perfil, lo mismo que devolvería compressPhoto.
  function tomarFoto(input, perfil, titulo, detalle, alListo, galeria) {
    if (!window.CamaraApp || !window.CamaraApp.disponible()) { input.click(); return; }
    window.CamaraApp.tomar({ titulo, detalle, maxDim: perfil.maxDim, quality: perfil.quality, respaldo: input, galeria: !!galeria })
      .then(blob => { if (blob) alListo(blob); });
  }

  function renderPhotos(wiz) {
    // Las fijas (PHOTO_SLOTS) son todas obligatorias; la del golpe es opcional y
    // solo aparece si se marcó un golpe en el checklist.
    const takenFixed = PHOTO_SLOTS.filter(s => sf.photos[s.id]).length;
    const allTaken = takenFixed === PHOTO_SLOTS.length;
    const showDamage = hasGolpe();

    const cell = (s, badge, optional) => {
      const p = sf.photos[s.id];
      return `<button data-slot="${s.id}" class="text-left bg-white border-2 ${p ? 'border-brand' : optional ? 'border-amber-400' : 'border-slate-200'} rounded-2xl overflow-hidden active:scale-[0.99] transition">
        <div class="aspect-[4/3] relative bg-slate-100 flex items-center justify-center">
          ${p
            ? `<img src="${p.url}" alt="${esc(s.label)}" class="absolute inset-0 w-full h-full object-cover" />
               <span class="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-brand text-white text-xs flex items-center justify-center font-bold">✓</span>`
            : `<span class="text-2xl text-slate-300">📷</span>
               <span class="absolute top-1.5 right-1.5 text-[10px] font-bold ${optional ? 'bg-amber-100 border-amber-300 text-amber-700' : 'bg-slate-50 border-slate-200 text-slate-500'} border rounded-full px-2 py-0.5">${badge}</span>`}
        </div>
        <div class="px-3 py-2">
          <p class="text-sm font-semibold text-ink">${esc(s.label)}</p>
          <p class="text-[11px] ${optional && !p ? 'text-amber-600' : 'text-slate-400'}">${p ? 'Capturada · toca para repetir' : esc(s.detail)}</p>
        </div>
      </button>`;
    };
    const cells = PHOTO_SLOTS.map((s, i) => cell(s, `${i + 1}/${PHOTO_SLOTS.length}`)).join('')
      + (showDamage ? cell(DAMAGE_SLOT, 'golpe', true) : '');

    // Fotos adicionales libres, a criterio del conductor.
    const extraThumbs = sf.extraPhotos.map((p, i) => `
      <div class="relative aspect-square rounded-2xl overflow-hidden border-2 border-brand">
        <img src="${p.url}" alt="Foto adicional ${i + 1}" class="w-full h-full object-cover" />
        <button data-extra-rm="${i}" aria-label="Quitar foto adicional" class="absolute top-1 right-1 w-6 h-6 rounded-full bg-black/60 text-white text-sm flex items-center justify-center active:scale-95">✕</button>
      </div>`).join('');
    const extraSection = `
      <div class="mt-5">
        <p class="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">Fotos adicionales · opcional</p>
        <div class="grid grid-cols-3 gap-2">
          ${extraThumbs}
          <button data-add-extra class="aspect-square rounded-2xl border-2 border-dashed border-slate-300 flex flex-col items-center justify-center text-slate-400 active:scale-[0.99] transition">
            <span class="text-2xl leading-none">＋</span>
            <span class="text-[11px] font-semibold mt-1">Agregar foto</span>
          </button>
        </div>
        <p class="text-[11px] text-slate-400 mt-1.5">Si ves algo que valga la pena registrar, agrégalo (las que quieras).</p>
      </div>`;

    wiz.innerHTML = shellHtml(
      `Inicio de turno · Paso 3 de ${TOTAL_STEPS}`,
      'Fotos del vehículo',
      showDamage ? `${PHOTO_SLOTS.length} fotos + la del golpe que reportaste.` : `${PHOTO_SLOTS.length} fotos (exterior, interior, documentos y baúl). Toca cada una para capturar.`,
      `<div class="grid grid-cols-2 gap-2.5">${cells}</div>
       ${extraSection}
       <input id="sf-photo-input" type="file" accept="image/*" capture="environment" class="hidden" />
       <p id="sf-photo-state" class="text-xs text-slate-400 mt-3"></p>`,
      `<button id="sf-next" class="w-full bg-brand text-white text-base font-bold py-3.5 rounded-xl hover:bg-brand-600 active:scale-[0.99] transition shadow-brand disabled:opacity-40 disabled:pointer-events-none" ${allTaken ? '' : 'disabled'}>
        ${allTaken ? 'Continuar a kilometraje →' : `Faltan ${PHOTO_SLOTS.length - takenFixed} foto${PHOTO_SLOTS.length - takenFixed === 1 ? '' : 's'}`}
      </button>`
    );
    bindChrome();
    const input = $('#sf-photo-input');
    // La foto ya reducida, venga de la cámara de la app o del input.
    const guardarFoto = (slot, blob) => {
      if (slot === '__extra__') {
        sf.extraPhotos.push({ blob, url: URL.createObjectURL(blob), size: blob.size });
        bdGuardar(BD_FOTOS, '__extras__', sf.extraPhotos.map(p => p.blob));
      } else {
        const prev = sf.photos[slot];
        if (prev && prev.url) URL.revokeObjectURL(prev.url);
        sf.photos[slot] = { blob, url: URL.createObjectURL(blob), size: blob.size };
        // Al teléfono, en cuanto se toma: si Safari descarta la página, la foto
        // sobrevive y no hay que volver a bajarse del carro a repetirla.
        bdGuardar(BD_FOTOS, slot, blob);
      }
      sf._slot = null;
      render();
    };
    // El recorrido al carro va en RUTINA; el golpe y las adicionales, LEGIBLE.
    const perfilDe = (slot) => PHOTO_SLOTS.some(sl => sl.id === slot) ? FOTO_RUTINA : FOTO_LEGIBLE;
    wiz.querySelectorAll('[data-slot]').forEach(btn => {
      btn.addEventListener('click', () => {
        const slot = btn.dataset.slot;
        const s = activePhotoSlots().find(x => x.id === slot) || {};
        sf._slot = slot;
        tomarFoto(input, perfilDe(slot), s.label || 'Foto', s.detail || '', (blob) => guardarFoto(slot, blob));
      });
    });
    wiz.querySelector('[data-add-extra]')?.addEventListener('click', () => {
      sf._slot = '__extra__';
      tomarFoto(input, FOTO_LEGIBLE, 'Foto adicional', 'Algo que valga la pena registrar', (blob) => guardarFoto('__extra__', blob));
    });
    wiz.querySelectorAll('[data-extra-rm]').forEach(btn => {
      btn.addEventListener('click', () => {
        const i = parseInt(btn.dataset.extraRm, 10);
        const p = sf.extraPhotos[i];
        if (p && p.url) URL.revokeObjectURL(p.url);
        sf.extraPhotos.splice(i, 1);
        render();
      });
    });
    input.addEventListener('change', async () => {
      const file = input.files && input.files[0];
      input.value = '';
      if (!file || !sf._slot) return;
      const stateEl = $('#sf-photo-state');
      if (stateEl) stateEl.textContent = 'Procesando foto…';
      try {
        const slot = sf._slot;
        guardarFoto(slot, await compressPhoto(file, perfilDe(slot)));
      } catch (e) {
        console.error(e);
        if (stateEl) stateEl.textContent = '';
        sfToast('No pudimos procesar la foto. Intenta de nuevo.');
      }
    });
    $('#sf-next').addEventListener('click', goNext);
  }

  // ---------- Paso 4: kilometraje ----------
  //
  // EL BOTÓN SOLO SE APAGA SI EL CAMPO ESTÁ VACÍO. Antes también se apagaba
  // cuando el número tecleado era MENOR que vehicles.current_km, y eso era un
  // muro sin salida: current_km solo sube (GREATEST(current_km, closing_km) en
  // 0016), así que un kilometraje inventado la deja arriba PARA SIEMPRE y el
  // siguiente conductor —que está leyendo el tablero de verdad— no podía pasar
  // del paso 4 con este carro por ningún camino. Es exactamente lo que dejó el
  // 12-sep: el vehículo que iba en 9.200 km quedó registrado en 128.730. El
  // inicio rápido nunca tuvo ese candado y el servidor tampoco lo exige.
  // Ahora el número raro no bloquea: lo pregunta el aviso (confirmarKmApertura)
  // y, si el conductor lo confirma, queda la constancia para el admin.
  function renderKm(wiz) {
    const v = selectedVehicle();
    const ref = v ? (v.current_km || 0) : 0;
    const hintFor = (raw) => {
      if (raw === '') return '';
      const diff = Number(raw) - ref;
      if (diff < 0)    return `<p class="text-sm text-rose-600 font-semibold mt-2">⚠ Menor a la última lectura registrada (${fmtKm(ref)} km). Revísalo: si es lo que dice el tablero, continúa y te lo preguntamos una vez más.</p>`;
      if (diff >= 200) return `<p class="text-sm text-amber-600 font-semibold mt-2">⚠ +${fmtKm(diff)} km desde la última lectura. ¿Estás seguro?</p>`;
      return `<p class="text-sm text-emerald-600 font-semibold mt-2">✓ +${fmtKm(diff)} km desde la última lectura — coherente.</p>`;
    };

    wiz.innerHTML = shellHtml(
      sf.corta ? 'Inicio de turno · Relevo propio (inspección corta)' : `Inicio de turno · Paso 4 de ${TOTAL_STEPS}`,
      'Kilometraje inicial',
      sf.corta ? `Sigues con el mismo carro: arrancamos con el km con que cerraste (${fmtKm(sf.corta.km || 0)}). Corrígelo si el tablero dice otra cosa.` : 'Lee el número exacto del odómetro.',
      `<div class="bg-white border border-slate-200 rounded-2xl p-5 text-center shadow-card">
        <p class="text-[11px] font-bold uppercase tracking-wider text-slate-400">Última lectura registrada</p>
        <p class="text-sm text-slate-500 mt-0.5 mb-4">${fmtKm(ref)} km · ${esc(v ? (v.internal_code || v.license_plate) : '')}</p>
        <input id="sf-km" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="7" autocomplete="off"
          value="${esc(sf.km)}" placeholder="${fmtKm(ref)}"
          class="w-full text-center text-4xl font-bold tracking-tight text-ink bg-transparent border-b-2 border-slate-200 focus:border-brand outline-none pb-2 tabular-nums" />
        <div id="sf-km-hint">${hintFor(sf.km)}</div>
      </div>`,
      `<button id="sf-next" class="w-full bg-brand text-white text-base font-bold py-3.5 rounded-xl hover:bg-brand-600 active:scale-[0.99] transition shadow-brand disabled:opacity-40 disabled:pointer-events-none" ${sf.km !== '' ? '' : 'disabled'}>
        Continuar →
      </button>`
    );
    bindChrome();
    const kmInput = $('#sf-km');
    // El hint y el botón se actualizan en sitio (sin re-render: un re-render en
    // blur se tragaría el primer toque del botón Continuar en móvil).
    kmInput.addEventListener('input', () => {
      sf.km = kmInput.value.replace(/\D/g, '').slice(0, 7);
      if (kmInput.value !== sf.km) kmInput.value = sf.km;
      $('#sf-km-hint').innerHTML = hintFor(sf.km);
      $('#sf-next').disabled = (sf.km === '');
    });
    setTimeout(() => kmInput.focus(), 60);
    $('#sf-next').addEventListener('click', onKmNext);
  }

  // Continuar del paso 4. El aviso de kilometraje se pregunta ACÁ —con el teclado
  // todavía abierto y el tablero a la vista— y no al final del asistente: si el
  // número está malo, corregirlo acá cuesta un toque; descubrirlo seis minutos
  // después, cuando ya guardó las fotos, cuesta que no lo corrija.
  async function onKmNext() {
    const btn = $('#sf-next');
    if (btn) { btn.disabled = true; btn.textContent = 'Verificando…'; }
    const sigue = await confirmarKmApertura(sf.vehicleId, Number(sf.km));
    if (!sigue) { render(); return; }   // se devolvió a corregir: mismo paso, mismo valor
    goNext();
  }

  // ---------- Paso 5: novedades ----------

  function renderIssues(wiz) {
    const issues = issueItems();
    const sevOptions = [
      { id: 'leve',  label: 'Sí, es leve',          detail: 'Cosmético o sin riesgo. Operación normal.',              cls: 'emerald' },
      { id: 'media', label: 'Sí, pero con cuidado', detail: 'Se notifica al admin. Operación con seguimiento.',       cls: 'amber' },
      { id: 'grave', label: 'No, es grave',         detail: 'Bloquea la operación. El vehículo queda en revisión.',   cls: 'rose' },
    ];

    let body;
    if (issues.length) {
      const issueChips = issues.map(i =>
        `<span class="text-xs font-semibold bg-amber-100 text-amber-800 rounded-full px-2.5 py-1">${esc(i.label)}</span>`).join(' ');
      const sevBtns = sevOptions.map(o => {
        const isSel = sf.severity === o.id;
        const ring = { emerald: 'border-emerald-500', amber: 'border-amber-500', rose: 'border-rose-500' }[o.cls];
        const dot  = { emerald: 'bg-emerald-500', amber: 'bg-amber-500', rose: 'bg-rose-500' }[o.cls];
        return `<button data-sev="${o.id}" class="w-full text-left bg-white border-2 ${isSel ? ring : 'border-slate-200'} rounded-2xl p-4 flex gap-3 items-start active:scale-[0.99] transition">
          <span class="w-5 h-5 rounded-full border-2 ${isSel ? `${dot} border-transparent` : 'border-slate-300'} shrink-0 mt-0.5"></span>
          <span class="flex-1">
            <span class="block text-[15px] font-semibold text-ink">${esc(o.label)}</span>
            <span class="block text-xs text-slate-500 mt-0.5">${esc(o.detail)}</span>
          </span>
        </button>`;
      }).join('');
      const graveWarn = sf.severity === 'grave'
        ? `<div class="mt-3 p-3 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-700">
            ⚠ Se registrará la novedad y <strong>no podrás iniciar el turno</strong> con este vehículo. Quedará en revisión para el admin.
          </div>` : '';
      body = `<div class="bg-amber-50 border border-amber-300 rounded-2xl p-4 mb-4">
          <p class="text-sm font-semibold text-amber-900 mb-2">Puntos con novedad</p>
          <div class="flex flex-wrap gap-1.5">${issueChips}</div>
        </div>
        <p class="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">¿Puedes operar igual?</p>
        <div class="space-y-2">${sevBtns}</div>
        ${graveWarn}
        <label class="block mt-4">
          <span class="text-xs font-semibold text-slate-600 uppercase tracking-wide">Describe la novedad</span>
          <textarea id="sf-note" rows="3" maxlength="400" placeholder="Ej: llanta delantera derecha baja de presión…"
            class="mt-1 w-full border border-slate-300 rounded-xl px-3 py-2 text-base focus:border-brand focus:ring-2 focus:ring-brand-100 outline-none resize-none bg-white">${esc(sf.note)}</textarea>
        </label>`;
    } else {
      body = `<div class="bg-white border border-slate-200 rounded-2xl p-6 text-center shadow-card">
          <div class="w-14 h-14 rounded-full bg-emerald-100 text-emerald-600 text-2xl flex items-center justify-center mx-auto mb-3">✓</div>
          <p class="text-base font-bold text-ink">Todo en orden</p>
          <p class="text-sm text-slate-500 mt-1">Marcaste todos los puntos en buen estado.</p>
        </div>
        <label class="block mt-4">
          <span class="text-xs font-semibold text-slate-600 uppercase tracking-wide">Observación opcional</span>
          <textarea id="sf-note" rows="3" maxlength="400" placeholder="Algo que quieras dejar registrado…"
            class="mt-1 w-full border border-slate-300 rounded-xl px-3 py-2 text-base focus:border-brand focus:ring-2 focus:ring-brand-100 outline-none resize-none bg-white">${esc(sf.note)}</textarea>
        </label>`;
    }

    const canContinue = !issues.length || !!sf.severity;
    wiz.innerHTML = shellHtml(
      `Inicio de turno · Paso 5 de ${TOTAL_STEPS}`,
      issues.length ? 'Reporta las novedades' : 'Observaciones',
      issues.length ? 'Clasifica la gravedad. El admin decide cómo proceder.' : 'Nada que reportar. Puedes continuar.',
      body,
      `<button id="sf-next" class="w-full bg-brand text-white text-base font-bold py-3.5 rounded-xl hover:bg-brand-600 active:scale-[0.99] transition shadow-brand disabled:opacity-40 disabled:pointer-events-none" ${canContinue ? '' : 'disabled'}>
        Continuar a confirmación →
      </button>`
    );
    bindChrome();
    wiz.querySelectorAll('[data-sev]').forEach(btn => {
      btn.addEventListener('click', () => {
        sf.note = $('#sf-note') ? $('#sf-note').value : sf.note;
        sf.severity = btn.dataset.sev;
        render();
      });
    });
    $('#sf-note')?.addEventListener('input', (e) => { sf.note = e.target.value; });
    $('#sf-next').addEventListener('click', () => {
      sf.note = $('#sf-note') ? $('#sf-note').value.trim() : sf.note;
      if (issueItems().length && !sf.note) {
        sfToast('Describe brevemente la novedad antes de continuar.');
        return;
      }
      goNext();
    });
  }

  // ---------- Paso 6: confirmación ----------

  function renderConfirm(wiz) {
    const v = selectedVehicle();
    const issues = issueItems();
    if (sf.severity === 'grave') sf.isApt = false; // novedad grave obliga NO APTO
    const apt = sf.isApt;
    const blocked = !apt;
    const sevLabel = { leve: 'Leve — operación normal', media: 'Media — con seguimiento', grave: 'Grave — bloquea operación' }[sf.severity] || '';
    const driverName = (sf.profile && sf.profile.full_name) || 'Conductor';
    // Documentos vencidos del carro (0095): aviso, nunca muro. No sale al
    // completar una inspección diferida (el turno ya va en ruta) ni con NO APTO
    // (ese turno no arranca: «puedes salir igual» no aplica). Va en un hueco
    // (#sf-docs-slot) para que, si los documentos llegan tarde, entre sin repintar.
    const docsNota = (!sf.completing && !blocked) ? docsNotaHtml(sf.vehicleId) : '';

    const row = (icon, label, value, tone) => `<div class="flex items-center gap-3 px-4 py-3.5 border-b border-slate-100 last:border-0">
      <div class="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center shrink-0">${icon}</div>
      <div class="flex-1 min-w-0">
        <p class="text-xs text-slate-400">${esc(label)}</p>
        <p class="text-[15px] font-semibold text-ink">${value}</p>
      </div>
      <span class="w-2 h-2 rounded-full ${tone === 'warn' ? 'bg-amber-500' : 'bg-emerald-500'} shrink-0"></span>
    </div>`;

    const issuesBlock = issues.length
      ? `<div class="px-4 py-3 border-b border-slate-100">
          <p class="text-xs text-slate-400 mb-1.5">Novedades</p>
          <div class="flex flex-wrap gap-1.5 mb-1.5">${issues.map(i => `<span class="text-xs font-semibold bg-amber-100 text-amber-800 rounded-full px-2.5 py-0.5">${esc(i.label)}</span>`).join('')}</div>
          <p class="text-xs text-slate-500">Gravedad: <strong class="${sf.severity === 'grave' ? 'text-rose-600' : sf.severity === 'media' ? 'text-amber-600' : 'text-emerald-600'}">${esc(sevLabel)}</strong></p>
        </div>` : '';

    const aptBlock = `
      <p class="text-[11px] font-bold uppercase tracking-wider text-slate-400 mt-4 mb-2">Estado del vehículo</p>
      <div class="grid grid-cols-2 gap-2">
        <button data-apt="yes" ${sf.severity === 'grave' ? 'disabled' : ''} class="rounded-2xl border-2 p-3 text-left transition ${apt ? 'border-emerald-500 bg-emerald-50' : 'border-slate-200 bg-white'} ${sf.severity === 'grave' ? 'opacity-40 pointer-events-none' : 'active:scale-[0.99]'}">
          <span class="block text-[15px] font-extrabold ${apt ? 'text-emerald-700' : 'text-ink'}">APTO</span>
          <span class="block text-[11px] text-slate-500">Para operar</span>
        </button>
        <button data-apt="no" class="rounded-2xl border-2 p-3 text-left transition active:scale-[0.99] ${!apt ? 'border-rose-500 bg-rose-50' : 'border-slate-200 bg-white'}">
          <span class="block text-[15px] font-extrabold ${!apt ? 'text-rose-700' : 'text-ink'}">NO APTO</span>
          <span class="block text-[11px] text-slate-500">No operar · suspende</span>
        </button>
      </div>
      ${sf.severity === 'grave' ? `<p class="text-[11px] text-rose-600 mt-1.5">La novedad grave obliga a marcar NO APTO.</p>` : ''}`;

    const signBlock = `
      <label class="mt-4 flex items-start gap-3 p-3.5 rounded-2xl border border-slate-200 bg-white cursor-pointer">
        <input type="checkbox" id="sf-sign" class="mt-0.5 w-5 h-5 accent-brand shrink-0" ${sf.signed ? 'checked' : ''} />
        <span class="text-sm text-slate-600">Confirmo que la información de esta inspección es veraz. <span class="block font-semibold text-ink mt-0.5">${esc(driverName)} · ${esc(new Date().toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }))}</span></span>
      </label>`;

    wiz.innerHTML = shellHtml(
      `Inicio de turno · Paso 6 de ${TOTAL_STEPS}`,
      sf.luegoCerrar ? 'Confirma la inspección' : 'Confirma e inicia',
      sf.luegoCerrar
        ? (blocked ? 'Marcaste NO APTO: queda registrado para el administrador. Después sigue el cierre.' : 'Revisa el resumen, marca el estado y firma. Después sigue el cierre del turno.')
        : blocked ? 'Marcaste NO APTO: el turno no se inicia y el vehículo queda en revisión.' : 'Revisa el resumen, marca el estado y firma para arrancar.',
      `<div class="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-card">
        ${row('🚗', 'Vehículo', `${esc(v.internal_code || v.license_plate)} · ${esc([v.brand, v.model].filter(Boolean).join(' '))}`, 'ok')}
        ${row('✓', 'Inspección', issues.length ? `${ckItems.length - issues.length} OK · ${issues.length} con novedad` : `${ckItems.length} de ${ckItems.length} OK`, issues.length ? 'warn' : 'ok')}
        ${row('📷', 'Fotos', `${PHOTO_SLOTS.filter(s => sf.photos[s.id]).length} de ${PHOTO_SLOTS.length}${sf.photos.damage ? ' + golpe' : ''}${sf.extraPhotos.length ? ` + ${sf.extraPhotos.length} adicional${sf.extraPhotos.length === 1 ? '' : 'es'}` : ''} capturadas`, 'ok')}
        ${row('🛞', 'Kilometraje inicial', `${fmtKm(sf.km)} km`, 'ok')}
        ${issuesBlock}
      </div>
      ${(!sf.completing && !blocked) ? `<div id="sf-docs-slot">${docsNota ? `<div class="mt-3">${docsNota}</div>` : ''}</div>` : ''}
      ${aptBlock}
      ${signBlock}
      <div class="mt-3 p-3 rounded-xl bg-slate-100 text-xs text-slate-500 flex gap-2 items-start">
        <span>🔒</span>
        <span>Al confirmar registramos la inspección con tu usuario y la hora exacta. Necesitas señal para enviar las fotos.</span>
      </div>
      <p id="sf-save-state" class="text-sm text-slate-500 mt-3 text-center"></p>`,
      blocked
        ? `<button id="sf-confirm" class="w-full bg-rose-600 text-white text-base font-bold py-3.5 rounded-xl hover:bg-rose-700 active:scale-[0.99] transition disabled:opacity-40 disabled:pointer-events-none" ${sf.signed ? '' : 'disabled'}>${sf.completing ? 'Registrar NO APTO' : 'Registrar NO APTO y suspender'}</button>`
        : `<button id="sf-confirm" class="w-full bg-brand text-white text-base font-bold py-3.5 rounded-xl hover:bg-brand-600 active:scale-[0.99] transition shadow-brand disabled:opacity-40 disabled:pointer-events-none" ${sf.signed ? '' : 'disabled'}>${sf.luegoCerrar ? '✓ Guardar y seguir al cierre' : sf.completing ? '✓ Guardar inspección' : '⚡ Iniciar turno'}</button>`
    );
    bindChrome();
    wiz.querySelectorAll('[data-apt]').forEach(btn => {
      btn.addEventListener('click', () => { sf.isApt = btn.dataset.apt === 'yes'; render(); });
    });
    $('#sf-sign')?.addEventListener('change', (e) => {
      sf.signed = e.target.checked;
      const c = $('#sf-confirm'); if (c) c.disabled = !sf.signed;
    });
    $('#sf-confirm').addEventListener('click', onConfirmClick);
  }

  // Último filtro antes de mandar el km a la base. Normalmente no pregunta nada
  // —ya se confirmó en el paso 4— y solo entra el que llegó hasta acá sin pasar
  // por ese paso: un borrador restaurado que arranca en el paso donde iba. Va
  // afuera de onConfirm para no partir en dos su candado de guardado.
  async function onConfirmClick() {
    if (sf.saving) return;
    if (!sf.completing && sf.vehicleId && Number(sf.km) !== sf.kmAvisado) {
      const btn = $('#sf-confirm');
      if (btn) btn.disabled = true;
      const sigue = await confirmarKmApertura(sf.vehicleId, Number(sf.km));
      if (!sigue) { sf.step = 3; render(); return; }   // lo devolvemos al campo del km
      const b = $('#sf-confirm');
      if (b) b.disabled = false;
    }
    onConfirm();
  }

  // Las observaciones del conductor y, si la hubo, la constancia del aviso de
  // kilometraje. Van juntas porque es el único texto libre que viaja pegado a la
  // lectura del odómetro y a su foto del tablero. También la de los documentos
  // vencidos según la base (0095), para que la inspección no diga «todo OK» de
  // un carro con el SOAT vencido sin que quede escrito.
  function notasInspeccion() {
    const partes = [];
    if (sf.corta) partes.push(`Relevo propio (doble turno): mismo carro, cerró hace ${sf.corta.min} min. Inspección corta, sin checklist ni fotos.`);
    // Para el que la revise: la foto del tablero va a mostrar el km de cierre, no
    // el de apertura que lleva esta inspección (0105).
    if (sf.luegoCerrar) partes.push('Inspección diferida, hecha al cerrar el turno: la foto del tablero muestra el km de cierre.');
    if (sf.note && sf.note.trim()) partes.push(sf.note.trim());
    if (sf.kmAviso) partes.push(sf.kmAviso);
    const docs = docsVencidosConstancia(sf.vehicleId);
    if (docs) partes.push(docs);
    return partes.length ? partes.join('\n') : null;
  }

  // Reintento con espera creciente. La subida de una foto por celular en carretera
  // falla por nada —un bache de señal de un segundo— y antes eso bastaba para tumbar
  // el inicio de turno completo. Tres intentos (0,8s y 1,6s de espera) cubren el bache
  // sin dejar al conductor esperando si de verdad no hay red.
  async function conReintento(fn, intentos = 3) {
    let ultimo;
    for (let i = 1; i <= intentos; i++) {
      try { return await fn(); }
      catch (e) {
        ultimo = e;
        // Un rechazo del servidor (permiso, vehículo ocupado, un dato que falta)
        // no mejora reintentando: solo le hace perder 2,4 segundos al conductor.
        // Los CLOSING_KM_ y NO_FUEL_ llegaron con el cierre (ver submitClose).
        if (/VEHICLE_|NOT_A_DRIVER|NOT_SHIFT_OWNER|INVALID_SHIFT_STATUS|SHIFT_NOT_FOUND|CLOSING_KM_|NO_FUEL_REASON_REQUIRED|403|401/.test(e && e.message || '')) break;
        if (i < intentos) await new Promise(r => setTimeout(r, 800 * i));
      }
    }
    throw ultimo;
  }

  // start_shift con reintento, pero verificando antes de dar por perdido el turno.
  // Si el servidor ya lo activó y lo que se perdió fue la RESPUESTA, el reintento
  // rebota con INVALID_SHIFT_STATUS ("ya está active"). Eso no es un fallo: el
  // conductor está en ruta. Preguntamos por su turno abierto antes de asustarlo.
  async function arrancarTurno(shiftId) {
    try {
      return await conReintento(() => Api.startShift(shiftId));
    } catch (e) {
      const abierto = await Api.getMyOpenShift(sf.driverId).catch(() => null);
      if (abierto && (abierto.status === 'active' || abierto.status === 'closing')) return abierto;
      throw e;
    }
  }

  async function onConfirm() {
    if (sf.saving) return;
    sf.saving = true;
    const btn = $('#sf-confirm');
    const stateEl = $('#sf-save-state');
    const setState = (t) => { if (stateEl) stateEl.textContent = t; };
    btn.disabled = true;

    const v = selectedVehicle();
    const issues = issueItems();
    const blocked = !sf.isApt; // NO APTO → no se inicia el turno
    const org = sf.profile.organization_id;
    const openingKm = Number(sf.km);

    try {
      let shiftId;
      if (sf.completing) {
        // Turno ya activo (arrancó diferido): solo registramos la inspección.
        shiftId = sf.reuseShiftId;
      } else {
        setState('Creando el turno…');
        shiftId = await Api.createShiftDraft({
          driverId: sf.driverId,
          organizationId: org,
          vehicleId: v.id,
          openingKm,
          reuseId: sf.reuseShiftId,
        });
        sf.reuseShiftId = shiftId; // si algo falla más adelante, el retry lo reutiliza
      }

      // Idempotencia: si este turno ya tiene inspección inicial (intento previo
      // interrumpido), reusamos su id en vez de generar otro y chocar contra
      // inspections_one_kind_per_shift. Así el retry actualiza, no duplica.
      let inspectionId = null;
      try { inspectionId = await Api.getExistingInitialInspectionId(shiftId); }
      catch (e) { /* sin conexión/permiso: seguimos con uno nuevo */ }
      if (!inspectionId) {
        inspectionId = (crypto.randomUUID && crypto.randomUUID()) ||
          'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
            const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
          });
      }
      const today = new Date().toISOString().slice(0, 10);

      // ORDEN DEL GUARDADO — cambiado el 2026-09-06 tras el caso de Juan Esteban.
      //
      // ANTES: se subían todas las fotos y SOLO al final se creaba la inspección
      // y se activaba el turno. Era una cadena de peticiones —una por foto, más
      // las de texto— y el turno no existía hasta la última: si el teléfono se
      // moría en la penúltima foto (iOS descartando la página, o un bache de
      // señal), no quedaba NI inspección NI turno — solo
      // fotos huérfanas en el Storage. El conductor había hecho los 12 minutos de
      // trabajo y la app no guardaba nada. Peor: el turno quedaba de borrador
      // reteniendo el vehículo, y una hora después release_stale_reservations lo
      // cerraba en silencio ("RESERVA EXPIRADA"). Él se enteraba por su cuenta.
      //
      // AHORA: primero se registra la inspección y se decide el turno (3 peticiones
      // de texto, ~2 segundos) y DESPUÉS se suben las fotos, con reintentos y sin
      // poder de tumbar nada. Si una foto se pierde de verdad, queda una inspección
      // con un hueco visible en vez de un turno que nunca existió: mejor dato.
      setState('Registrando inspección…');
      // Con reintento: createInspection es idempotente (si la inicial ya existe,
      // atrapa el duplicado y devuelve la que hay), así que reintentar es seguro.
      const filaInspeccion = {
        id: inspectionId,
        organization_id: org,
        shift_id: shiftId,
        vehicle_id: v.id,
        driver_id: sf.driverId,
        kind: 'initial',
        odometer_km: openingKm,
        // Snapshot del checklist para auditoría (sobrevive a cambios futuros del admin):
        // En la corta no se revisó el checklist: se guarda vacío y marcado, no
        // con todo en 'ok' (eso diría que alguien lo revisó).
        checklist: sf.corta
          ? { severity: sf.severity || null, corta: true, relevo_de: sf.corta.prevShiftId, items: [] }
          : {
            severity: sf.severity || null,
            items: ckItems.map(it => ({ id: it.id, label: it.label, hint: it.detail || null, category: it.category || null, result: sf.checklist[it.id] === 'issue' ? 'issue' : 'ok' })),
          },
        has_damage: issues.length > 0,
        is_apt: sf.isApt,
        signed_name: (sf.profile && sf.profile.full_name) || null,
        notes: notasInspeccion(),
      };
      await conReintento(() => Api.createInspection(filaInspeccion));

      if (sf.completing) {
        // La inspección quedó registrada; limpiamos el plazo. El turno sigue activo.
        setState('Guardando inspección…');
        try { await Api.clearInspectionDue(shiftId); } catch (e) { /* el cron igual la ve hecha */ }
        sf.done = blocked ? 'completed-noapt' : 'completed';
      } else if (blocked) {
        setState('Suspendiendo turno…');
        const reason = issues.length
          ? `NO APTO — ${issues.map(i => i.label).join(', ')} — ${sf.note || 'sin detalle'}`
          : `NO APTO — ${sf.note || 'marcado por el conductor'}`;
        await Api.abortShift(shiftId, reason);
        sf.done = 'aborted';
      } else {
        setState('Iniciando turno…');
        await arrancarTurno(shiftId);
        sf.done = 'started';
        // La revisión de nivel quedó hecha: no se vuelve a pedir hasta el
        // siguiente múltiplo de km (0073). Best-effort, nunca frena el turno.
        if (!sf.corta && sf.tierKms && sf.tierKms.length) {
          const kmDone = parseInt(String(sf.km || '').replace(/\D/g, ''), 10) || 0;
          try { await Api.markInspectionTiersDone(sf.vehicleId, kmDone); } catch (_) { /* */ }
        }
      }

      // A PARTIR DE AQUÍ EL TURNO YA ESTÁ ASEGURADO. Nada de lo que sigue puede
      // tumbarlo: si el teléfono se muere ahora, el conductor ya está en turno y
      // al reabrir la app ve "Turno en curso". Por eso todo lo de abajo va con
      // reintentos y captura su propio error en vez de propagarlo.
      sf.secured = true;
      // El turno ya está en la base: el borrador del teléfono deja de servir y se
      // borra, para que el próximo inicio no arranque con las fotos de este.
      bdBorrarBorrador();

      // Las fotos: cada una con 3 intentos. Una que falle de verdad no arrastra a
      // las demás — se anota y se le avisa al conductor al final.
      const slots = activePhotoSlots().filter(s => sf.photos[s.id]);
      const pendientes = slots.map(s => ({
        path: `${org}/${v.id}/${today}/${inspectionId}/${s.id}.jpg`,
        blob: sf.photos[s.id].blob, size: sf.photos[s.id].size,
        type: s.id, label: s.label || s.id,
      })).concat(sf.extraPhotos.map((ep, i) => ({
        path: `${org}/${v.id}/${today}/${inspectionId}/extra-${i + 1}.jpg`,
        blob: ep.blob, size: ep.size,
        type: 'extra', label: `adicional ${i + 1}`,
      })));

      const photoRows = [];
      const fallidas = [];
      for (let i = 0; i < pendientes.length; i++) {
        const f = pendientes[i];
        setState(`Subiendo fotos (${i + 1}/${pendientes.length})…`);
        try {
          await conReintento(() => Api.uploadInspectionPhoto(f.path, f.blob));
          photoRows.push({
            inspection_id: inspectionId,
            organization_id: org,
            photo_type: f.type,
            storage_path: f.path,
            size_bytes: f.size,
          });
        } catch (e) {
          console.error('foto ' + f.label, e);
          fallidas.push(f.label);
        }
      }
      sf.fotosFallidas = fallidas;
      // Registrar las que sí subieron (addInspectionPhotos ya deduplica).
      if (photoRows.length) {
        try { await conReintento(() => Api.addInspectionPhotos(photoRows)); }
        catch (e) { console.error('registro de fotos', e); }
      }

      if (issues.length) {
        setState('Reportando novedad…');
        const sevMap = { leve: 'low', media: 'medium', grave: 'high' };
        const description = `Inspección de inicio de turno — ${issues.map(i => i.label).join(', ')}. ${sf.note || ''}`.trim();
        try {
          await conReintento(() => Api.addIncident({
            organizationId: org,
            reporterId: sf.profile.id,
            shiftId,
            vehicleId: v.id,
            category: 'vehicle_problem',
            severity: sevMap[sf.severity] || 'low',
            description,
          }));
        } catch (e) { console.error('novedad', e); }
      }

      // La constancia del aviso de kilometraje, en la bandeja del admin. No basta
      // con dejarla en las notas de la inspección: esto es un dato que ALGUIEN
      // tiene que mirar el mismo día —si el km de apertura está inventado, los km
      // recorridos del turno y el mantenimiento del carro quedan mal desde ya—.
      // Best-effort, como todo lo que va después de asegurar el turno.
      if (sf.kmAviso) {
        try {
          await conReintento(() => Api.addIncident({
            organizationId: org,
            reporterId: sf.profile.id,
            shiftId,
            vehicleId: v.id,
            category: 'other',
            severity: 'low',
            description: sf.kmAviso,
          }));
        } catch (e) { console.error('aviso de km', e); }
      }

      sf.reuseShiftId = null;
      sf.completing = false;
      render();
    } catch (e) {
      console.error(e);
      setState('');
      // Si el turno ya quedó asegurado, esto NO es un fallo del inicio: lo que se
      // cayó fue algo posterior. Mentirle con "no se pudo completar" lo mandaría a
      // repetir un turno que ya existe (y a chocar contra ALREADY_ON_SHIFT).
      if (sf.secured) { sf.reuseShiftId = null; sf.completing = false; sf.saving = false; render(); return; }
      btn.disabled = false;
      sf.saving = false;
      const msg = (e && e.message) || 'error desconocido';
      if (msg.includes('VEHICLE_IN_USE')) sfToast('Ese vehículo ya está en uso en otro turno. Elige otro.');
      else if (msg.includes('VEHICLE_NOT_OPERABLE')) sfToast('El vehículo quedó fuera de servicio. Elige otro.');
      else if (msg.includes('Failed to fetch') || msg.includes('NetworkError')) sfToast('Sin conexión. Verifica tu señal y toca el botón de nuevo: el avance se conserva.');
      else sfToast('No se pudo completar: ' + msg);
    }
  }

  // ---------- pantalla final ----------

  // 0205: al firmar se entra directo, sin una pantalla de «listo» en la mitad. Se queda la
  // de siempre cuando hay algo que leer: NO APTO, suspendido, o una foto que no subió.
  function doneOp(d) {
    if ((sf.fotosFallidas || []).length || !['started', 'deferred', 'completed'].includes(d)) return false;
    const v = selectedVehicle(), car = v ? (v.internal_code || v.license_plate || '') : '', cierre = sf.luegoCerrar && sf.cierrePendiente;
    const due = d === 'deferred' && !sf.fastAlCerrar && sf.fastDue ? new Date(sf.fastDue).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' }) : '';
    Object.values(sf.photos).forEach(p => p && p.url && URL.revokeObjectURL(p.url)); sf.photos = {};
    sf.extraPhotos.forEach(p => p && p.url && URL.revokeObjectURL(p.url)); sf.extraPhotos = [];
    sf.completing = false; sf.done = null; sf.lista = false;
    if (d === 'completed' && cierre) {
      const navEra = sf._navWasShown;
      sf.luegoCerrar = false; sf.cierrePendiente = null;
      sfToast('Inspección guardada. Ahora el cierre.');
      openClose({ ...cierre, inspection_due_at: null });
      sf._navWasShown = navEra || sf._navWasShown;
      return true;
    }
    if (d === 'completed') sfToast('Inspección guardada. Sigue tu turno.');
    else DriverOp.entrar(due ? `Tienes hasta las ${due} para hacer la inspección` : d === 'deferred' ? 'La inspección te la pedimos al terminar' : (/^carro/i.test(car) ? car : car && `Carro ${car}`));
    closeWizard(); renderCard();
    return true;
  }

  function renderDone(wiz) {
    const d = sf.done;
    if (OPN() && doneOp(d)) return;
    const v = selectedVehicle();
    const veh = esc(v ? (v.internal_code || v.license_plate) : 'vehículo');
    const dueTime = sf.fastDue ? new Date(sf.fastDue).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' }) : '';
    let icon, iconCls, title, body, btnCls;
    if (d === 'aborted') {
      icon = '⚠'; iconCls = 'bg-rose-100 text-rose-600'; title = 'Turno suspendido';
      body = 'La novedad quedó registrada y el vehículo pasó a revisión. El admin te indicará cómo proceder.'; btnCls = 'bg-ink text-white';
    } else if (d === 'deferred' && sf.fastAlCerrar) {
      // Plazo «al cerrar» (0105): sin hora límite ni amenaza; lo que va a pasar.
      icon = '🌙'; iconCls = 'bg-brand-50 text-brand-600'; title = '¡En ruta! Inspección al cerrar';
      body = `Iniciaste con el ${veh}. La inspección la haces al cerrar el turno: cuando toques «Cerrar turno», la app te la pide primero.`; btnCls = 'bg-brand text-white shadow-brand';
    } else if (d === 'deferred') {
      icon = '⚡'; iconCls = 'bg-amber-100 text-amber-600'; title = '¡En ruta! Inspección pendiente';
      body = `Iniciaste con el ${veh}.${dueTime ? ` Tienes hasta las ${dueTime} para hacer la inspección` : ' Haz la inspección dentro del plazo'} — hazla desde la tarjeta del turno. Si no, será un strike.`; btnCls = 'bg-brand text-white shadow-brand';
    } else if (d === 'completed') {
      icon = '✓'; iconCls = 'bg-emerald-100 text-emerald-600'; title = 'Inspección lista';
      body = sf.luegoCerrar ? 'Tu inspección quedó registrada. Ahora sigue el cierre del turno.' : 'Tu inspección quedó registrada. Sigue tu turno con tranquilidad.'; btnCls = 'bg-brand text-white shadow-brand';
    } else if (d === 'completed-noapt') {
      icon = '⚠'; iconCls = 'bg-rose-100 text-rose-600'; title = 'Inspección registrada · NO APTO';
      body = sf.luegoCerrar
        ? 'Registramos el vehículo como NO APTO y el administrador queda notificado. Ahora cierra el turno.'
        : 'Registramos el vehículo como NO APTO. El administrador queda notificado; detén la operación según te indique.'; btnCls = 'bg-ink text-white';
    } else {
      icon = '✓'; iconCls = 'bg-brand-50 text-brand-600'; title = '¡Listo, en ruta!';
      body = `Turno activo con el ${veh} desde ${fmtKm(sf.km)} km. Maneja con calma.`; btnCls = 'bg-brand text-white shadow-brand';
    }
    // Con el turno activo, el siguiente paso natural es VER LA RUTA DEL DÍA. Si la
    // inspección venía de «Cerrar turno» (0105), el siguiente paso es el cierre.
    const sigueCierre = !!(sf.luegoCerrar && sf.cierrePendiente && (d === 'completed' || d === 'completed-noapt'));
    const activeTurno = !sigueCierre && !(d === 'aborted' || d === 'completed-noapt');
    // Aviso honesto: el turno quedó bien, pero alguna foto no subió. Antes esto no
    // podía pasar porque un fallo de foto tumbaba el turno entero; ahora el turno
    // se salva y lo que hay que decir es exactamente qué faltó.
    const fallidas = sf.fotosFallidas || [];
    const avisoFotos = fallidas.length ? `<div class="mt-5 w-full max-w-xs rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-left">
      <p class="text-[13px] font-bold text-amber-800">Tu turno quedó registrado, pero ${fallidas.length === 1 ? 'una foto no subió' : `${fallidas.length} fotos no subieron`}</p>
      <p class="text-[13px] text-amber-700 mt-1 leading-snug">Faltó: ${esc(fallidas.join(', '))}. Avísale a tu jefe para que quede constancia.</p>
    </div>` : '';
    wiz.innerHTML = `<div class="max-w-lg mx-auto min-h-screen flex flex-col items-center justify-center text-center px-8 bg-slate-50">
      <div class="w-20 h-20 rounded-full ${iconCls} text-4xl flex items-center justify-center mb-5">${icon}</div>
      <h1 class="text-2xl font-extrabold text-ink">${title}</h1>
      <p class="text-[15px] text-slate-500 mt-2 leading-relaxed max-w-xs">${body}</p>
      ${avisoFotos}
      ${sigueCierre ? `<button id="sf-close-next" class="mt-8 w-full max-w-xs px-6 py-3.5 rounded-xl bg-brand text-white font-extrabold shadow-brand active:scale-[0.98] transition">Seguir con el cierre →</button>
      <button id="sf-done-btn" class="mt-3 px-6 py-2.5 text-slate-500 font-semibold">Volver al inicio</button>`
      : activeTurno ? `<button id="sf-route-btn" class="mt-8 w-full max-w-xs px-6 py-3.5 rounded-xl bg-brand text-white font-extrabold shadow-brand active:scale-[0.98] transition flex items-center justify-center gap-2"><span>🧭</span>Ver mi ruta del día</button>
      <button id="sf-done-btn" class="mt-3 px-6 py-2.5 text-slate-500 font-semibold">Volver al inicio</button>`
      : `<button id="sf-done-btn" class="mt-8 px-6 py-3 rounded-xl ${btnCls} font-bold active:scale-[0.98] transition">Volver al inicio</button>`}
    </div>`;
    const soltarFotos = () => {
      Object.values(sf.photos).forEach(p => p && p.url && URL.revokeObjectURL(p.url));
      sf.photos = {};
      sf.extraPhotos.forEach(p => p && p.url && URL.revokeObjectURL(p.url));
      sf.extraPhotos = [];
      sf.completing = false;
    };
    const cleanup = () => {
      soltarFotos();
      closeWizard();
      renderCard();
    };
    $('#sf-done-btn').addEventListener('click', cleanup);
    // Del final de la inspección al cierre, sin pasar por la tarjeta. El turno ya
    // no tiene la inspección pendiente: openClose sigue como siempre.
    $('#sf-close-next')?.addEventListener('click', () => {
      const turno = { ...sf.cierrePendiente, inspection_due_at: null };
      const navEra = sf._navWasShown;   // openClose lo recalcula con la barra ya oculta
      soltarFotos();
      sf.luegoCerrar = false; sf.cierrePendiente = null; sf.done = null;
      openClose(turno);
      sf._navWasShown = navEra || sf._navWasShown;
    });
    $('#sf-route-btn')?.addEventListener('click', () => {
      cleanup();
      if (window.DriverRutas) DriverRutas.open(sf.profile);
    });
  }

  // ====================================================================
  // Cierre de turno (Etapa 2)
  // ====================================================================

  // «Cerrar turno» con la inspección diferida pendiente y plazo «al cerrar»
  // (0105): primero la MISMA inspección de siempre (openCompletion) y, al
  // guardarla, el cierre normal (renderDone → «Seguir con el cierre»). Si la app
  // se recarga a mitad de camino, la tarjeta vuelve a decir «pendiente» y este
  // botón vuelve a pedirla, con el avance guardado en el teléfono. Con plazo en
  // minutos el cierre sigue como siempre.
  let _abriendoCierre = false;
  async function onCerrarTurno(shift) {
    if (_abriendoCierre) return;
    if (shift.inspection_due_at && shift.inspection_at_close) {
      _abriendoCierre = true;
      // ¿Ya la hizo y lo que faltó fue limpiar la marca (se cayó la señal justo
      // después de guardarla)? Entonces no se le pide dos veces: directo al cierre.
      let hecha = null;
      try { hecha = await Api.getExistingInitialInspectionId(shift.id); } catch (_) { hecha = null; }
      _abriendoCierre = false;
      if (!hecha) { openCompletion(shift, { luegoCerrar: true }); return; }
      try { await Api.clearInspectionDue(shift.id); } catch (_) { /* el cron igual la ve hecha */ }
      shift.inspection_due_at = null;
    }
    openClose(shift);
  }

  function openClose(shift) {
    stopElapsedTimer();
    sf.activeShift = shift;
    sf.close = newCloseState();
    const wiz = $('#shift-wizard');
    wiz.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    const nav = document.getElementById('driver-nav');
    sf._navWasShown = !!(nav && nav.classList.contains('show'));
    if (sf._navWasShown) nav.classList.remove('show');
    document.getElementById('driver-save-bar')?.classList.add('hidden');
    renderClose();
  }

  // EL KILÓMETRO DE CIERRE NO ES UN CAMPO MÁS. Un turno que se cierra sin él no
  // lo cierra el conductor: lo cierra el cron (auto_close_stale_shifts) o un
  // admin, y así queda clasificado 'auto' en el Balance — que NO SE PAGA. En la
  // quincena pasada se perdieron 25,6 h de dos personas exactamente así, sin que
  // ninguna se enterara. Por eso la frase aparece en pantalla desde el primer
  // segundo y no como regaño al final.
  const KM_CIERRE_HINT = 'Ingresa el odómetro actual del vehículo. Sin el kilómetro de cierre este turno queda pendiente de revisión y puede no entrar en el pago de la quincena.';

  function closeKmNum() { const d = String(sf.close.km).replace(/\D/g, ''); return d ? parseInt(d, 10) : 0; }
  function closeOpenKm() { return Number(sf.activeShift && sf.activeShift.opening_km) || 0; }
  function closeKmValid() { const n = closeKmNum(); return n > 0 && n >= closeOpenKm(); }
  // EL COMPROBANTE YA NO ES OBLIGATORIO SIEMPRE (Julián, 3-sep-2026). Hasta hoy
  // había que adjuntarlo sí o sí, porque tanquear era obligatorio antes de
  // entregar el carro — pero se hacía en el cambio de turno, CON LOS TRIPULANTES
  // A BORDO, y se quejaron. Ahora el conductor tanquea un par de horas antes,
  // sin pasajeros, y si no alcanzó dice por qué.
  //
  //   fueled === true  → comprobante obligatorio, igual que siempre.
  //   fueled === false → sin comprobante, pero con motivo.
  //   fueled === null  → todavía no contestó: el cierre NO se habilita.
  function receiptsValid() { return sf.close.receipts.length >= 1 && sf.close.receipts.every(r => (r.amount || 0) > 0); }
  // El motivo del catálogo basta, salvo que pida texto (el "Otro"): ahí hay que
  // escribir. Mismo criterio que novedadValid.
  function fuelValid() {
    if (sf.close.fueled === true) return receiptsValid();
    if (sf.close.fueled !== false) return false;
    const r = (sf.noFuelReasons || []).find(x => x.id === sf.close.noFuelReasonId);
    if (!r) return sf.close.noFuelText.trim().length > 0;   // sin catálogo: texto libre
    return !r.requires_text || sf.close.noFuelText.trim().length > 0;
  }
  // ¿Toca mostrar la cajita de texto? Con "Otro" (requires_text) siempre, y
  // también si la base todavía no tiene el catálogo: ahí el texto libre es lo
  // único que queda para que el motivo no se pierda.
  function noFuelNeedsText() {
    if (sf.close.fueled !== false) return false;
    if (!(sf.noFuelReasons || []).length) return true;
    const r = sf.noFuelReasons.find(x => x.id === sf.close.noFuelReasonId);
    return !!(r && r.requires_text);
  }
  function novedadValid() { return !sf.close.novedad || sf.close.novedadText.trim().length > 0; }
  function closeAllValid() { return closeKmValid() && sf.close.attest && novedadValid() && fuelValid(); }
  function fuelTotal() { return sf.close.receipts.reduce((s, r) => s + (r.amount || 0), 0); }

  // Qué le falta al cierre, en el orden en que aparece en pantalla.
  function faltaEnCierre() {
    const f = [];
    if (!closeKmValid()) f.push(closeKmNum() > 0 ? 'un km final válido' : 'el kilómetro de cierre');
    if (!novedadValid()) f.push('describir la novedad');
    if (!fuelValid()) f.push(sf.close.fueled === null ? 'responder si tanqueó' : (sf.close.fueled ? 'el comprobante del tanqueo' : 'el motivo del tanqueo'));
    if (!sf.close.attest) f.push('confirmar la casilla');
    return f;
  }

  function updateCloseConfirm() {
    const btn = $('#cl-confirm'); if (btn) btn.disabled = !closeAllValid() || sf.close.saving;
    const tot = $('#cl-fuel-total'); if (tot) tot.textContent = '$' + fuelTotal().toLocaleString('es-CO');
    // Un botón apagado sin decir por qué es lo que hace que el conductor se salga
    // del cierre creyendo que la app se trabó — y el turno que no cierra él es el
    // que no se paga. Se le dice exactamente qué falta.
    const st = $('#cl-state');
    if (st && !sf.close.saving) {
      const falta = faltaEnCierre();
      st.textContent = falta.length ? 'Falta ' + falta.join(' · ') : '';
    }
  }

  function onCloseKm(inp) {
    const d = inp.value.replace(/\D/g, '');
    const n = d ? parseInt(d, 10) : 0;
    inp.value = d ? n.toLocaleString('es-CO') : '';
    sf.close.km = d;
    const openKm = closeOpenKm();
    const delta = n - openKm;
    const dEl = $('#cl-km-delta'), hint = $('#cl-km-hint');
    if (!d) {
      if (dEl) { dEl.textContent = 'Falta'; dEl.className = 'text-[12px] font-bold text-amber-600'; }
      if (hint) { hint.textContent = KM_CIERRE_HINT; hint.className = 'text-[12px] text-amber-700 mt-2'; }
    } else if (delta < 0) {
      if (dEl) { dEl.textContent = 'Revisar'; dEl.className = 'text-[12px] font-bold text-rose-500'; }
      if (hint) { hint.textContent = `El km final no puede ser menor a ${openKm.toLocaleString('es-CO')}.`; hint.className = 'text-[12px] text-rose-500 mt-2'; }
    } else {
      if (dEl) { dEl.textContent = '+' + delta.toLocaleString('es-CO') + ' km'; dEl.className = 'text-[12px] font-bold text-emerald-600'; }
      if (hint) {
        const warn = delta > 1500 ? ' · <span class="text-amber-600 font-semibold">¿km muy alto? verifica</span>' : ' · <span class="text-brand-600 font-semibold">suma a tus recompensas 🎁</span>';
        hint.innerHTML = `+<strong>${delta.toLocaleString('es-CO')} km</strong> recorridos${warn}`;
        hint.className = 'text-[12px] text-slate-500 mt-2';
      }
    }
    updateCloseConfirm();
  }

  function setCloseNovedad(on) { sf.close.novedad = on; if (!on) { sf.close.novedadText = ''; } renderClose(); }

  // Sí/no del tanqueo. Al pasar a "no" hay que SOLTAR los comprobantes que ya
  // hubiera adjuntado: si solo se ocultaran, submitClose los subiría igual
  // (mira receipts.length, no la casilla) y quedaría un turno que dice "no
  // tanqueé" con recibos colgando. Se revocan los objectURL para no dejar
  // blobs vivos en memoria, igual que hace rmReceipt.
  function setCloseFueled(v) {
    if (sf.close.fueled === v) return;
    sf.close.fueled = v;
    if (v === false) {
      sf.close.receipts.forEach(r => r && r.url && URL.revokeObjectURL(r.url));
      sf.close.receipts = [];
    } else {
      sf.close.noFuelReasonId = null;
      sf.close.noFuelText = '';
    }
    renderClose();
  }
  function setNoFuelReason(id) {
    sf.close.noFuelReasonId = id;
    const r = (sf.noFuelReasons || []).find(x => x.id === id);
    if (r && !r.requires_text) sf.close.noFuelText = '';   // el texto solo vive con "Otro"
    renderClose();
  }

  async function onAddCloseMedia(input, kind) {
    const f = input.files && input.files[0]; input.value = '';
    if (!f) return;
    try {
      if (kind === 'photo') {
        const blob = await compressPhoto(f, FOTO_LEGIBLE);   // evidencia de una novedad
        sf.close.media.push({ kind: 'photo', blob, url: URL.createObjectURL(blob), size: blob.size });
      } else {
        if (f.size > 25 * 1024 * 1024) { sfToast('El video es muy pesado. Graba uno más corto.'); return; }
        sf.close.media.push({ kind: 'video', blob: f, url: URL.createObjectURL(f), size: f.size });
      }
      renderClose();
    } catch (e) { console.error(e); sfToast('No se pudo agregar la evidencia.'); }
  }
  function rmCloseMedia(i) { const m = sf.close.media[i]; if (m && m.url) URL.revokeObjectURL(m.url); sf.close.media.splice(i, 1); renderClose(); }

  async function onAddReceipt(input) {
    const f = input.files && input.files[0]; input.value = '';
    if (!f) return;
    try {
      const blob = await compressPhoto(f, FOTO_LEGIBLE);     // que el valor se pueda leer
      sf.close.receipts.push({ blob, url: URL.createObjectURL(blob), amount: 0 });
      renderClose();
    } catch (e) { console.error(e); sfToast('No se pudo agregar el comprobante.'); }
  }
  function onReceiptAmount(i, inp) {
    const d = inp.value.replace(/\D/g, '');
    const n = d ? parseInt(d, 10) : 0;
    inp.value = n ? n.toLocaleString('es-CO') : '';
    if (sf.close.receipts[i]) sf.close.receipts[i].amount = n;
    updateCloseConfirm();
  }
  function rmReceipt(i) { const r = sf.close.receipts[i]; if (r && r.url) URL.revokeObjectURL(r.url); sf.close.receipts.splice(i, 1); renderClose(); }

  function renderClose() {
    if (sf.close.done) { renderCloseDone(); return; }
    const wiz = $('#shift-wizard');
    const sh = sf.activeShift || {};
    const v = sh.vehicles || {};
    const openKm = closeOpenKm();

    const mediaThumbs = sf.close.media.map((m, i) => `
      <div class="relative aspect-square rounded-xl overflow-hidden border border-slate-200">
        ${m.kind === 'photo' ? `<img src="${m.url}" class="w-full h-full object-cover">`
          : `<video src="${m.url}" class="w-full h-full object-cover" muted></video><span class="absolute inset-0 flex items-center justify-center text-white text-xl pointer-events-none">▶</span>`}
        <button data-rm-media="${i}" class="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/60 text-white text-[11px] leading-none flex items-center justify-center">✕</button>
      </div>`).join('');

    const receiptRows = sf.close.receipts.map((r, i) => `
      <div class="flex gap-3 items-center rounded-xl bg-white border border-slate-200 p-2.5">
        <img src="${r.url}" class="w-14 h-14 rounded-lg object-cover border border-slate-200 shrink-0">
        <div class="flex-1 min-w-0">
          <p class="text-[11px] font-bold uppercase tracking-wide text-slate-400">Valor pagado</p>
          <div class="flex items-center gap-1 mt-0.5"><span class="text-slate-400 font-bold text-sm">$</span>
            <input type="tel" inputmode="numeric" placeholder="0" data-receipt-amt="${i}" value="${r.amount ? r.amount.toLocaleString('es-CO') : ''}"
              class="w-full text-base font-extrabold text-ink bg-transparent focus:outline-none placeholder:text-slate-300 tabular-nums"></div>
        </div>
        <button data-rm-receipt="${i}" class="w-8 h-8 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center shrink-0 active:scale-95">🗑</button>
      </div>`).join('');

    wiz.innerHTML = `<div class="max-w-lg mx-auto min-h-screen flex flex-col bg-slate-50">
      <div class="px-5 pt-4 pb-2" style="padding-top:calc(16px + env(safe-area-inset-top));">
        <div class="flex items-center justify-between mb-3">
          <button id="cl-back" class="w-9 h-9 rounded-full bg-white border border-slate-200 flex items-center justify-center text-slate-600 active:scale-95">✕</button>
          <span class="text-[11px] font-bold uppercase tracking-wider text-emerald-600">Cierre de turno</span>
          <span class="w-9"></span>
        </div>
        <h1 class="text-2xl font-extrabold text-ink leading-tight">Cerrar turno</h1>
        <p class="text-sm text-slate-500 mt-1">${esc(v.internal_code || v.license_plate || 'Vehículo')} · ${fmtElapsed(sh.start_at)} trabajado</p>
      </div>
      <div class="flex-1 px-5 py-3 pb-40 space-y-5">

        <section>
          <div class="flex items-center justify-between mb-2">
            <h3 class="text-[13px] font-bold uppercase tracking-wider text-slate-500">Kilometraje final <span class="text-rose-500">*</span></h3>
            <span id="cl-km-delta" class="text-[12px] font-bold ${sf.close.km ? 'text-slate-400' : 'text-amber-600'}">${sf.close.km ? '—' : 'Falta'}</span>
          </div>
          <div class="rounded-2xl bg-white border border-slate-200 p-4">
            <div class="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-400"><span>Inicio del turno</span><span>Ahora</span></div>
            <div class="flex items-center gap-3 mt-1.5">
              <span class="text-base text-slate-400 tabular-nums">${openKm.toLocaleString('es-CO')}</span>
              <div class="flex-1 border-t-2 border-dashed border-slate-200"></div>
              <div class="flex items-baseline gap-1">
                <input id="cl-km" type="tel" inputmode="numeric" placeholder="${(openKm + 280).toLocaleString('es-CO')}" value="${sf.close.km ? Number(sf.close.km).toLocaleString('es-CO') : ''}"
                  class="w-28 text-right text-2xl font-extrabold text-ink bg-transparent focus:outline-none placeholder:text-slate-300 tabular-nums border-b-2 border-brand-200 focus:border-brand-500">
                <span class="text-sm font-bold text-slate-400">km</span>
              </div>
            </div>
            <p id="cl-km-hint" class="text-[12px] ${sf.close.km ? 'text-slate-400' : 'text-amber-700'} mt-2">${KM_CIERRE_HINT}</p>
          </div>
          <button id="cl-no-km" class="mt-2 w-full text-[12.5px] font-semibold text-slate-400 underline underline-offset-2 py-1.5">No puedo ver el odómetro</button>
        </section>

        <section>
          <h3 class="text-[13px] font-bold uppercase tracking-wider text-slate-500 mb-2">¿Tuviste alguna novedad?</h3>
          <div class="grid grid-cols-2 gap-2">
            <button id="cl-nov-no" class="rounded-xl border-2 py-3 text-sm font-bold flex items-center justify-center gap-2 ${!sf.close.novedad ? 'border-emerald-400 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-white text-slate-500'}">✓ Sin novedades</button>
            <button id="cl-nov-si" class="rounded-xl border-2 py-3 text-sm font-bold flex items-center justify-center gap-2 ${sf.close.novedad ? 'border-brand-400 bg-brand-50 text-brand-700' : 'border-slate-200 bg-white text-slate-500'}">⚠ Reportar</button>
          </div>
          ${sf.close.novedad ? `<div class="pt-3 space-y-3">
            <textarea id="cl-nov-text" rows="3" placeholder="Describe la novedad: qué pasó, cuándo y dónde…" class="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm text-ink placeholder:text-slate-400 focus:outline-none focus:border-brand-400 resize-none">${esc(sf.close.novedadText)}</textarea>
            <div>
              <p class="text-[12px] font-semibold text-slate-500 mb-2">Evidencia (foto o video corto)</p>
              <div class="grid grid-cols-4 gap-2">
                ${mediaThumbs}
                <button id="cl-add-photo" class="aspect-square rounded-xl border-2 border-dashed border-slate-300 bg-white flex flex-col items-center justify-center gap-1 text-slate-400 active:scale-95"><span class="text-lg">📷</span><span class="text-[9px] font-bold">Foto</span></button>
                <button id="cl-add-video" class="aspect-square rounded-xl border-2 border-dashed border-slate-300 bg-white flex flex-col items-center justify-center gap-1 text-slate-400 active:scale-95"><span class="text-lg">🎥</span><span class="text-[9px] font-bold">Video</span></button>
              </div>
              <input id="cl-file-photo" type="file" accept="image/*" capture="environment" class="hidden">
              <input id="cl-file-video" type="file" accept="video/*" capture="environment" class="hidden">
            </div>
          </div>` : ''}
        </section>

        <section>
          <div class="flex items-center justify-between mb-2">
            <h3 class="text-[13px] font-bold uppercase tracking-wider text-slate-500">¿Ya pudo tanquear? <span class="text-rose-500">*</span></h3>
            ${sf.close.fueled === true ? `<span id="cl-fuel-total" class="text-[12px] font-bold text-slate-400">$${fuelTotal().toLocaleString('es-CO')}</span>` : ''}
          </div>
          <div class="grid grid-cols-2 gap-2">
            <button id="cl-fuel-si" class="rounded-xl border-2 py-3 text-sm font-bold flex items-center justify-center gap-2 ${sf.close.fueled === true ? 'border-emerald-400 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-white text-slate-500'}">✓ Sí tanqueé</button>
            <button id="cl-fuel-no" class="rounded-xl border-2 py-3 text-sm font-bold flex items-center justify-center gap-2 ${sf.close.fueled === false ? 'border-amber-400 bg-amber-50 text-amber-700' : 'border-slate-200 bg-white text-slate-500'}">✕ No pude</button>
          </div>

          ${sf.close.fueled === null ? `<p class="text-[12px] text-slate-500 mt-2.5">Puedes tanquear antes de venir al cambio de turno, sin pasajeros. Si no alcanzaste, dinos por qué.</p>` : ''}

          ${sf.close.fueled === true ? `<div class="pt-3">
            <p class="text-[12px] ${sf.close.receipts.length ? 'text-slate-500' : 'text-rose-600 font-semibold'} mb-3">${sf.close.receipts.length ? 'Adjunta los recibos de gasolina pagados en el turno (foto + valor).' : 'Adjunta al menos un recibo de gasolina (foto + valor) para cerrar el turno.'}</p>
            <div class="space-y-2.5">${receiptRows}</div>
            <button id="cl-add-receipt" class="mt-2.5 w-full rounded-xl border-2 border-dashed border-brand-300 bg-brand-50 text-brand-700 font-bold py-3 text-sm flex items-center justify-center gap-2 active:scale-[.98]">＋ Agregar comprobante</button>
            <input id="cl-file-receipt" type="file" accept="image/*" class="hidden">
          </div>` : ''}

          ${sf.close.fueled === false ? `<div class="pt-3 space-y-2">
            <p class="text-[12px] font-semibold text-slate-500">¿Por qué no se pudo tanquear?</p>
            ${(sf.noFuelReasons || []).length ? (sf.noFuelReasons || []).map(r => `
              <button data-nofuel="${esc(r.id)}" class="w-full text-left rounded-xl border-2 px-3.5 py-2.5 text-[13.5px] font-semibold ${sf.close.noFuelReasonId === r.id ? 'border-brand-400 bg-brand-50 text-brand-700' : 'border-slate-200 bg-white text-slate-600'}">${esc(r.label)}</button>`).join('')
              : `<p class="text-[12px] text-slate-400">Escribe el motivo.</p>`}
            ${noFuelNeedsText() ? `<textarea id="cl-nofuel-text" rows="2" placeholder="Cuéntanos qué pasó…" class="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm text-ink placeholder:text-slate-400 focus:outline-none focus:border-brand-400 resize-none">${esc(sf.close.noFuelText)}</textarea>` : ''}
          </div>` : ''}
        </section>

        <label class="flex gap-3 items-start rounded-xl bg-white border border-slate-200 px-3.5 py-3 cursor-pointer">
          <input id="cl-attest" type="checkbox" class="mt-0.5 w-5 h-5 accent-brand-600 shrink-0" ${sf.close.attest ? 'checked' : ''}>
          <span class="text-[12.5px] text-slate-600 leading-snug">Confirmo que la información del cierre (kilometraje, novedades y tanqueo) es correcta.</span>
        </label>
      </div>
      <div class="fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 px-5 py-3 z-10" style="padding-bottom:calc(12px + env(safe-area-inset-bottom));">
        <div class="max-w-lg mx-auto">
          <p id="cl-state" class="text-xs text-slate-500 text-center mb-1.5"></p>
          <button id="cl-confirm" class="w-full bg-brand text-white text-base font-extrabold py-3.5 rounded-xl shadow-brand active:scale-[0.99] transition disabled:opacity-40 disabled:pointer-events-none" disabled>Confirmar cierre de turno</button>
        </div>
      </div>
    </div>`;

    $('#cl-back').addEventListener('click', () => { stopElapsedTimer(); closeWizard(); renderCard(); });
    $('#cl-km').addEventListener('input', (e) => onCloseKm(e.target));
    $('#cl-no-km')?.addEventListener('click', onNoCloseKm);
    $('#cl-nov-no').addEventListener('click', () => setCloseNovedad(false));
    $('#cl-nov-si').addEventListener('click', () => setCloseNovedad(true));
    $('#cl-attest').addEventListener('change', (e) => { sf.close.attest = e.target.checked; updateCloseConfirm(); });
    $('#cl-confirm').addEventListener('click', submitClose);
    const ntext = $('#cl-nov-text'); if (ntext) ntext.addEventListener('input', (e) => { sf.close.novedadText = e.target.value; updateCloseConfirm(); });
    // Foto de la novedad y comprobante: en Android, cámara de la app (ver tomarFoto).
    const ap = $('#cl-add-photo'); if (ap) ap.addEventListener('click', () => tomarFoto($('#cl-file-photo'), FOTO_LEGIBLE,
      'Evidencia de la novedad', 'Que se vea bien lo que pasó', (blob) => {
        sf.close.media.push({ kind: 'photo', blob, url: URL.createObjectURL(blob), size: blob.size });
        renderClose();
      }));
    const av = $('#cl-add-video'); if (av) av.addEventListener('click', () => $('#cl-file-video').click());
    const fp = $('#cl-file-photo'); if (fp) fp.addEventListener('change', (e) => onAddCloseMedia(e.target, 'photo'));
    const fv = $('#cl-file-video'); if (fv) fv.addEventListener('change', (e) => onAddCloseMedia(e.target, 'video'));
    $('#cl-fuel-si').addEventListener('click', () => setCloseFueled(true));
    $('#cl-fuel-no').addEventListener('click', () => setCloseFueled(false));
    wiz.querySelectorAll('[data-nofuel]').forEach(b => b.addEventListener('click', () => setNoFuelReason(b.dataset.nofuel)));
    // Igual que el texto de la novedad: se engancha aquí y NO re-renderiza, o se
    // pierde el foco del teclado en cada letra.
    const nft = $('#cl-nofuel-text'); if (nft) nft.addEventListener('input', (e) => { sf.close.noFuelText = e.target.value; updateCloseConfirm(); });
    // Los comprobantes solo existen en el DOM cuando dijo que sí tanqueó.
    // «Galería»: el recibo pudo quedar fotografiado en la estación.
    const ar = $('#cl-add-receipt'); if (ar) ar.addEventListener('click', () => tomarFoto($('#cl-file-receipt'), FOTO_LEGIBLE,
      'Recibo de gasolina', 'Que se lea el valor pagado', (blob) => {
        sf.close.receipts.push({ blob, url: URL.createObjectURL(blob), amount: 0 });
        renderClose();
      }, true));
    const fr = $('#cl-file-receipt'); if (fr) fr.addEventListener('change', (e) => onAddReceipt(e.target));
    wiz.querySelectorAll('[data-rm-media]').forEach(b => b.addEventListener('click', () => rmCloseMedia(Number(b.dataset.rmMedia))));
    wiz.querySelectorAll('[data-rm-receipt]').forEach(b => b.addEventListener('click', () => rmReceipt(Number(b.dataset.rmReceipt))));
    wiz.querySelectorAll('[data-receipt-amt]').forEach(inp => inp.addEventListener('input', (e) => onReceiptAmount(Number(inp.dataset.receiptAmt), e.target)));
    // El cierre se repinta cada vez que toca un sí/no (novedad, tanqueo). El km
    // sobrevive en el value, pero el delta y el aviso se repintaban en blanco:
    // se recalculan desde el mismo campo para que la advertencia no desaparezca.
    const kmEl = $('#cl-km');
    if (kmEl && sf.close.km) onCloseKm(kmEl);
    updateCloseConfirm();
  }

  // "No puedo ver el odómetro". No existe cerrar sin kilómetro: el servidor lo
  // exige (CLOSING_KM_REQUIRED), y el turno que termina cerrando el cron o un
  // admin queda como 'auto' en el Balance — y eso NO SE PAGA. Entonces esta
  // salida no cierra nada a medias: dice la verdad completa, deja constancia de
  // que el conductor avisó (que es lo único que puede rescatar esas horas
  // después) y le deja el turno abierto para cerrarlo bien.
  async function onNoCloseKm() {
    const insiste = await hojaConfirmar({
      eyebrow: 'Kilómetro de cierre',
      titulo: 'Sin ese número no puedo cerrar tu turno',
      cuerpoHtml: `<p><b>Sin el kilómetro de cierre este turno queda pendiente de revisión y puede no entrar en el pago de la quincena.</b></p>
        <p>Si sales ahora, tu turno sigue abierto y lo termina cerrando el sistema o un administrador — y así cerrado no cuenta como jornada pagable.</p>
        <p>Si el tablero está apagado, gira la llave sin encender el carro: el odómetro se ve igual.</p>`,
      textoNo: 'Voy a leerlo',
      textoSi: 'No lo tengo · avisar y salir',
      icono: '🛞',
    });
    if (!insiste) { setTimeout(() => $('#cl-km')?.focus(), 60); return; }
    const sh = sf.activeShift || {};
    // Primero se sale y se avisa en pantalla; el registro para el admin va detrás
    // y sin esperarlo, que una señal mala no deje al conductor mirando un botón.
    sfToast('Tu turno sigue abierto. Ciérralo apenas tengas el kilómetro y avísale a tu jefe.');
    stopElapsedTimer();
    closeWizard();
    renderCard();
    if (!sh.id) return;
    // Que el admin lo sepa HOY, no el día del pago cuadrando la nómina.
    conReintento(() => Api.addIncident({
      organizationId: sf.profile.organization_id,
      reporterId: sf.profile.id,
      shiftId: sh.id,
      vehicleId: sh.vehicle_id || null,
      category: 'other',
      severity: 'medium',
      description: 'Cierre sin kilometraje: el conductor no pudo leer el odómetro y salió del cierre. ' +
        'El turno sigue abierto y, si lo cierra el cron o un admin, queda pendiente de revisión para el pago.',
    })).catch((e) => console.error('aviso sin km de cierre', e));
  }

  async function submitClose() {
    if (!closeAllValid() || sf.close.saving) return;
    sf.close.saving = true;
    const btn = $('#cl-confirm'); if (btn) btn.disabled = true;
    const setState = (t) => { const e = $('#cl-state'); if (e) e.textContent = t; };
    const sh = sf.activeShift;
    const org = sf.profile.organization_id;
    const today = new Date().toISOString().slice(0, 10);
    const closingKm = closeKmNum();
    // EL CIERRE COMPLETO VA CON REINTENTOS (conReintento, el mismo de la apertura).
    // El cierre se hace en el parqueadero a las 2 de la mañana o en el cambio de
    // turno, con la misma señal intermitente que ya nos costó inicios de turno:
    // un bache de un segundo tumbaba el cierre completo, y el turno que no cierra
    // el conductor lo cierra el cron como 'auto' — que no se paga. Reintentar es
    // seguro en las tres llamadas: uploadShiftFile va con upsert, addFuelReceipts
    // deduplica por storage_path y close_shift es idempotente (si ya está cerrado
    // devuelve noop en vez de reventar).
    try {
      const mediaPaths = [];
      if (sf.close.novedad) {
        for (let i = 0; i < sf.close.media.length; i++) {
          const m = sf.close.media[i];
          setState(`Subiendo evidencia (${i + 1}/${sf.close.media.length})…`);
          const ext = m.kind === 'video' ? 'mp4' : 'jpg';
          const path = `${org}/${sh.vehicle_id}/${today}/close-${sh.id}/media-${i + 1}.${ext}`;
          await conReintento(() => Api.uploadShiftFile(path, m.blob, m.kind === 'video' ? (m.blob.type || 'video/mp4') : 'image/jpeg'));
          mediaPaths.push(path);
        }
      }
      // El `fueled === true` no sobra: sin él, un recibo adjuntado antes de
      // cambiar a "no pude" se subiría igual. setCloseFueled ya vacía la lista,
      // pero esto es el cinturón — aquí es donde se escribe en la BD.
      if (sf.close.fueled === true && sf.close.receipts.length) {
        const rows = [];
        for (let i = 0; i < sf.close.receipts.length; i++) {
          const r = sf.close.receipts[i];
          setState(`Subiendo comprobante (${i + 1}/${sf.close.receipts.length})…`);
          const path = `${org}/${sh.vehicle_id}/${today}/close-${sh.id}/receipt-${i + 1}.jpg`;
          await conReintento(() => Api.uploadShiftFile(path, r.blob, 'image/jpeg'));
          rows.push({ organization_id: org, shift_id: sh.id, vehicle_id: sh.vehicle_id, driver_id: sf.driverId, amount_cop: r.amount, storage_path: path });
        }
        await conReintento(() => Api.addFuelReceipts(rows));
      }
      setState('Cerrando turno…');
      const res = await conReintento(() => Api.closeShift(sh.id, {
        closingKm, hasNovedad: sf.close.novedad, novedadText: sf.close.novedadText, severity: sf.close.severity, mediaPaths,
        fueled: sf.close.fueled,
        noFuelReasonId: sf.close.fueled === false ? sf.close.noFuelReasonId : null,
        noFuelReason: sf.close.fueled === false ? sf.close.noFuelText.trim() : null,
      }));
      // ¿El vehículo quedó en cambio de aceite al cerrar? (para avisarle al conductor)
      let vehBlocked = false;
      try { vehBlocked = (await Api.getVehicleStatus(sh.vehicle_id)) === 'blocked'; } catch (e) { /* */ }
      sf.close.summary = {
        kmDriven: (res && res.km_driven != null) ? res.km_driven : Math.max(0, closingKm - (Number(sh.opening_km) || 0)),
        duration: fmtElapsed(sh.start_at),
        novedad: sf.close.novedad,
        receipts: sf.close.receipts.length,
        fuel: fuelTotal(),
        fueled: sf.close.fueled,
        // Lo que se le muestra al conductor. El texto que queda GUARDADO lo
        // arma el servidor desde el catálogo (0077); esto es solo el reflejo.
        noFuelLabel: sf.close.fueled === false
          ? (((sf.noFuelReasons || []).find(r => r.id === sf.close.noFuelReasonId) || {}).label || sf.close.noFuelText.trim())
          : '',
        vehBlocked,
      };
      sf.close.done = true;
      sf.activeShift = null;
      renderClose();
    } catch (e) {
      console.error(e);
      sf.close.saving = false;
      if (btn) btn.disabled = false;
      setState('');
      const msg = (e && e.message) || 'error';
      if (/CLOSING_KM_LT_OPENING/.test(msg)) sfToast('El km final no puede ser menor al de apertura.');
      // El servidor también exige el km (CLOSING_KM_REQUIRED). No debería llegar
      // acá —la pantalla no deja confirmar sin él— pero si llega, se dice lo que
      // está en juego y no un "error desconocido".
      else if (/CLOSING_KM_REQUIRED/.test(msg)) sfToast('Falta el kilómetro de cierre: sin él el turno queda pendiente de revisión y puede no entrar en el pago.');
      else if (/Failed to fetch|NetworkError/.test(msg)) sfToast('Sin conexión. Verifica tu señal y toca de nuevo: el avance se conserva.');
      else sfToast('No se pudo cerrar el turno: ' + msg);
    }
  }

  function renderCloseDone() {
    const wiz = $('#shift-wizard');
    const s = sf.close.summary || {};
    wiz.innerHTML = `<div class="max-w-lg mx-auto min-h-screen flex flex-col items-center justify-center text-center px-8 bg-slate-50">
      <div class="w-20 h-20 rounded-full bg-emerald-100 text-emerald-600 text-4xl flex items-center justify-center mb-5">✓</div>
      <h1 class="text-2xl font-extrabold text-ink">Turno cerrado</h1>
      <p class="text-[15px] text-slate-500 mt-2 leading-relaxed max-w-xs">${esc(s.duration || '')} en ruta. Tu reporte de cierre se envió al administrador.</p>
      ${s.vehBlocked ? `<div class="mt-5 w-full max-w-xs rounded-xl bg-amber-50 border border-amber-300 px-4 py-3 text-[13px] text-amber-800 text-left flex gap-2"><span>🛢️</span><span>El vehículo entró a <b>cambio de aceite</b>. No estará disponible para iniciar turno hasta que el administrador lo registre.</span></div>` : ''}
      <div class="mt-6 w-full max-w-xs rounded-2xl bg-white border border-slate-200 shadow-card divide-y divide-slate-100 text-left">
        <div class="flex justify-between px-4 py-3 text-sm"><span class="text-slate-500">Km recorridos</span><span class="font-bold text-emerald-600">+${(s.kmDriven || 0).toLocaleString('es-CO')} km</span></div>
        <div class="flex justify-between px-4 py-3 text-sm"><span class="text-slate-500">Duración</span><span class="font-bold text-ink">${esc(s.duration || '—')}</span></div>
        <div class="flex justify-between px-4 py-3 text-sm"><span class="text-slate-500">Novedades</span><span class="font-bold text-ink">${s.novedad ? '1 reportada' : 'Ninguna'}</span></div>
        ${s.fueled === false
          ? `<div class="flex justify-between gap-3 px-4 py-3 text-sm"><span class="text-slate-500 shrink-0">Tanqueo</span><span class="font-bold text-amber-700 text-right">No se pudo${s.noFuelLabel ? `<span class="block font-medium text-[12px] text-slate-500 leading-snug mt-0.5">${esc(s.noFuelLabel)}</span>` : ''}</span></div>`
          : `<div class="flex justify-between px-4 py-3 text-sm"><span class="text-slate-500">Comprobantes</span><span class="font-bold text-ink">${s.receipts || 0}${s.fuel ? ' · $' + s.fuel.toLocaleString('es-CO') : ''}</span></div>`}
      </div>
      <button id="cl-done-btn" class="mt-8 px-6 py-3 rounded-xl bg-brand text-white shadow-brand font-bold active:scale-[0.98] transition">Volver al inicio</button>
    </div>`;
    $('#cl-done-btn').addEventListener('click', () => {
      sf.close.media.forEach(m => m && m.url && URL.revokeObjectURL(m.url));
      sf.close.receipts.forEach(r => r && r.url && URL.revokeObjectURL(r.url));
      sf.close = newCloseState();
      closeWizard();
      renderCard();
    });
  }

  // ====================================================================
  // Inicio diferido (inspección después) — ventana horaria + plazo
  // ====================================================================
  function fmtGrace(min) {
    const m = Number(min) || 90;
    return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ' ' + (m % 60) + 'm' : ''}` : `${m} min`;
  }
  // Plazo de la inspección diferida según Ajustes (0105): 'shift_close' = al
  // cerrar el turno. Sin la migración no viene y es en minutos, como siempre.
  function plazoAlCerrar() { return !!(sf.settings && sf.settings.fast_start_deadline === 'shift_close'); }
  // La franja: «desde» entra, «hasta» no. Si «hasta» es menor, cruza la
  // medianoche (14 a 2 = de 2 p.m. a 1:59 a.m.); iguales = vacía. La misma cuenta
  // que fast_start_window_open (0105), que es la que manda.
  function enFranja(h, from, to) {
    if (from < to) return h >= from && h < to;
    if (from > to) return h >= from || h < to;
    return false;
  }
  function fastStartEligible() {
    const s = sf.settings; if (!s || s.fast_start_enabled === false) return false;
    const from = s.fast_start_from_hour != null ? Number(s.fast_start_from_hour) : 12;
    const to = s.fast_start_to_hour != null ? Number(s.fast_start_to_hour) : 16;
    // Hora de Colombia, la misma con que revalida el servidor (no la del teléfono,
    // que puede tener otra zona horaria).
    let h = new Date().getHours();
    try { h = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/Bogota' }).format(new Date())) % 24; }
    catch (_) { /* sin Intl: la del dispositivo */ }
    return enFranja(h, from, to);
  }

  async function onFastStart() {
    const v = selectedVehicle(); if (!v) return;
    const btn = $('#sf-fast'); if (btn) { btn.disabled = true; btn.textContent = 'Reservando…'; }
    try {
      const res = await Api.reserveVehicleForShift(v.id);
      sf.reuseShiftId = (res && res.shift_id) || sf.reuseShiftId;
      sf.myReservedVehicleId = v.id;
      renderFastKm();
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = '⚡ Iniciar ahora · inspección después'; }
      const msg = (e && e.message) || '';
      if (/RESERVED_BY_ANOTHER|IN_USE/.test(msg)) { sfToast('Otro conductor tomó ese vehículo. Elige otro.'); sf.vehicleId = null; try { sf.vehicles = await Api.listVehiclesForShift(); } catch (_) { /* */ } render(); }
      else sfToast('No se pudo iniciar: ' + msg);
    }
  }

  function renderFastKm() {
    const wiz = $('#shift-wizard'); const v = selectedVehicle() || {};
    const grace = fmtGrace(sf.settings && sf.settings.inspection_grace_minutes);
    // Plazo «al cerrar» (0105): un recordatorio tranquilo en vez de la cuenta del plazo.
    const alCerrar = plazoAlCerrar();
    // La nota de vencidos (0095). Su hueco queda aunque esté vacía (oculto, para
    // no sumar el espacio de space-y): si los documentos llegan tarde, entra ahí.
    const docsNota = docsNotaHtml(sf.vehicleId);
    wiz.innerHTML = `<div class="max-w-lg mx-auto min-h-screen flex flex-col bg-slate-50">
      <div class="px-5 pt-4 pb-2" style="padding-top:calc(16px + env(safe-area-inset-top));">
        <div class="flex items-center justify-between mb-3">
          <button id="fk-back" class="w-9 h-9 rounded-full bg-white border border-slate-200 flex items-center justify-center text-slate-600 active:scale-95">←</button>
          <span class="text-[11px] font-bold uppercase tracking-wider text-brand-600">Inicio rápido</span><span class="w-9"></span>
        </div>
        <h1 class="text-2xl font-extrabold text-ink leading-tight">Iniciar ahora</h1>
        <p class="text-sm text-slate-500 mt-1">${esc(v.internal_code || v.license_plate || 'Vehículo')} · la inspección la haces ${alCerrar ? 'al cerrar el turno' : `en ${esc(grace)}`}.</p>
      </div>
      <div class="flex-1 px-5 py-3 space-y-4">
        <div class="rounded-2xl bg-white border border-slate-200 p-4">
          <label class="block text-[13px] font-bold text-slate-500 mb-2">Kilometraje de salida</label>
          <div class="flex items-baseline gap-1"><input id="fk-km" type="tel" inputmode="numeric" placeholder="Ej: 128.450" value="${sf.km ? Number(sf.km).toLocaleString('es-CO') : ''}" class="w-full text-2xl font-extrabold text-ink bg-transparent focus:outline-none placeholder:text-slate-300 tabular-nums border-b-2 border-brand-200 focus:border-brand-500"><span class="text-sm font-bold text-slate-400">km</span></div>
        </div>
        ${alCerrar
          ? `<div id="fk-plazo" class="rounded-xl bg-brand-50 border border-brand-200 px-3.5 py-2.5 text-[12.5px] text-brand-800 flex gap-2"><span>🌙</span><span>La inspección la haces <b>al cerrar el turno</b>: cuando toques «Cerrar turno», la app te la pide primero. Si el turno se cierra sin ella, será un strike.</span></div>`
          : `<div id="fk-plazo" class="rounded-xl bg-amber-50 border border-amber-300 px-3.5 py-2.5 text-[12.5px] text-amber-800 flex gap-2"><span>⏳</span><span>Tendrás <b>${esc(grace)}</b> para hacer la inspección. Si no la haces a tiempo, será un strike.</span></div>`}
        <div id="fk-docs-slot"${docsNota ? '' : ' hidden'}>${docsNota}</div>
      </div>
      <div class="fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 px-5 py-3 z-10" style="padding-bottom:calc(12px + env(safe-area-inset-bottom));">
        <div class="max-w-lg mx-auto"><p id="fk-state" class="text-xs text-slate-500 text-center mb-1.5"></p>
        <button id="fk-confirm" class="w-full bg-brand text-white text-base font-extrabold py-3.5 rounded-xl shadow-brand active:scale-[0.99] transition disabled:opacity-40 disabled:pointer-events-none" ${sf.km && Number(sf.km) > 0 ? '' : 'disabled'}>Iniciar turno</button></div>
      </div>
    </div>`;
    const kmEl = $('#fk-km'); const cf = $('#fk-confirm');
    kmEl.addEventListener('input', () => { const d = kmEl.value.replace(/\D/g, ''); kmEl.value = d ? Number(d).toLocaleString('es-CO') : ''; sf.km = d; if (cf) cf.disabled = !(d && Number(d) > 0); });
    $('#fk-back').addEventListener('click', () => { sf.step = 0; render(); });
    setTimeout(() => kmEl.focus(), 60);   // el teclado listo: es el único campo de la pantalla
    cf.addEventListener('click', submitFastStart);
  }

  async function submitFastStart() {
    const km = Number(String(sf.km).replace(/\D/g, '')); if (!(km > 0) || sf.saving) return;
    sf.saving = true;
    const cf = $('#fk-confirm'); if (cf) cf.disabled = true;
    const setState = (t) => { const e = $('#fk-state'); if (e) e.textContent = t; };
    // El aviso de kilometraje va ANTES de mandar nada. Este camino es el que más
    // lo necesita: sin inspección no hay foto del tablero que desmienta el número.
    setState('Verificando el kilometraje…');
    const sigue = await confirmarKmApertura(sf.vehicleId, km);
    if (!sigue) { sf.saving = false; renderFastKm(); return; }   // vuelve al campo con lo tecleado
    const shiftId = sf.reuseShiftId;   // startShiftDeferred lo borra; la constancia lo necesita
    try {
      setState('Iniciando turno…');
      const res = await Api.startShiftDeferred(sf.reuseShiftId, km);
      sf.reuseShiftId = null; sf.saving = false;
      sf.fastDue = res && res.inspection_due_at;
      // Lo que diga el servidor manda (0105): si no trae el campo, es en minutos.
      sf.fastAlCerrar = !!(res && res.inspection_at_close);
      sf.done = 'deferred';
      render();
      // Con el turno ya en ruta: la constancia del aviso, para que el admin la vea
      // hoy. Nunca puede tumbar un turno que ya arrancó, por eso va después del
      // render y con su propio try.
      if (sf.kmAviso) {
        try {
          await Api.addIncident({
            organizationId: sf.profile.organization_id,
            reporterId: sf.profile.id,
            shiftId,
            vehicleId: sf.vehicleId,
            category: 'other',
            severity: 'low',
            description: sf.kmAviso,
          });
        } catch (err) { console.error('aviso de km', err); }
      }
    } catch (e) {
      sf.saving = false; if (cf) cf.disabled = false; setState('');
      const msg = (e && e.message) || '';
      if (/NOT_ALLOWED_NOW/.test(msg)) sfToast('El inicio rápido solo está disponible en la franja configurada.');
      else if (/DISABLED/.test(msg)) sfToast('El inicio rápido no está habilitado por el admin.');
      else if (/VEHICLE_IN_USE|NOT_OPERABLE/.test(msg)) sfToast('El vehículo ya no está disponible.');
      else sfToast('No se pudo iniciar: ' + msg);
    }
  }

  // Completar la inspección de un turno que arrancó diferido (turno ya activo).
  // opts.luegoCerrar: viene de «Cerrar turno» con plazo «al cerrar» (0105); al
  // guardarla sigue el cierre.
  async function openCompletion(shift, opts = {}) {
    stopElapsedTimer();
    sf.completing = true;
    sf.luegoCerrar = !!opts.luegoCerrar;
    sf.cierrePendiente = sf.luegoCerrar ? shift : null;
    sf.reuseShiftId = shift.id;
    sf.km = String(shift.opening_km || '');
    const vv = shift.vehicles || {};
    // current_km = el kilometraje con el que arrancó el turno: el paso del km lo usa de
    // referencia. Sin él comparaba contra 0 y decía «⚠ +40.000 km… ¿Estás seguro?».
    const kmRef = shift.opening_km != null ? Number(shift.opening_km) : (vv.current_km != null ? Number(vv.current_km) : null);
    sf.vehicles = [{ id: shift.vehicle_id, internal_code: vv.internal_code, license_plate: vv.license_plate, brand: vv.brand, model: vv.model, current_km: kmRef }];
    sf.vehicleId = shift.vehicle_id;
    sf.checklist = {}; sf.photos = {}; sf.extraPhotos = []; sf.severity = null; sf.note = ''; sf.isApt = true; sf.signed = false; sf.saving = false; sf.done = null;
    // Lo que pudo quedar de un inicio anterior en esta misma página: con secured
    // en true el borrador no se guardaría, y una «corta» saltaría las fotos.
    sf.secured = false; sf.fotosFallidas = []; sf.corta = null; _ultimoGuardado = '';
    // ¿Se murió la app a mitad de ESTA inspección? Se le devuelve el avance.
    try {
      if (await restaurarAvanceCompletar(shift)) {
        const n = Object.keys(sf.photos).length;
        sfToast(n
          ? `Recuperamos tu avance: ${n} foto${n === 1 ? '' : 's'} y el checklist. Sigue donde ibas.`
          : 'Recuperamos tu avance. Sigue donde ibas.');
      }
    } catch (e) { /* sin borrador recuperable: arranca limpio */ }
    // El km de apertura ya pasó por el aviso cuando arrancó el turno: se da por
    // avisado ese número. Si acá lo cambia, el aviso vuelve a preguntar.
    sf.kmAvisado = Number(sf.km) || null; sf.kmAviso = null;
    // Los documentos de ESTE carro (0095), solo para la constancia en las notas
    // de la inspección: aquí no hay chips ni nota (el turno ya va en ruta). No se
    // espera: llegan mientras hace el checklist; si no llegan, no hay constancia.
    cargarDocs([shift.vehicle_id]);
    const wiz = $('#shift-wizard'); wiz.classList.remove('hidden'); document.body.style.overflow = 'hidden';
    const nav = document.getElementById('driver-nav'); sf._navWasShown = !!(nav && nav.classList.contains('show')); if (sf._navWasShown) nav.classList.remove('show');
    document.getElementById('driver-save-bar')?.classList.add('hidden');
    sf.step = 1; // arranca en el checklist (el vehículo ya está)
    sf.nov = false; sf.lista = OPN();
    render();
  }

  // _compressPhoto y los perfiles se exponen para medirlos (scripts/_medir-compresion-fotos.mjs).
  window.ShiftFlow = { init, refresh: renderCard,
    // 0205: lo que usa la operación nueva (driver-op-inicio.js).
    openWizard, estado: () => ({ est: sf.est || 'cargando', shift: sf.activeShift }),
    cerrar: () => { if (sf.activeShift) onCerrarTurno(sf.activeShift); }, completar: () => { if (sf.activeShift) openCompletion(sf.activeShift); },
    _compressPhoto: compressPhoto, FOTO_RUTINA, FOTO_LEGIBLE };
})();
