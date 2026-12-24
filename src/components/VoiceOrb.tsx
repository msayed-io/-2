import { useEffect, useRef } from 'react';

export type VoiceOrbState = 'idle' | 'listen' | 'think';

interface VoiceOrbProps {
  state: VoiceOrbState;
  activeSource?: 'mic' | 'clip' | null;
  disabled?: boolean;
  onClick: () => void;
}

const LABELS: Record<VoiceOrbState, string> = {
  idle: 'ابدأ التلاوة',
  listen: 'إيقاف التلاوة',
  think: 'جارٍ التحليل',
};

/**
 * Exact visual and motion port of `voice-orb_8669d56d.html`.
 * Uses a 21-bar canvas visualizer with Web Audio AnalyserNode when live mic is active,
 * graceful sine wave animation fallback when playing sample clips or mic stream is unavailable,
 * and stops the rAF loop completely in idle state to conserve CPU.
 */
export function VoiceOrb({ state, activeSource, disabled, onClick }: VoiceOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<VoiceOrbState>(state);
  const barsHRef = useRef<number[]>(Array(21).fill(3));
  const barsORef = useRef<number[]>(Array(21).fill(0));
  const rafRef = useRef<number>(0);
  const audioRef = useRef<{
    stream?: MediaStream;
    ctx?: AudioContext;
    analyser?: AnalyserNode;
    data?: Uint8Array<ArrayBuffer>;
    sessionId: number;
  }>({ sessionId: 0 });

  stateRef.current = state;

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const g = cv.getContext('2d');
    if (!g) return;

    const calm =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    cv.width = 120 * dpr;
    cv.height = 32 * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);

    const grad = g.createLinearGradient(0, 0, 120, 0);
    grad.addColorStop(0, '#6ef3d6');
    grad.addColorStop(0.5, '#63b3ff');
    grad.addColorStop(1, '#b69cff');

    const N = 21;
    const MID = 10;

    const frame = (ms: number) => {
      const s = stateRef.current;
      const t = calm ? 0 : ms / 1000;
      let moving = false;

      const { analyser, data } = audioRef.current;
      if (analyser && data && s === 'listen') {
        analyser.getByteFrequencyData(data);
      }

      g.clearRect(0, 0, 120, 32);
      g.fillStyle = s === 'idle' ? '#ffffff' : grad;

      const h = barsHRef.current;
      const o = barsORef.current;

      for (let i = 0; i < N; i++) {
        const d = Math.abs(i - MID);
        let th = 3;
        let to = 1;

        if (s === 'idle') {
          if (d < 3) th = [18, 12, 6][d];
          else to = 0;
        } else if (s === 'listen') {
          const v =
            analyser && data
              ? Math.pow(data[1 + d * 2] / 255, 1.5)
              : (0.5 + 0.5 * Math.sin(t * 9 - d * 0.9)) *
                (0.6 + 0.4 * Math.sin(t * 3.1 + i * 0.7));
          th = 3 + v * 27 * (1 - d / 13);
        } else {
          th = 4 + 14 * Math.pow(Math.max(0, Math.sin(t * 7 - i * 0.42)), 2);
        }

        h[i] += (th - h[i]) * (th > h[i] ? 0.38 : 0.14);
        o[i] += (to - o[i]) * 0.18;

        if (Math.abs(th - h[i]) > 0.05 || Math.abs(to - o[i]) > 0.01) {
          moving = true;
        }

        g.globalAlpha = Math.max(0, Math.min(1, o[i]));
        g.beginPath();
        g.roundRect(3.5 + i * 5.5, 16 - h[i] / 2, 3, h[i], 1.5);
        g.fill();
      }

      g.globalAlpha = 1;
      rafRef.current = s !== 'idle' || moving ? window.requestAnimationFrame(frame) : 0;
    };

    if (!rafRef.current) {
      rafRef.current = window.requestAnimationFrame(frame);
    }

    return () => {
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, [state]);

  // Attach analyser softly only when listening via real microphone
  useEffect(() => {
    const audio = audioRef.current;
    audio.sessionId += 1;
    const myId = audio.sessionId;

    const cleanup = () => {
      audio.stream?.getTracks().forEach((tr) => tr.stop());
      if (audio.ctx) {
        void audio.ctx.close().catch(() => {});
      }
      audio.stream = undefined;
      audio.ctx = undefined;
      audio.analyser = undefined;
      audio.data = undefined;
    };

    if (state !== 'listen' || activeSource === 'clip') {
      cleanup();
      return;
    }

    let cancelled = false;
    const setupMicAnalyser = async () => {
      if (!navigator.mediaDevices?.getUserMedia) return;
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled || audio.sessionId !== myId) {
          s.getTracks().forEach((tr) => tr.stop());
          return;
        }
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) {
          s.getTracks().forEach((tr) => tr.stop());
          return;
        }
        const ac = new AudioCtx();
        void ac.resume().catch(() => {});
        const an = ac.createAnalyser();
        an.fftSize = 256;
        an.smoothingTimeConstant = 0.6;
        const arr = new Uint8Array(new ArrayBuffer(an.frequencyBinCount));
        ac.createMediaStreamSource(s).connect(an);
        audio.stream = s;
        audio.ctx = ac;
        audio.analyser = an;
        audio.data = arr;
      } catch {
        // Fallback smoothly to animated wave if mic analyser unavailable
      }
    };

    void setupMicAnalyser();

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [activeSource, state]);

  return (
    <button
      type="button"
      dir="ltr"
      data-testid="voice-orb"
      data-state={state}
      disabled={disabled}
      onClick={onClick}
      aria-label={LABELS[state]}
      className="voice-orb disabled:cursor-wait disabled:opacity-70"
    >
      <canvas ref={canvasRef} aria-hidden="true" className="voice-orb-canvas" />
      <span className="voice-orb-stop" aria-hidden="true" />
    </button>
  );
}
