// @vitest-environment jsdom
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { expect, it, vi } from 'vitest'

import { NewReaderLayout } from '../src/components/NewReaderLayout'

let zen = false
vi.mock('../src/state', () => ({ useZenMode: () => [zen] }))

it('reveals controls from either edge without replacing the book', () => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  const root = createRoot(host)
  const render = () =>
    act(() => {
      root.render(
        createElement(NewReaderLayout, {
          header: 'header',
          footer: 'footer',
          children: createElement('iframe'),
        }),
      )
    })
  try {
    render()
    const book = host.querySelector('iframe')
    expect(book).toBeTruthy()
    expect(host.querySelector('[data-immersive]')).toBeNull()
    zen = true
    render()
    const pane = host.querySelector('[data-immersive]')!
    const edges = pane.querySelectorAll('[aria-hidden="true"]')
    expect(edges).toHaveLength(2)
    for (const [index, event] of ['pointermove', 'pointerdown'].entries()) {
      act(() => {
        edges[index]!.dispatchEvent(new Event(event, { bubbles: true }))
      })
      expect(pane.hasAttribute('data-revealed')).toBe(true)
      act(() => {
        vi.advanceTimersByTime(3100)
      })
      expect(pane.hasAttribute('data-revealed')).toBe(false)
      expect(host.querySelector('iframe')).toBe(book)
    }
    zen = false
    render()
    expect(host.querySelector('[data-immersive]')).toBeNull()
    expect(host.querySelector('iframe')).toBe(book)
  } finally {
    act(() => root.unmount())
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})
