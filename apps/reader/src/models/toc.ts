import type { Location, NavItem } from '@flow/epubjs'

import { dfs } from './tree'

// NAV and NCX paths have already been resolved relative to the OPF.
function resource(href: string) {
  const path = href.split('#', 1)[0]!.replace(/^(?:\.\/)+/, '')
  try {
    return decodeURI(path)
  } catch {
    return path
  }
}

export function compareHref(a?: string, b?: string) {
  if (!a || !b) return false
  const path = resource(a)
  return path !== '' && path === resource(b)
}

export function indexToc(toc: NavItem[]) {
  const sections = new Map<string, NavItem[]>()
  for (const root of toc) {
    dfs(root, (item) => {
      const key = resource(item.href)
      if (!key) return
      const entries = sections.get(key) ?? []
      entries.push(item)
      sections.set(key, entries)
    })
  }
  return (href: string) => sections.get(resource(href)) ?? []
}

function anchor(doc: Document, href: string) {
  const hash = href.indexOf('#')
  if (hash < 0) return null
  const id = href.slice(hash + 1)
  try {
    return doc.getElementById(decodeURIComponent(id)) ?? doc.getElementById(id)
  } catch {
    return doc.getElementById(id)
  }
}

interface TocAnchor {
  item: NavItem
  node: Element
}

// Each iframe gets its own index. A detached document and all its anchors
// can be collected together, even if the book stays open.
const documentIndexes = new WeakMap<Document, ReturnType<typeof buildIndex>>()

function buildIndex(doc: Document, items: NavItem[]) {
  const anchors: TocAnchor[] = []
  const byId = new Map<string, NavItem>()
  const positions = new Map<NavItem, number>()
  let chapter: NavItem | undefined
  for (const item of items) {
    byId.set(item.id, item)
    if (!item.href.includes('#')) chapter ??= item
    const node = anchor(doc, item.href)
    if (node) anchors.push({ item, node })
  }
  anchors.sort((a, b) => {
    if (a.node === b.node) return 0
    return a.node.compareDocumentPosition(b.node) &
      Node.DOCUMENT_POSITION_FOLLOWING
      ? -1
      : 1
  })
  // Multiple TOC links can refer to the very same heading.
  const unique: TocAnchor[] = []
  for (const entry of anchors) {
    if (unique[unique.length - 1]?.node !== entry.node) unique.push(entry)
    positions.set(entry.item, unique.length - 1)
  }
  return { items, anchors: unique, byId, positions, chapter }
}

// First heading whose opening boundary is after the given reading position.
// A wrapping section may contain the start of many consecutive pages.
function after(anchors: TocAnchor[], range: Range) {
  let low = 0
  let high = anchors.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (range.comparePoint(anchors[mid]!.node, 0) <= 0) low = mid + 1
    else high = mid
  }
  return low
}

/** Use DOM order in the rendered spine document, not the order of TOC links. */
export function visibleTocItem(
  items: NavItem[],
  location: Location,
  getRange: (cfi: string) => Range | undefined,
  preferredId?: string,
): NavItem | undefined {
  if (items.length < 2) return items[0]
  const fallback = () =>
    items.find((item) => !item.href.includes('#')) ?? items[0]
  try {
    const start = getRange(location.start.cfi)
    const doc = start?.startContainer.ownerDocument
    if (!start || !doc) return fallback()
    const end =
      location.end?.index === location.start.index
        ? getRange(location.end.cfi)
        : undefined
    let index = documentIndexes.get(doc)
    if (!index || index.items !== items) {
      index = buildIndex(doc, items)
      documentIndexes.set(doc, index)
    }
    const { anchors, byId, positions, chapter } = index
    const preferred =
      preferredId === undefined ? undefined : byId.get(preferredId)
    if (
      preferred &&
      !preferred.href.includes('#') &&
      location.start.displayed.page === 1
    ) {
      return preferred
    }
    const first = after(anchors, start)
    const limit = end ? after(anchors, end) : first
    const previous = anchors[first - 1]
    const target = preferred && positions.get(preferred)
    if (target !== undefined) {
      if (target >= first && target < limit) return preferred
      if (target === first - 1 && previous?.node.contains(start.startContainer))
        return preferred
    }
    if (first < limit) return anchors[first]!.item
    return (
      (target === first - 1 ? preferred : previous?.item) ?? chapter ?? items[0]
    )
  } catch {
    // An iframe can disappear during a resize. Never interrupt CFI persistence.
    return fallback()
  }
}
