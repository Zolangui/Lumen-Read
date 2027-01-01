// @vitest-environment jsdom

import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  CANONICAL_MODEL_VERSION,
  PROGRESS_METRIC_ALGORITHM_ID,
  PROGRESS_METRIC_ALGORITHM_VERSION,
} from '@flow/epubjs'

import type { CanonicalProgressRecord } from '../src/db'
import {
  type ReadingTrackerValue,
  useReadingTracker,
} from '../src/hooks/useReadingTracker'
import { reader, useReaderSnapshot } from '../src/models'

vi.mock('../src/models', () => ({
  reader: {},
  useReaderSnapshot: vi.fn(),
}))

const tab = {
  book: {
    id: 'book',
    canonicalProgress: undefined as CanonicalProgressRecord | undefined,
  },
  instanceId: 'tab',
  subscribeCanonicalProgress: vi.fn(
    (_listener: (progress: CanonicalProgressRecord) => void) => () => {},
  ),
}

function publishProgress(completedUnits: number) {
  const progress: CanonicalProgressRecord = {
    schemaVersion: 1,
    position: {
      kind: 'text',
      canonicalModelVersion: CANONICAL_MODEL_VERSION,
      spineIndex: 0,
      resourceHref: 'chapter.xhtml',
      segmentId: 'paragraph',
      cfi: `epubcfi(/6/2!/4/2/1:${completedUnits})`,
      codePointOffset: completedUnits,
      domUtf16Offset: completedUnits,
      isCodePointBoundary: true,
    },
    metric: {
      algorithmId: PROGRESS_METRIC_ALGORITHM_ID,
      algorithmVersion: PROGRESS_METRIC_ALGORITHM_VERSION,
      completedUnits,
      totalUnits: 100_000,
    },
    updatedAt: Date.now(),
  }
  tab.book.canonicalProgress = progress
  const listener = tab.subscribeCanonicalProgress.mock.lastCall?.[0]
  if (listener) act(() => listener(progress))
}

let root: Root
let result: ReadingTrackerValue
let visibility: DocumentVisibilityState
let focused: boolean

let display: 'seconds' | 'minutes' | 'hidden'
const rendered = vi.fn()
function Probe() {
  rendered()
  result = useReadingTracker(display)
  return null
}

function renderReader(bookOpen = true) {
  const bookTab = bookOpen ? tab : undefined
  Object.assign(reader, { focusedBookTab: bookTab })
  vi.mocked(useReaderSnapshot).mockReturnValue({
    focusedBookTab: bookTab,
    focusedIndex: 0,
    groups: [{ id: 'group' }],
  } as ReturnType<typeof useReaderSnapshot>)
  act(() => root.render(createElement(Probe)))
}

function advance(seconds: number) {
  act(() => vi.advanceTimersByTime(seconds * 1000))
}

function changeVisibility(state: DocumentVisibilityState) {
  visibility = state
  act(() => document.dispatchEvent(new Event('visibilitychange')))
}

function changeFocus(state: boolean) {
  focused = state
  act(() => window.dispatchEvent(new Event(state ? 'focus' : 'blur')))
}

