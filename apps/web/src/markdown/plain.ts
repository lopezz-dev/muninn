/**
 * Un texto en Markdown como texto corrido, para las vistas previas de la lista de notas. No es un
 * intérprete: quita las marcas más comunes y junta los espacios.
 */
export function plainText(markdown: string, max = 160): string {
  const text = markdown
    .replace(/^\s{0,3}(`{3,}|~{3,}).*$/gm, ' ') // líneas de vallas de código
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1') // imágenes → texto alternativo
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // enlaces → su texto
    .replace(/^\s*>+\s?/gm, '') // citas
    .replace(/^\s*#{1,6}\s+/gm, '') // títulos
    .replace(/^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/gm, '') // listas y tareas
    .replace(/^\s*[-*_]{3,}\s*$/gm, ' ') // separadores
    .replace(/[*_~`]+/g, '') // énfasis y código en línea
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text
}

/**
 * Vista previa de una nota en la lista: sin sus títulos internos (repiten la estructura, no el contenido) y con
 * las líneas separadas por « · » cuando no acaban en puntuación. Así «Decisiones» + «La web sale…» + una lista de
 * tareas no se lee como una sola frase.
 */
export function notePreviewText(markdown: string, max = 160): string {
  const lines: string[] = []
  let fence = false
  for (const raw of markdown.split('\n')) {
    if (/^\s{0,3}(`{3,}|~{3,})/.test(raw)) {
      fence = !fence
      continue
    }
    if (!fence && /^\s{0,3}#{1,6}\s/.test(raw)) continue
    // Dentro de un bloque de código, la línea tal cual: plainText quitaría un `# comentario` como si fuera un título.
    const line = fence ? raw.trim() : plainText(raw, Number.POSITIVE_INFINITY)
    if (line) lines.push(line)
  }
  const text = lines.reduce(
    (acc, line) => (acc ? `${acc}${/[.!?:;,…]$/.test(acc) ? ' ' : ' · '}${line}` : line),
    '',
  )
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text
}
