// Small, safe, offline helpers for the assistant: a calculator with scientific functions, a unit converter,
// date arithmetic and dice/coin/random picks. No network, no eval.
import crypto from 'node:crypto';

// ---- Calculator ---------------------------------------------------------------------------------------------------
const FUNCTIONS = {
  sqrt: (x) => { if (x < 0) throw new Error('The square root of a negative number is not a real number.'); return Math.sqrt(x); },
  cbrt: Math.cbrt, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil,
  sin: (x) => Math.sin((x * Math.PI) / 180), cos: (x) => Math.cos((x * Math.PI) / 180), tan: (x) => Math.tan((x * Math.PI) / 180),
  log: (x) => { if (x <= 0) throw new Error('A logarithm needs a number above zero.'); return Math.log10(x); },
  ln: (x) => { if (x <= 0) throw new Error('A logarithm needs a number above zero.'); return Math.log(x); },
  exp: Math.exp,
};
const CONSTANTS = { pi: Math.PI, e: Math.E };
const BAD_SYMBOLS = 'Use numbers and arithmetic symbols only.';

// Numbers, + - * / % ^ ( ), the functions above (sin/cos/tan use degrees), pi, e, and "20% of 150".
export function safeArithmetic(expression) {
  let source = String(expression ?? '').toLowerCase().replace(/\s+/g, ' ').trim()
    .replace(/×/g, '*').replace(/÷/g, '/').replace(/√/g, 'sqrt').replace(/π/g, 'pi').replace(/,/g, '')
    .replace(/(\d+(?:\.\d+)?)\s*%\s*of\s*(\d+(?:\.\d+)?)/g, '($1/100*$2)')
    .replace(/\bsquare root of\b/g, 'sqrt').replace(/\bto the power of\b/g, '^').replace(/\bsquared\b/g, '^2').replace(/\bcubed\b/g, '^3');
  source = source.replace(/\s+/g, '');
  if (!source || source.length > 100 || !/^[a-z0-9.+*/()%\-^]+$/.test(source)) throw new Error(BAD_SYMBOLS);
  const tokens = source.match(/\d*\.?\d+(?:e[+-]?\d+)?|[a-z]+|[()+*/%\-^]/g) || [];
  if (tokens.join('') !== source) throw new Error('That expression contains unsupported symbols.');
  let index = 0;
  const peek = () => tokens[index];
  const take = () => tokens[index++];
  const parsePrimary = () => {
    const token = take();
    if (token === '+') return parsePrimary();
    if (token === '-') return -parsePrimary();
    if (token === '(') {
      const value = parseAddSub();
      if (take() !== ')') throw new Error('Missing closing parenthesis.');
      return value;
    }
    if (/^[a-z]+$/.test(token || '')) {
      if (Object.hasOwn(CONSTANTS, token)) return CONSTANTS[token];
      if (Object.hasOwn(FUNCTIONS, token)) return FUNCTIONS[token](parsePrimary());
      throw new Error(BAD_SYMBOLS);
    }
    if (!token || !/^\d|^\./.test(token)) throw new Error('Expected a number.');
    return Number(token);
  };
  const parsePower = () => {
    let left = parsePrimary();
    if (peek() === '^') { take(); left = left ** parsePower(); }
    return left;
  };
  const parseMulDiv = () => {
    let left = parsePower();
    while (['*', '/', '%'].includes(peek())) {
      const op = take(); const right = parsePower();
      if ((op === '/' || op === '%') && right === 0) throw new Error('Division by zero is not allowed.');
      left = op === '*' ? left * right : op === '/' ? left / right : left % right;
    }
    return left;
  };
  const parseAddSub = () => {
    let left = parseMulDiv();
    while (peek() === '+' || peek() === '-') {
      const op = take(); const right = parseMulDiv();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };
  const answer = parseAddSub();
  if (index !== tokens.length) throw new Error('Could not read the full expression.');
  if (!Number.isFinite(answer)) throw new Error('That expression has no finite result.');
  return Number(answer.toPrecision(12));
}

// ---- Unit converter -----------------------------------------------------------------------------------------------
// [category, canonical name, size in the category's base unit, ...spellings]
const UNIT_TABLE = [
  ['length', 'metre', 1, 'm', 'meter', 'metre', 'meters', 'metres'],
  ['length', 'kilometre', 1000, 'km', 'kilometer', 'kilometre', 'kilometers', 'kilometres', 'kms'],
  ['length', 'centimetre', 0.01, 'cm', 'centimeter', 'centimetre', 'centimeters', 'centimetres'],
  ['length', 'millimetre', 0.001, 'mm', 'millimeter', 'millimetre', 'millimeters', 'millimetres'],
  ['length', 'micrometre', 1e-6, 'um', 'micron', 'microns', 'micrometre', 'micrometer'],
  ['length', 'nanometre', 1e-9, 'nm', 'nanometre', 'nanometer', 'nanometres', 'nanometers'],
  ['length', 'mile', 1609.344, 'mi', 'mile', 'miles'],
  ['length', 'yard', 0.9144, 'yd', 'yard', 'yards'],
  ['length', 'foot', 0.3048, 'ft', 'foot', 'feet'],
  ['length', 'inch', 0.0254, 'in', 'inch', 'inches'],
  ['length', 'nautical mile', 1852, 'nmi', 'nautical mile', 'nautical miles'],
  ['length', 'astronomical unit', 149597870700, 'au', 'astronomical unit', 'astronomical units'],
  ['length', 'light year', 9460730472580800, 'ly', 'light year', 'light years', 'lightyear', 'lightyears'],
  ['mass', 'kilogram', 1, 'kg', 'kilogram', 'kilograms', 'kilo', 'kilos', 'kgs'],
  ['mass', 'gram', 0.001, 'g', 'gram', 'grams', 'gm', 'gms'],
  ['mass', 'milligram', 1e-6, 'mg', 'milligram', 'milligrams'],
  ['mass', 'tonne', 1000, 't', 'tonne', 'tonnes', 'metric ton', 'metric tons'],
  ['mass', 'pound', 0.45359237, 'lb', 'lbs', 'pound', 'pounds'],
  ['mass', 'ounce', 0.028349523125, 'oz', 'ounce', 'ounces'],
  ['volume', 'litre', 1, 'l', 'litre', 'liter', 'litres', 'liters'],
  ['volume', 'millilitre', 0.001, 'ml', 'millilitre', 'milliliter', 'millilitres', 'milliliters'],
  ['volume', 'cubic metre', 1000, 'm3', 'cubic metre', 'cubic meter', 'cubic metres', 'cubic meters'],
  ['volume', 'US gallon', 3.785411784, 'gal', 'gallon', 'gallons'],
  ['volume', 'US quart', 0.946352946, 'qt', 'quart', 'quarts'],
  ['volume', 'US pint', 0.473176473, 'pt', 'pint', 'pints'],
  ['volume', 'US cup', 0.2365882365, 'cup', 'cups'],
  ['volume', 'US fluid ounce', 0.0295735295625, 'fl oz', 'floz', 'fluid ounce', 'fluid ounces'],
  ['volume', 'tablespoon', 0.01478676478125, 'tbsp', 'tablespoon', 'tablespoons'],
  ['volume', 'teaspoon', 0.00492892159375, 'tsp', 'teaspoon', 'teaspoons'],
  ['speed', 'metre per second', 1, 'm/s', 'mps', 'metre per second', 'meter per second', 'metres per second', 'meters per second'],
  ['speed', 'kilometre per hour', 1 / 3.6, 'km/h', 'kmh', 'kph', 'kmph', 'kilometre per hour', 'kilometer per hour', 'kilometres per hour', 'kilometers per hour'],
  ['speed', 'mile per hour', 0.44704, 'mph', 'mi/h', 'mile per hour', 'miles per hour'],
  ['speed', 'knot', 1852 / 3600, 'kn', 'kt', 'knot', 'knots'],
  ['speed', 'foot per second', 0.3048, 'ft/s', 'fps', 'foot per second', 'feet per second'],
  ['speed', 'speed of light', 299792458, 'c', 'speed of light'],
  ['speed', 'speed of sound', 343, 'mach', 'speed of sound'],
  ['area', 'square metre', 1, 'm2', 'sq m', 'sqm', 'square metre', 'square meter', 'square metres', 'square meters'],
  ['area', 'square kilometre', 1e6, 'km2', 'sq km', 'square kilometre', 'square kilometer', 'square kilometres', 'square kilometers'],
  ['area', 'square centimetre', 1e-4, 'cm2', 'sq cm', 'square centimetre', 'square centimeter', 'square centimetres', 'square centimeters'],
  ['area', 'hectare', 10000, 'ha', 'hectare', 'hectares'],
  ['area', 'acre', 4046.8564224, 'acre', 'acres'],
  ['area', 'square foot', 0.09290304, 'ft2', 'sq ft', 'sqft', 'square foot', 'square feet'],
  ['area', 'square mile', 2589988.110336, 'mi2', 'sq mi', 'square mile', 'square miles'],
  ['time', 'second', 1, 's', 'sec', 'secs', 'second', 'seconds'],
  ['time', 'millisecond', 0.001, 'ms', 'millisecond', 'milliseconds'],
  ['time', 'minute', 60, 'min', 'mins', 'minute', 'minutes'],
  ['time', 'hour', 3600, 'h', 'hr', 'hrs', 'hour', 'hours'],
  ['time', 'day', 86400, 'd', 'day', 'days'],
  ['time', 'week', 604800, 'wk', 'week', 'weeks'],
  ['time', 'year', 31557600, 'yr', 'year', 'years'],
  ['data', 'bit', 0.125, 'bit', 'bits'],
  ['data', 'byte', 1, 'b', 'byte', 'bytes'],
  ['data', 'kilobyte', 1e3, 'kb', 'kilobyte', 'kilobytes'],
  ['data', 'megabyte', 1e6, 'mb', 'megabyte', 'megabytes'],
  ['data', 'gigabyte', 1e9, 'gb', 'gigabyte', 'gigabytes'],
  ['data', 'terabyte', 1e12, 'tb', 'terabyte', 'terabytes'],
  ['data', 'kibibyte', 1024, 'kib', 'kibibyte', 'kibibytes'],
  ['data', 'mebibyte', 1024 ** 2, 'mib', 'mebibyte', 'mebibytes'],
  ['data', 'gibibyte', 1024 ** 3, 'gib', 'gibibyte', 'gibibytes'],
  ['energy', 'joule', 1, 'j', 'joule', 'joules'],
  ['energy', 'kilojoule', 1000, 'kj', 'kilojoule', 'kilojoules'],
  ['energy', 'calorie', 4.184, 'cal', 'calorie', 'calories'],
  ['energy', 'kilocalorie', 4184, 'kcal', 'kilocalorie', 'kilocalories', 'food calorie', 'food calories'],
  ['energy', 'watt hour', 3600, 'wh', 'watt hour', 'watt hours'],
  ['energy', 'kilowatt hour', 3.6e6, 'kwh', 'kilowatt hour', 'kilowatt hours', 'unit', 'units'],
  ['temperature', 'degree Celsius', 1, 'c', 'celsius', 'centigrade', 'degc'],
  ['temperature', 'degree Fahrenheit', 1, 'f', 'fahrenheit', 'degf'],
  ['temperature', 'kelvin', 1, 'k', 'kelvin', 'kelvins'],
];
const UNIT_INDEX = new Map();
for (const [category, name, factor, ...spellings] of UNIT_TABLE) {
  const unit = { category, name, factor };
  for (const spelling of [name.toLowerCase(), ...spellings]) {
    const key = spelling.toLowerCase();
    const existing = UNIT_INDEX.get(key);
    // "c", "t", "b" etc. are shared between categories: the first row listed keeps the short spelling unless disambiguated by the other unit.
    if (existing) { existing.alt = [...(existing.alt || []), unit]; } else UNIT_INDEX.set(key, { ...unit, alt: [] });
  }
}
const cleanUnit = (value) => String(value ?? '').toLowerCase().replace(/°/g, '').replace(/\bdegrees?\b/g, '').replace(/\bsquare\b/g, 'square').replace(/\bper\b/g, 'per').replace(/\s+/g, ' ').trim();
function lookupUnit(raw) {
  const key = cleanUnit(raw);
  const direct = UNIT_INDEX.get(key) || UNIT_INDEX.get(key.replace(/^(?:a |an |the )/, ''));
  if (direct) return direct;
  const singular = key.endsWith('s') ? UNIT_INDEX.get(key.slice(0, -1)) : null;
  if (singular) return singular;
  throw new Error(`I do not know the unit “${String(raw).slice(0, 40)}”.`);
}
// A spelling that exists in two categories ("c": Celsius or speed of light, "b", "t", "d", "h", "in") picks the one that matches the other unit.
function resolvePair(fromRaw, toRaw) {
  const a = lookupUnit(fromRaw); const b = lookupUnit(toRaw);
  const optionsA = [a, ...(a.alt || [])]; const optionsB = [b, ...(b.alt || [])];
  for (const x of optionsA) for (const y of optionsB) if (x.category === y.category) return [x, y];
  return [a, b];
}

export function convertUnits(value, from, to) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) throw new Error('Give a number to convert.');
  const [source, target] = resolvePair(from, to);
  if (source.category !== target.category) throw new Error(`I cannot convert ${source.category} to ${target.category}.`);
  let result;
  if (source.category === 'temperature') {
    const toCelsius = { 'degree Celsius': (x) => x, 'degree Fahrenheit': (x) => (x - 32) * 5 / 9, kelvin: (x) => x - 273.15 };
    const fromCelsius = { 'degree Celsius': (x) => x, 'degree Fahrenheit': (x) => x * 9 / 5 + 32, kelvin: (x) => x + 273.15 };
    result = fromCelsius[target.name](toCelsius[source.name](amount));
  } else {
    result = (amount * source.factor) / target.factor;
  }
  result = Number(result.toPrecision(12));
  const plural = (unit, n) => (Math.abs(n) === 1 || /per |degree|kelvin|^light year$|^US |speed/.test(unit) ? unit : /^(?:foot)$/.test(unit) ? 'feet' : /^(?:inch)$/.test(unit) ? 'inches' : `${unit}s`);
  const format = (n) => (Math.abs(n) >= 1e15 || (Math.abs(n) < 1e-4 && n !== 0) ? n.toExponential(4) : String(n));
  return { value: amount, from: source.name, to: target.name, result, text: `${format(amount)} ${plural(source.name, amount)} = ${format(result)} ${plural(target.name, result)}` };
}

