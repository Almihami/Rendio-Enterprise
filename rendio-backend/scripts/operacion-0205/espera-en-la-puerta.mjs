// El tiempo de espera (5 min de Ajustes) se ve grande al llegar a la casa, sigue si se cierra la app y dice cuándo se cumplió.
import {dia,t,cuenta} from './dia.mjs';
const w=await dia();await w.q("update route_stops set guest_name='Tito Visita',reservation_id=null where route_assignment_id=$1 and stop_order=2",[w.v1.ra]).catch((e)=>console.log('sin invitado:',e.message));
const p=await w.abre(w.luis),ve=()=>p.evaluate(()=>{const e=document.querySelector('.opx .o-esp');if(!e)return null;const r=e.getBoundingClientRect(),b=e.querySelector('.o-aro>b').textContent;return{b,s:b.split(':').reduce((a,x)=>a*60+Number(x),0),t:e.querySelector('.o-est').innerText.replace(/\n/g,' | '),ya:e.classList.contains('ya'),off:Number(e.querySelector('.o-arp').style.strokeDashoffset),v:r.width>200&&r.top>0&&r.bottom<innerHeight,cab:e.scrollWidth<=e.clientWidth}});
const punto=async(a,b)=>{await p.context().setGeolocation({latitude:a,longitude:b,accuracy:10});await w.dormir(1500)};
t('antes de iniciar no hay reloj',!(await ve()));
await w.gran(p);await w.dormir(9000);t('en camino no hay reloj',!(await ve()));
await punto(6.158,-75.368);await w.gran(p);await w.dormir(1200);const a=await ve();await w.foto(p,'190-espera');
t('al llegar sale en 5 minutos, a la vista',!!a&&a.v&&a.cab&&a.s<=300&&a.s>=294&&/Tiempo de espera \| Alicia ve este mismo reloj/.test(a.t),a);
await w.dormir(3200);const b=await ve();t('baja cada segundo',b.s<=a.s-3&&b.s>=a.s-6&&b.off>a.off,[a,b]);
t('el número pequeño dice lo mismo',await p.evaluate(()=>{const x=document.querySelector('.o-rj').textContent,y=document.querySelector('.o-aro>b').textContent;return x===y}));
await w.toca(p,'[data-o=no]');await w.dormir(500);t('antes de tiempo no deja marcar «No se presentó»',/Espera \d:\d\d más/.test(await w.av(p)),await w.av(p));
await w.pasan(2);await w.dormir(1300);const c=await ve();t('a los 2 minutos van menos de 3',c.s<180&&c.s>160,c);await w.foto(p,'191-espera-3');
await p.reload();await p.waitForSelector('.opx .o-cof',{timeout:20000});await w.pasan(0);await w.dormir(1500);const d=await ve();t('si cierra y vuelve a abrir, sigue donde iba',!!d&&d.s<180&&d.s>140,d);
await w.pasan(3);await w.dormir(1300);const e=await ve();await w.foto(p,'192-espera-cumplida');t('a los 5: cumplida, en verde, y dice qué hacer',e.ya&&/Espera cumplida \| Si Alicia no sale, marca «No se presentó»/.test(e.t),e);
await w.toca(p,'[data-o=no]');await w.dormir(700);t('ahora sí abre «No se presentó»',await p.locator('[data-rt=noshow-yes]').count()>0);await w.toca(p,'[data-rt=sheet-close]');await w.dormir(500);
await w.cod(p,'42');await w.dormir(1500);t('a bordo: se quita',!(await ve()),await ve());
await punto(6.166,-75.372);await w.gran(p);await w.dormir(1200);const f=await ve();await w.foto(p,'193-espera-otra');t('en la siguiente casa arranca de nuevo',!!f&&f.s>=290,f);console.log('  segunda parada:',f&&f.t);
cuenta();await w.fin();
