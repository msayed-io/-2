import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  QuranTrackingEngine,
  type MicHandle,
  type TajweedClient,
  type TajweedModel,
  type TajweedReferenceWord,
} from './index';

function loadVectorCalibration() {
  const raw = fs.readFileSync(
    path.join(process.cwd(), 'src/engine/fixtures/engine-vectors-4.1.5.json'),
    'utf8',
  );
  const vectors = JSON.parse(raw) as { calibration: string };
  return JSON.parse(vectors.calibration);
}

function makeFakeHead(frames: number, classes: number) {
  return {
    frames,
    classes,
    frameMs: 20,
    values: new Float32Array(frames * classes).fill(-8),
  };
}

test('QuranTrackingEngine executes headless startMic -> stream -> stop -> calibrated evaluate -> reportRecited & software mute', async () => {
  const calJson = loadVectorCalibration();
  let pushedCount = 0;
  let reportedArgs: unknown[] | null = null;
  let micClosed = false;

  const fakeSession = {
    get chunks() {
      return (async function* () {
        yield {
          speech: true,
          decoded: {
            text: 'بِسْمِ',
            settled: 5,
            isFinal: true,
            tokens: [
              { id: 3, name: 'b', firstMs: 20, peakMs: 40, lastMs: 60, confidence: 0.95 },
              { id: 32, name: 'i', firstMs: 60, peakMs: 75, lastMs: 90, confidence: 0.94 },
              { id: 13, name: 's', firstMs: 90, peakMs: 110, lastMs: 130, confidence: 0.93 },
              { id: 25, name: 'm', firstMs: 130, peakMs: 150, lastMs: 170, confidence: 0.92 },
              { id: 32, name: 'i', firstMs: 170, peakMs: 185, lastMs: 200, confidence: 0.91 },
            ],
          },
        };
      })();
    },
    push: () => {
      pushedCount++;
    },
    finish: async () => {
      const heads = new Map<string, ReturnType<typeof makeFakeHead>>();
      heads.set('log_probs', makeFakeHead(30, 38));
      heads.set('inter1_log_probs', makeFakeHead(30, 38));
      heads.set('timing_log_probs', makeFakeHead(60, 38));
      heads.set('attr_qalqalah', makeFakeHead(60, 3));
      heads.set('gem', makeFakeHead(60, 2));
      return heads;
    },
    cancel: async () => {},
    reportRecited: (...args: unknown[]) => {
      reportedArgs = args;
    },
  };

  const refWords: TajweedReferenceWord[] = [
    {
      index: 0,
      offset: 0,
      stoppableAfter: true,
      units: [3, 32, 13, 25, 32],
      forms: [],
      flags: Array.from({ length: 5 }, () => ({
        geminate: false,
        qalqalahSite: false,
        qalqalah: 0,
        ghunna: 0,
        tafkheem: 0,
      })),
      madd: [],
    },
  ];

  const fakeModel = {
    id: 'test-model',
    version: '4.1.2-test',
    defaultContext: 'c32_l64',
    contexts: ['c32_l64'],
    chunkMs: () => 320,
    heads: [
      { name: 'log_probs' },
      { name: 'inter1_log_probs' },
      { name: 'timing_log_probs' },
      { name: 'attr_qalqalah' },
      { name: 'gem' },
      { name: 'conf' },
    ],
    sampleClips: [],
    backend: { name: 'cpu' },
    tokens: { name: (id: number) => `t${id}` },
    calibration: {
      sha256: 'abc123def456',
      contexts: Object.keys(calJson.contexts),
      json: calJson,
    },
    reference: {
      isDownloaded: true,
      fetch: async () => {},
      units: async () => ({
        units: [3, 32, 13, 25, 32],
        words: [0, 0, 0, 0, 0],
        wordCount: 1,
      }),
      words: async () => refWords,
      crossAyah: async () => undefined,
    },
    session: () => fakeSession,
    listen: async () => fakeSession,
  } as unknown as TajweedModel;

  const fakeClient = {
    model: async () => fakeModel,
    diagnose: async () => ({
      sdk: { version: '4.1.2', latest: '4.1.2' },
      key: { accepted: true },
      config: 'ok',
      context: 'c32_l64',
      model: { version: '4.1.2-test', verified: true },
      backend: { name: 'cpu' },
      microphone: 'ready',
      droppedChunks: 0,
      lastError: null,
    }),
  } as unknown as TajweedClient;

  // Mic yields 2 frames: 1st while verseAudioPlaying=true (MUST be software-muted!), 2nd normally
  let engineRef: QuranTrackingEngine | null = null;
  const fakeMicFactory = async (): Promise<MicHandle> => ({
    sampleRate: 16000,
    samples: async function* () {
      engineRef?.setVerseAudioPlaying(true);
      yield new Float32Array(320).fill(0.4); // software muted -> skipped!
      engineRef?.setVerseAudioPlaying(false);
      yield new Float32Array(320).fill(0.4); // pushed cleanly!
    },
    close: () => {
      micClosed = true;
    },
  });

  const engine = new QuranTrackingEngine({
    key: 'qlk_v1_test',
    clientFactory: async () => fakeClient,
    micFactory: fakeMicFactory,
  });
  engineRef = engine;

  let snapshotUpdates = 0;
  const unsubscribe = engine.subscribe(() => {
    snapshotUpdates++;
  });

  await engine.ensureReady();
  assert.equal(engine.getSnapshot().status, 'ready');
  assert.equal(engine.getSnapshot().modelInfo?.selectedContext, 'c32_l64');

  const takeResult = await engine.runTake({
    surah: 1,
    ayah: 1,
    verses: [{ ayah: 1, text: 'بِسْمِ' }],
  });

  assert.ok(takeResult);
  assert.equal(takeResult.text, 'بِسْمِ');
  assert.equal(pushedCount, 1, 'software mute must drop PCM frame during verse audio playback');
  assert.equal(micClosed, true);
  assert.ok(reportedArgs, 'session.reportRecited must be invoked after evaluation');
  assert.ok(snapshotUpdates > 0);
  assert.equal(engine.getSnapshot().listening, false);

  unsubscribe();
});

