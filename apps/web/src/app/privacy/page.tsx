import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Privacy Policy — bhaJamISai',
  description: 'Privacy Policy for bhaJamISai (bhajamisai.app) — Sathya Sai Bhajans companion.',
};

export default function PrivacyPage() {
  return (
    <main
      style={{
        minHeight: '100vh',
        background: 'var(--bg)',
        color: 'var(--ink)',
        padding: '32px 20px 64px',
      }}
    >
      <div
        style={{
          maxWidth: '720px',
          margin: '0 auto',
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          borderRadius: '16px',
          padding: '28px 24px',
          lineHeight: 1.65,
        }}
      >
        <p style={{ margin: '0 0 12px', fontSize: '0.9rem', display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center' }}>
          <Link href="/" style={{ color: 'var(--accent)', textDecoration: 'none', fontWeight: 600 }}>
            &larr; Back to bhaJamISai
          </Link>
          <span aria-hidden="true" style={{ color: 'var(--muted)' }}>&middot;</span>
          <Link href="/bhajans" style={{ color: 'var(--accent)', textDecoration: 'none', fontWeight: 600 }}>
            Browse Bhajans Directory
          </Link>
        </p>

        <h1 style={{ margin: '0 0 6px', fontSize: '1.75rem' }}>Privacy Policy</h1>
        <p style={{ margin: '0 0 24px', color: 'var(--muted)', fontSize: '0.92rem' }}>
          bhaJamISai (<strong>bhajamisai.app</strong>) &middot; Last updated December 2026
        </p>

        <section style={{ marginBottom: '20px' }}>
          <h2 style={{ margin: '0 0 8px', fontSize: '1.15rem' }}>1. Information We Collect</h2>
          <p style={{ margin: 0 }}>
            You can browse bhajan lyrics, stream audio, and use Projector mode without signing in. If
            you choose to sign in with Google or Email/Password via Firebase Authentication, we
            receive your display name, email address, and (when provided by Google) profile photo URL
            to identify your account across devices.
          </p>
        </section>

        <section style={{ marginBottom: '20px' }}>
          <h2 style={{ margin: '0 0 8px', fontSize: '1.15rem' }}>2. How We Use Your Data</h2>
          <p style={{ margin: 0 }}>
            Your account data is stored in Google Firebase (Authentication and Cloud Firestore)
            solely to sync your liked bhajans, recently played history, custom setlists, theme
            preferences, Sai Center sign-ups, and optional lyric or metadata suggestions. We do not
            sell, rent, or share your personal information for advertising.
          </p>
        </section>

        <section style={{ marginBottom: '20px' }}>
          <h2 style={{ margin: '0 0 8px', fontSize: '1.15rem' }}>3. Third-Party Services</h2>
          <p style={{ margin: 0 }}>
            Embedded YouTube bhajan videos and Google Sign-In are subject to Google&rsquo;s privacy
            policies. Transactional moderation or Sai Center notifications are sent strictly when
            requested by your submissions.
          </p>
        </section>

        <section style={{ marginBottom: '20px' }}>
          <h2 style={{ margin: '0 0 8px', fontSize: '1.15rem' }}>
            4. Optional App Feedback &amp; Local Diagnostic Activity Log
          </h2>
          <p style={{ margin: 0 }}>
            To help diagnose crashes or playback issues, bhaJamISai maintains a tiny (under 16 KB)
            device-only activity ring buffer in your browser storage that resets automatically at
            midnight UTC each day. It records only non-personal app actions (such as views opened,
            script toggles, bhajan IDs, and error codes) and never stores your name, email, account
            ID, search query text, or invite codes. This diagnostic log never leaves your device
            unless you explicitly choose to include it when submitting{' '}
            <strong>App Feedback</strong> or clicking <strong>Report This Crash</strong>.
          </p>
        </section>

        <section>
          <h2 style={{ margin: '0 0 8px', fontSize: '1.15rem' }}>5. Data Deletion &amp; Contact</h2>
          <p style={{ margin: 0 }}>
            You can permanently delete your account and synced data anytime via our{' '}
            <Link href="/delete-account" style={{ color: 'var(--accent)', fontWeight: 600 }}>
              Delete Account page
            </Link>
            , inside the mobile or web app under <strong>Account &rarr; Delete Account</strong>, or
            by emailing{' '}
            <a href="mailto:admin@bhajamisai.app" style={{ color: 'var(--accent)' }}>
              admin@bhajamisai.app
            </a>
            .
          </p>
        </section>
      </div>
    </main>
  );
}
