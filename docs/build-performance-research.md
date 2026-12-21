# Primary-source research: safer Windows release-build speedups

Research date: 2026-10-11. Target: the existing Next.js 12.3.4 / Node 18.20.8 / pnpm 10.6.4 release pipeline. This note does not propose dependency upgrades, skipping quality gates, weakening CSP, or changing EPUB rendering to make compilation appear faster.

This investigation read project configuration and upstream source. It did not execute builds or modify build/application code. Measurements below are existing project records or explicitly identified observations supplied by the main investigation; source-derived opportunities are not measured improvements.

## What the existing evidence can and cannot establish

The compiler-cold recheck documented in [build-performance.md](build-performance.md) took 65.60 seconds for the complete Firefox build body, 67.414 seconds for the whole command, and preserved packaged assets byte-for-byte. Its previous profiling also recorded approximately 4.4 seconds of cold minifier work, 6–7 seconds of static-page analysis, and a separate final-export worker pool. These are local observations, not vendor benchmark guarantees.

During this research, the main investigation reported a newer compiler-cold observation of 128.696 seconds for the whole command / 125.67 seconds for the body, with trace spans including configuration generation 19.58 seconds, server compiler close 8.24 seconds, client compilation 37.83 seconds, client close 4.06 seconds, static checking 20.76 seconds, final export 5.41 seconds, and a roughly 11-second Turbo exit tail. These numbers were supplied by the main investigator, not independently remeasured by this research agent. Nested spans must not be added as independent sequential work.

Inference: the large difference from the historical observation requires distinguishing compiler cache state from OS file-cache/process-startup conditions. A forced Turbo run is not proof that the compiler is cold; a removed compiler cache is not proof that OS reads are cold. There is no source-backed guarantee that this particular machine can consistently reach 50 seconds.

## Ranked opportunities

| Candidate | Why it is relevant | Acceptance boundary |
| --- | --- | --- |
| Disable gzip-size reporting for extension release builds | Avoids reading and compressing every reported client asset merely to print terminal size estimates | Packaged assets unchanged; all gates retained; console explicitly reports raw rather than gzip sizes |
| Reduce or change static-analysis worker scheduling | Four static routes load a substantial SSR dependency graph in multiple workers | Same HTML/assets, error propagation and worker termination; controlled worker-count/thread probes |
| Overlap independent compiler cache shutdown with later compilation | Next 12 waits for compiler close before resolving each `runCompiler` | Every close still drains, failures still fail release, separate compiler cache ownership |
| Tune process-local libuv threadpool size | Async filesystem work and gzip compete in Node's fixed default pool | Scoped diagnostic only; no global environment change or assumed speed gain |
| Reuse the final exporter's supported worker seam | Final exporter otherwise starts another worker farm | Retain exporter checks, copies, rendering, timeout/error semantics and draining |

### 1. Gzip-size reporting is not production compression

Next 12's `computeFromManifest` selects `fsStatGzip` versus `fsStat` from its `gzipSize` argument. The gzip path calls `getGzipSize.file(file)` and caches the promise; the alternative obtains file metadata. Build passes `config.experimental.gzipSize` to route-size reporting. This knob changes how route-size numbers are calculated, not JavaScript/CSS minification or extension ZIP generation. It is different from the existing `compress` flag. [Pinned analysis utilities](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/build/utils.ts), [pinned build pipeline](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/build/index.ts).

Recommendation: probe `experimental.gzipSize: false` only in the static-extension branch, preserving the existing `cpus` option. Existing warm measurements attributed only approximately 0.59 seconds to gzip reporting, so a large cold gain is a hypothesis requiring new traces, not a fact. The console size report will change units/values; byte-identical packaged files remain the appropriate acceptance check.

Next's webpack configuration has no `gzipSize` reference. However, it includes the custom `next.config.js` in `cache.buildDependencies`, and its cache version includes compilation-related configuration. Editing configuration may invalidate the existing compiler cache even when this particular setting does not affect output. Compare matching cache states; do not attribute a slower first build after the config edit to the optimization itself. [Pinned webpack configuration](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/build/webpack-config.ts), [webpack cache dependency documentation](https://webpack.js.org/configuration/cache/#cachebuilddependencies).

