'use client';

import React, { useEffect, useState } from 'react';

export interface PronunciationEntry {
  syllables: string;
  phonetic: string;
  tip?: string;
  audioUrl?: string;
}

export type PronunciationDict = Record<string, PronunciationEntry>;

let cachedDict: PronunciationDict | null = null;
let inflightLoad: Promise<PronunciationDict> | null = null;

export function loadPronunciationDict(): Promise<PronunciationDict> {
  if (cachedDict) return Promise.resolve(cachedDict);
  if (inflightLoad) return inflightLoad;
  inflightLoad = fetch('/data/pronunciation-dict.json', { cache: 'force-cache' })
    .then((res) => (res.ok ? res.json() : {}))
    .then((data) => {
      cachedDict = data && typeof data === 'object' ? (data as PronunciationDict) : {};
      return cachedDict;
    })
    .catch(() => {
      cachedDict = {};
      return cachedDict;
    });
  return inflightLoad;
}

let activePronounceAudio: HTMLAudioElement | null = null;

export function playPronunciationClip(word: string, entry: PronunciationEntry): void {
  if (typeof window === 'undefined') return;
  try {
    if (activePronounceAudio) {
      activePronounceAudio.pause();
      activePronounceAudio = null;
    }
    if (entry.audioUrl) {
      const audio = new Audio(entry.audioUrl);
      activePronounceAudio = audio;
      void audio.play().catch(() => {
        speakFallback(word);
      });
      return;
    }
    speakFallback(word);
  } catch {
    speakFallback(word);
  }
}

function speakFallback(word: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(word);
    u.lang = 'en-IN';
    u.rate = 0.76;
    window.speechSynthesis.speak(u);
  } catch {
    // Ignore speech synthesis errors
  }
}

export function usePronunciationDict(enabled: boolean): PronunciationDict {
  const [dict, setDict] = useState<PronunciationDict>(() => cachedDict ?? {});
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void loadPronunciationDict().then((loaded) => {
      if (active) setDict(loaded);
    });
    return () => {
      active = false;
    };
  }, [enabled]);
  return dict;
}

export function buildInterlinearPhoneticLine(line: string, dict: PronunciationDict): string | null {
  const tokens = line.split(/(\s+)/);
  let hits = 0;
  const parts: string[] = [];
  for (const tok of tokens) {
    if (!tok.trim()) continue;
    const clean = tok.replace(/[^A-Za-z'-]/g, '').toLowerCase();
    const entry = clean ? dict[clean] : undefined;
    if (entry) {
      hits++;
      parts.push(entry.phonetic);
    }
  }
  return hits > 0 ? parts.join(' · ') : null;
}

interface PronounceLyricsLineProps {
  line: string;
  dict: PronunciationDict;
  showInterlinear: boolean;
  selectedWordKey: string | null;
  onSelectWord: (wordKey: string, displayWord: string, entry: PronunciationEntry) => void;
}

export function PronounceLyricsLine({
  line,
  dict,
  showInterlinear,
  selectedWordKey,
  onSelectWord,
}: PronounceLyricsLineProps) {
  const parts = line.split(/([A-Za-z][A-Za-z'-]*)/g);
  const interlinear = showInterlinear ? buildInterlinearPhoneticLine(line, dict) : null;

  return (
    <span className="pronounce-line-wrap">
      <span>
        {parts.map((part, idx) => {
          const low = part.toLowerCase();
          const entry = low.length >= 6 ? dict[low] : undefined;
          if (!entry) return <React.Fragment key={idx}>{part}</React.Fragment>;
          const isSelected = selectedWordKey === low;
          return (
            <button
              key={idx}
              type="button"
              className={`pronounce-word-btn${isSelected ? ' is-selected' : ''}`}
              title={`${entry.syllables} (${entry.phonetic})${entry.tip ? ` — ${entry.tip}` : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                onSelectWord(low, part, entry);
              }}
            >
              {part}
            </button>
          );
        })}
      </span>
      {interlinear && (
        <span className="pronounce-interlinear" aria-hidden="true">
          {interlinear}
        </span>
      )}
    </span>
  );
}

interface PronounceWordCardProps {
  word: string;
  entry: PronunciationEntry;
  onClose: () => void;
}

export function PronounceWordCard({ word, entry, onClose }: PronounceWordCardProps) {
  return (
    <div className="pronounce-popover-card" role="status" aria-live="polite">
      <div className="pronounce-popover-main">
        <div className="pronounce-popover-head">
          <strong className="pronounce-popover-word">{word}</strong>
          <span className="pronounce-popover-syllables">{entry.syllables}</span>
        </div>
        <div className="pronounce-popover-phonetic">{entry.phonetic}</div>
        {entry.tip && <div className="pronounce-popover-tip">{entry.tip}</div>}
      </div>
      <div className="pronounce-popover-actions">
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={() => playPronunciationClip(word, entry)}
          title={`Hear slow pronunciation of ${word}`}
        >
          ▶ Slow
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={onClose}
          aria-label="Close pronunciation tip"
        >
          ✕
        </button>
      </div>
    </div>
  );
}
