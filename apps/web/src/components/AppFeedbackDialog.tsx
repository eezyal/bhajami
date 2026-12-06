'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { DailyActivityLog } from '@bhajami/shared';
import { readDailyActivityLog, recordActivityEvent } from '@/lib/activity-logger';
import type { FeedbackCategory } from '@/lib/feedback-store';
import { isTurnstileConfigured, TurnstileWidget } from './TurnstileWidget';

interface AppFeedbackDialogProps {
  open: boolean;
  onClose: () => void;
  initialCategory?: FeedbackCategory;
  initialMessage?: string;
}

const CATEGORY_OPTIONS: ReadonlyArray<{ value: FeedbackCategory; label: string }> = [
  { value: 'bug', label: 'Bug / Something broken' },
  { value: 'crash', label: 'App Crash Report' },
  { value: 'lyrics_audio', label: 'Lyrics / Audio Playback Issue' },
  { value: 'suggestion', label: 'Feature Suggestion' },
  { value: 'general', label: 'General Feedback' },
];

export function AppFeedbackDialog({
  open,
  onClose,
  initialCategory = 'general',
  initialMessage = '',
}: AppFeedbackDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [category, setCategory] = useState<FeedbackCategory>(initialCategory);
  const [message, setMessage] = useState(initialMessage);
  const [includeLog, setIncludeLog] = useState(true);
  const [activityLog, setActivityLog] = useState<DailyActivityLog | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submittedId, setSubmittedId] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      setCategory(initialCategory);
      setMessage(initialMessage);
      setIncludeLog(true);
      setErrorMsg(null);
      setSubmittedId(null);
      setTurnstileToken(null);
      recordActivityEvent('feedback_open', { category: initialCategory });
      setActivityLog(readDailyActivityLog());

      if (!dialog.open) {
        dialog.returnValue = '';
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, initialCategory, initialMessage]);

  // Safari fallback for `<dialog closedby="any">` light-dismiss (per Modern Web Guidance)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      onClose();
    };
    dialog.addEventListener('close', handleClose);

    if (typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
      const handleBackdropClick = (event: MouseEvent) => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        const inside =
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width;
        if (!inside) {
          dialog.close();
        }
      };
      dialog.addEventListener('click', handleBackdropClick);
      return () => {
        dialog.removeEventListener('close', handleClose);
        dialog.removeEventListener('click', handleBackdropClick);
      };
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
    };
  }, [onClose]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleanMessage = message.trim();
    if (cleanMessage.length < 3) {
      setErrorMsg('Please enter at least a few words describing your feedback or issue.');
      return;
    }
    if (isTurnstileConfigured() && !turnstileToken) {
      setErrorMsg('Please complete the verification check before sending.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const latestLog = includeLog ? readDailyActivityLog() : null;
      const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 768;
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category,
          message: cleanMessage,
          platform: isMobileViewport ? 'web_mobile' : 'web_desktop',
          appVersion: '0.1.0',
          viewport:
            typeof window !== 'undefined'
              ? `${window.innerWidth}x${window.innerHeight}`
              : undefined,
          theme:
            typeof document !== 'undefined'
              ? document.documentElement.dataset.theme || 'stillness-minimal'
              : undefined,
          route: typeof window !== 'undefined' ? window.location.pathname : '/',
          activityLog: latestLog,
          turnstileToken,
        }),
      });
      const json = (await res.json()) as { id?: string; error?: string };
      if (!res.ok) {
        setErrorMsg(json.error || 'Unable to submit feedback right now.');
        return;
      }
      setSubmittedId(json.id || 'submitted');
    } catch {
      setErrorMsg('Network error while sending feedback. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby={titleId}
      className="modal-dialog"
      style={{ maxWidth: '540px', width: 'min(94vw, 540px)' }}
    >
      <div className="modal-panel">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.75rem',
            marginBottom: '0.75rem',
          }}
        >
          <div>
            <h2 id={titleId} style={{ margin: 0, fontSize: '1.2rem' }}>
              App Feedback &amp; Crash Report
            </h2>
            <p className="field-hint" style={{ margin: '0.15rem 0 0' }}>
              Sairam! Help us improve bhaJamISai — no personal info is required.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close App Feedback dialog"
          >
            Close
          </button>
        </div>

        {submittedId ? (
          <div className="control-box" style={{ display: 'grid', gap: '0.65rem' }}>
            <p style={{ margin: 0, fontWeight: 600 }}>
              Thank you — your feedback has been received!
            </p>
            <p className="field-hint" style={{ margin: 0 }}>
              Reference ID: <code>{submittedId}</code>
              {includeLog && activityLog
                ? ` · Attached ${activityLog.events.length} privacy-safe activity events from ${activityLog.date} UTC.`
                : ''}
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => dialogRef.current?.close()}
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} style={{ display: 'grid', gap: '0.75rem' }}>
            <div className="form-field">
              <label htmlFor="app-feedback-category">Topic</label>
              <select
                id="app-feedback-category"
                className="select-control"
                value={category}
                onChange={(e) => setCategory(e.target.value as FeedbackCategory)}
              >
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="app-feedback-message">What happened or what can we improve?</label>
              <textarea
                id="app-feedback-message"
                className="textarea-control"
                rows={4}
                required
                minLength={3}
                maxLength={2000}
                placeholder="Describe the bug, crash, or idea..."
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
            </div>

            <div className="control-box" style={{ fontSize: '0.84rem', display: 'grid', gap: '0.45rem' }}>
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={includeLog}
                  onChange={(e) => setIncludeLog(e.target.checked)}
                  style={{ marginTop: '0.2rem' }}
                />
                <span>
                  <strong>Include today&rsquo;s privacy-safe activity log</strong> (
                  {activityLog?.events.length ?? 0} events on {activityLog?.date ?? 'today'} UTC).
                  Contains only screens visited, script switches, and error codes — never your
                  name, email, search text, or account ID.
                </span>
              </label>

              {includeLog && activityLog && (
                <details>
                  <summary style={{ cursor: 'pointer', color: 'var(--accent)', fontWeight: 600 }}>
                    Preview attached diagnostic log ({activityLog.events.length} events)
                  </summary>
                  <pre
                    style={{
                      margin: '0.4rem 0 0',
                      padding: '0.5rem',
                      maxHeight: '140px',
                      overflow: 'auto',
                      fontSize: '0.74rem',
                      background: 'var(--bg)',
                      borderRadius: '8px',
                      border: '1px solid var(--border)',
                    }}
                  >
                    {JSON.stringify(activityLog, null, 2)}
                  </pre>
                </details>
              )}
            </div>

            <TurnstileWidget onToken={setTurnstileToken} />

            {errorMsg && (
              <p role="alert" style={{ color: 'var(--danger)', fontSize: '0.88rem', margin: 0 }}>
                {errorMsg}
              </p>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
              <button
                type="button"
                className="btn"
                onClick={() => dialogRef.current?.close()}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? 'Sending…' : 'Send Feedback'}
              </button>
            </div>
          </form>
        )}
      </div>
    </dialog>
  );
}
