import assert from 'node:assert/strict';
import { detectVoiceCommand as d, voiceCommandReply as r } from '../src/voicecmd.js';

const yes = [
  ['change your voice to male', 'male'], ['Change your voice to mail.', 'male'], ['switch to a male voice', 'male'],
  ['use the female voice', 'female'], ['can you change your voice to female?', 'female'], ['please speak in a male voice', 'male'],
  ['go back to female voice', 'female'], ['go back to female', 'female'], ['female voice', 'female'], ['male voice please', 'male'],
  ['talk like a man', 'male'], ['make your voice feminine', 'female'], ['I want a girl voice', 'female'],
  ['अपनी आवाज़ पुरुष कर दो', 'male'], ['आवाज़ बदलकर महिला करो', 'female'], ['अपनी आवाज़ लड़की की करो', 'female'],
  ['awaaz male karo', 'male'], ['apni awaaz ladki ki karo', 'female'],
  ['change your voice', 'toggle'], ['switch voice', 'toggle'], ['आवाज़ बदलो', 'toggle'],
];
for (const [text, gender] of yes) assert.equal(d(text)?.gender, gender, `should detect "${text}" as ${gender}, got ${JSON.stringify(d(text))}`);

const no = [
  'is your voice male?', 'which voice are you using, male or female?', 'what is the weather in Jaipur', 'tell me about the male lead in the movie',
  'add a task to manage the man power', 'check my mail', 'what does a female voice assistant do in a car', 'how do I change my password',
  'remind me to call the girl at five', 'play some music', 'आज का मौसम कैसा है', 'who is the man who invented the telephone',
  'change the colour of the voice button on the dashboard page so that it looks better in dark mode and also bigger please',
];
for (const text of no) assert.equal(d(text), null, `should NOT treat "${text}" as a voice command, got ${JSON.stringify(d(text))}`);

assert.equal(d('अपनी आवाज़ पुरुष कर दो').hindi, true);
assert.equal(d('change your voice to male').hindi, false);
for (const kind of ['changed', 'already', 'unavailable']) for (const gender of ['male', 'female']) for (const hindi of [false, true]) {
  const text = r(kind, { gender, hindi, missing: ['en_US-ryan-medium'] });
  assert.ok(text && text.length > 10, `${kind}/${gender}/${hindi}`);
}
console.log(`voice command tests passed (${yes.length} commands, ${no.length} non-commands)`);
