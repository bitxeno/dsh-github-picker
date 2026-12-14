/**
 * Per-session search result cache for the # picker: one fetch per session is
 * shared across keystrokes (a fast typer never stacks provider calls), the
 * settled list is served for a short TTL, and the whole cache dies on
 * connection reset or settings invalidation. The cache is keyed by the
 * session id plus the exact query, so the menu can serve previous results
 * while a new query settles.
 *
 * Stale results are retained for instant re-display: once a result passes
 * its TTL it stays readable through `settled` until a background refresh
 * replaces it (or the cache dies). `refresh` forces a revalidation fetch
 * even for hot entries, shares in-flight refreshes, and notifies
 * subscribers when a key settles fresh — that is the stale-while-revalidate
 * path the popup re-opens through.
 */
import type { SessionId } from '@deepseek-ai/dsh-client-connection/client'
import type { GitHubSearchResult } from '../contract.ts'

/** How long one settled result stays hot before the next keystroke refetches. */
export const RESULT_TTL_MS = 30_000

/** The search seam the wiring layer injects (the Remote wrapper). */
export interface HashSearch {
  (query: string, page: number, sessionId: SessionId, signal: AbortSignal): Promise<GitHubSearchResult>
}

/** One cached query result. */
interface CacheEntry {
  readonly settled?: GitHubSearchResult
  readonly at: number
}

/** The per-session cache controller. */
export class HashCache {
  private readonly bySession = new Map<SessionId, Map<string, CacheEntry>>()
  private readonly listeners = new Set<(sessionId: SessionId, key: string) => void>()
  private readonly inflight = new Map<string, Promise<GitHubSearchResult>>()

  /**
   * @param search - the Remote-backed search seam.
   * @param now - monotonic clock (default Date.now).
   */
  constructor(
    private readonly search: HashSearch,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Drop every session cache (connection reset / settings change). */
  invalidateAll(): void {
    this.bySession.clear()
  }

  /** Cache key: the exact query and page (pages accumulate on scroll). */
  private static key(query: string, page: number): string {
    return `${query}\u0000${page}`
  }

  /** The settled result for one query page (hot or stale), or undefined when cold. */
  settled(sessionId: SessionId, query: string, page: number): GitHubSearchResult | undefined {
    const entry = this.bySession.get(sessionId)?.get(HashCache.key(query, page))
    if (entry === undefined || entry.settled === undefined) return undefined
    return entry.settled
  }

  /** The settle time of one query page (the `settled` timestamp), or undefined when cold. */
  settledAt(sessionId: SessionId, query: string, page: number): number | undefined {
    const entry = this.bySession.get(sessionId)?.get(HashCache.key(query, page))
    if (entry === undefined || entry.settled === undefined) return undefined
    return entry.at
  }

  /**
   * Subscribe to fresh settlements (a key settled a new result). The
   * listener receives the session id and the internal cache key; return
   * values are ignored. Returns an unsubscribe function.
   */
  subscribe(listener: (sessionId: SessionId, key: string) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Resolve one query page: serve the hot settled result or fetch once,
   * sharing the in-flight promise across concurrent callers. A hot entry
   * (within TTL) resolves immediately; a stale or cold entry fetches.
   * @param query - the typed # query.
   * @param page - the 1-based page of the result set.
   * @param sessionId - the addressed session.
   * @param signal - per-keystroke lifetime (superseded queries yield early).
   */
  resolve(query: string, page: number, sessionId: SessionId, signal: AbortSignal): Promise<GitHubSearchResult> {
    return this.fetch(query, page, sessionId, signal, false)
  }

  /**
   * Force a revalidation fetch for one query page even when the settled
   * result is still hot, sharing any in-flight fetch for the same key.
   * Subscribers are notified when the fresh result settles.
   * @param query - the typed # query.
   * @param page - the 1-based page of the result set.
   * @param sessionId - the addressed session.
   * @param signal - caller lifetime; an aborted signal yields early without
   *   cancelling the shared fetch (the settled result still lands).
   */
  refresh(query: string, page: number, sessionId: SessionId, signal: AbortSignal): Promise<GitHubSearchResult> {
    return this.fetch(query, page, sessionId, signal, true)
  }

  private fetch(query: string, page: number, sessionId: SessionId, signal: AbortSignal, force: boolean): Promise<GitHubSearchResult> {
    const sessions = this.bySession
    let queries = sessions.get(sessionId)
    if (queries === undefined) {
      queries = new Map()
      sessions.set(sessionId, queries)
    }
    const key = HashCache.key(query, page)
    const inflightKey = `${sessionId}\u0000${key}`
    if (!force) {
      const existing = queries.get(key)
      if (existing !== undefined && existing.settled !== undefined && this.now() - existing.at < RESULT_TTL_MS) {
        return Promise.resolve(existing.settled)
      }
    }
    const shared = this.inflight.get(inflightKey)
    if (shared !== undefined) {
      return shared.then(result => (signal.aborted ? Promise.reject(signal.reason) : result))
    }
    const queriesRef = queries
    const promise = this.search(query, page, sessionId, signal).then(result => {
      queriesRef.set(key, { settled: result, at: this.now() })
      this.inflight.delete(inflightKey)
      for (const listener of this.listeners) listener(sessionId, key)
      return result
    }, (error: unknown) => {
      this.inflight.delete(inflightKey)
      // A failed revalidation must never discard the stale snapshot the
      // popup is still showing; rethrow for cold callers only.
      throw error
    })
    this.inflight.set(inflightKey, promise)
    // A superseded keystroke just yields early; the shared fetch stays warm.
    return promise.then(result => (signal.aborted ? Promise.reject(signal.reason) : result))
  }
}
