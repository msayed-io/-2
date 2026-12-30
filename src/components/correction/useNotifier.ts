import { useEffect, useReducer, useSyncExternalStore } from 'react';
import type { ChangeNotifier, ValueNotifier } from '../../correction/notifier';

/** `ListenableBuilder(listenable: notifier)` (mistake_log_sheet.dart:88‑91): redraws on every change. */
export function useNotifier(notifier: ChangeNotifier): void {
  const [, redraw] = useReducer((times: number) => times + 1, 0);
  useEffect(() => {
    notifier.addListener(redraw);
    return () => notifier.removeListener(redraw);
  }, [notifier]);
}

/** `ValueListenableBuilder(valueListenable: notifier)`: its value, redrawn whenever it changes. */
export function useValue<T>(notifier: ValueNotifier<T>): T {
  return useSyncExternalStore(
    (onChange) => {
      notifier.addListener(onChange);
      return () => notifier.removeListener(onChange);
    },
    () => notifier.value,
    () => notifier.value,
  );
}
