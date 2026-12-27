// 0205 · La operación nueva completa, en Chrome, contra las migraciones de verdad (sin red y sin datos reales).
//
//   PGLITE_PATH=…/@electric-sql/pglite PLAYWRIGHT_PATH=…/playwright node scripts/_navegador-operacion-0205.mjs [nombre…]
//   FOTOS=/carpeta  guarda las pantallas · RENDIO_BASE_GUARDADA=/carpeta  reusa la base ya armada (mucho más rápido)
//
// Cada archivo de operacion-0205/ es un turno distinto: conductores y jefe con la app abierta a la vez.
// Pasa si no falla ninguna comprobación y ninguna pantalla dejó un error en la consola.
import { readdirSync } from 'node:fs'; import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const DIR = new URL('./operacion-0205/', import.meta.url), pide = process.argv.slice(2);
const l = readdirSync(DIR).filter((f) => f.endsWith('.mjs') && !['mundo.mjs', 'dia.mjs'].includes(f) && (!pide.length || pide.some((p) => f.includes(p))));
let mal = 0, ok = 0; const uno = (f) => new Promise((r) => {
  let o = ''; const h = spawn(process.execPath, [fileURLToPath(new URL(f, DIR))], { env: process.env }), z = setTimeout(() => h.kill(), 180000); h.stdout.on('data', (d) => { o += d; }); h.stderr.on('data', (d) => { o += d; });
  h.on('close', () => { clearTimeout(z); const m = o.match(/(\d+) bien, (\d+) mal/), lim = /ERRORES ninguno/.test(o), bien = !!m && m[2] === '0' && lim; if (m) ok += Number(m[1]); if (!bien) mal++;
    console.log(`${bien ? '✓' : '✗'} ${f.slice(0, -4)} · ${m ? m[0] : 'no terminó'}${lim ? '' : ' · con errores en la consola'}`); if (!bien) console.log(o.split('\n').filter((x) => /✗|Error|ERRORES/.test(x)).slice(0, 8).join('\n') || o.slice(-600)); r(); }); });
const cola = l.slice(); await Promise.all([0, 1].map(async () => { while (cola.length) await uno(cola.shift()); }));
console.log(`\n${ok} comprobaciones bien · ${l.length - mal} de ${l.length} turnos sin fallas`); process.exit(mal ? 1 : 0);
