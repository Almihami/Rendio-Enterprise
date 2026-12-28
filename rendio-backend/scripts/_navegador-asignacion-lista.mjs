// Asignación «en lista» (admin-asignacion-lista.js) en la app REAL, con Chrome, en
// 1440×900 y en 390×844 con el dedo. Día inventado, sin sesión y sin red: los guardados
// son dobles que se anotan en window.__c.
//   cd rendio-backend && node scripts/_navegador-asignacion-lista.mjs [carpeta de capturas]
// NO cubre: la base real (permisos, RPC), los avisos al teléfono, el fondo del mapa
// (los mosaicos se piden a internet y aquí no hay), ni un iPhone/Android de verdad.
import { mkdirSync } from 'node:fs';
import { servidor, navegador, abrir, terminar } from './_asignacion-lista-montaje.mjs';
const PORT = 5821, FOTOS = process.argv[2] || '';
if (FOTOS) mkdirSync(FOTOS, { recursive: true });
let ok = 0, mal = 0; const paginas = [];
const t = (n, c, d) => { if (c) ok++; else mal++; console.log((c ? '  ✓ ' : '  ✗ ') + n + (c || d === undefined ? '' : ' → ' + JSON.stringify(d))); };
const srv = await servidor(PORT), b = await navegador();
const nueva = async (o) => { const p = await abrir(b, PORT, o); paginas.push(p); return p; };
const foto = (p, n) => (FOTOS ? p.screenshot({ path: `${FOTOS}/${n}.png` }) : null);
const v = (p, quien) => p.locator('.al-v', { hasText: quien }).first();
const c = (p) => p.evaluate(() => window.__c.slice());
const limpia = (p) => p.evaluate(() => { window.__c.length = 0; });
const aviso = (p) => p.evaluate(() => { const e = document.querySelector('#rv2-toast'); return e && !e.hidden ? e.innerText.replace(/\s+/g, ' ') : ''; });
const deQuien = (p, quien) => p.evaluate((q) => { const f = [...document.querySelectorAll('.al-v')].find((x) => x.innerText.includes(q)); return f ? [...f.querySelectorAll('.al-nl b')].map((x) => x.textContent) : null; }, quien);
const cab = (p) => p.locator('.al-det .al-in > .al-hr').innerText();
const J = JSON.stringify;
const seccion = async (n, f) => { console.log('\n' + n); try { await f(); } catch (e) { t('la sección termina', false, String(e.message).split('\n').slice(0, 5).join(' | ')); } };
// Arrastra con el mouse a alguien sobre la tarjeta de otro; `soltar` puede ser false o 'Escape'.
async function arrastra(p, quien, sobre, soltar = true, nombreFoto) {
  await p.locator('.al-pe', { hasText: quien }).first().scrollIntoViewIfNeeded();
  const caja = async (l) => l.boundingBox(), a = await caja(p.locator('.al-pe', { hasText: quien }).first());
  await p.mouse.move(a.x + 60, a.y + 16); await p.mouse.down(); await p.mouse.move(a.x + 74, a.y + 22, { steps: 3 });
  let d = await caja(v(p, sobre)); const li = await p.locator('.al-li').boundingBox();
  for (let i = 0; i < 90 && (d.y + 30 < li.y + 45 || d.y + 30 > li.y + li.height - 95); i++) { await p.mouse.move(a.x + 60 + (i % 2), d.y + 30 < li.y + 45 ? li.y + 12 : 870); await p.waitForTimeout(40); d = await caja(v(p, sobre)); }
  await p.mouse.move(a.x + 60, li.y + li.height / 2); await p.waitForTimeout(80); d = await caja(v(p, sobre));   // que la lista deje de correr antes de medir
  await p.mouse.move(d.x + 300, d.y + 28, { steps: 5 }); await p.waitForTimeout(120);
  const et = await p.locator('.al-eti').textContent().catch(() => null), en = await p.evaluate(() => { const x = document.querySelector('.al-en'); return x && x.innerText.replace(/\s+/g, ' ').slice(0, 60); });
  if (nombreFoto) await foto(p, nombreFoto);
  if (soltar === 'Escape') { await p.keyboard.press('Escape'); await p.mouse.up(); } else if (soltar) await p.mouse.up();
  await p.waitForTimeout(350);
  return { et, en };
}

