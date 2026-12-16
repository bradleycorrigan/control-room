import type { InputHTMLAttributes } from 'react'
import './primitives.css'

export type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  /** A search or filter field: filled, no outline until it has focus. */
  filled?: boolean
  ref?: React.Ref<HTMLInputElement>
}

/** Outlined text input per plan 3 section 1.6: outlined container, 10px
 * side padding, 30px minimum height, accent focus ring at 2px with a 2px offset. */
export default function Input({ className, filled, ...rest }: InputProps): React.JSX.Element {
  const cls = ['cr-input', filled && 'cr-input--filled', className].filter(Boolean).join(' ')
  return <input className={cls} {...rest} />
}
