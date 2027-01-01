import type {
  PackagingManifestItem,
  RequestFunction,
  Section,
} from '@flow/epubjs'

const SYNTHETIC_ORIGIN = 'https://lumen.invalid/'
const XLINK_NAMESPACE = 'http://www.w3.org/1999/xlink'
const XML_NAMESPACE = 'http://www.w3.org/XML/1998/namespace'
const IMAGE_ELEMENT_PATTERN = /<(?:[\w.-]+:)?(?:img|image)\b/iu

export type ImageSource = {
  source: string
  resourceHref?: string
  assetIndex?: number
  width?: number
  density?: number
}

export type SectionImageReference = ImageSource & {
  schemaVersion: 1
  spineIndex: number
  alternatives?: readonly ImageSource[]
  cfi: string
  alt?: string
  kind: 'html-image' | 'svg-image'
}

export type PublicationImageIndexOptions = {
  sections: readonly Section[]
  assets: readonly PackagingManifestItem[]
  resolvePublicationPath: (href: string) => string
  request: RequestFunction
  signal?: AbortSignal
  onSection?: (
    section: Section,
    images: SectionImageReference[],
    completed: number,
    total: number,
  ) => void
  yieldControl?: () => Promise<void>
  onSectionError?: (section: Section, error: unknown) => void
}

export type PublicationImageResourceResolver = {
  assets: readonly PackagingManifestItem[]
  replacementUrls: readonly string[]
  createUrl: (url: string) => Promise<string>
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return
  throw signal.reason ?? new DOMException('Aborted', 'AbortError')
}

function comparablePublicationPath(value: string): string | undefined {
  if (!value) return undefined
  try {
    const parsed = new URL(value, SYNTHETIC_ORIGIN)
    let pathname = parsed.pathname.replace(/\\/gu, '/').replace(/\/+/gu, '/')
    try {
      pathname = decodeURIComponent(pathname)
    } catch {
      // A malformed percent escape remains comparable in its encoded form.
    }
    return pathname.startsWith('/') ? pathname : `/${pathname}`
  } catch {
    return undefined
  }
}

function resolvedSectionReference(
  sectionPath: string,
  source: string,
  element: Element,
  authoredDocumentBase?: string,
): string | undefined {
  try {
    let base = new URL(sectionPath, SYNTHETIC_ORIGIN)
    if (authoredDocumentBase) base = new URL(authoredDocumentBase, base)

    const ancestry: Element[] = []
    let ancestor: Element | null | undefined = element
    while (ancestor) {
      ancestry.unshift(ancestor)
      ancestor = ancestor.parentElement
    }
    for (const current of ancestry) {
      const xmlBase =
        current.getAttributeNS(XML_NAMESPACE, 'base')?.trim() ||
        current.getAttribute('xml:base')?.trim()
      if (xmlBase) base = new URL(xmlBase, base)
    }
    const resolved = new URL(source, base)
    // Remote publication resources are not fetched merely to populate a local
    // gallery. Packaged resources and data images remain supported.
    if (resolved.origin !== new URL(SYNTHETIC_ORIGIN).origin) return undefined
    return comparablePublicationPath(resolved.href)
  } catch {
    return undefined
  }
}

function srcsetSources(value: string | null): ImageSource[] {
  if (!value) return []
  const sources: ImageSource[] = []
  let offset = 0
  while (offset < value.length) {
    while (offset < value.length && /[\s,]/u.test(value[offset]!)) offset += 1
    if (offset >= value.length) break
    const start = offset
    const dataUrl = value.slice(offset, offset + 5).toLowerCase() === 'data:'
    while (
      offset < value.length &&
      !/\s/u.test(value[offset]!) &&
      (dataUrl || value[offset] !== ',')
    ) {
      offset += 1
    }
    const source = value.slice(start, offset)
    // Descriptors belong to this URL and end at the next candidate comma.
    const descriptorStart = offset
    while (offset < value.length && value[offset] !== ',') offset += 1
    const descriptor = value.slice(descriptorStart, offset).trim()
    const size = Number.parseFloat(descriptor)
    if (source) {
      const candidate: ImageSource = { source }
      if (size > 0 && Number.isFinite(size)) {
        if (descriptor.endsWith('w')) candidate.width = size
        if (descriptor.endsWith('x')) candidate.density = size
      }
      sources.push(candidate)
    }
    if (value[offset] === ',') offset += 1
  }
  return sources
}

function rawImageSources(element: Element): {
  sources: ImageSource[]
  kind: SectionImageReference['kind']
} {
  const localName = element.localName.toLowerCase()
  if (localName === 'img') {
    const source = element.getAttribute('src')?.trim()
    const sources: ImageSource[] = source ? [{ source }] : []
    sources.push(...srcsetSources(element.getAttribute('srcset')))
    const parent = element.parentElement
    if (parent?.localName.toLowerCase() === 'picture') {
      for (const sourceElement of Array.from(parent.children)) {
        if (sourceElement.localName.toLowerCase() !== 'source') continue
        sources.push(...srcsetSources(sourceElement.getAttribute('srcset')))
      }
    }
    return { sources, kind: 'html-image' }
  }
  const source =
    element.getAttribute('href')?.trim() ||
    element.getAttributeNS(XLINK_NAMESPACE, 'href')?.trim()
  return {
    sources: source ? [{ source }] : [],
    kind: 'svg-image',
  }
}

function imageElements(document: Document): Element[] {
  const images: Element[] = []
  const walker = document.createTreeWalker(document, NodeFilter.SHOW_ELEMENT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const element = node as Element
    const localName = element.localName.toLowerCase()
    if (localName === 'img' || localName === 'image') images.push(element)
  }
  return images
}

