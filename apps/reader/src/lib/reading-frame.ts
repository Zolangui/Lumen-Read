import type { TypographyConfiguration } from '../state'

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

export function readingFrame(
  available: number,
  settings: TypographyConfiguration,
  fixed = false,
) {
  const percent = clamp(settings.contentWidthPercent || 100, 50, 100)
  return {
    width: Math.floor((available * percent) / 100),
    inset: fixed ? 0 : clamp(settings.verticalInset || 0, 0, 64),
    // Zero triggers the engine's default breakpoint.
    minSpread: settings.spread === 'always' ? 1 : 800,
  }
}
