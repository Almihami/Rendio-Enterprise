// PreRuta (0192) — ¿el optimizador del servidor es el MISMO de la app?
//
//   cd rendio-backend && node scripts/_test-preruta.mjs
//
// supabase/functions/preruta/fuentes.gen.js se genera de rendio-turnos/admin-rutas.js,
// admin-consola.js y zonas-dibujo.js (scripts/preruta/generar-fuentes.mjs). Si alguno
// cambia y no se regenera, el servidor armaría la PreRuta con un optimizador viejo.
// Esto compara las huellas y arma un día mínimo de mentira con los dos (el generado y
// el cortado en caliente): tienen que dar el mismo texto. Sin red (OSRM de mentira).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cargarFuentes } from './preruta/fuentes-node.mjs';
import * as gen from '../supabase/functions/preruta/fuentes.gen.js';
import { prerutaCorrer } from '../supabase/functions/preruta/nucleo.js';

const RT = new URL('../../rendio-turnos/', import.meta.url).pathname;
let ok = 0, bad = 0;
const t = (n, c, d = '') => { c ? ok++ : bad++; console.log(`  ${c ? '✓' : '✗'} ${n}${!c && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : ''}`); };

console.log('\n── Huellas ──');
for (const f of ['admin-rutas.js', 'admin-consola.js', 'zonas-dibujo.js']) {
  const sha = createHash('sha256').update(readFileSync(RT + f)).digest('hex');
  t(`fuentes.gen.js está al día con ${f}`, gen.origen[f] && gen.origen[f].sha256 === sha, 'corre: node scripts/preruta/generar-fuentes.mjs');
}

console.log('\n── Un día de mentira, con los dos ──');
const dia = '2026-12-04', iso = (hm) => new Date(`${dia}T${hm}:00-05:00`).toISOString();
const res = (id, n, dir, hm, lat, lng, lugar, vuelo) => ({ id, direction: dir, pickup_address: lugar, pickup_latitude: lat, pickup_longitude: lng, required_arrival_at: iso(hm), notes: vuelo ? `Vuelo ${vuelo}` : null,
  is_overnight: false, is_firm: true, residence_id: null, residences: null, ground_ops: false, reserve_place: null, flight_code: vuelo || null, auxiliar_profiles: { profiles: { full_name: n } }, flights: null });
const foto = {
  reservations: [res('a', 'Ana Prueba', 'home_to_airport', '05:00', 6.1537, -75.3738, 'Casa Uno'), res('b', 'Beto Prueba', 'home_to_airport', '05:05', 6.1541, -75.3741, 'Casa Dos'),
    res('c', 'Caro Prueba', 'airport_to_home', '14:10', 6.1263, -75.3809, 'Casa Tres', 'AV9314')],
  vehicles: [{ id: 'v1', internal_code: 'C1', license_plate: 'AAA111', capacity: 4, status: 'active' }, { id: 'v2', internal_code: 'C2', license_plate: 'BBB222', capacity: 4, status: 'active' }],
  app_settings: [{ id: 'singleton', route_cars_count: 2, route_default_capacity: 4, route_solver_v2: 1, route_apoyo_car: 1, route_traffic_factor: 1.05, route_airport_factor: 0.8, route_airport_buffer_min: 10,
    route_band_factors: [{ tipo: 'sal', from: 0, to: 24, f: 1 }, { tipo: 'lle', from: 0, to: 24, f: 1.2 }], route_deplane_min: 30, route_deplane_av_nac_min: 30, route_max_early_min: 60, route_merge_window_min: 15 }],
  route_zones: [], route_zone_times: [], route_leg_times: [], holidays: [], publicado: [],
};
// OSRM de mentira: 12 min entre dos puntos distintos, 0 al mismo.
const osrm = async (u) => { const pts = String(u).split('/driving/')[1].split('?')[0].split(';'); const body = JSON.stringify({ code: 'Ok', durations: pts.map((a) => pts.map((b) => (a === b ? 0 : 720))) }); return { ok: true, json: async () => JSON.parse(body), text: async () => body }; };
const nodo = cargarFuentes(RT);
let a = null, b = null;
try { a = await prerutaCorrer({ dia, foto, crearSolver: nodo.crearSolver, zonaEfectiva: nodo.zonaEfectiva, fetch: osrm }); } catch (e) { t('corre con el optimizador cortado en caliente', false, e.message); }
try { b = await prerutaCorrer({ dia, foto, crearSolver: gen.crearSolver, zonaEfectiva: gen.zonaEfectiva, fetch: osrm }); } catch (e) { t('corre con fuentes.gen.js', false, e.message); }
if (a && b) {
  t('los dos dan el mismo texto', a.texto === b.texto);
  t('las tres personas quedan en la lista, con sus horas de 5 en 5 y el «Deben estar»', /Ana/.test(b.texto) && /Beto/.test(b.texto) && /Caro/.test(b.texto) && /Deben? estar 4:50/.test(b.texto), b.texto);
  t('la llegada sale con su vuelo', /Caro.*\(AV9314\)/.test(b.texto), b.texto);
  t('el resumen cuenta pedidos, salidas, llegadas y vueltas', b.resumen.pedidos === 3 && b.resumen.salidas === 2 && b.resumen.llegadas === 1 && b.resumen.vueltas >= 2, b.resumen);
  t('las recogidas van de 5 en 5', b.texto.split('\n').filter((l) => /^\d{1,2}:\d{2} /.test(l) && !/\(AV9314\)/.test(l)).every((l) => Number(l.split(' ')[0].split(':')[1]) % 5 === 0), b.texto);
}
console.log(`\n${ok} bien · ${bad} mal`);
process.exit(bad ? 1 : 0);
