import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isStartListenStreamDefect, resolveTakeAfterStartFailure, type TakeOpenResolution } from './takeGuard';
import type { EngineStatus } from './quranTarteelBridge';

const DEFECT = { source: 'bridge', code: 'internal', message: 'Bad state: Stream has already been listened to.' };

function status(overrides: Partial<EngineStatus> = {}): EngineStatus {
  return {
    initialized: true,
    sdkReady: true,
    modelLoaded: true,
    listening: true,
    listeningForSearch: false,
    activeTrackId: 1,
    activeTrackWordCount: 29,
    isWasm: true,
    repositoryLoaded: true,
    searchLoaded: true,
    ...overrides,
  } as EngineStatus;
}

test('take guard: only the known startListen defect of the shipped bridge core is recognised', () => {
  assert.equal(isStartListenStreamDefect(DEFECT), true);
  assert.equal(isStartListenStreamDefect({ error: DEFECT }), true, 'nested error object');
  assert.equal(isStartListenStreamDefect(new Error('Bad state: Stream has already been listened to.')), true);
  assert.equal(isStartListenStreamDefect('Bad state: Stream has already been listened to.'), true);
  assert.equal(isStartListenStreamDefect({ source: 'sdk', code: 'internal', message: DEFECT.message }), false, 'not from the bridge');
  assert.equal(isStartListenStreamDefect({ source: 'bridge', code: 'microphoneDenied', message: DEFECT.message }), false, 'another code');
  assert.equal(isStartListenStreamDefect({ source: 'bridge', code: 'internal', message: 'Bad state: No element' }), false, 'another message');
  assert.equal(isStartListenStreamDefect(null), false);
  assert.equal(isStartListenStreamDefect(42), false);
});

test('take guard: the engine status alone decides whether the take is open after the defect', () => {
  const open: TakeOpenResolution = resolveTakeAfterStartFailure(DEFECT, status());
  assert.deepEqual(open, { open: true, status: status() });
  assert.equal(resolveTakeAfterStartFailure(DEFECT, status({ listening: false })).open, false, 'session closed → real failure');
  assert.equal(resolveTakeAfterStartFailure(DEFECT, status({ modelLoaded: false })).open, false, 'no model → real failure');
  assert.equal(resolveTakeAfterStartFailure(DEFECT, null).open, false, 'status unknown → real failure');
  const other = { source: 'sdk', code: 'microphoneDenied', message: 'denied' };
  const kept = resolveTakeAfterStartFailure(other, status());
  assert.deepEqual(kept, { open: false, status: status() }, 'other failures are never treated as an open take');
});
