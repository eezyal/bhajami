import React from 'react';
import Svg, { Circle, Path } from 'react-native-svg';

interface RadioWaveIconProps {
  size?: number;
  waveColor: string;
  accentColor: string;
}

/**
 * Native SVG broadcast-waves icon matching the active theme's wave & accent colors.
 */
export function RadioWaveIcon({ size = 18, waveColor, accentColor }: RadioWaveIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M5.4 6.2a8.2 8.2 0 0 0 0 11.6"
        stroke={waveColor}
        strokeWidth={2.1}
        strokeLinecap="round"
      />
      <Path
        d="M8.3 8.9a4.4 4.4 0 0 0 0 6.2"
        stroke={waveColor}
        strokeWidth={2.1}
        strokeLinecap="round"
      />
      <Path
        d="M18.6 6.2a8.2 8.2 0 0 1 0 11.6"
        stroke={waveColor}
        strokeWidth={2.1}
        strokeLinecap="round"
      />
      <Path
        d="M15.7 8.9a4.4 4.4 0 0 1 0 6.2"
        stroke={waveColor}
        strokeWidth={2.1}
        strokeLinecap="round"
      />
      <Circle cx={12} cy={12} r={3.1} fill={accentColor} />
    </Svg>
  );
}
