import type { MutableRefObject } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { EngineReadinessPhase, ModelDownloadInfo } from '../ui/recitationShell';
import { toArabicIndic } from '../ui/recitationShell';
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
  /** Model download state of the official engine (progress bar shown while downloading). */
  modelDownload?: ModelDownloadInfo;
  hifdhMode?: boolean;
  onToggleHifdh?: () => void;
  onOrbClick: () => void;
  onOpenSurahs: () => void;
  onOpenSettings: () => void;
}

/**
 * Bottom control bar matching the Madinah Mushaf OLED identity:
 * - Idle state: exact reference geometry (45x45 circle + 8px gap + 193x45 action capsule)
 * - Active state (listen / think): smoothly transitions to the signature solo liquid-silver
 *   <VoiceOrb /> capsule of the official quran_tarteel engine.
 * - The 45x45 circle is the Hifdh «hide words» switch; the first-time model download of the
 *   engine shows as a thin progress bar under the capsule.
 */
export function BottomControlCapsule({
  orbState,
  readinessPhase,
  readinessLabelAr,
  activeSource,
  audioEnergyRef,
  disabled,
  modelDownload,
  hifdhMode = false,
  onToggleHifdh,
  onOrbClick,
  onOpenSurahs,
  onOpenSettings,
}: BottomControlCapsuleProps) {
  const isActive = orbState === 'listen' || orbState === 'think';
  const showProgress =
    modelDownload !== undefined &&
    (modelDownload.state === 'downloading' || modelDownload.state === 'needs_download') &&
    readinessPhase === 'loading_model';
  const percent = Math.max(0, Math.min(100, modelDownload?.percent ?? 0));

  return (
    <div
      dir="ltr"
      className="pointer-events-none fixed inset-x-0 z-40 flex flex-col items-center justify-end"
      style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 22px)' }}
    >
      {showProgress && (
        <div
          role="status"
          aria-live="polite"
          data-testid="engine-model-progress"
          className="pointer-events-auto mb-2 flex w-[246px] max-w-[calc(100vw-30px)] flex-col items-center gap-1"
        >
          <div className="h-[3px] w-full overflow-hidden rounded-full bg-[#161616]">
            <div
              className="h-full rounded-full bg-white/80 transition-[width] duration-300"
              style={{ width: `${percent}%` }}
            />
          </div>
          <span dir="rtl" className="text-[10px] leading-none text-[#BCBCBC]">
            {modelDownload?.state === 'downloading'
              ? `تنزيل نموذج التقييم ${toArabicIndic(percent)}٪`
              : 'تجهيز نموذج التقييم…'}
          </span>
        </div>
      )}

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
              aria-label={
                readinessPhase === 'ready'
                  ? 'تلاوة — اضغط لبدء التلاوة'
                  : `تلاوة — ${readinessLabelAr} (اضغط للتفاصيل)`
              }
              className="inline-flex h-[44px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full px-2 text-white transition-opacity hover:opacity-80 focus-visible:outline-1 focus-visible:outline-white/70 disabled:cursor-wait disabled:opacity-60"
            >
              <MaterialMicIcon size={21} />
              <span dir="rtl" className="whitespace-nowrap text-[14px] font-semibold leading-none">
                {readinessPhase === 'ready' || readinessPhase === 'error' || readinessPhase === 'unsupported'
                  ? 'تلاوة'
                  : readinessPhase === 'loading_model' || readinessPhase === 'booting'
                    ? 'جارٍ التجهيز'
                    : 'تلاوة'}
              </span>
            </button>
          </nav>
        </div>
      )}
    </div>
  );
}
