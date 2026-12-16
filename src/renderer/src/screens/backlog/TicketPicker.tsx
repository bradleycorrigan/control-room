import { Icon } from '../../components/primitives'
import type { JiraBoardData } from '../../api'
import { Picker, type PickerOption } from './Picker'

const CREATE = '__create__'

/**
 * "Create or link a ticket": open tickets to link (or a typed key like
 * PROJ-123), and a first row to create a new one. Shared by the session
 * header and Home's intentions.
 */
export function TicketPicker({
  anchor,
  board,
  canCreate,
  onLink,
  onCreate,
  onClose
}: {
  anchor: HTMLElement
  board: JiraBoardData
  canCreate: boolean
  onLink: (key: string) => void
  onCreate: () => void
  onClose: () => void
}): React.JSX.Element {
  return (
    <Picker
      anchor={anchor}
      title="Create or link a ticket"
      options={[
        ...(canCreate
          ? [{ value: CREATE, label: 'Create a new ticket', icon: <Icon name="Plus" size={12} /> }]
          : []),
        ...board.issues
          .filter((i) => !i.isEpic && i.statusCategory !== 'done')
          .map((i): PickerOption => ({ value: i.key, label: `${i.key} ${i.summary}` }))
      ]}
      emptyText="No tickets match. Type a key, like PROJ-123"
      custom={(text) =>
        /^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(text) ? `Link ${text.toUpperCase()}` : null
      }
      onPick={(value) => (value === CREATE ? onCreate() : onLink(value.toUpperCase()))}
      onClose={onClose}
    />
  )
}
