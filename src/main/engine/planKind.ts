// What a Today line in the chief's plan is: work to start a session for, a
// question for the chief to look up, or a note to tick off. Pure, so
// scripts/verify-plan-kind.ts runs it as it is.

export type PlanKind = 'session' | 'ask' | 'note'

export const PLAN_KINDS: PlanKind[] = ['session', 'ask', 'note']

const TICKET_KEY = /\b[A-Z][A-Z0-9]+-\d+\b/
const QUESTION_START =
  /^(has|have|did|does|is|are|any|anything|what|when|where|who|why|how|check whether|find out)\b/i
const WORK_START =
  /^(fix|build|add|investigate|look into|refactor|update|remove|migrate|debug|write|make|set up|create)\b/i

export const isPlanKind = (v: unknown): v is PlanKind => PLAN_KINDS.includes(v as PlanKind)

/** The kind a line gets until you change it. `linked`: it already has a session or ticket. */
export function planKind(text: string, linked = false): PlanKind {
  const t = text
    .trim()
    .replace(/^[-*•\s]+/, '')
    .trim()
  if (t.endsWith('?') || QUESTION_START.test(t)) return 'ask'
  if (linked || TICKET_KEY.test(t) || WORK_START.test(t)) return 'session'
  return 'note'
}
