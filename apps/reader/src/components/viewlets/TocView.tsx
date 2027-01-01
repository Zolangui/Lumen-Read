import clsx from 'clsx'
import React, { memo, useEffect, useMemo, useRef } from 'react'

import { useAction, useMobile, useTranslation } from '@flow/reader/hooks'
import {
  type BookTab,
  flatTree,
  INavItemSnapshot,
  reader,
  useReaderSnapshot,
} from '@flow/reader/models'

import { PaneViewProps } from '../base'

const EMPTY_OBJECT = {}
// Keep a manual scroll position only for the lifetime of its open book tab.
const scrollPositions = new WeakMap<BookTab, { id?: string; top: number }>()

// Observe gestures on the panel, not on each row. Never delay an ordinary
// click or intercept native scrolling, keyboard or assistive activation.
function useTocGestures() {
  const pointer = useRef<{
    x: number
    y: number
    top: number
    cancelled: boolean
  }>()
  const lastScroll = useRef(-Infinity)
  const moving = useRef(false)
  function moved(event: React.PointerEvent<HTMLDivElement>) {
    const start = pointer.current
    if (!start) return
    if (
      Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6 ||
      Math.abs(event.currentTarget.scrollTop - start.top) > 3
    ) {
      start.cancelled = true
    }
  }
  return {
    onWheelCapture() {
      moving.current = true
      lastScroll.current = performance.now()
      if (pointer.current) pointer.current.cancelled = true
    },
    onScrollCapture() {
      const now = performance.now()
      if (moving.current && now - lastScroll.current < 200)
        lastScroll.current = now
    },
    onPointerDownCapture(event: React.PointerEvent<HTMLDivElement>) {
      moving.current = false
      pointer.current = {
        x: event.clientX,
        y: event.clientY,
        top: event.currentTarget.scrollTop,
        cancelled: performance.now() - lastScroll.current < 120,
      }
    },
    onPointerMoveCapture: moved,
    onPointerUpCapture: moved,
    onPointerCancelCapture() {
      moving.current = true
      lastScroll.current = performance.now()
      if (pointer.current) pointer.current.cancelled = true
    },
    onClickCapture(event: React.MouseEvent<HTMLDivElement>) {
      if (event.detail > 0 && pointer.current?.cancelled) {
        event.preventDefault()
        event.stopPropagation()
      }
      pointer.current = undefined
    },
  }
}

export const TocView: React.FC<PaneViewProps> = () => {
  return (
    <div className="h-full w-full overflow-hidden bg-white dark:bg-gray-900">
      <div className="flex h-full min-w-[220px] flex-col">
        <TocPane />
      </div>
    </div>
  )
}

