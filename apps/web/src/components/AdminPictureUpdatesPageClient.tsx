'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import {
  consumeGoogleRedirectResult,
  formatFirebaseAuthError,
  getCurrentFirebaseIdToken,
  getFirebaseClientAuth,
  signInWithGoogleRedirect,
  signInWithGoogleSmart,
  type FormattedAuthError,
} from '@/lib/firebase-client';
import { AdminPictureUpdates } from './AdminPictureUpdates';
import { ThemeToggle } from './ThemeToggle';

const ADMIN_EMAIL = (process.env.NEXT_PUBLIC_ADMIN_EMAIL || 'pschax@gmail.com')
  .trim()
  .toLowerCase();

interface AdminPictureUpdatesPageClientProps {
  cloudMode: boolean;
}

export function AdminPictureUpdatesPageClient({
  cloudMode,
}: AdminPictureUpdatesPageClientProps) {
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [authResolved, setAuthResolved] = useState(!cloudMode);
  const [isAuthorizedAdmin, setIsAuthorizedAdmin] = useState(!cloudMode);
  const [authError, setAuthError] = useState<FormattedAuthError | null>(null);

  useEffect(() => {
    if (!cloudMode) {
      setAuthResolved(true);
      setIsAuthorizedAdmin(true);
      return;
    }
    const fb = getFirebaseClientAuth();
    if (!fb) {
      setAuthResolved(true);
      return;
    }
    void consumeGoogleRedirectResult().catch(() => {});
    const unsub = onAuthStateChanged(fb.auth, async (user) => {
      if (!user || user.isAnonymous) {
        setAdminEmail(null);
        setIsAuthorizedAdmin(false);
        setAuthResolved(true);
        return;
      }
      const email = (user.email || '').trim().toLowerCase();
      setAdminEmail(email || null);
      let hasAdminClaim = false;
      try {
        const tokenRes = await user.getIdTokenResult();
        hasAdminClaim = tokenRes.claims?.admin === true;
      } catch {
        hasAdminClaim = false;
      }
      const authorized = hasAdminClaim || (email === ADMIN_EMAIL && user.emailVerified);
      setIsAuthorizedAdmin(authorized);
      setAuthResolved(true);
    });
    return () => unsub();
  }, [cloudMode]);

  const getAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const token =
      (await getCurrentFirebaseIdToken()) || (await getCurrentFirebaseIdToken(true));
    return token ? { Authorization: `Bearer ${token}` } : {};
  }, []);

  const handleAdminGoogleSignIn = async () => {
    setAuthError(null);
    try {
      const smartRes = await signInWithGoogleSmart();
      if (!smartRes.ok) {
        setAuthError({
          code: null,
          suggestLocalhost: false,
          suggestRedirect: false,
          message:
            'Firebase Web configuration is missing. Set NEXT_PUBLIC_FIREBASE_* keys before signing in.',
        });
      }
    } catch (err) {
      setAuthError(
        formatFirebaseAuthError(err, {
          fallback: 'Google Sign-In failed',
          isCloud: cloudMode,
          hostname: typeof window !== 'undefined' ? window.location.hostname : undefined,
        }),
      );
    }
  };

  return (
    <>
      <header className="top-header">
        <div className="top-header-inner">
          <Link href="/" className="brand-lockup">
            <span className="brand-mark" aria-hidden="true" />
            <span>
              <span className="brand-title">bhaJamISai Admin · Picture Updates</span>
              <span className="brand-sub">
                Tag portraits by deity (Untagged = usable anywhere) · Auto-saves on edit &amp; leave
              </span>
            </span>
          </Link>

          <div className="header-actions">
            {adminEmail ? (
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  const fb = getFirebaseClientAuth();
                  if (fb) await signOut(fb.auth);
                }}
              >
                {isAuthorizedAdmin ? `Admin: ${adminEmail}` : `Signed in: ${adminEmail}`} (Sign out)
              </button>
            ) : (
              <button type="button" className="btn" onClick={handleAdminGoogleSignIn}>
                Sign in with Google
              </button>
            )}
            <Link href="/admin/corrections" className="btn">
              Admin Workbench
            </Link>
            <Link href="/" className="btn btn-primary">
              Back to bhaJamISai
            </Link>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="portal-shell">
        {cloudMode && !isAuthorizedAdmin ? (
          <section className="card" style={{ maxWidth: '640px', marginInline: 'auto' }}>
            {!authResolved ? (
              <p className="field-hint" style={{ margin: 0 }}>
                Checking admin session…
              </p>
            ) : !adminEmail ? (
              <div style={{ display: 'grid', gap: '0.75rem' }}>
                <h1 style={{ margin: 0, fontSize: '1.3rem' }}>Admin Sign-In Required</h1>
                <p style={{ margin: 0, color: 'var(--muted)', fontSize: '0.92rem' }}>
                  Picture Updates is restricted to the verified admin account (
                  <strong>{ADMIN_EMAIL}</strong>).
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleAdminGoogleSignIn}
                  >
                    Sign in with Google
                  </button>
                  <Link href="/" className="btn">
                    Back to bhaJamISai
                  </Link>
                </div>
                {authError && (
                  <div
                    role="alert"
                    className="control-box"
                    style={{
                      borderColor: 'var(--danger)',
                      background: 'var(--danger-bg)',
                      color: 'var(--danger)',
                    }}
                  >
                    <p style={{ margin: 0, fontSize: '0.86rem', fontWeight: 600 }}>
                      {authError.message}
                    </p>
                    {authError.suggestRedirect && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ marginTop: '0.5rem' }}
                        onClick={() => void signInWithGoogleRedirect()}
                      >
                        Use Redirect Sign-In
                      </button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div style={{ display: 'grid', gap: '0.75rem' }}>
                <h1 style={{ margin: 0, fontSize: '1.3rem' }}>Admin Access Restricted</h1>
                <p style={{ margin: 0, color: 'var(--muted)', fontSize: '0.92rem' }}>
                  Signed in as <strong>{adminEmail}</strong>. Only verified{' '}
                  <strong>{ADMIN_EMAIL}</strong> has admin privileges to update portrait tags.
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={async () => {
                      const fb = getFirebaseClientAuth();
                      if (fb) await signOut(fb.auth);
                    }}
                  >
                    Sign Out &amp; Switch Account
                  </button>
                  <Link href="/" className="btn">
                    Back to bhaJamISai
                  </Link>
                </div>
              </div>
            )}
          </section>
        ) : (
          <AdminPictureUpdates cloudMode={cloudMode} getAuthHeaders={getAuthHeaders} />
        )}
      </main>
    </>
  );
}
