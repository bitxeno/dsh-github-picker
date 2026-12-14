/**
 * The composer picker for dsh-github-picker: a GitHub-mark button mounted into
 * the composer's right tool row (the `conversation.input.right` list slot, the
 * seat just before the send button). Clicking it opens a searchable popup of
 * the workspace repository's issues and pull requests — fetched from the host
 * search once per open (the per-session cache keeps it hot). The state filter
 * is a host search qualifier (`is:open` / `is:closed`); the text query is
 * ranked locally per keystroke. Picking one inserts the configured reference
 * text (`@owner/repo#number` or the GitHub URL) into the draft through the
 * framework input machine (`inputActions.setDraft`), so the Host's mention
 * scanner always marks the pick.
 *
 * The popup is a plain sibling of the button inside a relative wrapper — no
 * portal, the same anchoring as the reference dsh-skill-picker. Its box is
 * fitted to the visual viewport by `placement.ts`: on a phone the width
 * shrinks to the screen, and when neither side of the button has room (a
 * landscape phone, or the keyboard up) it becomes a bottom sheet. A search
 * failure renders as one localized hint row instead of a silent close. The
 * control is always mounted (the plugin has no enable switch).
 */
// Type-only: brings the conversation slot declarations, the session
// standard kit (sessionId / useInput / inputActions), and the renderer's
// ctx.slots service into the program.
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-client-connection/client'
import type { GitHubEntry, GitHubRepoRef, GitHubSearchResult, GhPickerSettings } from '../contract.ts'
import { rankEntries, STATE_FILTERS, type SearchErrorKind, type StateFilter } from './search.ts'
import { AlertIcon, ExternalLinkIcon, GitHubMarkIcon, ghIcon } from './icons.tsx'
import type { NS, GhPickerKey } from './locales.ts'
import { RESULT_TTL_MS } from './cache.ts'
import {
  TOUCH_TOP_INSET,
  clipBoxFor,
  computePopupPlacement,
  prefersCoarsePointer,
  readViewport,
  type PopupPlacement,
} from './placement.ts'

/** The locale key of the hint row for one search failure kind. */
export const ERROR_HINT_KEY: Record<SearchErrorKind, GhPickerKey> = {
  'no-repo': 'picker.no-repo',
  'gh-missing': 'picker.error.gh-missing',
  'not-authenticated': 'picker.error.not-authenticated',
  'rate-limited': 'picker.error.rate-limited',
  'repo-not-found': 'picker.error.repo-not-found',
  'network': 'picker.error.network',
  'unknown': 'picker.error.unknown',
}

/** localStorage key keeping the state filter across page reloads. */
const STATE_FILTER_STORAGE_KEY = 'github-picker:state-filter'

/** The last chosen state filter, or 'all' when nothing (valid) was stored. */
const loadStoredStateFilter = (): StateFilter => {
  try {
    const stored = localStorage.getItem(STATE_FILTER_STORAGE_KEY)
    if (stored !== null && (STATE_FILTERS as readonly string[]).includes(stored)) return stored as StateFilter
  } catch {
    // Storage unavailable (privacy mode, sandboxed frame) — fall back to 'all'.
  }
  return 'all'
}

/** Persist the state filter; storage failures are silently ignored. */
const storeStateFilter = (filter: StateFilter): void => {
  try {
    localStorage.setItem(STATE_FILTER_STORAGE_KEY, filter)
  } catch {
    // Storage unavailable — the filter just stays session-local.
  }
}

/**
 * The GitHub search qualifier for one state filter ('is:open' / 'is:closed');
 * the Host searches with it, so every fetched page contains only matching
 * entries and paging cannot run away trying to fill a locally filtered list.
 */
const stateQuery = (filter: StateFilter): string => (filter === 'all' ? '' : `is:${filter}`)

/**
 * The cached snapshot the popup can show instantly on (re)open: the first
 * page a previous open settled, however stale. Absent on the very first open.
 */
export interface PickerCachedPage {
  readonly entries: readonly GitHubEntry[]
  readonly repo: GitHubRepoRef
  readonly truncated: boolean
  readonly at: number
}

