/**
 * dsh-github-picker host plugin: mounts the `githubPicker` Typert Remote service
 * (GitHub issue/PR search for the browser's composer picker) and registers its
 * strict Typert manifest. The insert format lives in the plugin Config as a
 * volatile field (DSH >= 0.1.7 serves it automatically to
 * `ctx.configForms`; there is no `ctx.settings.register` anymore and no
 * enable switch — the picker is always on). The client settings page binds
 * that entry through the shared config forms; this half only serves it. All data
 * flows through the gh CLI — there is no device flow and nothing is stored.
 * The plugin never reads issue bodies; the Host marks validated `#number`
 * references at each agent's pre-step boundary. The client half ships in the
 * same package (`./client`); the web server serves it under
 * /plugins/dsh-github-picker/client.js.
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
// Type-only: brings the `ctx.typert` Context merge into this program.
import type {} from '@deepseek-ai/dsh-typert-registry'
// Type-only: brings the `ctx.settings` and `ctx.agents` Context merges in.
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-agent'
import { GhPickerRuntime } from './runtime.ts'
import { TYPERT_MANIFEST } from './typert.ts'
import { configureGhPickerSettings } from './settings.ts'
import { GhProvider, ghCommand } from './providers/gh.ts'
import { mentionPreStep, type MentionRepoResolver } from './mention.ts'
import { PICKER_PAGE_SIZE } from './contract.ts'
import { resolveConfig, type ConfigInput, type ResolvedConfig } from './types.ts'

/** Cordis plugin name (the Loader entry and client bundle id). */
export const name = 'dsh-github-picker'

/** Services required before load: the Typert registry, settings provider, and agent registry. */
export const inject = ['typert', 'settings', 'agents']

/** Host plugin configuration, validated at load by the Loader (partial input; schema defaults applied). */
export interface Config extends ConfigInput {}

/**
 * Configuration schema: deployment-varying bounds stay tunable from
 * the profile patch; the insert format is a volatile settings field served
 * automatically to the browser's `ctx.configForms` (the Host never reads it).
 * The inferred schema type keeps the callable form accepting
 * partial input, so `Config({})` yields the defaults (what the Loader does
 * for Loader compositions). The search result cap is fixed — the popup pages
 * through every result the provider returns (12 per page).
 */
export const Config = z.object({
  searchTimeoutMs: z.natural().min(100).default(15_000),
  repoCacheTtl: z.natural().min(100).default(30_000),
  insertFormat: z.union(['url', 'ref'] as const).default('ref').volatile(),
})

/**
 * Mount the githubPicker service and suppress its auto settings page.
 * @param ctx - host cordis context.
 * @param config - validated plugin configuration (schema defaults applied).
 */
export function apply(ctx: Context, config?: Config): void {
  const resolved: ResolvedConfig = resolveConfig(config)
  // The browser ships its own `settings.section` page for this entry, so the
  // auto-generated settings page stays off. The insert format needs no host
  // read or write seam — it rides the volatile Config field above.
  ctx.effect(() => configureGhPickerSettings(ctx), 'dsh-github-picker: settings presentation')
  const gh = new GhProvider({ perPage: PICKER_PAGE_SIZE, timeoutMs: resolved.searchTimeoutMs })
  const runtime = new GhPickerRuntime(
    ctx,
    resolved,
    gh,
    ghCommand,
    resolved.searchTimeoutMs,
  )
  // Strict endpoint registration: the gateway resolves githubPicker/search from
  // this manifest, independent of decorator marker state.
  ctx.effect(() => {
    const dispose = ctx.typert.register(TYPERT_MANIFEST)
    return () => { void dispose() }
  }, 'dsh-github-picker: typert manifest')

  // Mark #number references for every agent, at its pre-step boundary. The
  // listener lives on the agent's scope (the event is agent-scoped), so it
  // registers per created agent and withdraws with it. The boundary logic is
  // `mentionPreStep` (unit-tested); this is the scoped lifecycle glue.
  /* v8 ignore start -- agent-scoped registration glue; the boundary behavior is mentionPreStep and the event plumbing is harness-owned. */
  /* v8 ignore next -- callback executes only for live Harness Agent creation. */
  ctx.on('agent/created', ({ agent }) => {
    agent.ctx.effect(() => {
      const stop = agent.ctx.on('agent/pre-step', async ({ messages, signal }, next) => {
        const resolver: MentionRepoResolver = {
          resolve: (cwd, override, lifetime) => runtime.resolveRepo(cwd, override, lifetime),
        }
        return mentionPreStep(
          agent,
          // The repository always resolves from the workspace git remote.
          resolver,
          messages,
          signal,
          next,
        )
      })
      return () => { stop() }
    }, 'dsh-github-picker: pre-step # references')
  })
  /* v8 ignore stop */
}
