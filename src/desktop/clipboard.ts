/** Clipboard write shared by the desktop Markdown/code surfaces. */
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
      await navigator.clipboard.writeText(text)
      return true
    }
  }
  catch {
    /* fall through to execCommand */
  }
  try {
    if (typeof document === 'undefined' || typeof document.execCommand !== 'function')
      return false
    const focused = document.activeElement
    const el = document.createElement('textarea')
    el.value = text
    el.setAttribute('readonly', '')
    el.style.position = 'fixed'
    el.style.left = '-9999px'
    document.body.appendChild(el)
    el.select()
    const ok = document.execCommand('copy')
    el.remove()
    if (focused instanceof HTMLElement)
      focused.focus({ preventScroll: true })
    return ok
  }
  catch {
    return false
  }
}
