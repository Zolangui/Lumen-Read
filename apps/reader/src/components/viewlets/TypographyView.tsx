import clsx from 'clsx'
import React, { useCallback, useRef, useState } from 'react'

import { RenditionSpread } from '@flow/epubjs'
import { useAction, useTranslation } from '@flow/reader/hooks'
import { reader, useReaderSnapshot } from '@flow/reader/models'
import { TypographyConfiguration, useSettings } from '@flow/reader/state'

import { PaneViewProps } from '../base'

import { FontFamilyPicker } from './FontFamilyPicker'

enum TypographyScope {
  Book,
  Global,
}

export const TypographyView: React.FC<PaneViewProps> = () => {
  const { focusedBookTab } = useReaderSnapshot()
  const [settings, setSettings] = useSettings()
  const [scope, setScope] = useState(TypographyScope.Book)
  const t = useTranslation('typography')
  const [, setAction] = useAction()

  const {
    fontFamily,
    fontSize,
    fontWeight,
    lineHeight,
    zoom,
    spread,
    contentWidthPercent,
    verticalInset,
  } =
    scope === TypographyScope.Book
      ? {
          ...settings,
          ...(focusedBookTab?.book.configuration?.typography ?? {}),
        }
      : settings

  const setTypography = useCallback(
    <K extends keyof TypographyConfiguration>(
      k: K,
      v: TypographyConfiguration[K],
    ) => {
      if (scope === TypographyScope.Book) {
        const bookTab = reader.focusedBookTab
        if (bookTab) {
          const newConfiguration = JSON.parse(
            JSON.stringify(bookTab.book.configuration || {}),
          )
          if (!newConfiguration.typography) {
            newConfiguration.typography = {}
          }
          if (v === undefined) delete newConfiguration.typography[k]
          else newConfiguration.typography[k] = v
          bookTab.updateBook({
            configuration: newConfiguration,
          })
        }
      } else {
        setSettings((prev) => ({
          ...prev,
          [k]: v,
        }))
      }
    },
    [scope, setSettings],
  )

  return (
    <div className="h-full w-full overflow-hidden bg-white dark:bg-gray-900">
      <div className="flex h-full min-w-[220px] flex-col">
        {/* Header */}
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-gray-200 p-4 dark:border-gray-700">
          <div className="flex items-center">
            <button
              onClick={() => setAction(undefined)}
              className="rounded p-2 text-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
            >
              <span className="material-symbols-outlined text-xl">
                text_fields
              </span>
            </button>
            <h2 className="ml-2 font-semibold text-gray-800 dark:text-white">
              {t('title')}
            </h2>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-gray-200 dark:border-gray-700">
          <button
            onClick={() => setScope(TypographyScope.Book)}
            className={clsx(
              'flex-1 py-2 text-sm font-semibold transition-colors',
              scope === TypographyScope.Book
                ? 'border-primary text-primary border-b-2 dark:text-white'
                : 'text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800',
            )}
          >
            {t('scope.book')}
          </button>
          <button
            onClick={() => setScope(TypographyScope.Global)}
            className={clsx(
              'flex-1 py-2 text-sm font-semibold transition-colors',
              scope === TypographyScope.Global
                ? 'border-primary text-primary border-b-2 dark:text-white'
                : 'text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800',
            )}
          >
            {t('scope.global')}
          </button>
        </div>

        {/* Controls */}
        <div
          className="flex-grow space-y-5 overflow-y-auto p-4"
          key={`${scope}${focusedBookTab?.id}`}
        >
          {/* Page View */}
          <div>
            <label
              className="mb-1 block text-xs font-medium text-gray-500 dark:text-gray-400"
              htmlFor="page-view"
            >
              {t('page_view')}
            </label>
            <div className="relative">
              <select
                className="focus:ring-primary focus:border-primary w-full appearance-none rounded-md border-gray-300 bg-gray-100 py-2 pl-3 pr-8 text-sm text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
                id="page-view"
                value={spread ?? RenditionSpread.Auto}
                onChange={(e) =>
                  setTypography('spread', e.target.value as RenditionSpread)
                }
              >
                <option value={RenditionSpread.Auto}>
                  {t('page_view.automatic')}
                </option>
                <option value={RenditionSpread.None}>
                  {t('page_view.single_page')}
                </option>
                <option value={RenditionSpread.Always}>
                  {t('page_view.double_page')}
                </option>
              </select>
              <span className="material-symbols-outlined pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-gray-500 dark:text-gray-400">
                expand_more
              </span>
            </div>
          </div>

          <FontFamilyPicker
            value={fontFamily}
            onChange={(family) => setTypography('fontFamily', family)}
          />

          {/* Font Size */}
          <NumberField
            name={t('font_size')}
            min={14}
            max={28}
            value={fontSize ? parseInt(fontSize) : undefined}
            onChange={(v) => {
              setTypography('fontSize', v ? v + 'px' : undefined)
            }}
            placeholder={t('default')}
          />

          {/* Font Weight */}
          <NumberField
            name={t('font_weight')}
            min={100}
            max={900}
            step={100}
            value={fontWeight}
            onChange={(v) => {
              setTypography('fontWeight', v || undefined)
            }}
            placeholder={t('default')}
          />

          {/* Line Height */}
          <NumberField
            name={t('line_height')}
            min={1}
            step={0.1}
            value={lineHeight}
            onChange={(v) => {
              setTypography('lineHeight', v || undefined)
            }}
            placeholder={t('default')}
          />

          {(
            [
              ['contentWidthPercent', t('content_width'), 50, 100, 100, '%'],
              ['verticalInset', t('vertical_inset'), 0, 64, 0, 'px'],
            ] as const
          ).map(([field, label, min, max, initial, unit]) => (
            <FrameControl
              key={field}
              label={label}
              min={min}
              max={max}
              initial={initial}
              unit={unit}
              value={{ contentWidthPercent, verticalInset }[field]}
              resetLabel={
                scope === TypographyScope.Book
                  ? t('reset_to_global')
                  : t('default')
              }
              defaultLabel={t('default')}
              onChange={(value) => setTypography(field, value)}
            />
          ))}

          {/* Zoom */}
          <NumberField
            name={t('zoom')}
            min={1}
            step={0.1}
            value={zoom}
            onChange={(v) => {
              setTypography('zoom', v || undefined)
            }}
            placeholder={t('default')}
          />

          {/* Reset Button */}
          {scope === TypographyScope.Book && (
            <div className="pt-2">
              <button
                onClick={() => {
                  const bookTab = reader.focusedBookTab
                  if (bookTab) {
                    const newConfiguration = JSON.parse(
                      JSON.stringify(bookTab.book.configuration || {}),
                    )
                    newConfiguration.typography = {}
                    bookTab.updateBook({
                      configuration: newConfiguration,
                    })
                  }
                }}
                className="w-full rounded-md border border-gray-300 bg-white py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700"
              >
                {t('reset_to_global')}
              </button>
            </div>
          )}
        </div>

        {/* Footer removed - use settings icon in main sidebar instead */}
      </div>
    </div>
  )
}

