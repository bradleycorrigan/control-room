import { useEffect, useState } from 'react'
import { Icon } from './primitives'
import { Picker, type PickerOption } from '../screens/backlog/Picker'
import { loadJiraBoard, type JiraIssue } from '../api'

/** The tickets shown before you type; the rest are found by a search. */
const SHOWN = 30
const KEY = /^[A-Z][A-Z0-9]+-\d+$/

/**
 * A Jira ticket chooser, hung off a menu row: your open tickets first, then
 * the rest of the board's open ones by search. Type a key that isn't listed
 * to use it anyway. Opened by the new-session box's Attach menu.
 */
export function TicketPickerPanel({
  anchor,
  onPick,
  onClose
}: {
  anchor: HTMLElement
  onPick: (t: { key: string; summary: string; url: string }) => void
  onClose: () => void
}): React.JSX.Element | null {
  const [issues, setIssues] = useState<JiraIssue[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void loadJiraBoard().then((r) => {
      if (!live) return
      if (r.ok) setIssues(r.value.issues)
      else setError(r.error)
    })
    return () => {
      live = false
    }
  }, [])
  if (!issues && !error) return null
  const open = (issues ?? [])
    .filter((i) => !i.isEpic && i.statusCategory !== 'done')
    .sort((a, b) => Number(b.assignedToMe) - Number(a.assignedToMe))
  const options: PickerOption[] = open.map((i, n) => ({
    value: i.key,
    label: `${i.key} ${i.summary}`,
    icon: <Icon name="Ticket" size={14} />,
    searchOnly: n >= SHOWN
  }))
  return (
    <Picker
      anchor={anchor}
      title="Find a ticket, or type its key"
      options={options}
      emptyText={error ? `Jira: ${error}` : 'No open tickets'}
      searchHint="older"
      placement="right-start"
      submenu
      custom={(text) => {
        const key = text.trim().toUpperCase()
        return KEY.test(key) && !open.some((i) => i.key === key) ? `Use ${key}` : null
      }}
      onClose={onClose}
      onPick={(value) => {
        const key = value.trim().toUpperCase()
        const known = (issues ?? []).find((i) => i.key === key)
        if (known) {
          onPick({ key, summary: known.summary, url: known.url })
          return
        }
        // A key that isn't on the board: its link from the board's site.
        const site = (issues ?? [])[0]?.url.replace(/\/browse\/.*$/, '')
        onPick({ key, summary: '', url: site ? `${site}/browse/${key}` : key })
      }}
    />
  )
}
