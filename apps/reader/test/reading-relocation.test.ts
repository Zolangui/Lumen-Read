// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'

import { db } from '../src/db'
import { fileToEpub } from '../src/file'
import { BookTab } from '../src/models/reader'

vi.mock('../src/file', () => ({ fileToEpub: vi.fn() }))
vi.mock('../src/db', () => ({
  db: {
    files: { get: async () => ({ file: {} }) },
    books: { update: vi.fn() },
  },
  isRestoreLocationRecord: (value: unknown) => Boolean(value),
  isSupportedCanonicalProgressRecord: (value: unknown) => Boolean(value),
}))

async function setup() {
  vi.clearAllMocks()
  type Handler = (location: { start: { cfi: string; href: string } }) => void
  const handlers: Record<string, Handler> = {}
  const resolvePosition = vi.fn((cfi: string): unknown => ({
    cfi,
    spineIndex: 0,
    kind: 'text',
    segmentId: cfi,
  }))
  const epub = {
    loaded: { spine: new Promise(() => {}) },
    canonicalLocations: { resolvePosition },
    renderTo: () => ({
      themes: { default: vi.fn() },
      hooks: { render: { register: vi.fn() } },
      on: (name: string, callback: Handler) => {
        handlers[name] = callback
      },
    }),
    destroy: vi.fn(),
  }
  vi.mocked(fileToEpub).mockResolvedValue(epub as never)
  const tab = new BookTab({ id: 'book', name: 'test' } as never)
  await tab.render(document.createElement('div'))
  tab.setActive(true)
  Object.assign(tab, {
    canonicalIndexState: 'ready',
    linearSections: new Set([0]),
    canonicalMetric: {
      snapshotAt: () => ({ totalUnits: 100, completedUnits: 30 }),
    },
  })
  const notify = vi.fn()
  tab.subscribeCanonicalProgress(notify)
  const move = (cfi: string) =>
    handlers.relocated!({ start: { cfi, href: 'a.xhtml' } })
  return {
    tab,
    move,
    resolvePosition,
    notify,
    update: vi.mocked(db!.books.update),
  }
}

it('commits restore and progress together and keeps only the current location', async () => {
  const { tab, move, notify, update } = await setup()
  move('first')
  expect(update).toHaveBeenCalledTimes(1)
  expect(update).toHaveBeenCalledWith(
    'book',
    expect.objectContaining({
      cfi: 'first',
      restoreLocation: expect.objectContaining({ cfi: 'first' }),
      percentage: 0.3,
      canonicalProgress: expect.objectContaining({
        position: expect.objectContaining({ cfi: 'first' }),
      }),
    }),
  )
  move('first')
  expect(update).toHaveBeenCalledTimes(1)
  tab.showPrevLocation()
  move('second')
  expect(tab.location?.start.cfi).toBe('second')
  expect(tab.locationToReturn?.start.cfi).toBe('first')
  expect(tab).not.toHaveProperty('timeline')
  expect(notify).toHaveBeenCalledTimes(2)
  tab.destroy()
})

it('saves before I/O and ignores late progress after another page or tab close', async () => {
  const { tab, move, resolvePosition, notify, update } = await setup()
  let finish!: (value: unknown) => void
  const pending = new Promise((resolve) => {
    finish = resolve
  })
  resolvePosition.mockReturnValueOnce(pending)
  move('cold')
  expect(update).toHaveBeenCalledWith(
    'book',
    expect.objectContaining({ cfi: 'cold' }),
  )
  move('newer')
  finish({ spineIndex: 0, cfi: 'cold' })
  await pending
  expect(update).toHaveBeenCalledTimes(2)
  expect(tab.book.cfi).toBe('newer')
  expect(notify).toHaveBeenCalledTimes(1)
  resolvePosition.mockReturnValueOnce(
    Promise.resolve({ spineIndex: 0, cfi: 'last' }),
  )
  move('last')
  tab.destroy()
  await Promise.resolve()
  expect(tab.book.cfi).toBe('last')
  expect(update).toHaveBeenCalledTimes(3)
})

it('keeps the point on a failed lookup and excludes hidden relocations', async () => {
  const { tab, move, resolvePosition, update } = await setup()
  tab.setActive(false)
  move('hidden')
  expect(update).not.toHaveBeenCalled()
  tab.setActive(true)
  resolvePosition.mockImplementationOnce(() => {
    throw new DOMException('cancelled', 'AbortError')
  })
  move('visible')
  expect(tab.book.restoreLocation?.cfi).toBe('visible')
  expect(update).toHaveBeenCalledTimes(1)
  tab.destroy()
})

it('preserves the restore point without a canonical match', async () => {
  const { move, resolvePosition, update, notify, tab } = await setup()
  resolvePosition
    .mockReturnValueOnce(undefined)
    .mockReturnValueOnce({ spineIndex: 1 })
  move('missing')
  move('non-linear')
  expect(update).toHaveBeenCalledTimes(2)
  expect(tab.book.restoreLocation?.cfi).toBe('non-linear')
  expect(notify).not.toHaveBeenCalled()
  tab.destroy()
})
