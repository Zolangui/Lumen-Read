import { describe, expect, it } from 'vitest'

import { RenditionSpread } from '@flow/epubjs'

import Layout from '../../../packages/epub-engine/src/layout'
import { readingFrame } from '../src/lib/reading-frame'

describe('reading frame', () => {
  it('keeps the original defaults and existing width preference', () => {
    expect(readingFrame(1440, {})).toEqual({
      width: 1440,
      inset: 0,
      minSpread: 800,
    })
    expect(readingFrame(1440, { contentWidthPercent: 80 }).width).toBe(1152)
  })

  it('ignores obsolete limits in saved preferences', () => {
    const saved = { lineLength: 70, columnGap: 56, contentWidthPercent: 75 }
    expect(readingFrame(2400, saved)).toEqual(
      readingFrame(2400, { contentWidthPercent: 75 }),
    )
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
      const frame = readingFrame(available, { spread })
      layout.spread(spread, frame.minSpread)
      layout.calculate(frame.width, 800, undefined)
      expect(layout.divisor).toBe(expected)
      if (expected === 2) expect(layout.columnWidth).toBeGreaterThan(0)
    }
  })

  it('bounds the content width and vertical inset independently', () => {
    expect(
      readingFrame(1200, { contentWidthPercent: 75, verticalInset: 23 }),
    ).toMatchObject({ width: 900, inset: 23 })
    expect(
      readingFrame(1200, { contentWidthPercent: 30, verticalInset: 90 }),
    ).toMatchObject({ width: 600, inset: 64 })
  })

  it('preserves fixed-layout dimensions and protects small viewports', () => {
    const settings = { lineLength: 60, verticalInset: 24, columnGap: 40 }
    expect(readingFrame(1600, settings, true)).toEqual(readingFrame(1600, {}))
    expect(readingFrame(360, settings).width).toBe(360)
  })
})
