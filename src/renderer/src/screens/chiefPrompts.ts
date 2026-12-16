import type { PendingPrompt, PromptAnswer } from '../../../main/engine/prompts'

/** What a held prompt lets you answer without leaving the chief. */
export function promptAnswers(p: PendingPrompt): { label: string; answer: PromptAnswer }[] {
  if (p.kind === 'question') {
    const q = p.questions[0]
    if (p.questions.length !== 1 || !q || q.multiSelect) return []
    return q.options.map((o) => ({
      label: o.label,
      answer: { kind: 'answers', answers: { [q.question]: o.label } }
    }))
  }
  if (p.kind === 'permission') {
    return [
      { label: 'Allow', answer: { kind: 'allow' } },
      ...(p.canAlwaysAllow
        ? [{ label: 'Always allow', answer: { kind: 'allowAlways' } as PromptAnswer }]
        : []),
      { label: 'Deny', answer: { kind: 'deny' } }
    ]
  }
  return []
}
