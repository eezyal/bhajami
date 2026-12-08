'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  createUserWithEmailAndPassword,
  deleteUser,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import {
  clampLyricsFontSize,
  DEFAULT_WEB_LYRICS_FONT_SIZE,
  formatDevotionalGreeting,
  getUserInitials,
  LYRICS_SCRIPT_OPTIONS,
  MAX_LYRICS_FONT_SIZE,
  MIN_LYRICS_FONT_SIZE,
  type LyricCorrection,
  type PreferredScriptPreference,
  type SyncedUserPreferences,
  type UserPitchVoicePreference,
} from '@bhajami/shared';
import {
  formatFirebaseAuthError,
  getCurrentFirebaseIdToken,
  getFirebaseClientAuth,
  isFirebaseClientConfigured,
  signInWithGoogleRedirect,
  signInWithGoogleSmart,
  type FormattedAuthError,
} from '@/lib/firebase-client';

export const PRIMARY_ADMIN_EMAIL = (
  process.env.NEXT_PUBLIC_ADMIN_EMAIL || 'pschax@gmail.com'
)
  .trim()
  .toLowerCase();

export interface SessionUser {
  name: string;
  email: string;
  uid?: string | null;
  photoURL?: string | null;
  provider: 'guest' | 'google' | 'email';
  emailVerified?: boolean;
  isAdmin?: boolean;
}

/**
 * Returns true when the signed-in session user is the verified primary admin (`pschax@gmail.com`)
 * or carries the Firebase `admin: true` claim.
 */
export function isSessionUserAdmin(user: SessionUser | null, cloudMode: boolean): boolean {
  if (!user || user.provider === 'guest') return false;
  if (user.isAdmin === true) return true;
  const normalized = user.email.trim().toLowerCase();
  if (!normalized || normalized !== PRIMARY_ADMIN_EMAIL) return false;
  return cloudMode ? user.emailVerified === true : true;
}

interface AuthDialogProps {
  open: boolean;
  onClose: () => void;
  user: SessionUser | null;
  cloudMode?: boolean;
  syncStatus?: 'device' | 'syncing' | 'synced';
  lastSyncedAt?: string | null;
  pendingCount?: number;
  preferences?: SyncedUserPreferences;
  onUpdatePreferences?: (patch: Partial<SyncedUserPreferences>) => void;
  onSyncNow?: () => Promise<void> | void;
  onExportData?: () => void;
  onDeleteAccountData?: (uid: string) => Promise<boolean>;
  onBeforeSignOut?: () => Promise<void> | void;
  onOpenCenters?: () => void;
  onOpenRespondToCorrection?: (correction: LyricCorrection) => void;
  onSignedIn: (user: SessionUser) => void;
  onSignOut: () => void;
}

