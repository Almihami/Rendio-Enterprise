// core.js — Boot, sesión/login, estado global, tabs y helpers base.
// Extraído de app.js (split mecánico 2026-07-10, sin cambios de lógica).
// Comparte scope global con los demás módulos; el orden de carga está en index.html.
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  const isSuspended = () => state.profile && state.profile.is_active === false;

  // Cuántos strikes hacen falta para suspender. Es FUNCIÓN, no constante, y eso
  // importa: state.settings arranca en null y solo se llena al iniciar sesión,
  // después de que todos los <script> ya se leyeron. Una constante de módulo se
  // quedaría congelada en 3 para siempre, sin fallar — el jefe lo pondría en 5
  // en Ajustes y la pantalla seguiría diciendo "de 3".
  // Hasta hoy el 3 estaba quemado a mano en cuatro archivos.
  const strikeLimit = () => {
    const n = Number(state.settings && state.settings.strike_limit);
    return Number.isFinite(n) && n >= 1 ? n : 3;
  };

  // El mes que se está contando ahora mismo, como día 1 en ISO. Es el filtro que
  // hace que los strikes se reinicien solos: uno de agosto deja de contar el 1 de
  // septiembre porque ya no cae en este rango. No hay proceso automático detrás.
  const strikePeriod = () => Scheduler.monthStartISO();

  // El admin de escritorio y el admin de celular no son el mismo usuario: el
  // primero planea, el segundo recibe alertas de operación a las 4 de la mañana.
  // Varias decisiones de UI (instalar la PWA, activar notificaciones) dependen de
  // distinguirlos.
  // 768px NO es un número al azar: es el MISMO corte con el que styles.css pasa el
  // admin a una columna y convierte el sidebar en cajón deslizante. Estuvo en 820
  // y los dos umbrales se contradecían: entre 769 y 820 la app se creía celular
  // mientras el layout seguía siendo el de escritorio. En esa franja —donde cae un
  // computador con el zoom del navegador subido— el aviso de notificaciones se
  // pintaba encima del sidebar. Si se cambia este número, cámbiese el del CSS.
  const adminOnPhone = () => window.matchMedia('(max-width: 768px)').matches;

  let lastAutoWeek = Scheduler.defaultWeekISO(new Date());

  const state = {
    profile: null,
    drivers: [],
    admins: [],
    settings: null,
    currentWeek: lastAutoWeek,
    availability: {},
    schedule: null,
    activeTab: 'schedule',
    ownAvail: null,
    driverTab: 'home',
    driverNavRevealed: false, // la barra inferior aparece al entrar a un módulo
  };

  // ====================================================================
  // Boot
  // ====================================================================

  // El perfil con el que se entra. Una cuenta de jefe o de finanzas en un aparato sin aprobar no pasa de aquí (0208, aparatos.js):
  // lanza un error con .aparato y se le muestra la espera.
  async function perfilDeSesion() {
    const p = await Api.getCurrentProfile();
    return window.RendioAparatos ? RendioAparatos.revisar(p) : p;
  }

  async function boot() {
    // Safety net: el splash se quita siempre a los 5s, pase lo que pase.
    setTimeout(dismissSplash, 5000);

    bindGlobalEvents();
    setupInstallPrompt();

    // --- Vista previa SOLO LOCAL (para probar UI sin cuenta real) ---
    // Se activa únicamente en localhost + hash explícito. Nunca en producción.
    const isLocal = ['127.0.0.1', 'localhost'].includes(location.hostname);
    if (isLocal && location.hash.startsWith('#preview-')) {
      const role = location.hash.replace('#preview-', '');
      const demo = { admin: 'Admin Demo', auxiliar: 'María Gómez', driver: 'Conductor Demo', finanzas: 'Sofía Demo' };
      if (demo[role]) {
        state.profile = { role, full_name: demo[role], id: 'preview-' + role };
        dismissSplash();
        return enterApp();
      }
    }

    const splashHold = new Promise((r) => setTimeout(r, 2500));

    // Sesión que se cerró sola (api.js, 29-nov-2026): la app se recargó y aquí
    // se le dice por qué está otra vez en la entrada.
    let sesionPerdida = false;
    try {
      sesionPerdida = sessionStorage.getItem('rendio.sesion_perdida') === '1';
      sessionStorage.removeItem('rendio.sesion_perdida');
    } catch (_) {}

    let nextAction = () => showLogin(sesionPerdida ? 'Tu sesión se cerró. Entra de nuevo para seguir.' : undefined);
    try {
      const session = await Api.getSession();
      if (session) {
        const profile = await perfilDeSesion();
        if (!profile) {
          // Un tripulante que verificó su correo y cerró la app antes de
          // terminar el paso 3 cae exactamente aquí: tiene sesión y no tiene
          // perfil. Antes se le cerraba la sesión y se le decía «tu cuenta no
          // tiene perfil asociado», que para él es una pared. Ahora se le
          // retoma el registro donde iba.
          const pend = session.user?.user_metadata?.pending_role === 'auxiliar';
          if (pend && window.AuxPausa && AuxPausa.on()) {
            // App del tripulante en pausa (28-oct-2026): ni el registro se retoma.
            nextAction = () => AuxPausa.show({ sesion: true });
          } else if (pend && window.AuxRegistro) {
            nextAction = () => AuxRegistro.resume(session.user);
          } else {
            await Api.signOut();
            nextAction = () => showLogin('Tu cuenta no tiene perfil asociado.');
          }
        } else if (profile.deleted_at) {
          // Eliminado (0081): no entra. La cuenta ya está bloqueada en Supabase;
          // esto cubre la sesión que tuviera guardada de antes.
          await Api.signOut();
          nextAction = () => showLogin('Tu cuenta fue dada de baja. Si crees que es un error, habla con tu jefe.');
        } else {
          // Suspendido: lo dejamos entrar a ver el banner; el módulo se bloquea.
          state.profile = profile;
          nextAction = profile.must_change_password
            ? async () => { showLogin(); await openCambiarMiClave({ forced: true }); return enterApp(); }
            : () => enterApp();
        }
      }
    } catch (e) {
      if (e.aparato) nextAction = () => { showLogin(); RendioAparatos.esperar(e.aparato); };
      else {
        console.error(e);
        nextAction = () => showLogin('No pudimos verificar tu sesión. Inicia sesión de nuevo.');
      }
    }

    await splashHold;
    const result = nextAction();
    dismissSplash();
    if (result && typeof result.then === 'function') {
      result.catch((e) => console.error(e));
    }
    // Auto-cambio de semana: si el usuario deja la app abierta y cruza la
    // medianoche del lunes (o el viernes, según defaultWeekISO), salta solo
    // a la semana correcta. Si el usuario navegó manualmente a otra semana
    // se respeta su elección (no se pisa).
    setInterval(checkWeekDrift, 5 * 60 * 1000);
  }

  function checkWeekDrift() {
    if (!state.profile) return;
    if (state.profile.role === 'finanzas') return;   // 0187: no tiene semana ni turnos
    if (state.currentWeek !== lastAutoWeek) return; // el usuario eligió otra
    const expected = Scheduler.defaultWeekISO(new Date());
    if (expected === state.currentWeek) return;
    state.currentWeek = expected;
    lastAutoWeek = expected;
    if (state.profile.role === 'admin') {
      if (state.activeTab === 'schedule') refreshScheduleData();
      else if (state.activeTab === 'availability') refreshAvailabilityMatrix();
      else if (state.activeTab === 'approvals') refreshApprovals();
    } else {
      refreshDriverView();
    }
    toast(`Cambiamos a la semana del ${weekLabelES(expected)}`);
  }

  // navegación manual: cualquier prev/next/picker actualiza lastAutoWeek
  // para mantener el timer "armado" (no piso al usuario si él eligió).
  function setCurrentWeekManual(weekISO) {
    state.currentWeek = weekISO;
    lastAutoWeek = weekISO;
  }

  function dismissSplash() {
    const splash = document.getElementById('screen-splash');
    if (!splash) return;
    splash.classList.add('fade-out');
    setTimeout(() => splash.classList.add('hidden'), 700);
  }

  function bindGlobalEvents() {
    // Si la app YA está abierta cuando toca la notificación, el service worker
    // solo cambia el hash de la ventana existente: no hay recarga y por lo tanto
    // no vuelve a pasar por enterApp(). Sin este oyente, el push abriría la app
    // pero no la eventualidad.
    window.addEventListener('hashchange', () => { try { applyDeepLink(); } catch (e) { /* */ } });

    $('#login-form').addEventListener('submit', onLoginSubmit);
    $('#login-signup')?.addEventListener('click', () => {
      // App del tripulante en pausa (28-oct-2026): «Crear cuenta» lleva al aviso.
      if (window.AuxPausa && AuxPausa.on()) { AuxPausa.show({ sesion: false }); return; }
      if (window.AuxRegistro) AuxRegistro.start();
    });
    $('#logout-btn').addEventListener('click', onLogout);
    $('#logout-btn-mobile').addEventListener('click', onLogout);

    $('#auto-resolve-btn').addEventListener('click', onAutoResolve);

    // El modal de motivo y el selector de estado del conductor desaparecieron con
    // el rediseño 2026-08-16. La hoja de motivo (#av-sheet) se cablea sola en
    // driver-disponibilidad.js; acá solo queda cerrar tocando el velo.
    $('#av-back')?.addEventListener('click', () => avCloseSheet(false));

    // La navegación admin se cablea en bindAdminSidebar() (sidebar por capas).

    $('#prev-week').addEventListener('click', () => navigateWeek(-7));
    $('#next-week').addEventListener('click', () => navigateWeek(7));
    $('#week-start-input').addEventListener('change', (e) => {
      setCurrentWeekManual(Scheduler.startOfWeekISO(e.target.value));
      refreshScheduleData();
    });
    $('#generate-btn').addEventListener('click', onGenerate);
    $('#reopen-avail-btn')?.addEventListener('click', onReopenAvailability);
    $('#balance-generate')?.addEventListener('click', onGenerateBalance);
    $('#balance-month')?.addEventListener('click', balanceThisMonth);
    $('#balance-xlsx')?.addEventListener('click', onDownloadBalanceXlsx);
    $('#download-schedule-btn')?.addEventListener('click', onDownloadScheduleXlsx);
    $('#save-btn').addEventListener('click', () => onSaveSchedule(false));
    $('#publish-btn').addEventListener('click', () => onSaveSchedule(true));
    $('#clear-schedule-btn').addEventListener('click', onClearSchedule);

    // El `?.` no es cosmético: esto es una cadena larga de enlaces en una sola función.
    // Si un día alguien mueve o renombra #save-settings-btn, sin el `?.` esta línea
    // revienta bindAdminEvents entera y se caen TODOS los enlaces de abajo — el admin
    // queda con botones muertos y sin un error que apunte a la causa. Pasó de estar a un
    // renombrado de distancia cuando Ajustes se partió en módulos (2026-09-11).
    $('#save-settings-btn')?.addEventListener('click', onSaveSettings);
    $('#save-calib-btn')?.addEventListener('click', onSaveCalibracion);
    $('#save-route-tables-btn')?.addEventListener('click', saveRouteTables);

    $('#new-driver-gen-pw')?.addEventListener('click', onGenerateDriverPassword);
    $('#new-driver-create-btn')?.addEventListener('click', onCreateDriver);

    $('#new-veh-create-btn')?.addEventListener('click', onCreateVehicle);
    $('#vehicles-list')?.addEventListener('click', (e) => {
      const ed = e.target.closest('[data-veh-edit]'); if (ed) { onEditVehicle(ed.dataset.vehEdit); return; }
      const oc = e.target.closest('[data-veh-oilchange]'); if (oc) { onRegisterOilChange(oc.dataset.vehOilchange); return; }
      const r = e.target.closest('[data-veh-restore]'); if (r) { onRestoreVehicle(r.dataset.vehRestore); return; }
      const d = e.target.closest('[data-veh-del]'); if (d) { onDeleteVehicle(d.dataset.vehDel); return; }
    });

    // Disponibilidad (paleta limpia): búsqueda, filtro y navegación de semana.
    $('#avail-search')?.addEventListener('input', renderAvailability);
    $('#avail-filter')?.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-f]'); if (!b) return;
      state._availFilter = b.dataset.f;
      $('#avail-filter').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      renderAvailability();
    });
    $('#avail-summary')?.addEventListener('click', (e) => {
      if (!e.target.closest('[data-jump="pending"]')) return;
      state._availFilter = 'pending';
      $('#avail-filter')?.querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.f === 'pending'));
      renderAvailability();
    });
    $('#avail-prev-week')?.addEventListener('click', () => { setCurrentWeekManual(Scheduler.addDays(state.currentWeek, -7)); refreshAvailabilityMatrix(); });
    $('#avail-next-week')?.addEventListener('click', () => { setCurrentWeekManual(Scheduler.addDays(state.currentWeek, 7)); refreshAvailabilityMatrix(); });

    // Solicitudes (paleta limpia): filtro Todas / Conflictos / Singletons.
    $('#solic-filter')?.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-f]'); if (!b) return;
      state._solicFilter = b.dataset.f;
      $('#solic-filter').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      refreshApprovals();
    });

    $('#cell-editor-cancel').addEventListener('click', closeCellEditor);
    $('#cell-editor-save').addEventListener('click', saveCellEditor);
    $('#cell-editor').addEventListener('click', (e) => {
      if (e.target.id === 'cell-editor') closeCellEditor();
    });

    $('#driver-prev-week').addEventListener('click', () => navigateDriverWeek(-7));
    $('#driver-next-week').addEventListener('click', () => navigateDriverWeek(7));
    // Guardar y "Disponible toda la semana" ya no son botones fijos del shell:
    // viven dentro de la pantalla y los cablea driver-disponibilidad.js.
    $('#driver-availability-card')?.addEventListener('click', showDriverAvailability);
    $('#driver-back-home')?.addEventListener('click', showDriverHome);
    $('#driver-nav')?.addEventListener('click', (e) => { const b = e.target.closest('[data-dtab]'); if (b) setDriverTab(b.dataset.dtab); });
  }

  // onMarkAllAvailable() se eliminó con el rediseño 2026-08-16: el atajo de
  // semana completa ahora es el botón "Toda la semana: Puedo" dentro de la
  // grilla, y no necesita confirm() porque "Limpiar" deshace al instante.

  function getGreetingPrefix() {
    const h = new Date().getHours();
    if (h >= 5  && h < 12) return 'Buenos días';
    if (h >= 12 && h < 19) return 'Buenas tardes';
    if (h >= 19 && h < 24) return 'Buenas noches';
    return 'Hola';
  }

  function firstNameOf(profile) {
    if (!profile) return '';
    const fn = (profile.full_name || '').trim().split(/\s+/)[0];
    return fn || profile.email || '';
  }

  function weekLabelES(startISO) {
    const m = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
    const a = new Date(startISO + 'T00:00:00');
    const b = new Date(startISO + 'T00:00:00'); b.setDate(b.getDate() + 6);
    return `${a.getDate()} ${m[a.getMonth()]} al ${b.getDate()} ${m[b.getMonth()]}`;
  }

  // Título accesible de la pestaña Disponibilidad. Desde el rediseño 2026-08-16
  // va en .sr-only: en pantalla el estado lo comunica el medidor de 14 jornadas,
  // pero un lector de pantalla necesita el resumen en texto.
  function updateDriverGreeting() {
    const h2 = $('#driver-greeting');
    const sub = $('#driver-greeting-sub');
    if (!h2 || !sub) return;
    h2.textContent = `Disponibilidad · ${getGreetingPrefix()}, ${firstNameOf(state.profile)}`;
    sub.textContent = availabilitySummaryText();
  }

  function updateAdminGreeting(pendingCount) {
    const name = firstNameOf(state.profile);
    $('#admin-greeting').textContent = `${getGreetingPrefix()}, ${name}`;
    let sub;
    if (typeof pendingCount === 'number' && pendingCount > 0) {
      sub = `Tienes ${pendingCount} solicitud${pendingCount === 1 ? '' : 'es'} pendiente${pendingCount === 1 ? '' : 's'} de revisar.`;
    } else {
      sub = 'Aquí gestionas horarios, disponibilidad, solicitudes y personal.';
    }
    $('#admin-greeting-sub').textContent = sub;
  }

  // flashSaveState() se eliminó con el rediseño 2026-08-16: escribía en
  // #driver-save-state, el texto de la barra fija de Guardar que ya no existe.
  // Su equivalente es la nota bajo el botón "Guardar mi semana", que la pinta
  // avSaveBlockHtml() en driver-disponibilidad.js.

  function showLogin(err) {
    $('#screen-login').classList.remove('hidden');
    $('#app-shell').classList.add('hidden');
    const errBox = $('#login-error');
    if (err) { errBox.textContent = err; errBox.classList.remove('hidden'); }
    else { errBox.classList.add('hidden'); }
  }

  async function onLoginSubmit(e) {
    e.preventDefault();
    const email = $('#login-email').value.trim();
    const password = $('#login-password').value;
    const btn = $('#login-submit');
    btn.disabled = true;
    btn.textContent = 'Entrando…';
    try {
      await Api.signIn(email, password);
      const profile = await perfilDeSesion();
      if (!profile) throw new Error('Tu cuenta no tiene perfil asociado.');
      if (profile.deleted_at) {
        await Api.signOut();
        throw new Error('Tu cuenta fue dada de baja. Si crees que es un error, habla con tu jefe.');
      }
      state.profile = profile;
      // Contraseña temporal puesta por el jefe: primero se cambia (U2).
      if (profile.must_change_password) await openCambiarMiClave({ forced: true });
      await enterApp();
    } catch (err) {
      if (err.aparato) { showLogin(); RendioAparatos.esperar(err.aparato); }
      else showLogin(err.message || 'Error iniciando sesión');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Entrar';
    }
  }

  async function onLogout() {
    await Api.signOut();
    state.profile = null;
    location.reload();
  }

  // Entrada directa con un perfil ya resuelto. La usa el registro del tripulante
  // al terminar: recargar la página funcionaría, pero se ve como si la app se
  // hubiera caído justo cuando acaba de crear su cuenta.
  window.enterAppAs = async function (profile) {
    if (!profile) { location.reload(); return; }
    state.profile = profile;
    document.getElementById('auxiliar-root')?.classList.add('hidden');
    const ui = document.getElementById('auxiliar-ui');
    if (ui) ui.innerHTML = '';
    await enterApp();
  };

  async function enterApp() {
    $('#screen-login').classList.add('hidden');
    $('#app-shell').classList.remove('hidden');

    // Finanzas (0187): pantalla propia y SOLO la Caja. Va antes de todo lo demás a
    // propósito: este perfil no carga ajustes, reglas, turnos ni rutas. Sin esta
    // rama, un perfil que no es jefe ni tripulante cae en el shell de conductor
    // (el `else` de más abajo).
    if (state.profile.role === 'finanzas') {
      $('#app-shell').classList.add('hidden');
      document.getElementById('auxiliar-root')?.classList.add('hidden');
      document.getElementById('finanzas-root')?.classList.remove('hidden');
      if (window.Finanzas) window.Finanzas.init(state.profile);
      else {
        const fu = document.getElementById('finanzas-ui');
        if (fu) fu.textContent = 'Tu módulo todavía no está en esta versión de la app. Ciérrala y vuelve a abrirla.';
      }
      return;
    }

    $('#role-label').textContent = state.profile.role === 'admin' ? 'Administrador' : 'Conductor';
    $('#role-label-mobile').textContent = state.profile.role === 'admin' ? 'Admin' : 'Conductor';

    state.settings = await Api.getSettings();
    await loadRules();

    // Auxiliar (pasajero): pantalla propia full-screen, fuera del shell admin/conductor.
    if (state.profile.role === 'auxiliar') {
      $('#app-shell').classList.add('hidden');
      // App del tripulante en pausa (28-oct-2026, aux-pausa.js): solo el aviso
      // con el link de siempre; no se carga nada más del tripulante.
      if (window.AuxPausa && AuxPausa.on()) { AuxPausa.show({ sesion: true }); return; }
      $('#auxiliar-root').classList.remove('hidden');
      if (window.Auxiliar) Auxiliar.init(state.profile);
      return;
    }

    if (state.profile.role === 'admin') {
      // Shell admin: sidebar de navegación por capas (reemplaza la barra de pestañas).
      $('#app-shell').classList.add('admin-shell');
      $('#admin-side').classList.remove('hidden');
      $('#admin-mhead').classList.remove('hidden');
      $('#admin-greeting-block').classList.remove('hidden');
      // El admin de escritorio sigue sin botón de Instalar (decisión de jun-2026:
      // "los admins gestionan desde PC"). Pero el admin en el CELULAR es otra
      // cosa: sin la PWA instalada en la pantalla de inicio, iOS no entrega
      // notificaciones push — y sin push no hay aviso de madrugada, que es la
      // razón de ser de las eventualidades. Por eso se muestra solo ahí.
      if (!adminOnPhone()) {
        $('#install-btn')?.classList.add('hidden');
        $('#install-btn-mobile')?.classList.add('hidden');
      }
      updateAdminGreeting();
      state.drivers = await Api.listDrivers();
      state.admins = (await Api.listAdmins()).map(a => ({ id: a.id, name: a.full_name, email: a.email, is_coordinator: a.is_coordinator !== false }));
      bindAdminSidebar();
      renderAdminSidebar();
      // Si venimos de tocar una notificación, se abre esa eventualidad en vez de
      // la consola.
      if (!applyDeepLink()) setTab('consola');
      // (Antes acá se escondía #driver-save-bar; esa barra desapareció con el
      // rediseño de Disponibilidad del 2026-08-16.)
      refreshInspectionsBadge();
      refreshShiftsBadge();
      refreshOilBadge();
    } else {
      $('#app-shell').classList.remove('admin-shell');
      $('#admin-side')?.classList.add('hidden');
      $('#admin-mhead')?.classList.add('hidden');
      $('#admin-greeting-block').classList.add('hidden');
      $('#driver-tabs-root')?.classList.remove('hidden');
      // La barra inferior NO se muestra al inicio: aparece al entrar a un módulo.
      state.driverNavRevealed = false;
      $('#driver-nav')?.classList.remove('show');
      $('#driver-tabs-root')?.classList.remove('nav-on');
      await refreshDriverView();
      setDriverTab('home'); // arranca en las 2 tarjetas
      // Celular obligatorio (pedido del jefe, 11-oct-2026): sin él, el
      // tripulante no tiene a quién llamar. Si está vacío, una ventana que no
      // se cierra sin un número válido (driver-celular.js).
      if (typeof drvTelPedirSiFalta === 'function') drvTelPedirSiFalta();
      // Inicio de turno (Etapa 1 módulo conductor) — card + wizard.
      if (window.ShiftFlow) ShiftFlow.init(state.profile).catch(e => console.error(e));
    }
    setupPushUI();
  }

  // Carga las reglas (descansos fijos) desde la BD y las inyecta al scheduler.
  // Si la tabla 0020 aún no está aplicada, deja el fallback hardcode por email.
  async function loadRules() {
    try {
      const rows = await Api.listDriverRules();
      state.rules = rows;
      Scheduler.setRules(Api.rulesToMap(rows));
    } catch (e) {
      state.rules = null;
      Scheduler.setRules(null); // fallback: hardcode por email en scheduler.js
    }
  }

  // ====================================================================
  // Tabs (admin)
  // ====================================================================

  function setTab(name) {
    // PUERTA DE SALIDA (2026-09-11). Ajustes y Calibración guardan con un botón al pie,
    // y desde que las secciones se pliegan es facilísimo editar un campo, cerrar la
    // sección y largarse creyendo que quedó guardado. Acá se pregunta antes de salir.
    // El `typeof`: esto es la espina dorsal de la navegación del admin, y si el módulo
    // que trae el aviso no cargó, lo último que puede pasar es que nadie pueda navegar.
    if (typeof setPuedeSalirDelModulo === 'function' && !setPuedeSalirDelModulo(name)) return;
    state.activeTab = name;
    $('#driver-tabs-root')?.classList.add('hidden');
    $('#driver-nav')?.classList.remove('show');
    // Si el módulo vive en el otro espacio de trabajo, cambia el switcher
    // y vuelve a pintar el sidebar antes de marcar el activo.
    if (name !== 'consola') {
      const found = findModuleByTab(name);
      if (found && found.ws !== cnWs) { cnWs = found.ws; renderAdminSidebar(); }
    }
    markSidebarActive();
    updateBreadcrumb(name);
    $$('section[data-panel]').forEach(s => {
      s.classList.toggle('hidden', s.dataset.panel !== name);
    });
    // El saludo "Buenas… (Admin)" solo en Horario; el resto ya tiene su propia descripción.
    $('#admin-greeting-block')?.classList.toggle('hidden', name !== 'schedule');
    if (name === 'schedule') refreshScheduleData();
    if (name === 'availability') refreshAvailabilityMatrix();
    if (name === 'approvals') refreshApprovals();
    if (name === 'workers') renderWorkers();
    if (name === 'settings') renderSettings();
    // Ajustes se partió en tres (2026-09-11). Cada pantalla pide SOLO sus datos: entrar a
    // subir el límite de strikes ya no dispara la tabla de tiempos, las zonas ni la flota.
    if (name === 'flota') renderFlota();
    if (name === 'calibracion') renderCalibracion();
    // Conjuntos (0112): módulo IIFE; el typeof por si el archivo no cargó.
    if (name === 'conjuntos') { if (typeof window.renderConjuntos === 'function') window.renderConjuntos(); }
    if (name === 'balance') renderBalance();
    if (name === 'revision') renderRevision();
    if (name === 'inspections') renderInspections();
    if (name === 'parts') renderParts();
    if (name === 'shifts') renderShifts();
    if (name === 'rewards') renderRewardsAdmin();
    if (name === 'consola') renderConsola();
    if (name === 'routes') renderRoutes();
    if (name === 'reservas') renderReservas();
    // 28-oct-2026: las calificaciones salieron de Reservas a su pantalla (admin-calificaciones.js).
    if (name === 'calificaciones') { if (typeof window.renderCalificaciones === 'function') window.renderCalificaciones(); }
    if (name === 'privados') renderPrivados();
    if (name === 'tripulantes') renderTripulantes();
    if (name === 'oper') renderOperacion();
    else stopOperTimers(); // al salir de Operación, frena el reloj/simulación
    // Rediseño del auxiliar (27-sep-2026): Coordinación, Cuentas de cobro y
    // Rendio Points. Viven en módulos IIFE que exportan por window, y mientras
    // sean stub no existen: el typeof evita que la navegación del admin se caiga.
    if (name === 'coordinacion') { if (typeof window.renderCoordinacion === 'function') window.renderCoordinacion(); }
    else if (typeof window.stopCoordTimer === 'function') window.stopCoordTimer(); // frena su consulta cada 5 s
    if (name === 'cobro') { if (typeof window.renderCobro === 'function') window.renderCobro(); }
    else if (typeof window.stopCobroTimer === 'function') window.stopCobroTimer();
    if (name === 'puntos') { if (typeof window.renderPuntos === 'function') window.renderPuntos(); }
    else if (typeof window.stopPuntosTimer === 'function') window.stopPuntosTimer();
    // Referidos por escalera (0190): se trae al abrirla; no consulta por detrás.
    if (name === 'referidos') { if (typeof window.renderReferidos === 'function') window.renderReferidos(); }
    // Tienda de pines (0181): al salir se frena su consulta cada 30 s.
    // Encuesta de opinión (0183): se trae al abrirla; no consulta por detrás.
    if (name === 'encuesta') { if (typeof window.renderEncuesta === 'function') window.renderEncuesta(); }
    if (name === 'pines') { if (typeof window.renderPines === 'function') window.renderPines(); }
    else if (typeof window.stopPinesTimer === 'function') window.stopPinesTimer();
    // Caja (0188): «Por pagar» y «Pedir pago» los pinta el mismo módulo.
    if (name === 'caja' || name === 'caja-pedir') { if (typeof window.renderCaja === 'function') window.renderCaja(name); }
    else if (name === 'caja-tablero') { if (typeof window.renderCajaTablero === 'function') window.renderCajaTablero(); }
    else if (typeof window.stopCajaTimer === 'function') window.stopCajaTimer();
    // Vuelos (0118 + 0122): su mapa se mueve cada 20 s; al salir se frena.
    if (name === 'vuelos') { if (typeof window.renderVuelos === 'function') window.renderVuelos(); }
    else if (typeof window.stopVuelosTimer === 'function') window.stopVuelosTimer();
  }

  // Enlace profundo desde una notificación push: `#/eventualidades?ev=<id>` abre
  // la bandeja YA en la eventualidad que motivó el aviso.
  //
  // Sin esto el push era casi inútil: el service worker navega a `data.url`
  // (sw.js) pero la app no tenía ruteo, así que un jefe que tocaba "Falla
  // mecánica · Carro 2" a las 4am aterrizaba en Horario y tenía que buscarla.
  function applyDeepLink() {
    if (state.profile?.role !== 'admin') return false;
    const h = String(location.hash || '');
    const m = h.match(/^#\/([a-z-]+)(?:\?(.*))?$/i);
    if (!m) return false;
    // `#/reservas?chat=<reservation_id>` (0067) abre Reservas con el hilo de ESE
    // traslado ya abierto. Es a donde apunta el aviso de "un tripulante escribió
    // y no tiene carro asignado": ese mensaje NO crea una eventualidad, así que
    // mandarlo a la bandeja sería mandarlo a una pantalla donde no está.
    // Rediseño del tripulante (28-sep): los avisos de Coordinación, del cobro y
    // de los canjes de puntos traen `#/coordinacion?aux=`, `#/cobro?aux=` y
    // `#/puntos`. Los enlaces DEL TRIPULANTE (#/viaje, #/pagos…) no pasan por
    // aquí: los resuelve aux-shell.js (este camino es solo del admin).
    // La pantalla Eventualidades se quitó el 17-nov-2026. Los avisos que todavía
    // traen #/eventualidades (reporte del conductor, botón rojo del tripulante)
    // abren Operación, que es donde está el jefe.
    const tab = m[1] === 'eventualidades' ? 'oper'
      : m[1] === 'reservas' ? 'reservas'
      : m[1] === 'coordinacion' && typeof window.renderCoordinacion === 'function' ? 'coordinacion'
      : m[1] === 'cobro' && typeof window.renderCobro === 'function' ? 'cobro'
      : m[1] === 'puntos' && typeof window.renderPuntos === 'function' ? 'puntos'
      // «Nueva reserva de pines» (0181) abre la pantalla Pines.
      : m[1] === 'pines' && typeof window.renderPines === 'function' ? 'pines'
      // El aviso de un vuelo retrasado (0122) abre la pantalla Vuelos.
      : m[1] === 'vuelos' && typeof window.renderVuelos === 'function' ? 'vuelos'
      // «X terminó una vuelta» (0128) abre Operación; «Nadie ha tomado una
      // vuelta» (0125/0126) apunta a #/rutas, que hasta el 26-oct no abría nada.
      : m[1] === 'operacion' ? 'oper'
      : m[1] === 'rutas' ? 'routes'
      // «Pidieron restablecer una contraseña» (0104/0110) abre la pantalla de esa
      // persona, con la solicitud arriba: Personal o Tripulantes. #/usuarios es el
      // enlace de los avisos de antes de 0110 (la sección se quitó el 13-oct): va a
      // Tripulantes, que es de donde salen casi todos los pedidos.
      : m[1] === 'workers' ? 'workers'
      : m[1] === 'tripulantes' || m[1] === 'usuarios' ? 'tripulantes' : null;
    if (!tab) return false;
    const params = new URLSearchParams(m[2] || '');
    const chat = params.get('chat');
    if (chat) rvState.focusChatId = chat;
    const aux = params.get('aux');
    if (aux && tab === 'coordinacion' && typeof window.renderCoordinacion.focus === 'function') window.renderCoordinacion.focus(aux);
    if (aux && tab === 'cobro' && typeof window.renderCobro.focus === 'function') window.renderCobro.focus(aux);
    // 0173: «💬 Miguel Ángel» (el chat del turno) trae #/operacion?chatturno=1.
    if (tab === 'oper' && params.get('chatturno') && window.ChatTurno && typeof window.ChatTurno.pedirAbrir === 'function') window.ChatTurno.pedirAbrir();
    // Se limpia el hash para que un refresco no vuelva a abrir lo mismo.
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* */ }
    setTab(tab);
    // «📋 El Excel de mañana está listo» (0130): `#/rutas?excel=AAAA-MM-DD` abre
    // Asignación y descarga el Excel de ese día (admin-ruta-julian.js).
    // «⚠️ X no alcanza» (0152): `#/rutas?cadena=<id>` abre Asignación con la
    // tarjeta de la recomendación encima (admin-cadena.js).
    const cad = params.get('cadena');
    if (tab === 'routes' && cad && window.RendioCadena && typeof window.RendioCadena.abrir === 'function') {
      setTimeout(() => { try { window.RendioCadena.abrir(cad); } catch (e) { /* */ } }, 0);
    }
    // «🗺️ PreRuta de mañana · borrador de las 7:45 p. m.» (0192): `#/rutas?preruta=AAAA-MM-DD`
    // abre Asignación y la hoja PreRuta con el borrador de ese día (admin-whatsapp.js).
    const pre = params.get('preruta');
    if (tab === 'routes' && pre && window.RendioWhatsApp && typeof window.RendioWhatsApp.abrir === 'function') {
      setTimeout(() => { try { window.RendioWhatsApp.abrir({ dia: pre, fuente: 'pre' }); } catch (e) { /* */ } }, 0);
    }
    // 26-dic-2026 (0202): el aviso de un vuelo tarde trae la solución. Tocarlo abre Asignación y
    // solo pregunta: `?pasa=<reserva>&a=<vuelta>` o `?vuelta=<vuelta>&cond=<conductor>`.
    const sug = { pasa: params.get('pasa'), a: params.get('a'), vuelta: params.get('vuelta'), cond: params.get('cond') };
    if (tab === 'routes' && ((sug.pasa && sug.a) || (sug.vuelta && sug.cond)) && window.RendioRutasV2 && typeof window.RendioRutasV2.sugerida === 'function') {
      setTimeout(() => { try { window.RendioRutasV2.sugerida(sug); } catch (e) { /* */ } }, 0);
    }
    const xl = params.get('excel');
    if (tab === 'routes' && xl && window.RendioRutaJulian && typeof window.RendioRutaJulian.ofrecer === 'function') {
      setTimeout(() => { try { window.RendioRutaJulian.ofrecer(xl); } catch (e) { /* */ } }, 0);
    }
    return true;
  }

  // ====================================================================
  // TEXTO PLEGADO (.rd-why) — pieza compartida de todo el admin.
  //
  // En agosto plegamos el muro de texto de Ajustes: primera frase a la vista
  // y el resto detrás de un "¿Por qué este número?" (index.html, .set-why).
  // Funcionó, pero nació scopeado bajo .set-ui, así que Repuestos, Privados y
  // Eventualidades se quedaron con sus párrafos de 200 y 300 caracteres. Al
  // soltar el componente (.rd-why en styles.css) aparecieron dos cosas que el
  // CSS no puede dar: avisarle al lector de pantalla si está abierto o
  // cerrado, y que Escape lo cierre. Son doce líneas de JS.
  //
  // POR QUÉ VIVE ACÁ (mudado el 2026-09-12): hasta hoy dormía en
  // admin-turnos-activos.js, un archivo que no tiene NADA que ver con este
  // componente. Le tocó allá por un motivo de orden y nada más: de los cuatro
  // módulos que lo usan, ese era el que cargaba primero, y no había un "utils
  // del admin" donde ponerlo. core.js sí es su casa: carga antes que todo el
  // admin y ya guarda los helpers de todos ($, escapeHtml, strikeLimit). Se vino
  // entero —función, los dos oyentes y este comentario— sin tocar el cuerpo.
  //
  // REGLA QUE NO SE NEGOCIA: esto NO borra texto. La primera frase se queda a
  // la vista y rdWhy se lleva el resto un toque más allá — ni una palabra
  // menos de las que ya estaban escritas.
  //
  // Uso:  rdWhy('¿Por qué?', 'el resto del párrafo, ya escapado')
  // El tercer argumento agrega clases: 'hereda' para cuando el plegado cae
  // dentro de un bloque que ya tiene color propio (el aviso ámbar de
  // Eventualidades, la advertencia de Privados), donde una pastilla naranja
  // se pelearía con el fondo.
  //
  // Y un detalle de HTML que cuesta una tarde si se olvida: <details> cierra
  // un <p> abierto (está en la lista de etiquetas que lo autocierran). Dentro
  // de un párrafo NO va; va como hermano, después del </p>. Dentro de un
  // <div>, un <span> o una celda flex sí va sin problema.
  // ====================================================================
  function rdWhy(rotulo, htmlResto, extraCls) {
    return '<details class="rd-why' + (extraCls ? ' ' + extraCls : '') + '">'
      + '<summary aria-expanded="false">' + rotulo
      + '<svg class="icon details-chevron"><use href="#i-chev"/></svg></summary>'
      + '<div class="rd-why-body">' + htmlResto + '</div></details>';
  }

  // Los navegadores nuevos ya le cuentan al lector de pantalla si un <details>
  // está abierto, pero no todos y no los lectores viejos que todavía se usan
  // acá. El atributo explícito no estorba mientras alguien lo mantenga al día,
  // y esto lo mantiene al día. El evento `toggle` NO burbujea: por eso el
  // listener va en captura, que es la única forma de oírlo desde el document.
  document.addEventListener('toggle', (e) => {
    const d = e.target;
    if (!d || !d.classList || !d.classList.contains('rd-why')) return;
    const s = d.querySelector(':scope > summary');
    if (s) s.setAttribute('aria-expanded', d.open ? 'true' : 'false');
  }, true);

  // Escape cierra el plegado que tengas abierto bajo el dedo y devuelve el
  // foco a la pastilla, no a la nada. Va en captura y corta la propagación
  // SOLO si de verdad cerró algo: si cortara siempre, se llevaría por delante
  // el Escape del cajón de "Registrar cambio" y el de los diálogos, y cerrar
  // una explicación terminaría cerrando el formulario que el jefe estaba
  // llenando.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const t = e.target;
    const abierto = t && t.closest ? t.closest('details.rd-why[open]') : null;
    if (!abierto) return;
    abierto.open = false;
    const s = abierto.querySelector(':scope > summary');
    if (s) s.focus();
    e.stopPropagation();
  }, true);