/** The injected business face (the reserved hooks compartment binds `useSettings`). */
export interface PickerInjected {
  hooks: {
    settings: ObservableSnapshot<GhPickerSettings>
  }
  /** The Remote-backed search seam (per-session, per-page cache, host-owned data). */
  search(query: string, page: number, sessionId: SessionId, signal: AbortSignal): Promise<GitHubSearchResult>
  /**
   * The settled first page for one state filter, hot or stale — instant
   * re-display on reopen while a background refresh runs. Undefined when
   * nothing has settled yet for that filter (the cold loading path).
   */
  cached(query: string, sessionId: SessionId): PickerCachedPage | undefined
  /**
   * Force a revalidation of one query page (background refresh behind the
   * cached list). Resolves with the fresh page; rejects on failure, in
   * which case the cached snapshot stays on screen.
   */
  refresh(query: string, page: number, sessionId: SessionId, signal: AbortSignal): Promise<GitHubSearchResult>
}

/** Full component props: owner InputZone + session kit + injected face + locale seat. */
export type PickerProps = PropsRuntime<'conversation.input.right'> & InjectFace<PickerInjected> & PropsLocale<typeof NS>

/**
 * The popup's load lifecycle (entries accumulate across pages). `refreshing`
 * marks a background revalidation running behind a ready (cached) list — the
 * popup shows the thin top loading bar while it lasts.
 */
type LoadState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'loading' }
  | { readonly phase: 'ready'; readonly entries: readonly GitHubEntry[]; readonly repo: GitHubRepoRef; readonly page: number; readonly truncated: boolean; readonly at: number; readonly refreshing?: boolean }
  | { readonly phase: 'error'; readonly kind: SearchErrorKind }

/** Row height matches the resident chrome (access mode, plan, attach, model). */
const buttonStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '28px',
  height: '28px',
  margin: '0 2px',
  padding: '0',
  border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.25))',
  borderRadius: '8px',
  background: 'transparent',
  color: 'var(--dsw-alias-label-secondary, #c9d2e0)',
  cursor: 'pointer',
  flex: 'none',
}

const popoverStyle = {
  position: 'absolute',
  bottom: 'calc(100% + 8px)',
  right: '0',
  width: '360px',
  maxHeight: '340px',
  display: 'flex',
  flexDirection: 'column',
  background: 'var(--dsw-specific-tip, #1e2533)',
  border: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.35))',
  borderRadius: '12px',
  boxShadow: '0 8px 28px rgba(0,0,0,0.35)',
  overflow: 'hidden',
  zIndex: 1000,
} as const

/** The popup's inline placement, overriding the default desktop anchoring. */
function placementStyle(placement: PopupPlacement): CSSProperties {
  return {
    left: `${placement.offsetLeft}px`,
    right: 'auto',
    width: `${placement.width}px`,
    maxHeight: `${placement.maxHeight}px`,
    ...(placement.offsetTop === undefined ? {} : { top: `${placement.offsetTop}px`, bottom: 'auto' }),
    ...(placement.offsetBottom === undefined ? {} : { bottom: `${placement.offsetBottom}px`, top: 'auto' }),
  }
}

const searchRowStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '0',
  margin: '8px',
} as const

// One joined control: the outer group owns the single border, radius, and
// background, while the input and the select render borderless inside it.
// This keeps the two halves pixel-identical (a native select otherwise paints
// its own OS gradient and ignores the shared background/border).
const searchGroupStyle = {
  display: 'flex',
  alignItems: 'stretch',
  flex: '1 1 auto',
  minWidth: '0',
  height: '30px',
  border: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.3))',
  borderRadius: '8px',
  background: 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.1))',
  overflow: 'hidden',
} as const

const searchStyle = {
  boxSizing: 'border-box',
  flex: '1 1 auto',
  width: '100%',
  minWidth: '0',
  height: '100%',
  padding: '0 10px',
  border: 'none',
  background: 'transparent',
  color: 'var(--dsw-alias-label-primary, #e6ebf2)',
  fontSize: '13px',
  outline: 'none',
} as const

const clearButtonStyle = {
  position: 'absolute',
  top: '50%',
  right: '6px',
  transform: 'translateY(-50%)',
  width: '18px',
  height: '18px',
  padding: '0',
  border: 'none',
  borderRadius: '50%',
  background: 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.25))',
  color: 'var(--dsw-alias-label-secondary, rgba(230,235,242,0.6))',
  fontSize: '12px',
  lineHeight: '18px',
  textAlign: 'center',
  cursor: 'pointer',
} as const

