import type { SlideAnimationSound, SlideTransitionSound } from '@filens/core/presentation-support';

type SoundKey = number | 'main' | 'transition';
type Playback = { source?: AudioBufferSourceNode; gain?: GainNode };

export class SlideSoundPlayer {
  private context?: AudioContext;
  private readonly tracks = new Map<SoundKey, Set<Playback>>();

  constructor(
    private readonly document: Document, private readonly media: (id: string) => Uint8Array | undefined,
    private readonly onAnimationSoundChange?: () => void
  ) {}

  get animationPlaying(): boolean {
    return this.context?.state === 'running' && [...this.tracks.keys()].some(key => key !== 'transition');
  }

  unlock(): void {
    const context = this.audioContext();
    if (context && context.state !== 'running') void context.resume().catch(() => undefined);
  }

  hasAnimation(sequence?: number): boolean {
    return this.context?.state === 'running' && !!this.tracks.get(sequence ?? 'main')?.size;
  }

  playAnimation(sounds: readonly SlideAnimationSound[] | undefined, sequence?: number): void {
    const key = sequence ?? 'main';
    this.stop(key);
    if (sounds?.length) this.play(key, sounds);
  }

  stopAnimations(): void {
    for (const key of this.tracks.keys()) if (key !== 'transition') this.stop(key);
  }

  playTransition(sound: SlideTransitionSound | undefined, ready?: Promise<void>): void {
    if (!sound) return;
    this.stop('transition');
    if ('mediaId' in sound) this.play('transition', [{ mediaId: sound.mediaId, delayMs: 0 }], ready, sound.loop);
  }

  cancelPendingTransition(): void {
    const tracks = this.tracks.get('transition');
    if (!tracks) return;
    for (const track of tracks) if (!track.source) tracks.delete(track);
    if (!tracks.size) this.tracks.delete('transition');
  }

  destroy(): void {
    for (const key of this.tracks.keys()) this.stop(key);
    const context = this.context;
    this.context = undefined;
    if (context && context.state !== 'closed') void context.close().catch(() => undefined);
  }

  private stop(key: SoundKey): void {
    const tracks = this.tracks.get(key);
    if (!tracks) return;
    this.tracks.delete(key);
    for (const { source, gain } of tracks) {
      if (source) {
        source.onended = null;
        source.stop();
        source.disconnect();
      }
      gain?.disconnect();
    }
    tracks.clear();
  }

  private audioContext(): AudioContext | undefined {
    const Audio = this.document.defaultView?.AudioContext;
    if (!Audio) return undefined;
    try {
      return this.context ??= new Audio();
    } catch {
      return undefined;
    }
  }

  private play(key: SoundKey, sounds: readonly SlideAnimationSound[], ready?: Promise<void>, loop = false): void {
    const audible = sounds.filter(sound => sound.volume !== 0 && sound.durationMs !== 0);
    const context = audible.length ? this.audioContext() : undefined;
    if (!context) return;
    const start = context.currentTime;
    // Resume in the initiating click so an authored delay can outlast its activation.
    const activated = context.state === 'running' ? undefined : context.resume();
    const available = Promise.all([activated, ready]);
    const tracks = new Set<Playback>();
    this.tracks.set(key, tracks);
    for (const sound of audible) {
      const track: Playback = {};
      tracks.add(track);
      const remove = () => {
        track.source?.disconnect();
        track.gain?.disconnect();
        tracks.delete(track);
        if (!tracks.size && this.tracks.get(key) === tracks) this.tracks.delete(key);
        if (key !== 'transition') this.onAnimationSoundChange?.();
      };
      void available.then(async () => {
        if (!tracks.has(track)) return;
        const data = this.media(sound.mediaId);
        if (!data?.length) return remove();
        // The browser takes ownership of the decode buffer. Keep the source available to the preview cache.
        const decoded = await context.decodeAudioData(new Uint8Array(data).buffer);
        if (!tracks.has(track)) return;
        const source = context.createBufferSource();
        source.buffer = decoded;
        source.loop = loop;
        if (sound.volume !== undefined && sound.volume !== 1) {
          const gain = track.gain = context.createGain();
          gain.gain.value = sound.volume;
          source.connect(gain);
          gain.connect(context.destination);
        } else source.connect(context.destination);
        source.onended = remove;
        const when = Math.max(context.currentTime, start + sound.delayMs / 1000);
        source.start(when);
        track.source = source;
        if (sound.durationMs !== undefined) source.stop(when + sound.durationMs / 1000);
        if (key !== 'transition') this.onAnimationSoundChange?.();
      }).catch(remove);
    }
  }
}
