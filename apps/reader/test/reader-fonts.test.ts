// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'

import {
  canLoadLocalFont,
  discoverReaderFonts,
  localFontAvailability,
} from '../src/lib/reader-fonts'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('checks real local sources, without treating font fallback as success', async () => {
  const probes: string[] = []
  vi.stubGlobal('queryLocalFonts', undefined)
  vi.stubGlobal(
    'FontFace',
    class {
      status = 'unloaded'
      constructor(_name: string, private source: string) {}
      async load() {
        probes.push(this.source)
        if (/local\("(Georgia|Liberation Serif Regular)"\)/.test(this.source)) {
          this.status = 'loaded'
          return this
        }
        throw new Error('missing')
      }
    },
  )
  expect(await discoverReaderFonts(new AbortController().signal)).toEqual([
    'Georgia',
    'Liberation Serif',
  ])
  expect(await localFontAvailability('Georgia')).toBe(true)
  expect(await localFontAvailability('Not a font')).toBe(false)
  expect(await localFontAvailability('serif')).toBeNull()
  expect(await localFontAvailability('Georgia, serif')).toBeNull()
  expect(await canLoadLocalFont('fake"),url("https://example.org/foo')).toBe(
    false,
  )
  expect(probes.at(-1)).toContain(String.raw`fake\"),url(\"`)
})

it('prefers native enumeration and never probes after denial', async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce([
      { family: 'Zeta' },
      { family: 'zeta ' },
      { family: 'Alpha' },
    ])
    .mockRejectedValueOnce(new Error('denied'))
  const probe = vi.fn()
  vi.stubGlobal('queryLocalFonts', api)
  vi.stubGlobal('FontFace', probe)
  const controller = new AbortController()
  expect(await discoverReaderFonts(controller.signal)).toEqual([
    'Alpha',
    'Zeta',
  ])
  await expect(discoverReaderFonts(controller.signal)).rejects.toThrow('denied')
  expect(probe).not.toHaveBeenCalled()
})

it('abandons discovery when the panel closes', async () => {
  vi.stubGlobal('queryLocalFonts', undefined)
  const controller = new AbortController()
  const load = vi.fn(async () => controller.abort())
  vi.stubGlobal(
    'FontFace',
    class {
      load = load
      status = 'loaded'
    },
  )
  expect(await discoverReaderFonts(controller.signal)).toEqual([])
  expect(load.mock.calls.length).toBeLessThanOrEqual(8)
})