test('QuranTrackingEngine enables error/tajweed checks by default and transitions listening=false immediately on stop()', async () => {
  const calJson = loadVectorCalibration();
  let micClosed = false;
  let resolveFinish!: () => void;

  const fakeSession = {
    get chunks() {
      return (async function* () {
        yield {
          speech: true,
          decoded: {
            text: 'بِسْمِ',
            settled: 5,
            isFinal: false,
            tokens: [
              { id: 3, name: 'b', firstMs: 20, peakMs: 40, lastMs: 60, confidence: 0.95 },
              { id: 32, name: 'i', firstMs: 60, peakMs: 75, lastMs: 90, confidence: 0.94 },
              { id: 13, name: 's', firstMs: 90, peakMs: 110, lastMs: 130, confidence: 0.93 },
              { id: 25, name: 'm', firstMs: 130, peakMs: 150, lastMs: 170, confidence: 0.92 },
              { id: 32, name: 'i', firstMs: 170, peakMs: 185, lastMs: 200, confidence: 0.91 },
            ],
          },
        };
        await new Promise<void>((r) => {
          resolveFinish = r;
        });
      })();
    },
    push: () => {},
    finish: async () => {
      resolveFinish?.();
      const heads = new Map<string, ReturnType<typeof makeFakeHead>>();
      heads.set('log_probs', makeFakeHead(30, 38));
      heads.set('inter1_log_probs', makeFakeHead(30, 38));
      heads.set('timing_log_probs', makeFakeHead(60, 38));
      heads.set('attr_qalqalah', makeFakeHead(60, 3));
      heads.set('gem', makeFakeHead(60, 2));
      return heads;
    },
    cancel: async () => {
      resolveFinish?.();
    },
    reportRecited: () => {},
  };

  const fakeModel = {
    id: 'test-model',
    version: '4.1.2-test',
    defaultContext: 'c32_l64',
    contexts: ['c32_l64'],
    chunkMs: () => 320,
    heads: [
      { name: 'log_probs' },
      { name: 'inter1_log_probs' },
      { name: 'timing_log_probs' },
      { name: 'attr_qalqalah' },
      { name: 'gem' },
    ],
    sampleClips: [],
    backend: { name: 'cpu' },
    tokens: { name: (id: number) => `t${id}` },
    calibration: {
      sha256: 'abc123def456',
      contexts: Object.keys(calJson.contexts),
      json: calJson,
    },
    reference: {
      isDownloaded: true,
      fetch: async () => {},
      units: async () => ({ units: [3, 32, 13, 25, 32], words: [0, 0, 0, 0, 0], wordCount: 1 }),
      words: async () => [
        {
          index: 0,
          offset: 0,
          stoppableAfter: true,
          units: [3, 32, 13, 25, 32],
          forms: [],
          flags: Array.from({ length: 5 }, () => ({
            geminate: false,
            qalqalahSite: false,
            qalqalah: 0,
            ghunna: 0,
            tafkheem: 0,
          })),
          madd: [],
        },
      ],
      crossAyah: async () => undefined,
    },
    session: () => fakeSession,
  } as unknown as TajweedModel;

  const fakeClient = {
    model: async () => fakeModel,
    diagnose: async () => null,
  } as unknown as TajweedClient;

  const fakeMicFactory = async (): Promise<MicHandle> => ({
    sampleRate: 16000,
    samples: async function* () {
      yield new Float32Array(320);
      await new Promise<void>((r) => setTimeout(r, 300));
    },
    close: () => {
      micClosed = true;
    },
  });

  const engine = new QuranTrackingEngine({
    key: 'qlk_v1_test',
    clientFactory: async () => fakeClient,
    micFactory: fakeMicFactory,
  });

  assert.equal(engine.getSnapshot().optInUnverified, true);
  assert.equal(engine.getSnapshot().includeExperimentalTajweed, true);

  await engine.ensureReady();
  const takePromise = engine.runTake({ surah: 1, ayah: 1, verses: [{ ayah: 1, text: 'بِسْمِ' }] });

  // Wait until listening turns true
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(engine.getSnapshot().listening, true);

  // Call stop(): MUST flip listening=false immediately and close mic without waiting for finish()!
  const stopPromise = engine.stop();
  assert.equal(engine.getSnapshot().listening, false);
  assert.equal(micClosed, true);

  await stopPromise;
  await takePromise;
  assert.equal(engine.getSnapshot().evaluating, false);
});

