// Quien maneja sin abrir turno (los jefes que cubren): entra, hace la vuelta y vuelve al inicio. Y el que no tiene ninguna, no ve el enlace.
import {dia,t,cuenta} from './dia.mjs';
const w=await dia({sinturno:true}),p=await w.pagina(w.luis);await p.waitForSelector('#driver-home-op .o-gb',{timeout:20000});await w.dormir(1500);
const ini=()=>p.evaluate(()=>document.querySelector('#driver-home-op')?.innerText.replace(/\n+/g,' | ')||'');console.log(await ini());await w.foto(p,'160-inicio-sin');
t('el botón grande sigue siendo «Iniciar turno»',/Iniciar turno/.test(await ini()));t('ofrece entrar sin abrir turno',/Entrar sin abrir turno/.test(await ini()));
await w.toca(p,'[data-oi=sin]');await p.waitForSelector('.opx .o-gb',{timeout:15000});await w.dormir(1200);await w.toca(p,'[data-o=caflota]');await w.dormir(1200);t('ve su vuelta y la puede iniciar',/Iniciar la de las 04:50/.test(await w.bt(p)),await w.bt(p));await w.foto(p,'161-dentro-sin');
await w.toca(p,'[data-o=tab][data-k=mas]');await w.dormir(500);console.log(await w.lista(p));await w.foto(p,'162-mas-sin');await w.toca(p,'[data-o=salir]');await w.dormir(1200);t('vuelve al inicio',/Iniciar turno/.test(await ini()));
await w.toca(p,'[data-oi=sin]');await p.waitForSelector('.opx .o-gb',{timeout:15000});await w.dormir(1000);await w.gran(p);await w.dormir(9000);
t('la vuelta arranca en la base',(await w.q('select r.status_h2a s from route_stops x join reservations r on r.id=x.reservation_id where route_assignment_id=$1',[w.v1.ra])).some(x=>x.s!=='assigned'));
await p.reload();await p.waitForSelector('.opx .o-gb',{timeout:20000});await w.dormir(1200);t('si reabre la app a mitad de camino, vuelve a su vuelta',/Llegué donde Alicia/.test(await w.bt(p)),await w.bt(p));
// el que no tiene vueltas cerca
await w.q('update route_assignments set driver_profile_id=null, vehicle_id=null where id in ($1,$2)',[w.c1.ra,w.c2.ra]);await w.q("update shifts set status='completed', end_at=now() where driver_id=$1",[w.carlos.dp]).catch(e=>console.log(e.message));
const c=await w.pagina(w.carlos);await c.waitForSelector('#driver-home-op .o-gb',{timeout:20000});await w.dormir(1500);t('sin vueltas no se ofrece',!/Entrar sin abrir/.test(await c.evaluate(()=>document.querySelector('#driver-home-op').innerText)));
cuenta();await w.fin();
