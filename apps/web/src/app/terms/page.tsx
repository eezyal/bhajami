import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Terms of Service — bhaJamISai',
  description: 'Terms of Service for bhaJamISai (bhajamisai.app) — Sathya Sai Bhajans companion.',
};

export default function TermsPage() {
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

        <h1 style={{ margin: '0 0 6px', fontSize: '1.75rem' }}>Terms of Service</h1>
        <p style={{ margin: '0 0 24px', color: 'var(--muted)', fontSize: '0.92rem' }}>
          bhaJamISai (<strong>bhajamisai.app</strong>) &middot; Last updated December 2026
        </p>

        <section style={{ marginBottom: '20px' }}>
          <h2 style={{ margin: '0 0 8px', fontSize: '1.15rem' }}>1. Devotional &amp; Community Use</h2>
          <p style={{ margin: 0 }}>
            bhaJamISai is a non-commercial devotional companion for learning, practicing, and singing
            Sathya Sai bhajans individually or in Sai Center sessions. Please use the service
            respectfully and in alignment with community harmony.
          </p>
        </section>

        <section style={{ marginBottom: '20px' }}>
          <h2 style={{ margin: '0 0 8px', fontSize: '1.15rem' }}>2. Community Submissions</h2>
          <p style={{ margin: 0 }}>
            When you submit lyric corrections, alternate scripts, raga/pitch notes, or audio links,
            you confirm that you have the right to share them for devotional catalog curation and
            understand that administrators may review, edit, or decline submissions.
          </p>
        </section>

        <section style={{ marginBottom: '20px' }}>
          <h2 style={{ margin: '0 0 8px', fontSize: '1.15rem' }}>3. External Media &amp; Availability</h2>
          <p style={{ margin: 0 }}>
            External recordings and YouTube streams remain the property of their respective owners
            and may become unavailable independently of bhaJamISai. The service is provided on an
            &ldquo;as is&rdquo; basis without warranty.
          </p>
        </section>

        <section>
          <h2 style={{ margin: '0 0 8px', fontSize: '1.15rem' }}>4. Contact</h2>
          <p style={{ margin: 0 }}>
            Questions about these terms may be directed to{' '}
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
