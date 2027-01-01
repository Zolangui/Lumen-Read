// @vitest-environment jsdom
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { expect, it, vi } from 'vitest'

import { ImageView } from '../src/components/viewlets/ImageView'

vi.mock('@flow/reader/hooks', () => ({
  useAction: () => ['image', vi.fn()],
  useTranslation: () => (key: string) => key,
}))
vi.mock('@flow/reader/models', () => ({
  reader: {
    get focusedBookTab() {
      return tab
    },
  },
  useReaderSnapshot: () => ({ focusedBookTab: tab }),
}))

const images = Array.from({ length: 120 }, (_, i) => ({
  cfi: 'location-' + i,
  alt: 'figure-' + i,
  source: 'plate.svg',
  resourceHref: 'plate.svg',
  assetIndex: 0,
  spineIndex: 0,
}))
const createUrl = vi.fn(async () => 'blob:test')
const tab = {
  instanceId: 'book',
  imageIndexState: 'ready',
  epub: {
    resources: {
      assets: [{ href: 'plate.svg' }],
      replacementUrls: [],
      createUrl,
    },
    resolve: (href: string) => href,
  },
  sections: [{ index: 0, images, navitem: { label: 'Figures' } }],
  ensureImageIndex: vi.fn(),
  pauseImageIndex: vi.fn(),
  display: vi.fn(),
}

it('keeps every placement reachable while resolving only nearby rows', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private notify: ResizeObserverCallback) {}
      observe(target: Element) {
        this.notify(
          [
            {
              target,
              contentRect: { width: 248, height: 480 },
            } as ResizeObserverEntry,
          ],
          this as unknown as ResizeObserver,
        )
      }
      disconnect() {}
    },
  )
  const host = document.createElement('div')
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(createElement(ImageView, { name: 'image', title: 'Images' })),
    )
    const chapter = host.querySelector<HTMLButtonElement>(
      'button[aria-expanded]',
    )!
    expect(chapter.textContent).toContain('120')
    expect(createUrl).not.toHaveBeenCalled()
    await act(async () => chapter.click())
    expect(host.querySelector('img')?.alt).toBe('figure-0')
    const symbol = host.querySelector<HTMLImageElement>('img[alt="figure-0"]')!
    const illustration = host.querySelector<HTMLImageElement>(
      'img[alt="figure-1"]',
    )!
    Object.defineProperty(symbol, 'naturalHeight', { value: 18 })
    Object.defineProperty(illustration, 'naturalHeight', { value: 500 })
    await act(async () => {
      symbol.dispatchEvent(new Event('load'))
      illustration.dispatchEvent(new Event('load'))
    })
    expect(symbol.classList.contains('object-scale-down')).toBe(true)
    expect(symbol.classList.contains('w-full')).toBe(false)
    expect(symbol.parentElement?.style.height).toBe('44px')
    expect(illustration.parentElement?.style.height).toBe('148px')
    symbol.click()
    expect(tab.display).toHaveBeenCalledWith('location-0')
    expect(createUrl.mock.calls.length).toBeLessThan(12)
    const list = host.querySelector<HTMLDivElement>('.overflow-y-auto')!
    const scroll = (offset: number) =>
      act(async () => {
        list.scrollTop = offset
        list.dispatchEvent(new Event('scroll'))
      })
    const itemHeight = parseFloat(
      (list.firstElementChild as HTMLElement).style.height,
    )
    await scroll(itemHeight - 480)
    const last = host.querySelector<HTMLImageElement>('img[alt="figure-119"]')
    expect(last).not.toBeNull()
    expect(host.querySelector('img[alt="figure-0"]')).toBeNull()
    last!.click()
    expect(tab.display).toHaveBeenCalledWith('location-119')
    await scroll(0)
    expect(host.querySelector('img')?.alt).toBe('figure-0')
    expect(createUrl.mock.calls.length).toBeLessThan(images.length)
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
  expect(tab.pauseImageIndex).toHaveBeenCalledTimes(1)
})
