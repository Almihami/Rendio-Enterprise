// 27-dic, 5:33 p. m.: un conductor marcó de corrido (ya las llevaba en el carro) con mala señal. La base recibió «a bordo» ANTES que «llegué»
// de una, y de la otra nunca le llegó el «a bordo». Las marcas tienen que llegar todas y en el orden en que se tocan.
import {dia,t,cuenta} from './dia.mjs';
const w=await dia(),p=await w.abre(w.luis);
const st=()=>w.q('select s.status,r.status_h2a h,s.actual_arrival_at<=s.actual_pickup_at ok from route_stops s join reservations r on r.id=s.reservation_id where route_assignment_id=$1 order by stop_order',[w.v1.ra]);
// señal mala: cada marca tarda 1,5 s y la primera vez que manda «en camino» se cae
await p.evaluate(()=>{const o=sb.rpc.bind(sb);let cae=1;window.__o=[];sb.rpc=(f,a)=>/^driver_(set_reservation_status|board_with_code|route_started)$/.test(f)?(async()=>{await new Promise(z=>setTimeout(z,1500));const n=f.replace('driver_','')+' '+(a.p_status||(a.p_sin_codigo?'sin código':a.p_code)||'');
 if(a.p_status==='en_route'&&cae){cae=0;window.__o.push(n+' ✗');return {data:null,error:{message:'TypeError: Failed to fetch',details:'',code:''}}}window.__o.push(n);return o(f,a)})():o(f,a)});
const paso=async()=>{await w.gran(p);await w.dormir(350);const c=p.locator('[data-rt=arrive-force]');if(await c.count())await c.first().click();await w.dormir(250);await w.toca(p,'[data-o=sin]');await w.dormir(300)};
await w.gran(p);await w.dormir(300);await paso();await paso();await paso();await w.foto(p,'230-de-corrido');console.log('botón:',await w.bt(p));
await w.dormir(9000);await p.evaluate(()=>window.dispatchEvent(new Event('online')));await w.espera(async()=>(await st()).every(x=>x.status==='picked_up'),14000);
const f=await st();console.log((await p.evaluate(()=>window.__o)).join(' → '));
t('las tres quedaron a bordo en la base',f.length===3&&f.every(x=>x.status==='picked_up'&&x.h==='on_board'),f);t('cada quien: primero «llegué» y después «a bordo»',f.every(x=>x.ok),f);
// con mala señal, un código malo lo sigue contestando la base
cuenta();await w.fin();
