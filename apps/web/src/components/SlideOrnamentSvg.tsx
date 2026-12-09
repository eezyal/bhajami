'use client';

import React from 'react';
import type { SlideTemplateDefinition } from '@bhajami/shared';

interface SlideOrnamentSvgProps {
  kind: SlideTemplateDefinition['ornamentSvgId'];
  color: string;
}

/**
 * Crisp scalable vector corner & frame ornaments layered over slide templates
 * (zero pixelation at 4K projector resolution, zero blocking of center lyrics).
 */
export function SlideOrnamentSvg({ kind, color }: SlideOrnamentSvgProps) {
  if (kind === 'clean-bar') {
    return (
      <svg className="slide-ornament-svg" viewBox="0 0 1600 900" preserveAspectRatio="none" aria-hidden="true">
        <rect x="0" y="0" width="1600" height="8" fill={color} opacity="0.82" />
        <rect x="0" y="892" width="1600" height="8" fill={color} opacity="0.45" />
      </svg>
    );
  }
  if (kind === 'temple-arch') {
    return (
      <svg className="slide-ornament-svg" viewBox="0 0 1600 900" preserveAspectRatio="none" aria-hidden="true">
        <rect x="20" y="20" width="1560" height="860" rx="18" fill="none" stroke={color} strokeWidth="2.5" opacity="0.35" />
        <path d="M 48 92 Q 48 48 92 48 L 220 48 M 1380 48 L 1508 48 Q 1552 48 1552 92" fill="none" stroke={color} strokeWidth="3" opacity="0.55" />
        <path d="M 48 808 Q 48 852 92 852 L 220 852 M 1380 852 L 1508 852 Q 1552 852 1552 808" fill="none" stroke={color} strokeWidth="3" opacity="0.55" />
      </svg>
    );
  }
  if (kind === 'lotus-corners') {
    return (
      <svg className="slide-ornament-svg" viewBox="0 0 1600 900" preserveAspectRatio="none" aria-hidden="true">
        <rect x="26" y="26" width="1548" height="848" rx="14" fill="none" stroke={color} strokeWidth="1.5" opacity="0.3" />
        <g stroke={color} fill="none" strokeWidth="2" opacity="0.52">
          <path d="M 38 110 C 38 56 56 38 110 38 C 72 64 64 72 38 110 Z" />
          <path d="M 1562 110 C 1562 56 1544 38 1490 38 C 1528 64 1536 72 1562 110 Z" />
          <path d="M 38 790 C 38 844 56 862 110 862 C 72 836 64 828 38 790 Z" />
          <path d="M 1562 790 C 1562 844 1544 862 1490 862 C 1528 836 1536 828 1562 790 Z" />
        </g>
      </svg>
    );
  }
  if (kind === 'double-hairline') {
    return (
      <svg className="slide-ornament-svg" viewBox="0 0 1600 900" preserveAspectRatio="none" aria-hidden="true">
        <rect x="18" y="18" width="1564" height="864" rx="10" fill="none" stroke={color} strokeWidth="2" opacity="0.32" />
        <rect x="28" y="28" width="1544" height="844" rx="6" fill="none" stroke={color} strokeWidth="1" opacity="0.22" />
      </svg>
    );
  }
  if (kind === 'diya-crest') {
    return (
      <svg className="slide-ornament-svg" viewBox="0 0 1600 900" preserveAspectRatio="none" aria-hidden="true">
        <line x1="60" y1="34" x2="740" y2="34" stroke={color} strokeWidth="1.5" opacity="0.4" />
        <circle cx="800" cy="34" r="6" fill={color} opacity="0.65" />
        <line x1="860" y1="34" x2="1540" y2="34" stroke={color} strokeWidth="1.5" opacity="0.4" />
        <line x1="60" y1="866" x2="1540" y2="866" stroke={color} strokeWidth="1.2" opacity="0.3" />
      </svg>
    );
  }
  return (
    <svg className="slide-ornament-svg" viewBox="0 0 1600 900" preserveAspectRatio="none" aria-hidden="true">
      <rect x="24" y="24" width="1552" height="852" rx="22" fill="none" stroke={color} strokeWidth="1.5" strokeDasharray="8 6" opacity="0.3" />
    </svg>
  );
}
