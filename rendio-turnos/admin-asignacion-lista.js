/* =====================================================================
   Rendio · Rutas › Asignación, en lista (26-dic-2026)
   La maqueta que aprobó Harold el 23-dic (maqueta-asignacion-2026-12-22): UNA
   lista por hora, una tarjeta por vuelta, cada persona en su propia tarjetica
   que se arrastra, y los tres botones de siempre debajo de la gente.

   AQUÍ SOLO VA LO QUE SE VE. El motor es el de siempre (admin-rutas-v2.js,
   `RendioRutasV2._motor`): leer el día, simular, mover, guardar, publicar. Los
   dos caminos de guardado son los que ya había:
     · vuelta del tablero   → queda en la lista y sale con «Publicar» (Deshacer)
     · vuelta suelta (la armó el sistema, pegada, de medianoche) → se guarda ya

   Va detrás de app_settings.asignacion_lista (0205). Apagado (o sin la columna),
   este archivo no toca nada y se ve la pantalla de antes. Para probar en el
   computador: ?lista=1, y solo vale en localhost.
   ===================================================================== */
(function () {
  'use strict';
  const M = window.RendioRutasV2 && window.RendioRutasV2._motor;
  if (!M) return;   // sin el motor no hay nada que pintar: queda la pantalla de antes
  const { ui, el, esc, hhmm, plural } = M;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const root = () => $('#routes-v2');

  /* ---------- El interruptor ---------- */
  const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  let forzada = false;
  try { forzada = LOCAL && new URLSearchParams(location.search).get('lista') === '1'; } catch (_) { forzada = false; }
  function activa() {
    const on = forzada || !!(typeof state !== 'undefined' && state && state.settings && state.settings.asignacion_lista === true);
    if (!on && st.montada) desmontar();
    return on;
  }

  /* ---------- Estado de la vista (nada de esto se guarda) ---------- */
  const st = {
    montada: false, ancho: '', lat: 'det', sel: null, ts: new Map(), pan: null, mover: null, todas: false,
    otros: false, pick: null, contactos: undefined, guardando: false, mapa: '', nada: 0, dia: null, lupa: false,
  };
  let caja = null, li = null, ta = null, det = null, mas = null, pre = null;   // los trozos de la pantalla
  const sitios = [];   // de dónde salió cada pieza de la pantalla de antes, para devolverla

  /* ---------- Iconos (los de la maqueta) ---------- */
  const ico = (d) => `<svg class="al-i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = {
    sale: ico('<path d="M14.64 10.26l4.83-1.3a2 2 0 1 1 1.03 3.87L6.01 16.71l-4.45-5.02 2.9-.77 2.45 1.41 2.9-.77-3.75-6.25 2.9-.78 5.68 5.73z"/><path d="M3 21h18"/>'),
    llega: ico('<path d="M15.16 11.81l4.83 1.3a2 2 0 1 1-1.04 3.86L4.46 13.09 3.12 6.52l2.9.77 1.41 2.45 2.9.78-.12-7.28 2.9.78 2.05 7.79z"/><path d="M3 21h18"/>'),
    avion: ico('<path d="M16 10h4a2 2 0 0 1 0 4h-4l-4 7H9l2-7H7l-2 2H2l2-4-2-4h3l2 2h4L9 3h3z"/>'),
    wa: ico('<path d="M3 21l1.65-3.8a9 9 0 1 1 3.4 2.9L3 21"/><path d="M9 10a.5.5 0 0 0 1 0V9a.5.5 0 0 0-1 0v1a5 5 0 0 0 5 5h1a.5.5 0 0 0 0-1h-1a.5.5 0 0 0 0 1"/>'),
    pegar: ico('<path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="2"/><path d="M9 12h6M9 16h6"/>'),
    grip: '<svg class="al-i al-gr" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="5" r="1.7"/><circle cx="9" cy="12" r="1.7"/><circle cx="9" cy="19" r="1.7"/><circle cx="15" cy="5" r="1.7"/><circle cx="15" cy="12" r="1.7"/><circle cx="15" cy="19" r="1.7"/></svg>',
    ruta: ico('<circle cx="5" cy="19" r="2"/><circle cx="19" cy="5" r="2"/><path d="M11 19h5.5a3.5 3.5 0 0 0 0-7h-8a3.5 3.5 0 0 1 0-7H13"/>'),
    ir: ico('<path d="M13 4v4c-6.58 1.03-9.02 6.79-10 12-.04.2 5.38-5.96 10-6v4l8-7-8-7z"/>'),
    reloj: ico('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>'),
    ok: ico('<circle cx="12" cy="12" r="9"/><path d="M9 12l2 2 4-4"/>'),
    menos: ico('<path d="M5 12h14"/>'), mas: ico('<path d="M12 5v14M5 12h14"/>'),
    izq: ico('<path d="M15 6l-6 6 6 6"/>'), der: ico('<path d="M9 6l6 6-6 6"/>'),
    x: ico('<path d="M18 6L6 18M6 6l12 12"/>'), lupa: ico('<circle cx="10" cy="10" r="7"/><path d="M21 21l-6-6"/>'),
    puntos: '<svg class="al-i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
    quitar: ico('<path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>'),
  };

  /* ---------- Cositas ---------- */
  const primero = (n) => String(n || '').trim().split(/\s+/)[0] || 'Tripulante';
  const celu = () => st.ancho === 'celu';
  const dur = (m) => (m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : ''));
  const viva = () => rt.source === 'live' && !ui.cargando;
  const isoDe = (min) => new Date(Date.parse((rt.day || ui.dia) + 'T00:00:00-05:00') + min * 60000).toISOString();
  const conApi = (f) => !!window.Api && typeof window.Api[f] === 'function';
  const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const diaLargo = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); if (!m) return '—'; return `${DIAS[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()]} ${+m[3]} ${MESES[+m[2] - 1]}`; };
  // El nombre corto de un conductor: el primero solo; con dos iguales, la inicial del apellido.
  function corto(n) {
    const p = primero(n);
    const iguales = new Set((rt.drivers || []).map((d) => d.n).filter((x) => primero(x) === p));
    return iguales.size > 1 ? M.shortName(n) : p;
  }

  /* =====================================================================
     1. LA TARJETA: un mismo molde para todas las vueltas
     ===================================================================== */
  // Una persona de una vuelta. a: su pedido (rt.aux, o el de las sueltas) · o: lo de la vuelta.
  function persona(a, o) {
    a = a || {};
    const p = Object.assign({ n: a.n || 'Tripulante', zona: a.zona || '', tel: a.tel || '', profileId: a.profileId || null, rid: a.reservationId || null, guest: !!a.guest, tarde: 0 }, o);
    p.sector = a.sector && a.sector !== a.zona ? a.sector : '';
    p.res = M.resTxt(a);
    if (a.lat != null && a.lng != null) p.p = { lat: a.lat, lng: a.lng };
    if (o.lle) {
      if (a.dl) {
        const x = M.minVivo(a, o.ref);
        p.hora = x.min;
        p.vtxt = a.tierra ? '' : (x.st && x.st.status === 'landed' ? 'aterrizó' : M.estadoVueloTxt(x.st));
        p.vmal = /tarde|cancelado|desviado|retrasado/.test(p.vtxt);
        // La hora que tenía, si el vuelo la movió («15 min tarde, era 05:55»).
        const plan = M.cerca(rtToMin(a.dl), o.ref);
        if (Math.abs(plan - x.min) >= 5) p.era = plan;
      }
      p.vuelo = a.vuelo && !a.tierra ? String(a.vuelo) : '';
      p.de = p.vuelo || (M.salidaLle(a) || {}).par || '';
    } else {
      p.hora = o.min;
      p.pres = a.dl && !a.guest ? M.cerca(rtToMin(a.dl), o.ref) : null;
    }
    return p;
  }

  // El conductor que la app puso sola (autoLlenar) mientras nadie lo elija ni se publique.
  const sugerido = (l) => M.conCambios() && l.drv === undefined && !!l.car && !!(rt.rv2Auto || {})[l.car + '|' + rtBandOf(l)];
  // Una vuelta del tablero.
  function deTablero(r, avs) {
    const lle = r.type === 'llegada', l = rtLaneOf(r.id) || {}, d = M.conductor(r.driverId);
    const hecha = r.fija === 'completed', fin = M.finFila(r);
    const gente = r.stops.map((s) => {
      const listo = M.atendida(s.crewId) || hecha;
      return persona(M.aux(s.crewId), { crewId: s.crewId, lle, min: s.time, ref: lle ? r.pickup : r.arrival, mueve: !listo && viva(), listo });
    });
    if (!lle && r.margin != null && r.margin < 0 && !hecha) gente.forEach((p) => { p.tarde = p.pres == null ? 0 : Math.max(0, Math.round(r.arrival + M.BUF() - p.pres)); });
    const t = base(r, 'tab', r.id, lle, gente);
    Object.assign(t, {
      r, lane: l, ra: l.raId || null, carro: `${r.vehicle} · Vuelta ${r.vuelta}`, carroCorto: `${r.vehicle} · V${r.vuelta}`,
      debe: r.pres != null ? r.pres - M.BUF() : null, llega: lle ? null : r.arrival, sale: r.pickup, ultima: M.ultima(r), hecha, fin,
      enCurso: r.fija === 'in_progress' && !fin, edita: viva() && !hecha, horaOk: M.horaEditable(r), delegaOk: M.horaEditable(r),
      seAvisa: !!(l.raId && !r.fija && viva() && conApi('setVueltaDriver')), shift: r.shift,
    });
    if (r.delegada) Object.assign(t, { modo: 'deleg', deleg: { name: r.delegName || '', phone: r.delegPhone || '' } });
    else if (d) Object.assign(t, { modo: 'drv', drv: d, nota: r.tomar ? (M.enDespacho(r) ? 'se la dio el sistema' : 'la tomó') : sugerido(l) ? 'sugerido, falta publicar' : '' });
    else t.modo = r.tomar ? (M.enDespacho(r) ? 'espera' : 'tomar') : 'sin';
    if (hecha) { if (fin === 'bad') t.rojos.push(`Terminada · ${esc(r.fin.motivos.join(' · '))}`); else t.gris = `Terminada${r.fin && r.fin.at ? ' ' + esc(r.fin.at) : ''}${r.fin ? ', sin novedad' : ''}`; } else if (fin === 'sinmarcar') t.gris = r.fin.estado === 'delegada' ? 'Ya pasó su hora' : `Pasó su hora · ${plural(r.fin.faltan, 'parada', 'paradas')} sin marcar`;
    else {
      const larga = lle && (r.wait || 0) > M.LLE_ESPERA_LARGA;
      if (larga) t.rojos.push(`Esperan ${dur(r.wait)} el carro en JMC`);
      if (r.retraso && (larga || r.margin < 0)) t.rojos.push(`El carro termina su vuelta anterior ${dur(r.retraso)} tarde`);
      (r.avisos || []).forEach((x) => t.rojos.push(esc(x)));
      const ap = M.apoyoDe(r);
      if (ap) t.rojos.push(ap.tipo === 'sin_carro' ? `Necesita apoyo: ningún conductor en turno alcanza (el sistema avisó ${esc(M.horaDeISO(ap.at))})` : `Pidió apoyo: la persona espera unos ${ap.espera || '?'} min`);
      (avs[r.id] || []).forEach((x) => t.rojos.push(x));
    }
    return t;
  }

  // Una vuelta suelta: la que armó el sistema, la pegada, la que sale pasada la medianoche.
  function deSuelta(p, k, avs) {
    const v = p.v, lle = p.type === 'llegada', ref = p.pickup;
    const hecha = p.fija === 'completed', fin = M.finFila(p), pend = v.pendientes || [];
    const pedido = k === 'peg' ? M.auxPegada : (rid) => (rt.rv2AuxSolas || {})[rid];
    const g = [...(v.atendidas || []), ...pend].sort((a, b) => a.order - b.order);
    const gente = g.map((x) => persona(pedido(x.rid), { crewId: x.rid || x.stopId, rid: x.rid || null, stopId: x.stopId, n: x.name || 'Tripulante', guest: !!x.guest, lle, ref,
      min: x.etaAt ? M.minDelDia(x.etaAt) : null, listo: !pend.includes(x) || hecha, mueve: M.pasable() && !!x.rid && pend.includes(x) && !hecha }));
    const debe = !lle && v.deadlineAt ? M.minDelDia(v.deadlineAt) : null;
    if (debe != null && !hecha) gente.forEach((x) => { if (x.pres != null && debe > x.pres) x.tarde = Math.round(debe - x.pres); });
    const t = base(p, k, p.id, lle, gente);
    const arranco = M.arrancoV(v), ajena = !!v.fuera && !v.pool;
    t.carro = k === 'peg' ? 'Ruta pegada' : v.fuera === 'pasada' && !v.autoCreated ? 'Sale después de medianoche' : v.fuera === 'ajena' ? 'Con gente de otro día' : 'La armó el sistema';
    Object.assign(t, {
      v, ra: v.id, carroCorto: { 'La armó el sistema': 'Del sistema', 'Con gente de otro día': 'Gente de otro día', 'Sale después de medianoche': 'Tras medianoche' }[t.carro] || t.carro, debe, llega: debe, sale: p.pickup, hecha, fin, enCurso: arranco && !hecha && !fin,
      ultima: Math.max(...gente.map((x) => (x.min == null ? -Infinity : x.min))), edita: viva() && !hecha,
      horaOk: viva() && !arranco && !hecha && !ajena && conApi('adminManualRouteSetTimes'), delegaOk: viva() && !arranco && !hecha && conApi('delegateRoute'),
      seAvisa: true, bloqueada: arranco, shift: p.pickup < rtCut() ? 'mad' : p.pickup < 840 ? 'am' : 'pm',
    });
    if (v.delegated) Object.assign(t, { modo: 'deleg', deleg: { name: v.delegateName || '', phone: v.delegatePhone || '' } });
    else if (v.driverProfileId) Object.assign(t, { modo: 'drv', drv: { id: v.driverProfileId, name: v.conductor || M.conductor(v.driverProfileId).name || 'Conductor', phone: (M.conductor(v.driverProfileId) || {}).phone || '' }, nota: k === 'peg' ? 'la tomó' : v.pool ? (M.enDespacho(p) ? 'se la dio el sistema' : 'la tomó') : '' });
    else t.modo = ajena ? 'sin' : k === 'sola' && M.enDespacho(p) ? 'espera' : 'tomar';
    if (hecha) t.gris = 'Terminada'; else if (fin === 'sinmarcar') t.gris = 'Pasó su hora sin marcar';
    (avs[v.id] || []).forEach((x) => t.rojos.push(x));
    return t;
  }
  function base(f, k, id, lle, gente) {
    const L = lle ? M.vistaFila(f) : null, t = { f, k, id, lle, gente, rojos: [], gris: '', tipo: lle ? 'lle' : 'sal' };
    t.orden = L ? L.min : f.orden;
    t.hora = !L ? hhmm(f.pickup) : L.sinHora ? hhmm(L.min) : L.varias ? `${hhmm(L.lista[0].min)} – ${hhmm(L.lista[L.lista.length - 1].min)}` : hhmm(L.min);
    // Llegada: por cuántos vuelos viene la gente; sin vuelo, de dónde sale.
    if (L) { const n = new Set(gente.map((p) => p.vuelo).filter(Boolean)).size; t.que = n ? plural(n, 'vuelo', 'vuelos') : L.sinHora ? 'sale de JMC' : L.rotulo.toLowerCase(); }
    return t;
  }
  const quienHace = (t) => {
    const abajo = `<small>${esc(t.carroCorto)}${t.nota ? '<br>' + esc(t.nota) : ''}</small>`;
    if (t.modo === 'drv') return `<span class="al-dr" title="${esc(t.drv.name)}"><span class="al-av" aria-hidden="true">${esc(primero(t.drv.name)[0])}</span><span class="al-qn"><b>${M.hl(corto(t.drv.name))}</b>${abajo}</span></span>`;
    const pil = t.modo === 'deleg' ? `<span class="al-no al-dl">Delegada${t.deleg.name ? '<br>' + M.hl(t.deleg.name) : ''}</span>`
      : t.modo === 'espera' ? '<span class="al-no al-dl" title="El sistema se la da al carro que esté en JMC cuando el vuelo confirme la hora">En espera</span>'
        : t.modo === 'tomar' ? '<span class="al-no al-dl" title="' + texto('La ven los conductores del turno en «Vueltas para tomar»') + '">Para tomar</span>'
          : `<span class="al-no${t.hecha ? ' al-dl' : ''}">Sin conductor</span>`;
    return `<span class="al-dr al-dr--p">${pil}${abajo}</span>`;
  };

  // 0207 · Cambió su hora después de publicada la ruta: en amarillo, hasta que la recojan.
  const cambio = (p) => (!p.listo && window.RendioCambios && window.RendioCambios.marcaDe ? window.RendioCambios.marcaDe(p.rid) : null);
  const cambioTxt = (c) => `Cambió su hora: ${hm2(c.antes)} → ${hm2(c.ahora)}`;
  const hm2 = (iso) => hhmm(M.minDelDia(iso));
  // La tarjetica de una persona: se arrastra a otra vuelta.
  function persHTML(t, p, i) {
    const de = [t.lle ? p.de : '', p.zona].filter(Boolean).join(' · ');
    const der = p.listo && !t.hecha ? '<span class="al-bi">recogido</span>'
      : t.lle ? (p.vtxt ? `<span class="${p.vmal ? 'al-mal' : 'al-bi'}">${esc(p.vtxt)}</span>` : '')
        : p.tarde ? `<span class="al-mal">Tarde ${dur(p.tarde)}</span>` : p.pres != null ? `Pres. <b>${hhmm(p.pres)}</b>` : p.guest ? 'sin cuenta' : '';
    const c = t.hecha ? null : cambio(p);
    return `<div class="al-pe${c ? ' al-cam' : ''}${p.tarde || (p.vmal && /cancelado|desviado/.test(p.vtxt)) ? ' al-ro' : ''}${p.mueve ? '' : ' al-fijo'}" data-v="${esc(t.id)}" data-i="${i}"${p.mueve ? ' title="Arrástrala a otra vuelta o a otro puesto"' : ''}>`
      + `${p.mueve ? I.grip : '<span></span>'}<time>${p.hora == null ? '' : hhmm(p.hora)}</time><span class="al-nl"><b>${M.hl(p.n)}</b> <span class="al-g">${M.hl(de)}</span></span><span class="al-de">${der}</span>${c ? `<span class="al-cam1">${cambioTxt(c)}</span>` : ''}</div>`;
  }
  const attrFila = (t) => (t.k === 'tab' ? `data-id="${esc(t.id)}"` : t.k === 'peg' ? `data-julian="${esc(t.ra)}"` : t.k === 'sola' ? `data-sola="${esc(t.ra)}"` : `data-sinv="${esc(t.crewId)}"`);
  const subTxt = (t) => {
    if (t.lle) return `Llegada · ${esc(t.que)}`;
    if (t.debe == null) return 'Salida';
    return `Salida<i class="al-sep"> · </i><span class="al-cap">${t.gente.length > 1 ? 'deben' : 'debe'} estar ${hhmm(t.debe)}</span>`;
  };
  const rojosHTML = (t) => t.rojos.map((x) => `<p class="al-rj">${x}</p>`).join('') + (t.gris ? `<p class="al-gs">${t.gris}</p>` : '');
  // En una llegada, por hora del vuelo (en el detalle sigue el orden en que los deja).
  function enOrden(t) {
    const l = t.gente.map((p, i) => [p, i]), b = t.lle ? (t.gente.find((p) => p.hora != null) || {}).hora : null;
    const k = (p) => (p.hora == null ? 1e6 : (p.hora - b + 2160) % 1440);
    return b == null ? l : l.sort((x, y) => k(x[0]) - k(y[0]) || x[1] - y[1]);
  }
  function tarjetaHTML(t) {
    const aqui = !celu() && st.lat === 'det' && st.sel === t.id;
    const av = rojosHTML(t);
    return `<div class="al-v${t.hecha || t.fin ? ' al-vieja' : ''}" role="group" tabindex="0" data-k="${esc(t.id)}" data-fk="v:${esc(t.id)}" ${attrFila(t)}${aqui ? ' aria-current="true"' : ''} aria-label="${esc(`${t.lle ? 'Llegada' : 'Salida'} ${t.hora}, ${t.carro}. Tocar para ver el recorrido`)}">`
      + `<span class="al-tl${t.lle ? ' al-l' : ''}">${t.lle ? I.llega : I.sale}</span>`
      + `<span class="al-cu1"><span class="al-hr">${t.hora}</span><span class="al-su">${subTxt(t)}${t.enCurso ? '<span class="al-ec">En curso</span>' : ''}</span></span>`
      + `<div class="al-pp">${enOrden(t).map(([p, i]) => persHTML(t, p, i)).join('')}</div>${quienHace(t)}`
      + `${av ? `<div class="al-avs">${av}</div>` : ''}${tresHTML(t, 'li')}</div>`;
  }
  // Los 3 botones de siempre, en el mismo sitio y en TODAS. Se abren ahí mismo.
  function tresHTML(t) {
    if (!t.edita) return '';
    const ab = (k) => !!st.pan && st.pan.d === 'li' && st.pan.id === t.id && st.pan.k === k;
    const b = (k, txt, ok, por, cls) => `<button type="button" data-al="pan" data-p="${k}" data-fk="b:${esc(t.id)}:${k}" aria-expanded="${ab(k)}"${cls ? ` class="${cls}"` : ''}${ok ? '' : ` disabled title="${esc(por)}"`}>${txt}</button>`;
    const por = t.fin === 'sinmarcar' ? 'Ya pasó su hora' : t.enCurso ? 'Ya arrancó' : 'Se cambia desde el día de esa gente';
    const falta = t.modo === 'sin';
    return `<div class="al-tr3">${b('hora', 'Cambiar hora', t.horaOk, por)}${b('cond', t.modo === 'drv' ? 'Cambiar conductor' : 'Asignar conductor', !t.bloqueada, por, falta ? 'al-fa' : '')}${b('del', 'Delegar', t.delegaOk, por)}</div>`
      + (st.pan && st.pan.d === 'li' && st.pan.id === t.id ? panelHTML(t) : '');
  }
  // Quien no va en ninguna vuelta: en su hora y en rojo, con «Ubicar».
  function deSinVuelta(p) {
    const a = M.aux(p.crewId) || {}, lle = p.type === 'llegada', L = M.vistaFila(p);
    const per = persona(a, { crewId: p.crewId, lle, ref: p.pickup, min: null, mueve: viva() && !p.pasada });
    if (!lle) per.hora = null;
    return { k: 'sinv', id: p.id, f: p, crewId: p.crewId, lle, tipo: lle ? 'lle' : 'sal', gente: [per], orden: L ? L.min : p.orden, hora: hhmm(L ? L.min : p.pickup), rojos: [], per };
  }
  function sinvHTML(t) {
    const sug = rt.sugerencias && rt.sugerencias[t.crewId];
    return `<div class="al-v al-sinv" role="group" tabindex="0" data-k="${esc(t.id)}" ${attrFila(t)} aria-label="${esc(`${t.per.n} no tiene vuelta`)}">`
      + `<span class="al-tl${t.lle ? ' al-l' : ''}">${t.lle ? I.llega : I.sale}</span><span class="al-cu1"><span class="al-hr">${t.hora}</span><span class="al-su">${t.lle ? 'Llegada' : 'Salida<i class="al-sep"> · </i><span class="al-cap">presentación</span>'}</span></span>`
      + `<div class="al-pp">${persHTML(t, t.per, 0)}</div><span class="al-dr al-dr--p"><span class="al-no al-rr">Sin vuelta</span></span>`
      + (sug ? `<div class="al-avs"><p class="al-gs">Dónde iría: ${esc(sug)}</p></div>` : '')
      + `<div class="al-tr3"><button type="button" class="al-fa" data-act="route" data-crew="${esc(t.crewId)}">Ubicar</button></div></div>`;
  }

  /* =====================================================================
     2. LA LISTA
     ===================================================================== */
  function lista() {
    if (!listo()) return;
    // Con alguien en la mano no se rehace la lista (llegan datos tardíos y se borraría
    // dónde se puede soltar): se pone al día al soltar. Un gesto que quedó colgado no
    // la congela: a los 6 s sin moverse se da por soltado, como en la pantalla de antes.
    if (D) { if (Date.now() - D.vi < 6000) { st.pend = true; return; } fin(false); }
    st.pend = false;
    const dia = rt.day || ui.dia;
    // Volver a leer el MISMO día no deja la pantalla en blanco: se queda lo que
    // había, apagado, hasta que llega lo nuevo.
    if (ui.cargando && !ui.falloCarga && st.dia && st.dia === (ui.diaPedido || dia) && $('.al-v', li)) { li.classList.add('al-carga'); return; }
    li.classList.remove('al-carga');
    if (st.dia !== dia) { st.pan = null; st.mover = null; st.pick = null; st.sel = null; li.scrollTop = 0; }
    st.dia = dia;
    st.ts = new Map();
    if (ui.falloCarga || ui.cargando || rt.source === 'empty' || !M.D) { li.innerHTML = `<div class="al-va">${M.emptyHTML() || ''}</div>`; return; }
    const buscando = !!(ui.q && ui.q.trim());
    const avs = avisosPorVuelta();
    let ts = M.D.routes.filter(M.matchesQ).map((r) => deTablero(r, avs))
      .concat(M.pegadasLista(buscando).map((p) => deSuelta(p, 'peg', avs)), M.solasLista(buscando).map((p) => deSuelta(p, 'sola', avs)));
    const hay = M.hayVueltas() || !!(ui.manual && ui.manual.vueltas.length);
    const sinv = hay || buscando ? M.sinVueltaLista(buscando).map(deSinVuelta) : [];
    const pasadas = buscando ? [] : sinv.filter((t) => t.f.pasada);
    ts.concat(sinv).forEach((t) => st.ts.set(t.id, t));
    let fijos = ''; try { fijos = M.fijosHTML(); } catch (_) { fijos = ''; }
    const bajas = buscando ? [] : ts.filter((t) => M.ocultaFila(t.f));
    const vivas = ts.filter((t) => !bajas.includes(t));
    const filas = vivas.concat(sinv.filter((t) => !pasadas.includes(t)));
    if (st.sel && !st.ts.has(st.sel)) { st.sel = null; st.mover = null; }
    if (!st.sel) { const x = vivas.slice().sort((a, b) => a.orden - b.orden), c = x.find((t) => t.rojos.length || t.gente.some((p) => p.tarde)) || x[0] || ts[0]; st.sel = c ? c.id : null; }
    if (st.pan && st.pan.d === 'li' && !st.ts.has(st.pan.id)) st.pan = null;
    const sig = (() => { try { return M.madSigHTML(); } catch (_) { return ''; } })();
    let h = fijos;
    if (buscando && !filas.length) h += `<div class="al-va">${I.lupa}<b>Nadie con «${esc(ui.q)}»</b><span>Prueba con otro nombre, conductor o conjunto.</span></div>`;
    else if (!ts.length) h += vacioHTML();
    else if (!filas.length) h += `<div class="al-va">${I.ok}<b>Ya terminaron todas las vueltas</b><span>Quedan abajo, por si quieres revisarlas.</span></div>`;
    h += porHora(filas) + plegado('sinvpas', ui.verSinVuelta, pasadas, (n) => `Sin vuelta, ya pasó su hora: ${plural(n, 'persona', 'personas')}`, true)
      + plegado('hechas', ui.verHechas, bajas, () => tituloBajas(bajas)) + sig;
    const y = li.scrollTop;
    li.innerHTML = h;
    li.scrollTop = y;
  }
  function porHora(filas) {
    const cut = rtCut(); let h = '', antes = null;
    filas.slice().sort((a, b) => a.orden - b.orden || (a.f.arrival || 0) - (b.f.arrival || 0)).forEach((t) => {
      const hh = Math.floor(t.orden / 60);
      if (hh !== antes) {
        antes = hh; const de24 = ((hh % 24) + 24) % 24;
        const nota = hh >= 24 ? 'después de medianoche' : hh * 60 < cut ? `madrugada, cierra el turno PM del ${rtDiaAnterior()}` : '';
        h += `<div class="al-hh">${String(de24).padStart(2, '0')}:00${nota ? ` · ${esc(nota)}` : ''}</div>`;
      }
      h += t.k === 'sinv' ? sinvHTML(t) : tarjetaHTML(t);
    });
    return h;
  }
  const tituloBajas = (b) => {
    const est = (e) => b.filter((t) => t.f.fin && t.f.fin.estado === e).length, s = est('sinmarcar'), d = est('delegada'), n = b.length - s - d;
    return [n ? plural(n, 'vuelta terminada', 'vueltas terminadas') : '', s ? plural(s, 'pasó sin marcar', 'pasaron sin marcar') : '', d ? plural(d, 'delegada que ya pasó', 'delegadas que ya pasaron') : ''].filter(Boolean).join(' · ');
  };
  const plegado = (act, abierto, ts, titulo, rojo) => (!ts.length ? '' : `<button type="button" class="al-pl${rojo ? ' al-mal' : ''}" data-act="${act}" aria-expanded="${!!abierto}"><span>${esc(titulo(ts.length))}</span><small>${abierto ? 'Ocultar' : 'Ver'}</small></button>${abierto ? porHora(ts) : ''}`);
  function vacioHTML() {
    const n = (rt.pool || []).length, b = borrador();
    return `<div class="al-va">${I.ruta}<b>Todavía no hay vueltas</b><span>${b ? `El borrador de las ${esc(b.hora)} ya está listo.` : n ? `${plural(n, 'persona pidió', 'personas pidieron')} traslado para este día.` : 'Aquí salen cuando alguien pida su traslado.'}</span>`
      + (b ? `<button type="button" class="al-b al-bw" data-al="pre">${I.wa}Ver la PreRuta</button>` : '')
      + (n ? `<button type="button" class="${b ? 'al-lk1' : 'al-b'}" data-act="reopt">Armar las vueltas con el optimizador</button>` : '') + '</div>';
  }
  // Los avisos que hablan de UNA vuelta (el conductor que no alcanza, dos a la vez)
  // van en rojo dentro de su tarjeta; el resto ya se ve en la tarjeta misma.
  function avisosPorVuelta() {
    const out = {};
    try {
      M.avisosDe().filter((a) => a.k === 'drv').forEach((a) => {
        const m = /data-(?:id|ra)="([^"]+)"/.exec(a.act || ''); if (!m) return;
        const id = m[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
        (out[id] = out[id] || []).push(a.html.replace(/<small>/, '<small> · '));
      });
    } catch (_) { /* sin avisos: la lista sale igual */ }
    return out;
  }

  /* =====================================================================
     3. LOS TRES PANELES (iguales en la tarjeta y en el detalle)
     ===================================================================== */
  function abrirPanel(t, k, d) {
    st.pick = null; st.otros = false;
    if (st.pan && st.pan.id === t.id && st.pan.k === k && st.pan.d === d) { st.pan = null; return pinta(); }
    st.pan = { id: t.id, k, d, h: k === 'hora' ? horasDe(t) : null, msg: '', nombre: '', tel: '', valor: '' };
    if (d === 'li' && !celu()) { st.sel = t.id; st.lat = 'det'; }
    if (k === 'del' && st.contactos === undefined) leerContactos();
    pinta();
  }
  // Qué horas se pueden mover: en una salida la de cada recogida (y el «Deben estar»
  // de una suelta, que ahí es un dato); en una llegada, cuándo sale el carro de JMC.
  function horasDe(t) {
    if (t.lle) return [{ key: 'sale', n: 'Sale a recogerlos', min: t.sale, orig: t.sale }];
    const g = t.gente.map((p) => ({ key: t.k === 'tab' ? p.crewId : p.stopId, n: primero(p.n), min: p.min != null ? p.min : t.sale, orig: p.min != null ? p.min : t.sale, pres: p.pres, listo: p.listo && t.k !== 'tab' }));
    if (t.k !== 'tab') { g.sort((a, b) => a.orig - b.orig); if (t.debe != null) g.push({ key: 'debe', n: 'Deben estar', min: t.debe, orig: t.debe, debe: true }); }
    return g;
  }
  function moverHora(i, m) {
    const H = st.pan.h, x = H[i]; if (!x || m == null || !isFinite(m)) return;
    x.min = m; x.toc = true; st.pan.msg = ''; st.pan.igual = false;
    // Mover la primera corre las demás que no se hayan tocado, como siempre.
    if (i === 0 && H.length > 1) H.forEach((y) => { if (y !== x && !y.toc) y.min = y.orig + (x.min - x.orig); });
  }
  // Cómo queda con esas horas, ANTES de guardar.
  function comoQueda(t, H) {
    if (t.lle) { const u = t.ultima; return isFinite(u) ? { txt: `Última entrega ${hhmm(u + H[0].min - H[0].orig)}` } : null; }
    const rec = H.filter((x) => !x.debe), uno = rec.length === 1;
    if (t.k === 'tab') {
      const f = Math.round(t.llega + Math.max(...rec.map((x) => x.min)) - Math.max(...rec.map((x) => x.orig))), p = t.debe == null ? 0 : f - t.debe;
      return { mal: p > 0, txt: `${uno ? 'Llega' : 'Llegan'} a JMC ${hhmm(f)}${p > 0 ? `, ${dur(p)} después de lo que ${uno ? 'debe' : 'deben'} estar` : ', a tiempo'}` };
    }
    const debe = H.find((x) => x.debe); if (!debe) return null;
    const tarde = rec.filter((x) => x.pres != null && debe.min > x.pres);
    return tarde.length ? { mal: true, tarde: true, txt: tarde.map((x) => `${x.n} se presenta ${hhmm(x.pres)}`).join(' · ') + `: antes de «Deben estar» ${hhmm(debe.min)}` } : { txt: `${uno ? 'Alcanza' : 'Alcanzan'} su presentación` };
  }
  function panelHTML(t) {
    const P = st.pan, dis = st.guardando ? ' disabled' : '';
    let o = '';
    if (P.k === 'hora') {
      const q = comoQueda(t, P.h);
      o = P.h.map((x, i) => `<span class="al-ph"><b>${esc(x.n)}</b><span class="al-st">`
        + `<button type="button" data-al="paso" data-i="${i}" data-m="-5" data-fk="p:${i}:-" aria-label="5 minutos antes: ${esc(x.n)}">${I.menos}</button>`
        + `<input type="text" inputmode="numeric" maxlength="5" autocomplete="off" data-al="horain" data-i="${i}" data-fk="p:${i}" value="${hhmm(x.min)}" aria-label="Hora: ${esc(x.n)}">`
        + `<button type="button" data-al="paso" data-i="${i}" data-m="5" data-fk="p:${i}:+" aria-label="5 minutos después: ${esc(x.n)}">${I.mas}</button></span></span>`).join('')
        + (P.msg ? `<span class="al-pr al-mal" role="alert">${esc(P.msg)}</span>` : q ? `<span class="al-pr ${q.mal ? 'al-mal' : 'al-bi'}" aria-live="polite">${esc(q.txt)}</span>` : '')
        + `<button type="button" class="al-b al-o al-gu" data-al="horaok" data-fk="horaok"${dis}>${st.guardando ? 'Guardando…' : P.igual ? 'Guardar de todos modos' : t.k === 'tab' ? 'Guardar hora' : 'Guardar y avisar'}</button>`;
    }
    if (P.k === 'cond') o = conductoresHTML(t);
    if (P.k === 'del') o = delegarHTML(t);
    return `<div class="al-pan">${o}</div>`;
  }

  // ── Conductor ──────────────────────────────────────────────────────────────
  const horaIni = (r) => hhmm(M.inicioDe(r).at);
  function disponible(id, t) {
    // Contra sus vueltas sueltas (las del tablero las mira el motor).
    const ini = t.sale, fin = Math.max(isFinite(t.ultima) ? t.ultima : ini, t.llega || 0, ini + 20);
    const cruce = [...st.ts.values()].find((x) => x.id !== t.id && x.k !== 'sinv' && !x.hecha && x.modo === 'drv' && x.drv.id === id && (x.k !== 'tab' || t.k !== 'tab')
      && x.sale < fin && ini < Math.max(isFinite(x.ultima) ? x.ultima : x.sale, x.llega || 0, x.sale + 20));
    if (cruce) return { mal: true, tx: `Choca con la de ${hhmm(cruce.sale)}` };
    if (t.k !== 'tab') return { tx: 'No se cruza con otra' };   // de una suelta no hay recorrido simulado: solo se mira el reloj
    const al = M.alcanceDe(id, t.r), TOL = M.TOL_CHOQUE;
    if (al.choque) return { mal: true, tx: `Choca con la de ${horaIni(al.choque)}` };
    if (al.a && al.a.tarde > TOL) return { mal: true, tx: `Llegaría ${hhmm(al.a.llega)}, ${dur(al.a.tarde)} tarde` };
    if (al.d && al.d.tarde > TOL) return { mal: true, tx: `Después no alcanza la de ${horaIni(al.despues)}` };
    if (al.a && t.lle) return al.antes.type !== 'llegada' && al.a.llega <= M.inicioDe(t.r).at ? { tx: `En JMC, ${t.gente.length > 1 ? 'los' : 'la'} espera`.replace('la espera', 'espera ahí') } : { tx: `Llega ${hhmm(al.a.llega)}, alcanza` };
    return { tx: 'Libre' };
  }
  const filaQ = (attrs, letra, n, abajo, on, cls) => `<button type="button" class="al-q" ${attrs} aria-pressed="${!!on}"><span class="al-av${cls || ''}" aria-hidden="true">${esc(letra)}</span><span>${esc(n)}<small class="${abajo.mal && !on ? 'al-mal' : ''}">${esc(abajo.tx)}</small></span>${on ? I.ok : ''}</button>`;
  function conductoresHTML(t) {
    if (st.guardando) return '<span class="al-pr">Guardando…</span>';
    const cur = t.modo === 'drv' ? t.drv.id : null;
    let pool = M.poolTurno(t.shift).map((d) => ({ id: d.id, n: d.n }));
    const todos = (rt.drivers || []).map((d) => ({ id: d.id, n: d.n }));
    if (cur && !pool.some((d) => d.id === cur)) pool.unshift({ id: cur, n: t.drv.name });
    const otros = todos.filter((d) => !pool.some((x) => x.id === d.id));
    if (cur) pool = pool.filter((d) => d.id === cur).concat(pool.filter((d) => d.id !== cur));
    const una = (d, fuera) => {
      const y = d.id === cur, x = disponible(d.id, t);
      const f = filaQ(`data-al="cond" data-id="${esc(d.id)}" data-fk="c:${esc(d.id)}"`, primero(d.n)[0], d.n, y ? { tx: 'Hace esta vuelta' } : { mal: x.mal, tx: x.tx + (fuera ? ' · no está en este turno' : '') }, y);
      return f + (st.pick && st.pick.c === d.id ? confirmaHTML(t, primero(d.n)) : '');
    };
    let h = t.modo === 'deleg' ? `<div class="al-q" aria-pressed="true"><span class="al-av al-ex" aria-hidden="true">${esc((t.deleg.name || 'D')[0])}</span><span>${esc(t.deleg.name || 'Delegada')}<small>Delegada, la hace por fuera</small></span>${I.ok}</div>` : '';
    h += pool.map((d) => una(d, false)).join('');
    if (!pool.length) h += '<span class="al-pr al-g">Nadie en este turno según el horario publicado.</span>';
    if (otros.length && (st.otros || !pool.length)) h += otros.map((d) => una(d, true)).join('');
    let pie = '';
    if (otros.length && !st.otros && pool.length) pie += '<button type="button" class="al-lk1" data-al="otros" data-fk="otros">Ver los demás conductores</button>';
    if (t.k === 'tab') pie += '<button type="button" class="al-lk1" data-al="masc">Más opciones</button>';
    if (cur) pie += '<button type="button" class="al-lk1 al-mal" data-al="cond" data-id="" data-fk="c:">Dejar sin conductor</button>';
    else if (t.modo === 'deleg') pie += '<button type="button" class="al-lk1 al-mal" data-al="devolver">Quitar la delegación</button>';
    if (st.pick && st.pick.c === '') pie = confirmaHTML(t, null) + pie;
    return h + (pie ? `<div class="al-pf">${pie}</div>` : '');
  }
  // Lo que ya está publicado le suena a la gente al guardarlo: por eso pide un toque más.
  const confirmaHTML = (t, n) => `<div class="al-cf"><button type="button" class="al-b al-o" data-al="condya" data-fk="condya">${n ? `Dársela a ${esc(n)} y avisar` : 'Quitarlo y avisar'}</button>${n && lasDe(t).length > 1 ? `<button type="button" class="al-b al-to" data-al="condtodas" data-fk="condtodas">Darle las ${lasDe(t).length} de ${esc(primero(t.drv.name))} en este turno</button>` : ''}${t.k === 'tab' ? '<button type="button" class="al-b" data-al="condlista">Solo en la lista</button>' : ''}</div>`;
  // Las que ese conductor tiene en el mismo turno y todavía se pueden cambiar.
  const lasDe = (t) => (t.k === 'tab' && t.modo === 'drv' ? [...st.ts.values()].filter((x) => x.k === 'tab' && x.modo === 'drv' && x.drv.id === t.drv.id && x.shift === t.shift && x.edita && !x.enCurso && !x.bloqueada && !x.hecha) : []);
  function darTodas(t) {
    const id = st.pick ? st.pick.c : null, l = lasDe(t); if (!id || !l.length) return;
    st.pan = null; st.pick = null; M.darTodas(l.map((x) => x.id), id, primero(t.drv.name));
  }
  function elegirConductor(t, id) {
    if (id && t.modo === 'drv' && t.drv.id === id) return;
    if (t.seAvisa) { st.pick = st.pick && st.pick.c === id ? null : { c: id }; return pinta(); }
    st.pan = null; st.pick = null;
    M.setVueltaDriver(t.id, id || '__none');
  }
  function confirmarConductor(t, soloLista) {
    const id = st.pick ? st.pick.c : null; if (id == null) return;
    st.pan = null; st.pick = null;
    if (t.k === 'tab') return soloLista ? M.setVueltaDriver(t.id, id || '__none') : M.publicarVuelta(t.id, id || '__none');
    return guardaYa(() => Api.setVueltaDriver(t.ra, id || null), (r) => (id ? `${M.conductor(id).name} hace la de ${t.hora}` : `La de ${t.hora} quedó sin conductor`) + avisados(r));
  }
  const avisados = (r) => (r && r.notified ? ` · se avisó a ${plural(r.notified, 'tripulante', 'tripulantes')}` : '');
  // Una vuelta suelta se guarda en la base y se vuelve a leer el día (como en Pegar ruta).
  async function guardaYa(fn, txt, ms) {
    if (st.guardando) return false;
    if (M.cambiosPropios() && !window.confirm('Tienes cambios en la lista sin publicar. Al guardar esto se vuelve a leer el día y esos cambios se pierden. ¿Seguir?')) return false;
    st.guardando = true; pinta();
    try {
      const r = await fn();
      st.pan = null;
      if (rt.day) await M.cargarDia(rt.day);
      M.toast(txt(r) + '.', false, ms ? ms(r) : 6000);
      return true;
    } catch (e) {
      const m = 'No se pudo guardar: ' + ((e && e.message) || 'error') + '. No cambió nada.';
      if (st.pan) st.pan.msg = m; M.toast(m, false, 9000);
      return false;
    } finally { st.guardando = false; pinta(); }
  }

  // ── Hora ───────────────────────────────────────────────────────────────────
  function guardarHora(t) {
    const P = st.pan, H = P.h;
    if (t.k === 'tab') {
      const q = t.lle ? { start: H[0].min } : { etas: Object.fromEntries(H.map((x) => [x.key, x.min])) };
      const falla = M.ponerHoras(t.id, q, () => { st.pan = null; });
      if (falla) { P.msg = falla; pinta(); }
      return;
    }
    let args;
    if (t.lle) args = { start: isoDe(H[0].min) };
    else {
      const rec = H.filter((x) => !x.debe), debe = H.find((x) => x.debe), ult = Math.max(...rec.map((x) => x.min));
      if (debe && debe.min < ult) { P.msg = `«Deben estar» (${hhmm(debe.min)}) queda antes de la última recogida (${hhmm(ult)}).`; return pinta(); }
      const q = comoQueda(t, H);
      if (q && q.tarde && !P.igual) { P.igual = true; return pinta(); }   // se dice y se pide el segundo toque; no bloquea
      args = { stops: rec.map((x) => ({ stop_id: x.key, at: isoDe(x.min) })), deadline: debe ? isoDe(debe.min) : null };
    }
    const nueva = hhmm(Math.min(...H.filter((x) => !x.debe).map((x) => x.min)));
    const tardes = (r) => (r && Array.isArray(r.tarde) ? r.tarde : []).filter((x) => x && x.nombre && Number(x.holgura_min) < 0);
    guardaYa(() => Api.adminManualRouteSetTimes(t.ra, args), (r) => (r && r.unchanged ? 'No cambió ninguna hora' : `${t.lle ? 'Llegada' : 'Salida'}: el carro sale ${nueva}${avisados(r)}${r && r.driver_notified ? ' y al conductor' : ''}`
      + tardes(r).map((x) => ` · ${x.nombre} llega ${-Math.round(Number(x.holgura_min))} min después de su presentación`).join('')), (r) => (tardes(r).length ? 12000 : 6000));
  }

  // ── Delegar ────────────────────────────────────────────────────────────────
  const conCaja = () => !!(window.ApiCaja && typeof window.ApiCaja.on === 'function' && window.ApiCaja.on());
  const digitos = (x) => String(x || '').replace(/\D/g, '');
  async function leerContactos() {
    st.contactos = null;
    try { st.contactos = conApi('listDelegateContacts') ? ((await Api.listDelegateContacts()) || []) : []; } catch (_) { st.contactos = []; }
    if (st.pan && st.pan.k === 'del') pinta();
  }
  const pubDeleg = (t) => t.k !== 'tab' || !!(t.lane.raId && t.lane.raStatus === 'planned');
  function delegarHTML(t) {
    const P = st.pan, dis = st.guardando ? ' disabled' : '';
    const act = t.modo === 'deleg' ? t.deleg : {};
    const paso = pubDeleg(t) || conCaja();   // avisa ya (o lleva valor): un toque más
    const conf = (q) => (P.a && P.a.k === q ? `<div class="al-cf">${conCaja() ? '<input type="text" inputmode="numeric" maxlength="9" data-al="valor" data-fk="valor" placeholder="Valor a pagar (opcional)" aria-label="Valor a pagar" value="' + esc(P.valor) + '">' : ''}<button type="button" class="al-b al-o" data-al="delya" data-fk="delya"${dis}>${st.guardando ? 'Delegando…' : `Delegar a ${esc(primero(P.a.name))}${pubDeleg(t) ? ' y avisar' : ''}`}</button></div>` : '');
    let h = '';
    if (st.contactos === null) h += '<span class="al-pr al-g">Buscando los conductores de confianza…</span>';
    (st.contactos || []).forEach((c, i) => { const on = !!act.phone && digitos(act.phone) === digitos(c.phone); h += filaQ(`data-al="delc" data-i="${i}" data-fk="d:${i}"`, primero(c.name)[0], c.name, { tx: on ? 'Hoy la hace' : 'Conductor de confianza' }, on, ' al-ex') + conf('c' + i); });
    h += `<span class="al-ot"><input type="text" maxlength="80" autocomplete="off" data-al="dn" data-fk="dn" placeholder="Otro: nombre" aria-label="Nombre de quien la hace" value="${esc(P.nombre)}"><input type="tel" inputmode="tel" maxlength="20" autocomplete="off" data-al="dt" data-fk="dt" placeholder="Teléfono" aria-label="Teléfono" value="${esc(P.tel)}"><button type="button" class="al-b" data-al="deln" data-fk="deln"${dis}>${paso ? 'Elegir' : 'Delegar'}</button></span>${conf('n')}`;
    if (P.msg) h += `<span class="al-pr al-mal" role="alert">${esc(P.msg)}</span>`;
    // La hoja de siempre: guardar en la libreta, quitar a alguien de ella.
    h += `<div class="al-pf">${t.modo === 'deleg' ? '<button type="button" class="al-lk1 al-mal" data-al="devolver">Quitar la delegación</button>' : ''}<button type="button" class="al-lk1" ${t.k === 'tab' ? `data-act="delegar" data-id="${esc(t.id)}"` : `data-rj-deleg="${esc(t.ra)}" data-on="1" data-hora="${esc(t.hora)}" data-quienes="${esc(t.gente.map((p) => primero(p.n)).join(', '))}" data-tomada="${esc(t.modo === 'drv' ? t.drv.name : '')}" data-dn="${esc(act.name || '')}" data-dp="${esc(act.phone || '')}"`}>Más opciones</button></div>`;
    return h;
  }
  function elegirDelegado(t, k, c, nuevo) {
    const P = st.pan;
    if (nuevo) {
      const n = String(P.nombre || '').trim().replace(/\s+/g, ' '), d = digitos(P.tel);
      if (n.length < 2) { P.msg = 'Falta el nombre.'; pinta(); return foco('dn'); }
      if (d.length < 7 || d.length > 15) { P.msg = 'Falta el teléfono: es el que le llega al tripulante.'; pinta(); return foco('dt'); }
      c = { name: n, phone: String(P.tel).trim() };
    }
    P.msg = ''; P.a = { k, name: c.name, phone: c.phone, nuevo: !!nuevo };
    if (pubDeleg(t) || conCaja()) return pinta();
    return delegar(t);
  }
  async function delegar(t) {
    const P = st.pan, a = P && P.a; if (!a || st.guardando) return;
    const q = { name: a.name, phone: a.phone }, monto = Number(digitos(P.valor)) || 0, ya = pubDeleg(t);
    const enLista = new Set((st.contactos || []).map((c) => digitos(c.phone)));
    const cj = conCaja() ? (t.k === 'tab' ? M.cajaDeLaVuelta(t.lane, t.r) : { day: rt.day, ref: 'ra:' + t.ra, label: 'Vuelta de las ' + hhmm(t.sale) }) : null;
    const luego = async () => { if (a.nuevo) await M.libretaDelegada(q, { guardar: false, publicado: ya, enLista }); await M.pagoDelegada(cj, q, monto); };
    if (t.k !== 'tab') { if (await guardaYa(() => Api.delegateRoute(t.ra, q.name, q.phone), (r) => `La de ${t.hora} se delegó a ${q.name}${avisados(r)}`)) await luego(); return; }
    if (!ya) { st.pan = null; M.setVueltaDriver(t.id, '__deleg', false, q); return luego(); }
    st.guardando = true; pinta();
    try { await M.publicarVuelta(t.id, '__deleg', q, true); st.pan = null; await luego(); }
    catch (e) { if (st.pan) st.pan.msg = 'No se pudo delegar: ' + ((e && e.message) || 'error') + '. No cambió nada.'; }
    finally { st.guardando = false; pinta(); }
  }
  function devolver(t) {
    if (t.k === 'tab') { if (t.seAvisa) { st.pick = { c: '' }; st.pan = { id: t.id, k: 'cond', d: st.pan ? st.pan.d : 'ta' }; return pinta(); } st.pan = null; return M.setVueltaDriver(t.id, '__none'); }
    if (!window.confirm(`¿Quitar la delegación de la vuelta de las ${t.hora}? Vuelve a la lista para que un conductor la tome, y se le avisa al tripulante.`)) return;
    return guardaYa(() => Api.setRouteDelegated(t.ra, false), () => `La de ${t.hora} ya no está delegada`);
  }

  /* =====================================================================
     4. EL DETALLE: el mismo para cualquier tarjeta
     ===================================================================== */
  function detalle() {
    if (!listo()) return;
    const t = st.sel && st.ts.get(st.sel);
    det.hidden = st.lat !== 'det'; mas.hidden = st.lat !== 'mas'; pre.hidden = st.lat !== 'pre';
    ta.classList.toggle('al-nada', st.lat === 'det' && !t);
    if (!t || t.k === 'sinv') { $('.al-in', det).innerHTML = ''; el.mapwrap.hidden = true; st.mapa = ''; ui.sel = null; return; }
    ui.sel = t.k === 'tab' ? t.id : null;   // el motor lo usa para no rehacer de más
    const y = ta.scrollTop, n = t.gente.length, dash = celu() && !ta.classList.contains('al-ab');
    const panel = st.pan && st.pan.d === 'ta' && st.pan.id === t.id;
    const bot = (k, txt, i, ok) => `<button type="button" class="al-b" data-al="pan" data-p="${k}" data-d="ta" data-fk="t:${k}" aria-expanded="${!!(panel && st.pan.k === k)}"${ok ? '' : ' disabled'}>${i}${txt}</button>`;
    const enc = `<span class="al-hr">${t.lle ? 'Llegada' : 'Salida'} ${t.hora}</span><span class="al-su">${esc(t.carro)} · ${plural(n, 'persona', 'personas')}${t.enCurso ? '<span class="al-ec">En curso</span>' : ''}</span>`;
    const tel = t.modo === 'drv' ? t.drv : t.modo === 'deleg' ? t.deleg : null;
    const llamar = tel && tel.phone ? `<a class="al-lk1" href="${esc(M.telHref(tel.phone))}">Llamar a ${esc(primero(tel.name))}</a>` : '';
    const quien = t.hecha || t.bloqueada ? `<div class="al-s">¿Quién la hace?</div>${filaQ('disabled', (tel ? primero(tel.name) : '—')[0], tel ? tel.name : 'Sin conductor', { tx: t.hecha ? 'Ya terminó' : 'Va en camino' }, false)}`
      : `<div class="al-s">¿Quién la hace?${llamar}</div>${t.modo === 'espera' ? '<p class="al-gs">En espera: el sistema la reparte cuando el vuelo confirme la hora.</p>' : t.modo === 'tomar' ? '<p class="al-gs">La ven los conductores del turno para tomarla.</p>' : ''}${conductoresHTML(t)}`;
    const acc = t.edita ? `<div class="al-ac">${bot('hora', 'Cambiar hora', I.reloj, t.horaOk)}${bot('del', 'Delegar', I.ir, t.delegaOk)}</div>${panel && st.pan.k !== 'cond' ? panelHTML(t) : ''}` : '';
    const canc = t.edita && viva() && conApi('adminCancelReservation') ? t.gente.filter((p) => p.rid && !p.guest && !p.listo).map((p) => ({ rid: p.rid, nm: p.n })) : [];
    $('.al-in', det).innerHTML = enc + (t.rojos.length || t.gris ? `<div class="al-avs">${rojosHTML(t)}</div>` : '') + sugHTML(t) + (viva() ? quien + acc : '')
      + `<div class="al-s">Recorrido</div><div>${recorridoHTML(t)}</div>${canc.length ? `<button type="button" class="al-x" data-act="cancelarfila" data-g="${esc(JSON.stringify(canc))}">Cancelar traslado</button>` : ''}`;
    ta.scrollTop = y;
    if (!dash && st.lat === 'det') verMapa(t);
  }
  function verMapa(t) {
    const stops = t.gente.map((p) => ({ crewId: p.crewId, time: p.min == null ? p.hora : p.min, p: p.p, n: p.n, lugar: p.zona })).filter((s) => s.p);
    const k = t.id + '|' + t.lle + '|' + stops.map((s) => `${s.crewId}${s.p.lat},${s.p.lng}@${s.time}`).join(';');
    el.mapwrap.hidden = !stops.length;
    if (!stops.length || st.mapa === k) return;   // sin cambios no se rehace (parpadearía)
    st.mapa = k;
    M.dibujarMapa({ type: t.lle ? 'llegada' : 'salida', stops }, { borde: true });
  }
  function sugHTML(t) {
    const s = t.k === 'tab' && t.f.status === 'risk' && t.horaOk ? M.sugerencia(t.r) : null; if (!s) return '';
    const n = primero((M.aux(s.crewId) || {}).n), d = st.ts.get(s.to);
    return `<div class="al-sg1"><span>Si pasas a <b>${esc(n)}</b> a la de ${d ? d.hora : esc(s.vehicle)}, las dos vueltas llegan a tiempo.</span><button type="button" class="al-b" data-al="sug" data-crew="${esc(s.crewId)}" data-to="${esc(s.to)}">Pasarla</button></div>`.replace('Pasarla', 'Pasar a ' + esc(n));
  }
  function recorridoHTML(t) {
    const fila = (nu, cls, tit, abajo, hora, extra, mas) => `<div class="al-r"><span class="al-nu${cls}">${nu}</span><span class="al-n1"><b>${tit}</b>${abajo ? `<span class="al-g">${abajo}</span>` : ''}${extra || ''}</span><time>${hora == null || !isFinite(hora) ? '' : hhmm(hora)}</time>${mas || ''}</div>`;
    // Mismo número que en el mapa: dos personas del mismo conjunto son una parada.
    const nums = new Map();
    const gente = t.gente.map((p, i) => {
      const kp = p.p ? (+p.p.lat).toFixed(5) + ',' + (+p.p.lng).toFixed(5) : null;
      if (kp && !nums.has(kp)) nums.set(kp, nums.size + 1);
      const lug = [p.zona, p.sector].filter(Boolean).join(' · ');
      const abajo = t.lle
        ? [esc(lug), esc(p.de)].filter(Boolean).join(' · ') + (p.vtxt ? ` · <span class="${p.vmal ? 'al-mal' : 'al-bi'}">${esc(p.vtxt)}</span>` : '') + (p.era != null ? `, era ${hhmm(p.era)}` : '')
        : [esc(lug), p.pres != null ? 'presentación ' + hhmm(p.pres) : p.guest ? 'sin cuenta' : '', esc(p.res || '')].filter(Boolean).join(' · ') + (p.tarde ? `<br><span class="al-mal">llega ${dur(p.tarde)} tarde</span>` : '');
      const ab = st.mover && st.mover.id === p.crewId && p.mueve, c = t.hecha ? null : cambio(p);
      const tel = p.tel ? `<a href="${esc(M.telHref(p.tel))}" aria-label="Llamar a ${esc(p.n)}">Llamar</a>` : `<button type="button" disabled title="No tiene teléfono registrado">Llamar</button>`;
      const datos = p.profileId && typeof window.openEditarDatos === 'function' ? `<button type="button" data-al="datos" data-i="${i}" aria-label="Datos de ${esc(p.n)}">Datos</button>` : '';
      const mv = p.listo ? '<button type="button" disabled>Ya recogido</button>' : p.mueve ? `<button type="button" data-al="mover" data-i="${i}" data-fk="m:${i}" aria-expanded="${!!ab}" aria-label="Mover a ${esc(p.n)}">Mover</button>` : '';
      return fila(kp ? nums.get(kp) : '<span title="Sin ubicar en el mapa">–</span>', t.lle ? ' al-l' : '', esc(p.n), abajo + (c ? `<br><span class="al-cam1">${cambioTxt(c)} · ${esc(window.RendioCambios.cuando(c.at))}</span>` : ''), p.min, `<span class="al-bt">${tel}${datos}${mv}</span>`, ab ? moverHTML(t, p) : '');
    }).join('');
    if (t.lle) {
      const vs = t.gente.map((p) => p.hora).filter((x) => x != null), u = vs.length ? Math.max(...vs) : null, w = t.r && t.r.wait;
      return fila(I.avion, ' al-j', 'Sale de JMC', (u == null ? '' : `${vs.length > 1 ? 'el último aterriza' : 'aterriza'} ${hhmm(u)}`) + (w ? ` · <span class="${w > M.LLE_ESPERA_LARGA ? 'al-mal' : ''}">espera ${dur(w)}</span>` : ''), t.sale) + gente;
    }
    const mal = t.gente.some((p) => p.tarde), uno = t.gente.length === 1, h = t.gente.length && t.gente.every((p) => p.res && p.res === t.gente[0].res) ? t.gente[0].res : '';
    if (t.debe == null) return gente;
    return gente + fila(I.avion, ' al-j', t.k === 'tab' ? (h ? 'Llega a ' + esc(h) : 'Llega a JMC') : 'Deben estar en JMC',
      t.k === 'tab' ? `${uno ? 'Debe' : 'Deben'} estar ${hhmm(t.debe)}${mal ? '' : ' · <span class="al-bi">a tiempo</span>'}` : (mal ? '' : '<span class="al-bi">a tiempo</span>'), t.llega);
  }
  // «Mover»: lo mismo que arrastrar, para quien prefiere tocar. Y lo demás que se
  // puede hacer con UNA persona (antes, dentro de la misma hoja).
  function moverHTML(t, p) {
    const o = { de: t, per: p }, op = [];
    destinos(o).forEach((d) => op.push({ d, e: efecto(o, d) }));
    // Primero las que alcanzan; después, las más cercanas en hora.
    const cerca = op.sort((a, b) => !!a.e.mal - !!b.e.mal || Math.abs(a.d.orden - t.orden) - Math.abs(b.d.orden - t.orden));
    const ver = (st.todas ? cerca : cerca.slice(0, 4)).sort((a, b) => a.d.orden - b.d.orden);
    const n = primero(p.n), quien = (d) => (d.modo === 'drv' ? corto(d.drv.name) : d.modo === 'deleg' ? 'delegada' : d.modo === 'sin' ? 'sin conductor' : d.modo === 'espera' ? 'en espera' : 'para tomar');
    let h = `<span class="al-g">Pasar a ${esc(n)} a:</span>` + (ver.length ? ver.map(({ d, e }) => `<button type="button" data-al="moveto" data-to="${esc(d.id)}"><span><b>${d.hora}</b> ${esc(quien(d))}</span><small class="${e.mal ? 'al-mal' : 'al-bi'}">${esc(e.corto)}</small></button>`).join('') : `<span class="al-pr al-g">No hay otra ${t.lle ? 'llegada' : 'salida'} con cupo.</span>`);
    if (!st.todas && cerca.length > ver.length) h += '<button type="button" class="al-lk1" data-al="todas">Ver todas las vueltas con cupo</button>';
    const li1 = [];
    if (t.k === 'tab' && t.gente.length > 1) li1.push(`<button type="button" class="al-lk1" data-al="sola">Pasarla a una vuelta sola</button>`.replace('Pasarla', 'Pasar a ' + esc(n)));
    if (t.k === 'tab') li1.push('<button type="button" class="al-lk1" data-al="fuera">Dejar sin carro</button>');
    let cp = ''; try { const a = t.k === 'tab' ? M.aux(p.crewId) : t.k === 'peg' ? M.auxPegada(p.rid) : (rt.rv2AuxSolas || {})[p.rid]; cp = a && p.rid && !p.guest ? M.optCambiarPedido(a, p.rid, p.n) : ''; } catch (_) { cp = ''; }
    if (cp) li1.push(`<button type="button" class="al-lk1" data-act="cambiarpedido" data-rid="${esc(p.rid)}" data-nm="${esc(p.n)}">Cambiar la hora o el vuelo que pidió</button>`);
    if (p.rid && !p.guest && conApi('adminCancelReservation')) li1.push(`<button type="button" class="al-lk1 al-mal" data-act="cancelartras" data-rid="${esc(p.rid)}" data-nm="${esc(p.n)}">Cancelar su traslado</button>`);
    return `<div class="al-ds">${h}${li1.length ? `<div class="al-pf">${li1.join('')}</div>` : ''}</div>`;
  }

  /* =====================================================================
     5. PASAR A ALGUIEN DE VUELTA (arrastrando o con «Mover»)
     ===================================================================== */
  const raDe = (t) => M.raDeFila({ dataset: t.k === 'tab' ? { id: t.id } : t.k === 'peg' ? { julian: t.ra } : { sola: t.ra } });
  // o: { de: tarjeta, per: persona }. Las vueltas que la pueden recibir, por el motor.
  function destinos(o) {
    const { de, per } = o, tab = de.k === 'tab' || de.k === 'sinv', from = de.k === 'tab' ? de.id : null;
    const fuera = M.pasable() && !!per.rid && !per.guest && (de.k === 'tab' ? !!de.ra : de.k !== 'sinv');
    return [...st.ts.values()].filter((t) => {
      if (t.k === 'sinv' || t.id === de.id || t.lle !== de.lle || t.hecha) return false;
      if (tab && t.k === 'tab') return M.puedeRecibir(t.id, per.crewId, from) && M.finFila(t.f) !== 'sinmarcar';
      if (!fuera) return false;
      const d = raDe(t); return !!d && d.ra !== de.ra;
    });
  }
  // Qué pasaría, dicho ANTES de soltar. Dentro del tablero lo simula el motor; hacia
  // o desde una suelta (no tiene recorrido simulado) se compara con lo que se sabe.
  function efecto(o, t, pos) {
    const { de, per } = o, n = primero(per.n), from = de.k === 'tab' ? de.id : null;
    const di = (mal, corto) => ({ mal, corto, tx: `${n} ${corto}` });
    try {
      if (t.k === 'tab' && (de.k === 'tab' || de.k === 'sinv')) {
        const s = M.simular(per.crewId, from, t.id, pos), p = M.pillDe(s);
        if (p.s === 'ok') return di(false, `alcanza · ${t.lle ? 'en casa' : 'recogida'} ${hhmm(s.pickup)}`);
        if (s.dst && !s.choque && s.dst.margin != null && s.dst.margin < 0) {
          const suya = per.pres == null ? 0 : Math.round(s.dst.arrival + M.BUF() - M.cerca(per.pres, s.dst.arrival));
          return suya > 0 ? di(true, `llegaría ${dur(suya)} tarde`) : { mal: true, corto: `la vuelta llegaría ${dur(-s.dst.margin)} tarde`, tx: `La vuelta llegaría ${dur(-s.dst.margin)} tarde` };
        }
        return { mal: true, corto: p.txt, tx: p.txt.charAt(0).toUpperCase() + p.txt.slice(1) };
      }
      if (!t.lle) {
        const llega = t.k === 'tab' ? t.llega + M.BUF() : t.debe, x = per.pres == null || llega == null ? null : Math.round(llega - M.cerca(per.pres, llega));
        return x == null ? { corto: 'se guarda ya', tx: `Pasar a ${n} aquí` } : x > 0 ? di(true, `llegaría ${dur(x)} tarde`) : di(false, 'alcanza');
      }
      if (per.hora == null) return { corto: 'se guarda ya', tx: `Pasar a ${n} aquí` };
      const e = Math.round(t.sale - M.cerca(per.hora, t.sale));
      return e < 0 ? di(true, `aterriza ${dur(-e)} después de que sale el carro`) : e > 45 ? di(true, `esperaría ${dur(e)}`) : di(false, 'alcanza');
    } catch (_) { return { corto: '', tx: `Pasar a ${n} aquí` }; }
  }
  async function pasar(o, t, e, pos) {
    const { de, per } = o, deRa = de.ra || null, quedan = de.gente.length > 1;
    st.pan = null; st.mover = null; st.todas = false; st.sel = t.id;
    let r;
    if (t.k === 'tab' && (de.k === 'tab' || de.k === 'sinv')) r = M.moveCrew(per.crewId, de.k === 'tab' ? de.id : null, t.id, e && e.corto, pos);
    else { const d = raDe(t); if (d && per.rid) r = M.doPasar(per.rid, d.ra, per.n); }
    const ok = r && typeof r.then === 'function' ? await r : undefined;
    // Lo que se guardó ya se deshace por el mismo camino: pasándola de vuelta (si su vuelta sigue).
    if (ok === true && deRa && quedan) conDeshacer(() => M.doPasar(per.rid, deRa, per.n, true));
  }
  function conDeshacer(fn) {
    if (!el.toast || el.toast.hidden || $('button', el.toast)) return;
    const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Deshacer';
    b.addEventListener('click', () => { el.toast.hidden = true; fn(); });
    el.toast.appendChild(b);
  }

  // ── Arrastrar ──────────────────────────────────────────────────────────────
  // Con el mouse, al mover. Con el dedo, del agarre al instante, o dejando el dedo
  // quieto un momento en la tarjetica (si lo mueve antes, está desplazando la lista).
  let D = null;
  // 28-dic-2026: en una salida queda en el puesto donde se suelta (una raya lo muestra), y
  // también se cambia de puesto dentro de su misma vuelta. Soltarla sobre la hora o los
  // botones de otra vuelta, sin apuntar a un puesto, es como antes: lo escoge el recorrido.
  const conPuesto = (t) => t.k === 'tab' && !t.lle && t.horaOk;
  function puestoEn(c) {
    const t = st.ts.get(c.dataset.k), pp = $('.al-pp', c);
    if (!t || !pp || !conPuesto(t) || !['tab', 'sinv'].includes(D.o.de.k)) return null;
    const r = pp.getBoundingClientRect(); if (D.py < r.top - 8 || D.py > r.bottom + 8) return null;
    const l = $$('.al-pe', pp).filter((z) => z !== D.el);
    let i = l.findIndex((z) => { const q = z.getBoundingClientRect(); return D.py < q.top + q.height / 2; });
    if (i < 0) i = l.length;
    return { i, en: l[i] || l[l.length - 1], fin: i === l.length };
  }
  const scroller = () => (celu() ? (document.getElementById('app-main') || document.scrollingElement) : li);
  function arranca() {
    const e = D.el, t = st.ts.get(e.dataset.v), per = t && t.gente[+e.dataset.i];
    if (!per || !per.mueve || st.guardando) { fin(false); return; }
    const r = e.getBoundingClientRect();
    Object.assign(D, { on: true, dx: D.x - r.left, dy: D.y - r.top, o: { de: t, per }, ef: new Map() });
    ui.drag = { al: true }; ui.dragAt = Date.now();   // el refresco del minuto espera a que suelte
    D.gh = e.cloneNode(true); D.gh.className = 'al-pe al-gho'; D.gh.style.width = r.width + 'px';
    D.et = document.createElement('span'); D.et.className = 'al-eti'; D.gh.append(D.et);
    caja.append(D.gh); e.classList.add('al-sale'); caja.classList.add('al-arr');
    const si = new Set(destinos(D.o).map((x) => x.id));
    $$('.al-v', li).forEach((c) => { const k = c.dataset.k; if (k !== t.id) c.classList.add(si.has(k) ? 'al-si' : 'al-nop'); else if (conPuesto(t) && t.gente.length > 1) c.classList.add('al-si'); });
    mueve(D.x, D.y);
  }
  // Qué tarjeta hay debajo AHORA. Se mira al mover, mientras la lista se desplaza sola
  // y al soltar: con el dedo quieto en el borde, las tarjetas pasan por debajo y la
  // de hace un momento ya no es la que se ve.
  function apunta() {
    ui.dragAt = D.vi = Date.now();
    const bajo = document.elementFromPoint(D.px, D.py); let c = bajo && bajo.closest('.al-v.al-si');
    const q = c ? puestoEn(c) : null;
    if (c && c.dataset.k === D.o.de.id && (!q || q.i === D.o.de.gente.indexOf(D.o.per))) c = null;   // su propio puesto: no cambia nada
    const pos = c && q ? q.i : null;
    if (c === D.c && pos === D.pos) return;
    if (D.c) D.c.classList.remove('al-en');
    $$('.al-ins,.al-insf', li).forEach((z) => z.classList.remove('al-ins', 'al-insf'));
    D.c = c; D.pos = pos;
    if (c) {
      c.classList.add('al-en');
      if (q && q.en) q.en.classList.add(q.fin ? 'al-insf' : 'al-ins');
      const t = st.ts.get(c.dataset.k), k = c.dataset.k + '#' + pos; if (!D.ef.has(k)) D.ef.set(k, efecto(D.o, t, pos));
      D.gsig = t.gente.map((p) => p.crewId).join(',');
      D.et.textContent = (pos == null ? '' : `Puesto ${pos + 1} · `) + D.ef.get(k).tx; D.et.classList.toggle('al-mal', !!D.ef.get(k).mal);
    } else D.et.textContent = '';
    // Que la etiqueta no se salga por la derecha en el celular.
    D.et.style.left = '10px';
    const w = D.et.getBoundingClientRect(); if (w.right > window.innerWidth - 8) D.et.style.left = (10 - (w.right - window.innerWidth + 8)) + 'px';
  }
  function mueve(x, y) {
    D.px = x; D.py = y;
    D.gh.style.transform = `translate(${x - D.dx}px,${y - D.dy}px) rotate(-1.2deg)`;
    apunta();
    const top = celu() ? 110 : li.getBoundingClientRect().top + 40;
    D.vy = y > window.innerHeight - 110 ? 9 : y < top ? -9 : 0;
    if (D.vy && !D.ra) { const f = () => { if (!D || !D.vy) { if (D) D.ra = 0; return; } scroller().scrollTop += D.vy; apunta(); D.ra = requestAnimationFrame(f); }; D.ra = requestAnimationFrame(f); }
  }
  function fin(ok) {
    if (!D) return;
    clearTimeout(D.t);
    if (ok && D.on) apunta();
    const x = D; D = null;
    if (!x.on) { if (st.pend) setTimeout(alDia, 0); return; }   // después del clic, que abre la tarjeta
    st.nada = Date.now() + 250;   // soltar no es tocar: que no se abra la tarjeta
    if (x.ra) cancelAnimationFrame(x.ra);
    x.gh.remove(); caja.classList.remove('al-arr'); ui.drag = null;
    $$('.al-si,.al-nop,.al-en,.al-ins,.al-insf', li).forEach((z) => z.classList.remove('al-si', 'al-nop', 'al-en', 'al-ins', 'al-insf'));
    $$('.al-sale', li).forEach((z) => z.classList.remove('al-sale'));
    const k = ok && x.c ? x.c.dataset.k : null;
    if (st.pend) {
      alDia(); if (!k) return;
      // Cambió algo mientras la llevaba: solo se pasa si las dos vueltas siguen igual de disponibles.
      const de = st.ts.get(x.o.de.id), q = x.o.per, per = de && de.gente.find((p) => p.mueve && p.crewId === q.crewId && p.rid === q.rid);
      const o = per && { de, per }, t = o && (k === de.id ? (conPuesto(de) ? de : null) : destinos(o).find((z) => z.id === k));
      // El puesto solo vale si en esa vuelta sigue la misma gente.
      const igual = t && t.gente.map((p) => p.crewId).join(',') === x.gsig, pos = igual ? x.pos : null;
      if (t && (igual || k !== de.id)) pasar(o, t, efecto(o, t, pos), pos); else M.toast('La lista cambió mientras la movías. Mírala y vuelve a intentarlo.');
      return;
    }
    if (k) pasar(x.o, st.ts.get(k), x.ef.get(k + '#' + x.pos), x.pos);
  }
  function alDia() { if (st.pend && !D && st.montada) { st.pend = false; lista(); detalle(); barra(); } }
  function atarArrastre() {
    li.addEventListener('pointerdown', (e) => {
      const p = e.target.closest('.al-pe'); if (!p || e.button || D || p.classList.contains('al-fijo')) return;
      D = { el: p, x: e.clientX, y: e.clientY, id: e.pointerId, dedo: e.pointerType !== 'mouse', vi: Date.now() };
      if (D.dedo) { if (e.target.closest('.al-gr')) arranca(); else D.t = setTimeout(() => { if (D && !D.on) arranca(); }, 280); }
    });
    window.addEventListener('pointermove', (e) => {
      if (!D || e.pointerId !== D.id) return;
      if (!D.dedo && !e.buttons) { fin(false); return; }   // soltó fuera de la ventana
      const l = Math.hypot(e.clientX - D.x, e.clientY - D.y);
      if (!D.on) { if (D.dedo) { if (l > 9) fin(false); return; } if (l < 5) return; arranca(); if (!D) return; }
      mueve(e.clientX, e.clientY);
    });
    window.addEventListener('pointerup', (e) => { if (D && e.pointerId === D.id) fin(true); });
    window.addEventListener('pointercancel', (e) => { if (D && e.pointerId === D.id) fin(false); });
    document.addEventListener('touchmove', (e) => { if (D && D.on) e.preventDefault(); }, { passive: false });
    li.addEventListener('contextmenu', (e) => { if (e.target.closest('.al-pe')) e.preventDefault(); });
    li.addEventListener('dragstart', (e) => e.preventDefault());
  }

  /* =====================================================================
     6. LA BARRA, «MÁS» Y LA PRERUTA
     ===================================================================== */
  function barra() {
    if (!listo()) return;
    const dia = (ui.cargando && ui.diaPedido) || rt.day || ui.dia, b = $('#al-dia');
    b.textContent = diaLargo(dia);
    b.title = M.publicado() && !ui.cargando ? (M.conCambios() ? 'Publicado, con cambios sin publicar' : 'Este es el plan que ya tienen los conductores') : '';
    const pub = M.diaPublicado(), camb = M.conCambios(), can = viva() && M.hayVueltas() && !ui.publicando;
    const txt = ui.publicando ? 'Publicando…' : pub && !camb && can ? 'Publicado' : pub && can ? 'Publicar cambios' : 'Publicar';
    $$('.al-pu', caja).forEach((x) => { x.textContent = txt; x.disabled = !can; x.classList.toggle('al-ya', txt === 'Publicado'); });
    const B = borrador();
    $$('[data-al="pre"].al-bp', caja).forEach((x) => x.classList.toggle('al-nu1', !!B && B.nuevo && !M.diaPublicado()));
    const cam = $('#rv2-cambios'), bad = cam && $('.rv2-badge', cam);
    $('[data-al="mas"]', caja).classList.toggle('al-nu1', !!(bad && !bad.hidden && !cam.hidden));
    const peg = !!(ui.manual && ui.manual.vueltas.length);
    $('#al-quitar').hidden = !peg;
    if (peg) $('#al-quitar').toggleAttribute('data-mixto', false), $('#al-quitar').setAttribute('data-mixto', ui.manual.mixto ? '1' : '0');
    const n = M.D && viva() ? [...st.ts.values()].filter((t) => t.k !== 'sinv') : [];
    const total = n.reduce((s, t) => s + t.gente.length, 0), sin = (rt.pool || []).length;
    $('#al-cuenta').textContent = viva() && !ui.q ? `${plural(n.length, 'vuelta', 'vueltas')} · ${plural(total, 'persona', 'personas')}${sin ? ` · ${sin} sin vuelta` : ''}` : '';
    leerBorrador();
  }
  // ¿Hay un borrador del optimizador para este día? (0192). Prende el puntico de
  // PreRuta y lo dice cuando la lista está vacía. No lo pasa a la lista: eso lo hace el jefe.
  const bor = { dia: null, fila: null, t: 0 };
  const visto = (id) => { try { if (id) localStorage.setItem('rendio.preruta.vista', String(id)); return localStorage.getItem('rendio.preruta.vista'); } catch (_) { return null; } };
  const hora12 = (hm) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(hm || '')); if (!m) return ''; const h = +m[1]; return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'a. m.' : 'p. m.'}`; };
  function borrador() {
    const f = bor.dia === (rt.day || ui.dia) ? bor.fila : null; if (!f) return null;
    return { id: f.id, hora: hora12(f.slot) || hora12(new Date(f.created_at).toLocaleTimeString('en-GB', { timeZone: 'America/Bogota' })), nuevo: visto() !== String(f.id) };
  }
  async function leerBorrador() {
    const dia = rt.day; if (!dia || ui.cargando || !conApi('listPrerutas') || (bor.dia === dia && Date.now() - bor.t < 300000)) return;
    if (bor.dia !== dia) bor.fila = null;
    bor.dia = dia; bor.t = Date.now();
    try { bor.fila = ((await Api.listPrerutas(dia)) || []).find((f) => f.estado === 'ok' && f.texto) || null; } catch (_) { /* sin borrador */ }
    if (rt.day !== dia || !st.montada) return;
    barra(); if (!st.ts.size && !ui.cargando) lista();
  }

  // El lado derecho (pantalla completa en el celular): detalle · PreRuta · Más.
  function lado(q, abrir = true) {
    st.lat = q; ta.classList.toggle('al-ab', abrir);
    if (q !== 'det') { st.pan = null; st.mover = null; }
    lista(); detalle(); ta.scrollTop = 0;
    if (q === 'det' && (!celu() || abrir)) setTimeout(M.refrescarMapa, 30);
  }
  function cerrar() {
    const RW = window.RendioWhatsApp;
    if (st.lat === 'pre' && RW) { try { RW.cerrar(); } catch (_) { /* */ } }
    const k = st.sel; st.mover = null; if (st.pan && st.pan.d === 'ta') st.pan = null;
    lado('det', false);
    if (celu() && k) { const f = $$('.al-v', li).find((x) => x.dataset.k === k); if (f) f.focus({ preventScroll: true }); }
  }
  // La PreRuta es la de siempre (admin-whatsapp.js: el texto, editar, copiar, pasar):
  // aquí solo se aloja a la derecha en vez de encima de todo.
  function hospedar() {
    const o = document.getElementById('rwa-ovl'); if (!o || !listo()) return;
    if (o.parentNode !== pre) {
      pre.appendChild(o); o.classList.add('al-rwa');
      if (!o.__al) { o.__al = true; new MutationObserver(() => { if (st.montada && st.lat === 'pre' && !o.classList.contains('show')) lado('det', false); }).observe(o, { attributes: true, attributeFilter: ['class'] }); }
    }
    const b = borrador(); if (b) visto(b.id);
    lado('pre'); barra();
  }
  (function envolverPre() {
    const RW = window.RendioWhatsApp; if (!RW || typeof RW.abrir !== 'function') return;
    const abrir = RW.abrir;
    RW.abrir = function (o) {
      const r = abrir.apply(this, arguments);
      if (!activa()) return r;
      hospedar();
      // El aviso de la noche habla de mañana: se abre ese día, para que «Pasar a la
      // lista» quede a la mano (si no hay nada sin publicar que se pudiera perder).
      const d = o && typeof o === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(o.dia || '') ? o.dia : null;
      if (d && d !== rt.day && !M.cambiosPropios()) Promise.resolve(M.cargarDia(d)).then(() => { if (rt.day === d && st.lat === 'pre') { abrir.call(RW, o); hospedar(); } }).catch(() => {});
      return r;
    };
  })();
  function irA(k) {
    if (k === 'avisos') { lado('mas'); return M.abrirAvisos(true); }
    const t = [...st.ts.values()].filter((x) => (k === 'unrouted' ? x.k === 'sinv' : k === 'nodriver' ? x.modo === 'sin' && !x.hecha : false)).sort((a, b) => a.orden - b.orden)[0];
    if (!t) return irA('avisos');
    if (st.lat !== 'det') cerrar();   // en el celular «Más» tapa la lista
    if (t.k !== 'sinv') { st.sel = t.id; st.lat = 'det'; st.pan = { id: t.id, k: 'cond', d: 'li' }; pinta(); }
    aLaVista(t.id);
  }
  function aLaVista(id) { const f = $$('.al-v', li).find((x) => x.dataset.k === id); if (f && f.scrollIntoView) f.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  // Lo llama el motor (una vuelta de «Avisos», un enlace, «Mover»).
  function abrir(id, o = {}) {
    if (!listo()) return;
    if (!st.ts.has(id) && ui.q) { ui.q = ''; el.q.value = ''; lista(); }
    if (!st.ts.has(id)) return;
    st.sel = id; st.pan = null; st.pick = null; st.otros = false; st.todas = false; st.mover = o.crew ? { id: o.crew } : null;
    lado('det', o.open !== false || ta.classList.contains('al-ab'));
    if (!celu()) aLaVista(id);
  }

  /* =====================================================================
     7. MONTAR, MEDIR Y EVENTOS
     ===================================================================== */
  function pinta() {
    const a = document.activeElement, fk = a && a.closest && a.closest('.al') ? a.getAttribute('data-fk') : null;
    const d = a && a.closest && a.closest('.al-ta') ? ta : li;
    lista(); detalle(); barra();
    if (fk) foco(fk, d);
  }
  function foco(fk, d) { const x = $$('[data-fk]', d || caja).find((z) => z.getAttribute('data-fk') === fk); if (x && x !== document.activeElement) { try { x.focus({ preventScroll: true }); } catch (_) { x.focus(); } } }
  function mudar(n, a) { if (!n) return; const s = document.createComment('al'); n.parentNode.insertBefore(s, n); sitios.push([n, s]); a.appendChild(n); }
  function listo() { if (st.montada) return true; if (!root() || !el.list || !activa()) return false; montar(); return true; }
  function montar() {
    const r = root(); st.montada = true;
    caja = document.createElement('div'); caja.className = 'al'; caja.id = 'al';
    caja.innerHTML = `<div class="al-bar"><div class="al-dn"><button type="button" class="al-ic" data-act="nav" data-dir="-1" aria-label="Día anterior">${I.izq}</button><b id="al-dia" aria-live="polite">—</b><button type="button" class="al-ic" data-act="nav" data-dir="1" aria-label="Día siguiente">${I.der}</button></div>`
      + `<button type="button" class="al-ic al-lu" data-al="lupa" aria-label="Buscar" aria-expanded="false">${I.lupa}</button><label class="al-bu">${I.lupa}</label>`
      + `<button type="button" class="al-b al-bw al-bp" data-al="pre">${I.wa}PreRuta</button><button type="button" class="al-b" data-al="pegar">${I.pegar}Pegar ruta</button>`
      + `<button type="button" class="al-b al-mb" data-al="mas" aria-label="Más">${I.puntos}<span>Más</span></button><button type="button" class="al-b al-o al-pu" data-al="publicar">Publicar</button></div>`
      + '<div class="al-cu"><div class="al-li" id="al-li"></div><aside class="al-ta" id="al-ta" aria-label="Detalle de la vuelta">'
      + `<button type="button" class="al-ic al-cx" data-al="cerrar" aria-label="Cerrar">${I.x}</button>`
      + '<div class="al-det"><div class="al-mapa"></div><div class="al-in"></div></div><div class="al-pre" hidden></div>'
      + `<div class="al-mas" hidden><div class="al-in"><span class="al-hr">Más</span><span class="al-su" id="al-cuenta"></span><div class="al-acc"><button type="button" class="al-mq" id="al-quitar" data-rj-dia="quitar" hidden>${I.quitar}<span>Quitar la ruta pegada</span></button></div></div></div>`
      + '</aside></div><div class="al-pie"><button type="button" class="al-b al-o al-pu" data-al="publicar">Publicar</button></div>';
    r.appendChild(caja); r.classList.add('al-on');
    li = $('#al-li'); ta = $('#al-ta'); det = $('.al-det', ta); mas = $('.al-mas', ta); pre = $('.al-pre', ta);
    // Las piezas de la pantalla de antes se MUDAN (no se copian): conservan sus
    // manejadores y el motor las sigue pintando donde estén.
    mudar(el.q, $('.al-bu', caja)); el.q.dataset.ph = el.q.placeholder; el.q.placeholder = 'Buscar';
    mudar(el.mapwrap, $('.al-mapa', det));
    const acc = $('.al-acc', mas), q = $('#al-quitar');
    ['#rv2-cambios', '#rv2-xlsx', '#rv2-reopt', '#rv2-enrutar', '#rv2-espera'].forEach((s) => { const n = $(s); if (n) { mudar(n, acc); n.classList.add('al-mq'); } });
    const xl = $('#rv2-xlsx'); if (xl && !$('.al-tx', xl)) { const s = document.createElement('span'); s.className = 'al-tx'; s.textContent = 'Excel del día'; xl.appendChild(s); }
    const cs = $('#rv2-cambios > span:not(.rv2-badge)'); if (cs) { cs.dataset.al0 = cs.textContent; cs.textContent = 'Cambios de los tripulantes'; }
    const en = $('#rv2-enrutar > span'); if (en) { en.dataset.al0 = en.textContent; en.textContent = 'Repartir los conductores'; }
    acc.appendChild(q);
    [el.avisos, el.drivers, el.entregas].forEach((n) => mudar(n, $('.al-in', mas)));
    const cam = $('#rv2-cambios .rv2-badge'); if (cam) { st.obs = new MutationObserver(() => barra()); st.obs.observe(cam, { attributes: true, attributeFilter: ['hidden'] }); }
    atarArrastre();
    caja.addEventListener('click', onClick);
    caja.addEventListener('input', onInput);
    caja.addEventListener('change', onChange);
    caja.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.key === 'Enter' && e.target.dataset && e.target.dataset.al === 'horain') { e.preventDefault(); onChange(e); foco('horaok'); return; }
      if (e.target.classList.contains('al-v')) { e.preventDefault(); tocar(e.target); }
    });
    medir(true);
  }
  function desmontar() {
    st.montada = false;
    if (st.obs) st.obs.disconnect();
    const o = document.getElementById('rwa-ovl'); if (o && caja.contains(o)) { o.classList.remove('al-rwa', 'show'); document.body.appendChild(o); }
    sitios.splice(0).forEach(([n, s]) => { n.classList.remove('al-mq'); s.replaceWith(n); });
    const xt = $('#rv2-xlsx .al-tx'); if (xt) xt.remove();
    $$('[data-al0]').forEach((x) => { x.textContent = x.dataset.al0; delete x.dataset.al0; });
    if (el.q.dataset.ph) el.q.placeholder = el.q.dataset.ph;
    root().classList.remove('al-on'); delete root().dataset.alw; caja.remove(); st.mapa = ''; st.lat = 'det'; st.dia = null;
  }
  // El ancho REAL que queda para la pantalla (con el menú abierto o plegado), no el
  // de la ventana: 'ancho' (una fila por tarjeta), 'medio' (apilada, con el lado) o 'celu'.
  function medir(primera) {
    if (!st.montada) { listo(); return; }
    const r = root(), C = r.clientWidth, a = !C ? 'ancho' : C >= 1130 ? 'ancho' : C >= 820 ? 'medio' : 'celu';
    r.style.setProperty('--al-izq', Math.round(r.getBoundingClientRect().left) + 'px');
    if (a === st.ancho) return;
    st.ancho = a; r.dataset.alw = a;
    if (!primera) { if (a !== 'celu') ta.classList.remove('al-ab'); st.mapa = ''; pinta(); }
  }
  const soltar = () => { if (D) fin(false); };
  // `rato` = lleva más de un minuto sin tocar la pantalla: un panel que solo se dejó abierto ya no frena;
  // donde se escribe (la hora, a quién se delega) sí, para no borrar lo escrito.
  const ocupado = (rato) => !!(st.montada && (st.guardando || (D && D.on) || (st.pan && (!rato || st.pan.k !== 'cond')) || (!rato && (st.pick || st.mover))));
  // 30-dic-2026 · El día se releyó solo (ponerAlDia, admin-rutas-v2.js): la tarjeta abierta sigue siendo la MISMA
  // vuelta aunque su lugar en el carro haya cambiado, y la lista no salta: lo primero que se veía queda donde estaba.
  function ancla() {
    if (!st.montada || !li) return null;
    const t = st.sel && st.ts.get(st.sel), borde = celu() ? 0 : li.getBoundingClientRect().top;
    const f = $$('.al-v', li).find((x) => x.getBoundingClientRect().bottom > borde + 4), tf = f && st.ts.get(f.dataset.k);
    return { sel: st.sel, ra: (t && t.ra) || null, f: tf ? { id: tf.id, ra: tf.ra || null, y: f.getBoundingClientRect().top } : null };
  }
  function volverA(a, deRa) {
    if (!a || !st.montada) return () => {};
    const id = (x) => (x.ra && deRa(x.ra)) || x.id;
    if (a.sel) st.sel = id({ id: a.sel, ra: a.ra });
    st.pan = null; st.pick = null; st.mover = null;
    return () => {
      const f = a.f && $$('.al-v', li).find((x) => x.dataset.k === id(a.f)), d = f ? f.getBoundingClientRect().top - a.f.y : 0;
      if (Math.abs(d) > 1) scroller().scrollTop += d;
    };
  }

  function tocar(f) {
    const t = st.ts.get(f.dataset.k); if (!t) return;
    if (t.k === 'sinv') return M.openMove(t.crewId);
    st.sel = t.id; st.pan = null; st.pick = null; st.mover = null; st.otros = false;
    lado('det');
  }
  function onClick(e) {
    if (Date.now() < st.nada) { e.stopPropagation(); e.preventDefault(); return; }
    const c = (s) => e.target.closest(s), b = c('[data-al]');
    if (c('[data-act]') || c('[data-rj-deleg]') || c('[data-rj-dia]')) {
      // Lo atiende el motor. En el celular, lo que abre una hoja sobre «Más» la deja debajo.
      return;
    }
    if (!b) {
      if (c('#rv2-reopt,#rv2-enrutar,#rv2-espera') && st.lat === 'mas') cerrar();
      if (c('.al-pan,.al-tr3,a,button,input,label,.al-mas,.al-pre')) return;
      const f = c('.al-v'); if (f) tocar(f);
      return;
    }
    if (b.disabled) return;
    const k = b.dataset.al;
    if (k === 'pre') { if (st.lat === 'pre' && !celu()) return cerrar(); return window.RendioWhatsApp && window.RendioWhatsApp.abrir({ fuente: borrador() && !M.diaPublicado() ? 'pre' : undefined }); }
    if (k === 'pegar') return window.RendioRutaJulian && window.RendioRutaJulian.abrir();
    if (k === 'publicar') return M.openPublish();
    if (k === 'mas') { if (st.lat === 'mas' && !celu()) return cerrar(); if (st.lat === 'pre') cerrar(); return lado('mas'); }
    if (k === 'cerrar') return cerrar();
    if (k === 'lupa') { st.lupa = !st.lupa; caja.classList.toggle('al-busca', st.lupa); b.setAttribute('aria-expanded', st.lupa); if (st.lupa) el.q.focus(); else if (ui.q) { ui.q = ''; el.q.value = ''; pinta(); } return; }
    // De aquí en adelante, sobre una tarjeta: la del panel, la del renglón o la abierta.
    const enDet = !!c('.al-det'), f = c('.al-v'), t = st.ts.get(enDet ? st.sel : f && f.dataset.k); if (!t) return;
    const per = b.dataset.i != null ? t.gente[+b.dataset.i] : null;
    const quien = () => t.gente.find((p) => st.mover && p.crewId === st.mover.id);
    if (k === 'pan') return abrirPanel(t, b.dataset.p, enDet ? 'ta' : 'li');
    if (k === 'paso') { moverHora(+b.dataset.i, st.pan.h[+b.dataset.i].min + Number(b.dataset.m)); return pinta(); }
    if (k === 'horaok') return guardarHora(t);
    if (k === 'cond') return elegirConductor(t, b.dataset.id);
    if (k === 'condya') return confirmarConductor(t, false);
    if (k === 'condlista') return confirmarConductor(t, true);
    if (k === 'condtodas') return darTodas(t);
    if (k === 'otros') { st.otros = true; return pinta(); }
    if (k === 'masc') return M.openAssignVuelta(t.id);
    if (k === 'delc') return elegirDelegado(t, 'c' + b.dataset.i, st.contactos[+b.dataset.i]);
    if (k === 'deln') return elegirDelegado(t, 'n', null, true);
    if (k === 'delya') return delegar(t);
    if (k === 'devolver') return devolver(t);
    if (k === 'sug') { const x = t.gente.find((p) => p.crewId === b.dataset.crew), d = st.ts.get(b.dataset.to); if (x && d) pasar({ de: t, per: x }, d, efecto({ de: t, per: x }, d)); return; }
    if (k === 'datos') { if (per && per.profileId) window.openEditarDatos(per.profileId, () => { if (rt.day) M.cargarDia(rt.day); }); return; }
    if (k === 'mover') { st.todas = false; st.mover = st.mover && st.mover.id === per.crewId ? null : { id: per.crewId }; return pinta(); }
    if (k === 'todas') { st.todas = true; return pinta(); }
    if (k === 'moveto') { const p = quien(), d = st.ts.get(b.dataset.to); if (p && d) pasar({ de: t, per: p }, d, efecto({ de: t, per: p }, d)); return; }
    if (k === 'sola') { const p = quien(); st.mover = null; if (p) M.pasarASola(p.crewId, t.id); return; }
    if (k === 'fuera') { const p = quien(); st.mover = null; if (p) M.sacarDeRuta(p.crewId, t.id); }
  }
  function onInput(e) {
    const P = st.pan, k = e.target.dataset && e.target.dataset.al; if (!P || !k) return;
    if (k === 'dn') P.nombre = e.target.value;
    if (k === 'dt') P.tel = e.target.value;
    if (k === 'valor') { const v = digitos(e.target.value); if (v !== e.target.value) e.target.value = v; P.valor = v; }
  }
  function onChange(e) {
    if (!st.pan || !st.pan.h || !e.target.dataset || e.target.dataset.al !== 'horain') return;
    const i = +e.target.dataset.i, d = digitos(e.target.value), m = d.length < 3 ? null : M.deHM(d.slice(0, -2).padStart(2, '0') + ':' + d.slice(-2), st.pan.h[i].min);
    if (m != null && isFinite(m) && +d.slice(-2) < 60 && +d.slice(0, -2) < 24) moverHora(i, m);
    // Al salir del campo puede venir el clic de un botón: se repinta DESPUÉS de él.
    setTimeout(() => { if (st.pan && st.pan.h) pinta(); }, 0);
  }
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !st.montada || !root() || root().hidden || (el.sheet && !el.sheet.hidden)) return;
    if (D) fin(false);
    else if (st.pick) { st.pick = null; pinta(); } else if (st.mover) { st.mover = null; pinta(); } else if (st.pan) { st.pan = null; pinta(); } else if (st.lat !== 'det' || (celu() && ta.classList.contains('al-ab'))) cerrar();
    else return;
    e.preventDefault(); e.stopPropagation();
  }, true);

  // Las hojas y los avisos de siempre hablan del «tablero»; aquí es la lista. Solo cambia la palabra.
  // Con la app nueva del conductor, las que nadie ha tomado se ven en «Todas».
  const opNueva = () => { try { return !!(state.settings && state.settings.operacion_nueva === true); } catch (e) { return false; } };
  const texto = (s) => (opNueva() ? String(s == null ? '' : s).replace(/«Vueltas para tomar»/g, '«Todas»').replace('queda en borrador, nadie la ve', 'los conductores la ven en «Todas»').replace('quedan en borrador, nadie las ve', 'los conductores las ven en «Todas»').replace('nadie la ve hasta que le pongas uno', 'los conductores la ven en «Todas»') : String(s == null ? '' : s)).replace(/\bdel tablero\b/g, 'de la lista').replace(/\bal tablero\b/g, 'a la lista').replace(/\bel tablero\b/g, 'la lista').replace(/\bEl tablero\b/g, 'La lista').replace(/\bPublicar plan\b/g, 'Publicar');
  window.RendioAsignacionLista = { activa, texto, lista, detalle, barra, abrir, cerrar, soltar, ocupado, ancla, volverA, irA, medir, _st: st };
})();
