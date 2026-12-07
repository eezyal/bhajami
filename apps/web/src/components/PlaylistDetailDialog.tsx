'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getPlaylistCoverVisual,
  isBhajanInSetlist,
  searchBhajanIndexEntries,
  type BhajanIndexEntry,
  type UserSetlist,
} from '@bhajami/shared';

interface PlaylistDetailDialogProps {
  open: boolean;
  playlist: UserSetlist | null;
  catalogEntries: BhajanIndexEntry[];
  entryById: Map<string, BhajanIndexEntry>;
  onClose: () => void;
  onRename: (playlist: UserSetlist, nextTitle: string, nextOccasion?: string | null) => Promise<void>;
  onPlay: (playlist: UserSetlist, startIndex?: number, shuffle?: boolean) => void;
  onProject: (playlist: UserSetlist, startIndex?: number) => void;
  onShare: (playlist: UserSetlist) => void;
  onDelete: (playlistId: string) => Promise<void>;
  onMoveItem: (playlist: UserSetlist, fromIdx: number, toIdx: number) => Promise<void>;
  onRemoveItem: (playlist: UserSetlist, bhajanId: string) => Promise<void>;
  onAddEntry: (playlist: UserSetlist, entry: BhajanIndexEntry) => Promise<void>;
}

export function PlaylistDetailDialog({
  open,
  playlist,
  catalogEntries,
  entryById,
  onClose,
  onRename,
  onPlay,
  onProject,
  onShare,
  onDelete,
  onMoveItem,
  onRemoveItem,
  onAddEntry,
}: PlaylistDetailDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [occasionDraft, setOccasionDraft] = useState('');
  const [savingRename, setSavingRename] = useState(false);
  const [addQuery, setAddQuery] = useState('');

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && playlist) {
      setRenaming(false);
      setTitleDraft(playlist.title);
      setOccasionDraft(playlist.occasion || '');
      setAddQuery('');
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [open, playlist?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const searchResults = useMemo(() => {
    const q = addQuery.trim();
    if (!q) return catalogEntries.slice(0, 6);
    return searchBhajanIndexEntries(catalogEntries, q, { limit: 10 }).results.map((r) => r.entry);
  }, [addQuery, catalogEntries]);

  if (!open || !playlist) return null;

  const cover = getPlaylistCoverVisual(playlist.id);

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = titleDraft.trim();
    if (!clean || savingRename) return;
    setSavingRename(true);
    try {
      await onRename(playlist, clean, occasionDraft.trim() || null);
      setRenaming(false);
    } finally {
      setSavingRename(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog playlist-detail-dialog"
      aria-labelledby="playlist-detail-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="dialog-inner" style={{ display: 'grid', gap: '1rem' }}>
        <div className="playlist-detail-head">
          <div
            className="playlist-detail-cover"
            style={{
              background: `linear-gradient(135deg, ${cover.gradientStart}, ${cover.gradientEnd})`,
            }}
            aria-hidden="true"
          >
            <span>{cover.glyph}</span>
          </div>

          <div className="playlist-detail-meta">
            {renaming ? (
              <form
                className="playlist-detail-rename-form"
                onSubmit={(e) => void handleRenameSubmit(e)}
              >
                <input
                  type="text"
                  className="input"
                  aria-label="Playlist name"
                  maxLength={150}
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  autoFocus
                  required
                />
                <input
                  type="text"
                  className="input"
                  aria-label="Playlist occasion"
                  placeholder="Occasion or subtitle (optional)"
                  maxLength={120}
                  value={occasionDraft}
                  onChange={(e) => setOccasionDraft(e.target.value)}
                />
                <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                  <button
                    type="submit"
                    className="btn btn-sm btn-primary"
                    disabled={savingRename || !titleDraft.trim()}
                  >
                    {savingRename ? 'Saving…' : 'Save Name'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setTitleDraft(playlist.title);
                      setOccasionDraft(playlist.occasion || '');
                      setRenaming(false);
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <h2 id="playlist-detail-title" style={{ margin: 0, fontSize: '1.22rem' }}>
                    {playlist.title}
                  </h2>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setTitleDraft(playlist.title);
                      setOccasionDraft(playlist.occasion || '');
                      setRenaming(true);
                    }}
                  >
                    ✎ Rename
                  </button>
                </div>
                <p className="field-hint" style={{ margin: '0.25rem 0 0' }}>
                  {playlist.items.length}{' '}
                  {playlist.items.length === 1 ? 'bhajan' : 'bhajans'}
                  {playlist.occasion ? ` · ${playlist.occasion}` : ''}
                </p>
              </>
            )}

            <div className="playlist-detail-actions">
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={playlist.items.length === 0}
                onClick={() => {
                  onClose();
                  onPlay(playlist, 0, false);
                }}
              >
                ▶ Play All
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={playlist.items.length < 2}
                onClick={() => {
                  onClose();
                  onPlay(playlist, 0, true);
                }}
              >
                🔀 Shuffle
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={playlist.items.length === 0}
                onClick={() => {
                  onClose();
                  onProject(playlist, 0);
                }}
              >
                📽 Project
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={playlist.items.length === 0}
                onClick={() => onShare(playlist)}
              >
                ↗ Share
              </button>
              <button
                type="button"
                className="btn btn-sm"
                style={{ color: 'var(--danger)' }}
                onClick={async () => {
                  await onDelete(playlist.id);
                  onClose();
                }}
              >
                Delete
              </button>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-sm"
            aria-label="Close playlist details"
            onClick={onClose}
            style={{ alignSelf: 'flex-start' }}
          >
            ✕
          </button>
        </div>

        {/* Track list */}
        <section aria-label="Playlist tracks">
          {playlist.items.length === 0 ? (
            <div className="control-box">
              <p className="field-hint" style={{ margin: 0 }}>
                This playlist is empty. Search below to add bhajans right away!
              </p>
            </div>
          ) : (
            <div className="playlist-detail-tracks">
              {playlist.items.map((item, idx) => {
                const entry = entryById.get(item.bhajanId);
                const title = entry?.title || item.titleFallback || item.bhajanId;
                return (
                  <div key={`${playlist.id}-${item.bhajanId}`} className="playlist-track-row">
                    <span className="playlist-track-num">{idx + 1}</span>
                    <button
                      type="button"
                      className="playlist-track-play-btn"
                      onClick={() => {
                        onClose();
                        onPlay(playlist, idx, false);
                      }}
                    >
                      <strong>{title}</strong>
                      <span className="field-hint">
                        {[entry?.deity, entry?.ragaName, entry?.beat].filter(Boolean).join(' · ') ||
                          'Bhajan'}
                      </span>
                    </button>
                    <div className="playlist-track-controls">
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-label={`Move ${title} up`}
                        disabled={idx === 0}
                        onClick={() => void onMoveItem(playlist, idx, idx - 1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-label={`Move ${title} down`}
                        disabled={idx === playlist.items.length - 1}
                        onClick={() => void onMoveItem(playlist, idx, idx + 1)}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-label={`Remove ${title} from playlist`}
                        onClick={() => void onRemoveItem(playlist, item.bhajanId)}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Spotify-style inline "Find & Add Bhajans" search section */}
        <section className="playlist-add-section" aria-label="Find bhajans to add">
          <h3 style={{ margin: '0 0 0.45rem', fontSize: '0.96rem' }}>
            Let&apos;s find bhajans for your playlist
          </h3>
          <input
            type="search"
            className="input"
            placeholder="Search bhajans by title, deity, raga, or lyrics…"
            value={addQuery}
            onChange={(e) => setAddQuery(e.target.value)}
          />
          <div className="playlist-add-results">
            {searchResults.map((entry) => {
              const alreadyIn = isBhajanInSetlist(playlist, entry.id);
              return (
                <div key={`add-cand-${entry.id}`} className="playlist-add-row">
                  <div className="playlist-add-copy">
                    <strong>{entry.title}</strong>
                    <span className="field-hint">
                      {[entry.deity, entry.ragaName, entry.beat].filter(Boolean).join(' · ') ||
                        'Bhajan'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={`btn btn-sm ${alreadyIn ? '' : 'btn-primary'}`}
                    onClick={() =>
                      alreadyIn
                        ? void onRemoveItem(playlist, entry.id)
                        : void onAddEntry(playlist, entry)
                    }
                  >
                    {alreadyIn ? '✓ Added' : '+ Add'}
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </dialog>
  );
}
