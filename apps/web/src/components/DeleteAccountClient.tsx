'use client';

import { useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import {
  formatFirebaseAuthError,
  getFirebaseClientAuth,
  isFirebaseClientConfigured,
  signInWithGoogleSmart,
} from '@/lib/firebase-client';

export function DeleteAccountClient() {
  const [configured, setConfigured] = useState(false);
  const [fbUser, setFbUser] = useState<User | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [deletedSuccess, setDeletedSuccess] = useState(false);

  useEffect(() => {
    const ok = isFirebaseClientConfigured();
    setConfigured(ok);
    if (!ok) return;
    const fb = getFirebaseClientAuth();
    if (!fb) return;
    return onAuthStateChanged(fb.auth, (user) => {
      if (user && !user.isAnonymous) {
        setFbUser(user);
      } else {
        setFbUser(null);
      }
    });
  }, []);

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setStatusMessage('');
    setDeletedSuccess(false);
    try {
      const res = await signInWithGoogleSmart();
      if (!res.ok) {
        setStatusMessage('Account sign-in is unavailable in local offline mode.');
      }
    } catch (err) {
      setStatusMessage(
        formatFirebaseAuthError(err, { fallback: 'Could not sign in with Google.' }).message,
      );
    } finally {
      setBusy(false);
    }
  };

  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    const fb = getFirebaseClientAuth();
    if (!fb) {
      setStatusMessage('Account sign-in is unavailable in local offline mode.');
      return;
    }
    setBusy(true);
    setStatusMessage('');
    setDeletedSuccess(false);
    try {
      await signInWithEmailAndPassword(fb.auth, email.trim(), password);
      setPassword('');
    } catch (err) {
      setStatusMessage(
        formatFirebaseAuthError(err, { fallback: 'Invalid email or password.' }).message,
      );
    } finally {
      setBusy(false);
    }
  };

  const handlePermanentDelete = async () => {
    if (!fbUser) return;
    setBusy(true);
    setStatusMessage('');
    try {
      const idToken = await fbUser.getIdToken(true);
      const res = await fetch('/api/account', {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });
      const payload = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        throw new Error(payload?.error || 'Could not delete your account right now.');
      }
      const fb = getFirebaseClientAuth();
      if (fb?.auth) {
        await signOut(fb.auth).catch(() => {});
      }
      setConfirmOpen(false);
      setFbUser(null);
      setDeletedSuccess(true);
      setStatusMessage(
        'Your bhaJamISai account and synced personal data have been permanently deleted.',
      );
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : 'Account deletion failed. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  if (!configured) {
    return (
      <div
        style={{
          marginTop: '14px',
          padding: '14px 16px',
          borderRadius: '12px',
          border: '1px solid var(--border)',
          background: 'var(--bg)',
        }}
      >
        <p style={{ margin: 0, fontSize: '0.94rem' }}>
          Email{' '}
          <a href="mailto:admin@bhajamisai.app" style={{ color: 'var(--accent)', fontWeight: 600 }}>
            admin@bhajamisai.app
          </a>{' '}
          from your registered account email to request immediate account deletion.
        </p>
      </div>
    );
  }

  return (
    <div
      style={{
        marginTop: '14px',
        padding: '18px',
        borderRadius: '14px',
        border: '1px solid var(--border)',
        background: 'var(--bg)',
        display: 'grid',
        gap: '14px',
      }}
    >
      {deletedSuccess ? (
        <p style={{ margin: 0, fontWeight: 600, color: 'var(--accent)' }}>{statusMessage}</p>
      ) : fbUser ? (
        <>
          <div>
            <div style={{ fontSize: '0.85rem', color: 'var(--muted)' }}>Signed in as</div>
            <div style={{ fontWeight: 700, fontSize: '1rem' }}>
              {fbUser.displayName || fbUser.email || fbUser.uid}
            </div>
            {fbUser.email && (
              <div style={{ fontSize: '0.86rem', color: 'var(--muted)' }}>{fbUser.email}</div>
            )}
          </div>

          {!confirmOpen ? (
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-danger"
                disabled={busy}
                onClick={() => setConfirmOpen(true)}
              >
                Delete My Account Permanently
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => {
                  const fb = getFirebaseClientAuth();
                  if (fb?.auth) void signOut(fb.auth);
                }}
              >
                Sign Out
              </button>
            </div>
          ) : (
            <div
              style={{
                padding: '12px 14px',
                borderRadius: '10px',
                border: '1px solid var(--danger, #c43b3b)',
                display: 'grid',
                gap: '10px',
              }}
            >
              <p style={{ margin: 0, fontSize: '0.92rem', fontWeight: 600 }}>
                This action is permanent and cannot be undone. Delete your account and all synced
                playlists, favorites, and Sai Center memberships?
              </p>
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={busy}
                  onClick={() => void handlePermanentDelete()}
                >
                  {busy ? 'Deleting…' : 'Confirm Permanent Deletion'}
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => setConfirmOpen(false)}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <p style={{ margin: 0, fontSize: '0.94rem' }}>
            Sign in below to verify your identity and delete your account immediately:
          </p>
          <div>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void handleGoogleSignIn()}
            >
              Sign in with Google
            </button>
          </div>
          <form onSubmit={(e) => void handleEmailSignIn(e)} style={{ display: 'grid', gap: '10px' }}>
            <input
              type="email"
              required
              className="input-control"
              placeholder="Registered email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <input
              type="password"
              required
              className="input-control"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <div>
              <button type="submit" className="btn" disabled={busy}>
                {busy ? 'Signing in…' : 'Sign in with Email'}
              </button>
            </div>
          </form>
        </>
      )}

      {statusMessage && !deletedSuccess && (
        <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--danger, #c43b3b)' }}>
          {statusMessage}
        </p>
      )}
    </div>
  );
}
