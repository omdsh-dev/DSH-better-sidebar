import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
/**
 * The details card's host side: `git.commit-info` answers the same shape a
 * graph entry has (subject, raw message, author, date, parents, refs), so a
 * commit that the graph page did not load — a history row, a stale graph
 * selection — still renders a complete card.
 *
 * The parse is pinned separately from the spawn: the record is NUL-framed and
 * the message is its LAST field, which is the part a naive `split` truncates.
 */
import { describe, expect, it } from 'vitest'
import { commitInfo, decorationNames, parseCommitInfo } from '../../src/host/git/git.ts'
import { removeTree } from '../temp-tree.ts'

/** Fixture commit identity, confined to this process: no git config is touched. */
const IDENTITY = {
  GIT_AUTHOR_NAME: 'dsh-better-sidebar-test',
  GIT_AUTHOR_EMAIL: 'test@dsh.invalid',
  GIT_COMMITTER_NAME: 'dsh-better-sidebar-test',
  GIT_COMMITTER_EMAIL: 'test@dsh.invalid',
}

function gitRun(cwd: string, args: string[]): string {
  const result = spawnSync('git', [
    '-C',
    cwd,
    '--no-pager',
    '-c',
    'color.ui=false',
    ...args,
  ], {
    encoding: 'utf8',
    env: {
      ...process.env,
      ...IDENTITY,
    },
  })
  if (result.status !== 0)
    throw new Error(result.stderr || `git ${args[0] ?? ''} exited with ${String(result.status)}`)
  return result.stdout
}

describe('commit info parsing', () => {
  it('splits the NUL-framed record and keeps the whole message', () => {
    const raw = `${[
      'a'.repeat(40),
      'b'.repeat(40),
      'Ada',
      '2026-01-02 03:04:05 +0800',
      'subject line',
      'HEAD -> main, origin/main, tag: v1',
      'subject line\n\n## Body\n\n- bullet',
    ].join('\u0000')}\n`
    expect(parseCommitInfo(raw)).toEqual({
      hash: 'aaaaaaa',
      hashFull: 'a'.repeat(40),
      parents: [
        'b'.repeat(40),
      ],
      subject: 'subject line',
      author: 'Ada',
      date: '2026-01-02 03:04:05 +0800',
      refs: [
        'HEAD',
        'main',
        'origin/main',
        'tag: v1',
      ],
      message: 'subject line\n\n## Body\n\n- bullet',
    })
  })

  it('reads a root commit without parents or decorations', () => {
    const raw = [
      'c'.repeat(40),
      '',
      'Ada',
      '2026-01-02',
      'root',
      '',
      'root',
    ].join('\u0000')
    expect(parseCommitInfo(raw)).toMatchObject({ parents: [], refs: [], message: 'root' })
  })

  it('splits the decoration arrow into its two names', () => {
    expect(decorationNames('HEAD -> main, origin/HEAD -> origin/main')).toEqual([
      'HEAD',
      'main',
      'origin/HEAD',
      'origin/main',
    ])
    expect(decorationNames('')).toEqual([])
  })
})

describe('commit info over a real repository', () => {
  it('returns the commit the hash names, decorations included', async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'dsh-sidebar-commit-info-'))
    try {
      gitRun(scratch, ['init', '-q'])
      gitRun(scratch, ['checkout', '-q', '-b', 'main'])
      writeFileSync(join(scratch, 'a.txt'), 'one\n')
      gitRun(scratch, ['add', '-A'])
      gitRun(scratch, ['commit', '-q', '-m', 'base commit'])
      writeFileSync(join(scratch, 'a.txt'), 'two\n')
      gitRun(scratch, ['add', '-A'])
      gitRun(scratch, [
        'commit',
        '-q',
        '-m',
        'second subject',
        '-m',
        'second body',
      ])

      const tip = gitRun(scratch, ['rev-parse', 'HEAD']).trim()
      const parent = gitRun(scratch, ['rev-parse', 'HEAD^']).trim()
      const info = await commitInfo(scratch, tip)

      expect(info.hashFull).toBe(tip)
      expect(info.hash).toBe(tip.slice(0, 7))
      expect(info.parents).toEqual([parent])
      expect(info.subject).toBe('second subject')
      // The body rides along: a history row only had the subject before.
      expect(info.message).toContain('second body')
      expect(info.refs).toContain('HEAD')
      expect(info.refs).toContain('main')
      expect(info.author).toBe(IDENTITY.GIT_AUTHOR_NAME)
    }
    finally {
      removeTree(scratch)
    }
  })

  it('rejects an unknown revision instead of inventing a commit', async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'dsh-sidebar-commit-missing-'))
    try {
      gitRun(scratch, ['init', '-q'])
      await expect(commitInfo(scratch, 'f'.repeat(40))).rejects.toThrow()
    }
    finally {
      removeTree(scratch)
    }
  })
})
