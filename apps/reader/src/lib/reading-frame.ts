import type { TypographyConfiguration } from '../state'

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

/** Estimate the measure for prose. EPUB fonts and glyph widths vary. */
export function readingFrame(
  available: number,
  settings: TypographyConfiguration,
  fixed = false,
) {
  const { fontSize, zoom, lineLength, columnGap, verticalInset } = settings
  const width =
    (available * clamp(settings.contentWidthPercent || 100, 50, 100)) / 100
  const em =
    (fontSize?.endsWith('px') ? parseFloat(fontSize) || 16 : 16) *
    (zoom && zoom > 0 ? zoom : 1)
  const measure =
    !fixed && lineLength ? clamp(lineLength, 45, 95) * em * 0.52 : 0
  const gap = !fixed && columnGap ? clamp(columnGap, 16, 96) : undefined
  // Preserve the engine's original breakpoint unless a measure was requested.
  const minSpread = measure
    ? Math.ceil(Math.max(800, 2 * (em * 20 + (gap ?? 40))))
    : 800
  const double = settings.spread !== 'none' && width >= minSpread
  // The engine also pads the outer edges by half a gap each.
  const limit = double
    ? Math.max(minSpread, gap ? 2 * (measure + gap) : measure * 2.4)
    : (measure * 12) / 11
  return {
    width: Math.floor(measure ? Math.min(limit, width) : width),
    inset: fixed ? 0 : clamp(verticalInset || 0, 0, 64),
    gap: double ? gap : undefined,
    minSpread,
  }
}
