import EpubCFI from './epubcfi'
import {
  qs,
  qsa,
  querySelectorByType,
  indexOfSorted,
  locationOf,
} from './utils/core'
import type { PageListItem } from './types'

type PageLabel = PageListItem['page']

function pageLabel(text: string): PageLabel {
  const label = text.trim()
  const value = Number(label)
  return Number.isSafeInteger(value) && String(value) === label ? value : label
}

/**
 * Page List Parser
 * @param {document} [xml]
 */
class PageList {
  pages: PageLabel[] | undefined
  private locatedPages: PageLabel[] = []
  locations: string[] | undefined
  epubcfi: EpubCFI | undefined
  firstPage: PageLabel
  lastPage: PageLabel
  totalPages: number
  toc: Document | undefined
  ncx: Document | undefined
  pageList: PageListItem[] | undefined

  constructor(xml?: Document) {
    this.pages = []
    this.locations = []
    this.epubcfi = new EpubCFI()

    this.firstPage = 0
    this.lastPage = 0
    this.totalPages = 0

    this.toc = undefined
    this.ncx = undefined

    if (xml) {
      this.pageList = this.parse(xml)
    }

    if (this.pageList && this.pageList.length) {
      this.process(this.pageList)
    }
  }

  /**
   * Parse PageList Xml
   * @param  {document} xml
   */
  parse(xml: Document): PageListItem[] {
    const html = qs(xml, 'html')
    const ncx = qs(xml, 'ncx')

    if (html) {
      return this.parseNav(xml)
    } else if (ncx) {
      return this.parseNcx(xml)
    }

    return []
  }

  /**
   * Parse a Nav PageList
   * @private
   * @param  {node} navHtml
   * @return {PageList.item[]} list
   */
  parseNav(navHtml: Document): PageListItem[] {
    const navElement = querySelectorByType(navHtml, 'nav', 'page-list')
    const navItems = navElement ? Array.from(qsa(navElement, 'li')) : []
    const length = navItems.length
    let i
    const list: PageListItem[] = []
    let item

    if (!navItems || length === 0) return list

    for (i = 0; i < length; ++i) {
      item = this.item(navItems[i]!)
      list.push(item)
    }

    return list
  }

  parseNcx(navXml: Document): PageListItem[] {
    const list: PageListItem[] = []
    let i = 0
    let item
    let length = 0

    const pageList = qs(navXml, 'pageList')
    if (!pageList) return list

    const pageTargets = qsa(pageList, 'pageTarget')
    length = pageTargets.length

    if (!pageTargets || pageTargets.length === 0) {
      return list
    }

    for (i = 0; i < length; ++i) {
      item = this.ncxItem(pageTargets[i]!)
      list.push(item)
    }

    return list
  }

  ncxItem(item: Element): PageListItem {
    const navLabel = qs(item, 'navLabel')
    const navLabelText = qs(navLabel!, 'text')
    const pageText = navLabelText!.textContent ?? ''
    const content = qs(item, 'content')

    const href = content!.getAttribute('src') ?? ''
    const page = pageLabel(pageText)

    return {
      href: href,
      page: page,
    }
  }

  /**
   * Page List Item
   * @private
   * @param  {node} item
   * @return {object} pageListItem
   */
  item(item: Element): PageListItem {
    const content = qs(item, 'a')!,
      href = content.getAttribute('href') || '',
      text = content.textContent || '',
      page = pageLabel(text),
      hasCfi = href.includes('epubcfi')
    let split, packageUrl, cfi

    if (hasCfi) {
      split = href.split('#')
      packageUrl = split[0]
      cfi = split.length > 1 ? split[1] : undefined
      return {
        cfi: cfi,
        href: href,
        packageUrl: packageUrl,
        page: page,
      }
    } else {
      return {
        href: href,
        page: page,
      }
    }
  }

  /**
   * Process pageList items
   * @private
   * @param  {array} pageList
   */
  process(pageList: PageListItem[]): void {
    this.pageList = pageList
    this.pages = pageList.map((item) => item.page)
    this.locations = []
    this.locatedPages = []
    for (const item of pageList) {
      if (item.cfi) {
        this.locations.push(item.cfi)
        this.locatedPages.push(item.page)
      }
    }
    this.firstPage = this.pages[0] ?? 0
    this.lastPage = this.pages[this.pages.length - 1] ?? 0
    this.totalPages = this.pages.length
  }

  pageFromCfi(cfi: string): PageLabel {
    const locations = this.locations
    if (!locations?.length) return -1
    const compare = this.epubcfi!.compare
    const exact = indexOfSorted(cfi, locations, compare)
    const index = exact >= 0 ? exact : Math.max(0, locationOf(cfi, locations, compare) - 1)
    return this.locatedPages[index] ?? -1
  }

  cfiFromPage(pg: PageLabel): string | number {
    const index = this.locatedPages.findIndex((label) => String(label) === String(pg))
    return this.locations?.[index] ?? -1
  }

  // Publisher labels need not be consecutive, or even numeric.
  pageFromPercentage(percent: number): PageLabel {
    const fraction = Math.min(1, Math.max(0, percent))
    return this.pages?.[Math.round((this.totalPages - 1) * fraction)] ?? -1
  }

  percentageFromPage(pg: PageLabel): number {
    const index = this.pages?.findIndex((label) => String(label) === String(pg)) ?? -1
    if (index < 0) return -1
    if (this.totalPages === 1) return 0
    return Math.round((index / (this.totalPages - 1)) * 1000) / 1000
  }

  /**
   * Returns a value between 0 - 1 corresponding to the location of a cfi
   * @param  {string} cfi EpubCFI String
   * @return {number} percentage
   */
  percentageFromCfi(cfi: string): number {
    const pg = this.pageFromCfi(cfi)
    const percentage = this.percentageFromPage(pg)
    return percentage
  }

  /**
   * Destroy
   */
  destroy(): void {
    this.pages = undefined
    this.locations = undefined
    this.locatedPages = []
    this.epubcfi = undefined

    this.pageList = undefined

    this.toc = undefined
    this.ncx = undefined
  }
}

export default PageList
