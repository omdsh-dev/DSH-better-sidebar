import { describe, expect, it } from 'vitest'
import { Config } from '../../src/host/config.ts'
import { AgentOpenRegistry } from '../../src/host/routes/agent-opens.ts'
import { bindSidebarSettingsFace } from '../../src/host/settings-face.ts'
import { SIDEBAR_PREFS_DEFAULTS } from '../../src/shared/prefs-shared.ts'

/** The plugin row's Loader entry id in the test profile. */
const ENTRY_ID = 'better-sidebar'

interface HarnessOptions {
  initial?: Record<string, unknown> | null
}

/**
 * Mount the settings face against a fake settings service and count every
 * global `describe()` call. `initial: null` models the remount window in
 * which the host does not list the plugin row at all.
 */
function createHarness(options: HarnessOptions = {}) {
  let value: Record<string, unknown> | undefined
  if (options.initial === null) {
    value = undefined
  }
  else {
    value = {
      ...SIDEBAR_PREFS_DEFAULTS,
      ...options.initial,
    }
  }
  let revision = 0
  let describeCalls = 0
  let describeThrows = false
  let registered = 0
  let disposed = 0
  const updates: { ns: string, patch: Record<string, unknown>, expectedRevision?: number }[] = []
  const fiber = { effectiveConfig: undefined as unknown, signal: new AbortController().signal }
  const settings = {
    describe() {
      describeCalls += 1
      if (describeThrows)
        throw new Error('the settings service is unavailable')
      if (value === undefined)
        return []
      return [
        {
          ns: ENTRY_ID,
          value,
          revision,
        },
      ]
    },
    async update(ns: string, patch: Record<string, unknown>, expectedRevision?: number) {
      updates.push({
        ns,
        patch,
        expectedRevision,
      })
      if (expectedRevision !== undefined && expectedRevision !== revision)
        throw new Error(`revision mismatch: expected ${expectedRevision}, actual ${revision}`)
      value = {
        ...(value ?? {}),
        ...patch,
      }
      revision += 1
    },
    configure() {
      return () => {}
    },
  }
  const ctx = {
    fiber,
    effect(fn: () => void | (() => void)) {
      fn()
    },
    inject(deps: string[], callback: (sctx: { settings: typeof settings }) => void) {
      if (deps.includes('settings'))
        callback({ settings })
      return () => {}
    },
    loader: {
      // Keep the post-loader gate sync pending: the injection-time sync is
      // the only describe counted by these cases.
      await: () => new Promise<void>(() => {}),
      entries: () => [
        {
          options: {
            id: ENTRY_ID,
            name: 'dsh-better-sidebar',
          },
          fiber,
        },
      ],
    },
    logger: {
      warn: () => {},
    },
    tools: {
      register(tool: { name?: string }) {
        if (tool.name !== 'sidebar_open')
          return () => {}
        registered += 1
        return () => { disposed += 1 }
      },
    },
  }
  const face = bindSidebarSettingsFace(ctx as never, new AgentOpenRegistry())
  return {
    face,
    fiber,
    stats: () => ({ describeCalls, registered, disposed }),
    resetDescribeCount: () => { describeCalls = 0 },
    setValue: (next: Record<string, unknown> | undefined) => { value = next },
    setDescribeThrows: (next: boolean) => { describeThrows = next },
    updates,
  }
}

