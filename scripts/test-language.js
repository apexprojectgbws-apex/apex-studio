// Tests for the reply language, the "can you send messages?" routing and the tone rule.
//   node scripts/test-language.js
import assert from 'node:assert/strict';
import { detectLanguage, selectTools } from '../src/assistant.js';

let passed = 0; let failed = 0;
function test(name, fn) { try { fn(); passed += 1; console.log(`✓ ${name}`); } catch (error) { failed += 1; console.log(`✗ ${name}\n    ${error.message}`); } }

test('English sentences are English', () => {
  for (const text of ['Among the team members who built you, I want you to pick one name who is gonna pay for our party.', 'Can you send messages?', 'What is the weather in Gaya today', 'Play Kesariya', 'ok', 'Tell me a joke', 'Is it going to rain tomorrow?', 'Do it now']) assert.equal(detectLanguage(text), 'en', text);
});
test('Hindi and Hinglish are Hindi', () => {
  for (const text of ['तुम कैसे हो', 'आज का मौसम बताओ', 'mujhe ek gaana sunao', 'kya haal hai bhai', 'aaj ka mausam batao', 'kaise ho']) assert.equal(detectLanguage(text), 'hi', text);
});
test('empty text has no language', () => { assert.equal(detectLanguage(''), ''); assert.equal(detectLanguage('12345'), ''); });
test('"Can you send messages?" gets both the Telegram and the email tools', () => {
  const names = selectTools([{ role: 'user', content: 'Can You send messages?' }]).map((tool) => tool.function.name);
  assert.ok(names.includes('send_telegram') && names.includes('draft_email'), names.join(','));
});
test('other questions do not get the sending tools', () => {
  const names = selectTools([{ role: 'user', content: 'What is the capital of France?' }]).map((tool) => tool.function.name);
  assert.ok(!names.includes('send_telegram') && !names.includes('draft_email'));
});
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