// ---- Dates --------------------------------------------------------------------------------------------------------
const DAY_MS = 86400000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const zone = () => process.env.APEX_TIMEZONE || 'Asia/Kolkata';
function todayString(now = new Date()) {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: zone(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(now); }
  catch { return now.toISOString().slice(0, 10); }
}
function parseDate(value, label = 'date') {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? '').trim());
  if (!match) throw new Error(`Give the ${label} as YYYY-MM-DD.`);
  const time = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const check = new Date(time);
  if (check.getUTCFullYear() !== Number(match[1]) || check.getUTCMonth() !== Number(match[2]) - 1 || check.getUTCDate() !== Number(match[3])) throw new Error(`The ${label} ${value} is not a real date.`);
  return time;
}
const isoDate = (time) => new Date(time).toISOString().slice(0, 10);
const weekdayOf = (time) => WEEKDAYS[new Date(time).getUTCDay()];
const plural = (n, word) => `${Math.abs(n)} ${word}${Math.abs(n) === 1 ? '' : 's'}`;

export function dateMath({ action, date, date2, days } = {}, now = new Date()) {
  const today = parseDate(todayString(now));
  switch (action) {
    case 'days_until': {
      const target = parseDate(date);
      const n = Math.round((target - today) / DAY_MS);
      return { today: isoDate(today), date: isoDate(target), weekday: weekdayOf(target), days: n, text: n === 0 ? `${isoDate(target)} is today.` : n > 0 ? `${plural(n, 'day')} until ${isoDate(target)} (${weekdayOf(target)}).` : `${isoDate(target)} was ${plural(n, 'day')} ago (${weekdayOf(target)}).` };
    }
    case 'days_between': {
      const a = parseDate(date, 'first date'); const b = parseDate(date2, 'second date');
      const n = Math.round((b - a) / DAY_MS);
      return { from: isoDate(a), to: isoDate(b), days: n, text: `${plural(n, 'day')} between ${isoDate(a)} and ${isoDate(b)}${n < 0 ? ' (the second date is earlier)' : ''}.` };
    }
    case 'add_days': {
      const n = Number(days);
      if (!Number.isInteger(n) || Math.abs(n) > 100000) throw new Error('Give a whole number of days.');
      const start = date ? parseDate(date) : today;
      const result = start + n * DAY_MS;
      return { from: isoDate(start), days: n, date: isoDate(result), weekday: weekdayOf(result), text: `${plural(n, 'day')} ${n < 0 ? 'before' : 'after'} ${isoDate(start)} is ${isoDate(result)} (${weekdayOf(result)}).` };
    }
    case 'weekday': {
      const target = parseDate(date);
      return { date: isoDate(target), weekday: weekdayOf(target), text: `${isoDate(target)} is a ${weekdayOf(target)}.` };
    }
    default: throw new Error('Use days_until, days_between, add_days or weekday.');
  }
}

