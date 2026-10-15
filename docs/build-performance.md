# Build performance and cache safety

Use the normal production commands; no special fast-release command is needed:

```sh
pnpm build:ext:firefox:prod
pnpm build:ext:chrome:prod
```

`package:firefox` and `package:chrome` additionally create the ZIP. Browser builds
share `apps/extension/dist`, so run them sequentially. A browser switch reuses the
reader when its inputs have not changed, then applies and verifies the target
manifest and asset paths.

## What is reused

The release uses one Turbo scheduler for three concurrent gates: type checking,
linting and the minified production bundle/static export. All must succeed, even
when one gate finishes before another. Cached successes are reused only for the
same declared inputs; failures never authorize a package.

The private `build:export:bundle` task stores the complete `out` directory only:
extension assembly consumes that export, not Next's intermediate server files.
Generic `build` and `build:export` tasks still store `.next` build output, excluding
`.next/cache`. The large Webpack/ESLint cache stays local instead of being
compressed into every Turbo artifact and copied back on every hit. TypeScript has its own checkpoint at
`.next/cache/typecheck/reader.tsbuildinfo`, separate from Next's checkpoint.
Removing a checkpoint only makes the next check slower; it does not remove a
validation gate. Generated `.tsbuildinfo` files are excluded from Git source
archives.

The client minimizer also uses Webpack's persistent cache, keyed by the complete
source, transform options (including filename/maps), esbuild version and a custom
transform-recipe version. An unchanged minified asset is reused even when a source
edit invalidates the whole Turbo task. Changed input/options are re-minified;
transform failures are never cached. Cache I/O failure recomputes the asset rather
than bypassing validation. The installed EsbuildPlugin still handles filtering,
source maps, legal comments, asset flags and chunk hashes.

Root TypeScript/ESLint configuration, workspace package metadata and source/types,
the lockfile, patches, loaders and minimizer participate in cache invalidation.
Production `.env` files are hashed in Next's load order, along with relevant
environment flags and inferred `NEXT_PUBLIC_*` variables. The extension/release
entrypoints also fingerprint the Node version, OS and CPU architecture. Source,
locale and static-asset edits invalidate the bundle. Test-only files, documentation
and generated checkpoints do not; run `pnpm test:reader-core` to validate tests.

For static extension exports only, Next starts at most three static-generation
workers (or fewer on small machines) rather than CPU-count minus one. Exported
add-ons do not deploy a Node server, so deployment file tracing is disabled for
this target. Web and standalone Docker tracing/worker behavior is unchanged.
Minification, CSP transformations, chunk-size checks, manifest resource checks and
packaged-asset verification are preserved. CSP chunk I/O is bounded to eight files
at a time. Reader JavaScript is written into the package already hardened, avoiding
the immediate duplicate write of changed chunks; the final full-directory CSP scan
still covers extension-owned/overridden scripts. Source files are not modified.

Disabled PWA, Sentry and bundle-analyzer plugins are not loaded for static exports.
Loading the disabled PWA plugin alone took about 11 seconds in a local probe: it
eagerly imports Workbox and its tooling. Enabled web plugins are still loaded.
The unused Edge-server compiler still runs, but its static-export cache is disabled
to avoid snapshotting/serializing an unused dependency graph. Other compiler
caches and web/Docker behavior are preserved.

`scripts/build-reader-bundle.js` runs the same Next build and exporter in one
initialized process, avoiding the second CLI bootstrap. It preserves production
React initialization, export-phase configuration and awaited worker completion;
any build/export failure exits nonzero. This is a version-guarded adapter to the
**pinned Next 12.3.4 internal APIs**, not a generic replacement exporter. A Next
upgrade intentionally fails until the adapter is reviewed. Next's already closed
build trace writer must not be flushed a second time. Extension entrypoints use
plain Node for these CommonJS scripts, and the release starts the installed Turbo
launcher directly through Node, without shell-command parsing or spawning a
Windows `.cmd` file.

## Measure safely

The extension command prints `[build timing]` lines for output cleanup, AI assets,
reader/quality gates, asset copying, CSP hardening, browser-specific paths and final
verification. Turbo also reports whether its tasks were restored or executed.
The final duration measures the build body, excluding pnpm startup and ZIP packing.

On the development Windows x64 machine (Xeon X3460, four cores/eight threads,
Node 18.20.8, pnpm 10.6.4), the Firefox build was measured before/after:

