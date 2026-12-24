import { useEffect, useRef, type MutableRefObject } from 'react';
import { Mic } from 'lucide-react';

export type VoiceOrbState = 'idle' | 'listen' | 'think';

interface VoiceOrbProps {
  state: VoiceOrbState;
  readinessLabelAr?: string;
  activeSource?: 'mic' | 'clip' | null;
  audioEnergyRef?: MutableRefObject<number>;
  disabled?: boolean;
  onClick: () => void;
}

const LABELS: Record<VoiceOrbState, string> = {
  idle: 'جاهز — اضغط لبدء التلاوة',
  listen: 'يستمع — اضغط للإيقاف',
  think: 'يعالج التلاوة',
};

/**
 * Solid opaque monochrome metallic capsule aligned strictly to the Mushaf identity:
 * - Dark mode: solid obsidian body (#0F1012) with strong sweeping liquid silver / platinum / cool-white ribbons
 * - Light mode: solid warm ivory body (#F6F3EC) with crisp sweeping charcoal / graphite / ink ribbons
 * - Zero outer glow, zero transparency bleed, zero harsh white circular spot
 * - Directly driven by real-time SDK Microphone PCM RMS energy via audioEnergyRef (0..1)
 */
export function VoiceOrb({
  state,
  readinessLabelAr,
  activeSource,
  audioEnergyRef,
  disabled,
  onClick,
}: VoiceOrbProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const ribbon1Ref = useRef<HTMLDivElement | null>(null);
  const ribbon2Ref = useRef<HTMLDivElement | null>(null);
  const crestRef = useRef<HTMLDivElement | null>(null);
  const rimCrispRef = useRef<HTMLDivElement | null>(null);
  const rimSoftRef = useRef<HTMLDivElement | null>(null);

  const stateRef = useRef<VoiceOrbState>(state);
  const sourceRef = useRef<'mic' | 'clip' | null>(activeSource ?? null);
  const smoothedRef = useRef<number>(0);
  const phaseRef = useRef<number>(0);
  const lastMsRef = useRef<number>(0);
  const rafRef = useRef<number>(0);

  stateRef.current = state;
  sourceRef.current = activeSource ?? null;

  useEffect(() => {
    if (state === 'idle') {
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      smoothedRef.current = 0;
      return;
    }

    const calm =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    lastMsRef.current = 0;

    const frame = (ms: number) => {
      const btn = buttonRef.current;
      const r1 = ribbon1Ref.current;
      const r2 = ribbon2Ref.current;
      const crest = crestRef.current;
      const rimCrisp = rimCrispRef.current;
      const rimSoft = rimSoftRef.current;

      const attr = btn?.getAttribute('data-state') as VoiceOrbState | null;
      const mode: VoiceOrbState = attr === 'listen' || attr === 'think' ? attr : stateRef.current;

      if (mode === 'idle') {
        rafRef.current = 0;
        return;
      }

      const dt = lastMsRef.current ? Math.min(0.05, (ms - lastMsRef.current) / 1000) : 0.016;
      lastMsRef.current = ms;

      const isDark = document.documentElement.classList.contains('dark');

      let target = 0.42;
      if (mode === 'listen') {
        const externalEnergy = audioEnergyRef?.current;
        if (sourceRef.current === 'mic' && typeof externalEnergy === 'number') {
          // Real live mic PCM loudness: confident brushed breath when silent (0.34), vivid full sweep on speech (1.0)
          target = Math.min(1, 0.34 + externalEnergy * 0.66);
        } else if (typeof externalEnergy === 'number' && externalEnergy > 0.02) {
          target = Math.min(1, 0.36 + externalEnergy * 0.64);
        } else {
          const t = ms / 1000;
          target = 0.56 + 0.28 * Math.sin(t * 2.5);
        }
      } else {
        const t = ms / 1000;
        target = 0.5 + 0.16 * Math.sin(t * 2.2);
      }

      // Snappy vocal attack, smooth liquid release
      const cur = smoothedRef.current;
      const rate = target > cur ? 0.38 : 0.11;
      smoothedRef.current = cur + (target - cur) * rate;
      const e = calm ? 0.68 : smoothedRef.current;

      const speed = mode === 'listen' ? 1.7 + e * 1.15 : 1.2;
      phaseRef.current += calm ? 0 : dt * speed;
      const p = phaseRef.current;

      const s1 = Math.sin(p); // -1 .. +1
      const s2 = Math.sin(p - 0.88);
      const s3 = Math.sin(p + 0.24);

      const x1Pct = 24 + s1 * 56;
      const x2Pct = 24 + s2 * 52;
      const x3Pct = 94 + s3 * 92;

      if (r1) {
        r1.style.transform = `translate3d(${x1Pct.toFixed(2)}%, 0, 0) scaleX(${(0.9 + e * 0.26).toFixed(3)})`;
        r1.style.opacity = isDark
          ? (0.44 + e * 0.42).toFixed(3)
          : (0.46 + e * 0.42).toFixed(3);
      }

      if (r2) {
        r2.style.transform = `translate3d(${x2Pct.toFixed(2)}%, 0, 0) scaleX(${(0.86 + e * 0.28).toFixed(3)})`;
        r2.style.opacity = isDark
          ? (0.28 + e * 0.44).toFixed(3)
          : (0.3 + e * 0.42).toFixed(3);
      }

      if (crest) {
        crest.style.transform = `translate3d(${x3Pct.toFixed(2)}%, 0, 0) scaleX(${(0.84 + e * 0.34).toFixed(3)})`;
        crest.style.opacity = isDark
          ? (0.24 + e * 0.46).toFixed(3)
          : (0.28 + e * 0.48).toFixed(3);
      }

      // Crisp inner border highlight locked to sweeping liquid-silver (dark) or warm charcoal-ink (light)
      const peakPct = Math.max(8, Math.min(92, Math.round(50 + 44 * s1)));
      const trailPct = Math.max(4, Math.min(96, Math.round(50 + 34 * s2)));
      const sidePct = Math.max(4, Math.min(96, peakPct + (s1 > 0 ? -16 : 16)));

      const borderStops = isDark
        ? [
            { pos: 0, col: s1 < -0.5 ? `rgba(244, 245, 247, ${(0.58 + e * 0.34).toFixed(3)})` : 'rgba(255, 255, 255, 0.14)' },
            { pos: 100, col: s1 > 0.5 ? `rgba(244, 245, 247, ${(0.58 + e * 0.34).toFixed(3)})` : 'rgba(255, 255, 255, 0.14)' },
            { pos: trailPct, col: `rgba(118, 124, 134, ${(0.34 + e * 0.38).toFixed(3)})` },
            { pos: sidePct, col: `rgba(208, 213, 221, ${(0.48 + e * 0.36).toFixed(3)})` },
            { pos: peakPct, col: `rgba(255, 255, 255, ${(0.7 + e * 0.28).toFixed(3)})` },
          ]
        : [
            { pos: 0, col: s1 < -0.5 ? `rgba(20, 20, 19, ${(0.54 + e * 0.36).toFixed(3)})` : 'rgba(20, 20, 19, 0.14)' },
            { pos: 100, col: s1 > 0.5 ? `rgba(20, 20, 19, ${(0.54 + e * 0.36).toFixed(3)})` : 'rgba(20, 20, 19, 0.14)' },
            { pos: trailPct, col: `rgba(120, 115, 106, ${(0.32 + e * 0.36).toFixed(3)})` },
            { pos: sidePct, col: `rgba(54, 51, 46, ${(0.48 + e * 0.36).toFixed(3)})` },
            { pos: peakPct, col: `rgba(18, 17, 15, ${(0.7 + e * 0.28).toFixed(3)})` },
          ];

      borderStops.sort((a, b) => a.pos - b.pos);
      const borderBg = `linear-gradient(90deg, ${borderStops.map((g) => `${g.col} ${g.pos}%`).join(', ')})`;

      if (rimCrisp) {
        rimCrisp.style.background = borderBg;
        rimCrisp.style.opacity = (0.64 + e * 0.34).toFixed(3);
      }
      if (rimSoft) {
        rimSoft.style.background = borderBg;
        rimSoft.style.opacity = (0.3 + e * 0.4).toFixed(3);
      }

      rafRef.current = window.requestAnimationFrame(frame);
    };

    rafRef.current = window.requestAnimationFrame(frame);

    return () => {
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      if (rimCrispRef.current) {
        rimCrispRef.current.style.opacity = '0';
        rimCrispRef.current.style.background = '';
      }
      if (rimSoftRef.current) {
        rimSoftRef.current.style.opacity = '0';
        rimSoftRef.current.style.background = '';
      }
    };
  }, [audioEnergyRef, state]);

  const effectiveAria =
    readinessLabelAr && state !== 'idle'
      ? `${readinessLabelAr}${state === 'listen' ? ' — اضغط للإيقاف' : ''}`
      : readinessLabelAr
        ? `${readinessLabelAr} — اضغط لبدء التلاوة`
        : LABELS[state];

  return (
    <button
      ref={buttonRef}
      type="button"
      dir="ltr"
      data-testid="voice-orb"
      data-state={state}
      disabled={disabled}
      onClick={onClick}
      aria-label={effectiveAria}
      className="voice-orb disabled:cursor-wait disabled:opacity-70"
    >
      <span className="voice-orb-aurora" aria-hidden="true">
        <div ref={ribbon1Ref} className="voice-orb-ribbon voice-orb-ribbon-primary" />
        <div ref={ribbon2Ref} className="voice-orb-ribbon voice-orb-ribbon-secondary" />
        <div ref={crestRef} className="voice-orb-ribbon voice-orb-ribbon-crest" />
        <div className="voice-orb-sheen" />
        <div ref={rimSoftRef} className="voice-orb-rim voice-orb-rim-soft" />
        <div ref={rimCrispRef} className="voice-orb-rim" />
      </span>

      <span className="voice-orb-mic" aria-hidden="true">
        <Mic className="h-[17px] w-[17px]" strokeWidth={2.1} />
      </span>

      {(state === 'listen' || state === 'think') && (
        <span
          dir="rtl"
          data-testid="voice-orb-status-label"
          className={`pointer-events-none relative z-10 inline-flex items-center justify-center rounded-full px-2.5 py-0.5 select-none whitespace-nowrap text-[11px] font-bold leading-none bg-[#FAF7F2]/88 text-[#141413] dark:bg-[#0B0C0E]/78 dark:text-[#F5F2EA] ${
            state === 'listen' ? 'ml-9 mr-2' : ''
          }`}
        >
          {readinessLabelAr ?? (state === 'listen' ? 'يستمع' : 'يعالج')}
        </span>
      )}

      <span className="voice-orb-stop" aria-hidden="true" />
    </button>
  );
}
