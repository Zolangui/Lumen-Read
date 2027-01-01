import React, { useEffect, useState } from 'react'

import { useTranslation } from '@flow/reader/hooks'
import type { BookTab } from '@flow/reader/models'

export function TocReturnButton({ tab }: { tab: BookTab }) {
  const t = useTranslation()
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const paused = hovered || focused

  useEffect(() => {
    if (paused) return
    const intent = tab.tocReturn?.intent
    const timeout = window.setTimeout(() => {
      if (tab.tocReturn?.intent === intent) tab.tocReturn = undefined
    }, 7000)
    return () => window.clearTimeout(timeout)
  }, [tab, paused])

  return (
    <div
      role="status"
      className="absolute bottom-4 left-1/2 z-30 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center rounded-full bg-gray-900 text-sm text-white shadow-lg dark:border dark:border-gray-600"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          tab.tocReturn = undefined
        }
      }}
    >
      <button
        type="button"
        data-toc-return=""
        className="flex min-w-0 items-center gap-2 rounded-full py-2 pl-4 pr-2 hover:underline"
        onClick={() => void tab.undoTocNavigation()}
      >
        <span aria-hidden className="material-symbols-outlined text-lg">
          undo
        </span>
        <span className="truncate">{t('toc.return')}</span>
      </button>
      <button
        type="button"
        className="flex shrink-0 items-center rounded-full p-2 text-gray-300 hover:text-white"
        aria-label={t('theme.adaptive_pill_dismiss')}
        onClick={() => {
          tab.tocReturn = undefined
        }}
      >
        <span aria-hidden className="material-symbols-outlined text-base">
          close
        </span>
      </button>
    </div>
  )
}