| Scenario                                                        | Original | First pass | Second pass |
| --------------------------------------------------------------- | -------: | ---------: | ----------: |
| No compiler cache; dependencies already installed, Turbo forced |  108.2 s |     93.1 s |      85.0 s |
| Unchanged repeat; Turbo cache hit                               |   19.7 s |     11.1 s |       9.8 s |
| Small component edit; local compiler cache, Turbo forced        |        — |     77.4 s |      55.0 s |

The cold row used the same isolated source workspace with compiler caches moved
aside before each run. The source-edit probe changed `Row.tsx`'s right padding
from 12 to 13 in that workspace; no end-user source was changed. The incremental
build rebuilt five modules and reused 28 of 30 minified assets (two transformed).
The earlier forced-but-unchanged measurement (77.5 to 65.9 seconds) is a different
scenario and must not be represented as a source-edit benchmark. These are
individual local observations, not repeated statistical benchmarks or
dependency-install timings. Restored-source Firefox output, including a
compiler-cold build, was compared with the published package: all 79 files were
byte-for-byte identical. Final Firefox and Chromium builds also matched their
respective published ZIPs, all 79 files each. The cached Chromium build took
10.1 seconds. Release ZIPs were not overwritten. Cold/edit probes used the isolated
source workspace; unchanged-repeat measurements used the normal Git checkout.

### Third pass: less compilation, not another cache shortcut

