# AGENTS.md

Out-of-tree DeepSeek Harness plugin (host + Web client bundle). The harness
checkout is not required for development on this machine: devDependencies
are `link:` entries into the globally installed package tree
(`/opt/homebrew/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai`).
The reference recipe this repo follows is `dsh-at-file` (same directory
level).

## Layout

```
src/index.ts        host entry: function plugin (name/inject/Config/apply, no default export)
src/runtime.ts      GhPickerRuntime (TypertRemoteService, @Remote search/getGhAuthStatus) —
                    wire namespace `githubPicker`
src/mention.ts      Host pre-step scanner: URLs, @owner/repo#number, and bare #number
                    → <github-reference> markers (source `github-picker-mention`)
src/contract.ts     one shared descriptor set + zod codecs + entry/config types
src/typert.ts       strict host Typert manifest, registered via ctx.typert.register
src/settings.ts     settings identity + presentation: the loader entry id is
                    the config namespace, and `configureGhPickerSettings`
                    suppresses the auto-generated page (the client ships the
                    `settings.section` page). No enable switch.
src/gh-auth.ts      reads `gh auth status --json hosts` → the account-connection status (no token material)
src/repo.ts         git remote URL parsing (https/ssh/git@ forms) + per-workspace TTL cache
src/providers/      SearchProvider seam: gh.ts only (gh api search/issues, NDJSON). No device flow,
                    no REST-API mode, no token store, no repository override.
src/invariant.ts    (removed) dsh 0.2.1 dropped the runtime-invariant service
src/client/         browser half, served as the single file /plugins/dsh-github-picker/client.js
  index.ts          apply: $mount the Remote contribution, per-session cache, the composer
                    slot registration (hooks/settings via the shared entry form), locale,
                    styles, and the `settings.section` page registration (id 'github-picker')
  picker.tsx        the composer control for `conversation.input.right` (list slot, id
                    'gh-picker', order 100): a GitHub-mark button whose popup is a
                    plain sibling (absolute, no portal). Opens a
                    searchable list from the host search (12 per page; scrolling to the
                    bottom fetches the next page), state filter applied remotely as
                    `is:open`/`is:closed`, text query ranked locally via search.ts,
                    inserts via inputActions.setDraft, failure hint row (localized, unpickable).
                    Hovering a row reveals a trailing external-link button (a sibling of the
                    row button inside a relative wrapper — never a nested button) that opens
                    the entry's GitHub URL in a new tab; it does not pick or close the popup.
                    The button overlays the row's right edge where the issue number sits, so
                    on hover the number is hidden in place (visibility, keeping its slot to
                    avoid a height shift) and the icon takes its position.
                    On a coarse pointer (a phone) there is no hover: the link button is always
                    visible with row padding reserved for it, the search field is 16px (iOS
                    does not zoom in), rows are taller, and the popup is refitted live.
  placement.ts      popup fitting math (pure): clamps the box into the visible viewport
                    (visualViewport when present, so the keyboard counts) intersected with
                    the nearest scrolling ancestor, picks the roomier side, slides back
                    inside when the anchor is covered, and falls back to a bottom sheet when
                    neither side has room. Also the coarse-pointer media probe and the
                    touch top inset that keeps clear of the floating mobile menu button.
  SettingsSection.tsx  the settings.section page (id 'github-picker'): a page heading
                    and one-line intro over the gh connection card (via gh CLI) + the
                    insert-format select, reading and writing the entry's Config field
                    through the shared config forms. No enable switch, no result limit —
                    the popup scrolls through every page. Also ships GhPickerNavIcon, the
                    settings-sidebar glyph (the GitHub mark at the shell's requested size).
  styles.ts         settings-section stylesheet (`--dsw-alias-*` tokens, `dsh_atGh` prefix);
                    the picker popup styles are inline in picker.tsx
  remote.ts         the shared-descriptors client contribution for ctx.remote.$mount
  search.ts         pure ranking (number exact/prefix > title contains/prefix) +
                    classifySearchError (wire failure → hint kind, message-based)
  cache.ts          per-session result cache: 30s hot TTL, stale snapshots retained for
                    instant re-display, forced `refresh` revalidation (shared in-flight,
                    subscriber notification on settle)
  icons.tsx         GitHub octicon set: issue open/closed, PR open/draft/closed/merged,
                    alert (hint row), the GitHub mark (connection card + the composer
                    button + the settings sidebar), and the external-link glyph (row
                    hover link)
  locales.ts        zh (product copy) / en dictionaries, NS = 'github-picker'. Picker error copy
                    (`picker.error.*`) + settings copy (title 'GitHub 引用', intro,
                    insert format, auth status) — no enable-switch keys.
tests/              node-env specs (13 files); jsdom pragma where a browser API is needed
```