function FrameControl({
  label,
  min,
  max,
  initial,
  unit,
  value,
  resetLabel,
  defaultLabel,
  onChange,
}: {
  label: string
  min: number
  max: number
  initial: number
  unit: string
  value?: number
  resetLabel: string
  defaultLabel: string
  onChange: (value?: number) => void
}) {
  const [draft, setDraft] = useState<string>()
  const current =
    value != null && value >= min ? Math.min(max, value) : undefined
  const name = unit === 'px' ? label + ' (' + unit + ')' : label
  return (
    <div role="group" aria-label={label} className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-gray-500 dark:text-gray-400">
        <span>{label}</span>
        <button
          type="button"
          title={resetLabel}
          aria-label={resetLabel + ' — ' + label}
          className="material-symbols-outlined rounded p-1 text-base hover:bg-gray-100 dark:hover:bg-gray-700"
          onClick={() => {
            setDraft(undefined)
            onChange(undefined)
          }}
        >
          restart_alt
        </button>
      </div>
      <div className="flex items-center gap-2">
        <input
          type="range"
          aria-label={name}
          aria-valuetext={
            current == null ? defaultLabel : String(current) + unit
          }
          min={min}
          max={max}
          value={current ?? initial}
          className="accent-primary min-w-0 flex-1 cursor-pointer"
          onChange={(e) => onChange(e.currentTarget.valueAsNumber)}
        />
        <input
          type="number"
          aria-label={name}
          min={min}
          max={max}
          step={1}
          placeholder={defaultLabel}
          value={draft ?? current ?? ''}
          className="focus:ring-primary w-24 rounded-md border-gray-300 bg-gray-100 px-2 py-1.5 text-sm text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
          onChange={(e) => {
            const { value, valueAsNumber } = e.currentTarget
            setDraft(value)
            if (
              Number.isInteger(valueAsNumber) &&
              valueAsNumber >= min &&
              valueAsNumber <= max
            )
              onChange(valueAsNumber)
          }}
          onBlur={() => {
            if (draft === '') onChange(undefined)
            setDraft(undefined)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />
        {unit && (
          <span className="text-xs text-gray-500 dark:text-gray-400">
            {unit}
          </span>
        )}
      </div>
    </div>
  )
}

interface NumberFieldProps {
  name: string
  onChange: (v?: number) => void
  min?: number
  max?: number
  step?: number
  value?: number
  placeholder?: string
}

const NumberField: React.FC<NumberFieldProps> = ({
  name,
  onChange,
  min,
  max,
  step,
  value,
  placeholder,
}) => {
  const ref = useRef<HTMLInputElement>(null)

  // Sync ref with value prop
  if (ref.current && value !== undefined) {
    ref.current.value = value.toString()
  }

  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-gray-500 dark:text-gray-400">
        {name}
      </label>
      <div className="focus-within:border-primary focus-within:ring-primary flex items-center rounded-md border border-gray-300 focus-within:ring-1 dark:border-gray-600">
        <button
          onClick={() => {
            if (!ref.current) return
            ref.current.stepDown()
            onChange(Number(ref.current.value))
          }}
          className="rounded-l-md px-3 py-1.5 text-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
        >
          -
        </button>
        <input
          ref={ref}
          type="number"
          min={min}
          max={max}
          step={step}
          value={value ?? ''}
          placeholder={placeholder}
          className="w-full border-0 bg-transparent py-1.5 text-center text-sm text-gray-800 [appearance:textfield] focus:placeholder-transparent focus:outline-none focus:ring-0 dark:text-white [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
          onChange={(e) => {
            onChange(e.target.value ? Number(e.target.value) : undefined)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              onChange(
                e.currentTarget.value
                  ? Number(e.currentTarget.value)
                  : undefined,
              )
            }
          }}
        />
        <button
          onClick={() => {
            if (!ref.current) return
            ref.current.stepUp()
            onChange(Number(ref.current.value))
          }}
          className="rounded-r-md px-3 py-1.5 text-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
        >
          +
        </button>
      </div>
    </div>
  )
}