describe('sidebar settings face read cost (#1475)', () => {
  it('reads live first-turn switches without describing the profile or caching values', () => {
    const harness = createHarness()
    harness.fiber.effectiveConfig = Config({
      ...SIDEBAR_PREFS_DEFAULTS,
      clueSourcesEnabled: { git: false },
      agentOpenTools: true,
    })
    harness.resetDescribeCount()
    expect(harness.face.readPrefs().clueSourcesEnabled).toEqual({ git: false })
    expect(harness.stats()).toEqual({ describeCalls: 0, registered: 1, disposed: 0 })

    // A replacement config, then a volatile commit into the same references.
    let enabled = false
    harness.fiber.effectiveConfig = {
      clueSourcesEnabled: {
        get: () => ({ files: enabled }),
      },
      agentOpenTools: {
        get: () => enabled,
      },
    }
    expect(harness.face.readPrefs().clueSourcesEnabled).toEqual({ files: false })
    expect(harness.stats()).toEqual({ describeCalls: 0, registered: 1, disposed: 1 })
    enabled = true
    expect(harness.face.readPrefs().clueSourcesEnabled).toEqual({ files: true })
    expect(harness.stats()).toEqual({ describeCalls: 0, registered: 2, disposed: 1 })
  })

  it('ignores missing or unloaded configs without changing the tool gate', () => {
    const harness = createHarness({
      initial: {
        agentOpenTools: true,
      },
    })
    // The injection-time gate sync may describe once; that is mount cost,
    // not the first-turn read path measured here.
    expect(harness.stats()).toEqual({ describeCalls: 1, registered: 1, disposed: 0 })

    harness.resetDescribeCount()
    expect(harness.face.readPrefs()).toBe(SIDEBAR_PREFS_DEFAULTS)
    harness.fiber.effectiveConfig = Config({ ...SIDEBAR_PREFS_DEFAULTS })
    harness.fiber.signal = AbortSignal.abort()
    expect(harness.face.readPrefs()).toBe(SIDEBAR_PREFS_DEFAULTS)
    expect(harness.stats()).toEqual({ describeCalls: 0, registered: 1, disposed: 0 })
  })

  it('get reuses one describe for the returned view and the gate sync', () => {
    const harness = createHarness({
      initial: {
        agentOpenTools: true,
      },
    })
    const face = harness.face.getSettings()!
    harness.resetDescribeCount()

    const view = face.get()
    expect(view.revision).toBe(0)
    expect((view.value as { agentOpenTools?: boolean }).agentOpenTools).toBe(true)
    expect(harness.stats()).toEqual({ describeCalls: 1, registered: 1, disposed: 0 })
  })

  it('update reads once after writing and keeps the revision guard', async () => {
    const harness = createHarness({
      initial: {
        agentOpenTools: false,
      },
    })
    const face = harness.face.getSettings()!
    harness.resetDescribeCount()

    const view = await face.update({ agentOpenTools: true }, 0)
    expect((view.value as { agentOpenTools?: boolean }).agentOpenTools).toBe(true)
    expect(view.revision).toBe(1)
    expect(harness.updates).toEqual([
      {
        ns: ENTRY_ID,
        patch: { agentOpenTools: true },
        expectedRevision: 0,
      },
    ])
    expect(harness.stats()).toEqual({ describeCalls: 1, registered: 1, disposed: 0 })

    // A stale revision is still refused by the settings seam before any
    // post-write describe runs, so the tool gate is left untouched.
    harness.resetDescribeCount()
    await expect(face.update({ agentOpenTools: false }, 0)).rejects.toThrow(/revision mismatch/)
    expect(harness.stats()).toEqual({ describeCalls: 0, registered: 1, disposed: 0 })
  })

  it('keeps a live tool registration when the row is temporarily absent (#951)', () => {
    const harness = createHarness({
      initial: {
        agentOpenTools: true,
      },
    })
    const face = harness.face.getSettings()!
    expect(harness.stats()).toEqual({ describeCalls: 1, registered: 1, disposed: 0 })

    // A remount window omits the row from describe(): that is "unknown",
    // never an explicit off, and the read still describes only once.
    harness.setValue(undefined)
    harness.resetDescribeCount()
    expect(face.get()).toEqual({ value: undefined, revision: undefined })
    expect(harness.stats()).toEqual({ describeCalls: 1, registered: 1, disposed: 0 })

    // A thrown describe is the same unknown for the gate; the error still
    // reaches the caller after that single failed read.
    harness.setDescribeThrows(true)
    harness.resetDescribeCount()
    expect(() => face.get()).toThrow(/settings service is unavailable/)
    expect(harness.stats()).toEqual({ describeCalls: 1, registered: 1, disposed: 0 })
  })
})
