'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BUILTIN_DEVOTIONAL_SKETCHES,
  type DevotionalSketchAsset,
} from '@bhajami/shared';
import {
  convertImageFileToSketchMasks,
  DEFAULT_SKETCH_CONVERSION_OPTIONS,
  type SketchConversionOptions,
} from '@/lib/sketch-converter';

interface QueuedSketchItem {
  localId: string;
  file: File;
  label: string;
  originalUrl: string;
  lightPreviewUrl: string | null;
  darkPreviewUrl: string | null;
  lightMaskBlob: Blob | null;
  darkMaskBlob: Blob | null;
  status: 'converting' | 'ready' | 'uploading' | 'saved' | 'error';
  error?: string;
}

interface AdminSketchStudioProps {
  cloudMode: boolean;
  getAuthHeaders: () => Promise<Record<string, string>>;
}

const SAFE_BUILTIN_SKETCHES: readonly DevotionalSketchAsset[] = Array.isArray(
  BUILTIN_DEVOTIONAL_SKETCHES,
)
  ? BUILTIN_DEVOTIONAL_SKETCHES
  : [];

const SAFE_DEFAULT_OPTIONS: SketchConversionOptions =
  DEFAULT_SKETCH_CONVERSION_OPTIONS ?? {
    inputMode: 'photo',
    framing: 'contain',
    strokeRadius: 11,
    darkness: 0.94,
    vignette: 0.65,
  };

function fileNameToLabel(fileName: string): string {
  const stem = fileName.replace(/\.[^.]+$/, '');
  const cleaned = stem.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Sri Sathya Sai Portrait';
  return cleaned
    .split(' ')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
    .slice(0, 80);
}

