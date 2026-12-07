// Tests for the offline helpers (calculator, unit converter, date maths, dice), the login throttle and the system check.
//
//   node scripts/test-toolkit.js
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-toolkit-test-'));
process.env.APEX_DATA_DIR = tmpDir;
process.env.GROQ_API_KEY = 'test-key-not-real';
process.env.APEX_DEMO_MODE = 'false';
for (const key of ['PORT', 'RENDER_EXTERNAL_URL', 'APEX_PUBLIC_URL', 'APEX_ACCESS_PASSWORD', 'TELEGRAM_BOT_TOKEN', 'WHATSAPP_TOKEN', 'GMAIL_CLIENT_ID', 'GMAIL_REFRESH_TOKEN']) delete process.env[key];

const math = await import('../src/mathtools.js');
const { createThrottle } = await import('../src/throttle.js');
const { executeTool, TOOL_DEFINITIONS } = await import('../src/tools.js');
const { selectTools } = await import('../src/assistant.js');
const { runDoctor } = await import('../src/doctor.js');

let passed = 0; let failed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`✓ ${name}`); }
  catch (error) { failed += 1; console.log(`✗ ${name}\n    ${error.stack?.split('\n').slice(0, 4).join('\n    ') || error}`); }
}
const calc = math.safeArithmetic;
const toolNames = (text) => selectTools([{ role: 'user', content: text }]).map((t) => t.function.name);

await test('calculator: arithmetic, precedence, powers, percent, functions, constants', () => {
  assert.equal(calc('(2+3)*4'), 20);
  assert.equal(calc('2+3*4'), 14);
  assert.equal(calc('2^10'), 1024);
  assert.equal(calc('15 % 4 + 2'), 5);
  assert.equal(calc('sqrt(144)'), 12);
  assert.equal(calc('sqrt 81'), 9);
  assert.equal(calc('√49'), 7);
  assert.equal(calc('20% of 150'), 30);
  assert.equal(calc('sin(30)'), 0.5);
  assert.equal(calc('cos(60)'), 0.5);
  assert.equal(calc('log(1000)'), 3);
  assert.equal(calc('ln(e)'), 1);
  assert.equal(calc('pi * 2'), 6.28318530718);
  assert.equal(calc('1,000 + 24'), 1024);
  assert.equal(calc('12 × 4 ÷ 2'), 24);
  assert.equal(calc('-3 + 5'), 2);
});

await test('calculator: bad input is refused safely', () => {
  for (const bad of ['rm -rf', 'constructor', 'process.exit()', '__proto__', '2+', '1/0', 'sqrt(-4)', 'ln(0)', '(1+2', '', 'x'.repeat(200), '9^9^9^9']) {
    try { const v = calc(bad); assert.ok(Number.isFinite(v) === false, `expected an error for ${JSON.stringify(bad)} but got ${v}`); }
    catch (error) { assert.ok(error instanceof Error && error.message.length > 3); }
  }
  assert.throws(() => calc('rm -rf'), /arithmetic|symbols/i);
  assert.throws(() => calc('toString(1)'), /arithmetic|symbols/i);
});

await test('unit converter: everyday and science units', () => {
  const c = (v, f, t) => math.convertUnits(v, f, t).result;
  assert.equal(c(5, 'miles', 'km'), 8.04672);
  assert.equal(c(100, 'celsius', 'fahrenheit'), 212);
  assert.equal(c(32, 'F', 'C'), 0);
  assert.equal(c(0, 'kelvin', 'celsius'), -273.15);
  assert.equal(c(1, 'km', 'm'), 1000);
  assert.equal(c(3, 'feet', 'inches'), 36);
  assert.equal(c(2, 'hours', 'minutes'), 120);
  assert.equal(c(1, 'GB', 'MB'), 1000);
  assert.equal(c(1, 'GiB', 'MiB'), 1024);
  assert.equal(c(1, 't', 'kg'), 1000);
  assert.equal(c(1, 'c', 'm/s'), 299792458);
  assert.equal(c(1, 'in', 'cm'), 2.54);
  assert.equal(c(60, 'mph', 'km/h'), 96.56064);
  assert.ok(Math.abs(c(1, 'light year', 'km') - 9460730472580.8) < 1e3);
  assert.ok(Math.abs(c(5, 'kg', 'pounds') - 11.0231131) < 1e-6);
  assert.match(math.convertUnits(5, 'miles', 'km').text, /^5 miles = 8\.04672 kilometres$/);
});

