import type { Metadata } from 'next';
import Link from 'next/link';
import { DeleteAccountClient } from '@/components/DeleteAccountClient';

export const metadata: Metadata = {
  title: 'Delete Account — bhaJamISai',
  description:
    'Permanently delete your bhaJamISai account and synced personal data across Web, iOS, and Android.',
};

export default function DeleteAccountPage() {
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
        <p
          style={{
            margin: '0 0 12px',
            fontSize: '0.9rem',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '12px',
            alignItems: 'center',
          }}
        >
          <Link href="/" style={{ color: 'var(--accent)', textDecoration: 'none', fontWeight: 600 }}>
            &larr; Back to bhaJamISai
          </Link>
          <span aria-hidden="true" style={{ color: 'var(--muted)' }}>
            &middot;
          </span>
          <Link
            href="/privacy"
            style={{ color: 'var(--accent)', textDecoration: 'none', fontWeight: 600 }}
          >
            Privacy Policy
          </Link>
        </p>

        <h1 style={{ margin: '0 0 6px', fontSize: '1.75rem' }}>Delete Your Account</h1>
        <p style={{ margin: '0 0 22px', color: 'var(--muted)', fontSize: '0.92rem' }}>
          bhaJamISai (<strong>bhajamisai.app</strong> &middot; Android &amp; iOS Apps)
        </p>

        <section style={{ marginBottom: '20px' }}>
          <h2 style={{ margin: '0 0 8px', fontSize: '1.15rem' }}>What Gets Deleted Immediately</h2>
          <ul style={{ margin: '0 0 0 18px', padding: 0 }}>
            <li>Your Firebase Authentication sign-in credentials and profile metadata</li>
            <li>Your synced liked bhajans, recently played history, and script/theme preferences</li>
            <li>All custom personal playlists stored under your account</li>
            <li>Your Sai Center memberships and user-targeted center notifications</li>
          </ul>
          <p style={{ margin: '10px 0 0', fontSize: '0.92rem', color: 'var(--muted)' }}>
            Note: Any public, non-personal bhajan lyric or metadata additions you submitted to the
            community catalog remain published anonymously without your account identifier.
          </p>
        </section>

        <section style={{ marginBottom: '22px' }}>
          <h2 style={{ margin: '0 0 8px', fontSize: '1.15rem' }}>Self-Service Deletion</h2>
          <p style={{ margin: 0, fontSize: '0.94rem' }}>
            You can also delete your account directly inside the Android, iOS, or Web app under{' '}
            <strong>Account &rarr; Delete Account</strong>, or right here:
          </p>
          <DeleteAccountClient />
        </section>

        <section>
          <h2 style={{ margin: '0 0 8px', fontSize: '1.15rem' }}>Need Help?</h2>
          <p style={{ margin: 0, fontSize: '0.94rem' }}>
            If you no longer have access to your sign-in method, email{' '}
            <a href="mailto:admin@bhajamisai.app" style={{ color: 'var(--accent)', fontWeight: 600 }}>
              admin@bhajamisai.app
            </a>{' '}
            and we will process your deletion request within 7 days.
          </p>
        </section>
      </div>
    </main>
  );
}
