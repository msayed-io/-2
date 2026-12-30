import { useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import { X } from 'lucide-react';
import { RADIUS, MOTION, COLOR } from './tokens';

/** What a card can be asked to do from inside it (`Navigator.of(context).pop()`). */
export interface CorrectionSheetHandle {
  close: () => void;
}

export interface CorrectionSheetAction {
  label: string;
  testId?: string;
  /** Runs at once. What it returns runs once the card has gone (as `ModalRoute.completed`). */
  onClick: () => (() => void) | void;
}

interface CorrectionSheetProps {
  title: string;
  /** A text action shown before the close button (`AppSheetHeader.action`, e.g. «مسح»). */
  action?: CorrectionSheetAction;
  onClose: () => void;
  /** `AppBottomSheet.maxHeightFactor`: 0.9 for the lists, 0.82 for the notes. */
  maxHeightFactor?: number;
  testId: string;
  ref?: Ref<CorrectionSheetHandle>;
  children: ReactNode;
}

/** How far the handle must be pulled before the card is let go. */
const DISMISS_DRAG_PX = 120;

/**
 * A card that drops from the bottom with a drag handle (`AppBottomSheet` + `AppSheetHeader` of
 * Natlu `lib/ui/widgets/dialogs/dialog_base.dart`): handle 38×4, title at the start, round close
 * button at the end, RTL. It enters in 280 ms and leaves in 190 ms with the original curve.
 */
export function CorrectionSheet({ title, action, onClose, maxHeightFactor = 0.9, testId, ref, children }: CorrectionSheetProps) {
  const [leaving, setLeaving] = useState(false);
  const [drag, setDrag] = useState(0);
  const startY = useRef<number | null>(null);

  const close = useCallback(() => {
    setLeaving(true);
    window.setTimeout(onClose, MOTION.sheetOut);
  }, [onClose]);

  useImperativeHandle(ref, () => ({ close }), [close]);

  /** The action closes the card too; what it returned waits until the card is gone. */
  const runAction = useCallback(() => {
    const after = action?.onClick();
    setLeaving(true);
    window.setTimeout(() => {
      onClose();
      after?.();
    }, MOTION.sheetOut);
  }, [action, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !leaving) close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close, leaving]);

  return (
    <div className="fixed inset-0 z-50" data-testid={`${testId}-layer`}>
      <div
        className="absolute inset-0 bg-black/60"
        style={{ opacity: leaving ? 0 : 1, transition: `opacity ${leaving ? MOTION.sheetOut : MOTION.sheetIn}ms ${MOTION.curve}` }}
        onClick={close}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        dir="rtl"
        data-testid={testId}
        className="absolute inset-x-0 bottom-0 mx-auto flex w-full max-w-[560px] flex-col overflow-hidden text-white"
        style={{
          maxHeight: `${Math.round(maxHeightFactor * 100)}dvh`,
          backgroundColor: COLOR.sheet,
          borderTopLeftRadius: RADIUS.sheet,
          borderTopRightRadius: RADIUS.sheet,
          boxShadow: '0 -12px 40px rgba(0, 0, 0, 0.55)',
          transform: leaving ? 'translateY(100%)' : `translateY(${drag}px)`,
          transition: drag > 0 ? 'none' : `transform ${leaving ? MOTION.sheetOut : MOTION.sheetIn}ms ${MOTION.curve}`,
        }}
      >
        <div
          className="flex w-full touch-none justify-center pt-3 pb-1"
          onPointerDown={(e) => {
            startY.current = e.clientY;
          }}
          onPointerMove={(e) => {
            if (startY.current === null) return;
            setDrag(Math.max(0, e.clientY - startY.current));
          }}
          onPointerUp={() => {
            startY.current = null;
            if (drag >= DISMISS_DRAG_PX) close();
            else setDrag(0);
          }}
          onPointerCancel={() => {
            startY.current = null;
            setDrag(0);
          }}
        >
          <div className="h-1 w-[38px] rounded-full bg-white/25" />
        </div>
        <div className="flex items-center gap-3 px-4 pb-2">
          <h2 className="flex-1 text-[21px] font-semibold leading-tight">{title}</h2>
          {action && (
            <button
              type="button"
              onClick={runAction}
              data-testid={action.testId}
              className="rounded-full px-3 py-2 text-[14px] font-semibold transition-colors hover:bg-white/10"
              style={{ color: COLOR.textSecondary, marginInlineEnd: 8 }}
            >
              {action.label}
            </button>
          )}
          <button
            type="button"
            onClick={close}
            aria-label="إغلاق"
            data-testid={`${testId}-close`}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 transition-colors hover:bg-white/20"
            style={{ boxShadow: `inset 0 0 0 1px ${COLOR.line}` }}
          >
            <X className="h-4 w-4" strokeWidth={2.4} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-testid={`${testId}-content`}>
          {children}
        </div>
      </div>
    </div>
  );
}
