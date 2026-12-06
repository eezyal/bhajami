'use client';

import { useEffect, useState } from 'react';
import { readDailyActivityLog, recordActivityEvent } from '@/lib/activity-logger';

export default function GlobalErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [sending, setSending] = useState(false);
  const [sentId, setSentId] = useState<string | null>(null);
  const [sendErr, setSendErr] = useState<string | null>(null);

  useEffect(() => {
    recordActivityEvent('crash', {
      source: 'next.global_error',
      errorName: (error?.name || 'GlobalError').slice(0, 48),
      digest: error?.digest ? String(error.digest).slice(0, 40) : undefined,
      route: typeof window !== 'undefined' ? window.location.pathname : '/',
    });
  }, [error]);

  async function handleQuickCrashReport() {
    setSending(true);
    setSendErr(null);
    try {
      const log = readDailyActivityLog();
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: 'crash',
          message: `Root crash boundary (${error?.name || 'Error'}${error?.digest ? ` · ${error.digest}` : ''})`,
          platform:
            typeof window !== 'undefined' && window.innerWidth < 768
              ? 'web_mobile'
              : 'web_desktop',
          appVersion: '0.1.0',
          route: typeof window !== 'undefined' ? window.location.pathname : '/',
          activityLog: log,
        }),
      });
      const data = (await res.json()) as { id?: string; error?: string };
      if (!res.ok) {
        setSendErr(data.error || 'Unable to submit crash report.');
        return;
      }
      setSentId(data.id || 'submitted');
    } catch {
      setSendErr('Network error while sending crash report.');
    } finally {
      setSending(false);
    }
  }

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          padding: '24px 16px',
          fontFamily: 'system-ui, -apple-system, sans-serif',
          background: '#f8f9f7',
          color: '#1e1c1a',
        }}
      >
        <main
          style={{
            maxWidth: '500px',
            width: '100%',
            background: '#ffffff',
            border: '1px solid #dfd8ce',
            borderRadius: '16px',
            padding: '24px',
            display: 'grid',
            gap: '14px',
          }}
        >
          <h1 style={{ margin: 0, fontSize: '1.3rem' }}>
            Sairam — bhaJamISai Encountered an Error
          </h1>
          <p style={{ margin: 0, color: '#5c554c', lineHeight: 1.55 }}>
            Please reload or try again. You can also send today&rsquo;s privacy-safe diagnostic log
            to help us fix this quickly.
          </p>
          {sentId && (
            <p style={{ margin: 0, color: '#1b6b3a', fontWeight: 600 }}>
              Crash report submitted (Ref: {sentId}). Thank you!
            </p>
          )}
          {sendErr && (
            <p role="alert" style={{ margin: 0, color: '#b42318' }}>
              {sendErr}
            </p>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
            <button
              type="button"
              onClick={reset}
              style={{
                padding: '10px 16px',
                borderRadius: '999px',
                border: 'none',
                background: '#7b532f',
                color: '#ffffff',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Try Again
            </button>
            {!sentId && (
              <button
                type="button"
                disabled={sending}
                onClick={handleQuickCrashReport}
                style={{
                  padding: '10px 16px',
                  borderRadius: '999px',
                  border: '1px solid #c9bfb2',
                  background: '#ffffff',
                  color: '#1e1c1a',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {sending ? 'Sending Report…' : 'Report This Crash'}
              </button>
            )}
          </div>
        </main>
      </body>
    </html>
  );
}
