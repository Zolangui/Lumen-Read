import clsx from 'clsx'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import useVirtual from 'react-cool-virtual'

import { useAction, useTranslation } from '@flow/reader/hooks'
import {
  preferredImageSource,
  resolvePublicationImageDisplaySource,
  type ImageSource,
  type SectionImageReference,
} from '@flow/reader/lib/image-index'
import {
  type ISectionSnapshot,
  reader,
  useReaderSnapshot,
} from '@flow/reader/models'

import { PaneViewProps } from '../base'

export const ImageView: React.FC<PaneViewProps> = () => {
  const { focusedBookTab } = useReaderSnapshot()
  const [action, setAction] = useAction()
  const t = useTranslation()
  const instanceId = focusedBookTab?.instanceId
  const ready = !!focusedBookTab?.sections
  const open = action === 'image'

  // Publishing a newly indexed chapter replaces the sections array. Only
  // changing panels or books should interrupt the scan.
  useEffect(() => {
    const tab = reader.focusedBookTab
    if (!open || !ready || !tab || tab.instanceId !== instanceId) return
    void tab.ensureImageIndex()
    return () => tab.pauseImageIndex()
  }, [open, ready, instanceId])

  const sections = useMemo(() => {
    const all = focusedBookTab?.sections as unknown as
      | readonly ISectionSnapshot[]
      | undefined
    return all?.filter((section) => section.images?.length) ?? []
  }, [focusedBookTab?.sections])
  const indexState = focusedBookTab?.imageIndexState ?? 'idle'

  return (
    <div className="flex h-full min-w-[220px] flex-col overflow-hidden bg-white dark:bg-gray-900">
      <div className="flex h-16 shrink-0 items-center border-b border-gray-200 p-4 dark:border-gray-700">
        <button
          onClick={() => setAction(undefined)}
          aria-label={t('image.header')}
          className="rounded p-2 text-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
        >
          <span className="material-symbols-outlined text-xl">image</span>
        </button>
        <h2 className="ml-2 font-semibold text-gray-800 dark:text-white">
          {t('image.header')}
        </h2>
      </div>
      {indexState === 'indexing' && (
        <div
          role="status"
          className="flex items-center justify-center gap-2 pt-3 text-sm text-gray-500 dark:text-gray-400"
        >
          <span className="material-symbols-outlined animate-spin text-lg">
            progress_activity
          </span>
          {t('image.indexing')}
        </div>
      )}
      {sections.length === 0 &&
        (indexState === 'ready' || indexState === 'failed') && (
          <div className="flex flex-1 items-center justify-center p-4 text-center text-sm text-gray-500 dark:text-gray-400">
            {t(indexState === 'failed' ? 'image.index_failed' : 'image.empty')}
          </div>
        )}
      {open && instanceId && sections.length > 0 && (
        <Gallery
          key={instanceId}
          sections={sections}
          bookInstanceId={instanceId}
        />
      )}
    </div>
  )
}

type GalleryRow =
  | { section: ISectionSnapshot }
  | { image: SectionImageReference; ordinal: number; count: number }

function previewHeight(width: number) {
  return Math.min(268, Math.max(120, Math.round(width * 0.8) - 12))
}

