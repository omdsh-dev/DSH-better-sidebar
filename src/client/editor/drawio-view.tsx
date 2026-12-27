import type { EditorToolbarState, FileViewerProps } from '../service.ts'
/**
 * Editable draw.io viewer backed by draw.io's Embed Mode (`proto=json`) iframe.
 *
 * Saves flow through the sidebar's existing `/sidebar/write` route with
 * `mtimeMs` optimistic concurrency: an external edit on disk raises the shared
 * conflict banner instead of silently overwriting the file, and reloading from
 * disk pushes the fresh XML back into the live canvas.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { t } from '../locales/index.ts'
import { api, SidebarApiError } from '../shell/api.ts'
import { isDarkScheme, subscribeColorScheme } from '../shell/theme.ts'
import { ActionButton } from '../ui/index.ts'
import {
  DRAWIO_EMBED_URL_KEY,
  encodeDrawioLoad,
  encodeDrawioStatus,
  normalizeDrawioXml,
  parseDrawioMessage,
  resolveDrawioEmbedTarget,
} from './drawio-embed.ts'
import editorCss from './editor.module.css'
import css from './preview.module.css'

/** Stable empty blob for pluginSettings reads (keeps useSyncExternalStore pure). */
const EMPTY_PLUGIN_BLOB: Record<string, unknown> = {}

function basenameOf(path: string): string {
  return path.split(/[/\\]/u).pop() ?? path
}

/**
 * Mount an embedded draw.io editor for one `.drawio` / `.dio` file.
 *
 * Switching between two `.drawio` files in merged mode reuses the live iframe
 * without reloading the editor bundle; toggling the host color scheme reloads
 * the iframe with the new `dark` parameter while preserving any unsaved XML.
 */
