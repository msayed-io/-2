import { useState } from 'react';
import { Check } from 'lucide-react';
import { CorrectionSheet } from './CorrectionSheet';
import { AR } from '../../correction/l10nAr';
import {
  type MatchingStrictness,
  type RecitationSettings,
  type TajweedConfig,
} from '../../correction/recitationSettings';
import { COLOR, MOTION, PRIMARY_TINT, mutedAlpha } from './tokens';

interface TajweedRulesSheetProps {
  settings: RecitationSettings;
  /** `TarteelRecitationEngine.canCheckQalqalah`: the loaded model has a calibration for it. */
  canCheckQalqalah: boolean;
  onClose: () => void;
}

/** `_Rule` (tajweed_rules_dialog.dart:12‑19) */
interface Rule {
  key: keyof TajweedConfig;
  /** The letter or mark the rule is about. */
  sign: string;
  name: string;
  supportedOnFallback: boolean;
}

/** `_rules` (tajweed_rules_dialog.dart:48‑85) */
const RULES: Rule[] = [
  { key: 'checkTashkeel', sign: 'بَ', name: AR.ruleTashkeel, supportedOnFallback: false },
  { key: 'checkMadd', sign: 'آ', name: AR.ruleMadd, supportedOnFallback: true },
  { key: 'checkShaddah', sign: 'بّ', name: AR.ruleShaddah, supportedOnFallback: true },
  { key: 'checkGhunnah', sign: 'ن', name: AR.ruleGhunnah, supportedOnFallback: true },
  { key: 'checkLetterSwap', sign: 'ض', name: AR.ruleLetters, supportedOnFallback: true },
  { key: 'checkQalqalah', sign: 'ق', name: AR.ruleQalqalah, supportedOnFallback: false },
];

/**
 * Port of Natlu `TajweedRulesDialog` (`lib/ui/widgets/dialogs/tajweed_rules_dialog.dart`,
 * commit 95702d4, lines 41‑321): the «تصحيح التلاوة» card. Nothing is applied before it is saved.
 * This application always runs the Primary engine, so the choices are those of the non‑fallback branch.
 */
