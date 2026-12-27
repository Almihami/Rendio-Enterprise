// driver-op.js — la operación nueva del conductor (0205, dic-2026).
//
// Diseño aprobado por Harold (láminas del 23 al 26-dic-2026). Una sola pantalla mientras
// está en turno, con su menú (Ruta · Vuelos · Chat · Más), un solo botón grande que dice
// lo que sigue, y las vueltas en lista corta que se abren al tocarlas.
//
// Aquí NO vive ninguna regla de la vuelta: el avance, el GPS, la cola sin señal, los
// vuelos y el chat siguen en driver-rutas.js (DriverRutas._m). Este archivo pinta y
// traduce toques. Fuera de turno (Inicio e inspección) está en driver-op-inicio.js.
//
// Solo se enciende con app_settings.operacion_nueva (o ?operacion=1 en este computador).
(function () {
  'use strict';
  const W = window;
  const M = W.DriverRutas && W.DriverRutas._m;
  if (!M) return;
  const { RT, S, esc, first, crew, hav, legPt, MDE } = M;

  // ── Estado de la pantalla (siempre por el id real de la vuelta: V1, V2… cambian) ──
  const O = {
    tab: 'ruta', ver: 'mias', ab: null, sel: null, dat: null, con: null, he: false,
    cerr: null,          // la persona «aquí» que cerré a mano
    mapa: null,          // id de la vuelta con el mapa abierto a mano
    board: null, boardAt: 0, boardErr: false, falta: false, boardP: null,
    mudo: 0, des: null, avT: null, fuera: null, sc: 0, cam: false,
    no: {},              // peticiones «al que pueda» a las que ya dije que no
    oidos: {},           // peticiones que ya sonaron
    mio: {},             // vueltas que acabo de cambiar yo: no se me anuncian
    avisado: {},         // vuelta sin conductor → a quién le avisé
    suelta: null, pase: null, kb: false, chatDe: null, poll: null,
  };
  let abierto = null;
  const local = () => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  function encendida() {
    try {
      if (typeof state === 'undefined' || (state.profile && state.profile.role !== 'driver')) return false;
      if (state.settings && state.settings.operacion_nueva === true) return true;
      return local() && /[?&]operacion=1\b/.test(location.search);
    } catch (e) { return false; }
  }
  // Con la ruta abierta no cambia de pantalla a mitad de camino aunque cambien el interruptor.
  function on() {
    if (!RT.open) { abierto = null; return encendida(); }
    if (abierto == null) abierto = encendida();
    return abierto;
  }

  // ── Íconos propios (mismo sprite de la app) ──────────────────────────────────────
  const IC = {
    Sale: '<path d="M14.639 10.258l4.83-1.294a2 2 0 1 1 1.035 3.863L6.015 16.71l-4.45-5.02 2.897-.776 2.45 1.414 2.897-.776-3.743-6.244 2.898-.777 5.675 5.727z"/><path d="M3 21h18"/>',
    Llega: '<path d="M15.157 11.81l4.83 1.295a2 2 0 1 1-1.036 3.863L4.462 13.086 3.117 6.514l2.898.776 1.414 2.45 2.898.776-.12-7.279 2.898.777 2.052 7.796z"/><path d="M3 21h18"/>',
    Grip: '<g fill="currentColor" stroke="none"><circle cx="9" cy="5" r="1.7"/><circle cx="9" cy="12" r="1.7"/><circle cx="9" cy="19" r="1.7"/><circle cx="15" cy="5" r="1.7"/><circle cx="15" cy="12" r="1.7"/><circle cx="15" cy="19" r="1.7"/></g>',
    Espera: '<path d="M6.5 7h11M6.5 17h11M6 20v-2a6 6 0 1 1 12 0v2a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1zM6 4v2a6 6 0 1 0 12 0V4a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z"/>',
    Bandera: '<path d="M5 21V4M5 5a5 5 0 0 1 7 0 5 5 0 0 0 7 0v9a5 5 0 0 1-7 0 5 5 0 0 0-7 0"/>',
    Menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    ChevronUp: '<polyline points="6 15 12 9 18 15"/>',
    CalOk: '<path d="M11.5 21H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v6M16 3v4M8 3v4M4 11h16M15 19l2 2 4-4"/>',
    Cambio: '<path d="M7 10h14l-4-4M17 14H3l4 4"/>',
    Llave: '<path d="M16.555 3.843l3.602 3.602a2.877 2.877 0 0 1 0 4.069l-2.643 2.643a2.877 2.877 0 0 1-4.069 0l-.301-.301-6.558 6.558a2 2 0 0 1-1.239.578L5.172 21H4a1 1 0 0 1-.993-.883L3 20v-1.172a2 2 0 0 1 .467-1.284l.119-.13L4 17h2v-2h2v-2l2.144-2.144-.301-.301a2.877 2.877 0 0 1 0-4.069l2.643-2.643a2.877 2.877 0 0 1 4.069 0zM15 9h.01"/>',
    Puntos: '<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></g>',
    Volante: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="M12 14v7M10 12 3.25 10M14 12l6.75-2"/>',
    OkCirculo: '<circle cx="12" cy="12" r="9"/><path d="M9 12l2 2 4-4"/>',
  };
  function iconos() {
    const sp = W.AuxRxUI && AuxRxUI.ensureSprite ? AuxRxUI.ensureSprite() : null; if (!sp) return;
    Object.keys(IC).forEach((n) => {
      if (document.getElementById('rx-' + n)) return;
      const s = document.createElementNS('http://www.w3.org/2000/svg', 'symbol');
      s.setAttribute('id', 'rx-' + n); s.setAttribute('viewBox', '0 0 24 24'); s.innerHTML = IC[n]; sp.appendChild(s);
    });
  }
  const ic = (n, z, g) => `<svg width="${z || 20}" height="${z || 20}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${g || 1.9}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><use href="#rx-${n}"></use></svg>`;

  // ── Utilidades ───────────────────────────────────────────────────────────────────
  const raiz = () => document.querySelector('#driver-ruta-ui .opx');
  const q = (s) => { const r = raiz(); return r ? r.querySelector(s) : null; };
  const y = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' y ' + a[a.length - 1]);
  const hm = (x) => (x ? M.bogHM(x) : '');
  const may = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
  const MIN = 60000;
  const cuanto = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ' ' + (m % 60) : ''}`);
  // Hora de Bogotá «HH:MM» cerca de una fecha dada (para comparar «Deben estar» con la hora de ahora).
  function msDe(hhmm, cerca) {
    const m = /^(\d{1,2}):(\d{2})/.exec(hhmm || ''); if (!m || !isFinite(cerca)) return NaN;
    const dia = new Date(cerca).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
    let t = Date.parse(`${dia}T${m[1].padStart(2, '0')}:${m[2]}:00-05:00`);
    if (t < cerca - 12 * 60 * MIN) t += 24 * 60 * MIN; else if (t > cerca + 12 * 60 * MIN) t -= 24 * 60 * MIN;
    return t;
  }
  const seg = (s) => M.fmtSec(s);
  const kmA = (a, b) => (a && b ? hav(a, b) * 1.35 : null);
  const minA = (km) => Math.max(1, Math.round(km / 0.55));
  const turnoCarro = () => { try { const e = W.DriverOp.turno && W.DriverOp.turno(); return (e && e.carro) || ''; } catch (e) { return ''; } };
  const motor = (aid) => RT.vueltas.find((v) => v.assignmentId === aid) || null;
  const delTablero = (aid) => ((O.board && O.board.vueltas) || []).find((b) => b.id === aid) || null;
  const pases = () => (O.board && O.board.pases) || [];
  const paseMio = (aid, stop) => pases().find((p) => p.mio && p.route === aid && (p.stop || null) === (stop || null)) || null;
  const pasesParaMi = () => pases().filter((p) => p.responde && !O.no[p.id]);

  // ── Una vuelta, igual para las mías (motor) y las del equipo (tablero) ─────────────
  // g: { k, rid, stop, n, hm, ms, sec, fl, tarde, marca, pres, est, guest, leg }
  //   est: '' | 'si' (a bordo) | 'no' | 'jmc' | 'casa' | 'dem' (se demora, va en otro)
  function horaLle(l, dia) {
    let L = null; try { L = M.horasLle([l], dia)[0] || null; } catch (e) { return null; }
    // La lista de siempre avisa desde 30 min; aquí, con la hora ya corregida, desde 15.
    if (L && !L.tarde && L.marca !== 'aterrizó') {
      let e = null; try { e = M.flCode(l.flight) && W.RendioVuelos ? W.RendioVuelos.para(M.flCode(l.flight), l.reqDay || dia, 'lle') : null; } catch (_) { /* sin dato */ }
      if (e && e.delayMin >= 15 && M.bogHM(e.estimatedAt || '') === L.hm) L.tarde = `${e.delayMin} min tarde`;
    }
    return L;
  }
  const mayus = (s) => String(s || '').replace(/^./, (c) => c.toUpperCase());
  const corto = (s) => String(s || '').split(/[,·]/)[0].trim();
  function deMotor(v) {
    const b = delTablero(v.assignmentId), s = S(v), sal = v.type === 'salida';
    const g = crew(v).map((l) => {
      const bs = b && b.stops.find((x) => x.id === (l.stopId || l.guestStopId) || (x.rid && x.rid === l.rid));
      const r = s.res[l.rid], L = sal ? null : horaLle(l, v.day);
      const dem = RT.suelta && RT.suelta.rid === l.rid && RT.suelta.aid === v.assignmentId;
      return {
        k: l.rid, rid: l.guest ? null : l.rid, stop: l.stopId || l.guestStopId || null, n: first(l.name) || 'Tripulante', full: l.name,
        hm: sal ? (l.pickup || l.eta || '') : (L ? L.hm : l.dl || ''), ms: sal ? Date.parse(l.etaAt || '') : (L ? L.ms : Date.parse(l.reqAt || '')),
        sec: corto(bs && bs.place) || corto(l.addr) || corto(bs && bs.sector), fl: M.flCode(l.flight) || M.flCode(bs && bs.flight), tarde: (L && L.tarde) || '', marca: (L && L.marca) || '', cam: (bs && bs.cambio) || null,
        pres: l.dl || '', guest: l.guest, leg: l,
        est: dem ? 'dem' : r === 'delivered' ? (sal ? 'jmc' : 'casa') : r === 'onboard' || r === 'nocode' ? 'si' : r ? 'no' : '',
      };
    });
    const ini = v.startAt ? Date.parse(v.startAt) : NaN;
    const t0 = sal ? Math.min(...g.map((x) => (isFinite(x.ms) ? x.ms : Infinity)).concat(isFinite(ini) ? ini : Infinity)) : ini;
    const est = s.done ? 'done' : s.started ? 'cur' : '';
    return {
      aid: v.assignmentId, v, b, mia: true, sal, g, t0: isFinite(t0) ? t0 : ini, start: v.start, est, venc: !est && !!v.vencida, nueva: M.esNueva(v),
      dl: v.deadline || '', pres: M.present(v), madr: M.madrugadaDe(v), nota: v.nota || '', drv: '', noTocada: !s.started || !g.some((x) => x.est),
    };
  }
  function deTablero(b) {
    const mv = motor(b.id); if (mv) return deMotor(mv);
    const sal = b.direction !== 'airport_to_home', ini = Date.parse(b.start_at || '');
    const g = b.stops.map((x) => {
      const l = { name: x.name, flight: x.flight, reqAt: x.req_at, reqDay: x.req_at ? new Date(x.req_at).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }) : '', reserva: x.reserve };
      const L = sal ? null : horaLle(l, l.reqDay);
      return {
        k: x.rid || 'g:' + x.id, rid: x.rid, stop: x.id, n: first(x.name) || 'Tripulante', full: x.name,
        hm: sal ? hm(x.at) : (L ? L.hm : hm(x.req_at)), ms: sal ? Date.parse(x.at || '') : (L ? L.ms : Date.parse(x.req_at || '')),
        sec: corto(x.place) || corto(x.sector), fl: M.flCode(x.flight), tarde: (L && L.tarde) || '', marca: (L && L.marca) || '', cam: x.cambio || null, pres: hm(x.req_at), guest: !!x.guest,
        leg: { k: sal ? 'pick' : 'drop', name: x.name, lat: x.lat, lng: x.lng, rid: x.rid },
        est: x.status === 'delivered' ? (sal ? 'jmc' : 'casa') : x.status === 'picked_up' ? 'si' : x.status === 'no_show' ? 'no' : '',
      };
    });
    const movida = b.stops.some((x) => x.status && x.status !== 'pending');
    const lista = b.stops.length > 0 && b.stops.every((x) => ['delivered', 'no_show', 'cancelled', 'skipped'].includes(x.status));
    const est = b.status === 'completed' || lista ? 'done' : movida || b.status === 'in_progress' ? 'cur' : '';
    const t0 = sal ? Math.min(...g.map((x) => (isFinite(x.ms) ? x.ms : Infinity)).concat(isFinite(ini) ? ini : Infinity)) : ini;
    return {
      aid: b.id, v: null, b, mia: !!b.mine, sal, g, t0: isFinite(t0) ? t0 : ini, start: hm(b.start_at), est, venc: !est && ini < Date.now() - 3 * 60 * MIN, nueva: false,
      dl: hm(b.deadline_at), pres: g.map((x) => x.pres).filter(Boolean).sort()[0] || '', madr: '', nota: '',
      drv: b.delegated ? (first(b.delegate) || 'Alguien de afuera') : nomDrv(b), deleg: b.delegated, noTocada: !movida,
    };
  }
  // Dos conductores con el mismo nombre: se dice también la inicial del apellido.
  function nomDrv(b) {
    if (!b.driver) return '';
    const f = first(b.driver), otros = new Set(((O.board && O.board.vueltas) || []).filter((x) => x.dp && x.dp !== b.dp && first(x.driver) === f).map((x) => x.dp));
    return otros.size ? b.driver : f;
  }
  // «la de las 04:50»: en salidas, la primera recogida; en llegadas, el primer vuelo.
  const horas = (m) => m.g.map((x) => x.hm).filter(Boolean);
  function laDe(m) {
    if (!m) return '';
    if (m.sal) return (m.g[0] && m.g[0].hm) || m.start || '';
    const o = m.g.filter((x) => isFinite(x.ms)).sort((a, b) => a.ms - b.ms)[0];
    return (o && o.hm) || horas(m)[0] || m.start || '';
  }
  const mias = () => RT.vueltas.map(deMotor);
  const act = () => { const v = M.active(); return v ? deMotor(v) : null; };
  function sig() {
    const l = mias().filter((m) => !m.est && !m.venc);
    return l.find((m) => m.aid === O.sel) || l[0] || null;
  }
  // De otro día de turno y todavía lejos: por la noche ya le salen las de mañana, y lo que
  // sigue no es iniciarlas sino terminar el turno. Devuelve «mañana», «hoy» o el día.
  function otroDia(m) {
    const v = m && m.v; if (!v || m.est || !(m.t0 - Date.now() > 3 * 3600000)) return '';
    const hoy = M.bDia(new Date().toISOString()); if (!v.opDay || v.opDay <= ((O.board && O.board.day) || hoy)) return '';
    const d = Math.round((Date.parse(v.day + 'T12:00:00Z') - Date.parse(hoy + 'T12:00:00Z')) / 86400000);
    return d < 1 ? 'hoy' : d === 1 ? 'mañana' : 'el ' + new Date(v.day + 'T12:00:00Z').toLocaleDateString('es-CO', { weekday: 'long', timeZone: 'UTC' });
  }
  // Las mías que ya terminé: las del teléfono y las que la base cerró.
  function misHechas() {
    const t = mias(), ids = new Set(t.map((m) => m.aid));
    const otras = ((O.board && O.board.vueltas) || []).filter((b) => b.mine && !ids.has(b.id)).map(deTablero).filter((m) => m.est === 'done');
    return t.filter((m) => m.est === 'done' || m.venc).concat(otras).sort((a, b) => a.t0 - b.t0);
  }
  const van = (m) => m.g.filter((x) => x.est === 'si');

  // ── El botón grande: uno solo, siempre en el mismo sitio, y dice lo que sigue ─────
  function accion() {
    const v = M.active();
    if (!v) {
      const n = sig();
      if (n && !otroDia(n)) return { tx: `Iniciar la de las ${laDe(n)}`, k: 'ini', m: n };
      return { tx: 'Terminar turno', k: 'fin', gris: true };
    }
    const m = deMotor(v), s = S(v), st = v.legs[s.idx], en = s.phase === 'at';
    if (!st) return { tx: 'Terminar la vuelta', k: 'dejo', m };
    const f = first(st.name), x = m.g.find((p) => p.k === st.rid);
    if (st.k === 'pick') return en ? conCodigo(m, x, { cx: `Llegaste donde ${f}` }) : { tx: `Llegué donde ${f}`, k: 'llegue', nav: true, m, x, cx: `Vas por ${f}` };
    if (st.k === 'apt' && m.sal) {
      const n = van(m);
      return n.length ? { tx: n.length > 1 ? `Dejé a los ${n.length} en JMC` : `Dejé a ${n[0].n} en JMC`, k: 'dejo', nav: true, m, cx: 'Vas a JMC' }
        : { tx: 'Terminar la vuelta', k: 'dejo', m, cx: 'Nadie a bordo' };
    }
    if (st.k === 'apt') {
      if (!en) return { tx: 'Llegué a JMC', k: 'llegue', nav: true, m, cx: 'Vas a JMC' };
      const f0 = m.g.filter((p) => !p.est), n = van(m);
      if (f0.length) {
        const e = f0.find((p) => O.dat === m.aid + '|' + p.k) || f0[0];
        return conCodigo(m, e, { cx: `En JMC · falta${f0.length > 1 ? 'n' : ''} ${f0.length}`, jmc: true });
      }
      return { tx: n.length > 1 ? `Salir con los ${n.length}` : n.length ? `Salir con ${n[0].n}` : 'Terminar la vuelta', k: 'sale', m, cx: 'En JMC · todos listos' };
    }
    return { tx: `Dejé a ${f}`, k: 'dejo', nav: true, m, x, cx: `Llevas a ${f}` };
  }
  // Sin código en la reserva (o sin cuenta) no hay nada que pedir: un toque y a bordo.
  function conCodigo(m, x, o) {
    if (!x) return Object.assign({ tx: 'Seguir', k: 'sale', m }, o);
    const code = String((x.leg && x.leg.meetCode) || '').trim();
    return code ? Object.assign({ cod: true, m, x, len: M.codeLen(x.leg) }, o) : Object.assign({ tx: `${x.n} a bordo`, k: 'sube', m, x, espera: true }, o);
  }
  // Minutos a la parada que sigue y si alcanza a la hora de «Deben estar». Solo con GPS.
  function aTiempo(m) {
    const v = m.v, s = S(v); if (!RT.lastPos || !RT.sharing || s.phase === 'at') return null;
    let p = RT.lastPos, km = 0, par = 0; const st = v.legs[s.idx], a = legPt(st || {}); if (!a) return null;
    const cerca = minA(kmA(p, a));
    if (!m.sal) return { cerca };
    for (let i = s.idx; i < v.legs.length; i++) { const b = legPt(v.legs[i]); if (!b) continue; km += kmA(p, b); p = b; if (v.legs[i].k === 'pick') par++; }
    const lim = msDe(deben(m), Date.now()); if (!isFinite(lim)) return { cerca };
    return { cerca, tarde: Math.round((Date.now() + (km / 0.55 + par * 2) * MIN - lim) / MIN) };
  }

  // «Deben estar»: la hora que puso el jefe; si la vuelta no la trae (al publicar se rehace),
  // la presentación más temprana menos el colchón de JMC, igual que en Asignación.
  function deben(m) {
    if (!m.sal || m.dl || !m.pres) return (m.sal && m.dl) || '';   // en una llegada nadie «debe estar»
    let c = 10; try { c = Number((state.settings || {}).route_airport_buffer_min) || 10; } catch (e) { /* el de siempre */ }
    const t = msDe(m.pres, isFinite(m.t0) ? m.t0 : Date.now());
    return isFinite(t) ? M.bogHM(t - c * MIN) : '';
  }

  // ── Textos de la tarjeta ─────────────────────────────────────────────────────────
  function falta(m) {
    const d = Math.round((m.t0 - Date.now()) / MIN), pr = sig(), p = pr && pr.aid === m.aid;
    if (!isFinite(d)) return laDe(m);
    const od = otroDia(m); if (od) return mayus(`${od} a las ${laDe(m)}`);
    return d < 1 ? 'Sigue ahora' : `${p ? 'Sigue en' : 'En'} ${cuanto(d)}`;
  }
  function titulo(m) {
    const p = paseMio(m.aid);
    if (p) return `Esperando ${p.para || p.tipo === 'pide' ? 'a ' + (p.tipo === 'pide' ? p.dueno : p.para) : 'a que alguien acepte'}`;
    if (!m.mia) return m.drv ? `${m.est === 'cur' ? 'Va' : 'La hace'} ${m.drv}` : 'Sin conductor';
    if (m.est === 'cur') { const a = accion(), t = a.m && a.m.aid === m.aid && a.nav ? aTiempo(m) : null; return (a.cx || 'En curso') + (t ? ` · ${t.cerca} min` : ''); }
    if (m.est === 'done') return 'Hecha';
    if (m.venc) return `Pasó a las ${laDe(m)}`;
    return falta(m);
  }
  function sub(m) {
    const c = m.mia && m.est === 'cur';
    const n = m.g.length, mad = m.madr ? `<b>${esc(m.madr)}</b> · ` : '';
    if (m.sal) {
      const t = c ? aTiempo(m) : null;
      const va = !t || t.tarde == null ? '' : t.tarde > 3 ? `, <span class="mal">vas ${t.tarde} min tarde</span>` : ', vas a tiempo';
      const db = m.sal ? deben(m) : '';
      return mad + (db ? `${n > 1 ? 'Deben' : 'Debe'} estar <b>${esc(db)}</b>${va}` : 'Salida');
    }
    const nv = new Set(m.g.map((x) => x.fl).filter(Boolean)).size;
    return mad + ['Llegada', nv ? (nv > 1 ? nv + ' vuelos' : '1 vuelo') : '', m.start && !(c && S(m.v).idx > 0) ? `en JMC <b>${esc(m.start)}</b>` : ''].filter(Boolean).join(' · ');
  }
  // Quien viene tarde, en una línea.
  const tardes = (m) => m.g.filter((x) => x.tarde && !x.est);

  // Lo que va entre paréntesis: el barrio, y en una llegada el vuelo (o el hotel de reserva).
  const parDe = (m, x, lleva) => (m.sal || lleva ? x.sec : x.marca === 'hotel' ? 'hotel' : x.fl || x.sec);
  // La nota de la persona sin el «Vuelo AV8520.» que la app le escribe adelante.
  const notaDe = (l) => (l.guest ? '' : String(l.notes || '').replace(/^\s*vuelo\s*:?\s*[A-Za-z]{0,3}\s*-?\s*\d{2,5}\.?\s*/i, '').replace(/\s*·\s*Regreso del mismo día\s*$/i, '').trim());

  // ── Personas ─────────────────────────────────────────────────────────────────────
  // Solo llegadas mías, y solo quien falta por llevar.
  const mueve = (m) => (!m.mia || m.sal || !m.v || m.est === 'done' || !W.Api || !Api.opLlegadaOrdenar ? [] : m.g.filter((x) => !x.est || x.est === 'si'));
  const soltable = (m, x) => m.mia && !!m.v && m.est !== 'done' && !x.est && !!x.stop && !paseMio(m.aid, x.stop) && m.g.filter((z) => z.est !== 'no' && z.est !== 'dem').length > 1;
  // 0207 · Cambió su hora después de publicada la ruta: en amarillo, hasta que se suba.
  const camTxt = (m, x) => (x.cam && !x.est && m.est !== 'done' ? `Cambió su hora: ${m.sal ? 'presentación ' : ''}${hm(x.cam.antes)} → ${hm(x.cam.ahora)}` : '');
  function persona(m, x, i, a) {
    const c = m.mia && m.est === 'cur', s = c ? S(m.v) : null, st = c ? m.v.legs[s.idx] : null, k = m.aid + '|' + x.k;
    const lleva = !m.sal && c && s.idx > 0;
    const aqui = c && a && a.x && a.x.k === x.k, num = x.est === 'si' && lleva, est = num ? '' : x.est;
    const mo = mueve(m), as = mo.length > 1 && mo.some((z) => z.k === x.k), p = x.stop && paseMio(m.aid, x.stop);
    const solo = O.dat && O.dat.startsWith(m.aid + '|') && m.g.some((z) => O.dat === m.aid + '|' + z.k && !(num ? false : z.est));
    const ab = m.mia && !est && m.est !== 'done' && (O.dat === k || (aqui && !solo && O.cerr !== k));
    const un = x.rid ? RT.unread[x.rid] || 0 : 0;
    const TX = { si: 'A bordo', no: m.sal ? 'No se presentó' : 'No llegó', jmc: 'En JMC', casa: 'En su casa', dem: 'Va en otro carro' };
    const jmc = c && !m.sal && st && st.k === 'apt' && s.phase === 'at';
    const der = est ? `<small class="${est === 'no' ? 'mal' : est === 'dem' ? 'am' : 'bi'}">${TX[est]}</small>${jmc && (est === 'si' || est === 'no') ? `<button type="button" class="o-desh" data-o="vuelve" data-k="${esc(k)}" aria-label="Deshacer a ${esc(x.n)}">${ic('RotateCcw', 17)}</button>` : ''}`
      : p ? `<small class="am">Esperando${p.para ? ' a ' + esc(p.para) : ''}</small>`
        : `${x.tarde && !num ? `<small class="mal">${esc(x.tarde)}</small>` : !m.mia ? `<small>${m.sal ? (x.pres ? 'pres. ' + esc(x.pres) : '') : esc(x.sec)}</small>` : ''}`
          + (m.mia ? `${un ? `<i class="o-pt" role="img" aria-label="Mensaje sin leer"></i>` : ''}<button type="button" class="o-chv" data-o="pe" data-k="${esc(k)}" aria-expanded="${ab}" aria-label="${ab ? 'Cerrar' : 'Ver a'} ${esc(x.n)}">${ic(ab ? 'ChevronUp' : 'ChevronDown', 18)}</button>` : '');
    const par = parDe(m, x, lleva), cam = camTxt(m, x);
    return `<div class="o-pe${cam ? ' cam' : ''}${aqui ? ' aq' : ''}${est ? ' ya' : ''}${mo.length > 1 ? ' mo' : ''}" data-pe="${esc(k)}"${m.mia ? ' data-o="pe" data-k="' + esc(k) + '"' : ''}${soltable(m, x) ? ' data-sw' : ''}>`
      + (as ? `<button type="button" class="o-as" data-as="${esc(k)}" aria-label="Mover a ${esc(x.n)}, va de ${i + 1}. Arrastra, o usa las flechas arriba y abajo">${ic('Grip', 20)}</button>` : mo.length > 1 ? '<span class="o-as"></span>' : '')
      + `<span class="o-n1"><time>${esc(x.hm)}</time> <b>${esc(x.n)}</b>${par ? ` <small>(${esc(par)})</small>` : ''}${x.marca === 'aterrizó' && !lleva && !est ? ' <small class="bi">aterrizó</small>' : ''}</span><span class="o-de">${der}</span>${cam ? `<span class="o-cam">${esc(cam)}</span>` : ''}`
      + (ab ? detalle(m, x, lleva, num) : '') + '</div>';
  }
  function detalle(m, x, lleva, num) {
    const l = x.leg, b = Number(l.bags) || 0, un = M.unitTxt(l), sec = x.sec, visto = parDe(m, x, lleva) === sec;
    // El barrio se dice una sola vez: entre paréntesis o en la primera línea.
    const calle = !sec ? l.addr || '' : l.addr === sec ? '' : String(l.addr || '').startsWith(sec + ', ') ? mayus(l.addr.slice(sec.length + 2)) : l.addr || '';
    const dir = [calle, un].filter(Boolean).join(' · ');
    const l1 = [m.sal && x.pres ? `Presentación <b>${esc(x.pres)}</b>` : '', !visto && sec ? esc(sec) : '', b ? `${b} ${b > 1 ? 'maletas' : 'maleta'}` : '', M.quiet(l) ? 'Prefiere silencio' : ''].filter(Boolean).join(' · ');
    const res = M.reservaTxt(l), meet = !m.sal && !lleva ? l.meetingPoint : '';
    const f = x.fl && !num ? M.flightOf(m.v, l) : null;
    const tel = l.phone ? `<a href="tel:${esc(String(l.phone).replace(/\s/g, ''))}">Llamar</a>` : '';
    const chat = x.rid ? `<button type="button" data-o="chat" data-rid="${esc(x.rid)}">Chat${RT.unread[x.rid] ? '<i class="o-pt" style="margin-left:6px"></i>' : ''}</button>` : '';
    const av = f && M.flSeguible(m.v, f) ? `<button type="button" data-rt="flight" data-v="${esc(m.v.id)}" data-code="${esc(f.code)}">Avión</button>` : '';
    return `<span class="o-dt">${l1 ? `<span>${l1}</span>` : ''}${dir ? `<span>${esc(dir)}</span>` : ''}${res ? `<span class="am">${esc(res)}</span>` : ''}${meet ? `<span>Lo encuentras en: <b>${esc(meet)}</b></span>` : ''}`
      + `${notaDe(l) ? `<span class="am">${esc(notaDe(l))}</span>` : ''}${x.guest ? `<span>${esc(x.n)} no tiene la app${l.phone ? ': si no sale, llama' : ''}</span>` : ''}`
      + (chat || tel || av ? `<span class="o-ba">${chat}${tel}${av}</span>` : '') + '</span>';
  }

  // ── Tarjeta abierta y renglón corto ──────────────────────────────────────────────
  const ico = (m, z) => ic(m.sal ? 'Sale' : 'Llega', z || 22);
  function acciones(m, a) {
    const cur = m.est === 'cur', mapa = `<button type="button" data-o="mapa" data-aid="${esc(m.aid)}" aria-expanded="${O.mapa === m.aid}">Mapa</button>`;
    const nov = `<button type="button" data-o="nov">Novedad</button>`, so = `<button type="button" data-o="soltar" data-aid="${esc(m.aid)}">Soltar</button>`;
    if (!a) return mapa + so;
    if (a.cod || a.espera) return (a.cod ? `<button type="button" data-o="sin">Sin código</button>` : '') + (m.sal ? `<button type="button" data-o="no">No se presentó <time class="o-rj"></time></button>` : `<button type="button" data-o="no">No llegó</button>`) + nov + so;
    return (cur ? (a.nav ? `<button type="button" data-o="waze">${ic('Nav', 17)}Cómo llegar</button>` : '') : mapa) + nov + so;
  }
  // El tiempo de espera en la puerta: arranca al marcar «Llegué» y dura lo de Ajustes
  // (aux_wait_minutes). Los números los pone reloj() cada segundo, sin repintar la tarjeta.
  const ARO = 2 * Math.PI * 27;
  function enPuerta(m) { const s = m.mia && m.est === 'cur' && S(m.v), l = s && s.phase === 'at' && m.v.legs[s.idx]; return l && l.k === 'pick' ? l : null; }
  function espera(m) {
    const l = enPuerta(m); if (!l) return '';
    return `<div class="o-esp" role="timer"><span class="o-aro"><svg viewBox="0 0 62 62" aria-hidden="true"><circle cx="31" cy="31" r="27"></circle><circle class="o-arp" cx="31" cy="31" r="27" style="stroke-dasharray:${ARO}"></circle></svg><b></b></span><span class="o-est"><b></b><small></small></span></div>`;
  }
  function tarjeta(m, a) {
    const c = m.mia && m.est === 'cur', sg = m.mia && !m.est && !m.venc && O.ver === 'mias' && !M.active() && (sig() || {}).aid === m.aid;
    const road = c && S(m.v).phase === 'road' && O.ver === 'mias', verMapa = road || O.mapa === m.aid;
    const cierra = O.ver === 'todas' || m.venc || m.est === 'done' || (M.active() && !c);
    const suya = a && a.m && a.m.aid === m.aid;
    let pie = '';
    if (m.mia && m.v && m.est !== 'done') {
      if (M.armaLlegada(m.v)) pie += `<button type="button" class="o-mas1" data-rt="addpax" data-v="${esc(m.v.id)}">${ic('Plus', 17)}Agregar a alguien</button>`;
      const otra = O.ver === 'mias' && !M.active() && !m.est && !suya && !otroDia(m);
      if (otra) pie += `<button type="button" class="o-sel" data-o="elige" data-aid="${esc(m.aid)}">Hacer esta primero</button>`;
      if (O.ver === 'todas' || !suya) pie += `<span class="o-qu">${acciones(m)}</span>`;
    }
    if (!m.mia) pie = deOtro(m);
    return `<article class="o-v${sg ? ' sig' + (m.sal ? '' : ' lle') : ''}${m.nueva ? ' o-nue' : ''}" data-aid="${esc(m.aid)}" aria-label="${m.sal ? 'Salida' : 'Llegada'} de las ${esc(laDe(m))}">`
      + `<span class="o-tl${m.sal ? '' : ' l'}">${ico(m)}</span><span><span class="o-hr">${esc(titulo(m))}</span><span class="o-su">${sub(m)}</span></span>`
      + (cierra ? `<button type="button" class="o-cer" data-o="ab" data-aid="${esc(m.aid)}" aria-expanded="true" aria-label="Cerrar">${ic('ChevronUp', 22)}</button>` : '')
      + (suya ? espera(m) : '')
      + (m.nota ? `<span class="o-pr am">${esc(m.nota)}</span>` : '')
      + (verMapa ? `<div class="o-mh" data-mapa="${esc(m.aid)}"></div>` : '')
      + `<div class="o-pp">${m.g.map((x, i) => persona(m, x, i, suya ? a : null)).join('')}</div>${pie}</article>`;
  }
  // La de un compañero, o la que no tiene conductor: qué puedo hacer yo con ella.
  function deOtro(m) {
    const mapa = `<button type="button" data-o="mapa" data-aid="${esc(m.aid)}" aria-expanded="${O.mapa === m.aid}">Mapa</button>`;
    const eq = `<button type="button" data-o="equipo">Escribir al equipo</button>`;
    const p = paseMio(m.aid);
    if (p) return `<button type="button" class="o-pas" style="background:#3F3F46" data-o="paseno" data-id="${esc(p.id)}">Ya no la pido</button><span class="o-qu">${mapa}${eq}</span>`;
    if (m.est === 'done') return `<span class="o-qu">${mapa}</span>`;
    if (m.drv) {
      if (m.deleg || m.est || !m.noTocada || m.venc || !O.board || !O.board.toma) return `<span class="o-qu">${mapa}${eq}</span>`;
      const d = miaIgual(m);
      return (d ? `<span class="o-pr">${esc(m.drv)} haría la de las ${esc(laDe(d))}, la tuya.</span>` : '')
        + `<button type="button" class="o-pas" data-o="pide" data-aid="${esc(m.aid)}">${d ? `Cambiar con ${esc(m.drv)}` : 'La hago yo'}</button><span class="o-qu">${mapa}${eq}</span>`;
    }
    const t = m.b && m.b.tomar;
    if (!t) return `<span class="o-qu">${mapa}${eq}</span>`;
    if (t.desde) return `<span class="o-pr">Se puede tomar desde las <b>${esc(hm(t.desde))}</b>.</span><span class="o-qu">${mapa}${eq}</span>`;
    if (t.libre) return `<span class="o-pr">Alcanzas a hacerla.</span><button type="button" class="o-pas" data-o="tomo" data-aid="${esc(m.aid)}">La hago yo</button><span class="o-qu">${mapa}${eq}</span>`;
    const ch = t.choca ? `Choca con la tuya de las ${hm(t.choca)}.` : 'No alcanzas con las que tienes.', av = O.avisado[m.aid];
    if (t.otro) return `<span class="o-pr"><span class="mal">${esc(ch)}</span> ${esc(t.otro.nombre)} sí alcanza.</span>`
      + (av ? `<span class="o-pr am">Ya le avisamos a ${esc(av)}.</span>` : `<button type="button" class="o-pas" data-o="avisale" data-aid="${esc(m.aid)}">Avisarle a ${esc(t.otro.nombre)}</button>`)
      + `<span class="o-qu"><button type="button" data-o="tomo" data-choca="1" data-aid="${esc(m.aid)}">La hago yo</button>${eq}</span>`;
    return `<span class="o-pr"><span class="mal">${esc(ch)}</span></span><button type="button" class="o-pas" data-o="tomo" data-choca="1" data-aid="${esc(m.aid)}">La hago yo</button><span class="o-qu">${mapa}${eq}</span>`;
  }
  // Una llegada mía sin arrancar, para cambiar una por otra (las salidas no se cambian así:
  // cada una ya va armada con su gente y su hora).
  const miaIgual = (m) => (m.sal ? null : mias().find((x) => !x.sal && !x.est && !x.venc && x.aid !== m.aid && !paseMio(x.aid)) || null);
  function corta(m) {
    const p = paseMio(m.aid), t = tardes(m);
    const quien = p ? `<span class="o-dr no">Esperando${p.para || p.dueno ? ' a ' + esc(p.tipo === 'pide' ? p.dueno : p.para || '') : ''}</span>`
      : m.mia ? (O.ver === 'mias' ? (m.nueva ? '<span class="o-dr no">Nueva</span>' : '') : `<span class="o-dr sg">${m.est === 'cur' ? 'En curso' : 'Tuya'}</span>`)
        : m.drv ? `<span class="o-dr">${esc(m.drv)}</span>` : '<span class="o-dr no">Sin conductor</span>';
    // Quien no tiene hora de vuelo (una visita, por ejemplo) va de último.
    const ord = m.sal ? m.g : [...m.g].sort((a, b) => (a.ms || Infinity) - (b.ms || Infinity) || 0), h0 = ord.some((x) => x.hm) ? '' : laDe(m);
    return `<button type="button" class="o-w${m.nueva ? ' o-nue' : ''}" data-o="ab" data-aid="${esc(m.aid)}" aria-expanded="false"><span class="o-wi${m.sal ? '' : ' l'}">${ico(m)}</span><span class="o-wl">`
      + (m.madr ? `<span><small>${esc(m.madr)}</small></span>` : '')
      + ord.map((x, i) => `<span${camTxt(m, x) ? ' class="cam"' : ''}><time>${esc(x.hm || (i ? '' : h0))}</time> <b>${esc(x.n)}</b> ${parDe(m, x) ? `<small>(${esc(parDe(m, x))})</small>` : ''}${m.mia && x.rid && RT.unread[x.rid] ? ' <i class="o-pt"></i>' : ''}${camTxt(m, x) ? `<small class="o-cam">${esc(camTxt(m, x))}</small>` : ''}</span>`).join('')
      + t.map((x) => `<span><em>${esc(x.tarde === 'cancelado' ? `El vuelo de ${x.n} está cancelado` : `${x.n} llega ${x.tarde}`)}</em></span>`).join('')
      + `</span><span class="o-wr">${quien}${m.est === 'cur' && !m.mia ? '<small class="bi">en curso</small>' : ''}</span></button>`;
  }
  function hechas(l, conQuien) {
    if (!l.length) return '';
    const h = l.filter((m) => !m.venc).length, p = l.length - h, tx = [h ? `${h} ${h > 1 ? 'hechas' : 'hecha'}` : '', p ? `${p} sin marcar` : ''].filter(Boolean).join(' · ');
    return `<button type="button" class="o-hcs" data-o="he" aria-expanded="${O.he}">${tx}${ic(O.he ? 'ChevronUp' : 'ChevronDown', 18)}</button>`
      + (O.he ? l.map((m) => (O.ab === m.aid && m.v && m.venc ? tarjeta(m, null)
        : `<button type="button" class="o-he"${m.v && m.venc ? ` data-o="ab" data-aid="${esc(m.aid)}"` : ' disabled'}><b>${esc(laDe(m))}</b><span>${esc(y(m.g.map((x) => x.n)))}</span>${m.venc ? '<em class="am">sin marcar</em>' : conQuien ? `<em>${esc(m.mia ? 'Tú' : m.drv)}</em>` : ''}</button>`)).join('') : '');
  }

  // Lo que me piden mis compañeros: una tira arriba, hasta que responda.
  const laDelPase = (p) => `la de las ${p.hora}`;
  function tiraTxt(p) {
    if (p.tipo === 'pide') return p.cambio ? [`${p.para} quiere cambiar contigo`, `Haría la tuya de las ${p.hora}`] : [`${p.para} quiere hacer una tuya`, `La de las ${p.hora} · ${p.quien}`];
    if (p.stop) return [`${p.dueno} no alcanza a recoger a ${p.quien}`, `${may(p.sentido)} de las ${p.hora}`];
    return [p.dirigido ? `${p.dueno} te pasa ${laDelPase(p)}` : `${p.dueno} busca quién haga ${laDelPase(p)}`, `${may(p.sentido)} · ${p.quien}`];
  }
  const tiras = () => pasesParaMi().map((p) => { const t = tiraTxt(p); return `<button type="button" class="o-tira" data-o="pase" data-id="${esc(p.id)}">${ic('Cambio', 22)}<span><b>${esc(t[0])}</b>${esc(t[1])}</span>${ic('ChevronRight', 20)}</button>`; }).join('');

  function ruta() {
    const a = accion(), c = act();
    if (RT.fallo && !RT.vueltas.length) return `<div class="o-va">${ic('CloudOff', 40)}<b>Sin señal</b><span>No pudimos traer tus vueltas. Seguimos intentando.</span></div>`;
    if (O.ver === 'mias') {
      const pend = mias().filter((m) => !m.est && !m.venc), s0 = sig(), ent = !c && W.DriverOp.filaEntrega ? W.DriverOp.filaEntrega() : '';
      const pr = c ? c.aid : s0 && s0.aid, orden = c ? pend : s0 ? [s0].concat(pend.filter((m) => m.aid !== s0.aid)) : pend;
      const t = W.DriverOp.turno ? W.DriverOp.turno() : {}, ins = t.vence && t.inspeccion ? filaInsp(t) : '';
      return tiras() + ins + ent + (c ? tarjeta(c, a) : '')
        + orden.map((m) => (m.aid === pr || O.ab === m.aid ? tarjeta(m, a) : corta(m))).join('')
        + (!c && !pend.length ? (misHechas().length ? `<div class="o-va">${ic('OkCirculo', 42)}<b>Terminaste tus vueltas</b><span>En «Todas» están las que faltan por conductor.</span></div>`
          : `<div class="o-va">${ic('Route', 40)}<b>Todavía no tienes vueltas</b><span>Aquí te salen apenas te las pongan. En «Todas» ves las que faltan por conductor.</span></div>`) : '')
        + hechas(misHechas());
    }
    if (!O.board) {
      const prop = mias().filter((m) => m.est !== 'done');
      return `<div class="o-va">${ic(O.boardErr ? 'CloudOff' : 'Route', 38)}<b>${O.falta ? 'Todavía no está disponible' : O.boardErr ? 'No pudimos traer las del equipo' : 'Buscando las vueltas del equipo'}</b><span>${O.boardErr && !O.falta ? 'Revisa la señal: seguimos intentando.' : ''}</span></div>` + prop.map((m) => corta(m)).join('');
    }
    const t = O.board.vueltas.map(deTablero);
    // Una mía que la base todavía no trae (el corte de la madrugada) no desaparece.
    mias().forEach((m) => { if (!t.some((x) => x.aid === m.aid)) t.push(m); });
    t.sort((x, z) => x.t0 - z.t0);
    const vivas = t.filter((m) => m.est !== 'done' && !m.venc), ido = t.filter((m) => m.est === 'done' || m.venc);
    return tiras() + (vivas.map((m) => (O.ab === m.aid ? tarjeta(m, a) : corta(m))).join('') || `<div class="o-va">${ic('OkCirculo', 40)}<b>No quedan vueltas hoy</b></div>`) + hechas(ido, true);
  }

  // ── Vuelos: todos los de llegada del día ─────────────────────────────────────────
  function vueloEst(fl, dia) {
    let e = null; try { e = W.RendioVuelos && RendioVuelos.para ? RendioVuelos.para(fl, dia, 'lle') : null; } catch (x) { e = null; }
    if (!e || e.status === 'unknown') return { t: '', c: '' };
    if (e.status === 'cancelled') return { t: 'cancelado', c: 'mal' };
    if (e.status === 'diverted') return { t: 'desviado', c: 'mal' };
    if (e.status === 'landed') return { t: `aterrizó ${hm(e.actualAt || e.estimatedAt || e.schedAt)}`, c: 'bi' };
    const d = e.delayMin;
    return d == null ? { t: e.status === 'in_air' ? 'en vuelo' : '', c: '' } : d >= 5 ? { t: `${d} min tarde`, c: d >= 15 ? 'mal' : '' } : d <= -5 ? { t: `${-d} min antes`, c: '' } : { t: 'a tiempo', c: '' };
  }
  function vuelos() {
    const src = O.board ? O.board.vueltas.map(deTablero) : mias(), por = new Map();
    src.filter((m) => !m.sal).forEach((m) => m.g.forEach((x) => {
      if (!x.fl) return;
      const req = x.leg.reqAt || (m.b && (m.b.stops.find((z) => z.id === x.stop) || {}).req_at) || null;
      const dia = req ? new Date(req).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }) : (O.board && O.board.day) || '';
      const r = por.get(x.fl + dia) || { fl: x.fl, dia, ms: x.ms, hm: x.hm, q: [], req, mio: null };
      r.q.push(x.n); if (m.mia && m.v) r.mio = m.v.id; if (isFinite(x.ms) && !(r.ms >= x.ms)) { r.ms = x.ms; r.hm = x.hm; }
      por.set(x.fl + dia, r);
    }));
    const l = [...por.values()].sort((a, b) => a.ms - b.ms);
    if (!l.length) return '<h2>Vuelos</h2><div class="o-va">' + ic('Llega', 38) + '<b>Hoy no hay vuelos de llegada</b></div>';
    return '<h2>Vuelos</h2><div class="o-v" style="display:block;padding:4px 16px"><div>' + l.map((r) => {
      const e = vueloEst(r.fl, r.dia);
      return `<button type="button" class="o-pe o-vu" data-o="vuelo" data-fl="${esc(r.fl)}" data-dia="${esc(r.dia)}" data-req="${esc(r.req || '')}" data-q="${esc(r.q.join('|'))}"><span class="o-n1"><time>${esc(r.hm)}</time> <b>${esc(r.fl)}</b> <small>(${esc(y(r.q))})</small></span><span class="o-de"><small class="${e.c}">${esc(e.t)}</small></span></button>`;
    }).join('') + '</div></div>';
  }

  // ── Chat: uno solo; arriba se cambia de persona ──────────────────────────────────
  const RAP = ['Ya voy en camino', 'Llegué, estoy afuera', 'Voy 5 minutos tarde'];
  const hayEquipo = () => { try { const r = W.ChatTurno && ChatTurno.resumen(); return !!r && r.falta === false && r.member; } catch (e) { return false; } };
  const nEquipo = () => { try { return hayEquipo() ? ChatTurno.resumen().n || 0 : 0; } catch (e) { return 0; } };
  function gente() {
    const c = act(), l = (c ? [c] : []).concat(mias().filter((m) => !m.est && !m.venc)).flatMap((m) => m.g.filter((x) => x.rid && (!x.est || x.est === 'si')).map((x) => ({ rid: x.rid, n: x.n, vid: m.v.id })));
    // Al que le estoy escribiendo no se me va de la lista aunque su vuelta termine.
    if (O.con && O.con !== 'equipo' && !l.some((x) => x.rid === O.con)) {
      const v = RT.vueltas.find((z) => z.legs.some((k) => k.rid === O.con)); const k = v && v.legs.find((z) => z.rid === O.con);
      if (k) l.unshift({ rid: O.con, n: first(k.name), vid: v.id });
    }
    return l;
  }
  function chat() {
    const g = gente(), eq = hayEquipo();
    if (!O.con || (O.con !== 'equipo' && !g.some((x) => x.rid === O.con)) || (O.con === 'equipo' && !eq && g.length)) O.con = eq ? 'equipo' : g[0] ? g[0].rid : 'equipo';
    return `<div class="o-cq" role="group" aria-label="Con quién">${eq || !g.length ? `<button type="button" data-o="con" data-rid="equipo" aria-pressed="${O.con === 'equipo'}">Equipo${nEquipo() ? '<i class="o-pt"></i>' : ''}</button>` : ''}`
      + g.map((x) => `<button type="button" data-o="con" data-rid="${esc(x.rid)}" aria-pressed="${O.con === x.rid}">${esc(x.n)}${RT.unread[x.rid] ? '<i class="o-pt"></i>' : ''}</button>`).join('') + '</div>';
  }
  function chatCuerpo(box) {
    if (O.chatDe === O.con && box.firstChild) return;
    chatSuelta(); O.chatDe = O.con;
    if (O.con === 'equipo') {
      if (W.ChatTurno && hayEquipo()) { box.innerHTML = ''; ChatTurno.montar(box, { rol: 'driver' }); }
      else box.innerHTML = `<div class="o-va">${ic('MessageCircle', 38)}<b>El chat del equipo</b><span>Se abre cuando empieza tu turno.</span></div>`;
      return;
    }
    const x = gente().find((z) => z.rid === O.con); if (!x) { box.innerHTML = ''; return; }
    RT.chat = { rid: x.rid, vid: x.vid, name: x.n }; RT.chatMsgs = [];
    box.innerHTML = `<div class="rt-thread" id="rt-thread"><div class="rt-chat-empty">Escríbele si no lo encuentras o si vas retrasado.</div></div>`
      + `<div class="o-ra">${RAP.map((t) => `<button type="button" data-rt="qr" data-q="${esc(t)}">${esc(t)}</button>`).join('')}</div>`
      + `<div class="o-es"><input id="rt-chat-in" maxlength="500" autocomplete="off" placeholder="Escríbele a ${esc(x.n)}" aria-label="Mensaje para ${esc(x.n)}"><button type="button" class="rt-send" data-rt="send" disabled aria-label="Enviar">${ic('Send', 20)}</button></div>`;
    const inp = box.querySelector('#rt-chat-in');
    inp.addEventListener('input', () => { const b = box.querySelector('.rt-send'); if (b) b.disabled = !inp.value.trim(); });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); M.chatSend(inp.value); } });
    M.chatSync();
    if (RT.chatPoll) clearInterval(RT.chatPoll);
    RT.chatPoll = setInterval(() => { if (!document.hidden) M.chatSync(); }, 5000);
  }
  function chatSuelta() {
    if (O.chatDe === 'equipo' && W.ChatTurno) ChatTurno.desmontar();
    O.chatDe = null; RT.chat = null; RT.chatMsgs = [];
    if (RT.chatPoll) { clearInterval(RT.chatPoll); RT.chatPoll = null; }
  }
  function irChat(rid) {
    M.closeSheet();
    if (O.tab === 'ruta') O.sc = (q('.o-li') || {}).scrollTop || 0;
    O.tab = 'chat'; entra(); O.con = rid || 'equipo';
    paint(true);
  }

  // ── Más ──────────────────────────────────────────────────────────────────────────
  const MAS = [['avail', 'CalOk', 'Disponibilidad'], ['schedule', 'Calendar', 'Mi horario'], ['requests', 'Cambio', 'Solicitudes'], ['horas', 'Clock', 'Mis horas'], ['perfil', 'User', 'Perfil']];
  const filaInsp = (t) => `<button type="button" class="o-fi" data-o="insp"><span class="o-ci">${ic('Shield', 21)}</span><span><b>Hacer la inspección</b><small>${esc(t.inspeccion)}</small></span>${ic('ChevronRight', 20)}</button>`;
  // ── El carro de quien apoya sin abrir turno (0206) ───────────────────────────────
  // Con turno, la placa sale del turno. Sin turno la dice al entrar, y es lo que ve el tripulante.
  const sinTurno = () => !!W.DriverOp.turno && !W.DriverOp.turno().activo;
  const comoEs = (c) => [c.marca, c.color && c.color.toLowerCase()].filter(Boolean).join(' ');
  const apoyoCarro = () => (sinTurno() && O.apoyo && O.apoyo.carro) || null;
  async function traeApoyo(pregunta) {
    if (!sinTurno() || !Api.opApoyoCarro) return;
    try { O.apoyo = await Api.opApoyoCarro(); } catch (e) { return; }   // sin señal o sin 0206: entra igual
    if (!RT.open || !sinTurno()) return;
    paint();
    if (pregunta && !O.apoyo.turno && !O.apoyo.carro && !RT.sheet && !M.active()) pideCarro();
  }
  function pideCarro(otro) {
    const a = O.apoyo || {}, f = a.flota || [], c = a.carro;
    if (otro || !f.length) {
      hoja('carro', '¿En qué carro vas?', `<input class="o-ca" id="op-ca-p" maxlength="8" autocapitalize="characters" autocomplete="off" placeholder="Placa" aria-label="Placa"><input class="o-ca" id="op-ca-m" maxlength="40" autocomplete="off" placeholder="Marca" aria-label="Marca"><input class="o-ca" id="op-ca-c" maxlength="30" autocomplete="off" placeholder="Color" aria-label="Color"><span class="o-nt" id="op-ca-e" role="alert"></span><button type="button" class="o-q me" data-o="caotro">Listo</button>`);
      const i = document.getElementById('op-ca-p'); if (i) i.focus();
      return;
    }
    hoja('carro', '¿En qué carro vas?', '<span class="o-nt">Es lo que ven los tripulantes para reconocerte.</span>'
      + f.map((v) => `<button type="button" class="o-q" data-o="caflota" data-id="${esc(v.id)}"><span class="o-a1${c && c.id === v.id ? '' : ' ex'}">${ic(c && c.id === v.id ? 'Check' : 'Car', 17)}</span><span>${esc(v.placa)}<small>${esc([comoEs(v), v.quien ? `lo tiene ${v.quien}` : ''].filter(Boolean).join(' · '))}</small></span></button>`).join('')
      + `<button type="button" class="o-q" data-o="caform"><span class="o-a1 ex">${ic('Car', 17)}</span><span>Otro carro<small>${c && !f.some((v) => v.id === c.id) ? `Vas en ${esc([comoEs(c), c.placa].filter(Boolean).join(' · '))}` : 'Placa, marca y color'}</small></span></button>`);
  }
  async function ponCarro(o, el) {
    if (O.caB) return; O.caB = true; if (el) el.disabled = true;
    try {
      const c = await Api.opApoyoCarroPoner(o); O.apoyo = Object.assign({}, O.apoyo, { carro: c });
      M.closeSheet(); avisa(`Vas en ${[comoEs(c), c.placa].filter(Boolean).join(' · ')}`); paint();
    } catch (e) {
      const t = (e && e.message) || 'No se pudo guardar: revisa la señal', d = document.getElementById('op-ca-e');
      if (d) { d.textContent = t; d.className = 'o-nt mal'; } else avisa(t, { icon: 'AlertTriangle' });
    } finally { O.caB = false; if (el && el.isConnected) el.disabled = false; }
  }
  function mas() {
    const t = W.DriverOp.turno ? W.DriverOp.turno() : {};
    return '<h2>Más</h2>' + (W.DriverOp.filaEntrega ? W.DriverOp.filaEntrega() : '')
      + (t.inspeccion ? filaInsp(t) : '')
      + MAS.map(([k, i, n]) => `<button type="button" class="o-fi" data-o="fuera" data-k="${k}"><span class="o-ci">${ic(i, 21)}</span><span><b>${n}</b></span>${ic('ChevronRight', 20)}</button>`).join('')
      + (t.activo ? `<button type="button" class="o-fi" data-o="fin"><span class="o-ci">${ic('Bandera', 21)}</span><span><b>Terminar turno</b></span>${ic('ChevronRight', 20)}</button>`
        : (O.apoyo && !O.apoyo.turno ? `<button type="button" class="o-fi" data-o="carro"><span class="o-ci">${ic('Car', 21)}</span><span><b>Tu carro</b><small>${esc(apoyoCarro() ? [comoEs(apoyoCarro()), apoyoCarro().placa].filter(Boolean).join(' · ') : 'Di en cuál vas')}</small></span>${ic('ChevronRight', 20)}</button>` : '')
          + `<button type="button" class="o-fi" data-o="salir"><span class="o-ci">${ic('ChevronLeft', 21)}</span><span><b>Volver al inicio</b><small>No has abierto turno</small></span>${ic('ChevronRight', 20)}</button>`);
  }

  // ── Pintar ───────────────────────────────────────────────────────────────────────
  function marco() {
    return '<div class="opx"><header class="o-cab"></header><div class="o-li" tabindex="-1"><div class="o-va"><span>Cargando tus vueltas…</span></div></div><div class="o-pie" hidden></div><nav class="o-nav" aria-label="Menú del turno"></nav></div>';
  }
  function pon(el, html) { if (!el || el._h === html) return false; el.innerHTML = html; el._h = html; return true; }
  function cabeza() {
    const c = M.active(), sin = ((O.board && O.board.vueltas) || []).map(deTablero).filter((m) => !m.mia && !m.drv && !m.est && !m.venc).length;
    const cola = M.enCola ? M.enCola() : 0;
    const est = cola && !navigator.onLine ? `<i class="o-pg mal"></i>Sin señal: lo tuyo se guarda aquí` : c ? (RT.sharing ? '<i class="o-pg on"></i>Compartiendo tu ubicación' : '<i class="o-pg mal"></i>Prende la ubicación del celular') : esc(turnoCarro() ? `Carro ${turnoCarro()}`.replace(/^Carro Carro/i, 'Carro') : apoyoCarro() ? [comoEs(apoyoCarro()), apoyoCarro().placa].filter(Boolean).join(' · ') : 'Listo para salir');
    return `<span class="o-dn"><b>En operación</b><small>${est}</small></span><button type="button" class="o-sos" data-rt="sos" data-v="${c ? esc(c.id) : ''}">SOS</button>`
      + (O.tab === 'ruta' ? `<div class="o-sg" role="group" aria-label="Qué vueltas ver"><button type="button" data-o="ver" data-k="mias" aria-pressed="${O.ver === 'mias'}">Mis vueltas</button><button type="button" data-o="ver" data-k="todas" aria-pressed="${O.ver === 'todas'}">Todas${sin ? `<em aria-label="${sin} sin conductor">${sin}</em>` : ''}</button></div>` : '');
  }
  function pie() {
    const a = accion();
    if (RT.fallo && !RT.vueltas.length) return '';
    if (O.tab !== 'ruta' && !(a.m && a.m.est === 'cur')) return '';
    const ren = O.tab === 'ruta' && O.ver === 'mias' && a.m ? `<div class="o-qu">${acciones(a.m, a)}</div>` : '';
    if (a.cod) return ren + `<label class="o-cof"><span>Código de ${esc(a.x.n)}</span><input class="o-cod${a.len > 2 ? ' c4' : ''}" data-cod="${esc(a.x.k)}" inputmode="numeric" pattern="[0-9]*" autocomplete="one-time-code" maxlength="${a.len}" placeholder="${'·'.repeat(a.len)}"></label>`;
    // Sin turno abierto (la vuelta venía de antes) no hay turno que terminar.
    if (a.k === 'fin' && W.DriverOp.turno && !W.DriverOp.turno().activo) return ren + '<button type="button" class="o-gb gr1" data-o="salir">Volver al inicio</button>';
    return ren + `<button type="button" class="o-gb${a.gris ? ' gr1' : ''}" data-o="gran" data-k="${a.k}">${esc(a.tx)}</button>`;
  }
  const NAV = [['ruta', 'Route', 'Ruta'], ['vuelos', 'Plane', 'Vuelos'], ['chat', 'MessageCircle', 'Chat'], ['mas', 'Menu', 'Más']];
  function nav() {
    const sn = nEquipo() > 0 || mias().some((m) => m.est !== 'done' && m.g.some((x) => x.rid && RT.unread[x.rid]));
    const ped = pasesParaMi().length > 0;
    return NAV.map(([k, i, t]) => `<button type="button" data-o="tab" data-k="${k}"${O.tab === k ? ' aria-current="page"' : ''}>${ic(i, 23, 1.8)}${(k === 'chat' && sn) || (k === 'ruta' && ped && O.tab !== 'ruta') ? '<i class="o-nu" role="img" aria-label="Nuevo"></i>' : ''}${t}</button>`).join('');
  }
  let antesTab = null;
  function paint(arriba) {
    const r = raiz(); if (!r || !RT.open || RT.cargando) return;
    if (RT.drag) return;                     // con el dedo encima no se le mueve nada
    const li = r.querySelector('.o-li'), sc = li.scrollTop;
    r.classList.toggle('cam', O.cam);
    pon(r.querySelector('.o-cab'), cabeza());
    guardaMapa();
    if (O.tab === 'chat') {
      li.classList.add('ch');
      if (antesTab !== 'chat' || !li.querySelector('.o-chb')) { li.innerHTML = '<div class="o-cqh"></div><div class="o-chb"></div>'; li._h = null; O.chatDe = null; }
      pon(li.querySelector('.o-cqh'), chat());
      chatCuerpo(li.querySelector('.o-chb'));
    } else {
      if (antesTab === 'chat') { chatSuelta(); li._h = null; }
      li.classList.remove('ch');
      pon(li, O.tab === 'vuelos' ? vuelos() : O.tab === 'mas' ? mas() : ruta());
      li.scrollTop = arriba ? 0 : sc;
    }
    antesTab = O.tab;
    const p = r.querySelector('.o-pie'), h = pie(), nuevoPie = pon(p, h); p.hidden = !h;
    pon(r.querySelector('.o-nav'), nav());
    alto(); poneMapa(); reloj();
    if (nuevoPie && arriba) { const e = li.querySelector('.o-pe.aq'); if (e && e.scrollIntoView && O.tab === 'ruta') e.scrollIntoView({ block: 'nearest' }); }
  }
  function alto() {
    const r = raiz(), u = document.getElementById('driver-ruta-ui'); if (!r || !u) return;
    const p = r.querySelector('.o-pie'), n = r.querySelector('.o-nav');
    u.style.setProperty('--op-b', ((p.hidden || O.fuera ? 0 : p.offsetHeight) + n.offsetHeight + 10) + 'px');
  }
  function reloj() {
    const v = M.active(); if (!v) return;
    const t = M.waitLeft(v), e = q('.o-rj'), w = q('.o-esp'); if (e) e.textContent = t > 0 ? seg(t) : '';
    if (!w) return;
    const l = v.legs[S(v).idx] || {}, f = first(l.name), ya = t <= 0, [n, tt, tx] = ['.o-aro>b', '.o-est>b', '.o-est>small'].map((c) => w.querySelector(c));
    const di = (el, x) => { if (el.textContent !== x) el.textContent = x; };
    w.classList.toggle('ya', ya); w.querySelector('.o-arp').style.strokeDashoffset = String(ARO * (1 - Math.min(1, Math.max(0, t) / M.waitSec())));
    di(n, ya ? '0:00' : seg(t)); di(tt, ya ? 'Espera cumplida' : 'Tiempo de espera');
    di(tx, ya ? `Si ${f} no sale, marca «No se presentó»` : l.guest ? `${f} no tiene la app: llama si no sale` : `${f} ve este mismo reloj en su app`);
  }

  // ── El mapa: uno solo, dentro de la tarjeta; no se rehace en cada toque ───────────
  let mapa = null;   // { aid, orden, paso, el }
  function guardaMapa() { if (mapa && mapa.el.parentNode) mapa.el.remove(); }
  function pseudo(m) {   // una vuelta del equipo, con la forma que entiende el motor
    const apt = { k: 'apt', name: 'JMC' }, l = m.g.map((x) => Object.assign({ rid: x.k }, x.leg));
    return { id: 'x', assignmentId: m.aid, type: m.sal ? 'salida' : 'llegada', legs: m.sal ? l.concat([apt]) : [apt].concat(l), _s: { started: false, idx: 0, phase: 'road', res: {}, done: false } };
  }
  function poneMapa() {
    const h = q('.o-mh'), quita = () => { if (mapa) { M.mapDrop('op'); mapa = null; } };
    if (!h) { if (!q('.o-li.ch')) quita(); return; }
    if (typeof L === 'undefined') { h.remove(); return; }
    const aid = h.dataset.mapa, v0 = motor(aid), b = delTablero(aid), v = v0 || (b ? pseudo(deTablero(b)) : null); if (!v) { h.remove(); return; }
    const orden = aid + v.legs.map((l) => l.rid || 'a').join(), s = S(v), paso = `${s.started}${s.idx}${s.phase}`, H = RT.maps.op;
    if (mapa && mapa.orden === orden && H) {
      h.append(mapa.el); H.v = v;
      try { H.map.invalidateSize(); } catch (e) { /* */ }
      if (mapa.paso !== paso) { mapa.paso = paso; M.mapPaint(H); M.mapFit(H); }
      return;
    }
    quita();
    const el = document.createElement('div'); el.className = 'o-mapa'; h.append(el);
    mapa = { aid, orden, paso, el }; M.mapMount('op', el, v, 'op');
  }

  // ── Avisos de abajo, con «Deshacer» ──────────────────────────────────────────────
  function avisa(m, o) {
    o = o || {};
    if (O.mudo && o.icon !== 'AlertTriangle') return;
    const h = document.getElementById('rt-toast-host'); if (!h) { if (typeof W.toast === 'function') W.toast(m); return; }
    clearTimeout(O.avT);
    if (!o.undo) O.des = null; else O.des = o.undo;
    h.innerHTML = `<div class="op-av" role="status"><span>${esc(m)}</span>${o.undo ? '<button type="button" data-o="undo">Deshacer</button>' : o.ver ? `<button type="button" data-o="ab2" data-aid="${esc(o.ver)}">Ver</button>` : ''}</div>`;
    O.avT = setTimeout(quitaAviso, o.ms || (o.undo ? 8000 : 4500));
  }
  function quitaAviso() { clearTimeout(O.avT); O.des = null; const h = document.getElementById('rt-toast-host'); if (h) h.innerHTML = ''; }
  // Foto del avance de una vuelta, para devolverla exactamente a como estaba.
  function foto(v) {
    const s = S(v);
    return { s: Object.assign({}, s, { res: Object.assign({}, s.res) }), done: v.done, st: v.legs.map((l) => [l.rid, l.stopStatus, l.arrivedAt]) };
  }
  function devuelve(v, f) {
    Object.assign(S(v), f.s, { res: Object.assign({}, f.s.res) }); v.done = f.done;
    f.st.forEach(([rid, st, at]) => { const l = v.legs.find((x) => x.rid === rid); if (l) { l.stopStatus = st; l.arrivedAt = at; } });
  }
  // Hace algo que se puede deshacer: la marca espera 8 s en el teléfono antes de salir.
  function conDeshacer(m, texto, fn, tipo) {
    const f = foto(m.v), aid = m.aid; let id = null;
    O.mudo++;
    try { id = M.retener(8000, fn); } finally { O.mudo--; }
    avisa(typeof texto === 'function' ? texto() : texto, { undo: async () => {
      const v = motor(aid); if (!v) { avisa('Esa vuelta ya cambió', { icon: 'AlertTriangle' }); return; }
      if (id && !M.quitarRetenida(id)) {
        if (tipo !== 'ini') { avisa('Ya se había enviado. Si fue un error, escríbele a coordinación.', { icon: 'AlertTriangle', ms: 7000 }); return; }
        try { await Api.opDeshacerInicio(aid); } catch (e) { avisa((e && e.message) || 'No se pudo deshacer', { icon: 'AlertTriangle' }); return; }
      }
      devuelve(v, f); M.save();
      if (M.active()) M.gpsStart(); else M.gpsStop();
      O.tab = 'ruta'; O.ver = 'mias'; O.dat = null; avisa('Listo, quedó como estaba'); paint(true);
    } });
  }

  // ── El botón grande ──────────────────────────────────────────────────────────────
  function hacer(k) {
    const a = accion(); if (a.k !== k || RT.busy) { paint(); return; }
    const m = a.m; O.dat = O.cerr = null;
    if (k === 'fin') { terminar(); return; }
    entra(); O.tab = 'ruta'; O.ver = 'mias'; O.mapa = null; O.ab = null;
    if (k === 'ini') {
      const nx = laDe(m);
      if (M.abiertaOtra(m.v.id)) { M.start(m.v.id); return; }
      O.sel = null;
      conDeshacer(m, `Iniciaste la de las ${nx}`, () => M.start(m.v.id), 'ini');
    } else if (k === 'llegue') {
      M.arrive(m.v.id, false);
      const v = motor(m.aid);
      if (v && S(v).phase === 'at' && !navigator.onLine) avisa('Guardado. Se avisa cuando vuelva la señal');
      else if (v && S(v).phase === 'at') avisa(a.x ? (a.x.guest ? `${a.x.n} no tiene la app: si no sale, llama` : `Le avisamos a ${a.x.n} que llegaste`) : 'Les avisamos que ya estás en JMC');
    } else if (k === 'sube') sube(a, true);
    else if (k === 'sale') {
      if (RT.suelta && RT.suelta.aid === m.aid) { M.leaveApt(m.v.id); return; }
      const n = van(m).length;
      conDeshacer(m, () => (n ? 'Saliste de JMC' : finTxt(m)), () => M.leaveApt(m.v.id));
    } else if (k === 'dejo') dejar(a);
    paint(true);
  }
  function finTxt(m) { const n = sig(), od = n && otroDia(n); return `Terminaste la de las ${laDe(m)}.${od ? ` La próxima es ${od} a las ${laDe(n)}` : n ? ` Sigue la de las ${laDe(n)}` : ''}`; }
  function dejar(a, ya) {
    const m = a.m, st = m.v.legs[S(m.v).idx], pt = st ? legPt(st) : null, km = RT.lastPos && RT.sharing && pt ? hav(RT.lastPos, pt) : null;
    const lim = st && st.k === 'apt' ? M.FAR_APT_KM : M.FAR_HOME_KM;
    if (!ya && km != null && km > lim && (a.x || van(m).length)) {
      hoja('lejos', a.x ? `¿Ya dejaste a ${a.x.n}?` : '¿Ya estás en JMC?', `<span class="o-nt">Tu ubicación dice que estás a ${esc(M.kmTxt(km))} ${a.x ? 'de su casa' : 'del aeropuerto'}.</span><button type="button" class="o-q me" data-o="dejo-si">${a.x ? 'Sí, ya se bajó' : 'Sí, ya los dejé'}</button><button type="button" class="o-q ce" data-o="cie">Todavía no</button>`);
      return;
    }
    if (st && st.k === 'drop') conDeshacer(m, () => (S(m.v).done ? finTxt(m) : `${a.x.n} ya está en su casa`), () => M.drop(m.v.id));
    else conDeshacer(m, () => finTxt(m), () => M.finish(m.v.id));
  }
  // En JMC cada persona se marca aparte. Primero se quita el «Deshacer» anterior: es de otra persona.
  async function enJmc(a, val, texto) {
    const m = a.m, k = a.x.k; quitaAviso(); O.mudo++;
    try { await M.setRes(m.v.id, k, val); } finally { O.mudo--; }
    if (S(m.v).res[k]) avisa(navigator.onLine ? texto : texto.replace('Le avisamos', 'Se avisa cuando vuelva la señal'), { undo: () => vuelve(m.aid, k) });
    paint();
  }
  // A bordo: con código lo confirma la base; sin código (o sin cuenta) se puede deshacer.
  function sube(a, limpio) {
    const m = a.m, x = a.x; O.dat = null;
    if (a.jmc) { enJmc(a, 'nocode', `${x.n} a bordo`); return; }
    conDeshacer(m, `${x.n} a bordo${limpio ? '' : ' sin código'}`, () => { M.write({ f: 'board', rid: x.k, code: null, sin: true }); x.leg.stopStatus = 'picked_up'; delete RT.code[x.k]; M.advance(m.v, { [x.k]: 'nocode' }); });
  }
  async function vuelve(aid, k) {
    const v = motor(aid); if (!v) return;
    O.mudo++;
    try { await M.setRes(v.id, k, undefined); } finally { O.mudo--; }
    O.dat = aid + '|' + k; paint();
  }
  async function codigo(inp) {
    const a = accion(); if (!a.cod || inp.dataset.cod !== a.x.k) return;
    const t = inp.value = inp.value.replace(/\D/g, '').slice(0, a.len); inp.classList.remove('er');
    if (t.length < a.len) return;
    const bien = String(a.x.leg.meetCode || '').trim() === t, m = a.m, x = a.x;
    let ok = false;
    if (bien) { quitaAviso(); inp.disabled = true; O.mudo++; try { ok = await M.board(m.v, x.leg, t, false, true); } finally { O.mudo--; } }
    if (ok) { O.dat = null; avisa(`${x.n} a bordo`, a.jmc ? { undo: () => vuelve(m.aid, x.k) } : {}); paint(true); return; }
    if (bien) { inp.disabled = false; avisa(RT.lastBoardErr || 'No se pudo marcar: revisa la señal', { icon: 'AlertTriangle' }); inp.value = ''; return; }
    inp.value = ''; inp.placeholder = 'No es'; inp.classList.add('er');
    try { if (navigator.vibrate) navigator.vibrate(60); } catch (e) { /* */ }
    setTimeout(() => { if (inp.isConnected && !inp.value) { inp.placeholder = '·'.repeat(a.len); inp.classList.remove('er'); } }, 2200);
  }
  function noEsta() {
    const a = accion(); if (!a.x) return;
    if (a.jmc) { enJmc(a, 'notarrived', `${a.x.n} no llegó. Le avisamos`); return; }
    const t = M.waitLeft(a.m.v);
    if (t > 0) { avisa(`Espera ${seg(t)} más: es el tiempo acordado`); return; }
    M.noShow(a.m.v.id);
  }
  function waze() {
    const a = accion(), st = a.m && a.m.v && a.m.v.legs[S(a.m.v).idx], p = st && legPt(st);
    if (!p) { avisa('No tenemos el punto en el mapa: llama y pregunta la dirección', { icon: 'AlertTriangle' }); return; }
    W.open(`https://waze.com/ul?ll=${p[0]},${p[1]}&navigate=yes`, '_blank');
  }
  function terminar() {
    const c = act();
    if (c) { avisa(`Primero termina la vuelta de las ${laDe(c)}`, { icon: 'AlertTriangle' }); return; }
    M.soltarRetenidas();
    if (W.DriverOp.cerrarTurno) W.DriverOp.cerrarTurno();
  }

  // ── Hojas ────────────────────────────────────────────────────────────────────────
  const cab = (t) => `<div class="o-hc"><b>${esc(t)}</b><button type="button" class="o-x" data-o="cie" aria-label="Cerrar">${ic('X', 22)}</button></div>`;
  function hoja(kind, t, html) {
    const s = RT.sheet;
    if (s && s.kind === kind && document.querySelector('#rt-sheet-host .op-hoja')) { document.querySelector('#rt-sheet-host .op-hoja').innerHTML = cab(t) + html; return; }
    M.openSheet(kind, `<div class="op-hoja" role="dialog" aria-label="${esc(t)}">${cab(t)}${html}</div>`);
  }
  // Soltar: la vuelta entera o una sola persona, en cualquier etapa.
  function abreSoltar(aid, k) {
    const m = (motor(aid) && deMotor(motor(aid))) || null; if (!m) return;
    const x = k ? m.g.find((z) => z.k === k && soltable(m, z)) : null;
    O.suelta = { aid, k: x ? x.k : null, op: {}, err: '' };
    pintaSoltar(); traeOpciones();
  }
  async function traeOpciones() {
    const s = O.suelta; if (!s) return; const kk = s.k || '';
    if (s.op[kk]) return;
    const m = deMotor(motor(s.aid)), x = s.k ? m.g.find((z) => z.k === s.k) : null;
    try { s.op[kk] = await Api.opPaseOpciones(s.aid, x ? x.stop : null); }
    catch (e) { s.op[kk] = { companeros: [], llegadas: [], err: e && e.falta ? 'Por ahora pídele el cambio a coordinación.' : ((e && e.message) || 'No se pudo consultar: revisa la señal') }; }
    if (O.suelta === s && RT.sheet && RT.sheet.kind === 'soltar') pintaSoltar();
  }
  function pintaSoltar() {
    const s = O.suelta, v = s && motor(s.aid); if (!v) { M.closeSheet(); return; }
    const m = deMotor(v), pend = m.g.filter((x) => !x.est), b = van(m), x = s.k ? m.g.find((z) => z.k === s.k) : null;
    const p = paseMio(m.aid, x ? x.stop : null), op = s.op[s.k || ''];
    const chips = pend.length && pend.length + b.length > 1 ? `<div class="o-qs" role="group" aria-label="Qué sueltas"><button type="button" data-o="sq" aria-pressed="${!x}">Toda la vuelta</button>${pend.map((z) => `<button type="button" data-o="sq" data-k="${esc(z.k)}" aria-pressed="${x === z}" aria-label="Solo a ${esc(z.n)}">${esc(z.n)}</button>`).join('')}</div>` : '';
    let h = '';
    if (p) {
      h = `<div class="o-q"><span class="o-a1 ex">${ic('Espera', 17)}</span><span>Esperando ${p.para ? 'a ' + esc(p.para) : 'a que alguien acepte'}<small>${x ? `${esc(x.n)} sigue contigo` : 'Sigue siendo tuya'} mientras tanto</small></span></div><button type="button" class="o-q me" data-o="paseno" data-id="${esc(p.id)}">${x ? `Me quedo con ${esc(x.n)}` : 'Me la quedo'}</button>`;
    } else {
      const cur = m.est === 'cur', sinNadie = cur && !m.g.some((z) => z.est) && S(v).idx === 0;
      if (!x && b.length) h += `<span class="o-nb">${ic('Users', 19)}<span>Llevas a ${esc(y(b.map((z) => z.n)))}. Quien la tome va hasta donde estás.</span></span>`;
      if (!x && sinNadie && S(v).phase === 'road') h += `<button type="button" class="o-q" data-o="error"><span class="o-a1 ex">${ic('RotateCcw', 16)}</span><span>La inicié por error<small>Vuelve a quedar sin iniciar</small></span></button>`;
      if (!op) h += '<span class="o-nt">Buscando quién puede…</span>';
      else {
        const lle = op.llegadas || [], sg = x && !m.sal && !lle.length && x.leg.reservationId && M.armaLlegada(v);
        h += lle.map((w) => `<button type="button" class="o-q" data-o="pasa" data-id="${esc(w.id)}" data-h="${esc(hm(w.start_at))}"><span class="o-a1 ex">${ic('Llega', 16)}</span><span>La de las ${esc(hm(w.start_at))}<small>${esc(w.quien || '')} · ${w.mine ? 'tuya' : w.driver ? 'con ' + esc(w.driver) : 'sin conductor'}</small></span></button>`).join('');
        if (sg) h += `<button type="button" class="o-q" data-o="otrocarro"><span class="o-a1 ex">${ic('Car', 17)}</span><span>El carro que sigue<small>Se demora: tú sales y ${esc(x.n)} va en el próximo</small></span></button>`;
        h += (op.companeros || []).slice(0, 4).map((c) => `<button type="button" class="o-q" data-o="para" data-id="${esc(c.dp)}"><span class="o-a1">${esc(c.nombre[0] || '')}</span><span>${esc(c.nombre)}<small class="${c.libre ? '' : 'mal'}">${c.libre ? 'Libre a esa hora' : c.choca ? `Va en la de las ${esc(hm(c.choca))}` : 'No alcanza'}</small></span></button>`).join('');
        if (op.err) h += `<span class="o-nb">${ic('AlertTriangle', 19)}<span>${esc(op.err)}</span></span><button type="button" class="o-q ce" data-o="equipo">Escribirle a coordinación</button>`;
        else h += `<button type="button" class="o-q" data-o="para"><span class="o-a1 ex">${ic('Users', 17)}</span><span>${(op.companeros || []).length ? 'El que pueda' : 'Avisarle a coordinación'}<small>${(op.companeros || []).length ? 'Les avisa a todos los del turno' : 'No hay más conductores en turno'}</small></span></button><span class="o-nt">${x ? `${esc(x.n)} sigue contigo` : 'Sigue siendo tuya'} hasta que alguien acepte.</span>`;
      }
    }
    hoja('soltar', pend.length + b.length > 1 ? 'Soltar' : 'Soltar la vuelta', chips + h);
  }
  async function pedirA(dp) {
    const s = O.suelta; if (!s || s.busy) return; s.busy = true;
    const m = deMotor(motor(s.aid)), x = s.k ? m.g.find((z) => z.k === s.k) : null;
    try {
      const r = await Api.opPaseCrear({ ruta: s.aid, parada: x ? x.stop : null, para: dp || null });
      M.closeSheet(); O.suelta = null;
      avisa(r && r.para ? `Le preguntamos a ${r.para}${x ? ` por ${x.n}` : ''}` : r && r.avisados ? 'Les preguntamos a todos los del turno' : 'Ya le avisamos a coordinación', { undo: r && r.id ? () => cancelaPase(r.id) : null });
      await trae(true);
    } catch (e) { s.busy = false; avisa((e && e.message) || 'No se pudo pedir: revisa la señal', { icon: 'AlertTriangle' }); }
  }
  async function cancelaPase(id) {
    const p = pases().find((z) => z.id === id);
    try { await Api.opPaseCancelar(id); O.mioPase = id; M.closeSheet(); avisa(p && p.tipo === 'pide' ? 'Listo, ya no la pides' : p && p.stop ? `Te quedas con ${p.quien}` : 'Listo, te la quedas'); }
    catch (e) { avisa((e && e.message) || 'No se pudo: revisa la señal', { icon: 'AlertTriangle' }); }
    await trae(true);
  }
  async function pasarA(dest, hora) {
    const s = O.suelta; if (!s || s.busy) return; s.busy = true;
    const m = deMotor(motor(s.aid)), x = m.g.find((z) => z.k === s.k); if (!x) return;
    try {
      const r = await Api.opLlegadaPasar(s.aid, x.stop, dest);
      O.mio[s.aid] = O.mio[dest] = Date.now() + 40000; O.suelta = null; M.closeSheet(true);
      avisa(`${x.n} pasó a la de las ${hora}${r && r.mine ? ', la tuya' : r && r.driver ? `, con ${r.driver}` : ''}. Ya les avisamos`, { ms: 6000 });
      await refresca();
    } catch (e) { s.busy = false; avisa((e && e.message) || 'No se pudo pasar: revisa la señal', { icon: 'AlertTriangle' }); }
  }
  async function otroCarro(aid, k) {
    const v = motor(aid), x = v && deMotor(v).g.find((z) => z.k === k); if (!x) return;
    if (M.sueltaPuede(v, x.leg)) {      // en JMC: el gesto de siempre, con 6 s para arrepentirse
      M.closeSheet(true); O.dat = null; O.mio[aid] = Date.now() + 40000;
      M.sueltaIniciar(aid, k); avisa(`${x.n} va en el carro que sigue`, { ms: 6000, undo: () => { M.sueltaDeshacer(); avisa(`${x.n} sigue contigo`); } }); return;
    }
    try {
      const r = await Api.driverLlegadaSoltar(aid, x.stop);
      O.mio[aid] = Date.now() + 40000; M.closeSheet(true); O.dat = null;
      avisa(r && r.kind === 'joined' ? `${x.n} va en la de las ${hm(r.start_at)}${r.driver_name ? ' con ' + r.driver_name : ''}` : `A ${x.n} le buscamos otro carro. Coordinación ya sabe`, { ms: 6000 });
      await refresca();
    } catch (e) { avisa((e && e.message) || 'No se pudo soltar: revisa la señal', { icon: 'AlertTriangle' }); }
  }
  async function porError(aid) {
    const v = motor(aid); if (!v) return;
    try { await M.soltarRetenidas(); await Api.opDeshacerInicio(aid); }
    catch (e) { avisa((e && e.message) || 'No se pudo: revisa la señal', { icon: 'AlertTriangle' }); return; }
    const s = S(v); Object.assign(s, { started: false, idx: 0, phase: 'road', at: null, startedAt: null, res: {} });
    M.save(); if (!M.active()) M.gpsStop();
    M.closeSheet(); avisa(`La de las ${laDe(deMotor(v))} quedó sin iniciar`); paint(true);
  }

  // Lo que me piden: sí o no, de un toque.
  function verPase(id) {
    const p = pases().find((x) => x.id === id && x.responde);
    if (!p) { if (O.boardAt && Date.now() - O.boardAt < 4000) avisa('Esa petición ya se cerró'); else trae(true).then(() => { if (pases().some((x) => x.id === id && x.responde)) verPase(id); else avisa('Esa petición ya se cerró'); }); return; }
    O.oidos[id] = 1; O.pase = id;
    const una = (quien, h, g) => `<div class="o-q"><span class="o-a1">${esc(quien[0])}</span><span>${esc(quien)}: la de las ${esc(h)}<small>${esc(g)}</small></span></div>`;
    if (p.tipo === 'pide') {
      const b = p.cambio && delTablero(p.cambio), c = b && deTablero(b);
      hoja('pase', c ? '¿Cambiamos?' : `${p.para} quiere hacer una tuya`, (c ? una('Tú', laDe(c), y(c.g.map((x) => x.n))) : '') + una(p.para, p.hora, p.quien)
        + `<button type="button" class="o-q me" data-o="pase-si" data-id="${esc(id)}">${c ? 'Sí, cambiemos' : 'Sí, que la haga'}</button><button type="button" class="o-q ce" data-o="pase-no" data-id="${esc(id)}">No, hago la mía</button>`);
      return;
    }
    const b = delTablero(p.route), m = b && deTablero(b), cur = m && m.est === 'cur';
    hoja('pase', p.stop ? `¿Recoges a ${p.quien}?` : `${p.dueno} ${p.dirigido ? 'te pasa' : 'busca quién haga'} una vuelta`,
      `<div class="o-q"><span class="o-a1 ex">${ic(p.sentido === 'salida' ? 'Sale' : 'Llega', 17)}</span><span>${esc(may(p.sentido))} de las ${esc(p.hora)}<small>${esc(p.quien)}${m && deben(m) ? ` · deben estar ${esc(deben(m))}` : ''}</small></span></div>`
      + (cur ? `<span class="o-nb">${ic('MapPin', 19)}<span>Ya arrancó: irías hasta donde está ${esc(p.dueno)}.</span></span>` : '')
      + `<button type="button" class="o-q me" data-o="pase-si" data-id="${esc(id)}">La hago yo</button><button type="button" class="o-q ce" data-o="pase-no" data-id="${esc(id)}">No puedo</button>`);
  }
  async function responde(id, si) {
    const p = pases().find((x) => x.id === id); if (O.resp) return; O.resp = true;
    try {
      const r = await Api.opPaseResponder(id, si);
      if (!si) O.no[id] = 1;
      if (si && r) [r.route, r.cambio, p && p.route].filter(Boolean).forEach((a) => { O.mio[a] = Date.now() + 40000; });
      M.closeSheet();
      avisa(!si ? (p && p.tipo === 'pide' ? 'Te la quedas. Ya le avisamos' : 'Listo, ya sabe que no puedes') : p && p.tipo === 'pide' ? (p.cambio ? 'Listo: cambiaron. Ya les avisamos a todos' : `Listo: ${p.para} hace la de las ${p.hora}`) : p && p.stop ? `Listo: recoges a ${p.quien}` : `Listo: la de las ${p ? p.hora : ''} es tuya`, { ms: 6000 });
      await refresca();
    } catch (e) { avisa((e && e.message) || 'No se pudo: revisa la señal', { icon: 'AlertTriangle' }); await trae(true); }
    finally { O.resp = false; }
  }
  async function tomo(aid, choca, b) {
    const m = deTablero(delTablero(aid)); if (!m || O.tom) return; O.tom = true; if (b) b.disabled = true;
    try {
      await Api.opTomar(aid);
      O.mio[aid] = Date.now() + 40000; O.ab = null; O.ver = 'mias';
      await refresca();
      avisa(choca ? `La de las ${laDe(m)} es tuya. Choca con otra: ya les avisamos a los jefes` : `La de las ${laDe(m)} es tuya. Ya les avisamos a los jefes`, { ms: 6000 });
    } catch (e) { avisa((e && e.message) || 'No se pudo tomar: revisa la señal', { icon: 'AlertTriangle' }); await trae(true); }
    finally { O.tom = false; if (b && b.isConnected) b.disabled = false; paint(); }
  }
  async function pido(aid, b) {
    const m = deTablero(delTablero(aid)), d = miaIgual(m); if (b) b.disabled = true;
    try { const r = await Api.opPaseCrear({ ruta: aid, cambio: d ? d.aid : null }); avisa(`Le preguntamos a ${(r && r.para) || m.drv}`, { undo: r && r.id ? () => cancelaPase(r.id) : null }); }
    catch (e) { avisa((e && e.message) || 'No se pudo pedir: revisa la señal', { icon: 'AlertTriangle' }); }
    await trae(true);
  }
  async function avisale(aid, b) {
    const t = (delTablero(aid) || {}).tomar; if (!t || !t.otro) return; if (b) b.disabled = true;
    try { await Api.opAvisarLibre(aid, t.otro.dp); O.avisado[aid] = t.otro.nombre; avisa(`Le avisamos a ${t.otro.nombre}`); }
    catch (e) { avisa((e && e.message) || 'No se pudo avisar: revisa la señal', { icon: 'AlertTriangle' }); }
    paint();
  }

  // Novedad: un toque para lo que ya pasa todos los días; lo grave sigue siendo el SOS.
  const NOV = [['mec', 'Wrench', 'Falla mecánica'], ['tra', 'Traffic', 'Trancón'], ['dir', 'MapPin', 'No encuentro la dirección'], ['otr', 'Puntos', 'Otra cosa']];
  function novedad(paso) {
    if (!paso) return hoja('nov', '¿Qué pasó?', `<div class="o-nv">${NOV.map(([k, i, t]) => `<button type="button" data-o="nv" data-k="${k}">${ic(i, 23)}${t}</button>`).join('')}</div>`);
    if (paso === 'mec') return hoja('nov', '¿Puedes seguir?', '<button type="button" class="o-q ce" data-o="nv2" data-k="mec" data-a="si">Sí, puedo seguir</button><button type="button" class="o-q me" data-o="nv2" data-k="mec" data-a="no">No, quedé varado</button>');
    if (paso === 'tra') return hoja('nov', '¿Por qué el trancón?', '<button type="button" class="o-q ce" data-o="nv2" data-k="tra" data-a="hab">Hay mucho tráfico</button><button type="button" class="o-q ce" data-o="nv2" data-k="tra" data-a="acc">Hay un accidente</button>');
    if (paso === 'otr') { hoja('nov', 'Cuéntanos', `<textarea id="op-nov-t" maxlength="500" placeholder="¿Qué pasó?" aria-label="Qué pasó"></textarea><button type="button" class="o-q me" data-o="nv2" data-k="otr">Enviar</button>`); setTimeout(() => { const t = document.getElementById('op-nov-t'); if (t) t.focus(); }, 250); return null; }
    return reporta('dir');
  }
  async function reporta(k, a) {
    const t = document.getElementById('op-nov-t'), txt = t ? t.value.trim() : '';
    if (k === 'otr' && txt.length < 3) { avisa('Escribe qué pasó'); return; }
    if (O.rep) return; O.rep = true;
    const c = act(), st = c && c.v.legs[S(c.v).idx], NOM = { mec: 'Falla mecánica', tra: 'Trancón', dir: 'No encuentro la dirección' };
    const det = k === 'mec' ? { puede_seguir: a === 'si' } : k === 'tra' ? { movimiento: 'lento', causa: a === 'acc' ? 'accidente' : 'habitual' } : {};
    try {
      await Api.reportIncident({ category: M.RT_CAT[k], description: txt || NOM[k] + (k === 'mec' ? (a === 'si' ? ': puede seguir' : ': quedó varado') : k === 'tra' && a === 'acc' ? ' por accidente' : st && k === 'dir' && st.k !== 'apt' ? ` de ${first(st.name)}` : ''),
        severity: k === 'mec' && a === 'no' ? 'high' : 'medium', reservationId: st && st.reservationId ? st.reservationId : null, details: det, latitude: RT.lastPos ? RT.lastPos[0] : null, longitude: RT.lastPos ? RT.lastPos[1] : null });
      M.closeSheet(); avisa(`${k === 'otr' ? 'Listo' : NOM[k]}: ya les avisamos a los jefes`, { ms: 5000 });
    } catch (e) { avisa('No se pudo enviar: ' + ((e && e.message) || 'revisa la señal'), { icon: 'AlertTriangle' }); }
    finally { O.rep = false; }
  }

  // ── Cambiar el orden de llevada (solo llegadas) ──────────────────────────────────
  function reordena(aid, de, a) {
    const v = motor(aid), m = v && deMotor(v); if (!m || de === a) return;
    const l = mueve(m), ids = l.map((x) => x.k), n = ids.slice(); n.splice(a, 0, n.splice(de, 1)[0]);
    aplica(aid, n, ids);
  }
  async function aplica(aid, orden, antes, callado) {
    const v = motor(aid); if (!v) return;
    const pon1 = (o) => {
      const pos = v.legs.map((l, i) => (o.includes(l.rid) ? i : -1)).filter((i) => i >= 0), L0 = o.map((k) => v.legs.find((l) => l.rid === k)).filter(Boolean);
      if (pos.length !== L0.length) return false;
      pos.forEach((i, k) => { v.legs[i] = L0[k]; }); delete v._roads; delete v._roadPaths; return true;
    };
    const s = S(v), prim = s.started && s.idx > 0 && s.phase === 'road' ? v.legs[s.idx].rid : null;
    if (!pon1(orden)) return;
    O.dat = null; O.mio[aid] = Date.now() + 40000; M.save(); paint();
    const nom = (o) => y(o.map((k) => first((v.legs.find((l) => l.rid === k) || {}).name)));
    if (!callado) avisa(`Ahora: ${nom(orden)}`, { undo: () => aplica(aid, antes, orden, true) }); else avisa(`Quedó como estaba: ${nom(orden)}`);
    RT.vivoBusy = true;
    try {
      await Api.opLlegadaOrdenar(aid, orden.map((k) => { const l = v.legs.find((x) => x.rid === k); return l.stopId || l.guestStopId; }));
      if (prim && v.legs[s.idx] && v.legs[s.idx].rid !== prim) M.markEnRoute(v);
    } catch (e) { pon1(antes); M.save(); paint(); avisa((e && e.message) || 'No se pudo cambiar el orden: revisa la señal', { icon: 'AlertTriangle' }); }
    finally { RT.vivoBusy = false; }
  }

  // ── Datos: el tablero del equipo ─────────────────────────────────────────────────
  function trae(ya) {
    if (O.boardP) return ya ? O.boardP.then(() => trae(false)) : O.boardP;
    if (!W.Api || !Api.opBoard || O.falta) return Promise.resolve();
    O.boardP = (async () => {
      let b = null;
      try { b = await Api.opBoard(); } catch (e) { O.boardErr = true; return; }
      if (!b) { O.falta = true; O.boardErr = true; return; }
      const antes = O.board; O.board = b; O.boardAt = Date.now(); O.boardErr = false;
      loQuePaso(antes, b);
      try {
        const dias = [...new Set(b.vueltas.filter((v) => v.direction === 'airport_to_home').flatMap((v) => v.stops.map((s) => (s.req_at ? new Date(s.req_at).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }) : null))).filter(Boolean))];
        if (dias.length && W.RendioVuelos && RendioVuelos.cargar) await RendioVuelos.cargar(dias);
      } catch (e) { /* sin vuelos: queda la hora pedida */ }
    })().finally(() => { O.boardP = null; if (RT.open) { paint(); if (O.suelta && RT.sheet && RT.sheet.kind === 'soltar') pintaSoltar(); } });
    return O.boardP;
  }
  // Qué pasó con lo que yo pedí, y si me están pidiendo algo.
  function loQuePaso(a, b) {
    const nuevos = b.pases.filter((p) => p.responde && !O.no[p.id] && !O.oidos[p.id]);
    if (nuevos.length) {
      nuevos.forEach((p) => { O.oidos[p.id] = 1; }); M.sonar();
      const v = nuevos[0]; if (!(O.tab === 'ruta' && !RT.sheet)) avisa(tiraTxt(v)[0], { ms: 9000 });
    }
    if (!a) return;
    a.pases.filter((p) => p.mio && !b.pases.some((x) => x.id === p.id)).forEach((p) => {
      if (O.mioPase === p.id) return;
      const v0 = a.vueltas.find((x) => x.id === p.route), v1 = b.vueltas.find((x) => x.id === p.route), quien = p.tipo === 'pide' ? p.dueno : p.para || (v1 && first(v1.driver)) || 'Un compañero';
      const acepto = p.stop ? !(v1 && v1.stops.some((s) => s.id === p.stop)) : v0 && v1 && v0.dp !== v1.dp;
      O.mio[p.route] = O.mio[p.cambio] = Date.now() + 40000;
      M.sonar();
      if (!acepto) avisa(p.tipo === 'pide' ? `${quien} se queda con su vuelta` : `${quien} no puede. ${p.stop ? `${p.quien} sigue contigo` : `La de las ${p.hora} sigue siendo tuya`}`, { ms: 7000 });
      else avisa(p.tipo === 'pide' ? `${quien} aceptó. La de las ${p.hora} es tuya` : p.stop ? `${quien} aceptó: recoge a ${p.quien}` : `${quien} aceptó. La de las ${p.hora} ya es suya`, { ms: 7000 });
      setTimeout(() => M.vivoTick(), 0);
    });
  }
  async function refresca() { await Promise.all([trae(true), M.vivoTick()]); if (RT.faltaEncajar && M.encajarSePuede()) { RT.faltaEncajar = false; await M.vivoTick(); } paint(); }

  // ── Lo que el motor le pregunta a la pantalla ────────────────────────────────────
  // La que va haciendo, cuando cambia en la base: entra o sale gente sin tocar su avance.
  function fundir(o, n) {
    const s = S(o), cur = o.legs[s.idx], sigue = new Set(n.legs.map((l) => l.rid));
    const legs = o.legs.filter((l) => l.k === 'apt' || sigue.has(l.rid) || s.res[l.rid]);
    const apt = legs.findIndex((l) => l.k === 'apt');
    const nuevas = n.legs.filter((l) => l.k !== 'apt' && !o.legs.some((x) => x.rid === l.rid));
    if (nuevas.length) {
      if (o.type === 'salida' && cur && cur.k !== 'apt') legs.splice(apt < 0 ? legs.length : apt, 0, ...nuevas);
      else if (o.type === 'llegada' && s.idx === 0) legs.push(...nuevas);
      nuevas.forEach((l) => { l.nueva = true; });
    }
    // Lo que cambió de cada uno (hora, vuelo, nota…); el estado lo manda este teléfono.
    legs.forEach((l) => { const f = n.legs.find((x) => x.rid === l.rid && x.k === l.k); if (f && l.k !== 'apt') ['pickup', 'eta', 'etaAt', 'dl', 'reqAt', 'reqDay', 'flight', 'notes', 'phone', 'meetCode', 'meetingPoint', 'bags', 'addr', 'unit', 'lat', 'lng'].forEach((c) => { if (f[c] !== undefined) l[c] = f[c]; }); });
    const cambio = legs.length !== o.legs.length || nuevas.length;
    o.legs = legs; o.deadline = n.deadline; o.startAt = n.startAt; o.start = n.start; o.nota = n.nota;
    if (cambio) {
      delete o._roads; delete o._roadPaths;
      const i = cur ? legs.indexOf(cur) : -1;
      if (i >= 0) s.idx = i;
      else { s.idx = Math.min(s.idx, legs.length - 1); s.phase = 'road'; s.at = null; if (!crew(o).length) return n; M.markEnRoute(o); }
      M.save();
    }
    return o;
  }
  const yaNoEsMia = (o) => { const b = delTablero(o.assignmentId); return !!b && !b.mine && !!b.dp; };
  const loHiceYo = (aid) => (O.mio[aid] || 0) > Date.now();
  // Una vuelta que ya no es mía y no solté yo: se dice quién la tiene.
  async function meLaQuitaron(v) {
    const h = laDe(deMotor(v)), aid = v.assignmentId;
    await trae(true); if (loHiceYo(aid)) return;
    const b = delTablero(aid);
    avisa(b && b.driver ? `La de las ${h} ahora la hace ${nomDrv(b)}` : `Ya no haces la de las ${h}: coordinación la cambió`, { ms: 9000, icon: 'AlertTriangle' });
  }
  // «Luis dice que tú alcanzas la de las 8:20»: abre esa vuelta en «Todas».
  function verVuelta(aid) {
    entra(); M.closeSheet(); O.tab = 'ruta'; O.he = false; O.dat = null;
    const v = motor(aid); if (v) { ver('detail', v.id); return; }
    O.ver = 'todas'; O.ab = aid; paint(true);
    trae(true).then(() => {
      if (!delTablero(aid)) { avisa('Esa vuelta ya no está'); return; }
      paint(); const e = q(`.o-v[data-aid="${aid}"]`); if (e && e.scrollIntoView) e.scrollIntoView({ block: 'center' });
    });
  }
  const listaALaVista = () => O.tab === 'ruta' && O.ver === 'mias' && !O.fuera && !RT.sheet && !M.active();
  const tapaMensaje = () => O.tab === 'chat' && !O.fuera;
  function ver(id, vid) {
    const v = M.vById(vid); entra(); O.tab = 'ruta'; O.ver = 'mias';
    if (id === 'detail' && v) {
      O.ab = v.assignmentId; if (!M.active() && !S(v).started) O.sel = v.assignmentId; O.dat = null; paint();
      const e = q(`.o-v[data-aid="${v.assignmentId}"]`); if (e && e.scrollIntoView) e.scrollIntoView({ block: 'start' });
      return;
    }
    if (id === 'done' && v && !O.mudo) avisa(finTxt(deMotor(v)), { ms: 6000 });
    O.dat = null; paint(true);
  }

  // ── Abrir, cerrar, vivir ─────────────────────────────────────────────────────────
  function alAbrir() {
    iconos(); abierto = true;
    Object.assign(O, { tab: 'ruta', ver: 'mias', ab: null, sel: null, dat: null, he: false, mapa: null, fuera: null, suelta: null, pase: null, chatDe: null, kb: false });
    antesTab = null; mapa = null;
    document.body.classList.add('op-dentro');
    const u = document.getElementById('driver-ruta-ui'); if (u) u.classList.add('op-tema');
    const r = M.host(); if (r) r.classList.remove('op-fuera');
    enlaza(); trae(); O.apoyo = null; traeApoyo(true);
    if (O.poll) clearInterval(O.poll);
    O.poll = setInterval(() => { if (!document.hidden) trae(); }, 30000);
    if (W.ChatTurno && ChatTurno.alCambiar && !O.oye) O.oye = ChatTurno.alCambiar(() => { if (RT.open && on()) paint(); });
    if (W.ChatTurno && ChatTurno.refrescarResumen) ChatTurno.refrescarResumen().catch(() => {});
  }
  function abierta(o) { if (o.vista === 'chat') irChat(null); else paint(true); }
  function alCerrar() {
    chatSuelta(); if (mapa) { M.mapDrop('op'); mapa = null; }
    if (O.poll) { clearInterval(O.poll); O.poll = null; }
    clearTimeout(O.avT); O.des = null; O.fuera = null; abierto = null; O.board = null; O.boardAt = 0;
    document.body.classList.remove('op-dentro');
    const r = M.host(); if (r) r.classList.remove('op-fuera');
  }
  let falloT = 0, tarjetaMin = 0;
  function tick() {
    reloj();
    if (RT.fallo && Date.now() - falloT > 10000 && !document.hidden) { falloT = Date.now(); M.vivoTick(); }
    const mn = Math.floor(Date.now() / 30000); if (mn !== tarjetaMin) { tarjetaMin = mn; if (!RT.sheet) paint(); }   // «Sigue en 4 min»
  }
  let vivoT = 0;
  function vivo() {
    if (!RT.open || !raiz()) return;
    pon(q('.o-cab'), cabeza());
    if (Date.now() - vivoT > 4000 && O.tab === 'ruta' && O.ver === 'mias') { vivoT = Date.now(); const c = act(), e = c && q(`.o-v[data-aid="${c.aid}"]`); if (e) { const h = e.querySelector('.o-hr'), u = e.querySelector('.o-su'); if (h) h.textContent = titulo(c); if (u) u.innerHTML = sub(c); } }
  }
  // Disponibilidad, Mi horario, Solicitudes y Perfil son las de siempre: se ven debajo, con
  // el menú del turno puesto. La vuelta, la ubicación y los avisos siguen vivos.
  function sale(tab) {
    M.closeSheet(true); O.fuera = tab; M.host().classList.add('op-fuera'); alto();
    if (typeof W.setDriverTab === 'function') W.setDriverTab(tab === 'horas' ? 'perfil' : tab);
    if (tab === 'horas') setTimeout(() => { const e = document.getElementById('driver-horas') || document.getElementById('driver-horas-card'); if (e && e.scrollIntoView) e.scrollIntoView({ block: 'start' }); }, 500);
  }
  function entra() { if (!O.fuera) return; O.fuera = null; const r = M.host(); if (r) r.classList.remove('op-fuera'); }

  // ── Toques ───────────────────────────────────────────────────────────────────────
  let des = 0;   // el «clic» que sigue a un arrastre no toca nada
  function enlaza() {
    const root = M.host(); if (!root || root._op) return; root._op = true;
    root.addEventListener('click', (e) => {
      if (!on()) return;
      const el = e.target.closest('[data-o]'); if (!el || !root.contains(el) || el.disabled) return;
      if (Date.now() - des < 350) { e.preventDefault(); return; }
      M.desbloquearSonido();
      toque(el.dataset.o, el, e);
    });
    root.addEventListener('input', (e) => { if (on() && e.target.dataset && e.target.dataset.cod) codigo(e.target); });
    root.addEventListener('keydown', (e) => {
      const b = e.target.closest && e.target.closest('button[data-as]'), d = { ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (!on() || !b || !d) return; e.preventDefault();
      const k = b.dataset.as, aid = k.slice(0, k.indexOf('|')), rid = k.slice(k.indexOf('|') + 1), v = motor(aid); if (!v) return;
      const l = mueve(deMotor(v)), i = l.findIndex((x) => x.k === rid), n = i + d; if (n < 0 || n >= l.length) return;
      reordena(aid, i, n); const z = q(`button[data-as="${CSS.escape(k)}"]`); if (z) z.focus();
    });
    root.addEventListener('pointerdown', dedo);
    // Con el teclado abierto: el código y el chat quedan a la vista.
    const kb = () => {
      const u = document.getElementById('driver-ruta-ui'), r = raiz(), vv = W.visualViewport; if (!u || !r || !vv || !on()) return;
      const ae = document.activeElement, esc1 = ae && /^(INPUT|TEXTAREA)$/.test(ae.tagName) && u.contains(ae), k = !!esc1 && W.innerHeight - vv.height > 120;
      r.classList.toggle('kb', k); r.classList.toggle('kbch', k && O.tab === 'chat');
      if (k) { u.style.height = vv.height + 'px'; u.style.transform = `translateY(${vv.offsetTop}px)`; } else { u.style.height = ''; u.style.transform = ''; }
      const th = document.getElementById('rt-thread'); if (k && th) th.scrollTop = 99999;
      alto();
    };
    if (W.visualViewport) { W.visualViewport.addEventListener('resize', kb); W.visualViewport.addEventListener('scroll', kb); }
    root.addEventListener('focusout', () => setTimeout(kb, 60));
    W.addEventListener('online', () => { if (RT.open && on()) { trae(); paint(); } });
    W.addEventListener('offline', () => { if (RT.open && on()) paint(); });
  }
  function toque(o, el, e) {
    const d = el.dataset, aid = d.aid;
    if (o === 'tab') {
      if (O.tab === 'ruta' && !O.fuera) O.sc = (q('.o-li') || {}).scrollTop || 0;
      const mismo = O.tab === d.k && !O.fuera; entra();
      if (d.k === 'ruta' && mismo) { O.ver = 'mias'; O.ab = null; O.mapa = null; }
      if (d.k === 'chat' && !mismo) { const s = gente().find((x) => RT.unread[x.rid]); if (nEquipo() && !s) O.con = 'equipo'; else if (s) O.con = s.rid; }
      O.tab = d.k; paint(true);
      if (d.k === 'ruta' && !mismo) { const l = q('.o-li'); if (l) l.scrollTop = O.sc; M.porVerPintar(); }
      if (d.k === 'vuelos') { trae(); }
      return;
    }
    if (o === 'ver') { O.ver = d.k; O.ab = null; O.mapa = null; O.he = false; paint(true); if (d.k === 'todas') trae(); return; }
    if (o === 'gran') { hacer(d.k); return; }
    if (o === 'salir') { M.host() && W.DriverRutas.close(); return; }
    if (o === 'undo') { const f = O.des; quitaAviso(); if (f) f(); return; }
    if (o === 'ab') {
      const m = motor(aid) && deMotor(motor(aid)), ab = O.ab === aid; O.dat = null; O.mapa = null;
      O.ab = ab ? null : aid;
      // Tocar otra tarjeta mía la pone de primera en el botón grande (por si no hace la que seguía).
      if (m && !ab && !m.est && !M.active() && O.ver === 'mias') O.sel = aid;
      paint(); const z = q(`.o-v[data-aid="${aid}"]`); if (z && z.scrollIntoView) z.scrollIntoView({ block: 'nearest' }); return;
    }
    if (o === 'ab2') { quitaAviso(); O.tab = 'ruta'; O.ab = aid; entra(); paint(); return; }
    if (o === 'elige') { O.sel = aid; O.ab = null; paint(true); return; }
    if (o === 'pe') { if (e.target.closest('.o-dt') && !e.target.closest('.o-chv')) return; const c = accion(), abierto1 = !!el.closest('.o-pe').querySelector('.o-dt'); O.dat = abierto1 ? null : d.k; O.cerr = abierto1 && c.x && c.m.aid + '|' + c.x.k === d.k ? d.k : null; paint(); return; }
    if (o === 'he') { O.he = !O.he; paint(); return; }
    if (o === 'mapa') { O.mapa = O.mapa === aid ? null : aid; paint(); const z = q(`.o-mh[data-mapa="${aid}"]`); if (z && z.scrollIntoView) z.scrollIntoView({ block: 'nearest' }); return; }
    if (o === 'waze') { waze(); return; }
    if (o === 'sin') { sube(accion()); paint(true); return; }
    if (o === 'no') { noEsta(); return; }
    if (o === 'vuelve') { const i = d.k.indexOf('|'); vuelve(d.k.slice(0, i), d.k.slice(i + 1)); return; }
    if (o === 'nov') { novedad(); return; }
    if (o === 'nv') { novedad(d.k); return; }
    if (o === 'nv2') { reporta(d.k, d.a); return; }
    if (o === 'cie') { M.closeSheet(); return; }
    if (o === 'dejo-si') { const a = accion(); M.closeSheet(true); if (a.k === 'dejo') { dejar(a, true); paint(true); } return; }
    if (o === 'soltar') { const k = O.dat && O.dat.startsWith(aid + '|') ? O.dat.slice(aid.length + 1) : null; abreSoltar(aid, k); return; }
    if (o === 'sq') { if (O.suelta) { O.suelta.k = d.k || null; pintaSoltar(); traeOpciones(); } return; }
    if (o === 'para') { pedirA(d.id); return; }
    if (o === 'pasa') { pasarA(d.id, d.h); return; }
    if (o === 'otrocarro') { const s = O.suelta; if (s) otroCarro(s.aid, s.k); return; }
    if (o === 'error') { if (O.suelta) porError(O.suelta.aid); return; }
    if (o === 'paseno') { cancelaPase(d.id); return; }
    if (o === 'pase') { verPase(d.id); return; }
    if (o === 'pase-si') { responde(d.id, true); return; }
    if (o === 'pase-no') { responde(d.id, false); return; }
    if (o === 'tomo') { tomo(aid, d.choca, el); return; }
    if (o === 'pide') { pido(aid, el); return; }
    if (o === 'avisale') { avisale(aid, el); return; }
    if (o === 'chat') { irChat(d.rid); return; }
    if (o === 'equipo') { irChat(null); return; }
    if (o === 'con') { O.con = d.rid; paint(); return; }
    if (o === 'vuelo') { M.flightOpen(null, d.fl, { code: d.fl, day: d.dia, quienes: (d.q || '').split('|'), reqAt: d.req || null }); return; }
    if (o === 'fuera') { sale(d.k); return; }
    if (o === 'fin') { terminar(); return; }
    if (o === 'carro') { pideCarro(); return; }
    if (o === 'caform') { pideCarro(true); return; }
    if (o === 'caflota') { ponCarro({ id: d.id }, el); return; }
    if (o === 'caotro') { const v = (k) => ((document.getElementById('op-ca-' + k) || {}).value || '').trim(); ponCarro({ placa: v('p'), marca: v('m'), color: v('c') }, el); return; }
    if (o === 'insp') { if (W.DriverOp.completar) W.DriverOp.completar(); return; }
    if (o === 'entregado' && W.DriverOp.entregado) { W.DriverOp.entregado(d.dia, d.band, d.un === '1').then(() => paint()); }
  }

  // El dedo: punticos = mover; deslizar a la izquierda = soltar a esa persona.
  function dedo(e) {
    if (!on() || (e.pointerType === 'mouse' && e.button !== 0) || RT.drag) return;
    const h = e.target.closest('button[data-as]');
    if (h) { arrastra(h, e); return; }
    const f = e.target.closest('[data-sw]'); if (!f || e.target.closest('button,a,input,label')) return;
    const x0 = e.clientX, y0 = e.clientY; let en = false, dx = 0;
    const mv = (p) => {
      if (p.pointerId !== e.pointerId) return; dx = Math.min(0, p.clientX - x0);
      if (!en) {
        if (Math.abs(p.clientY - y0) > 10 && Math.abs(p.clientY - y0) > -dx) { fin({}); return; }
        if (dx > -12) return;
        en = true; RT.drag = true; try { f.setPointerCapture(p.pointerId); } catch (x) { /* */ }
        f.classList.add('des'); f.parentNode.classList.add('rec');
      }
      f.style.transform = `translateX(${dx}px)`; f.classList.toggle('arm', -dx > f.offsetWidth * 0.38);
    };
    const fin = (p) => {
      ['pointermove', 'pointerup', 'pointercancel'].forEach((t, i) => f.removeEventListener(t, i ? fin : mv));
      if (!en) return; des = Date.now(); RT.drag = false;
      const si = p.type === 'pointerup' && -dx > f.offsetWidth * 0.38;
      f.style.transform = ''; f.classList.remove('des', 'arm'); if (f.parentNode) f.parentNode.classList.remove('rec');
      if (!si) { paint(); return; }
      const k = f.dataset.pe, i = k.indexOf('|'), aid = k.slice(0, i), rid = k.slice(i + 1), v = motor(aid), l = v && v.legs.find((z) => z.rid === rid);
      if (v && l && M.sueltaPuede(v, l)) otroCarro(aid, rid); else abreSoltar(aid, rid);
    };
    f.addEventListener('pointermove', mv); f.addEventListener('pointerup', fin); f.addEventListener('pointercancel', fin);
  }
  function arrastra(h, e) {
    const k = h.dataset.as, c = k.indexOf('|'), aid = k.slice(0, c), v = motor(aid); if (!v) return; e.preventDefault();
    const l = mueve(deMotor(v)), i = l.findIndex((x) => x.k === k.slice(c + 1)), li = q('.o-li');
    const f = l.map((x) => q(`[data-pe="${CSS.escape(aid + '|' + x.k)}"]`)), R = f.map((x) => x.getBoundingClientRect()), y0 = e.clientY, s0 = li.scrollTop, al = R[i].height; let n = i;
    RT.drag = true; try { h.setPointerCapture(e.pointerId); } catch (x) { /* */ } f[i].classList.add('lev');
    const mv = (p) => {
      const d = p.clientY - y0 + li.scrollTop - s0;
      n = R.reduce((a, r, j) => a + (j < i && R[i].top + d < r.top + r.height / 2 ? -1 : j > i && R[i].bottom + d > r.top + r.height / 2 ? 1 : 0), i);
      f.forEach((x, j) => { x.style.transform = j === i ? `translateY(${d}px)` : j > i && j <= n ? `translateY(${-al}px)` : j < i && j >= n ? `translateY(${al}px)` : ''; });
    };
    const fin = (p) => {
      h.removeEventListener('pointermove', mv); h.removeEventListener('pointerup', fin); h.removeEventListener('pointercancel', fin);
      f.forEach((x) => { x.style.transform = ''; x.classList.remove('lev'); }); des = Date.now(); RT.drag = false;
      if (p.type === 'pointerup' && n !== i) reordena(aid, i, n); else paint();
    };
    h.addEventListener('pointermove', mv); h.addEventListener('pointerup', fin); h.addEventListener('pointercancel', fin);
  }

  W.DriverOp = Object.assign(W.DriverOp || {}, {
    on, nueva: encendida, volver: () => { entra(); O.tab = 'ruta'; paint(); }, verVuelta, marco, alAbrir, alAbrirHoja: quitaAviso, abierta, alCerrar, paint, ver, irChat, verPase, listaALaVista, fundir, yaNoEsMia, loHiceYo, meLaQuitaron, tick, vivo, avisa, tapaMensaje,
    iconos, ic, _O: O, _t: { deMotor, deTablero, accion, laDe, mueve, reordena, gente, trae },
  });
})();
