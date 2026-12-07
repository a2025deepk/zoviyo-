import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let readable = error.message || 'An unexpected error occurred.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string; path?: string };
      if (parsed?.error) {
        readable = `${parsed.error}${parsed.path ? ` (${parsed.operationType} ${parsed.path})` : ''}`;
      }
    } catch {
      // Plain error message
    }
    return { hasError: true, message: readable };
  }

  componentDidCatch(error: Error) {
    console.error('Zoviyo ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#FAF8F7] p-6">
          <div className="max-w-md w-full bg-white rounded-3xl p-7 shadow-sm border border-[#ECE5E2] text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl zoviyo-gradient text-white flex items-center justify-center mx-auto">
              <AlertTriangle className="w-7 h-7" />
            </div>
            <h2 className="text-xl font-bold text-[#1D1719]">Something went wrong</h2>
            <p className="text-sm text-[#6E6267] leading-relaxed break-words">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full h-12 rounded-2xl zoviyo-gradient text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] transition-transform"
            >
              <RotateCcw className="w-4 h-4" />
              Reload Zoviyo
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
