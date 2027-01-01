import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'

import { describe, expect, it } from 'vitest'

import locales from '../locales'

const readerRoot = path.resolve(__dirname, '..')
const repoRoot = path.resolve(readerRoot, '../..')

function loadBuildConfig(
  environment: Record<string, string>,
  cpuCount = 8,
  imports: string[] = [],
) {
  const configModule: { exports: Record<string, any> } = { exports: {} }
  vm.runInNewContext(
    fs.readFileSync(path.join(readerRoot, 'next.config.js'), 'utf8'),
    {
      module: configModule,
      __dirname: readerRoot,
      process: { env: environment },
      require: (name: string) => {
        imports.push(name)
        if (name === 'path') return path
        if (name === 'os')
          return { ...os, cpus: () => Array(cpuCount).fill({}) }
        if (name === '../extension/package.json') {
          return JSON.parse(
            fs.readFileSync(
              path.join(repoRoot, 'apps/extension/package.json'),
              'utf8',
            ),
          )
        }
        if (name === '@sentry/nextjs') {
          return { withSentryConfig: (config: unknown) => config }
        }
        if (
          [
            '@next/bundle-analyzer',
            'next-pwa',
            'next-transpile-modules',
          ].includes(name)
        ) {
          return () => (config: unknown) => config
        }
        throw new Error(`Unexpected config dependency: ${name}`)
      },
    },
  )
  return configModule.exports
}

