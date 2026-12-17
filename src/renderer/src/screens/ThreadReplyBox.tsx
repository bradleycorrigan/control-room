import { Button } from '../components/primitives'

/** The reply box inside a thread card or a one-session card: a text box, Send and Cancel. */
export default function ThreadReplyBox({
  title,
  draft,
  setDraft,
  send,
  cancel
}: {
  title: string
  draft: string
  setDraft: (v: string) => void
  send: () => void
  cancel: () => void
}): React.JSX.Element {
  return (
    <>
      <textarea
        className="chief-quote-edit"
        data-chief-thread-input
        aria-label={`Reply to ${title}`}
        placeholder={`Reply to ${title}`}
        autoFocus
        rows={2}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            send()
          }
        }}
      />
      <div className="chief-item-actions">
        <Button
          variant="filled"
          size="compact"
          data-chief-thread-send
          disabled={!draft.trim()}
          onClick={send}
        >
          Send
        </Button>
        <Button variant="ghost" size="compact" onClick={cancel}>
          Cancel
        </Button>
      </div>
    </>
  )
}
