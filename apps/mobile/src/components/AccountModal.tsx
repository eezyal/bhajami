import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ViewStyle,
} from 'react-native';
import {
  clampLyricsFontSize,
  DEFAULT_MOBILE_LYRICS_FONT_SIZE,
  formatDevotionalGreeting,
  getUserInitials,
  LYRICS_SCRIPT_OPTIONS,
  MAX_LYRICS_FONT_SIZE,
  MIN_LYRICS_FONT_SIZE,
  type DevotionalThemeDefinition,
  type LyricCorrection,
  type PreferredScriptPreference,
  type SyncedUserPreferences,
  type UserPitchVoicePreference,
} from '@bhajami/shared';
import {
  deleteMobileAccount,
  getMobileFirebaseIdToken,
  registerMobileWithEmail,
  resendMobileVerificationEmail,
  signInMobileWithEmail,
  signInMobileWithGoogle,
  signOutMobile,
  type MobileSessionUser,
} from '../lib/mobile-firebase';
import { DevotionalButton } from './DevotionalButton';
import { DevotionalSlider } from './DevotionalSlider';

const VOICE_CHOICES: ReadonlyArray<{ value: UserPitchVoicePreference; label: string }> = [
  { value: 'both', label: 'Both' },
  { value: 'gents', label: 'Gents' },
  { value: 'ladies', label: 'Ladies' },
];

interface AccountModalProps {
  visible: boolean;
  onClose: () => void;
  theme: DevotionalThemeDefinition;
  user: MobileSessionUser | null;
  apiBaseUrl?: string;
  firebaseConfigured: boolean;
  syncStatus: 'device' | 'syncing' | 'synced';
  lastSyncedAt: string | null;
  preferences: SyncedUserPreferences;
  likedIds: readonly string[];
  recentlyPlayedIds: readonly string[];
  onUpdatePreferences: (patch: Partial<SyncedUserPreferences>) => void;
  onOpenThemePicker: () => void;
  onOpenCenters?: () => void;
  onSyncNow: () => Promise<void> | void;
  onBeforeSignOut: () => Promise<void> | void;
  onSignedOut: () => void;
  onSignedIn?: (user: MobileSessionUser) => void;
}

