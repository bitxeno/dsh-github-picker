/**
 * The settings page for dsh-github-picker: the insert format and the gh CLI
 * account-connection status card. Registered into the settings shell's
 * `settings.section` slot while the Host serves this entry (the shell lists it
 * in the settings sidebar and the Plugins page shows it on the plugin's bundle
 * row); reads and writes go through the shared entry form (the volatile Config
 * field — no custom wire method). There is no enable switch and no result
 * limit: the picker is always on and the popup scrolls through every page the
 * provider returns. All dsh imports are type-only.
 */
import { useEffect, useState, type ReactElement } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: brings the `settings.section` SlotMap declaration.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { GhAuthStatus, GhPickerSettings, GhPickerSettingsUpdate } from '../contract.ts'
import { GitHubMarkIcon } from './icons.tsx'
import type { NS } from './locales.ts'

/**
 * The injected business face. The reserved `hooks` compartment must carry
 * HostObservable sources only: the slot system binds each into a `use<Name>`
 * selector hook (`hooks.settings` → `useSettings`) and REMOVES `hooks` from
 * the component props — so the component never reads `hooks` directly.
 */
export interface SettingsSectionInjected {
  hooks: {
    settings: ObservableSnapshot<GhPickerSettings>
  }
  update(update: GhPickerSettingsUpdate): Promise<void>
  getGhAuthStatus(): Promise<GhAuthStatus>
}

/** Full page props: runtime share (id, close) + injected face + locale seat. */
export type SettingsSectionProps = PropsRuntime<'settings.section'> & InjectFace<SettingsSectionInjected> & PropsLocale<typeof NS>

/**
 * The settings-sidebar glyph for this section: the GitHub mark at the size the
 * shell asks for (the shell keeps its default glyph when none is registered).
 */
export function GhPickerNavIcon({ size }: { size: number }): ReactElement {
  return <GitHubMarkIcon size={size} />
}

/** The gh account-connection card's live state. */
type AuthCardState =
  | { readonly phase: 'loading' }
  | { readonly phase: 'ready' }
  | { readonly phase: 'error'; readonly message: string }

/**
 * The settings page component: a page heading plus the gh connection card and
 * the insert-format field, laid directly on the settings page (no outer panel).
 */
export function GhPickerSection({ useSettings, update, getGhAuthStatus, t }: SettingsSectionProps): React.JSX.Element {
  // The `hooks.settings` ObservableSnapshot arrives as the bound useSettings
  // selector hook (the slot system's reserved-hooks binding).
  const settings = useSettings((snapshot: GhPickerSettings) => snapshot)
  const [auth, setAuth] = useState<AuthCardState>({ phase: 'loading' })
  const [saving, setSaving] = useState(false)

  // Load the gh account-connection status once on mount ("initialization").
  useEffect(() => {
    let alive = true
    void getGhAuthStatus().then(
      status => {
        if (!alive) return
        setAuth(status.accounts.length > 0 ? { phase: 'ready' } : { phase: 'error', message: t('settings.authStatus.none') })
      },
      () => {
        if (alive) setAuth({ phase: 'error', message: t('settings.authStatus.failed') })
      },
    )
    return () => { alive = false }
  }, [getGhAuthStatus, t])

  const setField = (next: GhPickerSettingsUpdate): void => {
    setSaving(true)
    void update(next).finally(() => { setSaving(false) })
  }

  const connected = auth.phase === 'ready'
  const statusPillClass = auth.phase === 'error'
    ? 'dsh_atGh_statusPill dsh_atGh_statusPill_off'
    : 'dsh_atGh_statusPill dsh_atGh_statusPill_on'

  return (
    <section className="dsh_atGh_page" aria-label={t('settings.title')}>
      <h2 className="dsh_atGh_title">{t('settings.title')}</h2>
      <p className="dsh_atGh_description">{t('settings.description')}</p>
      <div className="dsh_atGh_body">
        {/* The GitHub-branded connection card (github ↔ gh CLI ↔ Connected). */}
        <div className="dsh_atGh_connCard">
          <span className="dsh_atGh_connMark"><GitHubMarkIcon /></span>
          <span className="dsh_atGh_connBody">
            <span className="dsh_atGh_connTitle">{t('settings.authStatus.title')}</span>
            <span className="dsh_atGh_connVia">
              {t('settings.authStatus.via')}
              <code className="dsh_atGh_connCli">{t('settings.authStatus.cli')}</code>
              {t('settings.authStatus.period')}
            </span>
          </span>
          {auth.phase === 'loading'
            ? <span className="dsh_atGh_connLoading">{t('settings.authStatus.loading')}</span>
            : (
              <span className={statusPillClass}>
                {connected ? t('settings.authStatus.connected') : t('settings.authStatus.notConnected')}
              </span>
            )}
        </div>
        {auth.phase === 'error' && <span className="dsh_atGh_connError">{t('settings.authStatus.error', { message: auth.message })}</span>}
        <div className="dsh_atGh_field">
          <span>{t('settings.insertFormat')}</span>
          <select
            className="dsh_atGh_select"
            value={settings.insertFormat}
            disabled={saving}
            onChange={event => { void setField({ field: 'insertFormat', value: event.target.value as 'url' | 'ref' }) }}
          >
            <option value="ref">{t('settings.insertFormat.ref')}</option>
            <option value="url">{t('settings.insertFormat.url')}</option>
          </select>
          <span>{t('settings.insertFormatDesc')}</span>
        </div>
      </div>
    </section>
  )
}
