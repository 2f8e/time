// A printed page, drawn in the browser: for a preview, for print, and as a picture for a file that lacks the letters.
//
// A page is a list of what stands on it, in points from the upper left corner:
//   { text, x, y, w, size, gray, bold, italic, serif, color }   a line of text: `y` is its baseline, `w` how wide it is
//   { rule: true, x, y, w, thick, gray, color }                 a level line; a thick one is a filled block, `y` its middle
// `gray` goes from 0, black, to 1, white; `color`, '#1f4e79', goes before it. A text is held to its width, so
// that it ends where it was measured to end, whatever font this computer has. `sheet` gives { width, height } of the paper
// in points. src/parts/pdf.js writes the same page as a PDF, and only there an op with a `link` can be pressed.
const SVG = 'http://www.w3.org/2000/svg'
const FONT = 'Helvetica, Arial, "Liberation Sans", Arimo, sans-serif'
const SERIF = '"Times New Roman", Times, "Liberation Serif", Tinos, serif'
const DOTS = 200 / 72 // of a picture, for each point: 200 to the inch

const tone = (op) => {
  if (/^#[0-9a-f]{6}$/i.test(op.color || '')) return op.color
  const n = Math.round(op.gray * 255)
  return 'rgb(' + n + ',' + n + ',' + n + ')'
}

function rule(op) {
  const el = document.createElementNS(SVG, 'line')
  el.setAttribute('x1', String(op.x))
  el.setAttribute('y1', String(op.y))
  el.setAttribute('x2', String(op.x + op.w))
  el.setAttribute('y2', String(op.y))
  el.setAttribute('stroke', tone(op))
  el.setAttribute('stroke-width', String(op.thick))
  return el
}

function words(op) {
  const el = document.createElementNS(SVG, 'text')
  el.setAttribute('x', String(op.x))
  el.setAttribute('y', String(op.y))
  el.setAttribute('font-size', String(op.size))
  el.setAttribute('textLength', String(op.w))
  el.setAttribute('lengthAdjust', 'spacingAndGlyphs')
  el.setAttribute('fill', tone(op))
  el.setAttribute('font-weight', op.bold ? '700' : '400')
  el.setAttribute('font-style', op.italic ? 'italic' : 'normal')
  if (op.serif) el.setAttribute('font-family', SERIF)
  el.textContent = op.text
  return el
}

/** The page as an SVG element, as wide as the place it is put in. `label` is what it is called when read out. */
export function drawSheet(sheet, ops, label) {
  const el = document.createElementNS(SVG, 'svg')
  el.setAttribute('viewBox', '0 0 ' + sheet.width + ' ' + sheet.height)
  el.setAttribute('class', 'pf-paper')
  el.setAttribute('role', 'group')
  el.setAttribute('aria-label', label)
  el.setAttribute('font-family', FONT)
  el.setAttribute('text-rendering', 'geometricPrecision')
  el.append(...ops.map((op) => (op.rule ? rule(op) : words(op))))
  return el
}

/** The page as a picture on white: { jpeg: Uint8Array, width, height }, with 200 dots to the inch. */
export function pictureSheet(sheet, ops) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(sheet.width * DOTS)
  canvas.height = Math.round(sheet.height * DOTS)
  const g = canvas.getContext('2d')
  g.fillStyle = '#fff'
  g.fillRect(0, 0, canvas.width, canvas.height)
  for (const op of ops) {
    g.setTransform(DOTS, 0, 0, DOTS, op.x * DOTS, op.y * DOTS)
    g.fillStyle = tone(op)
    if (op.rule) {
      g.fillRect(0, -op.thick / 2, op.w, op.thick)
      continue
    }
    g.font = (op.italic ? 'italic ' : '') + (op.bold ? '700 ' : '400 ') + op.size + 'px ' + (op.serif ? SERIF : FONT)
    const own = g.measureText(op.text).width
    if (own > 0) g.transform(op.w / own, 0, 0, 1, 0, 0)
    g.fillText(op.text, 0, 0)
  }
  const bytes = atob(canvas.toDataURL('image/jpeg', 0.88).split(',')[1])
  return { jpeg: Uint8Array.from(bytes, (c) => c.charCodeAt(0)), width: canvas.width, height: canvas.height }
}