export function DrawioView(props: FileViewerProps) {
  const {
    content,
    largeFile,
    mtimeMs,
    onReload,
    onToolbarControls,
    onToolbarState,
    path,
    scope,
    store,
    toolbar,
  } = props

  const pluginBlob = useSyncExternalStore(
    useCallback((callback: () => void) => store.subscribe(callback), [store]),
    useCallback(() => store.getSnapshot().prefs.pluginSettings.drawio ?? EMPTY_PLUGIN_BLOB, [store]),
  )
  const dark = useSyncExternalStore(subscribeColorScheme, isDarkScheme)

  const configuredEmbedUrl = pluginBlob[DRAWIO_EMBED_URL_KEY]
  const target = useMemo(
    () => resolveDrawioEmbedTarget(configuredEmbedUrl, dark),
    [configuredEmbedUrl, dark],
  )

  const editable = content !== undefined && largeFile === undefined && target !== null
  const hostToolbar = toolbar === 'host'
  const docKey = `${scope.sessionId}\0${path}`
  const fileTitle = basenameOf(path)

  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const readyRef = useRef(false)
  const docKeyRef = useRef(docKey)
  const fileTitleRef = useRef(fileTitle)
  const scopeRef = useRef(scope)
  const pathRef = useRef(path)
  const targetOriginRef = useRef(target?.origin ?? '')
  const mtimeRef = useRef<number | undefined>(mtimeMs)
  const savedXmlRef = useRef<string>(content === undefined
? ''
: normalizeDrawioXml(content))
  const draftXmlRef = useRef<string>(savedXmlRef.current)
  const dirtyRef = useRef(false)
  const savingRef = useRef(false)
  const reloadPendingRef = useRef(false)
  const lastToolbarRef = useRef('')

  const [dirty, setDirty] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [saveState, setSaveState] = useState<EditorToolbarState['saveState']>('idle')
  const [frameReady, setFrameReady] = useState(false)

  // Keep synchronous refs aligned with the latest props for message/save handlers.
  fileTitleRef.current = fileTitle
  scopeRef.current = scope
  pathRef.current = path
  targetOriginRef.current = target?.origin ?? ''

  const postToFrame = useCallback((payload: string): void => {
    const win = iframeRef.current?.contentWindow
    const origin = targetOriginRef.current
    if (win === null || win === undefined || origin === '')
return
    win.postMessage(payload, origin)
  }, [])

  // Reset iframe readiness whenever the iframe src itself changes (theme or custom URL).
  const frameSrc = target?.src ?? ''
  useEffect(() => {
    readyRef.current = false
    setFrameReady(false)
  }, [frameSrc])

  // Synchronize document identity and incoming disk bytes.
  useEffect(() => {
    const switched = docKeyRef.current !== docKey
    docKeyRef.current = docKey
    mtimeRef.current = mtimeMs

    if (content === undefined)
return
    const nextXml = normalizeDrawioXml(content)

    const prevSaved = savedXmlRef.current
    if (switched || !dirtyRef.current || reloadPendingRef.current) {
      const wasReload = reloadPendingRef.current
      reloadPendingRef.current = false
      savedXmlRef.current = nextXml
      draftXmlRef.current = nextXml
      dirtyRef.current = false
      setDirty(false)
      setConflict(false)
      if (switched || wasReload || nextXml !== prevSaved) {
        setSaveState('idle')
        if (readyRef.current) {
          postToFrame(encodeDrawioLoad(nextXml, fileTitle))
          postToFrame(encodeDrawioStatus('', false))
        }
      }
    }
  }, [
content,
docKey,
fileTitle,
mtimeMs,
postToFrame,
])

  const save = useCallback((explicitXml?: string): void => {
    if (!editable || savingRef.current)
return
    const startedKey = docKeyRef.current
    const xml = explicitXml ?? draftXmlRef.current
    savingRef.current = true
    setSaveState('saving')
    api.fsWrite(scopeRef.current, pathRef.current, xml, mtimeRef.current ?? null).then((result) => {
      savingRef.current = false
      if (docKeyRef.current !== startedKey)
return
      if (typeof result.mtimeMs === 'number')
mtimeRef.current = result.mtimeMs
      savedXmlRef.current = xml
      setConflict(false)
      if (draftXmlRef.current !== xml) {
        dirtyRef.current = true
        setDirty(true)
        setSaveState('idle')
      }
 else {
        dirtyRef.current = false
        setDirty(false)
        setSaveState('saved')
        postToFrame(encodeDrawioStatus('', false))
      }
    }).catch((error: unknown) => {
      savingRef.current = false
      if (docKeyRef.current !== startedKey)
return
      if (error instanceof SidebarApiError && error.code === 'fs-conflict') {
        setConflict(true)
        setSaveState('idle')
        postToFrame(encodeDrawioStatus(t('saveConflict'), true))
        return
      }
      setSaveState('failed')
      postToFrame(encodeDrawioStatus(t('drawioSaveFailed'), true))
    })
  }, [editable, postToFrame])

  const reloadAfterConflict = useCallback((): void => {
    reloadPendingRef.current = true
    setConflict(false)
    onReload?.()
  }, [onReload])

  // Bridge draw.io Embed Mode postMessage events (strict source + origin check).
  useEffect(() => {
    if (!editable || target === null)
return
    const onMessage = (event: MessageEvent): void => {
      const frameWin = iframeRef.current?.contentWindow
      if (frameWin === null || frameWin === undefined)
return
      if (event.source !== frameWin || event.origin !== target.origin)
return
      const msg = parseDrawioMessage(event.data)
      if (msg === null)
return
      switch (msg.event) {
        case 'init':
          readyRef.current = true
          postToFrame(encodeDrawioLoad(draftXmlRef.current, fileTitleRef.current))
          if (dirtyRef.current)
postToFrame(encodeDrawioStatus('', true))
          break
        case 'load':
          setFrameReady(true)
          break
        case 'autosave': {
          draftXmlRef.current = msg.xml
          const isDirty = msg.xml !== savedXmlRef.current
          dirtyRef.current = isDirty
          setDirty(isDirty)
          if (isDirty) {
setSaveState(prev => (prev === 'saved'
? 'idle'
: prev))
}
          break
        }
        case 'save':
          draftXmlRef.current = msg.xml
          save(msg.xml)
          break
        case 'exit':
          break
      }
    }
    window.addEventListener('message', onMessage)
    return () => { window.removeEventListener('message', onMessage) }
  }, [editable, postToFrame, save, target])

  // Report toolbar state and save command to EditorHost's merged header.
  useEffect(() => {
    if (!hostToolbar)
return
    const state: EditorToolbarState = {
      modes: false,
      mode: 'edit',
      dirty,
      editable,
      ...(largeFile !== undefined
? { largeFile: true }
: {}),
      saveState,
    }
    const key = JSON.stringify(state)
    if (lastToolbarRef.current === key)
return
    lastToolbarRef.current = key
    onToolbarState?.(state)
  }, [
dirty,
editable,
hostToolbar,
largeFile,
onToolbarState,
saveState,
])

  useEffect(() => {
    if (!hostToolbar)
return
    onToolbarControls?.({
      setMode: () => {},
      save: () => { save() },
    })
    return () => { onToolbarControls?.(null) }
  }, [hostToolbar, onToolbarControls, save])

  if (largeFile !== undefined) {
    return (
      <div className={css.editorDrawioError} data-drawio-embed="error">
        <span>{t('drawioCannotLoad')}</span>
        <span className={css.editorDrawioErrorDetail}>{t('drawioLargeFile', { size: largeFile.size })}</span>
      </div>
    )
  }
  if (content === undefined) {
    return (
      <div className={css.editorDrawioError} data-drawio-embed="error">
        <span>{t('drawioCannotLoad')}</span>
        <span className={css.editorDrawioErrorDetail}>{t('drawioNoContent')}</span>
      </div>
    )
  }
  if (target === null) {
    return (
      <div className={css.editorDrawioError} data-drawio-embed="error">
        <span>{t('drawioCannotLoad')}</span>
        <span className={css.editorDrawioErrorDetail}>{t('drawioInvalidEmbedUrl')}</span>
      </div>
    )
  }

  return (
    <div className={css.editorDrawio} data-drawio-embed={frameReady ? 'ready' : 'loading'}>
      {conflict && (
        <div className={editorCss.editorBanner}>
          {t('saveConflict')}
          <ActionButton
            variant="link"
            size="sm"
            className={editorCss.editorBannerAction}
            onClick={reloadAfterConflict}
          >
            {t('saveConflictReload')}
          </ActionButton>
        </div>
      )}
      <div className={css.editorDrawioStage}>
        <iframe
          ref={iframeRef}
          className={css.editorDrawioFrame}
          src={target.src}
          title={t('drawioEditorTitle', { name: fileTitle })}
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"
          referrerPolicy="no-referrer"
        />
        <div className={css.editorDrawioDragShield} aria-hidden="true" />
      </div>
    </div>
  )
}
