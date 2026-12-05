// aux-rx-sorteo.js — Sorteo de Navidad en la app del tripulante (0189, 30-nov-2026).
//
// QUÉ ES
// Lo que el tripulante ve del sorteo de los tres códigos (14 · 77 · 00) fuera del
// anuncio de una sola vez (aux-anuncio.js):
//
//   1. LA FRANJA FIJA DE INICIO (enganche 'home.card'). Las tres fichas y cuántas
//      faltan por salir. Al tocarla se vuelve a abrir el anuncio (AuxAnuncio.ver()).
//      Cuando un número ya tiene ganador su ficha se apaga y queda con un chulo:
//        «3 por salir» → «Quedan 2» → «Queda 1» → «Terminó» (y a los 3 días la
//        base deja de mandarla y se quita sola).
//      Como las demás tarjetas, no sale con un viaje en curso.
//
//   2. LA CELEBRACIÓN DEL GANADOR. Harold, 30-nov: «es solo si le sale el código,
//      ya ganó». En cuanto la base dice «ganaste» (raffle_state().mine), se abre
//      UNA vez el telón: las dos fichas giran como ruleta, caen en su número y
//      sale «Tu código ¡ganó!». Esta sí sale con un viaje en curso: es justo
//      cuando el conductor va por él y el código le aparece.
//
//   2b. «YA HAY GANADOR» PARA LOS DEMÁS (0193, pedido del jefe 4-dic-2026). En la
//      franja, un letrero que corre sin parar: «Laura Restrepo ganó con el 14 ★ …».
//      Y al abrir la app, UNA vez por cuenta y por número, el telón con «Ya hay
//      ¡ganador!» y el nombre completo. Solo con lo que manda la base (0193); con
//      una base sin 0193 no llega el nombre y no sale ninguna de las dos cosas.
//
//   3. EL AVISO «ME ESTÁ SALIENDO». La base ya marca al ganador sola cuando el
//      conductor va por él. Por si acaso (una llegada que ya tenía conductor desde
//      antes), cuando la app está pintando un código que es uno de los números
//      vivos, se lo dice a la base (ApiSorteo.claim), que decide.
//
// NO INVENTA NADA: sin respuesta de la base (sin 0189, sin sesión, sin señal) no
// hay franja. Nunca muestra cuándo sale cada número: la base no lo manda. Quién
// ganó, sí (0193).
//
// «UNA VEZ» de la celebración: en la cuenta (0180, clave navidad-2026-gano) y en
// el teléfono de respaldo, igual que el anuncio.
//
// Contrato: window.AuxSorteo = { load({force}), state() }
(function () {
  'use strict';

  const SH = () => window.AuxShell || null;
  const AX = () => window.Auxiliar || null;
  const UI = () => window.AuxRxUI || null;
  const API = () => window.ApiSorteo || null;
  const safe = (f, fb) => { try { const v = f(); return v === undefined ? fb : v; } catch (_) { return fb; } };

  function esc(s) {
    const u = UI();
    if (u && u.esc) return u.esc(s);
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  const ic = (n, s) => { const u = UI(); return u && u.ic ? u.ic(n, s) : ''; };

  const TTL = 120e3;         // la franja se pone al día cada 2 minutos como mucho
  const MIRA_MS = 5000;      // cada cuánto se mira si hay algo que celebrar o avisar
  const K_GANO = 'navidad-2026-gano';
  const LS = 'rendio.aux.sorteo.';
  const IMG = ['assets/navidad/telon.svg', 'assets/navidad/cenefa.svg'];
  const CARGA_MS = 6000;
  const ANCHO = 342, ALTO = 452;

  function perfil() { return safe(() => (AX() && AX().state && AX().state.profile) || null, null); }
  function quien() { const p = perfil(); return p && p.id ? String(p.id) : null; }
  function esTripulante() { const p = perfil(); return !!(p && p.id && p.role === 'auxiliar' && !p.must_change_password); }

  // ── Datos ─────────────────────────────────────────────────────────────────
  // st: undefined = no se ha pedido · null = no hay sorteo que mostrar.
  const C = { pid: null, st: undefined, at: 0, inflight: null };
  // Otra cuenta en el mismo teléfono: nada de lo anterior le sirve.
  function checkPid() {
    const p = quien();
    if (p === C.pid) return;
    C.pid = p; C.st = undefined; C.at = 0; C.inflight = null;
  }
  const sig = () => JSON.stringify(C.st || null);
  function poner(v) {
    const before = sig();
    C.st = v || null; C.at = Date.now();
    if (sig() !== before) changed();
  }
  function load(o) {
    checkPid();
    const P = API();
    if (!P || !esTripulante()) { if (C.st === undefined) C.st = null; return Promise.resolve(C.st); }
    if (C.inflight) return C.inflight;
    if (!(o && o.force) && C.st !== undefined && Date.now() - C.at < TTL) return Promise.resolve(C.st);
    const mine = C.pid;
    C.inflight = Promise.resolve().then(() => P.state()).then(
      v => { if (mine === C.pid) poner(v); },
      // Sin señal: se queda con lo último que supo y reintenta al vencer el plazo.
      () => { if (mine === C.pid) { if (C.st === undefined) C.st = null; C.at = Date.now(); } }
    ).then(() => { if (mine === C.pid) C.inflight = null; return C.st; });
    return C.inflight;
  }
  // Pide por detrás si lo que hay está viejo.
  function kick() {
    checkPid();
    if (C.inflight) return;
    if (C.st === undefined || Date.now() - C.at > TTL) load();
  }
  function changed() {
    const sh = SH();
    const cur = sh && typeof sh.current === 'function' ? safe(() => sh.current(), null) : null;
    if (cur && cur.id === 'home' && typeof sh.render === 'function') safe(() => sh.render(), null);
    revisarTodo();
  }

  // ── 1. La franja de Inicio ────────────────────────────────────────────────
  const ESTRELLA = '<svg class="rx-sr-star" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z"/></svg>';
  const EN_LETRAS = { 2: 'dos', 3: 'tres', 4: 'cuatro', 5: 'cinco' };
  // Lo que dice según cuántos faltan. Solo con lo que manda la base.
  function textos(s) {
    const total = s.codes.length;
    const vivos = s.codes.filter(x => !x.won), idos = s.codes.filter(x => x.won);
    const n = vivos.length;
    if (n === total) return { n, chip: n + ' por salir', titulo: 'Gana la mensualidad de enero' };
    if (n === 0) return { n, chip: 'Terminó', titulo: 'Ya salieron los ' + (EN_LETRAS[total] || total) + ' premios' };
    if (n === 1) return { n, chip: 'Queda 1', titulo: 'Solo falta el ' + vivos[0].code };
    return { n, chip: 'Quedan ' + n, titulo: idos.length === 1 ? 'El ' + idos[0].code + ' ya tiene ganador' : 'Quedan ' + n + ' números por salir' };
  }
  // El nombre como se lee en un letrero: si la base lo trae todo en mayúsculas o
  // todo en minúsculas, se pasa a «Laura Restrepo»; si no, va tal cual.
  const MENORES = ['de', 'del', 'la', 'las', 'los', 'y', 'e'];
  function nombreBonito(n) {
    const s = String(n || '').trim().replace(/\s+/g, ' ');
    if (!s || (s !== s.toUpperCase() && s !== s.toLowerCase())) return s;
    return s.toLowerCase().split(' ')
      .map((w, i) => (i > 0 && MENORES.includes(w)) ? w : w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  }
  // Los números ya ganados que traen nombre (0193), en el orden del sorteo.
  function ganadores(s) { return s && Array.isArray(s.codes) ? s.codes.filter(x => x && x.won && x.name) : []; }

  // El letrero que corre (pedido del jefe, 4-dic: «un mensaje infinito… como una
  // vuelta»; el movimiento llama más la atención que una ficha apagada). Va dos
  // veces la misma tira y se corre la mitad: empalma sin salto. Cada mitad lleva
  // el nombre las veces necesarias para llenar el ancho. ~6 s por nombre.
  function letreroHTML(lista) {
    if (!lista.length) return '';
    const uno = lista.map(x => '<span class="rx-sr-tki">' + ESTRELLA + '<b>' + esc(nombreBonito(x.name)) + '</b>'
      + '<span>ganó con el</span><em>' + esc(x.code) + '</em></span>').join('');
    const veces = Math.max(2, Math.ceil(4 / lista.length));
    const mitad = '<span class="rx-sr-tkg">' + uno.repeat(veces) + '</span>';
    return '<span class="rx-sr-tk" aria-hidden="true"><span class="rx-sr-tkr" style="--tk:' + (lista.length * veces * 6) + 's">'
      + mitad + mitad + '</span></span>';
  }

  function franjaHTML(c) {
    const s = C.st;
    if (!s || !Array.isArray(s.codes) || !s.codes.length) return '';
    const d = c && c.d != null ? c.d : 2;
    const tx = textos(s);
    const fichas = s.codes.map(x =>
      '<span class="rx-sr-fp' + (x.won ? ' off' : '') + '"><b>' + esc(x.code[0]) + '</b><b>' + esc(x.code[1]) + '</b>'
      + (x.won ? '<i>' + ic('Check', 11) + '</i>' : '') + '</span>').join('');
    const lista = ganadores(s);
    const voz = 'Sorteo de Navidad. ' + tx.titulo + '. '
      + s.codes.map(x => 'El ' + x.code + (x.won ? ' ya tiene ganador' : ' sigue por salir')).join('. ') + '.'
      + (lista.length ? ' ' + lista.map(x => nombreBonito(x.name) + ' ganó con el ' + x.code).join('. ') + '.' : '');
    const cuerpo = '<span class="rx-sr-fglow" aria-hidden="true"></span>'
      + '<span class="rx-sr-fh"><span class="rx-sr-fe">' + ESTRELLA + 'Sorteo de Navidad</span>'
      +   '<span class="rx-sr-fc">' + esc(tx.chip) + '</span></span>'
      + '<span class="rx-sr-ft">' + esc(tx.titulo) + '</span>'
      + '<span class="rx-sr-ff"><span class="rx-sr-fn" aria-hidden="true">' + fichas + '</span>'
      +   (tx.n === 0
            ? '<span class="rx-sr-fg">Gracias por participar</span>'
            : '<span class="rx-sr-fv">Ver cómo ' + ic('ArrowRight', 15) + '</span>')
      + '</span>'
      + letreroHTML(lista);
    // Terminado ya no abre nada: es un aviso, no un botón.
    return tx.n === 0
      ? '<div class="rx-sr-franja rx-in" style="--d:' + d + '" role="group" aria-label="' + esc(voz) + '">' + cuerpo + '</div>'
      : '<button type="button" class="rx-sr-franja rx-in" style="--d:' + d + '" data-rx="sr-ver" aria-label="' + esc(voz + ' Ver cómo se gana.') + '">' + cuerpo + '</button>';
  }
  const HOME_CARD = {
    id: 'sorteo', priority: 40,        // antes de pines y promociones
    when(c) {
      if (c && c.inCourse) return false;
      if (!esTripulante()) return false;
      kick();
      return !!(C.st && Array.isArray(C.st.codes) && C.st.codes.length);
    },
    render(c) { return franjaHTML(c); },
  };

  // ── 2. La celebración del ganador ─────────────────────────────────────────
  function llaveTel(m) { const id = quien(); return id ? LS + K_GANO + '.' + id + '.' + String((m && m.wonAt) || '') : null; }
  function ganoVisto(m) {
    const p = perfil();
    if (!p) return true;
    if (p.announcements_seen && p.announcements_seen[K_GANO]) return true;
    const k = llaveTel(m);
    return k ? safe(() => !!localStorage.getItem(k), false) : false;
  }
  function marcarGano(m) {
    const id = quien();
    if (!id) return;
    const k = llaveTel(m);
    if (k) safe(() => localStorage.setItem(k, new Date().toISOString()), null);
    const A = window.Api;
    if (!A || typeof A.markAnnouncementSeen !== 'function' || id.startsWith('preview-')) return;
    Promise.resolve().then(() => A.markAnnouncementSeen(K_GANO)).then((lista) => {
      const q = perfil();
      if (q && String(q.id) === id) {
        q.announcements_seen = (lista && typeof lista === 'object') ? lista
          : Object.assign({}, q.announcements_seen, { [K_GANO]: new Date().toISOString() });
      }
    }).catch((e) => { console.warn('[AuxSorteo] no se pudo guardar la celebración vista en la cuenta:', e && e.message); });
  }

  let imagenes = null;
  function cargarImg() {
    if (imagenes) return imagenes;
    const una = (src) => new Promise((ok) => {
      const im = new Image();
      im.onload = () => ok(true);
      im.onerror = () => ok(false);
      im.src = src;
    });
    const todas = Promise.all(IMG.map(una)).then((r) => r.every(Boolean));
    const tope = new Promise((ok) => setTimeout(() => ok(false), CARGA_MS));
    imagenes = Promise.race([todas, tope]).then((ok) => { if (!ok) imagenes = null; return ok; });
    return imagenes;
  }

  function raiz() { return document.getElementById('auxiliar-ui'); }
  // Sale en cualquier pantalla del tripulante, también con el viaje en curso. No
  // sale encima de otra hoja, ni en la bienvenida, ni con la app atrás, ni con
  // «Hay una versión nueva» en pantalla (si actualiza, la perdería sin verla).
  function puedeCelebrar() {
    if (!esTripulante()) return false;
    if (typeof document === 'undefined' || document.visibilityState === 'hidden') return false;
    if (document.getElementById('sw-update-toast')) return false;
    const sh = SH();
    if (!sh || typeof sh.on !== 'function' || !sh.on() || typeof sh.sheet !== 'function') return false;
    const r = raiz();
    if (!r || r.querySelector('.rx-sheet-bg') || r.querySelector('.rx-ob')) return false;
    return true;
  }

  // La nieve del telón (como en el anuncio de expectativa): clase, x, y, tamaño,
  // fuerza, segundos de caída y desfase.
  const COPOS = [['b', 108, 44, 4, .5, 6, -1], ['b', 150, 42, 5, .3, 5.5, -2.5], ['b', 190, 44, 4, .35, 7.5, -3],
    ['a', 52, 236, 4, .4, 8, -2], ['a', 288, 246, 4, .3, 8.5, -1]];
  // Lo que pasa por cada ficha antes de caer en su número.
  const TIRAS = [['7', '3', '9', '0', '5', '8', '2', '6'], ['2', '8', '5', '0', '9', '3', '7', '1', '6']];
  // Los papelitos del destello: hacia dónde vuela cada uno, cuánto gira y su forma.
  const PAPELES = [[-96, -70, 160, 'a'], [-122, -8, -140, 'b'], [-86, 54, 200, 'c'], [-42, -94, -180, 'd'], [4, -108, 120, 'e'],
    [46, -90, -220, 'd'], [94, -62, 170, 'c'], [124, -4, -150, 'b'], [90, 58, 210, 'a'], [-8, 74, -190, 'b']];
  const DESTELLO = '<svg class="rx-nv-dest" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z"/></svg>';
  function tira(k, final) {
    const nums = TIRAS[k].concat([final]);
    const fin = (nums.length - 1) * 70;
    // La posición final va escrita en la ficha: sin animación (reducir movimiento)
    // se ve el número ganador, no el primero de la tira.
    return '<span class="rx-sr-slot" style="--k:' + k + '"><span class="rx-sr-pulso"><b>'
      + '<span class="rx-sr-tira" style="--fin:-' + fin + 'px;transform:translateY(-' + fin + 'px)">'
      + nums.map(n => '<span>' + esc(n) + '</span>').join('')
      + '</span></b></span></span>';
  }
  function ganadorHTML(code) {
    const c = String(code || '');
    const copos = COPOS.map(([k, x, y, s, o, t, d]) =>
      `<span class="rx-nv-copo ${k}" aria-hidden="true" style="left:${x}px;top:${y}px;--s:${s}px;--o:${o};--t:${t}s;--dl:${d}s"></span>`).join('');
    const papeles = PAPELES.map(([x, y, r, f]) =>
      `<span class="rx-sr-papel ${f}" style="--x:${x}px;--y:${y}px;--r:${r}deg"></span>`).join('');
    return '<div class="rx-nv-fit" data-nv-card><div class="rx-nv-card rx-sr-win">'
      + '<span class="rx-nv-glow" aria-hidden="true"></span>'
      + `<img class="rx-nv-telon" src="${IMG[0]}" alt="" aria-hidden="true" width="${ANCHO}" height="${ALTO}">`
      + copos
      + '<div class="rx-nv-in">'
      +   '<div class="rx-nv-fichas" aria-hidden="true">'
      +     '<span class="rx-sr-destello"></span>'
      +     tira(0, c[0] || '') + tira(1, c[1] || '')
      +     papeles
      +     '<span class="rx-nv-regalo"><span>' + ic('Gift', 20) + '</span></span>'
      +     DESTELLO
      +   '</div>'
      +   '<h2 class="rx-nv-t" id="rx-nv-t">'
      +     '<span class="rx-nv-t1 rx-sr-w1">Tu código</span>'
      +     '<span class="rx-nv-t3 rx-sr-w2">¡ganó!</span>'
      +   '</h2>'
      +   '<p class="rx-sr-wp">Ganaste el premio de enero. Coordinación te escribe para aplicarlo.</p>'
      +   '<button type="button" class="rx-btn pri rx-nv-ok rx-sr-wb" data-sr="cerrar">Entendido</button>'
      +   '<button type="button" class="rx-sr-link rx-sr-wl" data-sr="bases">Términos y condiciones</button>'
      + '</div>'
      + '<span class="rx-nv-pano l" aria-hidden="true"></span><span class="rx-nv-pano r" aria-hidden="true"></span>'
      + `<img class="rx-nv-cenefa" src="${IMG[1]}" alt="" aria-hidden="true" width="${ANCHO}" height="${ALTO}">`
      + '<button type="button" class="rx-nv-x" data-sr="cerrar" aria-label="Cerrar">' + ic('X', 20) + '</button>'
      + '</div></div>';
  }

  let celebrando = false;
  function vestir(el, etiqueta) {
    const bg = el.parentNode;
    el.classList.add('rx-nv');
    if (bg && bg.classList) bg.classList.add('rx-nv-bg');
    el.removeAttribute('aria-labelledby');
    el.setAttribute('aria-label', etiqueta);
    // En teléfonos angostos o bajitos la tarjeta se encoge entera, nunca se corta.
    const fit = el.querySelector('.rx-nv-fit');
    if (fit && bg) {
      const w = bg.clientWidth || 0, h = bg.clientHeight || 0;
      const k = (w && h) ? Math.min(1, (w - 32) / ANCHO, (h - 32) / ALTO) : 1;
      if (k > 0 && k < 1) fit.style.setProperty('--nv-k', k.toFixed(4));
    }
    if (!el.__rxSr) {
      el.__rxSr = true;
      el.addEventListener('click', (e) => {
        const b = e.target && e.target.closest ? e.target.closest('[data-sr]') : null;
        if (!b) return;
        const que = b.getAttribute('data-sr');
        if (que === 'cerrar') { const sh = SH(); if (sh && sh.closeSheet) sh.closeSheet(); }
        else if (que === 'bases') { const an = window.AuxAnuncio; if (an && typeof an.bases === 'function') an.bases(); }
      });
    }
    // Si otra hoja reemplaza el contenido (los términos), vuelve a ser una hoja normal.
    if (typeof MutationObserver === 'function') {
      const mo = new MutationObserver(() => {
        if (el.querySelector('[data-nv-card]')) return;
        el.classList.remove('rx-nv');
        if (bg && bg.classList) bg.classList.remove('rx-nv-bg');
        el.removeAttribute('aria-label');
        celebrando = false;
        mo.disconnect();
      });
      mo.observe(el, { childList: true });
    }
  }
  async function revisarGanador() {
    const m = C.st && C.st.mine;
    if (celebrando || !m || ganoVisto(m) || !puedeCelebrar()) return false;
    celebrando = true;
    try {
      const ok = await cargarImg();
      const m2 = C.st && C.st.mine;
      if (!ok || !m2 || ganoVisto(m2) || !puedeCelebrar()) { celebrando = false; return false; }
      const el = SH().sheet(ganadorHTML(m2.code), { after: (s) => vestir(s, 'Tu código ' + m2.code + ' ganó el sorteo de Navidad'), onClose() { celebrando = false; } });
      if (!el) { celebrando = false; return false; }
      marcarGano(m2);          // se marca al aparecer, como el anuncio
      return true;
    } catch (e) {
      celebrando = false;
      console.error('[AuxSorteo] la celebración falló:', e);
      return false;
    }
  }

  // ── 2b. «Ya hay ganador» para los demás (0193) ────────────────────────────
  // El jefe, 4-dic: «que apenas abran la aplicación les salga a cada uno de los
  // tripulantes que ya hay un ganador… con el nombre completo de la persona que
  // ganó». El mismo telón, UNA vez por cuenta y por número (clave
  // navidad-2026-ganador-<n>, en la cuenta y en el teléfono de respaldo). Si se
  // juntan varios sin ver (no abrió la app en días) sale solo el último y se
  // marcan todos. No le sale a quien ganó ese número (tiene su propio telón, y
  // va primero), ni con un viaje en curso: ahí lo que importa es el código y el
  // conductor; sale al terminar el viaje.
  const K_OTRO = (code) => 'navidad-2026-ganador-' + code;
  function llaveOtro(x) { const id = quien(); return id ? LS + K_OTRO(x.code) + '.' + id : null; }
  function otroVisto(x) {
    const p = perfil();
    if (!p) return true;
    if (p.announcements_seen && p.announcements_seen[K_OTRO(x.code)]) return true;
    const k = llaveOtro(x);
    return k ? safe(() => !!localStorage.getItem(k), false) : false;
  }
  function pendientesOtros() {
    const s = C.st;
    const mio = s && s.mine ? s.mine.code : null;
    return ganadores(s).filter(x => x.code !== mio && !otroVisto(x));
  }
  function marcarOtros(lista) {
    const id = quien();
    if (!id) return;
    lista.forEach(x => { const k = llaveOtro(x); if (k) safe(() => localStorage.setItem(k, new Date().toISOString()), null); });
    const A = window.Api;
    if (!A || typeof A.markAnnouncementSeen !== 'function' || id.startsWith('preview-')) return;
    // Una por una (la base guarda una clave por llamada).
    lista.reduce((p, x) => p.then(() => A.markAnnouncementSeen(K_OTRO(x.code))).then((visto) => {
      const q = perfil();
      // Se SUMA a lo que ya había: si la respuesta trajera solo una parte, no se
      // pierde la marca de los otros números.
      if (q && String(q.id) === id) {
        q.announcements_seen = Object.assign({}, q.announcements_seen,
          (visto && typeof visto === 'object') ? visto : null, { [K_OTRO(x.code)]: new Date().toISOString() });
      }
    }), Promise.resolve()).catch((e) => { console.warn('[AuxSorteo] no se pudo guardar «ya hay ganador» visto en la cuenta:', e && e.message); });
  }
  function enCurso() {
    const a = AX();
    const viajes = safe(() => (a && typeof a.upcoming === 'function' && a.upcoming()) || [], []);
    return viajes.some(t => t && (t.status === 'onway' || t.status === 'onboard'
      || t.stopStatus === 'arrived' || (t._info && t._info.stop_status === 'arrived')));
  }
  // Lo que queda, con las mismas palabras del aviso de la base (raffle_left_text).
  function quedan(s) {
    const v = s.codes.filter(y => !y.won).map(y => y.code);
    if (!v.length) return 'Ya salieron todos los premios. ¡Gracias por participar!';
    const lista = v.length === 1 ? 'Queda el ' + v[0] : 'Quedan el ' + v.slice(0, -1).join(', el ') + ' y el ' + v[v.length - 1];
    return lista + '. Revisa tu código en cada traslado.';
  }
  function otroHTML(x, s) {
    const c = String(x.code || '');
    const copos = COPOS.map(([k, cx, cy, sz, o, t, d]) =>
      `<span class="rx-nv-copo ${k}" aria-hidden="true" style="left:${cx}px;top:${cy}px;--s:${sz}px;--o:${o};--t:${t}s;--dl:${d}s"></span>`).join('');
    return '<div class="rx-nv-fit" data-nv-card><div class="rx-nv-card rx-sr-otro">'
      + '<span class="rx-nv-glow" aria-hidden="true"></span>'
      + `<img class="rx-nv-telon" src="${IMG[0]}" alt="" aria-hidden="true" width="${ANCHO}" height="${ALTO}">`
      + copos
      + '<div class="rx-nv-in">'
      +   '<div class="rx-nv-fichas" aria-hidden="true">'
      +     '<span class="rx-nv-f" style="--k:0"><b>' + esc(c[0] || '') + '</b></span>'
      +     '<span class="rx-nv-f" style="--k:1"><b>' + esc(c[1] || '') + '</b></span>'
      +     '<span class="rx-nv-regalo"><span>' + ic('Gift', 20) + '</span></span>'
      +     DESTELLO
      +   '</div>'
      +   '<h2 class="rx-nv-t">'
      +     '<span class="rx-nv-t1 rx-nv-r" style="--d:0">Ya hay</span>'
      +     '<span class="rx-nv-t3 rx-nv-r" style="--d:1">¡ganador!</span>'
      +   '</h2>'
      +   '<p class="rx-sr-on rx-nv-r" style="--d:3"><b>' + esc(nombreBonito(x.name)) + '</b>ganó con el ' + esc(c) + '</p>'
      +   '<p class="rx-sr-op rx-nv-r" style="--d:4">' + esc(quedan(s)) + '</p>'
      +   '<button type="button" class="rx-btn pri rx-nv-ok rx-nv-r" style="--d:5" data-sr="cerrar">Entendido</button>'
      + '</div>'
      + '<span class="rx-nv-pano l" aria-hidden="true"></span><span class="rx-nv-pano r" aria-hidden="true"></span>'
      + `<img class="rx-nv-cenefa" src="${IMG[1]}" alt="" aria-hidden="true" width="${ANCHO}" height="${ALTO}">`
      + '<button type="button" class="rx-nv-x" data-sr="cerrar" aria-label="Cerrar">' + ic('X', 20) + '</button>'
      + '</div></div>';
  }
  async function revisarOtros() {
    if (celebrando || !pendientesOtros().length || !puedeCelebrar() || enCurso()) return false;
    const m = C.st && C.st.mine;
    if (m && !ganoVisto(m)) return false;          // primero su propio telón
    celebrando = true;
    try {
      const ok = await cargarImg();
      const lista = pendientesOtros();
      if (!ok || !lista.length || !puedeCelebrar() || enCurso()) { celebrando = false; return false; }
      // El último que salió (por hora; sin hora, el último del sorteo).
      const x = lista.reduce((a, b) => (String(b.wonAt || '') >= String(a.wonAt || '') ? b : a));
      const s = C.st;
      const el = SH().sheet(otroHTML(x, s), {
        after: (sh) => vestir(sh, 'Ya hay ganador del sorteo de Navidad: ' + nombreBonito(x.name) + ' ganó con el ' + x.code),
        onClose() { celebrando = false; },
      });
      if (!el) { celebrando = false; return false; }
      marcarOtros(lista);      // se marca al aparecer, como el anuncio
      return true;
    } catch (e) {
      celebrando = false;
      console.error('[AuxSorteo] «ya hay ganador» falló:', e);
      return false;
    }
  }
  // Primero el telón propio; si no hay, el de los demás.
  function revisarTodo() { return revisarGanador().then(r => r || revisarOtros()); }

  // ── 3. «Me está saliendo el código» ───────────────────────────────────────
  const avisados = Object.create(null);     // id del viaje → cuándo se avisó
  function avisar(id) {
    const now = Date.now();
    if (avisados[id] && now - avisados[id] < 30000) return;
    avisados[id] = now;
    const P = API();
    if (!P) return;
    const mine = C.pid;
    Promise.resolve().then(() => P.claim(id)).then(v => { if (v && mine === C.pid) poner(v); }).catch(() => {});
  }
  function mirar() {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (!esTripulante() || String(quien() || '').startsWith('preview-')) return;
    const sh = SH();
    if (!sh || typeof sh.on !== 'function' || !sh.on()) return;
    kick();
    const s = C.st;
    if (!s) return;
    revisarTodo();
    if (s.mine) return;
    const vivos = s.codes.filter(x => !x.won).map(x => x.code);
    if (!vivos.length) return;
    const a = AX();
    if (!a || typeof a.upcoming !== 'function' || typeof a.meetVisible !== 'function') return;
    const viajes = safe(() => a.upcoming() || [], []);
    for (const t of viajes) {
      if (!t || !t.id || !t.meetCode || !vivos.includes(String(t.meetCode))) continue;
      if (!safe(() => a.meetVisible(t, t._info), false)) continue;
      avisar(t.id);
      break;
    }
  }
  if (typeof setInterval === 'function') setInterval(mirar, MIRA_MS);
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') mirar(); });
  }

  // ── Registro ──────────────────────────────────────────────────────────────
  window.AuxSorteo = {
    load, refresh: () => load({ force: true }),
    state: () => C.st,
    // Para pruebas y para mirarlo en la vista previa local.
    _: { C, poner, mirar, revisarGanador, franjaHTML, ganadorHTML, textos, ganoVisto, puedeCelebrar, K_GANO, LS,
      revisarOtros, otroHTML, letreroHTML, nombreBonito, otroVisto, K_OTRO,
      soltar() { celebrando = false; imagenes = null; } },
  };

  const sh = SH();
  if (sh && typeof sh.hook === 'function') {
    sh.hook('home.card', HOME_CARD);
    sh.action('sr-ver', () => { const an = window.AuxAnuncio; if (an && typeof an.ver === 'function') an.ver(); });
  }
})();
