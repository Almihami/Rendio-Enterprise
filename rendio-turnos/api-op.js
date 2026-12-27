// api-op.js — lo que la operación nueva del conductor le pide a la base (0201 y 0205).
//
// Todo pasa por funciones de la base: el teléfono no escribe en las tablas. Los errores
// que devuelven esas funciones ya vienen en español y listos para mostrar; aquí solo se
// traduce el caso de una base que todavía no tiene la actualización.
//
//   Api.opBoard()                          el día del equipo y las peticiones abiertas
//   Api.opTomar(ruta)                      «La hago yo», solo si nadie la tiene
//   Api.opPaseOpciones(ruta, parada?)      a quién se la puedo pasar
//   Api.opPaseCrear({ruta, parada, para, cambio})
//   Api.opPaseCancelar(pase) · Api.opPaseResponder(pase, si)
//   Api.opLlegadaPasar(ruta, parada, destino)
//   Api.opLlegadaOrdenar(ruta, paradas[])
//   Api.opDeshacerInicio(ruta)             «La inicié por error»
//   Api.opAvisarLibre(ruta, dp)            «Avisarle a Carlos» (el que sí alcanza)
(function () {
  'use strict';
  if (!window.Api) return;

  const falta = (e) => !!e && (e.code === '42883' || e.code === 'PGRST202');
  async function rpc(fn, args, mig) {
    const { data, error } = await window.sb.rpc(fn, args || {});
    if (error) {
      if (falta(error)) { const x = new Error('Falta la actualización ' + (mig || '0205') + ' de la base.'); x.falta = true; throw x; }
      throw error;
    }
    return data;
  }

  // null = la base no tiene la 0205: la pantalla sigue con las vueltas propias.
  async function opBoard() {
    let d;
    try { d = await rpc('driver_op_board'); }
    catch (e) { if (e && e.falta) return null; throw e; }
    if (!d) return null;
    return {
      day: d.day || null, now: d.now || null, yo: d.yo || null, toma: d.toma !== false,
      vueltas: (d.vueltas || []).map((v) => Object.assign({}, v, { stops: v.stops || [] })),
      pases: d.pases || [],
    };
  }

  Object.assign(window.Api, {
    opBoard,
    opTomar: (ruta) => rpc('driver_tomar_libre', { p_route: ruta }),
    opPaseOpciones: (ruta, parada) => rpc('driver_pase_opciones', { p_route: ruta, p_stop: parada || null })
      .then((d) => ({ companeros: (d && d.companeros) || [], llegadas: (d && d.llegadas) || [] })),
    opPaseCrear: (o) => rpc('driver_pase_crear', { p_route: o.ruta, p_stop: o.parada || null, p_para: o.para || null, p_cambio: o.cambio || null }),
    // 0206: en qué carro va quien apoya sin abrir turno.
    opApoyoCarro: () => rpc('driver_apoyo_carro', {}),
    opApoyoCarroPoner: (o) => rpc('driver_apoyo_carro_poner', { p_vehicle: o.id || null, p_placa: o.placa || null, p_marca: o.marca || null, p_color: o.color || null }),
    opPaseCancelar: (pase) => rpc('driver_pase_cancelar', { p_pase: pase }),
    opPaseResponder: (pase, si) => rpc('driver_pase_responder', { p_pase: pase, p_si: !!si }),
    opLlegadaPasar: (ruta, parada, destino) => rpc('driver_llegada_pasar', { p_route: ruta, p_stop: parada, p_destino: destino }),
    opLlegadaOrdenar: (ruta, paradas) => rpc('driver_llegada_ordenar', { p_route: ruta, p_stops: paradas }),
    opDeshacerInicio: (ruta) => rpc('driver_vuelta_deshacer_inicio', { p_route: ruta }),
    opAvisarLibre: (ruta, dp) => rpc('driver_avisar_libre', { p_route: ruta, p_dp: dp }),
  });
})();