### 2. Worker count and import startup

Next 12.3.4 defaults `sharedPool` to true and `workerThreads` to false. Build creates workers with `numWorkers: config.experimental.cpus`; the shared analysis worker also exports the page-rendering method. Thus shared-pool reuse already exists within build, but this does not mean the later independent `next export` reuses it. [Pinned defaults](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/server/config-shared.ts), [shared worker](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/build/worker.ts), [build scheduling](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/build/index.ts).

The current extension branch caps the pool at three workers. On only four routes, a controlled `cpus: 1` / `cpus: 2` comparison can reveal whether repeated dependency loading costs more than parallel page analysis saves. `workerThreads: true` is another isolated probe, not a generic speed guarantee: threads still have their own module loading/isolate behavior. Keep web/Docker behavior unchanged and compare whole commands, not only the worker span.

The historical [Next GitHub discussion about build throttling](https://github.com/vercel/next.js/discussions/40131) confirms that these experimental knobs exist, but discusses API request rate rather than this project's build performance. It is not evidence that lowering `cpus` makes Lumen faster.

Inference worth profiling after simpler knobs: Next's production `optimization.minimize` is normally `!dev && isClient`, so SSR chunks are not minified by default. Reducing server-only whitespace might reduce repeated worker parse/read costs, at the expense of extra transformation work. This is not recommended as a first fix because it changes generated server intermediates and needs HTML/SSR equivalence tests. Do not minify the server merely because a large source file looks expensive. [Pinned webpack minimization default](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/build/webpack-config.ts).

### 3. Compiler-close overlap is more promising than omitting cache

Pinned `runCompiler` calls `compiler.run`, then awaits `compiler.close` before returning statistics/errors. Build subsequently awaits other compiler invocations. This places cache persistence on the sequential boundary between otherwise separate compiler instances. [Pinned compiler lifecycle](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/build/compiler.ts), [pinned build compiler ordering](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/build/index.ts).

Webpack explicitly requires closing the compiler so persistent-caching work can finish. Skipping close or exiting before close completes is not an acceptable optimization. [Webpack Node API](https://webpack.js.org/api/node/#run).

Inference: a version-guarded local adapter could start independent later compiler work while an earlier compiler's close drains, then await every close before reporting success. Potential gain is bounded by the non-overlapped close duration and can be reduced or reversed by CPU/filesystem contention. It is not enough to move a promise into an unawaited background task.

Required tests before adopting such an adapter:

- Exact statistics/error compatibility with Next's pinned implementation.
- Compilation failure and close failure both fail the release.
- A delayed close prevents successful process exit.
- Each compiler has an independent cache namespace and is closed once.
- No concurrent reuse of the same compiler instance.
- Failure paths drain started close operations and preserve the primary error.
- No permanent edits to `node_modules` or Next vendor source.
- Browser packages and all exported files match a reference build.

### 4. Libuv threadpool contention

Node 18 documents that async filesystem APIs and async zlib share libuv's pool, whose default size is four. A long task in this pool can delay unrelated operations. Next 12's recursive copy schedules up to 32 operations by default, so JavaScript concurrency of 32 does not establish 32 concurrent filesystem workers. [Node 18.20.8 CLI documentation](https://nodejs.org/download/release/v18.20.8/docs/api/cli.html#uv_threadpool_sizesize), [pinned recursive copy](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/lib/recursive-copy.ts).

Recommendation: test `UV_THREADPOOL_SIZE=8` on the build subprocess only, set before Node starts. Preserve any user-supplied value. Do not set it globally, conflate it with SWC/esbuild's native thread count, or assume that a larger pool beats disk contention on the old four-core/eight-thread machine. If gzip reporting is removed, repeat this probe because the competing workload has changed.

### 5. Final export worker injection

Pinned export options accept `exportPageWorker` and `endWorker`. When supplied, the exporter uses them instead of constructing its normal worker pool. Directory copies, export-path validation, page processing and final artifact copying remain in the exporter. [Pinned exporter](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/export/index.ts).

This is a supported internal seam in the already version-guarded local adapter, not permission to replace export with ad hoc file copying. The current export's approximately 5-second span also bounds the entire possible gain here; it cannot explain or recover a 20-second static-check delay earlier in build.

An in-process export worker changes isolation: the worker sets HTTP agent options, runtime configuration and optimization-related environment state. The normal worker pool also provides timeout/restart behavior that the injected-function branch does not automatically reproduce. A serialized injected worker is safer than blindly running all page functions concurrently, but may still lose parallelism. Treat this as a later controlled experiment. [Pinned export worker implementation](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/export/worker.ts), [pinned worker restart wrapper](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/lib/worker.ts).

## What is not a newly discovered bottleneck

The current client configuration replaces Next's minimizer list with the project's `createReaderMinimizer`, whose `css: true` implementation routes CSS through esbuild. This checkout is not using SWC for CSS minification. Next's default list contains Terser and its CSSNano wrapper, but replacing that list does not leave a second CSS minimizer automatically active. Verify the actual effective plugin graph rather than assuming duplicate minification. [Local minifier](../scripts/reader-minimizers.js), [local config](../apps/reader/next.config.js), [Next default minimizer registration](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/build/webpack-config.ts).

esbuild-loader 4.4.2 already maps assets through `Promise.all`. Adding another asset-parallel wrapper is not an unexploited parallelism win. The existing minifier cache avoids repeated work, but cannot turn a compiler-cold source transform into a cache hit without changing the meaning of the experiment. [Pinned esbuild-loader source](https://github.com/privatenumber/esbuild-loader/blob/v4.4.2/src/plugin.ts).

Current release setup already avoids loading disabled PWA/Sentry/analyzer build plugins and removes unused deployment tracing for the extension branch. Recommending those again would not reduce the current baseline. [Local configuration](../apps/reader/next.config.js), [existing measurements](build-performance.md).

## System-level investigation without weakening security

If first-read and cache-persistence delays remain disproportionate, collect evidence before assigning blame to antivirus. Microsoft provides `New-MpPerformanceRecording` and `Get-MpPerformanceReport` to attribute Defender scan cost to files/processes. This is an optional diagnostic that normally requires an administrator session; it was not run by this research. Do not disable real-time protection or add broad repository/dependency exclusions as a build-speed fix. [Microsoft performance analyzer](https://learn.microsoft.com/en-us/defender-endpoint/tune-performance-defender-antivirus), [performance troubleshooting](https://learn.microsoft.com/en-us/defender-endpoint/troubleshoot-performance-issues).

## Verification protocol

Keep Node/Next/pnpm versions, browser target, production flags, package-lock state and quality gates fixed. Measure whole-command wall time, reader/task time, final export time and post-task cache tail separately. Identify whether compiler caches, Turbo outputs and OS-read conditions are warm. Repeat controlled one-variable comparisons before interpreting noise as a gain. Existing diagnostics show enough spread that a single fast run is insufficient.

Admit a change only after mandatory lint/typecheck/tests succeed, exported files and browser-specific packaged assets match the reference or have an explicitly reviewed intentional difference, cache restoration works in a clean output directory, and failed compilation/export/cache shutdown cannot report success. Record console-only metric changes separately from output changes.

Reaching 50 seconds from the historical 65.60-second body requires removing at least 15.60 seconds, about 23.8%, from the remaining critical path. The final exporter alone cannot provide this. Worker/module startup and serialized cache persistence are the stronger combined candidates, but only new controlled measurements can establish the actual result.

## Follow-up: narrow the ErrorBoundary import without replacing the Next SDK

The main investigation proposed changing only `_app.tsx`'s `ErrorBoundary` import from `@sentry/nextjs` to an explicit direct `@sentry/react: 7.12.1` dependency. This is an import-graph optimization using an already installed version, not an SDK upgrade or replacement of error handling. The inspected `_app` uses only `ErrorBoundary` from this SDK and preserves its existing fallback.

Both execution targets forward the same component:

- Next's server barrel explicitly reexports `ErrorBoundary`, `showReportDialog` and `withErrorBoundary` from `@sentry/react`. Its package maps Node to `build/cjs/index.server.js` / `build/esm/index.server.js`.
- Next's client barrel uses `export * from '@sentry/react'`; its package's browser mapping selects `build/esm/index.client.js`.
- The Next package pins its React SDK dependency exactly to `7.12.1`. The React barrel exports `ErrorBoundary` from its own `errorboundary` implementation.

These facts establish source-level component parity on both server and browser paths. [Next server barrel](https://github.com/getsentry/sentry-javascript/blob/7.12.1/packages/nextjs/src/index.server.ts), [Next client barrel](https://github.com/getsentry/sentry-javascript/blob/7.12.1/packages/nextjs/src/index.client.ts), [Next package mappings/dependencies](https://github.com/getsentry/sentry-javascript/blob/7.12.1/packages/nextjs/package.json), [React barrel](https://github.com/getsentry/sentry-javascript/blob/7.12.1/packages/react/src/index.ts).

The component itself obtains `captureException`, `withScope` and `showReportDialog` from `@sentry/browser`; changing the forwarding package does not change its catch/fallback implementation. Capture and reporting continue to depend on the application's SDK configuration. A named component import is not a new telemetry policy or proof that the entire imported SDK graph has no side effects. [Pinned component implementation](https://github.com/getsentry/sentry-javascript/blob/7.12.1/packages/react/src/errorboundary.tsx).

Important behavioral boundary: Next's server barrel also imports the Node/tracing SDKs and reexports configuration/wrapper tooling. Its client `init` adds Next-specific SDK metadata and router/tracing configuration. Do not replace `Sentry.init` in `sentry.client.config.js` or `sentry.server.config.js`, nor `withSentryConfig`, with React equivalents. Keep `@sentry/nextjs` for the optional web integration. The inspected project still has both Next-specific init files. [Server imports/config exports](https://github.com/getsentry/sentry-javascript/blob/7.12.1/packages/nextjs/src/index.server.ts), [client initialization](https://github.com/getsentry/sentry-javascript/blob/7.12.1/packages/nextjs/src/index.client.ts).

The tracing barrel performs a real guarded top-level `addExtensionMethods()` call that patches global hub extensions. Therefore the import narrowing is not globally behavior-identical for code which was accidentally relying on loading the entire Next barrel to install tracing methods. ErrorBoundary does not require that setup; enabled Next SDK initialization still loads its own tracing path. Preserve and test that enabled-web path rather than assuming the removed import had zero effects. [Tracing barrel effect](https://github.com/getsentry/sentry-javascript/blob/7.12.1/packages/tracing/src/index.ts), [ErrorBoundary dependencies](https://github.com/getsentry/sentry-javascript/blob/7.12.1/packages/react/src/errorboundary.tsx).

Recommended admission checks: pin the direct dependency exactly, verify that both imports resolve the same installed component object/version, retain Next-specific init/config imports, run typecheck/lint/release tests, compare complete exports/packages, and exercise the existing error fallback. A bundler may change module/chunk identifiers when the import graph changes even with equivalent runtime behavior; if byte comparisons differ, inspect and explain those differences rather than automatically claiming exactness or accepting arbitrary changes.

Inference: the narrower SSR import can reduce dependency loads and worker startup when the Node-target Next package is externalized. It is not a measured gain yet. The earlier project's roughly 2.8-second module-load comparison did not establish a benefit; new traces must demonstrate whether current first-read conditions and worker behavior make this worthwhile.

## Follow-up: reusing workers versus copying already-prerendered HTML

The installed 12.3.4 CommonJS build imports the module object from `next/dist/lib/worker` and constructs its shared pool through that object's `Worker` property. With `sharedPool`, the exact worker entry is `next/dist/build/worker` and exposes `hasCustomGetInitialProps`, `isPageStatic`, `getNamedExports` and `exportPage`. A bounded local constructor interception could capture that specific pool without replacing other worker families. It must restore the module export afterward and reject unexpected pool signatures/version changes. [Pinned build construction](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/build/index.ts), [shared worker entry](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/build/worker.ts).

Deferring only `end()` is insufficient: build's internal exporter awaits `staticWorkers.end()`, and build subsequently calls `staticWorkers.close()`. The latter directly ends the underlying Jest farm, bypassing an overridden `end`. A lease would have to defer both instance methods, then call the real original end once and await it through every success/failure path. The original Next wrapper's active-task timer and restart loop must remain in service. [Worker lifecycle/restart wrapper](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/lib/worker.ts), [build export/cleanup sites](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/build/index.ts).

There are two concrete obstacles to treating this as a transparent reuse:

- Final export creates its normal farm with `maxRetries: 0`; build's pool does not specify that option. Reusing it changes worker-process-crash retry policy unless addressed explicitly. The shared pool's `exportPage` timeout branch otherwise has the same three-attempt static-page timeout policy as the final exporter. Other analysis methods use the two-attempt page-data policy. [Build worker options](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/build/index.ts), [final export worker options](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/export/index.ts).
- Worker processes cache pages/build/loadable manifests through CommonJS `require`. Build can delete static-page JS bundles, convert routes to `.html` mappings and rewrite `pages-manifest.json` after analysis/generation. Retained children then hold stale manifest objects. Deleting the parent's cache does not refresh the children. Generic reuse needs a per-child refresh handshake/project-owned worker shim, or a conservative guard proving every relevant manifest/resource stayed unchanged. [Page-path loader](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/server/require.ts), [component/manifest loading](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/server/load-components.ts), [build manifest conversion](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/build/index.ts).

This research observed a JS-only manifest while the main investigation was still compiling, then verified the completed manifest had `/` → `pages/index.html`, `/success` → `pages/success.html`, and `/404` → `pages/404.html`, with `_app`, `_document`, `_error` and API routes remaining JS. The intermediate snapshot was not a completed-build observation. Never decide eligibility from a file sampled during compilation.

For that completed route set, a simpler candidate is final-export scheduling guarded on all actual exported routes being backed by generated HTML. The stock default map excludes reserved/API routes; `/404.html` aliases `/404`, and if `/404` is missing the stock fallback targets JS `/_error`. The guard must evaluate the actual post-hook/post-alias map, including custom maps and queries, not only `/` and `/success`. Any JS-backed route must retain the stock fresh rendering path. [Pinned route-map/default-404 handling](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/export/index.ts).

The lowest-risk first probe is one final export worker for a proven all-HTML map: `options.threads: 1`, without changing build's analysis worker count. This retains stock timeout/restart/crash policy and process isolation while avoiding redundant App/Document module loading across several workers. It still invokes every original export routine and awaits normal worker cleanup. This is an unmeasured hypothesis, not a committed optimization. [Exporter threads/farm construction](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/export/index.ts).

Passing the same pinned `export/worker.default` directly in the parent is technically possible through `exportPageWorker`. It preserves the original routine rather than manually copying files. The worker loads App/Document before it discovers that the page component is an HTML string; in that string branch it uses `RenderResult.fromStatic` instead of rendering a JS component. [Pinned export worker](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/export/worker.ts), [component-loader order](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/server/load-components.ts).

However, parent execution is not yet proven equivalent. Before entering it, refresh or validate dist-local JSON require-cache entries: the parent also calls `getPagePath` during build and can retain a pre-conversion pages manifest. Parent export would otherwise use cached JS paths that no longer exist. Serialization can avoid concurrent mutable runtime-config/agent-option changes, but it does not preserve fresh-process module isolation. A synchronous hang in an imported App/Document module cannot be interrupted by a parent `Promise.race` watchdog, whereas the original worker timeout can replace the child. Optimize-font/CSS environment variables and runtime configuration also require scrutiny if build/export phase configurations differ. [Require-page cache](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/server/require.ts), [worker mutable state](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/export/worker.ts), [timeout isolation](https://github.com/vercel/next.js/blob/v12.3.4/packages/next/lib/worker.ts).

Conclusion: do not adopt generic shared-pool reuse or unrestricted inline export on source evidence alone. Prefer a bounded all-HTML/single-final-worker probe first. Any more invasive prototype must retain all checks/output work, fail closed to stock export on an ineligible map, await real cleanup, and demonstrate exact exports plus failure behavior. The approximately five-second final-export span is an upper bound on the possible gain; worker-reuse complexity does not solve earlier static-check startup by itself.
