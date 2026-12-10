// admin-consola.js — Admin: Consola (hub por capas) + sidebar de navegación del admin.
// Porteado de feat/rutas-consola (2026-07-10) a la estructura modular; lógica intacta.
// Comparte scope global; el orden de carga está en index.html.
  // ════════════════════════════════════════════════════════════════════
  // RUTAS DE AUXILIARES — Consola (hub por capas) + Asignación (planeación)
  // Visual portada de los previews del UX. Datos: solo reales (sin fallback demo).
  // ════════════════════════════════════════════════════════════════════

  const rtIni = (n) => { const p = (n || '').trim().split(/\s+/); return ((p[0] || '')[0] + ((p[1] || p[0] || '')[0] || '')).toUpperCase(); };
  const rtToMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const rtToHM = (m) => { m = Math.round(m); const h = Math.floor(m / 60) % 24; const mm = ((m % 60) + 60) % 60; return String(h).padStart(2, '0') + ':' + String(mm).padStart(2, '0'); };
  // Los datos del tablero de rutas ya son reales (nombres, direcciones, notas que
  // escribe el auxiliar): se escapan antes de entrar al HTML, y sirve igual dentro
  // de un atributo title="…".
  const rtEsc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // ---------------- CONSOLA (hub por capas) ----------------
  const CN_DATA = {
    turnos: {
      label: 'Turnos', tag: 'turnos',
      sub: 'Gestión de jornadas de los conductores: planear la semana, atender solicitudes y revisar el equipo.',
      groups: [
        { id: 'plan', name: 'Planeación', icon: 'g-plan', desc: 'Armar la semana', items: [
          { id: 'horario', name: 'Horario', icon: 'm-horario', desc: 'Tablero de turnos: arma la semana arrastrando conductores a las franjas.', tab: 'schedule' },
          { id: 'disp', name: 'Disponibilidad', icon: 'm-disp', desc: 'Grilla AM/PM: quién puede trabajar y quién pidió descanso.', tab: 'availability' },
        ] },
        { id: 'review', name: 'Revisión', icon: 'g-review', desc: 'Bandejas que piden tu acción', items: [
          { id: 'solic', name: 'Solicitudes', icon: 'm-solic', desc: 'Aprobar o rechazar descansos pedidos, por franja.', tab: 'approvals' },
          { id: 'insp', name: 'Inspecciones', icon: 'm-insp', desc: 'Revisar inspecciones de inicio de turno con novedad.', tab: 'inspections' },
          { id: 'shifts', name: 'Turnos activos', icon: 'm-insp', desc: 'Turnos en curso; forzar cierre si quedó colgado.', tab: 'shifts' },
          { id: 'parts', name: 'Repuestos', icon: 'm-insp', desc: 'Mantenimiento preventivo por kilometraje: qué pieza le toca a cada carro.', star: true, tab: 'parts' },
          // La flota estaba enterrada al final de Ajustes, debajo de 39 parámetros que nadie
          // toca en el día a día. Registrar un carro o marcarle el cambio de aceite es
          // revisión, igual que Repuestos, y por eso vive acá desde el 2026-09-11.
          { id: 'flota', name: 'Flota', icon: 'm-flota', desc: 'Los carros: alta, baja, kilometraje y cambio de aceite. De acá eligen los conductores al iniciar turno.', tab: 'flota' },
        ] },
        { id: 'team', name: 'Equipo', icon: 'g-team', desc: 'Personas y motivación', items: [
          { id: 'personal', name: 'Personal', icon: 'm-personal', desc: 'Conductores y admins: contraseñas, datos, estado, strikes y coordinación.', tab: 'workers' },
          // Acá estuvo «Usuarios» (11-oct-2026): todas las cuentas de los tres roles
          // en una lista, en los dos espacios. Se quitó el 13-oct porque revolvía a
          // 10 conductores con 200 tripulantes: las cuentas de conductores y jefes se
          // gestionan en Personal, y las de los tripulantes en Rutas › Tripulantes.
          { id: 'recomp', name: 'Recompensas', icon: 'm-recomp', desc: 'Premios por kilometraje y solicitudes de redención.', tab: 'rewards' },
        ] },
        { id: 'data', name: 'Análisis', icon: 'g-data', desc: 'Reportes', items: [
          { id: 'balance', name: 'Balance', icon: 'm-balance', desc: 'Horas reales por persona y descarga en Excel.', tab: 'balance' },
          { id: 'revision', name: 'Revisión del corte', icon: 'm-balance', desc: 'Lo que hay que decidir antes de que la quincena se pague: un hecho y una pregunta por punto.', tab: 'revision' },
        ] },
        { id: 'cfg', name: 'Configuración', icon: 'g-cfg', desc: 'Parámetros', items: [
          { id: 'ajustes', name: 'Ajustes', icon: 'm-ajustes', desc: 'Jornadas, cupos, strikes, inicio rápido, antigüedad y descansos fijos.', tab: 'settings' },
        ] },
      ]
    },
    rutas: {
      label: 'Rutas', tag: 'rutas',
      sub: 'Transporte de auxiliares entre casa y el aeropuerto JMC: planear rutas óptimas y monitorear que nunca lleguen tarde.',
      groups: [
        { id: 'plan', name: 'Planeación', icon: 'g-plan', desc: 'Armar las rutas del día', items: [
          { id: 'asign', name: 'Asignación', icon: 'm-asign', desc: 'Optimizar reservas en rutas para 2–3 carros, con semáforo de holgura vs. deadline.', star: true, tab: 'routes' },
          { id: 'reservas', name: 'Reservas', icon: 'm-reservas', desc: 'Tabla de traslados: detalle, pernocta, lo que cambiaron los tripulantes y cancelar si se cae un vuelo.', tab: 'reservas' },
          { id: 'privados', name: 'Privados', icon: 'm-reservas', desc: 'Solicitudes de la camioneta: aprobar o negar. Hay una sola, así que aprobar aparta la franja.', tab: 'privados' },
          { id: 'vuelos', name: 'Vuelos', icon: 'm-vuelos', desc: 'Las llegadas del día con Flightradar24: dónde viene cada avión, quiénes vienen y si llega tarde. Aquí se pega la ruta del WhatsApp.', tab: 'vuelos', need: 'renderVuelos' },
        ] },
        { id: 'ops', name: 'Operación', icon: 'g-ops', desc: 'Monitoreo en vivo', items: [
          { id: 'oper', name: 'Operación', icon: 'm-oper', desc: 'Carros en el mapa en tiempo real y alerta de atraso antes de que ocurra.', star: true, tab: 'oper' },
          // Acá estuvo «Eventualidades» (bandeja de incidentes). Se quitó el 17-nov-2026
          // (Harold: «están sobrando, solo estorban»): el 97 % lo escribía y cerraba el
          // sistema solo. La tabla `incidents` sigue: la usa el servidor de rastro.
          // Rediseño del auxiliar (27-sep-2026). `need`: la entrada solo se ve
          // cuando el módulo que la pinta ya existe (hoy es stub → no aparece).
          { id: 'coord', name: 'Coordinación', icon: 'i-chat', desc: 'Lo que los tripulantes les escriben a los jefes: un hilo por persona, con el traslado como contexto.', tab: 'coordinacion', need: 'renderCoordinacion' },
          // Acá había una tarjeta "Flota · Pronto". Se quitó el 2026-09-11 porque la flota
          // dejó de estar por construir: existe, salió de Ajustes y vive en Turnos ›
          // Revisión. Dejar el "Pronto" al lado de la de verdad era prometer dos veces lo
          // mismo y mandar al jefe a la pantalla equivocada.
        ] },
        { id: 'team', name: 'Equipo', icon: 'g-team', desc: 'Personas', items: [
          { id: 'personas', name: 'Tripulantes', icon: 'm-personas', desc: 'Los TCP que se registraron solos: aerolínea, punto de recogida, sus dos unidades, la antigüedad con Rendio y su cuenta (contraseña, suspender o restaurar).', tab: 'tripulantes' },
          { id: 'cobro', name: 'Cuentas de cobro', icon: 'i-doc', desc: 'La mensualidad de cada tripulante: estado, comprobantes por revisar, marcar pagado y los datos de pago de la organización.', tab: 'cobro', need: 'renderCobro' },
          { id: 'puntos', name: 'Rendio Points', icon: 'i-gift', desc: 'Encender el programa, los valores de cada acción y los canjes por cumplir.', tab: 'puntos', need: 'renderPuntos' },
          // 1-dic-2026 (0190): referidos; desde el 9-dic con tres premios (con 1, 3 o 5: 10 · 50 · 100 % de la mensualidad).
          { id: 'referidos', name: 'Referidos', icon: 'i-users', desc: 'Quién invitó a quién y en qué va cada referido, registrar a mano al que llegó por WhatsApp, y encender el programa con su escalera de descuentos.', tab: 'referidos', need: 'renderReferidos' },
          // 27-nov-2026 (0181): los pines que los tripulantes reservan desde su app.
          { id: 'pines', name: 'Pines', icon: 'm-pines', desc: 'Las reservas de pines de los tripulantes para entregar, el inventario de cada pin y los ajustes de la tienda (precio, promo, encenderla).', tab: 'pines', need: 'renderPines' },
        ] },
        { id: 'data', name: 'Análisis', icon: 'g-data', desc: 'Reportes', items: [
          // 28-oct-2026 (Camilo): «lo de calificadas ponlo en otro lado, de servicio al
          // cliente o métricas». Era un filtro de Reservas.
          { id: 'calif', name: 'Calificaciones', icon: 'i-medal', desc: 'Servicio al cliente: las estrellas que dejan los tripulantes, las bajas para revisar y cómo le va a cada conductor.', tab: 'calificaciones', need: 'renderCalificaciones' },
          // 28-nov-2026 (0183): la encuesta de opinión que responden los tripulantes.
          { id: 'encuesta', name: 'Encuesta de opinión', icon: 'i-chat', desc: 'Lo que respondieron los tripulantes: cómo les ha parecido el servicio, qué problemas han tenido y qué les gustaría que implementáramos. Desde aquí se enciende y se apaga.', tab: 'encuesta', need: 'renderEncuesta' },
          { id: 'metricas', name: 'Métricas', icon: 'm-metricas', desc: 'Rutas a tiempo, km y ocupación de carros.', soon: 'build' },
        ] },
        // Rutas no tenía Configuración y sí tenía 26 parámetros propios — estaban de
        // prestado en Ajustes de Turnos, que es otro espacio de trabajo. Acá quedan al
        // lado de las pantallas que calibran (2026-09-11).
        { id: 'cfg', name: 'Configuración', icon: 'g-cfg', desc: 'Parámetros', items: [
          { id: 'calib', name: 'Calibración', icon: 'i-sliders', desc: 'Tráfico, esperas, desembarque por aerolínea, la tabla de tiempos y la zona de cada conjunto.', tab: 'calibracion' },
          { id: 'conjuntos', name: 'Conjuntos', icon: 'i-pin', desc: 'Los puntos de recogida del catálogo: agregar con pin en el mapa, renombrar, mover el pin de la portería y desactivar.', tab: 'conjuntos' },
        ] },
      ]
    },
    // Caja (0188, 29-nov-2026). El espacio solo se ve con el interruptor CAJA
    // encendido: su botón nace oculto en index.html y lo muestra admin-caja.js.
    caja: {
      label: 'Caja', tag: 'caja',
      sub: 'Los pagos de la empresa en un solo lugar: se piden aquí, finanzas los paga y deja el comprobante. Nada se pide por el grupo.',
      groups: [
        { id: 'pagos', name: 'Pagos', icon: 'g-review', desc: 'Pedir y hacer seguimiento', items: [
          { id: 'porpagar', name: 'Por pagar', icon: 'i-doc', desc: 'Lo pendiente, lo pagado con su comprobante, lo anulado y el control de las delegadas sin valor.', star: true, tab: 'caja', need: 'renderCaja' },
          { id: 'pedir', name: 'Pedir pago', icon: 'm-solic', desc: 'Un arreglo, un repuesto, un adelanto u otro pago: a quién, cuánto y a qué cuenta. Le llega a finanzas.', tab: 'caja-pedir', need: 'renderCaja' },
        ] },
        { id: 'data', name: 'Análisis', icon: 'g-data', desc: 'Reportes', items: [
          { id: 'tablero', name: 'Tablero', icon: 'm-metricas', desc: 'Cuánto entró, cuánto salió y en qué se fue, mes a mes y por carro. Sale de lo que ya quedó registrado.', tab: 'caja-tablero', need: 'renderCajaTablero' },
          { id: 'libro', name: 'Libro del mes', icon: 'm-balance', desc: 'Todos los movimientos del mes con su soporte, para descargar en Excel.', soon: 'build', need: 'renderCaja' },
          { id: 'banco', name: 'Banco', icon: 'i-shield', desc: 'Cruce del extracto del banco contra lo registrado.', soon: 'build', need: 'renderCaja' },
        ] },
      ]
    }
  };
  let cnWs = 'turnos';
  let cnBound = false;
  let sideBound = false;

  // Los badges del sidebar reusan los IDs que esperan las funciones de refresco
  // existentes (refreshPendingBadge/refreshInspectionsBadge/refreshShiftsBadge),
  // así no hay que duplicar lógica de conteo.
  // El "!" del aceite se mudó de Ajustes a Flota el 2026-09-11, junto con los carros:
  // una alerta tiene que alumbrar donde está el botón que la apaga. El id del badge
  // (oil-badge) NO cambia — setOilBadge lo busca por id en admin-turnos-activos.js.
  const SIDEBAR_BADGE_IDS = { approvals: 'pending-badge', inspections: 'inspections-badge', shifts: 'shifts-badge', flota: 'oil-badge', coordinacion: 'coord-badge', pines: 'pines-badge' };

  // ¿La entrada se muestra? Las que traen `need` dependen de un módulo que
  // exporta esa función por window (rediseño del auxiliar): sin él, no se
  // pinta ni cuenta, y la consola queda idéntica a como estaba.
  const cnItemOn = (it) => !it.need || typeof window[it.need] === 'function';

  // Busca el módulo (y su espacio) por su tab. Devuelve {ws, group, item} o null.
  // Primero en el espacio activo: si algún día un módulo vive en los dos, no
  // saca al jefe del espacio en el que está.
  function findModuleByTab(tab) {
    for (const ws of [cnWs, ...Object.keys(CN_DATA).filter(w => w !== cnWs)]) {
      for (const g of CN_DATA[ws].groups) {
        const item = g.items.find(it => it.tab === tab);
        if (item) return { ws, group: g, item };
      }
    }
    return null;
  }

  // Pinta la navegación por grupos del sidebar para el espacio activo (cnWs).
  function renderAdminSidebar() {
    const snav = $('#adm-snav');
    if (!snav) return;
    const d = CN_DATA[cnWs];
    $$('#adm-wstabs button').forEach(b => b.classList.toggle('on', b.dataset.ws === cnWs));
    snav.innerHTML = d.groups.map(g => `
      <div class="grp">
        <div class="grp-h"><svg class="gi"><use href="#${g.icon}"/></svg><span class="gtext">${g.name}</span></div>
        ${g.items.filter(cnItemOn).map(it => {
          if (it.soon) {
            return `<button class="nav-i dim" data-tip="${it.name}" disabled>
              <svg class="ni-ic"><use href="#${it.icon}"/></svg>
              <span class="ni-tx">${it.name}</span><span class="soon">Pronto</span>
            </button>`;
          }
          const bid = SIDEBAR_BADGE_IDS[it.tab];
          // El badge de Flota es una alerta "!" (aceite pendiente), no un contador.
          const badge = bid ? `<span class="badge hidden" id="${bid}">${bid === 'oil-badge' ? '!' : '0'}</span>` : '';
          return `<button class="nav-i" data-mod="${it.tab}" data-tip="${it.name}">
            <svg class="ni-ic"><use href="#${it.icon}"/></svg>
            <span class="ni-tx">${it.name}</span>${badge}
          </button>`;
        }).join('')}
      </div>`).join('');
    markSidebarActive();
    refreshSidebarBadges();
  }

  // Marca el módulo activo en el sidebar.
  function markSidebarActive() {
    $$('#adm-snav .nav-i').forEach(n => n.classList.toggle('active', n.dataset.mod === state.activeTab));
  }

  // Repuebla los badges (las funciones existentes ya saben de dónde sacar el dato).
  function refreshSidebarBadges() {
    try { refreshPendingBadge(); } catch (e) {}
    try { refreshInspectionsBadge(); } catch (e) {}
    try { refreshShiftsBadge(); } catch (e) {}
    try { refreshOilBadge(); } catch (e) {}
    // 17-nov-2026: lo que los tripulantes escribieron y ningún jefe ha leído.
    try { const rc = window.renderCoordinacion; if (rc && typeof rc.badge === 'function') rc.badge(); } catch (e) {}
    // 27-nov-2026 (0181): reservas de pines que ningún jefe ha visto.
    try { const rp = window.renderPines; if (rp && typeof rp.badge === 'function') rp.badge(); } catch (e) {}
  }

  // Actualiza el breadcrumb (Espacio / Módulo) de la barra superior.
  function updateBreadcrumb(tab) {
    const wsEl = $('#adm-cb-ws'), tEl = $('#adm-cb-title');
    if (!wsEl || !tEl) return;
    if (tab === 'consola') { wsEl.textContent = CN_DATA[cnWs].label; tEl.textContent = 'Consola'; return; }
    const found = findModuleByTab(tab);
    if (found) { wsEl.textContent = CN_DATA[found.ws].label; tEl.textContent = found.item.name; }
  }

  // Listeners del sidebar (una sola vez).
  function bindAdminSidebar() {
    if (sideBound) return;
    const side = $('#admin-side');
    if (!side) return;
    sideBound = true;
    side.addEventListener('click', (e) => {
      const ws = e.target.closest('#adm-wstabs button');
      if (ws) {
        if (ws.dataset.ws !== cnWs) {
          // Se pregunta ANTES de mover el switcher (2026-09-11). Ajustes y
          // Calibración pueden frenar la salida si hay cambios sin guardar, y si
          // el jefe decide quedarse, el sidebar no puede haberse ido sin él: se
          // quedaría viendo la pantalla de un espacio con el menú del otro.
          // Si dice que sí, el aviso ya dejó el bloque limpio y el setTab de
          // abajo no vuelve a preguntar.
          if (typeof setPuedeSalirDelModulo === 'function' && !setPuedeSalirDelModulo('consola')) return;
          cnWs = ws.dataset.ws; renderAdminSidebar(); setTab('consola');
        }
        return;
      }
      const home = e.target.closest('[data-cnmod]');
      if (home) { setTab('consola'); closeAdminDrawer(); return; }
      const ni = e.target.closest('.nav-i[data-mod]');
      if (ni) { setTab(ni.dataset.mod); closeAdminDrawer(); return; }
    });
    $('#adm-collapse')?.addEventListener('click', () => $('#app-shell').classList.toggle('collapsed'));
    $('#adm-logout')?.addEventListener('click', onLogout);
    $('#adm-logout-top')?.addEventListener('click', onLogout);
    $('#adm-mobmenu')?.addEventListener('click', () => openAdminDrawer());
    $('#admin-side-scrim')?.addEventListener('click', () => closeAdminDrawer());
  }
  function openAdminDrawer() { $('#app-shell')?.classList.add('side-open'); $('#admin-side-scrim')?.classList.remove('hidden'); }
  function closeAdminDrawer() { $('#app-shell')?.classList.remove('side-open'); $('#admin-side-scrim')?.classList.add('hidden'); }

  function renderConsola() {
    const d = CN_DATA[cnWs];
    let total = 0;
    d.groups.forEach(g => g.items.filter(cnItemOn).forEach(() => total++));
    $('#cn-title').innerHTML = `${d.label} <span class="wtag ${d.tag}">${total} módulos</span>`;
    $('#cn-sub').textContent = d.sub;
    $$('#cn-wsw button').forEach(b => b.classList.toggle('on', b.dataset.ws === cnWs));
    $('#cn-groups').innerHTML = d.groups.map(g => `
      <div class="gsec">
        <div class="gsec-h"><svg class="gi"><use href="#${g.icon}"/></svg><h2>${g.name}</h2><span class="gcount">${g.items.filter(cnItemOn).length}</span><span class="rule"></span><span class="gdesc">${g.desc}</span></div>
        <div class="cards">
          ${g.items.filter(cnItemOn).map(it => {
            if (it.soon) {
              return `<div class="mcard soon">
                <div class="mc-top"><span class="mc-ic"><svg class="icon"><use href="#${it.icon}"/></svg></span><span class="mc-name">${it.name}</span></div>
                <div class="mc-desc">${it.desc}</div>
                <div class="mc-foot soonf"><span class="tagsoon">Por construir</span></div>
              </div>`;
            }
            return `<button class="mcard" data-cnmod="${it.tab}">
              <div class="mc-top"><span class="mc-ic"><svg class="icon"><use href="#${it.icon}"/></svg></span><span class="mc-name">${it.name}</span>${it.star ? '<span class="star" title="Pieza central"><svg class="icon" style="width:16px;height:16px"><use href="#m-asign"/></svg></span>' : ''}</div>
              <div class="mc-desc">${it.desc}</div>
              <div class="mc-foot go">Abrir<svg class="icon"><use href="#i-go"/></svg></div>
            </button>`;
          }).join('')}
        </div>
      </div>`).join('');
    bindConsolaOnce();
  }

  function bindConsolaOnce() {
    if (cnBound) return;
    const root = $('#consola-ui');
    if (!root) return;
    cnBound = true;
    root.addEventListener('click', (e) => {
      const ws = e.target.closest('#cn-wsw button');
      if (ws) { cnWs = ws.dataset.ws; renderConsola(); return; }
      const mod = e.target.closest('[data-cnmod]');
      if (mod) { setTab(mod.dataset.cnmod); return; }
    });
  }

