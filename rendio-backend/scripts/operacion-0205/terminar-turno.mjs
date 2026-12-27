// Terminar turno: con vuelta en curso no deja, después sí; km, y queda cerrado.
import {dia,t,cuenta} from './dia.mjs';
const w=await dia(),p=await w.abre(w.luis);
await w.toca(p,'[data-o=tab][data-k=mas]');await w.dormir(700);await w.foto(p,'90-mas');console.log(await w.lista(p));
await w.toca(p,'[data-o=tab][data-k=ruta]');await w.gran(p);await w.dormir(9000);
await w.toca(p,'[data-o=tab][data-k=mas]');await w.dormir(500);await p.locator('.opx',{hasText:'Terminar turno'}).locator('button',{hasText:'Terminar turno'}).first().click();await w.dormir(900);await w.foto(p,'91-nocierra');console.log('aviso:',await w.av(p),'| hoja:',await p.evaluate(()=>document.querySelector('#rt-sheet-host')?.innerText.replace(/\n+/g,' | ')));
t('con vuelta en curso no abre el cierre',await p.evaluate(()=>document.querySelector('#shift-wizard').classList.contains('hidden')));
await w.dormir(300);await p.evaluate(()=>{const b=document.querySelector('#rt-sheet-host [data-rt=sheet-close]');if(b)b.click()});await w.dormir(500);
await w.q("update route_stops set status='delivered' where route_assignment_id in ($1,$2)",[w.v1.ra,w.v2.ra]);await w.q("update route_assignments set status='completed' where id in ($1,$2)",[w.v1.ra,w.v2.ra]).catch(e=>console.log('ra',e.message));
await p.reload();await p.waitForSelector('.opx .o-gb',{timeout:15000});await w.dormir(1500);t('sin vueltas: el botón grande es Terminar turno',await w.bt(p)==='Terminar turno',await w.bt(p));await w.foto(p,'92-sinvueltas');
await w.gran(p);await w.dormir(1800);const W='#shift-wizard ';await w.foto(p,'93-cierre');
console.log('cierre:',(await p.locator('#shift-wizard').innerText()).replace(/\n+/g,' | ').slice(0,900));
console.log(await p.evaluate(()=>[...document.querySelectorAll('#shift-wizard input,#shift-wizard button,#shift-wizard textarea')].map(e=>e.tagName+'#'+e.id+' '+(e.textContent||e.placeholder||'').trim().slice(0,30))));
cuenta();await w.fin();