function directDataImage(source: string): boolean {
  return /^data:image\//iu.test(source)
}

function indexImageAssets(
  assets: readonly PackagingManifestItem[],
  resolve: (href: string) => string,
) {
  const paths = new Map<string, number>()
  assets.forEach((asset, index) => {
    if (!asset.type.toLowerCase().startsWith('image/')) return
    const path = comparablePublicationPath(resolve(asset.href))
    if (path && !paths.has(path)) paths.set(path, index)
  })
  return paths
}

export function extractSectionImageReferences(
  section: Pick<Section, 'index' | 'href' | 'cfiFromElement'>,
  document: Document,
  assets: readonly PackagingManifestItem[],
  resolvePublicationPath: (href: string) => string,
  imageAssets = indexImageAssets(assets, resolvePublicationPath),
): SectionImageReference[] {
  if (section.index === undefined || !section.href) return []
  const sectionPath = resolvePublicationPath(section.href)
  const authoredBase = document
    .querySelector('base[href]')
    ?.getAttribute('href')
    ?.trim()
  const references: SectionImageReference[] = []

  for (const element of imageElements(document)) {
    let cfi: string
    try {
      cfi = section.cfiFromElement(element)
    } catch {
      continue
    }
    const alt =
      element.getAttribute('alt')?.trim() ||
      element.getAttribute('aria-label')?.trim() ||
      undefined
    const { sources, kind } = rawImageSources(element)
    const candidates = new Map<string, ImageSource>()
    for (const candidate of sources) {
      const { source } = candidate
      if (source.startsWith('#')) continue

      if (directDataImage(source)) {
        candidates.set(source, candidate)
        continue
      }
      const path = resolvedSectionReference(
        sectionPath,
        source,
        element,
        authoredBase,
      )
      const assetIndex = path && imageAssets.get(path)
      if (typeof assetIndex !== 'number') continue
      const resourceHref = assets[assetIndex]!.href
      candidates.set(resourceHref, { ...candidate, resourceHref, assetIndex })
    }
    const [primary, ...alternatives] = candidates.values()
    if (!primary) continue
    references.push({
      schemaVersion: 1,
      spineIndex: section.index,
      ...primary,
      ...(alternatives.length ? { alternatives } : {}),
      cfi,
      ...(alt ? { alt } : {}),
      kind,
    })
  }

  return references
}

/** Prefer the smallest adequate packaged variant, leaving all choices available. */
export function preferredImageSource(
  sources: readonly ImageSource[],
  width: number,
  pixelRatio: number,
): number {
  let best = 0
  let bestSize = 0
  const target = width * pixelRatio
  const hasWidths = sources.some((source) => source.width)
  sources.forEach((source, index) => {
    const size = hasWidths ? source.width : width * (source.density ?? 1)
    if (!size) return
    if (
      bestSize < target ? size > bestSize : size >= target && size < bestSize
    ) {
      best = index
      bestSize = size
    }
  })
  return best
}

function usableReplacementUrl(value: string | undefined): value is string {
  return Boolean(value && /^(?:blob:|data:|https?:)/iu.test(value))
}

/** Resolve one gallery image without waiting for every font/CSS asset. */
export async function resolvePublicationImageDisplaySource(
  reference: ImageSource | SectionImageReference,
  resources: PublicationImageResourceResolver,
  resolvePublicationPath: (href: string) => string,
): Promise<string | undefined> {
  if (directDataImage(reference.source)) return reference.source
  if (!reference.resourceHref) return undefined

  const index =
    reference.assetIndex !== undefined &&
    resources.assets[reference.assetIndex]?.href === reference.resourceHref
      ? reference.assetIndex
      : resources.assets.findIndex(
          (asset) => asset.href === reference.resourceHref,
        )
  if (index < 0) return undefined
  const replacement = resources.replacementUrls[index]
  if (usableReplacementUrl(replacement)) return replacement

  try {
    return await resources.createUrl(
      resolvePublicationPath(reference.resourceHref),
    )
  } catch {
    return undefined
  }
}

/**
 * Build the gallery index without retaining source DOMs on live Sections.
 * Sections are processed sequentially so a large illustrated EPUB cannot
 * recreate the previous all-chapters-in-memory regression.
 */
export async function indexPublicationImages(
  options: PublicationImageIndexOptions,
): Promise<Map<number, SectionImageReference[]>> {
  const result = new Map<number, SectionImageReference[]>()
  const total = options.sections.length
  let imageAssets: Map<string, number> | undefined
  let completed = 0

  for (const section of options.sections) {
    throwIfAborted(options.signal)
    let images: SectionImageReference[] = []
    try {
      const markup = await section.loadSourceText(
        options.request,
        options.signal,
      )
      throwIfAborted(options.signal)
      if (IMAGE_ELEMENT_PATTERN.test(markup)) {
        const source = section.parseSource(markup)
        throwIfAborted(options.signal)
        images = extractSectionImageReferences(
          {
            index: section.index,
            href: section.href,
            cfiFromElement: section.createSourceElementLocator(),
          },
          source,
          options.assets,
          options.resolvePublicationPath,
          (imageAssets ??= indexImageAssets(
            options.assets,
            options.resolvePublicationPath,
          )),
        )
      }
    } catch (error) {
      if (
        options.signal?.aborted ||
        (error as { name?: string } | undefined)?.name === 'AbortError'
      ) {
        throw error
      }
      options.onSectionError?.(section, error)
    }
    if (section.index !== undefined) result.set(section.index, images)
    completed += 1
    options.onSection?.(section, images, completed, total)
    await options.yieldControl?.()
  }

  throwIfAborted(options.signal)
  return result
}
