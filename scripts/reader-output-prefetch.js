const fs = require('fs/promises')
const path = require('path')

// Windows can spend seconds on the first read of freshly copied generated JS.
// Read only immutable client chunks, at bounded concurrency, while the pinned
// Next exporter is already doing its remaining work. Never change/cache/omit
// assets here, and never retain the complete output in memory.
async function prefetchReaderJavaScript(outDir) {
  const files = []
  async function collect(directory) {
    const entries = await fs.readdir(directory, { withFileTypes: true })
    for (const entry of entries) {
      const absolute = path.join(directory, entry.name)
      if (entry.isDirectory()) await collect(absolute)
      else if (entry.isFile() && entry.name.endsWith('.js')) {
        const { size } = await fs.stat(absolute)
        files.push({ absolute, size })
      }
    }
  }
  await collect(path.join(outDir, '_next/static/chunks'))
  files.sort((a, b) => b.size - a.size)
  let cursor = 0
  const results = await Promise.allSettled(
    Array.from({ length: Math.min(4, files.length) }, async () => {
      while (cursor < files.length) {
        await fs.readFile(files[cursor++].absolute)
      }
    }),
  )
  const failure = results.find((result) => result.status === 'rejected')
  if (failure) throw failure.reason
}

function withReaderOutputPrefetch(config) {
  const pending = []
  const seen = new Set()
  const originalMap = config.exportPathMap
  return {
    config: {
      ...config,
      exportPathMap(defaultMap, context) {
        // Next 12.3.4 invokes this AFTER copying .next/static, BEFORE exporting
        // pages. Those JS files no longer change during this export. Keeping
        // this hook out of next.config also leaves build-time page analysis,
        // its workers and normal web builds completely unchanged.
        if (!context.dev && !seen.has(context.outDir)) {
          seen.add(context.outDir)
          pending.push(
            prefetchReaderJavaScript(context.outDir).then(
              () => ({ failed: false }),
              (error) => ({ failed: true, error }),
            ),
          )
        }
        return originalMap
          ? originalMap.call(this, defaultMap, context)
          : defaultMap
      },
    },
    async wait() {
      // Attach rejection handlers immediately, then drain ALL work before
      // process.exit, on successful and failed exports alike.
      const results = await Promise.all(pending)
      const failure = results.find((result) => result.failed)
      if (failure) throw failure.error
    },
  }
}

module.exports = { prefetchReaderJavaScript, withReaderOutputPrefetch }
