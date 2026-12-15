// aux-cierre.js — El cierre de pedidos del tripulante (0197, 13-dic-2026).
//
// Pedido de Julián (11-dic): «limitando la petición de la ruta, que se están
// acostumbrando a pedirlo tarde… hasta las 9». Con el interruptor de Ajustes
// encendido (app_settings.crew_request_close_enabled), el tripulante ya no puede
// pedir para un día operativo que cerró: el día siguiente cierra a la hora del
// cierre (crew_request_close_min, 9:00 p. m.). El freno de verdad es la base
// (guard_request_close, RB403 / HINT 'request_closed'); esto solo lo dice ANTES,
// en el paso de la fecha, para que nadie llene el pedido entero y se entere al final.
//
// 0198 (14-dic-2026, pedido del jefe por audio): el cierre es SOLO para las SALIDAS
// (casa → aeropuerto). «Las llegadas del aeropuerto a la casa las puedes dejar
// habilitadas, así que las pidan cuando ellas lo requieran». Con f.type === 'lle'
// nada de esto aplica: estado() y primerDia() responden null.
//
// LA CUENTA es la misma de la base (crew_request_close_at) y la del corte del
// Excel (Api.crewRequestDeadline, 0130): el día operativo va de las 2:00
// (route_night_cutoff_min) a las 2:00 del día siguiente; se cierra el día
// anterior a la hora del cierre. Bogotá no cambia de hora: -05:00 todo el año.
// Con la hora de la BASE no hay cómo contar aquí: se usa el reloj del teléfono;
// si está mal puesto, la base tiene la última palabra.
//
// CONTRATO
//   window.AuxCierre = {
//     cargar()                 lee la configuración (Api.getRequestClose) → Promise<cfg>
//     cfg()                    { activo, cierre, noche } — lo último leído (apagado si no se ha leído)
//     set(cfg)                 para las pruebas
//     cierreDe(ms)             cuándo cierran los pedidos de un traslado a esa hora (ms) o null
//     estado(f, ahora)         f = { date:'AAAA-MM-DD', time:'HH:MM', type } → null (abierto / apagado /
//                              es una llegada: type 'lle'; sin type se toma como salida)
//                              o { cerrado:true, cierre:ms, texto }
//     primerDia(ahora, f)      primer día con alguna hora abierta ('AAAA-MM-DD') o null si está apagado
//                              o si f es una llegada
//     esError(e)               ¿este error es el cierre de pedidos de la base?
//     hm12(min)                «9:00 p. m.»
//   }
(function () {
  'use strict';

  const APAGADO = { activo: false, cierre: 1260, noche: 120 };
  let _cfg = APAGADO;

  const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  // 0198: el cierre es solo para las salidas. Una llegada nunca está cerrada.
  const esLlegada = (f) => !!f && f.type === 'lle';
  const num = (v, def) => (v != null && isFinite(Number(v)) ? Number(v) : def);
  function limpia(c) {
    if (!c || c.activo !== true) return { ...APAGADO, cierre: num(c && c.cierre, 1260), noche: num(c && c.noche, 120) };
    return { activo: true, cierre: Math.min(1439, Math.max(60, num(c.cierre, 1260))), noche: Math.min(240, Math.max(0, num(c.noche, 120))) };
  }
  function cfg() { return _cfg; }
  function set(c) { _cfg = limpia(c); return _cfg; }
  // Si la lectura falla se queda con lo que había: no se le cierra ni se le abre
  // a nadie por un corte de red (la base decide igual).
  async function cargar() {
    try {
      if (window.Api && typeof Api.getRequestClose === 'function') {
        const c = await Api.getRequestClose();
        if (c) _cfg = limpia(c);
      }
    } catch (_) { /* se queda lo anterior */ }
    return _cfg;
  }

  // «9:00 p. m.»
  function hm12(min) {
    const h = Math.floor(min / 60) % 24, m = min % 60;
    return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'a. m.' : 'p. m.'}`;
  }
  const bogDay = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  const masDias = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const nombreDia = (iso) => {
    const p = iso.split('-').map(Number);
    return `${DIAS[new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)).getUTCDay()]} ${p[2]}`;
  };
  // El día operativo de un momento: su fecha en Bogotá, corrida la madrugada.
  const diaOperativo = (ms, c) => bogDay(ms - c.noche * 60000);

  function cierreDe(ms, c) {
    c = c || _cfg;
    if (ms == null || !isFinite(ms)) return null;
    return Date.parse(masDias(diaOperativo(ms, c), -1) + 'T00:00:00-05:00') + c.cierre * 60000;
  }
  const tsDe = (date, time) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !/^\d{2}:\d{2}/.test(time || '')) return null;
    const t = Date.parse(`${date}T${time.slice(0, 5)}:00-05:00`);
    return isFinite(t) ? t : null;
  };

  // «ayer a las 9:00 p. m.» / «hoy a las…» / «el domingo 13 a las…»
  function cuando(cierreMs, ahora) {
    const d = bogDay(cierreMs), hoy = bogDay(ahora);
    const hora = hm12(Math.round((cierreMs - Date.parse(d + 'T00:00:00-05:00')) / 60000));
    const dia = d === hoy ? 'hoy' : d === masDias(hoy, -1) ? 'ayer' : 'el ' + nombreDia(d);
    return `${dia} a las ${hora}`;
  }

  function estado(f, ahora) {
    const c = _cfg;
    if (!c.activo || !f || !f.date || esLlegada(f)) return null;
    ahora = ahora != null ? ahora : Date.now();
    const hoy = bogDay(ahora);
    let ts = tsDe(f.date, f.time);
    // Sin hora todavía: solo se dice si el día ENTERO está cerrado (lo está si su
    // último minuto lo está; el cierre nunca va hacia atrás).
    const sinHora = ts == null;
    if (sinHora) { ts = tsDe(f.date, '23:59'); if (ts == null) return null; }
    const cierre = cierreDe(ts, c);
    if (ahora < cierre) return null;
    const op = diaOperativo(ts, c);
    const cuandoCerro = cuando(cierre, ahora);
    let texto;
    if (!sinHora && op !== f.date) {
      // La madrugada: es del día operativo anterior.
      texto = `La madrugada del ${nombreDia(f.date)} (antes de las ${hm12(c.noche)}) hace parte de la noche del ${nombreDia(op)}, y esos traslados al aeropuerto cerraron ${cuandoCerro}`;
    } else {
      const dia = f.date === hoy ? 'hoy' : f.date === masDias(hoy, 1) ? 'mañana' : 'el ' + nombreDia(f.date);
      texto = `Los traslados al aeropuerto para ${dia} cerraron ${cuandoCerro}`;
    }
    // «p. m.» ya cierra con punto.
    return { cerrado: true, cierre, texto: texto + ' Si es urgente, escríbele a Coordinación.' };
  }

  function primerDia(ahora, f) {
    if (!_cfg.activo || esLlegada(f)) return null;
    ahora = ahora != null ? ahora : Date.now();
    const hoy = bogDay(ahora);
    for (let i = 0; i < 4; i++) {
      const d = masDias(hoy, i);
      if (!estado({ date: d }, ahora)) return d;
    }
    return masDias(hoy, 2);
  }

  function esError(e) {
    if (!e) return false;
    if (e.hint === 'request_closed' || e.code === 'RB403') return true;
    // Textos de 0197 («Los pedidos…») y de 0198 («Los traslados al aeropuerto…»).
    return typeof e.message === 'string' && (/^Los (pedidos|traslados al aeropuerto) para ese día cerraron/.test(e.message) || /^Ese día ya cerró (pedidos|los traslados al aeropuerto)/.test(e.message));
  }

  window.AuxCierre = { cargar, cfg, set, cierreDe, estado, primerDia, esError, hm12 };
})();
