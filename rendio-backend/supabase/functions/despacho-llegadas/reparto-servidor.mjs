// El reparto en vivo de UNA organización, del lado del servidor (0201).
// Va aparte y sin nada de Deno para poder probarlo con node (scripts/_test-reparto.mjs):
// recibe el cliente de la base (solo usa db.rpc), el motor (RendioReparto) y la foto.
//
//   auto = false → reparte SOLO las llegadas sin conductor; lo que se ganaría
//                  cambiando de conductor una vuelta que ya lo tiene, se propone a los jefes.
//   auto = true  → aplica también esos cambios (reparto_mover) y no propone.
//   enSeco       → no llama nada: devuelve lo que haría.
const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());

export async function repartirEnVivo(db, Reparto, foto, auto, enSeco) {
  const d = Reparto.despachar(foto);
  const asignar = auto ? d.auto.asignar : d.asignar;
  const mover = auto ? d.auto.mover : [];
  // A los jefes solo les suena lo que vale la pena: 15+ min de espera ahorrados (lo demás lo ven en el tablero).
  const propuestas = auto ? [] : d.propuestas.filter((p) => p.ahorra >= 15);
  let asignadas = 0, movidas = 0, avisos = 0, propuestasAvisadas = 0;
  const errores = [];
  if (!enSeco) {
    // Primero se libera a quien va a recoger (su otra vuelta cambia de manos), luego se reparte.
    for (const m of mover) {
      const r = await db.rpc('reparto_mover', { p_ra: m.ra, p_dp: m.a, p_porque: m.porque || null });
      if (r.error) errores.push(r.error.message); else if (r.data === true) movidas++;
    }
    for (const a of asignar) {
      const r = await db.rpc('despacho_asignar', {
        p_ra: a.ra, p_dp: a.dp, p_recoge: iso(a.recoge), p_sale: iso(a.sale), p_espera: Math.round(a.espera || 0),
      });
      if (r.error) errores.push(r.error.message); else if (r.data === true) asignadas++;
    }
    for (const v of d.avisos) {
      // El aviso de siempre («Una llegada necesita apoyo»), ahora con quién llega primero y las opciones.
      const r = await db.rpc('reparto_avisar', { p_ra: v.ra, p_tipo: v.tipo, p_sale: iso(v.sale), p_espera: v.espera != null ? Math.round(v.espera) : null,
        p_quien_llega: v.nombre || null, p_detalle: v.detalle || null });
      if (r.error) errores.push(r.error.message); else if (Number(r.data) > 0) avisos++;
    }
    for (const p of propuestas) {
      const porque = p.cambios && p.cambios[0] ? p.cambios[0].porque : '';
      const r = await db.rpc('reparto_proponer', { p_org: foto.org, p_id: p.clave || p.id, p_titulo: p.titulo, p_cuerpo: `${p.resumen}. ${porque}`.trim() });
      if (r.error) errores.push(r.error.message); else if (Number(r.data) > 0) propuestasAvisadas++;
    }
  }
  return Object.assign({
    org: foto.org, motor: 'reparto', auto: !!auto,
    en_espera: (foto.vueltas || []).filter((v) => v.tipo === 'lle' && !v.dp && v.pool && v.estado === 'pendiente').length,
    conductores: (foto.conductores || []).length,
    decididas: asignar.length, asignadas, cambios: mover.length, movidas, avisos,
    propuestas: propuestas.length, propuestas_avisadas: propuestasAvisadas, errores,
  }, enSeco ? { asignar, mover, avisar: d.avisos, proponer: propuestas } : {});
}
