export interface ManagedAudioPlaybackStatus {
  isLoaded: boolean;
  isPlaying?: boolean;
  didJustFinish?: boolean;
  positionMillis?: number;
  durationMillis?: number;
}

export interface ManagedAudioSound {
  playAsync: () => Promise<unknown>;
  pauseAsync: () => Promise<unknown>;
  stopAsync?: () => Promise<unknown>;
  setPositionAsync?: (millis: number) => Promise<unknown>;
  unloadAsync: () => Promise<unknown>;
}

export interface AudioTrackMetadata {
  title?: string;
  artist?: string;
  albumTitle?: string;
}

export type CreateManagedAudioSound = (
  uri: string,
  onStatus: (status: ManagedAudioPlaybackStatus) => void,
  metadata?: AudioTrackMetadata,
) => Promise<ManagedAudioSound>;

export interface AudioControllerCallbacks {
  onPlayingChange?: (playing: boolean) => void;
  onLoadingChange?: (loading: boolean) => void;
  onProgressChange?: (positionMillis: number, durationMillis: number) => void;
}

async function safeStopAndUnload(sound: ManagedAudioSound | null | undefined): Promise<void> {
  if (!sound) return;
  try {
    if (typeof sound.stopAsync === 'function') {
      await sound.stopAsync().catch(() => {});
    } else {
      await sound.pauseAsync().catch(() => {});
    }
  } catch {
    // Ignore stop/pause errors during teardown
  }
  try {
    await sound.unloadAsync().catch(() => {});
  } catch {
    // Ignore unload errors during teardown
  }
}

/**
 * Coordinates async `Audio.Sound` creation, playback, and teardown so at most
 * one sound instance can ever load or play at any point in time, even across
 * rapid track skips, play/pause double-taps, MP3 <-> YouTube switches, or dismissals.
 */
export class SingleActiveAudioController {
  private readonly createSound: CreateManagedAudioSound;
  private readonly callbacks: AudioControllerCallbacks;
  private opToken = 0;
  private activeSound: ManagedAudioSound | null = null;
  private activeUri: string | null = null;
  private trackedSounds = new Set<ManagedAudioSound>();
  private isPlaying = false;
  private isLoading = false;
  private disposed = false;

  constructor(
    createSound: CreateManagedAudioSound,
    callbacks: AudioControllerCallbacks = {},
  ) {
    this.createSound = createSound;
    this.callbacks = callbacks;
  }

  getCurrentUri(): string | null {
    return this.activeUri;
  }

  isCurrentlyPlaying(): boolean {
    return this.isPlaying;
  }

  hasActiveOrPending(): boolean {
    return Boolean(
      this.activeUri ||
        this.activeSound ||
        this.trackedSounds.size > 0 ||
        this.isLoading,
    );
  }

  private async unloadAllTracked(): Promise<void> {
    const toClean = new Set<ManagedAudioSound>(this.trackedSounds);
    if (this.activeSound) {
      toClean.add(this.activeSound);
    }
    this.activeSound = null;
    this.trackedSounds.clear();
    if (toClean.size === 0) return;
    await Promise.allSettled(
      Array.from(toClean).map((sound) => safeStopAndUnload(sound)),
    );
  }

  async stopAndUnload(): Promise<void> {
    this.opToken += 1;
    this.activeUri = null;
    this.isPlaying = false;
    this.isLoading = false;
    this.callbacks.onPlayingChange?.(false);
    this.callbacks.onLoadingChange?.(false);
    this.callbacks.onProgressChange?.(0, 0);
    await this.unloadAllTracked();
  }

  async seekTo(positionMillis: number): Promise<void> {
    if (this.disposed || !this.activeSound?.setPositionAsync) return;
    const clamped = Math.max(0, Math.round(positionMillis));
    await this.activeSound.setPositionAsync(clamped).catch(() => {});
  }

