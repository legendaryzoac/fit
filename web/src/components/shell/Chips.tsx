import type { ReactNode } from 'react'
import { rovingKeyDown, rovingTabIndex } from './roving'

/** A sideways-scrolling row of pill chips; the selected one is brand-soft. */
export function Chips<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: Array<{ value: T; label: string }>
  value: T
  onChange: (v: T) => void
  ariaLabel: string
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={(e) =>
        rovingKeyDown(e, options, value, onChange, '[role="tab"]')
      }
      className="scroll-thin -mx-gutter flex gap-2 overflow-x-auto px-gutter"
    >
      {options.map((o, i) => {
        const selected = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={rovingTabIndex(options, value, i)}
            onClick={() => onChange(o.value)}
            className={`pressable h-9 shrink-0 rounded-pill px-3.5 text-[14px] ${
              selected
                ? 'bg-brand-soft font-semibold text-brand-strong plates:bg-ink plates:text-canvas'
                : 'bg-surface-2 font-medium text-ink-2'
            }`}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/** A toggle chip, the same pill for a multi-select. */
export function Chip({
  selected,
  onClick,
  children,
}: {
  selected: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`pressable h-9 shrink-0 rounded-pill px-3.5 text-[14px] ${
        selected
          ? 'bg-brand-soft font-semibold text-brand-strong plates:bg-ink plates:text-canvas'
          : 'bg-surface-2 font-medium text-ink-2'
      }`}
    >
      {children}
    </button>
  )
}
