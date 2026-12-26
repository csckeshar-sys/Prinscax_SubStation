import assert from 'node:assert/strict';
import test from 'node:test';
import { matchingVoice } from './station-speech.ts';

test('Tamil voice selection prefers ta-IN over other Tamil regions', () => {
  const sriLankanVoice = { name: 'Tamil Female', lang: 'ta-LK' };
  const indianVoice = { name: 'Tamil Shruti', lang: 'ta-IN' };

  assert.equal(matchingVoice([sriLankanVoice, indianVoice], 'ta'), indianVoice);
  assert.equal(matchingVoice([sriLankanVoice], 'ta'), null);
});

test('Tamil voice selection prefers a feminine ta-IN voice', () => {
  const maleVoice = { name: 'Microsoft Valluvar - Tamil (India)', lang: 'ta-IN' };
  const femaleVoice = { name: 'Microsoft Shruti - Tamil (India)', lang: 'ta-IN' };

  assert.equal(matchingVoice([maleVoice, femaleVoice], 'ta'), femaleVoice);
});

test('Tamil voice selection does not accept a male ta-IN voice', () => {
  const maleVoice = { name: 'Microsoft Valluvar - Tamil (India)', lang: 'ta-IN' };

  assert.equal(matchingVoice([maleVoice], 'ta'), null);
});