function Gallery({
  sections,
  bookInstanceId,
}: {
  sections: ISectionSnapshot[]
  bookInstanceId: string
}) {
  const t = useTranslation()
  const [expanded, setExpanded] = useState(new Set<number>())
  const choices = useRef(new Map<string, number>())
  const rows = useMemo(() => {
    const result: GalleryRow[] = []
    for (const section of sections) {
      result.push({ section })
      if (expanded.has(section.index)) {
        section.images?.forEach((image, ordinal, images) => {
          result.push({ image, ordinal, count: images.length })
        })
      }
    }
    return result
  }, [expanded, sections])

  // Estimate unseen rows, then measure each visible tile. Inline symbols
  // keep their own click targets without taking a full illustration's space.
  const { outerRef, innerRef, items } = useVirtual<HTMLDivElement>({
    itemCount: rows.length,
    overscanCount: 2,
    itemSize: (index, width) => {
      const row = rows[index]
      if (!row || 'section' in row) return 48
      return (
        previewHeight(width - 48) +
        12 +
        (row.image.alternatives?.length ? 32 : 0)
      )
    },
  })
  return (
    <div ref={outerRef} className="min-h-0 flex-1 overflow-y-auto">
      <div ref={innerRef} className="px-4">
        {items.map(({ index, size, width, measureRef }) => {
          const row = rows[index]
          if (!row) return null
          if ('image' in row) {
            const { image, ordinal, count } = row
            const id = `${image.spineIndex}:${ordinal}`
            return (
              <div key={id} ref={measureRef} className="pb-3 pl-4">
                <ImageTile
                  image={image}
                  estimatedHeight={
                    size - 12 - (image.alternatives?.length ? 32 : 0)
                  }
                  width={Math.max(1, width - 48)}
                  bookInstanceId={bookInstanceId}
                  label={`${t('image.header')} ${ordinal + 1}/${count}`}
                  choice={choices.current.get(id)}
                  remember={(value) => choices.current.set(id, value)}
                />
              </div>
            )
          }
          const { section } = row
          const active = expanded.has(section.index)
          const title = section.navitem?.label || t('image.untitled_section')
          return (
            <div
              key={section.index}
              ref={measureRef}
              style={{ height: 48 }}
              className="py-1"
            >
              <button
                type="button"
                aria-expanded={active}
                title={title}
                onClick={() =>
                  setExpanded((current) => {
                    const next = new Set(current)
                    if (!next.delete(section.index)) next.add(section.index)
                    return next
                  })
                }
                className={clsx(
                  'flex h-full w-full items-center gap-2 rounded-lg px-2 text-left text-sm font-medium',
                  active
                    ? 'bg-primary/10 text-primary'
                    : 'text-gray-900 hover:bg-gray-100 dark:text-gray-100 dark:hover:bg-gray-800',
                )}
              >
                <span aria-hidden className="material-symbols-outlined text-lg">
                  {active ? 'expand_more' : 'chevron_right'}
                </span>
                <span className="flex-1 truncate">{title}</span>
                <span className="rounded-full bg-gray-100 px-2 py-0.5 font-mono text-xs dark:bg-gray-800">
                  {section.images?.length}
                </span>
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function sourceLabel(candidate: ImageSource, index: number) {
  const size = candidate.width
    ? `${candidate.width} px`
    : candidate.density
    ? `${candidate.density}×`
    : ''
  return [index + 1, size, candidate.resourceHref?.split('/').pop()]
    .filter(Boolean)
    .join(' · ')
}

function ImageTile({
  image,
  estimatedHeight,
  width,
  bookInstanceId,
  label,
  choice,
  remember,
}: {
  image: SectionImageReference
  estimatedHeight: number
  width: number
  bookInstanceId: string
  label: string
  choice?: number
  remember: (index: number) => void
}) {
  const t = useTranslation()
  const candidates = useMemo(
    () => [image, ...(image.alternatives ?? [])],
    [image],
  )
  const [chosen, setChosen] = useState(choice)
  const [broken, setBroken] = useState<number[]>([])
  const preferred = preferredImageSource(
    candidates,
    width,
    window.devicePixelRatio || 1,
  )
  const index =
    chosen ??
    (broken.includes(preferred)
      ? candidates.findIndex((_, i) => !broken.includes(i))
      : preferred)
  const candidate = candidates[index]
  const [loaded, setLoaded] = useState<{
    source: ImageSource
    url: string
    height?: number
  }>()
  const failed = !candidate || broken.includes(index)
  const url = loaded?.source === candidate ? loaded?.url : undefined
  const height =
    url && loaded?.height
      ? Math.min(previewHeight(width), Math.max(44, loaded.height + 12))
      : Math.max(44, estimatedHeight)

  useEffect(() => {
    const tab = reader.focusedBookTab
    const epub = tab?.epub
    if (failed || !candidate || !epub || tab.instanceId !== bookInstanceId)
      return
    let current = true
    void resolvePublicationImageDisplaySource(
      candidate,
      epub.resources,
      (href) => epub.resolve(href, false),
    ).then((resolved) => {
      if (!current) return
      if (resolved) setLoaded({ source: candidate, url: resolved })
      else setBroken((previous) => [...previous, index])
    })
    return () => {
      current = false
    }
  }, [bookInstanceId, candidate, failed, index])

  return (
    <div className="flex min-w-0 flex-col">
      <button
        type="button"
        aria-label={image.alt || label}
        style={{ height }}
        className="flex items-center justify-center overflow-hidden rounded-md border border-gray-200 text-xs text-gray-500 hover:shadow-md dark:border-gray-700 dark:text-gray-400"
        onClick={() => {
          const tab = reader.focusedBookTab
          if (tab?.instanceId === bookInstanceId) tab.display(image.cfi)
        }}
      >
        {failed ? (
          <span className="truncate">
            {image.alt ?? image.resourceHref ?? label}
          </span>
        ) : url ? (
          <img
            key={index}
            className="max-h-full max-w-full object-scale-down"
            src={url}
            decoding="async"
            alt={image.alt ?? image.resourceHref ?? ''}
            onLoad={(event) => {
              const height = event.currentTarget.naturalHeight
              setLoaded((state) =>
                state?.source === candidate && state?.url === url
                  ? { ...state, height }
                  : state,
              )
            }}
            onError={() => setBroken((previous) => [...previous, index])}
          />
        ) : (
          <span className="material-symbols-outlined animate-spin text-lg">
            progress_activity
          </span>
        )}
      </button>
      {candidates.length > 1 && (
        <select
          aria-label={t('image.version')}
          className="mt-1 h-7 w-full rounded border bg-transparent px-1 text-xs dark:border-gray-700 dark:bg-gray-900"
          value={Math.max(index, 0)}
          onChange={(event) => {
            const value = Number(event.target.value)
            setChosen(value)
            remember(value)
            setBroken([])
          }}
        >
          {candidates.map((source, i) => (
            <option key={i} value={i}>
              {sourceLabel(source, i)}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}
