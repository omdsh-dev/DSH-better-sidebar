import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'

const script = resolve('scripts/changelog.mjs')
const note = '## zh\n\n- 中文\n  - 详情\n\n## en\n\n- English\n'
const history = '# Changelog\n\n### v1.0.0\n\n- Previous\n'

function run(cwd: string, ...args: string[]) {
  return execFileSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', stdio: 'pipe' })
}

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), 'sidebar-changelog-'))
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }))
  const dir = join(cwd, 'CHANGELOG.unpublish')
  const zh = join(cwd, 'CHANGELOG.md')
  const en = join(cwd, 'CHANGELOG_EN.md')
  mkdirSync(dir)
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ version: '1.1.0-rc.1' }))
  writeFileSync(zh, history)
  writeFileSync(en, history)
  writeFileSync(join(dir, 'b.md'), note)
  return { cwd, dir, zh, en }
}

it('checks pending entries in the checkout without publishing them', () => {
  expect(run(process.cwd())).toContain('Checked')
})

it('collects both languages in filename order and keeps the old history intact', () => {
  const { cwd, dir, zh, en } = fixture()
  writeFileSync(join(dir, 'a.md'), '## zh\r\n- 第一\r\n## en\r\n- First\r\n')
  expect(run(cwd)).toContain('Checked 2')
  expect(readFileSync(zh, 'utf8')).toBe(history)
  run(cwd, '--release')
  expect(readFileSync(zh, 'utf8')).toBe(history.replace('### v1', '### v1.1.0-rc.1\n\n- 第一\n\n- 中文\n  - 详情\n\n### v1'))
  expect(readFileSync(en, 'utf8')).toBe(history.replace('### v1', '### v1.1.0-rc.1\n\n- First\n\n- English\n\n### v1'))
  expect(readdirSync(dir)).toEqual([])
  rmSync(dir, { recursive: true })
  expect(run(cwd)).toContain('Checked 0')
  mkdirSync(dir)
  writeFileSync(join(dir, 'c.md'), note)
  expect(() => run(cwd, '--release')).toThrow(/already contains/)
  expect(readdirSync(dir)).toEqual(['c.md'])
})

it.each([
  ['a.md', note, /duplicates/],
  ['a.md', '## zh\n- 缺少英文', /needs one ## zh/],
  ['a.md', `${note}- Second\n`, /one bullet/],
  [
    'a.md',
    note.replace('English', ''),
    /one bullet/,
  ],
  ['Bad name.md', note, /Invalid changelog fragment/],
] as const)('rejects invalid or duplicate fragments in %s', (file, text, error) => {
  const { cwd, dir, zh } = fixture()
  writeFileSync(join(dir, file), text)
  expect(() => run(cwd, '--release')).toThrow(error)
  expect(readFileSync(zh, 'utf8')).toBe(history)
  expect(readdirSync(dir)).toHaveLength(2)
})

it('checks the second history before writing the first', () => {
  const { cwd, en, zh, dir } = fixture()
  writeFileSync(en, `### Unreleased\n\n${history}`)
  expect(() => run(cwd, '--release')).toThrow(/CHANGELOG_EN/)
  expect(readFileSync(zh, 'utf8')).toBe(history)
  expect(readdirSync(dir)).toEqual(['b.md'])
})
