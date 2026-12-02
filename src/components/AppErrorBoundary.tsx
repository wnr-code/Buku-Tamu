import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { reportError } from '../lib/reporting';

interface State { failed: boolean }

export class AppErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State { return { failed: true }; }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    void reportError(new Error(`${error.message}\n${info.componentStack || ''}`), 'react-boundary');
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="app-error-boundary">
      <div className="app-error-boundary__mark"><AlertTriangle size={30} /></div>
      <p className="eyebrow">Tampilan perlu dipulihkan</p>
      <h1>Terjadi kendala yang tidak terduga.</h1>
      <p>Data lokal dan antrean tamu tidak dihapus. Muat ulang tampilan untuk mencoba kembali; laporan akan dikirim bila endpoint diagnostik sudah dikonfigurasi.</p>
      <button className="button button--primary button--lg" onClick={() => window.location.reload()}><RefreshCw size={18} />Muat ulang aplikasi</button>
    </main>;
  }
}