export function AccountModal({
  visible,
  onClose,
  theme,
  user,
  apiBaseUrl,
  firebaseConfigured,
  syncStatus,
  lastSyncedAt,
  preferences,
  likedIds,
  recentlyPlayedIds,
  onUpdatePreferences,
  onOpenThemePicker,
  onOpenCenters,
  onSyncNow,
  onBeforeSignOut,
  onSignedOut,
  onSignedIn,
}: AccountModalProps) {
  const [authMode, setAuthMode] = useState<'signin' | 'register'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mySuggestions, setMySuggestions] = useState<LyricCorrection[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);

  const loadMySuggestions = async () => {
    if (!user || !apiBaseUrl) {
      setMySuggestions([]);
      return;
    }
    setLoadingSuggestions(true);
    try {
      const token = await getMobileFirebaseIdToken();
      if (!token) return;
      const base = apiBaseUrl.replace(/\/$/, '');
      const res = await fetch(`${base}/api/corrections`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const json = (await res.json()) as { corrections?: LyricCorrection[] };
        const filtered = (json.corrections ?? []).filter((c) => c.submitterUid === user.uid);
        setMySuggestions(filtered.slice(0, 15));
      }
    } catch {
      // Non-fatal
    } finally {
      setLoadingSuggestions(false);
    }
  };

  useEffect(() => {
    if (visible && user && apiBaseUrl) {
      void loadMySuggestions();
    } else if (!user) {
      setMySuggestions([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, user?.uid, apiBaseUrl]);

  const activeScript = preferences.preferredScript ?? 'auto';
  const activePitchVoice = preferences.preferredPitchVoice ?? 'both';
  const activeFontSize = clampLyricsFontSize(
    preferences.fontSize ?? DEFAULT_MOBILE_LYRICS_FONT_SIZE,
    DEFAULT_MOBILE_LYRICS_FONT_SIZE,
  );
  const activeShowMeaning = preferences.showMeaning ?? true;

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setStatusMessage(null);
    const res = await signInMobileWithGoogle();
    setBusy(false);
    if (res.redirected) {
      return;
    }
    if (res.error) {
      setStatusMessage(res.error);
      return;
    }
    if (res.user) {
      onSignedIn?.(res.user);
      onClose();
    }
  };

  const handleEmailAuth = async () => {
    if (!email.trim() || !password) {
      setStatusMessage('Please enter both your email address and password.');
      return;
    }
    setBusy(true);
    setStatusMessage(null);
    const res =
      authMode === 'register'
        ? await registerMobileWithEmail({ email, password, displayName })
        : await signInMobileWithEmail(email, password);
    setBusy(false);
    if (res.error) {
      setStatusMessage(res.error);
      return;
    }
    if (res.user) {
      setPassword('');
      onSignedIn?.(res.user);
      onClose();
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    setStatusMessage(null);
    try {
      await onBeforeSignOut();
    } catch {
      // Continue sign-out offline
    }
    await signOutMobile();
    setBusy(false);
    setConfirmDelete(false);
    onSignedOut();
    onClose();
  };

  const handleExportData = async () => {
    const payload = JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        account: user
          ? { uid: user.uid, name: user.name, email: user.email, provider: user.provider }
          : null,
        preferences,
        favorites: likedIds,
        recentlyPlayedIds,
      },
      null,
      2,
    );

    if (Platform.OS === 'web') {
      const doc = (globalThis as { document?: Document }).document;
      if (doc && typeof URL !== 'undefined') {
        const blob = new Blob([payload], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = doc.createElement('a');
        a.href = url;
        a.download = `bhajami-account-export-${new Date().toISOString().slice(0, 10)}.json`;
        doc.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        setStatusMessage('Exported account JSON download.');
        return;
      }
    }

    try {
      await Share.share({
        title: 'bhaJamISai Account Export',
        message: payload,
      });
    } catch {
      setStatusMessage('Could not share export payload on this device.');
    }
  };

  const handleConfirmDeleteAccount = async () => {
    if (!user?.uid) return;
    setBusy(true);
    setStatusMessage(null);
    const res = await deleteMobileAccount(user.uid, apiBaseUrl);
    setBusy(false);
    if (!res.ok) {
      setStatusMessage(res.error ?? 'Could not delete account.');
      return;
    }
    setConfirmDelete(false);
    onSignedOut();
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFillObject} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            { backgroundColor: theme.surface, borderColor: theme.borderStrong },
          ]}
        >
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: theme.text }]}>
                {user ? formatDevotionalGreeting(user.name, user.email) : 'Sign in to bhaJamISai'}
              </Text>
              <Text style={[styles.subtitle, { color: theme.textMuted }]}>
                {user
                  ? `${user.email || user.name} · ${user.provider === 'google' ? 'Google' : 'Email'}`
                  : firebaseConfigured
                    ? 'Sync Liked bhajans & practice settings across devices'
                    : 'Set EXPO_PUBLIC_FIREBASE_* keys to enable cloud sign-in'}
              </Text>
            </View>
            <DevotionalButton theme={theme} variant="secondary" size="sm" onPress={onClose}>
              <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>Done</Text>
            </DevotionalButton>
          </View>

          <ScrollView contentContainerStyle={styles.body}>
            {user ? (
              <>
                {/* Profile & Sync Card */}
                <View
                  style={[
                    styles.card,
                    { backgroundColor: theme.surfaceRaised, borderColor: theme.border },
                  ]}
                >
                  <View style={styles.profileRow}>
                    <View
                      style={[
                        styles.avatarCircle,
                        { backgroundColor: theme.accent },
                      ]}
                    >
                      <Text style={[styles.avatarInitials, { color: theme.accentText }]}>
                        {getUserInitials(user.name, user.email)}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.profileName, { color: theme.text }]}>{user.name}</Text>
                      <Text style={[styles.subtitle, { color: theme.textMuted }]}>
                        {syncStatus === 'synced'
                          ? `Synced across devices${lastSyncedAt ? ` · ${lastSyncedAt}` : ''}`
                          : syncStatus === 'syncing'
                            ? 'Syncing profile & preferences…'
                            : 'Saved on this device'}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.actionRow}>
                    <DevotionalButton
                      theme={theme}
                      variant="secondary"
                      size="sm"
                      disabled={busy || syncStatus === 'syncing'}
                      onPress={() => void onSyncNow()}
                    >
                      <Text style={[styles.btnLabel, { color: theme.text }]}>
                        {syncStatus === 'syncing' ? 'Syncing…' : 'Sync Now'}
                      </Text>
                    </DevotionalButton>
                    <Pressable
                      disabled={busy}
                      onPress={() => void handleSignOut()}
                      style={[
                        styles.outlineDangerBtn,
                        { borderColor: theme.borderStrong, backgroundColor: theme.surface },
                      ]}
                    >
                      <Text style={[styles.btnLabel, { color: theme.accent }]}>Sign Out</Text>
                    </Pressable>
                  </View>
                </View>

                {user.provider === 'email' && !user.emailVerified && (
                  <View
                    style={[
                      styles.card,
                      { backgroundColor: theme.surfaceRaised, borderColor: theme.border },
                    ]}
                  >
                    <Text style={[styles.subtitle, { color: theme.textMuted }]}>
                      Your email is not verified yet.
                    </Text>
                    <DevotionalButton
                      theme={theme}
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onPress={() =>
                        void resendMobileVerificationEmail().then((r) => setStatusMessage(r.message))
                      }
                    >
                      <Text style={[styles.btnLabel, { color: theme.text }]}>
                        Send Verification Email
                      </Text>
                    </DevotionalButton>
                  </View>
                )}

                {/* Synced Practice Preferences */}
                <View
                  style={[
                    styles.card,
                    { backgroundColor: theme.surfaceRaised, borderColor: theme.border },
                  ]}
                >
                  <Text style={[styles.sectionLabel, { color: theme.text }]}>
                    Synced Practice Preferences
                  </Text>

                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                    Preferred Lyrics Script
                  </Text>
                  <View style={styles.chipWrap}>
                    {LYRICS_SCRIPT_OPTIONS.map((opt) => {
                      const selected = activeScript === opt.value;
                      return (
                        <Pressable
                          key={opt.value}
                          onPress={() => onUpdatePreferences({ preferredScript: opt.value })}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: selected ? theme.accent : theme.surface,
                              borderColor: selected ? theme.accent : theme.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              { color: selected ? theme.accentText : theme.text },
                            ]}
                          >
                            {opt.shortLabel}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                    Vocal Pitch Focus
                  </Text>
                  <View style={styles.chipWrap}>
                    {VOICE_CHOICES.map((opt) => {
                      const selected = activePitchVoice === opt.value;
                      return (
                        <Pressable
                          key={opt.value}
                          onPress={() => onUpdatePreferences({ preferredPitchVoice: opt.value })}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: selected ? theme.accent : theme.surface,
                              borderColor: selected ? theme.accent : theme.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              { color: selected ? theme.accentText : theme.text },
                            ]}
                          >
                            {opt.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                    Lyrics Font Size: {activeFontSize}px
                  </Text>
                  <DevotionalSlider
                    theme={theme}
                    min={MIN_LYRICS_FONT_SIZE}
                    max={MAX_LYRICS_FONT_SIZE}
                    step={1}
                    value={activeFontSize}
                    accessibilityLabel="Synced lyrics font size"
                    onChange={(val) =>
                      onUpdatePreferences({
                        fontSize: clampLyricsFontSize(val, DEFAULT_MOBILE_LYRICS_FONT_SIZE),
                      })
                    }
                  />

                  <View style={styles.actionRow}>
                    <Pressable
                      onPress={() => onUpdatePreferences({ showMeaning: !activeShowMeaning })}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: activeShowMeaning
                            ? theme.activeIndicatorBg
                            : theme.surface,
                          borderColor: activeShowMeaning ? theme.accent : theme.border,
                        },
                      ]}
                    >
                      <Text style={[styles.chipText, { color: theme.text }]}>
                        {activeShowMeaning ? '✓ Show Meaning: On' : 'Show Meaning: Off'}
                      </Text>
                    </Pressable>

                    <Pressable
                      onPress={() => {
                        onClose();
                        onOpenThemePicker();
                      }}
                      style={[
                        styles.chip,
                        { backgroundColor: theme.surface, borderColor: theme.border },
                      ]}
                    >
                      <Text style={[styles.chipText, { color: theme.text }]}>
                        Theme: {theme.shortName}
                      </Text>
                    </Pressable>

                    {onOpenCenters ? (
                      <Pressable
                        onPress={() => {
                          onClose();
                          onOpenCenters();
                        }}
                        style={[
                          styles.chip,
                          { backgroundColor: theme.accent, borderColor: theme.accent },
                        ]}
                      >
                        <Text style={[styles.chipText, { color: theme.accentText }]}>
                          Sai Centers &amp; Sign-Ups
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>

                {/* Signed-In User's Submitted Change Requests & Admin Responses */}
                {apiBaseUrl ? (
                  <View
                    style={[
                      styles.card,
                      { backgroundColor: theme.surfaceRaised, borderColor: theme.border },
                    ]}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={[styles.sectionLabel, { color: theme.text }]}>
                        My Suggestions ({mySuggestions.length})
                      </Text>
                      <Pressable
                        disabled={loadingSuggestions}
                        onPress={() => void loadMySuggestions()}
                        style={[
                          styles.chip,
                          { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                      >
                        <Text style={[styles.chipText, { color: theme.text }]}>
                          {loadingSuggestions ? 'Loading…' : '↻ Refresh'}
                        </Text>
                      </Pressable>
                    </View>
                    {mySuggestions.length === 0 ? (
                      <Text style={[styles.subtitle, { color: theme.textMuted }]}>
                        No change requests submitted yet. Tap “✎ Change” on any bhajan or “+ Add this bhajan” on empty searches.
                      </Text>
                    ) : (
                      mySuggestions.map((corr) => {
                        const adminReply = corr.reviewNote || corr.infoRequestNote;
                        return (
                          <View
                            key={corr.id}
                            style={{
                              padding: 9,
                              borderRadius: 10,
                              borderWidth: 1,
                              borderColor: theme.border,
                              backgroundColor: theme.surface,
                              gap: 3,
                            }}
                          >
                            <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 }}>
                              {corr.bhajanTitle} ·{' '}
                              {corr.status === 'info_requested'
                                ? 'Info Requested'
                                : corr.status === 'approved'
                                  ? 'Approved'
                                  : corr.status === 'rejected'
                                    ? 'Rejected'
                                    : 'Pending'}
                            </Text>
                            {adminReply ? (
                              <Text style={{ color: theme.accent, fontSize: 12 }}>
                                Admin response: {adminReply}
                              </Text>
                            ) : null}
                          </View>
                        );
                      })
                    )}
                  </View>
                ) : null}

                {statusMessage ? (
                  <Text style={[styles.statusNotice, { color: theme.accent }]}>
                    {statusMessage}
                  </Text>
                ) : null}

                {/* Export & Account Deletion */}
                <View style={styles.footerRow}>
                  <DevotionalButton
                    theme={theme}
                    variant="secondary"
                    size="sm"
                    onPress={() => void handleExportData()}
                  >
                    <Text style={[styles.btnLabel, { color: theme.text }]}>Export Data</Text>
                  </DevotionalButton>

                  {!confirmDelete ? (
                    <Pressable
                      disabled={busy}
                      onPress={() => setConfirmDelete(true)}
                      style={[
                        styles.outlineDangerBtn,
                        { borderColor: theme.border, backgroundColor: theme.surfaceRaised },
                      ]}
                    >
                      <Text style={[styles.btnLabel, { color: theme.accent }]}>Delete Account</Text>
                    </Pressable>
                  ) : (
                    <View style={styles.actionRow}>
                      <Pressable
                        disabled={busy}
                        onPress={() => void handleConfirmDeleteAccount()}
                        style={[
                          styles.outlineDangerBtn,
                          { borderColor: theme.accent, backgroundColor: theme.accent },
                        ]}
                      >
                        <Text style={[styles.btnLabel, { color: theme.accentText }]}>
                          Confirm Delete
                        </Text>
                      </Pressable>
                      <Pressable
                        disabled={busy}
                        onPress={() => setConfirmDelete(false)}
                        style={[
                          styles.outlineDangerBtn,
                          { borderColor: theme.border, backgroundColor: theme.surface },
                        ]}
                      >
                        <Text style={[styles.btnLabel, { color: theme.text }]}>Cancel</Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              </>
            ) : (
              <>
                {Platform.OS === 'web' && (
                  <DevotionalButton
                    theme={theme}
                    variant="primary"
                    disabled={busy || !firebaseConfigured}
                    onPress={() => void handleGoogleSignIn()}
                  >
                    {busy ? (
                      <ActivityIndicator color={theme.accentText} />
                    ) : (
                      <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 14 }}>
                        Continue with Google
                      </Text>
                    )}
                  </DevotionalButton>
                )}

                <View
                  style={[
                    styles.card,
                    { backgroundColor: theme.surfaceRaised, borderColor: theme.border },
                  ]}
                >
                  <View style={styles.chipWrap}>
                    {(['signin', 'register'] as const).map((modeKey) => {
                      const active = authMode === modeKey;
                      return (
                        <Pressable
                          key={modeKey}
                          onPress={() => {
                            setAuthMode(modeKey);
                            setStatusMessage(null);
                          }}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: active ? theme.accent : theme.surface,
                              borderColor: active ? theme.accent : theme.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              { color: active ? theme.accentText : theme.text },
                            ]}
                          >
                            {modeKey === 'signin' ? 'Sign In' : 'Create Account'}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  {authMode === 'register' && (
                    <TextInput
                      value={displayName}
                      onChangeText={setDisplayName}
                      placeholder="Your name (e.g., Srinivas)"
                      placeholderTextColor={theme.textMuted}
                      style={[
                        styles.input,
                        { backgroundColor: theme.bg, borderColor: theme.border, color: theme.text },
                      ]}
                    />
                  )}

                  <TextInput
                    value={email}
                    onChangeText={setEmail}
                    placeholder="Email address"
                    placeholderTextColor={theme.textMuted}
                    autoCapitalize="none"
                    keyboardType="email-address"
                    style={[
                      styles.input,
                      { backgroundColor: theme.bg, borderColor: theme.border, color: theme.text },
                    ]}
                  />

                  <View style={styles.passwordRow}>
                    <TextInput
                      value={password}
                      onChangeText={setPassword}
                      placeholder="Password"
                      placeholderTextColor={theme.textMuted}
                      secureTextEntry={!showPassword}
                      autoCapitalize="none"
                      style={[
                        styles.input,
                        styles.passwordInput,
                        { backgroundColor: theme.bg, borderColor: theme.border, color: theme.text },
                      ]}
                    />
                    <Pressable
                      onPress={() => setShowPassword((v) => !v)}
                      style={[
                        styles.chip,
                        { backgroundColor: theme.surface, borderColor: theme.border },
                      ]}
                    >
                      <Text style={[styles.chipText, { color: theme.text }]}>
                        {showPassword ? 'Hide' : 'Show'}
                      </Text>
                    </Pressable>
                  </View>

                  {statusMessage ? (
                    <Text style={[styles.statusNotice, { color: theme.accent }]}>
                      {statusMessage}
                    </Text>
                  ) : null}

                  <DevotionalButton
                    theme={theme}
                    variant="primary"
                    disabled={busy || !firebaseConfigured}
                    onPress={() => void handleEmailAuth()}
                  >
                    <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 14 }}>
                      {authMode === 'register' ? 'Create Account' : 'Sign In with Email'}
                    </Text>
                  </DevotionalButton>
                </View>

                {Platform.OS !== 'web' && (
                  <Text style={[styles.subtitle, { color: theme.textMuted }]}>
                    Sign in with the same email you use on bhaJamISai Web to sync Liked bhajans and practice preferences.
                  </Text>
                )}
              </>
            )}
            <View style={styles.legalFooterRow}>
              <Pressable onPress={() => void Linking.openURL('https://bhajamisai.app/privacy').catch(() => {})}>
                <Text style={[styles.legalFooterLink, { color: theme.textMuted }]}>Privacy Policy</Text>
              </Pressable>
              <Text style={[styles.legalFooterDot, { color: theme.textMuted }]}>·</Text>
              <Pressable onPress={() => void Linking.openURL('https://bhajamisai.app/terms').catch(() => {})}>
                <Text style={[styles.legalFooterLink, { color: theme.textMuted }]}>Terms of Service</Text>
              </Pressable>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.48)',
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    maxHeight: '86%',
    paddingBottom: 22,
    ...(Platform.select({
      web: { boxShadow: '0px -8px 24px rgba(0, 0, 0, 0.28)' } as unknown as ViewStyle,
      default: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: -8 },
        shadowOpacity: 0.25,
        shadowRadius: 18,
        elevation: 10,
      },
    }) ?? {}),
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 12,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  body: {
    paddingHorizontal: 16,
    gap: 12,
  },
  card: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  avatarCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitials: {
    fontSize: 15,
    fontWeight: '700',
  },
  profileName: {
    fontSize: 15.5,
    fontWeight: '700',
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  footerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionLabel: {
    fontSize: 14,
    fontWeight: '700',
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  chipText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  btnLabel: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  outlineDangerBtn: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  statusNotice: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  passwordRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  passwordInput: {
    flex: 1,
  },
  legalFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingTop: 8,
    paddingBottom: 4,
  },
  legalFooterLink: {
    fontSize: 12,
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
  legalFooterDot: {
    fontSize: 12,
  },
});
