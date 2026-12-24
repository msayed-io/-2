import type { MutableRefObject } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, Eye, EyeOff, SlidersHorizontal } from 'lucide-react';
import type { EngineReadinessPhase } from '../engine/sessionConfig';
import { VoiceOrb, type VoiceOrbState } from './VoiceOrb';

interface BottomControlCapsuleProps {
  orbState: VoiceOrbState;
  readinessPhase: EngineReadinessPhase;
  readinessLabelAr: string;
  activeSource: 'mic' | 'clip' | null;
  audioEnergyRef?: MutableRefObject<number>;
  disabled?: boolean;
  hifdhMode: boolean;
  canPrevAyah: boolean;
  canNextAyah: boolean;
  onOrbClick: () => void;
  onToggleHifdh: () => void;
  onPrevAyah: () => void;
  onNextAyah: () => void;
  onOpenSurahs: () => void;
  onOpenSettings: () => void;
}

const DOT_TONES: Record<EngineReadinessPhase, string> = {
  ready: 'bg-[#10B981]',
  listening: 'bg-[#10B981] animate-pulse',
  processing: 'bg-[#F59E0B] animate-pulse',
  loading: 'bg-[#9CA3AF] animate-pulse',
  error: 'bg-[#EF4444]',
};

/**
 * Sleek classic rounded bottom capsule bar (solid matte charcoal/ivory without glassmorphism/glow
 * on the outer bar) housing the exact VoiceOrb, clear readiness state (جاهز / يستمع / يعالج),
 * and an icon-only Eye/EyeOff Hifdh toggle beside it.
 */
export function BottomControlCapsule({
  orbState,
  readinessPhase,
  readinessLabelAr,
  activeSource,
  audioEnergyRef,
  disabled,
  hifdhMode,
  canPrevAyah,
  canNextAyah,
  onOrbClick,
  onToggleHifdh,
  onPrevAyah,
  onNextAyah,
  onOpenSurahs,
  onOpenSettings,
}: BottomControlCapsuleProps) {
  const isListening = orbState === 'listen';

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col items-center gap-1.5 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      {isListening ? (
        <div
          aria-label={readinessLabelAr}
          data-testid="bottom-control-capsule"
          data-listening="true"
          data-engine-state={readinessPhase}
          className="solo-capsule-enter pointer-events-auto inline-flex items-center justify-center"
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
        <nav
          aria-label="شريط التحكم السفلي"
          data-testid="bottom-control-capsule"
          data-listening="false"
          data-engine-state={readinessPhase}
          className="pointer-events-auto inline-flex max-w-full items-center gap-2 rounded-full border border-black/10 bg-[#FAF7F2] px-2.5 py-2 shadow-[0_10px_28px_rgba(0,0,0,0.12)] dark:border-white/12 dark:bg-[#141416] dark:shadow-[0_14px_34px_rgba(0,0,0,0.55)]"
        >
          {/* Surah Index */}
          <button
            type="button"
            onClick={onOpenSurahs}
            aria-label="فهرس السور"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#4A463E] transition-colors hover:bg-black/6 hover:text-[#141413] dark:text-white/70 dark:hover:bg-white/10 dark:hover:text-white"
          >
            <BookOpen className="h-[18px] w-[18px]" />
          </button>

          {/* Previous Ayah */}
          <button
            type="button"
            disabled={!canPrevAyah}
            onClick={onPrevAyah}
            aria-label="الآية السابقة"
            className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#4A463E] transition-colors hover:bg-black/6 hover:text-[#141413] disabled:opacity-30 sm:inline-flex dark:text-white/70 dark:hover:bg-white/10 dark:hover:text-white"
          >
            <ChevronRight className="h-[18px] w-[18px]" />
          </button>

          {/* Compact Readiness Status Tag when idle (hidden during think/listen where VoiceOrb shows it directly) */}
          {orbState === 'idle' && (
            <div
              data-testid="capsule-readiness"
              className="hidden shrink-0 items-center gap-1.5 px-1.5 text-[11px] font-medium text-[#4A463E] sm:inline-flex dark:text-white/70"
            >
              <span className={`h-1.5 w-1.5 rounded-full ${DOT_TONES[readinessPhase]}`} aria-hidden="true" />
              <span>{readinessLabelAr}</span>
            </div>
          )}

          {/* Clean Mic Trigger / Think Capsule */}
          <div className="shrink-0">
            <VoiceOrb
              state={orbState}
              readinessLabelAr={readinessLabelAr}
              activeSource={activeSource}
              audioEnergyRef={audioEnergyRef}
              disabled={disabled}
              onClick={onOrbClick}
            />
          </div>

          {/* Icon-Only Hifdh / Memorization Toggle directly beside the mic orb (zero text label) */}
          <button
            type="button"
            data-testid="hifdh-toggle"
            aria-pressed={hifdhMode}
            aria-label={hifdhMode ? 'إظهار الكلمات (إيقاف وضع التسميع)' : 'إخفاء الكلمات (وضع التسميع والحفظ)'}
            onClick={onToggleHifdh}
            className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2DD4BF] ${
              hifdhMode
                ? 'bg-[#1C1917] text-[#F5F2EA] dark:bg-white dark:text-[#141416]'
                : 'bg-black/5 text-[#4A463E] hover:bg-black/10 hover:text-[#141413] dark:bg-white/8 dark:text-white/75 dark:hover:bg-white/14 dark:hover:text-white'
            }`}
          >
            {hifdhMode ? <EyeOff className="h-[18px] w-[18px]" /> : <Eye className="h-[18px] w-[18px]" />}
          </button>

          {/* Next Ayah */}
          <button
            type="button"
            disabled={!canNextAyah}
            onClick={onNextAyah}
            aria-label="الآية التالية"
            className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#4A463E] transition-colors hover:bg-black/6 hover:text-[#141413] disabled:opacity-30 sm:inline-flex dark:text-white/70 dark:hover:bg-white/10 dark:hover:text-white"
          >
            <ChevronLeft className="h-[18px] w-[18px]" />
          </button>

          {/* Settings / Tajweed / Diagnostics Drawer */}
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="الإعدادات والتشخيص"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#4A463E] transition-colors hover:bg-black/6 hover:text-[#141413] dark:text-white/70 dark:hover:bg-white/10 dark:hover:text-white"
          >
            <SlidersHorizontal className="h-[18px] w-[18px]" />
          </button>
        </nav>
      )}
    </div>
  );
}
