import {mundo} from './mundo.mjs';
// El miércoles de las láminas: Luis en turno (carro 1), Carlos y Dani también.
export async function dia(o={}){
 const w=await mundo({ahora:'2026-12-23T04:46:00-05:00',...o}),{cei,bos,ori,car,mar,lla}=w.L;
 w.luis=await w.conductor('Luis Prueba','1',{turno:o.sinturno?undefined:-20});w.carlos=await w.conductor('Carlos Ríos','2',{turno:-20});w.dani=await w.conductor('Dani Mora','3',{turno:-20});
 await w.horario([w.luis,w.carlos,w.dani]);
 w.v1=await w.vuelta({sal:'04:50',de:w.luis,deben:'05:30',gente:[{nombre:'Alicia Uno',en:cei,casa:'torre 2 apto 804',hora:'05:40',eta:'04:50',codigo:'42'},{nombre:'Luz Dos',en:bos,casa:'casa 14',hora:'05:45',eta:'05:00',codigo:'17',maletas:2,nota:'Timbre dañado, escríbeme al llegar'},{nombre:'Juan Tres',en:ori,hora:'05:40',eta:'05:10',codigo:'33'}]});
 w.v2=await w.vuelta({sal:'07:00',de:w.luis,deben:'07:55',gente:[{nombre:'Fabio Cuatro',en:car,casa:'casa 8',hora:'08:05',eta:'07:00',codigo:'55'}]});
 w.l1=await w.vuelta({lle:'06:40',gente:[{nombre:'Ana Cinco',en:mar,hora:'06:02',vuelo:'AV8520',codigo:'11'},{nombre:'Bea Seis',en:cei,hora:'06:10',vuelo:'AV9314',codigo:'12'}]});
 w.c1=await w.vuelta({sal:'04:30',de:w.carlos,deben:'05:15',gente:[{nombre:'Mario Siete',en:lla,hora:'05:25',eta:'04:30',codigo:'13'},{nombre:'Nora Ocho',en:mar,hora:'05:25',eta:'04:45',codigo:'14'}]});
 w.c2=await w.vuelta({lle:'08:20',de:w.carlos,gente:[{nombre:'Dora Nueve',en:lla,hora:'07:50',vuelo:'JA5563',codigo:'15'},{sincuenta:'Tito Visita',en:mar}]});
 await w.vuelo('AV8520','06:02');await w.vuelo('AV9314','06:10',{nueva:'06:25',tarde:15});await w.vuelo('JA5563','07:50');
 w.abre=async(c,x)=>{const p=await w.pagina(c,x);await p.waitForSelector('.opx .o-gb, .opx .o-cof',{timeout:20000}).catch(()=>console.log(c.nombre,'no abrió la operación'));await w.dormir(900);return p};
 w.gran=(p)=>w.toca(p,'.opx .o-pie .o-gb');
 w.av=(p)=>p.evaluate(()=>{const e=document.querySelector('#rt-toast-host');return e?e.innerText.replace(/\n+/g,' | '):''});
 w.cod=async(p,c)=>{await p.locator('.opx .o-cod').fill(c)};
 return w;
}
let ok=0,mal=0;export const t=(n,c,d)=>{c?ok++:mal++;console.log(`  ${c?'✓':'✗'} ${n}${!c&&d!==undefined?' → '+JSON.stringify(d):''}`)};export const cuenta=()=>console.log(ok+' bien, '+mal+' mal');
