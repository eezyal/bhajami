'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AppFeedbackRecord, FeedbackStatus } from '@/lib/feedback-store';

interface AdminFeedbackPanelProps {
  getAuthHeaders: () => Promise<Record<string, string>>;
  onNewCountChange?: (newCount: number) => void;
}

const CATEGORY_LABELS: Record<AppFeedbackRecord['category'], string> = {
  bug: 'Bug Report',
  crash: 'App Crash',
  lyrics_audio: 'Lyrics / Audio',
  suggestion: 'Feature Idea',
  general: 'General',
};

const PLATFORM_LABELS: Record<AppFeedbackRecord['platform'], string> = {
  web_desktop: 'Web Desktop',
  web_mobile: 'Web Mobile',
  ios: 'iOS App',
  android: 'Android App',
  unknown: 'Unknown',
};

export function AdminFeedbackPanel({
  getAuthHeaders,
  onNewCountChange,
}: AdminFeedbackPanelProps) {
  const [items, setItems] = useState<AppFeedbackRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | FeedbackStatus>('all');
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedLogs, setExpandedLogs] = useState<Record<string, boolean>>({});

  const loadFeedback = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/feedback', { headers, cache: 'no-store' });
      const json = (await res.json().catch(() => ({}))) as {
        feedback?: AppFeedbackRecord[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || `Unable to load feedback (HTTP ${res.status})`);
      }
      const list = Array.isArray(json.feedback) ? json.feedback : [];
      setItems(list);
      onNewCountChange?.(list.filter((i) => i.status === 'new').length);
      setNoteDrafts((prev) => {
        const next = { ...prev };
        for (const item of list) {
          if (next[item.id] === undefined) {
            next[item.id] = item.adminNote || '';
          }
        }
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load app feedback.');
    } finally {
      setLoading(false);
    }
  }, [getAuthHeaders, onNewCountChange]);

  useEffect(() => {
    void loadFeedback();
  }, [loadFeedback]);

  const counts = useMemo(() => {
    let newCount = 0;
    let reviewedCount = 0;
    let resolvedCount = 0;
    for (const item of items) {
      if (item.status === 'new') newCount++;
      else if (item.status === 'reviewed') reviewedCount++;
      else if (item.status === 'resolved') resolvedCount++;
    }
    return { total: items.length, newCount, reviewedCount, resolvedCount };
  }, [items]);

  const visibleItems = useMemo(
    () => (filter === 'all' ? items : items.filter((item) => item.status === filter)),
    [filter, items],
  );

  const handleUpdateStatus = async (item: AppFeedbackRecord, nextStatus: FeedbackStatus) => {
    setBusyId(item.id);
    setError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/feedback/${encodeURIComponent(item.id)}`, {
        method: 'PATCH',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          status: nextStatus,
          adminNote: noteDrafts[item.id] ?? item.adminNote ?? '',
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        feedback?: AppFeedbackRecord;
        error?: string;
      };
      if (!res.ok || !json.feedback) {
        throw new Error(json.error || `Update failed (HTTP ${res.status})`);
      }
      setItems((prev) => {
        const nextList = prev.map((entry) => (entry.id === item.id ? json.feedback! : entry));
        onNewCountChange?.(nextList.filter((i) => i.status === 'new').length);
        return nextList;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update feedback status.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div style={{ display: 'grid', gap: '1rem' }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '0.6rem',
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: '1.12rem' }}>App Feedback &amp; Crash Triage</h2>
          <p className="field-hint" style={{ margin: '0.2rem 0 0' }}>
            Review user bug reports, crash logs, and suggestions with privacy-safe daily activity timelines.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          disabled={loading}
          onClick={() => void loadFeedback()}
        >
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }} role="group" aria-label="Filter feedback by status">
        {(
          [
            { id: 'all', label: `All (${counts.total})` },
            { id: 'new', label: `New (${counts.newCount})` },
            { id: 'reviewed', label: `Reviewed (${counts.reviewedCount})` },
            { id: 'resolved', label: `Resolved (${counts.resolvedCount})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`btn btn-sm ${filter === tab.id ? 'btn-primary' : ''}`}
            onClick={() => setFilter(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="control-box" role="alert" style={{ borderColor: 'var(--danger)' }}>
          <strong style={{ color: 'var(--danger)' }}>Error:</strong> {error}
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className="control-box">
          <p className="field-hint" style={{ margin: 0 }}>
            Loading app feedback reports…
          </p>
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="control-box">
          <p className="field-hint" style={{ margin: 0 }}>
            No feedback reports in this view.
          </p>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: '0.9rem' }}>
          {visibleItems.map((item) => {
            const events = item.activityLog?.events ?? [];
            const isLogOpen = Boolean(expandedLogs[item.id]);
            const isBusy = busyId === item.id;
            return (
              <article key={item.id} className="control-box" style={{ display: 'grid', gap: '0.65rem' }}>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.45rem',
                  }}
                >
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', alignItems: 'center' }}>
                    <span
                      className={`badge ${
                        item.status === 'resolved'
                          ? 'badge-verified'
                          : item.status === 'reviewed'
                            ? 'badge-info-requested'
                            : 'badge-pending'
                      }`}
                    >
                      {item.status}
                    </span>
                    <span className="badge badge-type">
                      {CATEGORY_LABELS[item.category] || item.category}
                    </span>
                    <span className="badge">
                      {PLATFORM_LABELS[item.platform] || item.platform}
                      {item.appVersion ? ` v${item.appVersion}` : ''}
                    </span>
                    {item.route && <span className="badge">{item.route}</span>}
                    {item.theme && <span className="badge">Theme: {item.theme}</span>}
                    {item.viewport && <span className="badge">{item.viewport}</span>}
                  </div>
                  <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }} suppressHydrationWarning>
                    {new Date(item.createdAt).toLocaleString()}
                  </span>
                </div>

                <p style={{ margin: 0, whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{item.message}</p>

                {item.activityLog && (
                  <div
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: '10px',
                      padding: '0.6rem 0.75rem',
                    }}
                  >
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-expanded={isLogOpen}
                      onClick={() =>
                        setExpandedLogs((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                      }
                    >
                      {isLogOpen ? '▾ Hide' : '▸ View'} Attached Daily Activity Log ({events.length}{' '}
                      events · {item.activityLog.date})
                    </button>

                    {isLogOpen && (
                      <div style={{ marginTop: '0.6rem', display: 'grid', gap: '0.45rem' }}>
                        {events.length === 0 ? (
                          <p className="field-hint" style={{ margin: 0 }}>
                            Activity log attached with 0 events.
                          </p>
                        ) : (
                          <pre
                            style={{
                              margin: 0,
                              padding: '0.65rem',
                              borderRadius: '8px',
                              background: 'var(--bg-subtle, rgba(0,0,0,0.06))',
                              fontSize: '0.76rem',
                              overflowX: 'auto',
                              maxHeight: '260px',
                            }}
                          >
                            {events
                              .map(
                                (ev) =>
                                  `${ev.t}  [${ev.act}]${ev.d ? `  ${JSON.stringify(ev.d)}` : ''}`,
                              )
                              .join('\n')}
                          </pre>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div
                  style={{
                    display: 'grid',
                    gap: '0.5rem',
                    paddingTop: '0.4rem',
                    borderTop: '1px solid var(--border)',
                  }}
                >
                  <label htmlFor={`fb-note-${item.id}`} className="field-hint" style={{ margin: 0 }}>
                    Internal Admin Triage Note (optional)
                  </label>
                  <input
                    id={`fb-note-${item.id}`}
                    type="text"
                    className="input"
                    placeholder="Add triage notes or linked fix commit…"
                    value={noteDrafts[item.id] ?? ''}
                    onChange={(e) =>
                      setNoteDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                    }
                  />
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', alignItems: 'center' }}>
                    {item.status !== 'reviewed' && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={isBusy}
                        onClick={() => void handleUpdateStatus(item, 'reviewed')}
                      >
                        Mark Reviewed
                      </button>
                    )}
                    {item.status !== 'resolved' && (
                      <button
                        type="button"
                        className="btn btn-sm btn-success"
                        disabled={isBusy}
                        onClick={() => void handleUpdateStatus(item, 'resolved')}
                      >
                        Mark Resolved
                      </button>
                    )}
                    {item.status !== 'new' && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={isBusy}
                        onClick={() => void handleUpdateStatus(item, 'new')}
                      >
                        Reopen (New)
                      </button>
                    )}
                    {item.reviewedBy && item.reviewedAt && (
                      <span className="field-hint" style={{ margin: 0 }} suppressHydrationWarning>
                        Updated by {item.reviewedBy} at {new Date(item.reviewedAt).toLocaleString()}
                      </span>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
