import type { Rendition } from '@flow/epubjs'

export const LIGHT_READER_TEXT_COLOR = '#3f484a'
export const DARK_READER_TEXT_COLOR = '#bfc8ca'
export const LIGHT_READER_LINK_COLOR = '#1e40af'
export const DARK_READER_LINK_COLOR = '#93c5fd'
export const READER_LINK_COLOR_PROPERTY = '--lumen-reader-link-color'

export const defaultStyle = {
  html: {
    padding: '0 !important',
    width: '100% !important',
    'max-width': '100% !important',
    margin: '0 !important',
  },
  body: { background: 'transparent' },
  iframe: {
    width: '100% !important',
    height: '100% !important',
  },
  'a:any-link': {
    color: `var(${READER_LINK_COLOR_PROPERTY}, ${LIGHT_READER_LINK_COLOR})`,
    'text-decoration': 'none !important',
  },
  '::selection': { 'background-color': 'rgba(3, 102, 214, 0.2)' },
  '.glow-highlight': {
    'background-color': 'rgba(6, 182, 212, 0.4) !important',
    'border-radius': '2px',
    'box-shadow': '0 0 8px rgba(6, 182, 212, 0.6)',
  },
}

export type ReaderThemeConfiguration = {
  dark: boolean | undefined
  backgroundColor?: string
  adaptive: boolean
}

/** Apply the host's theme through the same boundary used by the reader. */
export function applyReaderTheme(
  rendition: Rendition,
  configuration: ReaderThemeConfiguration,
): void {
  const { dark, backgroundColor, adaptive } = configuration
  if (adaptive) {
    // LPE owns foreground and surfaces. A host-wide colour written after its
    // validation can make light author canvases unreadable (e.g. vertical EPUBs).
    rendition.themes.removeOverride('color')
    rendition.themes.removeOverride('background-color')
    rendition.themes.removeOverride(READER_LINK_COLOR_PROPERTY)
    return
  }
  if (dark === undefined) return
  rendition.themes.override(
    READER_LINK_COLOR_PROPERTY,
    dark ? DARK_READER_LINK_COLOR : LIGHT_READER_LINK_COLOR,
    true,
  )
  rendition.themes.override(
    'color',
    dark ? DARK_READER_TEXT_COLOR : LIGHT_READER_TEXT_COLOR,
    dark,
  )
  if (backgroundColor) {
    rendition.themes.override('background-color', backgroundColor, true)
  } else {
    rendition.themes.removeOverride('background-color')
  }
}
