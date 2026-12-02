'use client';

import { useEffect } from 'react';
import type { RecordingSource } from '@bhajami/shared';

interface RecordingVersionsModalProps {
  open: boolean;
  onClose: () => void;
  bhajanTitle: string;
  recordings: readonly RecordingSource[];
  activeRecordingId: string | null;
  defaultRecordingId: string | null;
  onSelectRecording: (recordingId: string) => void;
}

function formatDurationClock(durationSec: number | undefined): string | null {
  if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 0) {
    return null;
  }
  const total = Math.floor(durationSec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function RecordingVersionsModal({
  open,
  onClose,
  bhajanTitle,
  recordings,
  activeRecordingId,
  defaultRecordingId,
  onSelectRecording,
}: RecordingVersionsModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose, open]);

  if (!open || recordings.length === 0) return null;

  return (
    <div
      className="versions-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Select audio or video version for ${bhajanTitle}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="versions-modal-sheet">
        <div className="versions-modal-head">
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="versions-modal-kicker">
              Available Versions ({recordings.length})
            </div>
            <h3 className="versions-modal-title">{bhajanTitle}</h3>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={onClose}
            aria-label="Close versions picker"
          >
            ✕
          </button>
        </div>

        <ul className="versions-list versions-modal-list" aria-label="Available bhajan versions">
          {recordings.map((rec, idx) => {
            const isActive = rec.id === activeRecordingId;
            const isDefault = Boolean(rec.isDefault || rec.id === defaultRecordingId);
            const isYt = Boolean(rec.youtubeVideoId);
            const dur = formatDurationClock(rec.durationSec);
            return (
              <li key={rec.id}>
                <button
                  type="button"
                  className="version-option-btn"
                  aria-pressed={isActive}
                  onClick={() => {
                    onSelectRecording(rec.id);
                    onClose();
                  }}
                >
                  <span style={{ minWidth: 0 }}>
                    <strong>
                      {idx + 1}. {rec.label || rec.id}
                    </strong>
                    {dur ? <span className="field-hint"> · {dur}</span> : null}
                    {rec.collection ? (
                      <span className="field-hint" style={{ display: 'block', marginTop: '0.1rem' }}>
                        {rec.collection.replace(/_/g, ' ')}
                      </span>
                    ) : null}
                  </span>
                  <span className="version-option-badges">
                    <span className="badge">{isYt ? 'Video' : 'Audio'}</span>
                    {isDefault && <span className="badge badge-pending">Default</span>}
                    {isActive && <span className="badge badge-verified">Playing</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
