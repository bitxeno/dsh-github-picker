/** The per-session result cache: sharing, TTL, and invalidation. */
import { describe, expect, it, vi } from 'vitest'
import { HashCache, RESULT_TTL_MS } from '../src/client/cache.ts'
import type { GitHubSearchResult } from '../src/contract.ts'

function result(numbers: readonly number[]): GitHubSearchResult {
  return {
    entries: numbers.map(number => ({
      number,
      title: `issue ${number}`,
      kind: 'issue',
      state: 'open',
      url: `https://github.com/o/r/issues/${number}`,
    })),
    repo: { owner: 'o', name: 'r' },
    source: 'gh',
    truncated: false,
  }
}

describe('HashCache', () => {
  it('serves the settled result for the same query page without refetching', async () => {
    const search = vi.fn(async (_query: string, _page: number, _id: unknown, _signal: AbortSignal) => result([1]))
    const cache = new HashCache(search)
    const signal = new AbortController().signal
    await cache.resolve('bug', 1, 's1', signal)
    await cache.resolve('bug', 1, 's1', signal)
    expect(search).toHaveBeenCalledTimes(1)
    expect(cache.settled('s1', 'bug', 1)).toBeDefined()
  })

  it('refetches per session, per query, and per page', async () => {
    const search = vi.fn(async (query: string, page: number) => result(query === '' && page === 1 ? [1, 2] : [1]))
    const cache = new HashCache(search)
    const signal = new AbortController().signal
    await cache.resolve('', 1, 's1', signal)
    await cache.resolve('bug', 1, 's1', signal)
    await cache.resolve('', 2, 's1', signal)
    await cache.resolve('', 1, 's2', signal)
    expect(search).toHaveBeenCalledTimes(4)
  })

  it('refetches after the TTL expires', async () => {
    const search = vi.fn(async () => result([1]))
    let now = 1000
    const cache = new HashCache(search, () => now)
    const signal = new AbortController().signal
    await cache.resolve('bug', 1, 's1', signal)
    now += RESULT_TTL_MS + 1
    await cache.resolve('bug', 1, 's1', signal)
    expect(search).toHaveBeenCalledTimes(2)
  })

  it('drops the settled snapshot when a query page goes cold', async () => {
    const search = vi.fn(async () => result([1]))
    const cache = new HashCache(search, () => 1000)
    const signal = new AbortController().signal
    await cache.resolve('bug', 1, 's1', signal)
    expect(cache.settled('s1', 'bug', 1)).toBeDefined()
    cache.invalidateAll()
    expect(cache.settled('s1', 'bug', 1)).toBeUndefined()
  })

  it('retains the stale snapshot past the TTL for instant re-display', async () => {
    const search = vi.fn(async () => result([1]))
    let now = 1000
    const cache = new HashCache(search, () => now)
    const signal = new AbortController().signal
    await cache.resolve('bug', 1, 's1', signal)
    now += RESULT_TTL_MS * 10
    // Past the TTL the entry is stale, but still readable until refreshed.
    expect(cache.settled('s1', 'bug', 1)).toBeDefined()
    expect(cache.settledAt('s1', 'bug', 1)).toBe(1000)
    expect(cache.settledAt('s1', 'cold', 1)).toBeUndefined() // cold key: no timestamp
  })

  it('refresh forces a revalidation of a hot entry and notifies subscribers', async () => {
    let version = 1
    const search = vi.fn(async () => result([version++]))
    const cache = new HashCache(search, () => 1000)
    const signal = new AbortController().signal
    const heard: string[] = []
    const unsubscribe = cache.subscribe((_sessionId, key) => { heard.push(key) })
    await cache.resolve('bug', 1, 's1', signal)
    const fresh = await cache.refresh('bug', 1, 's1', signal)
    expect(search).toHaveBeenCalledTimes(2)
    expect(fresh.entries[0]?.number).toBe(2)
    expect(heard).toHaveLength(2) // resolve + refresh settlements
    unsubscribe()
    await cache.refresh('bug', 1, 's1', signal)
    expect(heard).toHaveLength(2) // unsubscribed: no more notifications
  })

  it('keeps the stale snapshot when a background refresh fails', async () => {
    const search = vi.fn(async () => result([1]))
    const cache = new HashCache(search, () => 1000)
    const signal = new AbortController().signal
    await cache.resolve('bug', 1, 's1', signal) // settle a snapshot first
    search.mockRejectedValueOnce(new Error('down'))
    await expect(cache.refresh('bug', 1, 's1', signal)).rejects.toThrow('down')
    expect(cache.settled('s1', 'bug', 1)).toBeDefined() // snapshot survives
  })

  it('shares one in-flight fetch between concurrent refreshes', async () => {
    let resolveSearch: ((value: GitHubSearchResult) => void) | undefined
    const search = vi.fn(async () => new Promise<GitHubSearchResult>(resolve => { resolveSearch = resolve }))
    const cache = new HashCache(search)
    const signal = new AbortController().signal
    const late = new AbortController()
    const first = cache.refresh('bug', 1, 's1', signal)
    const second = cache.refresh('bug', 1, 's1', signal) // joins the shared fetch
    const superseded = cache.refresh('bug', 1, 's1', late.signal)
    late.abort()
    resolveSearch?.(result([7]))
    await expect(first).resolves.toBeDefined()
    await expect(second).resolves.toBeDefined()
    await expect(superseded).rejects.toBeDefined() // aborted caller yields early
    expect(search).toHaveBeenCalledTimes(1)
  })

  it('yields early for superseded signals without poisoning the cache', async () => {
    let resolveSearch: ((value: GitHubSearchResult) => void) | undefined
    const search = vi.fn(async () => new Promise<GitHubSearchResult>(resolve => { resolveSearch = resolve }))
    const cache = new HashCache(search)
    const controller = new AbortController()
    const pending = cache.resolve('bug', 1, 's1', controller.signal)
    controller.abort()
    const settled = result([1])
    resolveSearch?.(settled)
    await expect(pending).rejects.toBeDefined()
    // The shared fetch still settled for later consumers.
    expect(cache.settled('s1', 'bug', 1)).toBeDefined()
  })
})
