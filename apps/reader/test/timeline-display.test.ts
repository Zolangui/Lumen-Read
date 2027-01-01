// @vitest-environment jsdom
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act, Simulate } from 'react-dom/test-utils'
import { expect, it, vi } from 'vitest'

import { TimelineView } from '../src/components/viewlets/TimelineView'

let settings = { locale: 'pt-BR' }
let seconds = 61
vi.mock('../src/state', () => ({
  useSettings: () => [
    settings,
    (update: (prev: typeof settings) => typeof settings) => {
      settings = update(settings)
    },
  ],
}))
vi.mock('../src/db', () => ({
  isSupportedCanonicalProgressRecord: () => false,
}))
vi.mock('@flow/reader/models', () => ({ useReaderSnapshot: () => ({}) }))
vi.mock('@flow/reader/hooks', () => ({
  useTranslation: () => (key: string) => key,
  useAction: () => [undefined, vi.fn()],
  useReadingTrackerContext: () => ({
    stats: { sessions: [] },
    today: '2026-12-26',
    todaySeconds: seconds,
    currentStreak: 2,
  }),
}))

it('keeps minutes stable and lets readers hide and restore the timer', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  const root = createRoot(host)
  const render = () => act(() => root.render(createElement(TimelineView, {})))
  const choose = (mode: string) => {
    const select = host.querySelector('select')!
    select.value = mode
    act(() => Simulate.change(select))
    render()
  }
  try {
    render()
    expect(host.querySelector('.tabular-nums')?.textContent).toBe('1 min')
    seconds = 119
    render()
    expect(host.querySelector('.tabular-nums')?.textContent).toBe('1 min')
    choose('hidden')
    expect(host.textContent).not.toContain('1 min')
    expect(host.textContent).toContain('timeline.streak')
    choose('seconds')
    expect(host.textContent).toContain('1 min 59 s')
    expect(settings).toEqual({ locale: 'pt-BR', todayTimeDisplay: 'seconds' })
    choose('minutes')
    seconds = 120
    render()
    expect(host.querySelector('.tabular-nums')?.textContent).toBe('2 min')
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})
