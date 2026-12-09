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

        <section style={{ margin: '0 0 24px' }}>
          <h2 style={{ margin: '0 0 8px', fontSize: '1.15rem' }}>Sources &amp; Acknowledgements</h2>
          <p style={{ margin: '0 0 10px' }}>
            With deep gratitude, bhaJamISai draws on the work of many devotees and official Sai
            media. All recordings, lyrics, translations and related material remain the property of
            their respective owners and creators. We are thankful to:
          </p>
          <ul style={{ margin: '0 0 10px', paddingLeft: '20px' }}>
            <li>
              <strong>Sri Sathya Sai Media Centre / Radio Sai</strong> (
              <a
                href="https://www.sssmediacentre.org"
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: 'var(--accent)' }}
              >
                sssmediacentre.org
              </a>
              ) &mdash; for the &ldquo;A Bhajan a Day&rdquo; audio and Prasanthi Mandir bhajans.
            </li>
            <li>
              <strong>Sai Rhythms</strong> (
              <a
                href="https://sairhythms.sathyasai.org"
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: 'var(--accent)' }}
              >
                sairhythms.sathyasai.org
              </a>
              ) &mdash; for bhajan audio, lyrics and learning resources.
            </li>
            <li>
              <strong>Public YouTube channels</strong> such as Prasanthi Mandir Live, Sri Sathya Sai
              Media Centre, Connecting Lives and other devotee uploaders &mdash; their videos play
              through YouTube&apos;s official embedded player and stay on YouTube.
            </li>
            <li>
              <strong>Sai devotees, singers and centers</strong> whose recordings and corrections
              enrich this catalog.
            </li>
          </ul>
          <p style={{ margin: '0 0 10px' }}>
            bhaJamISai is an independent, free, non-commercial offering and is{' '}
            <strong>not an official app</strong> of the Sri Sathya Sai Central Trust or any Sai
            organization. If you are a rights holder and would like any item credited differently,
            corrected or removed, please write to{' '}
            <a href="mailto:admin@bhajamisai.app" style={{ color: 'var(--accent)', fontWeight: 600 }}>
              admin@bhajamisai.app
            </a>{' '}
            and we will respond promptly.
          </p>
        </section>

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
          <span aria-hidden="true" style={{ color: 'var(--muted)' }}>|</span>
          <Link href="/terms" style={{ color: 'var(--accent)', fontWeight: 600 }}>
            Terms
          </Link>
        </div>
      </div>
    </main>
  );
}
