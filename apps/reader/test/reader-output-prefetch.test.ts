import { createHash } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

const repoRoot = path.resolve(__dirname, '../../..')
const requireFromRoot = createRequire(path.join(repoRoot, 'package.json'))
const { prefetchReaderJavaScript, withReaderOutputPrefetch } = requireFromRoot(
  './scripts/reader-output-prefetch',
)
let fixture: string

function createFixture() {
  fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-output-prefetch-'))
  const chunks = path.join(fixture, '_next/static/chunks')
  fs.mkdirSync(path.join(chunks, 'pages'), { recursive: true })
  for (let index = 0; index < 12; index++) {
    const name = index % 2 ? `pages/probe-${index}.js` : `probe-${index}.js`
    fs.writeFileSync(
      path.join(chunks, name),
      `const probe = '${'x'.repeat(index * 10)}'\n`,
    )
  }
  fs.writeFileSync(path.join(chunks, 'probe.css'), 'body { color: black }')
  fs.writeFileSync(
    path.join(fixture, 'probe.wasm'),
    Buffer.from([0, 97, 115, 109]),
  )
  return chunks
}

function snapshot(directory: string): Record<string, string> {
  const files: Record<string, string> = {}
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name)
    if (entry.isDirectory()) Object.assign(files, snapshot(absolute))
    else
      files[absolute] = createHash('sha256')
        .update(fs.readFileSync(absolute))
        .digest('hex')
  }
  return files
}

afterEach(() => {
  vi.restoreAllMocks()
  if (fixture) fs.rmSync(fixture, { recursive: true, force: true })
})

describe('bounded read-only export prefetch', () => {
  it('reads every generated JavaScript once, largest first, without modifying output', async () => {
    createFixture()
    const before = snapshot(fixture)
    const read = vi.spyOn(fsp, 'readFile')
    await prefetchReaderJavaScript(fixture)
    expect(read).toHaveBeenCalledTimes(12)
    expect(String(read.mock.calls[0][0])).toContain('probe-11.js')
    expect(
      read.mock.calls.every(([file]) => String(file).endsWith('.js')),
    ).toBe(true)
    expect(snapshot(fixture)).toEqual(before)
  })

  it('bounds parallel I/O to four reads instead of opening the entire output', async () => {
    createFixture()
    const original = fsp.readFile
    let active = 0
    let maximum = 0
    vi.spyOn(fsp, 'readFile').mockImplementation(async (...args: any[]) => {
      active++
      maximum = Math.max(maximum, active)
      try {
        await new Promise<void>((resolve) => setImmediate(resolve))
        return await (original as any)(...args)
      } finally {
        active--
      }
    })
    await prefetchReaderJavaScript(fixture)
    expect(maximum).toBe(4)
    expect(active).toBe(0)
  })

  it('rejects unreadable or missing output rather than claiming completion', async () => {
    createFixture()
    await expect(
      prefetchReaderJavaScript(path.join(fixture, 'missing')),
    ).rejects.toThrow()
  })

  it('preserves default and custom export maps and does not block the exporter', async () => {
    createFixture()
    const original = fsp.readFile
    let release: () => void
    const ready = new Promise<void>((resolve) => {
      release = resolve
    })
    const read = vi
      .spyOn(fsp, 'readFile')
      .mockImplementation(async (...args: any[]) => {
        await ready
        return (original as any)(...args)
      })
    const mapping = { '/': { page: '/' } }
    const wrapped = withReaderOutputPrefetch({ images: { unoptimized: true } })
    expect(
      await wrapped.config.exportPathMap(mapping, {
        dev: false,
        outDir: fixture,
      }),
    ).toBe(mapping)
    let complete = false
    const waited = wrapped.wait().then(() => {
      complete = true
    })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(complete).toBe(false)
    release!()
    await waited
    expect(read).toHaveBeenCalledTimes(12)
    const custom = vi.fn(function (
      this: any,
      _default: unknown,
      _context: unknown,
    ) {
      expect(this.images.unoptimized).toBe(true)
      return mapping
    })
    const configured = withReaderOutputPrefetch({
      images: { unoptimized: true },
      exportPathMap: custom,
    })
    expect(
      await configured.config.exportPathMap(
        {},
        { dev: false, outDir: fixture },
      ),
    ).toBe(mapping)
    await configured.wait()
    expect(custom).toHaveBeenCalledOnce()
  })

  it('captures early I/O rejection and reports it when the export is drained', async () => {
    createFixture()
    const wrapped = withReaderOutputPrefetch({})
    wrapped.config.exportPathMap(
      {},
      { dev: false, outDir: path.join(fixture, 'missing') },
    )
    await new Promise((resolve) => setImmediate(resolve))
    await expect(wrapped.wait()).rejects.toThrow()
  })

  it('does not start reads for development export mapping', async () => {
    createFixture()
    const read = vi.spyOn(fsp, 'readFile')
    const wrapped = withReaderOutputPrefetch({})
    const mapping = {}
    expect(
      wrapped.config.exportPathMap(mapping, { dev: true, outDir: fixture }),
    ).toBe(mapping)
    await wrapped.wait()
    expect(read).not.toHaveBeenCalled()
  })

  it('does not follow directory junctions outside the generated chunks', async () => {
    const chunks = createFixture()
    const outside = path.join(fixture, 'outside')
    fs.mkdirSync(outside)
    fs.writeFileSync(path.join(outside, 'private.js'), 'not an exported chunk')
    fs.symlinkSync(
      outside,
      path.join(chunks, 'linked'),
      process.platform === 'win32' ? 'junction' : 'dir',
    )
    const read = vi.spyOn(fsp, 'readFile')
    await prefetchReaderJavaScript(fixture)
    expect(read).toHaveBeenCalledTimes(12)
    expect(
      read.mock.calls.some(([file]) => String(file).includes('private.js')),
    ).toBe(false)
  })
})
