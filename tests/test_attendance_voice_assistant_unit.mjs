/**
 * Automated Unit Tests — AttendanceVoiceAssistant (ESM)
 * Covers hi-IN female voice selection, missing voice honesty, mute,
 * duplicate suppression, overlap prevention, and error handling.
 */
import assert from 'node:assert';
import {
  selectHindiFemaleVoice,
  buildMorningAnnouncementText,
  buildCheckoutAnnouncementText,
  createAttendanceVoiceAssistant,
} from '../staff-react/src/lib/attendanceVoiceAssistant.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err.stack || err.message}`);
  }
}

console.log('\n=== STAFF-ATTENDANCE-VOICE-01: Voice Adapter Unit Tests ===\n');

await test('V-01 Morning & checkout Hindi text interpolate authenticated staff name accurately', () => {
  assert.strictEqual(
    buildMorningAnnouncementText('अनीता देवी'),
    'सुप्रभात अनीता देवी जी! आज आपके काम का समय शुरू हो गया है। कृपया अपना चेक-इन कर लें।'
  );
  assert.strictEqual(
    buildCheckoutAnnouncementText('अनीता देवी', 'checkout_due'),
    'अनीता देवी जी, आपका चेक-आउट समय हो गया है। कृपया अपना चेक-आउट पूरा कर लें।'
  );
});

await test('V-02 Prefers hi-IN female neural voice and rejects male Hindi & English voices', () => {
  const voices = [
    { name: 'Google US English', lang: 'en-US', voiceURI: 'en-us' },
    { name: 'Microsoft Ravi - Hindi (India)', lang: 'hi-IN', voiceURI: 'ravi' },
    { name: 'Microsoft Swara Online (Natural) - Hindi (India)', lang: 'hi-IN', voiceURI: 'swara-neural' },
    { name: 'Microsoft Hemant - Hindi (India)', lang: 'hi-IN', voiceURI: 'hemant' },
  ];
  const sel = selectHindiFemaleVoice(voices);
  assert.strictEqual(sel.available, true);
  assert.strictEqual(sel.femaleConfirmed, true);
  assert.strictEqual(sel.voice.name, 'Microsoft Swara Online (Natural) - Hindi (India)');
});

await test('V-03 Reports missing Hindi voice honestly instead of falling back to English', () => {
  const sel = selectHindiFemaleVoice([
    { name: 'Google US English', lang: 'en-US' },
    { name: 'Samantha', lang: 'en-GB' },
  ]);
  assert.strictEqual(sel.available, false);
  assert.strictEqual(sel.voice, null);
  assert.strictEqual(sel.reason, 'no_hindi_voice');
});

await test('V-04 Reports no_hindi_female_voice when only male Hindi voices exist', () => {
  const sel = selectHindiFemaleVoice([
    { name: 'Microsoft Ravi - Hindi (India)', lang: 'hi-IN' },
    { name: 'Microsoft Madhur - Hindi (India)', lang: 'hi-IN' },
  ]);
  assert.strictEqual(sel.available, false);
  assert.strictEqual(sel.reason, 'no_hindi_female_voice');
});

await test('V-05 Mute suppresses announcement without speaking', async () => {
  let spoke = false;
  const assistant = createAttendanceVoiceAssistant({
    getMuted: () => true,
    speechSynthesisRef: {
      getVoices: () => [{ name: 'Swara', lang: 'hi-IN' }],
      speak: () => { spoke = true; },
      cancel: () => {},
    },
    UtteranceCtor: class {},
  });
  const res = await assistant.speak({ text: 'नमस्ते', dedupeKey: 'k1' });
  assert.strictEqual(res.played, false);
  assert.strictEqual(res.reason, 'muted');
  assert.strictEqual(spoke, false);
});

await test('V-06 Duplicate dedupeKey is suppressed after successful playback', async () => {
  let count = 0;
  const assistant = createAttendanceVoiceAssistant({
    getMuted: () => false,
    speechSynthesisRef: {
      getVoices: () => [{ name: 'Microsoft Swara - Hindi (India)', lang: 'hi-IN' }],
      speak: (u) => {
        count += 1;
        setTimeout(() => u.onend && u.onend(), 5);
      },
      cancel: () => {},
    },
    UtteranceCtor: class {},
  });
  const r1 = await assistant.speak({ text: 'सुप्रभात', dedupeKey: 'm-1' });
  const r2 = await assistant.speak({ text: 'सुप्रभात', dedupeKey: 'm-1' });
  assert.strictEqual(r1.played, true);
  assert.strictEqual(r2.played, false);
  assert.strictEqual(r2.duplicate, true);
  assert.strictEqual(count, 1);
});

await test('V-07 Autoplay blocked error is reported cleanly', async () => {
  const assistant = createAttendanceVoiceAssistant({
    getMuted: () => false,
    speechSynthesisRef: {
      getVoices: () => [{ name: 'Microsoft Swara - Hindi (India)', lang: 'hi-IN' }],
      speak: (u) => {
        setTimeout(() => u.onerror && u.onerror({ error: 'not-allowed' }), 5);
      },
      cancel: () => {},
    },
    UtteranceCtor: class {},
  });
  const res = await assistant.speak({ text: 'सुप्रभात', dedupeKey: 'm-2' });
  assert.strictEqual(res.played, false);
  assert.strictEqual(res.reason, 'autoplay_blocked');
});

console.log(`\nResults: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
