'use client';

import type { PlaylistMotifId } from '@bhajami/shared';

interface PlaylistMotifIconProps {
  motif: PlaylistMotifId;
  size?: number;
}

/**
 * Monochrome thin-stroke sacred motifs for personal playlist badges.
 * Inherits color from the active theme's tonal badge container via `currentColor`.
 */
export function PlaylistMotifIcon({ motif, size = 20 }: PlaylistMotifIconProps) {
  switch (motif) {
    case 'om':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <text
            x="12"
            y="16.8"
            textAnchor="middle"
            fill="currentColor"
            fontSize="16"
            fontWeight="600"
            fontFamily="Georgia, 'Noto Serif Devanagari', serif"
          >
            ॐ
          </text>
        </svg>
      );

    case 'lotus':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 5.5C10.1 8.1 9.5 11.1 12 15.5C14.5 11.1 13.9 8.1 12 5.5Z" />
          <path d="M12 15.5C8.5 14.8 6.2 12.2 6.5 8.8C8.8 9.4 10.6 11.6 12 15.5Z" />
          <path d="M12 15.5C15.5 14.8 17.8 12.2 17.5 8.8C15.2 9.4 13.4 11.6 12 15.5Z" />
          <path d="M4.5 14.5C6.8 17.4 9.5 18.2 12 18.2C14.5 18.2 17.2 17.4 19.5 14.5" />
        </svg>
      );

    case 'diya':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 4.5C10.4 6.6 10.1 8.4 12 10.4C13.9 8.4 13.6 6.6 12 4.5Z" />
          <path d="M4.5 13.5H19.5C18.4 17 15.5 19 12 19C8.5 19 5.6 17 4.5 13.5Z" />
          <path d="M9 19H15" />
        </svg>
      );

    case 'wave':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <line x1="4.5" y1="10" x2="4.5" y2="14" />
          <line x1="8.25" y1="7" x2="8.25" y2="17" />
          <line x1="12" y1="4.5" x2="12" y2="19.5" />
          <line x1="15.75" y1="7" x2="15.75" y2="17" />
          <line x1="19.5" y1="10" x2="19.5" y2="14" />
        </svg>
      );

    case 'sparkle':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 3.8L13.9 9.6L19.8 11.5L13.9 13.4L12 19.2L10.1 13.4L4.2 11.5L10.1 9.6L12 3.8Z" />
          <circle cx="17.8" cy="6.2" r="0.9" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'note':
    default:
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M9 17.5V7.2L18 5.5V15.5" />
          <circle cx="6.8" cy="17.5" r="2.2" />
          <circle cx="15.8" cy="15.5" r="2.2" />
        </svg>
      );
  }
}