export function TajweedRulesSheet({ settings, canCheckQalqalah, onClose }: TajweedRulesSheetProps) {
  const [isOn, setIsOn] = useState(() => settings.isTajweedMode);
  const [config, setConfig] = useState<TajweedConfig>(() => settings.tajweedConfig);
  const [strictness, setStrictness] = useState<MatchingStrictness>(() => settings.matchingStrictness);
  const [hasTeacher, setHasTeacher] = useState(() => settings.isTeacherOn);

  /** `_visibleRulesFor(false)` (tajweed_rules_dialog.dart:97‑104) */
  const rules = RULES.filter((rule) => rule.key !== 'checkQalqalah' || canCheckQalqalah);

  /** tajweed_rules_dialog.dart:106‑113 */
  const isChecked = (key: keyof TajweedConfig): boolean => config[key];

  /** `_check` (tajweed_rules_dialog.dart:115‑122) */
  const check = (key: keyof TajweedConfig, on: boolean) => setConfig((c) => ({ ...c, [key]: on }));

  /** `_setTajweed` (tajweed_rules_dialog.dart:126‑129): the teacher comes and goes with tajweed. */
  const setTajweed = (on: boolean) => {
    if (on !== isOn) setHasTeacher(on);
    setIsOn(on);
  };

  /** `_toggle` (tajweed_rules_dialog.dart:132‑135): a tap on a rule turns tajweed on too. */
  const toggle = (key: keyof TajweedConfig, visible: Rule[]) => {
    const next: TajweedConfig = { ...config, [key]: !isOn || !config[key] };
    setConfig(next);
    setTajweed(visible.some((r) => next[r.key]));
  };

  /** `_switch` (tajweed_rules_dialog.dart:139‑145) */
  const switchTajweed = (on: boolean, visible: Rule[]) => {
    setTajweed(on);
    if (!on || visible.some((r) => isChecked(r.key))) return;
    for (const rule of visible) check(rule.key, rule.key !== 'checkQalqalah');
  };

  /** `_save` (tajweed_rules_dialog.dart:153‑160) */
  const save = () => {
    settings.setTajweedConfig(config);
    settings.setMatchingStrictness(strictness);
    settings.setTeacher(hasTeacher);
    settings.setMode(isOn ? 'tajweed' : 'wordChecker');
    onClose();
  };

  /** `_choice` (tajweed_rules_dialog.dart:164‑210) */
  const choice = (title: string, labels: string[], hints: string[], selected: number, onSelected: (i: number) => void) => (
    <div className="px-6">
      <div className="flex items-center">
        <div className="flex-[5] text-[15px] font-semibold leading-snug">{title}</div>
        <div className="w-3 shrink-0" />
        <div
          className="flex h-[38px] flex-[6] items-center rounded-[12px] p-[3px]"
          style={{ backgroundColor: COLOR.quiet }}
          role="radiogroup"
          aria-label={title}
        >
          {labels.map((label, i) => (
            <button
              key={label}
              type="button"
              role="radio"
              aria-checked={i === selected}
              onClick={() => onSelected(i)}
              className="flex h-full flex-1 items-center justify-center rounded-[9px] text-[13.5px] font-semibold"
              style={{
                backgroundColor: i === selected ? 'rgba(255, 255, 255, 0.18)' : 'transparent',
                color: i === selected ? COLOR.text : COLOR.textSecondary,
                transition: `background-color ${MOTION.normal}ms ${MOTION.curve}, color ${MOTION.fast}ms ${MOTION.curve}`,
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-1.5 min-h-[18px] text-[12.5px] leading-snug" style={{ color: COLOR.textSecondary }}>
        {hints[selected]}
      </div>
    </div>
  );

  const onOff = (
    <button
      type="button"
      role="switch"
      aria-checked={isOn}
      aria-label={AR.tajweedTitle}
      data-testid="tajweed-switch"
      onClick={() => switchTajweed(!isOn, rules)}
      className="relative h-7 w-12 shrink-0 rounded-full transition-colors"
      style={{ backgroundColor: isOn ? 'rgba(255, 255, 255, 0.9)' : 'rgba(255, 255, 255, 0.18)' }}
    >
      <span
        className="absolute top-1 h-5 w-5 rounded-full"
        style={{
          backgroundColor: isOn ? '#141413' : '#FFFFFF',
          insetInlineStart: isOn ? 22 : 4,
          transition: `inset-inline-start ${MOTION.normal}ms ${MOTION.curve}`,
        }}
      />
    </button>
  );

  return (
    <CorrectionSheet title={AR.checkTitle} onClose={onClose} testId="tajweed-sheet">
      <div className="flex flex-col pb-3">
        {choice(
          AR.strictnessTitle,
          [AR.strictnessGeneral, AR.strictnessStrict],
          [AR.strictnessGeneralHint, AR.strictnessStrictHint],
          strictness === 'strict' ? 1 : 0,
          (i) => setStrictness(i === 1 ? 'strict' : 'general'),
        )}
        <div className="h-2.5" />
        {choice(
          AR.onMistakeTitle,
          [AR.onMistakeGoOn, AR.onMistakeRepeat],
          [AR.onMistakeGoOnHint, AR.onMistakeRepeatHint],
          hasTeacher ? 1 : 0,
          (i) => setHasTeacher(i === 1),
        )}
        <div className="h-2.5" />
        <div className="mx-6 h-px" style={{ backgroundColor: COLOR.line }} />
        <div className="mt-1.5 flex items-center pe-5 ps-6">
          <div className="flex-1 text-[15px] font-semibold leading-snug">{AR.tajweedTitle}</div>
          {onOff}
        </div>
        <div className="mt-0.5 flex flex-col" style={{ opacity: isOn ? 1 : 0.5, transition: `opacity ${MOTION.fast}ms ${MOTION.curve}` }}>
          {rules.map((rule) => {
            const checked = isChecked(rule.key);
            return (
              <button
                key={rule.key}
                type="button"
                role="checkbox"
                aria-checked={checked}
                data-testid={`tajweed-rule-${rule.key}`}
                onClick={() => toggle(rule.key, rules)}
                className="flex min-h-10 w-full cursor-pointer items-center py-[3px] px-6 text-start"
              >
                <span
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px]"
                  style={{
                    backgroundColor: checked ? COLOR.primary : 'transparent',
                    border: `1.8px solid ${checked ? COLOR.primary : mutedAlpha(0.6)}`,
                  }}
                >
                  {checked && <Check className="h-[17px] w-[17px] text-black" strokeWidth={2.6} />}
                </span>
                <span className="w-3.5 shrink-0" />
                <span className="flex-1">
                  <span className="block text-[14.5px] leading-[1.3]">{rule.name}</span>
                  {rule.key === 'checkQalqalah' && (
                    <span className="block text-[11.5px] leading-[1.3]" style={{ color: COLOR.warning }}>
                      {AR.ruleQalqalahNotice}
                    </span>
                  )}
                </span>
                <span className="w-2 shrink-0" />
                <span
                  className="w-7 text-center text-[19px] font-bold leading-[1.5]"
                  style={{ color: checked ? COLOR.primary : COLOR.textSecondary }}
                >
                  {rule.sign}
                </span>
              </button>
            );
          })}
        </div>
        <div className="mt-4 flex items-center gap-3 px-6 pb-2">
          <button
            type="button"
            onClick={save}
            data-testid="tajweed-save"
            className="h-11 flex-1 rounded-[14px] bg-white text-[14px] font-bold text-black transition-opacity hover:opacity-90"
          >
            {AR.save}
          </button>
          <button
            type="button"
            onClick={onClose}
            data-testid="tajweed-cancel"
            className="h-11 flex-1 rounded-[14px] text-[14px] font-bold text-white"
            style={{ backgroundColor: PRIMARY_TINT }}
          >
            {AR.cancel}
          </button>
        </div>
      </div>
    </CorrectionSheet>
  );
}
