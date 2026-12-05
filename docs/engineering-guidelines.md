# Engineering guidelines

Read before changing code. Each rule is a failure mode that has repeated in Cube27's other products; the check says how a builder or the reviewer catches it. When a failure repeats in this repo, sharpen the entry here in the same PR. Do not write history into briefs.

## Code taste (enforced)

### No comments in code
**Rule:** Source files carry no comments. Names, types and tests carry the meaning; a reason that must survive goes in a test name or the owning doc in `docs/`.
**Allowed only:** `// @ts-expect-error <reason>`, `// eslint-disable-next-line <rule> -- <reason>`, shebangs, `/// <reference …>`, generated files, licence headers.
**Check:** `pnpm check:policy` fails on any other `//` or `/* */` in `.ts`, `.tsx`, `.js`, `.mjs`, `.sql` under `apps/`, `services/`, `packages/`, `mocks/`.

### No `useEffect`
**Rule:** No `useEffect` anywhere. Data loads in server components or the data layer; derived values are computed during render; state that belongs to a scope resets by remounting on that scope's `key`; subscriptions use `useSyncExternalStore`; work caused by a user action runs in its event handler. Layout measured for rows uses one shared hook in `packages/ui` built on `useLayoutEffect`, and nothing else does.
**Check:** `check:policy` and ESLint `no-restricted-syntax` / `no-restricted-imports` fail on `useEffect`; `useLayoutEffect` is allowed only in `packages/ui/src/hooks/use-measured.ts`.

### Variants are discriminated unions
**Rule:** A value with modes is a union on a literal `kind`, not optional fields that travel together. A `switch` on a discriminant ends with a `never` arm. A lookup keyed by an unparsed string is a `Map` with an explicit fallback.
**Check:** Two or more optional fields set together or only for one status; code that tests one optional field to know another exists.

### Parse once, then typed
**Rule:** External input (API bodies, adapter responses, MCP tool input, JSON columns, CSV) parses through a zod schema at the entry function. `Record<string, unknown>` never types a parameter or return value past that function. A type guard is a schema parse named `isX`.
**Check:** `typeof x.field ===` chains on provider data; `as` casts on external values.

### Small signatures, no escape hatches
**Rule:** Functions take at most three parameters; two of the same type become an object argument. No non-null assertions (`!`), no `console` in shipped code (log through the logger in `packages/core/log.ts`), no `any` without an `eslint-disable` reason.
**Check:** ESLint `max-params: 3`, `no-console`, `@typescript-eslint/no-non-null-assertion`, `no-explicit-any`, `no-nested-ternary`.

## Boundaries and state

### Change every reader of a rule
**Rule:** When a filter, scope or rule changes in one reader, change every reader of the same table, view, query or helper in the same PR. That includes keys a writer stops writing.
**Check:** `rg` the table, function, status and key names the diff touches. N readers, fewer changed: each one left alone needs a reason in the PR body.

### Limits come from their owner
**Rule:** A size, count or length limit in a UI check, zod schema or SQL lives in one config (`packages/core/limits.ts`) and is imported everywhere.
**Check:** A numeric literal in `.max()`, `.length >`, a row cap or `limit=`.

### The schema refuses what the code never writes
**Rule:** Rows that share an owner reference each other through a composite foreign key including `client_id`. A CHECK states `IS NOT NULL` for every value it relies on. Indexed text from external sources has a byte bound in its CHECK, and writers skip longer values instead of failing the batch.
**Check:** A new FK, CHECK over nullable columns, or index on provider-fed text.

### Client scope is everywhere
**Rule:** Every query, job, cache key, MCP call and adapter call carries `client_id`; a test proves another client's data can't be read through it. Switching client in the Console never remounts the app shell.
**Check:** A query or job without a client predicate; `key={clientId}` above the shell.

## UI states and loading

### Sections reserve their settled footprint
**Rule:** Nothing moves on load or interaction. A section that is pending renders a skeleton of its final size (real columns, 40 px rows); a list of unknown length is followed by content that mounts only after it answers.
**Check:** A component that renders `null` while pending; CLS above 0.02 in the e2e trace.

