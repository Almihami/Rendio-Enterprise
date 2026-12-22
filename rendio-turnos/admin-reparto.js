// admin-reparto.js — REPARTO EN VIVO en Asignación (0201, 22-dic-2026).
//
// Por qué existe. Los jefes reasignaban conductores a mano unas 33 veces al día
// («me da trabajo tener que asignar, cambiar, asignar, cambiar… el sistema eso lo
// lee mal») y el 22-dic dos personas esperaron 35 min porque el sistema le dio la
// llegada a quien NO llegaba primero. Este panel va arriba de Asignación y dice,
// con lo que cada conductor tiene andando y los tiempos medidos:
//   · quién llega primero a JMC (los conductores, en ese orden);
//   · qué cambiar para que nadie espere, con el porqué, y UN toque para aplicarlo
//     (cambia el conductor de esas vueltas en la base y avisa como siempre);
//   · lo que sigue en riesgo y nadie puede cubrir (eso lo decide un jefe).
//
// No decide nada aquí: la foto la arma la base (ApiReparto.fotoJefe →
// reparto_foto_de) y la decisión es del motor (RendioReparto.planear), el mismo
// que usan la app del conductor y el servidor. Nunca datos falsos: sin 0201 en
// la base, sin sesión o si el día a la vista no es el de ahora, el panel no sale.
(() => {
  'use strict';
  if (typeof document === 'undefined') return;

  const CADA_MS = 60000;          // se refresca cada minuto mientras se ve
  const SILENCIO_MS = 30 * 60000; // «Ahora no» esconde esa propuesta media hora
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const V2 = () => window.RendioRutasV2 || null;
  const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const IC = {
    rayo: svg('<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>'),
    giro: svg('<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v6h-6"/>'),
    ajustes: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
    plegar: svg('<path d="m6 9 6 6 6-6"/>'),
    alerta: svg('<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>'),
    avion: svg('<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>'),
    casa: svg('<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>'),
  };

  const st = {
    foto: null, plan: null, at: 0, cargando: false, error: null,
    plegado: false, verAjustes: false, verHistorial: false,
    ajustes: null, guardando: null, hist: null, aplicando: null,
    ocultas: {},          // clave de propuesta → hasta cuándo no mostrarla
    timer: null, atado: false, pedido: false,
  };
  try { st.plegado = sessionStorage.getItem('rp-plegado') === '1'; } catch (_) { /* modo privado */ }

  const hoyBog = (ms) => new Date(ms == null ? Date.now() : ms).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  const horaBog = (ms) => { try { return new Date(ms).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'America/Bogota' }).replace(/\s?a\.\s?m\./i, ' a. m.').replace(/\s?p\.\s?m\./i, ' p. m.'); } catch (_) { return ''; } };
  // El reparto mira de ahora a 3 horas: solo tiene sentido si el día a la vista
  // es el de hoy (o el de ayer/mañana cuando la ventana cruza la medianoche).
  function diaEnVentana() {
    const v2 = V2(); const dia = v2 && typeof v2.diaActual === 'function' ? v2.diaActual() : null;
    if (!dia) return true;
    const ahora = Date.now();
    return dia === hoyBog(ahora) || dia === hoyBog(ahora - 4 * 3600000) || dia === hoyBog(ahora + 4 * 3600000);
  }
  function visible() {
    const r = $('routes-v2'); if (!r || r.hidden) return false;
    const panel = r.closest('[data-panel]'); if (panel && panel.classList.contains('hidden')) return false;
    return !(typeof document.hidden === 'boolean' && document.hidden);
  }
  const caja = () => $('rv2-reparto');
  function ocultar() { const c = caja(); if (c) { c.hidden = true; c.innerHTML = ''; } }
  function decir(m) {
    const v2 = V2();
    if (v2 && typeof v2.toast === 'function') { try { v2.toast(m); return; } catch (_) { /* cae al de la app */ } }
    if (typeof window.toast === 'function') window.toast(m);
  }

  // ── Traer ────────────────────────────────────────────────────────────────
  async function cargar() {
    if (st.cargando) { st.pedido = true; return; }
    if (!window.ApiReparto || !window.RendioReparto) { ocultar(); return; }
    if (!visible() || !diaEnVentana()) { ocultar(); return; }
    st.cargando = true; if (st.foto) pintar();
    let r;
    try { r = await window.ApiReparto.fotoJefe(); } catch (e) { r = { error: e }; }
    st.cargando = false;
    if (r && r.falta) { st.foto = null; st.plan = null; ocultar(); }
    else if (!r || r.error) { st.error = 'No se pudo leer el reparto. Revisa la señal.'; pintar(); }
    else {
      st.error = null; st.foto = r.data; st.at = Date.now();
      try { st.plan = window.RendioReparto.planear(st.foto); }
      catch (e) { st.plan = null; st.error = 'No se pudo calcular el reparto.'; try { console.error('[reparto]', e); } catch (_) { /* sin consola */ } }
      pintar();
    }
    if (st.pedido) { st.pedido = false; cargar(); }
  }
  async function cargarAjustes() {
    try { const r = await window.ApiReparto.ajustes(); st.ajustes = r && r.data ? r.data : null; } catch (_) { st.ajustes = null; }
    pintar();
  }
  async function cargarHistorial() {
    try { const r = await window.ApiReparto.historial(1); st.hist = r && r.data ? r.data : null; } catch (_) { st.hist = null; }
    pintar();
  }

  // ── Pintar ───────────────────────────────────────────────────────────────
  const propuestasVivas = () => {
    const ahora = Date.now();
    return ((st.plan && st.plan.propuestas) || []).filter((p) => !(st.ocultas[p.clave || p.id] > ahora));
  };
  // Lo que el jefe ya decidió («Dejarla con X», «Entendido») no se le vuelve a pedir en media hora:
  // baja a «Para revisar».
  const apurosVivos = () => {
    const ahora = Date.now();
    return ((st.plan && st.plan.apuros) || []).filter((a) => !(st.ocultas['ap:' + (a.clave || a.ra)] > ahora));
  };
  function fraseHTML(props, riesgos, sin, apuros) {
    if (apuros && apuros.length) {
      return { tono: 'riesgo', html: `<b>${apuros.length === 1 ? '1 vuelta necesita que decidas' : apuros.length + ' vueltas necesitan que decidas'}</b>`
        + (props.length ? ` · ${plural(props.length, 'cambio propuesto', 'cambios propuestos')}` : '') + '.' };
    }
    if (props.length) {
      const min = props.reduce((a, p) => a + Math.max(0, p.ahorra || 0), 0), cubre = props.reduce((a, p) => a + (p.cubre || 0), 0);
      const partes = [];
      if (min > 0) partes.push(`ahorra${props.length === 1 ? '' : 'n'} <b>${min} min</b> de espera`);
      if (cubre) partes.push(`deja${props.length === 1 ? '' : 'n'} con conductor <b>${plural(cubre, 'vuelta', 'vueltas')}</b>`);
      return { tono: 'aviso', html: `<b>${plural(props.length, 'cambio propuesto', 'cambios propuestos')}</b>${partes.length ? ': ' + partes.join(' y ') : ''}.` };
    }
    if (sin.length) return { tono: 'riesgo', html: `<b>${plural(sin.length, 'vuelta sin conductor', 'vueltas sin conductor')}</b> en las próximas 3 horas y nadie alcanza: decide tú.` };
    if (riesgos.length) return { tono: 'riesgo', html: `<b>${plural(riesgos.length, 'vuelta en riesgo', 'vueltas en riesgo')}</b> y ningún otro conductor llega antes.` };
    return { tono: 'ok', html: 'Todo va a tiempo en las próximas 3 horas.' };
  }
  function conductorHTML(c, i) {
    const cuando = c.enJmc ? 'En JMC' : (c.modo === 'nada' && !c.siguiente ? 'Sin ubicación' : 'JMC ' + esc(c.jmcHora));
    return `<li class="rp-cond${c.enJmc ? ' is-jmc' : ''}${c.apoyo ? ' is-apoyo' : ''}" title="${esc(c.texto)}">
      <span class="rp-cond-n" aria-hidden="true">${i + 1}</span>
      <span class="rp-cond-t"><b>${esc(c.corto)}${c.apoyo ? ' <i>apoyo</i>' : ''}</b><small>${esc(c.texto)}</small></span>
      <span class="rp-cond-h mono">${cuando}</span>
    </li>`;
  }
  function cambioHTML(c) {
    const ico = c.tipo === 'lle' ? IC.avion : IC.casa;
    const de = c.deNombre ? `<s>${esc(c.deNombre)}</s> → ` : '';
    return `<li class="rp-cambio">
      <span class="rp-cambio-i t-${c.tipo}">${ico}</span>
      <span class="rp-cambio-t"><b>${c.tipo === 'lle' ? 'Llegada' : 'Salida'} <span class="mono">${esc(c.hora)}</span> · ${esc(c.quien)}</b>
        <span class="rp-cambio-q">${de}<b>${esc(c.aNombre)}</b></span>
        <small>${esc(c.porque)}</small></span>
    </li>`;
  }
  function propuestaHTML(p) {
    const k = esc(p.clave || p.id), ocupada = st.aplicando === (p.clave || p.id);
    return `<article class="rp-prop" data-clave="${k}">
      <header><h3>${esc(p.titulo)}</h3><span class="rp-gana">${esc(p.resumen)}</span></header>
      <ul class="rp-cambios">${p.cambios.map(cambioHTML).join('')}</ul>
      <footer>
        <button type="button" class="rp-btn rp-btn--cta" data-rp="aplicar" data-clave="${k}" ${st.aplicando ? 'disabled' : ''}>${ocupada ? 'Aplicando…' : (p.cambios.length === 1 ? 'Aplicar' : `Aplicar los ${p.cambios.length} cambios`)}</button>
        <button type="button" class="rp-btn" data-rp="nomas" data-clave="${k}" ${st.aplicando ? 'disabled' : ''}>Ahora no</button>
        <span class="rp-nota">Avisa a los conductores y a los tripulantes.</span>
      </footer>
    </article>`;
  }
  // Lo que queda mal aun con el mejor reparto: se dice cómo quedaría y las otras
  // opciones con lo que le cuestan al resto. El sistema no escoge: escoge el jefe.
  function apuroHTML(a) {
    const ocupada = (k) => st.aplicando === k;
    const yaLaTiene = a.actual && a.actual === a.dp;
    const base = a.dp && !yaLaTiene
      ? `<button type="button" class="rp-btn" data-rp="apuro" data-ra="${esc(a.ra)}" data-i="-1" ${st.aplicando ? 'disabled' : ''}>${ocupada(a.ra + ':-1') ? 'Asignando…' : 'Dejarla con ' + esc(a.nombre)}</button>` : '';
    const ops = (a.opciones || []).map((o, i) => `<li class="rp-op${o.danina ? ' is-cuesta' : ''}">
        <span>${esc(o.texto)}</span>
        <button type="button" class="rp-btn${o.danina ? '' : ' rp-btn--cta'}" data-rp="apuro" data-ra="${esc(a.ra)}" data-i="${i}" ${st.aplicando ? 'disabled' : ''}>${ocupada(a.ra + ':' + i) ? 'Aplicando…' : 'Dársela a ' + esc(o.nombre)}</button>
      </li>`).join('');
    return `<li class="rp-apuro" data-ra="${esc(a.ra)}">
      <div class="rp-apuro-t"><span class="rp-riesgo-i">${IC.alerta}</span><b>${esc(a.texto)}.</b></div>
      ${ops ? `<ul class="rp-ops">${ops}</ul>` : `<p class="rp-nota">${a.dp ? 'Ningún otro conductor llega antes.' : 'Con los conductores de ahora no hay quién.'}</p>`}
      <div class="rp-apuro-b">${base}${yaLaTiene ? `<button type="button" class="rp-btn" data-rp="apuro-ok" data-ra="${esc(a.ra)}">Entendido, la dejo con ${esc(a.nombre)}</button>` : ''}<button type="button" class="rp-btn" data-rp="ver" data-ra="${esc(a.ra)}">Delegar o cambiar la hora</button></div>
    </li>`;
  }
  function riesgoHTML(x, sinNadie) {
    const texto = sinNadie
      ? `${x.tipo === 'lle' ? 'Llegada' : 'Salida'} de las ${x.hora}${x.quien ? ' · ' + x.quien : ''}: sin conductor y nadie alcanza`
      : x.texto;
    return `<li class="rp-riesgo"><span class="rp-riesgo-i">${IC.alerta}</span><span>${esc(texto)}</span>
      <button type="button" class="rp-btn rp-btn--min" data-rp="ver" data-ra="${esc(x.ra)}">Ver</button></li>`;
  }
  const ORIGEN = { jefe: 'un jefe', propuesta: 'propuesta aplicada', conductor: 'un conductor', reparto: 'el sistema', sistema: 'el sistema' };
  function historialHTML() {
    const h = st.hist; if (!h) return '';
    if (!h.length) return '<p class="rp-hist-vacio">Hoy nadie ha cambiado un conductor.</p>';
    const nom = (dp) => { const c = dp && st.foto && (st.foto.conductores || []).find((x) => x.dp === dp); return c ? c.corto : (dp ? 'otro conductor' : 'sin conductor'); };
    return `<ul class="rp-hist">${h.slice(0, 12).map((x) => `<li><span class="mono">${esc(horaBog(Date.parse(x.created_at)))}</span>
      <span>${x.direction === 'airport_to_home' ? 'Llegada' : 'Salida'}${x.planned_start_at ? ' de las ' + esc(window.RendioReparto.hm(Date.parse(x.planned_start_at))) : ''}: ${esc(nom(x.from_driver))} → <b>${esc(nom(x.to_driver))}</b></span>
      <small>${esc(ORIGEN[x.origen] || x.origen || '')}</small></li>`).join('')}</ul>`;
  }
  function ajustesHTML() {
    const a = st.ajustes;
    if (!a) return '<p class="rp-aj-nota">Leyendo los ajustes…</p>';
    const fila = (k, titulo, texto, apagado) => `<label class="rp-aj${apagado ? ' is-off' : ''}">
      <input type="checkbox" data-rp="ajuste" data-k="${k}" ${a[k] ? 'checked' : ''} ${apagado || st.guardando ? 'disabled' : ''}>
      <span><b>${titulo}</b><small>${texto}</small></span></label>`;
    const sinDespacho = a.despacho_activo !== true;
    const med = st.foto && st.foto.medido ? `<p class="rp-aj-nota">Los tiempos salen de ${plural(Number(st.foto.medido.viajes) || 0, 'viaje medido', 'viajes medidos')} en los últimos 60 días (${plural(Number(st.foto.medido.conjuntos) || 0, 'conjunto', 'conjuntos')}). Donde no hay medición se usa la distancia.</p>` : '';
    return `<div class="rp-ajustes">
      ${fila('reparto_vivo', 'El sistema reparte las llegadas con este reparto', 'Cuando la gente está por salir de JMC, le da la llegada al conductor que llega primero contando todo lo que cada uno tiene. Apagado: reparte como antes.', sinDespacho)}
      ${fila('reparto_auto_cambios', 'El sistema también aplica los cambios', 'Además de repartir, cambia de conductor las vueltas que haga falta y avisa a todos. Apagado: te los propone aquí y decides tú.', sinDespacho || !a.reparto_vivo)}
      ${fila('reparto_conductor_toma', 'Un conductor puede tomar la vuelta de un compañero', 'Solo si no ha arrancado y faltan 3 horas o menos. Se les avisa al compañero, a los tripulantes y a los jefes.', false)}
      ${sinDespacho ? '<p class="rp-aj-nota">El reparto automático de llegadas está apagado en Ajustes: por eso las dos primeras no se pueden encender aquí.</p>' : ''}
      ${med}
    </div>`;
  }

  function pintar() {
    const c = caja(); if (!c) return;
    if (!st.foto && !st.error) { ocultar(); return; }
    const plan = st.plan;
    const apuros = plan ? apurosVivos() : [];
    const enApuro = new Set(apuros.map((a) => a.ra));
    // Una «propuesta» que solo cubre una vuelta en apuros no es propuesta: va abajo, con sus opciones.
    const props = propuestasVivas().filter((p) => !p.cambios.some((x) => enApuro.has(x.ra)));
    const enProp = new Set(); props.forEach((p) => p.cambios.forEach((x) => enProp.add(x.ra)));
    const riesgos = plan ? plan.riesgos.filter((x) => !enProp.has(x.ra) && !enApuro.has(x.ra)) : [];
    const sin = plan ? plan.sinConductor.filter((x) => !enProp.has(x.ra) && !enApuro.has(x.ra)) : [];
    const f = st.error && !plan ? { tono: 'riesgo', html: esc(st.error) } : fraseHTML(props, riesgos, sin, apuros);
    const modo = st.foto && st.foto.modo;
    const chipModo = modo ? (modo.vivo ? (modo.auto ? 'El sistema reparte y aplica los cambios' : 'El sistema reparte las llegadas · los cambios los decides tú') : 'Solo propone: tú aplicas') : '';
    const nHist = st.hist ? st.hist.length : null;
    c.hidden = false;
    c.className = 'rp' + (st.plegado ? ' is-plegado' : '') + ' t-' + f.tono;
    c.innerHTML = `
      <header class="rp-top">
        <button type="button" class="rp-tit" data-rp="plegar" aria-expanded="${st.plegado ? 'false' : 'true'}" aria-controls="rp-cuerpo">
          <span class="rp-rayo">${IC.rayo}</span>
          <span class="rp-tit-t"><b>Reparto en vivo</b><span class="rp-frase">${f.html}</span></span>
          <span class="rp-chev">${IC.plegar}</span>
        </button>
        <div class="rp-acc">
          <span class="rp-hora mono" title="Última lectura">${st.at ? esc(horaBog(st.at)) : ''}</span>
          <button type="button" class="rp-ic${st.cargando ? ' is-gira' : ''}" data-rp="refrescar" aria-label="Actualizar el reparto" title="Actualizar">${IC.giro}</button>
          <button type="button" class="rp-ic${st.verAjustes ? ' is-on' : ''}" data-rp="ajustes" aria-label="Ajustes del reparto" aria-expanded="${st.verAjustes ? 'true' : 'false'}" title="Ajustes del reparto">${IC.ajustes}</button>
        </div>
      </header>
      <div class="rp-cuerpo" id="rp-cuerpo" ${st.plegado ? 'hidden' : ''}>
        ${st.verAjustes ? ajustesHTML() : ''}
        ${st.error && plan ? `<p class="rp-error">${esc(st.error)} Se muestra la última lectura.</p>` : ''}
        ${plan && plan.conductores.length ? `<div class="rp-bloque">
          <h3 class="rp-h">Quién llega primero a JMC</h3>
          <ol class="rp-conds">${plan.conductores.map(conductorHTML).join('')}</ol></div>`
        : (plan ? '<p class="rp-vacio">No hay conductores en turno ni con vueltas en las próximas 3 horas.</p>' : '')}
        ${apuros.length ? `<div class="rp-bloque">
          <h3 class="rp-h">Necesitan que decidas</h3>
          <ul class="rp-apuros">${apuros.map(apuroHTML).join('')}</ul></div>` : ''}
        ${props.length ? `<div class="rp-bloque">
          <h3 class="rp-h">Cambios que propone el sistema${props.length > 1 ? ` <button type="button" class="rp-btn rp-btn--min" data-rp="todas" ${st.aplicando ? 'disabled' : ''}>Aplicar todos</button>` : ''}</h3>
          ${props.map(propuestaHTML).join('')}</div>` : ''}
        ${riesgos.length || sin.length ? `<div class="rp-bloque">
          <h3 class="rp-h">Para revisar</h3>
          <ul class="rp-riesgos">${sin.map((x) => riesgoHTML(x, true)).join('')}${riesgos.map((x) => riesgoHTML(x, false)).join('')}</ul>
          <p class="rp-nota">Se puede delegar, llamar al apoyo o cambiar la hora desde la vuelta.</p></div>` : ''}
        <footer class="rp-pie">
          ${chipModo ? `<span class="rp-modo">${esc(chipModo)}</span>` : ''}
          <button type="button" class="rp-link" data-rp="historial" aria-expanded="${st.verHistorial ? 'true' : 'false'}">${nHist == null ? 'Cambios de conductor de hoy' : plural(nHist, 'cambio de conductor en 24 h', 'cambios de conductor en 24 h')}</button>
        </footer>
        ${st.verHistorial ? historialHTML() : ''}
      </div>`;
  }

  // ── Hacer ────────────────────────────────────────────────────────────────
  async function aplicar(props) {
    if (st.aplicando || !props.length) return;
    st.aplicando = props.length === 1 ? (props[0].clave || props[0].id) : '*';
    pintar();
    const cambios = []; props.forEach((p) => p.cambios.forEach((c) => cambios.push(c)));
    let r = null, fallo = null;
    try { r = await window.ApiReparto.aplicar(cambios.map((c) => ({ ra: c.ra, a: c.a }))); }
    catch (e) { fallo = e; }
    st.aplicando = null;
    if (fallo) { decir('No se aplicó: ' + ((fallo && fallo.message) || 'revisa la señal')); pintar(); return; }
    const det = (r && r.detalle) || [];
    const bien = det.filter((x) => x.ok), mal = det.filter((x) => !x.ok);
    if (bien.length) props.forEach((p) => { if (p.decidido) st.ocultas['ap:' + p.decidido] = Date.now() + SILENCIO_MS; });
    // El tablero abierto refleja el cambio, para que un «Publicar» después no se lo devuelva al de antes.
    const v2 = V2(); let sinReflejar = 0;
    bien.forEach((x) => {
      const c = cambios.find((y) => y.ra === x.ra);
      const cond = c && st.foto && (st.foto.conductores || []).find((y) => y.dp === c.a);
      let ok = false;
      try { ok = !!(v2 && typeof v2.reflejar === 'function' && cond && cond.perfil && v2.reflejar(x.ra, cond.perfil)); } catch (_) { ok = false; }
      if (!ok) sinReflejar++;
    });
    if (sinReflejar && v2 && typeof v2.recargarSiLimpio === 'function') { try { await v2.recargarSiLimpio(); } catch (_) { /* se pone al día al recargar */ } }
    if (mal.length && !bien.length) decir('No se aplicó: ' + (mal[0].error || 'la vuelta cambió'));
    else if (mal.length) decir(`${plural(bien.length, 'cambio aplicado', 'cambios aplicados')}; ${mal.length === 1 ? 'uno no se pudo' : mal.length + ' no se pudieron'}: ${mal[0].error || 'la vuelta cambió'}`);
    else decir(bien.length === 1 ? 'Listo: cambio aplicado y avisado' : `Listo: ${bien.length} cambios aplicados y avisados`);
    st.hist = st.verHistorial ? st.hist : null;
    await cargar();
    if (st.verHistorial) cargarHistorial();
  }
  async function guardarAjuste(k, on) {
    if (st.guardando) return;
    st.guardando = k; pintar();
    try {
      const cambios = { [k]: on };
      if (k === 'reparto_vivo' && !on) cambios.reparto_auto_cambios = false;   // sin reparto no hay cambios automáticos
      st.ajustes = await window.ApiReparto.guardarAjustes(cambios) || st.ajustes;
      decir('Ajuste guardado');
    } catch (e) { decir('No se guardó: ' + ((e && e.message) || 'revisa la señal')); }
    st.guardando = null;
    await cargar();
  }
  function alTocar(ev) {
    const b = ev.target && ev.target.closest ? ev.target.closest('[data-rp]') : null;
    if (!b || !caja() || !caja().contains(b)) return;
    const que = b.dataset.rp;
    if (que === 'ajuste') return;   // lo atiende «change»
    ev.preventDefault();
    if (que === 'plegar') { st.plegado = !st.plegado; try { sessionStorage.setItem('rp-plegado', st.plegado ? '1' : '0'); } catch (_) { /* modo privado */ } pintar(); }
    else if (que === 'refrescar') cargar();
    else if (que === 'ajustes') { st.verAjustes = !st.verAjustes; if (st.plegado) st.plegado = false; pintar(); if (st.verAjustes) cargarAjustes(); }
    else if (que === 'historial') { st.verHistorial = !st.verHistorial; pintar(); if (st.verHistorial) cargarHistorial(); }
    else if (que === 'nomas') { st.ocultas[b.dataset.clave] = Date.now() + SILENCIO_MS; pintar(); }
    else if (que === 'aplicar') { const p = propuestasVivas().find((x) => (x.clave || x.id) === b.dataset.clave); if (p) aplicar([p]); }
    else if (que === 'apuro-ok') {
      const a = ((st.plan && st.plan.apuros) || []).find((x) => x.ra === b.dataset.ra); if (!a) return;
      st.ocultas['ap:' + (a.clave || a.ra)] = Date.now() + SILENCIO_MS; pintar();
    }
    else if (que === 'todas') { const enA = new Set(apurosVivos().map((a) => a.ra)); aplicar(propuestasVivas().filter((p) => !p.cambios.some((x) => enA.has(x.ra)))); }
    else if (que === 'apuro') {
      const a = ((st.plan && st.plan.apuros) || []).find((x) => x.ra === b.dataset.ra); if (!a) return;
      const i = Number(b.dataset.i);
      const cambios = i < 0 ? [{ ra: a.ra, a: a.dp }] : ((a.opciones[i] || {}).cambios || []);
      if (cambios.length) aplicar([{ clave: a.ra + ':' + i, cambios, decidido: i < 0 ? (a.clave || a.ra) : null }]);
    }
    else if (que === 'ver') {
      const v2 = V2(); let ok = false;
      try { ok = !!(v2 && typeof v2.abrirVuelta === 'function' && v2.abrirVuelta(b.dataset.ra)); } catch (_) { ok = false; }
      if (!ok) decir('Esa vuelta no está en el día que tienes abierto');
    }
  }
  function alCambiar(ev) {
    const i = ev.target;
    if (!i || !i.dataset || i.dataset.rp !== 'ajuste' || !caja() || !caja().contains(i)) return;
    guardarAjuste(i.dataset.k, !!i.checked);
  }

  // ── Cuándo ───────────────────────────────────────────────────────────────
  function tic() { if (visible() && diaEnVentana()) cargar(); else if (!visible()) { /* se queda como está: al volver se refresca */ } else ocultar(); }
  function atar() {
    if (st.atado) return; st.atado = true;
    document.addEventListener('click', alTocar);
    document.addEventListener('change', alCambiar);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) tic(); });
    window.addEventListener('hashchange', () => setTimeout(tic, 400));
    // Entrar a Asignación o cambiar de día: el tablero cambia el rótulo del día y su `hidden`.
    try {
      const mo = new MutationObserver(() => { clearTimeout(st.rebote); st.rebote = setTimeout(tic, 300); });
      const r = $('routes-v2'); if (r) mo.observe(r, { attributes: true, attributeFilter: ['hidden'] });
      const d = $('rv2-dayLabel'); if (d) mo.observe(d, { childList: true, characterData: true, subtree: true });
      const pan = r && r.closest('[data-panel]'); if (pan) mo.observe(pan, { attributes: true, attributeFilter: ['class'] });
    } catch (_) { /* sin MutationObserver: queda el reloj */ }
    st.timer = setInterval(tic, CADA_MS);
  }
  // El aviso «💡 propuesta» trae #/rutas?reparto=1 (core.js → applyDeepLink): se
  // abre Asignación con el panel desplegado y a la vista.
  async function abrir() {
    st.plegado = false;
    // Asignación tarda un momento en pintarse al entrar: se espera a que se vea.
    for (let i = 0; i < 20 && !visible(); i++) await new Promise((r) => setTimeout(r, 150));
    await cargar();
    const c = caja();
    if (c && !c.hidden && typeof c.scrollIntoView === 'function') { try { c.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (_) { /* navegador viejo */ } }
  }

  window.AdminReparto = { cargar, pintar, abrir, _estado: st, _aplicar: aplicar };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { atar(); tic(); });
  else { atar(); setTimeout(tic, 0); }
})();
