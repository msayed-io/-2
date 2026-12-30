/**
 * Take guard — application-side handling of one defect in the shipped bridge core, without
 * touching any package file.
 *
 * `engine_api.dart` (quran_tarteel_bridge_core, shared by the Web and Android builds), command
 * `startListen` for a tracking take:
 *
 *   325  _session = session;                          // microphone session is open from here on
 *   326  _sessionEvents = session.events.listen(...)  // takes the only subscription
 *   ...
 *   367  await binder.attach(session);                // TajweedSessionBinder.attach then runs
 *                                                     // `_eventSub = session.events.listen(...)`
 *                                                     // (quran_tarteel 2.1.0, quran_tarteel.dart:95)
 *
 * `TajweedSession.events` is a single-subscription `BoundedStream` (quranlab_tajweedformer 4.2.2,
 * bridge.dart:236-250), so the binder's subscription throws `Bad state: Stream has already been
 * listened to.` and the command rejects — after the session opened. The binder subscribes the
 * chunk stream first (`session.chunks.listen`, quran_tarteel.dart:78), so the take is live: chunks
 * keep driving the scorer and WordPlacement/WordVerdict events keep arriving.
 *
 * Verified live on the production domain by calling the package API alone (no application take
 * logic): `startListen` → `{"ok":false,"error":{"source":"bridge","code":"internal","message":
 * "Bad state: Stream has already been listened to."}}`, then `status.listening === true`, tracking
 * events flowing, `stopListen` succeeding. Only this exact signature is recognised; the engine's
 * own status decides whether the take is really open.
 */
import type { EngineStatus } from './quranTarteelBridge';

interface EngineFailureLike {
  source?: string;
  code?: string;
  message?: string;
}

export const START_LISTEN_STREAM_DEFECT_MESSAGE = 'Stream has already been listened to.';

function asFailure(err: unknown): EngineFailureLike | null {
  if (typeof err === 'string') return { message: err };
  if (!err || typeof err !== 'object') return null;
  const e = err as EngineFailureLike & { error?: EngineFailureLike };
  if (e.error && typeof e.error === 'object') return e.error;
  return e;
}

/** True only for the known `startListen` defect described above. */
export function isStartListenStreamDefect(err: unknown): boolean {
  const failure = asFailure(err);
  if (!failure) return false;
  const message = failure.message ?? '';
  return (
    (failure.source === undefined || failure.source === 'bridge') &&
    (failure.code === undefined || failure.code === 'internal') &&
    message.includes(START_LISTEN_STREAM_DEFECT_MESSAGE)
  );
}

export interface TakeOpenResolution {
  /** The take is open and tracking; `status` is the engine's own answer after the failure. */
  open: boolean;
  status: EngineStatus | null;
}

/**
 * Decides what a rejected `startListen` means. The take counts as open only when the engine
 * itself reports `listening` with the model loaded; anything else is a real failure to rethrow.
 */
export function resolveTakeAfterStartFailure(err: unknown, status: EngineStatus | null): TakeOpenResolution {
  if (!isStartListenStreamDefect(err)) return { open: false, status };
  if (!status || !status.listening || !status.modelLoaded) return { open: false, status };
  return { open: true, status };
}
