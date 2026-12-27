// Quien aplazó la inspección: se ve en la operación, y al terminar el turno se la pide primero.
import {dia,t,cuenta} from './dia.mjs';
const w=await dia(),sh=(await w.one('select id from shifts where driver_id=$1 order by start_at desc limit 1',[w.luis.dp])).id;
await w.q('update route_assignments set driver_profile_id=null, vehicle_id=null where id in ($1,$2)',[w.v1.ra,w.v2.ra]);
// 1 · aplazada, con plazo que se venció
await w.q("update shifts set inspection_due_at='2026-12-23T04:00:00-05:00', inspection_at_close=false where id=$1",[sh]);
const p=await w.abre(w.luis);await w.dormir(1500);await w.foto(p,'240-insp-vencida');const l=await w.lista(p);t('vencida: se ve en la Ruta con «hazla ya»',/Hacer la inspección/.test(l)&&/hazla ya/.test(l),l);
// 2 · aplazada para el cierre
await w.q("update shifts set inspection_at_close=true where id=$1",[sh]);await p.reload();await p.waitForSelector('.opx .o-gb',{timeout:15000});await w.dormir(1500);
t('el botón grande es Terminar turno',await w.bt(p)==='Terminar turno',await w.bt(p));
await w.toca(p,'[data-o=tab][data-k=mas]');await w.dormir(600);const m=await w.lista(p);t('en «Más» dice que se la pide al terminar',/Te la pedimos al terminar el turno/.test(m),m);
await w.toca(p,'[data-o=tab][data-k=ruta]');await w.dormir(400);await w.gran(p);await w.dormir(1800);await w.foto(p,'241-insp-cierre');
const x=(await p.evaluate(()=>[...document.querySelectorAll('#shift-wizard,.op-lista,#rt-sheet-host')].map(e=>e.innerText).join(' | ').replace(/\n+/g,' | ')));console.log('al terminar:',x.slice(0,500));
t('al terminar pide primero la inspección',/[Ii]nspecci|Revisión/.test(x)&&!/Confirmar cierre/.test(x),x.slice(0,300));
t('el turno sigue abierto',(await w.one('select status from shifts where id=$1',[sh])).status==='active');
cuenta();await w.fin();