export function AuthDialog({
  open,
  onClose,
  user,
  cloudMode,
  syncStatus = 'device',
  lastSyncedAt = null,
  pendingCount = 0,
  preferences,
  onUpdatePreferences,
  onSyncNow,
  onExportData,
  onDeleteAccountData,
  onBeforeSignOut,
  onOpenCenters,
  onOpenRespondToCorrection,
  onSignedIn,
  onSignOut,
}: AuthDialogProps) {
  const isCloud = cloudMode ?? isFirebaseClientConfigured();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<'signin' | 'register'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authAlert, setAuthAlert] = useState<FormattedAuthError | null>(null);
  const [emailStatusMessage, setEmailStatusMessage] = useState<string | null>(null);
  const [accountStatusMessage, setAccountStatusMessage] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mySuggestions, setMySuggestions] = useState<LyricCorrection[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);

  const loadMySuggestions = async () => {
    if (!user || user.provider === 'guest') {
      setMySuggestions([]);
      return;
    }
    setLoadingSuggestions(true);
    try {
      const idToken = await getCurrentFirebaseIdToken();
      const res = await fetch('/api/corrections', {
        cache: 'no-store',
        headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
      });
      if (res.ok) {
        const json = (await res.json()) as { corrections?: LyricCorrection[] };
        const filtered = (json.corrections ?? []).filter((c) =>
          user.uid ? c.submitterUid === user.uid : true,
        );
        setMySuggestions(filtered.slice(0, 20));
      }
    } catch {
      // Non-fatal
    } finally {
      setLoadingSuggestions(false);
    }
  };

  useEffect(() => {
    if (open && user && user.provider !== 'guest') {
      void loadMySuggestions();
    } else if (!user || user.provider === 'guest') {
      setMySuggestions([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, user?.uid, user?.provider]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const onDialogClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', onDialogClose);

    // Light-dismiss fallback for browsers without native closedBy support
    let pointerDownOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };
    const onPointerDown = (e: PointerEvent) => {
      pointerDownOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!('closedBy' in HTMLDialogElement.prototype) && pointerDownOutside && isOutside(e)) {
        dialog.close();
      }
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);

    return () => {
      dialog.removeEventListener('close', onDialogClose);
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, [onClose]);

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setAuthAlert(null);
    setEmailStatusMessage(null);
    const fb = getFirebaseClientAuth();
    if (fb) {
      try {
        const smartRes = await signInWithGoogleSmart();
        if (!smartRes.ok) {
          setBusy(false);
          return;
        }
        if (smartRes.redirected) {
          setAuthAlert({
            code: null,
            suggestLocalhost: false,
            suggestRedirect: false,
            message: 'Redirecting to Google Sign-In…',
          });
          setBusy(false);
          return;
        }
        const { result } = smartRes;
        const tokenResult = await result.user.getIdTokenResult().catch(() => null);
        const signedEmail = result.user.email || '';
        const isAdmin = Boolean(
          tokenResult?.claims?.admin === true ||
            (signedEmail.trim().toLowerCase() === PRIMARY_ADMIN_EMAIL && result.user.emailVerified),
        );
        onSignedIn({
          name: result.user.displayName || 'Sai Devotee',
          email: signedEmail,
          uid: result.user.uid,
          provider: 'google',
          emailVerified: result.user.emailVerified,
          isAdmin,
        });
        setBusy(false);
        dialogRef.current?.close();
        return;
      } catch (err) {
        setAuthAlert(
          formatFirebaseAuthError(err, {
            fallback: 'Google Sign-In failed',
            isCloud,
            hostname: typeof window !== 'undefined' ? window.location.hostname : undefined,
          }),
        );
        setBusy(false);
        return;
      }
    }

    if (isCloud) {
      setAuthAlert({
        code: null,
        suggestLocalhost: false,
        suggestRedirect: false,
        message:
          'Firebase Web configuration is missing. Set NEXT_PUBLIC_FIREBASE_* keys before signing in.',
      });
      setBusy(false);
      return;
    }

    onSignedIn({
      name: 'Srinivasa Pasumarthi (Local Preview)',
      email: 'pschax@gmail.com',
      uid: 'local-admin-preview',
      provider: 'google',
      emailVerified: true,
      isAdmin: true,
    });
    setBusy(false);
    dialogRef.current?.close();
  };

  const handleGoogleRedirect = async () => {
    setBusy(true);
    setAuthAlert(null);
    try {
      await signInWithGoogleRedirect();
    } catch (err) {
      setAuthAlert(
        formatFirebaseAuthError(err, {
          fallback: 'Google Redirect Sign-In failed',
          isCloud,
          hostname: typeof window !== 'undefined' ? window.location.hostname : undefined,
        }),
      );
      setBusy(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.reportValidity()) return;

    setBusy(true);
    setAuthAlert(null);
    setEmailStatusMessage(null);
    const fb = getFirebaseClientAuth();

    if (fb) {
      try {
        const cred =
          mode === 'register'
            ? await createUserWithEmailAndPassword(fb.auth, email, password)
            : await signInWithEmailAndPassword(fb.auth, email, password);
        const tokenResult = await cred.user.getIdTokenResult().catch(() => null);
        const signedEmail = cred.user.email || email;
        const isAdmin = Boolean(
          tokenResult?.claims?.admin === true ||
            (signedEmail.trim().toLowerCase() === PRIMARY_ADMIN_EMAIL && cred.user.emailVerified),
        );
        onSignedIn({
          name: displayName.trim() || cred.user.displayName || email.split('@')[0],
          email: signedEmail,
          uid: cred.user.uid,
          provider: 'email',
          emailVerified: cred.user.emailVerified,
          isAdmin,
        });
        setBusy(false);
        dialogRef.current?.close();
        return;
      } catch (err) {
        setEmailStatusMessage(
          formatFirebaseAuthError(err, {
            fallback: 'Authentication failed',
            isCloud,
            hostname: typeof window !== 'undefined' ? window.location.hostname : undefined,
          }).message,
        );
        setBusy(false);
        return;
      }
    }

    if (isCloud) {
      setEmailStatusMessage(
        'Firebase Web configuration is missing. Set NEXT_PUBLIC_FIREBASE_* keys before signing in.',
      );
      setBusy(false);
      return;
    }

    // Local preview mode when cloud config is disabled
    onSignedIn({
      name: displayName.trim() || email.split('@')[0],
      email: email.trim(),
      uid: `local_${email.trim()}`,
      provider: 'email',
    });
    setBusy(false);
    dialogRef.current?.close();
  };

  const handleSignOut = async () => {
    setBusy(true);
    try {
      await onBeforeSignOut?.();
    } catch {
      // Proceed with sign-out even if flush failed offline
    }
    const fb = getFirebaseClientAuth();
    if (fb) {
      try {
        await signOut(fb.auth);
      } catch {
        // Still clear client session state
      }
    }
    setBusy(false);
    setConfirmDeleteOpen(false);
    setAccountStatusMessage('');
    onSignOut();
    dialogRef.current?.close();
  };

  const handleSendVerification = async () => {
    const fb = getFirebaseClientAuth();
    if (!fb?.auth.currentUser) return;
    setBusy(true);
    try {
      await sendEmailVerification(fb.auth.currentUser);
      setAccountStatusMessage('Verification email sent. Please check your inbox and refresh.');
    } catch (err) {
      setAccountStatusMessage(
        formatFirebaseAuthError(err, { fallback: 'Could not send verification email.', isCloud })
          .message,
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAccount = async () => {
    const uid = user?.uid;
    if (!uid) return;
    setBusy(true);
    setAccountStatusMessage('');
    try {
      const fb = getFirebaseClientAuth();
      const currentUser = fb?.auth.currentUser;
      const idToken =
        currentUser && currentUser.uid === uid
          ? await currentUser.getIdToken(true).catch(() => null)
          : await getCurrentFirebaseIdToken(true);

      let deletedViaServer = false;
      if (idToken) {
        try {
          const res = await fetch('/api/account', {
            method: 'DELETE',
            headers: {
              Authorization: `Bearer ${idToken}`,
            },
          });
          if (res.ok) {
            deletedViaServer = true;
            if (fb?.auth) {
              await signOut(fb.auth).catch(() => {});
            }
          } else if (res.status < 500 && res.status !== 404) {
            const payload = (await res.json().catch(() => null)) as { error?: string } | null;
            throw new Error(payload?.error || 'Could not delete account.');
          }
        } catch (apiErr) {
          if (apiErr instanceof Error && apiErr.message && !/fetch|network/i.test(apiErr.message)) {
            throw apiErr;
          }
        }
      }

      if (!deletedViaServer) {
        if (onDeleteAccountData) {
          await onDeleteAccountData(uid);
        }
        if (currentUser && currentUser.uid === uid) {
          await deleteUser(currentUser);
        }
      }
      setConfirmDeleteOpen(false);
      onSignOut();
      dialogRef.current?.close();
    } catch (err) {
      const msg = formatFirebaseAuthError(err, {
        fallback: 'Could not delete account. Please sign out and sign back in, then retry.',
        isCloud,
      }).message;
      setAccountStatusMessage(msg);
    } finally {
      setBusy(false);
    }
  };

  const activeScriptPref = preferences?.preferredScript ?? 'auto';
  const activePitchVoice = preferences?.preferredPitchVoice ?? 'both';
  const activeFontSize = clampLyricsFontSize(
    preferences?.fontSize ?? DEFAULT_WEB_LYRICS_FONT_SIZE,
    DEFAULT_WEB_LYRICS_FONT_SIZE,
  );
  const activeShowMeaning = preferences?.showMeaning ?? true;

  return (
    <dialog
      ref={dialogRef}
      id="auth-dialog"
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="auth-dialog-title"
    >
      <div className="dialog-inner">
        <div className="dialog-header">
          <div>
            <h2 id="auth-dialog-title">
              {user ? formatDevotionalGreeting(user.name, user.email) : 'Sign in to bhaJamISai'}
            </h2>
            <span className="field-hint">
              {user
                ? `${user.email} · via ${user.provider === 'google' ? 'Google' : user.provider}`
                : isCloud
                  ? 'Connected to live Firebase Auth (saibhajanverse) — sync likes & practice preferences'
                  : 'Local Dev Auth Preview — add Firebase Web keys in .env.local for live OAuth'}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close sign in dialog"
          >
            Close
          </button>
        </div>

        {user ? (
          <div className="account-sheet-stack">
            <div className="account-profile-card">
              <div className="account-profile-identity">
                {user.photoURL ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={user.photoURL}
                    alt={user.name}
                    className="account-sheet-avatar-img"
                  />
                ) : (
                  <span className="account-sheet-avatar-circle" aria-hidden="true">
                    {getUserInitials(user.name, user.email)}
                  </span>
                )}
                <div>
                  <div className="account-profile-name-row">
                    <strong>{user.name}</strong>
                    {isSessionUserAdmin(user, isCloud) && (
                      <span className="badge badge-verified">Admin</span>
                    )}
                  </div>
                  <div className="field-hint" style={{ margin: 0 }}>
                    {syncStatus === 'synced'
                      ? `Synced across devices${lastSyncedAt ? ` · ${lastSyncedAt}` : ''}`
                      : syncStatus === 'syncing'
                        ? 'Syncing profile & preferences…'
                        : 'Saved locally on this device'}
                  </div>
                </div>
              </div>
              <div className="account-profile-actions">
                {onSyncNow && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy || syncStatus === 'syncing'}
                    onClick={() => void onSyncNow()}
                  >
                    {syncStatus === 'syncing' ? 'Syncing…' : 'Sync Now'}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={busy}
                  onClick={handleSignOut}
                >
                  Sign Out
                </button>
              </div>
            </div>

            {user.provider === 'email' && user.emailVerified === false && isCloud && (
              <div className="control-box" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                <span className="field-hint" style={{ margin: 0 }}>
                  Email address is not yet verified. Verify to unlock moderation / admin roles.
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => void handleSendVerification()}
                >
                  Send Verification
                </button>
              </div>
            )}

            <div className="account-prefs-card">
              <div className="control-label">Synced Practice Preferences</div>
              <div className="form-field" style={{ marginBottom: '0.65rem' }}>
                <label htmlFor="account-preferred-script">Preferred Lyrics Script</label>
                <select
                  id="account-preferred-script"
                  className="input-control"
                  value={activeScriptPref}
                  onChange={(e) =>
                    onUpdatePreferences?.({
                      preferredScript: e.currentTarget.value as PreferredScriptPreference,
                    })
                  }
                >
                  {LYRICS_SCRIPT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-field" style={{ marginBottom: '0.65rem' }}>
                <label>Vocal Pitch Focus</label>
                <div className="segmented-pills" role="group" aria-label="Vocal pitch focus">
                  {(['both', 'gents', 'ladies'] as const satisfies readonly UserPitchVoicePreference[]).map(
                    (voice) => (
                      <button
                        key={voice}
                        type="button"
                        className="segmented-pill-btn"
                        aria-pressed={activePitchVoice === voice}
                        onClick={() => onUpdatePreferences?.({ preferredPitchVoice: voice })}
                      >
                        {voice === 'both' ? 'Both' : voice === 'gents' ? 'Gents' : 'Ladies'}
                      </button>
                    ),
                  )}
                </div>
              </div>

              <div className="form-field" style={{ marginBottom: '0.65rem' }}>
                <label htmlFor="account-font-size">Lyrics Font Size: {activeFontSize}px</label>
                <input
                  id="account-font-size"
                  type="range"
                  className="devotional-slider"
                  min={MIN_LYRICS_FONT_SIZE}
                  max={MAX_LYRICS_FONT_SIZE}
                  step={1}
                  value={activeFontSize}
                  style={
                    {
                      maxWidth: '240px',
                      '--attr-min': MIN_LYRICS_FONT_SIZE,
                      '--attr-max': MAX_LYRICS_FONT_SIZE,
                      '--control-value': activeFontSize,
                    } as React.CSSProperties
                  }
                  onChange={(e) =>
                    onUpdatePreferences?.({
                      fontSize: Number(e.currentTarget.value),
                    })
                  }
                />
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontSize: '0.88rem' }}>
                <input
                  type="checkbox"
                  checked={activeShowMeaning}
                  onChange={(e) =>
                    onUpdatePreferences?.({ showMeaning: e.currentTarget.checked })
                  }
                />
                <span>Show Bhajan Meaning in Stream & Lyrics View</span>
              </label>
            </div>

            {onOpenCenters && (
              <div
                className="control-box"
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '0.6rem',
                  flexWrap: 'wrap',
                }}
              >
                <span>Sai Centers &amp; Bhajan Sign-Ups</span>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    dialogRef.current?.close();
                    onOpenCenters();
                  }}
                >
                  Open Sai Centers
                </button>
              </div>
            )}

            <div className="control-box" style={{ display: 'grid', gap: '0.55rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                <strong>My Suggestions &amp; Change Requests ({mySuggestions.length})</strong>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={loadingSuggestions}
                  onClick={() => void loadMySuggestions()}
                >
                  {loadingSuggestions ? 'Loading…' : '↻ Refresh'}
                </button>
              </div>
              {mySuggestions.length === 0 ? (
                <p className="field-hint" style={{ margin: 0 }}>
                  {loadingSuggestions
                    ? 'Loading your submitted change requests…'
                    : 'No change requests submitted yet. Tap "✎ Suggest Change" near any bhajan or "+ Add this bhajan" when searching.'}
                </p>
              ) : (
                <div style={{ display: 'grid', gap: '0.45rem', maxHeight: '220px', overflowY: 'auto' }}>
                  {mySuggestions.map((corr) => {
                    const adminReply = corr.reviewNote || corr.infoRequestNote;
                    return (
                      <div
                        key={corr.id}
                        style={{
                          padding: '0.55rem 0.7rem',
                          borderRadius: '8px',
                          border: '1px solid var(--border)',
                          background: 'var(--surface)',
                          display: 'grid',
                          gap: '0.25rem',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: '0.88rem' }}>{corr.bhajanTitle}</strong>
                          <span
                            className={`badge ${
                              corr.status === 'approved'
                                ? 'badge-verified'
                                : corr.status === 'rejected'
                                  ? 'badge-rejected'
                                  : 'badge-pending'
                            }`}
                          >
                            {corr.status === 'info_requested'
                              ? 'Info Requested'
                              : corr.status === 'approved'
                                ? 'Approved'
                                : corr.status === 'rejected'
                                  ? 'Rejected'
                                  : 'Pending Review'}
                          </span>
                        </div>
                        <span className="field-hint" style={{ margin: 0 }}>
                          {corr.submissionType === 'new_bhajan' ? 'New Bhajan' : 'Change Request'} ·{' '}
                          {new Date(corr.createdAt).toLocaleDateString()}
                        </span>
                        {adminReply && (
                          <div
                            style={{
                              fontSize: '0.84rem',
                              padding: '0.35rem 0.5rem',
                              borderRadius: '6px',
                              background: 'var(--active-indicator-bg)',
                            }}
                          >
                            <strong>Admin response:</strong> {adminReply}
                          </div>
                        )}
                        {(corr.status === 'info_requested' || corr.status === 'rejected') &&
                          onOpenRespondToCorrection && (
                            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={() => {
                                  dialogRef.current?.close();
                                  onOpenRespondToCorrection(corr);
                                }}
                              >
                                Respond to Moderator
                              </button>
                            </div>
                          )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {isSessionUserAdmin(user, isCloud) && (
              <div className="control-box" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                <span>
                  Studio Admin Moderation Queue
                  {pendingCount > 0 ? ` (${pendingCount} waiting)` : ''}
                </span>
                <Link
                  href="/admin/corrections"
                  className="btn btn-sm btn-primary"
                  onClick={() => dialogRef.current?.close()}
                >
                  Open Admin Queue
                </Link>
              </div>
            )}

            {accountStatusMessage && (
              <p style={{ color: 'var(--accent)', fontSize: '0.86rem', margin: 0 }}>
                {accountStatusMessage}
              </p>
            )}

            <div className="account-footer-actions">
              {onExportData && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={onExportData}
                >
                  Export My Data (JSON)
                </button>
              )}
              {!confirmDeleteOpen ? (
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  disabled={busy}
                  onClick={() => setConfirmDeleteOpen(true)}
                >
                  Delete Account & Cloud Data
                </button>
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                  <span className="field-hint" style={{ margin: 0 }}>
                    Permanently erase cloud profile & likes?
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    disabled={busy}
                    onClick={() => void handleDeleteAccount()}
                  >
                    Confirm Delete
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy}
                    onClick={() => setConfirmDeleteOpen(false)}
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1rem' }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleGoogleSignIn}
            disabled={busy}
            autoFocus
          >
            Continue with Google
          </button>
          <button
            type="button"
            className="btn"
            onClick={() =>
              setAuthAlert({
                code: null,
                suggestLocalhost: false,
                suggestRedirect: false,
                message:
                  'Facebook & Instagram OIDC require a Meta Developer App ID configured in Firebase Authentication -> Sign-in method.',
              })
            }
          >
            Facebook / Instagram (Meta OIDC)
          </button>
          {!isCloud && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                onSignedIn({ name: 'Guest Bhajan Singer', email: 'guest@local', provider: 'guest' });
                dialogRef.current?.close();
              }}
            >
              Continue as Guest
            </button>
          )}
        </div>

        {authAlert && (
          <div
            role="alert"
            className="control-box"
            style={{
              marginBottom: '1rem',
              borderColor: 'var(--danger)',
              background: 'var(--danger-bg)',
              color: 'var(--danger)',
            }}
          >
            <p style={{ margin: 0, fontSize: '0.86rem', fontWeight: 600 }}>{authAlert.message}</p>
            {(authAlert.suggestLocalhost || authAlert.suggestRedirect || authAlert.consoleSettingsUrl) && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.6rem' }}>
                {authAlert.suggestLocalhost && typeof window !== 'undefined' && (
                  <a
                    className="btn btn-sm btn-primary"
                    href={`http://localhost:${window.location.port || '3000'}${window.location.pathname}${window.location.search}`}
                  >
                    Open on localhost
                  </a>
                )}
                {authAlert.consoleSettingsUrl && (
                  <a
                    className="btn btn-sm btn-primary"
                    href={authAlert.consoleSettingsUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Add Domain in Firebase Console
                  </a>
                )}
                {authAlert.suggestRedirect && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy}
                    onClick={handleGoogleRedirect}
                  >
                    Use Redirect Sign-In
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        <hr style={{ border: 0, borderTop: '1px solid var(--border)', margin: '1rem 0' }} />

        <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.85rem' }}>
          <button
            type="button"
            className={`btn btn-sm ${mode === 'signin' ? 'btn-primary' : ''}`}
            onClick={() => setMode('signin')}
          >
            Email Sign In
          </button>
          <button
            type="button"
            className={`btn btn-sm ${mode === 'register' ? 'btn-primary' : ''}`}
            onClick={() => setMode('register')}
          >
            Create Email Account
          </button>
        </div>

        <form onSubmit={handleEmailSubmit}>
          {mode === 'register' && (
            <div className="form-field">
              <label htmlFor="auth-fullname">Display Name</label>
              <span id="auth-name-hint" className="field-hint">
                Appears on lyrics correction credits when approved
              </span>
              <input
                id="auth-fullname"
                name="fullname"
                type="text"
                className="input-control"
                autoComplete="name"
                aria-describedby="auth-name-hint"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
              />
            </div>
          )}

          <div className="form-field">
            <label htmlFor="auth-email">Email Address (Username)</label>
            <span id="auth-email-hint" className="field-hint">
              Format: you@example.com
            </span>
            <input
              id="auth-email"
              name="email"
              type="email"
              required
              autoComplete="username"
              spellCheck={false}
              enterKeyHint="next"
              className="input-control"
              aria-describedby="auth-email-hint"
              data-error="auth-email-error"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <div id="auth-email-error" className="error-msg">
              <span role="img" aria-label="Error">
                ❌
              </span>{' '}
              Enter an email address in the format you@example.com.
            </div>
          </div>

          <div className="form-field">
            <label htmlFor="auth-password">Password</label>
            <span id="auth-pw-hint" className="field-hint">
              {mode === 'register'
                ? 'At least 8 characters with uppercase, lowercase, number, and symbol'
                : 'Enter your bhaJamISai account password (pasting is supported)'}
            </span>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input
                id="auth-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={mode === 'register' ? 8 : 1}
                pattern={
                  mode === 'register'
                    ? '(?=.*\\d)(?=.*[a-z])(?=.*[A-Z])(?=.*[\\W_]).{8,}'
                    : undefined
                }
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                enterKeyHint="done"
                className="input-control"
                aria-describedby="auth-pw-hint"
                data-error="auth-pw-error"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowPassword((v) => !v)}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
            <div id="auth-pw-error" className="error-msg">
              <span role="img" aria-label="Error">
                ❌
              </span>{' '}
              {mode === 'register'
                ? 'Password must be at least 8 characters and include upper, lower, number, and symbol.'
                : 'Please enter your password.'}
            </div>
          </div>

          {emailStatusMessage && (
            <p style={{ color: 'var(--accent)', fontSize: '0.88rem', marginBottom: '0.8rem' }}>
              {emailStatusMessage}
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
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {mode === 'register' ? 'Create Account' : 'Sign In'}
            </button>
          </div>
        </form>
          </>
        )}
      </div>
    </dialog>
  );
}
