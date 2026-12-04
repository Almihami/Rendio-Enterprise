// PreRuta (0192) — del texto del arnés al texto que se guarda. JS puro (sin imports):
// lo usan index.ts en el servidor y scripts/_test-preruta.mjs en Node.
//
// El texto que se guarda es solo la lista, como la escribe el jefe: sin el encabezado
// del arnés («──── PROGRAMACIÓN …» y «N carros…»).
// Los que quedaron SIN CARRO van al final con su hora al FINAL del renglón
// («• Ana (Solare) — debe estar 13:10»): el arnés la pone adelante, y un renglón que
// empieza por hora es una RECOGIDA para «Pegar la ruta» (los metería en una vuelta de
// mentira). Así se leen igual en WhatsApp y al pasar al tablero quedan por fuera, que
// es la verdad: no tienen carro.
export function soloLaLista(texto) {
  const l = String(texto || '').split('\n');
  let i = 0;
  while (i < l.length && (!l[i].trim() || /^─+ PROGRAMACIÓN/.test(l[i]) || /^\d+ carros?, /.test(l[i]))) i++;
  const out = [];
  let sinCarro = false;
  for (const x of l.slice(i)) {
    if (/^SIN CARRO\b/.test(x)) { sinCarro = true; out.push(x); continue; }
    const m = sinCarro ? /^(\d{1,2}:\d{2}) (.+) — (debe estar|aterriza|sale del terminal)\s*$/.exec(x) : null;
    out.push(m ? `• ${m[2]} — ${m[3]} ${m[1]}` : x);
  }
  return out.join('\n').replace(/\s+$/, '') + '\n';
}
