import { describe, expect, it } from 'vitest'

import { RenditionSpread } from '@flow/epubjs'

import Layout from '../../../packages/epub-engine/src/layout'
import { readingFrame } from '../src/lib/reading-frame'

describe('reading frame', () => {
  it('keeps the original defaults and existing width preference', () => {
    expect(readingFrame(1440, {})).toEqual({
      width: 1440,
      gap: undefined,
      inset: 0,
      minSpread: 800,
    })
    expect(readingFrame(1440, { contentWidthPercent: 80 }).width).toBe(1152)
  })

  it('caps prose width and preserves single-page mode on a wide screen', () => {
    const single = readingFrame(2400, {
      lineLength: 70,
      columnGap: 56,
      spread: RenditionSpread.None,
    })
    expect(single.width).toBe(635)
    expect(single.gap).toBeUndefined()
    const spread = readingFrame(2400, { lineLength: 70, columnGap: 56 })
    expect(spread.width).toBe(1276)
    expect(spread.gap).toBe(56)
  })

  it('uses the pane after margins, and avoids narrow spreads at large zoom', () => {
    const frame = readingFrame(1200, {
      contentWidthPercent: 75,
      lineLength: 70,
      fontSize: '20px',
      zoom: 1.5,
      columnGap: 56,
      verticalInset: 24,
    })
    expect(frame.width).toBe(900)
    expect(frame.width).toBeLessThan(frame.minSpread)
    expect(frame.gap).toBeUndefined()
    expect(frame.inset).toBe(24)
  })

  it('keeps two pages when resizing, then restores automatic and single modes', () => {
    const layout = new Layout({ layout: 'reflowable', flow: 'paginated' })
    for (const [available, spread, expected] of [
      [1440, RenditionSpread.Always, 2],
      [480, RenditionSpread.Always, 2],
      [480, RenditionSpread.Auto, 1],
      [2000, RenditionSpread.Auto, 2],
      [2000, RenditionSpread.None, 1],
    ] as const) {
      const frame = readingFrame(available, {
        spread,
        lineLength: 71,
        columnGap: 0,
        zoom: 1.6,
        fontSize: '22px',
      })
      layout.spread(spread, frame.minSpread)
      layout.calculate(frame.width, 800, frame.gap)
      expect(layout.divisor).toBe(expected)
      if (expected === 2) expect(layout.gap).toBe(0)
    }
  })

  it('honors custom values, including zero, while keeping columns positive', () => {
    const settings = {
      spread: RenditionSpread.Always,
      lineLength: 71,
      verticalInset: 19,
      columnGap: 37,
    }
    expect(readingFrame(2000, settings)).toMatchObject({
      width: 1255,
      inset: 19,
      gap: 37,
    })
    expect(readingFrame(2000, { ...settings, columnGap: 0 })).toMatchObject({
      width: 1181,
      gap: 0,
    })
    const tiny = readingFrame(120, { ...settings, columnGap: 96 })
    expect(tiny.gap).toBeLessThan(tiny.width / 2)
  })

  it('preserves fixed-layout dimensions and protects small viewports', () => {
    const settings = { lineLength: 60, verticalInset: 24, columnGap: 40 }
    expect(readingFrame(1600, settings, true)).toEqual(readingFrame(1600, {}))
    expect(readingFrame(360, settings).width).toBe(360)
    expect(readingFrame(360, settings).gap).toBeUndefined()
  })
})
