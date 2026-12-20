/**
 * `:has()` 只能留在**受控作用域**里：选择器主语必须是页面里一个小元素。
 *
 * `:has()` 的失效集合只能向上标脏 —— 主语是 `body` / `html` / `#root` 这类
 * 文档级祖先时，「祖先」对**任何**一次 DOM 变更都成立，于是流式输出的每一帧都要
 * 重新求值这条规则并把它的后代重新匹配一遍。issue #1365 实测：同样的页面只切掉
 * 含 `:has()` 的规则，单次 DOM 变更的样式重算从 40-51ms 落到 1.6-4.2ms。
 * layout.css 早年为同一原因改成 `[data-dsh-center-col]` 标签（见
 * tests/layout-css.spec.ts）。这条门禁把同一把尺子架到插件样式表上：文档级主语
 * 一条都不许，始终挂载的工作台那张表连受控的 `:has()` 也不许。
 *
 * 另外两条要守护的是「状态由 Shell 写在元素上、CSS 只读属性」这个形状：
 *   - 底部工作台的全屏收起：`body[data-dsh-sidebar-fullscreen]`（由
 *     sidebar/right-panel-fullscreen.ts 镜像宿主的 data-sidebar-right-panel）；
 *   - 任务行终止按钮的确认态：`.jobsRow[data-armed='true']`（由 JobsDrawer 写在行上）；
 *   - 文件树相邻高亮行的合并：`.explorerRowRevealedNext`（由 FileTree 渲染时算好）。
 * 三者都曾是 `:has()`，而相邻/包含关系在这三处渲染时本来就已知。
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** Block comments talk ABOUT `:has()`; only real selectors count. */
const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '')

const CSS_FILES = readdirSync('src', { recursive: true, encoding: 'utf8' })
  .filter(path => path.endsWith('.css'))
  .map(path => join('src', path))

/**
 * 强档：**始终挂载**的工作台样式表，规则主体就铺在 `<body>` 子树里的常驻面板上。
 * 这里连一条「主语很小」的 `:has()` 都不该有 —— 它的规则对每一次聊天变更都在场。
 *
 * 允许保留的是**受控作用域**的 `:has()`：主语是页面里一个小元素（单选行、
 * 任务表单控件、卡片行），失效集只包含它们自己的祖先，与文档级那一类不是一回事。
 * `tasks-graph.module.css` 的 `.taskInput:has(input[aria-invalid='true'])` 就属于这一档。
 */
const WORKBENCH_STYLESHEETS = [
  'src/client/shell/shell.module.css',
  'src/client/shell/workbench.module.css',
  'src/client/explorer/explorer.module.css',
  'src/client/editor/editor.module.css',
  'src/client/editor/preview.module.css',
  'src/client/native/tab-adapter.module.css',
]

const read = (path: string): string => readFileSync(path, 'utf8')

describe('stylesheets keep :has() off the document-wide ancestors', () => {
  it('finds the plugin stylesheets at all (guards the walk, not the design)', () => {
    expect(CSS_FILES.length).toBeGreaterThan(10)
    for (const sheet of WORKBENCH_STYLESHEETS) {
      expect(CSS_FILES).toContain(join(sheet))
    }
  })

  it('roots no :has() rule on body, html or #root', () => {
    // Matches the container-relative form only: `.row:has(...)` is a bounded,
    // row-sized subject and stays allowed.
    const documentRooted = /(?:^|[^\w-])(?:body|html|#root)\s*:has\(/m
    for (const path of CSS_FILES) {
      expect(stripComments(read(path)), `${path} roots a :has() on a document-wide ancestor`).not.toMatch(documentRooted)
    }
  })

  it('keeps :has() out of the always-mounted workbench stylesheet', () => {
    for (const sheet of WORKBENCH_STYLESHEETS) {
      expect(stripComments(read(sheet)), `${sheet} must not contain :has(`)
        .not
        .toContain(':has(')
    }
  })
})

describe('the replacement contracts stay wired end to end', () => {
  it('hides the bottom workbench off the body flag the shell mirrors', () => {
    const module = read('src/client/shell/right-panel-fullscreen.ts')
    // The selector and the attribute it writes are the same string on purpose:
    // a rename that only touches one side must fail here, not in the browser.
    expect(module).toContain('\'data-sidebar-right-panel\'')
    expect(module).toContain('\'data-dsh-sidebar-fullscreen\'')
    expect(stripComments(read('src/client/shell/shell.module.css'))).toContain('body[data-dsh-sidebar-fullscreen] .bottomPanel')
    expect(read('src/client/shell/sidebar.tsx')).toContain('installRightPanelFullscreenFlag(() => store.getSnapshot().sessionId)')
  })

  it('moves the jobs kill confirmation onto the row', () => {
    const drawer = read('src/client/tasks/jobs-drawer.tsx')
    expect(drawer).toContain('data-armed={killArmed')
    expect(drawer).toContain('const killArmed = armed && job.status === \'running\'')
    const css = stripComments(read('src/client/tasks/tasks-panels.module.css'))
    expect(css).toContain('.jobsRow[data-armed=\'true\'] .jobsKillSlot')
    expect(css).toContain('.jobsRow[data-armed=\'true\'] .jobsKill ')
    expect(css).toContain('.jobsRow[data-armed=\'true\'] .jobsMeta')
  })

  it('marks the revealed-row merge with a render-time class', () => {
    const tree = read('src/client/explorer/file-tree.tsx')
    expect(tree).toContain('revealedNext={nextIsRevealed(index)}')
    expect(tree).toContain('revealedNext={isOpen && firstChildIsRevealed(tail.path)}')
    expect(stripComments(read('src/client/explorer/explorer.module.css'))).toContain('.explorerRowRevealedNext {')
  })
})
