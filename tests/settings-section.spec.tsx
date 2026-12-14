/** The settings.section page: the heading and intro, the insert-format select,
 * and the gh account-connection status. The settings shell draws the sidebar
 * row; the page renders the heading itself. */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { act } from 'react-dom/test-utils'
import { GhPickerNavIcon, GhPickerSection, type SettingsSectionProps } from '../src/client/SettingsSection.tsx'
import type { GhAuthStatus, GhPickerSettings, GhPickerSettingsUpdate } from '../src/contract.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/** A locale stub that renders the key itself (asserts the key, not the copy);
 * the one template key interpolates its message parameter. */
const t = (key: string, params?: Record<string, string>): string => params?.message ?? key

/** The page harness: live settings holder + update/getGhAuthStatus spies. */
function harness(over: Partial<Record<string, unknown>> = {}) {
  const settings: GhPickerSettings = { insertFormat: 'ref' }
  const update = vi.fn<(_: GhPickerSettingsUpdate) => Promise<void>>().mockResolvedValue(undefined)
  const getGhAuthStatus = vi.fn<(params?: unknown) => Promise<GhAuthStatus>>().mockResolvedValue({ accounts: [] })
  const props = {
    id: 'github-picker',
    close: () => {},
    useSettings: (selector: (snapshot: GhPickerSettings) => unknown) => selector(settings),
    update,
    getGhAuthStatus,
    t,
    ...over,
  } as unknown as SettingsSectionProps
  return { settings, update, getGhAuthStatus, props }
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
})

async function render(props: SettingsSectionProps): Promise<void> {
  await act(async () => { root.render(<GhPickerSection {...props} />) })
}

const select = (): HTMLSelectElement => {
  const field = container.querySelector('select')
  if (field === null) throw new Error('no insert-format select rendered')
  return field
}

describe('the settings page', () => {
  it('renders the page heading, the intro, the connection card, and the select', async () => {
    const { getGhAuthStatus, props } = harness()
    getGhAuthStatus.mockResolvedValue({ accounts: [] })
    await render(props)
    expect(container.querySelector('h2')?.textContent).toBe('settings.title')
    expect(container.textContent).toContain('settings.description')
    expect(container.querySelector('.dsh_atGh_connCard')).not.toBeNull()
    await act(async () => { await Promise.resolve() })
    expect(container.textContent).toContain('settings.authStatus.notConnected')
    expect(container.textContent).toContain('settings.authStatus.none')
    expect(select().value).toBe('ref')
  })

  it('writes the insert format through update on change', async () => {
    const { update, props } = harness()
    await render(props)
    await act(async () => {
      const insert = select()
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(insert, 'url')
      insert.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(update).toHaveBeenCalledWith({ field: 'insertFormat', value: 'url' })
  })

  it('shows the loading copy until the status probe settles', async () => {
    let resolveStatus!: (status: GhAuthStatus) => void
    const { getGhAuthStatus, props } = harness()
    getGhAuthStatus.mockReturnValue(new Promise(resolve => { resolveStatus = resolve }))
    await render(props)
    expect(container.textContent).toContain('settings.authStatus.loading')
    await act(async () => { resolveStatus({ accounts: [{ host: 'github.com', login: 'bitxeno', active: true, scopes: 'repo' }] }) })
    expect(container.textContent).toContain('settings.authStatus.connected')
  })

  it('reports a probe failure as the failed copy', async () => {
    const { getGhAuthStatus, props } = harness()
    getGhAuthStatus.mockRejectedValue(new Error('boom'))
    await render(props)
    await act(async () => { await Promise.resolve() })
    expect(container.textContent).toContain('settings.authStatus.notConnected')
    expect(container.textContent).toContain('settings.authStatus.failed')
  })

  it('ignores a probe that resolves after the page unmounts', async () => {
    let resolveStatus!: (status: GhAuthStatus) => void
    const { getGhAuthStatus, props } = harness()
    getGhAuthStatus.mockReturnValue(new Promise(resolve => { resolveStatus = resolve }))
    await render(props)
    act(() => { root.unmount() })
    // The settlement lands on a dead page: the alive guard drops it.
    await act(async () => { resolveStatus({ accounts: [] }) })
    expect(getGhAuthStatus).toHaveBeenCalledTimes(1)
  })

  it('ignores a probe that fails after the page unmounts', async () => {
    let rejectStatus!: (reason: unknown) => void
    const { getGhAuthStatus, props } = harness()
    getGhAuthStatus.mockReturnValue(new Promise((_resolve, reject) => { rejectStatus = reject }))
    await render(props)
    act(() => { root.unmount() })
    await act(async () => { rejectStatus(new Error('late')) })
    expect(getGhAuthStatus).toHaveBeenCalledTimes(1)
  })
})

describe('the settings nav icon', () => {
  it('renders the GitHub mark at the size the shell asks for', () => {
    const markup = renderToStaticMarkup(<GhPickerNavIcon size={16} />)
    expect(markup).toContain('width="16"')
    expect(markup).toContain('height="16"')
    expect(markup).toContain('M8 0c4.42 0 8 3.58')
  })
})
