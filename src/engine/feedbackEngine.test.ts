import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { evaluateTake } from './feedbackEngine';
import type { CalibrationData, EngineHeads, HeadTensor } from './types';

function decodeFloat32Base64(b64: string): Float32Array {
  const buf = Buffer.from(b64, 'base64');
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Float32Array(ab);
}

function decodeHeads(rawHeads: Record<string, { frames: number; classes: number; float32le_base64: string }>): EngineHeads {
  const get = (name: string): HeadTensor => {
    const h = rawHeads[name];
    assert.ok(h, `Missing head ${name}`);
    return {
      frames: h.frames,
      classes: h.classes,
      values: decodeFloat32Base64(h.float32le_base64),
    };
  };
  return {
    log_probs: get('log_probs'),
    inter1_log_probs: get('inter1_log_probs'),
    timing_log_probs: get('timing_log_probs'),
    attr_qalqalah: get('attr_qalqalah'),
    gem: get('gem'),
  };
}

function applyCalibrationChanges(base: CalibrationData, changes?: Record<string, unknown>): CalibrationData {
  const copy = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
  if (!changes) return copy as unknown as CalibrationData;
  for (const [dotPath, value] of Object.entries(changes)) {
    const parts = dotPath.split('.');
    let cursor: Record<string, unknown> = copy;
    for (let i = 0; i < parts.length - 1; i++) {
      const k = parts[i];
      if (!cursor[k] || typeof cursor[k] !== 'object') {
        cursor[k] = {};
      }
      cursor = cursor[k] as Record<string, unknown>;
    }
    cursor[parts[parts.length - 1]] = value;
  }
  return copy as unknown as CalibrationData;
}

const fixturePath = path.resolve(process.cwd(), 'src/engine/fixtures/engine-vectors-4.1.5.json');
const vectors = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
const baseCalibration = JSON.parse(vectors.calibration) as CalibrationData;
const tol = vectors.tolerance as { llr: number; probability: number; ratio: number; spans: number };

const caseByKey = new Map<string, any>();
for (const c of vectors.cases) {
  if (c.heads) {
    caseByKey.set(`${c.context}:${c.clip}:${c.kind}:${c.ayah.join(':')}`, c);
  }
}

const casesWithHeads = vectors.cases.filter((c: any) => c.heads || c.heads_from);

