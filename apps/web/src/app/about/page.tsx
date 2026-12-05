import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'About Us — bhaJamISai',
  description:
    'About bhaJamISai (bhajamisai.app) — a Sathya Sai bhajans offering by devotees, for devotees.',
};

export default function AboutPage() {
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
          lineHeight: 1.7,
        }}
      >
        <p style={{ margin: '0 0 12px', fontSize: '0.9rem' }}>
          <Link href="/" style={{ color: 'var(--accent)', textDecoration: 'none', fontWeight: 600 }}>
            &larr; Back to bhaJamISai
          </Link>
        </p>

        <h1 style={{ margin: '0 0 6px', fontSize: '1.75rem' }}>About Us</h1>
        <p style={{ margin: '0 0 24px', color: 'var(--muted)', fontSize: '0.92rem' }}>
          bhaJamISai (<strong>bhajamisai.app</strong>)
        </p>

        <p style={{ margin: '0 0 24px', fontSize: '1.02rem' }}>
          Sairam dear fellow traveller !! By Swami&apos;s pure grace, a few devotees drew
          inspiration from many bhajan sources and come up with a simpler way to search, listen to
          and present bhajans for individual learning and a group setting. There is no association
          with any specific Sai organization at home or overseas - as we want all devotees to get a
          wonderful experience with bhajans. This is by Sai devotees for all Sai devotees as an
          offering to our dear Swami. Please use{' '}
          <a href="mailto:admin@bhajamisai.app" style={{ color: 'var(--accent)', fontWeight: 600 }}>
            Contact Us
          </a>{' '}
          to give any suggestions or feedback ! &nbsp;Sairam !!
        </p>

        <div
          style={{
            paddingTop: '16px',
            borderTop: '1px solid var(--border)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: '12px',
            fontSize: '0.9rem',
          }}
        >
          <a href="mailto:admin@bhajamisai.app" style={{ color: 'var(--accent)', fontWeight: 600 }}>
            Contact Us
          </a>
          <span aria-hidden="true" style={{ color: 'var(--muted)' }}>|</span>
          <Link href="/privacy" style={{ color: 'var(--accent)', fontWeight: 600 }}>
            Privacy Policy
          </Link>
        </div>
      </div>
    </main>
  );
}
