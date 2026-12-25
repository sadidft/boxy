import { Component, type ErrorInfo, type ReactNode } from 'react';
import i18n from '@/i18n';
import { describeError } from '@/app/errors';

/**
 * The outermost error boundary. If the shell itself cannot render, this still offers a way to get the data out:
 * a plain panel with reload, "go to Boxes" and an emergency export that bypasses the app's components.
 * It uses inline styles with token variables only, so it does not depend on the component classes.
 */

interface State {
  error: unknown;
  exported?: string;
  exportError?: string;
}

const base: Record<string, string | number> = {
  fontFamily: 'var(--font-ui)',
  background: 'var(--bg)',
  color: 'var(--text)',
  minHeight: '100dvh',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 24,
};

const button: Record<string, string | number> = {
  font: 'inherit',
  padding: '6px 12px',
  borderRadius: 6,
  border: '1px solid var(--border-strong)',
  background: 'var(--surface2)',
  color: 'inherit',
  cursor: 'pointer',
};

export class LastResort extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('Boxy could not render', error, info.componentStack);
  }

  private exportNow = async () => {
    try {
      const { emergencyExport } = await import('@/app/backup');
      const name = await emergencyExport();
      this.setState({ exported: name, exportError: undefined });
    } catch (e) {
      this.setState({ exportError: describeError(e) });
    }
  };

  render() {
    if (this.state.error === null) return this.props.children;
    const t = (key: string, fallback: string) => {
      const text = i18n.isInitialized ? i18n.t(key) : key;
      return text === key ? fallback : text;
    };
    return (
      <div style={base} role="alert">
        <div
          style={{
            maxWidth: 520,
            width: '100%',
            border: '1px solid var(--border-strong)',
            borderRadius: 14,
            padding: 20,
            background: 'var(--surface)',
          }}
        >
          <h1 style={{ fontSize: '1.1em', margin: '0 0 8px' }}>
            {t('errors.crashTitle', 'Boxy could not draw its screen.')}
          </h1>
          <p style={{ margin: '0 0 12px', color: 'var(--text-muted)' }}>
            {t(
              'errors.crashBody',
              'Your data is still on this device. Reload to try again, or download a backup first.',
            )}
          </p>
          <pre
            style={{
              whiteSpace: 'pre-wrap',
              fontSize: '0.85em',
              color: 'var(--text-muted)',
              margin: '0 0 12px',
              maxHeight: 120,
              overflow: 'auto',
            }}
          >
            {describeError(this.state.error)}
          </pre>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              style={{
                ...button,
                background: 'var(--accent-fill)',
                color: 'var(--on-accent-fill)',
                borderColor: 'transparent',
              }}
              onClick={() => window.location.reload()}
            >
              {t('errors.reload', 'Reload')}
            </button>
            <button type="button" style={button} onClick={() => void this.exportNow()}>
              {t('errors.emergencyExport', 'Download a backup')}
            </button>
            <a href="/" style={{ ...button, textDecoration: 'none', display: 'inline-block' }}>
              {t('errors.goHome', 'Go to Boxes')}
            </a>
          </div>
          {this.state.exported ? (
            <p style={{ margin: '12px 0 0', color: 'var(--accent)' }}>
              {t('errors.emergencyExported', 'Backup downloaded:')} {this.state.exported}
            </p>
          ) : null}
          {this.state.exportError ? (
            <p style={{ margin: '12px 0 0', color: 'var(--danger)' }}>{this.state.exportError}</p>
          ) : null}
        </div>
      </div>
    );
  }
}
