// @vitest-environment jsdom
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { ref } from 'valtio'
import { expect, it, vi } from 'vitest'

import type { Location } from '@flow/epubjs'

import Navigation from '../../../packages/epub-engine/src/navigation'
import { TocView } from '../src/components/viewlets/TocView'
import { reader } from '../src/models'
import { compareHref, indexToc, visibleTocItem } from '../src/models/toc'

vi.mock('@flow/reader/hooks', () => ({
  useAction: () => [undefined, vi.fn()],
  useMobile: () => false,
  useTranslation: () => (key: string) => key,
}))
vi.mock('../src/file', () => ({}))
vi.mock('../src/db', () => ({}))

function parse(list: string) {
  return new Navigation(
    new DOMParser().parseFromString(
      `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><nav epub:type="toc"><ol>${list}</ol></nav></html>`,
      'application/xhtml+xml',
    ),
  )
}

it('matches the complete resource even with fragments and encoded names', () => {
  expect(compareHref('11.xhtml', '1.xhtml#abc')).toBe(false)
  expect(compareHref('a/1.xhtml', 'b/1.xhtml')).toBe(false)
  expect(compareHref('11.xhtml', '#abc')).toBe(false)
  expect(compareHref('Café.xhtml', './Caf%C3%A9.xhtml#abc')).toBe(true)
})

it('indexes anchors once per document and searches page boundaries logarithmically', () => {
  const entries = indexToc(
    parse(
      Array.from(
        { length: 128 },
        (_, i) => `<li><a href="a.xhtml#s${127 - i}">Part ${127 - i}</a></li>`,
      ).join(''),
    ).toc,
  )('a.xhtml')
  for (const reverse of [false, true]) {
    const doc = document.implementation.createHTMLDocument()
    doc.body.innerHTML = entries
      .map((_, i) => `<p id="s${reverse ? 127 - i : i}">Text</p>`)
      .join('')
    const lookup = vi.spyOn(doc, 'getElementById')
    const range = doc.createRange()
    const compare = vi.spyOn(range, 'comparePoint')
    for (const i of [0, 80, 34, 127]) {
      range.setStart(doc.body.children[i]!.firstChild!, 0)
      range.collapse(true)
      const loc = {
        start: { cfi: 'a', index: 0 },
        end: { cfi: 'b', index: 0 },
      } as Location
      expect(visibleTocItem(entries, loc, () => range)?.label).toBe(
        `Part ${reverse ? 127 - i : i}`,
      )
    }
    expect(lookup).toHaveBeenCalledTimes(128)
    expect(compare.mock.calls.length).toBeLessThanOrEqual(64)
  }
})

it('tracks anchors in reading order, including nested sections and reverse movement', () => {
  const entries = indexToc(
    parse(`
    <li><a href="a.xhtml">Intro</a></li>
    <li><a href="a.xhtml#tr%C3%AAs">Three</a></li>
    <li><a href="a.xhtml#two">Two</a></li>
    <li><a href="b.xhtml">Next</a></li>`).toc,
  )('a.xhtml')
  expect(entries).toHaveLength(3)
  const doc = document.implementation.createHTMLDocument()
  doc.body.innerHTML =
    '<p id="first">Intro</p><section id="two"><h2>Two</h2><p id="p2">Text</p><h2 id="três">Three</h2><p id="p3">Text</p></section>'
  const range = (id: string) => {
    const r = doc.createRange()
    r.setStart(doc.getElementById(id)!.firstChild!, 0)
    r.collapse(true)
    return r
  }
  const current = (a: string, b = a, preferred?: string) =>
    visibleTocItem(
      entries,
      {
        start: { cfi: a, index: 0, displayed: { page: 2 } },
        end: { cfi: b, index: 0 },
      } as Location,
      range,
      preferred,
    )?.label
  expect(current('first')).toBe('Intro')
  expect(current('p2')).toBe('Two')
  expect(current('p2', 'p3')).toBe('Three')
  expect(current('p3', 'p3', 'a.xhtml#two')).toBe('Three')
  expect(current('p2', 'p2', 'a.xhtml#tr%C3%AAs')).toBe('Two')
})

