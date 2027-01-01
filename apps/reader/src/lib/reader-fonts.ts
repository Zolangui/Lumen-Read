// Candidate family names only. The reader never downloads these fonts.
// Keep this finite and book-oriented: local() is a test, not an inventory.
const candidates = [
  'Alegreya',
  'Amasis',
  'Amiri',
  'Andika',
  'Antiqua',
  'Atkinson Hyperlegible',
  'Atkinson Hyperlegible Next',
  'Baskerville',
  'Baskerville Old Face',
  'Bitstream Charter',
  'Bitter',
  'Book Antiqua',
  'Bookman Old Style',
  'Bree Serif',
  'Cambria',
  'Cambria Math',
  'Candara',
  'Caslon',
  'Century',
  'Century Schoolbook',
  'Charis SIL',
  'Charter',
  'Constantia',
  'Cormorant Garamond',
  'Crimson Pro',
  'Crimson Text',
  'DejaVu Serif',
  'Droid Serif',
  'EB Garamond',
  'Ebrima',
  'Frank Ruhl Libre',
  'Garamond',
  'Gentium Book Plus',
  'Gentium Plus',
  'Georgia',
  'Georgia Pro',
  'Goudy Old Style',
  'Iowan Old Style',
  'Latin Modern Roman',
  'Liberation Serif',
  'Libre Baskerville',
  'Libre Caslon Text',
  'Literata',
  'Lora',
  'Lucida Bright',
  'Merriweather',
  'Minion Pro',
  'New York',
  'Nimbus Roman',
  'Noto Serif',
  'Noto Naskh Arabic',
  'Noto Serif CJK JP',
  'Noto Serif CJK SC',
  'Palatino',
  'Palatino Linotype',
  'PT Serif',
  'Roboto Slab',
  'Source Serif Pro',
  'Source Serif 4',
  'Sitka Text',
  'Sitka Small',
  'STIX Two Text',
  'STIX Two Math',
  'Sylfaen',
  'Tahoma',
  'TeX Gyre Pagella',
  'Times',
  'Times New Roman',
  'Vollkorn',
  'Yu Mincho',
  'SimSun',
  'Songti SC',
  'Hiragino Mincho ProN',
  'Arial',
  'Arial Nova',
  'Aptos',
  'Avenir',
  'Avenir Next',
  'Bahnschrift',
  'Calibri',
  'Carlito',
  'Century Gothic',
  'Comic Sans MS',
  'Corbel',
  'DejaVu Sans',
  'Droid Sans',
  'Fira Sans',
  'Franklin Gothic Medium',
  'Gill Sans',
  'Helvetica',
  'Helvetica Neue',
  'IBM Plex Sans',
  'Inter',
  'Lato',
  'Liberation Sans',
  'Lucida Grande',
  'Lucida Sans Unicode',
  'Meiryo',
  'Microsoft JhengHei',
  'Microsoft Sans Serif',
  'Microsoft YaHei',
  'Montserrat',
  'Noto Sans',
  'Noto Sans CJK JP',
  'Noto Sans CJK SC',
  'Open Sans',
  'OpenDyslexic',
  'Optima',
  'PT Sans',
  'Roboto',
  'Segoe UI',
  'Segoe UI Variable',
  'Source Sans 3',
  'Source Sans Pro',
  'Trebuchet MS',
  'Ubuntu',
  'Verdana',
  'Yu Gothic',
  'Cascadia Code',
  'Cascadia Mono',
  'Consolas',
  'Courier',
  'Courier New',
  'DejaVu Sans Mono',
  'Fira Code',
  'JetBrains Mono',
  'Liberation Mono',
  'Lucida Console',
  'Menlo',
  'Monaco',
  'Noto Sans Mono',
  'Source Code Pro',
]

export const genericFamilies = [
  'serif',
  'sans-serif',
  'system-ui',
  'monospace',
] as const

const invalidName = /[,;"{}<>\\]|^'|'$/u

function localSource(family: string) {
  const local = (value: string) => 'local(' + JSON.stringify(value) + ')'
  return local(family) + ', ' + local(family + ' Regular')
}

// local() also accepts full face names (e.g. "Arial Bold"). Use the family
// first for native weight/italic matching, then the exact source we tested.
export function readerFontStyle(value?: string) {
  const name = value?.trim()
  if (
    !name ||
    invalidName.test(name) ||
    genericFamilies.some((family) => family === name)
  )
    return { fontFamily: value, rule: '' }
  const alias = JSON.stringify('Lumen Local ' + name)
  return {
    fontFamily: JSON.stringify(name) + ', ' + alias,
    rule:
      '@font-face { font-family: ' +
      alias +
      '; src: ' +
      localSource(name) +
      '; }',
  }
}

// FontFaceSet.check() can succeed through fallback, even for made-up names.
// A detached, local-only face must actually resolve before it is offered.
export async function canLoadLocalFont(name: string): Promise<boolean> {
  const family = name.trim()
  if (!family || typeof FontFace !== 'function') return false
  try {
    const face = new FontFace('LumenPreviewProbe', localSource(family))
    await face.load()
    return face.status === 'loaded'
  } catch {
    return false
  }
}

export function uniqueFontNames(names: string[]): string[] {
  const unique = new Map<string, string>()
  for (const raw of names) {
    const family = raw.trim()
    if (!family || invalidName.test(family)) continue
    const key = family.toLowerCase()
    if (!unique.has(key)) unique.set(key, family)
  }
  return Array.from(unique.values()).sort((a, b) => a.localeCompare(b))
}

export async function discoverReaderFonts(
  signal: AbortSignal,
  extra: string[] = [],
): Promise<string[]> {
  if (typeof window.queryLocalFonts === 'function') {
    // Only called directly from a user gesture. A declined prompt must
    // never trigger a second discovery method.
    const fonts = await window.queryLocalFonts()
    return uniqueFontNames(fonts.map((font) => font.family))
  }
  if (typeof FontFace !== 'function') throw new Error('Local fonts unavailable')
  const names = uniqueFontNames([...candidates, ...extra])
  const matches: string[] = []
  for (let i = 0; i < names.length && !signal.aborted; i += 8) {
    const group = names.slice(i, i + 8)
    const results = await Promise.all(group.map(canLoadLocalFont))
    if (signal.aborted) break
    matches.push(...group.filter((_, index) => results[index]))
  }
  return matches
}

export async function localFontAvailability(family?: string) {
  if (
    !family ||
    family.includes(',') ||
    genericFamilies.some((name) => name === family) ||
    typeof FontFace !== 'function'
  )
    return null
  return canLoadLocalFont(family)
}