const TocPane: React.FC = () => {
  const { focusedBookTab } = useReaderSnapshot()
  const [, setAction] = useAction()
  const mobile = useMobile()
  const gestures = useTocGestures()
  const t = useTranslation()
  const toc = focusedBookTab?.nav?.toc as INavItemSnapshot[] | undefined
  const expandedState = focusedBookTab?.tocExpandedState ?? EMPTY_OBJECT
  const rows = useMemo(
    () => toc?.flatMap((i) => flatTree(i, 1, expandedState)),
    [toc, expandedState],
  )
  const activeId = focusedBookTab?.currentNavItem?.id
  const tabId = focusedBookTab?.instanceId
  const panel = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const activeIndex = rows?.findIndex((row) => row.id === activeId) ?? -1

  useEffect(() => {
    const tab = reader.focusedBookTab
    if (activeId && tab && tab.instanceId === tabId) tab.revealCurrentNavItem()
  }, [activeId, tabId])

  useEffect(() => {
    const tab = reader.focusedBookTab
    if (!tab || tab.instanceId !== tabId || !panel.current) return
    const saved = scrollPositions.get(tab)
    if (saved && saved.id === activeId) {
      panel.current.scrollTop = saved.top
      return
    }
    scrollPositions.delete(tab)
    if (activeIndex < 0) return
    list.current?.children[activeIndex]?.scrollIntoView({ block: 'nearest' })
  }, [activeId, activeIndex, tabId])

  const bookTitle =
    focusedBookTab?.book?.metadata?.title ||
    focusedBookTab?.book?.name ||
    t('toc.header')

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Header */}
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-gray-200 p-4 dark:border-gray-700">
        <div className="flex min-w-0 items-center">
          <button
            onClick={() => setAction(undefined)}
            className="rounded p-2 text-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
          >
            <span className="material-symbols-outlined text-xl">list</span>
          </button>
          <h2 className="ml-2 truncate font-semibold text-gray-800 dark:text-white">
            {bookTitle}
          </h2>
        </div>
      </div>

      {/* Content */}
      <div
        key={tabId}
        ref={panel}
        {...gestures}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4"
        onScroll={(event) => {
          const tab = reader.focusedBookTab
          if (tab && tab.instanceId === tabId) {
            scrollPositions.set(tab, {
              id: activeId,
              top: event.currentTarget.scrollTop,
            })
          }
        }}
      >
        <h3 className="mb-2 px-2 text-sm font-semibold text-gray-500 dark:text-gray-400">
          {t('toc.header')}
        </h3>
        <ul
          ref={list}
          className="text-sm text-gray-500 dark:text-gray-400"
          onClick={(event) => {
            if (mobile && (event.target as Element).closest('[data-toc-link]'))
              setAction(undefined)
          }}
        >
          {rows?.map((item) => (
            <TocRow key={item.id} item={item} isActive={item.id === activeId} />
          ))}
        </ul>
      </div>
    </div>
  )
}

interface TocRowProps {
  item: INavItemSnapshot
  isActive: boolean
}

const TocRow = memo<TocRowProps>(({ item, isActive }) => {
  const { label, subitems, depth = 1, expanded, id, href } = item
  const hasSubitems = !!subitems?.length
  const indent = `${(depth - 1) * 0.75}rem`
  const toggle = () => reader.focusedBookTab?.toggle(id)
  const chevron = hasSubitems && (
    <span
      aria-hidden="true"
      className={clsx(
        'material-symbols-outlined text-sm transition-transform',
        expanded && 'rotate-90',
      )}
    >
      chevron_right
    </span>
  )

  return (
    <li
      className={clsx(
        'relative flex items-center overflow-hidden rounded transition-colors',
        isActive
          ? 'bg-primary/10 dark:bg-primary/20 hover:bg-primary/20 dark:hover:bg-primary/30'
          : 'hover:bg-gray-100 dark:hover:bg-gray-800',
      )}
      style={{ paddingLeft: indent }}
    >
      {hasSubitems && href && (
        <button
          type="button"
          aria-label={label.trim()}
          aria-expanded={expanded}
          className="absolute inset-0 flex w-full items-center rounded"
          style={{ paddingLeft: `calc(${indent} + 0.25rem)` }}
          onClick={toggle}
        >
          {chevron}
        </button>
      )}
      <button
        type="button"
        title={label.trim()}
        data-toc-link={href ? '' : undefined}
        aria-current={isActive ? 'location' : undefined}
        aria-expanded={!href && hasSubitems ? expanded : undefined}
        disabled={!href && !hasSubitems}
        onClick={() => {
          if (href) void reader.focusedBookTab?.displayNavItem(id, href)
          else toggle()
        }}
        className={clsx(
          'relative flex min-w-0 items-center gap-1 rounded py-1 text-left text-[13px]',
          href
            ? 'underline-offset-2 hover:underline focus-visible:underline'
            : 'flex-1 px-2',
          href && (hasSubitems ? 'ml-8 mr-2' : 'mx-2'),
          isActive && 'text-primary font-semibold dark:text-white',
        )}
      >
        {!href && chevron}
        <span className="truncate">{label.trim()}</span>
      </button>
    </li>
  )
})
TocRow.displayName = 'TocRow'
