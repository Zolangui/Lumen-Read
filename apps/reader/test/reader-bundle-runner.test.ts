import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

import { describe, expect, it, vi } from 'vitest'

const repoRoot = path.resolve(__dirname, '../../..')

async function runProbe({
  version = '12.3.4',
  buildFailure = false,
  exportFailure = false,
  prefetchFailure = false,
  platform = 'linux',
  environment: initialEnvironment = {},
}: {
  version?: string
  buildFailure?: boolean
  exportFailure?: boolean
  prefetchFailure?: boolean
  platform?: string
  environment?: Record<string, string>
} = {}) {
  const events: string[] = []
  const environment: Record<string, string> = { ...initialEnvironment }
  const build = vi.fn(async (..._args: unknown[]) => {
    expect(environment).toEqual({
      ...initialEnvironment,
      NODE_ENV: 'production',
      NEXT_RUNTIME: 'nodejs',
      __NEXT_REACT_ROOT: 'true',
    })
    events.push('build')
    if (buildFailure) throw new Error('build failed')
  })
  const exportApp = vi.fn(async (...args: any[]) => {
    events.push('export')
    if (args[3]) {
      const defaultMap = { '/': { page: '/' } }
      expect(
        await args[3].exportPathMap(defaultMap, { outDir: args[1].outdir }),
      ).toBe(defaultMap)
    }
    if (exportFailure) throw new Error('export failed')
  })
  const loadConfig = vi.fn(async () => {
    events.push('export.config')
    return { images: { unoptimized: true } }
  })
  const prefetch = {
    withReaderOutputPrefetch: vi.fn((config: any) => ({
      config: {
        ...config,
        exportPathMap: (defaultMap: unknown) => {
          events.push('prefetch.start')
          return defaultMap
        },
      },
      wait: async () => {
        events.push('prefetch.wait')
        if (prefetchFailure) throw new Error('prefetch failed')
      },
    })),
  }
  const errors: unknown[] = []
  const stop = vi.fn(() => events.push('span.stop'))
  const flushAllTraces = vi.fn(async () => events.push('flush'))
  const modules: Record<string, unknown> = {
    'next/package.json': { version },
    'next/dist/server/utils': { shouldUseReactRoot: true },
    'next/dist/build': { default: build },
    'next/dist/export': { default: exportApp },
    'next/dist/server/config': { default: loadConfig },
    'next/constants': { PHASE_EXPORT: 'phase-export' },
    'next/dist/trace': {
      trace: () => ({ stop }),
      flushAllTraces,
    },
  }
  const exitCode = await new Promise<number>((resolve) => {
    vm.runInNewContext(
      fs.readFileSync(
        path.join(repoRoot, 'scripts/build-reader-bundle.js'),
        'utf8',
      ),
      {
        __dirname: path.join(repoRoot, 'scripts'),
        process: { env: environment, platform, exit: resolve },
        console: { log() {}, error: (error: unknown) => errors.push(error) },
        require: (name: string) => {
          if (name === 'path') return path
          if (name === 'perf_hooks') return { performance: { now: () => 0 } }
          if (name === './reader-output-prefetch') return prefetch
          if (name === 'module') {
            return {
              createRequire: () => (module: string) => {
                if (!(module in modules))
                  throw new Error(`Unexpected import: ${module}`)
                return modules[module]
              },
            }
          }
          throw new Error(`Unexpected runner dependency: ${name}`)
        },
      },
    )
  })
  return {
    exitCode,
    events,
    build,
    exportApp,
    errors,
    stop,
    flushAllTraces,
    loadConfig,
  }
}

describe('pinned Next build/export adapter', () => {
  it('awaits the real build/export sequence before succeeding', async () => {
    const result = await runProbe()
    expect(result.exitCode).toBe(0)
    expect(result.events).toEqual(['build', 'export', 'span.stop'])
    expect(result.build).toHaveBeenCalledWith(
      path.join(repoRoot, 'apps/reader'),
      null,
      false,
      false,
      true,
    )
    expect(result.exportApp.mock.calls[0][1]).toEqual({
      silent: false,
      outdir: path.join(repoRoot, 'apps/reader/out'),
    })
  })

  it('never exports after a failed compilation', async () => {
    const result = await runProbe({ buildFailure: true })
    expect(result.exitCode).toBe(1)
    expect(result.events).toEqual(['build'])
    expect(result.exportApp).not.toHaveBeenCalled()
  })

  it('rejects export failures without flushing the closed build trace writer', async () => {
    const result = await runProbe({ exportFailure: true })
    expect(result.exitCode).toBe(1)
    expect(result.events).toEqual(['build', 'export', 'span.stop'])
    expect(result.flushAllTraces).not.toHaveBeenCalled()
  })

  it('requires explicit review of the adapter when upgrading Next', async () => {
    const result = await runProbe({ version: '13.0.0' })
    expect(result.exitCode).toBe(1)
    expect(result.build).not.toHaveBeenCalled()
    expect(result.exportApp).not.toHaveBeenCalled()
    expect(String(result.errors[0])).toContain(
      'Review the build/export adapter',
    )
  })

  const privateRelease = {
    NEXT_PUBLIC_IS_EXPORT: 'true',
    SKIP_BUILD_VALIDATION: 'true',
  }

  it('overlaps Windows output reads with export and awaits them before success', async () => {
    const result = await runProbe({
      platform: 'win32',
      environment: privateRelease,
    })
    expect(result.exitCode).toBe(0)
    expect(result.loadConfig).toHaveBeenCalledWith(
      'phase-export',
      path.join(repoRoot, 'apps/reader'),
    )
    expect(result.events).toEqual([
      'build',
      'export.config',
      'export',
      'prefetch.start',
      'prefetch.wait',
      'span.stop',
    ])
  })

  it('fails closed on prefetch failure and still stops the export span', async () => {
    const result = await runProbe({
      platform: 'win32',
      environment: privateRelease,
      prefetchFailure: true,
    })
    expect(result.exitCode).toBe(1)
    expect(String(result.errors[0])).toContain('prefetch failed')
    expect(result.stop).toHaveBeenCalledOnce()
  })

  it('drains output reads even when the exporter fails', async () => {
    const result = await runProbe({
      platform: 'win32',
      environment: privateRelease,
      exportFailure: true,
    })
    expect(result.exitCode).toBe(1)
    expect(result.events).toContain('prefetch.wait')
    expect(result.stop).toHaveBeenCalledOnce()
  })

  it('does not hide the original exporter error behind a prefetch error', async () => {
    const result = await runProbe({
      platform: 'win32',
      environment: privateRelease,
      exportFailure: true,
      prefetchFailure: true,
    })
    expect(result.exitCode).toBe(1)
    expect(String(result.errors[0])).toContain('export failed')
    expect(result.stop).toHaveBeenCalledOnce()
  })

  it.each([
    { platform: 'linux', environment: privateRelease },
    { platform: 'win32', environment: { NEXT_PUBLIC_IS_EXPORT: 'true' } },
    { platform: 'win32', environment: { ...privateRelease, DOCKER: 'true' } },
  ])(
    'leaves generic web/export environments unchanged: %j',
    async (options) => {
      const result = await runProbe(options)
      expect(result.exitCode).toBe(0)
      expect(result.loadConfig).not.toHaveBeenCalled()
      expect(result.exportApp.mock.calls[0]).toHaveLength(3)
    },
  )
})
