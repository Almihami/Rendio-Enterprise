// PRE-RUTA — el código de la app, cortado para correrlo fuera del navegador (Node).
//
// Los MISMOS cortes de texto que hace scripts/plan30.mjs, ni uno más:
//   · admin-rutas.js    desde el principio hasta donde termina rtSolveDay()
//   · admin-consola.js  desde el principio hasta «// ---------------- CONSOLA»
//                       (rtIni, rtToMin, rtToHM, rtEsc: los ayudantes de tiempo)
//   · zonas-dibujo.js   entero; se toma zonaEfectiva
// Los ayudantes se pegan DENTRO de la fábrica del solver, delante de su código,
// igual que en el arnés: por eso aquí no se devuelven aparte.
//
// Dos usos:
//   cargarFuentes(dir)  → { crearSolver, zonaEfectiva, origen }, con new Function
//   cortarFuentes(dir)  → el texto de esos cortes; lo usa generar-fuentes.mjs para
//                         escribir fuentes.gen.js (lo mismo, sin new Function,
//                         para la Edge Function). Un solo sitio decide dónde se corta.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// La firma de la fábrica y lo que devuelve, tal cual el arnés.
export const PARAMETROS_SOLVER = ['state', 'Api', 'window', 'toast', '$', 'fetch'];
export const DEVUELVE_SOLVER = 'rt, rtSolveDay, rtCarCompute, rtBuildMatrix, rtToMin, rtToHM, rtStopKey, rtCfg, RT_AIRPORT, RT_DEPOT, rtTripParts, rtDurProg, rtBestOrder, rtHomesPlan, rtPaxOf, rtRedondea5, rtLegMin, rtDeplaneOf, rtInicioLle';

const MARCA_CONSOLA = '  // ---------------- CONSOLA';
const MARCAS_SOLVER = ['return { lanes, order, unassigned, apoyo };', 'return { lanes, order, unassigned };'];

export function cortarFuentes(dirRendioTurnos) {
  if (!dirRendioTurnos) throw new Error('cortarFuentes: falta la carpeta de rendio-turnos');
  const leer = (nombre) => {
    const ruta = join(dirRendioTurnos, nombre);
    let texto;
    try { texto = readFileSync(ruta, 'utf8'); } catch (e) { throw new Error(`No pude leer ${ruta}: ${e.message}`); }
    return { nombre, ruta, texto, sha256: createHash('sha256').update(texto).digest('hex') };
  };
  const rutas = leer('admin-rutas.js'), consola = leer('admin-consola.js'), zonas = leer('zonas-dibujo.js');

  // ── El solver, tal cual está en la app ──
  const SRC = rutas.texto;
  const marca = MARCAS_SOLVER.find((m) => SRC.includes(m));
  if (!marca) throw new Error(`No encontré el final de rtSolveDay en admin-rutas.js — ¿cambió el solver? (${rutas.ruta})`);
  const iFin = SRC.indexOf(marca);
  const iCierre = SRC.indexOf('\n  }', iFin);
  if (iCierre < 0) throw new Error(`Encontré el return de rtSolveDay pero no la llave que la cierra («\\n  }») en ${rutas.ruta}`);
  const solverSrc = SRC.slice(0, iCierre + 4);

  // ── Ayudantes de tiempo: admin-consola.js hasta donde empieza la UI (CN_DATA) ──
  const CSRC = consola.texto;
  const iConsola = CSRC.indexOf(MARCA_CONSOLA);
  if (iConsola < 0) throw new Error(`No encontré la marca «${MARCA_CONSOLA.trim()}» en ${consola.ruta}: no sé dónde terminan los ayudantes de tiempo`);
  const helpersSrc = CSRC.slice(0, iConsola);
  for (const f of ['rtToMin', 'rtToHM']) {
    if (!new RegExp(`\\bconst ${f} = `).test(helpersSrc)) throw new Error(`El corte de admin-consola.js ya no trae ${f} (${consola.ruta})`);
  }

  // ── zonaEfectiva: zonas-dibujo.js entero ──
  const ZSRC = zonas.texto;
  if (!/\bfunction zonaEfectiva\s*\(/.test(ZSRC)) throw new Error(`No encontré «function zonaEfectiva(» en ${zonas.ruta}`);

  return {
    // El cuerpo de la fábrica, letra por letra el del arnés.
    cuerpoSolver: `
  ${helpersSrc}
  ${solverSrc}
  return { ${DEVUELVE_SOLVER} };
`,
    cuerpoZonas: ZSRC + '\nreturn zonaEfectiva;',
    origen: Object.fromEntries([rutas, consola, zonas].map((f) => [f.nombre, { sha256: f.sha256, bytes: Buffer.byteLength(f.texto) }])),
  };
}

export function cargarFuentes(dirRendioTurnos) {
  const { cuerpoSolver, cuerpoZonas, origen } = cortarFuentes(dirRendioTurnos);
  let crearSolver, zonaEfectiva;
  try { crearSolver = new Function(...PARAMETROS_SOLVER, cuerpoSolver); } catch (e) { throw new Error(`El corte de admin-rutas.js + admin-consola.js no compila: ${e.message}`); }
  try { zonaEfectiva = new Function(cuerpoZonas)(); } catch (e) { throw new Error(`zonas-dibujo.js no dio zonaEfectiva: ${e.message}`); }
  if (typeof zonaEfectiva !== 'function') throw new Error('zonas-dibujo.js no dio zonaEfectiva (no es una función)');
  return { crearSolver, zonaEfectiva, origen };
}
