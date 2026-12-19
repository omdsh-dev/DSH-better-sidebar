import type { NativeGuideEntry } from './guide-catalog.ts'

/** Draw the registered icon or the native guide's cube for an entry without one. */
export function GuideEntryIcon({ icon: Icon }: Pick<NativeGuideEntry, 'icon'>) {
  if (Icon !== undefined)
    return <Icon size={16} />
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 2.5 12.9 5.2v5.6L8 13.5l-4.9-2.7V5.2z" />
      <path d="M3.1 5.2 8 7.9l4.9-2.7M8 7.9v5.6" strokeLinecap="round" />
    </svg>
  )
}
