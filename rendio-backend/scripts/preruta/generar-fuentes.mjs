#!/usr/bin/env node
// PRE-RUTA — escribe supabase/functions/preruta/fuentes.gen.js.
//
// La Edge Function no puede leer rendio-turnos/ ni conviene que evalúe texto, así
// que el código de la app que usa el solver se deja ESCRITO como código de verdad
// en un módulo: los mismos cortes de fuentes-node.mjs (que son los de plan30.mjs),
// sin eval ni new Function. Exporta lo mismo que devuelve cargarFuentes():
// crearSolver, zonaEfectiva y origen.
//
// Hay que volver a correrlo cada vez que cambie admin-rutas.js, admin-consola.js
// o zonas-dibujo.js: el archivo generado lleva el sha256 de cada uno para saber
// de qué versión salió.
//
// Uso:
//   node scripts/preruta/generar-fuentes.mjs [dirRendioTurnos]
// Sin carpeta, usa ../../../rendio-turnos/ (la de esta misma copia de trabajo).
//
// OJO: un módulo ES corre en modo estricto y el new Function del arnés no. Antes
// de dejar el archivo se importa y se arma el solver una vez: si el código de la
// app usa algo que el modo estricto no deja escribir, falla aquí y no se toca el
// archivo anterior.

import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cortarFuentes, DEVUELVE_SOLVER, PARAMETROS_SOLVER } from './fuentes-node.mjs';

const dir = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL('../../../rendio-turnos/', import.meta.url));
const DESTINO = fileURLToPath(new URL('../../supabase/functions/preruta/fuentes.gen.js', import.meta.url));

try {
  const { cuerpoSolver, cuerpoZonas, origen } = cortarFuentes(dir);

  // Lo generado no puede traer eval ni new Function, tampoco heredados de la app.
  for (const [nombre, texto] of [['el corte del solver', cuerpoSolver], ['zonas-dibujo.js', cuerpoZonas]]) {
    const m = /\beval\s*\(|\bnew\s+Function\b/.exec(texto);
    if (m) throw new Error(`${nombre} trae «${m[0]}»: así no se puede generar un módulo sin eval ni new Function`);
  }

  const nombres = Object.keys(origen);
  const ancho = Math.max(...nombres.map((n) => n.length));
  const modulo = `// GENERADO: no editar a mano; se rehace con scripts/preruta/generar-fuentes.mjs
// deno-lint-ignore-file
/* eslint-disable */
//
// El código de la app (rendio-turnos) que usa la pre-ruta, cortado igual que en
// scripts/plan30.mjs y escrito aquí como código de verdad (nada se evalúa desde
// texto) para que la Edge Function corra el MISMO solver que el tablero.
//
// sha256 de cada archivo de origen:
${nombres.map((n) => `//   ${n.padEnd(ancho)}  ${origen[n].sha256}`).join('\n')}

export const origen = ${JSON.stringify(origen, null, 2)};

// admin-consola.js (hasta «// ---------------- CONSOLA») + admin-rutas.js (hasta el
// final de rtSolveDay), dentro de la fábrica y con los stubs de navegador por
// parámetro, como en el arnés.
export function crearSolver(${PARAMETROS_SOLVER.join(', ')}) {${cuerpoSolver}}

// zonas-dibujo.js, entero.
function cargarZonas() {
${cuerpoZonas}
}
export const zonaEfectiva = cargarZonas();
`;

  // Se prueba en un archivo aparte y solo si arma el solver pasa a ser el bueno.
  const prueba = DESTINO.replace(/\.js$/, `.prueba-${process.pid}.mjs`);
  writeFileSync(prueba, modulo);
  try {
    const gen = await import(pathToFileURL(prueba).href);
    if (typeof gen.zonaEfectiva !== 'function') throw new Error('lo generado no exporta zonaEfectiva como función');
    const S = gen.crearSolver({ settings: {} }, {}, {}, () => {}, () => null, async () => { throw new Error('sin red'); });
    const faltan = DEVUELVE_SOLVER.split(',').map((s) => s.trim()).filter((k) => S[k] === undefined);
    if (faltan.length) throw new Error(`la fábrica generada no devuelve: ${faltan.join(', ')}`);
    S.rtCfg();
    renameSync(prueba, DESTINO);
  } catch (e) {
    rmSync(prueba, { force: true });
    throw new Error(`Lo generado no sirve como módulo ES (modo estricto): ${e.message}`);
  }

  console.log(`fuentes.gen.js → ${DESTINO}`);
  console.log(`  ${modulo.split('\n').length - 1} líneas, ${Buffer.byteLength(modulo)} bytes · origen: ${dir}`);
  nombres.forEach((n) => console.log(`  ${n.padEnd(ancho)}  sha256 ${origen[n].sha256}`));
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
