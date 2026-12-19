const FORMULA_SELECTOR = '.katex'

function formulaSource(formula: Element): string | undefined {
  const source = formula.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim()
  return source === ''
    ? undefined
    : source
}

function formulaAt(node: Node): Element | null {
  const element = node instanceof Element
    ? node
    : node.parentElement
  const display = element?.closest('.katex-display')
  const formula = element?.closest(FORMULA_SELECTOR) ?? display?.querySelector(FORMULA_SELECTOR) ?? null
  if (formula === null || formulaSource(formula) === undefined)
    return null
  return display ?? formula
}

/** Preserve TeX when quoting rendered Markdown, as the host does when copying formulas. */
export function markdownSelectionText(selection: Selection, preview: HTMLElement): string {
  if (selection.rangeCount !== 1 || preview.querySelector(FORMULA_SELECTOR) === null)
    return selection.toString()

  const range = selection.getRangeAt(0).cloneRange()
  // A partial drag through rendered glyphs still refers to one complete formula.
  const first = formulaAt(range.startContainer)
  const last = formulaAt(range.endContainer)
  if (first !== null && preview.contains(first))
    range.setStartBefore(first)
  if (last !== null && preview.contains(last))
    range.setEndAfter(last)

  const fragment = range.cloneContents()
  let replacedFormula = false
  for (const formula of fragment.querySelectorAll(FORMULA_SELECTOR)) {
    const source = formulaSource(formula)
    if (source === undefined)
      continue
    const delimiter = formula.closest('.katex-display') === null
      ? '$'
      : '$$'
    formula.replaceWith(`${delimiter}${source}${delimiter}`)
    replacedFormula = true
  }
  if (!replacedFormula)
    return selection.toString()

  // Rendered innerText preserves paragraph breaks from the mixed selection.
  const container = preview.ownerDocument.createElement('div')
  container.inert = true
  container.style.cssText = 'position:fixed;top:0;left:-100000px;pointer-events:none'
  container.append(fragment)
  preview.append(container)
  try {
    return container.innerText
  }
  finally {
    container.remove()
  }
}