describe('offline UI and release metadata', () => {
  it('does not load disabled PWA, analyzer or Sentry dependency graphs for extensions', () => {
    const imports: string[] = []
    loadBuildConfig(
      { NEXT_PUBLIC_IS_EXPORT: 'true', NODE_ENV: 'production' },
      8,
      imports,
    )
    expect(imports).not.toContain('next-pwa')
    expect(imports).not.toContain('@sentry/nextjs')
    expect(imports).not.toContain('@next/bundle-analyzer')
    expect(imports).toContain('next-transpile-modules')
  })

  it('still loads enabled web plugins and the explicitly requested analyzer', () => {
    const imports: string[] = []
    loadBuildConfig({ NODE_ENV: 'production', ANALYZE: 'true' }, 8, imports)
    expect(imports).toContain('next-pwa')
    expect(imports).toContain('@sentry/nextjs')
    expect(imports).toContain('@next/bundle-analyzer')
  })
  it('translates every local-backup control and outcome in all supported languages', () => {
    const keys = Object.keys(locales['en-US']).filter((key) =>
      key.startsWith('settings.backup.'),
    )
    expect(keys.length).toBeGreaterThan(20)
    for (const dictionary of Object.values(locales))
      for (const key of keys)
        expect((dictionary as Record<string, string>)[key]).toBeTruthy()
  })
  it('uses a repeatable export build ID and invalidates caches on version changes', async () => {
    const version = JSON.parse(
      fs.readFileSync(
        path.join(repoRoot, 'apps/extension/package.json'),
        'utf8',
      ),
    ).version
    // This unit tests the real config's ID contract. Full package builds test
    // its plugin integration separately; do not load their timers/watchers in
    // the unit runner or depend on its cwd/environment.
    const config = loadBuildConfig({
      NEXT_PUBLIC_IS_EXPORT: 'true',
      NODE_ENV: 'production',
    })
    expect(await config.generateBuildId()).toBe(`lumen-${version}`)
    expect(await config.generateBuildId()).toBe(`lumen-${version}`)
    const turbo = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'turbo.json'), 'utf8'),
    )
    expect(turbo.globalDependencies).toContain('apps/extension/package.json')
  })

  it('limits static-export workers without weakening minification or validation', () => {
    for (const cpuCount of [1, 2, 8, 32]) {
      const config = loadBuildConfig(
        { NEXT_PUBLIC_IS_EXPORT: 'true', NODE_ENV: 'production' },
        cpuCount,
      )
      expect(config.experimental.cpus).toBe(
        Math.max(1, Math.min(3, cpuCount - 1)),
      )
      expect(config.outputFileTracing).toBe(false)
      expect(config.typescript.ignoreBuildErrors).toBe(false)
      expect(config.eslint.ignoreDuringBuilds).toBe(false)
      expect(config.compress).toBe(true)
    }
  })

  it('keeps web and standalone Docker tracing/worker behavior unchanged', () => {
    const web = loadBuildConfig({ NODE_ENV: 'production' })
    expect(web.outputFileTracing).toBeUndefined()
    expect(web.experimental).toBeUndefined()
    const docker = loadBuildConfig({
      NEXT_PUBLIC_IS_EXPORT: 'true',
      NODE_ENV: 'production',
      DOCKER: 'true',
    })
    expect(docker.output).toBe('standalone')
    expect(docker.outputFileTracing).toBeUndefined()
    expect(docker.experimental.cpus).toBeUndefined()
    expect(path.resolve(docker.experimental.outputFileTracingRoot)).toBe(
      repoRoot,
    )
  })

  it('avoids persisting only the unused static-export Edge server cache', () => {
    const extension = loadBuildConfig({ NEXT_PUBLIC_IS_EXPORT: 'true' })
    const web = loadBuildConfig({})
    const docker = loadBuildConfig({
      NEXT_PUBLIC_IS_EXPORT: 'true',
      DOCKER: 'true',
    })
    const makeCompiler = (name: string) => ({
      name,
      cache: { type: 'filesystem' },
      experiments: {},
    })
    const edge = makeCompiler('edge-server')
    extension.webpack(edge, { dev: false, isServer: true })
    expect(edge.cache).toBe(false)
    for (const [config, name] of [
      [extension, 'server'],
      [web, 'edge-server'],
      [docker, 'edge-server'],
    ] as const) {
      const compiler = makeCompiler(name)
      config.webpack(compiler, { dev: false, isServer: true })
      expect(compiler.cache).toEqual({ type: 'filesystem' })
    }
  })
  it('localizes all Dropbox authorization outcomes in every supported language', () => {
    for (const dictionary of Object.values(locales)) {
      for (const status of [
        'pending',
        'authorized',
        'denied',
        'failed',
        'disconnected',
        'permission_required',
      ]) {
        expect(
          (dictionary as Record<string, string>)[
            `settings.synchronization.status.${status}`
          ],
        ).toBeTruthy()
      }
    }
  })

  it('labels provider selection neutrally, without claiming a tested connection', () => {
    const sidebar = fs.readFileSync(
      path.join(readerRoot, 'src/components/ChatbotSidebar.tsx'),
      'utf8',
    )
    expect(sidebar).not.toContain("t('chatbot.connected_to')")
    expect(sidebar).toContain("{t('provider')}: {settings.provider}")
  })
  it('uses eight local WOFF2 faces instead of external font imports', () => {
    const css = fs.readFileSync(
      path.join(readerRoot, 'src/pages/styles.css'),
      'utf8',
    )
    expect(css).not.toMatch(/fonts\.(?:googleapis|gstatic)\.com/)
    const urls = Array.from(css.matchAll(/url\('\/fonts\/([^']+\.woff2)'\)/g))
    expect(urls).toHaveLength(8)
    for (const [, name] of urls) {
      const bytes = fs.readFileSync(path.join(readerRoot, 'public/fonts', name))
      expect(bytes.subarray(0, 4).toString('ascii')).toBe('wOF2')
      expect(bytes.length).toBeGreaterThan(1000)
    }
    expect(css).toContain("font-family: 'Material Symbols Outlined'")
    expect(css).toContain("font-feature-settings: 'liga'")
    for (const name of ['Inter-OFL.txt', 'Material-Symbols-LICENSE.txt']) {
      expect(
        fs.readFileSync(path.join(readerRoot, 'public/fonts', name), 'utf8')
          .length,
      ).toBeGreaterThan(1000)
    }
  })

  it('keeps both browser manifests and package metadata on the same version', () => {
    const extensionRoot = path.join(repoRoot, 'apps/extension')
    const version = JSON.parse(
      fs.readFileSync(path.join(extensionRoot, 'package.json'), 'utf8'),
    ).version
    for (const browser of ['firefox', 'chrome']) {
      const manifest = JSON.parse(
        fs.readFileSync(
          path.join(extensionRoot, 'manifests', `${browser}_manifest_v3.json`),
          'utf8',
        ),
      )
      expect(manifest.version).toBe(version)
      if (browser === 'firefox') {
        expect(
          manifest.browser_specific_settings.gecko.data_collection_permissions
            .required,
        ).toEqual(['none'])
        expect(
          manifest.browser_specific_settings.gecko.data_collection_permissions
            .optional,
        ).toEqual([
          'authenticationInfo',
          'personalCommunications',
          'websiteContent',
        ])
        expect(manifest.host_permissions).toBeUndefined()
        expect(manifest.permissions).toEqual(['storage'])
      }
    }
  })

  it('adds optional Dropbox access only to Firefox builds with an OAuth client', () => {
    const { firefoxManifest } = createRequire(import.meta.url)(
      '../../../scripts/firefox-manifest',
    )
    const configured = firefoxManifest('test-id')
    expect(configured.permissions).toContain('identity')
    expect(configured.host_permissions).toBeUndefined()
    expect(
      configured.optional_host_permissions.filter((host: string) =>
        host.includes('dropbox'),
      ),
    ).toEqual([
      'https://api.dropboxapi.com/*',
      'https://content.dropboxapi.com/*',
    ])
    expect(
      configured.browser_specific_settings.gecko.data_collection_permissions
        .optional,
    ).toContain('technicalAndInteraction')
    for (const id of [undefined, '', '   ']) {
      const local = firefoxManifest(id)
      expect(local.permissions).toEqual(['storage'])
      expect(JSON.stringify(local)).not.toMatch(
        /dropbox|technicalAndInteraction/i,
      )
    }
  })

  it('blocks both GTM paths in extension exports', () => {
    const document = fs.readFileSync(
      path.join(readerRoot, 'src/pages/_document.tsx'),
      'utf8',
    )
    expect(
      document.match(/if \(!GTM_ID \|\| IS_EXTENSION_EXPORT\) return null/g),
    ).toHaveLength(2)
  })
})
