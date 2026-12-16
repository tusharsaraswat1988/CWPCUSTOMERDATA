import React from 'react';

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    console.error('[CWP React Admin ErrorBoundary]', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="p-6 max-w-xl mx-auto my-8 bg-white rounded-2xl border border-rose-200 shadow-sm">
          <div className="flex items-center gap-3 text-rose-700 mb-3">
            <span className="material-symbols-outlined">error</span>
            <h2 className="text-base font-semibold">Something went wrong in this module</h2>
          </div>
          <p className="text-sm text-slate-600 mb-4">
            {this.state.error?.message || 'An unexpected rendering error occurred.'}
          </p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, error: null })}
              className="px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
            >
              Retry Module
            </button>
            <a
              href="/admin/dashboard"
              className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 text-sm font-medium hover:bg-slate-50"
            >
              Return to Command Centre
            </a>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
