/**
 * Port of the Flutter foundation notifiers the ported Natlu classes rely on
 * (`ValueNotifier<T>` / `ChangeNotifier` from package:flutter/foundation.dart).
 * Listeners are synchronous, as in Flutter; a listener that throws must not break the others.
 */
export type Listener = () => void;

export class ChangeNotifier {
  private readonly listeners = new Set<Listener>();

  addListener(listener: Listener): void {
    this.listeners.add(listener);
  }

  removeListener(listener: Listener): void {
    this.listeners.delete(listener);
  }

  /** Tells every listener, in insertion order. */
  protected notifyListeners(): void {
    for (const listener of Array.from(this.listeners)) {
      try {
        listener();
      } catch (err) {
        console.warn('[correction] listener failed', err);
      }
    }
  }
}

export class ValueNotifier<T> extends ChangeNotifier {
  constructor(protected current: T) {
    super();
  }

  get value(): T {
    return this.current;
  }

  set value(next: T) {
    if (Object.is(next, this.current)) return;
    this.current = next;
    this.notifyListeners();
  }
}
