import { v4 as uuidv4 } from 'uuid'

import type { Book } from '@flow/epubjs'

import { BackupError } from './backup'
import {
  BookRecord,
  db,
  isCacheableLocalFileRevision,
  localFileRecordRevision,
  localFileRevision,
} from './db'
import {
  confirmBackupImport,
  importLocalBackup,
  showBackupImportError,
  showEpubImportError,
} from './lib/backup-ui'
import { fileToEpub, readBlob } from './lib/epub-file'
import { mapExtToMimes } from './mime'

export { fileToEpub, readBlob } from './lib/epub-file'

export async function handleFiles(files: Iterable<File>) {
  const selected = Array.from(files)
  // Some platforms report EPUB containers as application/zip.
  const isBackup = (file: File) =>
    /\.zip$/i.test(file.name) ||
    (!/\.epub$/i.test(file.name) && mapExtToMimes['.zip'].includes(file.type))

  if (selected.some(isBackup)) {
    if (selected.length !== 1) {
      showBackupImportError(new BackupError('invalid'))
    } else if (confirmBackupImport()) {
      try {
        await importLocalBackup(selected[0])
      } catch (error) {
        showBackupImportError(error)
      }
    }
    return []
  }

  const imported = new Map<string, BookRecord>()
  const failed: string[] = []
  for (const file of selected) {
    if (
      !/\.epub$/i.test(file.name) &&
      !mapExtToMimes['.epub'].includes(file.type)
    ) {
      failed.push(file.name)
      continue
    }
    try {
      const book = await addBook(file)
      imported.set(book.id, book)
    } catch {
      failed.push(file.name)
    }
  }
  if (failed.length) showEpubImportError(failed)
  return [...imported.values()]
}

// Size narrows the search using the existing index. Only a matching file
// revision is evidence that it's safe to reuse progress and annotations.
async function existingBook(file: File, revision: string) {
  if (!db || !isCacheableLocalFileRevision(revision)) return
  const candidates = await db.books.where('size').equals(file.size).toArray()
  for (const book of candidates) {
    const stored = await db.files.get(book.id)
    if (stored && (await localFileRecordRevision(stored)) === revision) {
      return book
    }
  }
}

// Observe the engine's promises together so a corrupt archive produces one
// handled failure. Book.ready covers metadata but excludes the page list.
async function importMetadata(epub: Book) {
  const [metadata] = await Promise.all([
    epub.loaded.metadata,
    epub.opened,
    epub.ready,
    epub.loaded.pageList,
  ])
  return metadata
}

export async function addBook(file: File) {
  const revision = await localFileRevision(file)
  const existing = await existingBook(file, revision)
  if (existing) return existing

  const epub = await fileToEpub(file)
  try {
    const metadata = await importMetadata(epub)
    const book: BookRecord = {
      id: uuidv4(),
      name: file.name || `${metadata.title}.epub`,
      size: file.size,
      metadata,
      createdAt: Date.now(),
      annotations: [],
    }
    await persistFile(book.id, file, epub, revision, book)
    return book
  } finally {
    epub.destroy()
  }
}

export async function addFile(id: string, file: File) {
  const epub = await fileToEpub(file)
  try {
    await importMetadata(epub)
    await persistFile(id, file, epub, await localFileRevision(file))
  } finally {
    epub.destroy()
  }
}

async function persistFile(
  id: string,
  file: File,
  epub: Book,
  revision: string,
  book?: BookRecord,
) {
  if (!db) throw new Error('Library unavailable')
  // Finish non-IndexedDB work before starting the transaction.
  const cover = await readCover(epub).catch(() => null)
  const library = db
  await library.transaction(
    'rw',
    library.books,
    library.files,
    library.covers,
    async () => {
      if (book) {
        // Dropbox and the tab list still use names. Keep them unambiguous.
        const stem = book.name.replace(/\.epub$/i, '')
        let suffix = 2
        while (
          await library.books.where('name').equalsIgnoreCase(book.name).count()
        ) {
          book.name = `${stem} (${suffix++}).epub`
        }
        await library.books.add(book)
      }
      await library.files.add({
        id,
        file,
        ...(isCacheableLocalFileRevision(revision)
          ? { publicationRevision: revision }
          : {}),
      })
      await library.covers.put({ id, cover })
    },
  )
}

async function readCover(openedBook: Book) {
  let manualCoverUrl: string | undefined
  try {
    let url = await openedBook.coverUrl()

    // Fallback: Try to find cover manually if epub.js fails
    if (!url && (openedBook.archive as any)?.zip) {
      console.warn('epub.coverUrl() failed, attempting manual fallback...')
      const zip = (openedBook.archive as any).zip
      const files = Object.keys(zip.files)
      // Common cover filenames
      const coverCandidates = [
        'cover.jpg',
        'cover.jpeg',
        'cover.png',
        'OEBPS/cover.jpg',
        'OPS/cover.jpg',
      ]

      // 1. Try exact candidates
      let match = coverCandidates.find((c) => files.includes(c))

      // 2. Try fuzzy match for "cover" + image extension
      if (!match) {
        match = files.find(
          (f) =>
            f.toLowerCase().includes('cover') && /\.(jpg|jpeg|png)$/i.test(f),
        )
      }

      if (match) {
        console.log(`Found cover via fallback: ${match}`)
        const coverFile = zip.file(match)
        if (coverFile) {
          const blob = await coverFile.async('blob')
          manualCoverUrl = URL.createObjectURL(blob)
          url = manualCoverUrl
        }
      }
    }

    return url && (await toDataUrl(url))
  } finally {
    if (manualCoverUrl) URL.revokeObjectURL(manualCoverUrl)
  }
}

async function toDataUrl(url: string) {
  const res = await fetch(url)
  const buffer = await res.blob()
  return readBlob((r) => r.readAsDataURL(buffer))
}

export async function fetchBook(url: string) {
  const filename = decodeURIComponent(/\/([^/]*\.epub)$/i.exec(url)?.[1] ?? '')
  const books = await db?.books.toArray()
  const book = books?.find((b) => b.name === filename)

  return (
    book ??
    fetch(url)
      .then((res) => res.blob())
      .then((blob) => addBook(new File([blob], filename)))
  )
}
