/**
 * 统一 UI 控件、阴影分级与样式表拆分的静态契约门禁。
 *
 * `src/client/ui/` 是全插件唯一的 UI 控件薄封装层，严格对齐宿主 `ui-theme`
 * token：
 *   1. 对话框一律经 `ui/Dialog`（禁止在 `src/client/ui/kit.tsx` 之外直接写
 *      `<Modal`）；
 *   2. 下拉选择一律经 `ui/SelectMenu`（`src/client/` 下禁止原始 `<select`）；
 *   3. 菜单表面一律经 `ui/Menu` / `ui/MenuSurface`（`src/client/ui/` 之外禁止
 *      手写 `role="menu"`）；
 *   4. `role="tablist"` 只允许出现在 `ui/Tabs`（`src/client/ui/controls.tsx`）
 *      与可拖拽工作台标签栏（`src/client/shell/tab-bar.tsx`）；
 *   5. 阴影策略：流内卡片/工具栏/弹窗保持纯平面（`none` 或 `inset ...` 边线），
 *      只有浮层/弹出层允许使用 `--dsw-shadow-lv2` / `--dsw-shadow-lv3` 或
 *      `--ds-sidebar-shadow-floating` / `--ds-sidebar-shadow-popover`；
 *   6. 禁止在样式表里声明非 token 自定义属性（只允许 `--dsw-*` / `--ds-*` /
 *      `--dsh-*`）；
 *   7. 防止巨石样式表回潮：旧三大单文件表不再存在，且每个 `.module.css` 行数
 *      受控。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const toPosix = (p: string): string => p.replace(/\\/g, '/')

function listClientFiles(pattern: RegExp): string[] {
  return readdirSync('src/client', { recursive: true, encoding: 'utf8' })
    .map(rel => toPosix(join('src/client', rel)))
    .filter(file => pattern.test(file))
    .sort()
}

const TS_FILES = listClientFiles(/\.(?:ts|tsx)$/)
const CSS_MODULES = listClientFiles(/\.module\.css$/)

const stripCssComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '')

const ALLOWED_TABLIST_FILES = [
  'src/client/shell/tab-bar.tsx',
  'src/client/ui/controls.tsx',
]

const ALLOWED_BOX_SHADOW = /^(?:none|inset\b.*|var\(--dsw-shadow-lv[23]\)|var\(--ds-sidebar-shadow-(?:floating|popover)\))$/

const REMOVED_MONOLITHS = [
  'src/client/shell/sidebar.module.css',
  'src/client/tasks/tasks-graph.module.css',
  'src/client/timeline/timeline.module.css',
]

const MAX_CSS_MODULE_LINES = 750

describe('uI consistency contracts', () => {
  it('scans client source and stylesheet files', () => {
    expect(TS_FILES.length).toBeGreaterThan(50)
    expect(CSS_MODULES.length).toBeGreaterThan(30)
  })

  it('forbids raw <Modal outside src/client/ui/kit.tsx', () => {
    const violations = TS_FILES
      .filter(file => file !== 'src/client/ui/kit.tsx')
      .filter(file => /<Modal\b/.test(readFileSync(file, 'utf8')))
    expect(violations).toEqual([])
  })

  it('forbids raw <select across src/client', () => {
    const violations = TS_FILES
      .filter(file => /<select\b/.test(readFileSync(file, 'utf8')))
    expect(violations).toEqual([])
  })

  it('forbids raw role="menu" outside src/client/ui/', () => {
    const violations = TS_FILES
      .filter(file => !file.startsWith('src/client/ui/'))
      .filter(file => /role\s*=\s*["']menu["']/.test(readFileSync(file, 'utf8')))
    expect(violations).toEqual([])
  })

  it('restricts role="tablist" to the controlled allowlist', () => {
    const actual = TS_FILES
      .filter(file => /role\s*=\s*["']tablist["']/.test(readFileSync(file, 'utf8')))
    expect(actual).toEqual(ALLOWED_TABLIST_FILES)
  })

  it('enforces the flat-vs-floating box-shadow token policy across CSS modules', () => {
    const violations: string[] = []
    for (const file of CSS_MODULES) {
      const lines = stripCssComments(readFileSync(file, 'utf8')).split('\n')
      for (let i = 0; i < lines.length; i += 1) {
        const match = /box-shadow\s*:\s*([^;]+);/.exec(lines[i] ?? '')
        if (match === null)
          continue
        const value = (match[1] ?? '').trim()
        if (!ALLOWED_BOX_SHADOW.test(value)) {
          violations.push(`${file}:${i + 1} -> box-shadow: ${value}`)
        }
      }
    }
    expect(violations).toEqual([])
  })

  it('forbids ad-hoc non-token CSS custom properties in CSS modules', () => {
    const violations: string[] = []
    for (const file of CSS_MODULES) {
      const lines = stripCssComments(readFileSync(file, 'utf8')).split('\n')
      for (let i = 0; i < lines.length; i += 1) {
        const match = /^\s*(--[a-z0-9-]+)\s*:/.exec(lines[i] ?? '')
        if (match === null)
          continue
        const prop = match[1] ?? ''
        if (!/^--(?:dsw|ds|dsh)-/.test(prop)) {
          violations.push(`${file}:${i + 1} -> ${prop}`)
        }
      }
    }
    expect(violations).toEqual([])
  })

  it('prevents CSS monolith regressions', () => {
    for (const removed of REMOVED_MONOLITHS) {
      expect(existsSync(removed), `${removed} must remain split`).toBe(false)
    }
    const oversized = CSS_MODULES
      .map(file => ({ file, lines: readFileSync(file, 'utf8').split('\n').length }))
      .filter(entry => entry.lines > MAX_CSS_MODULE_LINES)
      .map(entry => `${entry.file} (${entry.lines} lines > ${MAX_CSS_MODULE_LINES})`)
    expect(oversized).toEqual([])
  })
})
