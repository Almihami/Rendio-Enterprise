// El caso del 27-dic: se publicó el día y las salidas quedaron sin conductor (borrador). Los conductores las ven en «Todas» y las toman.
import {dia,t,cuenta} from './dia.mjs';
const w=await dia({ahora:'2026-12-23T03:40:00-05:00'}),borr=(x)=>w.q("update route_assignments set driver_profile_id=null, vehicle_id=null, status='draft' where id=$1",[x]);
for(const v of [w.v1.ra,w.v2.ra])await borr(v);
const pub=(si)=>w.q(si?"insert into route_published_days(organization_id,day,source) select id,'2026-12-23','tablero' from organizations on conflict do nothing":"delete from route_published_days");
await pub(false);const p=await w.abre(w.carlos);const todas=async()=>{await p.evaluate(async()=>{await DriverOp._t.trae();DriverOp.paint()});await w.dormir(700);return w.lista(p)};
await w.toca(p,'[data-o=ver][data-k=todas]');await w.dormir(600);t('sin publicar no se ven (el jefe la está armando)',!/Alicia|Fabio/.test(await todas()),await todas());
await pub(true);const l=await todas();await w.foto(p,'180-sin-conductor');t('publicado: salen las dos en «Todas»',/Alicia/.test(l)&&/Fabio/.test(l)&&/Sin conductor/i.test(l),l);
await p.locator('.opx [data-o=ab]',{hasText:'Fabio'}).first().click();await w.dormir(900);await w.foto(p,'181-la-hago-yo');t('ofrece «La hago yo»',await p.locator('[data-o=tomo]').count()>0,await w.lista(p));await w.toca(p,'[data-o=tomo]');await w.dormir(2500);
const r=(await w.q('select status s,driver_profile_id d,vehicle_id v from route_assignments where id=$1',[w.v2.ra]))[0];t('la toma: queda suya, publicada y con su carro',r.s==='planned'&&r.d===w.carlos.dp&&!!r.v,r);
await w.toca(p,'[data-o=ver][data-k=mias]').catch(()=>{});await w.dormir(900);await w.foto(p,'182-ya-es-mia');t('le aparece en «Mis vueltas»',/Fabio/.test(await w.lista(p)),await w.lista(p));
cuenta();await w.fin();
