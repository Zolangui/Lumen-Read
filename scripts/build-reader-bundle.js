const { createRequire } = require('module')
const path = require('path')
const { performance } = require('perf_hooks')

const readerDir = path.resolve(__dirname, '../apps/reader')
const readerRequire = createRequire(path.join(readerDir, 'package.json'))

async function main() {
  // This adapter deliberately targets the pinned CLI implementation. Do not
  // silently carry its private API assumptions across a Next upgrade.
  const { version } = readerRequire('next/package.json')
  if (version !== '12.3.4') {
    throw new Error(
      `Review the build/export adapter before using Next ${version}.`,
    )
  }
  // Match Next's CLI bootstrap BEFORE requiring React-dependent build modules.
  process.env.NODE_ENV = process.env.NODE_ENV || 'production'
  process.env.NEXT_RUNTIME = 'nodejs'
  if (readerRequire('next/dist/server/utils').shouldUseReactRoot) {
    process.env.__NEXT_REACT_ROOT = 'true'
  }
  const start = performance.now()
  const build = readerRequire('next/dist/build').default
  await build(readerDir, null, false, false, true)
  const built = performance.now()
  console.log(
    `[reader timing] Next build: ${((built - start) / 1000).toFixed(2)}s`,
  )

  // Run the SAME exporter as `next export`, in the already initialized process.
  // It still loads export-phase config, checks the build, copies static/public
  // assets, renders any required pages and awaits its workers/telemetry.
  const { trace } = readerRequire('next/dist/trace')
  const span = trace('next-export-cli')
  const exportApp = readerRequire('next/dist/export').default
  const exportArgs = [
    readerDir,
    { silent: false, outdir: path.join(readerDir, 'out') },
    span,
  ]
  let prefetch
  let exported = false
  let prefetchFailure
  try {
    if (
      process.platform === 'win32' &&
      process.env.NEXT_PUBLIC_IS_EXPORT === 'true' &&
      process.env.SKIP_BUILD_VALIDATION === 'true' &&
      !process.env.DOCKER
    ) {
      // Load the same export-phase config once, using the exporter's supported
      // configuration argument. The version guard above covers this API too.
      const loadConfig = readerRequire('next/dist/server/config').default
      const { PHASE_EXPORT } = readerRequire('next/constants')
      const { withReaderOutputPrefetch } = require('./reader-output-prefetch')
      prefetch = withReaderOutputPrefetch(
        await loadConfig(PHASE_EXPORT, readerDir),
      )
      exportArgs.push(prefetch.config)
    }
    await exportApp(...exportArgs)
    exported = true
  } finally {
    try {
      await prefetch?.wait()
    } catch (error) {
      // Keep the original export failure if both operations failed. A read
      // failure on an otherwise successful export still rejects the build.
      if (exported) prefetchFailure = { error }
    } finally {
      span.stop()
    }
  }
  if (prefetchFailure) throw prefetchFailure.error
  console.log(
    `[reader timing] Next export: ${(
      (performance.now() - built) /
      1000
    ).toFixed(2)}s`,
  )
}

// Next's CLI explicitly exits after build/export to close incidental plugin
// handles. Exit only AFTER the exporter has resolved. Next build already closes
// its trace writer; attempting to flush that closed writer again can hang.
// Also fail closed if an awaited internal operation leaves no active handles.
process.exitCode = 1
main().then(
  () => process.exit(0),
  (error) => {
    console.error(error)
    process.exit(1)
  },
)