// ---- Dice, coins, random numbers, picking one -----------------------------------------------------------------------------
export function randomPick({ kind, sides, count, min, max, options } = {}) {
  switch (kind) {
    case 'dice': {
      const s = sides === undefined ? 6 : Number(sides); const n = count === undefined ? 1 : Number(count);
      if (!Number.isInteger(s) || s < 2 || s > 1000) throw new Error('A die needs 2 to 1000 sides.');
      if (!Number.isInteger(n) || n < 1 || n > 20) throw new Error('Roll 1 to 20 dice at a time.');
      const rolls = Array.from({ length: n }, () => crypto.randomInt(1, s + 1));
      const total = rolls.reduce((sum, r) => sum + r, 0);
      return { rolls, total, text: n === 1 ? `Rolled a d${s}: ${rolls[0]}.` : `Rolled ${n}d${s}: ${rolls.join(', ')} (total ${total}).` };
    }
    case 'coin': { const side = crypto.randomInt(0, 2) ? 'Heads' : 'Tails'; return { result: side, text: `${side}!` }; }
    case 'number': {
      const lo = min === undefined ? 1 : Number(min); const hi = max === undefined ? 100 : Number(max);
      if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo > hi || hi - lo > 1e9) throw new Error('Give a whole-number range, smallest first.');
      const value = crypto.randomInt(lo, hi + 1);
      return { result: value, text: `Random number between ${lo} and ${hi}: ${value}.` };
    }
    case 'choice': {
      const list = (Array.isArray(options) ? options : []).map((item) => String(item).trim().slice(0, 60)).filter(Boolean).slice(0, 20);
      if (list.length < 2) throw new Error('Give at least two options to pick from.');
      const choice = list[crypto.randomInt(0, list.length)];
      return { result: choice, text: `I pick: ${choice}.` };
    }
    default: throw new Error('Use dice, coin, number or choice.');
  }
}