test(`engine matches all ${casesWithHeads.length} published Quran Lab vectors`, () => {
  assert.ok(casesWithHeads.length > 0, 'Expected cases with heads');

  for (let idx = 0; idx < casesWithHeads.length; idx++) {
    const c = casesWithHeads[idx];
    let rawHeads = c.heads;
    if (!rawHeads && c.heads_from) {
      const src = vectors.cases.find((x: any) => {
        if (typeof c.heads_from === 'string') return x.id === c.heads_from || x.clip === c.heads_from;
        return (
          x.context === c.heads_from.context &&
          x.clip === c.heads_from.clip &&
          x.kind === (c.heads_from.kind ?? x.kind) &&
          x.heads
        );
      });
      if (!src) {
        // Handle object heads_from format by checking case index or keys
        throw new Error(`Could not resolve heads_from for case ${idx} (${c.clip}): ${JSON.stringify(c.heads_from)}`);
      }
      rawHeads = src.heads;
    }

    const heads = decodeHeads(rawHeads);
    const cal = applyCalibrationChanges(baseCalibration, c.calibration_changes);
    const res = evaluateTake(heads, cal, c.context, c.input, {
      optIn: c.opt_in ?? [],
    });

    const tag = `${c.context}/${c.clip}/${c.kind}`;

    // Path & word alignment
    assert.deepEqual(res.path, c.path, `${tag}: path mismatch`);
    assert.deepEqual(res.path_word, c.path_word, `${tag}: path_word mismatch`);

    // Exact spans
    assert.deepEqual(res.spans, c.spans, `${tag}: spans mismatch`);

    // Sites & LLRs & flags
    assert.equal(res.sites.length, c.sites.length, `${tag}: sites count mismatch`);
    for (let s = 0; s < c.sites.length; s++) {
      const exp = c.sites[s];
      const got = res.sites[s];
      assert.equal(got.i, exp.i, `${tag}: site[${s}].i mismatch`);
      assert.deepEqual(got.window, exp.window, `${tag}: site[${s}].window mismatch`);
      assert.equal(got.word, exp.word, `${tag}: site[${s}].word mismatch`);

      for (const [cls, expCls] of Object.entries<any>(exp.classes)) {
        const gotCls = got.classes[cls as keyof typeof got.classes];
        assert.ok(gotCls, `${tag}: site[${s}] missing class ${cls}`);
        assert.ok(
          Math.abs(gotCls.llr_log_probs - expCls.llr_log_probs) <= tol.llr,
          `${tag}: site[${s}].${cls} llr_log_probs got=${gotCls.llr_log_probs} exp=${expCls.llr_log_probs}`,
        );
        assert.ok(
          Math.abs(gotCls.llr_inter1 - expCls.llr_inter1) <= tol.llr,
          `${tag}: site[${s}].${cls} llr_inter1 got=${gotCls.llr_inter1} exp=${expCls.llr_inter1}`,
        );
        assert.ok(
          Math.abs(gotCls.fused - expCls.fused) <= tol.llr,
          `${tag}: site[${s}].${cls} fused got=${gotCls.fused} exp=${expCls.fused}`,
        );
        assert.deepEqual(gotCls.alternative, expCls.alternative, `${tag}: site[${s}].${cls} alt mismatch`);
      }
      assert.deepEqual(got.flagged, exp.flagged, `${tag}: site[${s}].flagged mismatch`);
    }

    // must_flag
    assert.deepEqual(res.must_flag, c.must_flag, `${tag}: must_flag mismatch`);

    // Madd
    if (c.madd.short_vowel_median_frames === null) {
      assert.equal(res.madd.short_vowel_median_frames, null, `${tag}: madd median expected null`);
    } else {
      assert.ok(
        Math.abs((res.madd.short_vowel_median_frames ?? 0) - c.madd.short_vowel_median_frames) <= tol.ratio,
        `${tag}: madd median mismatch got=${res.madd.short_vowel_median_frames} exp=${c.madd.short_vowel_median_frames}`,
      );
    }
    assert.equal(res.madd.items.length, c.madd.items.length, `${tag}: madd items count mismatch`);
    for (let m = 0; m < c.madd.items.length; m++) {
      const expM = c.madd.items[m];
      const gotM = res.madd.items[m];
      assert.equal(gotM.i, expM.i, `${tag}: madd[${m}].i mismatch`);
      assert.equal(gotM.class, expM.class, `${tag}: madd[${m}].class mismatch`);
      assert.deepEqual(gotM.scoring, expM.scoring, `${tag}: madd[${m}].scoring mismatch`);
      assert.equal(gotM.aared_at_stop, expM.aared_at_stop, `${tag}: madd[${m}].aared_at_stop mismatch`);
      if (expM.ratio === null) {
        assert.equal(gotM.ratio, null, `${tag}: madd[${m}].ratio expected null`);
      } else {
        assert.ok(
          Math.abs((gotM.ratio ?? 0) - expM.ratio) <= tol.ratio,
          `${tag}: madd[${m}].ratio mismatch got=${gotM.ratio} exp=${expM.ratio}`,
        );
      }
      assert.deepEqual(gotM.count, expM.count, `${tag}: madd[${m}].count mismatch`);
      assert.deepEqual(gotM.flagged, expM.flagged, `${tag}: madd[${m}].flagged mismatch`);
    }

    // Qalqalah
    assert.equal(res.qalqalah.length, c.qalqalah.length, `${tag}: qalqalah count mismatch`);
    for (let q = 0; q < c.qalqalah.length; q++) {
      const expQ = c.qalqalah[q];
      const gotQ = res.qalqalah[q];
      assert.equal(gotQ.i, expQ.i, `${tag}: qalqalah[${q}].i mismatch`);
      if (expQ.p_burst === null) {
        assert.equal(gotQ.p_burst, null, `${tag}: qalqalah[${q}].p_burst expected null`);
      } else {
        assert.ok(
          Math.abs((gotQ.p_burst ?? 0) - expQ.p_burst) <= tol.probability,
          `${tag}: qalqalah[${q}].p_burst mismatch got=${gotQ.p_burst} exp=${expQ.p_burst}`,
        );
      }
      assert.deepEqual(gotQ.flagged, expQ.flagged, `${tag}: qalqalah[${q}].flagged mismatch`);
    }

    // Gemination
    assert.equal(res.gemination.length, c.gemination.length, `${tag}: gemination count mismatch`);
    for (let g = 0; g < c.gemination.length; g++) {
      const expG = c.gemination[g];
      const gotG = res.gemination[g];
      assert.equal(gotG.i, expG.i, `${tag}: gemination[${g}].i mismatch`);
      if (expG.p_held === null) {
        assert.equal(gotG.p_held, null, `${tag}: gemination[${g}].p_held expected null`);
      } else {
        assert.ok(
          Math.abs((gotG.p_held ?? 0) - expG.p_held) <= tol.probability,
          `${tag}: gemination[${g}].p_held mismatch got=${gotG.p_held} exp=${expG.p_held}`,
        );
      }
      assert.deepEqual(gotG.flagged, expG.flagged, `${tag}: gemination[${g}].flagged mismatch`);
    }
  }
});
