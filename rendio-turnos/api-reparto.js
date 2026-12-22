// api-reparto.js — la API del REPARTO EN VIVO (migración 0201, 22-dic-2026).
//
//   window.ApiReparto = { fotoJefe, fotoConductor, aplicar, tomar, ceder, ajustes, guardarAjustes, historial }
//
// La foto es lo que lee el motor (reparto-motor.js → window.RendioReparto):
// conductores con dónde están y cuándo quedan libres, y las vueltas de −4 h a
// +4 h con su duración medida. El motor decide; aquí solo se trae y se guarda.
//
// REGLA DE LA CASA: nunca datos falsos. Si la base todavía no tiene 0201 (o no
// hay sesión), las lecturas dicen { falta: true } y la pantalla no muestra el
// reparto. Un error de red es { error }. Las acciones (aplicar, tomar, ceder,
// guardarAjustes) LANZAN con el texto del servidor, que ya viene en español.
(function () {
  'use strict';

  const FALTA = new Set(['PGRST202', 'PGRST204', 'PGRST205', '42883', '42703', '42P01']);
  const falta = (e) => !!e && (FALTA.has(e.code) || /Could not find the (function|table|'[a-z_]+' column)|schema cache/i.test(e.message || ''));
  const cli = () => (typeof window !== 'undefined' && window.sb) || null;

  async function conSesion() {
    const sb = cli(); if (!sb || !sb.auth) return null;
    try {
      const { data } = await sb.auth.getSession();
      return data && data.session && data.session.user ? sb : null;
    } catch (_) { return null; }
  }
  async function leer(fn) {
    const sb = await conSesion(); if (!sb) return { falta: true };
    let res;
    try { res = await sb.rpc(fn, {}); } catch (e) { return { error: e }; }
    if (res.error) return falta(res.error) ? { falta: true } : { error: res.error };
    return res.data ? { data: res.data } : { falta: true };
  }
  function limpio(e) {
    const m = String((e && e.message) || e || 'No se pudo completar').replace(/^[A-Z_]+:\s*/, '');
    const err = new Error(m.charAt(0).toUpperCase() + m.slice(1));
    err.code = e && e.code;
    return err;
  }
  async function hacer(fn, args) {
    const sb = await conSesion(); if (!sb) throw new Error('Se cerró la sesión: vuelve a entrar');
    const { data, error } = await sb.rpc(fn, args || {});
    if (error) throw limpio(error);
    return data;
  }

  // La foto para el tablero del jefe → { data: foto } | { falta: true } | { error }.
  const fotoJefe = () => leer('admin_reparto_foto');
  // La foto para la app del conductor (trae `yo` = su driver_profile_id).
  const fotoConductor = () => leer('driver_reparto_foto');

  // El jefe aplica una propuesta: cambios = [{ ra, a }] (a = driver_profile_id).
  // → { aplicados, total, detalle: [{ ra, ok, error? }] }
  const aplicar = (cambios) => hacer('admin_reparto_aplicar', {
    p_movidas: (cambios || []).map((c) => ({ ra: c.ra, a: c.a })),
  });

  // El conductor toma una vuelta (sin conductor o de un compañero que no ha arrancado).
  // → { id, tomada: true, de: 'Nombre' | null, plate } | { id, ya: true }
  const tomar = (ra) => hacer('driver_tomar_vuelta', { p_route: ra });
  // El conductor ofrece (on = true) o deja de ofrecer una vuelta suya.
  // → { id, cedida, avisados }
  const ceder = (ra, on) => hacer('driver_ceder_vuelta', { p_route: ra, p_on: on !== false });

  const COLS = 'despacho_activo, reparto_vivo, reparto_auto_cambios, reparto_conductor_toma';
  // → { data: { despacho_activo, reparto_vivo, reparto_auto_cambios, reparto_conductor_toma } } | { falta } | { error }
  async function ajustes() {
    const sb = await conSesion(); if (!sb) return { falta: true };
    const { data, error } = await sb.from('app_settings').select(COLS).eq('id', 'singleton').maybeSingle();
    if (error) return falta(error) ? { falta: true } : { error };
    return data ? { data } : { falta: true };
  }
  // Solo las tres del reparto (y solo las que vengan). Lanza si no se pudo.
  async function guardarAjustes(cambios) {
    const sb = await conSesion(); if (!sb) throw new Error('Se cerró la sesión: vuelve a entrar');
    const cols = {};
    ['reparto_vivo', 'reparto_auto_cambios', 'reparto_conductor_toma'].forEach((k) => { if (cambios && typeof cambios[k] === 'boolean') cols[k] = cambios[k]; });
    if (!Object.keys(cols).length) return null;
    const { data, error } = await sb.from('app_settings').update(cols).eq('id', 'singleton').select(COLS).maybeSingle();
    if (error) throw limpio(error);
    if (!data) throw new Error('No se guardó: solo un jefe cambia estos ajustes');
    return data;
  }

  // Quién cambió el conductor de cada vuelta en los últimos `dias` (solo jefes; RLS).
  // → { data: [{ id, route_assignment_id, direction, planned_start_at, from_driver, to_driver, origen, actor, created_at }] }
  async function historial(dias) {
    const sb = await conSesion(); if (!sb) return { falta: true };
    const desde = new Date(Date.now() - Math.max(1, Number(dias) || 1) * 86400000).toISOString();
    const { data, error } = await sb.from('route_driver_log')
      .select('id, route_assignment_id, direction, planned_start_at, from_driver, to_driver, origen, actor, created_at')
      .gte('created_at', desde).order('created_at', { ascending: false }).limit(500);
    if (error) return falta(error) ? { falta: true } : { error };
    return { data: data || [] };
  }

  const api = { fotoJefe, fotoConductor, aplicar, tomar, ceder, ajustes, guardarAjustes, historial };
  if (typeof window !== 'undefined') window.ApiReparto = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
