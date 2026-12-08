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

function labelForTheme(slug: string): string {
  return slug
    .trim()
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function formatShortUtcDate(isoOrDay: string | null | undefined): string {
  if (!isoOrDay) return '';
  return isoOrDay.slice(0, 10);
}

export function AdminMetricsPanel({
  getAuthHeaders,
  onOpenFeedbackTab,
}: AdminMetricsPanelProps) {
  const [metrics, setMetrics] = useState<AdminMetricsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scriptWindow, setScriptWindow] = useState<'1d' | '7d' | '30d'>('7d');
  const [selectedTrendTab, setSelectedTrendTab] = useState<'visitors' | 'signups' | 'ga4' | null>(null);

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

  const effectiveTrendTab = useMemo<'visitors' | 'signups' | 'ga4'>(() => {
    if (selectedTrendTab === 'ga4' && metrics?.ga4.configured) return 'ga4';
    if (selectedTrendTab === 'visitors' || selectedTrendTab === 'signups') return selectedTrendTab;
    return metrics?.visitors.trend30d.some((p) => p.count > 0) ? 'visitors' : 'signups';
  }, [selectedTrendTab, metrics]);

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

  const signedInThemeRows = useMemo(() => {
    if (!metrics) return [];
    return Object.entries(metrics.signedIn.themeCounts)
      .map(([theme, count]) => ({ theme, count }))
      .sort((a, b) => b.count - a.count || a.theme.localeCompare(b.theme));
  }, [metrics]);

  const trendBars = useMemo(() => {
    if (!metrics) return [] as Array<{ date: string; value: number; title: string }>;
    if (effectiveTrendTab === 'visitors') {
      return metrics.visitors.trend30d.map((pt) => ({
        date: pt.date,
        value: pt.count,
        title: `${pt.date}: ${pt.count} unique active visitors`,
      }));
    }
    if (effectiveTrendTab === 'ga4') {
      return metrics.ga4.trend30d.map((pt) => ({
        date: pt.date,
        value: pt.active1d,
        title: `${pt.date}: DAU ${pt.active1d} · WAU ${pt.active7d} · MAU ${pt.active28d}`,
      }));
    }
    return metrics.signedIn.signupsByDay.map((pt) => ({
      date: pt.date,
      value: pt.count,
      title: `${pt.date}: ${pt.count} new signed-in ${pt.count === 1 ? 'user' : 'users'}`,
    }));
  }, [metrics, effectiveTrendTab]);

  const maxTrendValue = useMemo(() => {
    if (trendBars.length === 0) return 1;
    return Math.max(1, ...trendBars.map((b) => b.value));
  }, [trendBars]);

  const totalInTrendWindow = useMemo(
    () => trendBars.reduce((sum, b) => sum + b.value, 0),
    [trendBars],
  );

  const totalGa4ScriptUsers = useMemo(
    () => ga4ScriptRows.reduce((sum, r) => sum + (r.users || r.events), 0),
    [ga4ScriptRows],
  );

  const totalSignedInScripts = useMemo(
    () => signedInScriptRows.reduce((sum, r) => sum + r.count, 0),
    [signedInScriptRows],
  );

  const totalSignedInThemes = useMemo(
    () => signedInThemeRows.reduce((sum, r) => sum + r.count, 0),
    [signedInThemeRows],
  );

  const sourceBadgeLabel = useMemo(() => {
    if (!metrics) return '';
    if (metrics.signedIn.source === 'live') return 'Live';
    if (metrics.signedIn.source === 'local') return 'Local snapshot';
    return metrics.signedIn.updatedAt
      ? `Rollup ${formatShortUtcDate(metrics.signedIn.updatedAt)}`
      : 'Rollup';
  }, [metrics]);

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
          <h2 style={{ margin: 0, fontSize: '1.12rem' }}>Live Traffic &amp; Active Users</h2>
          <p className="field-hint" style={{ margin: '0.2rem 0 0' }}>
            Live first-party unique visitors + signed-in devotees (ad-blocker-proof, `$0`) + optional GA4.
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
            Loading live visitor counts and signed-in devotee metrics…
          </p>
        </div>
      ) : metrics ? (
        <>
          {/* Top KPI Strip: 4 Always-Live First-Party KPI Cards */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
              gap: '0.75rem',
            }}
          >
            <article className="control-box" aria-label="Unique Visitors Till Date">
              <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                UNIQUE VISITORS (TILL DATE)
              </div>
              <div style={{ fontSize: '1.85rem', fontWeight: 800, marginTop: '0.25rem' }}>
                {metrics.visitors.totalUnique.toLocaleString()}
              </div>
              <div className="field-hint" style={{ marginTop: '0.25rem' }}>
                Desktop {(metrics.visitors.byPlatform.web_desktop || 0).toLocaleString()} · Mobile{' '}
                {(metrics.visitors.byPlatform.web_mobile || 0).toLocaleString()}
                {metrics.visitors.trackingStartedAt
                  ? ` · Since ${formatShortUtcDate(metrics.visitors.trackingStartedAt)}`
                  : ' · Tracking starts today'}
              </div>
            </article>

            <article className="control-box" aria-label="Active Visitors Today">
              <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                ACTIVE VISITORS (TODAY)
              </div>
              <div style={{ fontSize: '1.85rem', fontWeight: 800, marginTop: '0.25rem' }}>
                {metrics.visitors.activeToday.toLocaleString()}
              </div>
              <div className="field-hint" style={{ marginTop: '0.25rem' }}>
                7d unique: {metrics.visitors.activeLast7d.toLocaleString()} · 30d unique:{' '}
                {metrics.visitors.activeLast30d.toLocaleString()}
              </div>
            </article>

            <article className="control-box" aria-label="Signed-In Users Till Date">
              <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                SIGNED-IN USERS (TILL DATE)
              </div>
              <div style={{ fontSize: '1.85rem', fontWeight: 800, marginTop: '0.25rem' }}>
                {metrics.signedIn.totalUsers.toLocaleString()}
              </div>
              <div className="field-hint" style={{ marginTop: '0.25rem' }}>
                Active listeners: {metrics.signedIn.activeListeners.toLocaleString()} · Favorites:{' '}
                {metrics.signedIn.usersWithFavorites.toLocaleString()}
              </div>
            </article>

            <article className="control-box" aria-label="Signed-In Active 24h">
              <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                SIGNED-IN ACTIVE (24H)
              </div>
              <div style={{ fontSize: '1.85rem', fontWeight: 800, marginTop: '0.25rem' }}>
                {metrics.signedIn.activeLast1d.toLocaleString()}
              </div>
              <div className="field-hint" style={{ marginTop: '0.25rem' }}>
                7d: {metrics.signedIn.activeLast7d.toLocaleString()} · 30d:{' '}
                {metrics.signedIn.activeLast30d.toLocaleString()}
              </div>
            </article>
          </div>

          {/* Activity Trend Chart (Daily Unique Visitors | Daily Signups | Optional GA4 DAU) */}
          <section className="control-box" aria-label="Activity Trend">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '0.6rem',
                flexWrap: 'wrap',
                gap: '0.5rem',
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: '0.96rem' }}>
                  {effectiveTrendTab === 'visitors'
                    ? '30-Day Daily Unique Visitors'
                    : effectiveTrendTab === 'ga4'
                      ? '30-Day GA4 Daily Active Users'
                      : 'Daily Signed-In Signups'}
                </h3>
                <span className="field-hint" style={{ margin: 0 }}>
                  {trendBars.length > 0
                    ? `${trendBars[0].date} → ${trendBars.at(-1)?.date} · Total ${totalInTrendWindow.toLocaleString()}`
                    : effectiveTrendTab === 'visitors'
                      ? 'First-party visitor pings begin counting automatically on live visits.'
                      : 'No signup dates recorded in the last 30 days.'}
                </span>
              </div>
              <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }} role="group" aria-label="Trend view">
                <button
                  type="button"
                  className={`btn btn-sm ${effectiveTrendTab === 'visitors' ? 'btn-primary' : ''}`}
                  onClick={() => setSelectedTrendTab('visitors')}
                >
                  Daily Unique Visitors
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${effectiveTrendTab === 'signups' ? 'btn-primary' : ''}`}
                  onClick={() => setSelectedTrendTab('signups')}
                >
                  Daily Signups
                </button>
                {metrics.ga4.configured && (
                  <button
                    type="button"
                    className={`btn btn-sm ${effectiveTrendTab === 'ga4' ? 'btn-primary' : ''}`}
                    onClick={() => setSelectedTrendTab('ga4')}
                  >
                    GA4 DAU
                  </button>
                )}
              </div>
            </div>

            {trendBars.length === 0 ? (
              <p className="field-hint" style={{ margin: 0 }}>
                {effectiveTrendTab === 'visitors'
                  ? 'No visitor pings logged yet — switch to Daily Signups above to view signed-in growth.'
                  : 'No daily points available yet.'}
              </p>
            ) : (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-end',
                  gap: '4px',
                  height: '110px',
                  paddingTop: '8px',
                }}
              >
                {trendBars.map((bar) => {
                  const pct =
                    bar.value === 0 ? 4 : Math.max(8, Math.round((bar.value / maxTrendValue) * 100));
                  return (
                    <div
                      key={bar.date}
                      title={bar.title}
                      style={{
                        flex: 1,
                        height: `${pct}%`,
                        background: bar.value === 0 ? 'var(--border)' : 'var(--accent)',
                        borderRadius: '4px 4px 0 0',
                        opacity: bar.value === 0 ? 0.5 : 0.9,
                        minWidth: '6px',
                      }}
                    />
                  );
                })}
              </div>
            )}
          </section>

          {/* Signed-In Preferences Breakdown: Scripts & Themes */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
              gap: '0.85rem',
            }}
          >
            <section className="control-box" aria-label="Signed-In Script Preferences">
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
                <h3 style={{ margin: 0, fontSize: '0.96rem' }}>Signed-In Script Preferences</h3>
                {sourceBadgeLabel && (
                  <span className="badge" suppressHydrationWarning>
                    {sourceBadgeLabel}
                  </span>
                )}
              </div>
              {signedInScriptRows.length === 0 ? (
                <p className="field-hint" style={{ margin: 0 }}>
                  No signed-in script preferences recorded yet.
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

            <section className="control-box" aria-label="Signed-In Theme Preferences">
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
                <h3 style={{ margin: 0, fontSize: '0.96rem' }}>Signed-In Theme Preferences</h3>
                {sourceBadgeLabel && (
                  <span className="badge" suppressHydrationWarning>
                    {sourceBadgeLabel}
                  </span>
                )}
              </div>
              {signedInThemeRows.length === 0 ? (
                <p className="field-hint" style={{ margin: 0 }}>
                  No custom theme preferences recorded yet.
                </p>
              ) : (
                <div style={{ display: 'grid', gap: '0.55rem' }}>
                  {signedInThemeRows.map((row) => {
                    const pct =
                      totalSignedInThemes > 0
                        ? Math.round((row.count / totalSignedInThemes) * 100)
                        : 0;
                    return (
                      <div key={row.theme}>
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            fontSize: '0.84rem',
                            marginBottom: '0.2rem',
                          }}
                        >
                          <strong>{labelForTheme(row.theme)}</strong>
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
          </div>

          {/* Optional GA4 Section */}
          {metrics.ga4.configured ? (
            <div style={{ display: 'grid', gap: '0.85rem' }}>
              {metrics.ga4.error && (
                <div className="control-box" style={{ borderColor: 'var(--warning, #d97706)' }}>
                  <strong>GA4 Query Notice:</strong> {metrics.ga4.error}
                </div>
              )}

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
                  <div style={{ fontSize: '1.6rem', fontWeight: 800, marginTop: '0.25rem' }}>
                    {metrics.ga4.realtime.totalActiveUsers.toLocaleString()}
                  </div>
                  <div className="field-hint" style={{ marginTop: '0.25rem' }}>
                    Web {metrics.ga4.realtime.webUsers} · iOS {metrics.ga4.realtime.iosUsers} · Android{' '}
                    {metrics.ga4.realtime.androidUsers}
                  </div>
                </article>

                <article className="control-box" aria-label="GA4 DAU WAU MAU">
                  <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>GA4 DAU / WAU / MAU</div>
                  <div style={{ fontSize: '1.35rem', fontWeight: 800, marginTop: '0.3rem' }}>
                    {metrics.ga4.summary.dau.toLocaleString()} / {metrics.ga4.summary.wau.toLocaleString()} /{' '}
                    {metrics.ga4.summary.mau.toLocaleString()}
                  </div>
                  <div className="field-hint" style={{ marginTop: '0.25rem' }}>
                    1-day · 7-day · 28-day GA4 active devices
                  </div>
                </article>
              </div>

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
            </div>
          ) : (
            <p className="field-hint" style={{ margin: 0 }}>
              Optional GA4 realtime / global script analytics not enabled yet — first-party visitor and signed-in metrics above run without GA4.
            </p>
          )}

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
