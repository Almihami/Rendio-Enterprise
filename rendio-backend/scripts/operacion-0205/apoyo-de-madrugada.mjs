// El apoyo (caso real 27-dic): antes de las 2 a. m., ya hizo una vuelta del día anterior y le ponen una de las 3:30, sin turno.
import {dia,t,cuenta} from './dia.mjs';
const HORA=process.env.HORA||'00:57';
const w=await dia({sinturno:true,ahora:`2026-12-23T${HORA}:00-05:00`});
await w.q("update route_assignments set planned_start_at='2026-12-23T03:30:00-05' where id=$1",[w.v1.ra]);
await w.q("select 1 where $1::uuid is not null",[w.v1.ra]);await w.q("update reservations set required_arrival_at=required_arrival_at-interval '80 minutes', calculated_pickup_at=calculated_pickup_at-interval '80 minutes' where id in (select reservation_id from route_stops where route_assignment_id=$1)",[w.v1.ra]);
await w.q("update route_assignments set planned_start_at='2026-12-22T14:15:00-05', manual_day='2026-12-22' where id=$1",[w.v2.ra]);await w.q("update route_stops set status='delivered' where route_assignment_id=$1",[w.v2.ra]);
const p=await w.pagina(w.luis);await p.waitForSelector('#driver-home-op .o-gb',{timeout:20000});await w.dormir(2000);
const ini=()=>p.evaluate(()=>document.querySelector('#driver-home-op')?.innerText.replace(/\n+/g,' | ')||'');console.log(HORA,await ini());await w.foto(p,'166-apoyo-'+HORA.replace(':',''));
t('ofrece «Entrar sin abrir turno»',/Entrar sin abrir turno/.test(await ini()),await ini());
if(await p.locator('[data-oi=sin]').count()){await w.toca(p,'[data-oi=sin]');await p.waitForSelector('.opx .o-gb',{timeout:15000});await w.dormir(1500);await w.toca(p,'[data-o=caflota]');await w.dormir(1200);await w.foto(p,'167-apoyo-dentro-'+HORA.replace(':',''));console.log(await w.lista(p));
t('la que sigue es la de 3:30 y la puede iniciar, sin inspección',/Iniciar la de las 03:30/.test(await w.bt(p)),await w.bt(p));
await w.gran(p);await w.dormir(9000);t('la inicia y sigue en ella (no se la quita la pantalla)',/Llegué donde Alicia/.test(await w.bt(p)),await w.bt(p));await w.dormir(32000);t('…y medio minuto después también',/Llegué donde Alicia/.test(await w.bt(p)),[await w.bt(p),await w.av(p)]);}
cuenta();await w.fin();
