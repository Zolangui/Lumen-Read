import { File as NodeFile } from 'node:buffer'
import { webcrypto } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { db } from '../src/db'
import { handleFiles } from '../src/file'
import {
  confirmBackupImport,
  importLocalBackup,
  showBackupImportError,
  showEpubImportError,
} from '../src/lib/backup-ui'
import { fileToEpub } from '../src/lib/epub-file'

vi.mock('../src/db', async () => {
  const actual = await vi.importActual<typeof import('../src/db')>('../src/db')
  return { ...actual, db: new actual.DB('lumen-file-import-test') }
})
vi.mock('../src/lib/epub-file', () => ({
  fileToEpub: vi.fn(),
  readBlob: vi.fn(),
}))
vi.mock('../src/lib/backup-ui', () => ({
  confirmBackupImport: vi.fn(),
  importLocalBackup: vi.fn(),
  showBackupImportError: vi.fn(),
  showEpubImportError: vi.fn(),
}))

const library = db!
const destroy = vi.fn()
function file(name: string, text: string, type = 'application/epub+zip') {
  return new NodeFile([text], name, { type }) as unknown as File
}

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto)
  vi.mocked(fileToEpub).mockImplementation(async (input) => {
    const text = await input.text()
    return {
      loaded: {
        metadata:
          text === 'broken'
            ? Promise.reject(new Error('Invalid EPUB'))
            : Promise.resolve({ title: text }),
      },
      coverUrl: async () => null,
      destroy,
    } as unknown as Awaited<ReturnType<typeof fileToEpub>>
  })
})

afterEach(async () => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  await library.books.clear()
  await library.files.clear()
  await library.covers.clear()
})

it('reuses a renamed EPUB and preserves progress, even for legacy files', async () => {
  const [original] = await handleFiles([file('book.epub', 'one')])
  await library.books.update(original.id, { cfi: 'chapter-2' })
  await library.files.update(original.id, { publicationRevision: undefined })
  const books = await handleFiles([
    file('new.epub', 'one'),
    file('book.epub', 'one'),
  ])
  expect(books).toMatchObject([{ id: original.id, cfi: 'chapter-2' }])
  expect(fileToEpub).toHaveBeenCalledTimes(1)
  expect(await library.books.count()).toBe(1)
})

it('keeps different bytes with identical names and sizes separate', async () => {
  const books = await handleFiles([
    file('A.epub', 'one'),
    file('a.epub', 'two'),
  ])
  expect(books.map((b) => b.name)).toEqual(['A.epub', 'a (2).epub'])
  expect(books[0].id).not.toBe(books[1].id)
  expect(await library.files.count()).toBe(2)
})

it('continues a batch after an invalid EPUB and reports failures together', async () => {
  const books = await handleFiles([
    file('bad.epub', 'broken'),
    file('other.txt', 'text', 'text/plain'),
    file('good.EPUB', 'valid', 'application/zip'),
  ])
  expect(books).toMatchObject([{ name: 'good.EPUB' }])
  expect(showEpubImportError).toHaveBeenCalledTimes(1)
  expect(showEpubImportError).toHaveBeenCalledWith(['bad.epub', 'other.txt'])
  expect(destroy).toHaveBeenCalledTimes(2)
  expect(confirmBackupImport).not.toHaveBeenCalled()
})

it('rolls back the book and its file if the final write fails', async () => {
  vi.spyOn(library.covers, 'put').mockRejectedValueOnce(
    new Error('Quota exceeded'),
  )
  expect(await handleFiles([file('a.epub', 'one')])).toEqual([])
  expect(await library.books.count()).toBe(0)
  expect(await library.files.count()).toBe(0)
  expect(showEpubImportError).toHaveBeenCalledWith(['a.epub'])
})

it('requires a single, confirmed ZIP for backup restoration', async () => {
  const zip = file('backup.zip', 'backup', 'application/zip')
  await handleFiles([zip, file('a.epub', 'one')])
  expect(showBackupImportError).toHaveBeenCalledOnce()
  expect(confirmBackupImport).not.toHaveBeenCalled()
  vi.mocked(confirmBackupImport)
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true)
  await handleFiles([zip])
  expect(importLocalBackup).not.toHaveBeenCalled()
  await handleFiles([zip])
  expect(importLocalBackup).toHaveBeenCalledWith(zip)
  expect(fileToEpub).not.toHaveBeenCalled()
})

it('reads the bundled Alice publications with and without a cover', async () => {
  const packages = resolve(__dirname, '../../../packages')
  const engineRequire = createRequire(
    resolve(packages, 'epub-engine/package.json'),
  )
  const { JSDOM } = engineRequire('jsdom')
  const { window } = new JSDOM()
  vi.stubGlobal('window', window)
  vi.stubGlobal('document', window.document)
  vi.stubGlobal('DOMParser', window.DOMParser)
  vi.stubGlobal('XMLSerializer', window.XMLSerializer)
  const parser = await vi.importActual<typeof import('../src/lib/epub-file')>(
    '../src/lib/epub-file',
  )
  vi.mocked(fileToEpub).mockImplementation(parser.fileToEpub)
  try {
    const input = ['alice.epub', 'alice_without_cover.epub'].map(
      (name) =>
        new NodeFile(
          [readFileSync(resolve(packages, 'epubjs/test/fixtures', name))],
          name,
        ) as unknown as File,
    )
    const books = await handleFiles([
      file('corrupt.epub', 'not a zip'),
      ...input,
    ])
    expect(showEpubImportError).toHaveBeenCalledWith(['corrupt.epub'])
    expect(books).toHaveLength(2)
    for (const book of books) expect(book.metadata.title).toMatch(/alice/i)
  } finally {
    window.close()
  }
})
