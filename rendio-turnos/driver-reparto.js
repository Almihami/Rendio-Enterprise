// driver-reparto.js — el conductor y el REPARTO EN VIVO (0201, 22-dic-2026).
//
// Harold (22-dic): «la toma de vueltas debe mejorar»; «si voy terminando una
// vuelta tengo que salirme, devolverme como 3 clics». Ese día dos personas
// esperaron 35 min en JMC con un conductor más cerca que el que iba por ellas.
//
// Aquí vive lo que el conductor hace con el reparto:
//   · «Para tomar»: las vueltas sin conductor, las que un compañero ofrece y las
//     de un compañero que el reparto dice que le quedan mejor a él («Tú llegas
//     primero»). Sale en «Mi día», en «¡Vuelta completa!» y, contadas, en Inicio.
//   · Tomar una vuelta (con hoja de confirmar: a quién se le avisa) y ofrecer la
//     propia («Todo el equipo»).
//
// La DECISIÓN no está aquí: la toma reparto-motor.js (window.RendioReparto.paraMi)
// con la foto de la base (window.ApiReparto.fotoConductor). Esto solo la pinta.
//
// REGLA DE LA CASA: nunca datos inventados. Si la base no tiene la 0201 ({ falta })
// o no hubo red ({ error }), aquí NO hay reparto: hay() es falso y driver-rutas.js
// deja «Vueltas para tomar» como siempre. Ni «tú llegas primero» ni nada parecido
// sale sin una foto de verdad.
//
// driver-rutas.js trae los ganchos (window.DriverRutas.kit: dibujo, hojas, globo) y
// le pasa a clic() los toques con data-rt="pt-…". Cuelga de window.DriverReparto.
(function () {
  'use strict';
  if (typeof window === 'undefined') return;

  const VIEJA_MS = 120000;     // una foto que no se pudo renovar sirve 2 min; después, sin reparto
  const FALTA_MS = 600000;     // la base dijo «no tengo eso» (sin 0201): no se le vuelve a pedir en 10 min
  const INICIO_MS = 55000;     // Inicio renueva la foto como mucho una vez por minuto

  // estado: 'nada' (no se ha pedido) | 'ok' | 'falta' | 'error'
  const E = {
    estado: 'nada', foto: null, yo: null, toma: false,
    todas: [],          // lo que el motor me deja mirar (ventana de 3 h), sin borradores
    lista: [],          // de esas, las que salen en «Para tomar»
    porRa: new Map(),   // la vuelta de la foto, por id
    at: 0, desfase: 0, faltaHasta: 0, p: null, ocupado: false,
    pend: null,         // la hoja de confirmar abierta: { ra, ofrecer }
    extra: [],          // las «vueltas para tomar» de siempre (las pone «Mi día» al cargar, o Inicio)
  };
  const K = () => (window.DriverRutas && window.DriverRutas.kit) || null;
  const hay = () => E.estado === 'ok' && !!E.foto;
  const ahora = () => Date.now() + E.desfase;            // la hora de la base
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tz = () => (E.foto && E.foto.cfg && E.foto.cfg.tz != null ? E.foto.cfg.tz : null);
  const hm = (t) => (window.RendioReparto && RendioReparto.hm ? RendioReparto.hm(t, tz()) : '');
  const tipoDe = (t) => (t === 'lle' ? 'llegada' : 'salida');
  const msg = (e, def) => (e && e.message) || def || 'No se pudo completar';

  // ── La foto ─────────────────────────────────────────────────────────────────
  function sinFoto(estado) {
    E.estado = estado; E.foto = null; E.yo = null; E.toma = false;
    E.todas = []; E.lista = []; E.porRa = new Map();
  }
  function leer(foto) {
    const yo = foto.yo || null;
    const r = window.RendioReparto.paraMi(foto, yo) || {};
    const porRa = new Map((foto.vueltas || []).map((v) => [v.ra, v]));
    const toma = !!(foto.modo && foto.modo.toma);
    // Un borrador todavía no está publicado: el conductor no lo ve ni lo toma por aquí.
    const todas = (r.lista || []).filter((x) => { const v = porRa.get(x.ra); return !(v && v.borrador); });
    E.foto = foto; E.yo = yo; E.toma = toma; E.porRa = porRa; E.todas = todas;
    // Sale: la que no tiene conductor, la que un compañero ofrece y —solo si los jefes
    // dejan que los conductores se tomen vueltas entre ellos— la de un compañero que
    // el reparto me daría a mí. Nada más.
    E.lista = todas.filter((x) => x.de == null || x.cedida || (x.recomendada && toma));
    const t = Date.parse(foto.ahora);
    E.desfase = isNaN(t) ? 0 : t - Date.now();
    E.at = Date.now(); E.estado = 'ok';
  }
  // Trae la foto y la pasa por el motor. Nunca lanza. Una sola petición a la vez.
  function cargar() {
    if (E.p) return E.p;
    E.p = (async () => {
      const A = window.ApiReparto, M = window.RendioReparto;
      if (!A || typeof A.fotoConductor !== 'function' || !M || typeof M.paraMi !== 'function') { sinFoto('falta'); return E; }
      if (E.estado === 'falta' && Date.now() < E.faltaHasta) return E;
      let r = null;
      try { r = await A.fotoConductor(); } catch (e) { r = { error: e }; }
      if (r && r.data) {
        try { leer(r.data); return E; } catch (e) { r = { error: e }; }   // una foto que el motor no entiende no se pinta
      }
      if (r && r.falta) { sinFoto('falta'); E.faltaHasta = Date.now() + FALTA_MS; return E; }
      // Sin red: lo último que se supo aguanta un par de minutos; después, sin reparto.
      if (!(E.estado === 'ok' && Date.now() - E.at < VIEJA_MS)) sinFoto('error');
      return E;
    })();
    const p = E.p;
    p.then(() => { if (E.p === p) E.p = null; }, () => { if (E.p === p) E.p = null; });
    return p;
  }

  // Las «vueltas para tomar» de siempre que NO están en la lista del reparto (salen
  // más allá de sus 3 h: las de más tarde, las de mañana). Siguen con su tarjeta y su
  // «Tomar» de siempre, para no perder lo que hoy ya se puede hacer.
  function extras() {
    const ids = new Set(E.lista.map((x) => x.ra));
    return (E.extra || []).filter((o) => o && !ids.has(o.id));
  }
  const ponerLibres = (lista) => { E.extra = Array.isArray(lista) ? lista : []; };
  // Cuántas hay para tomar; null sin foto (manda la lista de siempre).
  const cuenta = () => (hay() ? E.lista.length + extras().length : null);

  // ── La tarjeta ──────────────────────────────────────────────────────────────
  const aMin = (t) => { const m = /^(\d{1,2}):(\d{2})$/.exec(t || ''); return m ? (+m[1]) * 60 + (+m[2]) : null; };
  // ¿El otro llega de verdad antes que yo? (las dos horas vienen del motor, H:MM)
  function llegaAntes(x) {
    const a = aMin(x.otro && x.otro.hora), b = aMin(x.yoHora);
    if (a == null || b == null) return false;
    let d = b - a; if (d > 720) d -= 1440; if (d < -720) d += 1440;
    return d > 0;
  }
  // La línea que explica: { primero, texto }.
  function linea(x) {
    const lle = x.tipo === 'lle';
    const mia = (firme) => {
      const sujeto = firme ? 'Llegas' : 'Tú llegarías';
      if (lle) return x.espera > 0 ? `${sujeto} ${x.yoHora} · ${firme ? 'esperan' : 'esperarían'} ${x.espera} min` : `${sujeto} a tiempo (${x.yoHora})`;
      return x.tarde > 0 ? `${sujeto} ${x.yoHora} · ${x.tarde} min tarde` : `${sujeto} a tiempo (${x.yoHora})`;
    };
    if (x.recomendada) return { primero: true, texto: mia(true) };
    // A quién se la da el reparto, si no es a mí ni a quien ya la tiene.
    if (x.otro && !(x.de && x.otro.nombre === x.deNombre)) {
      return { primero: false, texto: llegaAntes(x) ? `${x.otro.nombre} llega antes (${x.otro.hora})` : `El reparto se la deja a ${x.otro.nombre} (llega ${x.otro.hora})` };
    }
    return { primero: false, texto: mia(false) };
  }
  const chocaTxt = (c) => (c.tipo === 'lle'
    ? `Tu llegada de las ${c.hora}${c.quien ? ` (${c.quien})` : ''} esperaría ${c.tarde} min más`
    : `Llegarías ${c.tarde} min tarde a tu salida de las ${c.hora}${c.quien ? ` (${c.quien})` : ''}`
      + (c.tardeJmc > 0 ? ` y no alcanzaría la presentación (${c.tardeJmc} min)` : ''));
  // Por qué todavía no se puede tomar ('' = se puede).
  function freno(x) {
    if (x.tomableDesde && x.tomableDesde > ahora()) return `Se puede tomar desde las ${hm(x.tomableDesde)}`;
    if (x.de != null && !E.toma) return 'El cambio lo hace Coordinación: escríbeles';
    return '';
  }
  // Arriba la hora y quién; en medio lo que explica + «Tomar» a la derecha (como la
  // tarjeta de siempre); abajo, a todo el ancho, los avisos. El botón solo va lleno
  // cuando el reparto me la da a mí: así se ve cuál es la que conviene.
  function tarjetaHTML(x, i) {
    const k = K(), lle = x.tipo === 'lle', L = linea(x), f = freno(x);
    const dueno = x.de == null ? 'Sin conductor' : x.cedida ? `${x.deNombre} la ofrece` : `La tiene ${x.deNombre}`;
    const sub = [x.zona, x.vuelo, x.pax > 1 ? `${x.pax} personas` : ''].filter(Boolean).join(' · ');
    const abajo = (x.choca ? '<p class="rt-pt-av" role="note">' + k.ic('AlertTriangle', 15) + '<span>' + esc(chocaTxt(x.choca)) + '</span></p>' : '')
      + (f ? '<p class="rt-pt-nota" role="note">' + k.ic('Clock', 14) + '<span>' + esc(f) + '</span></p>' : '');
    return '<div class="rt-vc rt-pt rx-in' + (L.primero ? ' primero' : '') + '" style="--tone:' + (lle ? 'var(--r-a2h)' : 'var(--r-h2a)') + ';--d:' + i + '" data-ra="' + esc(x.ra) + '">'
      + '<span class="rt-vc-t"><em>' + (lle ? 'Llegada' : 'Salida') + '</em><b>' + esc(x.hora) + '</b></span>'
      + '<span class="rt-vc-m"><b>' + esc(x.quien || (x.pax === 1 ? '1 persona' : `${x.pax} personas`)) + '</b>' + (sub ? '<span>' + esc(sub) + '</span>' : '') + '</span>'
      + '<div class="rt-pt-x">'
      + '<p class="rt-pt-l">' + (L.primero ? k.chip('Check', 'ok', 'Tú llegas primero') : '') + '<span>' + esc(L.texto) + '</span></p>'
      + '<p class="rt-pt-de' + (x.de == null ? ' nadie' : x.cedida ? ' ofrece' : '') + '">' + esc(dueno) + '</p>'
      + '</div>'
      + (x.de != null && !E.toma ? '' : k.btn('Tomar', Object.assign(L.primero ? { cls: 'tone' } : { kind: 'sec' }, { disabled: !!f, attrs: { 'data-rt': 'pt-tomar', 'data-ra': x.ra, 'aria-label': `Tomar la ${tipoDe(x.tipo)} de las ${x.hora}` } })))
      + (abajo ? '<div class="rt-pt-y">' + abajo + '</div>' : '')
      + '</div>';
  }

  // ── La sección «Para tomar» ─────────────────────────────────────────────────
  //   donde: 'dia' (Mi día) | 'hecha' («¡Vuelta completa!», compacta).
  // Devuelve null sin foto: driver-rutas.js pinta entonces la lista de siempre.
  function cuerpoHTML(donde) {
    const k = K(), L = E.lista, X = extras();
    if (!L.length && !X.length) return donde === 'hecha' ? '<p class="rt-pt-nada">Por ahora no hay vueltas para tomar.</p>' : '';
    const n = L.length + X.length;
    return '<div class="rx-lbl">Para tomar' + (n > 1 ? ' · ' + n : '') + '</div>'
      + L.map(tarjetaHTML).join('')
      + X.map((o, i) => k.libreHTML(o, L.length + i)).join('')
      + (L.length ? '<p class="rt-pt-pie">Calculado a las ' + esc(hm(Date.parse(E.foto.ahora))) + ' con dónde va cada conductor. Se actualiza solo.</p>' : '');
  }
  function seccionHTML(donde) {
    if (!hay() || !K()) return null;
    return '<div class="rt-pt-sec' + (donde === 'hecha' ? ' compacta' : '') + '" data-pt="' + esc(donde) + '">' + cuerpoHTML(donde) + '</div>';
  }

  // ── «Todo el equipo»: qué se puede hacer con cada vuelta ────────────────────
  // → { marca, accion } (HTML) o null si no hay nada que decir de esa fila.
  // Solo con foto y solo de lo que la foto trae (±4 h): más allá no se sabe si una
  // vuelta está ofrecida, así que no se ofrece nada.
  function filaEquipo(o, est) {
    const k = K(); if (!hay() || !k || !o) return null;
    const v = E.porRa.get(o.id);
    if (!v || v.borrador || v.delegada || o.delegated || v.estado !== 'pendiente' || (est && (est.curso || est.hecha))) return null;
    const boton = (t, a, extra) => '<button type="button" class="rt-eq-b' + (extra && extra.cls ? ' ' + extra.cls : '') + '" data-rt="' + a + '" data-ra="' + esc(v.ra) + '"' + (extra && extra.off ? ' disabled' : '') + '>' + esc(t) + '</button>';
    // Mía y sin arrancar: la ofrezco o dejo de ofrecerla.
    if (v.dp && v.dp === E.yo) {
      return v.cedida
        ? { marca: '<span class="rt-est warn">La ofreciste</span>', accion: boton('Dejar de ofrecer', 'pt-noceder') }
        : { marca: '', accion: boton('Ofrecer a un compañero', 'pt-ceder') };
    }
    const x = E.todas.find((y) => y.ra === v.ra) || null;   // la ventana del motor: 3 h y con cupo
    // De un compañero: «La ofrece», y «Tomarla» si los jefes lo permiten.
    if (v.dp) {
      const marca = v.cedida ? '<span class="rt-est warn">La ofrece</span>' : '';
      // Lleno solo si la ofrece o el reparto me la da; si no, es una opción más.
      const accion = x && E.toma ? boton('Tomarla', 'pt-tomar', { cls: v.cedida || x.recomendada ? 'pri' : '' }) : '';
      return marca || accion ? { marca, accion } : null;
    }
    // Sin conductor. Si todavía no se puede, el porqué va junto al botón (entre los
    // chips de la fila se cortaba: «Se puede t…»).
    if (!x) return null;
    const f = freno(x);
    return { marca: '', accion: (f ? '<span class="rt-eq-n">' + esc(f) + '</span>' : '') + boton('Tomarla', 'pt-tomar', { cls: 'pri', off: !!f }) };
  }

  // ── Las hojas de confirmar ──────────────────────────────────────────────────
  function abrirTomar(ra) {
    const k = K(); if (!k || !hay() || E.ocupado) return;
    const x = E.todas.find((y) => y.ra === ra);
    if (!x) { k.toast('Esa vuelta ya no está para tomar.', 'AlertTriangle'); refrescar(); return; }
    const f = freno(x);
    if (f) { k.toast(f + '.', 'Clock'); return; }
    E.pend = { ra, ofrecer: false };
    const L = linea(x), t = tipoDe(x.tipo);
    // La consecuencia, en una frase: a quién se le avisa.
    const aviso = x.de != null
      ? `Le avisamos a ${x.deNombre} que ya no la hace, a los tripulantes que tú los recoges y a los jefes.`
      : 'Les avisamos a los tripulantes que tú los recoges y a los jefes.';
    k.openSheet('pt-tomar', '<div class="rx-sh rt-pt-sh">'
      + '<div class="rx-sh-ic rt-ic ' + (x.choca ? 'warn' : 'ok') + '">' + k.ic(x.choca ? 'AlertTriangle' : 'Car', 26) + '</div>'
      + '<h3>' + esc(`¿Tomas la ${t} de las ${x.hora}?`) + '</h3>'
      + '<p>' + (x.quien ? '<b>' + esc(x.quien) + '</b>' + (x.zona ? esc(' · ' + x.zona) : '') + '. ' : '') + esc(aviso) + '</p>'
      + '<p class="rt-pt-l">' + (L.primero ? k.chip('Check', 'ok', 'Tú llegas primero') : '') + '<span>' + esc(L.texto) + '</span></p>'
      + (x.choca ? '<p class="rt-pt-av" role="note">' + k.ic('AlertTriangle', 15) + '<span>' + esc(chocaTxt(x.choca)) + '.</span></p>'
        + '<button type="button" class="rt-pt-sw" role="switch" aria-checked="false" data-rt="pt-ofrecer"><i></i><span>' + esc(`Ofrecer mi ${tipoDe(x.choca.tipo)} de las ${x.choca.hora} a un compañero`) + '</span></button>' : '')
      + k.btn('Sí, tomarla', { cls: 'dark', attrs: { 'data-rt': 'pt-si', 'data-ra': ra } })
      + k.btn('Ahora no', { kind: 'ghost', attrs: { 'data-rt': 'sheet-close' } })
      + '</div>');
  }
  function abrirCeder(ra) {
    const k = K(); if (!k || !hay() || E.ocupado) return;
    const v = E.porRa.get(ra); if (!v) return;
    const t0 = Date.parse(v.t0 != null ? v.t0 : v.inicio);
    k.openSheet('pt-ceder', '<div class="rx-sh rt-pt-sh">'
      + '<div class="rx-sh-ic rt-ic warn">' + k.ic('Users', 26) + '</div>'
      + '<h3>' + esc(`¿Ofreces tu ${tipoDe(v.tipo)}${isNaN(t0) ? '' : ' de las ' + hm(t0)}?`) + '</h3>'
      + '<p>' + (v.quien ? '<b>' + esc(v.quien) + '</b>. ' : '') + 'Les avisamos a tus compañeros de turno y a los jefes. Sigue siendo tuya hasta que alguien la tome.</p>'
      + k.btn('Sí, ofrecerla', { cls: 'dark', attrs: { 'data-rt': 'pt-ceder-si', 'data-ra': ra } })
      + k.btn('Ahora no', { kind: 'ghost', attrs: { 'data-rt': 'sheet-close' } })
      + '</div>');
  }

  // ── Tomar y ofrecer ─────────────────────────────────────────────────────────
  async function tomar(ra, b) {
    const k = K(), A = window.ApiReparto;
    if (!k || !A || typeof A.tomar !== 'function' || E.ocupado || !ra) return;
    const x = E.todas.find((y) => y.ra === ra) || null;
    const ofrecer = !!(E.pend && E.pend.ra === ra && E.pend.ofrecer && x && x.choca);
    E.ocupado = true; if (b) b.disabled = true;
    let r = null, err = null, cola = '', mal = false;
    try { r = await A.tomar(ra); } catch (e) { err = e; }
    // Marcó «ofrecer mi salida de las 7:00»: va después de tomar (y solo si se tomó).
    if (!err && ofrecer && typeof A.ceder === 'function') {
      const c = x.choca;
      try { await A.ceder(c.ra, true); cola = ` Tu ${tipoDe(c.tipo)} de las ${c.hora} quedó ofrecida.`; }
      catch (e) { mal = true; cola = ` No se pudo ofrecer tu ${tipoDe(c.tipo)} de las ${c.hora}: ${msg(e, 'revisa la señal')}.`; }
    }
    E.ocupado = false; E.pend = null;
    k.closeSheet();
    if (err) k.toast(msg(err, 'No se pudo tomar la vuelta'), 'AlertTriangle', 6000);          // el texto del servidor
    else if (r && r.ya) k.toast('Esa vuelta ya era tuya.', 'Check');
    else k.toast('La vuelta es tuya' + (r && r.plate ? ' · carro ' + r.plate : '') + '. '
      + (r && r.de ? `${r.de} y los tripulantes ya saben.` : 'Los tripulantes ya saben que los recoges.') + cola, mal ? 'AlertTriangle' : 'Check', cola ? 6000 : 4000);
    // Se vuelve a traer el día (queda en «Mis vueltas») y la foto. Si falló, igual: la lista cambió.
    await k.recargar();
    if (k.abierta()) { k.pintarEquipo(); k.tablero(); }
  }
  async function ceder(ra, on, b) {
    const k = K(), A = window.ApiReparto;
    if (!k || !A || typeof A.ceder !== 'function' || E.ocupado || !ra) return;
    E.ocupado = true; if (b) b.disabled = true;
    let r = null, err = null;
    try { r = await A.ceder(ra, on); } catch (e) { err = e; }
    E.ocupado = false;
    k.closeSheet();
    if (err) k.toast(msg(err, on ? 'No se pudo ofrecer la vuelta' : 'No se pudo quitar'), 'AlertTriangle', 6000);
    else if (!on) k.toast('Ya no la ofreces: sigue siendo tuya.', 'Check');
    else k.toast(r && r.avisados === 0
      ? 'La ofreciste, pero ahora no hay a quién avisarle. Sigue siendo tuya.'
      : 'La ofreciste: tus compañeros y los jefes ya saben. Sigue siendo tuya hasta que alguien la tome.', 'Check', 5000);
    await refrescar(true);
  }

  // ── Mantenerla al día ───────────────────────────────────────────────────────
  // Lo que, si cambia, obliga a repintar más que la sección.
  function firma() {
    return {
      hay: hay(),
      n: hay() ? E.lista.length + extras().length : -1,
      eq: !hay() ? '' : (E.toma ? 't' : 'n') + '|' + (E.foto.vueltas || []).map((v) => [v.ra, v.dp || '', v.cedida ? 1 : 0, v.estado || '', v.borrador ? 1 : 0].join(':')).join(',')
        + '|' + E.todas.map((x) => x.ra + (freno(x) ? '!' : '')).join(','),
    };
  }
  function pintar(antes, equipoSiempre) {
    const k = K(); if (!k || !k.abierta() || typeof document === 'undefined') return;
    const f = firma();
    // Apareció o se fue la foto, o pasó de nada a algo: se rehace la pantalla que se ve
    // (cambia el rótulo, el texto de «No tienes ruta asignada», la sección entera).
    if (!antes || antes.hay !== f.hay || (antes.n > 0) !== (f.n > 0)) { k.repintar(); return; }
    if (f.hay) {
      // En su sitio y solo si cambió (se compara ya pasado por el navegador, para no
      // repintar por una comilla): no se mueve la pantalla ni se repiten las entradas.
      const tmp = document.createElement('div');
      document.querySelectorAll('#driver-ruta-ui .rt-pt-sec[data-pt]').forEach((el) => {
        tmp.innerHTML = cuerpoHTML(el.dataset.pt);
        if (tmp.innerHTML !== el.innerHTML) { el.innerHTML = tmp.innerHTML; el.classList.add('rx-noanim'); }
      });
    }
    if (equipoSiempre || antes.eq !== f.eq) k.pintarEquipo();
  }
  // Trae la foto y repinta lo que se ve. `equipo`: repinta «Todo el equipo» aunque
  // la firma no cambie (acaba de ofrecer o dejar de ofrecer).
  async function refrescar(equipo) {
    const antes = firma();
    await cargar();
    pintar(antes, !!equipo);
  }
  // El latido de «Mi día» (driver-rutas.js, cada 30 s y al volver a la app). Solo
  // pide la foto si se está viendo algo donde el reparto sale.
  async function latido() {
    const k = K();
    if (!k || !k.abierta() || E.ocupado || (typeof document !== 'undefined' && document.hidden)) return;
    if (!k.aLaVista()) return;
    await refrescar(false);
  }

  // ── Los toques (data-rt="pt-…", los reparte driver-rutas.js) ────────────────
  function clic(a, el) {
    const ra = el && el.dataset ? el.dataset.ra : null;
    if (a === 'pt-tomar') { abrirTomar(ra); return; }
    if (a === 'pt-si') { tomar(ra, el); return; }
    if (a === 'pt-ofrecer') {
      if (!E.pend) return;
      E.pend.ofrecer = !E.pend.ofrecer;
      el.setAttribute('aria-checked', E.pend.ofrecer ? 'true' : 'false');
      return;
    }
    if (a === 'pt-ceder') { abrirCeder(ra); return; }
    if (a === 'pt-ceder-si') { ceder(ra, true, el); return; }
    if (a === 'pt-noceder') { ceder(ra, false, el); }
  }

  // ── Inicio del conductor: «Para tomar · N» ──────────────────────────────────
  // Oculta con 0 y sin foto. Un toque abre «Mi día» en esa sección.
  const IC_MANO = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>';
  const IC_CHEV = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>';
  const F = { box: null, abrir: null, h: null };
  function inicioHTML() {
    const n = cuenta();
    if (!n) return '';
    const x = E.lista.find((y) => y.recomendada) || E.lista[0] || null;
    const sub = !x ? 'Vueltas en espera: mira si alcanzas alguna.'
      : x.recomendada ? `Tú llegas primero a la ${tipoDe(x.tipo)} de las ${x.hora}${x.quien ? ' · ' + x.quien : ''}`
        : `${x.tipo === 'lle' ? 'Llegada' : 'Salida'} de las ${x.hora}${x.quien ? ' · ' + x.quien : ''}`;
    return '<button type="button" class="rc-link-row rc-pt-row rc-in d2" data-pt-ir>'
      + '<span class="rc-link-ic">' + IC_MANO + '</span>'
      + '<span class="t"><b>Para tomar · ' + n + '</b><span>' + esc(sub) + '</span></span>'
      + '<span class="rc-link-chev">' + IC_CHEV + '</span></button>';
  }
  function pintarInicio() {
    const box = F.box;
    if (!box || typeof document === 'undefined' || !document.contains(box)) return;
    const h = inicioHTML();
    if (h !== F.h) { box.innerHTML = h; F.h = h; }
  }
  async function filaInicio(box, abrir) {
    if (!box) return;
    F.abrir = abrir;
    if (F.box !== box) {
      F.box = box; F.h = null;
      box.addEventListener('click', (e) => { if (e.target && e.target.closest && e.target.closest('[data-pt-ir]') && typeof F.abrir === 'function') F.abrir(); });
    }
    pintarInicio();                                             // lo que ya se sabe, de una
    if (E.estado !== 'nada' && Date.now() - E.at < INICIO_MS && E.estado !== 'error') return;
    const antes = firma();
    await cargar();
    // Las de más tarde (fuera de la ventana del reparto) también cuentan: es lo que va a ver al entrar.
    if (hay() && window.Api && typeof Api.driverOpenRoutes === 'function') {
      try { ponerLibres(await Api.driverOpenRoutes()); } catch (e) { /* queda lo que había */ }
    }
    pintarInicio();
    // Si «Mi día» está abierto debajo (no debería: Inicio queda tapado), que no quede viejo.
    const k = K(); if (k && k.abierta()) pintar(antes, false);
  }

  window.DriverReparto = {
    cargar, refrescar, latido, hay, cuenta, ponerLibres, seccionHTML, filaEquipo, clic, filaInicio,
    // Para las pruebas.
    _estado: () => E, _linea: linea,
  };
})();
