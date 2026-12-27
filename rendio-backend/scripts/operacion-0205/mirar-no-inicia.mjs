// 27-dic, 5:23 p. m.: un conductor abrió la vuelta de la noche para mirarla, el botón grande se pasó a esa y la inició en vez de la que tocaba.
// Mirar otra vuelta ya no cambia el botón; para eso está «Hacer esta primero».
import {dia,t,cuenta} from './dia.mjs';
const w=await dia(),p=await w.abre(w.luis);
const ini=async(ra)=>(await w.one("select count(*)::int n from notification_outbox where dedupe_key like 'ini:'||$1||':%' and dedupe_key not like '%deshecho%'",[ra])).n;
const v2=`.o-v[data-aid="${w.v2.ra}"]`,abre2=async()=>{await w.toca(p,`.o-w[data-aid="${w.v2.ra}"]`);await w.dormir(600)};
t('arranca en la que sigue',await w.bt(p)==='Iniciar la de las 04:50',await w.bt(p));
await abre2();await w.foto(p,'220-mirar');
t('mirar la de las 07:00 no cambia el botón',await w.bt(p)==='Iniciar la de las 04:50',await w.bt(p));
t('la que miro se puede cerrar',await p.locator(v2+' .o-cer').count()===1);
t('sigue estando «Hacer esta primero»',await p.locator(v2+' [data-o=elige]').count()===1);
await w.toca(p,v2+' .o-cer');await w.dormir(500);t('se cierra',await p.locator(v2).count()===0);
await abre2();await w.gran(p);await w.dormir(9500);
t('con la otra abierta, inicia la que toca',await ini(w.v1.ra)>0&&await ini(w.v2.ra)===0&&/Alicia/.test(await w.bt(p)),await w.bt(p));await w.foto(p,'221-la-que-toca');
await w.toca(p,'.o-pie [data-o=soltar]');await w.dormir(1200);await w.toca(p,'[data-o=error]');await w.dormir(1800);
await abre2();await w.toca(p,v2+' [data-o=elige]');await w.dormir(600);
t('«Hacer esta primero» sí lo cambia',await w.bt(p)==='Iniciar la de las 07:00',await w.bt(p));
await w.gran(p);await w.dormir(9500);t('y esa es la que inicia',await ini(w.v2.ra)>0&&/Fabio/.test(await w.bt(p)),await w.bt(p));
cuenta();await w.fin();
