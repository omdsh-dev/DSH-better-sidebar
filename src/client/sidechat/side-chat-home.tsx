import type { Context } from '../../shared/context-types.ts'
import type { OfficialSidechatEnsure, OfficialSidechatVersionCheck } from './sidechat-install.ts'
import type { SidechatListRow, SidechatSessionsFace } from './sidechat-list.ts'
import type { OfficialSidechatFailureKey } from './sidechat-official.tsx'
import { StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
/**
 * The plugin's Side chat page: the hub for the OFFICIAL plugin's side
 * conversations.
 *
 * The conversation itself is the official plugin's tab — one page per side
 * conversation, host Chat view and host composer (see sidechat-official.tsx).
 * This page is what the plugin still owns around it:
 *
 * - the entry: "new side conversation" forks the current conversation with the
 *   host's own semantics and opens the official tab;
 * - the management: the current conversation's side conversations, listed from
 *   the same `sideConversations` projection the official Session panel section
 *   reads, so a closed tab is still here to reopen (closing a tab is not
 *   closing the conversation);
 * - the install step: on a deployment without the official plugin, the page
 *   explains that and offers the one action that fixes it.
 *
 * It deliberately renders no transcript and no composer: a second conversation
 * view would be the backend this page replaced.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { sidechatTabIcon } from '../builtins/tab-icons.tsx'
import { t } from '../locales/index.ts'
import { ActionButton, Callout, EmptyState, ListRow, SidebarToolbar } from '../ui/index.ts'
import css from './sidechat-home.module.css'
import { ensureOfficialSidechat, officialSidechatVersionOf, reinstallOfficialSidechat } from './sidechat-install.ts'
import {
  EMPTY_SIDECHAT_LIST,
  openSidechatTab,
  sidechatChildrenOf,

} from './sidechat-list.ts'
import {
  officialSidechatFailureKey,

  officialSidechatStateOf,
  openOfficialSidechat,
  sidechatSourceOf,
} from './sidechat-official.tsx'

/** Props the plugin's tab component receives for this page. */
export interface SideChatHomeProps {
  ctx: Context
  sessionId: string
}

/**
 * One line describing the install outcome (absent while nothing ran).
 * @param outcome - the last install attempt's result, if any.
 * @param reinstalled - whether the last attempt was a reinstall.
 * @returns the message, or undefined before the first attempt.
 */
function outcomeMessage(outcome: OfficialSidechatEnsure | undefined, reinstalled = false): string | undefined {
  if (outcome === undefined || outcome.kind === 'ready')
    return undefined
  if (outcome.kind === 'reload-required')
    return t(reinstalled ? 'sideChatOfficialReinstalled' : 'sideChatOfficialReady')
  if (outcome.kind === 'restart-required')
    return t('sideChatOfficialRestart')
  return `${t('sideChatOfficialFailed')}: ${outcome.message}`
}

/** The host's plugin-manager navigation face, when the Plugins page exists. */
interface PluginNavigationFace {
  openList?: () => void
}

/** Open the host's plugin manager, or undefined on a host without it. */
function openPluginsOf(ctx: Context): (() => void) | undefined {
  const navigation = ctx.get('pluginNavigation') as unknown as PluginNavigationFace | undefined
  return typeof navigation?.openList === 'function'
    ? () => { navigation.openList!() }
    : undefined
}

/**
 * Render the hub for one conversation's side conversations.
 * @param props - the client context and the conversation the page is bound to.
 * @returns the page body.
 */
export function SideChatHome({ ctx, sessionId }: SideChatHomeProps) {
  const sessions = ctx.get('sessions') as unknown as SidechatSessionsFace | undefined
  const store = sessions?.list
  // Stable identities: React resubscribes whenever either closure changes, and
  // the host list notifies on every session mutation.
  const subscribe = useCallback(
    (onChange: () => void) => (store === undefined
      ? () => {}
      : store.subscribe(onChange)),
    [store],
  )
  const snapshot = useCallback(() => store?.getSnapshot() ?? EMPTY_SIDECHAT_LIST, [store])
  const list = useSyncExternalStore(subscribe, snapshot)
  const state = officialSidechatStateOf(ctx)
  const [versionCheck, setVersionCheck] = useState<OfficialSidechatVersionCheck | undefined>(undefined)
  const [busy, setBusy] = useState<'new' | 'install' | 'reinstall' | undefined>(undefined)
  const [outcome, setOutcome] = useState<OfficialSidechatEnsure | undefined>(undefined)
  const [reinstalled, setReinstalled] = useState(false)
  const [failure, setFailure] = useState<OfficialSidechatFailureKey | null>(null)
  const children: SidechatListRow[] = sidechatChildrenOf(list, sessionId)

  useEffect(() => {
    let live = true
    void officialSidechatVersionOf(ctx).then((check) => {
      if (live)
        setVersionCheck(check)
    }, () => {})
    return () => { live = false }
  }, [ctx])

  const mismatch = versionCheck?.kind === 'mismatch'
    ? versionCheck
    : undefined
  const needsReinstall = mismatch !== undefined || state === 'outdated'

  const create = (): void => {
    if (busy !== undefined)
      return
    setBusy('new')
    setFailure(null)
    void openOfficialSidechat(ctx, sidechatSourceOf(ctx, sessionId), '').catch((error: unknown) => {
      console.error('[dsh-better-sidebar] new side conversation failed:', error)
      setFailure(officialSidechatFailureKey(error))
    }).finally(() => { setBusy(undefined) })
  }

  const install = (): void => {
    if (busy !== undefined)
      return
    setBusy('install')
    void ensureOfficialSidechat(ctx).then((result) => { setOutcome(result) }).finally(() => { setBusy(undefined) })
  }

  const reinstall = (): void => {
    if (busy !== undefined || reinstalled)
      return
    setBusy('reinstall')
    setFailure(null)
    void reinstallOfficialSidechat(ctx).then((result) => {
      setOutcome(result)
      if (result.kind === 'reload-required')
        setReinstalled(true)
    }).finally(() => { setBusy(undefined) })
  }

  const outcomeText = outcomeMessage(outcome, reinstalled)
  const openPlugins = openPluginsOf(ctx)

  return (
    <div className={css.page} data-sidebar-surface="sidechat-hub" data-better-sidechat-state={needsReinstall ? 'reinstall' : state}>
      <SidebarToolbar
        start={<span className={css.title}>{t('sideChat')}</span>}
        end={state === 'ready' && !needsReinstall
          ? (
              <ActionButton variant="outline" size="sm" busy={busy === 'new'} onClick={create} data-better-sidechat-new="">
                {t('sideChatNew')}
              </ActionButton>
            )
          : undefined}
      />
      <div className={css.body}>
        {needsReinstall
          ? (
              <EmptyState
                icon={sidechatTabIcon(20)}
                title={t('sideChatOfficialReinstallTitle')}
                description={mismatch === undefined
                  ? t('sideChatOfficialReinstallDesc')
                  : `${t('sideChatOfficialReinstallDetail', { installed: mismatch.installed, host: mismatch.host })} ${t('sideChatOfficialReinstallDesc')}`}
                actions={(
                  <>
                    <ActionButton variant="primary" busy={busy === 'reinstall'} disabled={reinstalled} onClick={reinstall} data-better-sidechat-reinstall="">
                      {busy === 'reinstall'
                        ? t('sideChatOfficialReinstalling')
                        : t('sideChatOfficialReinstall')}
                    </ActionButton>
                    {openPlugins !== undefined && (
                      <ActionButton variant="outline" onClick={openPlugins} data-better-sidechat-open-plugins="">
                        {t('sideChatOfficialOpenPlugins')}
                      </ActionButton>
                    )}
                  </>
                )}
              />
            )
          : state === 'missing'
            ? (
                <EmptyState
                  icon={sidechatTabIcon(20)}
                  title={t('sideChatOfficialTitle')}
                  description={t('sideChatOfficialDesc')}
                  actions={(
                    <ActionButton variant="primary" busy={busy === 'install'} onClick={install}>
                      {busy === 'install'
                        ? t('sideChatOfficialInstalling')
                        : t('sideChatOfficialInstall')}
                    </ActionButton>
                  )}
                />
              )
            : children.length === 0
              ? (
                  <EmptyState
                    icon={sidechatTabIcon(20)}
                    title={t('sideChatEmpty')}
                    description={t('sideChatEmptyDesc')}
                  />
                )
              : (
                  <div className={css.list} data-better-sidechat-list="">
                    {children.map(row => (
                      <ListRow
                        key={row.id}
                        title={row.displayTitle}
                        titleAs="button"
                        onTitleClick={() => { openSidechatTab(ctx, sessionId, row.id) }}
                        leading={row.running === true
                          ? <StateDot state="ongoing" size={8} />
                          : undefined}
                        data-better-sidechat-row={row.id}
                      />
                    ))}
                  </div>
                )}
        {outcomeText !== undefined && (
          <Callout
            tone={outcome?.kind === 'failed'
              ? 'warn'
              : 'neutral'}
            data-better-sidechat-outcome={outcome?.kind}
          >
            {outcomeText}
          </Callout>
        )}
        {failure !== null && (
          <Callout tone="warn" data-better-sidechat-failure={failure}>
            {t(failure)}
          </Callout>
        )}
      </div>
    </div>
  )
}