await Promise.all([
seccion('1 · El interruptor', async () => {
  const [a, bb, cc] = await Promise.all([nueva({ lista: false }), nueva({ lista: false, columna: null }), nueva({ lista: false, columna: true, listo: '.al-v' })]);
  const vieja = (p) => p.evaluate(() => !document.querySelector('.al') && !!document.querySelector('#rv2-list .rv2-row') && getComputedStyle(document.querySelector('.rv2-bar')).display !== 'none');
  t('sin la columna: la pantalla de antes, tal cual', await vieja(a));
  t('columna en null: la pantalla de antes, tal cual', await vieja(bb));
  t('columna en true: la lista, sin ?lista=1', await cc.evaluate(() => !!document.querySelector('.al-v') && getComputedStyle(document.querySelector('.rv2-bar')).display === 'none'));
  await cc.evaluate(() => { state.settings.asignacion_lista = false; RendioRutasV2._motor.toast('x'); window.setTab('oper'); window.setTab('routes'); }); await cc.waitForTimeout(500);
  t('si se apaga en caliente, vuelve la de antes con todas sus piezas', await cc.evaluate(() => { document.querySelector('#rv2-q').dispatchEvent(new Event('input', { bubbles: true })); return !document.querySelector('.al') && !!document.querySelector('.rv2-bar #rv2-q') && !!document.querySelector('.rv2-bar #rv2-reopt') && !!document.querySelector('#rv2-summary #rv2-avisos'); }));
}),

seccion('2 · Ver la lista (computador)', async () => {
  const p = await nueva({});
  await foto(p, '1-lista-computador');
  const f = await p.evaluate(() => [...document.querySelectorAll('.al-li .al-v')].map((x) => ({ h: x.querySelector('.al-hr').textContent, n: x.querySelectorAll('.al-pe').length, b: [...x.querySelectorAll('.al-tr3 > button')].map((y) => y.textContent), sv: x.classList.contains('al-sinv'), t: x.innerText.replace(/\s+/g, ' ') })));
  t('una tarjeta por vuelta, de todas las clases (11 vivas + 2 sin vuelta)', f.length === 13, f.length);
  t('en orden de hora', J(f.map((x) => x.h.slice(0, 5))) === J(f.map((x) => x.h.slice(0, 5)).sort()), f.map((x) => x.h));
  t('los 3 botones en TODAS las vueltas', f.filter((x) => !x.sv).every((x) => x.b.length === 3 && x.b[0] === 'Cambiar hora' && /^(Asignar|Cambiar) conductor$/.test(x.b[1]) && x.b[2] === 'Delegar'), f.map((x) => x.b));
  t('salida: hora, barrio y presentación de cada quien', /06:55 Daniela Cano Piedemonte Pres\. 07:40 07:05 Sergio Molina/.test(f.map((x) => x.t).join('|')));
  t('llegada: hora del vuelo, vuelo y barrio', /16:00 Tomás Arias AV9420 · Guayacanes/.test(f.map((x) => x.t).join('|')));
  t('en rojo quien llega tarde', await v(p, 'Camila Ortiz').locator('.al-pe.al-ro').count() === 2);
  t('delegada, para tomar, la del sistema y la pegada, dicho en su tarjeta', /Delegada Óscar Peña/.test(f.map((x) => x.t).join('|')) && /Iván Soto.*Para tomar/.test(f.map((x) => x.t).join('|')) && /Del sistema/.test(f.map((x) => x.t).join('|')) && /Ruta pegada/.test(f.map((x) => x.t).join('|')));
  t('nada se sale de lado', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('.al-li').scrollWidth <= document.querySelector('.al-li').clientWidth));
  t('las terminadas van plegadas y se abren', await p.getByRole('button', { name: /1 vuelta terminada/ }).click().then(() => p.locator('.al-v', { hasText: 'Laura Gómez' }).count()) === 1);
  t('la terminada no se arrastra ni tiene botones', await v(p, 'Laura Gómez').locator('.al-tr3, .al-gr').count() === 0);
  await p.locator('#rv2-q').fill('camila'); await p.waitForTimeout(400);
  t('buscar deja solo la suya', await p.locator('.al-li .al-v').count() === 1); await p.locator('#rv2-q').fill(''); await p.waitForTimeout(400);
  await p.getByRole('button', { name: 'Más', exact: true }).click();
  const m = await p.locator('.al-mas').innerText();
  t('en «Más» sigue todo lo demás', ['Excel del día', 'Re-optimizar', 'Repartir los conductores', 'Quitar la ruta pegada', 'Avisos', 'Conductores'].every((x) => m.includes(x)), m.replace(/\s+/g, ' '));
  await p.locator('.al-mas .rv2-avbar').click(); t('los Avisos se abren ahí', await p.locator('.al-mas .rv2-al li').count() >= 2);
}),

seccion('3 · Arrastrar (mouse)', async () => {
  const p = await nueva({});
  let r = await arrastra(p, 'Camila Ortiz', 'Daniela Cano', false, '2-arrastrando');
  t('mientras se arrastra dice cuánto llegaría tarde', /^(Puesto \d · )?Camila llegaría .+ tarde$/.test(r.et || ''), r);
  t('las que no la pueden recibir se apagan', await v(p, 'Natalia Duque').evaluate((x) => x.classList.contains('al-nop')));
  await p.keyboard.press('Escape'); await p.mouse.up(); await p.waitForTimeout(200);
  t('Escape la suelta donde estaba', J(await deQuien(p, 'Camila Ortiz')) === J(['Camila Ortiz', 'José Ñáñez']) && await p.locator('.al-gho').count() === 0);
  r = await arrastra(p, 'Camila Ortiz', 'Valentina Ríos');
  t('donde sí alcanza lo dice en verde', /^(Puesto \d · )?Camila alcanza · recogida \d\d:\d\d$/.test(r.et || ''), r);
  t('al soltar queda en la otra vuelta', (await deQuien(p, 'Valentina Ríos')).includes('Camila Ortiz'), await deQuien(p, 'Valentina Ríos'));
  t('no se guarda nada en la base (sale al publicar)', (await c(p)).length === 0, await c(p));
  t('con «Deshacer»', /Deshacer/.test(await aviso(p)), await aviso(p));
  await p.locator('#rv2-toast button').click(); await p.waitForTimeout(250);
  t('Deshacer la devuelve', J(await deQuien(p, 'Camila Ortiz')) === J(['Camila Ortiz', 'José Ñáñez']));
  await arrastra(p, 'Manuela Franco', 'Mateo Zapata');
  t('quien no tenía vuelta entra a una', (await deQuien(p, 'Mateo Zapata')).includes('Manuela Franco') && await p.locator('.al-sinv').count() === 1, await deQuien(p, 'Mateo Zapata'));
  t('soltar no abre el detalle de otra cosa ni deja nada colgado', await p.locator('.al-gho, .al-si, .al-nop, .al-sale').count() === 0);
  const q = await nueva({});
  r = await arrastra(q, 'Elena Mejía', 'Tomás Arias');
  t('de la que armó el sistema a una del tablero: se guarda ya, con lo de siempre', J((await c(q)).map((x) => x.slice(0, 3))) === J([['pasar', 'res-Q', 'ra-9']]), [r, await c(q)]);
  await q.waitForFunction(() => /Deshacer/.test(document.querySelector('#rv2-toast').innerText), null, { timeout: 8000 }).catch(() => {});
  t('y también se puede deshacer', /Deshacer/.test(await aviso(q)), await aviso(q));
  await limpia(q); await q.locator('#rv2-toast button').click(); await q.waitForTimeout(400);
  t('Deshacer la devuelve por el mismo camino', J((await c(q)).map((x) => x.slice(0, 3))) === J([['pasar', 'res-Q', 'ra-sis']]), await c(q));
}),

seccion('4 · Los 3 botones, en la tarjeta', async () => {
  const p = await nueva({});
  const boton = (q, n) => v(p, q).getByRole('button', { name: n, exact: true });
  await boton('Daniela Cano', 'Cambiar hora').click();
  await v(p, 'Daniela Cano').getByRole('button', { name: '5 minutos antes: Daniela' }).click();
  t('mover la primera corre a los demás', J(await v(p, 'Daniela Cano').locator('.al-st input').evaluateAll((x) => x.map((y) => y.value))) === J(['06:50', '07:00']));
  t('dice cómo queda antes de guardar', /^Llegan a JMC \d\d:\d\d, a tiempo$/.test(await v(p, 'Daniela Cano').locator('.al-pr').innerText()));
  await v(p, 'Daniela Cano').locator('.al-st input').nth(1).fill('705'); await v(p, 'Daniela Cano').locator('.al-st input').nth(1).press('Enter'); await p.waitForTimeout(80);
  t('también se escribe', await v(p, 'Daniela Cano').locator('.al-st input').nth(1).inputValue() === '07:05');
  await v(p, 'Daniela Cano').getByRole('button', { name: 'Guardar hora' }).click(); await p.waitForTimeout(250);
  t('tablero: la hora cambia en la lista y no toca la base', await v(p, 'Daniela Cano').locator('.al-hr').innerText() === '06:50' && (await c(p)).length === 0 && /Deshacer/.test(await aviso(p)), await aviso(p));
  await p.locator('#rv2-toast button').click(); await p.waitForTimeout(250);
  t('Deshacer la devuelve', await v(p, 'Daniela Cano').locator('.al-hr').innerText() === '06:55');
  await boton('Camila Ortiz', 'Cambiar conductor').click();
  t('cada conductor dice si alcanza', (await v(p, 'Camila Ortiz').locator('.al-pan .al-q small').allInnerTexts()).some((x) => /tarde|Choca|Libre|alcanza/.test(x)));
  await v(p, 'Camila Ortiz').locator('.al-pan .al-q', { hasText: 'Luis Arango' }).click();
  t('ya publicada: pide un toque más antes de avisar', (await c(p)).length === 0 && await p.getByRole('button', { name: 'Dársela a Luis y avisar' }).first().isVisible());
  await v(p, 'Camila Ortiz').getByRole('button', { name: 'Solo en la lista' }).click(); await p.waitForTimeout(250);
  t('«Solo en la lista» no toca la base', (await c(p)).length === 0 && /Luis/.test(await v(p, 'Camila Ortiz').locator('.al-dr').innerText()), await c(p));
  await p.locator('#rv2-toast button').click(); await p.waitForTimeout(250);
  // En una suelta (para tomar es del tablero; la pegada y la del sistema se guardan ya).
  await boton('Clara Botero', 'Cambiar hora').click();
  await v(p, 'Clara Botero').getByRole('button', { name: '5 minutos después: Clara' }).click();
  await v(p, 'Clara Botero').getByRole('button', { name: 'Guardar y avisar' }).click(); await p.waitForTimeout(500);
  let x = await c(p);
  t('hora de una suelta: se guarda ya, con sus paradas y su «Deben estar» corridos igual', x.length === 1 && x[0][0] === 'horas' && x[0][1] === 'ra-peg' && x[0][2].stops[0].at === '2026-10-12T18:45:00.000Z' && x[0][2].deadline === '2026-10-12T19:25:00.000Z', x);
  await limpia(p);
  await boton('Clara Botero', 'Asignar conductor').click(); await v(p, 'Clara Botero').locator('.al-pan .al-q').first().click();
  await v(p, 'Clara Botero').getByRole('button', { name: /^Dársela a .+ y avisar$/ }).click(); await p.waitForTimeout(500);
  x = await c(p); t('conductor de una suelta: se guarda ya', x.length === 1 && x[0][0] === 'conductor' && x[0][1] === 'ra-peg' && /^d\d$/.test(x[0][2]), x);
  await limpia(p);
  await boton('Elena Mejía', 'Delegar').click(); await p.waitForTimeout(200);
  await v(p, 'Elena Mejía').locator('.al-pan .al-q', { hasText: 'Wilson Gil' }).click();
  await v(p, 'Elena Mejía').getByRole('button', { name: 'Delegar a Wilson y avisar' }).click(); await p.waitForTimeout(500);
  x = await c(p); t('delegar una suelta a alguien de confianza', J(x[0]) === J(['delegar', 'ra-sis', 'Wilson Gil', '3009990002']), x);
  await limpia(p);
  await boton('Clara Botero', 'Delegar').click(); await p.waitForTimeout(150);
  await v(p, 'Clara Botero').getByLabel('Nombre de quien la hace').fill('Ana Gil'); await v(p, 'Clara Botero').getByRole('button', { name: 'Elegir' }).click(); await p.waitForTimeout(80);
  t('sin teléfono no deja, y lo dice', /Falta el teléfono/.test(await v(p, 'Clara Botero').innerText()) && !(await c(p)).length);
  await v(p, 'Clara Botero').getByLabel('Teléfono').fill('3001234567'); await v(p, 'Clara Botero').getByRole('button', { name: 'Elegir' }).click(); await v(p, 'Clara Botero').getByRole('button', { name: 'Delegar a Ana y avisar' }).click(); await p.waitForTimeout(500);
  x = await c(p); t('delegar a otra persona, escrita a mano', J(x[0]) === J(['delegar', 'ra-peg', 'Ana Gil', '3001234567']), x);
  t('la que va en camino no deja cambiar la hora', await boton('Paula Henao', 'Cambiar hora').isDisabled());
}),

seccion('5 · El mismo detalle desde cualquier tarjeta', async () => {
  const p = await nueva({});
  for (const [q, n, tit] of [['Daniela Cano', 'del tablero', 'Salida 06:55'], ['Elena Mejía', 'la que armó el sistema', 'Llegada 18:10 – 18:20'], ['Iván Soto', 'para tomar', 'Salida 11:55'], ['Felipe Vélez', 'delegada', 'Salida 10:30'], ['Clara Botero', 'pegada', 'Salida 13:40']]) {
    await v(p, q).locator('.al-hr').click(); await p.waitForTimeout(250);
    const d = await p.evaluate(() => { const x = document.querySelector('.al-det'), m = x.querySelector('.rv2-map'); return { tx: x.innerText.replace(/\s+/g, ' '), mapa: !!m.offsetHeight && m.querySelectorAll('.leaflet-marker-icon').length, hoja: !document.querySelector('#rv2-sheet').hidden, nu: x.querySelectorAll('.al-r').length, ds: [...x.querySelectorAll('.al-bt > *')].map((y) => y.textContent) }; });
    t(`${n}: mapa, conductor, hora, delegar, paradas y cancelar`, await cab(p) === tit && d.mapa >= 2 && !d.hoja && ['¿Quién la hace?', 'Cambiar hora', 'Delegar', 'Recorrido', 'Cancelar traslado'].every((z) => d.tx.includes(z)) && d.nu >= 2 && ['Llamar', 'Mover'].every((z) => d.ds.includes(z)), [await cab(p), d]);
  }
  await v(p, 'Camila Ortiz').locator('.al-hr').click();
  await foto(p, '3-detalle-computador');
  await p.getByRole('button', { name: 'Mover a Camila Ortiz' }).click();
  await p.locator('.al-ds button', { hasText: '04:35' }).click(); await p.waitForTimeout(250);
  t('«Mover» hace lo mismo que arrastrar', (await deQuien(p, 'Valentina Ríos')).includes('Camila Ortiz'));
  await p.locator('#rv2-toast button').click(); await p.waitForTimeout(200);
  await v(p, 'Elena Mejía').locator('.al-hr').click();
  t('«Datos» sale en quien tiene cuenta', await p.locator('.al-det').getByRole('button', { name: 'Datos de Elena Mejía' }).count() === 1);
  await p.locator('.al-det').getByRole('button', { name: 'Cancelar traslado' }).click(); await p.waitForTimeout(300);
  t('Cancelar abre la hoja de siempre', await p.locator('#rv2-sheet').isVisible());
}),

seccion('6 · PreRuta → la lista → Publicar', async () => {
  const TXT = '⚠ Falta un carro a las 5:15\n4:30 Valentina Ríos (Solare)\nDebe estar 5:50\n\n5:15 Camila Ortiz (Ébano)\n5:50 José Ñáñez (Cerezos)\nDeben estar 6:20';
  const p = await nueva({ sinPlan: true, prerutas: TXT });
  t('día vacío: lo dice y ofrece la PreRuta', /Todavía no hay vueltas.*9:00 p\. m\. ya está listo/s.test(await p.locator('.al-va').innerText()));
  t('puntico en el botón PreRuta', await p.locator('.al-bp').evaluate((x) => x.classList.contains('al-nu1')));
  await p.locator('.al-bp').click(); await p.waitForTimeout(300);
  t('se abre al lado, no encima', await p.evaluate(() => { const o = document.querySelector('#rwa-ovl'), a = o.getBoundingClientRect(); return !!o.closest('.al-pre') && a.left > innerWidth / 2 && a.width < 400; }));
  await foto(p, 'preruta-computador');
  await p.getByRole('button', { name: /Quitar avisos/ }).click();
  t('se quitan los avisos ⚠ del texto', !/⚠/.test(await p.locator('#rwa-ta').inputValue()));
  await p.locator('#rwa-ta').fill((await p.locator('#rwa-ta').inputValue()).replace('4:30', '4:25'));
  t('WhatsApp lleva el texto como quedó', decodeURIComponent(await p.locator('#rwa-wa').getAttribute('href')).includes('4:25 Valentina'));
  t('Copiar y Abrir WhatsApp están', await p.locator('#rwa-copiar').isEnabled() && await p.locator('#rwa-wa').isVisible());
  await p.getByRole('button', { name: 'Pasar a la lista' }).click(); await p.waitForFunction(() => { const x = document.querySelector('#rv2-sheet [data-rj="publicar"]'); return x && !x.disabled; }, null, { timeout: 8000 }).catch(() => {});
  await foto(p, 'pegar-ruta-computador');
  t('pasa derecho a revisar los nombres, ya leído', await p.locator('#rv2-sheet').isVisible() && await p.locator('#rv2-sheet [data-rj="publicar"]').isEnabled(), await p.locator('#rv2-sheet').innerText().catch(() => ''));
  await p.locator('#rv2-sheet [data-rj="publicar"]').click(); await p.waitForTimeout(1500);
  t('quedan en la lista con las horas del texto', J(await deQuien(p, 'Camila Ortiz')) === J(['Camila Ortiz', 'José Ñáñez']) && (await v(p, 'Valentina Ríos').locator('.al-hr').innerText()) === '04:25', await p.locator('.al-li').innerText());
  t('hasta aquí no se publicó nada', !(await c(p)).some((x) => x[0] === 'publicar'));
  const q = await nueva({});
  await q.locator('.al-bar .al-pu').click(); await q.waitForTimeout(300);
  t('Publicar abre la revisión de siempre', await q.locator('#rv2-sheet').isVisible());
  await foto(q, 'publicar-computador');
  t('con pendientes no deja publicar de una', await q.locator('#rv2-sheet .rv2-sh-foot .rv2-btn--cta').isDisabled());
  await q.locator('#rv2-forceOpen').click(); for (const k of ['#rv2-forceRisk', '#rv2-forceUnr']) if (await q.locator(k).count()) await q.locator(k).check();
  await q.locator('#rv2-doForce').click(); await q.waitForTimeout(1200);
  const x = await c(q); t('y publica el día', x.some((y) => y[0] === 'publicar' && y[1] === '2026-10-12'), x);
  t('después queda en «Publicado»', /^Publicado$/.test(await q.locator('.al-bar .al-pu').innerText()), await q.locator('.al-bar .al-pu').innerText());
}),

seccion('7 · Celular 390×844, con el dedo', async () => {
  const p = await nueva({ ancho: 390, alto: 844, dedo: true });
  await foto(p, '4-celular');
  t('nada se sale de lado', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.al-v, .al-bar, .al-pie')].every((x) => x.getBoundingClientRect().right <= innerWidth + 0.5)));
  t('los 3 botones caben en una línea, de 42 px', await p.evaluate(() => [...document.querySelectorAll('.al-tr3')].every((x) => { const y = [...x.children].map((z) => z.getBoundingClientRect()); return y.every((z) => z.height >= 42 && z.top === y[0].top); })));
  t('«Publicar» siempre a la mano', await p.evaluate(() => { const a = document.querySelector('.al-pie').getBoundingClientRect(); return a.bottom === innerHeight && a.height > 50; }));
  const cdp = await p.context().newCDPSession(p);
  const dedo = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const quien = async (n) => p.locator('.al-pe', { hasText: n }).first().boundingBox();
  // Deslizar la lista empezando sobre una persona: no la arrastra.
  let a = await quien('Camila Ortiz'); const y0 = await p.evaluate(() => document.querySelector('#app-main').scrollTop);
  await dedo('touchStart', a.x + 160, a.y + 20); for (let i = 1; i <= 8; i++) { await dedo('touchMove', a.x + 160, a.y + 20 - i * 22); await p.waitForTimeout(16); }
  const nada = await p.locator('.al-gho').count(); await dedo('touchEnd'); await p.waitForTimeout(500);
  t('deslizar rápido mueve la lista, no a la persona', nada === 0 && (await p.evaluate(() => document.querySelector('#app-main').scrollTop)) > y0 + 60, [nada, y0, await p.evaluate(() => document.querySelector('#app-main').scrollTop)]);
  // Del agarre, al instante.
  await p.evaluate(() => { document.querySelector('#app-main').scrollTop = 0; }); await p.waitForTimeout(200);
  a = await quien('Camila Ortiz'); let d = await v(p, 'Valentina Ríos').boundingBox();
  await dedo('touchStart', a.x + 14, a.y + 22); await p.waitForTimeout(40); await dedo('touchMove', a.x + 20, a.y + 10); for (let i = 1; i <= 6; i++) { await dedo('touchMove', a.x + 30, a.y + (d.y + 70 - a.y) * i / 6); await p.waitForTimeout(20); }
  await p.waitForTimeout(150); const et = await p.locator('.al-eti').textContent().catch(() => null); await foto(p, 'celular-arrastrando');
  t('la etiqueta cabe en la pantalla', await p.evaluate(() => { const r = document.querySelector('.al-eti').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }));
  await dedo('touchEnd'); await p.waitForTimeout(400);
  t('desde el agarre la pasa de vuelta', /alcanza/.test(et || '') && (await deQuien(p, 'Valentina Ríos')).includes('Camila Ortiz'), [et, await deQuien(p, 'Valentina Ríos')]);
  t('el aviso con «Deshacer» no tapa Publicar', await p.evaluate(() => { const e = document.querySelector('#rv2-toast').getBoundingClientRect(), f = document.querySelector('.al-pie').getBoundingClientRect(); return e.bottom <= f.top && e.left >= 0 && e.right <= innerWidth; }));
  await p.locator('#rv2-toast button').tap(); await p.waitForTimeout(250);
  // Dejando el dedo quieto en el nombre.
  a = await quien('Camila Ortiz'); await dedo('touchStart', a.x + 160, a.y + 22); await p.waitForTimeout(380); const alzada = await p.locator('.al-gho').count(); await dedo('touchEnd'); await p.waitForTimeout(350);
  t('dejando el dedo quieto en el nombre, se alza', alzada === 1 && await p.locator('.al-gho').count() === 0);
  t('soltarla en su sitio no abre nada', !await p.evaluate(() => document.querySelector('.al-ta').classList.contains('al-ab')));
  await v(p, 'Camila Ortiz').locator('.al-hr').tap(); await p.waitForTimeout(300);
  t('tocar la tarjeta abre el detalle a pantalla completa', await p.evaluate(() => { const r = document.querySelector('.al-ta').getBoundingClientRect(); return r.left === 0 && r.top === 0 && r.width === innerWidth && r.height === innerHeight; }) && await cab(p) === 'Salida 05:35');
  await foto(p, 'celular-detalle'); await p.locator('.al-cx').tap(); await p.waitForTimeout(200);
  t('la X devuelve a la lista', !await p.locator('.al-ta').isVisible());
  await v(p, 'Daniela Cano').getByRole('button', { name: 'Cambiar hora' }).tap(); await p.waitForTimeout(150);
  await v(p, 'Daniela Cano').getByRole('button', { name: '5 minutos después: Daniela' }).tap(); await v(p, 'Daniela Cano').getByRole('button', { name: 'Guardar hora' }).tap(); await p.waitForTimeout(250);
  t('Cambiar hora se abre ahí mismo y guarda', await v(p, 'Daniela Cano').locator('.al-hr').innerText() === '07:00', await v(p, 'Daniela Cano').locator('.al-hr').innerText());
  await p.locator('.al-bp').tap(); await p.waitForTimeout(300);
  t('PreRuta a pantalla completa', await p.evaluate(() => { const r = document.querySelector('#rwa-ovl').getBoundingClientRect(); return r.width === innerWidth && r.left === 0; }) && await p.locator('#rwa-copiar').isVisible());
  await p.locator('#rwa-ovl .rwa-x').tap(); await p.waitForTimeout(200);
  await p.locator('.al-mb').tap(); await p.waitForTimeout(200); t('«Más» con los nombres completos', /Re-optimizar[\s\S]*Repartir los conductores/.test(await p.locator('.al-mas').innerText())); await p.locator('.al-cx').tap();
  await p.locator('.al-pie .al-pu').tap(); await p.waitForTimeout(300); t('Publicar abre la revisión', await p.locator('#rv2-sheet').isVisible());
}),

seccion('8 · Soltar mientras la lista corre sola', async () => {
  const p = await nueva({});
  const a = await p.locator('.al-pe', { hasText: 'Camila Ortiz' }).first().boundingBox();
  await p.evaluate(() => {   // al soltar: qué tarjeta se VE debajo del puntero
    window.addEventListener('pointerup', (e) => { const c = document.elementFromPoint(e.clientX, e.clientY).closest('.al-v'); window.__debajo = c && { k: c.dataset.k, si: c.classList.contains('al-si') }; }, true);
  });
  await p.mouse.move(a.x + 60, a.y + 16); await p.mouse.down(); await p.mouse.move(a.x + 80, a.y + 30, { steps: 3 });
  const y0 = await p.locator('.al-li').evaluate((x) => x.scrollTop);
  await p.mouse.move(a.x + 200, 850, { steps: 4 });   // al borde de abajo, y quieto
  await p.waitForFunction((y) => { const c = document.querySelector('.al-en'); return document.querySelector('.al-li').scrollTop > y + 260 && c; }, y0, { timeout: 15000 });
  const mira = await p.evaluate(() => { const e = document.querySelector('.al-en'), b = document.elementFromPoint(document.querySelector('.al-gho').getBoundingClientRect().left + 80, 850); return { en: e && e.dataset.k, bajo: b && b.closest('.al-v') && b.closest('.al-v').dataset.k }; });
  await p.mouse.up(); await p.waitForTimeout(350);
  const r = await p.evaluate(() => { const c = [...document.querySelectorAll('.al-v')].find((x) => /Camila Ortiz/.test(x.innerText)); return { debajo: window.__debajo, en: c && c.dataset.k }; });
  t('con el puntero quieto y la lista corriendo, cae en la que se ve debajo', !!r.debajo && (r.debajo.si ? r.en === r.debajo.k : true), [mira, r]);
}),
seccion('9 · Llegan datos mientras se arrastra', async () => {
  const p = await nueva({}); const lleva = async (q, sobre) => {
    const a = await p.locator('.al-pe', { hasText: q }).first().boundingBox(), d = await v(p, sobre).boundingBox();
    await p.mouse.move(a.x + 60, a.y + 16); await p.mouse.down(); await p.mouse.move(a.x + 80, a.y + 30, { steps: 3 }); return d;
  };
  let d = await lleva('Camila Ortiz', 'Valentina Ríos');
  await p.evaluate(() => { RendioRutasV2.render(); });
  t('no se borran las marcas de dónde soltar', await p.locator('.al-si').count() > 0 && await p.locator('.al-nop').count() > 0 && await p.locator('.al-gho').count() === 1);
  await p.mouse.move(d.x + 300, d.y + 28, { steps: 4 }); await p.mouse.up(); await p.waitForTimeout(350);
  t('y al soltar queda donde se soltó', (await deQuien(p, 'Valentina Ríos')).includes('Camila Ortiz') && await p.locator('.al-si,.al-nop,.al-sale,.al-gho').count() === 0, await deQuien(p, 'Valentina Ríos'));
  await p.locator('#rv2-toast button').click(); await p.waitForTimeout(250);
  d = await lleva('Camila Ortiz', 'Valentina Ríos'); await p.mouse.move(d.x + 300, d.y + 28, { steps: 4 });
  const k = await v(p, 'Valentina Ríos').getAttribute('data-k');
  await p.evaluate((id) => { (rt.rv2Fijas = rt.rv2Fijas || {})[id] = 'completed'; RendioRutasV2.render(); }, k);
  await p.mouse.up(); await p.waitForTimeout(350);
  t('si esa vuelta ya no la puede recibir, no la pasa y lo dice', /La lista cambió/.test(await aviso(p)) && J(await deQuien(p, 'Camila Ortiz')) === J(['Camila Ortiz', 'José Ñáñez']), [k, await aviso(p), await deQuien(p, 'Camila Ortiz')]);
  await p.locator('.al-pe', { hasText: 'Daniela Cano' }).first().click(); await p.waitForTimeout(150);
  t('después de arrastrar, tocar la tarjeta sigue abriendo el detalle', /Daniela Cano/.test(await p.locator('.al-det').innerText()));
}),
seccion('10 · Lo arreglado el 26-dic sigue igual', async () => {
  const p = await nueva({});
  await p.evaluate(() => { location.hash = '#/rutas?pasa=res-K&a=ra-sis'; }); await p.waitForFunction(() => window.__c.length, null, { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(300);
  t('tocar el aviso con sugerencia: pregunta y la pasa', /^¿Pasar a Tomás Arias a la llegada/.test(p.preguntas[0] || '') && J((await c(p)).map((x) => x.slice(0, 3))) === J([['pasar', 'res-K', 'ra-sis']]), [p.preguntas, await c(p)]);
  const q = await nueva({ sinPlan: true });
  t('un día sin publicar no dice «Publicado»', !/^Publicado|cambios/.test(await q.locator('.al-bar .al-pu').innerText()), await q.locator('.al-bar .al-pu').innerText());
  const r = await nueva({}); await v(r, 'Daniela Cano').getByRole('button', { name: 'Cambiar hora' }).click(); await r.clock.runFor(200000); await r.waitForTimeout(200);
  t('el refresco de cada minuto no cierra lo que se está cambiando', await v(r, 'Daniela Cano').locator('.al-pan').count() === 1);
}),
]);
const errs = paginas.flatMap((p) => p.errores);
t('ninguna página tuvo errores de JavaScript', !errs.length, errs.slice(0, 5));
console.log(`\n${ok} bien, ${mal} mal`);
await terminar(b, srv, mal ? 1 : 0);
