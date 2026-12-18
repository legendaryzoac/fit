import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from 'react'

/** How close to the scroller's top or bottom edge (px) starts auto-scroll. */
const EDGE_PX = 72
/** Fastest auto-scroll, in px per frame, with the finger right at the edge. */
const MAX_SCROLL_PX = 14
/** How far past a neighbour's near edge the finger must travel to swap. */
const ENTER_PX = 40

/** Nearest ancestor that scrolls vertically, else the page itself. */
function scrollParent(el: HTMLElement | null): HTMLElement {
  for (let n = el?.parentElement; n; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight) {
      return n
    }
  }
  return (document.scrollingElement as HTMLElement) ?? document.documentElement
}

/**
 * How far into a neighbour of height `hn` the finger must go before the
 * dragged item (height `hd`) swaps past it. A plain midpoint rule makes
 * tall cards unreachable on a phone (the next card's middle sits below the
 * fold). A short fixed distance is easy to reach, but when the neighbour is
 * much taller than the dragged item it would swap straight back on the next
 * move. Going at least half the height difference in rules that out, and
 * never more than the midpoint keeps it no worse than before.
 */
function enterDistance(hn: number, hd: number): number {
  return Math.min(hn / 2, Math.max(ENTER_PX, (hn - hd) / 2 + 1))
}

/**
 * Drag-to-reorder for a vertical list moved by a grip handle. Items swap as
 * the finger crosses into a neighbour, and the nearest scrolling ancestor
 * scrolls while the finger rests near its top or bottom edge, so a long
 * list (or one of tall cards) can be reordered end to end on a phone.
 *
 * The live drag position lives in refs (not just state) so the move logic
 * stays out of state updaters — React double-invokes those in StrictMode,
 * which would swap twice and cancel the reorder.
 */
export function useDragReorder(move: (from: number, to: number) => void) {
  const itemRefs = useRef<(HTMLElement | null)[]>([])
  const dragFrom = useRef<number | null>(null)
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const lastY = useRef(0)
  const scroller = useRef<HTMLElement | null>(null)
  const raf = useRef(0)
  // After a swap the DOM still shows the old order until React commits;
  // measuring before then would swap again off stale positions.
  const settled = useRef(true)
  const moveRef = useRef(move)
  moveRef.current = move

  useLayoutEffect(() => {
    settled.current = true
  })

  useEffect(() => () => cancelAnimationFrame(raf.current), [])

  function check() {
    const from = dragFrom.current
    if (from === null || !settled.current) return
    const self = itemRefs.current[from]
    const hd = self?.getBoundingClientRect().height ?? 0
    const y = lastY.current
    const prev = itemRefs.current[from - 1]
    if (prev) {
      const r = prev.getBoundingClientRect()
      if (y < r.bottom - enterDistance(r.height, hd)) {
        swap(from, from - 1)
        return
      }
    }
    const next = itemRefs.current[from + 1]
    if (next) {
      const r = next.getBoundingClientRect()
      if (y > r.top + enterDistance(r.height, hd)) swap(from, from + 1)
    }
  }

  function swap(from: number, to: number) {
    settled.current = false
    moveRef.current(from, to)
    dragFrom.current = to
    setDragIndex(to)
  }

  // Each frame: nudge the scroller if the finger is near an edge, then
  // re-check, since scrolling moves the neighbours under a still finger.
  function tick() {
    if (dragFrom.current === null) return
    const s = scroller.current
    if (s) {
      const isPage = s === document.scrollingElement
      const top = isPage ? 0 : s.getBoundingClientRect().top
      const bottom = isPage
        ? window.innerHeight
        : s.getBoundingClientRect().bottom
      const y = lastY.current
      let dy = 0
      if (y < top + EDGE_PX) dy = -((top + EDGE_PX - y) / EDGE_PX)
      else if (y > bottom - EDGE_PX) dy = (y - (bottom - EDGE_PX)) / EDGE_PX
      if (dy !== 0) {
        const before = s.scrollTop
        s.scrollTop += Math.round(Math.max(-1, Math.min(1, dy)) * MAX_SCROLL_PX)
        if (s.scrollTop !== before) check()
      }
    }
    raf.current = requestAnimationFrame(tick)
  }

  function onPointerDown(i: number, ev: PointerEvent) {
    ev.preventDefault()
    // preventDefault also suppresses the focus change a press would cause,
    // so end any in-progress field edit explicitly — inputs are keyed to
    // list positions and an edit must not follow the wrong item through a
    // reorder.
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur()
    }
    try {
      // Capture keeps move events flowing to the handle once the finger
      // wanders off it; if capture is unavailable the drag still works
      // while the pointer stays over the handle.
      ev.currentTarget.setPointerCapture(ev.pointerId)
    } catch {
      /* no active pointer (synthetic events, exotic devices) */
    }
    dragFrom.current = i
    setDragIndex(i)
    lastY.current = ev.clientY
    settled.current = true
    scroller.current = scrollParent(itemRefs.current[i])
    cancelAnimationFrame(raf.current)
    raf.current = requestAnimationFrame(tick)
  }

  function onPointerMove(ev: PointerEvent) {
    if (dragFrom.current === null) return
    lastY.current = ev.clientY
    check()
  }

  function onPointerUp(ev: PointerEvent) {
    try {
      ev.currentTarget.releasePointerCapture(ev.pointerId)
    } catch {
      /* capture may never have been acquired */
    }
    cancelAnimationFrame(raf.current)
    dragFrom.current = null
    scroller.current = null
    setDragIndex(null)
  }

  /** Spread onto the grip handle of item `i`. */
  function handleProps(i: number) {
    return {
      onPointerDown: (ev: PointerEvent) => onPointerDown(i, ev),
      onPointerMove,
      onPointerUp,
      onPointerCancel: onPointerUp,
    }
  }

  /** Ref callback for the element that is item `i`. */
  function itemRef(i: number) {
    return (el: HTMLElement | null) => {
      itemRefs.current[i] = el
    }
  }

  return { dragIndex, handleProps, itemRef }
}
