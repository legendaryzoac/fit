/** The mark: a loaded barbell seen side on, ink bar and collars with a red
 * and a blue bumper plate each side. Colours come from the theme. Pairs
 * with the FIT wordmark. */
export function BrandMark({ className = 'h-10 w-10' }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <rect x="2" y="29" width="60" height="6" rx="1.5" fill="var(--ink)" />
      <rect x="8" y="14" width="7" height="36" rx="1.5" fill="var(--brand)" />
      <rect x="16" y="19" width="6" height="26" rx="1.5" fill="var(--sky)" />
      <rect x="23" y="24" width="4" height="16" rx="1" fill="var(--ink)" />
      <rect x="49" y="14" width="7" height="36" rx="1.5" fill="var(--brand)" />
      <rect x="42" y="19" width="6" height="26" rx="1.5" fill="var(--sky)" />
      <rect x="37" y="24" width="4" height="16" rx="1" fill="var(--ink)" />
    </svg>
  )
}
