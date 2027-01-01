// @vitest-environment jsdom
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act, Simulate } from 'react-dom/test-utils'
import { expect, it, vi } from 'vitest'

import { TypographyView } from '../src/components/viewlets/TypographyView'

const tab = {
  id: 'book',
  book: {
    configuration: { typography: {} as Record<string, number | string> },
  },
  updateBook: vi.fn(({ configuration }) => {
    tab.book.configuration = configuration
  }),
}
const globalSettings = { verticalInset: 37 }
const setSettings = vi.fn()
vi.mock('../src/state', () => ({
  useSettings: () => [globalSettings, setSettings],
}))
vi.mock('../src/models', () => ({
  reader: {
    get focusedBookTab() {
      return tab
    },
  },
  useReaderSnapshot: () => ({ focusedBookTab: tab }),
}))
vi.mock('@flow/reader/hooks', () => ({
  useTranslation: () => (key: string) => key,
  useAction: () => [undefined, vi.fn()],
}))

it('accepts arbitrary frame values and resets one book preference to its inherited value', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  const root = createRoot(host)
  const render = () => act(() => root.render(createElement(TypographyView, {})))
  const change = (
    element: HTMLInputElement | HTMLSelectElement,
    value: string,
  ) => {
    act(() => {
      element.value = value
      Simulate.change(element)
    })
    render()
  }
  try {
    render()
    const select = host.querySelector<HTMLSelectElement>('#page-view')!
    change(select, 'always')
    expect(tab.book.configuration.typography.spread).toBe('always')
    const sliders = host.querySelectorAll<HTMLInputElement>('input[type=range]')
    expect(sliders).toHaveLength(2)
    change(sliders[0], '73')
    change(sliders[1], '23')
    expect(tab.book.configuration.typography.verticalInset).toBe(23)
    const number = host.querySelector<HTMLInputElement>(
      'input[type=number][aria-label="vertical_inset (px)"]',
    )!
    expect(number.value).toBe('23')
    change(number, '0')
    act(() => Simulate.blur(number))
    expect(sliders[1].value).toBe('0')
    expect(tab.book.configuration.typography).toMatchObject({
      contentWidthPercent: 73,
      verticalInset: 0,
    })
    act(() =>
      host
        .querySelector<HTMLButtonElement>(
          'button[aria-label$="vertical_inset"]',
        )!
        .click(),
    )
    render()
    expect(number.value).toBe('37')
    expect(tab.book.configuration.typography).not.toHaveProperty(
      'verticalInset',
    )
    expect(tab.book.configuration.typography.contentWidthPercent).toBe(73)
    expect(setSettings).not.toHaveBeenCalled()
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})

it('offers only working local faces and changes the book only on selection', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('queryLocalFonts', undefined)
  vi.stubGlobal(
    'FontFace',
    class {
      status = 'unloaded'
      constructor(_name: string, private source: string) {}
      async load() {
        if (!/local\("(Georgia|Rare Reader)"\)/.test(this.source))
          throw new Error('missing')
        this.status = 'loaded'
        return this
      }
    },
  )
  const host = document.createElement('div')
  const root = createRoot(host)
  const option = (name: string) =>
    host.querySelector<HTMLButtonElement>(
      '#reader-font-options [title="' + name + '"]',
    )
  try {
    act(() => root.render(createElement(TypographyView, {})))
    tab.updateBook.mockClear()
    await act(async () =>
      host.querySelector<HTMLButtonElement>('#font-family-select')!.click(),
    )
    expect(option('Georgia')).toBeTruthy()
    expect(option('Cambria')).toBeNull()
    const input = host.querySelector<HTMLInputElement>('#font-family-custom')!
    const testName = async (name: string) => {
      act(() => {
        input.value = name
        Simulate.change(input)
      })
      await act(async () => Simulate.keyDown(input, { key: 'Enter' }))
    }
    await testName('Unknown')
    expect(host.textContent).toContain('font_family_unavailable')
    await testName('Rare Reader')
    expect(tab.updateBook).not.toHaveBeenCalled()
    act(() => option('Rare Reader')!.click())
    expect(tab.book.configuration.typography.fontFamily).toBe('Rare Reader')
    expect(host.querySelector('#reader-font-picker')).toBeNull()
    expect(setSettings).not.toHaveBeenCalled()
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})