const filterSelectStyle = {
  boxSizing: 'border-box',
  flex: 'none',
  height: '100%',
  padding: '0 22px 0 8px',
  border: 'none',
  borderLeft: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.3))',
  borderRadius: '0',
  background: 'transparent',
  backgroundImage: 'url("data:image/svg+xml;utf8,<svg xmlns=\'http://www.w3.org/2000/svg\' width=\'10\' height=\'6\' viewBox=\'0 0 10 6\'><path d=\'M1 1l4 4 4-4\' stroke=\'%238a94a6\' stroke-width=\'1.5\' fill=\'none\' stroke-linecap=\'round\' stroke-linejoin=\'round\'/></svg>")',
  backgroundRepeat: 'no-repeat',
  backgroundPosition: 'right 7px center',
  color: 'var(--dsw-alias-label-primary, #e6ebf2)',
  fontSize: '13px',
  outline: 'none',
  cursor: 'pointer',
  appearance: 'none',
  WebkitAppearance: 'none',
} as const

const listStyle = {
  overflowY: 'auto',
  // Wheel/touch scroll chaining must stop at the popup list — otherwise
  // scrolling past the ends of the list scrolls the conversation behind it.
  overscrollBehavior: 'contain',
  flex: 'auto',
  // A column flex child defaults to min-height:auto, which would let the list
  // grow past the popup's clamped height instead of scrolling inside it.
  minHeight: '0',
  padding: '0 6px 8px',
} as const

const itemStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  width: '100%',
  padding: '7px 10px',
  border: 'none',
  borderRadius: '8px',
  background: 'transparent',
  color: 'var(--dsw-alias-label-primary, #e6ebf2)',
  cursor: 'pointer',
  textAlign: 'left',
} as const

// The row and its trailing link button are siblings inside this relative
// wrapper: the link overlays the row's right edge on hover without being a
// descendant of the row's <button> (nested buttons are invalid and would make
// the click ambiguous). The row keeps its full width; the link sits on top.
const itemRowStyle = {
  position: 'relative',
  display: 'flex',
} as const

// Hover-only "open on GitHub" affordance, pinned over the row's right edge —
// exactly where the issue number sits. On hover the number is hidden (its
// slot is kept so the row height does not shift) and this button takes its
// place, so the original number position is untouched when not hovering.
// `pointerEvents` is toggled alongside opacity so the invisible button never
// intercepts clicks when the row is not hovered.
const linkButtonStyle = {
  position: 'absolute',
  top: '50%',
  right: '4px',
  transform: 'translateY(-50%)',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '22px',
  height: '22px',
  padding: '0',
  border: 'none',
  borderRadius: '6px',
  background: 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.18))',
  color: 'var(--dsw-alias-label-secondary, #c9d2e0)',
  cursor: 'pointer',
  transition: 'opacity 0.12s',
} as const

const itemTitleStyle = {
  flex: '1 1 auto',
  minWidth: '0',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontSize: '13px',
} as const

const itemNumberStyle = {
  flex: 'none',
  color: 'var(--dsw-alias-label-tertiary, #8a94a6)',
  fontSize: '12px',
} as const

const statusStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  padding: '12px',
  color: 'var(--dsw-alias-label-tertiary, #8a94a6)',
  fontSize: '13px',
} as const

/**
 * The background-refresh bar: a 2px indeterminate strip pinned to the
 * popup's top edge. It rides the injected `styles.ts` keyframes
 * (`dsh_atGh_refreshBar`) so one sheet owns all picker motion.
 */
export const refreshBarStyle = {
  position: 'relative',
  flex: 'none',
  height: '2px',
  overflow: 'hidden',
} as const

export const refreshBarFillStyle = {
  position: 'absolute',
  inset: '0 auto 0 0',
  width: '40%',
  borderRadius: '9999px',
  background: 'var(--dsw-alias-label-primary, #e6ebf2)',
  animation: 'dsh_atGh_refreshBar 1.1s ease-in-out infinite',
} as const

