import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  getPlaylistCoverVisual,
  isBhajanInSetlist,
  resolveThemedPlaylistCoverColors,
  searchBhajanIndexEntries,
  withHexAlpha,
  type BhajanIndexEntry,
  type UserSetlist,
} from '@bhajami/shared';

export interface MobilePlaylistTheme {
  surface: string;
  surfaceRaised: string;
  text: string;
  textMuted: string;
  border: string;
  borderStrong: string;
  accent: string;
  accentSecondary?: string;
  accentText: string;
  tonalContainer?: string;
  sketchInk?: string;
  scheme?: 'light' | 'dark';
  danger: string;
}

interface MobileMyPlaylistsShelfProps {
  playlists: UserSetlist[];
  loading?: boolean;
  theme: MobilePlaylistTheme;
  onCreatePlaylist: (title: string, occasion?: string) => Promise<UserSetlist | null>;
  onOpenPlaylist: (playlist: UserSetlist) => void;
  onPlayPlaylist: (playlist: UserSetlist) => void;
}

export function MobileMyPlaylistsShelf({
  playlists,
  loading = false,
  theme,
  onCreatePlaylist,
  onOpenPlaylist,
  onPlayPlaylist,
}: MobileMyPlaylistsShelfProps) {
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newOccasion, setNewOccasion] = useState('');
  const [creating, setCreating] = useState(false);

  const handleCreate = async () => {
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

  return (
    <View style={styles.shelfWrap}>
      <View style={styles.shelfHeader}>
        <View style={styles.shelfTitleRow}>
          <Text style={[styles.shelfTitle, { color: theme.text }]}>My Playlists</Text>
          {playlists.length > 0 ? (
            <View
              style={[
                styles.countPill,
                { backgroundColor: theme.surfaceRaised, borderColor: theme.border },
              ]}
            >
              <Text style={[styles.countPillText, { color: theme.textMuted }]}>
                {playlists.length}
              </Text>
            </View>
          ) : null}
          {loading ? (
            <Text style={[styles.metaText, { color: theme.textMuted }]}>Syncing…</Text>
          ) : null}
        </View>
        <Pressable
          onPress={() => setCreateOpen((prev) => !prev)}
          style={[styles.smallBtn, { backgroundColor: theme.accent }]}
        >
          <Text style={[styles.smallBtnText, { color: theme.accentText }]}>
            {createOpen ? 'Cancel' : '+ New Playlist'}
          </Text>
        </Pressable>
      </View>

      {createOpen ? (
        <View
          style={[
            styles.createCard,
            { backgroundColor: theme.surface, borderColor: theme.borderStrong },
          ]}
        >
          <TextInput
            value={newTitle}
            onChangeText={setNewTitle}
            placeholder="Playlist name (e.g., Thursday Satsang)…"
            placeholderTextColor={theme.textMuted}
            maxLength={150}
            style={[
              styles.input,
              { color: theme.text, backgroundColor: theme.surfaceRaised, borderColor: theme.border },
            ]}
          />
          <TextInput
            value={newOccasion}
            onChangeText={setNewOccasion}
            placeholder="Occasion or note (optional)"
            placeholderTextColor={theme.textMuted}
            maxLength={120}
            style={[
              styles.input,
              { color: theme.text, backgroundColor: theme.surfaceRaised, borderColor: theme.border },
            ]}
          />
          <Pressable
            disabled={creating || !newTitle.trim()}
            onPress={() => void handleCreate()}
            style={[
              styles.primaryBtn,
              { backgroundColor: theme.accent, opacity: creating || !newTitle.trim() ? 0.55 : 1 },
            ]}
          >
            <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>
              {creating ? 'Creating…' : 'Create Playlist'}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {playlists.length === 0 ? (
        <Pressable
          onPress={() => setCreateOpen(true)}
          style={[
            styles.emptyCard,
            {
              backgroundColor: withHexAlpha(theme.surface, 0.72),
              borderColor: theme.borderStrong,
            },
          ]}
        >
          <Text style={[styles.cardTitle, { color: theme.text }]}>
            Build your own bhajan playlists
          </Text>
          <Text style={[styles.metaText, { color: theme.textMuted, marginTop: 3 }]}>
            Tap + New Playlist to name a list and add bhajans — synced to your account.
          </Text>
        </Pressable>
      ) : (
        <View style={styles.compactGrid}>
          {playlists.map((pl) => {
            const cover = getPlaylistCoverVisual(pl.id);
            const tone = resolveThemedPlaylistCoverColors(theme, cover.index);
            return (
              <Pressable
                key={pl.id}
                onPress={() => onOpenPlaylist(pl)}
                style={[
                  styles.playlistTile,
                  {
                    backgroundColor: withHexAlpha(theme.surface, 0.78),
                    borderColor: theme.border,
                  },
                ]}
              >
                <View
                  style={[
                    styles.coverBadge,
                    { backgroundColor: tone.bg, borderColor: tone.border },
                  ]}
                >
                  <Text style={[styles.coverGlyph, { color: tone.icon }]}>{cover.glyph}</Text>
                </View>
                <View style={styles.tileCopy}>
                  <Text numberOfLines={1} style={[styles.cardTitle, { color: theme.text }]}>
                    {pl.title}
                  </Text>
                  <Text numberOfLines={1} style={[styles.metaText, { color: theme.textMuted }]}>
                    {pl.items.length === 0
                      ? 'Empty playlist'
                      : `${pl.items.length} ${pl.items.length === 1 ? 'bhajan' : 'bhajans'}`}
                    {pl.occasion ? ` · ${pl.occasion}` : ''}
                  </Text>
                </View>
                <Pressable
                  disabled={pl.items.length === 0}
                  onPress={(e) => {
                    e.stopPropagation();
                    onPlayPlaylist(pl);
                  }}
                  style={[
                    styles.coverPlayBtn,
                    { backgroundColor: theme.accent, opacity: pl.items.length === 0 ? 0.4 : 1 },
                  ]}
                  accessibilityLabel={`Play ${pl.title}`}
                >
                  <Text style={[styles.coverPlayText, { color: theme.accentText }]}>▶</Text>
                </Pressable>
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

interface MobileAddToPlaylistModalProps {
  visible: boolean;
  entry: BhajanIndexEntry | null;
  playlists: UserSetlist[];
  theme: MobilePlaylistTheme;
  onClose: () => void;
  onToggleInPlaylist: (playlist: UserSetlist, entry: BhajanIndexEntry) => Promise<void>;
  onCreateAndAdd: (title: string, entry: BhajanIndexEntry) => Promise<void>;
}

export function MobileAddToPlaylistModal({
  visible,
  entry,
  playlists,
  theme,
  onClose,
  onToggleInPlaylist,
  onCreateAndAdd,
}: MobileAddToPlaylistModalProps) {
  const [newTitle, setNewTitle] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (visible) setNewTitle('');
  }, [entry?.id, visible]);

  if (!visible || !entry) return null;

  const handleCreateAndAdd = async () => {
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

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View
          style={[
            styles.sheet,
            { backgroundColor: theme.surface, borderColor: theme.borderStrong },
          ]}
        >
          <View style={styles.sheetHeader}>
            <View style={{ flex: 1, paddingRight: 10 }}>
              <Text style={[styles.modalTitle, { color: theme.text }]}>Add to Playlist</Text>
              <Text numberOfLines={1} style={[styles.metaText, { color: theme.textMuted }]}>
                {entry.title}
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              style={[styles.smallBtn, { borderWidth: 1, borderColor: theme.border }]}
            >
              <Text style={[styles.smallBtnText, { color: theme.text }]}>Done</Text>
            </Pressable>
          </View>

          <View style={styles.createInlineRow}>
            <TextInput
              value={newTitle}
              onChangeText={setNewTitle}
              placeholder="New playlist name…"
              placeholderTextColor={theme.textMuted}
              maxLength={150}
              style={[
                styles.input,
                {
                  flex: 1,
                  color: theme.text,
                  backgroundColor: theme.surfaceRaised,
                  borderColor: theme.border,
                },
              ]}
            />
            <Pressable
              disabled={creating || !newTitle.trim()}
              onPress={() => void handleCreateAndAdd()}
              style={[
                styles.smallBtn,
                {
                  backgroundColor: theme.accent,
                  opacity: creating || !newTitle.trim() ? 0.55 : 1,
                },
              ]}
            >
              <Text style={[styles.smallBtnText, { color: theme.accentText }]}>+ Create</Text>
            </Pressable>
          </View>

          <ScrollView style={{ maxHeight: 300 }}>
            {playlists.length === 0 ? (
              <Text style={[styles.metaText, { color: theme.textMuted, marginTop: 8 }]}>
                No playlists yet. Enter a name above to create one and add this bhajan.
              </Text>
            ) : (
              playlists.map((pl) => {
                const checked = isBhajanInSetlist(pl, entry.id);
                const cover = getPlaylistCoverVisual(pl.id);
                const tone = resolveThemedPlaylistCoverColors(theme, cover.index);
                return (
                  <Pressable
                    key={pl.id}
                    onPress={() => void onToggleInPlaylist(pl, entry)}
                    style={[
                      styles.checkRow,
                      {
                        backgroundColor: theme.surfaceRaised,
                        borderColor: checked ? theme.accent : theme.border,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.miniCover,
                        { backgroundColor: tone.bg, borderColor: tone.border },
                      ]}
                    >
                      <Text style={{ color: tone.icon, fontSize: 16, fontWeight: '600' }}>
                        {cover.glyph}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={1} style={[styles.cardTitle, { color: theme.text }]}>
                        {pl.title}
                      </Text>
                      <Text style={[styles.metaText, { color: theme.textMuted }]}>
                        {pl.items.length} {pl.items.length === 1 ? 'bhajan' : 'bhajans'}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.checkBadge,
                        {
                          backgroundColor: checked ? theme.accent : 'transparent',
                          borderColor: checked ? theme.accent : theme.borderStrong,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: checked ? theme.accentText : theme.text,
                          fontWeight: '700',
                          fontSize: 13,
                        }}
                      >
                        {checked ? '✓' : '+'}
                      </Text>
                    </View>
                  </Pressable>
                );
              })
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

interface MobilePlaylistDetailModalProps {
  visible: boolean;
  playlist: UserSetlist | null;
  catalogEntries: BhajanIndexEntry[];
  theme: MobilePlaylistTheme;
  onClose: () => void;
  onRename: (playlist: UserSetlist, nextTitle: string, nextOccasion?: string | null) => Promise<void>;
  onPlay: (playlist: UserSetlist) => void;
  onProject: (playlist: UserSetlist) => void;
  onShare: (playlist: UserSetlist) => void;
  onDelete: (playlistId: string) => Promise<void>;
  onMoveItem: (playlist: UserSetlist, fromIdx: number, toIdx: number) => Promise<void>;
  onRemoveItem: (playlist: UserSetlist, bhajanId: string) => Promise<void>;
  onAddEntry: (playlist: UserSetlist, entry: BhajanIndexEntry) => Promise<void>;
}

export function MobilePlaylistDetailModal({
  visible,
  playlist,
  catalogEntries,
  theme,
  onClose,
  onRename,
  onPlay,
  onProject,
  onShare,
  onDelete,
  onMoveItem,
  onRemoveItem,
  onAddEntry,
}: MobilePlaylistDetailModalProps) {
  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [occasionDraft, setOccasionDraft] = useState('');
  const [addQuery, setAddQuery] = useState('');

  useEffect(() => {
    if (visible && playlist) {
      setRenaming(false);
      setTitleDraft(playlist.title);
      setOccasionDraft(playlist.occasion || '');
      setAddQuery('');
    }
  }, [playlist?.id, visible]); // eslint-disable-line react-hooks/exhaustive-deps

  const searchResults = useMemo(() => {
    const q = addQuery.trim();
    if (!q) return catalogEntries.slice(0, 5);
    return searchBhajanIndexEntries(catalogEntries, q, { limit: 8 }).results.map((r) => r.entry);
  }, [addQuery, catalogEntries]);

  if (!visible || !playlist) return null;

  const detailCover = getPlaylistCoverVisual(playlist.id);
  const detailTone = resolveThemedPlaylistCoverColors(theme, detailCover.index);

  const handleSaveRename = async () => {
    const clean = titleDraft.trim();
    if (!clean) return;
    await onRename(playlist, clean, occasionDraft.trim() || null);
    setRenaming(false);
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View
          style={[
            styles.sheet,
            { backgroundColor: theme.surface, borderColor: theme.borderStrong, maxHeight: '90%' },
          ]}
        >
          <ScrollView showsVerticalScrollIndicator={false}>
            <View style={styles.sheetHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, paddingRight: 10 }}>
                <View
                  style={[
                    styles.detailBadge,
                    { backgroundColor: detailTone.bg, borderColor: detailTone.border },
                  ]}
                >
                  <Text style={{ color: detailTone.icon, fontSize: 22, fontWeight: '600' }}>
                    {detailCover.glyph}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.modalTitle, { color: theme.text }]}>{playlist.title}</Text>
                  <Text style={[styles.metaText, { color: theme.textMuted }]}>
                    {playlist.items.length} {playlist.items.length === 1 ? 'bhajan' : 'bhajans'}
                    {playlist.occasion ? ` · ${playlist.occasion}` : ''}
                  </Text>
                </View>
              </View>
              <Pressable
                onPress={onClose}
                style={[styles.smallBtn, { borderWidth: 1, borderColor: theme.border }]}
              >
                <Text style={[styles.smallBtnText, { color: theme.text }]}>Close</Text>
              </Pressable>
            </View>

            {renaming ? (
              <View style={styles.renameBox}>
                <TextInput
                  value={titleDraft}
                  onChangeText={setTitleDraft}
                  placeholder="Playlist name"
                  placeholderTextColor={theme.textMuted}
                  maxLength={150}
                  style={[
                    styles.input,
                    { color: theme.text, backgroundColor: theme.surfaceRaised, borderColor: theme.border },
                  ]}
                />
                <TextInput
                  value={occasionDraft}
                  onChangeText={setOccasionDraft}
                  placeholder="Occasion (optional)"
                  placeholderTextColor={theme.textMuted}
                  maxLength={120}
                  style={[
                    styles.input,
                    { color: theme.text, backgroundColor: theme.surfaceRaised, borderColor: theme.border },
                  ]}
                />
                <View style={styles.actionsWrap}>
                  <Pressable
                    disabled={!titleDraft.trim()}
                    onPress={() => void handleSaveRename()}
                    style={[styles.smallBtn, { backgroundColor: theme.accent }]}
                  >
                    <Text style={[styles.smallBtnText, { color: theme.accentText }]}>Save Name</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setRenaming(false)}
                    style={[styles.smallBtn, { borderWidth: 1, borderColor: theme.border }]}
                  >
                    <Text style={[styles.smallBtnText, { color: theme.text }]}>Cancel</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <View style={styles.actionsWrap}>
                <Pressable
                  disabled={playlist.items.length === 0}
                  onPress={() => {
                    onClose();
                    onPlay(playlist);
                  }}
                  style={[
                    styles.smallBtn,
                    { backgroundColor: theme.accent, opacity: playlist.items.length === 0 ? 0.5 : 1 },
                  ]}
                >
                  <Text style={[styles.smallBtnText, { color: theme.accentText }]}>▶ Play</Text>
                </Pressable>
                <Pressable
                  disabled={playlist.items.length === 0}
                  onPress={() => {
                    onClose();
                    onProject(playlist);
                  }}
                  style={[styles.smallBtn, { borderWidth: 1, borderColor: theme.border }]}
                >
                  <Text style={[styles.smallBtnText, { color: theme.text }]}>📽 Project</Text>
                </Pressable>
                <Pressable
                  disabled={playlist.items.length === 0}
                  onPress={() => onShare(playlist)}
                  style={[styles.smallBtn, { borderWidth: 1, borderColor: theme.border }]}
                >
                  <Text style={[styles.smallBtnText, { color: theme.text }]}>↗ Share</Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    setTitleDraft(playlist.title);
                    setOccasionDraft(playlist.occasion || '');
                    setRenaming(true);
                  }}
                  style={[styles.smallBtn, { borderWidth: 1, borderColor: theme.border }]}
                >
                  <Text style={[styles.smallBtnText, { color: theme.text }]}>✎ Rename</Text>
                </Pressable>
                <Pressable
                  onPress={async () => {
                    await onDelete(playlist.id);
                    onClose();
                  }}
                  style={[styles.smallBtn, { borderWidth: 1, borderColor: theme.danger }]}
                >
                  <Text style={[styles.smallBtnText, { color: theme.danger }]}>Delete</Text>
                </Pressable>
              </View>
            )}

            <Text style={[styles.subHeading, { color: theme.textMuted }]}>Bhajans in Playlist</Text>
            {playlist.items.length === 0 ? (
              <Text style={[styles.metaText, { color: theme.textMuted }]}>
                Empty playlist — search below to add bhajans.
              </Text>
            ) : (
              playlist.items.map((item, idx) => (
                <View
                  key={`${playlist.id}-${item.bhajanId}`}
                  style={[
                    styles.trackRow,
                    { backgroundColor: theme.surfaceRaised, borderColor: theme.border },
                  ]}
                >
                  <Text numberOfLines={1} style={[styles.trackTitle, { color: theme.text }]}>
                    {idx + 1}. {item.titleFallback || item.bhajanId}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    <Pressable
                      disabled={idx === 0}
                      onPress={() => void onMoveItem(playlist, idx, idx - 1)}
                      style={[styles.iconChip, { borderColor: theme.border, opacity: idx === 0 ? 0.35 : 1 }]}
                    >
                      <Text style={{ color: theme.text, fontSize: 12 }}>↑</Text>
                    </Pressable>
                    <Pressable
                      disabled={idx === playlist.items.length - 1}
                      onPress={() => void onMoveItem(playlist, idx, idx + 1)}
                      style={[
                        styles.iconChip,
                        {
                          borderColor: theme.border,
                          opacity: idx === playlist.items.length - 1 ? 0.35 : 1,
                        },
                      ]}
                    >
                      <Text style={{ color: theme.text, fontSize: 12 }}>↓</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void onRemoveItem(playlist, item.bhajanId)}
                      style={[styles.iconChip, { borderColor: theme.danger }]}
                    >
                      <Text style={{ color: theme.danger, fontSize: 12 }}>✕</Text>
                    </Pressable>
                  </View>
                </View>
              ))
            )}

            <Text style={[styles.subHeading, { color: theme.textMuted, marginTop: 16 }]}>
              Add Bhajans to Playlist
            </Text>
            <TextInput
              value={addQuery}
              onChangeText={setAddQuery}
              placeholder="Search bhajans by title, deity, raga…"
              placeholderTextColor={theme.textMuted}
              style={[
                styles.input,
                {
                  color: theme.text,
                  backgroundColor: theme.surfaceRaised,
                  borderColor: theme.border,
                  marginBottom: 8,
                },
              ]}
            />
            {searchResults.map((entry) => {
              const alreadyIn = isBhajanInSetlist(playlist, entry.id);
              return (
                <View
                  key={`mob-add-${entry.id}`}
                  style={[
                    styles.trackRow,
                    { backgroundColor: theme.surface, borderColor: theme.border },
                  ]}
                >
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text numberOfLines={1} style={[styles.trackTitle, { color: theme.text }]}>
                      {entry.title}
                    </Text>
                    <Text numberOfLines={1} style={[styles.metaText, { color: theme.textMuted }]}>
                      {[entry.deity, entry.ragaName].filter(Boolean).join(' · ') || 'Bhajan'}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() =>
                      alreadyIn
                        ? void onRemoveItem(playlist, entry.id)
                        : void onAddEntry(playlist, entry)
                    }
                    style={[
                      styles.smallBtn,
                      alreadyIn
                        ? { borderWidth: 1, borderColor: theme.border }
                        : { backgroundColor: theme.accent },
                    ]}
                  >
                    <Text
                      style={[
                        styles.smallBtnText,
                        { color: alreadyIn ? theme.text : theme.accentText },
                      ]}
                    >
                      {alreadyIn ? '✓ Added' : '+ Add'}
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  shelfWrap: {
    gap: 8,
  },
  shelfHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  shelfTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  shelfTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  countPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  countPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  createCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    gap: 8,
  },
  emptyCard: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: 14,
    padding: 14,
  },
  compactGrid: {
    gap: 8,
  },
  playlistTile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  coverBadge: {
    width: 42,
    height: 42,
    borderRadius: 11,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  detailBadge: {
    width: 48,
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  coverGlyph: {
    fontSize: 19,
    fontWeight: '600',
  },
  coverPlayBtn: {
    width: 31,
    height: 31,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  coverPlayText: {
    fontSize: 11,
    fontWeight: '700',
  },
  tileCopy: {
    flex: 1,
    gap: 2,
  },
  cardTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  metaText: {
    fontSize: 12,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.56)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  sheet: {
    width: '100%',
    maxWidth: 480,
    borderRadius: 18,
    borderWidth: 1,
    padding: 18,
    gap: 10,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  createInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 14,
  },
  smallBtn: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  primaryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  primaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    padding: 9,
    marginTop: 8,
  },
  miniCover: {
    width: 34,
    height: 34,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkBadge: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  renameBox: {
    gap: 8,
    marginBottom: 10,
  },
  actionsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
    marginBottom: 12,
  },
  subHeading: {
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 6,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 6,
  },
  trackTitle: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  iconChip: {
    borderWidth: 1,
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
});
