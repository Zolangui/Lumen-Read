// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'

import { BookTab } from '../src/models/reader'

vi.mock('../src/file', () => ({}))
vi.mock('../src/db', () => ({}))

it('pauses an in-flight scan and resumes at the first unpublished chapter', async () => {
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const markup = '<img src="image.png">'
  const sections = [0, 1, 2].map((index) => ({
    index,
    href: index + '.html',
    loadSourceText: vi.fn(async () => markup),
    parseSource: (source: string) =>
      new DOMParser().parseFromString(source, 'text/html'),
    createSourceElementLocator: () => () => 'location-' + index,
  }))
  sections[1]!.loadSourceText.mockImplementationOnce(async () => {
    await pending
    return markup
  })
  const tab = new BookTab({ id: 'gallery', name: 'gallery' } as never)
  Object.assign(tab, {
    sections,
    epub: {
      resources: { assets: [{ href: 'image.png', type: 'image/png' }] },
      resolve: (href: string) => '/' + href,
      load: vi.fn(),
      destroy: vi.fn(),
    },
  })
  const first = tab.ensureImageIndex()
  await vi.waitFor(() =>
    expect(sections[1]!.loadSourceText).toHaveBeenCalledTimes(1),
  )
  tab.pauseImageIndex()
  expect(tab.imageIndexState).toBe('idle')
  expect(sections[2]!.loadSourceText).not.toHaveBeenCalled()
  const second = tab.ensureImageIndex()
  release()
  await Promise.all([first, second])
  await tab.ensureImageIndex()
  expect(tab.imageIndexState).toBe('ready')
  expect(sections.map((s) => s.loadSourceText.mock.calls.length)).toEqual([
    1, 2, 1,
  ])
  expect(tab.sections?.map((s) => s.images?.[0]?.cfi)).toEqual([
    'location-0',
    'location-1',
    'location-2',
  ])
  tab.destroy()
})
