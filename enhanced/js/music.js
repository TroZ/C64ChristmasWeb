/*
 * music.js - the Enhanced version's music: the song list made by
 * songs/make-playlist.*, the user's playlist (kept in localStorage), and an
 * <audio> element that plays one song per scene.
 *
 * The demo (demo.js) calls playNext() when a scene starts and moves on to the
 * next scene when songDone() is true. Only the playlist index of the current
 * song is remembered: editing the playlist never interrupts the song, and the
 * next song is whatever is then at the following index (wrapping to the start).
 */
(function (X) {
  'use strict';

  const STORAGE_KEY = 'c64christmas.enhanced.playlist';
  const SONG_DIR = '../songs/';

  /**
   * Bring a saved playlist up to date with the current song list: songs no
   * longer in the folder are dropped, and songs the saved state has never seen
   * (in neither list) are added to the end. With nothing saved, the playlist
   * is every song in the list's order.
   */
  function reconcile(songs, saved) {
    const exists = new Set(songs.map((s) => s.path));
    if (!saved || !Array.isArray(saved.playlist)) return songs.map((s) => s.path);
    const known = new Set([...saved.playlist, ...(Array.isArray(saved.available) ? saved.available : [])]);
    const list = [];
    const seen = new Set();
    for (const p of saved.playlist) if (exists.has(p) && !seen.has(p)) { list.push(p); seen.add(p); }
    for (const s of songs) if (!known.has(s.path) && !seen.has(s.path)) { list.push(s.path); seen.add(s.path); }
    return list;
  }

  /** URL of a song: each path segment encoded (names may contain #, ?, %, spaces...). */
  const songUrl = (path) => SONG_DIR + path.split('/').map(encodeURIComponent).join('/');

  const music = {
    songs: [],              // [{path, title, artist, album}] from the song list
    byPath: new Map(),
    playlist: [],           // song paths, in play order
    index: -1,              // playlist index of the current (or last) song
    current: null,          // the song playing, or null
    done: true,             // the current song has ended (or was skipped)
    skipRequested: false,   // Next pressed: the demo leaves the current scene
    paused: false,
    muted: false,
    broken: false,          // every song failed to play: fall back to the original music
    audio: null,
    storage: null,
    listeners: [],
    failures: 0,

    /** Load the song list ({songs: [...]}) and the saved playlist. */
    load(data, storage) {
      this.storage = storage || null;
      this.songs = (data && Array.isArray(data.songs) ? data.songs : [])
        .filter((s) => s && typeof s.path === 'string')
        .map((s) => ({ path: s.path, title: String(s.title || s.path), artist: String(s.artist || ''), album: String(s.album || '') }));
      this.byPath = new Map(this.songs.map((s) => [s.path, s]));
      let saved = null;
      try { saved = storage && JSON.parse(storage.getItem(STORAGE_KEY)); } catch (e) { saved = null; }
      this.playlist = reconcile(this.songs, saved);
      if (saved) this.save();     // remember songs that were added or removed
    },

    hasSongs() { return !this.broken && this.playlist.length > 0; },
    songDone() { return this.done; },
    available() { const inList = new Set(this.playlist); return this.songs.filter((s) => !inList.has(s.path)); },

    /** Replace the playlist (from the playlist dialog) and save it. */
    setPlaylist(paths) {
      this.playlist = paths.filter((p) => this.byPath.has(p));
      this.save();
      this.emit();
    },

    save() {
      if (!this.storage) return;
      try {
        this.storage.setItem(STORAGE_KEY, JSON.stringify({
          playlist: this.playlist,
          available: this.available().map((s) => s.path),
        }));
      } catch (e) { /* storage full or disabled: the playlist just isn't kept */ }
    },

    /** Start the song after the current playlist index (called by the demo at each scene). */
    playNext() {
      this.skipRequested = false;
      if (!this.playlist.length) { this.current = null; this.done = true; this.emit(); return; }
      this.index = this.index + 1 < this.playlist.length ? this.index + 1 : 0;
      this.start(this.byPath.get(this.playlist[this.index]));
    },

    start(song) {
      this.current = song;
      this.done = false;
      if (!this.audio) this.makeAudio();
      this.audio.src = songUrl(song.path);
      this.audio.muted = this.muted;
      if (!this.paused) this.audio.play().catch(() => { /* reported by the error event */ });
      this.emit();
    },

    makeAudio() {
      const a = (this.audio = new Audio());
      a.preload = 'auto';
      a.addEventListener('ended', () => { this.done = true; this.emit(); });
      a.addEventListener('playing', () => { this.failures = 0; });
      a.addEventListener('timeupdate', () => this.emit('time'));
      a.addEventListener('loadedmetadata', () => this.emit('time'));
      a.addEventListener('error', () => {
        if (this.done || !this.current) return;
        console.warn('Cannot play', this.current.path);
        this.failures++;
        if (this.failures >= this.playlist.length) {
          this.broken = true;     // nothing plays (missing files?): use the original music
          this.done = true;
          this.current = null;
          this.emit();
        } else {
          this.playNext();        // try the next song in the same scene
        }
      });
    },

    /** Next button: end the song now; the demo moves on to the next scene. */
    skip() {
      this.skipRequested = true;
      this.done = true;
      if (this.audio) this.audio.pause();
      this.emit();
    },

    setPaused(p) {
      this.paused = p;
      if (this.audio && this.current && !this.done) {
        if (p) this.audio.pause();
        else this.audio.play().catch(() => {});
      }
      this.emit();
    },

    setMuted(m) {
      this.muted = m;
      if (this.audio) this.audio.muted = m;
    },

    /** Position and length of the current song in seconds (NaN when unknown). */
    time() {
      const a = this.audio;
      if (!a || !this.current) return { pos: NaN, len: NaN };
      return { pos: a.currentTime, len: a.duration };
    },

    onChange(fn) { this.listeners.push(fn); },
    emit(kind = 'change') { for (const fn of this.listeners) fn(kind); },
  };

  music.reconcile = reconcile;
  music.songUrl = songUrl;
  music.STORAGE_KEY = STORAGE_KEY;
  X.music = music;
})(globalThis.XMAS = globalThis.XMAS || {});