### Empty, zero and "none" only after a successful read
**Rule:** "No data", 0 or an empty list appear only when the read succeeded with that answer. A failed refetch over retained data shows the data as stale with a Retry.
**Check:** `data?.items ?? []` or `!data` driving an empty state without checking success.

### Unknown never becomes zero
**Rule:** A nullable measured value stays `null` until the shared `Value` / `Absence` component renders it. No `?? 0`, `|| 0`, `?? false` on counts, rates, money or shares; never sort unknown as zero.
**Check:** `rg "\?\? 0|\|\| 0"` on API or warehouse fields.

### One absence vocabulary
**Rule:** Missing values render through `Absence` with the words in `packages/core/format.ts`: not measured, not connected, not set, not applicable, unavailable, and a real zero only when it is one. Formatters return a tagged `Absent`, never the word.
**Check:** Absence words as string literals outside `format.ts`.

### Aggregates state their basis
**Rule:** A number computed over partial, sampled, estimated or mixed input says so (for example "estimated" on double-claimed orders) and names its real denominator and window.
**Check:** A verdict or count returned without reading coverage or truncation; a percentage label whose denominator differs from the code.

### Popups exit with an animation
**Rule:** Radix menus, popovers, tooltips and dialogs leave with a CSS `animation`, never a `transition` alone (Radix unmounts after the animation ends).

### The window never scrolls
**Rule:** The main panel is the only scroller and is positioned; the document under the shell is `overflow: hidden`; scroll containers beside fixed chrome reserve `scrollbar-gutter: stable`.

## Performance

### Query keys never contain "now"
**Rule:** Cache keys and request params hold presets (`'30d'`) or day-rounded bounds, never `Date.now()`.

### Independent awaits run together
**Rule:** Independent awaits use `Promise.all`. A loop that must stay sequential (shared transaction, rate limit) says why in its function name or test.

### Work that grows with data runs in batches
**Rule:** Reads and loops that grow with a client's history run in bounded keyset batches, outside long transactions, on a queue that can't starve others. The demo generator has a `--scale` mode (1M orders) and the worker's jobs pass it.
**Check:** A query without `LIMIT`/keyset inside a transaction; a per-row read of a per-run value.

### Tool results are sized for the model
**Rule:** warehouse-mcp and every agent tool return rows at the grain the question needs (totals over a window before daily rows), cap results, and return counts instead of id lists. Provenance and hash fields never reach the model.
**Check:** A tool returning whole rows or unbounded arrays; daily rows where the check asks per campaign.

## Replacement, review and debt

### A replacement deletes what it replaces, in the same PR
**Rule:** Retiring a token, helper, component or vocabulary deletes the old one and every caller in the same PR. No re-export aliases.

### Fix CodeAnt and Sonar findings in the PR that adds them, once
**Rule:** After the PR's checks report, fix every new CodeAnt and SonarCloud finding in **one** batched commit, then let the checks re-run. Do not wait for a second round of comments or chase the same finding twice. A finding you decline gets one reply with the reason (false positive, conflicts with a decision).
**Check:** The PR shows zero unresolved new findings before merge.

### Owner-chosen elements stay
**Rule:** Columns, content and modes in `docs/04-console-ui.md`, the layouts in `docs/design/direction.md`, and `docs/decisions.md` are owner choices. Removing or replacing one needs a decision entry; a builder does not decide it.

### A change to a cross-cutting rule names the rule it replaces
**Rule:** A PR that changes loading, auth, value states or scoping cites the decision or PR that last set the behaviour. If it contradicts it, record a new decision first.

## Tests

### Mocks stop at the app's edge
**Rule:** Don't mock what you can run. UI tests render through the real providers with MSW serving API reads; integration tests use real Postgres and Redis; platforms are faked only by `mocks/server`. Never `vi.mock` our own modules that read context, query state or the API client.
**Check:** `vi.mock('@/…')` of a provider, hook or API client.

### Tests pin behaviour, not implementation
**Rule:** Assert what a marketer sees or what the data says (numbers, statuses, rows), not internal calls. A test that has to change for a pure refactor is testing the wrong thing.
