/**
 * Web Audio API 音声合成エンジン
 *
 * 倍音加算合成（PeriodicWave）で声門音源スペクトル × 声道伝達関数（放射込み）を合成し、
 * パラメータ変更時および A/B 切替時は短いクロスフェードで滑らかに差し替える。
 * iOS Safari の自動再生制限に対応し、明示的な再生操作まで AudioContext を起動しない。
 */

import { evaluateTransferAtFreq } from './acoustics.js';
import { computeGlottalHarmonics, LF_RD_DEFAULT } from './glottalSource.js';

export class VocalSynthEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.compressor = null;
    this.voices = null;
    this.activeIdx = 0;
    this.lfo = null;
    this.lfoGain = null;
    this.isPlaying = false;

    this.volume = 0.6;
    this.vibratoEnabled = false;
    this.vibratoRateHz = 5.5;
    this.vibratoDepthCents = 35;

    this._lastUpdateTime = 0;
    this._pendingSpec = null;
    this._throttleTimer = null;
  }

  _ensureContext() {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      throw new Error('このブラウザは Web Audio API に対応していません。');
    }
    this.ctx = new AudioCtx();

    this.compressor = this.ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -10;
    this.compressor.knee.value = 12;
    this.compressor.ratio.value = 6;
    this.compressor.attack.value = 0.004;
    this.compressor.release.value = 0.08;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0;

    this.masterGain.connect(this.compressor);
    this.compressor.connect(this.ctx.destination);

    // ビブラート用 LFO（両ボイスの detune [cent] へ接続）
    this.lfo = this.ctx.createOscillator();
    this.lfo.type = 'sine';
    this.lfo.frequency.value = this.vibratoRateHz;
    this.lfoGain = this.ctx.createGain();
    this.lfoGain.gain.value = this.vibratoEnabled ? this.vibratoDepthCents : 0;
    this.lfo.connect(this.lfoGain);
    this.lfo.start();

    // クロスフェード用 2系統ボイス
    this.voices = [0, 1].map(() => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      osc.frequency.value = 130.81;
      this.lfoGain.connect(osc.detune);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start();
      return { osc, gain };
    });
  }

  /**
   * 声道セクションと音源設定から PeriodicWave を構築する。
   */
  _buildPeriodicWave(spec) {
    const sampleRate = this.ctx.sampleRate || 44100;
    const f0 = Math.max(50, Math.min(1200, spec.f0));
    const maxFreq = Math.min(5000, sampleRate * 0.45);
    const maxHarmonic = Math.max(1, Math.min(80, Math.floor(maxFreq / f0)));

    const glottal = computeGlottalHarmonics(maxHarmonic, {
      rd: spec.rd ?? LF_RD_DEFAULT,
      spectralTiltDbPerOct: spec.spectralTilt ?? 0,
    });

    const pwReal = new Float32Array(maxHarmonic + 1);
    const pwImag = new Float32Array(maxHarmonic + 1);
    let sumSq = 0;

    for (let k = 1; k <= maxHarmonic; k++) {
      const fk = k * f0;
      const tf = evaluateTransferAtFreq(spec.sections, fk, {
        includeLosses: true,
        includeRadiation: true,
        radiationModel: spec.radiationModel || 'piston',
      });

      // 複素乗算 Y_k = G_k * H_k（放射込み表示伝達関数）
      const gRe = glottal.real[k];
      const gIm = glottal.imag[k];
      const hRe = tf.displayRe;
      const hIm = tf.displayIm;

      const yRe = gRe * hRe - gIm * hIm;
      const yIm = gRe * hIm + gIm * hRe;

      // Web Audio PeriodicWave は sum [ real*cos + imag*sin ] なので imag = -yIm
      pwReal[k] = yRe;
      pwImag[k] = -yIm;
      sumSq += yRe * yRe + yIm * yIm;
    }

    // 音量の極端な変動を防ぐ RMS 正規化
    const rms = Math.sqrt(0.5 * sumSq);
    if (rms > 1e-9) {
      const targetRms = 0.28;
      const norm = targetRms / rms;
      for (let k = 1; k <= maxHarmonic; k++) {
        pwReal[k] *= norm;
        pwImag[k] *= norm;
      }
    }

    try {
      return this.ctx.createPeriodicWave(pwReal, pwImag, { disableNormalization: true });
    } catch {
      return this.ctx.createPeriodicWave(pwReal, pwImag);
    }
  }

  async start(spec) {
    this._ensureContext();
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    const now = this.ctx.currentTime;
    const wave = this._buildPeriodicWave(spec);

    const active = this.voices[this.activeIdx];
    const other = this.voices[1 - this.activeIdx];

    active.osc.setPeriodicWave(wave);
    active.osc.frequency.setValueAtTime(spec.f0, now);
    active.gain.gain.cancelScheduledValues(now);
    active.gain.gain.setValueAtTime(1.0, now);

    other.gain.gain.cancelScheduledValues(now);
    other.gain.gain.setValueAtTime(0.0, now);

    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
    this.masterGain.gain.linearRampToValueAtTime(this.volume, now + 0.04);

    this.isPlaying = true;
    this._lastUpdateTime = performance.now();
  }

  stop() {
    if (this._throttleTimer) {
      clearTimeout(this._throttleTimer);
      this._throttleTimer = null;
    }
    this._pendingSpec = null;
    if (!this.ctx || !this.masterGain) {
      this.isPlaying = false;
      return;
    }
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
    this.masterGain.gain.linearRampToValueAtTime(0, now + 0.045);
    this.isPlaying = false;
  }

  /**
   * 再生中の声道・音源パラメータを短いクロスフェードで更新する。
   */
  update(spec, immediate = false) {
    if (!this.isPlaying || !this.ctx) return;

    const nowMs = performance.now();
    const minIntervalMs = 32;
    if (!immediate && nowMs - this._lastUpdateTime < minIntervalMs) {
      this._pendingSpec = spec;
      if (!this._throttleTimer) {
        this._throttleTimer = setTimeout(() => {
          this._throttleTimer = null;
          if (this._pendingSpec && this.isPlaying) {
            const next = this._pendingSpec;
            this._pendingSpec = null;
            this._applyCrossfade(next);
          }
        }, minIntervalMs);
      }
      return;
    }

    if (this._throttleTimer) {
      clearTimeout(this._throttleTimer);
      this._throttleTimer = null;
    }
    this._pendingSpec = null;
    this._applyCrossfade(spec);
  }

  _applyCrossfade(spec) {
    if (!this.ctx || !this.voices || !this.isPlaying) return;
    this._lastUpdateTime = performance.now();

    const now = this.ctx.currentTime;
    const fadeSec = 0.035;
    const wave = this._buildPeriodicWave(spec);

    const prevIdx = this.activeIdx;
    const nextIdx = 1 - prevIdx;
    const prevVoice = this.voices[prevIdx];
    const nextVoice = this.voices[nextIdx];

    nextVoice.osc.setPeriodicWave(wave);
    nextVoice.osc.frequency.setValueAtTime(spec.f0, now);

    prevVoice.gain.gain.cancelScheduledValues(now);
    prevVoice.gain.gain.setValueAtTime(prevVoice.gain.gain.value, now);
    prevVoice.gain.gain.linearRampToValueAtTime(0.0, now + fadeSec);

    nextVoice.gain.gain.cancelScheduledValues(now);
    nextVoice.gain.gain.setValueAtTime(nextVoice.gain.gain.value, now);
    nextVoice.gain.gain.linearRampToValueAtTime(1.0, now + fadeSec);

    this.activeIdx = nextIdx;
  }

  setVolume(vol) {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.ctx && this.masterGain && this.isPlaying) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
      this.masterGain.gain.linearRampToValueAtTime(this.volume, now + 0.03);
    }
  }

  setVibrato({ enabled, rateHz, depthCents }) {
    if (typeof enabled === 'boolean') this.vibratoEnabled = enabled;
    if (Number.isFinite(rateHz)) this.vibratoRateHz = rateHz;
    if (Number.isFinite(depthCents)) this.vibratoDepthCents = depthCents;

    if (!this.ctx || !this.lfo || !this.lfoGain) return;
    const now = this.ctx.currentTime;
    this.lfo.frequency.setTargetAtTime(this.vibratoRateHz, now, 0.02);
    const targetDepth = this.vibratoEnabled ? this.vibratoDepthCents : 0;
    this.lfoGain.gain.cancelScheduledValues(now);
    this.lfoGain.gain.setValueAtTime(this.lfoGain.gain.value, now);
    this.lfoGain.gain.linearRampToValueAtTime(targetDepth, now + 0.04);
  }
}