`ChatMessage.tsx` now imports the existing Prism Light component and One Dark
theme directly. The package-level highlighter barrel also references unused
highlight.js/Prism engines and their grammars; the CommonJS theme barrel loads
every Prism theme. Tree shaking does not avoid discovering/parsing that graph.
No installed dependency, highlighting engine, registered grammar or theme was
replaced. This follows the library's
[light-build and direct-theme import approach](https://github.com/react-syntax-highlighter/react-syntax-highlighter/blob/v16.1.0/README.md#light-build).

The actual Next trace fell from 2,566 to 2,002 built modules (564 fewer, about
22%). Two same-workspace compiler-cold before/after comparisons ran all three
quality gates, with the entire `.next/cache` moved aside and Turbo forced:

| Comparison | Previous imports | Direct imports |
| ---------- | ---------------: | -------------: |
| First      |           72.8 s |         63.8 s |
| Repeat     |           84.7 s |         81.6 s |

These build-body timings exclude pnpm startup, dependency installation and ZIP
packing. The OS/filesystem cache is not reset. The differing gains are a reason
not to promise a fixed 64-second build or extrapolate the best observation to
other machines. The earlier 108/93/85-second row records earlier runs, not an
additional paired third-pass comparison.

Other isolated probes were not adopted: one export worker saved less than a
second in its cold probe; gzip reduced compiler cache size from roughly 187 to
38 MiB but its run was slower; `UV_THREADPOOL_SIZE=8` did not establish a speed
benefit. The three-worker limit, uncompressed compiler cache and default I/O
thread pool are retained. All probes preserved the release validation gates.

Unlike the previous build-script-only changes, direct imports intentionally
change some JavaScript bytes/content-hashed filenames by removing unused themes.
The earlier published-package byte equality applies to the first two passes,
not this application import change. Rendering regression tests compare tokens,
complete theme colors, HTML escaping and unknown-language fallback with the
previous imports, using the installed library and actual browser-resolved code.
The production package must still be rebuilt from this reviewed source before
publishing; previously published ZIPs/source archives remain untouched.

Final checks passed: 207 reader tests, mandatory production build gates for
Firefox/Chromium and packaged-asset verification. The final Git-checkout Firefox
build matched the isolated cold build, all 79 files byte-for-byte. A temporary
Firefox package passed the real packaged-application backup/library/reader smoke
test in a fresh headless Firefox 158 profile. The root build took 49.2 seconds
with its existing compiler cache; this is not another compiler-cold observation.
Chromium assembly reused all three Turbo results and took 8.9 seconds.

### Deeper profiling: task time is not process time

The investigation was expanded to measure the entire critical path: compiler
work, Node/plugin startup, filesystem checkpoints, static generation/export,
scheduler startup and task-cache persistence. V8 CPU samples and Next/Webpack
spans were combined with the installed Turbo's `--profile` and `--summarize`
outputs. Nested or concurrent spans are not summed as if they were sequential.
Diagnostic captures remain in the ignored `artifacts/lumen-launch` directory;
they are not application assets or release files.

A confirmed hidden tail occurs **after Turbo prints its task duration**. In a
normal Git-checkout probe, all three gates completed in 28.419 seconds, but the
Turbo process exited after 34.757 seconds. Its own trace recorded a 5.931-second
local-cache PUT and 5.924-second shutdown wait. The task cached 191 output paths:
approximately 11.2 MiB of `.next` intermediates, 36.6 MiB of `out`, plus its log.
Turbo 1.11.3 reads these files into a compressed archive during
[local-cache persistence](https://github.com/vercel/turborepo/blob/v1.11.3/crates/turborepo-cache/src/fs.rs), using its
[tar/Zstandard writer](https://github.com/vercel/turborepo/blob/v1.11.3/crates/turborepo-cache/src/cache_archive/create.rs).
The trace attributes the tail to that combined operation; it does not separately
prove how much is CPU compression versus storage latency.

A controlled diagnostic disabled only saving Turbo results, not type checking,
linting, minification or export. Both runs forced the same three gates and used
warm compiler caches, installed dependencies and production extension flags:

| Probe                     | Turbo task duration | Whole Turbo process |
| ------------------------- | ------------------: | ------------------: |
| Save normal task cache    |            28.419 s |            34.757 s |
| Do not save cache (probe) |            28.657 s |            28.841 s |

The second trace had no cache-persistence tail. These are individual observations,
not cold-build benchmarks or a recommendation to disable caching. Keeping the
cache is valuable on subsequent builds. The safe next optimization to evaluate
is a smaller artifact contract for the extension-only bundle task, after proving
which intermediates downstream consumers need. Removing output paths without
testing a clean cache restoration would be an incomplete optimization.

Other costs were separated rather than promoted to speculative fixes:

- An unchanged diagnostic rebuilt **zero modules** but still took 21.5 seconds
  for Next build and 5.3 seconds for its final exporter. Static page analysis alone
  took about 6--7 seconds. Next 12's build pool is shared within the build, but the
  final exporter creates a separate worker pool and renders these no-props pages
  again. Removing that exporter would also remove its required output/validation
  work; it has not been skipped or replaced.
- The pinned minimizer consumed about 4.4 seconds in a compiler-cold capture,
  but about 0.26 seconds in a warm capture. It is not the explanation for every
  build above 20 seconds. Cache close took about 7.2 seconds combined in the cold
  capture; an unchanged later capture closed both compiler caches in milliseconds.
- Gzip sizes for the console route report cost about 0.59 seconds in the warm
  capture. This is separate from minification, cache compression and ZIP packing;
  it is not a hidden multi-second compilation stage.
- `_app.tsx` imports the React error boundary through `@sentry/nextjs`, so SSR
  workers still load the Next/Sentry server/tooling tree even when its build plugin
  is disabled. The boundary is the same installed object exported by
  `@sentry/react`. A runtime-only diagnostic bypassed the unnecessary tree, but
  awaited app-module loading stayed near 2.8 seconds in both probes. That does not
  establish a critical-path improvement, so no dependency/import change was adopted
  on that basis. Loading an SDK is not evidence that telemetry is enabled.
- Turbo's read-only hashing/dry run took roughly 0.75--1.13 seconds across the Git
  checkout and isolated source workspace. The larger process tail above is not
  explained by the isolated workspace lacking `.git`.

Profiling must match the production environment, including
`NEXT_PUBLIC_LUMEN_PRESENTATION_TEST=false`. A diagnostic that omits or changes
that flag can invalidate the compiler cache; such a run must not be described as
an unchanged production build. Forced Turbo execution also does not make the
compiler cache cold. Cold V8 captures measure the main Node thread, not complete
CPU utilization of every native compiler thread or subprocess.

The full production Firefox command was rerun with all three gates executing and
passed output verification. Its 79 packaged files still matched the previous
third-pass production result byte-for-byte. No published ZIP was overwritten.
Production caching, worker counts and the exporter remain enabled.

### Smaller release artifacts: measured benefits and rejected experiment

The extension-only bundle now archives `out/**`, without redundant `.next`
intermediates. Generic web/export tasks retain their intermediate-output contract.
The regression test removes the generated assets and intermediate file, then
checks that the installed Turbo restores HTML, JavaScript, CSS, fonts and WASM
without restoring the intermediate or overwriting a newer compiler checkpoint.

The production cache archive decreased from **13.47 MiB to 10.71 MiB (20.5%)**;
expanded output decreased from 191 paths / 47.78 MiB to 103 paths / 36.56 MiB.
This is a storage reduction, not a demonstrated improvement to cache-write time:

| Forced warm probe                        | Task duration | Whole process | Cache PUT |
| ---------------------------------------- | ------------: | ------------: | --------: |
| Previous `.next` + `out` contract        |      32.489 s |      39.698 s |   7.039 s |
| Adopted complete `out` contract          |      35.238 s |      42.499 s |   7.070 s |
| Diagnostic excluding static AI directory |      37.993 s |      45.976 s |   7.708 s |

The last experiment shrank the artifact further to 3.38 MiB, but did not improve
the persistence tail. Excluding static AI assets would require an additional
restoration step to preserve a complete export. That partial-output contract and
restoration code were **rejected**, not left enabled. Artifact byte count alone
does not explain the observed tail; further attribution is needed before
changing compression, cache persistence or process lifetime.

A real restoration probe moved the entire previous `out` directory aside and
ran the normal Firefox production command. All three gates were cache hits; all
81 reader-export files were restored byte-for-byte, and all 79 packaged files
matched the previous production result. The build body took **7.84 seconds**,
versus a previous cached observation of 9.72 seconds. These are individual cached
observations, not a paired speed guarantee or cold-compilation measurement.
The original output remains in the ignored diagnostic directory as a recovery
copy. No published ZIP was modified.

### Fifth pass: first-read latency, not a compression shortcut

A minimal probe used the installed Turbo cache writer and copies of the real
exported files, without running Next. A newly copied full export took 6.02
seconds in cache PUT; repeating against already read files took 0.47 seconds.
Changing only the cache directory or task-log contents did not recreate the
delay. Newly copied JavaScript files did; a single freshly copied 5-MB app chunk
took approximately two seconds, versus 0.07 seconds once read.

Reading the full fresh output synchronously before Turbo moved 5.22 seconds of
delay into that read, with only 0.016 seconds of CPU consumed by the reader
process. The subsequent cache PUT took 0.52 seconds. This distinguishes
first-access waiting from the earlier hypothesis that archive compression itself
must account for the entire tail. It does not independently identify the OS or
security component responsible. The Microsoft Defender performance analyzer
requires administrative recording privileges unavailable in this session; no
antivirus settings or exclusions were changed.

The release adapter now overlaps read-only prefetch of generated client chunks
with the exporter's remaining page-rendering work, on **Windows private release
bundles only**. The same export-phase configuration is loaded once and passed
to the pinned Next exporter's configuration argument. Its `exportPathMap` hook
starts the reads after `.next/static` has been copied; it preserves the default
or custom route map exactly. This hook is not installed in `next.config.js`, so
build-time page analysis and normal web/Docker/generic export paths are unchanged.

Reads are limited to four concurrent files, largest first, without following
directory junctions or retaining the complete output. They neither alter nor
exclude any asset. All work is drained before process exit, including failed
exports; early read failures have immediate rejection handlers. A successful
export cannot hide a read failure, and a failed export retains its original
error if prefetch also fails. The helper participates in Turbo's global input
hash. Minification, export, validation gates and the complete output cache remain
enabled.

Two before/after comparisons used the same Git checkout, warm compiler cache,
production flags and forced execution of all three quality gates:

| Comparison | Before: whole reader process | After: whole reader process | Before cache PUT | After cache PUT |
| ---------- | ---------------------------: | --------------------------: | ---------------: | --------------: |
| First      |                     34.220 s |                    30.158 s |          5.757 s |         1.083 s |
| Repeat     |                     37.449 s |                    35.723 s |          6.479 s |         1.273 s |

An additional optimized run took 30.341 seconds, with cache PUT at 1.067 seconds.
The complete-process gains were **4.062 and 1.727 seconds**, not the full cache
PUT reduction: compiler/export duration also varied. These are local paired
observations, not a new compiler-cold benchmark or a fixed speed guarantee.

The 81 exported files matched the prior production export byte-for-byte. Moving
the entire export aside and running the ordinary Firefox production command
restored all 81 identical files with three cache hits. The build body took 8.23
seconds and its 79 packaged files matched the previous production result exactly.
Published Firefox/Chrome/source ZIPs were not overwritten. The recovery copy and
timing probes remain under the ignored diagnostic directory.

Verification passed: all **223 reader tests across 23 files**, including the
new input-hash invalidation case, bounded concurrency, read-only output equality,
custom/default route-map preservation, failed-export cleanup, original-error
preservation, development/platform scoping and directory-junction exclusion.
Chromium production assembly also passed all output checks and matched the
previous Chromium result byte-for-byte, all 79 files. Its cached build body took
7.18 seconds; the final Firefox assembly took 7.63 seconds and leaves
`apps/extension/dist` in Firefox format. Neither is a compiler-cold measurement.

#### Compiler-cold recheck after the fifth pass

The ordinary `pnpm build:ext:firefox:prod` command was rerun with the entire
`apps/reader/.next/cache` moved to a recovery directory before starting and
`TURBO_FORCE=true` scoped to that invocation. The compiler cache was verified
absent, and Turbo reported three successful tasks with zero cached tasks.
Dependencies remained installed; the OS/filesystem cache was not flushed.

The complete Firefox build body took **65.60 seconds**; the whole command,
including pnpm/bootstrap startup, took **67.414 seconds**. Reader compilation,
static export and quality gates, including task-cache persistence, took 61.89
seconds. This is one new compiler-cold observation, not a paired attribution of
the prefetch optimization's gain. All 79 packaged files were identical to the
previous production output. Published ZIPs were unchanged; ZIP packing and
dependency installation are not included. The previous compiler cache was
preserved and a fresh valid compiler cache now exists for subsequent builds.

### Repeat measurements

1. Run a production build without other builds/tests competing for the machine.
2. Repeat unchanged to measure the cached path.
3. Measure a source edit separately; compilation can reuse Webpack/TypeScript
   metadata even when the Turbo task is invalidated.
4. To require all gates to execute, set `TURBO_FORCE=true` for that invocation.
   This bypasses Turbo results, **not** the local incremental compiler cache.

Optional `LUMEN_BUILD_PROFILE=true` prints minifier cache counts inside the bundle
task's log. With the release's `errors-only` output mode, successful task output is
in `apps/reader/.turbo/turbo-build$colon$export$colon$bundle.log` (quote that path
literally in PowerShell). Use `TURBO_FORCE=true` to execute rather than restore the
entire task when profiling. Module rebuild counts are also available in Next's
`.next/trace`; diagnostic logging is not a reason to change the minification recipe.

PowerShell example:

```powershell
$previousTurboForce = $env:TURBO_FORCE
try {
  $env:TURBO_FORCE = 'true'
  pnpm build:ext:firefox:prod
} finally {
  $env:TURBO_FORCE = $previousTurboForce
}
```

For a genuinely cold/reproducibility test, use a fresh separate checkout/source
archive with `pnpm install --frozen-lockfile`. Do not delete the user's workspace
or library to obtain a benchmark. Compare extracted package files, not ZIP
timestamps. First builds, changed dependencies and incompatible build environments
necessarily take longer than unchanged repeats. Measurements on one machine are
not guarantees for other machines. Keep release ZIPs and source archives from the
same reviewed source state; never replace an already published asset as part of a
performance benchmark.

## Regression checks

`pnpm test:reader-core` exercises the installed Turbo's actual task hashes in
isolated temporary checkouts, including `.env` and runtime flags, workspace types,
ignored tests/checkpoints and restoration without overwriting newer local compiler
metadata. It also verifies that isolated lint/type failures reject the release and
that incremental TypeScript catches new/repeated errors and accepts fixes. CSP
transformations have independent fixture and idempotence tests. Full production
package verification remains necessary after changing build configuration.

Minifier tests also exercise the real Next Webpack filesystem cache across
separate Node processes: identical input is reused, edits are re-minified and
syntax errors fail. The build/export adapter has success/failure/version-guard
tests. Existing worker-runtime tests continue to check reproducibility across
source paths and full application/worker identifier minification.

If a new source directory, build-time configuration, root tooling file or environment
variable is introduced, update `turbo.json` and the corresponding cache probe.
Existing old Turbo artifacts are not automatically purged; excluding the Next
cache reduces future artifact growth without deleting a developer's cache history.

References: [Turbo 1.11.3 configuration](https://github.com/vercel/turborepo/blob/v1.11.3/docs/pages/repo/docs/reference/configuration.mdx),
[Next build caching](https://nextjs.org/docs/pages/guides/ci-build-caching),
[TypeScript incremental compilation](https://www.typescriptlang.org/tsconfig/incremental.html).

## 50-second target investigation — 2026-10-11

This round reached a plateau, not a demonstrated 50-second compiler-cold build.
No experimental code/configuration changes were retained: all prior build
optimizations and quality gates remain intact. Primary-source findings, including
the reasons not to reuse stale Next workers, are in
[build-performance-research.md](build-performance-research.md).

Cold probes moved the entire reader `.next/cache` aside and scoped
`TURBO_FORCE=true` to each invocation. All three gates ran with zero Turbo cache
hits. Dependencies stayed installed; the OS/filesystem cache was not flushed.
The measured command was `pnpm build:ext:firefox:prod`, not ZIP packaging.
"Body" excludes pnpm/command bootstrap; "command" includes it.

| Probe                                                     | Body (seconds) | Command (seconds) |
| --------------------------------------------------------- | -------------: | ----------------: |
| Unchanged baseline, initial filesystem reads              |         125.67 |           128.696 |
| Unchanged baseline, repeated compiler-cold                |          60.15 |            61.703 |
| Disable terminal gzip-size calculation only               |          61.13 |            62.513 |
| Also scope libuv's thread pool to eight                   |          60.03 |            61.511 |
| Overlap server-cache closing with client compilation      |          60.25 |            61.748 |
| Scoped Node 22.23.3 runtime, gzip-size probe still active |          58.28 |            59.636 |
| Node 18 worker threads, gzip-size probe still active      |          58.44 |            60.071 |
| Direct React ErrorBoundary import, first / second         |  70.38 / 68.95 |   72.322 / 70.423 |
| Unchanged baseline after reverting import trials          |          83.07 |            85.655 |
| One fresh final-export worker, compiler-cold              |          69.32 |            70.925 |

These are observations, **not additive savings or controlled causal gains**.
An unchanged baseline varied substantially. A read-only process sample also
observed VS Code and Firefox CPU activity; it did not establish that these
processes caused the timing variation. No apps were terminated, priorities
changed, or antivirus protections disabled.

A compiler-warm, Turbo-forced one/three/one-worker comparison returned export
times of 4.50 / 6.44 / 6.54 seconds. Full build bodies were 31.83 / 51.65 /
43.60 seconds, but the Next-build phase itself varied from 19.37 to 36.03 to
27.68 seconds. That does **not** establish a repeatable one-worker benefit;
the concurrency experiment was reverted too.

The repeated unchanged baseline's trace attributed approximately 22.82 seconds
to client compilation, 7.32 to server compilation, 5.69 to closing the two
compiler caches, 4.60 to static-page checks, and 5.46 to final export. These
are stages on that run, not independent knobs guaranteed to disappear. Safer
remaining work is controlled profiling on an otherwise idle machine; a compiler
or framework migration would be a separate, higher-risk project.

Output comparison after the final concurrency probe remained byte-identical to
the baseline: reader export 81 files / 38,336,980 bytes; Firefox assembly 79
files / 38,224,811 bytes. Existing Firefox/Chromium ZIPs and the 2.1.1 source ZIP
were not regenerated or modified. No commit, push, or release was performed.

Final verification after reverting every probe: `pnpm test:reader-core` passed
all 223 tests across 23 files; `git diff --check` passed. The normal production
build succeeded in 45.32 seconds (body), with two Turbo cache hits and the bundle
rebuilt using the local compiler cache. This is **not** a compiler-cold result.
The tool policy rejected cleanup of the disposable cache snapshots. No recursive
cleanup was executed and no alternative deletion mechanism was attempted. The
original recovery snapshot, current working compiler cache, experiment snapshots,
and small trace logs remain available under the diagnostic directory; the current
working cache remains at its normal reader location.

The user explicitly authorized removal of disposable experiment caches afterward.
The same narrowly scoped PowerShell cleanup was retried and again rejected by
the tool policy before process creation. All 11 disposable snapshots remain
(approximately 2.12 GB); the original recovery cache is excluded from that
amount and from the cleanup targets. No permission settings or command rules
were weakened to work around the rejection.
