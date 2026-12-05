'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  BUILTIN_DEVOTIONAL_SKETCHES,
  SKETCH_DEITY_TAGS,
  normalizeSketchDeityTags,
  type DevotionalSketchAsset,
} from '@bhajami/shared';

interface AdminPictureUpdatesProps {
  cloudMode: boolean;
  getAuthHeaders: () => Promise<Record<string, string>>;
  onOpenSketchUpload?: () => void;
}

type FilterStatus = 'all' | 'untagged' | 'tagged';
type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

const AUTO_SAVE_DEBOUNCE_MS = 650;
const AUTH_HEADER_REFRESH_MS = 25 * 60 * 1000;

function syncCustomPoolToStorage(items: readonly DevotionalSketchAsset[]): void {
  if (typeof window === 'undefined') return;
  try {
    const customOnly = items.filter((item) => item.source === 'custom');
    window.localStorage.setItem('bhajami-sketch-pool-v1', JSON.stringify(customOnly));
  } catch {
    // Ignore localStorage quota errors
  }
}

export function AdminPictureUpdates({
  cloudMode,
  getAuthHeaders,
  onOpenSketchUpload,
}: AdminPictureUpdatesProps) {
  const [library, setLibrary] = useState<DevotionalSketchAsset[]>(() => [
    ...BUILTIN_DEVOTIONAL_SKETCHES,
  ]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<FilterStatus>('all');
  const [deityFilter, setDeityFilter] = useState<string>('all');
  const [previewMode, setPreviewMode] = useState<'light' | 'dark'>('light');

  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [dirtyCount, setDirtyCount] = useState(0);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<DevotionalSketchAsset | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const deleteDialogRef = useRef<HTMLDialogElement>(null);
  const pendingDirtyRef = useRef<Record<string, string[]>>({});
  const cachedAuthHeadersRef = useRef<Record<string, string>>({});
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);

  const refreshCachedHeaders = useCallback(async (): Promise<Record<string, string>> => {
    try {
      const headers = await getAuthHeaders();
      cachedAuthHeadersRef.current = headers;
      return headers;
    } catch {
      return cachedAuthHeadersRef.current;
    }
  }, [getAuthHeaders]);

  const loadLibrary = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const headers = await refreshCachedHeaders();
      let res = await fetch('/api/admin/sketches', { cache: 'no-store', headers });
      if (!res.ok && !cloudMode) {
        res = await fetch('/api/sketches', { cache: 'no-store' });
      }
      const data = (await res.json()) as {
        sketches?: DevotionalSketchAsset[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load portraits.');
      }
      const next = Array.isArray(data.sketches)
        ? data.sketches.filter(
            (s) =>
              s &&
              typeof s.id === 'string' &&
              typeof s.lightUrl === 'string' &&
              typeof s.darkUrl === 'string',
          )
        : [...BUILTIN_DEVOTIONAL_SKETCHES];

      if (mountedRef.current) {
        setLibrary((prev) => {
          // Preserve any unsaved local edits made before refresh completed
          const dirty = pendingDirtyRef.current;
          return next.map((item) => {
            if (Object.hasOwn(dirty, item.id)) {
              const tags = dirty[item.id];
              return tags.length > 0
                ? { ...item, deityTags: tags }
                : { ...item, deityTags: undefined };
            }
            return item;
          });
        });
      }
      syncCustomPoolToStorage(next);
    } catch (err) {
      if (mountedRef.current) {
        setLoadError(err instanceof Error ? err.message : 'Unable to load portraits.');
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [cloudMode, refreshCachedHeaders]);

  useEffect(() => {
    mountedRef.current = true;
    void loadLibrary();
    const interval = setInterval(() => {
      void refreshCachedHeaders();
    }, AUTH_HEADER_REFRESH_MS);
    return () => {
      mountedRef.current = false;
      clearInterval(interval);
    };
  }, [loadLibrary, refreshCachedHeaders]);

  const flushPendingSaves = useCallback(
    async (opts?: { keepalive?: boolean }) => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }

      const currentDirty = pendingDirtyRef.current;
      const entries = Object.entries(currentDirty);
      if (entries.length === 0) return;

      if (inFlightRef.current && !opts?.keepalive) {
        return;
      }

      const snapshot: Record<string, string[]> = {};
      const snapshotJson: Record<string, string> = {};
      for (const [id, tags] of entries) {
        snapshot[id] = [...tags];
        snapshotJson[id] = JSON.stringify(tags);
      }

      const payloadBody = JSON.stringify({ updates: snapshot });

      if (opts?.keepalive) {
        const headers: Record<string, string> = {
          ...cachedAuthHeadersRef.current,
          'Content-Type': 'application/json',
        };
        try {
          void fetch('/api/admin/sketches', {
            method: 'PATCH',
            headers,
            body: payloadBody,
            keepalive: true,
          });
          for (const id of Object.keys(snapshot)) {
            if (JSON.stringify(pendingDirtyRef.current[id]) === snapshotJson[id]) {
              delete pendingDirtyRef.current[id];
            }
          }
        } catch {
          // Best-effort keepalive dispatch on page leave
        }
        return;
      }

      inFlightRef.current = true;
      if (mountedRef.current) {
        setSaveState('saving');
        setSaveError(null);
      }

      try {
        const freshHeaders = await refreshCachedHeaders();
        const res = await fetch('/api/admin/sketches', {
          method: 'PATCH',
          headers: {
            ...freshHeaders,
            'Content-Type': 'application/json',
          },
          body: payloadBody,
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          sketches?: DevotionalSketchAsset[];
        };
        if (!res.ok) {
          throw new Error(data.error || 'Failed to save portrait tags.');
        }

        // Clear only entries that didn't mutate again while the request was in flight
        for (const id of Object.keys(snapshot)) {
          if (JSON.stringify(pendingDirtyRef.current[id]) === snapshotJson[id]) {
            delete pendingDirtyRef.current[id];
          }
        }

        if (Array.isArray(data.sketches)) {
          syncCustomPoolToStorage(data.sketches);
        }

        const remaining = Object.keys(pendingDirtyRef.current).length;
        if (mountedRef.current) {
          setDirtyCount(remaining);
          setLastSavedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
          setSaveState(remaining > 0 ? 'dirty' : 'saved');
        }
        if (remaining > 0) {
          debounceTimerRef.current = setTimeout(() => {
            void flushPendingSaves();
          }, 150);
        }
      } catch (err) {
        if (mountedRef.current) {
          setSaveState('error');
          setSaveError(err instanceof Error ? err.message : 'Unable to save deity tags.');
        }
      } finally {
        inFlightRef.current = false;
      }
    },
    [refreshCachedHeaders],
  );

  // Auto-save when leaving the page, switching tabs, hiding tab, or closing window
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && Object.keys(pendingDirtyRef.current).length > 0) {
        void flushPendingSaves({ keepalive: true });
      }
    };
    const handlePageHide = () => {
      if (Object.keys(pendingDirtyRef.current).length > 0) {
        void flushPendingSaves({ keepalive: true });
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      if (Object.keys(pendingDirtyRef.current).length > 0) {
        void flushPendingSaves({ keepalive: true });
      }
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [flushPendingSaves]);

  const scheduleAutoSave = useCallback(
    (id: string, nextTags: string[]) => {
      pendingDirtyRef.current[id] = nextTags;
      setDirtyCount(Object.keys(pendingDirtyRef.current).length);
      setSaveState((prev) => (prev === 'saving' ? 'saving' : 'dirty'));
      setSaveError(null);

      if (Object.keys(cachedAuthHeadersRef.current).length === 0 && cloudMode) {
        void refreshCachedHeaders();
      }

      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = setTimeout(() => {
        void flushPendingSaves();
      }, AUTO_SAVE_DEBOUNCE_MS);
    },
    [cloudMode, flushPendingSaves, refreshCachedHeaders],
  );

  const handleToggleDeityTag = useCallback(
    (sketchId: string, deity: string) => {
      let updatedTags: string[] = [];
      setLibrary((prev) =>
        prev.map((item) => {
          if (item.id !== sketchId) return item;
          const existing = normalizeSketchDeityTags(item.deityTags ?? []);
          const hasTag = existing.some((t) => t.toLowerCase() === deity.toLowerCase());
          updatedTags = hasTag
            ? existing.filter((t) => t.toLowerCase() !== deity.toLowerCase())
            : normalizeSketchDeityTags([...existing, deity]);
          return updatedTags.length > 0
            ? { ...item, deityTags: updatedTags }
            : { ...item, deityTags: undefined };
        }),
      );
      scheduleAutoSave(sketchId, updatedTags);
    },
    [scheduleAutoSave],
  );

  const handleClearTags = useCallback(
    (sketchId: string) => {
      setLibrary((prev) =>
        prev.map((item) => (item.id === sketchId ? { ...item, deityTags: undefined } : item)),
      );
      scheduleAutoSave(sketchId, []);
    },
    [scheduleAutoSave],
  );

  const openDeleteModal = useCallback((sketch: DevotionalSketchAsset) => {
    setDeleteTarget(sketch);
    const dialog = deleteDialogRef.current;
    if (dialog && !dialog.open) {
      dialog.returnValue = '';
      dialog.showModal();
    }
  }, []);

  const closeDeleteModal = useCallback(() => {
    const dialog = deleteDialogRef.current;
    if (dialog && dialog.open) {
      dialog.close('cancel');
    } else {
      setDeleteTarget(null);
    }
  }, []);

  // Safari fallback for closedby="any" light dismiss
  useEffect(() => {
    const dialog = deleteDialogRef.current;
    if (!dialog) return;
    if ('closedBy' in HTMLDialogElement.prototype) return;

    const outside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = outside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && outside(e)) {
        dialog.close('dismiss');
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const handleConfirmDelete = useCallback(async () => {
    const target = deleteTarget;
    if (!target) return;
    setDeletingId(target.id);
    try {
      const headers = await refreshCachedHeaders();
      const res = await fetch(
        `/api/admin/sketches?id=${encodeURIComponent(target.id)}`,
        {
          method: 'DELETE',
          headers,
        },
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to delete portrait.');
      }

      delete pendingDirtyRef.current[target.id];
      setDirtyCount(Object.keys(pendingDirtyRef.current).length);
      setLibrary((prev) => {
        const next = prev.filter((item) => item.id !== target.id);
        syncCustomPoolToStorage(next);
        return next;
      });
      const dialog = deleteDialogRef.current;
      if (dialog && dialog.open) {
        dialog.close('delete');
      } else {
        setDeleteTarget(null);
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to delete portrait.');
    } finally {
      setDeletingId(null);
    }
  }, [deleteTarget, refreshCachedHeaders]);

  const counts = useMemo(() => {
    let tagged = 0;
    let untagged = 0;
    for (const item of library) {
      if (item.deityTags && item.deityTags.length > 0) tagged += 1;
      else untagged += 1;
    }
    return { total: library.length, tagged, untagged };
  }, [library]);

  const filteredLibrary = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return library.filter((item) => {
      const tags = item.deityTags ?? [];
      if (statusFilter === 'untagged' && tags.length > 0) return false;
      if (statusFilter === 'tagged' && tags.length === 0) return false;
      if (deityFilter !== 'all') {
        if (!tags.some((t) => t.toLowerCase() === deityFilter.toLowerCase())) return false;
      }
      if (q) {
        const hay = `${item.label} ${item.id} ${tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [deityFilter, library, searchQuery, statusFilter]);

  const previewBg = previewMode === 'dark' ? '#111521' : '#FAF7F2';
  const previewInk = previewMode === 'dark' ? '#E8BE68' : '#B55413';
  const previewBorder = previewMode === 'dark' ? '#2C3650' : '#DFCEB4';

  return (
    <div style={{ display: 'grid', gap: '1rem' }}>
      <div className="card" style={{ display: 'grid', gap: '0.8rem' }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: '1.15rem' }}>
              Picture Updates ({counts.total} Portraits)
            </h2>
            <p className="field-hint" style={{ margin: '0.25rem 0 0' }}>
              <strong>Untagged</strong> portraits can be used anywhere.{' '}
              <strong>Deity-tagged</strong> portraits are reserved for matching bhajans in Projector
              mode. Changes save automatically on edit and when you leave this page.
            </p>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', alignItems: 'center' }}>
            {onOpenSketchUpload ? (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  if (Object.keys(pendingDirtyRef.current).length > 0) {
                    void flushPendingSaves({ keepalive: true });
                  }
                  onOpenSketchUpload();
                }}
              >
                + Upload More Portraits
              </button>
            ) : (
              <Link
                href="/admin/corrections?tab=swami_sketches"
                className="btn btn-sm btn-primary"
              >
                + Upload More Portraits
              </Link>
            )}
            <button
              type="button"
              className="btn btn-sm"
              disabled={saveState === 'saving' || dirtyCount === 0}
              onClick={() => void flushPendingSaves()}
            >
              {saveState === 'saving' ? 'Saving…' : dirtyCount > 0 ? `Save Now (${dirtyCount})` : 'Saved'}
            </button>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '0.5rem',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div className="stats-strip" style={{ margin: 0 }}>
            <span className="badge">Total: {counts.total}</span>
            <span className="badge badge-verified">Untagged · Anywhere: {counts.untagged}</span>
            <span className="badge badge-type">Deity-Tagged: {counts.tagged}</span>
          </div>

          <div role="status" aria-live="polite" style={{ fontSize: '0.82rem', fontWeight: 600 }}>
            {saveState === 'saving' && (
              <span style={{ color: 'var(--accent)' }}>Saving deity tags…</span>
            )}
            {saveState === 'dirty' && (
              <span style={{ color: 'var(--muted)' }}>
                {dirtyCount} pending auto-save…
              </span>
            )}
            {saveState === 'saved' && (
              <span style={{ color: 'var(--success)' }}>
                All changes saved{lastSavedAt ? ` (${lastSavedAt})` : ''}
              </span>
            )}
            {saveState === 'idle' && (
              <span style={{ color: 'var(--muted)' }}>Auto-save active</span>
            )}
            {saveState === 'error' && (
              <span style={{ color: 'var(--danger)' }}>
                {saveError || 'Auto-save failed.'}{' '}
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ marginLeft: '0.35rem' }}
                  onClick={() => void flushPendingSaves()}
                >
                  Retry
                </button>
              </span>
            )}
          </div>
        </div>

        {loadError && (
          <div className="curation-inline-alert" role="alert">
            <span>{loadError}</span>
            <button type="button" className="btn btn-sm" onClick={() => void loadLibrary()}>
              Retry
            </button>
          </div>
        )}
      </div>

      <div className="card" style={{ display: 'grid', gap: '0.75rem' }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '0.6rem',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', flex: '1 1 320px' }}>
            <input
              type="search"
              className="input-control"
              style={{ maxWidth: '280px' }}
              placeholder="Search portrait title or ID…"
              aria-label="Search portraits"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />

            <div className="segmented-pills" role="group" aria-label="Filter by tag status">
              {(['all', 'untagged', 'tagged'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  className="segmented-pill-btn"
                  aria-pressed={statusFilter === status}
                  onClick={() => setStatusFilter(status)}
                >
                  {status === 'all'
                    ? `All (${counts.total})`
                    : status === 'untagged'
                      ? `Untagged (${counts.untagged})`
                      : `Tagged (${counts.tagged})`}
                </button>
              ))}
            </div>

            <select
              className="input-control"
              style={{ width: 'auto', minWidth: '150px' }}
              aria-label="Filter by deity tag"
              value={deityFilter}
              onChange={(e) => setDeityFilter(e.target.value)}
            >
              <option value="all">All Deities</option>
              {SKETCH_DEITY_TAGS.map((deity) => (
                <option key={deity} value={deity}>
                  {deity}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn btn-sm${previewMode === 'light' ? ' btn-primary' : ''}`}
              onClick={() => setPreviewMode('light')}
            >
              Light Preview
            </button>
            <button
              type="button"
              className={`btn btn-sm${previewMode === 'dark' ? ' btn-primary' : ''}`}
              onClick={() => setPreviewMode('dark')}
            >
              Dark Preview
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={loading}
              onClick={() => void loadLibrary()}
            >
              {loading ? 'Loading…' : '↻ Refresh'}
            </button>
          </div>
        </div>

        <p className="field-hint" style={{ margin: 0 }}>
          Showing <strong>{filteredLibrary.length}</strong> of {counts.total} portraits.
        </p>

        {filteredLibrary.length === 0 ? (
          <p className="empty-state">
            {loading ? 'Loading portraits…' : 'No portraits match the current filters.'}
          </p>
        ) : (
          <div className="picture-updates-grid">
            {filteredLibrary.map((sketch) => {
              const maskUrl = previewMode === 'dark' ? sketch.darkUrl : sketch.lightUrl;
              const activeTags = sketch.deityTags ?? [];
              const isUntagged = activeTags.length === 0;
              return (
                <article key={sketch.id} className="picture-update-card">
                  <div
                    className="picture-update-thumb-wrap"
                    style={{
                      border: `1px solid ${previewBorder}`,
                      background: previewBg,
                    }}
                  >
                    <div
                      className="picture-update-thumb"
                      style={{
                        backgroundColor: previewInk,
                        WebkitMaskImage: `url("${maskUrl}")`,
                        maskImage: `url("${maskUrl}")`,
                      }}
                    />
                  </div>

                  <div style={{ display: 'grid', gap: '0.25rem' }}>
                    <div
                      style={{
                        fontSize: '0.88rem',
                        fontWeight: 700,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={sketch.label}
                    >
                      {sketch.label}
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '0.35rem',
                        flexWrap: 'wrap',
                      }}
                    >
                      <span className={`badge${sketch.source === 'custom' ? ' badge-verified' : ''}`}>
                        {sketch.source === 'custom' ? 'Uploaded' : 'Built-in'}
                      </span>
                      <span className={`badge${isUntagged ? '' : ' badge-type'}`}>
                        {isUntagged ? 'Untagged · Anywhere' : activeTags.join(', ')}
                      </span>
                    </div>
                  </div>

                  <div className="deity-tag-chips" role="group" aria-label={`Deity tags for ${sketch.label}`}>
                    <button
                      type="button"
                      className="deity-tag-chip"
                      aria-pressed={isUntagged}
                      onClick={() => handleClearTags(sketch.id)}
                    >
                      Untagged (Anywhere)
                    </button>
                    {SKETCH_DEITY_TAGS.map((deity) => {
                      const active = activeTags.some(
                        (t) => t.toLowerCase() === deity.toLowerCase(),
                      );
                      return (
                        <button
                          key={deity}
                          type="button"
                          className="deity-tag-chip"
                          aria-pressed={active}
                          onClick={() => handleToggleDeityTag(sketch.id, deity)}
                        >
                          {deity}
                        </button>
                      );
                    })}
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '0.4rem',
                      paddingTop: '0.35rem',
                      borderTop: '1px solid var(--border)',
                    }}
                  >
                    <span
                      style={{
                        fontSize: '0.7rem',
                        color: 'var(--muted)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={sketch.id}
                    >
                      {sketch.id}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ color: 'var(--danger)', borderColor: 'var(--danger)' }}
                      disabled={deletingId === sketch.id}
                      onClick={() => openDeleteModal(sketch)}
                    >
                      {deletingId === sketch.id ? 'Deleting…' : 'Delete'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      <dialog
        ref={deleteDialogRef}
        {...({ closedby: 'any' } as Record<string, string>)}
        className="picture-delete-dialog"
        aria-labelledby="delete-portrait-title"
        onClose={() => {
          if (deleteDialogRef.current) {
            deleteDialogRef.current.returnValue = '';
          }
          setDeleteTarget(null);
        }}
      >
        <div style={{ display: 'grid', gap: '0.85rem' }}>
          <h1 id="delete-portrait-title" style={{ margin: 0, fontSize: '1.15rem' }}>
            Delete Portrait?
          </h1>
          <p style={{ margin: 0, fontSize: '0.92rem', color: 'var(--muted)' }}>
            {deleteTarget?.source === 'builtin' ? (
              <>
                Remove built-in portrait <strong>{deleteTarget.label}</strong> from the active
                portrait pool?
              </>
            ) : (
              <>
                Permanently delete uploaded portrait <strong>{deleteTarget?.label}</strong> from
                Cloud Storage and the active portrait pool?
              </>
            )}
          </p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
            <button
              type="button"
              className="btn"
              autoFocus
              disabled={Boolean(deletingId)}
              onClick={closeDeleteModal}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              style={{ background: 'var(--danger)', borderColor: 'var(--danger)' }}
              disabled={Boolean(deletingId)}
              onClick={() => void handleConfirmDelete()}
            >
              {deletingId ? 'Deleting…' : 'Delete Portrait'}
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
