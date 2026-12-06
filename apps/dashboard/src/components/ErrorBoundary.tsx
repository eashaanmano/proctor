import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State {
  error: Error | null;
}

/** A screen that throws shows what happened and a way back, instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Proctor dashboard error', error, info.componentStack);
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className="screen">
        <div className="notice notice--danger" role="alert">
          <div className="notice__body">
            <strong>This screen hit an error and stopped.</strong>
            <span>
              Proctor itself is still enforcing policy; only the view failed. <code>{this.state.error.message}</code>
            </span>
          </div>
          <button type="button" className="btn btn--plain" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      </div>
    );
  }
}
