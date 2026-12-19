import type { SidechatList, SidechatListRow } from '../../src/client/sidechat/sidechat-list.ts'
/**
 * The plugin's actions beside the host Session title of an OFFICIAL side
 * conversation (see src/client/sidechat-header.tsx).
 *
 * The component itself is host chrome; what this spec pins is the contract the
 * two actions stand on:
 * 1. SIBLINGS come from the source's `sideConversations` projection, so the
 *    switch menu lists exactly what the official Session panel lists; before
 *    that projection is loaded the live rows answer the same question, and a
 *    subagent child is never offered as a sibling.
 * 2. The seat is taken through `conversation.session.header.actions`, the
 *    public header slot — not a second tab type — so the actions appear inside
 *    the official tab and nowhere else.
 */
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { registerSidechatComposerMenu } from '../../src/client/sidechat/sidechat-header.tsx'
import { sidechatChildrenOf, sidechatSiblingsOf } from '../../src/client/sidechat/sidechat-list.ts'

type List = SidechatList

/** Build one session-list snapshot from row tuples. */
function listOf(rows: Array<[id: string, origin: 'side' | 'subagent' | undefined, parentId?: string]>, projected?: Record<string, string[]>): List {
  const byId: Record<string, SidechatListRow> = {}
  for (const [id, origin, parentId] of rows) {
    byId[id] = {
      id,
      displayTitle: id,
      ...(origin === undefined
        ? {}
        : { origin }),
      ...(parentId === undefined
        ? {}
        : { parentId }),
    }
  }
  return {
    byId,
    ...(projected === undefined
      ? {}
      : {
          projectionsBySession: Object.fromEntries(Object.entries(projected).map(([id, ids]) => [
            id,
            {
              values: { sideConversations: ids },
            },
          ])),
        }),
  }
}

describe('side-conversation header actions', () => {
  it('lists the projected siblings of the source, excluding the open conversation', () => {
    const list = listOf([
      ['main', undefined],
      ['a', 'side', 'main'],
      ['b', 'side', 'main'],
      ['c', 'side', 'main'],
    ], {
      main: ['a', 'b', 'c'],
    })
    expect(sidechatSiblingsOf(list, 'a', 'main').map(row => row.id)).toEqual(['b', 'c'])
  })

  it('falls back to the live rows before the projection loads', () => {
    const list = listOf([
      ['main', undefined],
      ['a', 'side', 'main'],
      ['b', 'side', 'main'],
      ['orphan', 'side', 'other'],
    ])
    expect(sidechatSiblingsOf(list, 'a', 'main').map(row => row.id)).toEqual(['b'])
  })

  it('lists every child for the hub, including the open one', () => {
    const list = listOf([
      ['main', undefined],
      ['a', 'side', 'main'],
      ['b', 'side', 'main'],
    ])
    expect(sidechatChildrenOf(list, 'main').map(row => row.id)).toEqual(['a', 'b'])
  })

  it('never offers a subagent child as a side conversation', () => {
    const list = listOf([
      ['main', undefined],
      ['a', 'side', 'main'],
      ['sub', 'subagent', 'main'],
    ])
    expect(sidechatSiblingsOf(list, 'a', 'main').map(row => row.id)).toEqual([])
  })

  it('takes the public header-action seat and returns its disposer', () => {
    const registered: string[] = []
    const disposed: string[] = []
    const disposer = (): void => { disposed.push('actions') }
    const ctx = {
      slots: {
        inject: (key: string, callback: () => () => void) => {
          registered.push(key)
          return callback()
        },
        register: (options: { name: string }) => {
          registered.push(options.name)
          return disposer
        },
      },
    }
    const release = registerSidechatComposerMenu(ctx as never)
    expect(registered).toEqual(['conversation.input.left', 'conversation.input.left'])
    expect(release).toBe(disposer)
    release()
    expect(disposed).toEqual(['actions'])
  })
})
