/**
 * AttendanceVoiceAssistant
 *
 * Replaceable TTS adapter for STAFF-ATTENDANCE-VOICE-01.
 * Provider priority:
 *   1. Approved neural TTS provider adapter (if injected & configured).
 *   2. Browser SpeechSynthesis with dynamic hi-IN female voice detection.
 *   3. Honest unavailability status (NEVER silently speaks with an unrelated voice).
 *
 * Guarantees:
 * - Zero paid vendor credentials or external subscriptions.
 * - Zero public audio URLs containing staff personal information.
 * - Prevents overlapping simultaneous announcements.
 * - Respects mute preference and browser autoplay policies.
 */

const MUTE_STORAGE_KEY = 'cwp_att_voice_muted';

const FEMALE_NAME_HINTS = [
  'lekha',
  'swara',
  'aditi',
  'priya',
  'kanya',
  'heera',
  'kalpana',
  'neerja',
  'ananya',
  'shreya',
  'kavya',
  'meera',
  'divya',
  'nisha',
  'female',
  'woman',
  'girl',
  'hi-in-x-hia',
  'hi-in-x-hic',
];

const MALE_NAME_HINTS = [
  'ravi',
  'hemant',
  'madhur',
  'prabhat',
  'amit',
  'rahul',
  'male',
  'man',
  'boy',
  'hi-in-x-hib',
  'hi-in-x-hid',
  'hi-in-x-hie',
];

/**
 * Checks whether a SpeechSynthesisVoice matches Indian Hindi and prefers female voices.
 * Rejects clearly male voices and non-Hindi voices.
 *
 * @param {Array<{ name?: string, lang?: string, localService?: boolean, default?: boolean, voiceURI?: string }>} voices
 */
export function selectHindiFemaleVoice(voices) {
  const list = Array.isArray(voices) ? voices : [];
  if (list.length === 0) {
    return { available: false, voice: null, reason: 'no_voices_exposed' };
  }

  const hindiVoices = list.filter((v) => {
    const lang = String(v?.lang || '').toLowerCase().replace('_', '-');
    return lang === 'hi-in' || lang === 'hi' || lang.startsWith('hi-');
  });

  if (hindiVoices.length === 0) {
    return { available: false, voice: null, reason: 'no_hindi_voice' };
  }

  let best = null;
  let bestScore = -Infinity;

  for (const v of hindiVoices) {
    const lang = String(v?.lang || '').toLowerCase().replace('_', '-');
    const name = String(v?.name || '').toLowerCase();
    const uri = String(v?.voiceURI || '').toLowerCase();
    const haystack = `${name} ${uri}`;

    const isExplicitMale = MALE_NAME_HINTS.some((hint) => {
      if (hint.length <= 3) {
        return new RegExp(`\\b${hint}\\b`, 'i').test(haystack);
      }
      return haystack.includes(hint);
    });
    if (isExplicitMale) continue;

    let score = 0;
    if (lang === 'hi-in') score += 50;
    else score += 20;

    if (FEMALE_NAME_HINTS.some((hint) => haystack.includes(hint))) score += 40;
    if (haystack.includes('neural') || haystack.includes('natural')) score += 25;
    if (haystack.includes('google') && (haystack.includes('हिन्दी') || haystack.includes('hindi'))) score += 15;
    if (v?.localService) score += 5;

    if (score > bestScore) {
      bestScore = score;
      best = v;
    }
  }

  if (!best) {
    return { available: false, voice: null, reason: 'no_hindi_female_voice' };
  }

  const nameLower = `${String(best.name || '')} ${String(best.voiceURI || '')}`.toLowerCase();
  const femaleConfirmed = FEMALE_NAME_HINTS.some((hint) => nameLower.includes(hint));

  return {
    available: true,
    voice: best,
    femaleConfirmed,
    reason: femaleConfirmed ? 'matched_hindi_female' : 'matched_hindi_unspecified_gender',
  };
}

export function buildMorningAnnouncementText(staffName) {
  const safe = String(staffName || '').trim();
  return `सुप्रभात ${safe} जी! आज आपके काम का समय शुरू हो गया है। कृपया अपना चेक-इन कर लें।`;
}

