import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots';
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store';
import type { SessionId } from '@deepseek-ai/dsh-client-connection/client';
import type { GitHubEntry, GitHubRepoRef, GitHubSearchResult, GhPickerSettings } from '../contract.ts';
import { type SearchErrorKind } from './search.ts';
import type { NS, GhPickerKey } from './locales.ts';
/** The locale key of the hint row for one search failure kind. */
export declare const ERROR_HINT_KEY: Record<SearchErrorKind, GhPickerKey>;
/**
 * The cached snapshot the popup can show instantly on (re)open: the first
 * page a previous open settled, however stale. Absent on the very first open.
 */
export interface PickerCachedPage {
    readonly entries: readonly GitHubEntry[];
    readonly repo: GitHubRepoRef;
    readonly truncated: boolean;
    readonly at: number;
}
/** The injected business face (the reserved hooks compartment binds `useSettings`). */
export interface PickerInjected {
    hooks: {
        settings: ObservableSnapshot<GhPickerSettings>;
    };
    /** The Remote-backed search seam (per-session, per-page cache, host-owned data). */
    search(query: string, page: number, sessionId: SessionId, signal: AbortSignal): Promise<GitHubSearchResult>;
    /**
     * The settled first page for one state filter, hot or stale — instant
     * re-display on reopen while a background refresh runs. Undefined when
     * nothing has settled yet for that filter (the cold loading path).
     */
    cached(query: string, sessionId: SessionId): PickerCachedPage | undefined;
    /**
     * Force a revalidation of one query page (background refresh behind the
     * cached list). Resolves with the fresh page; rejects on failure, in
     * which case the cached snapshot stays on screen.
     */
    refresh(query: string, page: number, sessionId: SessionId, signal: AbortSignal): Promise<GitHubSearchResult>;
}
/** Full component props: owner InputZone + session kit + injected face + locale seat. */
export type PickerProps = PropsRuntime<'conversation.input.right'> & InjectFace<PickerInjected> & PropsLocale<typeof NS>;
/**
 * The background-refresh bar: a 2px indeterminate strip pinned to the
 * popup's top edge. It rides the injected `styles.ts` keyframes
 * (`dsh_atGh_refreshBar`) so one sheet owns all picker motion.
 */
export declare const refreshBarStyle: {
    readonly position: "relative";
    readonly flex: "none";
    readonly height: "2px";
    readonly overflow: "hidden";
};
export declare const refreshBarFillStyle: {
    readonly position: "absolute";
    readonly inset: "0 auto 0 0";
    readonly width: "40%";
    readonly borderRadius: "9999px";
    readonly background: "var(--dsw-alias-label-primary, #e6ebf2)";
    readonly animation: "dsh_atGh_refreshBar 1.1s ease-in-out infinite";
};
/**
 * The pick text for one entry under the configured insert format (stays
 * within the mention grammar the Host's pre-step scanner recognizes).
 */
export declare function pickText(entry: GitHubEntry, repo: GitHubRepoRef, settings: GhPickerSettings): string;
/** The composer picker control: the icon button and its searchable popup. */
export declare function GhPickerButton(props: PickerProps): React.ReactElement;
