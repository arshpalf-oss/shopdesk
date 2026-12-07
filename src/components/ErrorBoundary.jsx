// shopdesk — per-route error boundary: a crash on one screen shows a calm
// recovery card instead of a blank white page; the rest of the shell keeps working.
import React from 'react';
import { TriangleAlert, RotateCw, LayoutDashboard } from 'lucide-react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { console.error('shopdesk route error:', error, info); }
  componentDidUpdate(prevProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card card-pad" role="alert" style={{ maxWidth: 520, margin: '60px auto', textAlign: 'center', padding: 34 }}>
        <TriangleAlert size={30} color="var(--amber)" style={{ margin: '0 auto 12px' }} />
        <h2 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 18 }}>This screen tripped over itself</h2>
        <p style={{ color: 'var(--muted)', fontSize: 12.5, lineHeight: 1.65, margin: '10px 0 4px' }}>
          Don't worry — your data is safe. The rest of shopdesk is fine; only this page hit an unexpected error.
        </p>
        <p className="mono" style={{ fontSize: 10.5, color: 'var(--muted-2)', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px', margin: '12px 0 16px', wordBreak: 'break-word' }}>
          {String(this.state.error?.message || this.state.error)}
        </p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
          <button className="btn btn-primary" onClick={() => this.setState({ error: null })}><RotateCw size={15} /> Try again</button>
          <a className="btn btn-ghost" href="/"><LayoutDashboard size={15} /> Dashboard</a>
        </div>
      </div>
    );
  }
}
