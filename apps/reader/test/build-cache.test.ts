import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import vm from 'node:vm'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const repoRoot = path.resolve(__dirname, '../../..')
const requireFromRoot = createRequire(path.join(repoRoot, 'package.json'))
const turboBin = path.join(
  path.dirname(requireFromRoot.resolve('turbo/package.json')),
  'bin/turbo',
)
const tasks = ['typecheck', 'lint', 'build:export:bundle']
let fixture: string

function write(relative: string, content: string | Buffer) {
  const destination = path.join(fixture, relative)
  fs.mkdirSync(path.dirname(destination), { recursive: true })
  fs.writeFileSync(destination, content)
}

function dryRun(extraEnv: Record<string, string> = {}) {
  const output = execFileSync(
    process.execPath,
    [turboBin, 'run', ...tasks, '--filter=@flow/reader', '--dry=json'],
    {
      cwd: fixture,
      windowsHide: true,
      maxBuffer: 5 * 1024 * 1024,
      env: {
        ...process.env,
        FAST_BUILD: 'false',
        SKIP_SENTRY: 'true',
        NEXT_PUBLIC_IS_EXPORT: 'true',
        NEXT_PUBLIC_LUMEN_PRESENTATION_TEST: 'false',
        LUMEN_BUILD_RUNTIME: `${process.version}|${process.platform}|${process.arch}`,
        ...extraEnv,
      },
      encoding: 'utf8',
    },
  )
  return JSON.parse(output.slice(output.indexOf('{')))
}

function hashes(run: ReturnType<typeof dryRun>): Record<string, string> {
  return Object.fromEntries(
    run.tasks.map((task: any) => [task.task, task.hash]),
  )
}

function mutate(relative: string, run: () => void) {
  const absolute = path.join(fixture, relative)
  const original = fs.existsSync(absolute)
    ? fs.readFileSync(absolute)
    : undefined
  write(
    relative,
    Buffer.concat([original || Buffer.alloc(0), Buffer.from('\n ')]),
  )
  try {
    run()
  } finally {
    if (original) write(relative, original)
    else fs.unlinkSync(absolute)
  }
}

