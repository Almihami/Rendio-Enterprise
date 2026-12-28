// 28-dic: quien administra pone la hora que quiera y el orden la sigue (antes: «Las horas van en el orden del recorrido»). Celular, publicado, conductor mirando.
import {dia,t,cuenta} from './dia.mjs';
const w=await dia({ahora:'2026-12-23T04:20:00-05:00',ajustes:{asignacion_lista:true}}),[j,p]=await Promise.all([w.pagina(w.jefe,{ancho:390,alto:844,ir:'#/rutas'}),w.abre(w.luis)]);
await j.waitForSelector('.al-v[data-k]',{timeout:20000});await w.dormir(2000);
const fila=(x)=>j.locator('.al-v[data-k]',{hasText:x}).first(),tx=async(s)=>(await j.locator(s).first().innerText().catch(()=>'')).replace(/\n+/g,' | '),nom=async(x)=>(await fila(x).locator('.al-pe b').allInnerTexts()).filter(z=>/[a-z]{3}/i.test(z)&&!/^\d/.test(z)).join(', ');
const pon=async(x,h)=>{await fila(x).scrollIntoViewIfNeeded();await fila(x).locator('button',{hasText:'Cambiar hora'}).click();await w.dormir(600);for(const [i,v] of h){const c=j.locator('input[data-al=horain]').nth(i);await c.fill(v);await c.blur();await w.dormir(250)}await w.foto(j,'240-horas');await j.locator('[data-al=horaok]').first().click();await w.dormir(1100)};
await pon('Alicia Uno',[[2,'04:40']]);await w.foto(j,'241-orden');
const o=await nom('Alicia Uno');t('Juan (el último) a las 04:40 pasa a ir de primero',/^Juan.*Alicia.*Luz/.test(o),o);t('no sale el regaño',!/orden del recorrido/.test(await j.evaluate(()=>document.body.innerText)));t('lo dice',/primero Juan/.test(await tx('#rv2-toast')),await tx('#rv2-toast'));
await j.locator('button:visible',{hasText:'Deshacer'}).first().click();await w.dormir(900);t('deshacer lo devuelve',/^Alicia.*Luz.*Juan/.test(await nom('Alicia Uno')),await nom('Alicia Uno'));
await pon('Alicia Uno',[[2,'04:40']]);
await pon('Alicia Uno',[[1,'05:05'],[2,'05:00']]);t('y otra vez encima: Juan, Luz, Alicia',/^Juan.*Luz.*Alicia/.test(await nom('Alicia Uno')),await nom('Alicia Uno'));
await j.locator('[data-al=publicar]:visible').first().click();await w.dormir(1500);await w.foto(j,'242-publicar');await j.locator('#rv2-sheet button:visible',{hasText:/Publicar/}).last().click();await w.dormir(1200);
if(/de todos modos/.test(await tx('#rv2-sheet')))await j.locator('#rv2-sheet button:visible',{hasText:/de todos modos/}).last().click().catch(()=>{});await w.dormir(3500);await w.foto(j,'243-publicado');
const b=(await w.q("select string_agg(split_part(pp.full_name,' ',1)||' '||to_char(s.estimated_arrival_at at time zone 'America/Bogota','HH24:MI'),', ' order by s.stop_order) g,to_char(max(r.planned_start_at) at time zone 'America/Bogota','HH24:MI') h from route_assignments r join route_stops s on s.route_assignment_id=r.id join reservations x on x.id=s.reservation_id join auxiliar_profiles a on a.id=x.auxiliar_profile_id join profiles pp on pp.id=a.profile_id group by r.id")).find(x=>/Alicia/.test(x.g));
t('en la base queda en ese orden y con esas horas',b&&b.g==='Juan 04:40, Luz 05:00, Alicia 05:05'&&b.h==='04:40',b);
await p.evaluate(async()=>{await DriverRutas._m.vivoTick();await DriverOp._t.trae();DriverOp.paint()});await w.dormir(1200);await w.foto(p,'244-conductor');const l=await w.lista(p);t('el conductor la ve igual: Juan primero',/Juan.*Luz.*Alicia/.test(l)&&/04:40/.test(l),l);
cuenta();await w.fin();
