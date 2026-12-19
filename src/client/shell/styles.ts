type StyleMount = (id: string, css: string) => void

const coreStyles = new Map<string, string>()
export const collectStyle: StyleMount = (id, css) => { coreStyles.set(id, css) }

let activeMount: StyleMount | undefined
export const activeStyleMount = (): StyleMount | undefined => activeMount

export function mountStyles(): () => void {
  const nodes = new Map<string, HTMLStyleElement>()
  let disposed = false
  const mount: StyleMount = (id, css) => {
    if (disposed || nodes.has(id) || typeof document === 'undefined')
      return
    const style = document.createElement('style')
    style.dataset.plugin = id.slice(0, id.lastIndexOf('/'))
    style.dataset.pluginCss = id
    style.textContent = css
    document.head.appendChild(style)
    nodes.set(id, style)
  }
  activeMount = mount
  coreStyles.forEach((css, id) => mount(id, css))
  return () => {
    disposed = true
    if (activeMount === mount)
      activeMount = undefined
    nodes.forEach(style => style.remove())
    nodes.clear()
  }
}
