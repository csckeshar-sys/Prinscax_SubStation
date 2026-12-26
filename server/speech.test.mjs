import assert from 'node:assert/strict';
import test from 'node:test';
import { chunkSpeechText, selectTamilIndiaVoice, SpeechError, validateSpeechRequest } from './speech.mjs';

test('Tamil speech requests require Tamil language and bounded text', () => {
  assert.deepEqual(validateSpeechRequest({ language: 'ta', text: '  வணக்கம்  ' }), { language: 'ta', text: 'வணக்கம்' });
  assert.throws(() => validateSpeechRequest({ language: 'en', text: 'Hello' }), (error) => error instanceof SpeechError && error.code === 'invalid-speech-language');
  assert.throws(() => validateSpeechRequest({ language: 'ta', text: '' }), (error) => error instanceof SpeechError && error.code === 'invalid-speech-text');
  assert.throws(() => validateSpeechRequest({ language: 'ta', text: 'x'.repeat(401) }), (error) => error instanceof SpeechError && error.code === 'invalid-speech-text');
});

test('speech chunks stay within the online TTS limit', () => {
  const text = `${'அ'.repeat(120)} ${'இ'.repeat(120)} ${'உ'.repeat(80)}`;
  const chunks = chunkSpeechText(text, 160);
  assert.ok(chunks.length >= 2);
  assert.ok(chunks.every((chunk) => chunk.length <= 160));
  assert.equal(chunks.join(' ').replace(/\s+/g, ' '), text.replace(/\s+/g, ' '));
});

test('Windows speech prefers a Tamil India voice and does not choose another Tamil region', () => {
  const voices = [
    { name: 'Tamil Sri Lanka', culture: 'ta-LK' },
    { name: 'Tamil India', culture: 'ta-IN' },
  ];
  assert.equal(selectTamilIndiaVoice(voices), 'Tamil India');
  assert.equal(selectTamilIndiaVoice([voices[0]]), null);
});

test('Windows speech prefers a feminine Tamil India voice', () => {
  const voices = [
    { name: 'Microsoft Valluvar - Tamil (India)', culture: 'ta-IN' },
    { name: 'Microsoft Shruti - Tamil (India)', culture: 'ta-IN' },
  ];

  assert.equal(selectTamilIndiaVoice(voices), 'Microsoft Shruti - Tamil (India)');
});
