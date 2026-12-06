'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { recordActivityEvent } from '@/lib/activity-logger';
import { AppFeedbackDialog } from '@/components/AppFeedbackDialog';

export default function AppErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [feedbackOpen, setFeedbackOpen] = useState(false);

  useEffect(() => {
    recordActivityEvent('crash', {
      source: 'next.error',
      errorName: (error?.name || 'Error').slice(0, 48),
      digest: error?.digest ? String(error.digest).slice(0, 40) : undefined,
      route: typeof window !== 'undefined' ? window.location.pathname : '/',
    });
  }, [error]);

  const prefill = `Unexpected screen crash (${error?.name || 'Error'}${error?.digest ? ` · digest ${error.digest}` : ''}).`;

  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        padding: '24px 16px',
        background: 'var(--bg)',
        color: 'var(--ink)',
      }}
    >
      <div
        className="control-box"
        style={{
          maxWidth: '520px',
          width: '100%',
          padding: '1.5rem',
          display: 'grid',
          gap: '0.85rem',
        }}
      >
        <h1 style={{ margin: 0, fontSize: '1.35rem' }}>Sairam — Something Went Unexpectedly Wrong</h1>
        <p style={{ margin: 0, color: 'var(--muted)', lineHeight: 1.55 }}>
          We ran into an unexpected error rendering this screen. Your saved preferences and library
          are safe. You can retry right away or send a quick privacy-safe crash report with
          today&rsquo;s activity log attached.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
          <button type="button" className="btn btn-primary" onClick={reset}>
            Try Again
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => setFeedbackOpen(true)}
          >
            Report This Crash
          </button>
          <Link href="/" className="btn">
            Return Home
          </Link>
        </div>
      </div>

      <AppFeedbackDialog
        open={feedbackOpen}
        onClose={() => setFeedbackOpen(false)}
        initialCategory="crash"
        initialMessage={prefill}
      />
    </main>
  );
}
