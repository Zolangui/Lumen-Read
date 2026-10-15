import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'

import { describe, expect, it, vi } from 'vitest'

const repoRoot = path.resolve(__dirname, '../../..')
const requireFromRoot = createRequire(path.join(repoRoot, 'package.json'))
const { createCachedTransform } = requireFromRoot('./scripts/reader-minimizers')

function memoryCache() {
  const entries = new Map<string, unknown>()
  return {
    getPromise: vi.fn(async (key: string) => entries.get(key)),
    storePromise: vi.fn(async (key: string, _etag: unknown, value: unknown) => {
      entries.set(key, value)
    }),
  }
}

describe('content-addressed reader minification', () => {
  const baseOptions = {
    target: 'esnext',
    keepNames: true,
    minify: true,
    loader: 'js',
    sourcemap: false,
    sourcefile: 'static/chunks/probe.js',
  }

  it('reuses only the identical transform across new wrapper instances', async () => {
    const cache = memoryCache()
    const result = { code: 'const a=1;', map: '', legalComments: 'license' }
    const transform = vi.fn(async () => result)
    const first = createCachedTransform(cache, transform)
    const second = createCachedTransform(cache, transform)
    expect(await first('const a = 1;', baseOptions)).toEqual(result)
    expect(await second('const a = 1;', baseOptions)).toEqual(result)
    expect(transform).toHaveBeenCalledTimes(1)
  })

  it.each([
    { target: 'es2020' },
    { keepNames: false },
    { minify: false },
    { loader: 'css' },
    { sourcemap: true },
    { sourcefile: 'static/chunks/other.js' },
    { legalComments: 'external' },
    { define: { FLAG: 'true' } },
  ])('invalidates when a transform option changes: %j', async (changed) => {
    const cache = memoryCache()
    const transform = vi.fn(async () => ({ code: 'minified' }))
    const cached = createCachedTransform(cache, transform)
    await cached('source', baseOptions)
    await cached('source', { ...baseOptions, ...changed })
    expect(transform).toHaveBeenCalledTimes(2)
  })

  it('invalidates when source content changes, regardless of its filename', async () => {
    const cache = memoryCache()
    const transform = vi.fn(async (source: string) => ({ code: source }))
    const cached = createCachedTransform(cache, transform)
    await cached('const a = 1;', baseOptions)
    expect(await cached('const a = 2;', baseOptions)).toEqual({
      code: 'const a = 2;',
    })
    expect(transform).toHaveBeenCalledTimes(2)
  })

  it('never caches a transform failure or turns it into a successful build', async () => {
    const cache = memoryCache()
    const transform = vi.fn(async () => {
      throw new Error('Syntax error')
    })
    const cached = createCachedTransform(cache, transform)
    await expect(cached('broken', baseOptions)).rejects.toThrow('Syntax error')
    await expect(cached('broken', baseOptions)).rejects.toThrow('Syntax error')
    expect(cache.storePromise).not.toHaveBeenCalled()
    expect(transform).toHaveBeenCalledTimes(2)
  })

  it.each(['read', 'write'])(
    'recomputes safely on cache %s failure',
    async (kind) => {
      const cache = memoryCache()
      if (kind === 'read')
        cache.getPromise.mockRejectedValue(new Error('Cache I/O'))
      else cache.storePromise.mockRejectedValue(new Error('Cache I/O'))
      const transform = vi.fn(async () => ({ code: 'fresh' }))
      const logger = { warn: vi.fn(), log: vi.fn() }
      const cached = createCachedTransform(cache, transform, logger)
      expect(await cached('source', baseOptions)).toEqual({ code: 'fresh' })
      expect(transform).toHaveBeenCalledTimes(1)
      expect(logger.warn).toHaveBeenCalledTimes(1)
    },
  )

  it('persists through the actual Next Webpack cache across separate processes', () => {
    const fixture = fs.mkdtempSync(
      path.join(os.tmpdir(), 'lumen-minifier-cache-'),
    )
    const compilerPath = requireFromRoot.resolve(
      './apps/reader/node_modules/next/dist/compiled/webpack/webpack',
    )
    const minimizerPath = requireFromRoot.resolve('./scripts/reader-minimizers')
    const probe = path.join(fixture, 'compile.cjs')
    fs.writeFileSync(
      probe,
      `
const fs = require('fs');
const path = require('path');
const nextWebpack = require(${JSON.stringify(compilerPath)});
nextWebpack.init();
const { createReaderMinimizer } = require(${JSON.stringify(minimizerPath)});
const compiler = nextWebpack.webpack({
  mode: 'production', context: __dirname, entry: './input.js',
  target: 'web', devtool: false,
  cache: { type: 'filesystem', cacheDirectory: path.join(__dirname, 'cache'),
    buildDependencies: { config: [__filename, ${JSON.stringify(
      minimizerPath,
    )}] } },
  output: { path: path.join(__dirname, 'out'), filename: 'probe.js' },
  optimization: { minimizer: [createReaderMinimizer()] },
});
compiler.run((error, stats) => {
  if (error || stats.hasErrors()) {
    console.error(error || stats.toString({ all: false, errors: true }));
    compiler.close(() => { process.exitCode = 1; });
    return;
  }
  const logging = stats.toJson({ all: false, logging: 'log' }).logging;
  compiler.close((error) => {
    if (error) throw error;
    console.log(JSON.stringify(logging.LumenReaderMinimizer.entries));
  });
});
`,
    )
    const run = () => {
      const output = execFileSync(process.execPath, [probe], {
        cwd: fixture,
        windowsHide: true,
        stdio: 'pipe',
        encoding: 'utf8',
        env: { ...process.env, NEXT_PRIVATE_LOCAL_WEBPACK: '' },
        maxBuffer: 2 * 1024 * 1024,
      })
      return {
        log: JSON.parse(output.trim().split('\n').at(-1)!),
        bytes: fs.readFileSync(path.join(fixture, 'out/probe.js')),
      }
    }
    try {
      fs.writeFileSync(path.join(fixture, 'input.js'), 'window.cacheProbe = 1;')
      const first = run()
      const second = run()
      expect(first.log[0].args[0]).toBe('Minified changed asset')
      expect(second.log[0].args[0]).toBe('Reused minified asset')
      expect(second.bytes).toEqual(first.bytes)
      fs.writeFileSync(path.join(fixture, 'input.js'), 'window.cacheProbe = 2;')
      const edited = run()
      expect(edited.log[0].args[0]).toBe('Minified changed asset')
      expect(edited.bytes).not.toEqual(first.bytes)
      fs.writeFileSync(path.join(fixture, 'input.js'), 'const broken = ;')
      expect(run).toThrow()
    } finally {
      // Only the test's own newly allocated fixture is removed.
      fs.rmSync(fixture, { recursive: true, force: true })
    }
  }, 30000)
})