function revokeItemUrls(item: QueuedSketchItem): void {
  if (typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') return;
  if (item.originalUrl) URL.revokeObjectURL(item.originalUrl);
  if (item.lightPreviewUrl) URL.revokeObjectURL(item.lightPreviewUrl);
  if (item.darkPreviewUrl) URL.revokeObjectURL(item.darkPreviewUrl);
}

function syncCustomPoolToStorage(items: readonly DevotionalSketchAsset[]): void {
  if (typeof window === 'undefined') return;
  try {
    const customOnly = items.filter((item) => item.source === 'custom');
    window.localStorage.setItem('bhajami-sketch-pool-v1', JSON.stringify(customOnly));
  } catch {
    // Ignore localStorage quota errors
  }
}

export function AdminSketchStudio({ cloudMode, getAuthHeaders }: AdminSketchStudioProps) {
  const [library, setLibrary] = useState<DevotionalSketchAsset[]>(() => [
    ...SAFE_BUILTIN_SKETCHES,
  ]);
  const [loadingLibrary, setLoadingLibrary] = useState(true);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [libraryPreviewMode, setLibraryPreviewMode] = useState<'light' | 'dark'>('light');

  const [options, setOptions] = useState<SketchConversionOptions>(SAFE_DEFAULT_OPTIONS);
  const [queue, setQueue] = useState<QueuedSketchItem[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchProgress, setBatchProgress] = useState<string | null>(null);
  const [studioNotice, setStudioNotice] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const queueRef = useRef<QueuedSketchItem[]>([]);
  queueRef.current = queue;
  const conversionGenRef = useRef(0);

  const loadLibrary = useCallback(async () => {
    setLoadingLibrary(true);
    setLibraryError(null);
    try {
      const res = await fetch('/api/sketches', { cache: 'no-store' });
      const data = (await res.json()) as {
        sketches?: DevotionalSketchAsset[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Failed loading sketch library.');
      }
      const next = Array.isArray(data.sketches)
        ? data.sketches.filter(
            (s) =>
              s &&
              typeof s.id === 'string' &&
              typeof s.lightUrl === 'string' &&
              typeof s.darkUrl === 'string',
          )
        : [...SAFE_BUILTIN_SKETCHES];
      setLibrary(next);
      syncCustomPoolToStorage(next);
    } catch (err) {
      setLibraryError(err instanceof Error ? err.message : 'Unable to load sketches.');
    } finally {
      setLoadingLibrary(false);
    }
  }, []);

  useEffect(() => {
    void loadLibrary();
    return () => {
      for (const item of queueRef.current) {
        revokeItemUrls(item);
      }
    };
  }, [loadLibrary]);

  const convertItemWithOptions = useCallback(
    async (localId: string, file: File, opts: SketchConversionOptions, gen: number) => {
      try {
        const result = await convertImageFileToSketchMasks(file, opts);
        if (gen !== conversionGenRef.current) {
          URL.revokeObjectURL(result.lightPreviewUrl);
          URL.revokeObjectURL(result.darkPreviewUrl);
          return;
        }
        setQueue((prev) =>
          prev.map((it) => {
            if (it.localId !== localId) return it;
            if (it.lightPreviewUrl) URL.revokeObjectURL(it.lightPreviewUrl);
            if (it.darkPreviewUrl) URL.revokeObjectURL(it.darkPreviewUrl);
            return {
              ...it,
              lightPreviewUrl: result.lightPreviewUrl,
              darkPreviewUrl: result.darkPreviewUrl,
              lightMaskBlob: result.lightMaskBlob,
              darkMaskBlob: result.darkMaskBlob,
              status: it.status === 'saved' ? 'saved' : 'ready',
              error: undefined,
            };
          }),
        );
      } catch (err) {
        if (gen !== conversionGenRef.current) return;
        setQueue((prev) =>
          prev.map((it) =>
            it.localId === localId
              ? {
                  ...it,
                  status: 'error',
                  error: err instanceof Error ? err.message : 'Conversion failed.',
                }
              : it,
          ),
        );
      }
    },
    [],
  );

  const enqueueFiles = useCallback(
    (fileList: FileList | File[]) => {
      const incoming = Array.from(fileList).filter(
        (f) => f.type.startsWith('image/') || /\.(?:png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name),
      );
      if (incoming.length === 0) return;

      const gen = conversionGenRef.current;
      const newItems: QueuedSketchItem[] = incoming.map((file, idx) => ({
        localId: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        label: fileNameToLabel(file.name),
        originalUrl: URL.createObjectURL(file),
        lightPreviewUrl: null,
        darkPreviewUrl: null,
        lightMaskBlob: null,
        darkMaskBlob: null,
        status: 'converting',
      }));

      setQueue((prev) => [...prev, ...newItems]);
      setStudioNotice(null);

      for (const item of newItems) {
        void convertItemWithOptions(item.localId, item.file, options, gen);
      }
    },
    [convertItemWithOptions, options],
  );

  const handleUpdateOptions = useCallback(
    (patch: Partial<SketchConversionOptions>) => {
      const nextOpts: SketchConversionOptions = { ...options, ...patch };
      setOptions(nextOpts);
      const gen = conversionGenRef.current + 1;
      conversionGenRef.current = gen;

      const snapshot = queueRef.current.filter((it) => it.status !== 'saved');
      if (snapshot.length === 0) return;

      setQueue((prev) =>
        prev.map((it) =>
          it.status === 'saved' ? it : { ...it, status: 'converting', error: undefined },
        ),
      );
      for (const item of snapshot) {
        void convertItemWithOptions(item.localId, item.file, nextOpts, gen);
      }
    },
    [convertItemWithOptions, options],
  );

  const handleRemoveQueued = useCallback((localId: string) => {
    setQueue((prev) => {
      const target = prev.find((it) => it.localId === localId);
      if (target) revokeItemUrls(target);
      return prev.filter((it) => it.localId !== localId);
    });
  }, []);

  const handleClearQueue = useCallback(() => {
    setQueue((prev) => {
      for (const item of prev) revokeItemUrls(item);
      return [];
    });
    setStudioNotice(null);
    setBatchProgress(null);
  }, []);

  const handleSaveAll = useCallback(async () => {
    const readyItems = queueRef.current.filter(
      (it) =>
        (it.status === 'ready' || it.status === 'error') &&
        it.lightMaskBlob &&
        it.darkMaskBlob,
    );
    if (readyItems.length === 0) return;

    setBatchBusy(true);
    setStudioNotice(null);
    let savedCount = 0;
    let latestSketches: DevotionalSketchAsset[] | null = null;

    try {
      const headers = cloudMode ? await getAuthHeaders() : {};
      for (let i = 0; i < readyItems.length; i += 1) {
        const item = readyItems[i];
        setBatchProgress(`Saving ${i + 1} of ${readyItems.length}: ${item.label}…`);
        setQueue((prev) =>
          prev.map((it) =>
            it.localId === item.localId ? { ...it, status: 'uploading', error: undefined } : it,
          ),
        );

        try {
          const fd = new FormData();
          fd.set('label', item.label.trim() || item.file.name);
          fd.set('lightMask', item.lightMaskBlob!, `mask-${item.localId}.png`);
          fd.set('darkMask', item.darkMaskBlob!, `mask-dark-${item.localId}.png`);

          const res = await fetch('/api/admin/sketches', {
            method: 'POST',
            headers,
            body: fd,
          });
          const data = (await res.json()) as {
            sketch?: DevotionalSketchAsset;
            total?: number;
            error?: string;
          };
          if (!res.ok || !data.sketch) {
            throw new Error(data.error || `Upload failed (${res.status}).`);
          }
          savedCount += 1;
          setQueue((prev) =>
            prev.map((it) =>
              it.localId === item.localId ? { ...it, status: 'saved', error: undefined } : it,
            ),
          );
          if (data.sketch) {
            latestSketches = [data.sketch, ...(latestSketches ?? [])];
          }
        } catch (err) {
          setQueue((prev) =>
            prev.map((it) =>
              it.localId === item.localId
                ? {
                    ...it,
                    status: 'error',
                    error: err instanceof Error ? err.message : 'Save failed.',
                  }
                : it,
            ),
          );
        }
      }

      if (savedCount > 0) {
        setStudioNotice(
          `Saved ${savedCount} new Swami sketch${savedCount === 1 ? '' : 'es'} across Light & Dark themes.`,
        );
        await loadLibrary();
      }
    } finally {
      setBatchBusy(false);
      setBatchProgress(null);
    }
  }, [cloudMode, getAuthHeaders, loadLibrary]);

  const handleDeleteCustom = useCallback(
    async (id: string, label: string) => {
      setDeletingId(id);
      setLibraryError(null);
      try {
        const headers = cloudMode ? await getAuthHeaders() : {};
        const res = await fetch(`/api/admin/sketches?id=${encodeURIComponent(id)}`, {
          method: 'DELETE',
          headers,
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) {
          throw new Error(data.error || 'Unable to delete custom sketch.');
        }
        setStudioNotice(`Removed "${label}" from the sketch library.`);
        await loadLibrary();
      } catch (err) {
        setLibraryError(err instanceof Error ? err.message : 'Failed to delete sketch.');
      } finally {
        setDeletingId(null);
      }
    },
    [cloudMode, getAuthHeaders, loadLibrary],
  );

  const readyToSaveCount = queue.filter(
    (it) => (it.status === 'ready' || it.status === 'error') && it.lightMaskBlob && it.darkMaskBlob,
  ).length;
  const builtinCount =
    library.filter((s) => s.source === 'builtin').length || SAFE_BUILTIN_SKETCHES.length;
  const customCount = library.filter((s) => s.source === 'custom').length;

  return (
    <div style={{ display: 'grid', gap: '1rem' }}>
      <div
        className="card"
        style={{ display: 'grid', gap: '0.85rem' }}
        aria-label="Batch Upload Swami Photos to Theme Sketches"
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.6rem',
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: '1.15rem' }}>Swami Sketch Studio</h2>
            <p className="field-hint" style={{ margin: '0.25rem 0 0' }}>
              Batch-upload photos of Sri Sathya Sai Baba. Each photo is automatically converted into
              both Light-theme pencil strokes and Dark-theme Chiaroscuro glow masks, saved alongside
              your existing sketches, and added immediately to random backgrounds and projector slides.
            </p>
          </div>
          <span className="badge badge-verified">
            Pool: {library.length} total ({builtinCount} built-in ·{' '}
            {customCount} uploaded)
          </span>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            if (e.dataTransfer.files?.length) {
              enqueueFiles(e.dataTransfer.files);
            }
          }}
          style={{
            border: `2px dashed ${dragActive ? 'var(--accent)' : 'var(--border-strong)'}`,
            borderRadius: '16px',
            padding: '1.35rem 1rem',
            textAlign: 'center',
            background: dragActive
              ? 'color-mix(in oklab, var(--accent) 10%, var(--surface))'
              : 'var(--bg)',
            cursor: 'pointer',
            transition: 'border-color 0.15s ease, background-color 0.15s ease',
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => {
              if (e.target.files?.length) {
                enqueueFiles(e.target.files);
              }
              e.target.value = '';
            }}
          />
          <div style={{ fontWeight: 700, fontSize: '0.98rem' }}>
            Drop Sri Sathya Sai Baba photos here or click to select multiple files
          </div>
          <div className="field-hint" style={{ margin: '0.3rem 0 0' }}>
            Supports PNG, JPG, WebP, GIF, AVIF · Automatically generates 768×768 Light &amp; Dark masks
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))',
            gap: '0.75rem',
            padding: '0.75rem 0.9rem',
            borderRadius: '12px',
            border: '1px solid var(--border)',
            background: 'var(--bg)',
          }}
        >
          <div>
            <div className="field-hint" style={{ margin: '0 0 0.35rem', fontWeight: 600 }}>
              Conversion Style
            </div>
            <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`btn btn-sm${options.inputMode === 'photo' ? ' btn-primary' : ''}`}
                onClick={() => handleUpdateOptions({ inputMode: 'photo' })}
              >
                Photo → Sketch
              </button>
              <button
                type="button"
                className={`btn btn-sm${options.inputMode === 'line_sketch' ? ' btn-primary' : ''}`}
                onClick={() => handleUpdateOptions({ inputMode: 'line_sketch' })}
              >
                B&amp;W Line Art
              </button>
            </div>
          </div>

          <div>
            <div className="field-hint" style={{ margin: '0 0 0.35rem', fontWeight: 600 }}>
              Canvas Framing
            </div>
            <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`btn btn-sm${options.framing === 'contain' ? ' btn-primary' : ''}`}
                onClick={() => handleUpdateOptions({ framing: 'contain' })}
              >
                Fit Portrait
              </button>
              <button
                type="button"
                className={`btn btn-sm${options.framing === 'cover' ? ' btn-primary' : ''}`}
                onClick={() => handleUpdateOptions({ framing: 'cover' })}
              >
                Fill Close-up
              </button>
            </div>
          </div>

          <label style={{ display: 'grid', gap: '0.25rem', fontSize: '0.82rem' }}>
            <span>
              <strong>Stroke Detail:</strong> {options.strokeRadius}px
            </span>
            <input
              type="range"
              min={6}
              max={20}
              step={1}
              disabled={options.inputMode !== 'photo'}
              value={options.strokeRadius}
              onChange={(e) => handleUpdateOptions({ strokeRadius: Number(e.target.value) })}
            />
          </label>

          <label style={{ display: 'grid', gap: '0.25rem', fontSize: '0.82rem' }}>
            <span>
              <strong>Line Richness:</strong> {Math.round(options.darkness * 100)}%
            </span>
            <input
              type="range"
              min={0.85}
              max={0.98}
              step={0.01}
              disabled={options.inputMode !== 'photo'}
              value={options.darkness}
              onChange={(e) => handleUpdateOptions({ darkness: Number(e.target.value) })}
            />
          </label>

          <label style={{ display: 'grid', gap: '0.25rem', fontSize: '0.82rem' }}>
            <span>
              <strong>Soft Edge Fade:</strong> {Math.round(options.vignette * 100)}%
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              disabled={options.inputMode !== 'photo'}
              value={options.vignette}
              onChange={(e) => handleUpdateOptions({ vignette: Number(e.target.value) })}
            />
          </label>
        </div>

        {studioNotice && (
          <div className="badge badge-verified" style={{ padding: '0.5rem 0.75rem' }}>
            {studioNotice}
          </div>
        )}
        {libraryError && (
          <div className="badge badge-danger" style={{ padding: '0.5rem 0.75rem' }}>
            {libraryError}
          </div>
        )}

        {queue.length > 0 && (
          <div style={{ display: 'grid', gap: '0.75rem' }}>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.5rem',
              }}
            >
              <strong>Queued Photos ({queue.length})</strong>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', alignItems: 'center' }}>
                {batchProgress && <span className="field-hint">{batchProgress}</span>}
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={batchBusy}
                  onClick={handleClearQueue}
                >
                  Clear Queue
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={batchBusy || readyToSaveCount === 0}
                  onClick={() => void handleSaveAll()}
                >
                  {batchBusy
                    ? 'Saving Sketches…'
                    : `Convert & Save All (${readyToSaveCount})`}
                </button>
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(310px, 1fr))',
                gap: '0.75rem',
              }}
            >
              {queue.map((item) => (
                <div
                  key={item.localId}
                  style={{
                    border: '1px solid var(--border)',
                    borderRadius: '14px',
                    padding: '0.75rem',
                    background: 'var(--bg)',
                    display: 'grid',
                    gap: '0.55rem',
                  }}
                >
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.45rem' }}>
                    <div style={{ display: 'grid', gap: '0.2rem', textAlign: 'center' }}>
                      <img
                        src={item.originalUrl}
                        alt={item.label}
                        style={{
                          width: '100%',
                          height: '92px',
                          objectFit: options.framing,
                          borderRadius: '8px',
                          border: '1px solid var(--border)',
                          background: '#FFFFFF',
                        }}
                      />
                      <span style={{ fontSize: '0.7rem', color: 'var(--muted)' }}>Original</span>
                    </div>

                    <div style={{ display: 'grid', gap: '0.2rem', textAlign: 'center' }}>
                      <div
                        style={{
                          width: '100%',
                          height: '92px',
                          borderRadius: '8px',
                          border: '1px solid #DFCEB4',
                          background: '#FAF7F2',
                          display: 'grid',
                          placeItems: 'center',
                        }}
                      >
                        {item.lightPreviewUrl ? (
                          <div
                            style={{
                              width: '84px',
                              height: '84px',
                              backgroundColor: '#B55413',
                              opacity: 0.9,
                              WebkitMaskImage: `url("${item.lightPreviewUrl}")`,
                              maskImage: `url("${item.lightPreviewUrl}")`,
                              WebkitMaskRepeat: 'no-repeat',
                              maskRepeat: 'no-repeat',
                              WebkitMaskPosition: 'center',
                              maskPosition: 'center',
                              WebkitMaskSize: 'contain',
                              maskSize: 'contain',
                            }}
                          />
                        ) : (
                          <span style={{ fontSize: '0.72rem', color: '#6E5D52' }}>…</span>
                        )}
                      </div>
                      <span style={{ fontSize: '0.7rem', color: 'var(--muted)' }}>Light Theme</span>
                    </div>

                    <div style={{ display: 'grid', gap: '0.2rem', textAlign: 'center' }}>
                      <div
                        style={{
                          width: '100%',
                          height: '92px',
                          borderRadius: '8px',
                          border: '1px solid #2C3650',
                          background: '#111521',
                          display: 'grid',
                          placeItems: 'center',
                        }}
                      >
                        {item.darkPreviewUrl ? (
                          <div
                            style={{
                              width: '84px',
                              height: '84px',
                              backgroundColor: '#E8BE68',
                              opacity: 0.9,
                              WebkitMaskImage: `url("${item.darkPreviewUrl}")`,
                              maskImage: `url("${item.darkPreviewUrl}")`,
                              WebkitMaskRepeat: 'no-repeat',
                              maskRepeat: 'no-repeat',
                              WebkitMaskPosition: 'center',
                              maskPosition: 'center',
                              WebkitMaskSize: 'contain',
                              maskSize: 'contain',
                            }}
                          />
                        ) : (
                          <span style={{ fontSize: '0.72rem', color: '#A5B0CC' }}>…</span>
                        )}
                      </div>
                      <span style={{ fontSize: '0.7rem', color: 'var(--muted)' }}>Dark Theme</span>
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                    <input
                      type="text"
                      className="input-control"
                      value={item.label}
                      maxLength={80}
                      disabled={batchBusy || item.status === 'saved'}
                      onChange={(e) =>
                        setQueue((prev) =>
                          prev.map((it) =>
                            it.localId === item.localId ? { ...it, label: e.target.value } : it,
                          ),
                        )
                      }
                      aria-label={`Sketch title for ${item.file.name}`}
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={batchBusy}
                      onClick={() => handleRemoveQueued(item.localId)}
                      title="Remove from queue"
                    >
                      ✕
                    </button>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span
                      className={`badge${
                        item.status === 'saved'
                          ? ' badge-verified'
                          : item.status === 'error'
                            ? ' badge-danger'
                            : ''
                      }`}
                    >
                      {item.status === 'converting'
                        ? 'Converting…'
                        : item.status === 'uploading'
                          ? 'Uploading…'
                          : item.status === 'saved'
                            ? 'Saved to Pool'
                            : item.status === 'error'
                              ? item.error || 'Error'
                              : 'Ready to Save'}
                    </span>
                    <span style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>
                      {Math.max(1, Math.round(item.file.size / 1024))} KB
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="card" style={{ display: 'grid', gap: '0.75rem' }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.5rem',
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: '1.05rem' }}>
              Active Random Sketch Pool ({library.length})
            </h3>
            <p className="field-hint" style={{ margin: '0.2rem 0 0' }}>
              Every background watermark and projector slide selects randomly from this library.
            </p>
          </div>
          <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center' }}>
            <button
              type="button"
              className={`btn btn-sm${libraryPreviewMode === 'light' ? ' btn-primary' : ''}`}
              onClick={() => setLibraryPreviewMode('light')}
            >
              Light Preview
            </button>
            <button
              type="button"
              className={`btn btn-sm${libraryPreviewMode === 'dark' ? ' btn-primary' : ''}`}
              onClick={() => setLibraryPreviewMode('dark')}
            >
              Dark Preview
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={loadingLibrary}
              onClick={() => void loadLibrary()}
            >
              ↻ Refresh
            </button>
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(155px, 1fr))',
            gap: '0.65rem',
          }}
        >
          {library.map((sketch) => {
            const maskUrl = libraryPreviewMode === 'dark' ? sketch.darkUrl : sketch.lightUrl;
            const bg = libraryPreviewMode === 'dark' ? '#111521' : '#FAF7F2';
            const ink = libraryPreviewMode === 'dark' ? '#E8BE68' : '#B55413';
            const border = libraryPreviewMode === 'dark' ? '#2C3650' : '#DFCEB4';
            return (
              <div
                key={sketch.id}
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: '12px',
                  padding: '0.55rem',
                  background: 'var(--bg)',
                  display: 'grid',
                  gap: '0.4rem',
                }}
              >
                <div
                  style={{
                    height: '112px',
                    borderRadius: '8px',
                    border: `1px solid ${border}`,
                    background: bg,
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  <div
                    style={{
                      width: '96px',
                      height: '96px',
                      backgroundColor: ink,
                      opacity: 0.9,
                      WebkitMaskImage: `url("${maskUrl}")`,
                      maskImage: `url("${maskUrl}")`,
                      WebkitMaskRepeat: 'no-repeat',
                      maskRepeat: 'no-repeat',
                      WebkitMaskPosition: 'center',
                      maskPosition: 'center',
                      WebkitMaskSize: 'contain',
                      maskSize: 'contain',
                    }}
                  />
                </div>
                <div
                  style={{
                    fontSize: '0.8rem',
                    fontWeight: 600,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  title={sketch.label}
                >
                  {sketch.label}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.3rem' }}>
                  <span className={`badge${sketch.source === 'custom' ? ' badge-verified' : ''}`}>
                    {sketch.source === 'custom' ? 'Uploaded' : 'Built-in'}
                  </span>
                  {sketch.source === 'custom' && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={deletingId === sketch.id}
                      onClick={() => void handleDeleteCustom(sketch.id, sketch.label)}
                    >
                      {deletingId === sketch.id ? '…' : 'Delete'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
