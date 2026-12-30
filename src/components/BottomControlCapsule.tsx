import type { MutableRefObject } from 'react';
import { Eye, EyeOff, MicVocal } from 'lucide-react';
import { toArabicDigits } from '../correction/quranCoordinate';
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
  /** Shown with the listening capsule only (Natlu `BottomActionBar`, recitation mode, mic_bar.dart:241‑273). */
  onOpenTajweed?: () => void;
  onOpenMistakes?: () => void;
  tajweedOn?: boolean;
  mistakeCount?: number;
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
  onOpenTajweed,
  onOpenMistakes,
  tajweedOn = false,
  mistakeCount = 0,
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
          {/* While the capsule is there, the tools stand beside it as in Natlu's bar (mic_bar.dart:213‑273):
              the microphone at the end of the row, then «التجويد», then «الأخطاء» in the reading direction.
              A switched-on tool is filled; the count follows the mistakes, never the other way round. */}
          <div dir="rtl" className="pointer-events-auto me-1.5 flex items-center gap-1.5" data-testid="recitation-tools">
            <button
              type="button"
              aria-pressed={tajweedOn}
              aria-label="أحكام التجويد"
              title="أحكام التجويد"
              data-testid="dock-tajweed"
              data-active={tajweedOn ? 'true' : 'false'}
              onClick={onOpenTajweed}
              className={`inline-flex h-[45px] w-[45px] shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors focus-visible:outline-1 focus-visible:outline-white/70 ${
                tajweedOn ? 'bg-white text-black' : 'bg-[#161616] text-white hover:bg-[#242424]'
              }`}
            >
              <MicVocal className="h-[21px] w-[21px]" strokeWidth={tajweedOn ? 2.4 : 1.75} />
            </button>
            <button
              type="button"
              aria-label="الأخطاء"
              data-testid="dock-mistakes"
              onClick={onOpenMistakes}
              className="inline-flex h-[45px] shrink-0 cursor-pointer items-center gap-2 rounded-full bg-[#161616] px-4 text-white transition-colors hover:bg-[#242424] focus-visible:outline-1 focus-visible:outline-white/70"
            >
              <span dir="rtl" className="whitespace-nowrap text-[13.5px] font-semibold leading-none">الأخطاء</span>
              {mistakeCount > 0 && (
                <span
                  dir="rtl"
                  data-testid="dock-mistakes-count"
                  className="rounded-full px-[7px] py-[3px] text-[12.5px] font-semibold leading-none"
                  style={{ backgroundColor: 'rgba(252, 165, 165, 0.20)', color: '#FCA5A5' }}
                >
                  {toArabicDigits(mistakeCount)}
                </span>
              )}
            </button>
          </div>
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
