/**
 * 兼容层:老 API `Session.create(id, seed?, header?, inheritedEventCount?)`
 * 在 DSH 0.2.3-alpha.4 中拆为 checkSessionLog + ArraySessionData + Session.fromData。
 * 测试经此工厂保持原语义(合成最小 header 的行为与老 create 一致)。
 */
import { checkSessionLog, isSurfaceEligibleType, SESSION_FORMAT_VERSION, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader, SessionId, SessionSeedEventState } from '@deepseek-ai/dsh-session'
import { Session } from '@deepseek-ai/dsh-session-store'
import { foldSurface } from '@deepseek-ai/dsh-session-store'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'

export function createDetachedSession(
  id: SessionId,
  seed?: readonly SessionEvent[],
  header?: SessionHeader,
  inheritedEventCount?: SessionLogOffset,
): Session {
  // CI 从 npm 安装(解析 lib/types 面),本地 dev 树解析 src 面;两面的 SessionHeader/SessionEvent
  // 名义不同,交叉断言会互相报 TS2345,统一桥到 never 再落构造。
  const hdr = (header ?? { version: 4 as const, id, createdAt: Date.now(), isSeeded: false }) as never as SessionHeader
  const log = checkSessionLog(id, hdr, seed, inheritedEventCount, 'detached')
  return Session.fromData(new ArraySessionData(log), { mode: 'create' })
}

/** 老 Session.fromRestore(id, events, header, inheritedEventCount, mode) 的等价物。 */
export function createRestoredSession(
  id: SessionId,
  events: readonly SessionEvent[],
  header: SessionHeader,
  inheritedEventCount: SessionLogOffset,
  mode: SessionSeedEventState,
): Session {
  const log = checkSessionLog(id, header, events, inheritedEventCount, mode)
  return Session.fromData(new ArraySessionData(log), { mode: 'restore' })
}

/** Shared-core surface kit for specs. */
import type { SurfaceKit } from '../src/sidechat-core.ts'
export const hostSurfaceKit = { fold: foldSurface as SurfaceKit['fold'], isSurfaceEligibleType }
