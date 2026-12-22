import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react"
import { cx } from "./cx.ts"
import { Icon } from "./icons.tsx"

export function Field(
  { label, hint, className, children }: { label: string; hint?: ReactNode; className?: string; children: ReactNode }
) {
  return (
    <label className={cx("flex min-w-0 flex-col gap-1.5", className)}>
      <FieldLabel>{label}</FieldLabel>
      {children}
      {hint && <span className="text-caption leading-relaxed text-faint">{hint}</span>}
    </label>
  )
}

/**
 * A field on one line of a form: its label on the left, its controls on the right; stacked on phones.
 * `help` is said by the mark beside the label, on hover.
 */
export function FieldRow(
  { label, help, hint, children }: { label: string; help?: string; hint?: ReactNode; children?: ReactNode }
) {
  return (
    <div className="grid gap-x-6 gap-y-1.5 md:grid-cols-[9rem_minmax(0,1fr)]">
      <span className="flex items-center gap-1.5 text-body text-muted md:h-9">
        {label}
        {help && (
          // Its own bubble: the browser's (a title) comes late, and never on a touch screen.
          <span
            tabIndex={0}
            className="group relative flex cursor-help text-faint outline-none hover:text-muted focus:text-muted"
          >
            <Icon name="info" size={13} />
            <span
              role="tooltip"
              className="pointer-events-none absolute top-full left-0 z-40 mt-2 hidden w-64 rounded-control bg-raised px-3 py-2 text-caption leading-relaxed text-text-2 shadow-pop ring-1 ring-line-strong group-hover:block group-focus:block"
            >
              {help}
            </span>
          </span>
        )}
      </span>
      <div className="flex min-w-0 flex-col gap-2">
        {children}
        {hint && <span className="text-caption leading-relaxed text-faint">{hint}</span>}
      </div>
    </div>
  )
}

/** The label above a control that isn't a single input (chips, a picker). */
export function FieldLabel({ children }: { children: ReactNode }) {
  return <span className="text-caption font-medium text-muted">{children}</span>
}

const fieldClass =
  "h-9 w-full min-w-0 rounded-control border bg-field px-3 text-body text-text outline-none transition-colors placeholder:text-faint hover:border-white/20 focus:border-accent focus-visible:outline-none"

export function Input({ invalid, className, ...props }: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return (
    <input
      {...props}
      aria-invalid={invalid || undefined}
      className={cx(fieldClass, invalid ? "border-danger" : "border-line-strong", className)}
    />
  )
}

/** One choice among many, in a list that opens: the browser's own, drawn as the other fields. */
export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={cx("relative block min-w-0", className)}>
      <select {...props} className={cx(fieldClass, "appearance-none border-line-strong pr-9")}>{children}</select>
      <Icon
        name="chevronDown"
        size={14}
        className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted"
      />
    </span>
  )
}

/** A search box: a magnifier, then the words. */
export function SearchField({ className, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  return (
    <span className={cx("relative block min-w-0", className)}>
      <Icon
        name="search"
        size={15}
        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
      />
      <input {...props} type="search" className={cx(fieldClass, "border-line-strong pl-9")} />
    </span>
  )
}

/** One choice among a few, shown side by side. */
export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T
  options: ReadonlyArray<{ readonly value: T; readonly label: ReactNode }>
  onChange: (value: T) => void
  label: string
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex w-fit flex-wrap gap-0.5 rounded-control border border-line-strong bg-field p-0.5"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cx(
            "inline-flex h-7 items-center gap-1.5 rounded-item px-2.5 text-small font-semibold transition-colors",
            value === option.value ? "bg-hover text-text shadow-sm" : "text-muted hover:text-text"
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
