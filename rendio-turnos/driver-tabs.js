// driver-tabs.js — Inicio, Mi horario y Solicitudes del conductor con el
// sistema visual del rediseño (entrega rc-tabs.jsx, 2026-08-16).
//
// Acá vive SOLO lo que es propio de estas pestañas: el saludo y las tarjetas de
// Inicio, la cabecera de Mi horario, el filtro de Solicitudes y el tema
// claro/oscuro. Los datos los siguen trayendo las funciones de siempre
// (shift-flow.js, driver-perfil.js, driver-rutas.js): esto es revestimiento.
//
// Regla que pidió la profa: lo que la BD todavía no tiene NO se dibuja ni se
// inventa. Los huecos (hora de la jornada, placa del horario publicado) quedan
// como ranuras vacías y aparecen solos el día que el dato exista.
//
// Comparte scope global con los demás módulos; el orden de carga está en index.html.

  // ====================================================================
  // Tema claro / oscuro — solo las pestañas del conductor
  // ====================================================================
  // Se aplica en #driver-tabs-root, no en <html>: el wizard de inicio de turno y
  // toda la vista admin siguen en claro, y no queremos una app a medio pintar.
  const RC_THEME_KEY = 'rendio.driver.theme';

  function rcTheme() {
    try { return localStorage.getItem(RC_THEME_KEY) === 'dark' ? 'dark' : 'light'; }
    catch (e) { return 'light'; }
  }
  function rcSetTheme(v) {
    try { localStorage.setItem(RC_THEME_KEY, v); } catch (e) { /* modo privado */ }
    rcApplyTheme();
  }
  function rcApplyTheme() {
    document.getElementById('driver-tabs-root')?.setAttribute('data-theme', rcTheme());
  }

  // ====================================================================
  // Inicio
  // ====================================================================

  async function renderDriverInicio() {
    rcApplyTheme();
    const greet = $('#driver-home-greet');
    const sub = $('#driver-home-sub');
    if (greet) greet.textContent = `${getGreetingPrefix()}, ${firstNameOf(state.profile)}`;
    if (sub) {
      const hoy = new Date().toLocaleDateString('es-CO',
        { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Bogota' });
      // La placa solo si hay turno abierto con vehículo: si no, no se inventa.
      const v = (typeof sf !== 'undefined' && sf.activeShift && sf.activeShift.vehicles) || null;
      const placa = v ? (v.internal_code || v.license_plate || '') : '';
      sub.textContent = hoy.charAt(0).toUpperCase() + hoy.slice(1) + (placa ? ` · ${placa}` : '');
    }
    renderDriverHomeNudge();
    // 0140: la entrega de turno va arriba de «Tu día» (no frena lo demás si falla).
    if (window.DriverEntrega) window.DriverEntrega.render().catch(() => {});
    // 0163: si tiene el carro de apoyo, se lo dice (y arranca su ubicación).
    if (window.RendioApoyo) window.RendioApoyo.render().catch(() => {});
    // 0173: «Chat del turno» (solo si está en turno): el último mensaje y los sin leer.
    if (window.ChatTurno && ChatTurno.filaInicio) {
      ChatTurno.filaInicio(document.getElementById('driver-home-chat'), () => { if (window.DriverRutas) DriverRutas.open(state.profile, { vista: 'chat' }); });
    }
    // 0201: «Para tomar · N» (solo con el reparto en vivo y si hay algo que tomar).
    driverHomeParaTomar();
    // El aviso del chat (#/chat-turno) abre Mi día en el chat, tenga o no vueltas hoy.
    // 22-dic-2026: lo mismo los avisos que traen #/ruta a secas («hay una vuelta libre»,
    // «X ofrece una vuelta»…): antes, sin vueltas hoy, ese enlace no abría nada.
    const hsh = String(location.hash || '');
    const rutaSola = /^#\/ruta(?:\?|$)/i.test(hsh) && !/[?&](?:r|chat)=/i.test(hsh);
    if ((/^#\/chat-turno/i.test(hsh) || rutaSola) && window.DriverRutas && DriverRutas.deepLink) DriverRutas.deepLink(state.profile);
    await renderDriverHomeRuta();
  }

  // 0201 · «Para tomar · N» en Inicio: cuántas vueltas hay para tomar (las mismas de
  // «Mi día»). La pinta driver-reparto.js y solo con la foto del reparto: sin ella, o
  // con 0, no sale nada. Un toque abre «Mi día» en esa sección. La caja se crea aquí
  // (antes de «Tu día») para no tocar index.html.
  function driverHomeParaTomar() {
    if (!(window.DriverReparto && DriverReparto.filaInicio)) return;
    const ruta = document.getElementById('driver-home-ruta');
    if (!ruta || !ruta.parentNode) return;
    let box = document.getElementById('driver-home-ptomar');
    if (!box) {
      box = document.createElement('div');
      box.id = 'driver-home-ptomar';
      ruta.parentNode.insertBefore(box, ruta);
    }
    Promise.resolve(DriverReparto.filaInicio(box, () => { if (window.DriverRutas) DriverRutas.open(state.profile, { paraTomar: true }); })).catch(() => {});
  }

  // "Próxima semana": solo aparece si de verdad quedan jornadas sin marcar.
  function renderDriverHomeNudge() {
    const box = $('#driver-home-nudge');
    if (!box) return;
    const { faltan } = avCounts();
    // En semana cerrada (o cuenta suspendida) ya no hay nada que confirmar:
    // el empujón diría «Cierra el sábado…» sobre un corte que ya pasó.
    if (!faltan || !avEditable()) { box.innerHTML = ''; return; }
    const cut = avDeadline();
    // Desde el 2026-09-15 la semana nace propuesta en "Puedo": lo que falta ya no es
    // marcarla jornada por jornada, es confirmarla.
    box.innerHTML = `
      <div class="rc-sechd">Próxima semana</div>
      <button class="rc-card rc-nudge rc-in d3" id="dh-nudge-btn" type="button">
        <span style="display:flex;align-items:center;gap:12px">
          <span class="rc-nudge-ic">${avIcon('calendar', 18, 1.6)}</span>
          <span style="flex:1;min-width:0">
            <span style="display:block;font-size:14.5px;font-weight:650;color:var(--r-warn)">Tu semana todavía no está confirmada</span>
            <span style="display:block;font-size:12.5px;color:var(--r-warn);opacity:.82;margin-top:2px">Cierra ${cut.when} a las ${cut.time}</span>
          </span>
          <span style="color:var(--r-warn);display:flex">${avIcon('chevronRight', 17)}</span>
        </span>
      </button>`;
    $('#dh-nudge-btn')?.addEventListener('click', () => setDriverTab('avail'));
  }

  // «Tu día» SE REFRESCA SOLO (11-nov-2026). El despacho le asigna una llegada al
  // conductor que está en JMC y la pantalla seguía en blanco hasta que recargara:
  // el aviso llegaba, la vuelta no. Cada minuto con la app a la vista y al volver a
  // ella, si está en Inicio y no tiene la ruta abierta.
  function driverHomeRutaALaVista() {
    const box = document.getElementById('driver-home-ruta');
    if (!box || box.offsetParent === null) return false;
    if (document.visibilityState !== 'visible' || !state.profile || state.profile.role !== 'driver') return false;
    const ruta = document.getElementById('driver-ruta-root');
    return !(ruta && !ruta.classList.contains('hidden') && ruta.childElementCount);
  }
  if (typeof window !== 'undefined' && !window.__rcHomeRutaTimer) {
    window.__rcHomeRutaTimer = setInterval(() => { if (driverHomeRutaALaVista()) renderDriverHomeRuta(true).catch(() => {}); }, 60000);
    document.addEventListener('visibilitychange', () => { if (driverHomeRutaALaVista()) renderDriverHomeRuta(true).catch(() => {}); });
  }

  // "Tu día": la vuelta asignada de hoy. Sin vuelta, la sección no existe.
  // `callado`: refresco de fondo (cada minuto y al volver a la app). No vacía la
  // sección mientras consulta, para que no parpadee; solo repinta con lo nuevo.
  async function renderDriverHomeRuta(callado) {
    const box = $('#driver-home-ruta');
    if (!box) return;
    if (!callado) box.innerHTML = '';
    if (callado) driverHomeParaTomar();   // el refresco de cada minuto también trae «Para tomar»
    let vueltas = null;
    try {
      if (window.Api && Api.listMyVueltasForDriver) vueltas = await Api.listMyVueltasForDriver(state.profile.id);
    } catch (e) { if (callado) return; /* sin ruta: la sección simplemente no aparece */ }
    if (!vueltas || !vueltas.length) { if (callado) box.innerHTML = ''; return; }
    // Si quedó una vuelta en curso (la app se cerró o se recargó), la ubicación vuelve
    // a compartirse sin tener que entrar a la ruta (ruta v2, cambio 1 de la entrega).
    if (window.DriverRutas && DriverRutas.background) DriverRutas.background(state.profile, vueltas);
    // Llegó desde el aviso de un mensaje (#/viaje?r=…): abre ese chat en la ruta.
    if (window.DriverRutas && DriverRutas.deepLink) DriverRutas.deepLink(state.profile);
    // Los vuelos de las llegadas de hoy (17-nov: la tarjeta dice a qué hora aterriza
    // de verdad). Va con caché de 2 min y nunca falla: sin dato, la hora pedida.
    try {
      const dias = [...new Set(vueltas.filter(v => v.type === 'lle' && !v.done).flatMap(v => (v.legs || []).map(l => l.reqDay).filter(Boolean)))];
      if (dias.length && window.RendioVuelos && RendioVuelos.cargar) await RendioVuelos.cargar(dias);
    } catch (_) { /* sin vuelos: queda la hora pedida */ }

    // La primera vuelta sin terminar lleva su «Iniciar ruta» aquí mismo: un toque
    // abre la ruta en ejecución y la base le avisa al primer tripulante (0097).
    // Antes eran 3–4 toques (Ruta → la vuelta → Iniciar ruta).
    // 0137: la que pasó su hora sin que nadie la iniciara no se queda de primera.
    const primera = vueltas.find(v => !v.done && !v.vencida);
    // 17-nov-2026 (Julián: «solamente la hora en la que aterriza el vuelo»): una
    // llegada se lee por la hora de su vuelo, no por la de salir de JMC (v.start),
    // que es un cálculo del sistema. La real de Flightradar24 si se sabe; si no, la
    // que pidió el tripulante. Quien no tiene vuelo muestra la hora que dio.
    const hmBog = (ms) => new Date(ms).toLocaleTimeString('en-GB', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false });
    const cuando = (v) => {
      const gente = (v.legs || []).filter(l => l.kind !== 'airport');
      // 9-dic-2026 (Harold: «las salidas no nos aparecen a qué horas tiene presentación
      // cada uno»): la salida dice además la presentación; si no es la misma para
      // todos, cada hora con su gente («presentación 07:30 Laura · 07:45 Dayana»).
      if (v.type !== 'lle') {
        const pp = new Map();
        gente.forEach(l => {
          if (!l.dl) return;
          const ms = l.reqAt ? Date.parse(l.reqAt) : NaN;
          const g = pp.get(l.dl) || { hm: l.dl, ms: isFinite(ms) ? ms : null, n: [] };
          g.n.push(String(l.name || '').trim().split(/\s+/)[0] || 'Tripulante');
          pp.set(l.dl, g);
        });
        const pres = [...pp.values()].sort((a, b) => (a.ms != null && b.ms != null ? a.ms - b.ms : a.hm < b.hm ? -1 : a.hm > b.hm ? 1 : 0));
        return (v.start ? ` · sale ${escapeHtml(v.start)}` : '')
          + (!pres.length ? '' : ' · presentación ' + escapeHtml(pres.length > 1 ? pres.map(g => `${g.hm} ${g.n.join(', ')}`).join(' · ') : pres[0].hm));
      }
      // 17-nov-2026 (Harold): con gente de horas distintas, cada hora con su persona
      // («aterrizan 23:30 Laura · 23:40 Lady · 23:55 Dayana (hotel)»). Con una sola, como antes.
      const por = new Map();
      gente.forEach(l => {
        const code = String(l.flight || '').replace(/[\s-]/g, '').toUpperCase();
        let e = null;
        if (code) { try { e = window.RendioVuelos ? RendioVuelos.para(code, l.reqDay || v.day, 'lle') : null; } catch (_) { e = null; } if (e && e.status === 'unknown') e = null; }
        const pedida = l.reqAt ? Date.parse(l.reqAt) : NaN;
        let ms = Date.parse((e && (e.actualAt || e.estimatedAt || e.schedAt)) || '');
        if (!isFinite(ms) || (isFinite(pedida) && Math.abs(ms - pedida) > 6 * 3600000)) { ms = pedida; e = null; }
        if (!isFinite(ms)) return;
        const hm = hmBog(ms), g = por.get(hm) || { hm, ms, n: [], marca: '' };
        g.n.push(String(l.name || '').trim().split(/\s+/)[0] || 'Tripulante');
        const m = l.reserva ? 'hotel' : !code ? 'terminal' : (e && e.status === 'landed' ? 'aterrizó' : '');
        if (m && !g.marca) g.marca = m;
        por.set(hm, g);
      });
      const horas = [...por.values()].sort((a, b) => a.ms - b.ms);
      if (horas.length > 1) return ' · aterrizan ' + escapeHtml(horas.map(g => `${g.hm} ${g.n.join(', ')}${g.marca ? ` (${g.marca})` : ''}`).join(' · '));
      let top = null, landed = false;
      gente.forEach(l => {
        const code = String(l.flight || '').replace(/[\s-]/g, '').toUpperCase();
        if (!code) return;
        let e = null;
        try { e = window.RendioVuelos ? RendioVuelos.para(code, l.reqDay || v.day, 'lle') : null; } catch (_) { e = null; }
        if (e && e.status === 'unknown') e = null;
        const iso = (e && (e.actualAt || e.estimatedAt || e.schedAt)) || l.reqAt;
        const ms = iso ? Date.parse(iso) : NaN;
        if (isFinite(ms) && (top == null || ms > top)) { top = ms; landed = !!e && e.status === 'landed'; }
      });
      if (top != null) return ` · ${landed ? 'aterrizó' : 'aterriza'} ${hmBog(top)}`;
      const dl = gente.filter(l => l.dl).map(l => l.dl).sort().pop();
      return dl ? ` · sale del terminal ${escapeHtml(dl)}` : '';
    };
    const tarjeta = (v) => {
      const salida = v.type !== 'lle';
      const tono = salida ? 'var(--r-h2a)' : 'var(--r-a2h)';
      const fondo = salida ? 'var(--r-h2a-soft)' : 'var(--r-a2h-soft)';
      // Las paradas de auxiliares son las legs que no son el aeropuerto.
      const n = (v.legs || []).filter(l => l.kind !== 'airport').length;
      return `
        <button class="rc-card rc-in d2" data-vuelta="${escapeHtml(v.id)}" data-ra="${escapeHtml(v.assignmentId || '')}" type="button"
                style="border-left:4px solid ${tono};margin-bottom:8px">
          <span style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
            <span style="font-size:11.5px;font-weight:700;color:${tono};letter-spacing:.5px;text-transform:uppercase">${salida ? 'Salida' : 'Llegada'}</span>
            <span style="margin-left:auto;font-size:11px;font-weight:600;padding:3px 9px;border-radius:100px;background:${v.vencida && !v.done ? 'var(--r-surface-2, #f1f1f1)' : fondo};color:${v.vencida && !v.done ? 'var(--r-text-2)' : tono}">${v.done ? 'Terminada' : v.vencida ? 'Sin marcar' : 'Asignada'}</span>
          </span>
          <span style="display:block;font-size:16px;font-weight:650;letter-spacing:-.3px">${salida ? 'Casas → Aeropuerto JMC' : 'Aeropuerto JMC → Casas'}</span>
          <span style="display:block;font-size:13px;color:var(--r-text-2);margin-top:3px">
            ${n} auxiliar${n === 1 ? '' : 'es'}${cuando(v)}${v.opDay && v.day && v.day !== v.opDay ? ' · madrugada del día siguiente' : ''}
          </span>
          <span style="display:flex;align-items:center;gap:6px;margin-top:11px;font-size:13px;font-weight:600;color:var(--r-accent)">
            Ver la vuelta ${avIcon('chevronRight', 15)}
          </span>
        </button>${v === primera && v.assignmentId ? `
        <button class="rc-btn-primary rc-in d2" data-vuelta-start="${escapeHtml(v.assignmentId)}" type="button"
                style="width:100%;height:52px;border:none;border-radius:14px;background:var(--r-accent);color:#fff;font:inherit;font-size:16px;font-weight:650;display:flex;align-items:center;justify-content:center;gap:8px;margin:-2px 0 14px;cursor:pointer">
          ${avIcon('car', 18, 1.8)}${(v.legs || []).some(l => l.stopStatus && l.stopStatus !== 'pending') ? 'Seguir ruta' : 'Iniciar ruta'}${v.type !== 'lle' && v.start ? ` · ${escapeHtml(v.start)}` : ''}
        </button>` : ''}`;
    };
    // Las que ya hizo se guardan (26-oct-2026, pedido de la profa): arriba queda lo
    // que falta, y las hechas aparecen con un toque. Cada vez que se entra a Inicio
    // vuelven a estar guardadas.
    // 0137: las que pasaron sin marcar bajan con las hechas (se pueden abrir y marcar).
    const pendientes = vueltas.filter(v => !v.done && !v.vencida), hechas = vueltas.filter(v => v.done || v.vencida);
    const sinMarcar = hechas.filter(v => !v.done).length, hechasOk = hechas.length - sinMarcar;
    const pintar = (verHechas) => {
      box.innerHTML = `<div class="rc-sechd">Tu día</div>`
        + (pendientes.length ? pendientes.map(tarjeta).join('')
          : `<div class="rc-empty rc-in d2" style="margin-bottom:8px"><span class="rc-empty-ic">${avIcon('check', 20, 1.8)}</span><b>${sinMarcar ? 'No te quedan vueltas por delante' : 'Terminaste tus vueltas de hoy'}</b></div>`)
        + (hechas.length ? `
        <button type="button" class="rc-link-row rc-in d2" data-vuelta-hechas aria-expanded="${verHechas}" style="margin:2px 0 ${verHechas ? '10px' : '0'}">
          <span class="rc-link-ic" style="background:var(--r-a2h-soft);color:var(--r-a2h)">${avIcon('check', 15, 1.8)}</span>
          <span class="t"><b>${[hechasOk ? `${hechasOk} ${hechasOk === 1 ? 'vuelta hecha' : 'vueltas hechas'}` : '', sinMarcar ? `${sinMarcar} sin marcar` : ''].filter(Boolean).join(' · ')}</b><span>${verHechas ? 'Toca para ocultarlas' : (sinMarcar ? 'Toca para verlas y marcar las que faltan' : 'Toca para verlas')}</span></span>
          <span class="rc-link-chev" style="transform:rotate(${verHechas ? -90 : 90}deg)">${avIcon('chevronRight', 16)}</span>
        </button>${verHechas ? hechas.map(tarjeta).join('') : ''}` : '');
      box.querySelector('[data-vuelta-hechas]')?.addEventListener('click', () => pintar(!verHechas));
      box.querySelectorAll('[data-vuelta]').forEach(b => {
        // 22-dic-2026: «Ver la vuelta» abre ESA vuelta (antes dejaba en «Mi día» y
        // había que buscarla y tocarla otra vez).
        b.addEventListener('click', () => { if (window.DriverRutas) DriverRutas.open(state.profile, b.dataset.ra ? { verAssignment: b.dataset.ra } : undefined); });
      });
      box.querySelectorAll('[data-vuelta-start]').forEach(b => {
        b.addEventListener('click', () => { if (window.DriverRutas) DriverRutas.open(state.profile, { startAssignment: b.dataset.vueltaStart }); });
      });
    };
    pintar(false);
  }

  // ====================================================================
  // Mi horario — cabecera (la lista la pinta renderDriverPublishedSchedule)
  // ====================================================================

  function renderDriverHorarioHead(nTurnos) {
    const box = $('#driver-horario-head');
    if (!box) return;
    const m = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
    const a = new Date(state.currentWeek + 'T00:00:00');
    const b = new Date(state.currentWeek + 'T00:00:00'); b.setDate(b.getDate() + 6);
    const rango = a.getMonth() === b.getMonth()
      ? `${a.getDate()} — ${b.getDate()} de ${m[b.getMonth()]}`
      : `${a.getDate()} de ${m[a.getMonth()]} — ${b.getDate()} de ${m[b.getMonth()]}`;
    const sub = nTurnos == null
      ? 'Tu semana, cuando tu jefe la publique.'
      : (nTurnos === 0
        ? 'No tienes turnos asignados esta semana.'
        : `${nTurnos} turno${nTurnos === 1 ? '' : 's'} asignado${nTurnos === 1 ? '' : 's'} esta semana. Lo publicó tu jefe.`);
    box.innerHTML = `
      <div class="rc-sticky">
        <div class="rc-weeknav">
          <button class="r-icon-btn" id="dh-prev" type="button" aria-label="Semana anterior">${avIcon('chevronLeft', 19)}</button>
          <div class="rc-weeknav-mid">
            <div class="rc-eyebrow" style="font-size:10px">Ya programada</div>
            <div class="rc-weeknav-label">${rango}</div>
          </div>
          <button class="r-icon-btn" id="dh-next" type="button" aria-label="Semana siguiente">${avIcon('chevronRight', 19)}</button>
        </div>
      </div>
      <div style="margin-top:12px" class="rc-in">
        <h1 class="rc-h">Mi horario</h1>
        <p class="rc-sub" style="margin-left:0;max-width:none">${sub}</p>
      </div>`;
    $('#dh-prev')?.addEventListener('click', () => navigateDriverWeek(-7));
    $('#dh-next')?.addEventListener('click', () => navigateDriverWeek(7));
  }

  // ====================================================================
  // Solicitudes — filtro Todas / Permisos / Cambios
  // ====================================================================

  function bindDriverSolicFilter() {
    const bar = $('#driver-solic-filter');
    if (!bar || bar.dataset.bound) return;
    bar.dataset.bound = '1';
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-f]');
      if (!b) return;
      state.driverSolicFilter = b.dataset.f;
      bar.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      applyDriverSolicFilter();
    });
  }

  // Los dos contenedores ya están pintados; el filtro solo los muestra u oculta.
  function applyDriverSolicFilter() {
    const f = state.driverSolicFilter || 'todas';
    const reqs = $('#driver-requests-container');
    const swaps = $('#driver-swaps-container');
    if (reqs) reqs.style.display = (f === 'cambios') ? 'none' : '';
    if (swaps) swaps.style.display = (f === 'permisos') ? 'none' : '';
  }
