import React from 'react';

interface RadioWaveIconProps {
  size?: number;
  className?: string;
}

/**
 * Broadcast-waves icon with a theme-accented center node, matching the mobile
 * Radio / Stream affordance across dark and light themes.
 */
export function RadioWaveIcon({ size = 18, className }: RadioWaveIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M5.4 6.2a8.2 8.2 0 0 0 0 11.6"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <path
        d="M8.3 8.9a4.4 4.4 0 0 0 0 6.2"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <path
        d="M18.6 6.2a8.2 8.2 0 0 1 0 11.6"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <path
        d="M15.7 8.9a4.4 4.4 0 0 1 0 6.2"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <circle cx="12" cy="12" r="3.1" fill="var(--accent)" />
    </svg>
  );
}
