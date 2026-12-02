// Shows which web-search sources work on THIS computer.
//   node scripts/search-doctor.js "Techno Gamerz"          (free sources only)
//   node scripts/search-doctor.js "Techno Gamerz" --deep   (also tries Groq's own web search, which uses a little Groq allowance)
import { diagnoseSearch, webSearch } from '../src/web.js';

const args = process.argv.slice(2);
const deep = args.includes('--deep');
const query = args.filter((arg) => !arg.startsWith('--')).join(' ').trim() || 'Techno Gamerz';
console.log(`\nTesting web search for: "${query}"\n`);
const sources = await diagnoseSearch(query, { deep });
for (const item of sources) {
  const mark = item.ok && item.count ? 'OK    ' : item.ok ? 'EMPTY ' : 'FAILED';
  console.log(`${mark} ${item.source.padEnd(40)} ${String(item.ms).padStart(5)} ms  ${item.ok ? `${item.count} result(s)  ${item.first}` : item.error}`);
}
const working = sources.filter((item) => item.ok && item.count);
console.log(working.length ? `\n${working.length} of ${sources.length} sources answered.` : '\nNo source answered. Check the internet, VPN, firewall/antivirus and the computer clock.');
try {
  const answer = await webSearch({ query, topic: 'general' });
  console.log(`\nWhat APEX would give the AI (${answer.searched_with || 'nothing'}):`);
  for (const result of (answer.results || []).slice(0, 6)) console.log(` - ${result.newest ? '[NEWEST] ' : ''}${result.title}${result.source ? ` (${result.source})` : ''}`);
} catch (error) {
  console.log(`\nAPEX search failed: ${error.message}`);
}
console.log('');
