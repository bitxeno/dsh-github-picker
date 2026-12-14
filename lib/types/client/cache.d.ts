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
import type { SessionId } from '@deepseek-ai/dsh-client-connection/client';
import type { GitHubSearchResult } from '../contract.ts';
/** How long one settled result stays hot before the next keystroke refetches. */
export declare const RESULT_TTL_MS = 30000;
/** The search seam the wiring layer injects (the Remote wrapper). */
export interface HashSearch {
    (query: string, page: number, sessionId: SessionId, signal: AbortSignal): Promise<GitHubSearchResult>;
}
/** The per-session cache controller. */
export declare class HashCache {
    private readonly search;
    private readonly now;
    private readonly bySession;
    private readonly listeners;
    private readonly inflight;
    /**
     * @param search - the Remote-backed search seam.
     * @param now - monotonic clock (default Date.now).
     */
    constructor(search: HashSearch, now?: () => number);
    /** Drop every session cache (connection reset / settings change). */
    invalidateAll(): void;
    /** Cache key: the exact query and page (pages accumulate on scroll). */
    private static key;
    /** The settled result for one query page (hot or stale), or undefined when cold. */
    settled(sessionId: SessionId, query: string, page: number): GitHubSearchResult | undefined;
    /** The settle time of one query page (the `settled` timestamp), or undefined when cold. */
    settledAt(sessionId: SessionId, query: string, page: number): number | undefined;
    /**
     * Subscribe to fresh settlements (a key settled a new result). The
     * listener receives the session id and the internal cache key; return
     * values are ignored. Returns an unsubscribe function.
     */
    subscribe(listener: (sessionId: SessionId, key: string) => void): () => void;
    /**
     * Resolve one query page: serve the hot settled result or fetch once,
     * sharing the in-flight promise across concurrent callers. A hot entry
     * (within TTL) resolves immediately; a stale or cold entry fetches.
     * @param query - the typed # query.
     * @param page - the 1-based page of the result set.
     * @param sessionId - the addressed session.
     * @param signal - per-keystroke lifetime (superseded queries yield early).
     */
    resolve(query: string, page: number, sessionId: SessionId, signal: AbortSignal): Promise<GitHubSearchResult>;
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
    refresh(query: string, page: number, sessionId: SessionId, signal: AbortSignal): Promise<GitHubSearchResult>;
    private fetch;
}
