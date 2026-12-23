import React from 'react';
import { AppIcon } from './AppIcon';

export function isChunkLoadError(error) {
  const msg = String(error?.message || error || '');
  return /Failed to fetch dynamically imported module|Loading chunk|Importing a module script failed|error loading dynamically imported module/i.test(msg);
}

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    console.error('[CWP React Admin ErrorBoundary]', {
      message: error?.message,
      name: error?.name,
      componentStack: info?.componentStack?.slice(0, 400),
    });
  }

  render() {
    if (this.state.hasError) {
      const chunkError = isChunkLoadError(this.state.error);
      const rawMessage = String(this.state.error?.message || '');
      const safeMessage = chunkError
        ? 'A newer version of CWP Admin was deployed. Reload the page to load the latest workspace.'
        : (rawMessage && !/stack|sql|postgres|relation |syntax error/i.test(rawMessage)
            ? rawMessage
            : 'An unexpected rendering error occurred.');

      return (
        <div role="alert" className="p-6 max-w-xl mx-auto my-8 bg-white rounded-2xl border border-rose-200 shadow-sm">
          <div className="flex items-center gap-3 text-rose-700 mb-3">
            <AppIcon name={chunkError ? 'refresh' : 'error'} size={20} />
            <h2 className="text-base font-semibold">
              {chunkError ? 'Application Update Available' : 'Something went wrong in this module'}
            </h2>
          </div>
          <p className="text-sm text-slate-600 mb-4">{safeMessage}</p>
          <div className="flex flex-wrap items-center gap-3">
            {chunkError ? (
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 cursor-pointer"
              >
                Reload Application
              </button>
            ) : (
              <button
                type="button"
                onClick={() => this.setState({ hasError: false, error: null })}
                className="px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 cursor-pointer"
              >
                Retry Module
              </button>
            )}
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
