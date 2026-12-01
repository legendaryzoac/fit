/**
 * Theme: Dawn (light), Dusk (dark) or auto. The preference is a device
 * setting, so it is stored unprefixed and applies to demo mode too. The
 * resolved theme lands on <html data-theme> where index.css reads it.
 */
import { applyStyle, getStyle, subscribeStyle, type Style } from './style'

export type ThemePref = 'light' | 'dark' | 'auto'
export type Theme = 'light' | 'dark'

const KEY = 'fit.theme'
/** The canvas colour per style, for the system bars' theme-color. */
const CANVAS: Record<Style, Record<Theme, string>> = {
  classic: { light: '#f3f4f6', dark: '#0a0b0e' },
  plates: { light: '#ffffff', dark: '#0e0f11' },
}

const listeners = new Set<() => void>()
const media =
  typeof window !== 'undefined' && 'matchMedia' in window
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null

export function getThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : 'auto'
  } catch {
    return 'auto'
  }
}

export function resolveTheme(pref: ThemePref = getThemePref()): Theme {
  if (pref !== 'auto') return pref
  return media?.matches ? 'dark' : 'light'
}

function apply(): void {
  const theme = resolveTheme()
  document.documentElement.dataset.theme = theme
  // index.html carries one theme-color per colour scheme so the system
  // bars are right before this runs; afterwards every tag follows the
  // resolved theme, so an explicit Dawn or Dusk choice beats the OS scheme.
  for (const meta of document.querySelectorAll<HTMLMetaElement>(
    'meta[name="theme-color"]',
  )) {
    meta.content = CANVAS[getStyle()][theme]
  }
  for (const fn of listeners) fn()
}

export function setThemePref(pref: ThemePref): void {
  try {
    if (pref === 'auto') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, pref)
  } catch {
    // storage unavailable — the choice still applies for this page
  }
  apply()
}

export function subscribeTheme(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Call once before the first render. */
export function initTheme(): void {
  applyStyle()
  subscribeStyle(apply)
  apply()
  media?.addEventListener('change', () => {
    if (getThemePref() === 'auto') apply()
  })
}
