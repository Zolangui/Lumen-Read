const { createHash } = require('crypto')
const path = require('path')

const { EsbuildPlugin } = require('esbuild-loader')
const esbuild = require(require.resolve('esbuild', {
  paths: [path.dirname(require.resolve('esbuild-loader'))],
}))

// Separate from the chunk-hash recipe: adding a cache must not change emitted
// bytes. Bump this when the custom transform semantics change. Esbuild's own
// version and every transform option (including sourcefile/maps) are also keyed.
const TRANSFORM_CACHE_VERSION = 1

function createCachedTransform(cache, transform, logger) {
  return async (source, options) => {
    const key = createHash('sha256')
      .update(
        JSON.stringify([TRANSFORM_CACHE_VERSION, esbuild.version, options]),
      )
      .update('\0')
      .update(source)
      .digest('hex')
    let cached
    try {
      cached = await cache.getPromise(key, null)
    } catch {
      // Cache I/O is optional. Recompute rather than accepting an unchecked
      // output or blocking a release on an unreadable local checkpoint.
      logger?.warn('Minifier cache read failed; recomputing the asset.')
    }
    if (cached !== undefined) {
      logger?.log('Reused minified asset', options.sourcefile)
      return cached
    }
    const result = await transform(source, options)
    // Rejections (including syntax errors) never become successful cache hits.
    try {
      await cache.storePromise(key, null, result)
    } catch {
      logger?.warn(
        'Minifier cache write failed; using the freshly checked asset.',
      )
    }
    logger?.log('Minified changed asset', options.sourcefile)
    return result
  }
}

function createReaderMinimizer() {
  const options = {
    target: 'esnext',
    keepNames: true,
    minify: true,
    css: true,
    implementation: {
      transform(source, options) {
        // Standalone Webpack bootstraps contain path-bearing comments.
        // Esbuild's identifier frequency changes with those build directories.
        // Keep only their identifiers stable; app chunks remain fully minified.
        // Some bootstraps are added outside the parent's chunk graph.
        // Identify their generated empty-module runtime, not numeric filenames.
        const standaloneRuntime =
          options.loader !== 'css' &&
          /\b__webpack_modules__\s*=\s*\(?\s*\{\s*\}\s*\)?\s*;/.test(source)
        return esbuild.transform(source, {
          ...options,
          ...(standaloneRuntime && {
            minify: false,
            minifyWhitespace: true,
            minifySyntax: true,
            minifyIdentifiers: false,
          }),
        })
      },
    },
  }
  return {
    // Preserve the minimizer's existing options/introspection contract.
    options,
    apply(compiler) {
      // Use Webpack's own persistent cache/lifecycle, not a second unbounded
      // filesystem cache. Each compiler gets its own closure; applying a plugin
      // to two compilers must not mix their concurrent compilations.
      let transform = options.implementation.transform
      compiler.hooks.compilation.tap(
        'LumenReaderMinimizerCache',
        (compilation) => {
          transform = compilation.getCache
            ? createCachedTransform(
                compilation.getCache('LumenReaderMinimizer'),
                options.implementation.transform,
                compilation.getLogger('LumenReaderMinimizer'),
              )
            : options.implementation.transform
        },
      )
      if (process.env.LUMEN_BUILD_PROFILE === 'true') {
        compiler.hooks.done.tap('LumenReaderMinimizerProfile', (stats) => {
          const entries =
            stats.compilation.logging.get('LumenReaderMinimizer') || []
          const reused = entries.filter(
            (entry) => entry.args?.[0] === 'Reused minified asset',
          ).length
          const transformed = entries.filter(
            (entry) => entry.args?.[0] === 'Minified changed asset',
          ).length
          console.log(
            `[minifier cache] reused=${reused} transformed=${transformed}`,
          )
        })
      }
      // Delegate filtering, maps, legal comments, chunk hashes and asset flags
      // to the installed EsbuildPlugin. The minification recipe stays identical.
      new EsbuildPlugin({
        ...options,
        implementation: { transform: (...args) => transform(...args) },
      }).apply(compiler)
    },
  }
}

module.exports = { createReaderMinimizer, createCachedTransform }
