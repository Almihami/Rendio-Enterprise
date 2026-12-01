// aux-anuncio.js — El anuncio de UNA sola vez del tripulante (26-nov-2026).
//
// QUÉ ES
// Un popup que le sale a cada tripulante una vez al entrar a Inicio y no vuelve
// solo. Desde el 30-nov-2026 lleva el anuncio del SORTEO DE NAVIDAD (0189):
// «Gana la mensualidad de enero», los tres códigos premiados (14 · 77 · 00) y el
// botón «Términos y condiciones». Reemplaza al de expectativa («Esta Navidad Rendio
// te premia · Próximamente», 26-nov), que ya no le sale a nadie.
//
// Harold, 30-nov: «debe salir de nuevo el anuncio del sorteo, este ya el original,
// no el que generamos de primeras para generar expectativa». Por eso lleva OTRA
// clave: a quien ya vio la expectativa le sale este igual, una vez.
//
// «UNA VEZ» VIVE EN LA CUENTA (0180), como la bienvenida (0119)
// profiles.announcements_seen = { clave: fecha } llega con el perfil. La marca
// del teléfono (localStorage) queda de respaldo: sin señal al marcar, o una base
// sin 0180. Solo con la del teléfono les saldría varias veces: en iPhone, Safari
// y el ícono del inicio no comparten almacenamiento.
//
// SE MARCA AL APARECER, no al cerrarlo: si cierra la app a mitad de la
// animación, igual ya lo vio.
//
// CUÁNDO SALE
// Al entrar a Inicio (lo llama aux-rx-inicio.js en after()), 0,9 s después, para
// que la app aparezca primero. Nunca con un viaje en curso, ni en la bienvenida,
// ni encima de otra hoja, ni con la pestaña en segundo plano; en esos casos
// espera a la próxima entrada.
//
// VOLVER A VERLO: solo si la persona lo busca. La franja del sorteo en Inicio
// (aux-rx-sorteo.js) llama ver(), que lo abre sin reloj y sin mirar si ya lo vio.
//
// ES EL ÚNICO PUNTO DE LA APP QUE SE ABRE SOLO (con la celebración del ganador,
// aux-rx-sorteo.js). El diseño del rol pide que nada se abra sin que lo toquen;
// esta es la excepción que pidió Harold, una vez por persona.
//
// CÓMO SE PINTA
// Usa la hoja del shell (AuxShell.sheet) para heredar el velo, el toque afuera y
// el botón atrás del teléfono, y la convierte en tarjeta centrada con dos clases
// (rx-nv-bg / rx-nv). El aspecto de este anuncio está en rx-aux-sorteo.css.
//
// LOS TÉRMINOS Y CONDICIONES (bases()) son una hoja normal de abajo. Ahí está la
// regla de Harold: Rionegro gana enero completo y los alrededores el 50 %. La app
// no calcula quién aplica a qué: los jefes lo aplican a mano según estas bases.
//
// PARA CAMBIAR DE ANUNCIO: otra `key` (y su contenido en html()). Para apagarlo:
// `activo: false`. Pasada la fecha `hasta` deja de salir solo.
(function () {
  'use strict';

  const ANUNCIO = {
    key: 'navidad-2026-sorteo',
    activo: true,
    // Días de Bogotá, inclusive. Sale desde que esta versión llega al teléfono.
    desde: '2026-11-30',
    hasta: '2026-12-31',
    img: [],                  // este anuncio no lleva ilustraciones
  };
  const TZ = 'America/Bogota';
  const LS = 'rendio.aux.anuncio.';
  const ESPERA_MS = 900;      // la app primero, el anuncio después
  const CARGA_MS = 6000;      // sin ilustraciones en este tiempo: otro día
  const ANCHO = 342;

  const AX = () => window.Auxiliar || null;
  const SH = () => window.AuxShell || null;
  const safe = (f, fb) => { try { const v = f(); return v === undefined ? fb : v; } catch (_) { return fb; } };

  function perfil() { return safe(() => (AX() && AX().state && AX().state.profile) || null, null); }
  function quien() { const p = perfil(); return p && p.id ? String(p.id) : null; }

  function hoy() {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
    catch (_) { return new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10); }
  }
  function enFecha() { const d = hoy(); return d >= ANUNCIO.desde && d <= ANUNCIO.hasta; }

  // ── «Ya lo vio» ───────────────────────────────────────────────────────────
  function vistoCuenta() {
    const p = perfil();
    return !!(p && p.announcements_seen && p.announcements_seen[ANUNCIO.key]);
  }
  function vistoTel() {
    const id = quien();
    if (!id) return false;
    return safe(() => !!localStorage.getItem(LS + ANUNCIO.key + '.' + id), false);
  }
  // A la cuenta, sin esperar la red. Una vez por cuenta y sesión; si falla, la
  // próxima entrada lo reintenta (visto() sube la marca del teléfono).
  const subidas = new Set();
  function subir() {
    const id = quien();
    if (!id || vistoCuenta() || subidas.has(id) || id.startsWith('preview-')) return;
    const A = window.Api;
    if (!A || typeof A.markAnnouncementSeen !== 'function') return;
    subidas.add(id);
    Promise.resolve().then(() => A.markAnnouncementSeen(ANUNCIO.key)).then((lista) => {
      // El perfil en memoria queda al día: no depende de volver a cargarlo.
      const q = perfil();
      if (q && String(q.id) === id) {
        q.announcements_seen = (lista && typeof lista === 'object') ? lista
          : Object.assign({}, q.announcements_seen, { [ANUNCIO.key]: new Date().toISOString() });
      }
    }).catch((e) => {
      subidas.delete(id);
      console.warn('[AuxAnuncio] no se pudo guardar el anuncio visto en la cuenta:', e && e.message);
    });
  }
  function visto() {
    if (vistoCuenta()) return true;
    const t = vistoTel();
    if (t) subir();            // lo vio en este teléfono sin señal: que la cuenta lo sepa
    return t;
  }
  function marcar() {
    const id = quien();
    if (id) safe(() => localStorage.setItem(LS + ANUNCIO.key + '.' + id, new Date().toISOString()), null);
    subir();
  }

  // ── «Le toca ahora» ───────────────────────────────────────────────────────
  function enCurso() {
    const a = AX(); const ri = window.AuxRxInicio;
    if (!a || typeof a.upcoming !== 'function' || !ri || typeof ri.isLive !== 'function') return false;
    return safe(() => (a.upcoming() || []).some(ri.isLive), false);
  }
  function raiz() { return document.getElementById('auxiliar-ui'); }
  function enInicio() {
    const sh = SH();
    if (!sh || typeof sh.on !== 'function' || !sh.on() || typeof sh.current !== 'function') return false;
    const c = safe(() => sh.current(), null);
    return !!(c && c.id === 'home' && c.tab === 'inicio');
  }
  // Le falta verlo: encendido, en fecha, es un tripulante y no lo ha visto. Es lo
  // que NO cambia de un momento a otro; lo demás (dónde está, qué tiene abierto)
  // se mira justo antes de abrir.
  function pendiente() {
    if (!ANUNCIO.activo || !enFecha()) return false;
    const p = perfil();
    if (!p || !p.id || p.role !== 'auxiliar' || p.must_change_password) return false;
    return !visto();
  }
  function puede() {
    if (!pendiente()) return false;
    const p = perfil();
    // Solo con los viajes ya cargados: sin señal, lo primero que debe ver es que
    // no hay señal (y sin viajes no se sabe si hay uno en curso). La vista previa
    // local nunca tiene datos; ahí se deja pasar para poder mirarlo.
    const st = safe(() => AX().state, null) || {};
    if (st.source !== 'live' && !String(p.id).startsWith('preview-')) return false;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
    // Con «Hay una versión nueva · Actualizar» en pantalla (index.html) no sale:
    // si toca Actualizar la app se recarga y lo habría perdido sin verlo. Sale
    // después de actualizar, o la próxima vez que abra.
    if (typeof document !== 'undefined' && document.getElementById('sw-update-toast')) return false;
    if (!enInicio() || enCurso()) return false;
    const r = raiz();
    if (!r || r.querySelector('.rx-sheet-bg')) return false;   // ya hay una hoja arriba
    return true;
  }

  // ── Las ilustraciones, antes de abrir (este anuncio no tiene: pasa de largo) ──
  let cargadas = null;
  function cargar() {
    if (cargadas) return cargadas;
    const una = (src) => new Promise((ok) => {
      const im = new Image();
      im.onload = () => ok(true);
      im.onerror = () => ok(false);
      im.src = src;
    });
    const todas = Promise.all(ANUNCIO.img.map(una)).then((r) => r.every(Boolean));
    const tope = new Promise((ok) => setTimeout(() => ok(false), CARGA_MS));
    cargadas = Promise.race([todas, tope]).then((ok) => { if (!ok) cargadas = null; return ok; });
    return cargadas;
  }

  // ── El popup del sorteo ───────────────────────────────────────────────────
  function ic(n, s) { const sh = SH(); return sh && typeof sh.ic === 'function' ? sh.ic(n, s) : ''; }
  const ESTRELLA = '<svg class="rx-sr-star" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z"/></svg>';
  // Las «goticas» del fondo: arriba, izquierda, tamaño y fuerza.
  const GOTAS = [[26, 30, 5, .5], [58, 58, 3, .35], [22, 104, 4, .28], [40, 168, 3, .45], [18, 222, 5, .3], [72, 20, 4, .22]];
  const NUMEROS = ['14', '77', '00'];
  const PUNTOS = [
    'Si tu código es uno de estos y eres la primera persona a la que le sale, ganas.',
    'Son tres ganadores, uno por cada número.',
    'No tienes que hacer nada distinto: juegas con solo pedir y tomar tus traslados.',
  ];
  function html() {
    const gotas = GOTAS.map(([t, l, s, o]) =>
      `<span class="rx-sr-gota" aria-hidden="true" style="top:${t}px;left:${l}px;--s:${s}px;--o:${o}"></span>`).join('')
      + '<span class="rx-sr-gota" aria-hidden="true" style="top:76px;right:24px;--s:5px;--o:.4"></span>';
    const fichas = NUMEROS.map((n, k) =>
      `<span class="rx-sr-par" style="--k:${k}"><b>${n[0]}</b><b>${n[1]}</b></span>`).join('');
    const puntos = PUNTOS.map((p, k) =>
      `<li class="rx-sr-r" style="--d:${3 + k}">${p}</li>`).join('');
    return '<div class="rx-sr-fit" data-nv-card><div class="rx-sr-card">'
      + '<span class="rx-sr-glow" aria-hidden="true"></span>'
      + gotas
      + '<button type="button" class="rx-sr-x" data-nv="cerrar" aria-label="Cerrar">' + ic('X', 20) + '</button>'
      + '<span class="rx-sr-eye rx-sr-r" style="--d:0">' + ESTRELLA + 'Sorteo de Navidad</span>'
      + '<h2 class="rx-sr-t rx-sr-r" id="rx-nv-t" style="--d:1">Gana la mensualidad de enero</h2>'
      + '<p class="rx-sr-p rx-sr-r" style="--d:2">En diciembre hay tres códigos de encuentro premiados.</p>'
      + '<div class="rx-sr-fichas" role="img" aria-label="Los códigos premiados son 14, 77 y 00">' + fichas + '</div>'
      + '<div class="rx-sr-corte" aria-hidden="true"></div>'
      + '<ul class="rx-sr-pts">' + puntos + '</ul>'
      + '<button type="button" class="rx-btn pri rx-sr-ok rx-sr-r" style="--d:6" data-nv="cerrar">Entendido</button>'
      + '<button type="button" class="rx-sr-link rx-sr-r" style="--d:7" data-nv="bases">Términos y condiciones</button>'
      + '</div></div>';
  }

  // ── Términos y condiciones (hoja normal de abajo) ─────────────────────────
  // La cláusula 5 es la regla de Harold (30-nov): «solo aplica para Rionegro; para
  // sus alrededores —Marinilla, El Carmen, veredas, etc.— se les reconocerá el 50 %
  // del valor». Las demás dicen cómo funciona el sorteo tal como quedó en 0189.
  const BASES = [
    'Participan los tripulantes con mensualidad activa en Rendio.',
    'El sorteo va del 1 al 31 de diciembre de 2026.',
    'Los códigos de encuentro premiados son el 14, el 77 y el 00.',
    'Gana la primera persona a la que le aparezca cada número en su traslado. Hay un ganador por número, tres en total, y cada persona puede ganar una sola vez.',
    null,   // el premio, con su cuadro
    'Se aplica como descuento en la cuenta de cobro de enero. No se entrega en dinero ni se pasa a otra persona.',
    'Cuando un número tenga ganador, Rendio lo avisa en la app.',
  ];
  function basesHTML() {
    const premio = '<div class="rx-sr-bp">'
      + '<span>El premio es la mensualidad de enero de 2027, según tu sector:</span>'
      + '<div class="rx-sr-bq">'
      +   '<div><b>Rionegro</b><em>Enero completo</em></div>'
      +   '<div><span><b>Alrededores</b><small>Marinilla, El Carmen de Viboral, veredas y demás sectores</small></span><em>50 % de enero</em></div>'
      + '</div></div>';
    const items = BASES.map((b, i) =>
      `<li><i aria-hidden="true">${i + 1}</i>${b == null ? premio : '<span>' + b + '</span>'}</li>`).join('');
    return '<div class="rx-sh rx-sr-bases">'
      + '<h3>Términos y condiciones</h3>'
      + '<p class="rx-sr-bsub">Sorteo de Navidad · diciembre de 2026</p>'
      + '<ol class="rx-sr-bl">' + items + '</ol>'
      + '<button type="button" class="rx-btn pri" data-rx="sheet-close">Entendido</button>'
      + '</div>';
  }
  function bases() {
    const sh = SH();
    if (!sh || typeof sh.sheet !== 'function') return false;
    return !!sh.sheet(basesHTML(), { tall: true });
  }

  let abierto = false;
  function vestir(el) {
    const bg = el.parentNode;
    el.classList.add('rx-nv');
    if (bg && bg.classList) bg.classList.add('rx-nv-bg');
    el.setAttribute('aria-labelledby', 'rx-nv-t');
    // En teléfonos angostos o bajitos la tarjeta se encoge entera, nunca se corta.
    // Este anuncio no tiene alto fijo: se mide ya pintado.
    const fit = el.querySelector('[data-nv-card]');
    if (fit && bg) {
      const w = bg.clientWidth || 0, h = bg.clientHeight || 0, alto = fit.offsetHeight || 0;
      const k = (w && h) ? Math.min(1, (w - 32) / ANCHO, alto ? (h - 32) / alto : 1) : 1;
      if (k > 0 && k < 1) fit.style.setProperty('--nv-k', k.toFixed(4));
    }
    if (!el.__rxNv) {
      el.__rxNv = true;
      el.addEventListener('click', (e) => {
        const b = e.target && e.target.closest ? e.target.closest('[data-nv]') : null;
        if (!b) return;
        const que = b.getAttribute('data-nv');
        if (que === 'cerrar') { const sh = SH(); if (sh && sh.closeSheet) sh.closeSheet(); }
        else if (que === 'bases') bases();
      });
    }
    // Si otra hoja reemplaza el contenido (el shell reutiliza la misma; pasa al
    // abrir los términos), se le devuelve su forma de hoja normal. El shell ya no
    // llama al onClose de esta, así que «abierto» se suelta aquí.
    if (typeof MutationObserver === 'function') {
      const mo = new MutationObserver(() => {
        if (el.querySelector('[data-nv-card]')) return;
        el.classList.remove('rx-nv');
        if (bg && bg.classList) bg.classList.remove('rx-nv-bg');
        el.removeAttribute('aria-labelledby');
        abierto = false;
        mo.disconnect();
      });
      mo.observe(el, { childList: true });
    }
  }
  function abrir() {
    const sh = SH();
    if (abierto || !sh || typeof sh.sheet !== 'function') return false;
    const el = sh.sheet(html(), { after: vestir, onClose() { abierto = false; } });
    if (!el) return false;
    abierto = true;
    marcar();
    return true;
  }

  // ── La entrada a Inicio ───────────────────────────────────────────────────
  // Inicio avisa cada vez que se pinta o se repasa. Si a la persona le falta verlo
  // se arma el reloj, y «¿le toca ahora?» se contesta cuando el reloj suena, no
  // en el aviso: al salir de la bienvenida Inicio avisa mientras esa pantalla
  // todavía se está yendo, y decidir en ese instante lo dejaba sin salir.
  // En un teléfono que instala la app por primera vez, el service worker toma el
  // control unos segundos después de abrir y ahí aparece «Hay una versión nueva».
  // Se le da un momento para que ese aviso salga ANTES que el anuncio (y entonces
  // puede() lo frena). Con la app ya instalada no hay espera.
  const SW_MS = 5000;
  async function swAsentado() {
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : null;
    if (!sw || sw.controller) return;
    await Promise.race([Promise.resolve(sw.ready).catch(() => {}), new Promise((r) => setTimeout(r, SW_MS))]);
    await new Promise((r) => setTimeout(r, 400));    // el aviso se pinta al tomar control
  }

  let reloj = null;
  function alEntrar() {
    if (abierto || reloj || !pendiente()) return;
    reloj = setTimeout(async () => {
      if (!puede()) { reloj = null; return; }
      try { await swAsentado(); } catch (_) { /* sin service worker: se sigue */ }
      const ok = puede() && await cargar();
      reloj = null;
      if (!ok || abierto || !puede()) return;
      abrir();
    }, ESPERA_MS);
  }
  // La app vuelve al frente (estaba en segundo plano cuando Inicio avisó).
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') alEntrar();
    });
  }

  // ── Volver a verlo, solo si la persona lo busca ───────────────────────────
  // Lo llama la franja del sorteo en Inicio (aux-rx-sorteo.js). Sin reloj y sin
  // mirar si ya lo vio. Mientras esté encendido y en fecha.
  function vigente() { return !!ANUNCIO.activo && enFecha(); }
  async function ver() {
    if (abierto || !vigente()) return false;
    const ok = await cargar();
    if (!ok || abierto) return false;
    return abrir();
  }

  window.AuxAnuncio = {
    alEntrar, vigente, ver, bases,
    // Para pruebas.
    _: { ANUNCIO, pendiente, puede, visto, vistoCuenta, vistoTel, marcar, abrir, cargar, html, basesHTML, enFecha, LS,
      olvidarCarga() { cargadas = null; } },
  };
})();
