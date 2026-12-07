'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AdminMetricsPayload } from '@/lib/admin-metrics';

interface AdminMetricsPanelProps {
  getAuthHeaders: () => Promise<Record<string, string>>;
  onOpenFeedbackTab?: () => void;
}

const SCRIPT_LABELS: Record<string, string> = {
  roman: 'English / Roman',
  devanagari: 'Devanagari',
  telugu: 'Telugu',
  tamil: 'Tamil',
  kannada: 'Kannada',
  malayalam: 'Malayalam',
  bengali: 'Bengali',
  gujarati: 'Gujarati',
  gurmukhi: 'Gurmukhi',
  odia: 'Odia',
  japanese: 'Japanese',
  russian: 'Russian',
  auto: 'Auto',
};

function labelForScript(code: string): string {
  const key = code.trim().toLowerCase();
  return SCRIPT_LABELS[key] || key.charAt(0).toUpperCase() + key.slice(1);
}

export function AdminMetricsPanel({
  getAuthHeaders,
  onOpenFeedbackTab,
}: AdminMetricsPanelProps) {
  const [metrics, setMetrics] = useState<AdminMetricsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scriptWindow, setScriptWindow] = useState<'1d' | '7d' | '30d'>('7d');

  const fetchMetrics = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const headers = await getAuthHeaders();
        const url = forceRefresh ? '/api/admin/metrics?refresh=1' : '/api/admin/metrics';
        const res = await fetch(url, { headers, cache: 'no-store' });
        const json = (await res.json().catch(() => ({}))) as Partial<AdminMetricsPayload> & {
          error?: string;
        };
        if (!res.ok) {
          throw new Error(json.error || `Failed to load metrics (HTTP ${res.status})`);
        }
        setMetrics(json as AdminMetricsPayload);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load admin metrics.');
      } finally {
        setLoading(false);
      }
    },
    [getAuthHeaders],
  );

  useEffect(() => {
    void fetchMetrics(false);
  }, [fetchMetrics]);

  const ga4ScriptRows = useMemo(() => {
    if (!metrics) return [];
    return metrics.ga4.scriptUsage[scriptWindow] ?? [];
  }, [metrics, scriptWindow]);

  const signedInScriptRows = useMemo(() => {
    if (!metrics) return [];
    return Object.entries(metrics.signedIn.scriptCounts)
      .map(([script, count]) => ({ script, count }))
      .sort((a, b) => b.count - a.count || a.script.localeCompare(b.script));
  }, [metrics]);

  const maxTrendDau = useMemo(() => {
    if (!metrics?.ga4.trend30d.length) return 1;
    return Math.max(1, ...metrics.ga4.trend30d.map((p) => p.active1d));
  }, [metrics]);

  const totalGa4ScriptUsers = useMemo(
    () => ga4ScriptRows.reduce((sum, r) => sum + (r.users || r.events), 0),
    [ga4ScriptRows],
  );

  const totalSignedInScripts = useMemo(
    () => signedInScriptRows.reduce((sum, r) => sum + r.count, 0),
    [signedInScriptRows],
  );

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
          <h2 style={{ margin: 0, fontSize: '1.12rem' }}>Live Traffic &amp; Script Metrics</h2>
          <p className="field-hint" style={{ margin: '0.2rem 0 0' }}>
            GA4 Data API (5-min server cache) + exact daily signed-in preference rollup (`$0`).
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          {metrics && (
            <span className="badge" suppressHydrationWarning>
              Updated {new Date(metrics.generatedAt).toLocaleTimeString()}
              {metrics.fromCache ? ' · cached' : ''}
            </span>
          )}
          <button
            type="button"
            className="btn btn-sm"
            disabled={loading}
            onClick={() => void fetchMetrics(true)}
          >
            {loading ? 'Refreshing…' : 'Refresh Now'}
          </button>
        </div>
      </div>

      {error && (
        <div className="control-box" role="alert" style={{ borderColor: 'var(--danger)' }}>
          <strong style={{ color: 'var(--danger)' }}>Metrics Error:</strong> {error}
        </div>
      )}

      {loading && !metrics ? (
        <div className="control-box">
          <p className="field-hint" style={{ margin: 0 }}>
            Loading live analytics and signed-in rollup…
          </p>
        </div>
      ) : metrics ? (
        <>
          {!metrics.ga4.configured && (
            <div className="control-box" style={{ display: 'grid', gap: '0.35rem' }}>
              <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                GA4 Data API Setup Pending (Optional `$0` Activation)
              </div>
              <p className="field-hint" style={{ margin: 0 }}>
                To populate Live Concurrent Users and DAU/WAU/MAU charts, add{' '}
                <code>GA4_PROPERTY_ID</code> (numeric property ID) and{' '}
                <code>NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID</code> in <code>apphosting.yaml</code>,
                register custom event dimension <code>script</code> in GA4 Admin, and grant{' '}
                <strong>Viewer</strong> access on the GA4 property to your Firebase service account.
                Exact signed-in script counts and feedback triage work right away without GA4.
              </p>
            </div>
          )}

          {metrics.ga4.configured && metrics.ga4.error && (
            <div className="control-box" style={{ borderColor: 'var(--warning, #d97706)' }}>
              <strong>GA4 Query Notice:</strong> {metrics.ga4.error}
            </div>
          )}

          {/* Top KPI Strip: Live Concurrent + DAU / WAU / MAU + Signed-in */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
              gap: '0.75rem',
            }}
          >
            <article className="control-box" aria-label="Live Concurrent Users">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.78rem', color: 'var(--muted)' }}>
                <span
                  aria-hidden="true"
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    background: metrics.ga4.realtime.totalActiveUsers > 0 ? '#16a34a' : 'var(--muted)',
                    display: 'inline-block',
                  }}
                />
                LIVE NOW (GA4 REALTIME)
              </div>
              <div style={{ fontSize: '1.85rem', fontWeight: 800, marginTop: '0.25rem' }}>
                {metrics.ga4.realtime.totalActiveUsers.toLocaleString()}
              </div>
              <div className="field-hint" style={{ marginTop: '0.25rem' }}>
                Web {metrics.ga4.realtime.webUsers} · iOS {metrics.ga4.realtime.iosUsers} · Android{' '}
                {metrics.ga4.realtime.androidUsers}
              </div>
            </article>

            <article className="control-box" aria-label="Daily Active Users">
              <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>DAU (1-DAY ACTIVE)</div>
              <div style={{ fontSize: '1.85rem', fontWeight: 800, marginTop: '0.25rem' }}>
                {metrics.ga4.summary.dau.toLocaleString()}
              </div>
              <div className="field-hint" style={{ marginTop: '0.25rem' }}>
                Latest GA4 24h active devices
              </div>
            </article>

            <article className="control-box" aria-label="Weekly Active Users">
              <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>WAU (7-DAY ACTIVE)</div>
              <div style={{ fontSize: '1.85rem', fontWeight: 800, marginTop: '0.25rem' }}>
                {metrics.ga4.summary.wau.toLocaleString()}
              </div>
              <div className="field-hint" style={{ marginTop: '0.25rem' }}>
                Signed-in active (7d): {metrics.signedIn.activeLast7d.toLocaleString()}
              </div>
            </article>

            <article className="control-box" aria-label="Monthly Active Users">
              <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>MAU (28-DAY ACTIVE)</div>
              <div style={{ fontSize: '1.85rem', fontWeight: 800, marginTop: '0.25rem' }}>
                {metrics.ga4.summary.mau.toLocaleString()}
              </div>
              <div className="field-hint" style={{ marginTop: '0.25rem' }}>
                Total signed-in profiles: {metrics.signedIn.totalUsers.toLocaleString()}
              </div>
            </article>
          </div>

          {/* 30-Day DAU Trend */}
          <section className="control-box" aria-label="30-Day Active Users Trend">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '0.6rem',
                flexWrap: 'wrap',
                gap: '0.4rem',
              }}
            >
              <h3 style={{ margin: 0, fontSize: '0.96rem' }}>30-Day Daily Active Users Trend</h3>
              <span className="field-hint" style={{ margin: 0 }}>
                {metrics.ga4.trend30d.length > 0
                  ? `${metrics.ga4.trend30d[0].date} → ${metrics.ga4.trend30d.at(-1)?.date}`
                  : 'Awaiting GA4 daily data'}
              </span>
            </div>
            {metrics.ga4.trend30d.length === 0 ? (
              <p className="field-hint" style={{ margin: 0 }}>
                No daily GA4 points recorded yet. Once GA4 Measurement ID and Property ID are active,
                30-day DAU bars render automatically here.
              </p>
            ) : (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-end',
                  gap: '3px',
                  height: '110px',
                  paddingTop: '8px',
                }}
              >
                {metrics.ga4.trend30d.map((pt) => {
                  const pct = Math.max(6, Math.round((pt.active1d / maxTrendDau) * 100));
                  return (
                    <div
                      key={pt.date}
                      title={`${pt.date}: DAU ${pt.active1d} · WAU ${pt.active7d} · MAU ${pt.active28d}`}
                      style={{
                        flex: 1,
                        height: `${pct}%`,
                        background: 'var(--accent)',
                        borderRadius: '4px 4px 0 0',
                        opacity: 0.88,
                        minWidth: '4px',
                      }}
                    />
                  );
                })}
              </div>
            )}
          </section>

          {/* Script Breakdown: GA4 Global vs Exact Signed-In */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
              gap: '0.85rem',
            }}
          >
            <section className="control-box" aria-label="Lyrics Script Usage (GA4 Global)">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '0.5rem',
                  flexWrap: 'wrap',
                  marginBottom: '0.7rem',
                }}
              >
                <h3 style={{ margin: 0, fontSize: '0.96rem' }}>Lyrics Script Share (GA4 Global)</h3>
                <div style={{ display: 'flex', gap: '0.3rem' }} role="group" aria-label="Script window">
                  {(['1d', '7d', '30d'] as const).map((win) => (
                    <button
                      key={win}
                      type="button"
                      className={`btn btn-sm ${scriptWindow === win ? 'btn-primary' : ''}`}
                      onClick={() => setScriptWindow(win)}
                    >
                      {win}
                    </button>
                  ))}
                </div>
              </div>
              {ga4ScriptRows.length === 0 ? (
                <p className="field-hint" style={{ margin: 0 }}>
                  No <code>lyrics_script_selected</code> events in the selected {scriptWindow} window yet.
                </p>
              ) : (
                <div style={{ display: 'grid', gap: '0.55rem' }}>
                  {ga4ScriptRows.map((row) => {
                    const weight = row.users || row.events;
                    const pct =
                      totalGa4ScriptUsers > 0 ? Math.round((weight / totalGa4ScriptUsers) * 100) : 0;
                    return (
                      <div key={row.script}>
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            fontSize: '0.84rem',
                            marginBottom: '0.2rem',
                          }}
                        >
                          <strong>{labelForScript(row.script)}</strong>
                          <span style={{ color: 'var(--muted)' }}>
                            {row.users.toLocaleString()} users · {row.events.toLocaleString()} events ({pct}%)
                          </span>
                        </div>
                        <div
                          style={{
                            height: '8px',
                            borderRadius: '999px',
                            background: 'var(--border)',
                            overflow: 'hidden',
                          }}
                        >
                          <div
                            style={{
                              width: `${Math.max(3, pct)}%`,
                              height: '100%',
                              background: 'var(--accent)',
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="control-box" aria-label="Signed-In Script Preferences (Exact)">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '0.5rem',
                  flexWrap: 'wrap',
                  marginBottom: '0.7rem',
                }}
              >
                <h3 style={{ margin: 0, fontSize: '0.96rem' }}>
                  Signed-In Script Preferences (Ad-Blocker-Proof)
                </h3>
                {metrics.signedIn.updatedAt && (
                  <span className="badge" suppressHydrationWarning>
                    Rollup {new Date(metrics.signedIn.updatedAt).toLocaleDateString()}
                  </span>
                )}
              </div>
              {signedInScriptRows.length === 0 ? (
                <p className="field-hint" style={{ margin: 0 }}>
                  Waiting for the daily GitHub Actions rollup (`adminMetrics/signedInSummary`) to run.
                </p>
              ) : (
                <div style={{ display: 'grid', gap: '0.55rem' }}>
                  {signedInScriptRows.map((row) => {
                    const pct =
                      totalSignedInScripts > 0
                        ? Math.round((row.count / totalSignedInScripts) * 100)
                        : 0;
                    return (
                      <div key={row.script}>
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            fontSize: '0.84rem',
                            marginBottom: '0.2rem',
                          }}
                        >
                          <strong>{labelForScript(row.script)}</strong>
                          <span style={{ color: 'var(--muted)' }}>
                            {row.count.toLocaleString()} devotees ({pct}%)
                          </span>
                        </div>
                        <div
                          style={{
                            height: '8px',
                            borderRadius: '999px',
                            background: 'var(--border)',
                            overflow: 'hidden',
                          }}
                        >
                          <div
                            style={{
                              width: `${Math.max(3, pct)}%`,
                              height: '100%',
                              background: 'var(--success, #16a34a)',
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* App Feedback Summary Card */}
          <section className="control-box" aria-label="App Feedback Health">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '0.6rem',
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: '0.96rem' }}>App Feedback Queue Snapshot</h3>
                <div className="stats-strip" style={{ marginTop: '0.45rem', marginBottom: 0 }}>
                  <span className="badge badge-pending">New: {metrics.feedback.newCount}</span>
                  <span className="badge badge-info-requested">
                    Reviewed: {metrics.feedback.reviewedCount}
                  </span>
                  <span className="badge badge-verified">
                    Resolved: {metrics.feedback.resolvedCount}
                  </span>
                  <span className="badge">Crashes: {metrics.feedback.byCategory.crash}</span>
                  <span className="badge">Bugs: {metrics.feedback.byCategory.bug}</span>
                  <span className="badge">
                    Lyrics/Audio: {metrics.feedback.byCategory.lyrics_audio}
                  </span>
                </div>
              </div>
              {onOpenFeedbackTab && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={onOpenFeedbackTab}
                >
                  Open App Feedback Triage
                </button>
              )}
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