## Contracts with the harness (do not drift)

- The wire endpoints are `githubPicker/search` and `githubPicker/getGhAuthStatus`
  (the gateway route is `/api/githubPicker/*`). These names are distinct from the
  sibling `dsh-at-github` plugin's `ghIssue/*` wire namespace, its `gh-issue`
  settings/locale namespaces, and its `gh-issue-mention` reference source — the
  two plugins may be installed side by side. Search results and the gh
  account-connection status cross the wire; no token material ever does — the
  plugin only reads `gh auth status` facts and never stores any credential.
- The Host Gateway resolves the endpoint through the **strict Typert manifest**
  (`src/typert.ts`, registered via `ctx.typert.register`) — never through
  `@Remote` marker tables, because the harness's source-launch dev
  environment loads the gateway from protocol `src` while a profile-loaded
  plugin bundle loads protocol `lib` (two marker tables). The `@Remote`
  decorator stays for documentation and lib-consistent deployments.
- The descriptor set lives in `src/contract.ts` and is shared verbatim by the
  host manifest and the client contribution; the agent lookup codec's
  `typeSymbol` must stay `@deepseek-ai/dsh-session/types#SessionId`.
- The insert format is the entry's volatile `insertFormat` Config field under
  the loader entry id (`dsh-github-picker`), served by the Host to
  `ctx.configForms` — **no enable switch exists, the picker is always on**.
  Browser reads and writes MUST go through the shared config form
  (`ctx.configForms.get('dsh-github-picker')` in `src/client/index.ts`): the
  page reads via the bound `useSettings` hook (the slots hooks seat over a
  snapshot adapter) and writes via `form.set(field, value)`, which owns
  revision fencing and recovery. No wire method serves the setting.
- The client composes only through the standing seams (`ctx.remote.$mount`,
  `ctx.slots.register`, `ctx.locale.register`). The mounted Remote namespace
  is resolved through
  `ctx.reflect.get('remote.githubPicker')` — NOT the dotted
  `ctx.remote.githubPicker` read, which walks the fiber chain and stops at the
  Loader's runtime-less forks.
- **The settings page is a `settings.section` registration**
  (`ctx.slots.inject('settings.section', () => ctx.slots.register({ name:
  'settings.section', id: 'github-picker', order: 30, ... }))` in
  `src/client/index.ts`, wrapped in `ctx.configForms.whileServed([entryId])`
  so a deployment that never serves the entry shows no trace of it). The
  settings shell lists it in its sidebar; because the registering module is
  the bundle package, the Plugins page also shows the same page on the
  plugin's bundle row. The slot's type declaration comes from
  `dsh-client-ui-settings/client`. A companion `settings.section.icon`
  registration (`id: 'github-picker'`, component `GhPickerNavIcon`) makes the
  sidebar row show the GitHub mark at the size the shell passes (16px) instead
  of its default glyph; it is gated by the same `whileServed` condition. Keep
  both registrations keyed while the entry is served.
- **The picker is a plain component in the `conversation.input.right` list
  slot** (the seat just before the send button), mounted with
  `ctx.slots.inject('conversation.input.right', () => ctx.slots.register(...))`
  inside an effect that returns the disposer — the reference dsh-skill-picker
  recipe. It receives the owner InputZone (`session`, `input`), the session
  kit (`useInput`, `inputActions`), its inject face (`search` + the bound
  `useSettings` hooks seat), and the locale `t`. The popup is a plain sibling
  of the button (absolute, no portal) whose box is fitted by `placement.ts`
  to the visible viewport ∩ the nearest scrolling ancestor — never a fixed
  desktop offset. Drafts are written ONLY through `inputActions.setDraft` (full
  next draft), never by touching the textarea DOM. Do not reintroduce
  trigger/overlay/keyboard-capture machinery — earlier versions implemented a
  custom `#` trigger and the standard `@` source; those files (trigger/
  keyboard/menu-state/menu/dock/position/source.ts) were deleted in the
  composer-slot refactor.