  async loadAndPlay(
    uri: string,
    options: { onFinish?: () => void; metadata?: AudioTrackMetadata } = {},
  ): Promise<void> {
    if (this.disposed) return;

    const myToken = ++this.opToken;
    this.activeUri = uri;
    this.isPlaying = false;
    this.isLoading = true;
    this.callbacks.onPlayingChange?.(false);
    this.callbacks.onLoadingChange?.(true);
    this.callbacks.onProgressChange?.(0, 0);

    let createdSound: ManagedAudioSound | null = null;
    try {
      await this.unloadAllTracked();
      if (myToken !== this.opToken || this.disposed) return;

      let finishedFired = false;
      const sound = await this.createSound(
        uri,
        (status) => {
          if (myToken !== this.opToken || this.disposed || !status.isLoaded) {
            return;
          }
          if (
            typeof status.positionMillis === 'number' ||
            typeof status.durationMillis === 'number'
          ) {
            this.callbacks.onProgressChange?.(
              Math.max(0, status.positionMillis ?? 0),
              Math.max(0, status.durationMillis ?? 0),
            );
          }
          if (status.didJustFinish && !finishedFired) {
            finishedFired = true;
            this.isPlaying = false;
            this.callbacks.onPlayingChange?.(false);
            options.onFinish?.();
          }
        },
        options.metadata,
      );
      createdSound = sound;

      if (myToken !== this.opToken || this.disposed) {
        await safeStopAndUnload(sound);
        return;
      }

      if (this.activeSound || this.trackedSounds.size > 0) {
        await this.unloadAllTracked();
        if (myToken !== this.opToken || this.disposed) {
          await safeStopAndUnload(sound);
          return;
        }
      }

      this.activeSound = sound;
      this.trackedSounds.add(sound);

      await sound.playAsync();

      if (myToken !== this.opToken || this.disposed) {
        this.trackedSounds.delete(sound);
        if (this.activeSound === sound) {
          this.activeSound = null;
        }
        await safeStopAndUnload(sound);
        return;
      }

      this.isPlaying = true;
      this.callbacks.onPlayingChange?.(true);
    } catch {
      if (createdSound && (myToken !== this.opToken || this.disposed)) {
        await safeStopAndUnload(createdSound);
      } else if (createdSound && this.activeSound === createdSound) {
        this.trackedSounds.delete(createdSound);
        this.activeSound = null;
        await safeStopAndUnload(createdSound);
      }
      if (myToken === this.opToken) {
        this.activeUri = null;
        this.isPlaying = false;
        this.callbacks.onPlayingChange?.(false);
      }
    } finally {
      if (myToken === this.opToken) {
        this.isLoading = false;
        this.callbacks.onLoadingChange?.(false);
      }
    }
  }

  async togglePlayPause(
    uri: string,
    options: { onFinish?: () => void; metadata?: AudioTrackMetadata } = {},
  ): Promise<void> {
    if (this.disposed) return;

    if (this.activeUri === uri && this.activeSound) {
      const toggleToken = this.opToken;
      const targetSound = this.activeSound;
      if (this.isPlaying) {
        this.isPlaying = false;
        this.callbacks.onPlayingChange?.(false);
        await targetSound.pauseAsync().catch(() => {});
      } else {
        this.isPlaying = true;
        this.callbacks.onPlayingChange?.(true);
        await targetSound.playAsync().catch(() => {});
        if (toggleToken !== this.opToken || this.disposed) {
          this.isPlaying = false;
          this.callbacks.onPlayingChange?.(false);
          await safeStopAndUnload(targetSound);
        }
      }
      return;
    }

    if (this.activeUri === uri && this.isLoading && !this.activeSound) {
      return;
    }

    await this.loadAndPlay(uri, options);
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    await this.stopAndUnload();
  }
}

export function createSingleActiveAudioController(
  createSound: CreateManagedAudioSound,
  callbacks: AudioControllerCallbacks = {},
): SingleActiveAudioController {
  return new SingleActiveAudioController(createSound, callbacks);
}