await test('unit converter: refuses nonsense', () => {
  assert.throws(() => math.convertUnits(1, 'kg', 'metre'), /cannot convert mass to length/);
  assert.throws(() => math.convertUnits(1, 'foo', 'm'), /do not know the unit/);
  assert.throws(() => math.convertUnits('abc', 'm', 'km'), /number/);
});

await test('date maths: exact, with weekdays and bad dates refused', () => {
  const now = new Date('2026-12-07T10:00:00Z'); // 7 December 2026 in India
  assert.equal(math.dateMath({ action: 'days_until', date: '2027-01-12' }, now).days, 36);
  assert.equal(math.dateMath({ action: 'days_until', date: '2026-12-07' }, now).days, 0);
  assert.equal(math.dateMath({ action: 'days_until', date: '2026-12-01' }, now).days, -6);
  assert.equal(math.dateMath({ action: 'days_between', date: '2026-12-07', date2: '2026-12-25' }, now).days, 18);
  assert.equal(math.dateMath({ action: 'add_days', days: 45 }, now).date, '2027-01-21');
  assert.equal(math.dateMath({ action: 'add_days', date: '2026-03-01', days: -1 }, now).date, '2026-02-28');
  assert.equal(math.dateMath({ action: 'weekday', date: '2026-08-15' }, now).weekday, 'Saturday');
  assert.equal(math.dateMath({ action: 'days_until', date: '2028-03-01' }, now).days, 450, 'leap year 2028 counted');
  for (const bad of ['2026-02-30', '2026-13-01', 'tomorrow', '12/25/2026', '']) assert.throws(() => math.dateMath({ action: 'weekday', date: bad }, now), /YYYY-MM-DD|real date/);
  assert.throws(() => math.dateMath({ action: 'nope' }, now), /days_until/);
  assert.throws(() => math.dateMath({ action: 'add_days', days: 1.5 }, now), /whole number/);
  // late evening UTC is already tomorrow in India
  assert.equal(math.dateMath({ action: 'days_until', date: '2026-12-08' }, new Date('2026-12-07T20:00:00Z')).days, 0);
});

await test('dice, coin, number and choice stay in range', () => {
  for (let i = 0; i < 200; i += 1) {
    const d = math.randomPick({ kind: 'dice', sides: 6, count: 3 });
    assert.equal(d.rolls.length, 3); assert.ok(d.rolls.every((r) => r >= 1 && r <= 6)); assert.equal(d.total, d.rolls.reduce((a, b) => a + b, 0));
    const n = math.randomPick({ kind: 'number', min: 5, max: 7 }).result; assert.ok(n >= 5 && n <= 7);
  }
  assert.ok(['Heads', 'Tails'].includes(math.randomPick({ kind: 'coin' }).result));
  assert.ok(['a', 'b', 'c'].includes(math.randomPick({ kind: 'choice', options: ['a', 'b', 'c'] }).result));
  const seen = new Set(); for (let i = 0; i < 100; i += 1) seen.add(math.randomPick({ kind: 'coin' }).result);
  assert.equal(seen.size, 2, 'both coin sides appear');
  assert.throws(() => math.randomPick({ kind: 'dice', sides: 1 }), /2 to 1000/);
  assert.throws(() => math.randomPick({ kind: 'dice', count: 50 }), /1 to 20/);
  assert.throws(() => math.randomPick({ kind: 'number', min: 9, max: 1 }), /range/);
  assert.throws(() => math.randomPick({ kind: 'choice', options: ['only'] }), /at least two/);
  assert.throws(() => math.randomPick({ kind: 'x' }), /dice/);
});

