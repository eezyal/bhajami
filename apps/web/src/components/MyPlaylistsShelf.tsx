'use client';

import { useState } from 'react';
import { getPlaylistCoverVisual, type UserSetlist } from '@bhajami/shared';

interface MyPlaylistsShelfProps {
  playlists: UserSetlist[];
  loading?: boolean;
  onCreatePlaylist: (title: string, occasion?: string) => Promise<UserSetlist | null>;
  onOpenPlaylist: (playlist: UserSetlist) => void;
  onPlayPlaylist: (playlist: UserSetlist) => void;
  onProjectPlaylist: (playlist: UserSetlist) => void;
  onSharePlaylist: (playlist: UserSetlist) => void;
  onRenamePlaylist: (playlist: UserSetlist, nextTitle: string, nextOccasion?: string | null) => Promise<void>;
  onDeletePlaylist: (playlistId: string) => Promise<void>;
}

export function MyPlaylistsShelf({
  playlists,
  loading = false,
  onCreatePlaylist,
  onOpenPlaylist,
  onPlayPlaylist,
  onProjectPlaylist,
  onSharePlaylist,
  onRenamePlaylist,
  onDeletePlaylist,
}: MyPlaylistsShelfProps) {
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newOccasion, setNewOccasion] = useState('');
  const [creating, setCreating] = useState(false);

  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameTitle, setRenameTitle] = useState('');
  const [renameOccasion, setRenameOccasion] = useState('');
  const [savingRename, setSavingRename] = useState(false);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newTitle.trim();
    if (!clean || creating) return;
    setCreating(true);
    try {
      const created = await onCreatePlaylist(clean, newOccasion.trim() || undefined);
      if (created) {
        setNewTitle('');
        setNewOccasion('');
        setCreateOpen(false);
        onOpenPlaylist(created);
      }
    } finally {
      setCreating(false);
    }
  };

  const beginInlineRename = (playlist: UserSetlist) => {
    setMenuOpenId(null);
    setRenamingId(playlist.id);
    setRenameTitle(playlist.title);
    setRenameOccasion(playlist.occasion || '');
  };

  const commitInlineRename = async (playlist: UserSetlist) => {
    const clean = renameTitle.trim();
    if (!clean || savingRename) return;
    setSavingRename(true);
    try {
      await onRenamePlaylist(playlist, clean, renameOccasion.trim() || null);
      setRenamingId(null);
    } finally {
      setSavingRename(false);
    }
  };

  return (
    <section className="rec-shelf-section my-playlists-shelf" aria-label="My Playlists">
      <div className="rec-shelf-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <h2>My Playlists</h2>
          {playlists.length > 0 && <span className="badge">{playlists.length}</span>}
          {loading && <span className="field-hint">Syncing…</span>}
        </div>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={() => setCreateOpen((prev) => !prev)}
          aria-expanded={createOpen}
        >
          {createOpen ? 'Cancel' : '+ New Playlist'}
        </button>
      </div>

      {createOpen && (
        <form
          className="playlist-quick-create-form"
          onSubmit={(e) => void handleCreateSubmit(e)}
          aria-label="Create new playlist"
        >
          <input
            type="text"
            className="input"
            placeholder="Playlist name (e.g., Thursday Satsang, Morning Devi)…"
            maxLength={150}
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            autoFocus
            required
          />
          <input
            type="text"
            className="input"
            placeholder="Occasion or note (optional)"
            maxLength={120}
            value={newOccasion}
            onChange={(e) => setNewOccasion(e.target.value)}
          />
          <button
            type="submit"
            className="btn btn-sm btn-primary"
            disabled={creating || !newTitle.trim()}
          >
            {creating ? 'Creating…' : 'Create Playlist'}
          </button>
        </form>
      )}

      {playlists.length === 0 ? (
        <div className="playlist-empty-banner">
          <div>
            <strong style={{ display: 'block', fontSize: '0.96rem' }}>
              Build your own bhajan playlists
            </strong>
            <span className="field-hint">
              Create playlists for daily practice, Thursday satsang, or festivals — synced across
              your devices.
            </span>
          </div>
          {!createOpen && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => setCreateOpen(true)}
            >
              + Create First Playlist
            </button>
          )}
        </div>
      ) : (
        <div className="playlist-cards-grid">
          {playlists.map((playlist) => {
            const cover = getPlaylistCoverVisual(playlist.id);
            const isRenaming = renamingId === playlist.id;
            const isMenuOpen = menuOpenId === playlist.id;
            const countLabel =
              playlist.items.length === 0
                ? 'Empty playlist'
                : `${playlist.items.length} ${playlist.items.length === 1 ? 'bhajan' : 'bhajans'}`;

            return (
              <article key={playlist.id} className="playlist-card">
                <div
                  className="playlist-cover-tile"
                  style={{
                    background: `linear-gradient(135deg, ${cover.gradientStart}, ${cover.gradientEnd})`,
                  }}
                  onClick={() => onOpenPlaylist(playlist)}
                  role="button"
                  tabIndex={0}
                  aria-label={`Open playlist ${playlist.title}`}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpenPlaylist(playlist);
                    }
                  }}
                >
                  <span className="playlist-cover-glyph" aria-hidden="true">
                    {cover.glyph}
                  </span>
                  <button
                    type="button"
                    className="playlist-cover-play"
                    disabled={playlist.items.length === 0}
                    aria-label={`Play ${playlist.title}`}
                    title={playlist.items.length === 0 ? 'Add bhajans to play' : `Play ${playlist.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onPlayPlaylist(playlist);
                    }}
                  >
                    ▶
                  </button>
                </div>

                {isRenaming ? (
                  <form
                    className="playlist-inline-rename"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void commitInlineRename(playlist);
                    }}
                  >
                    <input
                      type="text"
                      className="input"
                      aria-label="Rename playlist title"
                      maxLength={150}
                      value={renameTitle}
                      onChange={(e) => setRenameTitle(e.target.value)}
                      autoFocus
                    />
                    <input
                      type="text"
                      className="input"
                      aria-label="Playlist occasion"
                      placeholder="Occasion (optional)"
                      maxLength={120}
                      value={renameOccasion}
                      onChange={(e) => setRenameOccasion(e.target.value)}
                    />
                    <div className="playlist-inline-rename-actions">
                      <button
                        type="submit"
                        className="btn btn-sm btn-primary"
                        disabled={savingRename || !renameTitle.trim()}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setRenamingId(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="playlist-card-body">
                    <div className="playlist-card-top">
                      <button
                        type="button"
                        className="playlist-card-title-btn"
                        onClick={() => onOpenPlaylist(playlist)}
                      >
                        <strong className="playlist-card-title">{playlist.title}</strong>
                      </button>
                      <div className="playlist-card-menu-wrap">
                        <button
                          type="button"
                          className="btn btn-sm playlist-card-menu-btn"
                          aria-label={`More options for ${playlist.title}`}
                          aria-expanded={isMenuOpen}
                          onClick={(e) => {
                            e.stopPropagation();
                            setMenuOpenId((prev) => (prev === playlist.id ? null : playlist.id));
                          }}
                        >
                          ⋯
                        </button>
                        {isMenuOpen && (
                          <div className="playlist-card-dropdown" role="menu">
                            <button
                              type="button"
                              role="menuitem"
                              className="brand-menu-item"
                              onClick={() => {
                                setMenuOpenId(null);
                                onOpenPlaylist(playlist);
                              }}
                            >
                              Open &amp; Add Bhajans
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className="brand-menu-item"
                              onClick={() => beginInlineRename(playlist)}
                            >
                              ✎ Rename
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className="brand-menu-item"
                              disabled={playlist.items.length === 0}
                              onClick={() => {
                                setMenuOpenId(null);
                                onProjectPlaylist(playlist);
                              }}
                            >
                              📽 Project Slideshow
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className="brand-menu-item"
                              disabled={playlist.items.length === 0}
                              onClick={() => {
                                setMenuOpenId(null);
                                onSharePlaylist(playlist);
                              }}
                            >
                              ↗ Share Link
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className="brand-menu-item"
                              style={{ color: 'var(--danger)' }}
                              onClick={() => {
                                setMenuOpenId(null);
                                void onDeletePlaylist(playlist.id);
                              }}
                            >
                              Delete Playlist
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                    <p className="field-hint playlist-card-meta">
                      {countLabel}
                      {playlist.occasion ? ` · ${playlist.occasion}` : ''}
                    </p>
                  </div>
                )}
              </article>
            );
          })}

          <button
            type="button"
            className="playlist-create-card"
            onClick={() => setCreateOpen(true)}
          >
            <span className="playlist-create-plus" aria-hidden="true">
              +
            </span>
            <strong>New Playlist</strong>
            <span className="field-hint">Name &amp; add bhajans</span>
          </button>
        </div>
      )}
    </section>
  );
}
