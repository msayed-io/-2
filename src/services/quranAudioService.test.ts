import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeGlobalAyahNumber,
  formatSurahAyahCode,
  getAyahAudioUrls,
  RECITERS,
} from './quranAudioService';

const SAMPLE_CHAPTERS = [
  { id: 1, versesCount: 7 },
  { id: 2, versesCount: 286 },
  { id: 3, versesCount: 200 },
];

test('formatSurahAyahCode formats 3-digit zero-padded surah and ayah codes', () => {
  assert.equal(formatSurahAyahCode(1, 1), '001001');
  assert.equal(formatSurahAyahCode(2, 255), '002255');
  assert.equal(formatSurahAyahCode(114, 6), '114006');
});

test('computeGlobalAyahNumber computes cumulative global ayah number accurately', () => {
  assert.equal(computeGlobalAyahNumber(1, 1, SAMPLE_CHAPTERS), 1);
  assert.equal(computeGlobalAyahNumber(1, 7, SAMPLE_CHAPTERS), 7);
  assert.equal(computeGlobalAyahNumber(2, 1, SAMPLE_CHAPTERS), 8);
  assert.equal(computeGlobalAyahNumber(2, 286, SAMPLE_CHAPTERS), 293);
  assert.equal(computeGlobalAyahNumber(3, 1, SAMPLE_CHAPTERS), 294);
  assert.equal(computeGlobalAyahNumber(1, 99, SAMPLE_CHAPTERS), null);
});

test('getAyahAudioUrls returns verified HTTPS primary & fallback URLs for Husary and Minshawy', () => {
  const husaryUrls = getAyahAudioUrls('husary', 1, 2, SAMPLE_CHAPTERS);
  assert.equal(husaryUrls[0], 'https://everyayah.com/data/Husary_128kbps/001002.mp3');
  assert.equal(
    husaryUrls[1],
    'https://cdn.islamic.network/quran/audio/128/ar.husary/2.mp3',
  );

  assert.equal(
    husaryUrls[2],
    '/api/ayah-audio?reciter=husary&surah=1&ayah=2&global=2',
  );

  const minshawyUrls = getAyahAudioUrls('minshawy', 2, 1, SAMPLE_CHAPTERS);
  assert.equal(
    minshawyUrls[0],
    'https://everyayah.com/data/Minshawy_Murattal_128kbps/002001.mp3',
  );
  assert.equal(
    minshawyUrls[1],
    'https://cdn.islamic.network/quran/audio/128/ar.minshawi/8.mp3',
  );
  assert.equal(
    minshawyUrls[2],
    '/api/ayah-audio?reciter=minshawy&surah=2&ayah=1&global=8',
  );

  const noChaptersUrls = getAyahAudioUrls('minshawy_mujawwad', 1, 1);
  assert.equal(
    noChaptersUrls[noChaptersUrls.length - 1],
    '/api/ayah-audio?reciter=minshawy_mujawwad&surah=1&ayah=1',
  );

  assert.ok(RECITERS.some((r) => r.id === 'husary'));
  assert.ok(RECITERS.some((r) => r.id === 'minshawy'));
});
