import React from 'react';

/** A rendering error must never leave a blank page: show it and offer a reload. */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Błąd panelu:', error, info.componentStack);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{ padding: 32, color: '#e9ecf8', fontFamily: 'system-ui, sans-serif', background: '#0b0d14', minHeight: '100vh' }}>
        <h2 style={{ fontSize: 20, fontWeight: 700, marginBottom: 12 }}>Panel napotkał błąd</h2>
        <p style={{ marginBottom: 12 }}>Pipeline działa dalej w tle — to tylko błąd widoku. Skopiuj poniższy tekst, jeśli zgłaszasz problem.</p>
        <pre style={{ whiteSpace: 'pre-wrap', background: '#1a1d2b', padding: 16, borderRadius: 12, fontSize: 12 }}>{String(this.state.error.stack ?? this.state.error.message)}</pre>
        <button onClick={() => location.reload()} style={{ marginTop: 16, padding: '10px 18px', borderRadius: 10, background: '#7c5cff', color: 'white', fontWeight: 700 }}>
          Odśwież panel
        </button>
      </div>
    );
  }
}
