// aux-encuesta.js — La encuesta de opinión del tripulante (0183, 28-nov-2026).
//
// QUÉ ES
// Una hoja que le sale a cada tripulante UNA sola vez al entrar a Inicio y que
// hay que responder (Harold: «que les salga una vez, y que sea obligatorio
// contestar, pero opcional la cajita de comentarios»):
//   · ¿Cómo te ha parecido el servicio?            → 1 a 5 estrellas (obligatoria)
//   · ¿Has tenido problemas con la app?            → Ninguno / Algunos / Muchos (obligatoria)
//   · ¿Qué te gustaría que implementáramos y por qué?   (opcional)
//   · Si tuviste problemas, cuéntanos                   (opcional)
//
// «UNA VEZ» VIVE EN LA BASE: la respuesta guardada es la marca. Quien ya
// respondió no vuelve a verla, ni en otro teléfono. Si la base dice que no está
// encendida, o no se puede saber (sin señal, base sin 0183), NO sale.
//
// OBLIGATORIA, PERO SIN ENCERRAR A NADIE
// No tiene botón de cerrar ni se cierra tocando afuera. «Enviar» se enciende al
// contestar las dos preguntas. La única salida sin responder aparece si el envío
// FALLA (sin señal, error de la base): ahí sale «Responder después», para que
// nadie se quede sin poder pedir su traslado por una encuesta. Le vuelve a salir
// la próxima vez que abra la app.
//
// CUÁNDO SALE (las mismas reglas del anuncio de una sola vez, aux-anuncio.js)
// Al entrar a Inicio, 1,6 s después. Nunca con un viaje en curso, ni en la
// bienvenida, ni encima de otra hoja (el anuncio de Navidad va primero), ni con
// «Hay una versión nueva» en pantalla, ni con la pestaña en segundo plano. Si en
// ese momento no le toca, se reintenta unas veces y, si no, a la próxima entrada.
//
// CÓMO SE PINTA
// NO usa la hoja del shell, porque esa se cierra tocando afuera y con el botón
// atrás. Es una capa propia dentro de #auxiliar-ui (rx-enc-bg), por encima de las
// hojas y por debajo del toast. El aspecto está en rx-aux-encuesta.css.
//
// Contrato:
//   window.AuxEncuesta = { alEntrar() }   — lo llama aux-rx-inicio.js
(function () {
  'use strict';

  const ESPERA_MS = 1600;     // después del anuncio de una sola vez (900 ms)
  const REINTENTO_MS = 5000;
  const REINTENTOS = 12;      // ~1 min esperando a que le toque; si no, otro día
  const ESTADO_MS = 10 * 60 * 1000;
  const LS = 'rendio.aux.encuesta.';
  const ESTRELLAS = ['', 'Muy malo', 'Malo', 'Regular', 'Bueno', 'Excelente'];
  const PROBLEMAS = [['none', 'Ninguno'], ['some', 'Algunos'], ['many', 'Muchos']];

  const AX = () => window.Auxiliar || null;
  const SH = () => window.AuxShell || null;
  const AP = () => window.ApiEncuesta || null;
  const safe = (f, fb) => { try { const v = f(); return v === undefined ? fb : v; } catch (_) { return fb; } };
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  function ic(n, s) { const sh = SH(); return sh && typeof sh.ic === 'function' ? sh.ic(n, s) : ''; }

  function perfil() { return safe(() => (AX() && AX().state && AX().state.profile) || null, null); }
  function quien() { const p = perfil(); return p && p.id ? String(p.id) : null; }
  function raiz() { return document.getElementById('auxiliar-ui'); }

  // ── ¿Le falta responder? (lo dice la base) ────────────────────────────────
  // E.pend: undefined = no se ha preguntado · true/false = lo que dijo la base.
  const E = { id: null, pend: undefined, key: '', at: 0, pidiendo: null, omitida: false };
  function deOtro() {
    const id = quien();
    if (id === E.id) return;
    E.id = id; E.pend = undefined; E.key = ''; E.at = 0; E.pidiendo = null; E.omitida = false;
  }
  function yaEnEsteTel(key) {
    const id = quien();
    return !!(id && key && safe(() => localStorage.getItem(LS + key + '.' + id), null));
  }
  function marcarTel(key) {
    const id = quien();
    if (id && key) safe(() => localStorage.setItem(LS + key + '.' + id, new Date().toISOString()), null);
  }
  function averiguar() {
    deOtro();
    const P = AP(), id = E.id;
    if (!P || !id) return Promise.resolve(false);
    if (E.pidiendo) return E.pidiendo;
    if (E.pend !== undefined && Date.now() - E.at < ESTADO_MS) return Promise.resolve(E.pend);
    E.pidiendo = Promise.resolve().then(() => P.status()).then(
      (s) => { if (id === E.id) { E.pend = !!(s && s.pending); E.key = (s && s.key) || ''; } },
      () => { if (id === E.id) E.pend = false; }      // no se pudo saber: no sale
    ).then(() => { if (id === E.id) { E.at = Date.now(); E.pidiendo = null; } return E.pend === true; });
    return E.pidiendo;
  }

  // ── «Le toca ahora» ───────────────────────────────────────────────────────
  function enCurso() {
    const a = AX(); const ri = window.AuxRxInicio;
    if (!a || typeof a.upcoming !== 'function' || !ri || typeof ri.isLive !== 'function') return false;
    return safe(() => (a.upcoming() || []).some(ri.isLive), false);
  }
  function enInicio() {
    const sh = SH();
    if (!sh || typeof sh.on !== 'function' || !sh.on() || typeof sh.current !== 'function') return false;
    const c = safe(() => sh.current(), null);
    return !!(c && c.id === 'home' && c.tab === 'inicio');
  }
  function candidato() {
    const p = perfil();
    return !!(p && p.id && p.role === 'auxiliar' && !p.must_change_password && !String(p.id).startsWith('preview-'));
  }
  function puede() {
    if (!candidato() || E.omitida || E.pend !== true || yaEnEsteTel(E.key)) return false;
    const st = safe(() => AX().state, null) || {};
    if (st.source !== 'live') return false;            // sin viajes cargados no se sabe si hay uno en curso
    if (document.visibilityState === 'hidden') return false;
    if (document.getElementById('sw-update-toast')) return false;
    if (!enInicio() || enCurso()) return false;
    const r = raiz();
    if (!r || r.querySelector('.rx-sheet-bg') || r.querySelector('.rx-enc-bg')) return false;
    return true;
  }

  // ── La hoja ───────────────────────────────────────────────────────────────
  const F = { rating: 0, problems: '', enviando: false, fallo: false };
  let capa = null;

  const ESTRELLA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.85 5.9 6.45.9-4.7 4.5 1.15 6.4L12 17.45 6.25 20.5l1.15-6.4-4.7-4.5 6.45-.9z"/></svg>';
  function html() {
    const stars = [1, 2, 3, 4, 5].map(n => '<button type="button" data-enc="star" data-v="' + n + '" aria-label="' + n + (n === 1 ? ' estrella' : ' estrellas') + '" aria-pressed="false">' + ESTRELLA + '</button>').join('');
    const chips = PROBLEMAS.map(([v, l]) => '<button type="button" data-enc="prob" data-v="' + v + '" aria-pressed="false">' + esc(l) + '</button>').join('');
    return '<div class="rx-enc" role="dialog" aria-modal="true" aria-labelledby="rx-enc-t">'
      + '<span class="rx-enc-eb">Tu opinión · menos de 1 minuto</span>'
      + '<h3 id="rx-enc-t">¿Cómo te ha ido con Rendio?</h3>'
      + '<div class="rx-enc-q"><b>¿Cómo te ha parecido el servicio? <i>*</i></b>'
      +   '<div class="rx-enc-stars">' + stars + '<span data-enc-l>Toca una</span></div></div>'
      + '<div class="rx-enc-q"><b>¿Has tenido problemas con la app? <i>*</i></b>'
      +   '<div class="rx-enc-chips">' + chips + '</div></div>'
      + '<label class="rx-enc-q"><b>¿Qué te gustaría que implementáramos y por qué? <em>(opcional)</em></b>'
      +   '<textarea data-enc-f="wish" maxlength="600" rows="2" placeholder="Ej.: poder cambiar la hora desde la app, porque…"></textarea></label>'
      + '<label class="rx-enc-q"><b>Si tuviste problemas, cuéntanos <em>(opcional)</em></b>'
      +   '<textarea data-enc-f="problem" maxlength="600" rows="2" placeholder="¿Qué pasó?"></textarea></label>'
      + '<div class="rx-enc-err" data-enc-err hidden></div>'
      + '<button type="button" class="rx-btn pri" data-enc="send" disabled>Enviar</button>'
      + '<p class="rx-enc-falta" data-enc-falta>Responde las dos preguntas para continuar.</p>'
      + '<button type="button" class="rx-btn ghost" data-enc="later" hidden>Responder después</button>'
      + '</div>';
  }
  function graciasHTML() {
    return '<div class="rx-enc is-ok" role="dialog" aria-modal="true" aria-labelledby="rx-enc-t">'
      + '<span class="rx-enc-ok">' + ic('Check', 40) + '</span>'
      + '<h3 id="rx-enc-t">¡Gracias!</h3>'
      + '<p class="rx-enc-p">Tu opinión nos ayuda a mejorar Rendio.</p>'
      + '<button type="button" class="rx-btn pri" data-enc="done">Listo</button>'
      + '</div>';
  }

  const $ = (sel) => (capa ? capa.querySelector(sel) : null);
  function pintar() {
    if (!capa) return;
    capa.querySelectorAll('[data-enc="star"]').forEach(b => {
      const on = Number(b.getAttribute('data-v')) <= F.rating;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', Number(b.getAttribute('data-v')) === F.rating ? 'true' : 'false');
    });
    const l = $('[data-enc-l]');
    if (l) { l.textContent = F.rating ? ESTRELLAS[F.rating] : 'Toca una'; l.classList.toggle('dicho', !!F.rating); }
    capa.querySelectorAll('[data-enc="prob"]').forEach(b => {
      const on = b.getAttribute('data-v') === F.problems;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const listo = F.rating >= 1 && !!F.problems;
    const send = $('[data-enc="send"]');
    if (send) { send.disabled = !listo || F.enviando; send.textContent = F.enviando ? 'Enviando…' : 'Enviar'; }
    const falta = $('[data-enc-falta]');
    if (falta) falta.hidden = listo;
    const later = $('[data-enc="later"]');
    if (later) later.hidden = !F.fallo || F.enviando;
  }
  function error(msg) {
    const e = $('[data-enc-err]');
    if (!e) return;
    e.textContent = msg || '';
    e.hidden = !msg;
  }

  function cerrar() {
    const c = capa;
    capa = null;
    if (!c) return;
    c.classList.add('out');
    setTimeout(() => { if (c.parentNode) c.parentNode.removeChild(c); }, 220);
  }

  async function enviar() {
    const P = AP();
    if (!P || F.enviando || !(F.rating >= 1) || !F.problems) return;
    const wish = (($('[data-enc-f="wish"]') || {}).value || '').trim();
    const problem = (($('[data-enc-f="problem"]') || {}).value || '').trim();
    F.enviando = true;
    error('');
    pintar();
    let msg = '';
    try {
      const r = await P.submit({ rating: F.rating, problems: F.problems, wish, problem });
      if (!r || !r.ok) msg = 'No pudimos guardar tu respuesta';
    } catch (e) { msg = (e && e.message) || 'No pudimos guardar tu respuesta'; }
    F.enviando = false;
    if (msg) {
      // No se encierra a nadie: con un envío fallido aparece «Responder después».
      F.fallo = true;
      error(msg + '. Inténtalo otra vez o respóndela después.');
      pintar();
      return;
    }
    E.pend = false;
    marcarTel(E.key);
    if (capa) capa.innerHTML = graciasHTML();
  }

  // Si algo de la hoja llegara a fallar por dentro, se quita y no vuelve en esta
  // sesión: una encuesta nunca puede dejar a alguien sin poder usar la app.
  function soltar(err) {
    console.error('[AuxEncuesta] se cierra la encuesta por un error:', err);
    E.omitida = true;
    F.enviando = false;
    cerrar();
  }
  function onClick(e) {
    try {
      const b = e.target && e.target.closest ? e.target.closest('[data-enc]') : null;
      if (!b || b.disabled) return;
      const a = b.getAttribute('data-enc');
      if (a === 'star') { F.rating = Number(b.getAttribute('data-v')) || 0; pintar(); return; }
      if (a === 'prob') { F.problems = b.getAttribute('data-v') || ''; pintar(); return; }
      if (a === 'send') { enviar().catch(soltar); return; }
      if (a === 'later') { E.omitida = true; cerrar(); return; }
      if (a === 'done') { cerrar(); }
    } catch (err) { soltar(err); }
  }

  function abrir() {
    const r = raiz();
    if (capa || !r) return false;
    F.rating = 0; F.problems = ''; F.enviando = false; F.fallo = false;
    const bg = document.createElement('div');
    bg.className = 'rx-enc-bg';
    bg.innerHTML = html();
    bg.addEventListener('click', onClick);
    r.appendChild(bg);
    capa = bg;
    try { pintar(); } catch (err) { soltar(err); return false; }
    return true;
  }

  // ── La entrada a Inicio ───────────────────────────────────────────────────
  let reloj = null;
  function armar(intento) {
    if (reloj || capa) return;
    reloj = setTimeout(() => {
      reloj = null;
      if (capa || E.omitida || E.pend !== true) return;
      if (puede()) { abrir(); return; }
      // Todavía no le toca (otra hoja arriba, un viaje en curso…): se espera un rato.
      if (intento < REINTENTOS && candidato() && document.visibilityState !== 'hidden') armar(intento + 1);
    }, intento === 0 ? ESPERA_MS : REINTENTO_MS);
  }
  function alEntrar() {
    if (capa || reloj || !candidato()) return;
    deOtro();
    if (E.omitida) return;
    Promise.resolve(averiguar()).then((pend) => { if (pend && !capa) armar(0); }).catch(() => { /* no sale */ });
  }
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') alEntrar();
    });
  }

  window.AuxEncuesta = {
    alEntrar,
    // Para pruebas.
    _: { E, F, puede, abrir, cerrar, averiguar, html, graciasHTML },
  };
})();
