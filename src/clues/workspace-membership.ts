interface WorkspaceRegistryLike {
  list: () => readonly { readonly id: string, readonly sessionIds: readonly string[] }[]
}

/**
 * 浏览器回查和线索注入都以宿主登记的会话归属为准。同一目录可以对应多个工作区，
 * 未登记的会话也可能在该目录中运行。每次读取实时索引，找到首个成员匹配即停止。
 */
export function workspaceIdForSession(
  ctx: { get?: (name: string) => unknown },
  sessionId: string,
  onUnavailable?: () => void,
): string | undefined {
  try {
    const registry = ctx.get?.('workspaceRegistry') as WorkspaceRegistryLike | undefined
    if (typeof registry?.list === 'function') {
      const owner = registry.list().find(({ sessionIds }) => Array.isArray(sessionIds) && sessionIds.includes(sessionId))
      return typeof owner?.id === 'string' && owner.id !== ''
        ? owner.id
        : undefined
    }
  }
  catch {
    // 宿主服务暂不可用时跳过线索，不影响当前回合。
  }
  onUnavailable?.()
  return undefined
}
