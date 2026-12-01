import { Component, Fragment, type ErrorInfo, type ReactNode } from 'react'
import ErrorScreen from './ErrorScreen'

/**
 * Catches a crash in the screen it wraps: the rest of the app keeps working,
 * the screen says what happened with a way back, and the error goes to the
 * app's log with the screen's name, instead of a blank or frozen pane.
 * `resetKey` changes as you move between screens, which clears it. Reload
 * clears it too, and remounts the screen under a new key so its own data
 * hooks fetch again; `onReload` refreshes data held above the screen.
 */
export default class ScreenBoundary extends Component<
  { screen: string; resetKey: string; onReload?: () => void; children: ReactNode },
  { error: Error | null; key: string; attempt: number }
> {
  state = { error: null as Error | null, key: this.props.resetKey, attempt: 0 }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  static getDerivedStateFromProps(
    props: { resetKey: string },
    state: { error: Error | null; key: string }
  ): { error: Error | null; key: string } | null {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    void window.api.invoke('log:rendererError', {
      screen: this.props.screen,
      message: error.message,
      stack: error.stack?.split('\n').slice(0, 8).join('\n'),
      component: info.componentStack?.split('\n').slice(0, 6).join('\n')
    })
  }

  reload = (): void => {
    this.props.onReload?.()
    this.setState((s) => ({ error: null, attempt: s.attempt + 1 }))
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <ErrorScreen screen={this.props.screen} error={this.state.error} onReload={this.reload} />
      )
    }
    return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>
  }
}
