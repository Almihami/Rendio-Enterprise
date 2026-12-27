// Chat, vuelos, novedad, SOS y las pantallas de «Más», a 320 px y de noche.
import {dia,t,cuenta} from './dia.mjs';
const w=await dia({ahora:'2026-12-23T04:46:00-05:00'}),p=await w.abre(w.luis,{ancho:320,alto:568});
const ancho=async(n)=>{const x=await p.evaluate(()=>{const W=innerWidth,m=[];document.querySelectorAll('.opx *, #rt-sheet-host *, #shift-wizard:not(.hidden) *').forEach(e=>{const r=e.getBoundingClientRect();if(r.width&&r.height&&(r.right>W+1||r.left<-1)&&!e.closest('.leaflet-container,.o-cq,.o-ra,.ct-qr')&&getComputedStyle(e).position!=='absolute')m.push(e.tagName+'.'+e.className+' '+Math.round(r.left)+'–'+Math.round(r.right))});return{s:document.documentElement.scrollWidth,m:m.slice(0,4)}});t('320 px sin salirse: '+n,x.s<=320&&!x.m.length,x)};
await w.foto(p,'110-320');await ancho('ruta');
await w.toca(p,'.opx .o-pie [data-o=mapa]');await w.dormir(900);await w.foto(p,'111-320mapa');await ancho('mapa');await w.toca(p,'.opx .o-pie [data-o=mapa]');
await w.toca(p,'.opx .o-pie [data-o=nov]');await w.dormir(900);await w.foto(p,'112-320nov');await ancho('novedad');console.log(await p.evaluate(()=>document.querySelector('#rt-sheet-host').innerText.replace(/\n+/g,' | ')));await p.keyboard.press('Escape');await w.dormir(500);
if(await p.evaluate(()=>document.querySelector('#rt-sheet-host').innerHTML!=='')){await p.evaluate(()=>DriverRutas._m.closeSheet&&DriverRutas._m.closeSheet());await w.dormir(500)}
await w.toca(p,'.opx .o-pie [data-o=soltar]');await w.dormir(1300);await w.foto(p,'113-320soltar');await ancho('soltar');await p.evaluate(()=>DriverRutas._m.closeSheet());await w.dormir(500);
await w.toca(p,'[data-o=tab][data-k=vuelos]');await w.dormir(900);await w.foto(p,'114-320vuelos');await ancho('vuelos');console.log(await w.lista(p));
await w.toca(p,'[data-o=tab][data-k=chat]');await w.dormir(900);await w.foto(p,'115-320chat');await ancho('chat');
const ta=p.locator('.opx input[type=text], .opx textarea').first();if(await ta.count()){await ta.fill('Voy saliendo de Rionegro');await p.keyboard.press('Enter');await w.dormir(1200);await w.foto(p,'116-320chat2');t('el mensaje quedó',/Voy saliendo/.test(await w.lista(p)),await w.lista(p));console.log('chat en base',await w.q('select body from shift_messages').catch(e=>e.message))}else console.log('sin casilla');
await w.toca(p,'[data-o=ver][data-k=todas]').catch(()=>{});
await w.toca(p,'[data-o=tab][data-k=ruta]');await w.gran(p);await w.dormir(1200);await w.foto(p,'117-320camino');await ancho('en camino');
await p.context().setGeolocation({latitude:6.158,longitude:-75.368,accuracy:10});await w.dormir(9000);await w.gran(p);await w.dormir(1200);await w.foto(p,'118-320puerta');await ancho('en la puerta');
await w.toca(p,'[data-o=tab][data-k=mas]');await w.dormir(500);await w.foto(p,'119-320mas');await ancho('más');
for(const k of ['Disponibilidad','Mi horario','Solicitudes','Mis horas','Perfil']){await p.locator('.opx button',{hasText:k}).first().click();await w.dormir(1200);const v=await p.evaluate(()=>({tx:document.body.innerText.replace(/\n+/g,' | ').slice(0,160),nav:!!document.querySelector('.o-nav')&&document.querySelector('.o-nav').getBoundingClientRect().height>0}));await w.foto(p,'12-'+k.replace(' ','').toLowerCase());console.log(k,JSON.stringify(v));t(k+': el menú del turno sigue',v.nav);{const c=await p.evaluate(()=>{const e=document.elementsFromPoint(160,220);return e.length});const im=await p.screenshot({clip:{x:0,y:60,width:320,height:400}});t(k+': se ve el contenido',im.length>9000,im.length)}await w.toca(p,'[data-o=tab][data-k=mas]');await w.dormir(500)}
await w.toca(p,'[data-o=tab][data-k=ruta]');await w.dormir(500);t('vuelve a donde iba',/Código de Alicia/.test(await w.bt(p)),await w.bt(p));
await p.locator('.opx',{hasText:'SOS'}).locator('button',{hasText:'SOS'}).first().click();await w.dormir(900);await w.foto(p,'125-sos');await ancho('SOS');
cuenta();await w.fin();
