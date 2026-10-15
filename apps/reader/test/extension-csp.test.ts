import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'

import { describe, expect, it } from 'vitest'

const requireFromRoot = createRequire(
  path.resolve(__dirname, '../../../package.json'),
)
const {
  hardenGeneratedJavaScript,
  removeWebpackFunctionFallbacks,
  copyHardenedJavaScript,
} = requireFromRoot('./scripts/extension-csp')

describe('production CSP hardening', () => {
  it('writes hardened JS once without changing sources, other assets or excluded PWA files', async () => {
    const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-csp-copy-'))
    const source = path.join(fixture, 'source')
    const destination = path.join(fixture, 'destination')
    try {
      fs.mkdirSync(path.join(source, 'nested'), { recursive: true })
      fs.mkdirSync(destination)
      fs.writeFileSync(
        path.join(source, 'nested/a.js'),
        'Function("return this")()',
      )
      const unchanged = Buffer.from([47, 47, 32, 255, 254, 10])
      fs.writeFileSync(path.join(source, 'safe.JS'), unchanged)
      fs.writeFileSync(path.join(source, 'sw.js'), 'Function("return this")()')
      fs.writeFileSync(path.join(source, 'other.json'), 'untouched')
      expect(
        await copyHardenedJavaScript(
          source,
          destination,
          (file: string) => path.basename(file) !== 'sw.js',
        ),
      ).toBe(1)
      expect(
        fs.readFileSync(path.join(destination, 'nested/a.js'), 'utf8'),
      ).toBe('globalThis')
      expect(fs.readFileSync(path.join(source, 'nested/a.js'), 'utf8')).toBe(
        'Function("return this")()',
      )
      expect(fs.readFileSync(path.join(destination, 'safe.JS'))).toEqual(
        unchanged,
      )
      expect(fs.existsSync(path.join(destination, 'other.json'))).toBe(false)
      expect(fs.existsSync(path.join(destination, 'sw.js'))).toBe(false)
      // Overrides/background scripts added AFTER copying still get the final scan.
      fs.writeFileSync(
        path.join(destination, 'background.js'),
        'Function("return this")()',
      )
      expect(await removeWebpackFunctionFallbacks(destination)).toBe(1)
      expect(await removeWebpackFunctionFallbacks(destination)).toBe(0)
    } finally {
      fs.rmSync(fixture, { recursive: true, force: true })
    }
  })
  it.each([
    ['return this||new Function("return this")()', 'return this||globalThis'],
    ["return this||new Function('return this')()", 'return this||globalThis'],
    ['Function("return this")()', 'globalThis'],
    ["Function('return this')()", 'globalThis'],
    ['new Function(""+callback)', '() => {}'],
    ['eval("quire".replace(/^/,"re"))', '(() => undefined)'],
    [
      'eval(this.code)',
      '(() => { throw new Error("Dynamic script execution is disabled") })()',
    ],
  ])('preserves the established transformation of %s', (before, after) => {
    expect(hardenGeneratedJavaScript(before)).toBe(after)
    expect(hardenGeneratedJavaScript(after)).toBe(after)
  })

  it('preserves modern global-object and function callback behavior', () => {
    const source =
      'function global() { return this||new Function("return this")() } global()'
    expect(vm.runInNewContext(hardenGeneratedJavaScript(source))).toBeDefined()
    const callbacks = 'setImmediate(function () { return 42 })'
    expect(hardenGeneratedJavaScript(callbacks)).toBe(callbacks)
  })

  it('scans nested JS chunks, leaves other assets unchanged and is idempotent', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-csp-test-'))
    try {
      fs.mkdirSync(path.join(dir, 'chunks'))
      const unsafe = 'Function("return this")()'
      fs.writeFileSync(path.join(dir, 'a.js'), unsafe)
      fs.writeFileSync(path.join(dir, 'chunks', 'b.JS'), unsafe)
      fs.writeFileSync(path.join(dir, 'safe.js'), 'globalThis')
      fs.writeFileSync(path.join(dir, 'ignored.json'), unsafe)
      const safeMtime = fs.statSync(path.join(dir, 'safe.js')).mtimeMs
      expect(await removeWebpackFunctionFallbacks(dir)).toBe(2)
      expect(fs.readFileSync(path.join(dir, 'a.js'), 'utf8')).toBe('globalThis')
      expect(fs.readFileSync(path.join(dir, 'chunks', 'b.JS'), 'utf8')).toBe(
        'globalThis',
      )
      expect(fs.readFileSync(path.join(dir, 'ignored.json'), 'utf8')).toBe(
        unsafe,
      )
      expect(fs.statSync(path.join(dir, 'safe.js')).mtimeMs).toBe(safeMtime)
      expect(await removeWebpackFunctionFallbacks(dir)).toBe(0)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
