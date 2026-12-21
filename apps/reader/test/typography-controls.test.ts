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
const globalSettings = { columnGap: 37 }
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
    expect(sliders).toHaveLength(3)
    change(sliders[0], '73')
    change(sliders[1], '23')
    const number = host.querySelector<HTMLInputElement>(
      'input[type=number][aria-label="column_gap (px)"]',
    )!
    expect(number.value).toBe('37')
    change(number, '0')
    act(() => Simulate.blur(number))
    expect(sliders[2].value).toBe('0')
    expect(tab.book.configuration.typography).toMatchObject({
      lineLength: 73,
      verticalInset: 23,
      columnGap: 0,
    })
    act(() =>
      host
        .querySelector<HTMLButtonElement>('button[aria-label$="column_gap"]')!
        .click(),
    )
    render()
    expect(number.value).toBe('37')
    expect(tab.book.configuration.typography).not.toHaveProperty('columnGap')
    expect(tab.book.configuration.typography.lineLength).toBe(73)
    expect(setSettings).not.toHaveBeenCalled()
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})