it('follows the focused tab, reveals parents, and highlights just one destination', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const scroll = vi.fn()
  const original = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = scroll
  const host = document.createElement('div')
  const root = createRoot(host)
  const nav = parse(`
    <li><span>A</span><ol><li><a href="1.xhtml#abc">First</a></li></ol></li>
    <li><span>B</span><ol><li><a href="1.xhtml#abc">Duplicate</a></li></ol></li>
    <li><a href="11.xhtml">Last</a></li>`)
  const active = () =>
    [...host.querySelectorAll('[aria-current]')].map((el) => el.textContent)
  const click = async (selector: string) =>
    act(async () => {
      host.querySelector<HTMLButtonElement>(selector)!.click()
    })
  try {
    reader.addTab({ id: 'a', name: 'A' } as never)
    const tab = reader.focusedBookTab!
    tab.nav = nav
    tab.sections = [{ href: '11.xhtml' }, { href: '1.xhtml' }] as never
    const display = vi.fn(async () => {})
    tab.rendition = ref({ display, next: vi.fn() }) as never
    tab.currentNavItem = nav.toc[0]!.subitems![0]
    await act(async () => {
      root.render(createElement(TocView, {}))
    })
    expect(active()).toEqual(['First'])
    expect(host.textContent).not.toContain('Duplicate')
    await click('[title="B"]')
    expect(host.textContent).toContain('Duplicate')
    expect(active()).toEqual(['First'])
    await click('[title="First"]')
    expect(display).toHaveBeenCalledWith('1.xhtml#abc')
    expect(tab.resizeTarget).toBe('1.xhtml#abc')
    tab.next()
    expect(tab.resizeTarget).toBeUndefined()
    await act(async () => {
      tab.currentNavItem = nav.toc[2]
    })
    expect(active()).toEqual(['Last'])
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' })
    const panel = () => host.querySelector('ul')!.parentElement!
    panel().scrollTop = 348
    panel().dispatchEvent(new Event('scroll'))
    act(() => root.render(null))
    scroll.mockClear()
    await act(async () => {
      root.render(createElement(TocView, {}))
    })
    expect(panel().scrollTop).toBe(348)
    expect(scroll).not.toHaveBeenCalled()
    await act(async () => {
      reader.addTab({ id: 'b', name: 'B' } as never)
      const other = reader.focusedBookTab!
      other.nav = parse(
        '<li><a href="1.xhtml#abc">Old</a></li><li><a href="new.xhtml">New</a></li>',
      )
      other.currentNavItem = other.nav.toc[1]
    })
    expect(active()).toEqual(['New'])
    expect(panel().scrollTop).toBe(0)
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' })
  } finally {
    act(() => root.unmount())
    reader.groups = []
    reader.focusedIndex = -1
    Element.prototype.scrollIntoView = original
    vi.unstubAllGlobals()
  }
})

it('keeps expansion, dragging and scrolling separate from a deliberate navigation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const original = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = vi.fn()
  const host = document.createElement('div')
  const root = createRoot(host)
  const display = vi.fn(async (_target: string) => {})
  try {
    reader.addTab({ id: 'gestures', name: 'Test' } as never)
    const tab = reader.focusedBookTab!
    tab.setActive(true)
    tab.nav = parse(
      '<li><a href="a.xhtml">Chapter</a><ol><li><a href="b.xhtml">Child</a></li></ol></li>',
    )
    tab.rendition = ref({ display, next: vi.fn() }) as never
    tab.location = { start: { cfi: 'previous-page' } } as Location
    await act(async () => {
      root.render(createElement(TocView, {}))
    })
    const label = host.querySelector<HTMLButtonElement>('[title="Chapter"]')!
    const expand = host.querySelector<HTMLButtonElement>('[aria-expanded]')!
    await act(async () => expand.click())
    expect(host.querySelector('[title="Child"]')).toBeTruthy()
    const mouse = (type: string, x = 10) =>
      label.dispatchEvent(
        new MouseEvent(type, { bubbles: true, clientX: x, detail: 1 }),
      )
    await act(async () => {
      mouse('pointerdown')
      mouse('pointermove', 55)
      mouse('pointerup')
      mouse('click')
      mouse('pointerdown')
      mouse('pointercancel')
      mouse('click')
      label.dispatchEvent(
        new WheelEvent('wheel', { bubbles: true, deltaY: 40 }),
      )
      mouse('pointerdown')
      mouse('pointerup')
      mouse('click')
    })
    expect(display).not.toHaveBeenCalled()
    await act(async () => label.click())
    expect(display).toHaveBeenCalledTimes(1)
    expect(display).toHaveBeenCalledWith('a.xhtml')
    expect(tab.tocReturn?.cfi).toBe('previous-page')
    await act(async () => {
      await tab.undoTocNavigation()
    })
    expect(display).toHaveBeenLastCalledWith('previous-page')
    expect(tab.tocReturn).toBeUndefined()
    let finish!: () => void
    display.mockReturnValueOnce(
      new Promise<void>((r) => {
        finish = r
      }),
    )
    await act(async () => {
      const slow = tab.displayNavItem('old', 'a.xhtml')
      tab.next()
      finish()
      await slow
    })
    expect(tab.tocReturn).toBeUndefined()
  } finally {
    act(() => root.unmount())
    reader.groups = []
    reader.focusedIndex = -1
    Element.prototype.scrollIntoView = original
    vi.unstubAllGlobals()
  }
})
