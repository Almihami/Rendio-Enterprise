// 0206 en la base local: va y vuelve, permisos, y que no cambie ninguna vuelta al aplicarse.
//   PGLITE_PATH=… node scripts/_verify-0206.mjs
import { readFileSync } from 'node:fs'; import { abrirMundo } from './_app-local.mjs';
let ok = 0, mal = 0; const t = (n, c, d) => { c ? ok++ : mal++; console.log(`  ${c ? '✓' : '✗'} ${n}${c ? '' : ' → ' + JSON.stringify(d)}`); };
const w = await abrirMundo({ ahora: '2026-12-23T04:10:00-05:00', dia: '2026-12-23', ajustes: { operacion_nueva: true } });
const cei = await w.lugar('Ceibal', 6.158, -75.368, 'Rionegro'), luis = await w.conductor('Luis Prueba', '1', {}), ana = await w.conductor('Ana Turno', '2', { turno: -20 });
const v1 = await w.vuelta({ sal: '05:00', de: luis, deben: '05:40', gente: [{ nombre: 'Alicia Uno', en: cei, hora: '05:50', eta: '05:00', codigo: '42' }] });
const v2 = await w.vuelta({ sal: '05:10', de: ana, deben: '05:50', gente: [{ nombre: 'Luz Dos', en: cei, hora: '06:00', eta: '05:10', codigo: '43' }] });
const huella = async () => (await w.q('select md5(string_agg(id::text||coalesce(vehicle_id::text,$$-$$)||status||planned_start_at::text,$$|$$ order by id)) m from route_assignments'))[0].m;
const R = new URL('../', import.meta.url), lee = (f) => readFileSync(new URL(f, R), 'utf8').replace(/^(BEGIN|COMMIT);\s*$/gm, '');
const hay = async () => (await w.q("select count(*)::int n from pg_proc where proname like 'driver_apoyo_carro%'"))[0].n, h0 = await huella();
t('existen las dos funciones', await hay() === 2);
const down = lee('down_migrations/0206_apoyo_y_sin_conductor.down.sql'), up = lee('supabase/migrations/0206_apoyo_y_sin_conductor.sql');
const corre = async (s) => { try { if (w.db && w.db.exec) await w.db.exec(s); else await w.exec(s); return ''; } catch (e) { return e.message; } };
t('se devuelve', !(await corre(down)) && await hay() === 0); t('el turno sigue poniendo su carro', !!(await w.q('select route_vehicle_from_shift($1, now()) v', [ana.dp]))[0].v);
t('se vuelve a aplicar', !(await corre(up)) && await hay() === 2); t('dos veces seguidas no falla', !(await corre(up))); t('las vueltas quedan idénticas', await huella() === h0);
const p = async (r, f) => (await w.q('select has_function_privilege($1,oid,$$EXECUTE$$) x from pg_proc where proname=$2', [r, f]))[0].x;
t('sin sesión nadie las llama', !(await p('anon', 'driver_apoyo_carro')) && !(await p('anon', 'driver_apoyo_carro_poner'))); t('la tabla no se lee por la API', !(await w.q("select has_table_privilege('authenticated','apoyo_carros','SELECT') x"))[0].x);
const como = async (u, s, v) => { await w.q("select set_config('request.jwt.claims',$1,false), set_config('request.jwt.claim.sub',$2,false)", [JSON.stringify({ sub: u, role: 'authenticated' }), u]); try { return (await w.q(s, v))[0]; } catch (e) { return { err: e.message }; } };
const pon = (u, pl, m, c) => como(u, 'select driver_apoyo_carro_poner(null,$1,$2,$3) x', [pl, m, c]);
t('quien tiene turno no puede', /turno abierto/.test((await pon(ana.u, 'AAA111', 'Kia', 'Rojo')).err || '')); t('un tripulante tampoco', /Solo para conductores/.test((await pon('00000000-0000-0000-0000-000000000001', 'AAA111', 'Kia', 'Rojo')).err || ''));
t('pide marca y color', /marca/.test((await pon(luis.u, 'AAA111', ' ', 'Rojo')).err || '') && /color/.test((await pon(luis.u, 'AAA111', 'Kia', '')).err || ''));
const a = await pon(luis.u, 'aaa-111', 'Kia', 'Rojo'); t('guarda y pone 1 vuelta', a.x && a.x.placa === 'AAA111' && a.x.vueltas === 1, a);
const b = await pon(luis.u, 'AAA111', 'Kia Rio', 'Azul'); t('la misma placa no se repite y se corrige', b.x && b.x.id === a.x.id && b.x.color === 'Azul', b);
const pl = (await w.q("select id, license_plate p from vehicles where deleted_at is null and license_plate like 'PRB%' limit 1"))[0]; await w.q('update vehicles set color=null, brand=$$Chevrolet$$ where id=$1', [pl.id]);
const c = await pon(luis.u, pl.p, 'Otra cosa', 'Gris'); t('si escribe uno de la flota no le cambia la marca, solo el color que falta', c.x && c.x.id === pl.id && /Chevrolet/.test(c.x.marca) && c.x.color === 'Gris', c);
t('la de Ana no se tocó', (await w.q('select license_plate p from route_assignments r join vehicles v on v.id=r.vehicle_id where r.id=$1', [v2.ra]))[0].p !== 'AAA111');
await w.q("update apoyo_carros set at = now() - interval '13 hours'"); t('a las 12 h ya no vale', !(await como(luis.u, 'select driver_apoyo_carro() x')).x.carro);
console.log(`${ok} bien, ${mal} mal`); await (w.fin ? w.fin() : 0); process.exit(mal ? 1 : 0);
