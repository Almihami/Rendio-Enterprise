#!/usr/bin/env node
// PRE-RUTA — corre el núcleo (supabase/functions/preruta/nucleo.js) en esta máquina
// sobre una foto guardada. No toca la base ni lee ningún .env: la foto y los
// ajustes son archivos, y la única red es la tabla de tiempos del OSRM público.
//
// Uso:
//   node scripts/preruta/correr-local.mjs <foto.json> <AAAA-MM-DD> [--ajustes=<archivo.json>] [--gen] [--json=<salida.json>]
//
//   --ajustes  JSON que se mezcla sobre los ajustes de la foto (lo que era V2 en plan30.mjs)
//   --gen      usa supabase/functions/preruta/fuentes.gen.js (lo que corre el servidor,
//              sin new Function) en vez de leer rendio-turnos/ con fuentes-node.mjs
//   --json     además escribe el plan en ese archivo
//
// Sin --gen el código de la app sale de ../../../rendio-turnos/ (el de esta copia
// de trabajo) o de RUTAS_DIR si está definida.
//
// La lista sale por stdout y el registro por stderr.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { prerutaCorrer } from '../../supabase/functions/preruta/nucleo.js';

const args = process.argv.slice(2);
const sueltos = args.filter((a) => !a.startsWith('--'));
const valor = (nombre) => { const a = args.find((x) => x.startsWith(`--${nombre}=`)); return a ? a.slice(nombre.length + 3) : null; };
const dia = sueltos.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
const rutaFoto = sueltos.find((a) => a !== dia);
if (!rutaFoto || !dia) {
  console.error('Uso: node scripts/preruta/correr-local.mjs <foto.json> <AAAA-MM-DD> [--ajustes=<archivo.json>] [--gen] [--json=<salida.json>]');
  process.exit(1);
}

const leerJson = (ruta, que) => {
  try { return JSON.parse(readFileSync(ruta, 'utf8')); } catch (e) { console.error(`No pude leer ${que} (${ruta}): ${e.message}`); process.exit(1); }
};

try {
  const foto = leerJson(rutaFoto, 'la foto');
  const ajustes = valor('ajustes') ? leerJson(valor('ajustes'), 'los ajustes') : undefined;

  let fuentes;
  if (args.includes('--gen')) {
    fuentes = await import('../../supabase/functions/preruta/fuentes.gen.js');
  } else {
    const { cargarFuentes } = await import('./fuentes-node.mjs');
    fuentes = cargarFuentes(process.env.RUTAS_DIR || fileURLToPath(new URL('../../../rendio-turnos/', import.meta.url)));
  }

  const { texto, plan, registro } = await prerutaCorrer({
    dia, foto, ajustes,
    crearSolver: fuentes.crearSolver, zonaEfectiva: fuentes.zonaEfectiva,
    fetch: (url, opts) => globalThis.fetch(url, opts),
  });

  registro.forEach((l) => console.error(l));
  const jsonOut = valor('json');
  if (jsonOut) { writeFileSync(jsonOut, JSON.stringify(plan, null, 2)); console.error(`JSON → ${jsonOut}`); }
  process.stdout.write(texto);
} catch (e) {
  // Lo que el núcleo alcanzó a anotar antes de fallar, y después el motivo.
  const registro = Array.isArray(e.registro) ? e.registro : [];
  registro.forEach((l) => console.error(l));
  if (!registro.includes(String(e.message).split('\n')[0])) console.error(e.message);
  process.exit(Number.isInteger(e.codigo) ? e.codigo : 1);
}
