(function () {
  const sb = window.sb;

  // ── Caché corta (Asignación, 26-oct-2026) ─────────────────────────────────
  // Cada cambio de día en Asignación volvía a pedir, una detrás de otra, cosas
  // que no cambian de un día a otro: ajustes, flota, conductores, zonas
  // dibujadas, corte de la madrugada, la tabla de Julián y el horario de la
  // semana. Se guardan unos minutos; se guarda la PROMESA, así que dos lecturas
  // a la vez son una sola consulta. Un error no se guarda (ni la respuesta con
  // `error` de supabase, ni un null: esos se vuelven a pedir). Solo la usa quien
  // la pide (opción `corta`) y la vacían entrar a la pestaña y «Reintentar»
  // (limpiarCacheCorta): lo que se cambie en Ajustes o en Flota se ve al volver.
  const CACHE_CORTA_MS = 3 * 60000;
  const _corta = new Map();
  function _cacheCorta(clave, fn) {
    const hit = _corta.get(clave);
    if (hit && Date.now() - hit.at < CACHE_CORTA_MS) return hit.p;
    const p = Promise.resolve().then(fn);
    _corta.set(clave, { at: Date.now(), p });
    const soltar = () => { const h = _corta.get(clave); if (h && h.p === p) _corta.delete(clave); };
    p.then((v) => { if (v == null || v.error) soltar(); }, soltar);
    return p;
  }
  function limpiarCacheCorta() { _corta.clear(); }
  const _siCorta = (opts, clave, fn) => (opts && opts.corta ? _cacheCorta(clave, fn) : fn());

  async function signIn(email, password) {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    // Un eliminado tiene la cuenta bloqueada (0081): Supabase contesta en
    // inglés «User is banned», que no le dice nada a nadie.
    if (error && /banned/i.test(error.message || '')) {
      throw new Error('Tu cuenta fue dada de baja. Si crees que es un error, habla con tu jefe.');
    }
    if (error) throw error;
    return data;
  }

  // 29-nov-2026 · «Salir» cierra la sesión SOLO en este aparato. Sin decirle
  // nada, supabase-js la cierra en TODOS los aparatos de la cuenta (scope
  // 'global'): la noche del 28-nov alguien salió de la cuenta de un conductor en
  // otro teléfono y el suyo se quedó sin sesión 57 minutos, con «Iniciar ruta»,
  // «Llegué al aeropuerto», el chat y el GPS rechazados sin que la app avisara.
  let _saliendo = false;
  let _huboSesion = false;
  async function signOut() {
    _saliendo = true;
    try {
      await sb.auth.signOut({ scope: 'local' });
    } finally {
      _saliendo = false;
      _huboSesion = false;
    }
  }

  // Sesión que se cierra sola (29-nov-2026). Si el servidor ya no renueva la
  // sesión (se cerró desde otro aparato, cambió la clave, la cuenta se bloqueó),
  // supabase-js la borra y avisa SIGNED_OUT. Nadie lo escuchaba: la pantalla
  // seguía abierta y todo lo que se marcaba salía SIN sesión y se rechazaba.
  // Ahora se recarga y la pantalla de entrada lo dice (core.js lee la marca).
  // Solo actúa si ESTA página tuvo sesión y no fue el propio «Salir»; cualquier
  // fallo aquí deja las cosas como estaban.
  const SESION_PERDIDA_KEY = 'rendio.sesion_perdida';
  try {
    sb.auth.onAuthStateChange((ev, session) => {
      try {
        if (session && session.user) { _huboSesion = true; return; }
        if (ev !== 'SIGNED_OUT' || _saliendo || !_huboSesion) return;
        _huboSesion = false;
        try { sessionStorage.setItem(SESION_PERDIDA_KEY, '1'); } catch (_) {}
        setTimeout(() => { try { location.reload(); } catch (_) {} }, 0);
      } catch (_) {}
    });
  } catch (_) {}

  async function getSession() {
    const { data } = await sb.auth.getSession();
    return data.session;
  }

  async function getCurrentProfile() {
    const session = await getSession();
    if (!session) return null;
    const sel = cols => sb.from('profiles').select(cols).eq('id', session.user.id).maybeSingle();
    // 0081 trae la contraseña temporal y el motivo de la suspensión; 0119, cuándo
    // vio la bienvenida el tripulante; 0180, los anuncios de una sola vez que ya
    // vio. Si alguna no está aplicada, se entra con lo que haya.
    const BASE = 'id, full_name, email, phone, role, organization_id, is_active, deleted_at';
    let { data, error } = await sel(BASE + ', must_change_password, suspended_reason, welcome_seen_at, announcements_seen');
    if (error) ({ data, error } = await sel(BASE + ', must_change_password, suspended_reason, welcome_seen_at'));
    if (error) ({ data, error } = await sel(BASE + ', must_change_password, suspended_reason'));
    if (error) ({ data, error } = await sel(BASE));
    if (error) throw error;
    return data;
  }

  // La bienvenida del tripulante, marcada en la CUENTA (0119). Antes vivía solo
  // en el teléfono, y en iPhone Safari y el ícono del inicio no comparten
  // almacenamiento: la veían otra vez al instalar. Devuelve la fecha guardada.
  async function markWelcomeSeen() {
    const { data, error } = await sb.rpc('mark_my_welcome_seen');
    if (error) throw new Error(error.message);
    return data || null;
  }

  // Un anuncio de una sola vez (0180), marcado en la CUENTA por la misma razón
  // que la bienvenida: la marca del teléfono no viaja al otro navegador ni al
  // otro celular. Devuelve la lista { clave: fecha } como quedó.
  async function markAnnouncementSeen(key) {
    const { data, error } = await sb.rpc('mark_my_announcement_seen', { p_key: String(key || '') });
    if (error) throw new Error(error.message);
    return data || null;
  }

  // ==========================================================================
  // Registro del tripulante (0075 + 0076)
  //
  // Las tres llamadas del alta, en el orden en que ocurren. Viven acá y no en
  // aux-registro.js por la regla de la casa: todo lo que habla con Supabase pasa
  // por api.js.
  //
  // Eran cuatro: en medio iba la verificación del correo con un código. Se sacó
  // el 2026-08-25 porque el correo prestado de Supabase admite ~2 mensajes por
  // hora. Está guardada, entera y probada, en
  // correo-registro/PENDIENTE-verificacion-correo.js.
  // ==========================================================================

  // 1. Crea el usuario y devuelve la sesión — el proyecto tiene «Confirm email»
  //    apagado. El nombre y el teléfono viajan como metadata para poder retomar
  //    el registro si cierra la app antes de terminar (Registro.resume).
  async function signUpAuxiliar({ email, password, fullName, phone }) {
    const { data, error } = await sb.auth.signUp({
      email, password,
      options: { data: { full_name: fullName, phone, pending_role: 'auxiliar' } },
    });
    if (error) throw error;
    // Supabase, con la protección contra enumeración de correos activada,
    // responde 200 y un usuario "vacío" cuando el correo YA existe y está
    // confirmado. No es un éxito: es la forma educada de no confirmar que esa
    // persona tiene cuenta. Se detecta por identities vacío.
    if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      throw new Error('User already registered');
    }
    return data;
  }

  // 2. Lo único que puede leer quien ya tiene sesión pero todavía no tiene
  //    perfil. Los conjuntos vienen SIN coordenadas, a propósito (ver 0076).
  async function signupCatalogs() {
    const { data, error } = await sb.rpc('signup_catalogs');
    if (error) throw error;
    return { airlines: data?.airlines || [], residences: data?.residences || [] };
  }

  // 3. El alta. El correo NO se manda: lo lee el servidor de auth.users.
  async function registerAuxiliar(f) {
    const { data, error } = await sb.rpc('register_auxiliar', {
      p_full_name: f.fullName,
      p_phone: f.phone,
      p_airline_id: f.airlineId || null,
      p_residence_id: f.residenceId || null,
      p_residence_unit: f.unit || null,
      p_residence_id_2: f.residenceId2 || null,
      p_residence_unit_2: f.unit2 || null,
      p_home_address: f.address || null,
      p_home_latitude: f.lat != null ? f.lat : null,
      p_home_longitude: f.lng != null ? f.lng : null,
    });
    if (error) throw error;
    return data;
  }

  // ==========================================================================
  // Tripulantes, del lado del admin (0075)
  // ==========================================================================

  // El padrón de tripulantes. p_auxiliar_profiles_select_admin ya deja al admin
  // verlos todos; acá solo se juntan con su perfil, su aerolínea y sus dos
  // unidades para poder pintar una tabla.
  async function listAuxiliares() {
    const COLS = 'id, profile_id, joined_at, airline_id, residence_unit, residence_unit_2, '
      + 'home_address, residence_id, residence_id_2, '
      + 'airlines(id, name), '
      + 'residences!auxiliar_profiles_residence_id_fkey(id, name, sector), '
      + 'res2:residences!auxiliar_profiles_residence_id_2_fkey(id, name, sector), '
      + 'profiles(id, full_name, email, phone, is_active, deleted_at, suspended_reason, created_at)';
    // 0106: personal de tierra. Sin la migración, lo mismo sin esa columna.
    // 0139: externo sin app, encima de todo.
    let { data, error } = await sb.from('auxiliar_profiles').select(COLS.replace('airline_id, ', 'airline_id, ground_staff, external, '));
    if (error) ({ data, error } = await sb.from('auxiliar_profiles').select(COLS.replace('airline_id, ', 'airline_id, ground_staff, ')));
    if (error) ({ data, error } = await sb.from('auxiliar_profiles').select(COLS));
    // Sin 0081 no hay motivo de suspensión: se pide lo mismo sin esa columna.
    if (error) ({ data, error } = await sb.from('auxiliar_profiles')
      .select(COLS.replace(', suspended_reason', '')));
    // Si 0075 no estuviera aplicada, se cae a lo que había antes: sin aerolínea
    // ni antigüedad ni segunda unidad, pero con el padrón visible.
    if (error) ({ data, error } = await sb.from('auxiliar_profiles')
      .select('id, profile_id, residence_unit, home_address, residence_id, residences!auxiliar_profiles_residence_id_fkey(id, name, sector), profiles(id, full_name, email, phone, is_active, deleted_at, created_at)'));
    if (error) throw error;
    // Los eliminados también vienen (13-oct-2026), marcados: Tripulantes los
    // muestra solo en su filtro «Eliminados», para poder restaurarlos.
    return (data || [])
      .filter(a => a.profiles)
      .map(a => ({
        id: a.id, profileId: a.profile_id,
        deleted: !!a.profiles.deleted_at,
        name: a.profiles?.full_name || '—',
        email: a.profiles?.email || '',
        phone: a.profiles?.phone || '',
        active: a.profiles?.is_active !== false,
        suspendedReason: a.profiles?.suspended_reason || '',
        createdAt: a.profiles?.created_at || null,
        joinedAt: a.joined_at || null,
        airlineId: a.airline_id || null,
        airline: a.airlines?.name || '',
        groundStaff: a.ground_staff === true,
        external: a.external === true,   // 0139: sin app (lo cargó el jefe)
        res1: a.residences ? { name: a.residences.name, sector: a.residences.sector } : null,
        unit1: a.residence_unit || '',
        res2: a.res2 ? { name: a.res2.name, sector: a.res2.sector } : null,
        unit2: a.residence_unit_2 || '',
        homeAddress: a.home_address || '',
      }))
      .sort((x, y) => x.name.localeCompare(y.name, 'es'));
  }

  // La corrección de antigüedad de los que ya llevaban tiempo con Rendio. El
  // trigger guard_auxiliar_joined_at() solo la deja pasar si quien llama es
  // admin: acá no hay que comprobar nada, la base lo hace.
  async function setAuxiliarJoinedAt(auxProfileId, isoDate) {
    const { error } = await sb.from('auxiliar_profiles')
      .update({ joined_at: isoDate || null }).eq('id', auxProfileId);
    if (error) throw error;
    return true;
  }

  // --- Catálogo de aerolíneas (lo administra el jefe, sin desplegar código) ---
  async function listAirlines(includeInactive) {
    let q = sb.from('airlines').select('id, name, iata_code, sort_order, is_active')
      .order('sort_order').order('name');
    if (!includeInactive) q = q.eq('is_active', true);
    const { data, error } = await q;
    if (error) return [];
    return data || [];
  }
  async function createAirline({ name, code }) {
    // `state` es un const de core.js (no vive en window): se lee con guarda,
    // igual que en auxiliar.js, para no reventar si el módulo aún no cargó.
    let org = (typeof state !== 'undefined' && state.profile) ? state.profile.organization_id : null;
    if (!org) org = (await getCurrentProfile())?.organization_id;
    if (!org) throw new Error('No pudimos determinar la organización');
    const { error } = await sb.from('airlines').insert({
      organization_id: org, name: (name || '').trim(),
      iata_code: (code || '').trim() || null, sort_order: 100,
    });
    if (error) throw error;
    return true;
  }
  async function setAirlineActive(id, active) {
    const { error } = await sb.from('airlines').update({ is_active: !!active }).eq('id', id);
    if (error) throw error;
    return true;
  }

  async function listDrivers() {
    const sel = cols => sb.from('profiles').select(cols)
      .eq('role', 'driver').is('deleted_at', null).order('full_name');
    // Fallback en capas: 0012 (priority) y 0013 (can_coordinate) podrían no
    // estar aplicadas todavía. Conserva priority si solo falta can_coordinate.
    // phone (0001): lo usa Asignación v2 para el botón de llamar al conductor.
    let { data, error } = await sel('id, full_name, email, phone, role, is_active, priority, can_coordinate');
    if (error) ({ data, error } = await sel('id, full_name, email, phone, role, is_active, priority'));
    if (error) ({ data, error } = await sel('id, full_name, email, role, is_active'));
    if (error) throw error;
    return (data || []).filter(p => p.is_active !== false)
      .map(p => ({
        id: p.id, name: p.full_name, email: p.email, phone: p.phone || '',
        priority: p.priority || 1,
        can_coordinate: p.can_coordinate === true,
      }));
  }

  async function setDriverPriority(profileId, value) {
    const v = Math.min(4, Math.max(1, parseInt(value, 10) || 1));
    const { error } = await sb
      .from('profiles')
      .update({ priority: v })
      .eq('id', profileId);
    if (error) throw error;
  }

  async function setDriverCanCoordinate(profileId, value) {
    const { error } = await sb
      .from('profiles')
      .update({ can_coordinate: value })
      .eq('id', profileId);
    if (error) throw error;
  }

  // Crea un conductor nuevo vía Edge Function (requiere sesión admin activa).
  // Devuelve { id, email, full_name, priority, can_coordinate } o lanza Error.
  async function createDriver({ email, password, full_name, phone, priority = 1, can_coordinate = false }) {
    const { data, error } = await sb.functions.invoke('create-driver', {
      // La Edge Function ya aceptaba `phone` (y lo valida) desde siempre; era el
      // formulario el que nunca lo mandaba, y por eso profiles.phone quedó vacío.
      body: { email, password, full_name, phone: phone || null, priority, can_coordinate },
    });
    if (error) {
      // sb.functions.invoke envuelve el body de error en `error.context.body` si la
      // function respondió con status no-2xx. Intentamos extraer el mensaje real.
      let msg = error.message || 'Error desconocido';
      try {
        const ctx = error.context;
        if (ctx) {
          if (typeof ctx.body === 'string') {
            const parsed = JSON.parse(ctx.body);
            if (parsed?.error) msg = parsed.error;
          } else if (ctx.body?.error) {
            msg = ctx.body.error;
          } else if (typeof ctx.json === 'function') {
            const j = await ctx.json();
            if (j?.error) msg = j.error;
          }
        }
      } catch { /* deja msg original */ }
      throw new Error(msg);
    }
    if (data?.error) throw new Error(data.error);
    return data;
  }

  // Por defecto solo los activos (así lo usan el shell y los avisos). Personal
  // pide includeInactive: un jefe inactivo desaparecía de la lista y nadie podía
  // reactivarlo.
  async function listAdmins({ includeInactive = false } = {}) {
    const sel = (cols) => sb.from('profiles').select(cols)
      .eq('role', 'admin').is('deleted_at', null).order('full_name');
    // Cascada: 0063 (receives_ops_alerts) y 0011 (is_coordinator) pueden no
    // estar aplicadas todavía.
    let { data, error } = await sel('id, full_name, email, role, is_active, is_coordinator, receives_ops_alerts');
    if (error) ({ data, error } = await sel('id, full_name, email, role, is_active, is_coordinator'));
    if (error) ({ data, error } = await sel('id, full_name, email, role, is_active'));
    if (error) throw error;
    return (data || [])
      .filter(p => includeInactive || p.is_active !== false)
      .map(p => ({ ...p, is_coordinator: p.is_coordinator !== false, receives_ops_alerts: p.receives_ops_alerts === true }));
  }

  // Quién recibe los avisos de eventualidades en el celular. Si nadie queda
  // marcado, la base (ops_alert_recipients, 0066) avisa a todos los admins: la
  // operación no se puede quedar muda por un olvido.
  async function setOpsAlerts(profileId, on) {
    const { error } = await sb.from('profiles')
      .update({ receives_ops_alerts: !!on }).eq('id', profileId);
    if (error) throw error;
  }

  // ==========================================================================
  // Usuarios (0081): el jefe edita, restablece y suspende; cada quien cambia
  // su contraseña. Todo pasa por funciones de la base porque tocan también la
  // cuenta de acceso (auth.users) y dejan bitácora.
  // ==========================================================================

  // La ficha completa para el formulario "Editar datos".
  async function getProfileForEdit(profileId) {
    const { data: p, error } = await sb.from('profiles')
      .select('id, full_name, email, phone, role, document_id, home_base, is_active, deleted_at')
      .eq('id', profileId).single();
    if (error) throw error;
    let driver = null, aux = null;
    if (p.role === 'driver') {
      const r = await sb.from('driver_profiles')
        .select('license_number, license_expires_at, eps_provider, eps_expires_at, arl_provider, arl_expires_at')
        .eq('profile_id', profileId).maybeSingle();
      driver = r.data || {};
    } else if (p.role === 'auxiliar') {
      // Con el punto de recogida (0114): el jefe cambia conjunto, apartamento y
      // segunda unidad desde el mismo formulario. La dirección propia viene solo
      // para saber si puede quedar sin conjunto.
      const r = await sb.from('auxiliar_profiles')
        .select('airline_id, residence_id, residence_unit, residence_id_2, residence_unit_2, home_address, home_latitude, home_longitude')
        .eq('profile_id', profileId).maybeSingle();
      aux = r.data || {};
    }
    return { ...p, driver, aux };
  }

  // Los eliminados, para poder restaurarlos (conductores y jefes).
  async function listDeletedProfiles() {
    const { data, error } = await sb.from('profiles')
      .select('id, full_name, email, role, deleted_at')
      .not('deleted_at', 'is', null).in('role', ['driver', 'admin'])
      .order('deleted_at', { ascending: false });
    if (error) throw error;
    return data || [];
  }

  async function rpcOrThrow(fn, args) {
    const { error } = await sb.rpc(fn, args);
    if (error) throw new Error(error.message);
  }
  const adminUpdateProfile = (profileId, changes) => rpcOrThrow('admin_update_profile', { p_id: profileId, p_data: changes });
  const adminSetEmail = (profileId, email) => rpcOrThrow('admin_set_email', { p_id: profileId, p_email: email });
  const adminSetPassword = (profileId, password, forceChange = true) =>
    rpcOrThrow('admin_set_password', { p_id: profileId, p_password: password, p_force_change: !!forceChange });
  // status: 'active' | 'suspended' | 'deleted'
  const adminSetStatus = (profileId, status, reason) =>
    rpcOrThrow('admin_set_status', { p_id: profileId, p_status: status, p_reason: reason || null });
  const adminSetRole = (profileId, role) => rpcOrThrow('admin_set_role', { p_id: profileId, p_role: role });
  const changeMyPassword = (current, next) => rpcOrThrow('change_my_password', { p_current: current, p_new: next });

  async function setAdminCoordinator(profileId, value) {
    const { error } = await sb
      .from('profiles')
      .update({ is_coordinator: value })
      .eq('id', profileId);
    if (error) throw error;
  }

  // Conductores no borrados (activos + suspendidos) — para el módulo Personal.
  async function listAllDriversForAdmin() {
    const sel = cols => sb.from('profiles').select(cols)
      .eq('role', 'driver').is('deleted_at', null).order('full_name');
    let { data, error } = await sel('id, full_name, email, role, is_active, can_coordinate, suspended_reason');
    if (error) ({ data, error } = await sel('id, full_name, email, role, is_active, can_coordinate')); // 0081 sin aplicar
    if (error) ({ data, error } = await sel('id, full_name, email, role, is_active')); // 0013 sin aplicar
    if (error) throw error;
    return (data || []).map(p => ({
      id: p.id, name: p.full_name, email: p.email,
      active: p.is_active !== false,
      can_coordinate: p.can_coordinate === true,
      suspendedReason: p.suspended_reason || '',
    }));
  }

  // Conductores que SÍ guardaron disponibilidad para esa semana (≥1 fila).
  // Si no llenaron y ya pasó el corte del sábado → quedan fuera del generador.
  async function listSubmittedDriverIds(weekStart) {
    const { data, error } = await sb
      .from('driver_availability')
      .select('profile_id')
      .eq('week_start_date', weekStart);
    if (error) throw error;
    return new Set((data || []).map(r => r.profile_id));
  }

  async function setProfileActive(profileId, active) {
    const { error } = await sb
      .from('profiles')
      .update({ is_active: active })
      .eq('id', profileId);
    if (error) throw error;
  }

  // Restaurar sin 0081: vuelve activo Y le quita la marca de eliminado.
  async function undeleteProfile(profileId) {
    const { error } = await sb.from('profiles').update({ deleted_at: null, is_active: true }).eq('id', profileId);
    if (error) throw error;
  }

  async function softDeleteProfile(profileId) {
    const { error } = await sb
      .from('profiles')
      .update({ deleted_at: new Date().toISOString(), is_active: false })
      .eq('id', profileId);
    if (error) throw error;
  }

  // Semilla de la semana. Desde el rediseño 2026-08-16 una jornada sin fila en
  // driver_availability es 'unset' (Sin marcar), NO 'available': el conductor que
  // no marcó no entra a la programación y la consolidada lo muestra en gris.
  function toAvailMap(rows, drivers) {
    const map = {};
    drivers.forEach(d => {
      map[d.id] = {};
      Scheduler.DAYS.forEach(day => {
        map[d.id][day] = { am: 'unset', pm: 'unset', am_reason: null, pm_reason: null, shift_pref: 'any' };
      });
    });
    rows.forEach(r => {
      const day = Scheduler.DAYS[r.day_of_week];
      if (!day) return;
      map[r.profile_id] = map[r.profile_id] || {};
      map[r.profile_id][day] = {
        am: r.am_state, pm: r.pm_state,
        am_reason: r.am_reason || null, pm_reason: r.pm_reason || null,
        shift_pref: r.shift_pref || 'any',
      };
    });
    return map;
  }

  async function getWeeklyAvailability(weekStart, drivers) {
    // Fallback en capas: si 0015 (shift_pref) aún no aplicada, lee sin esa col.
    const selAvail = cols => sb.from('driver_availability').select(cols).eq('week_start_date', weekStart);
    let { data: availData, error: availErr } = await selAvail('profile_id, day_of_week, am_state, pm_state, am_reason, pm_reason, shift_pref');
    if (availErr) ({ data: availData, error: availErr } = await selAvail('profile_id, day_of_week, am_state, pm_state, am_reason, pm_reason'));
    if (availErr) throw availErr;
    const approvalsRes = await sb.from('approval_requests')
      .select('id, profile_id, day_of_week, shift, kind, state, reason, admin_note')
      .eq('week_start_date', weekStart);
    if (approvalsRes.error) throw approvalsRes.error;
    const map = toAvailMap(availData || [], drivers);
    (approvalsRes.data || []).forEach(a => {
      const day = Scheduler.DAYS[a.day_of_week];
      if (!day || !map[a.profile_id]) return;
      map[a.profile_id][day][`${a.shift}_request`] = a;
    });
    return map;
  }

  async function getMyWeeklyAvailability(profileId, weekStart) {
    const selOwn = cols => sb.from('driver_availability').select(cols)
      .eq('profile_id', profileId).eq('week_start_date', weekStart);
    let { data: availData, error: availErr } = await selOwn('day_of_week, am_state, pm_state, am_reason, pm_reason, shift_pref');
    if (availErr) ({ data: availData, error: availErr } = await selOwn('day_of_week, am_state, pm_state, am_reason, pm_reason'));
    if (availErr) throw availErr;
    const approvalsRes = await sb.from('approval_requests')
      .select('id, day_of_week, shift, kind, state, reason, admin_note')
      .eq('profile_id', profileId)
      .eq('week_start_date', weekStart);
    if (approvalsRes.error) throw approvalsRes.error;
    const own = {};
    Scheduler.DAYS.forEach(d => {
      own[d] = { am: 'unset', pm: 'unset', am_reason: null, pm_reason: null, shift_pref: 'any', am_request: null, pm_request: null };
    });
    (availData || []).forEach(r => {
      const day = Scheduler.DAYS[r.day_of_week];
      if (day) {
        own[day].am = r.am_state;
        own[day].pm = r.pm_state;
        own[day].am_reason = r.am_reason;
        own[day].pm_reason = r.pm_reason;
        own[day].shift_pref = r.shift_pref || 'any';
      }
    });
    (approvalsRes.data || []).forEach(a => {
      const day = Scheduler.DAYS[a.day_of_week];
      if (day) own[day][`${a.shift}_request`] = a;
    });
    return own;
  }

  async function upsertAvailabilityRow({ profileId, weekStart, day, am, pm, am_reason, pm_reason, shift_pref }) {
    const dayIdx = Scheduler.DAY_INDEX[day];
    const base = {
      profile_id: profileId,
      week_start_date: weekStart,
      day_of_week: dayIdx,
      am_state: am,
      pm_state: pm,
      am_reason: am === 'unavailable' ? am_reason : null,
      pm_reason: pm === 'unavailable' ? pm_reason : null,
      shift_pref: shift_pref || 'any',
    };
    let { error } = await sb.from('driver_availability')
      .upsert(base, { onConflict: 'profile_id,week_start_date,day_of_week' });
    // «Puedo doblar» ('both') necesita 0082. Sin ella, el reintento de abajo lo
    // botaría callado: mejor decirlo.
    if (error && /shift_pref_check/.test(error.message || '')) throw new Error('«Puedo doblar» todavía no está activado en la base (falta la migración 0082).');
    if (error) {
      // Fallback si 0015 no aplicada: re-intentar sin shift_pref.
      const { shift_pref: _ignore, ...withoutPref } = base;
      ({ error } = await sb.from('driver_availability')
        .upsert(withoutPref, { onConflict: 'profile_id,week_start_date,day_of_week' }));
    }
    if (error) throw error;
  }

  async function saveDriverWeekAvailability(profileId, weekStart, ownMap) {
    const rows = Scheduler.DAYS.map((day, idx) => {
      const row = ownMap[day] || { am: 'unset', pm: 'unset' };
      return {
        profile_id: profileId,
        week_start_date: weekStart,
        day_of_week: idx,
        am_state: row.am || 'unset',
        pm_state: row.pm || 'unset',
        am_reason: row.am === 'unavailable' ? (row.am_reason || null) : null,
        pm_reason: row.pm === 'unavailable' ? (row.pm_reason || null) : null,
        shift_pref: row.shift_pref || 'any',
      };
    });
    let { error } = await sb.from('driver_availability')
      .upsert(rows, { onConflict: 'profile_id,week_start_date,day_of_week' });
    // Sin 0082 la base no acepta «Puedo doblar» ('both'): se guarda la semana
    // igual, sin esa marca, y se le avisa al que llama para que lo diga.
    let dobleSinGuardar = false;
    if (error && /shift_pref_check/.test(error.message || '')) {
      dobleSinGuardar = true;
      ({ error } = await sb.from('driver_availability')
        .upsert(rows.map(r => (r.shift_pref === 'both' ? { ...r, shift_pref: 'any' } : r)), { onConflict: 'profile_id,week_start_date,day_of_week' }));
    }
    if (error) {
      // Fallback si 0015 no aplicada: re-intentar sin shift_pref.
      const rowsNoPref = rows.map(({ shift_pref, ...rest }) => rest);
      ({ error } = await sb.from('driver_availability')
        .upsert(rowsNoPref, { onConflict: 'profile_id,week_start_date,day_of_week' }));
    }
    if (error) throw error;
    return { dobleSinGuardar };
  }

  // -------------------- Approval requests --------------------

  async function listMyApprovalRequests(profileId, weekStart) {
    const { data, error } = await sb
      .from('approval_requests')
      .select('id, day_of_week, shift, kind, reason, state, admin_note, resolved_at')
      .eq('profile_id', profileId)
      .eq('week_start_date', weekStart)
      .order('day_of_week');
    if (error) throw error;
    return data || [];
  }

  async function listPendingApprovals(weekStart) {
    const { data, error } = await sb
      .from('approval_requests')
      .select('id, profile_id, week_start_date, day_of_week, shift, kind, reason, state, admin_note, resolved_at, created_at')
      .eq('week_start_date', weekStart)
      .order('day_of_week')
      .order('shift');
    if (error) throw error;
    return data || [];
  }

  async function resolveApproval(id, decision, adminNote) {
    const { error } = await sb
      .from('approval_requests')
      .update({
        state: decision,
        admin_note: adminNote || null,
        resolved_at: new Date().toISOString(),
      })
      .eq('id', id);
    if (error) throw error;
  }

  async function runAutoResolve() {
    const { data, error } = await sb.rpc('auto_resolve_weekend_singletons');
    if (error) throw error;
    return data;
  }

  // -------------------- Strikes & suspensiones (Fase 2) --------------------

  // Historial de strikes de un conductor (más reciente primero).
  //
  // Aquí NO se filtra por mes, a propósito: esto es el historial COMPLETO, el
  // sitio donde el conductor ve todo lo que le han puesto desde que entró. Por
  // eso viaja también `period_start` (0077): con él la pantalla puede decir de
  // qué mes es cada strike y marcar como EXPIRADO el que ya no pesa —uno de un
  // mes anterior que no está ni anulado ni consumido—, en vez de mostrarlo
  // igualito a los de este mes y dejar al conductor creyendo que carga cuatro
  // cuando en realidad entró al mes nuevo limpio.
  async function listDriverStrikes(profileId) {
    const BASE = 'id, profile_id, reason, week_start_date, created_by, voided_at, voided_by, consumed_at, created_at';
    const q = cols => sb
      .from('driver_strikes')
      .select(cols)
      .eq('profile_id', profileId)
      .order('created_at', { ascending: false });
    // Escalón de degradación (0077), del mismo talante que los de getSettings:
    // si esto se despliega antes de que corra la migración, la columna no
    // existe y el select entero revienta; el conductor se quedaría sin
    // historial por culpa de una etiqueta. Sin ella se trae lo de siempre y la
    // pantalla simplemente no podrá hablar de meses.
    let { data, error } = await q(BASE + ', period_start');
    if (error) ({ data, error } = await q(BASE));
    if (error) throw error;
    return data || [];
  }

  // Conteo de strikes ACTIVOS (no anulados, no consumidos) DEL MES EN CURSO.
  // Devuelve Map profile_id -> count, para pintar badges en la lista de Personal.
  //
  // OJO CON ESTO, que es más de lo que parece: este `.eq('period_start', ...)`
  // ES el reinicio mensual entero. No hay cron, ni trigger, ni job nocturno que
  // "expire" nada al cambiar el mes. Un strike de agosto se queda vivo en la
  // tabla para siempre (voided_at y consumed_at en null) y deja de contar SOLO
  // porque el 1º de septiembre ya no cae dentro de este filtro. Quien quite
  // esta línea no está relajando un filtro: está apagando el reinicio y
  // devolviendo el contador a como estaba antes de 0077, cuando esta consulta
  // sumaba TODO lo vivo desde el principio de los tiempos y week_start_date era
  // apenas una etiqueta que nadie filtraba. O sea: el reinicio no se está
  // migrando de semanal a mensual, se está estrenando.
  //
  // El mes sale de Scheduler.monthStartISO() y no de strikePeriod() de core.js
  // aunque hagan lo mismo: en index.html va scheduler.js, luego api.js y core.js
  // mucho después, así que aquí strikePeriod ni existe.
  async function getActiveStrikeCounts() {
    const vivos = () => sb
      .from('driver_strikes')
      .select('profile_id')
      .is('voided_at', null)
      .is('consumed_at', null);
    // Escalón de degradación (0077): sin la columna el filtro revienta, y como
    // Personal llama esto con un `.catch(() => new Map())` encima, la lista
    // pintaría CERO strikes a todo el mundo —un conductor con dos encima se
    // vería limpio, que es bastante peor que no reiniciar—. Sin migración se
    // cuenta como toda la vida: todo lo que esté vivo.
    let { data, error } = await vivos().eq('period_start', Scheduler.monthStartISO());
    // El reintento va CON CONDICIÓN, y esto importa: a ciegas, cualquier fallo
    // (una RLS, un corte de red) caería al conteo HISTÓRICO y lo pintaría como
    // si fuera el del mes. El badge diría 3 donde va 1 y nadie se enteraría,
    // porque no hay error que mostrar. Solo se degrada cuando la queja es por
    // ESTA columna, o sea cuando de verdad falta la migración.
    if (error && /period_start/i.test((error.message || '') + ' ' + (error.details || ''))) {
      ({ data, error } = await vivos());
    }
    if (error) throw error;
    const m = new Map();
    (data || []).forEach(r => m.set(r.profile_id, (m.get(r.profile_id) || 0) + 1));
    return m;
  }

  // Registra un strike. La auto-suspensión (al llegar al límite) la dispara el
  // trigger en BD.
  //
  // El MES del strike NO viaja desde aquí: lo pone el default de la columna
  // period_start (0077), que corre con el reloj del SERVIDOR en hora de Bogotá.
  // Mandarlo desde el navegador sería colgar la disciplina de la operación del
  // reloj del computador del admin: basta que lo tenga corrido, o que alguien
  // abra la consola desde otra zona horaria, para que un strike del 30 de
  // septiembre entre contado como de octubre. El servidor es el único que sabe
  // de verdad qué día es.
  //
  // De paso, no nombrar la columna hace que este insert funcione igual antes y
  // después de la migración, así que no necesita escalón de degradación: si la
  // columna todavía no existe el insert entra igual, y la propia 0077 les pone
  // después el mes de su created_at.
  //
  // week_start_date sí se manda y sigue igual que siempre: la SUSPENSIÓN sigue
  // siendo semanal, y esa sí es la semana que el admin tiene en pantalla.
  async function addStrike({ profileId, reason, weekStart, createdBy }) {
    const row = { profile_id: profileId, reason: (reason || '').trim(), created_by: createdBy || null };
    if (weekStart) row.week_start_date = weekStart;
    const { data, error } = await sb.from('driver_strikes').insert(row).select().single();
    if (error) throw error;
    return data;
  }

  // Anula un strike (no cuenta; queda en historial).
  async function voidStrike(id, voidedBy) {
    const { error } = await sb
      .from('driver_strikes')
      .update({ voided_at: new Date().toISOString(), voided_by: voidedBy || null })
      .eq('id', id);
    if (error) throw error;
  }

  // Suspensiones VIGENTES (no levantadas) de una semana. Map profile_id -> row.
  async function getWeekSuspensions(weekStart) {
    const { data, error } = await sb
      .from('driver_suspensions')
      .select('id, profile_id, week_start_date, reason, source, lifted_at, created_at')
      .eq('week_start_date', weekStart)
      .is('lifted_at', null);
    if (error) throw error;
    const m = new Map();
    (data || []).forEach(r => m.set(r.profile_id, r));
    return m;
  }

  // ¿El conductor está suspendido esa semana? Devuelve la fila o null.
  async function getMyWeekSuspension(profileId, weekStart) {
    const { data, error } = await sb
      .from('driver_suspensions')
      .select('id, week_start_date, reason, source, lifted_at')
      .eq('profile_id', profileId)
      .eq('week_start_date', weekStart)
      .is('lifted_at', null)
      .maybeSingle();
    if (error) throw error;
    return data;
  }

  // Suspensión manual de una semana (admin).
  async function addManualSuspension({ profileId, weekStart, reason, createdBy }) {
    const { error } = await sb.from('driver_suspensions').upsert({
      profile_id: profileId, week_start_date: weekStart,
      reason: reason || null, source: 'manual', created_by: createdBy || null,
      lifted_at: null, lifted_by: null,
    }, { onConflict: 'profile_id,week_start_date' });
    if (error) throw error;
  }

  // Levanta (cancela) una suspensión de esa semana.
  async function liftSuspension(id, liftedBy) {
    const { error } = await sb
      .from('driver_suspensions')
      .update({ lifted_at: new Date().toISOString(), lifted_by: liftedBy || null })
      .eq('id', id);
    if (error) throw error;
  }

  // -------------------- Web Push (Fase 5) --------------------

  async function savePushSubscription({ profileId, endpoint, p256dh, auth, userAgent }) {
    const { error } = await sb.from('push_subscriptions').upsert({
      profile_id: profileId, endpoint, p256dh, auth, user_agent: userAgent || null,
    }, { onConflict: 'endpoint' });
    if (error) throw error;
  }

  // 26-dic-2026: ¿la base todavía tiene ESTE celular? true | false | null (no se pudo
  // saber: sin señal). Los avisos la borran cuando el servicio la da por vencida.
  // Con la sesión caída la base responde «no hay» sin dar error (RLS): antes de decir
  // que no está se confirma que sí nos está viendo, o se botaría una suscripción buena.
  async function hasPushSubscription(endpoint) {
    try {
      const { data, error } = await sb.from('push_subscriptions').select('id').eq('endpoint', endpoint).limit(1);
      if (error || !Array.isArray(data)) return null;
      if (data.length) return true;
      const session = await getSession();
      if (!session || !session.user) return null;
      const { data: yo, error: e2 } = await sb.from('profiles').select('id').eq('id', session.user.id).limit(1);
      return e2 || !Array.isArray(yo) || !yo.length ? null : false;
    } catch (_) { return null; }
  }

  async function deletePushSubscription(endpoint) {
    const { error } = await sb.from('push_subscriptions').delete().eq('endpoint', endpoint);
    if (error) throw error;
  }

  // Cuántos dispositivos tiene cada persona con las notificaciones activas, y
  // cuándo se tocó la última suscripción. Lo usa Personal: que un jefe esté
  // marcado con 🔔 no sirve de nada si su celular nunca las activó. La RLS de
  // 0021 ya le deja leerlas al admin; no hace falta migración.
  async function pushDevicesByProfile(profileIds) {
    const ids = (profileIds || []).filter(Boolean);
    const out = new Map();
    if (!ids.length) return out;
    const { data, error } = await sb.from('push_subscriptions')
      .select('profile_id, updated_at').in('profile_id', ids);
    if (error) throw error;
    (data || []).forEach(r => {
      const cur = out.get(r.profile_id) || { n: 0, last: null };
      cur.n += 1;
      if (!cur.last || r.updated_at > cur.last) cur.last = r.updated_at;
      out.set(r.profile_id, cur);
    });
    return out;
  }

  // Dispara notificaciones vía Edge Function (best-effort: si no está desplegada,
  // el caller ignora el error). profileIds: array de destinatarios.
  async function sendPush({ profileIds, title, body, url }) {
    const { data, error } = await sb.functions.invoke('send-push', {
      body: { profileIds, title, body, url },
    });
    if (error) throw error;
    return data;
  }

  // -------------------- Reglas / parametrización (Fase 4) --------------------

  // Todas las reglas (descansos fijos) de todos los conductores.
  async function listDriverRules() {
    const { data, error } = await sb
      .from('driver_rules')
      .select('id, profile_id, day_of_week, shift, note')
      .order('profile_id');
    if (error) throw error;
    return data || [];
  }

  // Convierte las filas a { profileId: Set('day-shift') } usando claves de día
  // ('mon'..'sun') para que calce con Scheduler.ruleBlocked.
  function rulesToMap(rows) {
    const DAYS = Scheduler.DAYS;
    const map = {};
    (rows || []).forEach(r => {
      const dayKey = DAYS[r.day_of_week];
      if (!dayKey) return;
      (map[r.profile_id] = map[r.profile_id] || new Set()).add(`${dayKey}-${r.shift}`);
    });
    return map;
  }

  async function addDriverRule({ profileId, dayOfWeek, shift, note, createdBy }) {
    const { error } = await sb.from('driver_rules').upsert({
      profile_id: profileId, day_of_week: dayOfWeek, shift, note: note || null, created_by: createdBy || null,
    }, { onConflict: 'profile_id,day_of_week,shift' });
    if (error) throw error;
  }

  async function deleteDriverRule({ profileId, dayOfWeek, shift }) {
    const { error } = await sb.from('driver_rules')
      .delete()
      .eq('profile_id', profileId)
      .eq('day_of_week', dayOfWeek)
      .eq('shift', shift);
    if (error) throw error;
  }

  // -------------------- Shift swaps (Fase 3) --------------------

  // Swaps aceptados de una semana → se aplican como overlay al mostrar el horario.
  async function listAcceptedSwaps(weekStart) {
    const { data, error } = await sb
      .from('shift_swaps')
      .select('id, requester_id, target_id, from_day, from_shift, to_day, to_shift')
      .eq('week_start_date', weekStart)
      .eq('state', 'accepted');
    if (error) throw error;
    return data || [];
  }

  // Swaps donde el conductor está involucrado (como solicitante o destinatario).
  async function listMySwaps(profileId, weekStart) {
    const { data, error } = await sb
      .from('shift_swaps')
      .select('id, requester_id, target_id, week_start_date, from_day, from_shift, to_day, to_shift, note, decided_note, state, decided_at, created_at')
      .eq('week_start_date', weekStart)
      .or(`requester_id.eq.${profileId},target_id.eq.${profileId}`)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data || [];
  }

  async function createSwap({ requesterId, targetId, weekStart, fromDay, fromShift, toDay, toShift, note }) {
    const { data, error } = await sb.from('shift_swaps').insert({
      requester_id: requesterId, target_id: targetId, week_start_date: weekStart,
      from_day: fromDay, from_shift: fromShift, to_day: toDay, to_shift: toShift,
      note: note || null, state: 'pending',
    }).select().single();
    if (error) throw error;
    return data;
  }

  // B decide: 'accepted' | 'rejected'. A puede 'cancelled'.
  async function decideSwap(id, decision, decidedNote) {
    const { error } = await sb.from('shift_swaps').update({
      state: decision, decided_note: decidedNote || null, decided_at: new Date().toISOString(),
    }).eq('id', id);
    if (error) throw error;
  }

  async function getSchedule(weekStart) {
    const { data, error } = await sb
      .from('weekly_schedules')
      .select('id, week_start_date, data, published, created_by, updated_at')
      .eq('week_start_date', weekStart)
      .maybeSingle();
    if (error) throw error;
    return data;
  }

  async function saveSchedule(weekStart, data, { published = false, drivers = [] } = {}) {
    const names = {};
    drivers.forEach(d => { names[d.id] = d.name; });
    const payload = { ...data, _names: names };
    const { data: out, error } = await sb
      .from('weekly_schedules')
      .upsert({
        week_start_date: weekStart,
        data: payload,
        published,
      }, { onConflict: 'week_start_date' })
      .select()
      .single();
    if (error) throw error;
    return out;
  }

  // Quién trabaja por franja el día `day` (YYYY-MM-DD) según el horario PUBLICADO de
  // esa semana. Para rutas: solo se le puede asignar una vuelta a quien está en turno
  // a esa hora. Devuelve { am:[{id,n}], pm:[{id,n}], coordAm, coordPm } o null si no
  // hay horario publicado (el que llama decide el fallback, p.ej. mostrar todos).
  // opts.corta (Asignación): el horario de la semana sale de la caché corta; hoy y
  // ayer casi siempre son la misma semana, y era la misma consulta dos veces.
  async function listDriversOnShift(day, opts) {
    if (!day) return null;
    const weekStart = (window.Scheduler && Scheduler.startOfWeekISO)
      ? Scheduler.startOfWeekISO(day)
      : (() => { const d = new Date(day + 'T00:00:00'); const wd = d.getDay(); d.setDate(d.getDate() - wd + (wd === 0 ? -6 : 1)); d.setHours(0, 0, 0, 0); return d.toISOString().slice(0, 10); })();
    let sch = null;
    try { sch = await _siCorta(opts, 'horario:' + weekStart, () => getSchedule(weekStart)); } catch (e) { return null; }
    if (!sch || !sch.published || !sch.data) return null;
    const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
    const wd = new Date(day + 'T00:00:00').getDay();
    const cell = sch.data[DAYS[(wd + 6) % 7]] || {};
    const names = sch.data._names || {};
    const toDrv = (ids) => [...new Set((ids || []).filter(Boolean))].map(id => ({ id, n: names[id] || 'Conductor' }));
    return { am: toDrv(cell.morning), pm: toDrv(cell.afternoon), coordAm: toDrv(cell.coord_am), coordPm: toDrv(cell.coord_pm) };
  }

  // Horarios PUBLICADOS con week_start_date en [fromWeek, toWeek] (para Balance).
  async function listPublishedSchedules(fromWeekISO, toWeekISO) {
    const { data, error } = await sb
      .from('weekly_schedules')
      .select('week_start_date, data')
      .eq('published', true)
      .gte('week_start_date', fromWeekISO)
      .lte('week_start_date', toWeekISO)
      .order('week_start_date');
    if (error) throw error;
    return data || [];
  }

  async function deleteSchedule(weekStart) {
    const { error } = await sb
      .from('weekly_schedules')
      .delete()
      .eq('week_start_date', weekStart);
    if (error) throw error;
  }

  async function getSettings() {
    const sel = cols => sb.from('app_settings').select(cols).eq('id', 'singleton').maybeSingle();
    // Fallback en cascada: de más completo a más básico, así el código tolera
    // migraciones no aplicadas (0014 reopen_*, 0025 coord_slots/shift_hours, 0027 auto_close_hours).
    // Los parámetros de ruteo NO se estaban seleccionando: el tablero leía
    // state.settings.route_* y siempre le daba undefined, así que caía a los
    // valores fijos del código y "configurable desde Ajustes" era mentira.
    const ROUTE_COLS = ', route_service_min, route_airport_buffer_min, route_traffic_factor, route_turnaround_min, route_deplane_min, route_depart_cushion_min, route_merge_window_min, route_default_capacity, route_airport_leg_min, route_margin_tight_min';
    // 0058: desembarque por aerolínea. Escalón propio de la cascada — si la
    // migración no está, se cae a ROUTE_COLS y el modelo usa route_deplane_min.
    const DEPLANE_COLS = ', route_deplane_av_nac_min, route_deplane_av_int_min, route_deplane_js_nac_min, route_deplane_js_int_min, route_deplane_wingo_min';
    // 0060: factor propio del tramo a/desde MDE. Escalón propio también — sin la
    // migración se cae al escalón de arriba y AIRPORT_FACTOR queda en 1, que es
    // exactamente el comportamiento anterior.
    const AIRPORT_COLS = ', route_airport_factor';
    // 0061: techo de espera del primero recogido. Escalón propio, mismo motivo.
    const WAIT_COLS = ', route_max_wait_min, route_max_wait_peak_min';
    // 0062: corrimiento de domingos y festivos ("no sacarlos tan temprano").
    const HOLIDAY_COLS = ', route_holiday_shift_min';
    // 0069/0070: traslado privado (tarifa, cuál vehículo es la camioneta, el
    // interruptor y la ventana que aparta la camioneta).
    const PRIV_COLS = ', aux_private_price_cop, aux_private_vehicle_id, aux_private_enabled, aux_private_block_min';
    // 0071: colchón que trae adentro su tabla de zona y que no es tiempo de
    // manejo. Escalón propio: sin la migración queda ausente y el solver usa la
    // tabla completa, o sea el comportamiento anterior.
    const CUSHION_COLS = ', route_zone_cushion_min';
    // 0074: cómo despacha Julián — cuántos carros planea el tablero, el rescate
    // ("adelantar antes de dejar sin carro") con su tope de madrugada, y llenar
    // un carro antes de sacar el siguiente. Escalón propio: sin la migración el
    // solver usa sus defaults y el tablero sigue planeando 2 carros.
    const JULIAN_COLS = ', route_cars_count, route_rescue_early, route_rescue_max_early_min, route_car_priority'
      + ', route_sweep_tol_min, route_sweep_slack_pct, route_max_early_min';
    const BASE_COLS = 'morning_label, afternoon_label, morning_slots, afternoon_slots, reopen_week_start, reopen_until, coord_slots, shift_hours, auto_close_hours, reservation_idle_minutes, strike_limit, fast_start_enabled, fast_start_from_hour, fast_start_to_hour, inspection_grace_minutes, aux_wait_minutes, aux_min_lead_hours';
    const CONFIRMADO = BASE_COLS + ROUTE_COLS + DEPLANE_COLS + AIRPORT_COLS + WAIT_COLS + HOLIDAY_COLS;
    // 0088/0091 (rediseño del tripulante): teléfono y horario de Coordinación, y
    // el interruptor de Rendio Points. Escalón propio: sin esas migraciones se
    // cae al de siempre y quedan undefined (Coordinación sin teléfono, Puntos apagado).
    const AUX_RX_COLS = ', ops_contact_phone, ops_contact_hours, aux_points_enabled';
    // 0082: el descanso después de una doble. Si no está, se asume 24 h.
    // 0096: días que se guardan las fotos de inspección. Escalón propio ARRIBA de
    // todo: sin la migración se cae exactamente al escalón de antes y la columna
    // queda ausente — Ajustes lo nota (`'photo_retention_days' in S`) y apaga el campo.
    const RET_COLS = ', photo_retention_days';
    // 0105: plazo de la inspección diferida ('minutes' | 'shift_close'). Escalón
    // propio arriba de todo, mismo criterio que 0096: sin la migración queda
    // ausente, Ajustes apaga el campo y el conductor sigue con los minutos.
    const DEADLINE_COLS = ', fast_start_deadline';
    // 26-dic-2026: las dos que van SOLAS (abajo) salen a la vez que la grande: antes eran tres
    // consultas en fila (~1 s) en cada apertura de Asignación y al entrar a la app.
    const sola = (cols) => { let p; try { p = Promise.resolve(sel(cols)); } catch (e) { p = Promise.reject(e); } return p.then((r) => r || {}, () => ({})); };
    const pRef = sola('aux_referrals_enabled'), p58 = sola('despacho_activo, route_solver_v2, route_apoyo_car, route_buffer_flex_min, route_band_factors');
    // 0205: los interruptores de las pantallas nuevas. Solos y a la vez que los otros: sin la
    // migración quedan ausentes y la app sigue con las pantallas de siempre.
    const p205 = sola('asignacion_lista, operacion_nueva');
    let { data, error } = await sel(CONFIRMADO + PRIV_COLS + CUSHION_COLS + JULIAN_COLS + ', double_rest_hours' + AUX_RX_COLS + RET_COLS + DEADLINE_COLS);
    if (error) ({ data, error } = await sel(CONFIRMADO + PRIV_COLS + CUSHION_COLS + JULIAN_COLS + ', double_rest_hours' + AUX_RX_COLS + RET_COLS));
    // Si ese escalón sí pasó, lo único que faltaba era el plazo: no hay 0105.
    const bajoDelPlazo = !!error;
    if (error) ({ data, error } = await sel(CONFIRMADO + PRIV_COLS + CUSHION_COLS + JULIAN_COLS + ', double_rest_hours' + AUX_RX_COLS));
    if (error) ({ data, error } = await sel(CONFIRMADO + PRIV_COLS + CUSHION_COLS + JULIAN_COLS + ', double_rest_hours'));
    if (error) ({ data, error } = await sel(CONFIRMADO + PRIV_COLS + CUSHION_COLS + JULIAN_COLS));
    if (error) ({ data, error } = await sel(CONFIRMADO + PRIV_COLS + CUSHION_COLS));
    if (error) ({ data, error } = await sel(CONFIRMADO + PRIV_COLS));
    if (error) ({ data, error } = await sel(CONFIRMADO + CUSHION_COLS));
    if (error) ({ data, error } = await sel(BASE_COLS + ROUTE_COLS + DEPLANE_COLS + AIRPORT_COLS + WAIT_COLS + HOLIDAY_COLS));
    if (error) ({ data, error } = await sel(BASE_COLS + ROUTE_COLS + DEPLANE_COLS + AIRPORT_COLS + WAIT_COLS));
    if (error) ({ data, error } = await sel(BASE_COLS + ROUTE_COLS + DEPLANE_COLS + AIRPORT_COLS));
    if (error) ({ data, error } = await sel(BASE_COLS + ROUTE_COLS + DEPLANE_COLS));
    if (error) ({ data, error } = await sel(BASE_COLS + ROUTE_COLS));
    if (error) ({ data, error } = await sel(BASE_COLS));
    if (error) ({ data, error } = await sel('morning_label, afternoon_label, morning_slots, afternoon_slots, reopen_week_start, reopen_until, coord_slots, shift_hours, auto_close_hours, reservation_idle_minutes, strike_limit, fast_start_enabled, fast_start_from_hour, fast_start_to_hour, inspection_grace_minutes'));
    if (error) ({ data, error } = await sel('morning_label, afternoon_label, morning_slots, afternoon_slots, reopen_week_start, reopen_until, coord_slots, shift_hours, auto_close_hours, reservation_idle_minutes, strike_limit'));
    if (error) ({ data, error } = await sel('morning_label, afternoon_label, morning_slots, afternoon_slots, reopen_week_start, reopen_until, coord_slots, shift_hours, auto_close_hours'));
    if (error) ({ data, error } = await sel('morning_label, afternoon_label, morning_slots, afternoon_slots, reopen_week_start, reopen_until, coord_slots, shift_hours'));
    if (error) ({ data, error } = await sel('morning_label, afternoon_label, morning_slots, afternoon_slots, reopen_week_start, reopen_until'));
    if (error) ({ data, error } = await sel('morning_label, afternoon_label, morning_slots, afternoon_slots'));
    if (error) throw error;
    // EL PRIVADO DEJA DE SER REHÉN DE LAS COLUMNAS DE RUTAS.
    // PRIV_COLS solo se pide pegado a CONFIRMADO, que arrastra ~40 columnas de
    // otras diez migraciones. Si faltara UNA sola de ellas, la cascada bajaba a
    // un escalón sin `aux_private_*` y el privado salía apagado —con la fila
    // leída y `_loaded: true`, así que ni el aviso nuevo lo notaba—. Aquí se
    // piden SOLAS antes de darlas por apagadas: si esta consulta también falla,
    // entonces sí es que 0069/0070 no están aplicadas.
    if (data && !('aux_private_enabled' in data)) {
      const { data: priv } = await sel(PRIV_COLS.replace(/^,\s*/, ''));
      if (priv) Object.assign(data, priv);
    }
    // 0190: el interruptor de los referidos por escalera. Se pide SOLO, fuera de
    // la cascada: sin la migración esta consulta falla, la columna queda ausente
    // (referidos apagados) y nada más se entera.
    if (data && !('aux_referrals_enabled' in data)) {
      const { data: ref } = await pRef;
      if (ref) Object.assign(data, ref);
    }
    // 0158: despacho de llegadas y optimizador V2. Van SOLAS, no en la cascada: así
    // una base sin la migración (producción, mientras no se suba) no baja ningún
    // escalón, y una que sí la tiene no depende de las otras cuarenta columnas.
    // Sin esto el tablero nunca veía `despacho_activo` ni `route_solver_v2`: el
    // botón «Llegadas en espera» no salía y el optimizador nuevo no se encendía
    // aunque el ajuste estuviera puesto (prueba en dev del 11-nov).
    if (data) {
      const { data: d58 } = await p58;
      if (d58) Object.assign(data, d58);
    }
    if (data) {
      const { data: d205 } = await p205;
      if (d205) Object.assign(data, d205);
    }
    // Lo mismo con el plazo de la inspección (0105): que una columna ajena que
    // falte no devuelva a los minutos a un jefe que eligió «al cerrar el turno».
    // Solo si la cascada bajó más allá de 0096; si no, ya se sabe que no está.
    if (data && bajoDelPlazo && !('fast_start_deadline' in data)) {
      const { data: dl } = await sel(DEADLINE_COLS.replace(/^,\s*/, ''));
      if (dl) Object.assign(data, dl);
    }
    const base = { morning_label: '02:30 AM - 02:00 PM', afternoon_label: '02:00 PM - 01:30 AM', morning_slots: 2, afternoon_slots: 2, coord_slots: 1, shift_hours: 12, auto_close_hours: 14 };
    return {
      ...base, ...(data || {}),
      // ¿Vino la fila de verdad, o son los valores de arranque? La consulta NO
      // falla cuando la RLS no deja leer app_settings (`TO authenticated`):
      // responde cero filas, `data` queda en null y estos defaults se hacen
      // pasar por configuración real. Con eso, todo lo que arranca apagado
      // —el traslado privado, por ejemplo— desaparece de la pantalla sin que
      // nadie lo haya apagado. Quien pinte una opción configurable puede
      // preguntar por esta bandera antes de esconderla en silencio.
      _loaded: !!data,
      reopen_week_start: (data && data.reopen_week_start) || null,
      reopen_until: (data && data.reopen_until) || null,
      coord_slots: (data && data.coord_slots != null) ? data.coord_slots : 1,
      shift_hours: (data && data.shift_hours != null) ? data.shift_hours : 12,
      auto_close_hours: (data && data.auto_close_hours != null) ? data.auto_close_hours : 14,
      reservation_idle_minutes: (data && data.reservation_idle_minutes != null) ? data.reservation_idle_minutes : 60,
      strike_limit: (data && data.strike_limit != null) ? data.strike_limit : 3,
      fast_start_enabled: (data && data.fast_start_enabled != null) ? data.fast_start_enabled : true,
      fast_start_from_hour: (data && data.fast_start_from_hour != null) ? data.fast_start_from_hour : 12,
      fast_start_to_hour: (data && data.fast_start_to_hour != null) ? data.fast_start_to_hour : 16,
      inspection_grace_minutes: (data && data.inspection_grace_minutes != null) ? data.inspection_grace_minutes : 90,
      aux_wait_minutes: (data && data.aux_wait_minutes != null) ? data.aux_wait_minutes : 5,
      aux_min_lead_hours: (data && data.aux_min_lead_hours != null) ? data.aux_min_lead_hours : 6,
      // El privado arranca APAGADO: sin camioneta elegida ni tarifa confirmada,
      // el auxiliar no debe ver una opción que la operación no puede prestar.
      aux_private_enabled: (data && data.aux_private_enabled != null) ? data.aux_private_enabled : false,
      aux_private_price_cop: (data && data.aux_private_price_cop != null) ? data.aux_private_price_cop : null,
      aux_private_vehicle_id: (data && data.aux_private_vehicle_id) || null,
      // Cuánto queda apartada la camioneta alrededor de un privado. De aquí
      // sale el cupo: NO es route_turnaround_min, que vale 8 y es otra cosa (0070).
      aux_private_block_min: (data && data.aux_private_block_min != null) ? data.aux_private_block_min : 90,
    };
  }

  async function saveSettings(s) {
    const base = {
      morning_label: s.morning_label,
      afternoon_label: s.afternoon_label,
      morning_slots: s.morning_slots,
      afternoon_slots: s.afternoon_slots,
    };
    const upd = cols => sb.from('app_settings').update(cols).eq('id', 'singleton');
    // Intenta con las columnas nuevas; cae en cascada si la migración no está
    // (0050 aux_wait/aux_lead → 0037 reservation_idle/strike_limit → 0027 auto_close_hours → 0025 coord/shift → base).
    const full = { ...base, coord_slots: s.coord_slots, shift_hours: s.shift_hours, auto_close_hours: s.auto_close_hours, reservation_idle_minutes: s.reservation_idle_minutes, strike_limit: s.strike_limit, fast_start_enabled: s.fast_start_enabled, fast_start_from_hour: s.fast_start_from_hour, fast_start_to_hour: s.fast_start_to_hour, inspection_grace_minutes: s.inspection_grace_minutes };
    const conAux = { ...full, aux_wait_minutes: s.aux_wait_minutes, aux_min_lead_hours: s.aux_min_lead_hours };
    // 0056: parámetros del optimizador. Un escalón más de la cascada.
    const conRuta = { ...conAux,
      route_merge_window_min: s.route_merge_window_min, route_service_min: s.route_service_min,
      route_traffic_factor: s.route_traffic_factor, route_airport_buffer_min: s.route_airport_buffer_min };
    // 0058: desembarque por aerolínea.
    const conDeplane = { ...conRuta,
      route_deplane_av_nac_min: s.route_deplane_av_nac_min, route_deplane_av_int_min: s.route_deplane_av_int_min,
      route_deplane_js_nac_min: s.route_deplane_js_nac_min, route_deplane_js_int_min: s.route_deplane_js_int_min,
      route_deplane_wingo_min: s.route_deplane_wingo_min };
    // 0060: factor del tramo al aeropuerto. 0061: techo de espera.
    const conAero = { ...conDeplane, route_airport_factor: s.route_airport_factor };
    const conTecho = { ...conAero, route_max_wait_min: s.route_max_wait_min, route_max_wait_peak_min: s.route_max_wait_peak_min };
    // 0062: corrimiento de domingos y festivos.
    const conFestivo = { ...conTecho, route_holiday_shift_min: s.route_holiday_shift_min };
    // 0069/0070: traslado privado. 0071: colchón de la tabla de zona. Cada uno
    // baja un escalón si su migración no está, para no perder lo demás.
    const conPrivado = { ...conFestivo,
      aux_private_price_cop: s.aux_private_price_cop,
      aux_private_vehicle_id: s.aux_private_vehicle_id,
      aux_private_enabled: s.aux_private_enabled,
      aux_private_block_min: s.aux_private_block_min };
    // 0074: cómo despacha Julián. Escalón propio arriba de todo, mismo criterio
    // que los anteriores: si la migración no está, se pierde solo esto.
    const conJulian = { ...conPrivado, route_zone_cushion_min: s.route_zone_cushion_min,
      route_cars_count: s.route_cars_count,
      route_rescue_early: s.route_rescue_early,
      route_rescue_max_early_min: s.route_rescue_max_early_min,
      route_car_priority: s.route_car_priority,
      route_sweep_tol_min: s.route_sweep_tol_min,
      route_max_early_min: s.route_max_early_min };
    // 0096: días que se guardan las fotos. Escalón propio arriba de todo, y solo
    // si viene el número (Ajustes no lo manda cuando la base no tiene la columna).
    let error = null;
    if (s.photo_retention_days != null) ({ error } = await upd({ ...conJulian, photo_retention_days: s.photo_retention_days }));
    if (s.photo_retention_days == null || error) ({ error } = await upd(conJulian));
    if (error) ({ error } = await upd({ ...conPrivado, route_zone_cushion_min: s.route_zone_cushion_min }));
    if (error) ({ error } = await upd(conPrivado));
    if (error) ({ error } = await upd({ ...conFestivo, route_zone_cushion_min: s.route_zone_cushion_min }));
    if (error) ({ error } = await upd(conFestivo));
    if (error) ({ error } = await upd(conTecho));
    if (error) ({ error } = await upd(conAero));
    if (error) ({ error } = await upd(conDeplane));
    if (error) ({ error } = await upd(conRuta));
    if (error) ({ error } = await upd(conAux));
    if (error) ({ error } = await upd(full));
    if (error) ({ error } = await upd({ ...base, coord_slots: s.coord_slots, shift_hours: s.shift_hours, auto_close_hours: s.auto_close_hours, reservation_idle_minutes: s.reservation_idle_minutes, strike_limit: s.strike_limit }));
    if (error) ({ error } = await upd({ ...base, coord_slots: s.coord_slots, shift_hours: s.shift_hours, auto_close_hours: s.auto_close_hours }));
    if (error) ({ error } = await upd({ ...base, coord_slots: s.coord_slots, shift_hours: s.shift_hours }));
    if (error) ({ error } = await upd(base));
    if (error) throw error;
    // 0105: el plazo de la inspección diferida va aparte, para no sumarle otro
    // escalón a la cascada. Solo viaja si Ajustes lo manda (con la columna).
    if (s.fast_start_deadline) {
      ({ error } = await upd({ fast_start_deadline: s.fast_start_deadline }));
      if (error) throw error;
    }
    // 0107: el corte de la madrugada, aparte por el mismo motivo.
    if (s.route_night_cutoff_min != null) {
      ({ error } = await upd({ route_night_cutoff_min: s.route_night_cutoff_min }));
      if (error) throw error;
    }
    // 0130: el corte de pedidos (7:40 p. m.), aparte igual. Solo si Ajustes lo
    // manda (el campo se apaga cuando la base no tiene la columna).
    if (s.crew_request_cutoff_min != null) {
      ({ error } = await upd({ crew_request_cutoff_min: s.crew_request_cutoff_min }));
      if (error) throw error;
    }
    // 0197: el cierre de pedidos (9:00 p. m.) y su interruptor, aparte igual. Solo
    // si Ajustes los manda (los campos se apagan cuando la base no tiene las columnas).
    // 0199: la hora de la madrugada (2:00 p. m. del día anterior) viaja en el mismo
    // update, y solo si Ajustes la manda (el campo se apaga sin la columna).
    if (s.crew_request_close_enabled != null || s.crew_request_close_min != null || s.crew_request_close_night_min != null) {
      const cie = {};
      if (s.crew_request_close_enabled != null) cie.crew_request_close_enabled = s.crew_request_close_enabled === true;
      if (s.crew_request_close_min != null) cie.crew_request_close_min = s.crew_request_close_min;
      if (s.crew_request_close_night_min != null) cie.crew_request_close_night_min = s.crew_request_close_night_min;
      ({ error } = await upd(cie));
      if (error) throw error;
    }
    // 0137: vueltas terminadas / sin marcar · 0140: entrega de turno. Aparte, y
    // solo lo que Calibración mande (sus campos se apagan sin la columna).
    const fin = {};
    ['route_done_hide_min', 'route_unmarked_min'].forEach((k) => { if (s[k] != null) fin[k] = s[k]; });
    if (Object.keys(fin).length) { ({ error } = await upd(fin)); if (error) throw error; }
    const ent = {};
    ['handover_lead_min', 'handover_late_min'].forEach((k) => { if (s[k] != null) ent[k] = s[k]; });
    if (Object.keys(ent).length) { ({ error } = await upd(ent)); if (error) throw error; }
    if (Object.keys(fin).length || Object.keys(ent).length) _reglasFin = null;
  }

  // 0107: hasta qué hora (min desde medianoche) las vueltas son del turno PM del
  // día anterior. Lectura propia —no en getSettings, que tiene que ser una sola
  // ida a la base—: la piden solo Asignación y Calibración. null = la base no
  // tiene la columna (el tablero usa 02:00 y Calibración apaga el campo).
  // 0130: el corte de pedidos (7:40 p. m. por defecto) y el corte de la madrugada
  // (2:00, 0107). Sin la migración se usa 7:40 p. m.: es la regla de los jefes.
  async function getRequestCutoff() {
    const def = { corte: 1180, noche: 120, enBase: false };
    try {
      const { data, error } = await sb.from('app_settings').select('crew_request_cutoff_min, route_night_cutoff_min').eq('id', 'singleton').maybeSingle();
      if (error || !data) return def;
      return { corte: data.crew_request_cutoff_min != null ? Number(data.crew_request_cutoff_min) : 1180,
        noche: data.route_night_cutoff_min != null ? Number(data.route_night_cutoff_min) : 120, enBase: data.crew_request_cutoff_min != null };
    } catch (_) { return def; }
  }
  // 0197: el CIERRE de pedidos (después de esa hora el tripulante ya no pide para
  // el día siguiente) y su interruptor. Lectura propia, como el corte del Excel.
  // Sin la migración: apagado y `enBase` falso (Ajustes apaga los campos). null =
  // no se pudo leer (quien llama se queda con lo que tenía).
  // 0199: la hora de cierre de la madrugada (crew_request_close_night_min, 2:00 p. m.
  // del día anterior). `madrugada` es null si la base no tiene la columna o viene
  // nula: la app usa entonces la regla de antes (la que esa base va a aplicar) y
  // Ajustes apaga el campo (`madrugadaEnBase` falso). Se lee en la MISMA ida; si la
  // columna no existe esa ida falla entera (42703), así que se repite sin ella:
  // una base con la 0197 pero sin la 0199 NO puede quedar como «sin cierre». La
  // repetición vale para cualquier 42703 aunque el mensaje no nombre la columna.
  async function getRequestClose() {
    const base = 'crew_request_close_enabled, crew_request_close_min, route_night_cutoff_min';
    const leer = (cols) => sb.from('app_settings').select(cols).eq('id', 'singleton').maybeSingle();
    try {
      let r = await leer(base + ', crew_request_close_night_min');
      // Ante CUALQUIER 42703 (o un error que nombre la columna) se repite sin ella; la segunda lectura decide si falta la 0197.
      if (r.error && (r.error.code === '42703' || /crew_request_close_night_min/.test(String(r.error.message || '') + ' ' + String(r.error.details || '')))) r = await leer(base);
      const { data, error } = r;
      if (error) {
        const m = String(error.message || '') + ' ' + String(error.details || '');
        if (error.code === '42703' || /crew_request_close/.test(m)) return { activo: false, cierre: 1260, noche: 120, madrugada: null, enBase: false, madrugadaEnBase: false };
        return null;
      }
      if (!data) return null;
      const mad = data.crew_request_close_night_min != null ? Number(data.crew_request_close_night_min) : null;
      return { activo: data.crew_request_close_enabled === true,
        cierre: data.crew_request_close_min != null ? Number(data.crew_request_close_min) : 1260,
        noche: data.route_night_cutoff_min != null ? Number(data.route_night_cutoff_min) : 120,
        madrugada: mad != null && isFinite(mad) ? mad : null,
        enBase: data.crew_request_close_min != null,
        madrugadaEnBase: mad != null && isFinite(mad) };
    } catch (_) { return null; }
  }
  // El corte que le toca a un traslado (la misma cuenta que crew_request_deadline,
  // 0130): el día operativo empieza a las 2:00 (la madrugada es del turno PM del
  // día anterior) y se cierra el día anterior a la hora del corte. Bogotá no
  // cambia de hora, así que -05:00 vale todo el año. Devuelve milisegundos.
  function crewRequestDeadline(whenIso, cfg) {
    const t = Date.parse(whenIso); if (!isFinite(t)) return null;
    const noche = cfg && cfg.noche != null ? cfg.noche : 120, corte = cfg && cfg.corte != null ? cfg.corte : 1180;
    const op = new Date(t - noche * 60000).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
    const antes = new Date(Date.parse(op + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);
    return Date.parse(antes + 'T00:00:00-05:00') + corte * 60000;
  }
  // ¿Se pidió después de su corte? null si no se sabe (sin fecha de pedido).
  function isLateRequest(whenIso, createdIso, cfg) {
    if (!whenIso || !createdIso) return null;
    const d = crewRequestDeadline(whenIso, cfg), c = Date.parse(createdIso);
    if (d == null || !isFinite(c)) return null;
    return c > d;
  }
  // «7:40 p. m.»
  function hm12(min) {
    const h = Math.floor(min / 60) % 24, m = min % 60;
    return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'a. m.' : 'p. m.'}`;
  }

  // opts.corta (Asignación): de la caché corta.
  async function getRouteNightCutoff(opts) {
    const { data, error } = await _siCorta(opts, 'corte', () => sb.from('app_settings').select('route_night_cutoff_min').eq('id', 'singleton').maybeSingle());
    if (error || !data || data.route_night_cutoff_min == null) return null;
    return Number(data.route_night_cutoff_min);
  }

  // 26-dic-2026 · ¿El jefe PUBLICÓ la ruta de ese día? (la marca de 0178). null = no se pudo saber.
  async function dayPublished(day) {
    try {
      const { data, error } = await sb.from('route_published_days').select('id').eq('day', day).limit(1);
      return error ? null : !!(data && data.length);
    } catch (_) { return null; }
  }

  // Actualiza un vehículo (admin). RLS: p_vehicles_admin_mutate.
  async function updateVehicle(id, patch) {
    const { error } = await sb.from('vehicles').update(patch).eq('id', id);
    if (error) throw error;
  }

  // Reapertura temporal de la disponibilidad de una semana (admin).
  // weekStart = lunes ISO; untilISO = timestamp ISO o null para cancelar.
  async function setAvailabilityReopen(weekStart, untilISO) {
    const { error } = await sb
      .from('app_settings')
      .update({
        reopen_week_start: untilISO ? weekStart : null,
        reopen_until: untilISO || null,
      })
      .eq('id', 'singleton');
    if (error) throw error;
  }

  // -------------------- Turno operativo (Etapa 1 módulo conductor) ----------
  // Inicio de turno: vehículo + inspección pre-operacional + fotos + km.
  // Tablas: shifts, inspections, inspection_photos, incidents (migration 0016)
  // + RPCs start_shift / abort_shift (migration 0022).

  // driver_profiles.id del usuario logueado (shifts.driver_id apunta ahí, no a profiles).
  async function getMyDriverProfileId(profileId) {
    const { data, error } = await sb
      .from('driver_profiles')
      .select('id')
      .eq('profile_id', profileId)
      .maybeSingle();
    if (error) throw error;
    return data ? data.id : null;
  }

  async function listVehiclesForShift() {
    const { data, error } = await sb
      .from('vehicles')
      .select('id, internal_code, license_plate, brand, model, capacity, current_km, last_maintenance_km, maintenance_interval_km, status, soat_expires_at, tecnomec_expires_at, oil_override_at, oil_override_by')
      .is('deleted_at', null)
      .order('internal_code');
    if (error) throw error;
    return data || [];
  }

  // Alta de vehículo (admin, parametrizable desde Ajustes). RLS: p_vehicles_admin_mutate.
  async function createVehicle(v) {
    const { data, error } = await sb.from('vehicles').insert(v).select('id').single();
    if (error) throw error;
    return data.id;
  }

  // Baja lógica (soft delete): conserva el historial de turnos/inspecciones.
  async function softDeleteVehicle(id) {
    const { error } = await sb.from('vehicles').update({ deleted_at: new Date().toISOString() }).eq('id', id);
    if (error) throw error;
  }

  // Turno abierto (no cerrado) del conductor, con datos del vehículo embebidos.
  async function getMyOpenShift(driverId) {
    const { data, error } = await sb
      .from('shifts')
      .select('id, status, vehicle_id, start_at, opening_km, inspection_due_at, vehicles(internal_code, license_plate, brand, model)')
      .eq('driver_id', driverId)
      .neq('status', 'closed')
      .order('created_at', { ascending: false })
      .limit(1);
    if (error) throw error;
    return (data && data[0]) || null;
  }

  // SECURITY DEFINER (conductor): reserva dura del vehículo al entrar a la
  // inspección. Crea/reusa el draft del conductor y marca el vehículo 'reserved'
  // para que otro no lo tome. Lanza VEHICLE_RESERVED_BY_ANOTHER / VEHICLE_IN_USE /
  // VEHICLE_NOT_OPERABLE / ALREADY_ON_SHIFT según el caso. Devuelve { shift_id }.
  async function reserveVehicleForShift(vehicleId, openingKm) {
    const { data, error } = await sb.rpc('reserve_vehicle_for_shift',
      { p_vehicle_id: vehicleId, p_opening_km: (openingKm != null ? openingKm : null) });
    if (error) throw error;
    return data;
  }

  // Crea el shift en 'inspection_in_progress' (o reutiliza uno huérfano de un
  // intento anterior interrumpido, para no dejar filas basura).
  async function createShiftDraft({ driverId, organizationId, vehicleId, openingKm, reuseId }) {
    if (reuseId) {
      const { data, error } = await sb
        .from('shifts')
        .update({ vehicle_id: vehicleId, opening_km: openingKm, status: 'inspection_in_progress' })
        .eq('id', reuseId)
        // NUNCA revivir un turno cerrado. Si lo cerró un admin —o el barrido de
        // reservas abandonadas—, la fila ya tiene end_at y su nota de cierre:
        // devolverla a 'inspection_in_progress' dejaría un turno cerrado y en
        // curso a la vez, y ese turno zombi contaría mal en el Balance. Sin
        // coincidencia, cae abajo y se crea uno nuevo, que es lo correcto.
        .neq('status', 'closed')
        .select('id')
        .single();
      if (!error && data) return data.id;
      // si falla (lo cerraron, o ya no existe), cae a crear uno nuevo
    }
    const { data, error } = await sb
      .from('shifts')
      .insert({
        driver_id: driverId,
        organization_id: organizationId,
        vehicle_id: vehicleId,
        opening_km: openingKm,
        status: 'inspection_in_progress',
      })
      .select('id')
      .single();
    if (error) throw error;
    return data.id;
  }

  // Devuelve el id de la inspección 'initial' de un turno si ya existe (null si no).
  // Clave para la idempotencia del inicio de turno: si un intento anterior quedó
  // a medias (red caída, vehículo recién ocupado, etc.) el turno se reutiliza y
  // su inspección ya existe; reusamos su id en vez de crear otra y chocar contra
  // inspections_one_kind_per_shift (UNIQUE shift_id+kind).
  async function getExistingInitialInspectionId(shiftId) {
    if (!shiftId) return null;
    const { data, error } = await sb
      .from('inspections')
      .select('id')
      .eq('shift_id', shiftId)
      .eq('kind', 'initial')
      .limit(1);
    if (error) return null; // ante la duda, que el flujo genere uno nuevo
    return (data && data[0]) ? data[0].id : null;
  }

  // row debe incluir: id (uuid generado/reusado en cliente, para que el path de
  // las fotos exista antes del insert), organization_id, shift_id, vehicle_id,
  // driver_id, kind, odometer_km, checklist, has_damage, notes.
  // Idempotente vía INSERT + captura del duplicado (NO upsert): si este turno ya
  // tiene su inspección inicial (reintento tras un fallo parcial), el INSERT choca
  // con inspections_one_kind_per_shift; eso no es un error real → devolvemos la
  // existente. Se usa insert+catch en vez de upsert porque el upsert dispara la
  // policy UPDATE de RLS, que para el conductor no aplica y rebotaría el reintento.
  async function createInspection(row) {
    let { data, error } = await sb.from('inspections').insert(row).select('id').single();
    // Si la migración 0028 (is_apt/signed_name) no está aplicada, reintenta sin esos campos.
    if (error && /is_apt|signed_name|column|schema cache/i.test(error.message || '')) {
      const { is_apt, signed_name, ...legacy } = row;
      ({ data, error } = await sb.from('inspections').insert(legacy).select('id').single());
    }
    // Reintento idempotente: la inicial ya existe → recuperamos su id sin fallar.
    if (error && /duplicate key|unique|23505|one_kind_per_shift/i.test(error.message || '')) {
      const { data: ex } = await sb.from('inspections')
        .select('id').eq('shift_id', row.shift_id).eq('kind', row.kind).limit(1);
      if (ex && ex[0]) return ex[0].id;
    }
    if (error) throw error;
    return data.id;
  }

  // Estado actual de un vehículo (para saber si quedó en "cambio de aceite" al cerrar).
  async function getVehicleStatus(id) {
    const { data, error } = await sb.from('vehicles').select('status').eq('id', id).limit(1);
    if (error) return null;
    return (data && data[0]) ? data[0].status : null;
  }

  async function uploadInspectionPhoto(path, blob) {
    const { error } = await sb.storage
      .from('inspections')
      .upload(path, blob, { contentType: 'image/jpeg', upsert: true });
    if (error) throw error;
    return path;
  }

  // Idempotente: no reinserta fotos que ya existen (reintento tras fallo parcial).
  // - ángulos fijos: índice único parcial (inspection_id, photo_type) → se omite
  //   si ya hay una de ese tipo (aunque cambie el path) para no violar la unicidad.
  // - damage/extra/admin: pueden ser varias → se deduplican por storage_path.
  async function addInspectionPhotos(rows) {
    if (!rows || !rows.length) return;
    const FIXED = ['front', 'left', 'right', 'rear', 'dashboard'];
    const inspId = rows[0].inspection_id;
    const { data: existing } = await sb
      .from('inspection_photos')
      .select('photo_type,storage_path')
      .eq('inspection_id', inspId);
    const havePath = new Set((existing || []).map(r => r.storage_path));
    const haveFixed = new Set((existing || []).filter(r => FIXED.includes(r.photo_type)).map(r => r.photo_type));
    const fresh = rows.filter(r =>
      !havePath.has(r.storage_path) && !(FIXED.includes(r.photo_type) && haveFixed.has(r.photo_type))
    );
    if (!fresh.length) return;
    const { error } = await sb.from('inspection_photos').insert(fresh);
    if (error) throw error;
  }

  // ---- Cierre de turno (Etapa 2) ----

  // Subida genérica al bucket privado 'inspections' (fotos de cierre, video de
  // novedad, comprobantes de tanqueo). contentType según el blob.
  async function uploadShiftFile(path, blob, contentType) {
    const { error } = await sb.storage
      .from('inspections')
      .upload(path, blob, { contentType: contentType || blob.type || 'application/octet-stream', upsert: true });
    if (error) throw error;
    return path;
  }

  // Inserta comprobantes de tanqueo de forma idempotente (no duplica en reintento).
  async function addFuelReceipts(rows) {
    if (!rows || !rows.length) return;
    const shiftId = rows[0].shift_id;
    const { data: existing } = await sb.from('fuel_receipts').select('storage_path').eq('shift_id', shiftId);
    const have = new Set((existing || []).map(r => r.storage_path));
    const fresh = rows.filter(r => !have.has(r.storage_path));
    if (!fresh.length) return;
    const { error } = await sb.from('fuel_receipts').insert(fresh);
    if (error) throw error;
  }

  // SECURITY DEFINER: cierra el turno (inspección final + libera vehículo + novedad).
  //
  // LA CASCADA NO ES ADORNO. Desde 0077 el RPC recibe tres parámetros más (el
  // tanqueo). Si este código llega a un ambiente donde esa migración todavía no
  // está aplicada, la llamada con nueve argumentos falla y EL CONDUCTOR NO PUEDE
  // CERRAR SU TURNO — se queda con el carro tomado y el siguiente no puede
  // arrancar. Por eso se reintenta con la firma vieja de seis, igual que hace
  // saveSettings. Se pierde el dato del tanqueo, no el cierre.
  async function closeShift(shiftId, { closingKm, hasNovedad, novedadText, severity, mediaPaths, fueled, noFuelReasonId, noFuelReason } = {}) {
    const base = {
      p_shift_id: shiftId,
      p_closing_km: closingKm,
      p_has_novedad: !!hasNovedad,
      p_novedad_text: novedadText || null,
      p_severity: severity || 'low',
      p_media_paths: mediaPaths || [],
    };
    let { data, error } = await sb.rpc('close_shift', {
      ...base,
      p_fueled: fueled == null ? null : !!fueled,
      p_no_fuel_reason_id: noFuelReasonId || null,
      p_no_fuel_reason: noFuelReason || null,
    });
    // PGRST202 / 42883 = no existe una función con esa firma → base sin 0077.
    if (error && /PGRST202|42883|Could not find the function|does not exist/i.test(error.code + ' ' + error.message)) {
      ({ data, error } = await sb.rpc('close_shift', base));
    }
    if (error) throw error;
    return data;
  }

  // Catálogo de motivos de "no pude tanquear" (0077). Lo edita el admin; el
  // conductor solo lo lee. Devuelve [] si la migración no está: el cierre
  // entonces se comporta como antes en vez de tirar.
  async function listNoFuelReasons() {
    try {
      const { data, error } = await sb.from('no_fuel_reasons')
        .select('id, label, requires_text, sort_order')
        .eq('is_active', true)
        .order('sort_order', { ascending: true });
      if (error) return [];
      return data || [];
    } catch (e) { return []; }
  }

  // Admin: cómo quedó el tanqueo de un turno. Va aparte de los comprobantes
  // porque un turno sin recibos puede tener motivo, y uno viejo no tiene ni lo
  // uno ni lo otro (fueled = null, "no se preguntó").
  async function getShiftFuelStatus(shiftId) {
    try {
      const { data, error } = await sb.from('shifts')
        .select('fueled, no_fuel_reason')
        .eq('id', shiftId)
        .maybeSingle();
      if (error) return null;
      return data || null;
    } catch (e) { return null; }
  }

  // Admin: todas las inspecciones de un turno (inicial + final) para la tarjeta.
  async function listInspectionsByShift(shiftId) {
    const { data, error } = await sb.from('inspections')
      .select('id,kind,has_damage,checklist,notes,odometer_km,review_status,performed_at,' +
              'inspection_photos(photo_type,storage_path,size_bytes)')
      .eq('shift_id', shiftId)
      .order('kind', { ascending: true });
    if (error) throw error;
    return data || [];
  }

  // Comprobantes de tanqueo de un turno (conductor: los suyos; admin: de su org).
  async function listFuelReceiptsForShift(shiftId) {
    const { data, error } = await sb.from('fuel_receipts')
      .select('id, amount_cop, storage_path, created_at')
      .eq('shift_id', shiftId)
      .order('created_at', { ascending: true });
    if (error) throw error;
    return data || [];
  }

  async function addIncident({ organizationId, reporterId, shiftId, vehicleId, category, severity, description }) {
    const { data, error } = await sb.from('incidents').insert({
      organization_id: organizationId,
      reporter_id: reporterId,
      shift_id: shiftId || null,
      vehicle_id: vehicleId || null,
      category,
      severity,
      description,
    }).select('id').single();
    if (error) throw error;
    return data.id;
  }

  // Novedades/incidents para el admin: cola con estado + evidencia. `status`:
  // 'open' | 'in_progress' | 'resolved' | 'all' (o nada = todas). `scope`:
  // 'flota' (novedades del vehículo) | 'operacion' (eventualidades de traslado).
  //
  // El scope NO es opcional en la práctica: sin él, la cola de Inspecciones
  // empezaría a mostrar trancones y fallas de ruta. Va como último escalón de la
  // cascada por si la 0063 aún no está aplicada — ahí el comportamiento vuelve a
  // ser el de antes (todo junto), que es lo que había.
  async function listIncidents(status, scope) {
    const base = 'id,shift_id,vehicle_id,reporter_id,category,severity,status,description,' +
      'photo_paths,resolution_notes,resolved_at,created_at,' +
      'vehicles(internal_code,license_plate,brand,model)';
    const run = (sel, useScope) => {
      let q = sb.from('incidents').select(sel).order('created_at', { ascending: false }).limit(300);
      if (status && status !== 'all') q = q.eq('status', status);
      if (useScope && scope) q = q.eq('scope', scope);
      return q;
    };
    let { data, error } = await run(base + ',reporter:profiles!reporter_id(id,full_name)', true);
    if (error) ({ data, error } = await run(base, true));
    if (error) ({ data, error } = await run(base, false));
    if (error) throw error;
    return data || [];
  }

  // Conteo rápido de novedades ABIERTAS (para el badge de la pestaña).
  async function countOpenIncidents(scope) {
    const run = (useScope) => {
      let q = sb.from('incidents').select('id', { count: 'exact', head: true }).eq('status', 'open');
      if (useScope && scope) q = q.eq('scope', scope);
      return q;
    };
    let { count, error } = await run(true);
    if (error) ({ count, error } = await run(false));
    if (error) throw error;
    return count || 0;
  }

  // ---- Eventualidades de operación (0062/0063) ----

  // Reporta una eventualidad durante un traslado. Pasa por el RPC, que valida que
  // quien reporta esté vinculado a la reserva y deriva turno, vehículo, ruta y
  // parada: el cliente no elige nada de eso. Si lo reporta un conductor o un
  // tripulante, la base encola ella misma el push a los jefes (0117).
  async function reportIncident({ category, description, severity, reservationId, details, latitude, longitude, photoPaths }) {
    const { data, error } = await sb.rpc('report_incident', {
      p_category: category,
      p_description: description,
      p_severity: severity || 'medium',
      p_reservation_id: reservationId || null,
      p_details: details || {},
      p_latitude: latitude != null ? latitude : null,
      p_longitude: longitude != null ? longitude : null,
      p_photo_paths: photoPaths || [],
    });
    if (error) throw error;
    return data;
  }

  // La bandeja del jefe. Trae el contexto que hace falta para decidir sin salir
  // de la pantalla: quién reportó, de qué traslado es, dónde pasó y con qué carro.
  async function listEventualidades(status) {
    const base = 'id,category,severity,status,description,details,source,scope,' +
      'latitude,longitude,occurred_at,created_at,acknowledged_at,resolved_at,' +
      'resolution_notes,photo_paths,reservation_id,route_assignment_id,vehicle_id,' +
      'vehicles(internal_code,license_plate,brand,model)';
    const aux = ',reservations(pickup_address,required_arrival_at,direction,' +
      'auxiliar_profiles(profiles(id,full_name,phone)))';
    const rep = ',reporter:profiles!reporter_id(id,full_name,role)';
    const run = (sel) => {
      let q = sb.from('incidents').select(sel)
        .eq('scope', 'operacion')
        .order('created_at', { ascending: false }).limit(200);
      if (status && status !== 'all') q = q.eq('status', status);
      return q;
    };
    let { data, error } = await run(base + aux + rep);
    if (error) ({ data, error } = await run(base + rep));
    if (error) ({ data, error } = await run(base));
    if (error) throw error;
    return data || [];
  }

  // Salud del canal de avisos (0066). Si el despacho se cae, "no llegó ninguna
  // alerta" y "no pasó nada" se ven exactamente igual — y el jefe se entera el
  // día que algo grave no le sonó. Esto lo hace visible.
  async function opsAlertHealth() {
    const { data, error } = await sb.rpc('ops_alert_health');
    if (error) return null; // 0066 sin aplicar: la pantalla simplemente no lo muestra
    return data;
  }

  async function countOpenEventualidades() {
    const { count, error } = await sb.from('incidents')
      .select('id', { count: 'exact', head: true })
      .eq('scope', 'operacion').eq('status', 'open');
    if (error) return 0; // 0063 sin aplicar: la bandeja simplemente no tiene nada
    return count || 0;
  }

  // "La vi". Distinto de atenderla: sirve para saber que el aviso de madrugada
  // llegó a un ser humano. No se pisa el acuse original si ya estaba.
  async function acknowledgeIncident(id) {
    const session = await getSession();
    const me = session && session.user ? session.user.id : null;
    const { error } = await sb.from('incidents')
      .update({ acknowledged_at: new Date().toISOString(), acknowledged_by: me })
      .eq('id', id).is('acknowledged_at', null);
    if (error) throw error;
  }

  // Cambia el estado de una novedad. Al resolver sella resolved_at + notas; al reabrir los limpia.
  async function updateIncidentStatus(id, status, resolutionNotes) {
    const patch = { status };
    if (status === 'resolved') {
      patch.resolved_at = new Date().toISOString();
      if (resolutionNotes != null) patch.resolution_notes = resolutionNotes;
    } else {
      patch.resolved_at = null;
    }
    const { error } = await sb.from('incidents').update(patch).eq('id', id);
    if (error) throw error;
  }

  // SECURITY DEFINER: valida dueño + inspección + vehículo libre; marca in_use.
  async function startShift(shiftId) {
    const { data, error } = await sb.rpc('start_shift', { p_shift_id: shiftId });
    if (error) throw error;
    return data;
  }

  // SECURITY DEFINER: inicia el turno SIN inspección (diferida), con plazo. Valida
  // la ventana horaria con la hora del servidor.
  async function startShiftDeferred(shiftId, openingKm) {
    const { data, error } = await sb.rpc('start_shift_deferred', { p_shift_id: shiftId, p_opening_km: openingKm });
    if (error) throw error;
    return data;
  }

  // Limpia el plazo de inspección de un turno (al completar la inspección diferida).
  async function clearInspectionDue(shiftId) {
    const { error } = await sb.from('shifts').update({ inspection_due_at: null }).eq('id', shiftId);
    if (error) throw error;
  }

  // SECURITY DEFINER: novedad grave → cierra el shift sin activar y deja el
  // vehículo en 'maintenance' para revisión del admin.
  async function abortShift(shiftId, reason) {
    const { data, error } = await sb.rpc('abort_shift', { p_shift_id: shiftId, p_reason: reason || null });
    if (error) throw error;
    return data;
  }

  // Turnos en curso (no cerrados) para el panel admin "Turnos activos".
  // Incluye las etapas previas a 'active' por si quedó algo a medias.
  async function listActiveShifts() {
    const { data, error } = await sb
      .from('shifts')
      .select('id, status, start_at, opening_km, vehicle_id, ' +
              'vehicles(internal_code, license_plate, brand, model, status), ' +
              'driver_profiles(profiles(id, full_name, email))')
      .neq('status', 'closed')
      .order('start_at', { ascending: true });
    if (error) throw error;
    return data || [];
  }

  // SECURITY DEFINER (solo admin): cierra un turno colgado y libera el vehículo
  // (in_use → available). Para olvidos del conductor; el cierre normal llega en Etapa 2.
  async function forceCloseShift(shiftId, reason) {
    const { data, error } = await sb.rpc('force_close_shift', { p_shift_id: shiftId, p_reason: reason || null });
    if (error) throw error;
    return data;
  }

  // SECURITY DEFINER (solo admin): regresa un vehículo a servicio
  // (maintenance/blocked → available) y reinicia el contador de mantto. Para
  // liberar carros que quedaron bloqueados tras un NO APTO o por el trigger de
  // mantenimiento, ya que el panel de vehículos no tenía cómo desbloquearlos.
  async function returnVehicleToService(vehicleId, reason) {
    const { data, error } = await sb.rpc('return_vehicle_to_service', { p_vehicle_id: vehicleId, p_reason: reason || null });
    if (error) throw error;
    return data;
  }

  // El conductor desbloquea un carro detenido por cambio de aceite, bajo su
  // responsabilidad (0041). No reinicia el contador; devuelve admin_ids para el
  // push de aviso a los administradores.
  async function driverOverrideOilBlock(vehicleId) {
    const { data, error } = await sb.rpc('driver_override_oil_block', { p_vehicle_id: vehicleId });
    if (error) throw error;
    return data;
  }

  // El admin registra el cambio de aceite: reinicia el contador, limpia el
  // override del conductor y regresa a servicio si estaba bloqueado (0041).
  async function registerOilChange(vehicleId, reason) {
    const { data, error } = await sb.rpc('register_oil_change', { p_vehicle_id: vehicleId, p_reason: reason || null });
    if (error) throw error;
    return data;
  }

  // ====================================================================
  // Repuestos — mantenimiento preventivo por pieza (0073)
  // ====================================================================
  // El odómetro no se pide aquí: entra solo con la inspección de inicio de
  // turno y sube vehicles.current_km. El jefe carga UNA vez el km del último
  // cambio de cada repuesto y el semáforo se recalcula turno a turno.

  // Semáforo por vehículo × repuesto. light: nodata | green | amber | red.
  async function listPartStatus() {
    const { data, error } = await sb
      .from('v_vehicle_part_status')
      .select('*')
      .order('internal_code')
      .order('sort_order');
    if (error) throw error;
    return data || [];
  }

  async function listPartCatalog() {
    const { data, error } = await sb
      .from('part_catalog')
      .select('id, code, name, system, interval_km, interval_months, reference_particular, is_critical, note, sort_order, is_active')
      .eq('is_active', true)
      .order('sort_order');
    if (error) throw error;
    return data || [];
  }

  // Duración real medida en nuestra operación. is_reliable = 3+ cambios.
  async function listPartRealLife() {
    const { data, error } = await sb.from('v_part_real_life').select('*');
    if (error) throw error;
    return data || [];
  }

  // Historial de cambios. Trae el repuesto para poder comparar contra el intervalo.
  async function listPartHistory(vehicleId, status) {
    let q = sb.from('maintenance')
      .select('id, vehicle_id, part_id, maintenance_type, km_at_event, duration_km, cost_cop, shop, notes, performed_at, status, reported_by, part_catalog(code, name, interval_km), vehicles(internal_code)')
      .not('part_id', 'is', null)
      .order('performed_at', { ascending: false })
      .limit(200);
    if (vehicleId) q = q.eq('vehicle_id', vehicleId);
    if (status) q = q.eq('status', status);
    const { data, error } = await q;
    if (error) throw error;
    return data || [];
  }

  // Carga inicial del jefe: km y fecha del último cambio de cada repuesto.
  // Lo que no sepa va sin last_change_km y queda como "sin dato" a propósito.
  async function setVehiclePartBaseline(vehicleId, entries) {
    const { data, error } = await sb.rpc('set_vehicle_part_baseline', {
      p_vehicle_id: vehicleId, p_entries: entries,
    });
    if (error) throw error;
    return data;
  }

  // Admin = queda confirmado y reinicia el semáforo. Conductor = queda pendiente.
  async function registerPartChange(o) {
    const { data, error } = await sb.rpc('register_part_change', {
      p_vehicle_id: o.vehicleId, p_part_code: o.partCode, p_km: o.km,
      p_date: o.date || null, p_cost: o.cost != null ? o.cost : null,
      p_shop: o.shop || null, p_notes: o.notes || null,
    });
    if (error) throw error;
    return data;
  }

  async function confirmPartChange(maintenanceId, accept) {
    const { data, error } = await sb.rpc('confirm_part_change', {
      p_maintenance_id: maintenanceId, p_accept: accept !== false,
    });
    if (error) throw error;
    return data;
  }

  async function correctVehicleOdometer(vehicleId, km, reason) {
    const { data, error } = await sb.rpc('correct_vehicle_odometer', {
      p_vehicle_id: vehicleId, p_km: km, p_reason: reason || null,
    });
    if (error) throw error;
    return data;
  }

  // vehicleId null = cambia el intervalo para toda la flota; con id = excepción
  // para ese carro (Logan, Spark y Picanto no comparten correa ni caja).
  async function setPartInterval(partCode, intervalKm, vehicleId) {
    const { data, error } = await sb.rpc('set_part_interval', {
      p_part_code: partCode, p_interval_km: intervalKm, p_vehicle_id: vehicleId || null,
    });
    if (error) throw error;
    return data;
  }

  async function listInspectionTiers() {
    const { data, error } = await sb
      .from('inspection_tiers').select('every_km, title').eq('is_active', true).order('every_km');
    if (error) throw error;
    return data || [];
  }

  // Niveles preventivos que el carro ya cruzó y todavía no se le han hecho.
  async function pendingInspectionTiers(vehicleId) {
    const { data, error } = await sb.rpc('pending_inspection_tiers', { p_vehicle_id: vehicleId });
    if (error) throw error;
    return data || [];
  }

  async function markInspectionTiersDone(vehicleId, km) {
    const { data, error } = await sb.rpc('mark_inspection_tiers_done', { p_vehicle_id: vehicleId, p_km: km });
    if (error) throw error;
    return data;
  }

  // ====================================================================
  // Documentos del carro (0095) — SOAT, técnico-mecánica, seguro y demás
  // ====================================================================
  // Viven en Repuestos. SOAT / técnico-mecánica / seguro son la misma fecha que
  // vehicles.*_expires_at (Flota): la base las mantiene iguales en las dos
  // direcciones. Sin fila o sin fecha = sin dato. Vencido = aviso, no bloquea.

  async function listVehicleDocuments() {
    const { data, error } = await sb
      .from('vehicle_documents')
      .select('id, vehicle_id, kind, expires_on, number, issuer, notes, not_applicable, updated_at');
    if (error) throw error;
    return data || [];
  }

  // d = { expiresOn: 'AAAA-MM-DD' | null, number, issuer, notes, notApplicable }
  async function saveVehicleDocument(vehicleId, kind, d) {
    const o = d || {};
    const { data, error } = await sb.rpc('save_vehicle_document', {
      p_vehicle_id: vehicleId, p_kind: kind,
      p_expires_on: o.expiresOn || null,
      p_number: o.number || null, p_issuer: o.issuer || null, p_notes: o.notes || null,
      p_not_applicable: !!o.notApplicable,
    });
    if (error) throw error;
    return data;
  }

  // Con cuántos días de anticipación se avisa (app_settings, 30 por defecto).
  async function getVehicleDocAlertDays() {
    const { data, error } = await sb.from('app_settings')
      .select('vehicle_doc_alert_days').eq('id', 'singleton').maybeSingle();
    if (error) throw error;
    return data && data.vehicle_doc_alert_days != null ? Number(data.vehicle_doc_alert_days) : null;
  }

  async function setVehicleDocAlertDays(days) {
    const { error } = await sb.from('app_settings')
      .update({ vehicle_doc_alert_days: days }).eq('id', 'singleton');
    if (error) throw error;
  }

  // Última corrida del aviso diario (null = nunca corrió; no es «todo al día»).
  async function getVehicleDocLastRun() {
    const { data, error } = await sb.from('vehicle_document_job_runs')
      .select('run_on, ran_at, alerts, pushes').order('run_on', { ascending: false }).limit(1);
    if (error) throw error;
    return (data && data[0]) || null;
  }

  // Lo que ve el CONDUCTOR (inicio de turno y perfil): los documentos de la vía
  // —SOAT, técnico-mecánica, seguro, pólizas RC, extintor— de los carros de su
  // organización, con el estado ya calculado en la base (fecha de Bogotá y la
  // misma ventana del aviso a los jefes). Sin número, entidad ni nota. La tabla
  // no se le abre: va por la RPC (0095). vehicleIds vacío o null = todos.
  // Filas: { vehicle_id, kind, label, expires_on, days_left, status, not_applicable }
  // status: no_aplica | sin_dato | vencido | hoy | por_vencer | al_dia.
  async function driverVehicleDocuments(vehicleIds) {
    const { data, error } = await sb.rpc('driver_vehicle_documents', {
      p_vehicle_ids: Array.isArray(vehicleIds) && vehicleIds.length ? vehicleIds : null,
    });
    if (error) throw error;
    return data || [];
  }

  // ====================================================================
  // Inspecciones — revisión/aprobación (admin) + checklist configurable
  // ====================================================================

  // Cola de revisión: solo inspecciones INICIALES con novedad (has_damage).
  // Cola admin de inspecciones. Antes filtraba has_damage=true (solo novedades) y
  // por eso las inspecciones limpias —auto-aprobadas por el trigger 0024— no
  // aparecían en Admin→Inspecciones. Ahora trae TODAS las 'initial'; los filtros
  // de la UI (Pendientes/Aprobadas/Rechazadas/Todas) hacen el resto. Las que
  // requieren acción siguen siendo las 'pending' (solo las que tienen novedad).
  //
  // Filtros de la cola (29-sep-2026): fecha, conductor y carro van AL SERVIDOR.
  // La consulta trae solo las `limite` más recientes (300), así que filtrar en el
  // cliente buscaría únicamente dentro de esas: una fecha de julio saldría vacía
  // sin estarlo. `filtros` (todo opcional):
  //   desde / hasta  instantes ISO con huso (-05:00); `hasta` es EXCLUSIVO
  //   vehicleId      vehicles.id
  //   driverIds      driver_profiles.id[] — vacío = ningún conductor coincide → []
  //   limite         tope de filas (300 si no viene)
  async function listInspectionsForReview(status, filtros) {
    const f = filtros || {};
    if (Array.isArray(f.driverIds) && !f.driverIds.length) return [];
    let q = sb.from('inspections')
      .select('id,kind,has_damage,notes,odometer_km,review_status,reviewed_at,review_notes,performed_at,shift_id,vehicle_id,driver_id,' +
              'vehicles(internal_code,license_plate,brand,model,status,current_km,last_maintenance_km,maintenance_interval_km),' +
              'driver_profiles(profiles(id,full_name,email))')
      .eq('kind', 'initial')
      .order('performed_at', { ascending: false })
      .limit(f.limite || 300);
    if (status) q = q.eq('review_status', status);
    if (f.desde) q = q.gte('performed_at', f.desde);
    if (f.hasta) q = q.lt('performed_at', f.hasta);
    if (f.vehicleId) q = q.eq('vehicle_id', f.vehicleId);
    if (Array.isArray(f.driverIds)) q = q.in('driver_id', f.driverIds);
    const { data, error } = await q;
    if (error) throw error;
    return data || [];
  }

  // Conductores para el buscador por nombre de la cola de inspecciones:
  // driver_profiles.id (a eso apunta inspections.driver_id, no a profiles) y su
  // nombre. Van TODOS, también los inactivos o borrados: sus inspecciones viejas
  // siguen en la cola y tienen que poder buscarse. El cruce por nombre —sin tildes
  // ni mayúsculas— lo hace el admin; PostgREST no sabe ignorar tildes.
  async function listInspectionDrivers() {
    const { data, error } = await sb.from('driver_profiles').select('id, profiles(full_name)');
    if (error) throw error;
    return (data || []).map(d => ({ id: d.id, name: (d.profiles && d.profiles.full_name) || '' }));
  }

  // Carros para el filtro «Carro» de la cola de inspecciones: la flota de la org
  // CON los dados de baja (deleted_at): sus inspecciones viejas siguen en la cola.
  // listVehiclesForShift los esconde porque ahí se elige carro para salir. RLS:
  // p_vehicles_select_admin (0004) deja al admin ver todos los de su org.
  async function listInspectionVehicles() {
    const { data, error } = await sb.from('vehicles')
      .select('id, internal_code, license_plate, deleted_at')
      .order('internal_code');
    if (error) throw error;
    return data || [];
  }

  // Todas las inspecciones de un vehículo (para el filtro "Autos" del admin).
  async function listInspectionsByVehicle(vehicleId) {
    const { data, error } = await sb.from('inspections')
      .select('id,kind,has_damage,notes,odometer_km,review_status,reviewed_at,review_notes,performed_at,shift_id,vehicle_id,driver_id,checklist,' +
              'vehicles(internal_code,license_plate,brand,model,status),' +
              'driver_profiles(profiles(id,full_name,email))')
      .eq('vehicle_id', vehicleId)
      .order('performed_at', { ascending: false });
    if (error) throw error;
    return data || [];
  }

  async function getInspectionDetail(id) {
    const cols = (extra, fotos) =>
      `id,kind,has_damage,checklist,notes,odometer_km,review_status,reviewed_by,reviewed_at,review_notes,performed_at,shift_id,vehicle_id,driver_id${extra},` +
      'vehicles(internal_code,license_plate,brand,model,status,current_km,last_maintenance_km,maintenance_interval_km),' +
      'driver_profiles(profiles(id,full_name,email)),' +
      `inspection_photos(${fotos})`;
    const FOTOS = 'photo_type,storage_path,size_bytes';
    const leer = (extra, fotos) => sb.from('inspections').select(cols(extra, fotos)).eq('id', id).single();
    // Cascada: con purged_at (las fotos de rutina de más de 60 días se borran del
    // almacenamiento y quedan marcadas) → sin purged_at (base que aún no tiene la
    // columna) → sin is_apt/signed_name (0028, legado).
    let { data, error } = await leer(',is_apt,signed_name', FOTOS + ',purged_at');
    if (error) ({ data, error } = await leer(',is_apt,signed_name', FOTOS));
    if (error) ({ data, error } = await leer('', FOTOS));
    if (error) throw error;
    return data;
  }

  // Las fotos viven en un bucket PRIVADO → URLs firmadas (temporales) para mostrarlas.
  async function signedInspectionPhotoUrls(paths, expiresIn) {
    if (!paths || !paths.length) return {};
    const { data, error } = await sb.storage.from('inspections').createSignedUrls(paths, expiresIn || 3600);
    if (error) throw error;
    const map = {};
    (data || []).forEach(r => { if (r.signedUrl && !r.error) map[r.path] = r.signedUrl; });
    return map;
  }

  // Aprobar/rechazar vía RPC SECURITY DEFINER (valida admin; al rechazar abre incident).
  async function reviewInspection(inspectionId, status, notes) {
    const { data, error } = await sb.rpc('review_inspection',
      { p_inspection_id: inspectionId, p_status: status, p_notes: notes || null });
    if (error) throw error;
    return data;
  }

  // ----- Checklist configurable (admin) -----
  async function listChecklistItems(activeOnly, includeTiers) {
    // Cascada: con category (0028) → sin category (legado), tolera migración no aplicada.
    // Desde 0073 hay ítems que solo aplican a un nivel preventivo (5k/10k/20k/40k):
    // no son del checklist de todos los días, así que se excluyen salvo que se
    // pidan explícitamente (Ajustes, para poder configurarlos).
    const sel = (cols, tierFilter) => {
      let q = sb.from('inspection_checklist_items').select(cols).order('sort_order');
      if (activeOnly) q = q.eq('is_active', true);
      if (tierFilter) q = q.is('tier_every_km', null);
      return q;
    };
    const tf = !includeTiers;
    let { data, error } = await sel('id,label,hint,category,sort_order,is_active', tf);
    if (error) ({ data, error } = await sel('id,label,hint,sort_order,is_active', tf));
    if (error) ({ data, error } = await sel('id,label,hint,sort_order,is_active', false));
    if (error) throw error;
    return data || [];
  }

  // Ítems extra de los niveles preventivos que el carro ya cruzó (0073). Se
  // suman al checklist del día solo en el turno en que toca la revisión.
  async function listChecklistItemsForTiers(tierKms) {
    if (!tierKms || !tierKms.length) return [];
    const { data, error } = await sb
      .from('inspection_checklist_items')
      .select('id,label,hint,category,sort_order,is_active,tier_every_km')
      .eq('is_active', true)
      .in('tier_every_km', tierKms)
      .order('sort_order');
    if (error) throw error;
    return data || [];
  }

  async function createChecklistItem({ organizationId, label, hint, category, sortOrder }) {
    const base = { organization_id: organizationId, label, hint: hint || null, sort_order: sortOrder || 0 };
    const ins = row => sb.from('inspection_checklist_items').insert(row).select('id,label,hint,category,sort_order,is_active').single();
    let { data, error } = await ins({ ...base, category: category || null });
    if (error) ({ data, error } = await sb.from('inspection_checklist_items').insert(base).select('id,label,hint,sort_order,is_active').single());
    if (error) throw error;
    return data;
  }

  async function updateChecklistItem(id, fields) {
    let { error } = await sb.from('inspection_checklist_items').update(fields).eq('id', id);
    // Si la columna category (0028) no está, reintenta sin ella.
    if (error && /category|column|schema cache/i.test(error.message || '') && 'category' in fields) {
      const { category, ...rest } = fields;
      if (Object.keys(rest).length) ({ error } = await sb.from('inspection_checklist_items').update(rest).eq('id', id));
      else error = null;
    }
    if (error) throw error;
  }

  async function deleteChecklistItem(id) {
    const { error } = await sb.from('inspection_checklist_items').delete().eq('id', id);
    if (error) throw error;
  }

  // Reescribe sort_order = posición (1-based). Pocos ítems → updates individuales.
  async function reorderChecklistItems(idsInOrder) {
    for (let i = 0; i < idsInOrder.length; i++) {
      const { error } = await sb.from('inspection_checklist_items')
        .update({ sort_order: i + 1 }).eq('id', idsInOrder[i]);
      if (error) throw error;
    }
  }

  // ====================================================================
  // Perfil del conductor (Fase B)
  // ====================================================================
  async function getMyFullProfile() {
    const session = await getSession();
    if (!session) return null;
    const { data: p, error } = await sb.from('profiles')
      .select('id, full_name, email, role, organization_id, is_active, phone, avatar_url, document_id, home_base')
      .eq('id', session.user.id).single();
    if (error) throw error;
    let dp = null;
    try {
      const r = await sb.from('driver_profiles')
        .select('id, license_number, license_expires_at, eps_provider, eps_expires_at, arl_provider, arl_expires_at')
        .eq('profile_id', session.user.id).limit(1);
      dp = (r.data && r.data[0]) || null;
    } catch (e) { /* sin driver_profile */ }
    return Object.assign({}, p, { driver: dp });
  }

  // Sube el avatar al bucket público 'profiles' (nombre = {uid}.jpg) y guarda la URL.
  async function uploadMyAvatar(blob) {
    const session = await getSession();
    if (!session) throw new Error('NO_SESSION');
    const path = `${session.user.id}.jpg`;
    const { error } = await sb.storage.from('profiles').upload(path, blob, { contentType: 'image/jpeg', upsert: true });
    if (error) throw error;
    const { data } = sb.storage.from('profiles').getPublicUrl(path);
    const url = (data.publicUrl || '') + '?t=' + Date.now(); // cache-bust
    const { error: e2 } = await sb.from('profiles').update({ avatar_url: url }).eq('id', session.user.id);
    if (e2) throw e2;
    return url;
  }

  // ====================================================================
  // Recompensas por km (Fase D)
  // ====================================================================
  async function listRewards() {
    const { data, error } = await sb.from('rewards')
      .select('id, tier, km_threshold, title, description, active, sort_order')
      .eq('active', true).order('km_threshold', { ascending: true });
    if (error) throw error;
    return data || [];
  }

  // Turnos cerrados del conductor (para "Mi kilometraje" + total acumulado).
  async function listMyClosedShifts(driverId) {
    const { data, error } = await sb.from('shifts')
      .select('id, start_at, end_at, opening_km, closing_km, vehicles(internal_code, license_plate)')
      .eq('driver_id', driverId).eq('status', 'closed')
      .not('closing_km', 'is', null)
      .order('end_at', { ascending: false }).limit(90);
    if (error) throw error;
    return data || [];
  }

  // El último turno cerrado del conductor, para saber si el que arranca es su
  // propio relevo (doble turno, D6): mismo carro y cierre reciente.
  async function getMyLastClosedShift(driverId) {
    const { data, error } = await sb.from('shifts')
      .select('id, end_at, closing_km, vehicle_id')
      .eq('driver_id', driverId).eq('status', 'closed')
      .not('end_at', 'is', null).not('closing_km', 'is', null) // un NO APTO o una reserva vencida no traen km de cierre
      .order('end_at', { ascending: false }).limit(1);
    if (error) throw error;
    return (data && data[0]) || null;
  }

  // Redención validada en servidor (km, recompensa activa, sin duplicado).
  async function redeemReward(rewardId) {
    const { data, error } = await sb.rpc('redeem_reward', { p_reward_id: rewardId });
    if (error) throw error;
    return data;
  }

  async function listMyRedemptions(driverId) {
    const { data, error } = await sb.from('reward_redemptions')
      .select('id, reward_id, status, requested_at, resolved_at')
      .eq('driver_id', driverId).order('requested_at', { ascending: false });
    if (error) throw error;
    return data || [];
  }

  // ----- Admin: recompensas -----
  async function createReward(row) {
    const { data, error } = await sb.from('rewards').insert(row).select('id').single();
    if (error) throw error;
    return data.id;
  }
  async function updateReward(id, patch) {
    const { error } = await sb.from('rewards').update(patch).eq('id', id);
    if (error) throw error;
  }
  async function deleteReward(id) {
    const { error } = await sb.from('rewards').delete().eq('id', id);
    if (error) throw error;
  }
  async function listAllRewards() {
    const { data, error } = await sb.from('rewards')
      .select('id, tier, km_threshold, title, description, active, sort_order')
      .order('km_threshold', { ascending: true });
    if (error) throw error;
    return data || [];
  }
  async function listRedemptionsAdmin(status) {
    let q = sb.from('reward_redemptions')
      .select('id, status, km_at_request, requested_at, resolved_at, notes, reward_id, ' +
              'rewards(title, tier, km_threshold), driver_profiles(profiles(id, full_name))')
      .order('requested_at', { ascending: false });
    if (status) q = q.eq('status', status);
    const { data, error } = await q;
    if (error) throw error;
    return data || [];
  }
  async function resolveRedemption(id, status, notes) {
    const session = await getSession();
    const patch = (status === 'pending')
      ? { status, notes: notes || null, resolved_at: null, resolved_by: null } // deshacer
      : { status, notes: notes || null, resolved_at: new Date().toISOString(), resolved_by: session ? session.user.id : null };
    const { error } = await sb.from('reward_redemptions').update(patch).eq('id', id);
    if (error) throw error;
  }
  // Admin: turnos cerrados de toda la org (para km acumulado por conductor).
  // Incluye driver_profiles.profile_id para poder agrupar por persona (la lista de
  // Personal usa profile_id; los turnos usan driver_id = driver_profiles.id).
  async function listClosedShiftsAdmin() {
    const { data, error } = await sb.from('shifts')
      .select('driver_id, opening_km, closing_km, driver_profiles(profile_id, profiles(full_name))')
      .eq('status', 'closed').not('closing_km', 'is', null);
    if (error) throw error;
    return data || [];
  }

  // ════════════════════════════════════════════════════════════════════
  // RUTAS DE AUXILIARES — planeación (tablero de Asignación)
  // ════════════════════════════════════════════════════════════════════
  const RT_PALETTE = ['#3B82F6', '#0EA5A0', '#8B5CF6', '#2563A8', '#16936A', '#7C5CD6', '#D98A12', '#0EA5E9', '#E2551A', '#DB4B7A', '#5B8A2B'];
  // HH:MM en hora de BOGOTÁ (antes usaba el reloj del aparato: un computador en
  // otra zona horaria corría todas las horas del tablero). h23: nunca «24:05».
  function rtHHMM(iso) {
    try {
      const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso));
      const h = (p.find(x => x.type === 'hour') || {}).value, m = (p.find(x => x.type === 'minute') || {}).value;
      return h && m ? h + ':' + m : '05:00';
    } catch (_) { return '05:00'; }
  }

  // Arma el tablero del día a partir de reservas reales. Devuelve
  // {aux, colors, cars, drivers, plan} o NULL si no hay reservas/vehículos
  // (entonces la UI muestra datos de ejemplo). El cálculo fino de tramos y
  // orden óptimo (OSRM/VROOM) es el siguiente paso: aquí 'tramo' es un estimado.
  // Lee las reservas del PRÓXIMO día operativo (todas las direcciones) con
  // coordenadas, en el formato que consume el motor de rutas (admin-rutas).
  // Devuelve null → el tablero queda vacío y dice qué falta (ya no hay demo).
  // ── Tablas de tiempos de Julián (0062) ────────────────────────────────────
  // Devuelve null si la migración no está: el tablero entonces programa como
  // siempre (modelo calculado con OSRM). Nunca tira — que falte la tabla no
  // puede tumbar el tablero.
  // opts.corta (Asignación, 26-oct-2026): la tabla y los conjuntos sin zona salen
  // de la caché corta (no cambian de un día a otro; el festivo sí se lee). Y las
  // tres lecturas van a la vez: eran tres idas y vueltas seguidas.
  async function getRouteTables(day, opts) {
    const out = { zonas: {}, tramos: [], esFestivo: false, esDomingo: false, sinConfirmar: [] };
    // Promise.resolve: los select de supabase no salen hasta que alguien los espera.
    const yaVa = (fn) => { let p; try { p = Promise.resolve(fn()); } catch (e) { p = Promise.reject(e); } p.catch(() => {}); return p; };
    const pTabla = yaVa(() => _siCorta(opts, 'tablas', () => Promise.all([
      sb.from('route_zone_times').select('zone, band_from, band_to, min_minutes, max_minutes, asumida'),
      sb.from('route_leg_times').select('band_from, band_to, min_minutes, max_minutes, asumida'),
    ]).then((r) => (r[0].error || r[1].error ? null : r))));
    const pFestivo = day ? yaVa(() => sb.from('holidays').select('day, name').eq('day', day).maybeSingle()) : null;
    const pSinZona = yaVa(() => _siCorta(opts, 'sinzona', () => Promise.all([
      sb.from('residences').select('name, zona_jefe, latitude, longitude').eq('is_active', true).order('name'),
      _siCorta(opts, 'zonas', listRouteZones),
    ]).then((r) => (r[0].error ? null : r))));
    try {
      const tabla = await pTabla;
      if (!tabla) return null;
      const [z, l] = tabla;
      (z.data || []).forEach(r => { (out.zonas[r.zone] = out.zonas[r.zone] || []).push(r); });
      Object.values(out.zonas).forEach(a => a.sort((x, y) => x.band_from - y.band_from));
      out.tramos = (l.data || []).sort((x, y) => x.band_from - y.band_from);
    } catch (e) { return null; }
    // Domingo se saca de la fecha; festivo, de la tabla (en Colombia se corren
    // al lunes, así que no hay regla de fecha fija que valga).
    if (day) {
      // 'YYYY-MM-DD' + T12:00 para que el huso no corra el día.
      out.esDomingo = new Date(day + 'T12:00:00').getDay() === 0;
      try {
        const { data } = await pFestivo;
        if (data) { out.esFestivo = true; out.festivo = data.name; }
      } catch (e) { /* sin tabla de festivos → solo domingos */ }
    }
    // Conjuntos que se quedan sin zona: se listan para poder preguntarle a
    // Julián, y mientras tanto se programan con el modelo calculado. Desde 0108
    // la zona sale del dibujo cuando no está puesta a mano (zonas-dibujo.js), así
    // que «sin zona» ya no es lo mismo que zona_jefe vacía.
    try {
      const [{ data }, dibujos] = await pSinZona;
      const efectiva = typeof zonaEfectiva === 'function' ? zonaEfectiva : (m) => ({ zona: m || null });
      out.sinConfirmar = (data || []).filter(r => !efectiva(r.zona_jefe, dibujos || [], r.latitude, r.longitude).zona).map(r => r.name);
    } catch (e) { /* sin la columna → nada que reportar */ }
    return out;
  }

  // ── Zonas dibujadas (0108) ────────────────────────────────────────────────
  // La lista de zonas, en el orden de las columnas, con su dibujo
  // ([[lat, lng], …] o null). null si la migración no está: la pantalla vuelve
  // entonces a las zonas que haya en la tabla de tiempos.
  async function listRouteZones() {
    const { data, error } = await sb.from('route_zones')
      .select('name, polygon, sort_order').order('sort_order').order('name');
    if (error) return null;
    return data || [];
  }

  // Las escrituras de zonas piden la fila de vuelta: con la sesión caída el
  // UPDATE no da error, solo no toca nada (ver «Error RLS al guardar»), y la
  // pantalla diría «guardado» sin haber guardado.
  async function createRouteZone(name, sortOrder) {
    const { data, error } = await sb.from('route_zones')
      .insert({ name, sort_order: sortOrder || 0 }).select('name');
    if (error) throw error;
    if (!data || !data.length) throw new Error('No se guardó. Vuelve a entrar e inténtalo de nuevo.');
  }

  // `patch`: { name } para renombrar (la BD lo propaga a la tabla de tiempos y a
  // los conjuntos) y/o { polygon } para el dibujo.
  async function updateRouteZone(name, patch) {
    const { data, error } = await sb.from('route_zones').update(patch).eq('name', name).select('name');
    if (error) throw error;
    if (!data || !data.length) throw new Error('No se guardó. Vuelve a entrar e inténtalo de nuevo.');
  }

  // Se llevan sus minutos (CASCADE) y sus conjuntos puestos a mano vuelven a
  // «según el mapa» (SET NULL). Ver 0108.
  async function deleteRouteZone(name) {
    const { data, error } = await sb.from('route_zones').delete().eq('name', name).select('name');
    if (error) throw error;
    if (!data || !data.length) throw new Error('No se quitó. Vuelve a entrar e inténtalo de nuevo.');
  }

  // Guarda la tabla editada desde Ajustes. Cada fila trae su llave natural
  // (zona + franja), así que no va por delete+insert: si a alguien se le cae la
  // conexión a la mitad no se queda la operación sin tabla. Las zonas van por
  // upsert porque una zona nueva (0108) llega sin filas y la primera vez se
  // insertan; por eso cada fila trae también band_to.
  async function saveRouteTables(zonas, tramos) {
    if ((zonas || []).length) {
      const { error } = await sb.from('route_zone_times').upsert(zonas.map(r => ({
        zone: r.zone, band_from: r.band_from, band_to: r.band_to,
        min_minutes: r.min_minutes, max_minutes: r.max_minutes, asumida: false,
      })), { onConflict: 'zone,band_from' });
      if (error) throw error;
    }
    for (const r of tramos || []) {
      const { error } = await sb.from('route_leg_times')
        .update({ min_minutes: r.min_minutes, max_minutes: r.max_minutes, asumida: false })
        .eq('band_from', r.band_from);
      if (error) throw error;
    }
  }

  // Catálogo de residencias con su zona, para la pantalla donde se clasifican.
  async function listResidencesZones() {
    const { data, error } = await sb.from('residences')
      .select('id, name, sector, zona_jefe, latitude, longitude').eq('is_active', true).order('name');
    if (error) throw error;
    return data || [];
  }

  // Admin: TODOS los turnos cuyo start_at cae en [fromISO, toISO). Trae los campos
  // para calcular horas reales trabajadas (inicio→cierre) y clasificar el turno:
  // completo, auto-cerrado (por el cron, sin km de cierre), arranque falso
  // (sin km de apertura) o en curso (sin cierre). Lo usa el Balance real.
  async function listShiftsForBalance(fromISO, toISO) {
    const { data, error } = await sb.from('shifts')
      .select('id, status, start_at, end_at, opening_km, closing_km, driver_id, ' +
              'driver_profiles(profile_id, profiles(full_name, email))')
      .gte('start_at', fromISO).lt('start_at', toISO)
      .order('start_at', { ascending: true });
    if (error) throw error;
    return data || [];
  }

  // ── Revisión del corte de nómina ───────────────────────────────────────────
  // Lecturas del "vigía": van aparte de listShiftsForBalance a propósito. Ese
  // informe es el que se paga y no se toca; esto es lo que lo vigila.

  // Último kilometraje conocido de un vehículo = closing_km del turno cerrado
  // más reciente. Para avisarle al conductor, AL ABRIR, si el número que teclea
  // no encadena con el último cierre. Es el caso de los 167 km del 10-sep que
  // nadie registró, y el de los 128.450 km tecleados de memoria el 12-sep.
  async function lastVehicleKm(vehicleId) {
    if (!vehicleId) return null;
    const { data, error } = await sb.from('shifts')
      .select('id, end_at, closing_km, driver_profiles(profiles(full_name))')
      .eq('vehicle_id', vehicleId).not('closing_km', 'is', null)
      .order('end_at', { ascending: false }).limit(1);
    if (error) throw error;
    const s = (data || [])[0];
    if (!s) return null;
    return { km: s.closing_km, endAt: s.end_at,
             driver: (s.driver_profiles && s.driver_profiles.profiles && s.driver_profiles.profiles.full_name) || '' };
  }

  // Turnos del corte con lo que el balance descarta y el vigía necesita: placa,
  // notas y las marcas de tiempo que delatan una edición posterior al cierre
  // (updated_at > end_at) o un arranque que se demoró (start_at − created_at).
  async function listShiftsForReview(fromISO, toISO) {
    const { data, error } = await sb.from('shifts')
      .select('id, status, start_at, end_at, opening_km, closing_km, driver_id, vehicle_id, ' +
              'fueled, notes, created_at, updated_at, ' +
              'vehicles(license_plate, internal_code), ' +
              'driver_profiles(profile_id, profiles(full_name, email))')
      .gte('start_at', fromISO).lt('start_at', toISO)
      .order('start_at', { ascending: true });
    if (error) throw error;
    return data || [];
  }

  // Inspecciones de esos turnos, con conteo de fotos y el odómetro declarado
  // ahí: es la ÚNICA lectura del kilometraje capturada en otra pantalla y con
  // foto al lado, así que sirve para desempatar cuando el km del turno es basura.
  async function listInspectionsForShifts(shiftIds) {
    if (!shiftIds || !shiftIds.length) return [];
    const { data, error } = await sb.from('inspections')
      .select('id, shift_id, vehicle_id, driver_id, kind, odometer_km, has_damage, ' +
              'review_status, performed_at, notes, inspection_photos(id)')
      .in('shift_id', shiftIds);
    if (error) throw error;
    return (data || []).map(i => Object.assign({}, i, { photoCount: (i.inspection_photos || []).length }));
  }

  // Tanqueos colgados del TURNO, no de su propia fecha: un recibo creado a las
  // 02:00 pertenece al turno que arrancó la tarde anterior, y filtrarlo por
  // created_at corre el gasto medio día respecto a las horas.
  async function listFuelReceiptsForShifts(shiftIds) {
    if (!shiftIds || !shiftIds.length) return [];
    const { data, error } = await sb.from('fuel_receipts')
      .select('id, shift_id, vehicle_id, driver_id, amount_cop, created_at')
      .in('shift_id', shiftIds);
    if (error) throw error;
    return data || [];
  }

  // ── Conjuntos (Rutas › Configuración › Conjuntos, 0112, 14-oct-2026) ─────────
  // El catálogo se llenaba solo por script; desde aquí el jefe agrega, mueve el
  // pin, renombra y desactiva. Escribir ya lo permitía p_residences_admin_all
  // (0055, solo admin). Se desactiva en vez de borrar: quien vive ahí lo conserva.

  // Activos Y desactivados (la pantalla del jefe filtra; el tripulante usa listResidences).
  async function listResidencesAdmin() {
    const { data, error } = await sb.from('residences')
      .select('id, name, latitude, longitude, access_note, is_active, zona_jefe, updated_at').order('name');
    if (error) throw error;
    return data || [];
  }

  // { residence_id: n } — tripulantes con cuenta viva que viven ahí (primera o
  // segunda unidad, 0075). Una persona con las dos unidades en el mismo conjunto cuenta una vez.
  async function residenceMemberCounts() {
    const { data, error } = await sb.from('auxiliar_profiles')
      .select('residence_id, residence_id_2, profiles(deleted_at)');
    if (error) throw error;
    const n = {};
    (data || []).forEach((a) => {
      if (a.profiles && a.profiles.deleted_at) return;
      new Set([a.residence_id, a.residence_id_2].filter(Boolean)).forEach((id) => { n[id] = (n[id] || 0) + 1; });
    });
    return n;
  }

  // Viajes ya pedidos a ese conjunto que todavía no pasan: son los que se van al
  // punto nuevo si se mueve el pin (trigger de 0112).
  async function countUpcomingTripsAt(residenceId) {
    const { count, error } = await sb.from('reservations').select('id', { count: 'exact', head: true })
      .eq('residence_id', residenceId).is('cancelled_at', null)
      .gte('required_arrival_at', new Date().toISOString());
    if (error) throw error;
    return count || 0;
  }

  // Lo que la base contesta, dicho para el jefe.
  function residenceError(e) {
    const code = e && e.code, msg = String((e && e.message) || '');
    if (code === '23505' || /duplicate|idx_residences_org_name_ci|residences_org_name_key/.test(msg)) return new Error('Ya hay un conjunto con ese nombre.');
    if (/residences_coords_oriente/.test(msg)) return new Error('Ese punto queda fuera del Oriente antioqueño. Revisa el pin.');
    if (/residences_name_len/.test(msg)) return new Error('Falta el nombre del conjunto.');
    if (code === '42501' || /row-level security/.test(msg)) return new Error('Solo un jefe puede cambiar los conjuntos. Vuelve a entrar e inténtalo de nuevo.');
    return e instanceof Error ? e : new Error(msg || 'No se pudo guardar.');
  }

  async function createResidence({ name, latitude, longitude, accessNote, zonaJefe }) {
    let org = (typeof state !== 'undefined' && state.profile) ? state.profile.organization_id : null;
    if (!org) org = (await getCurrentProfile())?.organization_id;
    if (!org) throw new Error('No pudimos determinar la organización');
    const { data, error } = await sb.from('residences').insert({
      organization_id: org, name: String(name || '').trim(), latitude, longitude,
      access_note: String(accessNote || '').trim() || null,
      zona_jefe: zonaJefe || null,   // null = «según el mapa» (0108)
    }).select('id').single();
    if (error) throw residenceError(error);
    _residencesCache = null;
    return data.id;
  }

  // patch: { name, latitude, longitude, access_note, zona_jefe, is_active } (lo que venga).
  async function updateResidence(id, patch) {
    const p = Object.assign({}, patch);
    if ('name' in p) p.name = String(p.name || '').trim();
    if ('access_note' in p) p.access_note = String(p.access_note || '').trim() || null;
    const { data, error } = await sb.from('residences').update(p).eq('id', id).select('id');
    if (error) throw residenceError(error);
    if (!data || !data.length) throw new Error('No se guardó. Vuelve a entrar e inténtalo de nuevo.');
    _residencesCache = null;
  }

  // zona = '' / null → «según el mapa» (0108): el conjunto toma la del dibujo.
  async function saveResidenceZone(id, zona) {
    const { data, error } = await sb.from('residences').update({ zona_jefe: zona || null }).eq('id', id).select('id');
    if (error) throw error;
    if (!data || !data.length) throw new Error('No se guardó. Vuelve a entrar e inténtalo de nuevo.');
  }

  // EL NÚMERO DE VUELO VIVE DENTRO DE `notes`, no en la tabla flights: la
  // reserva nace con flight_id: null y el número se pega al principio como
  // "Vuelo AV9412. " (ver createReservation). Leerlo estaba copiado tres veces
  // con tres criterios distintos, y dos de esas copias solo entendían Avianca
  // (/AV-?\d+/). Mientras el formulario fue texto libre casi nadie escribía la
  // sigla y no se notaba; desde el 11-sep-2026 el pedido del tripulante GUARDA
  // la sigla SIEMPRE, así que un "Vuelo LA1234." se habría quedado invisible
  // para el admin —casilla del vuelo vacía en Reservas y en «Mis viajes»— sin
  // que nada fallara ni se quejara. Una sola función para los tres lectores.
  //
  // Aguanta lo nuevo y lo viejo, que van a convivir en la misma tabla por años:
  //   "Vuelo AV9412."  → AV9412   canónico de hoy (sin guion, a propósito)
  //   "Vuelo AV-9412." → AV9412   lo que se escribía a mano hasta ayer
  //   "Vuelo ja 5116." → JA5116   minúscula y espacio de por medio
  //   "Vuelo 5116."    → 5116     solo dígitos: admin-rutas todavía los deduce
  function _flightFromNotes(notes) {
    const m = String(notes || '').match(/vuelo\s*:?\s*([A-Za-z]{0,3})\s*-?\s*(\d{2,5})/i);
    return m ? (m[1] + m[2]).toUpperCase() : '';
  }

  // De RESERVA (0121, 25-oct-2026): el jefe manda al tripulante a un hotel o lo
  // deja en el aeropuerto, y al terminar la asignación lo recoge AHÍ. Las mismas
  // tres llaves que acepta la base (reservations_reserve_place_chk). Las
  // coordenadas son las que dio la profa el 25-oct (Movich, Río Verde); la del
  // aeropuerto es la rotonda del terminal, la misma de las rutas.
  const RESERVE_PLACES = Object.freeze({
    rio_verde: Object.freeze({ key: 'rio_verde', name: 'Hotel Río Verde', short: 'Río Verde', hotel: true, lat: 6.156991101546355, lng: -75.4355739305156 }),
    movich: Object.freeze({ key: 'movich', name: 'Hotel Movich', short: 'Movich', hotel: true, lat: 6.1726933265356125, lng: -75.43533347469526 }),
    aero: Object.freeze({ key: 'aero', name: 'Aeropuerto JMC', short: 'Aeropuerto', hotel: false, lat: 6.1715, lng: -75.4270 }),
  });
  const reserveKey = (k) => (k && Object.prototype.hasOwnProperty.call(RESERVE_PLACES, k) ? k : null);
  const reservePlace = (k) => (reserveKey(k) ? RESERVE_PLACES[k] : null);
  const reservePlaces = () => ['rio_verde', 'movich', 'aero'].map((k) => RESERVE_PLACES[k]);

  // Lo que ESCRIBIÓ el tripulante en las notas, sin lo que les pega la app
  // (rediseño 27-sep-2026, fase 0.10). createReservation antepone «Vuelo AV9412. »
  // y el regreso del mismo día agrega « · Regreso del mismo día»: eso no es suyo,
  // y repetirlo metía un vuelo viejo en el pedido nuevo.
  // UN SOLO helper para todo el front («Repetir», la forma del viaje). Su gemelo
  // en SQL es public.notes_without_flight(text) (0086): misma expresión, así el
  // servidor y el teléfono quitan exactamente lo mismo.
  function notesUser(n) {
    return String(n || '')
      .replace(/^\s*vuelo\s*:?\s*[A-Za-z]{0,3}\s*-?\s*\d{2,5}\.\s*/i, '')
      .replace(/\s*·\s*Regreso del mismo día\s*$/i, '')
      .trim();
  }

  // `day` (YYYY-MM-DD, opcional, 10-oct-2026): el día a planear. Sin él, como
  // siempre, el próximo día con reservas desde hoy. Con él se piden SOLO las
  // reservas de ese día de Colombia (00:00 a 24:00 -05:00) — pasado, hoy o
  // mañana, aunque hoy todavía tenga traslados pendientes.
  // opts.estricto (30-dic-2026, ponerAlDia): si no se pudo leer, el error sube; null queda solo para «no hay pedidos».
  async function listRoutePlanning(tripType, day, opts) {
    // Día en hora de COLOMBIA (no UTC): un viaje de las 21:10 Col NO debe rodar
    // al día siguiente (21:10 Col = 02:10 UTC). Agrupamos por America/Bogota.
    const bogDay = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
    const pedido = (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)) ? day : null;
    // 26-oct-2026: zonas, flota, ajustes y conductores no dependen de las
    // reservas: salen A LA VEZ que ellas (antes, uno detrás de otro) y de la caché
    // corta, porque no cambian de un día a otro. Cada uno se espera abajo, en su
    // mismo try de siempre; si no hay reservas, simplemente no se usan.
    const pZonas = _cacheCorta('zonas', listRouteZones);
    const pFlota = _cacheCorta('flota', listVehiclesForShift);
    const pAjustes = _cacheCorta('ajustes', getSettings);
    const pConductores = _cacheCorta('conductores', listDrivers);
    let rows = null;
    try {
      // Ventana amplia en UTC (ayer→) para no perder madrugadas de Colombia;
      // el filtro fino por día operativo se hace abajo en hora local.
      const floor = pedido ? new Date(pedido + 'T00:00:00-05:00').toISOString()
        : new Date(Date.now() - 12 * 3600 * 1000).toISOString();
      const ceil = pedido ? new Date(Date.parse(pedido + 'T00:00:00-05:00') + 86400000).toISOString() : null;
      // El tablero mostraba solo nombre y zona: para decidir un cambio de ruta el
      // admin tenía que abrir Reservas en otra pestaña. Se traen también vuelo,
      // teléfono, notas y pernocta. Defensivo igual que listMyReservations: si
      // 0050 no está aplicada, se reintenta sin las columnas nuevas.
      // 0125: + auxiliar_profile_id (los apodos de la ruta de Julián van por tripulante).
      // 0130: + created_at (existe desde 0003): el Excel del día separa lo que se
      // pidió después del corte de las 7:40 p. m. («Late»).
      // 27-oct: + profiles.id, para abrir «Datos» del tripulante desde Asignación.
      const COLS = 'id, direction, auxiliar_profile_id, pickup_address, pickup_latitude, pickup_longitude, required_arrival_at, status_h2a, status_a2h, notes, created_at, auxiliar_profiles(profiles(id, full_name, phone)), flights(flight_number)';
      const q = cols => {
        let b = sb.from('reservations').select(cols)
          .is('cancelled_at', null)
          .gte('required_arrival_at', floor);
        if (ceil) b = b.lt('required_arrival_at', ceil);
        return b.order('required_arrival_at', { ascending: true });
      };
      // La residencia (0055) es lo que permite tratar una portería como UNA
      // parada: dos tripulantes del mismo conjunto son un solo frenazo. Va en
      // su propio reintento porque main todavía no tiene la 0055.
      // 0062: la zona de Julián viaja pegada a la residencia. Escalón propio de
      // la cascada: sin la migración se cae al select de al lado y el tablero
      // programa con el modelo calculado, como antes.
      // 0092: trabajo en tierra, escalón propio encima de todo. Sin la migración
      // se cae al de siempre y el tablero trata a todos como si vinieran en vuelo.
      // El sector del conjunto (0055) es solo la etiqueta que se muestra en
      // Asignación v2 («Olivar · Llanogrande»); va en su propio escalón.
      // 0121: de reserva (hotel o aeropuerto), escalón propio encima de todo.
      let res = await q(COLS + ', is_overnight, is_firm, residence_id, residences(name, zona_jefe, sector), ground_ops, reserve_place');
      if (res.error) res = await q(COLS + ', is_overnight, is_firm, residence_id, residences(name, zona_jefe, sector), ground_ops');
      if (res.error) res = await q(COLS + ', is_overnight, is_firm, residence_id, residences(name, zona_jefe), ground_ops');
      if (res.error) res = await q(COLS + ', is_overnight, is_firm, residence_id, residences(name, zona_jefe)');
      if (res.error) res = await q(COLS + ', is_overnight, is_firm, residence_id, residences(name)');
      if (res.error) res = await q(COLS + ', is_overnight, is_firm');
      if (res.error) res = await q(COLS);
      if (res.error) throw res.error;
      rows = res.data;
    } catch (e) { if (opts && opts.estricto) throw e; return null; } // RLS / tabla ausente → demo
    if (!rows || !rows.length) return null;

    let day0;
    if (pedido) {
      day0 = pedido;
      rows = rows.filter(r => bogDay(r.required_arrival_at) === pedido);
      if (!rows.length) return null;
    } else {
      // Día operativo más próximo (en hora de Colombia) con reservas.
      const todayBog = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
      const upcoming = rows.filter(r => bogDay(r.required_arrival_at) >= todayBog);
      if (!upcoming.length) return null;
      day0 = bogDay(upcoming[0].required_arrival_at);
      rows = upcoming.filter(r => bogDay(r.required_arrival_at) === day0);
    }

    // Zonas dibujadas (0108): la parada que no tiene zona puesta a mano toma la
    // del dibujo que contiene su punto de recogida. Eso cubre también a quien
    // vive en casa con pin propio, que no tiene conjunto. Sin la migración la
    // lista llega vacía y queda solo lo puesto a mano, como antes.
    let dibujos = [];
    try { dibujos = (await pZonas) || []; } catch (e) { dibujos = []; }
    const efectiva = typeof zonaEfectiva === 'function' ? zonaEfectiva : (m) => ({ zona: m || null });

    const aux = {}, colors = {};
    rows.forEach((r, i) => {
      const key = 'r' + String(r.id).slice(0, 8);
      const type = r.direction === 'airport_to_home' ? 'lle' : 'sal';
      const parts = (r.pickup_address || '').split(',');
      aux[key] = {
        n: r.auxiliar_profiles?.profiles?.full_name || 'Auxiliar',
        // La zona sale del catálogo cuando existe. Partir la dirección por comas
        // era adivinar: si el auxiliar escribía "…, El Porvenir, Rionegro" la
        // zona de todos quedaba "Rionegro" y el agrupamiento no servía de nada.
        zona: r.residences?.name
          || (parts.length > 1 ? parts[parts.length - 1] : parts[0] || '—').trim(),
        // Llave de PARADA: dos reservas de la misma residencia son una portería.
        resId: r.residence_id || null,
        // Zona de la tabla de tiempos de Julián (0062): la puesta a mano o, si
        // no hay, la del dibujo (0108). null = sin zona → esa parada se
        // programa con el modelo calculado, como antes.
        zonaJefe: efectiva(r.residences?.zona_jefe || null, dibujos, r.pickup_latitude, r.pickup_longitude).zona,
        sector: r.residences?.sector || '',
        dir: r.pickup_address || '',
        lat: r.pickup_latitude, lng: r.pickup_longitude,
        dl: rtHHMM(r.required_arrival_at),
        pax: 1, type, reservationId: r.id, auxId: r.auxiliar_profile_id || null,
        profileId: r.auxiliar_profiles?.profiles?.id || null,
        // Contexto para decidir sin salir del tablero.
        tel: r.auxiliar_profiles?.profiles?.phone || '',
        // El número de vuelo decide cuánto tarda el desembarque (0058), así que
        // ya no vale reconocer solo los "AV1234": el formulario deja escribir
        // JA5116, P57433 o los dígitos pelados, y todos cuentan. La regex que
        // vivía aquí se mudó a _flightFromNotes, que ahora es la misma para los
        // tres lectores del vuelo (11-sep-2026).
        // En tierra (0092) no hay vuelo aunque las notas traigan uno viejo; de
        // reserva (0121) tampoco.
        vuelo: r.ground_ops === true || reserveKey(r.reserve_place) ? '' : (r.flights?.flight_number || _flightFromNotes(r.notes)),
        // Trabajo en tierra (0092): en una llegada la hora es la de salir del
        // terminal y NO se le suma desembarque (rtDeplaneOf, admin-rutas).
        // De reserva (0121) es lo mismo para el optimizador: su hora es la de
        // fin de la asignación, sin vuelo ni desembarque. Por eso `tierra` va en
        // true también con reserva (TODA la lógica de llegadas lo lee) y los
        // textos miran `reserva` primero para no decir «tierra».
        tierra: r.ground_ops === true || !!reserveKey(r.reserve_place),
        notas: r.notes || '',
        // 'rio_verde' | 'movich' | 'aero' | null.
        reserva: reserveKey(r.reserve_place),
        // 'hotel' = va al HOTEL (o sale de él). Hasta el 25-oct salía de la
        // PERNOCTA (is_overnight), que es dormir fuera, no el hotel: el tablero
        // pintaba «Hotel» a quien no iba (Julián: «Juan Martínez LLEGA»).
        hotel: !!(reservePlace(r.reserve_place) && reservePlace(r.reserve_place).hotel),
        pernocta: !!r.is_overnight,
        // 0130: cuándo se pidió y para cuándo (el corte de pedidos sale de ahí).
        createdAt: r.created_at || null, at: r.required_arrival_at || null,
      };
      colors[key] = RT_PALETTE[i % RT_PALETTE.length];
    });

    // Carros: SOLO vehículos reales de la flota. Antes, si no había vehículos,
    // se inventaban un RD-01 y un RD-02 — y el admin podía armar y publicar un
    // plan contra carros que no existen (saveRoutePlan los descarta sin
    // vehicleId, así que el plan se perdía en silencio). Sin vehículos se
    // devuelve `noVehicles` y el tablero lo dice.
    let cars = [], flota = null;
    try {
      const vs = flota = await pFlota;
      // CUÁNTOS CARROS PLANEA EL TABLERO. Estaba clavado en 2 y por eso el
      // tercer vehículo de la flota no existía para el planeador. Medido en las
      // correcciones de Julián del 20 y 21 de agosto, **sus propios planes
      // necesitan 3 carros simultáneos** (pico 11:35 y 16:00): los 2 de los
      // trabajadores más el suyo o un Uber. Con 2 el plan deja 6-9 traslados
      // marcados "quizás no haya carro" que en la realidad sí se hacen.
      // Se configura en Ajustes; si la columna no existe todavía se comporta
      // como siempre (2).
      const nCarros = Math.max(1, Number((await pAjustes)?.route_cars_count) || 2);
      // 25-oct-2026 (0124): el plan va por CONDUCTOR. Antes estos carros eran los
      // primeros de la flota en orden alfabético («HYU376») y el plan no sabía
      // cuál iba a salir de verdad: el carro lo define el conductor al iniciar
      // turno (elige e inspecciona) y la base se lo pone a sus vueltas. Aquí son
      // «Carro 1…N»; el cupo es el más común de la flota (empate: el menor).
      if ((vs || []).length) {
        const cuenta = {};
        vs.forEach(v => { const c = Number(v.capacity) || 4; cuenta[c] = (cuenta[c] || 0) + 1; });
        const cupo = Number(Object.keys(cuenta).sort((a, b) => (cuenta[b] - cuenta[a]) || (a - b))[0]) || 4;
        cars = Array.from({ length: nCarros }, (_, i) => ({ id: 'Carro ' + (i + 1), avail0: '00:00', driver: null, capacity: cupo, vehicleId: null }));
      }
    } catch (_) {}
    if (!cars.length) return { aux: {}, colors: {}, cars: [], drivers: [], plan: {}, source: 'empty', day: day0, noVehicles: true };
    let drivers = [];
    try {
      const ds = await pConductores;
      drivers = (ds || []).map((d, i) => ({ id: d.id, n: d.full_name || d.name || 'Conductor', turno: 'Mañana', c: RT_PALETTE[i % RT_PALETTE.length], tel: d.phone || '' }));
    } catch (_) {}
    // `flota`: la misma lista de vehículos, para que Asignación ponga la placa de
    // «Carro 1» (0132) sin volver a pedirla.
    return { aux, colors, cars, drivers, plan: {}, source: 'live', day: day0, flota: flota || [] };
  }

  // ---- Auxiliar (pasajero) ----
  let _myAuxId = null;
  async function getMyAuxiliarProfileId() {
    if (_myAuxId) return _myAuxId;
    const { data: u } = await sb.auth.getUser();
    const uid = u?.user?.id; if (!uid) return null;
    const { data, error } = await sb.from('auxiliar_profiles').select('id').eq('profile_id', uid).maybeSingle();
    if (error || !data) return null;
    _myAuxId = data.id; return _myAuxId;
  }
  // Mapea el estado de la reserva (enum BD) al estado simple de la UI del auxiliar.
  function _auxTripStatus(r) {
    const s = r.status_h2a || r.status_a2h;
    // Cancelado y no-show son finales y visibles: antes caían al 'pending' del
    // final y el auxiliar veía "Sin rutear" en un viaje que ya no existía.
    if (r.cancelled_at || s === 'cancelled') return 'cancelled';
    if (s === 'no_show') return 'noshow';
    if (['assigned', 'driver_assigned', 'ready'].includes(s)) return 'assigned';
    if (['en_route', 'at_pickup'].includes(s)) return 'onway';
    if (['on_board', 'picked_up', 'en_route_home'].includes(s)) return 'onboard';
    if (s === 'delivered') return 'done';
    return 'pending';
  }
  // Las reservas del auxiliar. Trae también las CANCELADAS (su historial es
  // suyo: si canceló ayer tiene derecho a verlo) — antes se filtraban y el
  // viaje simplemente desaparecía de la pantalla sin explicación.
  // Defensivo: si 0050 no está aplicada, cae al SELECT sin columnas nuevas.
  async function listMyReservations() {
    const apId = await getMyAuxiliarProfileId(); if (!apId) return null;
    const COLS = 'id, direction, pickup_address, pickup_latitude, pickup_longitude, required_arrival_at, status_h2a, status_a2h, notes, cancelled_at, rating, flights(flight_number)';
    const q = cols => sb.from('reservations').select(cols)
      .eq('auxiliar_profile_id', apId).order('required_arrival_at', { ascending: true });
    // residence_id se pide en el escalón de más columnas (0055): lo usa
    // "Repetir el de siempre" para volver al mismo conjunto sin preguntar.
    // 0069: el nivel de servicio y el estado de la solicitud de privado.
    // 0075: residence_unit, para que «Repetir el de siempre» vuelva al mismo
    // apartamento y no solo al mismo conjunto.
    // 0085: calculated_pickup_at es la hora de recogida PUBLICADA (la escribe la
    // base desde el plan con conductor). Va en el escalón de arriba: sin 0085 la
    // columna existe pero siempre está NULL, así que el respaldo es el mismo.
    const TOP = COLS + ', is_overnight, is_firm, ready_confirmed_at, cancellation_reason, residence_id, residence_unit, service_level, private_status, price_cop, private_reject_reason';
    // 0092: trabajo en tierra, en su propio escalón encima de todo (sin la
    // migración se cae al de 0085 y el viaje se lee como uno con vuelo). created_at
    // existe desde 0003: con él se sabe cuál fue el ÚLTIMO pedido (el interruptor
    // de «en tierra» arranca como ese).
    // 0121: el lugar de la reserva, escalón propio encima de todo.
    let { data, error } = await q(TOP + ', calculated_pickup_at, created_at, ground_ops, reserve_place');
    if (error) ({ data, error } = await q(TOP + ', calculated_pickup_at, created_at, ground_ops'));
    if (error) ({ data, error } = await q(TOP + ', calculated_pickup_at'));
    if (error) ({ data, error } = await q(TOP));
    if (error) ({ data, error } = await q(COLS + ', is_overnight, is_firm, ready_confirmed_at, cancellation_reason, residence_id, service_level, private_status, price_cop, private_reject_reason'));
    if (error) ({ data, error } = await q(COLS + ', is_overnight, is_firm, ready_confirmed_at, cancellation_reason, residence_id'));
    if (error) ({ data, error } = await q(COLS + ', is_overnight, is_firm, ready_confirmed_at, cancellation_reason'));
    if (error) ({ data, error } = await q(COLS));
    if (error) return null;
    return (data || []).map(r => ({
      id: r.id, type: r.direction === 'airport_to_home' ? 'lle' : 'sal',
      residenceId: r.residence_id || null,
      residenceUnit: r.residence_unit || null,
      level: r.service_level || 'shared',
      privateStatus: r.private_status || null,
      price: r.price_cop != null ? r.price_cop : null,
      privateReason: r.private_reject_reason || '',
      flight: reserveKey(r.reserve_place) ? '' : (r.flights?.flight_number || _flightFromNotes(r.notes)),
      // EN HORA DE BOGOTÁ (fase 0.8). Antes date era el día UTC (slice) y time
      // la hora del reloj del teléfono: un traslado entre las 19:00 y las 23:59
      // caía en el día siguiente («Mañana» en vez de «Hoy»).
      date: _bogDay(r.required_arrival_at), time: _bogHM(r.required_arrival_at),
      address: r.pickup_address, lat: r.pickup_latitude, lng: r.pickup_longitude,
      notes: r.notes || '', notesUser: notesUser(r.notes),
      // Hora de recogida publicada (0085) o null: nunca se inventa.
      pickupAt: r.calculated_pickup_at || null,
      status: _auxTripStatus(r), driver: null,
      cancelledAt: r.cancelled_at || null, cancelReason: r.cancellation_reason || '',
      isPernocta: !!r.is_overnight, isReserva: r.is_firm !== false,
      readyAt: r.ready_confirmed_at || null,
      rated: r.rating != null, rating: r.rating || 0,
      // 0092. false también cuando la columna no llegó (escalón de abajo).
      groundOps: r.ground_ops === true,
      // 0121: de reserva en un hotel o en el aeropuerto (null = vuelo).
      reservePlace: reserveKey(r.reserve_place),
      createdAt: r.created_at || null,
    }));
  }
  // ---- Catálogo de residencias para el auxiliar (0055) ----
  //
  // La 0055 se escribió para esto y llevaba desde julio sin usarse en la app del
  // pasajero: "El auxiliar ELIGE su conjunto de una lista; no escribe". Hasta hoy
  // seguía escribiendo texto libre que geocodificábamos con Nominatim, que de los
  // 41 conjuntos donde vive la tripulación conoce 4.
  //
  // Lee con la política de organización (p_residences_select_org), no hace falta
  // RPC. Solo lo que el auxiliar necesita para elegir: nombre, sector y la coord
  // verificada para pintarle el mapa. `access_note` viene en el SELECT pero hoy
  // está vacía en las 41 filas: quien la muestre debe hacerlo solo si trae texto.
  let _residencesCache = null;
  async function listResidences() {
    if (_residencesCache) return _residencesCache;
    const { data, error } = await sb.from('residences')
      .select('id, name, sector, access_note, latitude, longitude')
      .eq('is_active', true).order('name');
    if (error) return null;
    _residencesCache = data || [];
    return _residencesCache;
  }

  // El punto guardado del auxiliar. 64 de los 102 perfiles ya traen residence_id
  // (lo llenó la operación al sembrar el catálogo), así que para la mayoría el
  // paso 3 se resuelve de un toque desde el primer día.
  // Devuelve null si no hay sesión de auxiliar; {} si la hay pero está vacío.
  async function getMyAuxiliarPlace() {
    const { data: u } = await sb.auth.getUser();
    const uid = u?.user?.id; if (!uid) return null;
    // El embed va con el NOMBRE de la llave foránea, no como `residences(...)`:
    // desde 0075 hay DOS caminos de auxiliar_profiles a residences y PostgREST
    // responde PGRST201 («ambiguous embedding») si no se le dice cuál. El
    // nombre existe desde 0055, así que sirve también en el escalón de abajo.
    const BASE = 'id, residence_id, home_address, home_latitude, home_longitude, residences!auxiliar_profiles_residence_id_fkey(id, name, sector, latitude, longitude)';
    // La segunda unidad (0075) va en su propio escalón: si la columna no
    // existiera, el auxiliar sigue trabajando con una sola como siempre.
    const q = (cols) => sb.from('auxiliar_profiles').select(cols).eq('profile_id', uid).maybeSingle();
    const TOP = BASE + ', residence_unit, residence_unit_2, residence_id_2, residencia2:residences!auxiliar_profiles_residence_id_2_fkey(id, name, sector, latitude, longitude)';
    // LA AEROLÍNEA VA EN UN ESCALÓN PROPIO, ENCIMA DE TODO (11-sep-2026). La
    // sigla (AV, JA, P5, LA) es lo que el pedido de traslado usa para llenarle
    // el prefijo del número de vuelo al tripulante. Se pide como escalón nuevo
    // y no metiéndola en TOP: si el embed a `airlines` fallara —RLS de esa
    // tabla, o una base sin airline_id— se caería TODO el escalón compartido y
    // el tripulante perdería su conjunto y su apartamento por un chip de dos
    // letras. Así, lo peor que pasa es que el chip salga vacío.
    let { data, error } = await q(TOP + ', airlines(iata_code)');
    if (error) ({ data, error } = await q(TOP));
    if (error) ({ data, error } = await q(BASE + ', residence_unit'));
    if (error) ({ data, error } = await q(BASE));
    if (error || !data) return null;
    return {
      residenceId: data.residence_id || null,
      residence: data.residences || null,
      unit: data.residence_unit || '',
      residenceId2: data.residence_id_2 || null,
      residence2: data.residencia2 || null,
      unit2: data.residence_unit_2 || '',
      homeAddress: data.home_address || '',
      homeLat: data.home_latitude, homeLng: data.home_longitude,
      // '' cuando no hay aerolínea en el perfil, cuando esa aerolínea no tiene
      // iata_code cargado, o cuando el escalón de arriba no pasó.
      airlineIata: (data.airlines?.iata_code || '').toUpperCase(),
    };
  }

  // La cabecera del tripulante para el rediseño (27-sep-2026): lo que pintan el
  // Perfil («Auxiliar · Avianca · desde mar 2026», Mi residencia) y el pedido
  // (nivel preferido, punto de encuentro). Es `Auxiliar.header` (H en el plan).
  //
  // El teléfono NO viene aquí: ya llega en getCurrentProfile.
  // Degrada por escalones: las columnas de 0086 (preferred_service_level,
  // meeting_point) van arriba y, si no existen, se piden sin ellas; la
  // aerolínea en su escalón, igual que en getMyAuxiliarPlace.
  // Devuelve null sin sesión de auxiliar o si todo falla: nunca datos inventados.
  async function getMyAuxHeader() {
    const { data: u } = await sb.auth.getUser();
    const uid = u?.user?.id; if (!uid) return null;
    const q = (cols) => sb.from('auxiliar_profiles').select(cols).eq('profile_id', uid).maybeSingle();
    const RES = 'residences!auxiliar_profiles_residence_id_fkey(id, name, sector)';
    const RES2 = 'residencia2:residences!auxiliar_profiles_residence_id_2_fkey(id, name, sector)';
    const BASE = `id, joined_at, residence_id, residence_unit, residence_id_2, residence_unit_2, ${RES}, ${RES2}`;
    const NUEVAS = ', preferred_service_level, meeting_point';
    const AIR = ', airlines(id, name, iata_code)';
    // 0106: personal de tierra, en su propio escalón encima de todo.
    let { data, error } = await q(BASE + NUEVAS + ', ground_staff' + AIR);
    if (error) ({ data, error } = await q(BASE + NUEVAS + AIR));
    if (error) ({ data, error } = await q(BASE + AIR));
    if (error) ({ data, error } = await q(BASE));
    if (error) ({ data, error } = await q(`id, residence_id, residence_unit, ${RES}`));
    if (error || !data) return null;
    const lvl = data.preferred_service_level;
    return {
      auxProfileId: data.id,
      joinedAt: data.joined_at || null,
      airlineId: data.airlines?.id || null,
      airlineName: data.airlines?.name || '',
      airlineIata: (data.airlines?.iata_code || '').toUpperCase(),
      groundStaff: data.ground_staff === true,
      preferredLevel: lvl === 'private' || lvl === 'shared' ? lvl : null,
      meetingPoint: data.meeting_point || '',
      residenceId: data.residence_id || null,
      residence: data.residences || null,
      unit: data.residence_unit || '',
      residenceId2: data.residence_id_2 || null,
      residence2: data.residencia2 || null,
      unit2: data.residence_unit_2 || '',
    };
  }

  // La sigla de la aerolínea del tripulante, sola y cacheada. La pide el pedido
  // de traslado para entrar con el prefijo puesto ("AV" + los dígitos que él
  // teclea) en vez de hacerlo escribir "AV-9412" entero, que es de donde salían
  // los "av9412", los "9412" pelados y los tres formatos distintos en la misma
  // tabla.
  //
  // Se cachea porque la aerolínea de una persona no cambia mientras tiene la
  // app abierta. Solo se guarda el acierto: si vuelve vacía (sin sesión todavía,
  // o el perfil sin aerolínea) se vuelve a intentar en el siguiente ingreso, que
  // es justo lo que hace el botón «Reintentar».
  let _myIata = null;
  async function getMyAirlineIata() {
    if (_myIata) return _myIata;
    let v = '';
    try { const p = await getMyAuxiliarPlace(); v = (p && p.airlineIata) || ''; } catch (_) {}
    _myIata = v;
    return v;
  }

  // Guarda el conjunto elegido como SU punto (p_auxiliar_profiles_update_own).
  // No es cosmético: la próxima reserva arranca con el punto ya puesto, y el
  // trigger fill_reservation_pickup() lo usa como respaldo si alguna vez llega
  // una reserva sin residencia.
  async function saveMyResidence(residenceId) {
    const { data: u } = await sb.auth.getUser();
    const uid = u?.user?.id; if (!uid) throw new Error('Sin sesión');
    const { error } = await sb.from('auxiliar_profiles')
      .update({ residence_id: residenceId || null }).eq('profile_id', uid);
    if (error) throw error;
    return true;
  }

  // Crea una reserva del auxiliar autenticado (RLS: solo la suya).
  // Pernocta y "reserva en firme" se preguntaban en el formulario y se botaban:
  // desde 0050 tienen columna y llegan al admin.
  //
  // Con residencia elegida NO mandamos coordenadas: las pone el trigger
  // fill_reservation_pickup() desde el catálogo. Mandarlas desde el cliente
  // sería dejar que el teléfono decida dónde queda una portería que la
  // operación ya midió a mano.
  async function createReservation(f) {
    const apId = await getMyAuxiliarProfileId(); if (!apId) throw new Error('Sin perfil de auxiliar');
    const isLle = f.type === 'lle';
    // De reserva (0121): Río Verde, Movich o Aero. Solo vale con uno de los
    // tres y nunca en tierra (el formulario ya lo cuida; aquí se repite).
    const lugar = f.groundOps === true ? null : reserveKey(f.reservePlace);
    // En tierra (0092) no hay vuelo: aunque el formulario haya quedado con uno
    // escrito de antes de encender el interruptor, no se pega a las notas. De
    // reserva tampoco.
    const vuelo = f.groundOps === true || lugar ? '' : (f.flight || '');
    const notes = (vuelo ? 'Vuelo ' + vuelo + '. ' : '') + (f.notes || '');
    const payload = {
      auxiliar_profile_id: apId, flight_id: null,
      direction: isLle ? 'airport_to_home' : 'home_to_airport',
      status_h2a: isLle ? null : 'requested', status_a2h: isLle ? 'scheduled' : null,
      pickup_address: f.address, pickup_latitude: f.lat, pickup_longitude: f.lng,
      required_arrival_at: f.date + 'T' + f.time + ':00-05:00', notes: notes.trim() || null,
    };
    // is_firm ya no se pregunta (0121: «reserva» era otra cosa): queda en true.
    // La pernocta no va con una reserva: no es un vuelo con noche fuera.
    const extra = { is_overnight: !lugar && !!f.isPernocta, is_firm: true };
    // La residencia va en su propio escalón de degradación: si la columna no
    // existiera (0055 sin aplicar) se reintenta sin ella y la reserva igual se
    // crea con el texto y el pin, que es el camino de excepción de siempre.
    // 0075: con dos unidades el apartamento cambia por pedido, así que viaja en
    // la reserva. Si no viene, el trigger lo hereda del perfil (el de la unidad
    // que corresponda al conjunto, no el de la otra).
    const withRes = f.residenceId
      ? { residence_id: f.residenceId, ...(f.residenceUnit ? { residence_unit: f.residenceUnit } : {}) }
      : {};
    // 0069. Solo se manda el NIVEL: el estado 'requested' y el precio los pone el
    // servidor en guard_private_insert(), para que no se pueda pactar una tarifa
    // ni auto-aprobarse desde el teléfono.
    //
    // «Prefiero silencio» (quiet_ride, 0086) va DENTRO del nivel: solo existe en
    // privado (CHECK reservations_quiet_only_private). Las maletas (bags, 0086)
    // van en su propio escalón.
    const isPriv = f.level === 'private';
    const lvlMin = isPriv ? { service_level: 'private' } : {};
    const withLvl = isPriv ? { ...lvlMin, ...(f.quietRide ? { quiet_ride: true } : {}) } : {};
    const bagsN = Number(f.bags);
    const withBags = (f.bags != null && f.bags !== '' && Number.isFinite(bagsN)) ? { bags: Math.max(0, Math.min(3, Math.round(bagsN))) } : {};
    const withResId = f.residenceId ? { residence_id: f.residenceId } : {};

    // LA ESCALERA DE DEGRADACIÓN SOLO BAJA POR COLUMNAS QUE FALTAN (fase 0.9).
    // Antes cada escalón reintentaba ante CUALQUIER error, y un privado que el
    // servidor rechazaba (guard_private_insert, la camioneta ocupada, lo que
    // fuera) se creaba EN SILENCIO como compartido. Ahora:
    //   · solo se reintenta si el error es «esa columna no existe»
    //     (PGRST204 de PostgREST, 42703 de Postgres);
    //   · el privado NUNCA pierde su service_level: si falla, se lanza;
    //   · la suspensión (42501, guard_suspended_reservation) y cualquier otro
    //     error salen tal cual, sin reintento.
    const faltaCol = e => !!e && (e.code === 'PGRST204' || e.code === '42703');
    const escalones = [
      { ...payload, ...extra, ...withRes, ...withLvl, ...withBags },
      { ...payload, ...extra, ...withRes, ...withLvl },               // sin maletas
      { ...payload, ...extra, ...withRes, ...lvlMin },                // sin silencio
      { ...payload, ...extra, ...withResId, ...lvlMin },              // sin apartamento
      { ...payload, ...extra, ...lvlMin },                            // sin residencia
      { ...payload, ...lvlMin },                                      // sin pernocta/firme
    ];
    // TRABAJO EN TIERRA (0092, 29-sep-2026). Solo se manda cuando es verdad: el
    // traslado de siempre no lleva la columna y no cambia en nada. Viaja en TODOS
    // los escalones —no es un detalle que se suelte primero— y solo se suelta si
    // el error dice que ES ella la que falta (0092 sin aplicar): ahí la reserva
    // igual se crea, porque dejar a alguien sin carro por una columna es peor.
    // Lo que se pierde en ese caso lo dice el aviso de consola: el tablero no
    // sabrá que no hay desembarque y en una llegada le sumará el de respaldo.
    let conTierra = f.groundOps === true;
    // REINTENTAR SIN DUPLICAR (29-nov-2026). El 28-nov una tripulante pidió su
    // traslado de las 4:00 a. m., el pedido nunca salió del teléfono y la app no
    // se lo dijo. Ahora un guardado que falla o no responde se puede reintentar
    // (auxiliar.js), y para que el reintento de un pedido que SÍ había alcanzado
    // a quedar no cree dos reservas, el id lo pone el teléfono (f._rid) y viaja
    // igual en cada intento: si la base contesta «ese id ya existe» (23505 sobre
    // la llave primaria) es que el primero quedó, y se devuelve ese mismo. Sin
    // f._rid (navegador sin crypto.randomUUID) todo sigue como siempre.
    let rid = (typeof f._rid === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(f._rid)) ? f._rid : null;
    const vistos = new Set();
    let data = null, error = null;
    for (let i = 0; i < escalones.length; i++) {
      // La reserva (0121) viaja en TODOS los escalones y no se suelta nunca:
      // sin el lugar el carro iría al aeropuerto. Si la columna faltara, no se crea.
      const row = { ...escalones[i], ...(conTierra ? { ground_ops: true } : {}), ...(lugar ? { reserve_place: lugar } : {}), ...(rid ? { id: rid } : {}) };
      const k = JSON.stringify(Object.keys(row).sort());
      if (vistos.has(k)) continue;          // escalón idéntico al anterior: no se repite
      vistos.add(k);
      const resp = await sb.from('reservations').insert(row).select('id').single();
      data = resp.data; error = resp.error;
      if (!error) break;
      if (rid && error.code === '23505' && /reservations_pkey|\(id\)/i.test(String(error.message || '') + ' ' + String(error.details || ''))) {
        // Solo vale si la fila es de verdad suya (la RLS no deja leer la de otro).
        const ya = await sb.from('reservations').select('id').eq('id', rid).maybeSingle();
        if (!ya.error && ya.data && ya.data.id) return ya.data.id;
      }
      // RED DE SEGURIDAD del id propio: si la base CONTESTÓ que no (hay estado
      // HTTP: no fue la red) a una fila que lleva el id del teléfono, ese mismo
      // escalón se repite SIN id, que es exactamente el pedido de siempre. Como la
      // base contestó con error esa fila no quedó, así que repetir no duplica; y un
      // rechazo de negocio (suspendida, pausada, privado, columna que falta) vuelve
      // a salir igual en el intento sin id y sigue su camino de siempre. Si fue la
      // red (estado 0) NO se repite aquí: no se sabe si quedó, y eso lo resuelve el
      // reintento con el mismo id. Lo peor que puede pasar es lo de antes de hoy.
      // Solo 4xx (la base rechazó la fila): un 5xx o un 408 pueden venir de la
      // pasarela con la fila ya guardada, y repetir sin id sí podría duplicar.
      const st = Number(resp.status);
      if (rid && st >= 400 && st < 500 && st !== 408) { rid = null; i--; continue; }
      if (!faltaCol(error)) throw error;
      if (conTierra && /ground_ops/i.test(String(error.message || '') + ' ' + String(error.details || ''))) {
        console.warn('[createReservation] sin la columna ground_ops (0092): la reserva sale sin la marca de «en tierra»');
        conTierra = false; i--;              // el MISMO escalón, sin la columna
      }
    }
    if (error) throw error;
    return data.id;
  }

  // ---- Traslado privado (0069) ----
  //
  // El cupo NO es un parámetro: es un hecho. Hay una camioneta, luego hay como
  // máximo un privado a la vez. Se pregunta al servidor porque el auxiliar no
  // puede leer las reservas de los demás para averiguarlo por su cuenta.
  async function privateBusyAt(whenISO, excludeId) {
    const { data, error } = await sb.rpc('private_vehicle_busy_at', {
      p_when: whenISO, p_exclude: excludeId || null,
    });
    if (error) throw error;
    return data === true;
  }

  // El jefe aprueba o rechaza. El precio y el vehículo los pone el servidor: acá
  // no se mandan para que no haya forma de pactar una tarifa desde el cliente.
  async function decidePrivate(reservationId, approve, reason) {
    const { data, error } = await sb.rpc('admin_decide_private', {
      p_reservation_id: reservationId, p_approve: !!approve, p_reason: reason || null,
    });
    if (error) throw error;
    return data || { ok: true };
  }

  // 29-nov-2026 (0186) · El jefe cambia la hora y/o el vuelo de un pedido que YA
  // existe. Hasta hoy no había cómo: «Cambiar hora» solo corre la hora de la
  // vuelta, y para corregir un vuelo demorado coordinación cancelaba y volvía a
  // crear el traslado (unas 40 veces desde el 20-nov). La regla vive en la base
  // (admin_change_reservation); sin la migración aplicada lanza el error de
  // PostgREST «no existe la función» (PGRST202) y quien llama lo dice.
  async function adminChangeReservation(reservationId, whenISO, flight) {
    const { data, error } = await sb.rpc('admin_change_reservation', {
      p_reservation_id: reservationId, p_when: whenISO || null, p_flight: flight == null ? null : String(flight),
    });
    if (error) throw error;
    return data || { ok: true };
  }

  // Cola de privados para el jefe. Los pendientes primero: son los que exigen
  // una decisión suya, y mientras no la tome el auxiliar está esperando.
  async function listPrivateRequests() {
    const COLS = 'id, direction, pickup_address, required_arrival_at, notes, cancelled_at, '
      + 'service_level, private_status, price_cop, private_reject_reason, private_decided_at, '
      + 'auxiliar_profiles(profiles(id, full_name, phone)), vehicles:private_vehicle_id(license_plate, brand, model)';
    const { data, error } = await sb.from('reservations').select(COLS)
      .eq('service_level', 'private')
      .order('required_arrival_at', { ascending: true });
    if (error) return null;
    return (data || []).map(r => ({
      id: r.id,
      type: r.direction === 'airport_to_home' ? 'lle' : 'sal',
      addr: r.pickup_address || '',
      whenISO: r.required_arrival_at,
      date: (r.required_arrival_at || '').slice(0, 10),
      time: rtHHMM(r.required_arrival_at),
      notes: r.notes || '',
      status: r.private_status,
      price: r.price_cop,
      reason: r.private_reject_reason || '',
      decidedAt: r.private_decided_at || null,
      cancelled: !!r.cancelled_at,
      who: r.auxiliar_profiles?.profiles?.full_name || 'Auxiliar',
      whoId: r.auxiliar_profiles?.profiles?.id || null,
      phone: r.auxiliar_profiles?.profiles?.phone || '',
      plate: r.vehicles?.license_plate || null,
      vehicle: r.vehicles ? [r.vehicles.brand, r.vehicles.model].filter(Boolean).join(' ') : null,
    }));
  }

  // Flota para el desplegable de Ajustes: cuál vehículo es la camioneta.
  async function listVehiclesBasic() {
    const { data, error } = await sb.from('vehicles')
      .select('id, license_plate, brand, model, capacity, status')
      .is('deleted_at', null).order('license_plate');
    if (error) return null;
    return (data || []).map(v => ({
      id: v.id, plate: v.license_plate,
      label: [v.brand, v.model].filter(Boolean).join(' ') || v.license_plate,
      capacity: v.capacity, status: v.status,
    }));
  }

  // El auxiliar cancela SU traslado (RPC de 0050). Devuelve el profile_id del
  // conductor afectado (o null) para que el frontend le avise por push.
  async function cancelMyReservation(reservationId, reason) {
    const { data, error } = await sb.rpc('auxiliar_cancel_reservation', {
      p_reservation_id: reservationId, p_reason: reason || null,
    });
    if (error) throw error;
    return data || { ok: true };
  }
  // Un admin cancela el traslado de un auxiliar (vuelo caído, cambio de plan).
  async function adminCancelReservation(reservationId, reason) {
    const { data, error } = await sb.rpc('admin_cancel_reservation', {
      p_reservation_id: reservationId, p_reason: reason || null,
    });
    if (error) throw error;
    return data || { ok: true };
  }
  // "Confirmar mi recogida": antes solo cambiaba una variable en memoria.
  async function confirmReservationReady(reservationId) {
    const { error } = await sb.rpc('auxiliar_confirm_ready', { p_reservation_id: reservationId });
    if (error) throw error;
    return true;
  }

  // Tabla de reservas del admin (módulo Reservas). Ventana de días alrededor de
  // hoy en hora de Colombia. Incluye canceladas: el admin necesita ver qué se
  // cayó, no solo lo que sigue en pie.
  async function listReservationsAdmin(daysBack, daysFwd) {
    const back = daysBack == null ? 1 : daysBack, fwd = daysFwd == null ? 7 : daysFwd;
    const from = new Date(Date.now() - back * 86400000).toISOString();
    const to = new Date(Date.now() + fwd * 86400000).toISOString();
    const COLS = 'id, direction, pickup_address, required_arrival_at, status_h2a, status_a2h, notes, cancelled_at, created_at, rating, rating_tags, rated_at, auxiliar_profiles(profiles(id, full_name, phone))';
    const q = cols => sb.from('reservations').select(cols)
      .gte('required_arrival_at', from).lte('required_arrival_at', to)
      .order('required_arrival_at', { ascending: true });
    // 0092 (trabajo en tierra) en su propio escalón encima: sin la migración se
    // lee como antes.
    // 0121 (de reserva) encima de todo.
    let { data, error } = await q(COLS + ', is_overnight, is_firm, cancellation_reason, ready_confirmed_at, ground_ops, reserve_place');
    if (error) ({ data, error } = await q(COLS + ', is_overnight, is_firm, cancellation_reason, ready_confirmed_at, ground_ops'));
    if (error) ({ data, error } = await q(COLS + ', is_overnight, is_firm, cancellation_reason, ready_confirmed_at'));
    if (error) ({ data, error } = await q(COLS));
    if (error) return null;
    return (data || []).map(r => ({
      id: r.id, type: r.direction === 'airport_to_home' ? 'lle' : 'sal',
      reservePlace: reserveKey(r.reserve_place),
      name: r.auxiliar_profiles?.profiles?.full_name || 'Auxiliar',
      profileId: r.auxiliar_profiles?.profiles?.id || null,
      phone: r.auxiliar_profiles?.profiles?.phone || '',
      address: r.pickup_address || '', when: r.required_arrival_at,
      date: r.required_arrival_at.slice(0, 10), time: rtHHMM(r.required_arrival_at),
      groundOps: r.ground_ops === true,
      flight: r.ground_ops === true || reserveKey(r.reserve_place) ? '' : _flightFromNotes(r.notes),
      notes: r.notes || '', raw: r.status_h2a || r.status_a2h || '',
      status: _auxTripStatus(r), cancelledAt: r.cancelled_at || null,
      cancelReason: r.cancellation_reason || '', createdAt: r.created_at,
      isPernocta: !!r.is_overnight, isReserva: r.is_firm !== false,
      readyAt: r.ready_confirmed_at || null,
      rating: r.rating || 0, ratingTags: r.rating_tags || [], ratedAt: r.rated_at || null,
    }));
  }

  // Calificaciones (28-oct-2026, Camilo: «lo de calificadas ponlo en otro lado, de
  // servicio al cliente o métricas»): las reservas calificadas de los últimos `days`
  // días (por la fecha en que calificó), con quién hizo el traslado. Sin conductor
  // = la parada no está en ninguna vuelta (se borró, o la vuelta la hizo un delegado).
  async function listRatings(days) {
    const desde = new Date(Date.now() - (days || 30) * 86400000).toISOString();
    const COLS = 'id, direction, required_arrival_at, rating, rating_tags, rated_at, auxiliar_profiles(profiles(full_name)), '
      + 'route_stops(status, route_assignments(driver_profiles(profiles(full_name))))';
    const q = (cols) => sb.from('reservations').select(cols)
      .not('rating', 'is', null).gte('rated_at', desde)
      .order('rated_at', { ascending: false }).limit(1000);
    let { data, error } = await q(COLS);
    // Si el embed de las vueltas falla, igual se ven las estrellas (sin conductor).
    if (error) ({ data, error } = await q('id, direction, required_arrival_at, rating, rating_tags, rated_at, auxiliar_profiles(profiles(full_name))'));
    if (error) return null;
    const hecho = (s) => s && ['delivered', 'picked_up', 'arrived'].includes(s.status);
    return (data || []).map(r => {
      const paradas = r.route_stops || [];
      const p = paradas.find(hecho) || paradas[0] || null;
      return {
        id: r.id, type: r.direction === 'airport_to_home' ? 'lle' : 'sal', when: r.required_arrival_at,
        rating: r.rating, tags: r.rating_tags || [], ratedAt: r.rated_at,
        name: r.auxiliar_profiles?.profiles?.full_name || 'Tripulante',
        driver: p?.route_assignments?.driver_profiles?.profiles?.full_name || null,
      };
    });
  }

  // Rastreo EN VIVO de UNA reserva para su dueño (auxiliar). Vía RPC SECURITY
  // DEFINER (0047): valida ownership y devuelve la última posición conocida del
  // conductor (gps/ancla), su identidad y el avance real. Devuelve:
  //   null                              → no es suya / sin sesión / RPC ausente
  //   { assigned:false, raw_status,… }  → aún sin ruta activa (no hay conductor)
  //   { assigned:true, driver, plate, pos:{lat,lng,source,at}|null, stop_status,…}
  async function trackReservation(reservationId) {
    if (!reservationId) return null;
    const { data, error } = await sb.rpc('auxiliar_track_reservation', { p_reservation_id: reservationId });
    if (error) return null;
    return data || null;
  }

  // El auxiliar dueño califica su reserva (1-5 + etiquetas). RPC de 0048.
  async function rateReservation(reservationId, rating, tags) {
    if (!reservationId || !rating) return false;
    const { error } = await sb.rpc('auxiliar_rate_reservation', {
      p_reservation_id: reservationId, p_rating: rating, p_tags: (tags && tags.length) ? tags : null,
    });
    if (error) throw error;
    return true;
  }

  // Tiempos de viaje CON tráfico para una hora futura (Edge Function TOMTOM_API_KEY
  // → TomTom). La llave vive en el servidor: si viajara en la PWA, cualquiera la
  // leería del código y gastaría la cuota.
  // Devuelve null si no está configurada o falla: el asignador cae a OSRM solo.
  // mode: 'live' (lo que está pasando AHORA, incluye accidentes) | 'historical'
  // (cómo suele estar esa vía a esa hora). El histórico sirve para planear
  // mañana; el vivo es el único que ve un choque de hace diez minutos.
  async function trafficMatrix(points, departAt, mode) {
    if (!points || points.length < 2) return null;
    try {
      // El nombre de la función es raro a propósito: al desplegarla se le puso
      // el del secret y en Supabase el slug no se puede renombrar (habría que
      // borrarla y recrearla). NO guarda una llave: calcula la matriz con
      // tráfico. Ver el encabezado de supabase/functions/TOMTOM_API_KEY.
      const live = mode === 'live';
      const { data, error } = await sb.functions.invoke('TOMTOM_API_KEY', {
        // El tráfico en vivo va siempre contra "ahora": pedirlo para una hora
        // futura no tiene sentido y TomTom lo rechaza.
        body: live
          ? { points, departAt: 'now', traffic: 'live' }
          : { points, departAt: departAt || undefined },
      });
      if (error) return null;
      return (data && Array.isArray(data.durations)) ? data : null;
    } catch (_) { return null; }
  }

  // -------------------- Riesgo de la ruta (0053) --------------------
  // Lo llena el vigilante que corre en la base cada 5 minutos comparando dónde
  // está de verdad el conductor contra la hora comprometida. La RLS ya limita:
  // el auxiliar solo ve el de su traslado, el admin ve todos.

  // Demora detectada en MI traslado (null si va bien). Devuelve null también si
  // 0053 no está aplicada: sin dato no se inventa una demora.
  async function getReservationRisk(reservationId) {
    if (!reservationId) return null;
    const { data, error } = await sb.from('route_stop_risks')
      .select('minutes_late, distance_km, detected_at')
      .eq('reservation_id', reservationId)
      .is('resolved_at', null)
      .order('detected_at', { ascending: false })
      .limit(1);
    if (error || !data || !data.length) return null;
    return data[0];
  }

  // Todas las demoras abiertas, para el tablero de operación del admin.
  async function listOpenRouteRisks() {
    const { data, error } = await sb.from('route_stop_risks')
      .select('minutes_late, distance_km, detected_at, reservation_id, ' +
              'reservations(pickup_address, auxiliar_profiles(profiles(full_name)))')
      .is('resolved_at', null)
      .order('minutes_late', { ascending: false });
    if (error) return [];
    return (data || []).map(r => ({
      minutesLate: r.minutes_late, km: r.distance_km, at: r.detected_at,
      reservationId: r.reservation_id,
      aux: r.reservations?.auxiliar_profiles?.profiles?.full_name || 'Auxiliar',
      addr: r.reservations?.pickup_address || '',
    }));
  }

  // -------------------- Chat del traslado (0052 + 0067) --------------------
  // Hilo del traslado, atado a UNA reserva. Desde 0067 tiene TRES puntas:
  // el tripulante, su conductor y el jefe. El botón de llamar se queda: el chat
  // es para lo que conviene que quede escrito ("portería 3, torre B"), la
  // llamada para cuando no hay datos o hay afán.

  // Mensajes del hilo, del más viejo al más nuevo. Devuelve [] si la tabla aún
  // no existe (0052 sin aplicar) para no tumbar la pantalla del viaje.
  // read_by (0067) puede no venir: si la migración no está, se cae a read_at.
  async function listReservationMessages(reservationId) {
    if (!reservationId) return [];
    const base = 'id, sender_profile_id, sender_role, body, read_at, created_at';
    let { data, error } = await sb.from('reservation_messages')
      .select(base + ', read_by')
      .eq('reservation_id', reservationId)
      .order('created_at', { ascending: true });
    if (error) {
      ({ data, error } = await sb.from('reservation_messages')
        .select(base)
        .eq('reservation_id', reservationId)
        .order('created_at', { ascending: true }));
    }
    if (error) return [];
    return data || [];
  }

  // «Laura Gómez»: nombre y primer apellido de quien escribe, para el título
  // del aviso a los jefes (15-oct-2026: «Mensaje de un tripulante» no decía de
  // quién). Sale del perfil de la sesión: quien escribe es este dispositivo.
  function nombreCorto() {
    try {
      const p = (typeof state !== 'undefined' && state && state.profile) || null;
      return String((p && p.full_name) || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).join(' ');
    } catch (_) { return ''; }
  }

  // Envía y avisa a quien corresponda. El RPC deduce el rol y devuelve los
  // destinatarios: el que escribe no tiene por qué conocer el profile_id del
  // otro. Desde 0067 pueden ser VARIOS (el jefe le escribe al tripulante y al
  // conductor; el tripulante sin carro asignado le escribe a los jefes).
  // El push es best-effort — que falle la notificación no puede perder el mensaje.
  async function sendReservationMessage(reservationId, body, opts) {
    const { data, error } = await sb.rpc('send_reservation_message', {
      p_reservation_id: reservationId, p_body: body,
    });
    if (error) throw error;
    let to = (data && data.recipient_profile_ids) || null;
    if (!Array.isArray(to)) to = (data && data.recipient_profile_id) ? [data.recipient_profile_id] : [];
    to = to.filter(Boolean);
    // Se devuelve si el aviso llegó o no: el que escribe merece saber que el
    // otro NO tiene notificaciones activadas y que el mensaje se va a quedar ahí
    // hasta que abra la app. Decir "enviado" a secas sería engañarlo.
    let notified = null;
    if (to.length) {
      // Cuando el destinatario cambia, el título tiene que cambiar con él. Un
      // tripulante escribe pensando en su conductor, pero si su traslado no tiene
      // carro el aviso les cae a los JEFES: mandarles "Mensaje de tu pasajero"
      // les diría que son el conductor de alguien. Se avisa además de dónde
      // aterrizar, porque el jefe lee esto desde la bandeja, no desde un viaje.
      const titulo = data && data.to_admins
        ? (nombreCorto() || 'Un tripulante') + ' escribió y no tiene carro asignado'
        : ((opts && opts.title) || 'Mensaje de tu traslado');
      try {
        const r = await sendPush({
          profileIds: to,
          title: titulo,
          body: String(body).slice(0, 120),
          url: (data && data.to_admins)
            ? '/#/reservas?chat=' + reservationId
            : ((opts && opts.url) || '/'),
        });
        notified = (r && typeof r.sent === 'number') ? r.sent > 0 : null;
      } catch (_) { notified = false; }
    }
    return Object.assign({}, data, { notified, recipients: to });
  }

  // Sin leer por reserva, para el badge del conductor (que lleva varias paradas
  // a la vez). fromRoles = quién escribió, uno o varios: para el conductor son
  // el tripulante Y el jefe. La RLS ya limita a sus propias reservas; el .in()
  // es solo para no traer más.
  //
  // Con tres puntas en el hilo, "sin leer" es por LECTOR: un mensaje del jefe al
  // tripulante y al conductor lo puede haber abierto uno y no el otro. Por eso se
  // filtra contra read_by y no contra read_at, que solo marca al primero.
  async function countUnreadMessages(reservationIds, fromRoles) {
    const ids = (reservationIds || []).filter(Boolean);
    if (!ids.length) return {};
    const roles = Array.isArray(fromRoles) ? fromRoles : [fromRoles];
    const session = await getSession();
    const me = session && session.user ? session.user.id : null;
    const base = 'reservation_id, read_at';
    let { data, error } = await sb.from('reservation_messages')
      .select(base + ', read_by').in('reservation_id', ids).in('sender_role', roles);
    if (error) {
      ({ data, error } = await sb.from('reservation_messages')
        .select(base).in('reservation_id', ids).in('sender_role', roles).is('read_at', null));
    }
    if (error) return {};
    const out = {};
    (data || []).forEach(m => {
      if (!chatUnreadFor(m, me)) return;
      out[m.reservation_id] = (out[m.reservation_id] || 0) + 1;
    });
    return out;
  }

  // ¿Este mensaje está sin leer PARA MÍ? Se expone porque las pantallas del
  // tripulante y del conductor cuentan lo mismo sobre la lista que ya tienen.
  function chatUnreadFor(msg, meId) {
    if (!msg) return false;
    if (Array.isArray(msg.read_by)) return !meId || !msg.read_by.includes(meId);
    return !msg.read_at; // 0067 sin aplicar: un solo interruptor, como antes
  }

  async function markReservationMessagesRead(reservationId) {
    if (!reservationId) return 0;
    const { data, error } = await sb.rpc('mark_reservation_messages_read', { p_reservation_id: reservationId });
    if (error) return 0;
    return data || 0;
  }

  // Crea la cabecera de una ruta (borrador → con conductor). Defensivo: si las
  // columnas de 0040 (driver/vehicle nullable, estado 'draft') no existen aún,
  // el error se propaga y la UI lo ignora. Las route_stops (que requieren
  // reservation_id por parada) se persistirán en la siguiente iteración.
  async function saveRouteAssignment(car, orderIds, driverId) {
    const payload = {
      vehicle_id: car && car.vehicleId ? car.vehicleId : null,
      driver_profile_id: driverId || null,
      direction: 'home_to_airport',
      status: driverId ? 'planned' : 'draft',
    };
    const { data, error } = await sb.from('route_assignments').insert(payload).select('id').single();
    if (error) throw error;
    return data ? data.id : null;
  }

  // Resuelve reservationIds → profile_id de sus auxiliares (para notificar por
  // push al publicar el plan). Admin RLS: lee reservations de su org + el
  // auxiliar_profiles anidado (p_auxiliar_profiles_select_admin).
  async function auxiliarUserIdsForReservations(ids) {
    if (!ids || !ids.length) return [];
    const { data, error } = await sb.from('reservations')
      .select('auxiliar_profiles(profile_id)').in('id', ids);
    if (error) return [];
    return [...new Set((data || []).map(r => r.auxiliar_profiles?.profile_id).filter(Boolean))];
  }

  // ---- Persistir el plan del día (admin) y leerlo (conductor) ----
  const _bogDay = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  // HH:MM en hora de Bogotá, sea cual sea la zona del teléfono (un tripulante que
  // aterriza de un internacional trae el aparato en otra). hourCycle h23: nunca
  // «24:05» a la medianoche.
  const _bogHM = (iso) => {
    try {
      const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date(iso));
      const h = (p.find(x => x.type === 'hour') || {}).value, m = (p.find(x => x.type === 'minute') || {}).value;
      return h && m ? h + ':' + m : '--:--';
    } catch (_) { return '--:--'; }
  };

  // Día OPERATIVO (20-oct-2026). El turno PM pasa la medianoche: lo que arranca
  // antes del corte de la madrugada (0107, 02:00 por defecto) es de la NOCHE
  // ANTERIOR. Antes se agrupaba por fecha de calendario y la vuelta de la 1 a. m.
  // del martes le salía al conductor del PM del lunes solo pasada la medianoche,
  // como «la ruta de mañana» (y Operación en vivo no la mostraba el lunes).
  // Los planes se siguen guardando por fecha de calendario: esto es solo cómo
  // se agrupan para mostrarlos.
  let _corteCache = null;
  async function _corteMadrugada() {
    if (_corteCache && Date.now() - _corteCache.at < 10 * 60000) return _corteCache.v;
    let v = 120;
    try { const n = await getRouteNightCutoff(); if (n != null && isFinite(n)) v = Math.min(240, Math.max(0, n)); } catch (_) { /* 02:00 */ }
    _corteCache = { v, at: Date.now() };
    return v;
  }
  const _opDay = (iso, corte) => _bogDay(new Date(Date.parse(iso) - corte * 60000).toISOString());

  // La madrugada del día SIGUIENTE a `day` (de 00:00 al corte): es del turno PM
  // de `day`, pero vive en el plan del día siguiente. Asignación la anuncia al
  // final del día. Dos conteos livianos; null si la base no responde.
  //   { dia, vueltas (publicadas que arrancan antes del corte), sinConductor,
  //     reservas (tripulantes con hora antes del corte) }
  async function getMadrugadaSiguiente(day, corte) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return null;
    const c = corte != null && isFinite(corte) ? corte : 120;
    const dia = _bogDay(new Date(Date.parse(day + 'T12:00:00-05:00') + 86400000).toISOString());
    const desde = new Date(dia + 'T00:00:00-05:00'), hasta = new Date(desde.getTime() + c * 60000);
    const [res, rutas] = await Promise.all([
      sb.from('reservations').select('id').is('cancelled_at', null)
        .gte('required_arrival_at', desde.toISOString()).lt('required_arrival_at', hasta.toISOString()),
      sb.from('route_assignments').select('id, driver_profile_id')
        .in('status', ['draft', 'planned', 'in_progress', 'completed'])
        .gte('planned_start_at', desde.toISOString()).lt('planned_start_at', hasta.toISOString()),
    ]);
    if (res.error && rutas.error) return null;
    const vs = rutas.error ? [] : (rutas.data || []);
    return { dia, vueltas: vs.length, sinConductor: vs.filter(v => !v.driver_profile_id).length, reservas: res.error ? 0 : (res.data || []).length };
  }

  // Guarda TODAS las vueltas del día como route_assignments + route_stops.
  // lanes: [{ vehicleId, driverProfileId(=profile id|null), type('sal'|'lle'), startAt(ISO), stops:[reservationId] }]
  //
  // Republicar es idempotente: borra el plan del día y lo vuelve a insertar.
  // PERO nunca toca una ruta YA EMPEZADA (status 'in_progress') ni una
  // completada — antes las borraba a todas y un conductor que ya iba en camino
  // se quedaba sin ruta a mitad de operación, con IDs nuevos. Las rutas en
  // curso se respetan y sus reservas se excluyen del re-planteo.
  //
  // Devuelve además `notify`: solo los auxiliares cuya asignación CAMBIÓ
  // (entraron a una ruta con conductor por primera vez, o les cambió el
  // conductor). Así republicar no vuelve a notificar a todo el mundo.
  //
  // 17-nov-2026 · PUBLICAR VUELTA POR VUELTA (opts.porVuelta, Asignación v2).
  // El 17-nov un jefe movió a UNA persona y le dio Publicar: como esto borraba «todo
  // lo del día que no ha arrancado» y lo volvía a crear con lo que tuviera ESA
  // pantalla, se recrearon 14 vueltas (8 de la mañana, ya pasadas) y se perdieron dos
  // llegadas de la noche que esa pantalla no tenía: 5 personas sin carro. Con
  // opts.porVuelta = { quitadas:[id], base:{ id: 'reservas ordenadas' }, conocidas:[reserva] }
  // y cada lane con su `raId` (la fila que tenía) y `cambio` (false = el jefe no la tocó):
  //   · solo se borra la fila de una vuelta que el jefe CAMBIÓ o QUITÓ; la que no
  //     tocó y la que su pantalla nunca cargó se quedan como están;
  //   · si la base tiene hoy otra gente en esa vuelta que cuando la pantalla la leyó
  //     (otro jefe, el sistema, un script), o alguien de la vuelta nueva ya va en otra
  //     vuelta que no se está cambiando, esa vuelta NO se guarda: va en `conflictos`
  //     y lo demás sí se publica. Nunca queda alguien en dos vueltas ni sin la suya.
  // Sin opts.porVuelta se comporta como siempre (la vista anterior publica el día entero).
  // ── 29-nov-2026 · PUBLICAR A MEDIAS ─────────────────────────────────────────
  // Publicar borra y vuelve a crear en peticiones sueltas (no es todo-o-nada). El
  // 28-nov a las 4:03 p. m. un Publicar borró una vuelta y una parada pendiente y
  // no escribió nada después: dos tripulantes quedaron sin vuelta, el aviso llegó
  // 7 min más tarde por otro lado y a la hora se cerró solo. No se pudo establecer
  // por qué se cortó, así que esto no depende de saberlo: después de CADA Publicar
  // que borró algo se le pregunta a la base quién tenía parada pendiente antes y
  // ya no tiene ninguna, y eso viaja en el resultado (`sinVuelta`, ids de reserva).
  // Si el guardado revienta DESPUÉS de haber borrado, el error lleva
  // `despuesDeBorrar = true` y la misma lista. Qué se borra y qué se escribe NO
  // cambia; si esta comprobación falla, el Publicar se comporta como siempre.
  // Límite: al pasajero sin cuenta (no tiene reserva) no lo ve.
  async function sinVueltaTras(vivas) {
    const ids = [...new Set(vivas || [])].filter(Boolean);
    if (!ids.length) return [];
    const con = new Set();
    for (let i = 0; i < ids.length; i += 60) {
      const { data, error } = await sb.from('route_stops').select('reservation_id, status').in('reservation_id', ids.slice(i, i + 60));
      if (error) return [];   // sin poder comprobarlo no se inventa un aviso
      // Una parada «no se presentó» no es una vuelta que lo vaya a llevar.
      (data || []).forEach(r => { if (r.status !== 'no_show') con.add(r.reservation_id); });
    }
    const faltan = ids.filter(id => !con.has(id));
    if (!faltan.length) return [];
    // De esos, solo los que siguen vivos (ni cancelados ni ya terminados).
    const vivos = [], fin = new Set(['delivered', 'cancelled', 'no_show']);
    for (let i = 0; i < faltan.length; i += 60) {
      const { data, error } = await sb.from('reservations').select('id, cancelled_at, status_h2a, status_a2h').in('id', faltan.slice(i, i + 60));
      if (error) return faltan;
      (data || []).forEach(r => { if (!r.cancelled_at && !fin.has(String(r.status_h2a || r.status_a2h || ''))) vivos.push(r.id); });
    }
    return vivos;
  }
  async function saveRoutePlan(day, lanes, opts) {
    const ctx = { borro: false, vivas: [] };
    let res;
    try { res = await saveRoutePlanCore(day, lanes, opts, ctx); }
    catch (e) {
      if (ctx.borro && e && typeof e === 'object') {
        e.despuesDeBorrar = true;
        try { e.sinVuelta = await sinVueltaTras(ctx.vivas); } catch (_) { e.sinVuelta = []; }
      }
      throw e;
    }
    if (res && typeof res === 'object') {
      try { res.sinVuelta = ctx.borro ? await sinVueltaTras(ctx.vivas) : []; } catch (_) { res.sinVuelta = []; }
    }
    return res;
  }
  async function saveRoutePlanCore(day, lanes, opts, ctx) {
    const d0 = day + 'T00:00:00-05:00', d1 = day + 'T23:59:59-05:00';
    const PV = (opts && opts.porVuelta) || null;
    // profile id → driver_profile id (route_assignments referencia driver_profiles).
    const profIds = [...new Set(lanes.map(l => l.driverProfileId).filter(Boolean))];
    const dpMap = {}, dpBack = {};
    if (profIds.length) {
      const { data } = await sb.from('driver_profiles').select('id, profile_id').in('profile_id', profIds);
      (data || []).forEach(r => { dpMap[r.profile_id] = r.id; dpBack[r.id] = r.profile_id; });
    }

    // Foto del plan ANTES de tocarlo: qué reserva estaba con qué conductor, y
    // cuáles NO se pueden mover.
    //
    // Antes se bloqueaba la ruta ENTERA en cuanto arrancaba, así que una parada
    // que el conductor todavía no había atendido quedaba clavada en un carro que
    // quizá ya no iba a alcanzar. Justo la contingencia que hay que poder
    // resolver de madrugada: pasarle esa recogida a otro carro mejor ubicado.
    //
    // Ahora el candado es POR PARADA: fija solo si ya se atendió (llegó, recogió
    // o no se presentó) o si su ruta terminó. Lo pendiente de una ruta en curso
    // se puede reasignar.
    //
    // UNA RUTA ARRANCADA = 'in_progress' O con alguna parada ya atendida. Nada en la
    // app pasa una ruta a 'in_progress' (start_route de 0005 no lo llama nadie), así
    // que la ruta que el conductor va haciendo sigue en 'planned'. Antes el borrado
    // de abajo («todo lo draft/planned del día») se la llevaba entera, con sus
    // paradas atendidas en cascada, y esas paradas no se volvían a crear porque
    // estaban en `locked`: re-publicar a mitad de operación BORRABA de la base a
    // quien ya iba a bordo o ya se había entregado (hallazgo 12-oct-2026).
    const prev = {}, locked = new Set();
    const prevDeleg = {};           // 0126: reservas que ya iban en una vuelta delegada
    const prevDelegName = {};       // 0131: y a quién
    const movableInProgress = [];   // route_stops.id pendientes de rutas ya arrancadas
    const arrancadas = new Set();   // route_assignments.id que NO se borran
    const enPool = new Set();       // 0134: reservas que ya van en una vuelta para tomar
    // 28-oct (Camilo: «aparecen servicios a tomar a pesar de que en admin ya están
    // asignados y finalizados»): la vuelta para tomar que armó el sistema (cambio de
    // vuelo, pedido con el día publicado) y que nadie ha tomado NO manda sobre el
    // tablero. Si el jefe pone a esa persona en una vuelta, sale de la para tomar
    // (antes se saltaba: se quedaba en las dos, y la para tomar se les seguía
    // ofreciendo a los conductores). reserva → { raId, stopId }.
    const enSola = {};
    const paradasDe = {};           // route_assignments.id → sus paradas (para saber si queda vacía)
    const sinCuentaQueda = new Set(); // 0133: paradas de sin cuenta en vueltas que no se borran
    // 27-oct: la hora que ya tenía cada tripulante al que se le había avisado (con
    // conductor o delegada): si al publicar cambia, se le avisa («Cambió tu hora»).
    const prevHora = {};
    // 0179 (24-nov): la hora que ya tenía en una SALIDA SIN CONDUCTOR (borrador). Con el
    // día publicado el tripulante la ve en la app: si no cambia, no se le vuelve a avisar.
    const prevHoraBorr = {};
    // 0151: las «para tomar» del tablero: quién la tomó (se conserva al republicar) y
    // quién ya estaba en una (no se le vuelve a anunciar a los conductores).
    let conParaTomar = false;
    const prevTomada = {}, prevEnTomar = new Set();
    // Por vuelta (17-nov): cómo está HOY cada fila del día en la base, y en cuál fila
    // del tablero (sin arrancar) va pendiente cada reserva.
    const enBase = {}, dondePend = {};
    {
      // Por vuelta: + si la reserva está cancelada (su parada no cuenta como gente).
      const paradas = 'route_stops(id, reservation_id, status, estimated_arrival_at' + (PV ? ', reservations(cancelled_at)' : '') + ')';
      const leerPlan = (extra) => sb.from('route_assignments')
        .select('id, status, direction, planned_start_at, driver_profile_id, ' + extra + 'driver_profiles(profile_id), ' + paradas)
        .gte('planned_start_at', d0).lte('planned_start_at', d1);
      // 0131: + a quién se delegó (si cambia, se le avisa al tripulante).
      // 0134: + pool, para no volver a meter a quien ya va en una vuelta para tomar.
      // 0151: + para_tomar (las del tablero dejadas para tomar SÍ se reemplazan).
      // 28-oct: + auto_created (0134, más vieja que 0151: va en el mismo escalón).
      let { data, error } = await leerPlan('pool, para_tomar, auto_created, delegated_at, delegate_name, ');
      if (!error) conParaTomar = true;
      if (error && (error.code === '42703' || /para_tomar/.test(error.message || ''))) ({ data, error } = await leerPlan('pool, delegated_at, delegate_name, '));
      if (error && (error.code === '42703' || /pool/.test(error.message || ''))) ({ data, error } = await leerPlan('delegated_at, delegate_name, '));
      if (error && (error.code === '42703' || /delegate_name/.test(error.message || ''))) ({ data, error } = await leerPlan('delegated_at, '));
      // Base sin 0126: se lee como antes (ninguna vuelta delegada).
      if (error && (error.code === '42703' || /delegated_at/.test(error.message || ''))) ({ data, error } = await leerPlan(''));
      if (error) throw new Error('No se pudo leer el plan actual: ' + error.message);
      (data || []).forEach(ra => {
        const pid = ra.driver_profiles?.profile_id || null;
        const stops = ra.route_stops || [];
        const arrancada = ra.status === 'in_progress' || stops.some(s => s.status && s.status !== 'pending');
        if (arrancada || ra.status === 'completed') arrancadas.add(ra.id);
        paradasDe[ra.id] = stops.map(s => s.id);
        const solaLibre = ra.pool && ra.auto_created === true && !ra.para_tomar && !ra.driver_profile_id
          && !ra.delegated_at && ra.status === 'planned' && !arrancada;
        if (PV) {
          // «Viva» como en getPublishedPlan (de ahí sale la gente que la pantalla leyó):
          // con reserva a la vista y sin cancelar.
          const vivas = stops.filter(s => s.reservation_id && s.reservations && !s.reservations.cancelled_at);
          const delTablero = !ra.pool || ra.para_tomar === true;
          const borrable = delTablero && (ra.status === 'draft' || ra.status === 'planned') && !arrancada;
          enBase[ra.id] = { status: ra.status, startAt: ra.planned_start_at, lle: ra.direction === 'airport_to_home', borrable,
            vivas: vivas.map(s => s.reservation_id), pendientes: vivas.filter(s => !s.status || s.status === 'pending').map(s => s.reservation_id) };
          if (borrable) enBase[ra.id].pendientes.forEach(rid => { dondePend[rid] = ra.id; });
        }
        stops.forEach(s => {
          // 0133: el sin cuenta no tiene reserva. Si su vuelta no se borra (arrancó, o
          // es una vuelta pegada), su parada sigue ahí y no se vuelve a crear.
          if (!s.reservation_id) { if (arrancada || ra.status === 'completed' || (ra.pool && !ra.para_tomar)) sinCuentaQueda.add(s.id); return; }
          // 29-nov: quién tenía parada PENDIENTE antes de este Publicar (sinVueltaTras).
          if (ctx && ctx.vivas && ra.status !== 'completed' && (!s.status || s.status === 'pending')) ctx.vivas.push(s.reservation_id);
          prev[s.reservation_id] = pid;
          if (pid || ra.delegated_at) prevHora[s.reservation_id] = ra.direction === 'airport_to_home' ? ra.planned_start_at : s.estimated_arrival_at;
          else if (ra.status === 'draft' && ra.direction === 'home_to_airport' && !ra.auto_created) prevHoraBorr[s.reservation_id] = s.estimated_arrival_at;
          // 0134: va en una vuelta para tomar (la de Julián o una que armó el sistema
          // al cambiar de vuelo): el tablero no la vuelve a poner en otra.
          // 28-oct: la que armó el sistema y nadie tomó cede (enSola); la que ya tomó
          // un conductor o arrancó, se queda como siempre.
          if (solaLibre) enSola[s.reservation_id] = { raId: ra.id, stopId: s.id };
          else if (ra.pool && !ra.para_tomar && (ra.status === 'planned' || ra.status === 'in_progress')) enPool.add(s.reservation_id);
          if (ra.para_tomar) { prevEnTomar.add(s.reservation_id); if (ra.driver_profile_id) prevTomada[s.reservation_id] = ra.driver_profile_id; }
          if (ra.delegated_at) { prevDeleg[s.reservation_id] = true; prevDelegName[s.reservation_id] = ra.delegate_name || null; }
          const atendida = s.status && s.status !== 'pending';
          if (ra.status === 'completed' || atendida) locked.add(s.reservation_id);
          else if (arrancada) movableInProgress.push({ id: s.id, rid: s.reservation_id });
        });
      });
    }

    // De las rutas EN CURSO solo se toca lo que de verdad CAMBIA de conductor.
    // Una parada pendiente que sigue con el mismo conductor se deja donde está:
    // borrarla y recrearla partiría su vuelta en dos y le desordenaría la
    // pantalla al conductor sin ninguna razón.
    // ── Por vuelta (17-nov): qué se escribe, qué se borra y qué NO se toca ──
    // `escribir` = las vueltas nuevas o que el jefe cambió y que no chocan con la base;
    // `borrarIds` = las únicas filas que este Publicar puede borrar.
    let escribir = lanes, borrarIds = null, intactas = 0;
    const conflictos = [], viejas = [];
    let quitadasHechas = [];
    if (PV) {
      const base = PV.base || {};
      const conocidas = new Set(PV.conocidas || []);
      const csv = (a) => a.slice().sort().join(',');
      const cambiadas = lanes.filter(l => !l.raId || l.cambio !== false);
      lanes.forEach(l => {
        if (!l.raId || l.cambio !== false) return;
        if (enBase[l.raId]) intactas++; else viejas.push(l.laneId || null);   // la pantalla la tiene y la base ya no
      });
      // ¿Sigue esa fila con la gente que la pantalla leyó? ¿Y toda su gente está en la pantalla?
      const revisar = (id) => {
        const v = enBase[id]; if (!v) return null;
        if (base[id] != null && csv(v.vivas) !== String(base[id])) return 'otra-gente';
        if (v.pendientes.some(rid => !conocidas.has(rid))) return 'gente-no-cargada';
        return null;
      };
      const motivo = new Map();   // lane → por qué no se guarda
      const noBorrar = {};        // fila → por qué no se borra
      cambiadas.forEach(l => { const m = l.raId ? revisar(l.raId) : null; if (m) { motivo.set(l, m); noBorrar[l.raId] = m; } });
      const quitadas = [...new Set(PV.quitadas || [])].filter(id => enBase[id] && !cambiadas.some(l => l.raId === id));
      quitadas.forEach(id => { const m = revisar(id); if (m) noBorrar[id] = m; });
      const candidatas = new Set(cambiadas.map(l => l.raId).filter(Boolean).concat(quitadas));
      const laneDe = {};
      cambiadas.forEach(l => (l.stops || []).forEach(rid => { laneDe[rid] = l; }));
      // Lo que no se puede guardar arrastra a lo que depende de ello, hasta que nada
      // cambie: un movimiento entre vueltas se publica entero o no se publica.
      for (let otra = true; otra;) {
        otra = false;
        cambiadas.forEach(l => {
          if (motivo.has(l)) return;
          // Su propia fila se queda → la vuelta nueva no puede entrar encima.
          if (l.raId && noBorrar[l.raId]) { motivo.set(l, noBorrar[l.raId]); otra = true; return; }
          // Alguien de esta vuelta va pendiente en otra fila del tablero que se queda.
          const choca = (l.stops || []).some(rid => { const d = dondePend[rid]; return d && (!candidatas.has(d) || noBorrar[d]); });
          if (choca) { motivo.set(l, 'ya-en-otra'); if (l.raId && enBase[l.raId] && !noBorrar[l.raId]) noBorrar[l.raId] = 'ya-en-otra'; otra = true; }
        });
        // Una fila no se borra si alguien suyo iba para una vuelta que no se guarda.
        candidatas.forEach(id => {
          if (noBorrar[id] || !enBase[id]) return;
          if (enBase[id].pendientes.some(rid => laneDe[rid] && motivo.has(laneDe[rid]))) { noBorrar[id] = 'depende'; otra = true; }
        });
      }
      escribir = cambiadas.filter(l => !motivo.has(l));
      borrarIds = [...candidatas].filter(id => !noBorrar[id] && enBase[id] && enBase[id].borrable);
      quitadasHechas = quitadas.filter(id => borrarIds.includes(id));
      cambiadas.forEach(l => { if (motivo.has(l)) conflictos.push({ laneId: l.laneId || null, raId: l.raId || null, motivo: motivo.get(l), startAt: l.startAt || null, type: l.type || 'sal' }); });
      quitadas.forEach(id => { if (noBorrar[id]) conflictos.push({ laneId: null, raId: id, motivo: noBorrar[id], startAt: enBase[id].startAt, type: enBase[id].lle ? 'lle' : 'sal', quitada: true }); });
    }

    const nuevoDe = {};
    escribir.forEach(l => (l.stops || []).forEach(rid => { nuevoDe[rid] = l.driverProfileId || null; }));
    const aMover = [];
    movableInProgress.forEach(s => {
      const destino = nuevoDe[s.rid];
      if (destino !== undefined && destino !== prev[s.rid]) aMover.push(s.id);
      else locked.add(s.rid);   // se queda en su ruta: que no se duplique abajo
    });

    // Borra lo que aún no arranca (draft/planned SIN paradas atendidas) entero…
    {
      // 0125: las vueltas que pegó Julián (pool) no son del tablero: no se tocan.
      const borrar = (conPool) => {
        let del = sb.from('route_assignments').delete()
          .in('status', ['draft', 'planned'])
          .gte('planned_start_at', d0).lte('planned_start_at', d1);
        // 17-nov, por vuelta: solo las filas de las vueltas que el jefe cambió o quitó.
        if (borrarIds) del = del.in('id', borrarIds);
        // 0151: las pegadas (pool) no se tocan; las «para tomar» del tablero sí.
        if (conPool) del = conParaTomar ? del.or('pool.eq.false,para_tomar.eq.true') : del.eq('pool', false);
        if (arrancadas.size) del = del.not('id', 'in', `(${[...arrancadas].join(',')})`);
        return del;
      };
      // Por vuelta y sin nada que reemplazar: no se borra nada (ni se pregunta a la base).
      if (!borrarIds || borrarIds.length) {
        if (ctx) ctx.borro = true;   // 29-nov: de aquí en adelante puede haber quedado gente sin vuelta
        let { error } = await borrar(true);
        if (error && (error.code === '42703' || /pool/.test(error.message || ''))) ({ error } = await borrar(false));
        if (error) throw new Error('No se pudo reemplazar el plan: ' + error.message);
      }
    }
    // …y de las rutas en curso, solo las paradas que cambian de carro. La ruta
    // sigue viva con lo que el conductor ya hizo: borrarla completa perdería el
    // avance real del viaje.
    if (aMover.length) {
      if (ctx) ctx.borro = true;
      const { error } = await sb.from('route_stops').delete().in('id', aMover);
      if (error) throw new Error('No se pudieron mover las paradas pendientes: ' + error.message);
    }
    // 28-oct: quien el jefe puso en una vuelta del tablero sale de la vuelta para
    // tomar que armó el sistema; si esa vuelta queda vacía, se borra (ya no se le
    // ofrece a ningún conductor). Si la base no deja, se queda donde estaba (enPool):
    // nunca en las dos.
    {
      const enTablero = new Set();
      escribir.forEach(l => (l.stops || []).forEach(rid => enTablero.add(rid)));
      const sacar = Object.keys(enSola).filter(rid => enTablero.has(rid));
      if (sacar.length) {
        const stopIds = sacar.map(rid => enSola[rid].stopId);
        if (ctx) ctx.borro = true;
        const { error } = await sb.from('route_stops').delete().in('id', stopIds);
        if (error) sacar.forEach(rid => enPool.add(rid));
        else {
          const quitadas = new Set(stopIds);
          const vacias = [...new Set(sacar.map(rid => enSola[rid].raId))]
            .filter(raId => (paradasDe[raId] || []).every(id => quitadas.has(id)));
          if (vacias.length) {
            const { error: e2 } = await sb.from('route_assignments').delete().in('id', vacias)
              .eq('pool', true).eq('auto_created', true).is('driver_profile_id', null).eq('status', 'planned');
            if (e2) console.warn('[saveRoutePlan] no se borró la vuelta para tomar vacía:', e2.message);
          }
        }
      }
    }

    // skipped = carril vacío o ya todo en curso (normal); failed = la base dijo que no.
    let saved = 0, skipped = 0, kept = 0, failed = 0, failMsg = '';
    const notify = [];
    const ofrecer = [];   // 0151: «para tomar» nuevas → se les anuncia a los del turno
    // 28-oct (Camilo, «Esa vuelta no existe»): TODA vuelta lleva su organización.
    // Las del tablero no la llevaban (se deducía de sus paradas), y una vuelta con
    // solo gente sin cuenta no tiene paradas con reserva: «Guardar y publicar» de
    // esa vuelta (admin_route_set_driver) no la encontraba. 0151 ya la ponía en
    // las «para tomar».
    let orgTomar = (typeof state !== 'undefined' && state.profile) ? state.profile.organization_id : null;
    if (!orgTomar) { try { orgTomar = (await getCurrentProfile())?.organization_id || null; } catch (_) { orgTomar = null; } }
    // 0179 (24-nov, Harold: «tenga o no conductor, debería mostrar la hora»): ¿la ruta de
    // este día ya está publicada? (la marca de 0178). Con el día publicado, la salida en una
    // vuelta SIN conductor ve su hora en la app, así que también se le avisa. null = no se
    // pudo saber (base sin 0178, sin sesión de jefe): entonces no se avisa.
    const diaPublicado = async () => {
      if (!orgTomar) return null;
      try {
        const { data, error } = await sb.from('route_published_days').select('id').eq('organization_id', orgTomar).eq('day', day).limit(1);
        return error ? null : !!(data && data.length);
      } catch (_) { return null; }
    };
    const pubAntes = await diaPublicado();
    const horaBorr = [];   // 0179: salidas que quedan en una vuelta sin conductor, con su hora
    // 28-oct: la fila nueva de cada vuelta del tablero (laneId → route_assignments.id).
    // Publicar borra y vuelve a crear las vueltas que no han arrancado: sin esto el
    // tablero se quedaba con el id viejo y «Guardar y publicar» de UNA vuelta decía
    // «Esa vuelta no existe».
    const ids = {};
    for (const lane of escribir) {
      // 0133: los sin cuenta de la vuelta (los que no siguen en una vuelta que se queda).
      const sinCuenta = (lane.paradas || []).filter(p => p.guest && p.guest.name && !(p.guest.stopId && sinCuentaQueda.has(p.guest.stopId)));
      // 0124: sin placa también: la pone el turno del conductor (la base).
      if ((!lane.stops || !lane.stops.length) && !sinCuenta.length) { skipped++; continue; }
      // Las paradas ya en curso no se re-planean: siguen donde están.
      const stopIds = (lane.stops || []).filter(rid => !locked.has(rid) && !enPool.has(rid));
      kept += (lane.stops || []).length - stopIds.length;
      if (!stopIds.length && !sinCuenta.length) { skipped++; continue; }
      // 0126: la vuelta DELEGADA (la hace alguien de afuera) se publica sin
      // conductor y con delegated_at: ningún conductor la ve y el tripulante
      // conserva su hora. Sin conductor y sin delegar = borrador, como siempre.
      const deleg = lane.delegated === true;
      let dpid = !deleg && lane.driverProfileId ? dpMap[lane.driverProfileId] : null;
      // 0151: dejada para tomar. Si un conductor ya la había tomado (y nadie la cambió
      // en la pantalla), la sigue teniendo él.
      const tomar = !deleg && lane.paraTomar === true;
      if (tomar && !dpid && stopIds.length && stopIds.every(rid => prevTomada[rid] && prevTomada[rid] === prevTomada[stopIds[0]])) dpid = prevTomada[stopIds[0]];
      const fila = {
        driver_profile_id: dpid, vehicle_id: deleg ? null : (lane.vehicleId || null),
        direction: lane.type === 'lle' ? 'airport_to_home' : 'home_to_airport',
        status: dpid || deleg || tomar ? 'planned' : 'draft', planned_start_at: lane.startAt,
      };
      if (tomar) {
        if (!conParaTomar || !orgTomar) { failed++; failMsg = failMsg || 'para dejar vueltas para tomar falta la actualización 0151 de la base'; continue; }
        fila.pool = true; fila.para_tomar = true; fila.organization_id = orgTomar;
      }
      if (orgTomar) fila.organization_id = orgTomar;
      if (deleg) fila.delegated_at = new Date().toISOString();
      // 0131: a quién se delegó (nombre y teléfono que ve el tripulante).
      if (deleg && lane.delegateName) { fila.delegate_name = lane.delegateName; fila.delegate_phone = lane.delegatePhone || null; }
      if (lane.planCar) fila.plan_car = lane.planCar;
      if (lane.planVehicleId) fila.plan_vehicle_id = lane.planVehicleId;   // 0132: «Carro 1 = PRW443»
      let { data: ra, error } = await sb.from('route_assignments').insert(fila).select('id').single();
      // Base sin 0131: la delegada se guarda igual, sin nombre (el tripulante ve
      // «te contactaremos por WhatsApp», como antes).
      if (error && fila.delegate_name && (error.code === '42703' || /delegate_(name|phone)/.test(error.message || ''))) {
        delete fila.delegate_name; delete fila.delegate_phone;
        ({ data: ra, error } = await sb.from('route_assignments').insert(fila).select('id').single());
      }
      // Base sin 0132: sin el carro del plan (la placa la sigue poniendo el turno).
      if (error && fila.plan_vehicle_id && (error.code === '42703' || /plan_vehicle_id/.test(error.message || ''))) {
        delete fila.plan_vehicle_id;
        ({ data: ra, error } = await sb.from('route_assignments').insert(fila).select('id').single());
      }
      // Base sin 0124 (no tiene plan_car): se guarda igual, sin él.
      if (error && fila.plan_car && (error.code === '42703' || /plan_car/.test(error.message || ''))) {
        delete fila.plan_car;
        ({ data: ra, error } = await sb.from('route_assignments').insert(fila).select('id').single());
      }
      // Sin 0126 NO se guarda como borrador a escondidas: el tripulante perdería
      // su hora sin que nadie lo sepa. Se cuenta como fallida y se dice por qué.
      if (error && deleg && (error.code === '42703' || /delegated_at/.test(error.message || ''))) {
        failed++; failMsg = failMsg || 'para delegar falta la actualización 0126 de la base'; continue;
      }
      if (error) { failed++; failMsg = failMsg || error.message; continue; }
      if (lane.laneId) ids[lane.laneId] = { id: ra.id, status: fila.status, rids: stopIds.slice() };
      if (tomar && !dpid && stopIds.some(rid => !prevEnTomar.has(rid))) ofrecer.push(ra.id);
      // La ETA por parada viaja desde el tablero (lane.etas: minutos desde
      // medianoche). Sin ella, `route_stops.estimated_arrival_at` quedaba NULL
      // siempre y el vigilante de 0053 caía a `required_arrival_at`, que en una
      // salida es la hora de presentación EN EL AEROPUERTO: juzgaba la recogida
      // en la casa contra una hora una o dos horas más tarde, y por eso solo
      // avisaba cuando ya no había nada que hacer.
      const etaIso = (min) => {
        if (min == null || !isFinite(min)) return null;
        return new Date(new Date(day + 'T00:00:00-05:00').getTime() + min * 60000).toISOString();
      };
      let stops = stopIds.map((rid, i) => ({
        route_assignment_id: ra.id, reservation_id: rid, stop_order: i + 1,
        estimated_arrival_at: etaIso(lane.etas ? lane.etas[rid] : null),
      }));
      // 0133: con sin cuenta, el orden es el de la vuelta completa (lane.paradas).
      if (sinCuenta.length) {
        const vale = new Set(stopIds);
        stops = lane.paradas.filter(p => (p.rid && vale.has(p.rid)) || sinCuenta.includes(p)).map((p, i) => (p.rid
          ? { route_assignment_id: ra.id, reservation_id: p.rid, stop_order: i + 1, estimated_arrival_at: etaIso(lane.etas ? lane.etas[p.rid] : null) }
          : { route_assignment_id: ra.id, reservation_id: null, stop_order: i + 1, estimated_arrival_at: etaIso(p.eta),
              guest_name: p.guest.name, guest_place: p.guest.place || null, guest_phone: p.guest.phone || null,
              guest_residence_id: p.guest.residence_id || null, guest_lat: p.guest.lat ?? null, guest_lng: p.guest.lng ?? null }));
      }
      let r2 = await sb.from('route_stops').insert(stops);
      // Si la columna no estuviera disponible, se guarda el plan igual: perder la
      // ETA degrada el vigilante, pero no publicar la ruta deja al conductor sin nada.
      if (r2.error) {
        r2 = await sb.from('route_stops').insert(
          stops.map(({ estimated_arrival_at, ...s }) => s));
      }
      if (r2.error) {
        // La vuelta quedó sin paradas: se quita para no dejarle al conductor una vuelta vacía.
        await sb.from('route_assignments').delete().eq('id', ra.id);
        if (lane.laneId) delete ids[lane.laneId];
        failed++; failMsg = failMsg || r2.error.message; continue;
      }
      // 0126: recién delegada → al tripulante se le dice que lo contactan por WhatsApp.
      // 0131: con nombre, «Te recogerá X»; también si cambió a quién.
      if (deleg) stopIds.forEach(rid => {
        if (!prevDeleg[rid] || (lane.delegateName && prevDelegName[rid] !== lane.delegateName)) {
          notify.push({ reservationId: rid, delegated: true, delegateName: lane.delegateName || null, delegatePhone: lane.delegatePhone || null });
        }
      });
      // Novedad real para el auxiliar: pasó de sin conductor a con conductor, o se lo cambiaron.
      if (dpid) stopIds.forEach(rid => {
        if (prev[rid] !== lane.driverProfileId) notify.push({ reservationId: rid, changed: !!prev[rid], driverProfileId: lane.driverProfileId });
      });
      // 27-oct: le cambió la hora a quien ya la tenía (el jefe la movió con «Cambiar
      // hora», o la vuelta se reprogramó). 4 min o más: el redondeo no cuenta.
      if (dpid || deleg) stopIds.forEach(rid => {
        const antes = prevHora[rid];
        const ahora = lane.type === 'lle' ? lane.startAt : etaIso(lane.etas ? lane.etas[rid] : null);
        if (!antes || !ahora || Math.abs(Date.parse(ahora) - Date.parse(antes)) < 4 * 60000) return;
        notify.push({ reservationId: rid, hora: ahora, lle: lane.type === 'lle', driverProfileId: null, conductorHora: dpid ? lane.driverProfileId : null });
      });
      // 0179: salida en una vuelta sin conductor (borrador, «Carro 3»): su hora va abajo,
      // si el día queda publicado.
      if (fila.status === 'draft' && lane.type !== 'lle') stopIds.forEach(rid => {
        const ahora = etaIso(lane.etas ? lane.etas[rid] : null);
        if (ahora) horaBorr.push({ reservationId: rid, hora: ahora });
      });
      saved++;
    }
    // 0179: con el día publicado (de antes, o lo publicó este mismo guardado), a quien quedó
    // en una vuelta sin conductor se le avisa su hora: la primera vez «Tu hora de recogida»;
    // si ya la sabía y cambió 4 min o más, «Cambió tu hora»; si es la misma, nada.
    const horasBorrador = [];
    if (horaBorr.length && (pubAntes || await diaPublicado())) {
      horaBorr.forEach(n => {
        const sabia = prevHora[n.reservationId] || (pubAntes ? prevHoraBorr[n.reservationId] : null) || null;
        if (sabia && Math.abs(Date.parse(n.hora) - Date.parse(sabia)) < 4 * 60000) return;
        horasBorrador.push({ ...n, cambio: !!sabia });
      });
    }
    if (!PV) return { saved, skipped, kept, failed, failMsg, notify, ofrecer, ids, horasBorrador };
    // Por vuelta: la vuelta que no se tocó (o que no se pudo guardar) conserva su fila.
    lanes.forEach(l => {
      if (!l.laneId || !l.raId || ids[l.laneId] || !enBase[l.raId]) return;
      if (l.cambio === false) ids[l.laneId] = { id: l.raId, status: enBase[l.raId].status, intacta: true };
      else if (!escribir.includes(l)) ids[l.laneId] = { id: l.raId, status: enBase[l.raId].status, conflicto: true };
    });
    return { saved, skipped, kept, failed, failMsg, notify, ofrecer, ids, horasBorrador, porVuelta: true,
      intactas, conflictos, viejas, quitadas: quitadasHechas, borradas: borrarIds || [] };
  }

  // El conductor lee SU ruta del día (route_assignments asignadas a él) → vueltas.
  // 17-nov-2026 (audio de un conductor: «¿cómo hago para ver mis vueltas anteriores?»):
  // las vueltas de ESTE conductor de los últimos días, agrupadas por día de operación
  // (la madrugada es del día anterior). Solo lectura. [{ day, vueltas: [{ id, type,
  // hora, names, estado: 'hecha'|'curso'|'sinmarcar'|'pendiente', noShow }] }], lo más nuevo primero.
  async function listMyVueltasHistory(profileId, days) {
    const dpid = await getMyDriverProfileId(profileId); if (!dpid) return [];
    const desde = new Date(Date.now() - (days || 14) * 86400000).toISOString();
    const q = (extra) => sb.from('route_assignments')
      .select(`id, direction, planned_start_at, status, route_stops(stop_order, status, reservation_id${extra}, reservations(cancelled_at, auxiliar_profiles(profiles(full_name))))`)
      .eq('driver_profile_id', dpid).gte('planned_start_at', desde).order('planned_start_at', { ascending: false });
    let { data, error } = await q(', guest_name');
    if (error) ({ data, error } = await q(''));   // sin 0133
    if (error) throw error;
    const corte = await _corteMadrugada();
    const ahora = Date.now();
    const porDia = new Map();
    (data || []).forEach((ra) => {
      if (!ra.planned_start_at) return;
      const stops = (ra.route_stops || []).filter((s) => !(s.reservations && s.reservations.cancelled_at)).sort((a, b) => a.stop_order - b.stop_order);
      if (!stops.length) return;
      const resueltas = stops.filter((s) => s.status === 'delivered' || s.status === 'no_show').length;
      const estado = ra.status === 'completed' || resueltas === stops.length ? 'hecha'
        : stops.some((s) => s.status !== 'pending') ? 'curso'
          : Date.parse(ra.planned_start_at) < ahora - 3 * 3600000 ? 'sinmarcar' : 'pendiente';
      const day = _opDay(ra.planned_start_at, corte);
      if (!porDia.has(day)) porDia.set(day, []);
      porDia.get(day).push({ id: ra.id, type: ra.direction === 'airport_to_home' ? 'lle' : 'sal', at: ra.planned_start_at, hora: rtHHMM(ra.planned_start_at),
        names: stops.map((s) => String((s.reservations && s.reservations.auxiliar_profiles && s.reservations.auxiliar_profiles.profiles && s.reservations.auxiliar_profiles.profiles.full_name) || s.guest_name || 'Auxiliar').trim().split(/\s+/)[0]),
        estado, noShow: stops.filter((s) => s.status === 'no_show').length });
    });
    return [...porDia.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([day, vueltas]) => ({ day, vueltas: vueltas.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)) }));
  }
  async function listMyVueltasForDriver(profileId) {
    const dpid = await getMyDriverProfileId(profileId); if (!dpid) return null;
    // Lo que el conductor ve del traslado (rediseño 27-sep-2026): maletas,
    // «prefiere silencio», código y punto de encuentro (0086) y el nivel (0069).
    // Cada grupo en su escalón: sin 0086 la ruta se pinta igual, sin esos datos.
    // estimated_arrival_at (0003, la escribe saveRoutePlan al publicar) es la hora
    // estimada de CADA parada: en una llegada, la entrega en cada casa («llega aprox.»).
    //
    // Solo desde el inicio del día de turno (27-nov-2026), igual que
    // listLiveOperation: como ninguna vuelta pasa a 'completed', sin este filtro
    // cada refresco (30 s en «Mi día», 60 s en Inicio, y cada vez que se vuelve a
    // la app) bajaba TODAS las vueltas de la historia del conductor, para quedarse
    // con las de hoy. Es el mismo corte del filtro de abajo (_opDay >= today),
    // hecho en la base; el de abajo se queda. Día operativo: la madrugada (antes
    // del corte) cuenta como la noche anterior.
    const corte = await _corteMadrugada();
    const today = _opDay(new Date().toISOString(), corte);
    const desde = new Date(Date.parse(today + 'T00:00:00-05:00') + corte * 60000).toISOString();
    const rv = (extra) => sb.from('route_assignments')
      .select(`id, direction, planned_start_at, status, route_stops(id, stop_order, reservation_id, status, actual_arrival_at, estimated_arrival_at, reservations(pickup_address, pickup_latitude, pickup_longitude, required_arrival_at, calculated_pickup_at, notes, residence_unit${extra}, auxiliar_profiles(profiles(id, full_name, phone)), flights(flight_number)))`)
      .eq('driver_profile_id', dpid)
      .gte('planned_start_at', desde)
      .order('planned_start_at', { ascending: true });
    // boarding_check (0097): si subió con código o «sin código», para pintarlo igual tras recargar.
    // 0121: de reserva (hotel o aeropuerto), escalón propio encima.
    let { data, error } = await rv(', bags, quiet_ride, meet_code, meeting_point, service_level, private_status, boarding_check, reserve_place');
    if (error) ({ data, error } = await rv(', bags, quiet_ride, meet_code, meeting_point, service_level, private_status, boarding_check'));
    if (error) ({ data, error } = await rv(', bags, quiet_ride, meet_code, meeting_point, service_level, private_status'));
    if (error) ({ data, error } = await rv(', service_level, private_status'));
    if (error) ({ data, error } = await rv(''));
    // 0075 puede no estar aplicada: sin el apartamento la ruta se pinta igual.
    if (error) ({ data, error } = await sb.from('route_assignments')
      .select('id, direction, planned_start_at, status, route_stops(id, stop_order, reservation_id, status, actual_arrival_at, reservations(pickup_address, pickup_latitude, pickup_longitude, required_arrival_at, calculated_pickup_at, notes, auxiliar_profiles(profiles(id, full_name, phone)), flights(flight_number)))')
      .eq('driver_profile_id', dpid)
      .gte('planned_start_at', desde)
      .order('planned_start_at', { ascending: true }));
    if (error) return null;
    // Día operativo MÁS PRÓXIMO con ruta (hoy si la hay; si no, el siguiente).
    // Operativo: la madrugada (antes del corte) cuenta como la noche anterior,
    // así la vuelta de la 1 a. m. es la última del turno PM, no la primera de mañana.
    // (`corte` y `today` ya salieron arriba, para el filtro de la consulta.)
    const MDE = { name: 'Aeropuerto JMC', addr: 'Terminal de pasajeros · José María Córdova', lat: 6.1715, lng: -75.4270 };
    const active = (data || []).filter(ra => ra.planned_start_at && ra.status !== 'completed' && _opDay(ra.planned_start_at, corte) >= today);
    if (!active.length) return [];
    // 0125: cuáles son vueltas pegadas (se pueden soltar) y su «Deben estar». Sin
    // la migración no hay nada que leer y la vuelta se pinta como siempre.
    const extra = {};
    try {
      const { data: ex, error: exErr } = await sb.from('route_assignments').select('id, pool, deadline_at, manual_note').in('id', active.map(ra => ra.id));
      if (!exErr) (ex || []).forEach(x => { extra[x.id] = x; });
    } catch (_) { /* sin 0125 */ }
    const day0 = _opDay(active[0].planned_start_at, corte); // vienen ordenadas por planned_start_at
    // 27-dic-2026: antes de las 2:00 a. m. el día de turno todavía es el anterior, y a quien ya
    // había hecho una vuelta ese día no le salía la de esa misma madrugada (la de las 3:30 del
    // apoyo) hasta el corte. La que arranca en las próximas 3 horas se trae aunque sea del día que sigue.
    const pronto = Date.now() + 3 * 3600000;
    const rows = active.filter(ra => _opDay(ra.planned_start_at, corte) === day0
      || (day0 === today && Date.parse(ra.planned_start_at) <= pronto));
    // 0133: los pasajeros sin cuenta (Kriss): paradas sin reserva, con nombre y lugar.
    const guests = await _guestStops(rows.map(ra => ra.id));
    // 0137: cuándo una vuelta que nunca arrancó se da por pasada (sin marcar).
    const reglas = await getRouteFinishRules();
    const nowMs = Date.now();
    return rows.map((ra, i) => {
      const type = ra.direction === 'airport_to_home' ? 'lle' : 'sal';
      const stops = (ra.route_stops || []).slice().sort((a, b) => a.stop_order - b.stop_order).map(s => {
        const g = !s.reservation_id && s.id ? guests[s.id] : null;
        if (g) return _guestLeg(s, g, type);
        const r = s.reservations || {};
        return { name: r.auxiliar_profiles?.profiles?.full_name || 'Auxiliar', addr: r.pickup_address || '',
          unit: r.residence_unit || '',
          lat: r.pickup_latitude, lng: r.pickup_longitude,
          flight: reserveKey(r.reserve_place) ? '' : (r.flights?.flight_number || _flightFromNotes(r.notes)),
          // Día de Bogotá de la hora pedida: es el flight_date con que se guarda el
          // estado del vuelo (0099). Con el día de la vuelta, una llegada de las
          // 23:50 que se recoge a las 00:10 buscaría el vuelo del día siguiente.
          reqDay: r.required_arrival_at ? _bogDay(r.required_arrival_at) : '', reqAt: r.required_arrival_at || null,
          // 0121: de reserva. En una salida lo deja en ese hotel (o en JMC); en
          // una llegada lo recoge ahí. El conductor lo ve en la parada.
          reserva: reserveKey(r.reserve_place),
          dl: rtHHMM(r.required_arrival_at), kind: type === 'lle' ? 'dropoff' : 'pickup',
          phone: r.auxiliar_profiles?.profiles?.phone || '', notes: r.notes || '',
          // null/'' cuando la columna no existe o no hay dato: el conductor no
          // ve nada en vez de un valor inventado.
          bags: r.bags != null ? r.bags : null, quiet: r.quiet_ride === true,
          meetCode: r.meet_code || '', meetingPoint: r.meeting_point || '',
          level: r.service_level || 'shared', privateStatus: r.private_status || null,
          // 0097: hora de recogida PUBLICADA de esta parada (no la presentación) y
          // el avance que ya quedó en la base, para reanudar sin repetir avisos
          // aunque se haya perdido el teléfono o el localStorage.
          pickup: r.calculated_pickup_at ? rtHHMM(r.calculated_pickup_at) : '',
          stopStatus: s.status || 'pending', arrivedAt: s.actual_arrival_at || null,
          // Hora estimada de esta parada según el plan publicado (null si no la hay).
          eta: s.estimated_arrival_at ? rtHHMM(s.estimated_arrival_at) : '', etaAt: s.estimated_arrival_at || null,
          boardedNoCode: r.boarding_check === 'sin_codigo',
          reservationId: s.reservation_id, auxProfileId: r.auxiliar_profiles?.profiles?.id || null,
          stopId: s.id || null };   // 0151: «Soltar» a esta persona de la llegada
      });
      // La ruta nunca pasa a 'completed' en la base (nadie la cierra), así que una
      // vuelta con todas las paradas resueltas se da por hecha aquí: si no, al
      // reabrir la app volvía a ofrecer «Iniciar ruta» sobre algo ya terminado.
      const RESUELTA = ['delivered', 'no_show'];
      const todasResueltas = stops.length > 0 && stops.every(x => RESUELTA.includes(x.stopStatus));
      const air = { name: MDE.name, addr: MDE.addr, lat: MDE.lat, lng: MDE.lng, kind: 'airport' };
      const legs = type === 'lle' ? [air, ...stops] : [...stops, air]; // llegada: sale de JMC; salida: termina en JMC
      // day = fecha de CALENDARIO de la vuelta (la presentación y el vuelo se leen
      // con ella); opDay = el día de turno al que pertenece. Si difieren, es la
      // madrugada después de medianoche.
      const ex = extra[ra.id] || {};
      // VENCIDA (pendientes de los jefes, 26-oct): nadie la inició y ya pasó su fin
      // esperado + route_unmarked_min. Antes se quedaba de «Tu siguiente vuelta» todo
      // el día (la de las 8:35 de Julián) y tapaba la que de verdad seguía. Sale de
      // la lista con las hechas; se puede abrir para marcarla. Una que ya arrancó no
      // se esconde nunca: a esa le llega el recordatorio (0137).
      const arranco = stops.some(x => x.stopStatus && x.stopStatus !== 'pending');
      const res = !todasResueltas && !arranco ? _opResultado(ra, null, nowMs, reglas) : null;
      const vencida = !!(res && res.estado === 'sinmarcar');
      return { id: 'V' + (i + 1), type, start: rtHHMM(ra.planned_start_at), startAt: ra.planned_start_at, done: ra.status === 'completed' || todasResueltas, vencida, legs, assignmentId: ra.id, day: _bogDay(ra.planned_start_at), opDay: _opDay(ra.planned_start_at, corte),
        pool: ex.pool === true, deadline: ex.deadline_at ? rtHHMM(ex.deadline_at) : '', nota: ex.manual_note || '' };
    });
  }

  // 0133: las paradas de pasajeros sin cuenta de esas vueltas → { [stopId]: fila }.
  // Lectura aparte: sin la migración no hay columnas y no hay nada que agregar.
  async function _guestStops(raIds) {
    const out = {};
    if (!raIds || !raIds.length) return out;
    try {
      const sel = (cols) => sb.from('route_stops').select(cols).in('route_assignment_id', raIds).is('reservation_id', null);
      // + su conjunto, para que el tablero agrupe y mida su parada (27-oct-2026).
      let { data, error } = await sel('id, guest_name, guest_place, guest_phone, guest_lat, guest_lng, guest_residence_id');
      if (error) ({ data, error } = await sel('id, guest_name, guest_place, guest_phone, guest_lat, guest_lng'));
      if (!error) (data || []).forEach(g => { if (g.guest_name) out[g.id] = g; });
    } catch (_) { /* sin 0133 */ }
    return out;
  }
  // La parada de un sin cuenta, con la misma forma que las demás (sin código, sin
  // chat, sin avisos: no tiene la app).
  function _guestLeg(s, g, type) {
    return { name: g.guest_name, addr: g.guest_place || '', unit: '',
      lat: g.guest_lat != null ? g.guest_lat : null, lng: g.guest_lng != null ? g.guest_lng : null,
      flight: '', reserva: null, dl: '', kind: type === 'lle' ? 'dropoff' : 'pickup',
      phone: g.guest_phone || '', notes: 'Sin cuenta en la app: no le llegan avisos.',
      bags: null, quiet: false, meetCode: '', meetingPoint: '', level: 'shared', privateStatus: null,
      pickup: s.estimated_arrival_at ? rtHHMM(s.estimated_arrival_at) : '',
      stopStatus: s.status || 'pending', arrivedAt: s.actual_arrival_at || null,
      eta: s.estimated_arrival_at ? rtHHMM(s.estimated_arrival_at) : '', etaAt: s.estimated_arrival_at || null,
      boardedNoCode: false, reservationId: null, auxProfileId: null, guestStopId: s.id, guest: true };
  }
  // 0133: el conductor marca la parada de un sin cuenta (mismos estados).
  async function driverSetGuestStopStatus(stopId, status) {
    const { error } = await sb.rpc('driver_set_guest_stop_status', { p_stop: stopId, p_status: status });
    if (error) throw error;
  }

  // El conductor marca el avance de una parada (recogí / entregué / no-show / etc.).
  // Escribe el estado en reservations vía RPC SECURITY DEFINER que valida que quien
  // llama sea el conductor asignado a esa ruta. status ∈ enums reservation_status_*.
  // Desde 0045 la misma RPC llena route_stops y deja el ancla de posición.
  async function driverSetStopStatus(reservationId, status) {
    if (!reservationId || !status) return;
    const { error } = await sb.rpc('driver_set_reservation_status', { p_reservation_id: reservationId, p_status: status });
    if (error) throw error;
  }

  // 0097 · Abordar con el código de encuentro que dice el tripulante. Devuelve
  // { ok, verificado }. Si el código no coincide, el error trae hint
  // 'codigo_incorrecto' (o 'codigo_vacio'). sinCodigo=true: sube sin código y
  // queda registrado. Los avisos al tripulante los manda la base (0097).
  async function driverBoardWithCode(reservationId, code, sinCodigo) {
    const { data, error } = await sb.rpc('driver_board_with_code', {
      p_reservation_id: reservationId, p_code: code == null ? null : String(code), p_sin_codigo: !!sinCodigo,
    });
    if (error) throw error;
    return data || { ok: true };
  }
  // 0097 · Llegadas: «Llegué al aeropuerto» (marca la llegada en las paradas de
  // la vuelta y le avisa a cada tripulante). Devuelve cuántas paradas marcó.
  async function driverMarkAirportArrival(routeAssignmentId) {
    const { data, error } = await sb.rpc('driver_mark_airport_arrival', { p_route_assignment_id: routeAssignmentId });
    if (error) throw error;
    return data;
  }
  // 0097 · Llegadas: el tripulante no apareció en el aeropuerto.
  async function driverAirportNoShow(reservationId) {
    const { error } = await sb.rpc('driver_airport_no_show', { p_reservation_id: reservationId });
    if (error) throw error;
  }
  // 0102 · Llegadas: deshacer «a bordo» o «no llegó» mientras el carro sigue en MDE.
  async function driverAirportUndo(reservationId) {
    const { data, error } = await sb.rpc('driver_airport_undo', { p_reservation_id: reservationId });
    if (error) throw error;
    return data;
  }
  // 0136 · «Iniciar ruta»: avisa a los jefes «X inició una vuelta» (una sola vez).
  // Devuelve true si encoló el aviso; false si no había a quién o ya se avisó.
  async function driverRouteStarted(routeAssignmentId) {
    const { data, error } = await sb.rpc('driver_route_started', { p_route_assignment_id: routeAssignmentId });
    if (error) throw error;
    return !!data;
  }
  // 0097 · «Estoy cerca» (GPS del teléfono a menos de 300 m). Una vez por parada:
  // la base no lo repite aunque se llame de nuevo.
  async function driverNearStop(reservationId) {
    const { data, error } = await sb.rpc('driver_near_stop', { p_reservation_id: reservationId });
    if (error) throw error;
    return data;
  }

  // ---------------------------------------------------------------------------
  // OPERACIÓN EN VIVO
  // ---------------------------------------------------------------------------

  // El conductor reporta su GPS. Best-effort: si falla, se traga el error — el
  // ancla por evento (0045) es la red de seguridad, no queremos romper la ruta
  // del conductor porque un ping no entró.
  async function sendDriverLocation(driverProfileId, lat, lng, opts) {
    if (!driverProfileId || !isFinite(lat) || !isFinite(lng)) return;
    const o = opts || {};
    const row = { driver_profile_id: driverProfileId, latitude: lat, longitude: lng, source: 'gps' };
    if (o.routeAssignmentId) row.route_assignment_id = o.routeAssignmentId;
    if (isFinite(o.heading)) row.heading = o.heading;
    if (isFinite(o.speedKmh)) row.speed_kmh = o.speedKmh;
    let { error } = await sb.from('driver_locations').insert(row);
    // 29-nov-2026: cuando un Publicar vuelve a crear la vuelta, la que el conductor
    // trae en pantalla ya no existe y la base rechazaba el punto (23503, llave
    // foránea): 25, 32 y 36 puntos perdidos el 26, 27 y 28-nov, justo cuando el
    // tripulante está mirando el mapa. La posición del conductor sigue siendo
    // cierta: se guarda sin la vuelta (como los puntos entre vueltas del turno).
    // Devuelve { vueltaNoExiste: true } para que la app del conductor se entere de
    // que esa vuelta ya no está y recargue las suyas (driver-rutas.js).
    if (error && error.code === '23503' && row.route_assignment_id) {
      const sinVuelta = { ...row }; delete sinVuelta.route_assignment_id;
      ({ error } = await sb.from('driver_locations').insert(sinVuelta));
      if (!error) return { vueltaNoExiste: true };
    }
    if (error) throw error;
  }

  // ════════════════════════════════════════════════════════════════════
  // CÓMO TERMINÓ UNA VUELTA (26-oct-2026)
  //
  // La base nunca cierra una vuelta: driver_set_reservation_status (0045) marca
  // cada parada, pero nadie pasa la ruta a 'completed', así que la que el
  // conductor terminó sigue 'planned' para siempre. Operación y Asignación la
  // mostraban como si faltara. El resultado sale de las paradas, igual para las
  // dos pantallas:
  //   'ok'        todas resueltas y sin novedad            → verde, degradada
  //   'bad'       todas resueltas, con novedad             → rojo, degradada
  //   'sinmarcar' pasó su hora con paradas sin marcar      → gris: no sabemos si
  //               se hizo, y pintarla verde sería inventarlo
  //   'delegada'  la hacía alguien de afuera y ya pasó su hora (nadie la marca)
  //   'curso'     ya tiene alguna parada atendida
  //   'falta'     todavía no arranca
  // Novedad = alguien no se presentó, una salida dejó al tripulante en el
  // aeropuerto después de la hora que pidió, o una persona reportó algo de esa
  // vuelta (incidents de operación). Los avisos automáticos (reserva tardía,
  // tercer carro) y los cambios de vuelo NO cuentan: son pronósticos o
  // información, no algo que salió mal.
  //
  // CUÁNDO SALE DE LA LISTA (pendientes de los jefes, 26-oct-2026: «a los 10
  // minutos desaparezca del listado tanto para administrativo como conductores»).
  // `ocultaDesde` (ms) y `oculta`, con los minutos de Calibración (0137):
  //   terminada (ok/bad)  → su última entrega + route_done_hide_min (10);
  //   delegada            → su fin esperado + route_done_hide_min;
  //   sin marcar          → su fin esperado + route_unmarked_min (30). Antes de eso
  //                         sigue a la vista: puede ser una vuelta que va tarde.
  // FIN ESPERADO (la misma cuenta que route_expected_end, 0137): salida = la
  // presentación más tardía; llegada = la entrega estimada más tardía (lo que
  // escribe Publicar) o la salida de JMC + 90 min; solo sin cuenta en una salida =
  // la última recogida estimada + 40 min.
  // ════════════════════════════════════════════════════════════════════
  const OP_NOVEDAD_TXT = Object.freeze({
    cant_leave_on_time: 'no podía salir a tiempo', driver_late: 'el conductor iba tarde',
    missed_flight: 'perdió el vuelo', traffic: 'trancón', aux_not_responding: 'el tripulante no respondía',
    aux_not_ready: 'el tripulante no estaba listo', wrong_address: 'dirección equivocada',
    vehicle_problem: 'problema con el carro', aux_emergency: 'emergencia del tripulante', other: 'reporte',
  });
  // Los minutos de Calibración (0137, 0140). Sin la migración: los de siempre.
  const REGLAS_FIN_DEF = Object.freeze({ hide: 10, unmarked: 30, handoverLead: 120, handoverLate: 15, enBase: false });
  let _reglasFin = null, _reglasFinAt = 0;
  async function getRouteFinishRules(fresh) {
    if (!fresh && _reglasFin && Date.now() - _reglasFinAt < 60000) return _reglasFin;
    let r = { ...REGLAS_FIN_DEF };
    try {
      // Las dos lecturas a la vez (26-oct-2026); siguen separadas porque cada una
      // es de su migración (0137, 0140).
      const [{ data, error }, h] = await Promise.all([
        sb.from('app_settings').select('route_done_hide_min, route_unmarked_min').eq('id', 'singleton').maybeSingle(),
        sb.from('app_settings').select('handover_lead_min, handover_late_min').eq('id', 'singleton').maybeSingle(),
      ]);
      if (!error && data && data.route_done_hide_min != null) {
        r = { ...r, hide: Number(data.route_done_hide_min), unmarked: Number(data.route_unmarked_min), enBase: true };
      }
      if (!h.error && h.data && h.data.handover_lead_min != null) {
        r = { ...r, handoverLead: Number(h.data.handover_lead_min), handoverLate: Number(h.data.handover_late_min), handoverEnBase: true };
      }
    } catch (_) { /* sin 0137/0140: los de siempre */ }
    _reglasFin = r; _reglasFinAt = Date.now();
    return r;
  }
  // Para _opResultado, que es síncrona: lo último leído (o los de siempre).
  const reglasFinYa = () => _reglasFin || REGLAS_FIN_DEF;
  // Una llegada sale de JMC a su hora y entrega en menos de esto.
  const OP_LLEGADA_DURA_MIN = 90;

  // Reportes humanos de operación desde `desde`, por vuelta y por reserva. Si la
  // tabla no se puede leer, `ok:false`: la pantalla no dice «sin novedad» a
  // ciegas, solo deja de contar los reportes.
  async function _opNovedades(desde) {
    const out = { ok: false, byRa: {}, byRes: {} };
    try {
      const { data, error } = await sb.from('incidents')
        .select('id, category, source, route_assignment_id, reservation_id, occurred_at')
        .eq('scope', 'operacion')
        .in('category', Object.keys(OP_NOVEDAD_TXT))
        .in('source', ['driver', 'auxiliar', 'admin'])
        .gte('occurred_at', desde)
        .limit(500);
      if (error) return out;
      (data || []).forEach((i) => {
        const n = { id: i.id, txt: OP_NOVEDAD_TXT[i.category] || 'reporte', at: i.occurred_at, source: i.source };
        if (i.route_assignment_id) (out.byRa[i.route_assignment_id] = out.byRa[i.route_assignment_id] || []).push(n);
        if (i.reservation_id) (out.byRes[i.reservation_id] = out.byRes[i.reservation_id] || []).push(n);
      });
      out.ok = true;
    } catch (_) { /* sin la tabla: sin reportes */ }
    return out;
  }

  // El fin esperado de una vuelta en ms (ver arriba), o null si no tiene paradas vivas.
  function _opFinEsperado(ra, vivas) {
    if (!vivas.length) return null;
    const start = Date.parse(ra.planned_start_at);
    const dues = vivas.map((s) => Date.parse(s.reservations?.required_arrival_at || '')).filter(isFinite);
    const etas = vivas.map((s) => Date.parse(s.estimated_arrival_at || '')).filter(isFinite);
    if (ra.direction !== 'airport_to_home') {
      if (dues.length) return Math.max(...dues);
      if (etas.length) return Math.max(...etas) + 40 * 60000;
      return isFinite(start) ? start + 60 * 60000 : null;
    }
    if (etas.length) return Math.max(...etas);
    return isFinite(start) ? start + OP_LLEGADA_DURA_MIN * 60000 : null;
  }

  // ra: la fila de route_assignments con sus route_stops (y reservations).
  // Devuelve { estado, motivos[], reportes[], faltan, finAt, finEsperado, ocultaDesde, oculta }.
  function _opResultado(ra, nov, nowMs, reglas) {
    const R = reglas || reglasFinYa();
    const r = _opResultadoBase(ra, nov, nowMs, R);
    const fe = r.finEsperado;
    const desde = (r.estado === 'ok' || r.estado === 'bad') ? (Date.parse(r.finAt || '') || fe || nowMs) + R.hide * 60000
      : r.estado === 'delegada' ? fe + R.hide * 60000
      : r.estado === 'sinmarcar' ? fe + R.unmarked * 60000
      : null;
    r.ocultaDesde = desde;
    r.oculta = desde != null && nowMs >= desde;
    return r;
  }
  function _opResultadoBase(ra, nov, nowMs, R) {
    const type = ra.direction === 'airport_to_home' ? 'lle' : 'sal';
    // 0133: la parada de un sin cuenta no tiene reserva y también cuenta.
    const vivas = (ra.route_stops || []).filter((s) => !(s.reservations && s.reservations.cancelled_at) && (s.reservations || !s.reservation_id));
    const resuelta = (s) => s.status === 'delivered' || s.status === 'no_show';
    const motivos = [];
    const noShow = vivas.filter((s) => s.status === 'no_show').length;
    if (noShow) motivos.push(noShow === 1 ? '1 no se presentó' : `${noShow} no se presentaron`);
    if (type === 'sal') {
      const tarde = vivas.map((s) => {
        const due = Date.parse(s.reservations?.required_arrival_at || ''), at = Date.parse(s.actual_dropoff_at || '');
        return s.status === 'delivered' && isFinite(due) && isFinite(at) ? Math.floor((at - due) / 60000) : 0;
      }).filter((m) => m >= 1);
      if (tarde.length) motivos.push(`llegó ${Math.max(...tarde)} min después de la hora pedida`);
    }
    // Un mismo reporte puede venir por la vuelta y por la reserva: uno solo.
    const vistos = new Set(), reportes = [];
    [...((nov && nov.byRa[ra.id]) || []), ...vivas.flatMap((s) => (nov && nov.byRes[s.reservation_id]) || [])]
      .forEach((n) => { if (!vistos.has(n.id)) { vistos.add(n.id); reportes.push(n); } });
    [...new Set(reportes.map((n) => n.txt))].forEach((t) => motivos.push(t));

    const faltan = vivas.filter((s) => !resuelta(s)).length;
    if (!vivas.length) return { estado: 'vacia', motivos, reportes, faltan: 0, finAt: null, finEsperado: null };
    const finEsperado = _opFinEsperado(ra, vivas);
    if (!faltan) {
      const fin = vivas.map((s) => s.actual_dropoff_at || s.actual_arrival_at).filter(Boolean).sort().pop() || null;
      return { estado: motivos.length ? 'bad' : 'ok', motivos, reportes, faltan: 0, finAt: fin, finEsperado };
    }
    const empezada = vivas.some((s) => s.status && s.status !== 'pending');
    // 0126: la delegada la hace alguien de afuera y nadie la marca. Pasada su hora
    // se da por hecha afuera (sin pintarla verde: no sabemos cómo salió).
    if (ra.delegated_at && !empezada && finEsperado != null && nowMs > finEsperado) {
      return { estado: 'delegada', motivos, reportes, faltan, finAt: null, finEsperado };
    }
    // Pasó su fin esperado + route_unmarked_min con paradas sin marcar (antes era
    // 60 fijo y en una llegada contaba 90 min desde JMC: «en curso» 2 h y media).
    if (finEsperado != null && nowMs > finEsperado + R.unmarked * 60000) {
      return { estado: 'sinmarcar', motivos, reportes, faltan, finAt: null, finEsperado };
    }
    return { estado: empezada ? 'curso' : 'falta', motivos, reportes, faltan, finAt: null, finEsperado };
  }

  // Operación en vivo para el admin: los CARROS del día operativo más próximo,
  // cada uno con todas sus vueltas, lo que está haciendo ahora y su actividad.
  //
  // Una tarjeta por carro, no por vuelta (26-oct-2026). Desde 0124 la placa
  // llega a la vuelta solo cuando el conductor inicia turno, y antes se agrupaba
  // por `vehicle_id || id de la vuelta`: cada vuelta de un conductor sin turno
  // salía como tarjeta propia (el lunes 26: 3 carros + 18 tarjetas sueltas de
  // Juan Ospina y Lennin). Ahora las vueltas sin placa van con su conductor, y
  // si ese conductor ya tiene placa hoy, a la tarjeta de ese carro.
  //
  // La posición sale de driver_locations, que mezcla dos fuentes (0045):
  //   source='gps'    → ping del dispositivo (continuo, poco fiable)
  //   source='anchor' → evento de estado del conductor (discreto, pero cierto)
  // Gana la más reciente por recorded_at; el admin muestra la frescura para no
  // creerle ciegamente a un punto viejo.
  async function listLiveOperation() {
    const corte = await _corteMadrugada();
    const reglas = await getRouteFinishRules();   // 0137: cuándo una vuelta se da por pasada
    const nowMs = Date.now();
    const today = _opDay(new Date(nowMs).toISOString(), corte);
    // Solo desde el inicio del día de turno: como ninguna vuelta pasa a
    // 'completed', sin este filtro se traía cada 5 s todo lo publicado de la
    // historia.
    const desde = new Date(Date.parse(today + 'T00:00:00-05:00') + corte * 60000).toISOString();
    // Las notas (donde vive el vuelo, ver _flightFromNotes), ground_ops (0092,
    // trabajo en tierra) y reserve_place (0121, hotel) van en el escalón de
    // arriba: sin ellas se cae al select de siempre.
    const sel = (extra) => sb
      .from('route_assignments')
      .select(`id, direction, planned_start_at, status, driver_profile_id, vehicle_id, vehicles(license_plate, internal_code, capacity), driver_profiles(profile_id, profiles(full_name, phone)), route_stops(stop_order, status, reservation_id, estimated_arrival_at, actual_arrival_at, actual_pickup_at, actual_dropoff_at, reservations(pickup_address, pickup_latitude, pickup_longitude, required_arrival_at, cancelled_at${extra}, residences(name), auxiliar_profiles(profiles(full_name)), flights(flight_number)))`)
      .in('status', ['planned', 'in_progress', 'completed'])
      .gte('planned_start_at', desde)
      .order('planned_start_at');
    let { data, error } = await sel(', notes, ground_ops, reserve_place');
    if (error) ({ data, error } = await sel(', notes, ground_ops'));
    if (error) ({ data, error } = await sel(''));
    if (error) throw error;

    const active = (data || []).filter(ra => ra.planned_start_at && _opDay(ra.planned_start_at, corte) >= today);
    if (!active.length) return { source: 'empty', day: null, cars: [], feed: [] };
    const day0 = _opDay(active[0].planned_start_at, corte);
    // Sin conductor ni placa no hay carro que seguir (la vuelta del tercer carro,
    // la que nadie ha tomado, la delegada): no hacen tarjeta.
    const rows = active.filter(ra => _opDay(ra.planned_start_at, corte) === day0 && (ra.vehicle_id || ra.driver_profile_id));
    if (!rows.length) return { source: 'empty', day: null, cars: [], feed: [] };

    const driverIds = [...new Set(rows.map(r => r.driver_profile_id).filter(Boolean))];
    const posOf = {}, turnoOf = {};
    const [locsR, shR, nov] = await Promise.all([
      driverIds.length ? sb.from('driver_locations')
        .select('driver_profile_id, latitude, longitude, source, recorded_at, route_assignment_id')
        .in('driver_profile_id', driverIds)
        .gte('recorded_at', new Date(nowMs - POS_RECIENTE_MS).toISOString())
        .order('recorded_at', { ascending: false })
        .limit(400) : Promise.resolve({ data: [] }),
      // El turno de cada conductor: dice si ya lo abrió («sin iniciar turno») o
      // si ya lo cerró («terminó»). 20 h atrás alcanza para el turno más largo.
      driverIds.length ? sb.from('shifts')
        .select('driver_id, status, start_at, end_at')
        .in('driver_id', driverIds)
        .gte('start_at', new Date(nowMs - 20 * 3600000).toISOString())
        .order('start_at', { ascending: false }) : Promise.resolve({ data: [] }),
      _opNovedades(new Date(Date.parse(desde) - 6 * 3600000).toISOString()),
    ]);
    // Vienen ordenadas desc: la primera de cada conductor es la más reciente.
    ((locsR && locsR.data) || []).forEach(l => { if (!posOf[l.driver_profile_id]) posOf[l.driver_profile_id] = l; });
    ((shR && !shR.error && shR.data) || []).forEach(s => { if (!turnoOf[s.driver_id]) turnoOf[s.driver_id] = s; });

    const nameOf = (s) => s.reservations?.auxiliar_profiles?.profiles?.full_name || 'Tripulante';
    const shortName = (n) => { const p = n.split(/\s+/); return p[0] + (p[1] ? ' ' + p[1][0] + '.' : ''); };
    const stopsOf = (ra) => (ra.route_stops || []).filter(s => !(s.reservations && s.reservations.cancelled_at))
      .sort((a, b) => a.stop_order - b.stop_order);
    // Dónde: el conjunto del catálogo, o la dirección que escribió.
    const lugarCasa = (s) => s.reservations?.residences?.name || (s.reservations?.pickup_address || '').split(',')[0].trim() || 'su casa';
    // Dónde se recoge una llegada: el hotel de la reserva (0121) o el aeropuerto.
    const lugarJmc = (s) => {
      const p = reservePlace(s.reservations?.reserve_place);
      return p && p.hotel ? 'el ' + p.name : 'el aeropuerto';
    };
    const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;

    // ── Agrupar por carro ───────────────────────────────────────────────
    // 1) las vueltas con placa, por placa; 2) las sin placa, con la placa que su
    // conductor ya tenga hoy, o con el conductor (tarjeta «sin iniciar turno»).
    const groups = new Map();
    const add = (k, ra) => { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(ra); };
    const placaDe = {};
    rows.forEach(ra => {
      if (!ra.vehicle_id) return;
      add('v:' + ra.vehicle_id, ra);
      if (ra.driver_profile_id) placaDe[ra.driver_profile_id] = 'v:' + ra.vehicle_id;
    });
    rows.forEach(ra => {
      if (ra.vehicle_id) return;
      add(placaDe[ra.driver_profile_id] || ('d:' + ra.driver_profile_id), ra);
    });

    const feed = [];
    const cars = [...groups.entries()].map(([key, ras], i) => {
      ras.sort((a, b) => Date.parse(a.planned_start_at) - Date.parse(b.planned_start_at));
      const conPlaca = ras.find(ra => ra.vehicles);
      const v = (conPlaca && conPlaca.vehicles) || {};
      const plate = v.license_plate || v.internal_code || '';

      const vueltas = ras.map(ra => {
        const r = _opResultado(ra, nov, nowMs, reglas);
        const stops = stopsOf(ra);
        const type = ra.direction === 'airport_to_home' ? 'lle' : 'sal';
        return {
          id: ra.id, ra, type, stops, hora: rtHHMM(ra.planned_start_at), startAt: ra.planned_start_at,
          estado: r.estado, motivos: r.motivos, reportes: r.reportes, faltan: r.faltan, oculta: r.oculta,
          fin: r.finAt ? rtHHMM(r.finAt) : '',
          driverProfileId: ra.driver_profile_id,
          conductor: ra.driver_profiles?.profiles?.full_name || 'Sin conductor',
          paradas: stops.map(s => ({
            nombre: nameOf(s), lugar: lugarCasa(s), status: s.status || 'pending',
            recogio: s.actual_pickup_at ? rtHHMM(s.actual_pickup_at) : '',
            entrego: s.actual_dropoff_at ? rtHHMM(s.actual_dropoff_at) : '',
            cita: s.reservations?.required_arrival_at ? rtHHMM(s.reservations.required_arrival_at) : '',
          })),
        };
      }).filter(x => x.estado !== 'vacia');

      // La vuelta ENTRE MANOS: la primera en curso; si no, la próxima que falta.
      // Las «sin marcar» se saltan: si no, una vuelta vieja que el conductor no
      // marcó se quedaba de «actual» todo el día.
      const activaV = vueltas.find(x => x.estado === 'curso') || vueltas.find(x => x.estado === 'falta') || null;
      const ultimaV = vueltas[vueltas.length - 1] || null;
      const refV = activaV || ultimaV;
      const ref = refV ? refV.ra : ras[ras.length - 1];
      const done = !activaV;
      const type = ref.direction === 'airport_to_home' ? 'lle' : 'sal';
      const stops = refV ? refV.stops : stopsOf(ref);
      const driverName = ref.driver_profiles?.profiles?.full_name || 'Sin conductor';
      const id = plate || driverName;

      const turno = turnoOf[ref.driver_profile_id] || null;
      const turnoEstado = !turno ? 'sin' : (turno.status === 'closed' ? 'cerrado' : (turno.status === 'active' || turno.status === 'closing') ? 'abierto' : 'abriendo');

      const nextStop = stops.find(s => s.status === 'pending' || s.status === 'arrived');
      const onboard = stops.filter(s => s.status === 'picked_up');
      const pend = stops.filter(s => s.status !== 'delivered' && s.status !== 'no_show');
      const presAt = pend.map(s => s.reservations?.required_arrival_at).filter(Boolean).sort()[0] || null;
      // En tierra (0092) no hay vuelo: se dice «Tierra» en vez de un «—» que
      // parece dato faltante.
      const rsv = (nextStop || stops[0])?.reservations || {};
      const flight = rsv.ground_ops === true ? 'Tierra'
        : (rsv.flights?.flight_number || _flightFromNotes(rsv.notes) || '—');

      // ── Qué está haciendo, en una frase ───────────────────────────────
      let ahora;
      const hechas = vueltas.filter(x => x.estado === 'ok' || x.estado === 'bad').length;
      if (!activaV) {
        ahora = turnoEstado === 'abierto'
          ? `Sin más vueltas hoy · ${plural(hechas, 'vuelta hecha', 'vueltas hechas')}`
          : `Terminó · ${plural(hechas, 'vuelta hecha', 'vueltas hechas')}${turnoEstado === 'cerrado' ? ' · turno cerrado' : ''}`;
      } else if (activaV.estado === 'falta') {
        const minFalta = Math.round((Date.parse(activaV.startAt) - nowMs) / 60000);
        const primera = activaV.stops[0];
        const quien = primera ? (activaV.type === 'lle' ? ` · recoge en ${lugarJmc(primera)}` : ` · primera: ${nameOf(primera)} en ${lugarCasa(primera)}`) : '';
        if (turnoEstado === 'sin' && !hechas) ahora = `Sin iniciar turno · primera vuelta ${activaV.hora}`;
        // Ya pasó la hora de arrancar y no marcó nada: no se sabe si va en camino.
        else if (minFalta < -5) ahora = `La vuelta de las ${activaV.hora} no tiene marcas todavía${quien}`;
        else if (minFalta > 20) ahora = `Libre · próxima vuelta ${activaV.hora} (${activaV.type === 'lle' ? 'llegada' : 'salida'})`;
        else ahora = `Sale a las ${activaV.hora}${quien}`;
      } else if (type === 'sal') {
        const esperando = stops.find(s => s.status === 'arrived');
        const aBordo = onboard.length ? ` · ${onboard.length} a bordo` : '';
        if (esperando) ahora = `Esperando a ${nameOf(esperando)} en ${lugarCasa(esperando)}${aBordo}`;
        else if (nextStop) ahora = `Recogiendo · va por ${nameOf(nextStop)} a ${lugarCasa(nextStop)}${aBordo}`;
        else if (onboard.length) ahora = `Va al aeropuerto con ${plural(onboard.length, 'tripulante', 'tripulantes')}`;
        else ahora = 'Entregando en el aeropuerto';
      } else {
        // Llegada: primero se recogen todos en JMC (o el hotel) y después se reparten.
        const porRecoger = stops.filter(s => s.status === 'pending' || s.status === 'arrived');
        const llevando = onboard[0];
        if (llevando) ahora = `Llevando a ${nameOf(llevando)} a ${lugarCasa(llevando)}${onboard.length > 1 ? ` · ${onboard.length} a bordo` : ''}`;
        else if (porRecoger.length) ahora = `En ${lugarJmc(porRecoger[0])} · recoge a ${plural(porRecoger.length, 'tripulante', 'tripulantes')}`;
        else ahora = 'Entregando';
      }

      // ── Actividad de este carro ───────────────────────────────────────
      const evs = [];
      vueltas.forEach(vv => {
        vv.stops.forEach(s => {
          const who = nameOf(s);
          if (vv.type === 'sal') {
            if (s.actual_arrival_at && s.status !== 'no_show') evs.push({ at: s.actual_arrival_at, k: 'info', h: `llegó a ${lugarCasa(s)} por ${who}` });
            if (s.actual_pickup_at) evs.push({ at: s.actual_pickup_at, k: 'ok', h: `recogió a ${who} en ${lugarCasa(s)}` });
            if (s.actual_dropoff_at) {
              const due = Date.parse(s.reservations?.required_arrival_at || ''), at = Date.parse(s.actual_dropoff_at);
              const tarde = isFinite(due) && at - due >= 60000 ? Math.floor((at - due) / 60000) : 0;
              evs.push({ at: s.actual_dropoff_at, k: tarde ? 'bad' : 'ok', h: `dejó a ${who} en el aeropuerto${tarde ? ` · ${tarde} min después de la hora pedida` : ''}` });
            }
          } else {
            if (s.actual_pickup_at) evs.push({ at: s.actual_pickup_at, k: 'ok', h: `recogió a ${who} en ${lugarJmc(s)}` });
            if (s.actual_dropoff_at) evs.push({ at: s.actual_dropoff_at, k: 'ok', h: `dejó a ${who} en ${lugarCasa(s)}` });
          }
          if (s.status === 'no_show') evs.push({ at: s.actual_arrival_at || vv.startAt, k: 'bad', h: `${who} no se presentó (${lugarCasa(s)})` });
        });
        vv.reportes.forEach(n => evs.push({ at: n.at, k: 'bad', h: `reporte: ${n.txt}` }));
      });
      evs.sort((a, b) => (a.at < b.at ? 1 : -1));
      const carFeed = evs.slice(0, 40).map(e => ({ k: e.k, t: rtHHMM(e.at), at: e.at, h: e.h }));
      carFeed.forEach(e => feed.push({ ...e, car: id }));

      const loc = posOf[ref.driver_profile_id];
      return {
        id,
        key,
        plate,
        assignmentId: ref.id,
        vueltasHoy: vueltas.length,
        driver: driverName,
        driverPhone: ref.driver_profiles?.profiles?.phone || '',
        driverProfileId: ref.driver_profile_id,
        driverUid: ref.driver_profiles?.profile_id || null,   // 0140: su perfil (entrega de turno)
        turno: turnoEstado,
        type,
        cap: v.capacity || 4,
        pax: onboard.length,
        paxTotal: stops.length,
        flight,
        pres: presAt ? rtHHMM(presAt) : '—',
        presAt,
        next: nextStop ? `${shortName(nameOf(nextStop))} · ${lugarCasa(nextStop)}` : (type === 'lle' ? 'Entregas pendientes' : 'Aeropuerto JMC'),
        nextPos: nextStop && nextStop.reservations?.pickup_latitude
          ? [nextStop.reservations.pickup_latitude, nextStop.reservations.pickup_longitude]
          : null,
        // La reserva de la próxima parada: es la que hay que reacomodar cuando
        // este carro no alcanza (bloque D). Sin esto, "Reasignar" no sabe QUÉ mover.
        nextReservationId: nextStop ? (nextStop.reservation_id || null) : null,
        status: done ? (turnoEstado === 'abierto' ? 'Disponible' : 'Terminó')
          : activaV.estado === 'curso' ? 'En ruta'
          : turnoEstado === 'sin' && !hechas ? 'Sin iniciar turno'
          : Date.parse(activaV.startAt) < nowMs - 5 * 60000 ? 'Sin marcar'
          : Date.parse(activaV.startAt) - nowMs <= 20 * 60000 ? 'Por salir' : 'Libre',
        ahora,
        // Una vuelta que todavía no arranca no tiene semáforo: no hay nada que
        // llegue tarde todavía.
        enCurso: !!(activaV && activaV.estado === 'curso'),
        done,
        vueltas: vueltas.map(({ ra, stops: _s, ...x }) => x),
        resumen: {
          hechas,
          conNovedad: vueltas.filter(x => x.estado === 'bad').length,
          sinMarcar: vueltas.filter(x => x.estado === 'sinmarcar').length,
          faltan: vueltas.filter(x => x.estado === 'falta' || x.estado === 'curso').length,
        },
        novedadesLeidas: nov.ok,
        feed: carFeed,
        pos: loc ? [loc.latitude, loc.longitude] : null,
        posSource: loc ? loc.source : null,
        posAt: loc ? loc.recorded_at : null,
        _orden: i,
      };
    });

    // Orden: los que están trabajando, luego los que entran más tarde, y al
    // final los que ya terminaron (degradados).
    const rango = (c) => (c.enCurso ? 0 : !c.done && c.turno !== 'sin' ? 1 : !c.done ? 2 : 3);
    cars.sort((a, b) => rango(a) - rango(b) || a._orden - b._orden);

    feed.sort((a, b) => (a.at < b.at ? 1 : -1));
    return {
      source: 'live',
      day: day0,
      cars,
      feed: feed.slice(0, 60).map(e => ({ k: e.k, t: e.t, car: e.car, h: `<b>${_escOp(e.car)}</b> ${_escOp(e.h)}` })),
    };
  }
  // Los nombres y lugares vienen de la base y la pantalla pinta con innerHTML.
  const _escOp = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // ════════════════════════════════════════════════════════════════════
  // RELEER EL PLAN PUBLICADO (bloque D)
  //
  // Esto NO existía. `rtLoad()` resetea el tablero en cada carga y
  // `listRoutePlanning` devuelve siempre `plan: {}`, así que la app sabía
  // ESCRIBIR un plan y nunca volver a leerlo. Para responder "¿dónde acomodo
  // esta reserva que llegó tarde?" hay que partir del plan que de verdad está
  // corriendo —con lo que ya se atendió y lo que falta— y no replanear el día
  // desde cero: a las 4 de la mañana eso propondría un día que ya pasó a medias.
  //
  // Devuelve las vueltas VIVAS del día con sus paradas pendientes, el cupo del
  // carro, los deadlines de cada pasajero y la última posición del conductor.
  // ════════════════════════════════════════════════════════════════════
  // opts.estados (10-oct-2026): qué rutas traer. Por defecto las VIVAS
  // (planned + in_progress), como siempre. Asignación v2 pide también
  // draft (publicadas sin conductor) y completed, para mostrar el día entero.
  // 0158: llegadas en espera por las que el despacho pidió apoyo (nadie alcanzaba,
  // o el carro más cercano se demoraba de más). { idDeVuelta: { tipo, at, espera } }.
  // Sin la migración (o sin permiso) devuelve {}: el tablero se ve como siempre.
  async function listDispatchAlerts() {
    try {
      const { data, error } = await sb.from('arrival_dispatch_log')
        .select('route_assignment_id, kind, wait_min, created_at')
        .in('kind', ['sin_carro', 'espera_larga'])
        .gte('created_at', new Date(Date.now() - 20 * 3600000).toISOString())
        .order('created_at', { ascending: true });
      if (error || !data) return {};
      const out = {};
      data.forEach((r) => { if (r.route_assignment_id) out[r.route_assignment_id] = { tipo: r.kind, at: r.created_at, espera: r.wait_min }; });
      return out;
    } catch (_) { return {}; }
  }

  // 0162 · El carro de apoyo. Quién lo tiene en cada turno del día:
  // { am: { dp, profile } | null, pm: … }. null = la base no tiene 0162.
  async function getSupportDuty(day) {
    try {
      const { data, error } = await sb.from('support_duty').select('band, driver_profile_id, driver_profiles(profile_id)').eq('day', day);
      if (error) return null;
      const out = { am: null, pm: null };
      (data || []).forEach((r) => { out[r.band] = { dp: r.driver_profile_id, profile: (r.driver_profiles && r.driver_profiles.profile_id) || null }; });
      return out;
    } catch (_) { return null; }
  }
  // 0163: los turnos de apoyo del conductor que está en la app (la tabla solo le
  // deja ver los suyos). Sin la tabla o sin permiso: ninguno.
  async function mySupportDuty(fromDay, toDay) {
    try {
      const { data, error } = await sb.from('support_duty').select('day, band, driver_profile_id').gte('day', fromDay).lte('day', toDay);
      return (error || !data) ? [] : data;
    } catch (_) { return []; }
  }
  async function setSupportDuty(day, band, driverId) {
    const { error } = await sb.rpc('admin_set_support_duty', { p_day: day, p_band: band, p_driver: driverId || null });
    if (error) throw error;
  }
  // Vueltas hechas teniendo el apoyo, por conductor (para pagar por vuelta). null = sin 0162.
  async function listSupportTrips(from, to) {
    try {
      const { data, error } = await sb.rpc('admin_apoyo_resumen', { p_from: from, p_to: to });
      return error ? null : (data || []);
    } catch (_) { return null; }
  }

  // 0192 · PreRuta: las corridas automáticas del optimizador para ese día (la más
  // nueva primero). Solo las lee un jefe (RLS). null = no se pudo leer (sin 0192 o sin
  // red): la hoja sigue mostrando lo del tablero, como antes.
  async function listPrerutas(day) {
    if (!day) return null;
    const { data, error } = await sb.from('route_prerutas')
      .select('id, day, slot, estado, texto, resumen, detalle, created_at')
      .eq('day', day).order('created_at', { ascending: false }).limit(8);
    if (error) return null;
    return data || [];
  }

  // Una ubicación de hace más de 6 h no dice dónde está el carro, y buscarla obliga a la base a
  // revisar toda la semana (26-dic-2026).
  const POS_RECIENTE_MS = 6 * 3600000;
  async function getPublishedPlan(day, opts) {
    const d0 = day + 'T00:00:00-05:00', d1 = day + 'T23:59:59-05:00';
    const estados = (opts && Array.isArray(opts.estados) && opts.estados.length) ? opts.estados : ['planned', 'in_progress'];
    // 0124: + plan_car (el carro del plan); con una base sin 0124, sin él.
    const sel = (extra, q) => (q || ((x) => x.gte('planned_start_at', d0).lte('planned_start_at', d1)))(sb.from('route_assignments')
      .select('id, direction, status, planned_start_at, driver_profile_id, vehicle_id, ' + extra +
        'vehicles(license_plate, internal_code, capacity), ' +
        'driver_profiles(profile_id, profiles(full_name)), ' +
        'route_stops(id, stop_order, status, estimated_arrival_at, reservation_id, actual_arrival_at, actual_dropoff_at, ' +
        'reservations(pickup_address, pickup_latitude, pickup_longitude, required_arrival_at, ' +
        'residence_id, cancelled_at, auxiliar_profiles(profiles(full_name))))')
      .in('status', estados))
      .order('planned_start_at');
    const C0125 = 'plan_car, pool, deadline_at, manual_note, manual_day, ';
    // 0126: + delegated_at (la vuelta la hace alguien de afuera); sin 0126, sin ella.
    const C0126 = C0125 + 'delegated_at, ';
    // 0131: + a quién se delegó.
    const C0131 = C0126 + 'delegate_name, delegate_phone, ';
    // 0132: + el carro físico que el plan le pone a «Carro N».
    const C0132 = C0131 + 'plan_vehicle_id, ';
    // 0134: + auto_created (la vuelta para tomar que armó el sistema al cambiar de vuelo).
    const C0134 = C0132 + 'auto_created, ';
    // 0151: + para_tomar (la vuelta del tablero que Coordinación dejó para tomar).
    const C0151 = C0134 + 'para_tomar, ';
    // 26-oct-2026: lo que no depende de las vueltas sale A LA VEZ que ellas (antes
    // eran seis o siete consultas seguidas): los reportes de operación, las reglas
    // de fin y la madrugada pegada con este día. La madrugada se pide con las
    // columnas de una base al día; si la base es vieja se repite abajo con las que haya.
    // Cada una arranca ya; si al armarla o al leerla falla, el error queda guardado
    // para cuando se espere (en su mismo try de siempre), nunca antes.
    const yaVa = (fn) => { let p; try { p = Promise.resolve(fn()); } catch (e) { p = Promise.reject(e); } p.catch(() => {}); return p; };
    const pNov = yaVa(() => _opNovedades(new Date(Date.parse(d0) - 6 * 3600000).toISOString()));
    const pReglas = yaVa(() => getRouteFinishRules());   // 0137
    const madDe = (c) => sel(c, (x) => x.eq('pool', true).eq('manual_day', day).gt('planned_start_at', d1));
    const pMad = yaVa(() => madDe(C0134));
    // 18-nov-2026 · PASADA LA MEDIANOCHE. La llegada que aterriza a las 23:20 y cuya
    // vuelta sale a las 00:10 (el vuelo se atrasó, o un jefe le corrió la hora) no se
    // veía en NINGÚN día: el plan se guarda por fecha de calendario, así que el tablero
    // de su día no la traía (y pintaba a su gente «Sin vuelta · No tiene carro») y el
    // del día siguiente la traía sin su gente (el pedido es de ayer). Sin verla, los
    // jefes pegaban otra vuelta encima y la persona quedaba en dos o tres. Aquí se piden
    // las vueltas publicadas de las 6 h siguientes; abajo quedan SOLO las que llevan a
    // alguien cuyo pedido es de este día, y salen aparte (`sigue`): Asignación las
    // muestra como filas que se manejan por su id, no como vueltas del tablero.
    const hastaSig = new Date(Date.parse(d1) + 1000 + 6 * 3600000).toISOString();
    const pSig = (opts && opts.sinSigue) ? null
      : yaVa(() => sel(C0151, (x) => x.gt('planned_start_at', d1).lt('planned_start_at', hastaSig).is('manual_day', null)));
    let { data, error } = await sel(C0151);
    let cols = C0151;
    if (error && (error.code === '42703' || /para_tomar/.test(error.message || ''))) { ({ data, error } = await sel(C0134)); cols = C0134; }
    if (error && (error.code === '42703' || /auto_created/.test(error.message || ''))) { ({ data, error } = await sel(C0132)); cols = C0132; }
    if (error && (error.code === '42703' || /plan_vehicle_id/.test(error.message || ''))) { ({ data, error } = await sel(C0131)); cols = C0131; }
    if (error && (error.code === '42703' || /delegate_(name|phone)/.test(error.message || ''))) { ({ data, error } = await sel(C0126)); cols = C0126; }
    if (error && (error.code === '42703' || /delegated_at/.test(error.message || ''))) { ({ data, error } = await sel(C0125)); cols = C0125; }
    if (!error) {
      // 0125: la madrugada que Julián pegó con ESTE día (0:20 del día siguiente)
      // se ve aquí, con el resto de su ruta.
      try {
        const mad = await ((cols === C0134 || cols === C0151) ? pMad : madDe(cols));
        if (mad.error && opts && opts.estricto) throw mad.error;
        if (!mad.error && mad.data && mad.data.length) data = (data || []).concat(mad.data.filter((r) => !(data || []).some((x) => x.id === r.id)));
      } catch (e) { if (opts && opts.estricto) throw e; /* sin la madrugada: el resto del día igual se ve */ }
    }
    // Pasada la medianoche (ver arriba): solo con la base al día, solo publicadas, y
    // solo las que llevan a alguien de ESTE día. Si falla, el día se ve como antes.
    let sigRaws = [];
    if (!error && pSig && cols === C0151) {
      try {
        const sig = await pSig;
        if (sig && sig.error && opts && opts.estricto) throw sig.error;
        const deEsteDia = (ra) => (ra.route_stops || []).some((s) => s.reservations && !s.reservations.cancelled_at
          && s.reservations.required_arrival_at && _bogDay(s.reservations.required_arrival_at) === day);
        if (sig && !sig.error && sig.data) {
          sigRaws = sig.data.filter((ra) => ra.status !== 'draft' && deEsteDia(ra) && !(data || []).some((x) => x.id === ra.id));
        }
      } catch (e) { if (opts && opts.estricto) throw e; sigRaws = []; }
    }
    if (error && (error.code === '42703' || /pool|deadline_at|manual_note|manual_day/.test(error.message || ''))) ({ data, error } = await sel('plan_car, '));
    if (error && (error.code === '42703' || /plan_car/.test(error.message || ''))) ({ data, error } = await sel(''));
    if (error) throw error;

    const raws = data || [];
    const todosRaws = raws.concat(sigRaws);
    // Cómo terminó cada vuelta (ver _opResultado): la base nunca la cierra, así
    // que Asignación la mostraba «en curso» después de entregar al último.
    // Última posición conocida de cada conductor: si la vuelta ya arrancó, el
    // punto de partida real es donde está el carro, no de donde salió.
    // 0133: los sin cuenta (paradas sin reserva) se llaman por su nombre.
    // Las dos dependen de las vueltas, no una de otra: van juntas.
    // 26-dic-2026 («el módulo de asignaciones es súper lento»): esta lectura hacía esperar TODO
    // el día 3,5–6,5 s: sin límite de tiempo, la base revisaba las 24.000 ubicaciones guardadas.
    // La posición solo sirve para una vuelta que YA ARRANCÓ (alguna parada hecha y otra por hacer;
    // nada en la app pone 'in_progress'): si no hay ninguna (la ruta de mañana), no se pide.
    const arrancada = (r) => r.status === 'in_progress'
      || (r.route_stops || []).some(s => s.status && s.status !== 'pending') && (r.route_stops || []).some(s => !s.status || s.status === 'pending');
    const drvIds = [...new Set(todosRaws.filter(arrancada).map(r => r.driver_profile_id).filter(Boolean))];
    const [locsRes, guests] = await Promise.all([
      drvIds.length ? sb.from('driver_locations')
        .select('driver_profile_id, latitude, longitude, recorded_at')
        .in('driver_profile_id', drvIds)
        .gte('recorded_at', new Date(Date.now() - POS_RECIENTE_MS).toISOString())
        .order('recorded_at', { ascending: false }).limit(400) : null,
      _guestStops(todosRaws.filter(ra => (ra.route_stops || []).some(s => !s.reservation_id)).map(ra => ra.id)),
    ]);
    const posOf = {};
    ((locsRes && locsRes.data) || []).forEach(l => { if (!posOf[l.driver_profile_id]) posOf[l.driver_profile_id] = l; });
    const nov = await pNov;
    const reglas = await pReglas;
    const nowMs = Date.now();
    const aVuelta = (ra) => {
      const stops = (ra.route_stops || []).slice().sort((a, b) => a.stop_order - b.stop_order);
      // "Atendida" = ya no se puede mover. Es el mismo candado POR PARADA de
      // saveRoutePlan: lo pendiente de una ruta en curso sí se puede reacomodar.
      const atendida = (s) => s.status && s.status !== 'pending';
      // 0133: la parada de un sin cuenta no tiene reserva, y también cuenta.
      const viva = (s) => (s.reservations && !s.reservations.cancelled_at) || (!s.reservation_id && !!guests[s.id]);
      const map = (s) => ({
        stopId: s.id, rid: s.reservation_id, order: s.stop_order, status: s.status || 'pending',
        // 0133: el sin cuenta trae su punto en la parada (el tablero lo pinta y lo mide).
        lat: s.reservations?.pickup_latitude ?? (guests[s.id] ? guests[s.id].guest_lat ?? null : null),
        lng: s.reservations?.pickup_longitude ?? (guests[s.id] ? guests[s.id].guest_lng ?? null : null),
        resId: s.reservations?.residence_id || (guests[s.id] && guests[s.id].guest_residence_id) || null,
        address: s.reservations?.pickup_address || (guests[s.id] && guests[s.id].guest_place) || '',
        guestPhone: (!s.reservation_id && guests[s.id] && guests[s.id].guest_phone) || null,
        name: s.reservations?.auxiliar_profiles?.profiles?.full_name || (guests[s.id] && guests[s.id].guest_name) || 'Tripulante',
        guest: !s.reservation_id && !!guests[s.id],   // 0133: sin cuenta en la app
        pax: 1,   // una reserva = una persona (no hay pax_count en el schema)
        dueAt: s.reservations?.required_arrival_at || null,
        etaAt: s.estimated_arrival_at || null,
      });
      const vivos = stops.filter(viva);
      const pend = vivos.filter(s => !atendida(s)).map(map);
      const hechas = vivos.filter(atendida).map(map);
      const pos = arrancada(ra) ? posOf[ra.driver_profile_id] : null;
      const res = _opResultado(ra, nov, nowMs, reglas);
      return {
        id: ra.id,
        type: ra.direction === 'airport_to_home' ? 'lle' : 'sal',
        status: ra.status,
        // 'ok' | 'bad' | 'sinmarcar' | 'curso' | 'falta' | 'vacia' + por qué.
        // 0137: oculta/ocultaDesde = cuándo baja de la lista; esperado = su fin esperado.
        fin: { estado: res.estado, motivos: res.motivos, faltan: res.faltan, at: res.finAt ? rtHHMM(res.finAt) : '',
          finAt: res.finAt || null, esperado: res.finEsperado || null, ocultaDesde: res.ocultaDesde || null, oculta: !!res.oculta },
        startAt: ra.planned_start_at,
        vehicleId: ra.vehicle_id,
        planCar: ra.plan_car || null,
        // 0125: la vuelta que pegó Julián (los conductores la toman).
        pool: ra.pool === true, deadlineAt: ra.deadline_at || null, nota: ra.manual_note || '', manualDay: ra.manual_day || null,
        // 0126: la hace alguien de afuera (sin conductor a propósito).
        delegated: !!ra.delegated_at,
        // 0134: vuelta para tomar que armó el sistema (cambio de vuelo sin puesto).
        autoCreated: ra.auto_created === true,
        paraTomar: ra.para_tomar === true,   // 0151
        // 0131: a quién (null = delegada sin nombre, «te contactaremos por WhatsApp»).
        delegateName: ra.delegate_name || null, delegatePhone: ra.delegate_phone || null,
        planVehicleId: ra.plan_vehicle_id || null,   // 0132
        // La placa del turno si ya la tiene; si no, el carro del plan (0124).
        carro: ra.vehicles?.internal_code || ra.vehicles?.license_plate || ra.plan_car || 'Carro',
        placa: ra.vehicles?.internal_code || ra.vehicles?.license_plate || null,
        cap: ra.vehicles?.capacity || 4,
        driverProfileId: ra.driver_profiles?.profile_id || null,
        conductor: ra.driver_profiles?.profiles?.full_name || 'Sin conductor',
        pendientes: pend,
        atendidas: hechas,
        // Cuántos van ya montados: cuentan para el cupo aunque no se puedan mover.
        paxABordo: hechas.filter(s => s.status === 'picked_up').reduce((n, s) => n + s.pax, 0),
        paxPendiente: pend.reduce((n, s) => n + s.pax, 0),
        pos: pos ? { lat: pos.latitude, lng: pos.longitude, at: pos.recorded_at } : null,
      };
    };
    const vueltas = raws.map(aVuelta);
    // 18-nov-2026: las de después de medianoche que llevan gente de este día (ver arriba).
    const sigue = sigRaws.map(aVuelta);

    return { day, vueltas, sigue, publicado: vueltas.some(v => v.driverProfileId || v.delegated) };
  }

  // Los datos de UNA reserva, para preguntar dónde cabe. Se pide aparte porque
  // la reserva tardía justamente NO está en el plan.
  async function getReservationForFit(reservationId) {
    const { data, error } = await sb.from('reservations')
      .select('id, direction, pickup_address, pickup_latitude, pickup_longitude, ' +
        'required_arrival_at, residence_id, cancelled_at, ' +
        'auxiliar_profiles(profiles(full_name))')
      .eq('id', reservationId).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    return {
      rid: data.id,
      type: data.direction === 'airport_to_home' ? 'lle' : 'sal',
      lat: data.pickup_latitude, lng: data.pickup_longitude,
      resId: data.residence_id || null,
      address: data.pickup_address || '',
      name: data.auxiliar_profiles?.profiles?.full_name || 'Tripulante',
      pax: 1,   // una reserva = una persona (no hay pax_count en el schema)
      dueAt: data.required_arrival_at || null,
      cancelled: !!data.cancelled_at,
    };
  }

  // ── 0125 · La ruta de Julián ──────────────────────────────────────────────
  // El jefe pega su ruta del WhatsApp; la pantalla la lee y empareja nombres, y
  // la base la publica sin conductor (los conductores la toman).
  async function adminManualRoutePublish(day, blocks, aliases) {
    const { data, error } = await sb.rpc('admin_manual_route_publish', { p_day: day, p_blocks: blocks || [], p_aliases: aliases || [] });
    if (error) throw error;
    return data;
  }
  async function adminManualRouteClear(day) {
    const { data, error } = await sb.rpc('admin_manual_route_clear', { p_day: day });
    if (error) throw error;
    return data;
  }
  // 0145 · «Cambiar hora» en UNA vuelta pegada, sin volver a pegar el día. En una
  // salida: la hora de cada parada (stops: [{ stop_id, at }]) y el «Deben estar»
  // (deadline; null = el que tenía). En una llegada: start, cuando sale el carro.
  async function adminManualRouteSetTimes(routeId, { stops, start, deadline } = {}) {
    const { data, error } = await sb.rpc('admin_manual_route_set_times', {
      p_route: routeId, p_stops: stops || [], p_start: start || null, p_deadline: deadline || null });
    if (error) {
      if (error.code === '42883' || error.code === 'PGRST202' || /admin_manual_route_set_times/.test(error.message || '')) throw new Error('Para cambiar la hora de una vuelta falta la actualización 0145 de la base. Mientras tanto, usa «Volver a pegar».');
      throw error;
    }
    return data;
  }
  // 0167: el jefe pasa a una persona a OTRA vuelta ya publicada (se guarda al momento).
  async function pasarReserva(reservationId, routeId) {
    const { data, error } = await sb.rpc('admin_pasar_reserva', { p_reservation: reservationId, p_route: routeId });
    if (error) {
      if (error.code === '42883' || error.code === 'PGRST202' || /admin_pasar_reserva/.test(error.message || '')) throw new Error('falta la actualización 0167 de la base');
      throw error;
    }
    return data;
  }
  // 0149: los apodos que el jefe eligió a mano al pegar ([{ alias, auxiliar_profile_id }]).
  // Sin 0149 no se aprenden (la ruta igual entra al tablero).
  async function saveCrewAliases(aliases) {
    if (!aliases || !aliases.length) return 0;
    const { data, error } = await sb.rpc('admin_crew_aliases_save', { p_aliases: aliases });
    if (error) throw error;
    return data || 0;
  }
  // Cómo escribe Julián a cada tripulante (lo aprendido). Sin 0125: vacío.
  async function listCrewAliases() {
    const { data, error } = await sb.from('crew_aliases').select('alias_norm, auxiliar_profile_id');
    if (error) return [];
    return (data || []).map(a => ({ alias: a.alias_norm, auxId: a.auxiliar_profile_id }));
  }
  // El conductor: las vueltas pegadas que nadie ha tomado, tomar y soltar.
  async function driverOpenRoutes() {
    const { data, error } = await sb.rpc('driver_open_routes');
    if (error) { if (error.code === '42883' || /driver_open_routes/.test(error.message || '')) return []; throw error; }
    return Array.isArray(data) ? data : [];
  }
  // 0169: el día de TODO el equipo, para el conductor (solo lectura). { day, vueltas: [...] }.
  // Sin la migración devuelve null: la pantalla sigue con «Mis vueltas» y lo dice.
  async function driverDayBoard() {
    const { data, error } = await sb.rpc('driver_day_board');
    if (error) { if (error.code === '42883' || error.code === 'PGRST202' || /driver_day_board/.test(error.message || '')) throw new Error('falta la actualización 0169 de la base'); throw error; }
    return data && Array.isArray(data.vueltas) ? data : { day: null, vueltas: [] };
  }
  async function driverTakeRoute(routeId) {
    const { data, error } = await sb.rpc('driver_take_route', { p_route: routeId });
    if (error) throw error;
    return data;
  }
  // ---------------------------------------------------------------------------
  // 0139 · Externos sin app y pedidos que hace el jefe (26-oct-2026)
  // ---------------------------------------------------------------------------
  const _falta = (error, fn) => error && (error.code === '42883' || error.code === 'PGRST202' || new RegExp(fn).test(error.message || ''));
  // El jefe crea a un externo (sin app). Devuelve { auxiliar_profile_id, profile_id, name, existed }.
  async function createExternal(f) {
    const { data, error } = await sb.rpc('admin_create_external', {
      p_full_name: f.name, p_phone: f.phone || null, p_residence_id: f.residenceId || null, p_unit: f.unit || null,
    });
    if (error) { if (_falta(error, 'admin_create_external')) throw new Error('Para agregar externos falta la actualización 0139 de la base.'); throw error; }
    _auxExternosCache = null;
    return data;
  }
  // El jefe pide un traslado a nombre de un tripulante (con app o sin ella).
  // type 'sal'|'lle'; whenIso = presentación en JMC (salida) o aterrizaje (llegada).
  // f.acomodar === false (0153): lo mete el jefe en su vuelta (ruta pegada); el
  // sistema no lo acomoda solo en otra.
  async function adminCreateReservation(f) {
    const args = { p_aux: f.auxId, p_type: f.type, p_when: f.whenIso, p_flight: f.flight || null, p_note: f.note || null };
    if (f.acomodar === false) args.p_acomodar = false;
    const { data, error } = await sb.rpc('admin_create_reservation', args);
    if (error) {
      if (f.acomodar === false && _falta(error, 'admin_create_reservation')) throw new Error('Para crearle el pedido desde la ruta falta la actualización 0153 de la base.');
      if (_falta(error, 'admin_create_reservation')) throw new Error('Para pedir a nombre de otro falta la actualización 0139 de la base.');
      throw error;
    }
    return data;
  }
  // 0153 · Lo que cambiaron los tripulantes en los pedidos de una ventana (el día
  // de Asignación). null = la base no tiene 0153.
  async function listCrewChanges(desdeIso, hastaIso) {
    const { data, error } = await sb.rpc('admin_cambios_tripulantes', { p_desde: desdeIso, p_hasta: hastaIso });
    if (error) { if (_falta(error, 'admin_cambios_tripulantes')) return null; throw error; }
    return Array.isArray(data) ? data : [];
  }
  // 0210 · «¿Cambió algo de este día?»: dos huellas cortas, { plan, marcas }. null = la base no tiene 0210.
  async function diaHuella(day) {
    const { data, error } = await sb.rpc('admin_dia_huella', { p_day: day });
    if (error) { if (_falta(error, 'admin_dia_huella')) return null; throw error; }
    return data && data.plan ? { plan: data.plan, marcas: data.marcas || '' } : null;
  }
  // Quiénes son externos sin app: { aux: Set(auxiliar_profiles.id), profiles: Set(profiles.id) }.
  // Sin 0139: ninguno.
  let _auxExternosCache = null, _auxExternosAt = 0;
  async function listExternalAuxIds() {
    if (_auxExternosCache && Date.now() - _auxExternosAt < 60000) return _auxExternosCache;
    const out = { aux: new Set(), profiles: new Set() };
    try {
      const { data, error } = await sb.from('auxiliar_profiles').select('id, profile_id').eq('external', true);
      if (!error) (data || []).forEach((x) => { out.aux.add(x.id); out.profiles.add(x.profile_id); });
    } catch (_) { /* sin 0139 */ }
    _auxExternosCache = out; _auxExternosAt = Date.now();
    return out;
  }

  // ---------------------------------------------------------------------------
  // 0140 · Entrega de turno (26-oct-2026)
  // ---------------------------------------------------------------------------
  // Jefe: las entregas de un día (automáticas + las que cambió), con su estado.
  // null = la base no tiene 0140 (la pantalla no muestra la tarjeta).
  async function listHandovers(day) {
    const { data, error } = await sb.rpc('admin_handovers', { p_day: day });
    if (error) { if (_falta(error, 'admin_handovers')) return null; throw error; }
    return Array.isArray(data) ? data : [];
  }
  // Jefe: a quién entrega `fromProfile` al final de la franja ('am'|'pm') de `day`.
  // to = profile id; text = «En casa de Julián»; auto = volver a lo automático.
  async function setHandover(day, band, fromProfile, o) {
    const x = o || {};
    const { data, error } = await sb.rpc('admin_set_handover', {
      p_day: day, p_band: band, p_from: fromProfile, p_to: x.to || null, p_text: x.text || null, p_auto: !!x.auto,
    });
    if (error) { if (_falta(error, 'admin_set_handover')) throw new Error('Para la entrega de turno falta la actualización 0140 de la base.'); throw error; }
    return data;
  }
  // Conductor: las entregas que le tocan ahora (la tarjeta de Inicio). [] sin 0140.
  async function driverMyHandovers() {
    const { data, error } = await sb.rpc('driver_my_handovers');
    if (error) { if (_falta(error, 'driver_my_handovers')) return []; throw error; }
    return Array.isArray(data) ? data : [];
  }
  // Conductor: «Entregado» (undo = «Deshacer»).
  async function driverHandoverDelivered(day, band, undo) {
    const { data, error } = await sb.rpc('driver_handover_delivered', { p_day: day, p_band: band, p_undo: !!undo });
    if (error) throw error;
    return data;
  }

  // 0126: el jefe delega (o devuelve) una vuelta ya publicada. Avisa al
  // tripulante y, si un conductor la había tomado, a ese conductor.
  async function setRouteDelegated(routeId, on) {
    const { data, error } = await sb.rpc('admin_route_set_delegated', { p_route: routeId, p_on: !!on });
    if (error) {
      if (error.code === '42883' || /admin_route_set_delegated/.test(error.message || '')) throw new Error('Para delegar falta la actualización 0126 de la base.');
      throw error;
    }
    return data;
  }
  // 0132: «Carro 1 = PRW443» en las vueltas YA publicadas de ese carro ese día,
  // sin re-publicar (no avisa a nadie: es la indicación para el conductor). null =
  // sin definir. Devuelve cuántas vueltas cambió.
  async function setPlanCarVehicle(day, planCar, vehicleId) {
    const d0 = day + 'T00:00:00-05:00', d1 = day + 'T23:59:59-05:00';
    const { data, error } = await sb.from('route_assignments').update({ plan_vehicle_id: vehicleId || null })
      .eq('plan_car', planCar).gte('planned_start_at', d0).lte('planned_start_at', d1)
      .in('status', ['draft', 'planned', 'in_progress']).select('id');
    if (error) {
      if (error.code === '42703' || /plan_vehicle_id/.test(error.message || '')) throw new Error('Para elegir el carro falta la actualización 0132 de la base.');
      throw error;
    }
    return (data || []).length;
  }
  // 0132: el carro que el plan le pone al conductor hoy (para que salga primero al
  // iniciar turno). null si no hay o la base no lo tiene.
  async function myPlanVehicleToday(profileId) {
    try {
      const dpid = profileId ? await getMyDriverProfileId(profileId) : null; if (!dpid) return null;
      const now = Date.now();
      const { data, error } = await sb.from('route_assignments').select('plan_vehicle_id, planned_start_at')
        .eq('driver_profile_id', dpid).in('status', ['draft', 'planned', 'in_progress'])
        .gte('planned_start_at', new Date(now - 3 * 3600000).toISOString())
        .lte('planned_start_at', new Date(now + 14 * 3600000).toISOString())
        .order('planned_start_at', { ascending: true }).limit(10);
      if (error || !Array.isArray(data)) return null;
      const v = data.find((x) => x.plan_vehicle_id);
      return v ? v.plan_vehicle_id : null;
    } catch (_) { return null; }
  }
  // 0131: delega UNA vuelta publicada a alguien de afuera (nombre + teléfono) o le
  // cambia a quién. La base la anota en la libreta y le avisa a cada tripulante
  // «Te recogerá X · su número es Y».
  async function delegateRoute(routeId, name, phone) {
    const { data, error } = await sb.rpc('admin_route_delegate', { p_route: routeId, p_name: name, p_phone: phone });
    if (error) {
      if (error.code === '42883' || error.code === 'PGRST202' || /admin_route_delegate/.test(error.message || '')) throw new Error('Para delegar con nombre falta la actualización 0131 de la base.');
      throw error;
    }
    return data;
  }
  // La libreta (0131): los de afuera a quienes se ha delegado, el último primero.
  // null = la base no tiene la libreta todavía.
  // 0151 · El conductor arma su llegada (Camilo, 27-oct: «tal persona ya llegó, me la
  // monto a mi combo, y suelto a esta que no me da»). Solo en una llegada suya que no
  // ha salido de JMC; la base avisa al tripulante, al otro conductor y a Coordinación.
  const _rpc0151 = async (fn, args) => {
    const { data, error } = await sb.rpc(fn, args);
    if (error) {
      if (error.code === '42883' || error.code === 'PGRST202') throw new Error('Falta la actualización 0151 de la base.');
      throw error;
    }
    return data;
  };
  const driverLlegadaCandidatos = (routeId) => _rpc0151('driver_llegada_candidatos', { p_route: routeId }).then((d) => d || []);
  const driverLlegadaAgregar = (routeId, resId) => _rpc0151('driver_llegada_agregar', { p_route: routeId, p_res: resId });
  // 0172: devuelve a dónde fue la persona: { id, start_at, kind: joined|new|espera, driver_name }.
  const driverLlegadaSoltar = (routeId, stopId) => _rpc0151('driver_llegada_soltar', { p_route: routeId, p_stop: stopId });
  // Al publicar: «Hay una vuelta para tomar» a los del turno (las que se dejaron para tomar).
  const offerRoutes = (ids) => (ids && ids.length ? _rpc0151('admin_routes_offer', { p_routes: ids }) : Promise.resolve(0));
  async function listDelegateContacts() {
    const { data, error } = await sb.from('delegate_contacts').select('id, name, phone, last_used_at')
      .is('deleted_at', null).order('last_used_at', { ascending: false, nullsFirst: false }).limit(40);
    if (error) return null;
    return (data || []).map((c) => ({ id: c.id, name: c.name, phone: c.phone, lastUsedAt: c.last_used_at || null }));
  }
  async function removeDelegateContact(id) {
    const { error } = await sb.from('delegate_contacts').update({ deleted_at: new Date().toISOString() }).eq('id', id);
    if (error) throw error;
  }
  // 27-oct (Camilo): «una opción para uno registrar los conductores de confianza…
  // Si es un conductor que no está en la lista, uno llena los datos manual, pero que
  // el sistema no guarde eso». Guardar es a propósito: un teléfono es una persona
  // (si ya estaba, se le actualiza el nombre).
  async function saveDelegateContact(name, phone) {
    const dig = (x) => String(x || '').replace(/\D/g, '');
    const n = String(name || '').trim().replace(/\s+/g, ' '), p = String(phone || '').trim();
    if (n.length < 2 || dig(p).length < 7 || dig(p).length > 15) throw new Error('Escribe nombre y un teléfono válido.');
    const ya = ((await listDelegateContacts()) || []).find((c) => dig(c.phone) === dig(p));
    if (ya) {
      const { error } = await sb.from('delegate_contacts').update({ name: n, phone: p, last_used_at: new Date().toISOString() }).eq('id', ya.id);
      if (error) throw error;
      return ya.id;
    }
    let org = (typeof state !== 'undefined' && state.profile) ? state.profile.organization_id : null;
    if (!org) org = (await getCurrentProfile())?.organization_id;
    if (!org) throw new Error('No pudimos determinar la organización');
    const { data, error } = await sb.from('delegate_contacts').insert({ organization_id: org, name: n, phone: p, last_used_at: new Date().toISOString() }).select('id').single();
    if (error) throw error;
    return data && data.id;
  }
  // 0129: el jefe cambia el conductor de UNA vuelta ya publicada (o la deja sin
  // conductor) sin re-publicar el día. Recibe el id de PERFIL del conductor (el
  // que usa el tablero) o null. La base avisa al nuevo, al anterior y a sus
  // tripulantes, y pone la placa del turno del nuevo (0124).
  async function setVueltaDriver(routeId, driverProfileId) {
    let dp = null;
    if (driverProfileId) {
      const { data: d, error: e1 } = await sb.from('driver_profiles').select('id').eq('profile_id', driverProfileId).limit(1);
      if (e1) throw e1;
      dp = d && d[0] ? d[0].id : null;
      if (!dp) throw new Error('Ese conductor no tiene perfil de conductor.');
    }
    const { data, error } = await sb.rpc('admin_route_set_driver', { p_route: routeId, p_driver: dp });
    if (error) {
      if (error.code === '42883' || error.code === 'PGRST202' || /admin_route_set_driver/.test(error.message || '')) throw new Error('Para publicar una sola vuelta falta la actualización 0129 de la base.');
      throw error;
    }
    return data;
  }
  async function driverReleaseRoute(routeId) {
    const { data, error } = await sb.rpc('driver_release_route', { p_route: routeId });
    if (error) throw error;
    return data;
  }

  // 0152: el detector de cadena (en sombra). La tarjeta del aviso «X no alcanza».
  const _rpc0152 = async (fn, args) => {
    const { data, error } = await sb.rpc(fn, args);
    if (error) {
      if (error.code === '42883' || error.code === 'PGRST202') throw new Error('Falta la actualización 0152 de la base.');
      throw error;
    }
    return data;
  };
  const cadenaVer = (id) => _rpc0152('admin_cadena_ver', { p_alert: id });
  const cadenaAplicar = (id) => _rpc0152('admin_cadena_aplicar', { p_alert: id });
  const cadenaDescartar = (id) => _rpc0152('admin_cadena_descartar', { p_alert: id });
  const cadenaEncender = (on) => _rpc0152('admin_cadena_encender', { p_on: !!on });

  window.Api = {
    getRouteFinishRules, _opResultado, _opFinEsperado,   // 0137 (las dos últimas, para las pruebas)
    cadenaVer, cadenaAplicar, cadenaDescartar, cadenaEncender,   // 0152
    createExternal, adminCreateReservation, listExternalAuxIds,   // 0139
    listCrewChanges,   // 0153
    diaHuella,   // 0210
    listHandovers, setHandover, driverMyHandovers, driverHandoverDelivered,   // 0140
    adminManualRoutePublish, adminManualRouteClear, adminManualRouteSetTimes, pasarReserva, listCrewAliases, saveCrewAliases, driverOpenRoutes, driverTakeRoute, driverDayBoard, driverReleaseRoute, setRouteDelegated, setVueltaDriver, delegateRoute, listDelegateContacts, removeDelegateContact, saveDelegateContact, driverLlegadaCandidatos, driverLlegadaAgregar, driverLlegadaSoltar, offerRoutes, setPlanCarVehicle, myPlanVehicleToday, driverSetGuestStopStatus,
    signIn, signOut, getSession, getCurrentProfile, markWelcomeSeen, markAnnouncementSeen,
    reservePlaces, reservePlace, reserveKey,
    listDrivers, listAdmins, setOpsAlerts,
    getProfileForEdit, listDeletedProfiles, adminUpdateProfile, adminSetEmail, adminSetPassword, adminSetStatus, adminSetRole, changeMyPassword,
    listAllDriversForAdmin, setProfileActive, softDeleteProfile, undeleteProfile, setAdminCoordinator, setDriverPriority, setDriverCanCoordinate,
    createDriver,
    listSubmittedDriverIds,
    getWeeklyAvailability, getMyWeeklyAvailability,
    upsertAvailabilityRow, saveDriverWeekAvailability,
    getSchedule, saveSchedule, deleteSchedule, listPublishedSchedules, listDriversOnShift,
    getSettings, saveSettings, getRouteNightCutoff, getRequestCutoff, getRequestClose, crewRequestDeadline, isLateRequest, hm12, setAvailabilityReopen,
    listMyApprovalRequests, listPendingApprovals, resolveApproval, runAutoResolve,
    listDriverStrikes, getActiveStrikeCounts, addStrike, voidStrike,
    getWeekSuspensions, getMyWeekSuspension, addManualSuspension, liftSuspension,
    listAcceptedSwaps, listMySwaps, createSwap, decideSwap,
    listDriverRules, rulesToMap, addDriverRule, deleteDriverRule,
    savePushSubscription, hasPushSubscription, deletePushSubscription, sendPush, pushDevicesByProfile,
    getMyDriverProfileId, listVehiclesForShift, createVehicle, updateVehicle, softDeleteVehicle, returnVehicleToService, driverOverrideOilBlock, registerOilChange, getMyOpenShift,
    reserveVehicleForShift, createShiftDraft, createInspection, getExistingInitialInspectionId, uploadInspectionPhoto, addInspectionPhotos,
    addIncident, listIncidents, countOpenIncidents, updateIncidentStatus,
    reportIncident, listEventualidades, countOpenEventualidades, acknowledgeIncident, opsAlertHealth,
    startShift, startShiftDeferred, clearInspectionDue, abortShift, closeShift, uploadShiftFile, addFuelReceipts, listFuelReceiptsForShift, listInspectionsByShift, getVehicleStatus, listActiveShifts, forceCloseShift,
    listNoFuelReasons, getShiftFuelStatus,
    listInspectionsForReview, listInspectionDrivers, listInspectionVehicles, listInspectionsByVehicle, getInspectionDetail, signedInspectionPhotoUrls, reviewInspection,
    listChecklistItems, listChecklistItemsForTiers, createChecklistItem, updateChecklistItem, deleteChecklistItem, reorderChecklistItems,
    getMyFullProfile, uploadMyAvatar, getMyLastClosedShift,
    listRewards, listAllRewards, listMyClosedShifts, redeemReward, listMyRedemptions,
    createReward, updateReward, deleteReward, listRedemptionsAdmin, resolveRedemption, listClosedShiftsAdmin,
    listRoutePlanning, saveRouteAssignment, getRouteTables, saveRouteTables, listResidencesZones, saveResidenceZone,
    listResidencesAdmin, residenceMemberCounts, countUpcomingTripsAt, createResidence, updateResidence,
    listRouteZones, createRouteZone, updateRouteZone, deleteRouteZone,
    signUpAuxiliar, signupCatalogs, registerAuxiliar,
    listAuxiliares, setAuxiliarJoinedAt, listAirlines, createAirline, setAirlineActive,
    getMyAuxiliarProfileId, listMyReservations, createReservation, trackReservation, rateReservation,
    listResidences, getMyAuxiliarPlace, getMyAirlineIata, saveMyResidence,
    getMyAuxHeader, notesUser,
    privateBusyAt, decidePrivate, adminChangeReservation, listPrivateRequests, listVehiclesBasic,
    cancelMyReservation, adminCancelReservation, confirmReservationReady, listReservationsAdmin, listRatings,
    saveRoutePlan, listPrerutas, listMyVueltasForDriver, listMyVueltasHistory, getMadrugadaSiguiente, driverSetStopStatus, auxiliarUserIdsForReservations,
    driverBoardWithCode, driverMarkAirportArrival, driverAirportNoShow, driverAirportUndo, driverNearStop, driverRouteStarted,
    sendDriverLocation, listLiveOperation, listDispatchAlerts, getSupportDuty, setSupportDuty, mySupportDuty, listSupportTrips,
    listReservationMessages, sendReservationMessage, markReservationMessagesRead, countUnreadMessages,
    chatUnreadFor,
    getPublishedPlan, dayPublished, getReservationForFit,
    limpiarCacheCorta,   // 26-oct-2026: Asignación la vacía al entrar y al reintentar
    trafficMatrix, getReservationRisk, listOpenRouteRisks,
    listPartStatus, listPartCatalog, listPartRealLife, listPartHistory,
    setVehiclePartBaseline, registerPartChange, confirmPartChange,
    correctVehicleOdometer, setPartInterval,
    listInspectionTiers, pendingInspectionTiers, markInspectionTiersDone,
    listVehicleDocuments, saveVehicleDocument, getVehicleDocAlertDays, setVehicleDocAlertDays, getVehicleDocLastRun,
    driverVehicleDocuments,
    listShiftsForBalance,
    lastVehicleKm, listShiftsForReview, listInspectionsForShifts, listFuelReceiptsForShifts,
  };
})();
