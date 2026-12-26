import type { ReactNode } from "react"
import { isNotReady } from "../client.ts"
import { tell } from "../text.ts"
import { cx } from "./cx.ts"
import { Icon, type IconName } from "./icons.tsx"

export const errorText = (error: unknown) =>
  typeof error === "object" && error !== null && "message" in error ? String(error.message) : String(error)

const calloutTones = {
  neutral: "border-line bg-white/3 text-muted",
  warn: "border-warn/25 bg-warn-soft/60 text-warn-text",
  danger: "border-danger/30 bg-danger-soft/60 text-danger-text"
} as const

/** A message across a panel or the page: what's wrong, and what to do. */
export function Callout({ tone = "neutral", icon, title, children, action }: {
  tone?: keyof typeof calloutTones
  icon?: IconName
  title?: ReactNode
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <div
      role={tone === "danger" ? "alert" : undefined}
      className={cx("flex flex-wrap items-start gap-3 rounded-card border px-4 py-3 text-body", calloutTones[tone])}
    >
      {icon && <Icon name={icon} size={16} className="mt-0.5" />}
      <div className="min-w-0 flex-1 leading-relaxed">
        {title && <p className="font-semibold text-text">{title}</p>}
        {children && <div className={title ? "mt-0.5 text-muted" : ""}>{children}</div>}
      </div>
      {action}
    </div>
  )
}

/**
 * A call that failed, as a danger callout; nothing without an error. With `unlessOffline`, an
 * Quai Home that is still starting isn't shown either: the page says so in place of what it couldn't read.
 */
export function ErrorCallout(
  { error, title, unlessOffline }: { error: unknown; title?: ReactNode; unlessOffline?: boolean }
) {
  if (error === null || error === undefined || (unlessOffline && isNotReady(error))) return null
  return <Callout tone="danger" icon="alert" title={title}>{errorText(error)}</Callout>
}

export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cx("block animate-shimmer rounded-md bg-white/7", className)} />
}

/** A list's outline while it loads: `count` bars inside a flush panel. */
export function SkeletonList({ count }: { count: number }) {
  return (
    <div className="flex flex-col gap-3 p-5">
      {Array.from({ length: count }, (_, index) => <Skeleton key={index} className="h-12 w-full" />)}
    </div>
  )
}

/** What a panel shows with nothing in it: what's missing, and the action that fills it. */
export function EmptyState({ icon, title, children, action, compact }: {
  icon: IconName
  title: ReactNode
  children?: ReactNode
  action?: ReactNode
  compact?: boolean
}) {
  return (
    <div className={cx("flex flex-col items-center px-6 text-center", compact ? "py-10" : "py-16")}>
      <span className="grid size-11 place-items-center rounded-card bg-raised text-muted ring-1 ring-line-strong">
        <Icon name={icon} size={20} />
      </span>
      <p className="mt-4 text-title font-semibold">{title}</p>
      {children && <p className="mt-1.5 max-w-sm text-body leading-relaxed text-muted">{children}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

/** In place of what a page couldn't read because Quai Home was still starting: it reads again in a moment. */
export function NotReadyState({ what }: { what: string }) {
  return (
    <EmptyState icon="refresh" title={tell({ en: "Quai Home is starting", fr: "Quai Home démarre" })}>
      {tell({ en: `${what} will be here in a moment.`, fr: `${what}\u00a0: ici dans un instant.` })}
    </EmptyState>
  )
}