/** Row geometry for touch: taller rows and a 16px field (no iOS focus zoom). */
const touchScale = {
  searchFontSize: '16px',
  searchHeight: '36px',
  // The trailing padding keeps the issue number clear of the always-visible
  // open-link button pinned to the row's right edge.
  itemPadding: '10px 34px 10px 10px',
  itemFontSize: '14px',
  clearSize: '22px',
} as const

/**
 * The pick text for one entry under the configured insert format (stays
 * within the mention grammar the Host's pre-step scanner recognizes).
 */
export function pickText(entry: GitHubEntry, repo: GitHubRepoRef, settings: GhPickerSettings): string {
  if (settings.insertFormat === 'ref') {
    return `@${repo.owner}/${repo.name}#${entry.number} `
  }
  return `${entry.url} `
}

/** The composer picker control: the icon button and its searchable popup. */
export function GhPickerButton(props: PickerProps): React.ReactElement {
  const { useSettings, useInput, inputActions, search, cached, refresh, t } = props
  const settings = useSettings((snapshot: GhPickerSettings) => snapshot)
  const input = useInput((snapshot: InputState) => snapshot)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [stateFilter, setStateFilter] = useState<StateFilter>(loadStoredStateFilter)
  const [loadState, setLoadState] = useState<LoadState>({ phase: 'idle' })
  const [loadingMore, setLoadingMore] = useState(false)
  // The number of the row currently hovered (null when none); drives the
  // per-row trailing link button's visibility.
  const [hovered, setHovered] = useState<number | null>(null)
  // Touch devices have no hover, so the open-link button is always visible
  // and the search field grows to 16px (no iOS focus zoom).
  const [coarse] = useState(prefersCoarsePointer)
  // The popup's fitted box (null until the first measurement, when the
  // default desktop anchoring applies for that one paint).
  const [placement, setPlacement] = useState<PopupPlacement | null>(null)
  const boxRef = useRef<HTMLDivElement | null>(null)
  const loadController = useRef<AbortController | undefined>(undefined)
  const fetchingRef = useRef(false)

  // Fit the popup to the visible viewport, and keep it fitted while the
  // viewport moves (rotation, the on-screen keyboard, browser chrome).
  useLayoutEffect(() => {
    if (!open) {
      setPlacement(null)
      return
    }
    const measure = () => {
      const box = boxRef.current
      /* v8 ignore next -- the wrapper is mounted whenever the popup is open */
      if (box === null) return
      // An absolutely positioned popup is clipped by the nearest scrolling
      // ancestor, so fit to that intersection rather than the viewport alone.
      // Touch shells float their menu button over the top-left corner, so the
      // popup keeps clear of it there.
      setPlacement(computePopupPlacement(
        box.getBoundingClientRect(),
        clipBoxFor(box, readViewport(), coarse ? TOUCH_TOP_INSET : 0),
      ))
    }
    measure()
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    const visual = window.visualViewport
    visual?.addEventListener('resize', measure)
    visual?.addEventListener('scroll', measure)
    return () => {
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
      visual?.removeEventListener('resize', measure)
      visual?.removeEventListener('scroll', measure)
    }
  }, [open])

  /**
   * Open (or filter-change) load for page 1: show the settled snapshot
   * instantly when one exists, then revalidate in the background behind the
   * top loading bar. A cold open (no snapshot) shows the loading copy while
   * the first fetch settles; a failed revalidation keeps the snapshot.
   * @param filter - the state filter being loaded.
   */
  const load = useCallback(async (filter: StateFilter) => {
    const sessionId = props.sessionId
    if (sessionId === undefined) return
    loadController.current?.abort()
    const controller = new AbortController()
    loadController.current = controller
    const query = stateQuery(filter)
    const snapshot = cached(query, sessionId)
    if (snapshot === undefined) {
      setLoadState({ phase: 'loading' })
    } else {
      setLoadState({ phase: 'ready', entries: snapshot.entries, repo: snapshot.repo, page: 1, truncated: snapshot.truncated, at: snapshot.at, refreshing: true })
    }
    try {
      const result = await refresh(query, 1, sessionId, controller.signal)
      if (controller.signal.aborted) return
      setLoadState({ phase: 'ready', entries: result.entries, repo: result.repo, page: 1, truncated: result.truncated, at: Date.now() })
    } catch (error) {
      if (controller.signal.aborted) return
      // A failed background refresh leaves the cached snapshot on screen;
      // only a cold open surfaces the error hint.
      if (snapshot === undefined) {
        setLoadState({ phase: 'error', kind: (error as { kind?: SearchErrorKind }).kind ?? 'unknown' })
      } else {
        setLoadState({ phase: 'ready', entries: snapshot.entries, repo: snapshot.repo, page: 1, truncated: snapshot.truncated, at: snapshot.at })
      }
    }
  }, [refresh, cached, props.sessionId])

  const loadMore = useCallback(async () => {
    const sessionId = props.sessionId
    if (sessionId === undefined || fetchingRef.current) return
    const state = loadState
    if (state.phase !== 'ready' || !state.truncated) return
    fetchingRef.current = true
    setLoadingMore(true)
    const controller = new AbortController()
    loadController.current = controller
    const nextPage = state.page + 1
    try {
      const result = await search(stateQuery(stateFilter), nextPage, sessionId, controller.signal)
      if (controller.signal.aborted) return
      const seen = new Set(state.entries.map((entry) => entry.number))
      const merged = [...state.entries, ...result.entries.filter((entry) => !seen.has(entry.number))]
      setLoadState({ phase: 'ready', entries: merged, repo: result.repo, page: nextPage, truncated: result.truncated, at: Date.now() })
    } catch (error) {
      if (controller.signal.aborted) return
    } finally {
      setLoadingMore(false)
      fetchingRef.current = false
    }
  }, [loadState, search, props.sessionId, stateFilter])

  const handleScroll = (event: React.UIEvent<HTMLDivElement>): void => {
    const el = event.currentTarget
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 32) void loadMore()
  }

  const close = () => {
    loadController.current?.abort()
    setOpen(false)
    setHovered(null)
  }

  const toggle = () => {
    if (!open) {
      // Every open revalidates in the background: a settled snapshot (hot or
      // stale) renders instantly and the top bar covers the refresh; a cold
      // open (idle, failed, or aborted) takes the loading path inside load.
      void load(stateFilter)
      setOpen(true)
    } else {
      close()
    }
  }

  const pick = (entry: GitHubEntry, repo: GitHubRepoRef) => {
    // The draft comes from the input machine hook seat (read at render);
    // writes go ONLY through inputActions.setDraft (full next draft) — both
    // are framework-guaranteed members of the session kit for this slot.
    const draft = input.draft
    const separator = draft === '' || draft.endsWith(' ') || draft.endsWith('\n') ? '' : ' '
    inputActions.setDraft(`${draft}${separator}${pickText(entry, repo, settings)}`)
    close()
    setQuery('')
  }

  // The row's hover link opens the issue/PR on GitHub in a new tab. `noopener`
  // + `noreferrer` keep the opened page from reaching back through window.opener.
  const openLink = (entry: GitHubEntry) => {
    window.open(entry.url, '_blank', 'noopener,noreferrer')
  }

  // Close on outside pointer-down (the shell's menu convention).
  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      // The wrapper is always mounted while the popup is open.
      /* v8 ignore next 2 -- boxRef.current is non-null whenever the listener exists */
      if (boxRef.current === null) return
      if (!boxRef.current.contains(event.target as Node)) close()
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  // Escape closes the popup.
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open])

  // Abort any in-flight load when the component unmounts.
  useEffect(() => () => { loadController.current?.abort() }, [])

  const rows = loadState.phase === 'ready'
    ? rankEntries(loadState.entries, query)
    : []

  return (
    <div ref={boxRef} style={{ position: 'relative', display: 'inline-flex', flex: 'none' }}>
      <button
        type="button"
        onClick={toggle}
        title={t('picker.open')}
        aria-label={t('picker.open')}
        style={{
          ...buttonStyle,
          ...(open ? { color: 'var(--dsw-alias-label-primary-bluish, #4cc9f0)' } : {}),
        }}
      >
        <GitHubMarkIcon />
      </button>
      {open && (
        <div
          data-gh-picker-popup
          data-side={placement?.side ?? 'above'}
          style={placement === null ? popoverStyle : { ...popoverStyle, ...placementStyle(placement) }}
        >
          {/* Background-refresh bar: pinned to the popup's top edge while a
              revalidation runs behind the cached list. */}
          {loadState.phase === 'ready' && loadState.refreshing === true && (
            <div data-gh-picker-refreshing style={refreshBarStyle}>
              <div style={refreshBarFillStyle} />
            </div>
          )}
          <div style={searchRowStyle}>
            <div style={{ ...searchGroupStyle, ...(coarse ? { height: touchScale.searchHeight } : {}) }}>
            <div style={{ position: 'relative', flex: '1 1 auto', minWidth: '0', display: 'flex' }}>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('picker.search')}
                style={{
                  ...searchStyle,
                  ...(coarse ? { fontSize: touchScale.searchFontSize } : {}),
                  paddingRight: query === '' ? '10px' : '26px',
                }}
                autoFocus
              />
              {query !== '' && (
                <button
                  type="button"
                  data-clear
                  onClick={() => setQuery('')}
                  aria-label={t('picker.clear')}
                  title={t('picker.clear')}
                  style={{ ...clearButtonStyle, ...(coarse ? { width: touchScale.clearSize, height: touchScale.clearSize, lineHeight: touchScale.clearSize } : {}) }}
                >
                  ×
                </button>
              )}
            </div>
            <select
              value={stateFilter}
              onChange={(event) => {
                const filter = event.target.value as StateFilter
                setStateFilter(filter)
                storeStateFilter(filter)
                void load(filter)
              }}
              aria-label={t('picker.filter')}
              style={{ ...filterSelectStyle, ...(coarse ? { fontSize: touchScale.searchFontSize } : {}) }}
            >
              {STATE_FILTERS.map((filter) => (
                <option key={filter} value={filter}>
                  {t(`picker.filter.${filter}` as GhPickerKey)}
                </option>
              ))}
            </select>
            </div>
          </div>
          {loadState.phase === 'loading' && (
            <div style={statusStyle}>{t('picker.loading')}</div>
          )}
          {loadState.phase === 'error' && (
            <div style={statusStyle}>
              <span style={{ flex: 'none' }}>{AlertIcon()}</span>
              {t(ERROR_HINT_KEY[loadState.kind])}
            </div>
          )}
          {loadState.phase === 'ready' && (
            <div onScroll={handleScroll} style={listStyle}>
              {rows.length === 0 ? (
                <div style={statusStyle}>{t('picker.empty')}</div>
              ) : (
                rows.map((entry) => (
                  <div
                    key={entry.number}
                    style={itemRowStyle}
                    onMouseEnter={() => { if (!coarse) setHovered(entry.number) }}
                    onMouseLeave={() => { if (!coarse) setHovered(null) }}
                  >
                    <button
                      type="button"
                      onClick={() => pick(entry, loadState.repo)}
                      onMouseEnter={(event) => {
                        event.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.12))'
                      }}
                      onMouseLeave={(event) => {
                        event.currentTarget.style.background = 'transparent'
                      }}
                      style={{ ...itemStyle, ...(coarse ? { padding: touchScale.itemPadding } : {}) }}
                    >
                      <span style={{ flex: 'none', display: 'inline-flex' }}>{ghIcon(entry)}</span>
                      <span style={{ ...itemTitleStyle, ...(coarse ? { fontSize: touchScale.itemFontSize } : {}) }}>{entry.title}</span>
                      <span
                        style={{
                          ...itemNumberStyle,
                          ...(coarse
                            ? { fontSize: touchScale.itemFontSize }
                            : { visibility: hovered === entry.number ? 'hidden' : 'visible' }),
                        }}
                      >{`#${entry.number}`}</span>
                    </button>
                    <button
                      type="button"
                      data-open-link
                      onClick={() => openLink(entry)}
                      aria-label={t('picker.openLink')}
                      title={t('picker.openLink')}
                      style={{
                        ...linkButtonStyle,
                        ...(coarse ? { width: '28px', height: '28px', opacity: 1, pointerEvents: 'auto' } : {
                          opacity: hovered === entry.number ? 1 : 0,
                          pointerEvents: hovered === entry.number ? 'auto' : 'none',
                        }),
                      }}
                    >
                      <ExternalLinkIcon />
                    </button>
                  </div>
                ))
              )}
              {loadingMore && <div style={statusStyle}>{t('picker.loadingMore')}</div>}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
