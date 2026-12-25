// Aether AI Music — Real Web Audio API Engine (Synth Soundscapes + Local MP3 Playback + Live Analyser)

class AetherAudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.analyser = null;
    this.panner = null;
    this.reverbNode = null;
    this.reverbGain = null;
    this.rainNode = null;
    this.rainGain = null;
    this.mediaEl = new Audio();
    this.mediaEl.preload = 'auto';
    // Do NOT force crossOrigin on same-origin / file:// local MP3s
    this.mediaSource = null;

    this.mode = 'synth'; // 'synth' | 'file'
    this.isPlaying = false;
    this.spatialEnabled = true;
    this.volume = 0.78;
    this.currentTrack = null;

    this.synthStartTime = 0;
    this.synthOffset = 0;
    this.synthTimer = null;
    this.chordStep = 0;
    this.panAngle = 0;
    this.panFrame = null;

    this.onTimeUpdate = null;
    this.onEnded = null;

    this.mediaEl.addEventListener('timeupdate', () => {
      if (this.mode === 'file' && this.onTimeUpdate) {
        this.onTimeUpdate(this.mediaEl.currentTime, this.mediaEl.duration || this.currentTrack?.duration || 1);
      }
    });
    this.mediaEl.addEventListener('ended', () => {
      if (this.mode === 'file' && this.onEnded) {
        this.onEnded();
      }
    });
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;

      this.panner = this.ctx.createStereoPanner();
      this.panner.pan.value = 0;

      // Soft algorithmic reverb impulse response (compact 1.2s for instant first tap on mobile)
      this.reverbNode = this.ctx.createConvolver();
      this.reverbNode.buffer = this._createReverbImpulse(1.2, 2.6);
      this.reverbGain = this.ctx.createGain();
      this.reverbGain.gain.value = this.spatialEnabled ? 0.34 : 0.1;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.analyser.smoothingTimeConstant = 0.82;

      // Routing: source -> panner -> masterGain -> analyser -> destination
      //                         \-> reverbNode -> reverbGain -> masterGain
      this.panner.connect(this.masterGain);
      this.panner.connect(this.reverbNode);
      this.reverbNode.connect(this.reverbGain);
      this.reverbGain.connect(this.masterGain);
      this.masterGain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);

      // Connect HTMLAudioElement once
      this.mediaSource = this.ctx.createMediaElementSource(this.mediaEl);
      this.mediaSource.connect(this.panner);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  _createReverbImpulse(seconds, decay) {
    const rate = this.ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const impulse = this.ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
      }
    }
    return impulse;
  }

  _startRain(level) {
    this._stopRain();
    if (!level || level <= 0 || !this.ctx) return;

    const bufferSize = this.ctx.sampleRate * 3;
    const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      output[i] = (lastOut + 0.03 * white) / 1.03;
      lastOut = output[i];
      output[i] *= 2.4;
    }

    const noise = this.ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    noise.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1100;
    filter.Q.value = 0.6;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(level, this.ctx.currentTime + 1.2);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    noise.start();

    this.rainNode = noise;
    this.rainGain = gain;
  }

  _stopRain() {
    if (this.rainNode) {
      try {
        if (this.rainGain && this.ctx) {
          this.rainGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.15);
        }
        const n = this.rainNode;
        setTimeout(() => {
          try { n.stop(); n.disconnect(); } catch (_) {}
        }, 350);
      } catch (_) {}
      this.rainNode = null;
      this.rainGain = null;
    }
  }

  _playChordAndLead() {
    if (!this.isPlaying || this.mode !== 'synth' || !this.currentTrack || !this.ctx) return;
    const cfg = this.currentTrack.synth;
    const now = this.ctx.currentTime;
    const beatSec = 60 / (cfg.bpm || 72);
    const barSec = beatSec * 4;

    const chord = cfg.chords[this.chordStep % cfg.chords.length];
    const padFilter = this.ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.setValueAtTime(cfg.style === 'synth-wave' ? 1450 : 900, now);
    padFilter.Q.value = 0.8;
    padFilter.connect(this.panner);

    // Warm Pad Chord
    chord.forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = cfg.style === 'synth-wave' ? 'sawtooth' : idx % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now);
      osc.detune.setValueAtTime((idx - 1.5) * 4, now);

      const peak = cfg.style === 'synth-wave' ? 0.032 : 0.055;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + barSec * 0.25);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + barSec + 0.6);

      osc.connect(gain);
      gain.connect(padFilter);
      osc.start(now);
      osc.stop(now + barSec + 0.7);
    });

    // Sub bass root
    const bass = this.ctx.createOscillator();
    const bassGain = this.ctx.createGain();
    bass.type = 'sine';
    bass.frequency.setValueAtTime(chord[0] / 2, now);
    bassGain.gain.setValueAtTime(0.0001, now);
    bassGain.gain.linearRampToValueAtTime(0.09, now + 0.2);
    bassGain.gain.exponentialRampToValueAtTime(0.0001, now + barSec);
    bass.connect(bassGain);
    bassGain.connect(this.panner);
    bass.start(now);
    bass.stop(now + barSec + 0.2);

    // Delicate Rhodes / Felt Piano melody notes
    const melody = cfg.melody || [];
    for (let i = 0; i < 4; i++) {
      const noteTime = now + i * beatSec + (cfg.style === 'felt-piano' ? 0.12 : 0);
      const noteFreq = melody[(this.chordStep * 2 + i) % melody.length];
      if (!noteFreq) continue;

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = cfg.style === 'minimal-pulse' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(noteFreq, noteTime);

      const amp = cfg.style === 'minimal-pulse' ? 0.048 : 0.06;
      gain.gain.setValueAtTime(0.0001, noteTime);
      gain.gain.linearRampToValueAtTime(amp, noteTime + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, noteTime + beatSec * 1.45);

      osc.connect(gain);
      gain.connect(padFilter);
      osc.start(noteTime);
      osc.stop(noteTime + beatSec * 1.55);
    }

    // Soft rhythmic pulse for electronic / focus styles
    if (cfg.style === 'minimal-pulse' || cfg.style === 'synth-wave') {
      for (let i = 0; i < 4; i++) {
        const kickTime = now + i * beatSec;
        const kick = this.ctx.createOscillator();
        const kGain = this.ctx.createGain();
        kick.type = 'sine';
        kick.frequency.setValueAtTime(112, kickTime);
        kick.frequency.exponentialRampToValueAtTime(42, kickTime + 0.16);
        kGain.gain.setValueAtTime(0.11, kickTime);
        kGain.gain.exponentialRampToValueAtTime(0.0001, kickTime + 0.22);
        kick.connect(kGain);
        kGain.connect(this.masterGain);
        kick.start(kickTime);
        kick.stop(kickTime + 0.24);
      }
    }

    this.chordStep += 1;
  }

  _startSpatialDrift() {
    if (this.panFrame) cancelAnimationFrame(this.panFrame);
    const step = () => {
      if (!this.isPlaying || !this.panner) return;
      if (this.spatialEnabled) {
        this.panAngle += 0.008;
        this.panner.pan.value = Math.sin(this.panAngle) * 0.34;
      } else {
        this.panner.pan.value = 0;
      }
      this.panFrame = requestAnimationFrame(step);
    };
    this.panFrame = requestAnimationFrame(step);
  }

  _startSynthLoop() {
    this._stopSynthLoop();
    const cfg = this.currentTrack?.synth;
    if (!cfg) return;
    const barMs = (60 / (cfg.bpm || 72)) * 4 * 1000;
    this._playChordAndLead();
    this._startRain(cfg.rainLevel || 0);
    this.synthTimer = setInterval(() => {
      this._playChordAndLead();
    }, barMs);
  }

  _stopSynthLoop() {
    if (this.synthTimer) {
      clearInterval(this.synthTimer);
      this.synthTimer = null;
    }
    this._stopRain();
  }

  setSpatial(enabled) {
    this.spatialEnabled = Boolean(enabled);
    if (this.reverbGain && this.ctx) {
      this.reverbGain.gain.setTargetAtTime(this.spatialEnabled ? 0.36 : 0.08, this.ctx.currentTime, 0.2);
    }
    if (!this.spatialEnabled && this.panner) {
      this.panner.pan.value = 0;
    }
  }

  setVolume(val) {
    this.volume = Math.max(0, Math.min(1, Number(val)));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
    }
  }

  loadAndPlay(track, startOffset = 0) {
    this.ensureContext();
    this.stop(false);

    this.currentTrack = track;
    this.isPlaying = true;

    if (track.audioUrl) {
      this.mode = 'file';
      const isHttp = /^https?:\/\//i.test(track.audioUrl);
      if (isHttp) {
        this.mediaEl.crossOrigin = 'anonymous';
      } else {
        this.mediaEl.removeAttribute('crossorigin');
      }
      if (this.mediaEl.src !== track.audioUrl) {
        this.mediaEl.src = track.audioUrl;
      }
      if (startOffset && startOffset > 0) {
        this.mediaEl.currentTime = startOffset;
      } else if (this.mediaEl.readyState >= 1 && this.mediaEl.currentTime > 0.25) {
        this.mediaEl.currentTime = 0;
      }
      const p = this.mediaEl.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          // Retry once without delay if browser queued source swap
          setTimeout(() => {
            if (this.isPlaying && this.mode === 'file') {
              this.mediaEl.play().catch(() => {});
            }
          }, 80);
        });
      }
    } else {
      this.mode = 'synth';
      this.chordStep = Math.floor((startOffset || 0) / 4);
      this.synthOffset = startOffset || 0;
      this.synthStartTime = performance.now();
      this._startSynthLoop();
    }

    this._startSpatialDrift();
  }

  togglePlayPause() {
    if (!this.currentTrack) return false;
    this.ensureContext();
    if (this.isPlaying) {
      this.isPlaying = false;
      if (this.mode === 'file') {
        this.mediaEl.pause();
      } else {
        this.synthOffset = this.getCurrentTime();
        this._stopSynthLoop();
      }
      if (this.panFrame) cancelAnimationFrame(this.panFrame);
      return false;
    } else {
      this.isPlaying = true;
      if (this.mode === 'file') {
        this.mediaEl.play().catch(() => {});
      } else {
        this.synthStartTime = performance.now();
        this._startSynthLoop();
      }
      this._startSpatialDrift();
      return true;
    }
  }

  seek(seconds) {
    if (!this.currentTrack) return;
    const clamped = Math.max(0, Math.min(this.getDuration(), seconds));
    if (this.mode === 'file') {
      this.mediaEl.currentTime = clamped;
    } else {
      this.synthOffset = clamped;
      this.synthStartTime = performance.now();
      this.chordStep = Math.floor(clamped / 4);
    }
  }

  getCurrentTime() {
    if (!this.currentTrack) return 0;
    if (this.mode === 'file') {
      return this.mediaEl.currentTime || 0;
    }
    if (!this.isPlaying) return this.synthOffset;
    return this.synthOffset + (performance.now() - this.synthStartTime) / 1000;
  }

  getDuration() {
    if (!this.currentTrack) return 1;
    if (this.mode === 'file' && this.mediaEl.duration && isFinite(this.mediaEl.duration)) {
      return this.mediaEl.duration;
    }
    return this.currentTrack.duration || 240;
  }

  getFrequencyData() {
    if (!this.analyser) return null;
    const data = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(data);
    return data;
  }

  stop(clearTrack = true) {
    this.isPlaying = false;
    this._stopSynthLoop();
    try {
      this.mediaEl.pause();
    } catch (_) {}
    if (this.panFrame) cancelAnimationFrame(this.panFrame);
    if (clearTrack) {
      this.currentTrack = null;
      this.synthOffset = 0;
    }
  }
}

window.AetherAudio = new AetherAudioEngine();