describe('release cache with the installed Turbo version', () => {
  let baseline: Record<string, string>
  beforeAll(() => {
    fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-build-cache-'))
    for (const relative of [
      'package.json',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
      'turbo.json',
    ]) {
      write(relative, fs.readFileSync(path.join(repoRoot, relative)))
    }
    // No dependency installation or real source mutation: these probes exercise
    // the real task graph/hash implementation in an isolated miniature checkout.
    for (const workspace of ['apps', 'packages']) {
      for (const name of fs.readdirSync(path.join(repoRoot, workspace))) {
        const relative = `${workspace}/${name}/package.json`
        if (fs.existsSync(path.join(repoRoot, relative))) {
          write(relative, fs.readFileSync(path.join(repoRoot, relative)))
        }
      }
    }
    for (const relative of [
      'tsconfig.json',
      'tsconfig.next.json',
      '.eslintrc.js',
      'apps/reader/tsconfig.json',
      'apps/reader/next.config.js',
      'apps/reader/.eslintrc.js',
      'apps/reader/postcss.config.js',
      'apps/reader/tailwind.config.js',
    ])
      write(relative, fs.readFileSync(path.join(repoRoot, relative)))
    for (const relative of [
      'apps/reader/src/probe.ts',
      'apps/reader/locales/probe.ts',
      'apps/reader/custom.d.ts',
      'apps/reader/public/probe.svg',
      'apps/reader/next-env.d.ts',
      'apps/reader/test/probe.test.ts',
      'apps/reader/vitest.config.ts',
      'apps/reader/tsconfig.tsbuildinfo',
      'apps/reader/README.md',
      'packages/internal/src/probe.ts',
      'packages/tailwind/src/probe.js',
      'packages/epub-engine/src/probe.ts',
      'packages/epubjs/src/probe.js',
      'packages/epubjs/types/probe.d.ts',
      'scripts/loaders/probe.js',
      'scripts/reader-minimizers.js',
      'scripts/build-reader-bundle.js',
      'scripts/reader-output-prefetch.js',
      'patches/probe.patch',
    ])
      write(relative, 'export {}\n')
    baseline = hashes(dryRun())
  }, 30000)

  afterAll(() => {
    // Only this test's uniquely allocated directory is removed.
    if (fixture) fs.rmSync(fixture, { recursive: true, force: true })
  })

  it.each([
    'tsconfig.next.json',
    '.eslintrc.js',
    '.eslintignore',
    'apps/reader/src/probe.ts',
    'packages/internal/src/probe.ts',
    'packages/tailwind/src/probe.js',
    'packages/epub-engine/src/probe.ts',
    'packages/epubjs/src/probe.js',
    'packages/epubjs/types/probe.d.ts',
    'packages/epub-engine/package.json',
    'apps/extension/package.json',
    'pnpm-lock.yaml',
    'scripts/build-reader-bundle.js',
    'scripts/reader-output-prefetch.js',
  ])(
    'invalidates every gate when %s changes',
    (relative) => {
      mutate(relative, () => {
        const changed = hashes(dryRun())
        for (const task of tasks) expect(changed[task]).not.toBe(baseline[task])
      })
    },
    15000,
  )

  it.each([
    'apps/reader/test/probe.test.ts',
    'apps/reader/vitest.config.ts',
    'apps/reader/tsconfig.tsbuildinfo',
    'apps/reader/README.md',
  ])(
    'does not rebuild the extension when only %s changes',
    (relative) => {
      mutate(relative, () => expect(hashes(dryRun())).toEqual(baseline))
    },
    15000,
  )

  it.each([
    'apps/reader/public/probe.svg',
    'apps/reader/public/wasm/probe.wasm',
    'apps/reader/postcss.config.js',
    'scripts/loaders/probe.js',
    'scripts/reader-minimizers.js',
    'patches/probe.patch',
    'apps/reader/custom.d.ts',
  ])(
    'invalidates the production bundle when %s changes',
    (relative) => {
      mutate(relative, () => {
        expect(hashes(dryRun())['build:export:bundle']).not.toBe(
          baseline['build:export:bundle'],
        )
      })
    },
    15000,
  )

  it.each(['.env.production.local', '.env.local', '.env.production', '.env'])(
    'hashes the actual Next production environment file %s',
    (name) => {
      mutate(`apps/reader/${name}`, () => {
        expect(hashes(dryRun())['build:export:bundle']).not.toBe(
          baseline['build:export:bundle'],
        )
      })
    },
    15000,
  )

  it.each([
    { FAST_BUILD: 'true' },
    { NEXT_PUBLIC_LUMEN_PRESENTATION_TEST: 'true' },
    { NEXT_PUBLIC_NEW_SETTING: 'different' },
    { NODE_OPTIONS: '--no-warnings' },
    { LUMEN_BUILD_RUNTIME: 'different-node-or-platform' },
  ])(
    'separates incompatible bundle environments: %j',
    (environment) => {
      expect(
        hashes(dryRun(environment as Record<string, string>))[
          'build:export:bundle'
        ],
      ).not.toBe(baseline['build:export:bundle'])
    },
    15000,
  )

  it('caches deployable output but not the large machine-local Next cache', () => {
    const config = JSON.parse(
      fs.readFileSync(path.join(fixture, 'turbo.json'), 'utf8'),
    )
    expect(config.pipeline['build:export:bundle'].outputs).toEqual(['out/**'])
    // The private release bundle is consumed only by extension assembly. Keep
    // generic Next/web tasks' intermediate-output contract unchanged.
    expect(config.pipeline['build:export'].outputs).toContain('out/**')
    for (const task of ['build', 'build:export']) {
      expect(config.pipeline[task].outputs).toContain('.next/**')
      expect(config.pipeline[task].outputs).toContain('!.next/cache/**')
    }
    const reader = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'apps/reader/package.json'), 'utf8'),
    )
    expect(reader.scripts.typecheck).toContain('--noEmit --incremental')
    expect(reader.scripts.typecheck).toContain(
      '.next/cache/typecheck/reader.tsbuildinfo',
    )
  })

  it('incremental TypeScript catches new and repeated errors, then accepts the fix', () => {
    const directory = fs.mkdtempSync(
      path.join(os.tmpdir(), 'lumen-incremental-types-'),
    )
    try {
      fs.mkdirSync(path.join(directory, 'src'))
      fs.writeFileSync(
        path.join(directory, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: { strict: true, types: [], target: 'es2020' },
          include: ['src/**/*.ts'],
        }),
      )
      const source = path.join(directory, 'src/probe.ts')
      const reader = JSON.parse(
        fs.readFileSync(
          path.join(repoRoot, 'apps/reader/package.json'),
          'utf8',
        ),
      )
      const flags = reader.scripts.typecheck.split(' ').slice(1)
      const tscBin = requireFromRoot.resolve('typescript/bin/tsc')
      const check = () =>
        execFileSync(process.execPath, [tscBin, ...flags], {
          cwd: directory,
          windowsHide: true,
          encoding: 'utf8',
          stdio: 'pipe',
        })
      fs.writeFileSync(source, 'const value: number = 1; export { value }\n')
      expect(check()).toBe('')
      fs.writeFileSync(
        source,
        'const value: number = "bad"; export { value }\n',
      )
      for (let run = 0; run < 2; run++) {
        let error: any
        try {
          check()
        } catch (caught) {
          error = caught
        }
        // TypeScript's nonzero code can differ when it only reuses diagnostics
        // versus also writes the incremental checkpoint. Both must reject.
        expect(error?.status).toBeGreaterThan(0)
        expect(error?.stdout).toContain('TS2322')
      }
      fs.writeFileSync(source, 'const value: number = 2; export { value }\n')
      expect(check()).toBe('')
      expect(check()).toBe('')
    } finally {
      fs.rmSync(directory, { recursive: true, force: true })
    }
  }, 30000)

  it('restores every deployable asset without restoring Next intermediates or old checkpoints', () => {
    const relative = 'apps/reader/package.json'
    const original = fs.readFileSync(path.join(fixture, relative))
    const manifest = JSON.parse(original.toString())
    manifest.scripts['build:export:bundle'] = 'node emit.cjs'
    write(relative, JSON.stringify(manifest))
    const exportedAssets = {
      'index.html': '<script src="_next/static/chunks/main.js"></script>',
      '404.html': 'not found',
      '_next/static/chunks/main.js': 'console.log("built")',
      '_next/static/css/main.css': 'body{color:black}',
      'fonts/reader.woff2': 'font bytes',
      'wasm/reader.wasm': '\u0000asm',
    }
    write(
      'apps/reader/emit.cjs',
      `
      const fs = require('fs');
      fs.mkdirSync('.next/cache/typecheck', {recursive:true});
      fs.writeFileSync('.next/main.js', 'built');
      fs.writeFileSync('.next/cache/typecheck/probe', 'initial checkpoint');
      for (const [name, content] of Object.entries(${JSON.stringify(
        exportedAssets,
      )})) {
        const destination = require('path').join('out', name);
        fs.mkdirSync(require('path').dirname(destination), {recursive:true});
        fs.writeFileSync(destination, content);
      }
    `,
    )
    const run = () =>
      execFileSync(
        process.execPath,
        [turboBin, 'run', 'build:export:bundle', '--filter=@flow/reader'],
        { cwd: fixture, windowsHide: true, encoding: 'utf8', stdio: 'pipe' },
      )
    try {
      run()
      write('apps/reader/.next/cache/typecheck/probe', 'newer local checkpoint')
      for (const name of Object.keys(exportedAssets))
        fs.unlinkSync(path.join(fixture, 'apps/reader/out', name))
      fs.unlinkSync(path.join(fixture, 'apps/reader/.next/main.js'))
      expect(run()).toContain('cache hit')
      for (const [name, content] of Object.entries(exportedAssets))
        expect(
          fs.readFileSync(path.join(fixture, 'apps/reader/out', name), 'utf8'),
        ).toBe(content)
      expect(
        fs.existsSync(path.join(fixture, 'apps/reader/.next/main.js')),
      ).toBe(false)
      expect(
        fs.readFileSync(
          path.join(fixture, 'apps/reader/.next/cache/typecheck/probe'),
          'utf8',
        ),
      ).toBe('newer local checkpoint')
    } finally {
      write(relative, original)
    }
  }, 20000)

  it.each(['typecheck', 'lint'])(
    'rejects release even when only %s fails',
    async (failedTask) => {
      const original = fs.readFileSync(
        path.join(fixture, 'apps/reader/package.json'),
      )
      const manifest = JSON.parse(original.toString())
      manifest.scripts = Object.fromEntries(
        tasks.map((task) => [
          task,
          `node -e "process.exit(${task === failedTask ? 1 : 0})"`,
        ]),
      )
      write('apps/reader/package.json', JSON.stringify(manifest))
      try {
        const result = await new Promise<number | undefined>(
          (resolve, reject) => {
            const fakeProcess = {
              env: process.env,
              execPath: process.execPath,
              version: process.version,
              platform: process.platform,
              arch: process.arch,
              stdout: new PassThrough(),
              stderr: new PassThrough(),
              exitCode: undefined as number | undefined,
            }
            fakeProcess.stdout.resume()
            fakeProcess.stderr.resume()
            vm.runInNewContext(
              fs.readFileSync(
                path.join(repoRoot, 'scripts/build-reader-release.js'),
                'utf8',
              ),
              {
                __dirname: path.join(fixture, 'scripts'),
                process: fakeProcess,
                console: {
                  log(message: string) {
                    if (
                      message === 'Release reader build completed successfully.'
                    )
                      resolve(fakeProcess.exitCode)
                  },
                  error() {
                    resolve(fakeProcess.exitCode ?? 1)
                  },
                },
                require: Object.assign(
                  (name: string) => {
                    if (name === 'path') return path
                    if (name === 'child_process')
                      return {
                        execFile(
                          executable: string,
                          args: string[],
                          options: any,
                          callback: (...args: any[]) => void,
                        ) {
                          expect(executable).toBe(process.execPath)
                          expect(args).toEqual(
                            expect.arrayContaining([
                              turboBin,
                              'typecheck',
                              'lint',
                              'build:export:bundle',
                              '--continue',
                            ]),
                          )
                          expect(options.windowsHide).toBe(true)
                          return execFile(
                            executable,
                            args,
                            options,
                            (...result: any[]) => {
                              callback(...result)
                            },
                          )
                        },
                      }
                    throw new Error(`Unexpected release dependency: ${name}`)
                  },
                  {
                    resolve: (name: string) => {
                      expect(name).toBe('turbo/bin/turbo')
                      return turboBin
                    },
                  },
                ),
              },
            )
            setTimeout(
              () => reject(new Error('Release gate test timed out')),
              15000,
            ).unref()
          },
        )
        expect(result).toBe(1)
      } finally {
        write('apps/reader/package.json', original)
      }
    },
    20000,
  )
})
