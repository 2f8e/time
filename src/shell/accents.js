// The accents an app can be worn in (looks.js), and the colours that come of each. Pure, so that a test can measure
// them: whatever is chosen, words in the accent stay readable, in the light and in the dark.
//
//   accent   words, lines and small marks in the accent. In the dark also what is pressed
//   hover    the same under the pointer
//   soft     the ground of something chosen; `accent` is readable on it
//   sun      the light in the upper corner of the ground of the page
//   bright   the accent for something that is dark in both themes, such as the mark of the app

/** name → [its word, light: accent, soft, sun, dark: accent, soft] */
const TABLE = {
  plain: ['Plain', '#2b2b2a', '#e3e3e1', '#dcdcd9', '#f3f3f2', '#3a3a3d'],
  orange: ['Orange', '#ad4500', '#ffe2cb', '#f6cda6', '#ff8c32', '#472a13'],
  olive: ['Olive', '#4c6a00', '#e6efc9', '#d3dfa9', '#c5e84b', '#343c1a'],
  teal: ['Teal', '#00705f', '#cfeee7', '#b6e2d7', '#41d3b6', '#143a34'],
  blue: ['Blue', '#1d5fae', '#d9e8fb', '#c3d9f4', '#6eb1ff', '#1b324d'],
  violet: ['Violet', '#6a3fc0', '#e9e0fb', '#d9cdf4', '#b59aff', '#342a4e'],
  rose: ['Rose', '#b0245a', '#fbdce7', '#f5cad9', '#ff85ac', '#4a2030'],
}

/** The accents by name: [{ id, label }]. A colour of one's own, '#rrggbb', is one as well. */
export const ACCENTS = Object.freeze(Object.keys(TABLE).map((id) => Object.freeze({ id, label: TABLE[id][0] })))
export const isOwn = (accent) => typeof accent === 'string' && /^#[0-9a-f]{6}$/.test(accent)
export const isAccent = (accent) => isOwn(accent) || (typeof accent === 'string' && Object.prototype.hasOwnProperty.call(TABLE, accent))

const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const curved = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)
const parts = (hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16) / 255)
const written = (rgb) => '#' + rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')

/** The colourfulness and the hue of a colour (OKLCH). */
function tone(hex) {
  const [r, g, b] = parts(hex).map(linear)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return { c: Math.hypot(x, y), h: Math.atan2(y, x) }
}

/** The colour of a lightness, colourfulness and hue. What no screen shows is made paler until one does. */
function colour(light, c, h) {
  for (let much = c; ; much = much < 0.004 ? 0 : much * 0.94) {
    const x = much * Math.cos(h)
    const y = much * Math.sin(h)
    const l = (light + 0.3963377774 * x + 0.2158037573 * y) ** 3
    const m = (light - 0.1055613458 * x - 0.0638541728 * y) ** 3
    const s = (light - 0.0894841775 * x - 1.291485548 * y) ** 3
    const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    if (much === 0 || rgb.every((v) => v > -0.0005 && v < 1.0005)) return written(rgb.map((v) => curved(Math.min(1, Math.max(0, v)))))
  }
}

const mixed = (hex, to, part) => written(parts(hex).map((v, k) => v + (parts(to)[k] - v) * part))

/** The colours of `accent` in one of the two themes. Something that is no accent gives those of the plain one. */
export function accentColours(accent, dark) {
  let [light, soft, sun, bright, deep] = (TABLE[isAccent(accent) && !isOwn(accent) ? accent : 'plain']).slice(1)
  if (isOwn(accent)) {
    const { c, h } = tone(accent)
    light = colour(0.47, Math.min(c, 0.16), h)
    soft = colour(0.93, Math.min(c, 0.045), h)
    sun = colour(0.87, Math.min(c, 0.08), h)
    bright = colour(0.78, Math.min(c, 0.16), h)
    deep = colour(0.31, Math.min(c, 0.05), h)
  }
  return dark ? { accent: bright, hover: mixed(bright, '#ffffff', 0.22), soft: deep, sun: '#232326', bright } : { accent: light, hover: mixed(light, '#000000', 0.22), soft, sun, bright }
}
