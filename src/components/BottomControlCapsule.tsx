import type { MutableRefObject } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { EngineReadinessPhase } from '../ui/recitationShell';
import { VoiceOrb, type VoiceOrbState } from './VoiceOrb';
import {
  MaterialMenuBookIcon,
  MaterialMicIcon,
  MaterialTuneIcon,
} from './MaterialIcons';

interface BottomControlCapsuleProps {
  orbState: VoiceOrbState;
  readinessPhase: EngineReadinessPhase;
  readinessLabelAr: string;
  activeSource?: 'mic' | 'clip' | null;
  audioEnergyRef?: MutableRefObject<number>;
  disabled?: boolean;
  /** A recitation press is queued until the engine is ready: the button waits quietly, no text. */
  startPending?: boolean;
  /** First-ever download only: a quiet ring around the microphone icon (0–100), no text. */
  downloadPercent?: number | null;
  hifdhMode?: boolean;
  onToggleHifdh?: () => void;
  onOrbClick: () => void;
  onOpenSurahs: () => void;
  onOpenSettings: () => void;
}

const RING_CIRCUMFERENCE = 2 * Math.PI * 14.5;

/** Quiet one-time download indicator: a thin ring around the microphone icon, no words. */
function DownloadRing({ percent }: { percent: number }) {
  return (
    <svg
      aria-hidden="true"
      data-testid="engine-download-ring"
      data-percent={Math.round(percent)}
      className="pointer-events-none absolute -inset-[5px] -rotate-90"
      viewBox="0 0 32 32"
    >
      <circle cx="16" cy="16" r="14.5" fill="none" stroke="rgba(255, 255, 255, 0.18)" strokeWidth="1.5" />
      <circle
        cx="16"
        cy="16"
        r="14.5"
        fill="none"
        stroke="rgba(255, 255, 255, 0.9)"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeDasharray={`${(percent / 100) * RING_CIRCUMFERENCE} ${RING_CIRCUMFERENCE}`}
        style={{ transition: 'stroke-dasharray 300ms linear' }}
      />
    </svg>
  );
}

/**
 * Bottom control bar matching the Madinah Mushaf OLED identity:
 * - Idle state: exact reference geometry (45x45 circle + 8px gap + 193x45 action capsule)
 * - Active state (listen / think): smoothly transitions to the signature solo liquid-silver
 *   <VoiceOrb /> capsule of the official quran_tarteel engine.
 * - The 45x45 circle is the Hifdh «hide words» switch.
 * - The engine warms up silently: the bar never shows a «preparing» message. A press made before
 *   the engine is ready is kept and the button waits quietly; the one-time first download shows as
 *   a thin ring around the microphone icon, without words.
 */
export function BottomControlCapsule({
  orbState,
  readinessPhase,
  readinessLabelAr,
  activeSource,
  audioEnergyRef,
  disabled,
  startPending = false,
  downloadPercent = null,
  hifdhMode = false,
  onToggleHifdh,
  onOrbClick,
  onOpenSurahs,
  onOpenSettings,
}: BottomControlCapsuleProps) {
  const isActive = orbState === 'listen' || orbState === 'think';
  const percent = downloadPercent === null ? null : Math.max(0, Math.min(100, downloadPercent));
  const waiting = startPending || percent !== null;

  return (
    <div
      dir="ltr"
      className="pointer-events-none fixed inset-x-0 z-40 flex flex-col items-center justify-end"
      style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 22px)' }}
    >
      {isActive ? (
        <div
          data-testid="bottom-control-capsule"
          data-listening={orbState === 'listen' ? 'true' : 'false'}
          data-shell-state={readinessPhase}
          className="solo-capsule-enter pointer-events-auto flex items-center justify-center"
        >
          <VoiceOrb
            state={orbState}
            readinessLabelAr={readinessLabelAr}
            activeSource={activeSource}
            audioEnergyRef={audioEnergyRef}
            disabled={disabled}
            onClick={onOrbClick}
          />
        </div>
      ) : (
        <div
          data-testid="bottom-control-capsule"
          data-listening="false"
          data-shell-state={readinessPhase}
          className="pointer-events-auto flex items-center"
          style={{ gap: '8px' }}
        >
          {/* 45x45 circle: Hifdh mode (hide the words) */}
          <button
            type="button"
            aria-pressed={hifdhMode}
            aria-label={hifdhMode ? 'إيقاف إخفاء الكلمات' : 'إخفاء الكلمات (وضع التسميع والحفظ)'}
            data-testid="bottom-hifdh-btn"
            onClick={onToggleHifdh}
            className={`inline-flex h-[45px] w-[45px] shrink-0 cursor-pointer items-center justify-center rounded-full text-white transition-colors focus-visible:outline-1 focus-visible:outline-white/70 ${
              hifdhMode ? 'bg-white text-black' : 'bg-[#161616] hover:bg-[#242424]'
            }`}
          >
            {hifdhMode ? <EyeOff className="h-[20px] w-[20px]" /> : <Eye className="h-[20px] w-[20px]" />}
          </button>

          {/* Main 193x45 Action Capsule (left-to-right: Mushaf, Settings, Mic + «تلاوة») */}
          <nav
            dir="ltr"
            aria-label="شريط التحكم السفلي"
            className="inline-flex h-[45px] w-[193px] shrink-0 items-center justify-between rounded-full bg-[#161616] px-1 text-white"
          >
            <button
              type="button"
              onClick={onOpenSurahs}
              aria-label="المصحف — فهرس السور"
              data-testid="bottom-mushaf-btn"
              className="inline-flex h-[44px] w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-full text-white transition-opacity hover:opacity-80 focus-visible:outline-1 focus-visible:outline-white/70"
            >
              <MaterialMenuBookIcon size={22} />
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="الإعدادات"
              data-testid="bottom-settings-btn"
              className="inline-flex h-[44px] w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-full text-white transition-opacity hover:opacity-80 focus-visible:outline-1 focus-visible:outline-white/70"
            >
              <MaterialTuneIcon size={22} />
            </button>

            <button
              type="button"
              onClick={onOrbClick}
              disabled={disabled}
              data-testid="voice-orb"
              data-state="idle"
              data-engine-ready={readinessPhase === 'ready' ? 'true' : 'false'}
              data-pending={startPending ? 'true' : 'false'}
              data-downloading={percent === null ? 'false' : 'true'}
              aria-busy={waiting || undefined}
              aria-label={
                readinessPhase === 'ready'
                  ? startPending
                    ? 'تلاوة — اضغط لإلغاء البدء'
                    : 'تلاوة — اضغط لبدء التلاوة'
                  : waiting
                    ? 'تلاوة — سيبدأ تلقائياً، اضغط للإلغاء'
                    : `تلاوة — ${readinessLabelAr} (اضغط للتفاصيل)`
              }
              className="inline-flex h-[44px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full px-2 text-white transition-opacity hover:opacity-80 focus-visible:outline-1 focus-visible:outline-white/70 disabled:cursor-wait disabled:opacity-60"
            >
              <span className={`relative inline-flex h-[21px] w-[21px] items-center justify-center ${startPending ? 'animate-pulse' : ''}`}>
                <MaterialMicIcon size={21} />
                {percent !== null && (
                  <DownloadRing percent={percent} />
                )}
              </span>
              <span dir="rtl" className="whitespace-nowrap text-[14px] font-semibold leading-none">
                تلاوة
              </span>
            </button>
          </nav>
        </div>
      )}
    </div>
  );
}
