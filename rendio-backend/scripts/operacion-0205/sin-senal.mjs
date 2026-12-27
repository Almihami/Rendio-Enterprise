// Sin señal: se corta en plena recogida, sigue marcando, vuelve la señal y todo sale en orden.
import {dia,t,cuenta} from './dia.mjs';
const w=await dia(),p=await w.abre(w.luis);const st=async()=>(await w.q('select s.status,r.status_h2a h from route_stops s left join reservations r on r.id=s.reservation_id where route_assignment_id=$1 order by stop_order',[w.v1.ra])).map(x=>x.status+'/'+x.h).join(' ');
await w.gran(p);await w.dormir(9000);await p.context().setGeolocation({latitude:6.158,longitude:-75.368,accuracy:10});await w.dormir(1000);await w.gran(p);await w.espera(async()=>(await st()).startsWith('arrived'));
await p.context().setOffline(true);await w.dormir(600);
await w.cod(p,'42');await w.espera(async()=>/Luz/.test(await w.bt(p)),12000);await w.foto(p,'80-sinsenal');console.log('aviso:',await w.av(p),'|',await w.bt(p));t('sin señal: Alicia a bordo en la pantalla',/Luz/.test(await w.bt(p)),await w.bt(p));t('en la base todavía no',(await st()).startsWith('arrived'),await st());
await p.context().setGeolocation({latitude:6.166,longitude:-75.372,accuracy:10});await w.dormir(1500);await w.gran(p);await w.espera(async()=>/Código de Luz/.test(await w.bt(p)),12000);console.log('aviso:',await w.av(p),'|',await w.bt(p));await w.foto(p,'81-sinsenal2');
await w.cod(p,'17');await w.espera(async()=>/Juan/.test(await w.bt(p)),12000);t('sin señal: Luz a bordo',/Juan/.test(await w.bt(p)),await w.bt(p));console.log(await w.lista(p));await w.foto(p,'82-sinsenal3');
await w.toca(p,'[data-o=ver][data-k=todas]');await w.dormir(700);await w.foto(p,'83-todas-sinsenal');await w.toca(p,'[data-o=ver][data-k=mias]');
await p.context().setOffline(false);await w.espera(async()=>/picked_up\/on_board picked_up/.test(await st()),25000);t('vuelve la señal: las dos quedaron a bordo',/^picked_up\/on_board picked_up\/on_board/.test(await st()),await st());
await w.dormir(600);await w.foto(p,'84-volvio');console.log(await w.lista(p));
// se cierra la app y se abre otra vez en plena vuelta
await p.reload();await p.waitForSelector('.opx .o-gb',{timeout:15000});await w.dormir(1200);t('al reabrir la app sigue donde iba',/Llegué donde Juan/.test(await w.bt(p)),await w.bt(p));await w.foto(p,'85-reabre');
cuenta();await w.fin();
