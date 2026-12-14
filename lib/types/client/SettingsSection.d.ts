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
import { type ReactElement } from 'react';
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots';
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store';
import type { GhAuthStatus, GhPickerSettings, GhPickerSettingsUpdate } from '../contract.ts';
import type { NS } from './locales.ts';
/**
 * The injected business face. The reserved `hooks` compartment must carry
 * HostObservable sources only: the slot system binds each into a `use<Name>`
 * selector hook (`hooks.settings` → `useSettings`) and REMOVES `hooks` from
 * the component props — so the component never reads `hooks` directly.
 */
export interface SettingsSectionInjected {
    hooks: {
        settings: ObservableSnapshot<GhPickerSettings>;
    };
    update(update: GhPickerSettingsUpdate): Promise<void>;
    getGhAuthStatus(): Promise<GhAuthStatus>;
}
/** Full page props: runtime share (id, close) + injected face + locale seat. */
export type SettingsSectionProps = PropsRuntime<'settings.section'> & InjectFace<SettingsSectionInjected> & PropsLocale<typeof NS>;
/**
 * The settings-sidebar glyph for this section: the GitHub mark at the size the
 * shell asks for (the shell keeps its default glyph when none is registered).
 */
export declare function GhPickerNavIcon({ size }: {
    size: number;
}): ReactElement;
/**
 * The settings page component: a page heading plus the gh connection card and
 * the insert-format field, laid directly on the settings page (no outer panel).
 */
export declare function GhPickerSection({ useSettings, update, getGhAuthStatus, t }: SettingsSectionProps): React.JSX.Element;
