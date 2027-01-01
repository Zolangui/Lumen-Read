import React, { useEffect, useRef, useState } from 'react'

import { useTranslation } from '@flow/reader/hooks'
import {
  canLoadLocalFont,
  discoverReaderFonts,
  genericFamilies,
  readerFontStyle,
  uniqueFontNames,
} from '@flow/reader/lib/reader-fonts'

type Status = 'idle' | 'loading' | 'ready' | 'failed'

interface Props {
  value?: string
  onChange: (family?: string) => void
}

export function FontFamilyPicker({ value, onChange }: Props) {
  const t = useTranslation('typography')
  const [open, setOpen] = useState(false)
  const [names, setNames] = useState<string[]>([])
  const [status, setStatus] = useState<Status>('idle')
  const [search, setSearch] = useState('')
  const [testStatus, setTestStatus] = useState<Status>('idle')
  const request = useRef<AbortController>()
  const trigger = useRef<HTMLButtonElement>(null)
  const nativeList =
    typeof window !== 'undefined' &&
    typeof window.queryLocalFonts === 'function'
  const named =
    value && !genericFamilies.some((family) => family === value)
      ? value
      : undefined
  const query = search.trim().toLowerCase()
  const filtered = names.filter((name) => name.toLowerCase().includes(query))
  const exact = filtered.some((name) => name.toLowerCase() === query)
  const active = readerFontStyle(value)

  useEffect(() => () => request.current?.abort(), [])

  async function load() {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setStatus('loading')
    setTestStatus('idle')
    try {
      const result = await discoverReaderFonts(
        controller.signal,
        named ? [named] : [],
      )
      if (controller.signal.aborted) return
      setNames(result)
      setStatus('ready')
    } catch {
      if (controller.signal.aborted) return
      setStatus('failed')
    }
  }

  function close() {
    request.current?.abort()
    if (status === 'loading') setStatus('idle')
    setTestStatus('idle')
    setSearch('')
    setOpen(false)
    trigger.current?.focus()
  }

  async function testName() {
    if (!query || exact || status === 'loading') return
    const controller = new AbortController()
    request.current?.abort()
    request.current = controller
    const [family] = uniqueFontNames([search])
    setTestStatus('loading')
    const available = family && (await canLoadLocalFont(family))
    if (controller.signal.aborted) return
    if (available && family) {
      setNames((old) => uniqueFontNames([...old, family]))
      setTestStatus('ready')
    } else setTestStatus('failed')
  }

  function row(family: string, generic = false) {
    const selected = family === (value ?? '')
    const label = family || t('default')
    const preview = readerFontStyle(family || undefined).fontFamily
    return (
      <button
        key={family}
        type="button"
        aria-pressed={selected}
        title={label}
        onClick={() => {
          onChange(family || undefined)
          close()
        }}
        className="flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-gray-100 focus:bg-gray-100 dark:hover:bg-gray-700 dark:focus:bg-gray-700"
      >
        <span
          className="w-8 shrink-0 text-center text-xl"
          aria-hidden
          style={{ fontFamily: preview }}
        >
          Aa
        </span>
        <span
          className="flex-1 truncate"
          style={{ fontFamily: generic ? undefined : preview }}
        >
          {label}
        </span>
        {selected && (
          <span aria-hidden className="material-symbols-outlined text-base">
            check
          </span>
        )}
      </button>
    )
  }

  return (
    <div
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          close()
        }
      }}
    >
      <style>
        {active.rule +
          (open && !nativeList
            ? names
                .filter((name) => name !== value)
                .map((name) => readerFontStyle(name).rule)
                .join('\n')
            : '')}
      </style>
      <label
        htmlFor="font-family-select"
        className="mb-1 block text-xs font-medium text-gray-500 dark:text-gray-400"
      >
        {t('font_family')}
      </label>
      <button
        ref={trigger}
        type="button"
        id="font-family-select"
        aria-expanded={open}
        aria-controls={open ? 'reader-font-picker' : undefined}
        className="flex w-full items-center justify-between gap-2 rounded-md border border-gray-300 bg-gray-100 px-3 py-2 text-sm text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
        onClick={() => {
          if (open) return close()
          setOpen(true)
          if (!nativeList && status !== 'ready') void load()
        }}
      >
        <span className="truncate" style={{ fontFamily: active.fontFamily }}>
          {value || t('default')}
        </span>
        <span
          className="material-symbols-outlined shrink-0 text-lg"
          aria-hidden
        >
          {open ? 'expand_less' : 'expand_more'}
        </span>
      </button>
      {!open && !nativeList && (
        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
          {t('font_family_hint')}
        </p>
      )}
      {open && (
        <div
          id="reader-font-picker"
          className="mt-2 rounded-lg border border-gray-200 p-2 text-gray-800 dark:border-gray-700 dark:text-gray-100"
        >
          <input
            id="font-family-custom"
            type="search"
            autoComplete="off"
            aria-label={t('font_family_search')}
            placeholder={t('font_family_search')}
            value={search}
            maxLength={150}
            onChange={(event) => {
              if (testStatus === 'loading') request.current?.abort()
              setSearch(event.target.value)
              setTestStatus('idle')
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                void testName()
              }
            }}
            className="w-full rounded-md border border-gray-300 bg-transparent px-2 py-1.5 text-sm dark:border-gray-600"
          />
          <div
            aria-live="polite"
            className="my-2 text-xs text-gray-500 dark:text-gray-400"
          >
            {status === 'loading' && t('font_family_loading')}
            {status === 'failed' && t('font_family_failed')}
            {status === 'ready' && (
              <>
                <span>
                  {t('font_family_ready', { count: filtered.length })}
                </span>
                {!nativeList && (
                  <p className="mt-1">{t('font_family_partial')}</p>
                )}
              </>
            )}
            {testStatus === 'failed' && (
              <p className="mt-1 text-amber-700 dark:text-amber-300">
                {t('font_family_unavailable')}
              </p>
            )}
          </div>
          {query && !exact && status !== 'loading' && (
            <button
              type="button"
              disabled={testStatus === 'loading'}
              onClick={() => void testName()}
              className="text-primary mb-2 text-xs font-medium"
            >
              {t(
                testStatus === 'loading'
                  ? 'font_family_loading'
                  : 'font_family_test',
              )}
            </button>
          )}
          <div
            className="max-h-60 overflow-y-auto overscroll-contain"
            id="reader-font-options"
          >
            {!query && row('', true)}
            {filtered.map((name) => row(name))}
            {!query && (
              <div className="mt-1 border-t border-gray-200 pt-1 dark:border-gray-700">
                {genericFamilies.map((family) => row(family, true))}
              </div>
            )}
          </div>
          {status !== 'loading' && (
            <button
              type="button"
              onClick={() => void load()}
              className="text-primary mt-2 text-xs font-medium"
            >
              {t(
                status === 'ready'
                  ? 'font_family_refresh'
                  : 'font_family_load_local',
              )}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
