// driver-op-inicio.js — antes y después de la operación (0205, dic-2026).
//
// Pedido de Harold (26-dic): «una cosa es iniciar la inspección e iniciar turno… y que no
// muestre ni las vueltas ni las hechas ni todas; en el momento que entre a la operación
// aparezca el nuevo módulo». Entonces:
//   · Fuera de turno, Inicio solo dice cuándo es su turno, con qué carro, y un botón.
//   · La inspección es una lista de 6 pasos con un solo botón que dice cuál sigue.
//   · Al firmar entra directo a la operación (driver-op.js); al cerrar el turno, vuelve.
// El asistente, el cierre y sus reglas siguen en shift-flow.js; aquí no se decide nada.
(function () {
  'use strict';
  const W = window, D = W.DriverOp, M = W.DriverRutas && W.DriverRutas._m;
  if (!D || !M) return;
  const { RT, esc, first, bogHM } = M, O = D._O, ic = D.ic;
  const I = { turno: null, turnoAt: 0, carro: '', vueltas: null, ent: false, cerro: 0, activo: null, poll: null, trayendo: null };
  // Cuándo cerró turno: queda en el teléfono, para que Inicio lo siga diciendo si reabre la app.
  const CERRO = 'rendio.op.cerro';
  function cerroYa(t) { I.cerro = t; try { if (t) localStorage.setItem(CERRO, state.profile.id + '|' + t); else localStorage.removeItem(CERRO); } catch (e) { /* modo privado */ } }
  function cerroDe() { if (!I.cerro) { try { const [u, t] = String(localStorage.getItem(CERRO) || '').split('|'); if (u === state.profile.id) I.cerro = Number(t) || 0; } catch (e) { /* modo privado */ } } return I.cerro; }
  const DIAS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const $1 = (id) => document.getElementById(id);
  const esDriver = () => { try { return !!state.profile && state.profile.role === 'driver'; } catch (e) { return false; } };
  const flujo = () => { try { return W.ShiftFlow && ShiftFlow.estado ? ShiftFlow.estado() : { est: 'cargando', shift: null }; } catch (e) { return { est: 'cargando', shift: null }; } };
  const asistente = () => { const w = $1('shift-wizard'); return !!w && !w.classList.contains('hidden'); };
  const codigo = (v) => (v ? v.internal_code || v.license_plate || '' : '');
  const diaBog = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  const mas = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  // Lo que sabe el turno abierto (y lo recuerda si la app se abre sin señal).
  function turno() {
    const e = flujo(), s = e.shift;
    if (!s) return { activo: false, est: e.est, carro: '', inspeccion: '', vence: false };
    const v = s.inspection_due_at, ya = v && Date.parse(v) < Date.now();
    return { activo: true, est: e.est, carro: codigo(s.vehicles), vence: !!v && !s.inspection_at_close,
      inspeccion: !v ? '' : s.inspection_at_close ? 'Te la pedimos al terminar el turno' : ya ? 'Se venció el plazo: hazla ya' : `Hazla antes de las ${bogHM(v)}` };
  }

  // ── ¿Dentro o fuera de la operación? ─────────────────────────────────────────────
  // Se llama cada vez que cambia el turno (shift-flow.js). Con turno abierto, la operación
  // se abre sola; al cerrarlo, se vuelve a Inicio.
  function revisar() {
    const si = esDriver() && D.nueva();
    document.body.classList.toggle('op-on', si);
    if (!si) return;
    D.iconos();
    const t = turno(), casa = panel();
    if (casa) { casa.classList.toggle('op-tarjeta', t.est === 'sinperfil'); document.body.classList.toggle('op-home', !casa.classList.contains('hidden')); }
    if (I.activo === true && !t.activo && t.est === 'libre') cerroYa(Date.now());
    else if (t.activo && I.cerro) cerroYa(0);
    if (t.est !== 'cargando' && t.est !== 'error') I.activo = t.activo;
    if (!asistente()) {
      if (t.activo && !RT.open) { abrir(); return; }
      if (RT.open && !t.activo && ['libre', 'borrador'].includes(t.est) && !RT.cargando && !M.active() && O.porTurno) { O.porTurno = false; W.DriverRutas.close(); return; }
      if (RT.open && t.activo) O.porTurno = true;
    }
    if (RT.open) D.paint(); else pinta();
  }
  function abrir(o) {
    if (RT.open || !W.DriverRutas) return Promise.resolve();
    O.porTurno = turno().activo;
    return Promise.resolve(W.DriverRutas.open(state.profile, o || {})).catch((e) => console.error('[operacion]', e));
  }
  // «Entras a operación»: 1,5 s, y ya está adentro.
  function entrar(txt) {
    D.iconos();
    const d = document.createElement('div'); d.className = 'op-ent'; d.setAttribute('role', 'status');
    d.innerHTML = `${ic('Volante', 60, 1.5)}<b>Entras a operación</b>${txt ? `<span>${esc(txt)}</span>` : ''}`;
    document.body.appendChild(d); O.cam = true;
    setTimeout(() => d.classList.add('sale'), txt && txt.length > 30 ? 2600 : 1400);
    setTimeout(() => { d.remove(); O.cam = false; }, txt && txt.length > 30 ? 3000 : 1800);
  }

  // ── Inicio, fuera de turno ───────────────────────────────────────────────────────
  const panel = () => document.querySelector('#driver-tabs-root .driver-panel[data-dtab="home"]');
  function caja() {
    let b = $1('driver-home-op'); const p = panel(); if (!p) return null;
    if (!b) {
      b = document.createElement('div'); b.id = 'driver-home-op'; b.className = 'op-ini'; p.prepend(b);
      b.addEventListener('click', toque);
    }
    try { if (typeof rcTheme === 'function' && rcTheme() === 'dark') b.dataset.noche = '1'; else delete b.dataset.noche; } catch (e) { /* claro */ }
    return b;
  }
  // «02:30 AM - 02:00 PM» → [150, 840] (minutos del día). El de la tarde termina al otro día.
  function franja(txt) {
    const r = [...String(txt || '').matchAll(/(\d{1,2})(?::(\d{2}))?\s*([ap])?/gi)].slice(0, 2).map((m) => { let h = Number(m[1]); const a = (m[3] || '').toLowerCase(); if (a === 'p' && h < 12) h += 12; if (a === 'a' && h === 12) h = 0; return h * 60 + Number(m[2] || 0); });
    if (r.length < 2) return null; if (r[1] <= r[0]) r[1] += 1440; return r;
  }
  const hhmm = (m) => `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  async function traeTurno() {
    if (I.trayendo) return I.trayendo;
    I.trayendo = (async () => {
      try {
        const hoy = diaBog(Date.now()), pid = state.profile.id, S1 = state.settings || {}, F = { morning: franja(S1.morning_label), afternoon: franja(S1.afternoon_label) };
        const sem = [...new Set([-1, 0, 7].map((n) => Scheduler.startOfWeekISO(mas(hoy, n))))], H = {};
        await Promise.all(sem.map(async (w) => { H[w] = await Api.getSchedule(w); }));
        const l = []; let hay = false;
        for (let n = -1; n < 8; n++) {
          const dia = mas(hoy, n), s = H[Scheduler.startOfWeekISO(dia)]; if (!s || !s.published || !s.data) continue; hay = hay || n >= 0;
          const c = s.data[DIAS[(new Date(dia + 'T12:00:00').getDay() + 6) % 7]] || {};
          ['morning', 'afternoon'].forEach((k) => {
            if (!(c[k] || []).includes(pid) || !F[k]) return;
            const base = Date.parse(dia + 'T00:00:00-05:00'), a = base + F[k][0] * 60000, z = base + F[k][1] * 60000, u = l[l.length - 1];
            if (u && a - u.z < 3600000) { u.z = z; u.fin = F[k][1]; u.doble = true; } else l.push({ dia, a, z, ini: F[k][0], fin: F[k][1], n });
          });
        }
        I.turno = { hay, t: l.find((x) => x.z > Date.now()) || null }; I.turnoAt = Date.now();
      } catch (e) { if (!I.turno) I.turno = { err: true, t: null }; }
      try {
        const id = Api.myPlanVehicleToday ? await Api.myPlanVehicleToday(state.profile.id) : null;
        if (id) { const v = (await Api.listVehiclesForShift()).find((x) => x.id === id); I.carro = codigo(v); } else I.carro = '';
      } catch (e) { /* sin plan: no se dice carro */ }
    })().finally(() => { I.trayendo = null; pinta(); });
    return I.trayendo;
  }
  const saludo = () => { const h = new Date().getHours(); return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches'; };   // también a las 4 a. m., que es cuando arrancan
  const conCarro = (c) => (/^carro/i.test(c) ? c : `Carro ${c}`);
  function tarjetaTurno() {
    const x = I.turno, t = x && x.t; let arriba = '', gran = '', abajo = '';
    if (!x) { arriba = 'Tu turno'; gran = 'Un momento…'; }
    else if (x.err) { arriba = 'Tu turno'; gran = 'Sin señal'; abajo = 'No pudimos traer tu horario.'; }
    else if (!t) { arriba = 'Tu turno'; gran = x.hay ? 'No tienes turnos esta semana' : 'Todavía no hay horario'; abajo = x.hay ? '' : 'Te avisamos cuando lo publiquen.'; }
    else {
      const hoy = diaBog(Date.now()), d = t.dia === hoy || t.a < Date.now() ? 'Tu turno de hoy' : t.dia === mas(hoy, 1) ? 'Tu turno de mañana' : `Tu próximo turno · ${new Date(t.dia + 'T12:00:00').toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric' })}`;
      const h = `${hhmm(t.ini)} – ${hhmm(t.fin)}`, v1 = primera(), cerca = t.a - Date.now() < 14 * 3600000;
      const car = cerca && (I.carro || (filas().find((r) => r.role === 'recibe') || {}).car || (filas().find((r) => r.role === 'recibe') || {}).plate || '');
      if (cerroDe() && Date.now() - I.cerro < 4 * 3600000) return `<div class="o-tu"><span>Turno terminado</span><b class="o-gh tx">Que descanses</b><span class="o-pv">${esc(d)}: ${h}</span></div>`;
      return `<div class="o-tu"><span>${esc(d)}</span><b class="o-gh">${h}</b>${car || t.doble ? `<span>${esc([car ? conCarro(car) : '', t.doble ? 'turno doble' : ''].filter(Boolean).join(' · '))}</span>` : ''}${v1 && cerca ? `<span class="o-pv">Tu primera vuelta es a las ${esc(v1)}</span>` : ''}</div>`;
    }
    return `<div class="o-tu"><span>${arriba}</span><b class="o-gh tx">${gran}</b>${abajo ? `<span>${abajo}</span>` : ''}</div>`;
  }
  function primera() {
    const v = (I.vueltas || []).find((x) => !x.done && !x.vencida); if (!v) return '';
    if (v.type !== 'lle') return v.start || '';
    const r = (v.legs || []).map((l) => Date.parse(l.reqAt || '')).filter(isFinite).sort((a, b) => a - b)[0];
    return r ? bogHM(new Date(r).toISOString()) : v.start || '';
  }

  // ── La entrega del carro (0140): la misma, en un renglón ─────────────────────────
  const filas = () => { try { return (W.DriverEntrega && DriverEntrega._st.rows) || []; } catch (e) { return []; } };
  const tel = (p) => String(p || '').replace(/[^\d+]/g, '');
  const llama = (p, n) => (p && tel(p.phone) ? `<a class="o-ll" href="tel:${esc(tel(p.phone))}">Llamar${n ? ' a ' + esc(n) : ''}</a>` : '');
  function filaEntrega() {
    return filas().filter((r) => r.role === 'entrega').map((r) => {
      const a = r.to ? first(r.to.name) : r.to_text || '', un = !!r.delivered_at;
      const q = un ? `Entregado a las ${bogHM(r.delivered_at)}` : a ? `A ${a}, a las ${bogHM(r.due_at)}` : `A las ${bogHM(r.due_at)}. Coordinación te dice a quién`;
      return `<div class="o-fi"><span class="o-ci">${ic('Llave', 21)}</span><span><b>Entregas el carro</b><small>${esc(q)}${un ? '' : llama(r.to) ? ' · ' + llama(r.to) : ''}</small></span><button type="button" class="o-ent${un ? ' un' : ''}" data-o="entregado" data-dia="${esc(r.op_day)}" data-band="${esc(r.band)}" data-un="${un ? 1 : 0}">${un ? 'Deshacer' : 'Entregado'}</button></div>`;
    }).join('');
  }
  async function entregado(dia, band, undo) {
    if (I.entB) return; I.entB = true;
    const dice = (t, o) => (RT.open ? D.avisa(t, o) : typeof W.toast === 'function' && W.toast(t));
    try { await Api.driverHandoverDelivered(dia, band, undo); dice(undo ? 'Listo: quedó sin entregar' : 'Listo. Le avisamos a quien recibe'); }
    catch (e) { dice('No se pudo: ' + ((e && e.message) || 'revisa la señal'), { icon: 'AlertTriangle' }); }
    finally { I.entB = false; }
    try { await DriverEntrega.render(); } catch (e) { /* queda lo último */ }
    if (!RT.open) pinta();
  }
  function filaRecibe() {
    return filas().filter((r) => r.role === 'recibe' && !r.received_at).map((r) => {
      const n = r.from ? first(r.from.name) : '';
      return `<button type="button" class="o-fi" data-oi="ent" aria-expanded="${I.ent}"><span class="o-ci">${ic('Llave', 21)}</span><span><b>Recibes el carro</b><small>${n ? `De ${esc(n)}, a` : 'A'} las ${esc(bogHM(r.due_at))}</small></span>${ic(I.ent ? 'ChevronUp' : 'ChevronRight', 20)}</button>`
        + (I.ent ? `<div class="o-fx">${r.delivered_at ? `${esc(n)} marcó que te lo entregó a las ${esc(bogHM(r.delivered_at))}. Revísalo al iniciar turno.` : 'Cuando lo recibas, inicia turno con ese carro.'}${r.plate || r.car ? ` Es el ${esc(r.car || r.plate)}.` : ''} ${llama(r.from, n)}</div>` : '');
    }).join('');
  }
  function filaSemana() {
    try {
      const f = avCounts().faltan; if (!f || !avEditable()) return '';
      return `<button type="button" class="o-fi" data-oi="semana"><span class="o-ci">${ic('CalOk', 21)}</span><span><b>Confirma tu semana</b><small>Cierra ${esc(avDeadline().when)}</small></span>${ic('ChevronRight', 20)}</button>`;
    } catch (e) { return ''; }
  }
  // Quien cubre vueltas sin abrir turno (un jefe que maneja, o alguien que ya cerró): si tiene
  // una de aquí a 3 horas, entra a hacerla. El botón grande sigue siendo «Iniciar turno».
  function sinTurno(t) {
    if (t.activo || !['libre', 'borrador', 'error'].includes(t.est)) return false;
    return (I.vueltas || []).some((v) => !v.done && !v.vencida && Date.parse(v.startAt || '') - Date.now() < 3 * 3600000);
  }
  function pinta() {
    if (!esDriver() || !D.nueva()) return;
    const b = caja(); if (!b || RT.open) return;
    const t = turno(), hoy = new Date().toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Bogota' });
    const listo = ['libre', 'borrador', 'error', 'activo'].includes(t.est);
    const btn = t.est === 'sinperfil' || t.est === 'suspendido' ? '' : `<div class="o-pie1"><div><button type="button" class="o-gb" data-oi="ini"${listo ? '' : ' disabled'}>${!listo ? 'Un momento…' : t.est === 'borrador' ? 'Continuar la inspección' : t.activo ? 'Entrar a la operación' : 'Iniciar turno'}</button>${sinTurno(t) ? '<button type="button" class="o-l2" data-oi="sin">Entrar sin abrir turno</button>' : ''}</div></div>`;
    const h = `<div class="o-cab1"><b>${saludo()}, ${esc(firstNameOf(state.profile))}</b><small>${esc(hoy[0].toUpperCase() + hoy.slice(1))}</small></div>`
      + tarjetaTurno() + filaRecibe() + filaEntrega() + filaSemana() + '<div class="o-hue"></div>' + btn;
    if (b._h !== h) { b.innerHTML = h; b._h = h; }
    if (!I.turno || Date.now() - I.turnoAt > 10 * 60000) { if (!I.trayendo && !(I.turno && I.turno.err && Date.now() - (I.err || 0) < 20000)) { I.err = Date.now(); traeTurno(); } }
  }
  function toque(e) {
    const x = e.target.closest('[data-oi],[data-o]'); if (!x || x.disabled) return;
    if (x.dataset.o === 'entregado') { entregado(x.dataset.dia, x.dataset.band, x.dataset.un === '1'); return; }
    const a = x.dataset.oi;
    if (a === 'semana') { setDriverTab('avail'); return; }
    if (a === 'ent') { if (e.target.closest('a')) return; I.ent = !I.ent; pinta(); return; }
    if (a === 'sin') { M.desbloquearSonido(); abrir(); return; }
    if (a === 'ini') { M.desbloquearSonido(); if (turno().activo) abrir(); else ShiftFlow.openWizard(); }
  }
  // Las vueltas que trae Inicio: solo sirven para decir a qué hora es la primera y para
  // volver a entrar si quedó una andando (la app se cerró a mitad de camino).
  function vueltasInicio(vs) {
    if (!esDriver() || !D.nueva()) return false;
    I.vueltas = vs || [];
    if (W.DriverRutas.deepLink && /^#\/(viaje|ruta|chat-turno)/i.test(String(location.hash || ''))) { O.porTurno = turno().activo; W.DriverRutas.deepLink(state.profile); return true; }
    // La que va haciendo: ya marcó a alguien, o la inició en este teléfono y va por el primero.
    let mia = {}; try { mia = (JSON.parse(localStorage.getItem('rendio-rt-v2-' + state.profile.id) || '{}') || {}).v || {}; } catch (e) { /* modo privado */ }
    const inicio = (v) => { const s = mia[v.assignmentId]; return !!s && !s.done && !v.vencida && (!s.day || s.day === v.day); };
    const andando = I.vueltas.some((v) => !v.done && (inicio(v) || (v.legs || []).some((l) => l.stopStatus && l.stopStatus !== 'pending')));
    if (andando && !RT.open && !asistente()) abrir(); else pinta();
    return true;
  }
  function alCambiarTab(name) {
    if (!esDriver() || !D.nueva()) return;
    document.body.classList.toggle('op-home', name === 'home');
    if (name === 'home' && RT.open && O.fuera) D.volver();
    if (name === 'home' && !RT.open) revisar();
  }

  // ── La inspección: 6 pasos en una lista, un botón que dice el que sigue ───────────
  // p = { pasos:[{n,d,ok}], k:paso que sigue, boton, sub?, nota?, segundo? }
  function pasosHTML(p) {
    return `<div class="op-lista"${noche() ? ' data-noche="1"' : ''}><div class="o-lc"><button type="button" id="sf-back" aria-label="Volver">${ic('ChevronLeft', 22)}</button><span><b>Inspección</b><small>${esc(p.sub || `Paso ${p.k + 1} de ${p.pasos.length}`)}</small></span></div>`
      + `<div class="o-ins">${p.pasos.map((s, i) => `<button type="button" class="o-ip${s.ok ? ' ok' : i === p.k ? ' ya' : ''}" data-paso="${i}"${s.ok || i === p.k ? '' : ' disabled'}><span class="o-nu1">${s.ok ? ic('Check', 17, 2.4) : i + 1}</span><b>${esc(s.n)}</b><small>${esc(s.d)}</small></button>`).join('')}</div>`
      + (p.nota ? `<p class="o-nt">${esc(p.nota)}</p>` : '')
      + `<div class="o-lp"><div><button type="button" class="o-gb" id="sf-next">${esc(p.boton)}</button>${p.segundo ? `<button type="button" class="o-l2" id="${p.segundo.id}">${esc(p.segundo.t)}</button>` : ''}</div></div></div>`;
  }
  const noche = () => { try { return typeof rcTheme === 'function' && rcTheme() === 'dark'; } catch (e) { return false; } };

  // Con la app a la vista: la entrega, el turno y las vueltas se releen cada minuto.
  setInterval(() => {
    if (document.hidden || !esDriver() || !D.nueva()) return;
    if (W.DriverEntrega) DriverEntrega.render().then(() => { if (RT.open) D.paint(); else pinta(); }, () => {});
    if (RT.open) return;
    if (document.body.classList.contains('op-home') && !asistente() && typeof renderDriverHomeRuta === 'function') renderDriverHomeRuta(true).catch(() => {});
  }, 60000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !esDriver() || !D.nueva() || asistente()) return;
    if (W.ShiftFlow && ShiftFlow.refresh && flujo().est !== 'cargando') ShiftFlow.refresh().catch(() => {});
    if (!RT.open && document.body.classList.contains('op-home') && typeof renderDriverHomeRuta === 'function') renderDriverHomeRuta(true).catch(() => {});
  });

  Object.assign(D, { turno, revisar, enOperacion: () => RT.open && D.on(), abrir, entrar, pinta, vueltasInicio, alCambiarTab, filaEntrega, entregado, pasosHTML,
    cerrarTurno: () => { if (W.ShiftFlow && ShiftFlow.cerrar) ShiftFlow.cerrar(); }, completar: () => { if (W.ShiftFlow && ShiftFlow.completar) ShiftFlow.completar(); }, _I: I });
})();