describe('reading statistics lifecycle', () => {
  beforeEach(() => {
    display = 'seconds'
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 19, 12))
    tab.book.canonicalProgress = undefined
    tab.subscribeCanonicalProgress.mockClear()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    visibility = 'visible'
    focused = true
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(
      () => visibility,
    )
    vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
    window.localStorage.clear()
    root = createRoot(document.createElement('div'))
  })

  afterEach(() => {
    act(() => root.unmount())
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('stops ticking while hidden and restores the exact duration without splitting the session', () => {
    display = 'hidden'
    renderReader()
    advance(2)
    expect(result.currentStreak).toBe(1)
    rendered.mockClear()
    advance(75)
    expect(rendered).not.toHaveBeenCalled()
    display = 'seconds'
    renderReader()
    expect(result.todaySeconds).toBe(77)
    expect(result.stats.sessions).toHaveLength(0)
    changeFocus(false)
    expect(result.stats.sessions).toMatchObject([{ duration: 77 / 60 }])
  })

  it('refreshes at minute boundaries including previously recorded seconds', () => {
    display = 'minutes'
    renderReader()
    advance(17)
    changeFocus(false)
    changeFocus(true)
    advance(2)
    rendered.mockClear()
    advance(40)
    expect(rendered).not.toHaveBeenCalled()
    advance(1)
    expect(result.todayTime).toBe(1)
  })

  it('counts six minutes on one page without interaction', () => {
    renderReader()
    advance(360)

    expect(result.todayTime).toBe(6)
    changeVisibility('hidden')
    expect(result.stats.sessions).toMatchObject([{ duration: 6 }])
  })

  it('requires focus when mounting or when the tab becomes visible', () => {
    focused = false
    renderReader()
    advance(90)
    expect(result.todayTime).toBe(0)
    changeVisibility('hidden')
    advance(90)
    changeVisibility('visible')
    advance(90)
    expect(result.todayTime).toBe(0)

    changeFocus(true)
    advance(60)
    expect(result.todayTime).toBe(1)
  })

  it('keeps partial minutes when leaving and returning to the reader', () => {
    renderReader()
    advance(35)
    changeVisibility('hidden')
    act(() => window.dispatchEvent(new Event('pagehide')))
    advance(120)

    changeVisibility('visible')
    act(() => window.dispatchEvent(new Event('pageshow')))
    advance(35)
    renderReader(false)
    advance(120)

    expect(result.todayTime).toBe(1)
    expect(result.stats.sessions).toHaveLength(1)
    expect(result.stats.sessions[0]).toHaveProperty('duration', 70 / 60)
  })

  it('pauses on blur and resumes without counting the time away', () => {
    renderReader()
    advance(45)
    changeFocus(false)
    advance(120)
    changeFocus(true)
    advance(20)
    changeVisibility('hidden')

    expect(result.todayTime).toBe(1)
    expect(result.stats.sessions[0]).toHaveProperty('duration', 65 / 60)
  })

  it('rolls over at local midnight even with the clock hidden', () => {
    vi.setSystemTime(new Date(2026, 10, 19, 23, 59, 50))
    display = 'hidden'
    renderReader()
    advance(20)
    expect(result.today).toBe('2026-11-20')
    expect(result.stats.sessions).toMatchObject([
      { date: '2026-11-19', duration: 10 / 60 },
    ])
    display = 'seconds'
    renderReader()
    expect(result.todaySeconds).toBe(10)
  })

  it('splits a session on a hide event just after local midnight', () => {
    vi.setSystemTime(new Date(2026, 10, 19, 23, 59, 50))
    renderReader()
    // A lifecycle event may arrive before a delayed timer gets a chance to run.
    vi.setSystemTime(new Date(2026, 10, 20, 0, 0, 10))
    changeVisibility('hidden')

    expect(result.today).toBe('2026-11-20')
    expect(result.stats.sessions).toMatchObject([
      { date: '2026-11-19', duration: 10 / 60 },
      { date: '2026-11-20', duration: 10 / 60 },
    ])
  })

  it('preserves both sides of the switch to canonical tracking and ignores hidden relocations', () => {
    renderReader()
    advance(35)
    publishProgress(100)
    advance(10)
    publishProgress(1900)
    changeVisibility('hidden')
    advance(120)
    publishProgress(80_000)

    changeVisibility('visible')
    advance(5)
    publishProgress(81_800)
    advance(15)

    expect(result.todayTime).toBe(1)
    changeVisibility('hidden')
    expect(result.stats.sessions).toMatchObject([
      { duration: 35 / 60, pagesRead: 0 },
      { schemaVersion: 2, durationSeconds: 10, unitsRead: 1800 },
      { schemaVersion: 2, durationSeconds: 20, unitsRead: 1800 },
    ])
  })

  it('shows the current day in the streak during reading and expires it while in the library', () => {
    renderReader()
    advance(5)
    expect(result.todaySeconds).toBe(5)
    expect(result.currentStreak).toBe(1)
    renderReader(false)
    expect(result.todaySeconds).toBe(5)
    expect(result.currentStreak).toBe(1)

    advance(48 * 60 * 60)
    expect(result.today).toBe('2026-11-21')
    expect(result.currentStreak).toBe(0)
    expect(result.stats.sessions).toHaveLength(1)
  })
})
