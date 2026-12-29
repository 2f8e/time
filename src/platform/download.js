// Handing something to the browser: as a download, or to be shown in a tab. Nothing here keeps anything.

/** `content`: a text or a Blob. It works in every browser, and nobody learns whether it was kept. */
export function startDownload(name, content, type = 'text/html') {
  try {
    const url = URL.createObjectURL(new Blob([content], { type }))
    const a = document.createElement('a')
    a.href = url
    a.download = name
    a.style.display = 'none'
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  } catch (err) {
    // the caller still has what it wanted to hand over
  }
}

// What a browser shows without running anything in it. A web page or an SVG picture could: those are never opened
const SHOWN = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

/** Show a file in a tab of its own, by the ending of its name. It needs a click. → whether it is of a kind that can be shown */
export function openInTab(name, file) {
  const type = SHOWN[String(name).split('.').pop().toLowerCase()]
  if (!type) return false
  const url = URL.createObjectURL(new Blob([file], { type }))
  const a = document.createElement('a')
  a.href = url
  a.target = '_blank'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 600000) // for as long as somebody may reload it
  return true
}
