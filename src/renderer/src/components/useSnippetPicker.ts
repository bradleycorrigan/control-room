import { useCallback, useState } from 'react'
import type { PromptEntry } from '../../../main/store/types'
import {
  insertSnippet,
  matchSnippets,
  snippetTrigger,
  type SnippetTrigger
} from '../lib/promptLibrary'

/**
 * Type ";" and a snippet's name in a message box to pick a snippet. The same
 * behaviour in the new-session box and the chat box: this holds the logic, and
 * `SnippetPicker` draws the list.
 */
export function useSnippetPicker({
  entries,
  text,
  setText,
  inputRef,
  afterInsert
}: {
  entries: PromptEntry[]
  text: string
  setText: (v: string) => void
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  /** Runs once the text is in the box, e.g. to grow a box that sizes to its text. */
  afterInsert?: (el: HTMLTextAreaElement) => void
}): {
  open: boolean
  items: PromptEntry[]
  pick: number
  setPick: (i: number) => void
  choose: (entry: PromptEntry) => void
  /** Call from the box's onKeyDown first: true means the key was handled. */
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => boolean
  /** Call from the box's onChange and onSelect, so the caret is known. */
  onCaret: (el: HTMLTextAreaElement) => void
} {
  const [caret, setCaret] = useState(0)
  const [pick, setPick] = useState(0)
  // Escape closes the list for this ";" without erasing it.
  const [dismissedAt, setDismissedAt] = useState<number | null>(null)
  const trigger: SnippetTrigger | null = snippetTrigger(text, caret)
  const items = trigger ? matchSnippets(entries, trigger.query) : []
  const open = Boolean(trigger) && items.length > 0 && dismissedAt !== trigger?.start

  const choose = useCallback(
    (entry: PromptEntry): void => {
      if (!trigger) return
      const next = insertSnippet(text, trigger, caret, entry.text)
      setText(next.text)
      setCaret(next.caret)
      setPick(0)
      requestAnimationFrame(() => {
        const el = inputRef.current
        if (!el) return
        el.focus()
        el.setSelectionRange(next.caret, next.caret)
        afterInsert?.(el)
      })
    },
    [trigger, text, caret, setText, inputRef, afterInsert]
  )

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || !trigger || e.nativeEvent.isComposing) return false
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const n = items.length
      setPick((p) => (p + (e.key === 'ArrowDown' ? 1 : -1) + n) % n)
      return true
    }
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey)) {
      e.preventDefault()
      choose(items[Math.min(pick, items.length - 1)])
      return true
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setDismissedAt(trigger.start)
      return true
    }
    return false
  }

  return {
    open,
    items,
    pick,
    setPick,
    choose,
    onKeyDown,
    onCaret: (el) => {
      const at = el.selectionStart ?? el.value.length
      setCaret(at)
      // Once the ";" is gone, a later one at the same spot is a new request.
      if (!snippetTrigger(el.value, at)) setDismissedAt(null)
      setPick(0)
    }
  }
}
