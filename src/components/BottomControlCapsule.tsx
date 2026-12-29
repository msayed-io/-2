import type { MutableRefObject } from 'react';
import type { EngineReadinessPhase } from '../ui/recitationShell';
import { VoiceOrb, type VoiceOrbState } from './VoiceOrb';
import {
  MaterialHomeIcon,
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
  onOrbClick: () => void;
  onOpenSurahs: () => void;
  onOpenSettings: () => void;
}

/**
 * Bottom control bar matching the Madinah Mushaf OLED identity:
 * - Idle state: exact reference geometry (45x45 inert Home circle + 8px gap + 193x45 action capsule)
 * - Active state (listen / think): smoothly transitions to the signature solo liquid-silver
 *   <VoiceOrb /> capsule ready for the future recitation package.
 */
export function BottomControlCapsule({
  orbState,
  readinessPhase,
  readinessLabelAr,
  activeSource,
  audioEnergyRef,
  disabled,
  onOrbClick,
  onOpenSurahs,
  onOpenSettings,
}: BottomControlCapsuleProps) {
  const isActive = orbState === 'listen' || orbState === 'think';

  return (
    <div
      dir="ltr"
      className="pointer-events-none fixed inset-x-0 z-40 flex items-center justify-center"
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
          {/* Standalone 45x45 Home Circle (no separate Home view exists in this app) */}
          <button
            type="button"
            aria-label="الرئيسية (غير متاحة — لا توجد صفحة رئيسية منفصلة)"
            aria-disabled="true"
            data-testid="bottom-home-btn"
            className="inline-flex h-[45px] w-[45px] shrink-0 items-center justify-center rounded-full bg-[#161616] text-white"
          >
            <MaterialHomeIcon size={22} />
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
              aria-label="تلاوة — اضغط لبدء التلاوة"
              className="inline-flex h-[44px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full px-2 text-white transition-opacity hover:opacity-80 focus-visible:outline-1 focus-visible:outline-white/70 disabled:cursor-wait disabled:opacity-60"
            >
              <MaterialMicIcon size={21} />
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
