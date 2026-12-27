// Tema oscuro (el que lo tenga puesto en Perfil): todas las pantallas se leen.
import {dia,t,cuenta} from './dia.mjs';
const w=await dia(),p=await w.pagina(w.luis,{antes:()=>localStorage.setItem('rendio.driver.theme','dark')}).catch(()=>null);
await p.evaluate(()=>localStorage.setItem('rendio.driver.theme','dark'));await p.reload();await p.waitForSelector('.opx .o-gb',{timeout:20000});await w.dormir(1200);await w.foto(p,'170-oscuro-sigue');
const bajo=()=>p.evaluate(()=>{const L=(c)=>{const m=c.match(/[\d.]+/g).map(Number),f=(x)=>{x/=255;return x<=.03928?x/12.92:((x+.055)/1.055)**2.4};return{l:.2126*f(m[0])+.7152*f(m[1])+.0722*f(m[2]),a:m[3]===undefined?1:m[3]}},R=[];
 const r=document.querySelector('.opx'),h=document.querySelector('#rt-sheet-host');[r,h].filter(Boolean).forEach(x=>x.querySelectorAll('*').forEach(e=>{const tx=[...e.childNodes].filter(n=>n.nodeType===3&&n.textContent.trim()).map(n=>n.textContent.trim()).join(' ');if(!tx||!e.offsetParent)return;const b=e.getBoundingClientRect();if(b.width<2||b.height<2)return;const c=getComputedStyle(e);if(Number(c.opacity)<.2)return;let q=e,bg=null;while(q){const s=getComputedStyle(q);if(s.backgroundImage!=='none'){bg=null;break}const k=L(s.backgroundColor);if(k.a>.9){bg=k.l;break}q=q.parentElement}if(bg==null)return;const f=L(c.color).l,ra=(Math.max(f,bg)+.05)/(Math.min(f,bg)+.05);if(ra<3)R.push(tx.slice(0,30)+' '+ra.toFixed(1))}));return [...new Set(R)]});
const ve=async(n)=>{const x=await bajo();t(n+': se lee todo',!x.length,x)};
await ve('sigue');await w.toca(p,'[data-o=ver][data-k=todas]');await w.dormir(600);await w.toca(p,`.o-w[data-aid="${w.l1.ra}"]`);await w.dormir(600);await w.foto(p,'171-oscuro-todas');await ve('todas');
await w.toca(p,'[data-o=ver][data-k=mias]');await w.toca(p,'.o-pie [data-o=soltar]');await w.dormir(1200);await w.foto(p,'172-oscuro-soltar');await ve('soltar');await w.toca(p,'[data-o=cie]');await w.dormir(500);
await w.gran(p);await w.dormir(1300);await w.gran(p);await w.dormir(1000);await w.toca(p,'[data-rt=arrive-force]',2500).catch(()=>{});await w.dormir(1200);await w.foto(p,'173-oscuro-codigo');await ve('código');
for(const k of ['vuelos','chat','mas']){await w.toca(p,`[data-o=tab][data-k=${k}]`);await w.dormir(900);await w.foto(p,'174-oscuro-'+k);await ve(k)}
cuenta();await w.fin();
