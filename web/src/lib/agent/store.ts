// What the coach keeps on this device: today's conversation, today's plan,
// the notes it was asked to remember and the muscles to prioritise when no
// block is running. All of it is plain data, so a
// change to the model, the prompt or the tools never strands them. Keys go
// through storageKey, so the demo has its own copies.
//
// Each value is read through a small cache keyed on the raw stored string:
// useSyncExternalStore gets a stable snapshot, and a switch between the
// demo and a real account (a different key) is picked up on the next read.

import { useSyncExternalStore } from 'react'
import { storageKey } from '../storage'
import { MAX_FOCUS } from './block'
import { localToday } from '../weights'
import type { CoachNote, DayPlan, ThreadEntry } from './types'

const THREAD_KEY = 'fit.coachThread'
const PLAN_KEY = 'fit.coachDayPlan'
const NOTES_KEY = 'fit.coachNotes'
const FOCUS_KEY = 'fit.coachFocus'

const MAX_THREAD = 60

// The coach's storage is device-only: no server refresh ever overwrites
// it, unlike the workout and block caches. So it is kept per account, or a
// second person signing in on this browser would inherit the first one's
// notes and plan.
let scope = ''

const scoped = (key: string) => (scope ? `${key}.${scope}` : key)

const listeners = new Set<() => void>()

function emit(): void {
  for (const fn of listeners) fn()
}

export function subscribeCoach(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Whose coach this is: the signed-in account's id, or '' for the demo. */
export function setCoachScope(id: string): void {
  if (id === scope) return
  scope = id
  emit()
}

/** Forget the conversation, the plan, the notes and the focus in the
 * current scope. */
export function clearCoach(): void {
  for (const key of [THREAD_KEY, PLAN_KEY, NOTES_KEY, FOCUS_KEY]) {
    try {
      localStorage.removeItem(storageKey(scoped(key)))
    } catch {
      // storage unavailable: nothing to clear
    }
  }
  emit()
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(storageKey(scoped(key)))
  } catch {
    return null
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(storageKey(scoped(key)))
    else localStorage.setItem(storageKey(scoped(key)), JSON.stringify(value))
  } catch {
    // storage full or unavailable: the in-memory copy still serves this page
  }
  emit()
}

/** One parsed value per key, reused while the stored string is unchanged. */
function cached<T>(parse: (raw: string | null) => T) {
  let lastKey = ''
  let lastRaw: string | null | undefined
  let value: T
  return (key: string): T => {
    const full = storageKey(scoped(key))
    const raw = read(key)
    if (full !== lastKey || raw !== lastRaw) {
      lastKey = full
      lastRaw = raw
      value = parse(raw)
    }
    return value
  }
}

function parseJson(raw: string | null): unknown {
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

// ---- thread: one conversation per local day ----

interface StoredThread {
  date: string
  entries: ThreadEntry[]
}

const EMPTY_THREAD: ThreadEntry[] = []

const threadOf = cached<StoredThread | null>((raw) => {
  const v = parseJson(raw) as StoredThread | null
  return v && typeof v.date === 'string' && Array.isArray(v.entries) ? v : null
})

export function getThread(): ThreadEntry[] {
  const t = threadOf(THREAD_KEY)
  // Yesterday's conversation is about yesterday's state
  return t && t.date === localToday() ? t.entries : EMPTY_THREAD
}

export function setThread(entries: ThreadEntry[]): void {
  write(THREAD_KEY, { date: localToday(), entries: entries.slice(-MAX_THREAD) })
}

export function clearThread(): void {
  write(THREAD_KEY, null)
}

// ---- day plan ----

const planOf = cached<DayPlan | null>((raw) => {
  const v = parseJson(raw) as DayPlan | null
  return v && typeof v.date === 'string' && Array.isArray(v.items) ? v : null
})

export function getDayPlan(): DayPlan | null {
  const p = planOf(PLAN_KEY)
  return p && p.date === localToday() ? p : null
}

export function setDayPlan(plan: DayPlan | null): void {
  write(PLAN_KEY, plan)
}

// ---- notes ----

const EMPTY_NOTES: CoachNote[] = []

const notesOf = cached<CoachNote[]>((raw) => {
  const v = parseJson(raw)
  return Array.isArray(v) ? (v as CoachNote[]) : EMPTY_NOTES
})

export function getNotes(): CoachNote[] {
  return notesOf(NOTES_KEY)
}

export function addNote(note: CoachNote): void {
  write(NOTES_KEY, [...getNotes(), note])
}

export function removeNote(id: string): void {
  write(
    NOTES_KEY,
    getNotes().filter((n) => n.id !== id),
  )
}

// ---- open-training focus ----

const EMPTY_FOCUS: string[] = []

const focusOf = cached<string[]>((raw) => {
  const v = parseJson(raw)
  return Array.isArray(v)
    ? v.filter((m): m is string => typeof m === 'string').slice(0, MAX_FOCUS)
    : EMPTY_FOCUS
})

/** The muscles the coach prioritises while no block is running. */
export function getFocus(): string[] {
  return focusOf(FOCUS_KEY)
}

/** An empty list clears it. */
export function setFocus(muscles: string[]): void {
  const kept = [...new Set(muscles)].slice(0, MAX_FOCUS)
  write(FOCUS_KEY, kept.length > 0 ? kept : null)
}

// ---- hooks ----

export function useThread(): ThreadEntry[] {
  return useSyncExternalStore(subscribeCoach, getThread, getThread)
}

export function useDayPlan(): DayPlan | null {
  return useSyncExternalStore(subscribeCoach, getDayPlan, getDayPlan)
}

export function useNotes(): CoachNote[] {
  return useSyncExternalStore(subscribeCoach, getNotes, getNotes)
}

export function useFocus(): string[] {
  return useSyncExternalStore(subscribeCoach, getFocus, getFocus)
}
