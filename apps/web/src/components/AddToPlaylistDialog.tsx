'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getPlaylistCoverVisual,
  isBhajanInSetlist,
  type BhajanIndexEntry,
  type UserSetlist,
} from '@bhajami/shared';

interface AddToPlaylistDialogProps {
  open: boolean;
  entry: BhajanIndexEntry | null;
  playlists: UserSetlist[];
  onClose: () => void;
  onToggleInPlaylist: (playlist: UserSetlist, entry: BhajanIndexEntry) => Promise<void>;
  onCreateAndAdd: (title: string, entry: BhajanIndexEntry) => Promise<void>;
}

export function AddToPlaylistDialog({
  open,
  entry,
  playlists,
  onClose,
  onToggleInPlaylist,
  onCreateAndAdd,
}: AddToPlaylistDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [newTitle, setNewTitle] = useState('');
  const [filterText, setFilterText] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && entry) {
      setNewTitle('');
      setFilterText('');
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [entry, open]);

  const filteredPlaylists = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return playlists;
    return playlists.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        (p.occasion || '').toLowerCase().includes(q),
    );
  }, [filterText, playlists]);

  if (!open || !entry) return null;

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newTitle.trim();
    if (!clean || creating) return;
    setCreating(true);
    try {
      await onCreateAndAdd(clean, entry);
      setNewTitle('');
    } finally {
      setCreating(false);
    }
  };

  const handleToggle = async (playlist: UserSetlist) => {
    if (busyId) return;
    setBusyId(playlist.id);
    try {
      await onToggleInPlaylist(playlist, entry);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog playlist-modal-dialog"
      aria-labelledby="add-to-playlist-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="dialog-inner" style={{ display: 'grid', gap: '0.85rem' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '0.75rem',
          }}
        >
          <div>
            <h2 id="add-to-playlist-title" style={{ margin: 0, fontSize: '1.12rem' }}>
              Add to Playlist
            </h2>
            <p className="field-hint" style={{ margin: '0.2rem 0 0' }}>
              <strong>{entry.title}</strong>
              {entry.deity ? ` · ${entry.deity}` : ''}
              {entry.ragaName ? ` · Raga ${entry.ragaName}` : ''}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Close Add to Playlist dialog"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        {/* One-step Spotify/YouTube Music style Create & Add */}
        <form className="playlist-inline-create-row" onSubmit={(e) => void handleCreateSubmit(e)}>
          <input
            type="text"
            className="input"
            placeholder="Create new playlist & add…"
            maxLength={150}
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
          />
          <button
            type="submit"
            className="btn btn-sm btn-primary"
            disabled={creating || !newTitle.trim()}
          >
            {creating ? 'Adding…' : '+ Create & Add'}
          </button>
        </form>

        {playlists.length > 5 && (
          <input
            type="search"
            className="input"
            placeholder="Filter your playlists…"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
          />
        )}

        {filteredPlaylists.length === 0 ? (
          <p className="field-hint" style={{ margin: '0.2rem 0' }}>
            {playlists.length === 0
              ? 'No playlists yet — name one above to create it and add this bhajan immediately.'
              : 'No playlists match that filter.'}
          </p>
        ) : (
          <div className="playlist-checklist" role="list">
            {filteredPlaylists.map((playlist) => {
              const checked = isBhajanInSetlist(playlist, entry.id);
              const cover = getPlaylistCoverVisual(playlist.id);
              return (
                <button
                  key={playlist.id}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  disabled={busyId === playlist.id}
                  className={`playlist-check-row${checked ? ' playlist-check-row-active' : ''}`}
                  onClick={() => void handleToggle(playlist)}
                >
                  <span
                    className="playlist-mini-cover"
                    style={{
                      background: `linear-gradient(135deg, ${cover.gradientStart}, ${cover.gradientEnd})`,
                    }}
                    aria-hidden="true"
                  >
                    {cover.glyph}
                  </span>
                  <span className="playlist-check-copy">
                    <strong>{playlist.title}</strong>
                    <span className="field-hint">
                      {playlist.items.length}{' '}
                      {playlist.items.length === 1 ? 'bhajan' : 'bhajans'}
                      {playlist.occasion ? ` · ${playlist.occasion}` : ''}
                    </span>
                  </span>
                  <span className="playlist-check-box" aria-hidden="true">
                    {checked ? '✓' : '+'}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-sm btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
}