export function buildCheckoutAnnouncementText(staffName, reminderType = 'checkout_due') {
  const safe = String(staffName || '').trim();
  if (reminderType === 'checkout_pre_15') {
    return `${safe} जी, आपकी शिफ्ट 15 मिनट में समाप्त होने वाली है। कृपया अपना चेक-आउट समय पर पूरा कर लें।`;
  }
  return `${safe} जी, आपका चेक-आउट समय हो गया है। कृपया अपना चेक-आउट पूरा कर लें।`;
}

export function readVoiceMutedPreference() {
  try {
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveVoiceMutedPreference(muted) {
  try {
    window.localStorage.setItem(MUTE_STORAGE_KEY, muted ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

/**
 * Creates a replaceable TTS voice assistant instance.
 *
 * @param {{
 *   neuralTtsAdapter?: { isConfigured?: () => boolean, speak?: (opts: any) => Promise<any>, name?: string } | null,
 *   speechSynthesisRef?: any,
 *   UtteranceCtor?: any,
 *   getMuted?: () => boolean,
 * }} [options]
 */
export function createAttendanceVoiceAssistant({
  neuralTtsAdapter = null,
  speechSynthesisRef = undefined,
  UtteranceCtor = undefined,
  getMuted = readVoiceMutedPreference,
} = {}) {
  let isSpeaking = false;
  let lastSpokenKey = '';
  let lastSpokenAt = 0;

  function getSynth() {
    if (speechSynthesisRef !== undefined) return speechSynthesisRef;
    if (typeof window === 'undefined') return null;
    return window.speechSynthesis || null;
  }

  function getUtteranceCtor() {
    if (UtteranceCtor !== undefined) return UtteranceCtor;
    if (typeof window === 'undefined') return null;
    return window.SpeechSynthesisUtterance || null;
  }

  function detectCapabilities() {
    if (neuralTtsAdapter && typeof neuralTtsAdapter.isConfigured === 'function' && neuralTtsAdapter.isConfigured()) {
      return {
        provider: neuralTtsAdapter.name || 'neural_tts',
        available: true,
        hindiFemaleVoiceAvailable: true,
        femaleConfirmed: true,
        voiceName: neuralTtsAdapter.name || 'Neural Hindi Female',
        lang: 'hi-IN',
        reason: 'neural_tts_configured',
        serverNeuralTtsConfigured: true,
      };
    }

    const synth = getSynth();
    if (!synth || typeof synth.getVoices !== 'function') {
      return {
        provider: 'none',
        available: false,
        hindiFemaleVoiceAvailable: false,
        femaleConfirmed: false,
        voiceName: null,
        lang: 'hi-IN',
        reason: 'speech_synthesis_unsupported',
        serverNeuralTtsConfigured: false,
      };
    }

    const voices = synth.getVoices() || [];
    const selection = selectHindiFemaleVoice(voices);
    return {
      provider: 'browser_speech_synthesis',
      available: selection.available,
      hindiFemaleVoiceAvailable: selection.available,
      femaleConfirmed: Boolean(selection.femaleConfirmed),
      voiceName: selection.voice?.name || null,
      lang: selection.voice?.lang || 'hi-IN',
      reason: selection.reason,
      serverNeuralTtsConfigured: false,
      totalVoices: voices.length,
    };
  }

  function stop() {
    const synth = getSynth();
    if (synth && typeof synth.cancel === 'function') {
      try {
        synth.cancel();
      } catch {
        // ignore
      }
    }
    isSpeaking = false;
  }

  /**
   * Speaks Hindi text using the best approved Indian female Hindi voice.
   * Rejects duplicate speech for the same dedupeKey and prevents overlap.
   *
   * @param {{ text: string, dedupeKey?: string, force?: boolean }} opts
   */
  async function speak({ text, dedupeKey = '', force = false }) {
    const cleanText = String(text || '').trim();
    if (!cleanText) {
      return { played: false, reason: 'empty_text', provider: 'none' };
    }

    if (!force && getMuted()) {
      return { played: false, reason: 'muted', provider: 'none' };
    }

    // Duplicate suppression inside same session
    if (!force && dedupeKey && dedupeKey === lastSpokenKey) {
      return { played: false, duplicate: true, reason: 'duplicate_suppressed', provider: 'none' };
    }

    // Overlap guard: prevent simultaneous overlapping announcements
    if (isSpeaking) {
      if (!force) {
        return { played: false, reason: 'already_speaking', provider: 'none' };
      }
      stop();
    }

    // Priority 1: Pluggable approved Neural TTS adapter
    if (neuralTtsAdapter && typeof neuralTtsAdapter.isConfigured === 'function' && neuralTtsAdapter.isConfigured() && typeof neuralTtsAdapter.speak === 'function') {
      isSpeaking = true;
      try {
        const res = await neuralTtsAdapter.speak({ text: cleanText, lang: 'hi-IN', gender: 'female' });
        if (dedupeKey) {
          lastSpokenKey = dedupeKey;
          lastSpokenAt = Date.now();
        }
        return {
          played: Boolean(res?.played !== false),
          provider: neuralTtsAdapter.name || 'neural_tts',
          voiceName: res?.voiceName || neuralTtsAdapter.name || 'Neural Hindi Female',
          lang: 'hi-IN',
          reason: res?.played === false ? (res?.reason || 'provider_failed') : 'ok',
        };
      } catch (err) {
        return {
          played: false,
          provider: neuralTtsAdapter.name || 'neural_tts',
          reason: 'playback_error',
          error: err?.message || 'Neural TTS failed',
        };
      } finally {
        isSpeaking = false;
      }
    }

    // Priority 2: Browser SpeechSynthesis with dynamic hi-IN female selection
    const synth = getSynth();
    const Utterance = getUtteranceCtor();
    if (!synth || !Utterance) {
      return { played: false, provider: 'none', reason: 'speech_synthesis_unsupported' };
    }

    const selection = selectHindiFemaleVoice(synth.getVoices ? synth.getVoices() : []);
    if (!selection.available || !selection.voice) {
      // Strictly report missing Hindi female voice instead of silently using English/wrong voice
      return {
        played: false,
        provider: 'browser_speech_synthesis',
        reason: selection.reason,
        voiceName: null,
        lang: 'hi-IN',
      };
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (outcome) => {
        if (settled) return;
        settled = true;
        isSpeaking = false;
        resolve(outcome);
      };

      try {
        const utterance = new Utterance(cleanText);
        utterance.voice = selection.voice;
        utterance.lang = selection.voice.lang || 'hi-IN';
        utterance.rate = 0.92;
        utterance.pitch = 1.03;
        utterance.volume = 1.0;

        utterance.onend = () => {
          if (dedupeKey) {
            lastSpokenKey = dedupeKey;
            lastSpokenAt = Date.now();
          }
          finish({
            played: true,
            provider: 'browser_speech_synthesis',
            voiceName: selection.voice.name,
            lang: utterance.lang,
            femaleConfirmed: Boolean(selection.femaleConfirmed),
            reason: 'ok',
          });
        };
        utterance.onerror = (ev) => {
          const errCode = ev?.error || 'synthesis_error';
          finish({
            played: false,
            provider: 'browser_speech_synthesis',
            voiceName: selection.voice.name,
            lang: utterance.lang,
            reason: errCode === 'not-allowed' ? 'autoplay_blocked' : 'playback_error',
            error: errCode,
          });
        };

        isSpeaking = true;
        synth.speak(utterance);

        // Safety timeout so promise never hangs indefinitely on buggy mobile browsers
        setTimeout(() => {
          finish({
            played: false,
            provider: 'browser_speech_synthesis',
            voiceName: selection.voice.name,
            lang: utterance.lang,
            reason: 'playback_timeout',
          });
        }, 12_000);
      } catch (err) {
        finish({
          played: false,
          provider: 'browser_speech_synthesis',
          voiceName: selection.voice.name,
          lang: 'hi-IN',
          reason: 'playback_error',
          error: err?.message || 'SpeechSynthesis threw',
        });
      }
    });
  }

  async function testVoice(staffName) {
    const sample = buildMorningAnnouncementText(staffName || 'स्टाफ़');
    return speak({ text: sample, force: true });
  }

  function getLastSpokenInfo() {
    return { key: lastSpokenKey, timestamp: lastSpokenAt };
  }

  return {
    detectCapabilities,
    speak,
    stop,
    testVoice,
    getLastSpokenInfo,
  };
}