- The popup loads the first result page on every open with stale-while-
  revalidate (query `''`, cached per session AND page): a settled snapshot —
  hot or stale — renders instantly and the popup then revalidates in the
  background behind a 2px indeterminate bar pinned to its top edge (the
  `dsh_atGh_refreshBar` keyframes in `styles.ts`); the fresh page swaps in
  when it settles, and a failed revalidation keeps the snapshot on screen.
  A cold open (nothing settled yet) shows the loading copy instead. The
  popup fetches the next `PICKER_PAGE_SIZE` page as the list scrolls toward
  the bottom, until the end of the result set (no cap — endless scroll).
  The lifecycle state filter is applied by the Host search query
  (`is:open` / `is:closed`), so every fetched page contains only matching
  entries and switching the filter loads page 1 under that query (the cache
  is query-keyed); the text query is filtered locally via `rankEntries`, so
  typing never refetches page 1. A cold-open search failure is classified by
  `classifySearchError` and rendered as one localized, unpickable hint row.
- The mention grammar (bare `#number`, `@owner/repo#number`, and issue/PR
  URLs) is scanned by the host's `scanMentions`; the picker's inserted text
  must stay within those three forms so the pre-step always marks picks.
  Keep `src/mention.ts` and `src/client/picker.tsx` (`pickText`) in sync.
  The pre-step skips references a sibling plugin already marked (identical
  `<github-reference .../>` markers, via `referenceKeysOf`), so installing
  dsh-at-github alongside does not duplicate markers.
- The web server serves exactly one file per client plugin: keep the client
  bundle single-file; styles are the injected `styles.ts` string (no CSS
  artifacts). `lib/` is committed; the profile install
  (`~/.dsh/profiles/web/node_modules/dsh-github-picker`) is a **copy**, not a
  symlink — after a build, copy the `lib/` files there. The client.js is read
  per request (refresh is enough); a Host/contract change needs a `dsh web`
  restart.

## Release

Publishing is automated but the **version bump is manual and local**:

1. `pnpm run check` must be green (the check ladder below).
2. Bump `version` in **both** `package.json` and `dsh.plugin.json`
   (they must stay identical — the workflow fails on mismatch).
3. Commit as `chore(release): bump version to X.Y.Z`, push `main`.

The GitHub Action (`.github/workflows/release.yml`) then takes over on the
bump push (or `workflow_dispatch`): it creates and pushes the annotated tag
`vX.Y.Z`, creates a GitHub Release (`--generate-notes`; `--prerelease` for
prerelease versions), and runs `npm publish` (`--tag next` for prereleases).
It is idempotent — an existing tag skips every step, so unrelated
`package.json` touches do not re-release. Publishing uses npm Trusted
Publishing (GitHub OIDC): the job carries `id-token: write` and no
`NPM_TOKEN` secret exists — the package's Trusted Publisher setting on
npmjs.com must name `release.yml` in `bitxeno/dsh-github-picker`, and the
workflow upgrades npm to the latest (>= 11.5.1) before publishing; if the
trusted-publisher config is missing, the tag/release still succeed and only
the npm step fails. CI does not run tests/build: `devDependencies` are
machine-local `link:` entries and the published artifact is the committed
`lib/`. Release locally (no automation) when offline or for practice: bump +
commit, `git tag -a vX.Y.Z -m "Release vX.Y.Z"`, `git push origin main
vX.Y.Z`, `npm publish`.

## Check ladder

`pnpm run check` (typecheck + tests + build) must be green before every
commit; `lib/` is committed (file: profile installs run without a build).
Coverage: statements/branches/lines 100% per source file (`src/types.ts` is
type-only and excluded); defensive arms take a `/* v8 ignore -- reason */`
comment. Run `pnpm exec vitest run --coverage` to see the per-file table.

## Dev environment notes

- `devDependencies` are `link:` entries into the globally installed dsh tree
  (`/opt/homebrew/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai`);
  no `../dsh` source tree on this machine. `pnpm install` after cloning. Since
  dsh 0.2.1 `dsh-client-store` and `dsh-client-ui-slots` are dev-only packages
  in the harness, so `npm i -g @deepseek-ai/dsh` no longer installs them — the
  repo pins both to `0.2.1-rc.3` and installs them from the registry instead of
  linking.
- Live testing: install into the web profile
  (`~/.dsh/profiles/web/package.json` dependencies + `dsh.profile.bundles`),
  `pnpm install` there, restart `dsh web`, refresh the GUI. The plugin serves
  at `/plugins/dsh-github-picker/client.js` and the gateway routes
  `/api/githubPicker/*`.

## Copy

Product copy is Chinese (locale dictionary in `src/client/locales.ts`); code
comments, JSDoc, and the English README are English.
