// admin-encuesta.js — Encuesta de opinión del jefe (0183, 28-nov-2026).
//
// La pantalla «Encuesta de opinión» de la consola (Rutas › Análisis):
//   · el interruptor: encendida, a cada tripulante le sale UNA vez al abrir la app
//     y tiene que responderla; apagada, a nadie le sale (las respuestas se quedan);
//   · el resumen: cuántos han respondido, la calificación promedio, el reparto de
//     estrellas y cuántos dijeron que tuvieron problemas;
//   · las respuestas, con nombre: lo que cada uno quisiera que implementáramos y
//     el problema que tuvo. Primero quienes reportaron más problemas.
//
// Todo sale de window.ApiEncuesta (0183). No hay consulta por detrás: se trae al
// abrir la pantalla y con «Refrescar».
//
// Contrato (lo usan core.js y admin-consola.js):
//   window.renderEncuesta() — pinta y carga (setTab('encuesta'))
(function () {
  'use strict';

  const TZ = 'America/Bogota';
  const FILTERS = [['all', 'Todas'], ['problems', 'Con problemas'], ['wish', 'Con propuesta']];
  const PROB = { none: ['ok', 'Ninguno'], some: ['wait', 'Algunos'], many: ['out', 'Muchos'] };

  // data: undefined = cargando · null = no se pudo (o falta 0183) · {…}
  const st = { bound: false, req: 0, data: undefined, err: '', filter: 'all', busy: false, toggleErr: '' };

  const AP = () => window.ApiEncuesta || null;
  const root = () => document.getElementById('encuesta-ui');
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const svg = (id, cls) => '<svg class="icon' + (cls ? ' ' + cls : '') + '"><use href="#' + id + '"/></svg>';
  function fecha(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleString('es-CO', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    } catch (_) { return ''; }
  }
  function toastMsg(m) { if (typeof window.toast === 'function') window.toast(m); }
  function why(title, body) {
    // eslint-disable-next-line no-undef
    return typeof rdWhy === 'function' ? rdWhy(title, body) : '';
  }
  const wrap = (fn) => (typeof fn === 'function' ? Promise.resolve().then(fn) : Promise.resolve(null));
  const errText = (e) => (e && e.message) || 'No se pudo completar';
  const estrellas = (n) => '★★★★★'.slice(0, Math.max(0, Math.min(5, n)));
  const coma = (n) => String(n).replace('.', ',');

  function load() {
    const P = AP();
    const req = ++st.req;
    if (!P) { st.data = null; paint(); return Promise.resolve(); }
    return wrap(() => P.adminOverview()).then(v => {
      if (req !== st.req) return;
      st.data = v == null ? null : v;
      st.err = '';
      paint();
    }, e => {
      if (req !== st.req) return;
      st.data = null; st.err = errText(e);
      paint();
    });
  }

  // ── Pintado ────────────────────────────────────────────────────────────────
  const isOn = () => !!(st.data && st.data.settings && st.data.settings.enabled === true);

  function headHTML() {
    const d = st.data;
    const cnt = d && d.answered ? '<span class="sh-ct">' + esc(d.answered) + '</span>' : '';
    return '<div class="sh-phead"><div>'
      + '<h1>Encuesta de opinión ' + cnt + '</h1>'
      + '<p>Lo que respondieron los tripulantes: cómo les ha parecido el servicio, si han tenido problemas con la app y qué les gustaría que implementáramos. <b>Va con nombre</b>, para poder llamar a quien tuvo un problema.</p>'
      + why('¿Cómo le sale al tripulante?', 'Con la encuesta encendida, a cada tripulante le sale <b>una sola vez</b> al abrir la app, en Inicio. No se puede cerrar: tiene que marcar las estrellas y decir si ha tenido problemas; las dos cajitas para escribir son opcionales. No le sale con un viaje en curso. Si el envío falla (sin señal), puede dejarla para después y le vuelve a salir la próxima vez.')
      + '</div><button class="set-btn ghost" data-en="refresh">' + svg('i-refresh') + 'Refrescar</button></div>';
  }
  function estadoHTML() {
    const err = st.toggleErr ? '<div class="en-err">' + esc(st.toggleErr) + '</div>' : '';
    if (isOn()) {
      return '<div class="en-state on">' + svg('i-check') + '<span><b>Encendida.</b> A cada tripulante le sale una vez al abrir la app y tiene que responderla.</span>'
        + '<button class="set-btn ghost sm" data-en="toggle" data-v="off"' + (st.busy ? ' disabled' : '') + '>' + (st.busy ? 'Guardando…' : 'Apagarla') + '</button></div>' + err;
    }
    return '<div class="en-state off">' + svg('i-zzz') + '<span><b>Apagada.</b> A nadie le sale. Las respuestas que ya llegaron se quedan.</span>'
      + '<button class="set-btn sm" data-en="toggle" data-v="on"' + (st.busy ? ' disabled' : '') + '>' + (st.busy ? 'Guardando…' : 'Encenderla') + '</button></div>' + err;
  }
  function emptyHTML(title, sub, retry) {
    return '<div class="en-empty"><b>' + esc(title) + '</b>' + (sub ? '<span>' + esc(sub) + '</span>' : '')
      + (retry ? '<button class="set-btn ghost" data-en="refresh">' + svg('i-refresh') + 'Reintentar</button>' : '') + '</div>';
  }

  function resumenHTML() {
    const d = st.data;
    const conProb = d.problems.some + d.problems.many;
    const faltan = Math.max(0, d.eligible - d.answered);
    const kpis = '<div class="en-kpis">'
      + '<div class="en-kpi"><small>Respondieron</small><b>' + esc(d.answered) + ' <em>de ' + esc(d.eligible) + '</em></b><span>'
      + (!faltan ? 'Ya respondieron todos.'
        : isOn() ? (faltan === 1 ? 'A la persona que falta le sale cuando entre.' : 'A los ' + faltan + ' que faltan les sale cuando entren.')
          : (faltan === 1 ? 'Falta 1; con la encuesta apagada no le sale.' : 'Faltan ' + faltan + '; con la encuesta apagada no les sale.')) + '</span></div>'
      + '<div class="en-kpi"><small>Calificación</small><b>' + (d.avg == null ? '—' : esc(coma(d.avg.toFixed(1)))) + ' <em>de 5</em></b><span>Promedio de las estrellas.</span></div>'
      + '<div class="en-kpi"><small>Con problemas</small><b>' + esc(conProb) + ' <em>de ' + esc(d.answered) + '</em></b><span>' + esc(d.problems.some) + ' «algunos» y ' + esc(d.problems.many) + ' «muchos».</span></div>'
      + '</div>';
    const max = Math.max(1, d.answered);
    const bars = [5, 4, 3, 2, 1].map(n => '<div class="en-bar"><span>' + n + ' ★</span><i style="--w:' + Math.round((d.stars[n] / max) * 100) + '%"></i><span>' + esc(d.stars[n]) + '</span></div>').join('');
    const dist = '<div class="en-panel"><div class="en-ph">Cómo les ha parecido</div><div class="en-bars">' + bars + '</div>'
      + '<div class="en-probs"><h4>Problemas con la app</h4>'
      + '<div><span>Ninguno</span><b>' + esc(d.problems.none) + '</b></div>'
      + '<div><span>Algunos</span><b>' + esc(d.problems.some) + '</b></div>'
      + '<div><span>Muchos</span><b>' + esc(d.problems.many) + '</b></div></div></div>';
    return kpis + '<div class="en-cols">' + dist + respuestasHTML() + '</div>';
  }

  const cumple = (a) => (st.filter === 'problems' ? a.problems !== 'none' : st.filter === 'wish' ? !!a.wish : true);
  function respuestaHTML(a) {
    const pr = PROB[a.problems] || PROB.none;
    const textos = (a.wish ? '<p><i>Quisiera:</i> ' + esc(a.wish) + '</p>' : '')
      + (a.problemNote ? '<p><i>Problema:</i> ' + esc(a.problemNote) + '</p>' : '');
    const ini = String(a.name || '').trim().split(/\s+/).slice(0, 2).map(x => x.charAt(0)).join('').toUpperCase() || '·';
    return '<div class="en-com"><span class="en-av">' + esc(ini) + '</span><div class="en-tx">'
      + '<b>' + esc(a.name) + ' <span class="en-stars" aria-label="' + esc(a.rating) + ' de 5">' + estrellas(a.rating) + '</span> <span class="en-tag ' + pr[0] + '">' + esc(pr[1]) + '</span></b>'
      + (textos || '<p class="en-mudo">No escribió nada.</p>')
      + '<small>' + esc(fecha(a.createdAt)) + (a.phone ? ' · ' + esc(a.phone) : '') + '</small>'
      + '</div></div>';
  }
  function respuestasHTML() {
    const d = st.data;
    const n = (k) => d.answers.filter(a => (k === 'problems' ? a.problems !== 'none' : k === 'wish' ? !!a.wish : true)).length;
    const filtro = '<div class="en-filter">' + FILTERS.map(([k, l]) => '<button data-en="filter" data-v="' + k + '"' + (st.filter === k ? ' class="on"' : '') + '>' + esc(l) + ' · ' + n(k) + '</button>').join('') + '</div>';
    const lista = d.answers.filter(cumple);
    const vacio = !d.answers.length
      ? ['Todavía no hay respuestas', isOn() ? 'Van llegando a medida que los tripulantes abren la app.' : 'Enciende la encuesta para empezar a recibirlas.']
      : ['Nadie con ese filtro', ''];
    return '<div class="en-panel"><div class="en-ph">Respuestas <small>Primero quienes tuvieron problemas</small></div>'
      + '<div class="en-pad">' + filtro + '</div>'
      + (lista.length ? lista.map(respuestaHTML).join('') : '<div class="en-pad">' + emptyHTML(vacio[0], vacio[1]) + '</div>')
      + '</div>';
  }

  function bodyHTML() {
    if (!AP()) return emptyHTML('La encuesta no está cargada', 'Falta api-encuesta.js en esta versión de la app.');
    if (st.data === undefined) return '<div class="en-empty"><span>Cargando…</span></div>';
    if (st.data === null) return emptyHTML('No se pudo cargar la encuesta', st.err || 'Puede faltar la migración 0183 o la sesión.', true);
    return estadoHTML() + resumenHTML();
  }
  function paint() {
    const r = root();
    if (!r) return;
    r.innerHTML = '<div class="en-wrap">' + headHTML() + '<div id="en-body">' + bodyHTML() + '</div></div>';
  }

  // ── Acciones ───────────────────────────────────────────────────────────────
  async function toggle(on) {
    const P = AP();
    if (!P || st.busy || !st.data) return;
    const pregunta = on
      ? '¿Encender la encuesta?\n\nA cada tripulante le va a salir una vez al abrir la app y tendrá que responderla.'
      : '¿Apagar la encuesta?\n\nA quien no la ha respondido ya no le va a salir. Las respuestas que llegaron se quedan.';
    if (typeof window.confirm === 'function' && !window.confirm(pregunta)) return;
    st.busy = true; st.toggleErr = ''; paint();
    try {
      const s = await P.adminSetEnabled(on);
      if (s && st.data) st.data.settings = s;
      toastMsg(on ? 'Encuesta encendida' : 'Encuesta apagada');
    } catch (e) { st.toggleErr = errText(e); }
    st.busy = false;
    paint();
  }

  function onClick(e) {
    const el = e.target.closest && e.target.closest('[data-en]');
    if (!el || !root() || !root().contains(el) || el.disabled) return;
    const a = el.getAttribute('data-en');
    if (a === 'refresh') { if (st.data === null) { st.data = undefined; paint(); } load(); return; }
    if (a === 'filter') { const v = el.getAttribute('data-v'); if (v && v !== st.filter) { st.filter = v; paint(); } return; }
    if (a === 'toggle') { toggle(el.getAttribute('data-v') === 'on'); }
  }
  function bind() {
    const r = root();
    if (!r || st.bound) return;
    st.bound = true;
    r.addEventListener('click', onClick);
  }

  function renderEncuesta() {
    bind();
    paint();
    load();
  }

  window.renderEncuesta = renderEncuesta;
})();
