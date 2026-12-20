/**
 * Issue #1362: the Git panel's branch switch ran `git checkout
 * --end-of-options <branch>`. checkout is not one of the subcommands that
 * implements that sentinel — on git 2.43.0 both operands were rejected as
 * pathspecs, so EVERY branch switch failed regardless of the branch. The fix
 * must send the guard to `git switch`, which owns the sentinel and has no
 * path mode, so this spec pins the argv without needing an old git binary.
 */
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { checkout } from '../../src/host/git/git.ts'

const { spawnMock } = vi.hoisted(() => ({
  spawnMock: vi.fn(),
}))

vi.mock('node:child_process', () => ({ spawn: spawnMock }))

afterEach(() => {
  spawnMock.mockReset()
})

/**
 * Fake git: `rev-parse --show-toplevel` answers the cwd as the repository
 *  root, every other subcommand succeeds with no output.
 */
function fakeGit(_file: string, args: string[]): EventEmitter {
  const child = new EventEmitter()
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  Object.assign(child, {
    stdout,
    stderr,
    kill: vi.fn(),
  })
  const cwd = args[args.indexOf('-C') + 1] ?? ''
  queueMicrotask(() => {
    stdout.end(args.includes('rev-parse')
      ? `${cwd}\n`
      : '')
    stderr.end()
    child.emit('close', 0)
  })
  return child
}

/**
 * The subcommand tail checkout actually handed to git; everything before
 *  `switch` is runGit's global `-C` / `-c` prefix.
 */
async function switchArgv(branch: string): Promise<string[]> {
  spawnMock.mockImplementation(fakeGit)
  await checkout('/repo', branch)
  const argv = spawnMock.mock.calls
    .map(call => call[1] as string[])
    .find(args => args.includes('--end-of-options'))
  expect(argv).toBeDefined()
  const full = argv!
  expect(full).toContain('switch')
  expect(full).not.toContain('checkout')
  return full.slice(full.indexOf('switch'))
}

describe('branch switch (#1362)', () => {
  it('uses git switch — checkout rejects the --end-of-options sentinel', async () => {
    await expect(switchArgv('topic')).resolves.toEqual(['switch', '--end-of-options', 'topic'])
  })

  it('keeps a dash-prefixed branch name an operand after the sentinel', async () => {
    await expect(switchArgv('-f')).resolves.toEqual(['switch', '--end-of-options', '-f'])
  })
})