await test('the new tools run through executeTool and are listed with valid schemas', async () => {
  assert.equal((await executeTool('calculate', { expression: 'sqrt(144)' })).result, 12);
  assert.equal((await executeTool('convert_units', { value: 5, from: 'miles', to: 'km' })).result, 8.04672);
  assert.equal((await executeTool('date_math', { action: 'weekday', date: '2026-08-15' })).weekday, 'Saturday');
  assert.equal((await executeTool('random_pick', { kind: 'coin' })).result.length > 3, true);
  await assert.rejects(() => executeTool('convert_units', { value: 1, from: 'kg', to: 'm' }), /cannot convert/);
  for (const name of ['convert_units', 'date_math', 'random_pick']) {
    const def = TOOL_DEFINITIONS.find((t) => t.name === name);
    assert.ok(def, name); assert.equal(def.parameters.type, 'object'); assert.ok(def.description.length > 20);
  }
});

await test('the right tools are offered, and chit-chat still gets none', () => {
  assert.deepEqual(toolNames('Tell me a joke'), []);
  assert.deepEqual(toolNames('How are you today'), []);
  assert.ok(toolNames('convert 5 miles to km').includes('convert_units'));
  assert.ok(toolNames('how many km in 3 miles').includes('convert_units'));
  assert.ok(toolNames('what is 100 celsius in fahrenheit').includes('convert_units'));
  assert.ok(toolNames('how many days until 25 December').includes('date_math'));
  assert.ok(toolNames('what day will it be 45 days from now').includes('date_math'));
  assert.ok(toolNames('roll a dice').includes('random_pick'));
  assert.ok(toolNames('flip a coin').includes('random_pick'));
  assert.ok(toolNames('what is the square root of 144').includes('calculate'));
});

await test('login throttle: blocks after the limit, expires, is per address, clears on success', () => {
  const t = createThrottle({ max: 3, windowMs: 1000 });
  const T0 = 1_000_000;
  assert.equal(t.check('a', T0).blocked, false);
  t.fail('a', T0); t.fail('a', T0 + 10); assert.equal(t.check('a', T0 + 20).blocked, false);
  t.fail('a', T0 + 30);
  const lock = t.check('a', T0 + 40);
  assert.equal(lock.blocked, true); assert.ok(lock.retryAfterSec >= 1);
  assert.equal(t.check('b', T0 + 40).blocked, false, 'another address is not affected');
  assert.equal(t.check('a', T0 + 1001).blocked, false, 'the block expires');
  t.fail('b', T0); t.fail('b', T0); t.clear('b'); t.fail('b', T0);
  assert.equal(t.check('b', T0 + 5).blocked, false);
  const small = createThrottle({ max: 1, windowMs: 1000, maxKeys: 5 });
  for (let i = 0; i < 50; i += 1) small.fail(`k${i}`, T0);
  assert.equal(small.check('k49', T0).blocked, true);
});

await test('system check: local run is calm and never leaks secrets', () => {
  const r = runDoctor({ headers: { host: 'localhost:4173' } });
  assert.ok(Array.isArray(r.checks) && r.checks.length >= 8);
  const ids = r.checks.map((c) => c.id);
  for (const id of ['ai', 'password', 'storage', 'voice', 'gmail', 'telegram', 'whatsapp', 'device']) assert.ok(ids.includes(id), id);
  assert.equal(r.checks.find((c) => c.id === 'ai').status, 'ok');
  assert.equal(r.checks.find((c) => c.id === 'password').status, 'info');
  assert.equal(r.checks.find((c) => c.id === 'storage').status, 'ok');
  assert.equal(r.summary.bad, 0);
  assert.ok(!JSON.stringify(r).includes('test-key-not-real'));
  const order = { bad: 0, warn: 1, ok: 2, info: 3 };
  assert.deepEqual(r.checks.map((c) => order[c.status]), [...r.checks.map((c) => order[c.status])].sort((a, b) => a - b), 'problems come first');
});

console.log(`\n${passed} passed, ${failed} failed`);
await new Promise((resolve) => setTimeout(resolve, 300)); // let any last write to the temporary folder finish
try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* a leftover temp folder is harmless */ }
process.exit(failed ? 1 : 0);
