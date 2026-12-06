import { getState, updateState, createId, logActivity } from './store.js';
import { webSearch, getWeather, findPlace, getMyLocation } from './web.js';
import { listDevices } from './devices.js';
import { draftEmail, confirmEmail, cancelEmail, saveContact, listContacts } from './gmail.js';

export const TOOL_DEFINITIONS = [
  {
    type: 'function', name: 'web_search', description: 'Search the internet (web pages, Wikipedia and news) for current or factual information: latest news and headlines, recent events, sports scores, prices, products, schools, companies, places, and any real person. Use it BEFORE answering questions about specific real people or organisations (including YouTubers, gamers, actors, singers and sportspeople), for who currently holds any office or role, and for anything that may have changed since your training. Your memory is out of date, so recent dated results win over it. Use topic "news" for news. For general top headlines with no subject, use the query "top headlines". Results may include a short page excerpt; answer only from what they say. Always use this instead of saying you cannot look things up.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'Short search words, for example "Nvidia stock news" or "India vs Australia score"' }, topic: { type: 'string', enum: ['general', 'news'] }, time_range: { type: 'string', enum: ['any', 'day', 'week', 'month', 'year'], description: 'How recent the results must be. Use "day" for today, "week" for recent news, "any" when unsure.' } }, required: ['query', 'topic', 'time_range'], additionalProperties: false },
  },
  {
    type: 'function', clientOnly: true, name: 'play_music', description: 'Play a song, an artist or a kind of music from YouTube in the APEX music player in the user’s browser. Use it whenever the user asks to play, put on or listen to music, a song, an artist or a genre. For a vague request such as "any Bollywood music", use "latest Bollywood hit songs".',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'Song name, artist or genre to play, for example "Kesariya Arijit Singh" or "latest Bollywood hit songs"' } }, required: ['query'], additionalProperties: false },
  },
  {
    type: 'function', name: 'get_weather', description: 'Get the current weather and a 3-day forecast for a place. Pass an empty string to use the user’s own location.',
    parameters: { type: 'object', properties: { location: { type: 'string', description: 'City name, for example "Mumbai" or "Paris, France". Empty string means the user’s own location.' } }, required: ['location'], additionalProperties: false },
  },
  {
    type: 'function', name: 'find_place', description: 'Look up a city, town or region: its country, coordinates, timezone and population. Use for "where is X" questions.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'Place name, for example "Jaipur" or "Springfield, Illinois"' } }, required: ['query'], additionalProperties: false },
  },
  {
    type: 'function', name: 'get_my_location', description: 'Find the user’s own approximate location (city, region, country, timezone). Use when the user asks where they are or for something "near me". If it fails, ask the user which city they are in.',
    parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
  {
    type: 'function', name: 'get_current_time', description: 'Get the current local date and time. Use this when the user asks what time or day it is.',
    parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
  {
    type: 'function', name: 'calculate', description: 'Calculate a basic arithmetic expression. Only use for arithmetic, not general code.',
    parameters: { type: 'object', properties: { expression: { type: 'string', description: 'Arithmetic, for example (12 + 8) / 4' } }, required: ['expression'], additionalProperties: false },
  },
  {
    type: 'function', name: 'create_task', description: 'Create a task in the user’s APEX task list.',
    parameters: { type: 'object', properties: { title: { type: 'string' }, description: { type: ['string', 'null'] }, priority: { type: 'string', enum: ['low', 'medium', 'high'] } }, required: ['title', 'description', 'priority'], additionalProperties: false },
  },
  {
    type: 'function', name: 'list_tasks', description: 'List tasks. Use status all to include every task.',
    parameters: { type: 'object', properties: { status: { type: 'string', enum: ['all', 'todo', 'in_progress', 'done'] } }, required: ['status'], additionalProperties: false },
  },
  {
    type: 'function', name: 'update_task_status', description: 'Update an existing task status. First find its id using list_tasks if needed.',
    parameters: { type: 'object', properties: { task_id: { type: 'string' }, status: { type: 'string', enum: ['todo', 'in_progress', 'done'] } }, required: ['task_id', 'status'], additionalProperties: false },
  },
  {
    type: 'function', name: 'create_reminder', description: 'Create a reminder. due_at must be a future ISO-8601 timestamp with timezone offset; ask the user for a time if unclear.',
    parameters: { type: 'object', properties: { title: { type: 'string' }, due_at: { type: 'string', description: 'ISO-8601 timestamp with timezone offset, e.g. 2026-10-25T17:30:00+05:30' }, notes: { type: ['string', 'null'] } }, required: ['title', 'due_at', 'notes'], additionalProperties: false },
  },
  {
    type: 'function', name: 'list_reminders', description: 'List upcoming, due, or completed reminders.',
    parameters: { type: 'object', properties: { include_completed: { type: 'boolean' } }, required: ['include_completed'], additionalProperties: false },
  },
  {
    type: 'function', name: 'complete_reminder', description: 'Mark a reminder as complete using its id.',
    parameters: { type: 'object', properties: { reminder_id: { type: 'string' } }, required: ['reminder_id'], additionalProperties: false },
  },
  {
    type: 'function', name: 'create_note', description: 'Create a note in the user’s APEX notes. Do not save sensitive secrets.',
    parameters: { type: 'object', properties: { title: { type: 'string' }, content: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } }, required: ['title', 'content', 'tags'], additionalProperties: false },
  },
  {
    type: 'function', name: 'search_notes', description: 'Search note titles, content, and tags.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false },
  },
  {
    type: 'function', name: 'save_memory', description: 'Save a short user preference or fact only when the user explicitly asks APEX to remember it.',
    parameters: { type: 'object', properties: { content: { type: 'string' } }, required: ['content'], additionalProperties: false },
  },
  {
    type: 'function', name: 'list_memories', description: 'List saved memories, but only when memory is enabled in settings.',
    parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
  {
    type: 'function', name: 'list_devices', description: 'List the devices (browsers) that are signed in to APEX Studio, with when each was last active.',
    parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
  {
    type: 'function', noMcp: true, name: 'draft_email', description: 'Prepare an email from the user’s Gmail. It is NOT sent. Use when the user asks to email, mail or send a message to someone. "to" is an email address or the name of a saved contact. Write the subject and the full message yourself from what the user wants, in the language they use. If the user spoke an address aloud, write it as text ("john at gmail dot com" becomes john@gmail.com). Afterwards read the draft to the user and ask if you should send it.',
    parameters: { type: 'object', properties: { to: { type: 'string', description: 'Email address, or a saved contact name such as "Amit". Several: separate with commas.' }, subject: { type: 'string' }, body: { type: 'string', description: 'The full email text, polite and clear, ending with the user’s name only if they gave it' } }, required: ['to', 'subject', 'body'], additionalProperties: false },
  },
  {
    type: 'function', noMcp: true, name: 'confirm_send_email', description: 'Send the email that was drafted with draft_email. Only call it after the user has said yes in a message that came AFTER you read the draft to them. Never in the same reply as draft_email.',
    parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
  {
    type: 'function', noMcp: true, name: 'cancel_email', description: 'Throw away the drafted email when the user says no or cancel.',
    parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
  {
    type: 'function', noMcp: true, name: 'save_contact', description: 'Save a person’s name and email address so the user can say "email Amit" later. Use only when the user asks to save or remember a contact.',
    parameters: { type: 'object', properties: { name: { type: 'string' }, email: { type: 'string' } }, required: ['name', 'email'], additionalProperties: false },
  },
  {
    type: 'function', noMcp: true, name: 'list_contacts', description: 'List the saved email contacts (name and address).',
    parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
  {
    type: 'function', name: 'forget_memory', description: 'Delete one saved memory by id, or all memories only when the user explicitly asks to forget them.',
    parameters: { type: 'object', properties: { memory_id: { type: ['string', 'null'] }, all: { type: 'boolean' } }, required: ['memory_id', 'all'], additionalProperties: false },
  },
];

function safeArithmetic(expression) {
  const source = String(expression).replace(/\s+/g, '');
  if (!source || source.length > 100 || !/^[0-9.+*/()%\-^]+$/.test(source)) throw new Error('Use numbers and arithmetic symbols only.');
  const tokens = source.match(/\d*\.?\d+(?:e[+-]?\d+)?|[()+*/%\-^]/gi) || [];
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
    if (!token || !/^\d/.test(token)) throw new Error('Expected a number.');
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

const timestamp = () => new Date().toISOString();

// ctx.turnId is set only by the web assistant (one id per chat turn). Email tools refuse to run without it, so voice-device and MCP
// callers can never send mail directly, and a draft can never be confirmed in the same turn that wrote it.
export async function executeTool(name, args = {}, ctx = {}) {
  const now = timestamp();
  if (/^(?:draft_email|confirm_send_email|cancel_email|save_contact|list_contacts)$/.test(name) && !ctx.turnId) throw new Error('Email can only be used from the APEX assistant chat.');
  switch (name) {
    case 'draft_email': return draftEmail(args, ctx);
    case 'confirm_send_email': return await confirmEmail(ctx);
    case 'cancel_email': return cancelEmail();
    case 'save_contact': return { success: true, contact: await saveContact({ name: args.name, email: args.email }) };
    case 'list_contacts': return { contacts: listContacts().map(({ name, email }) => ({ name, email })) };
    case 'get_current_time': {
      const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'full', timeStyle: 'long', timeZone: 'Asia/Kolkata' }).format(new Date());
      return { date, timezone: 'Asia/Kolkata' };
    }
    case 'play_music': {
      const query = String(args.query || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      if (query.length < 2) throw new Error('Tell me which song, artist or kind of music to play.');
      logActivity('music', `Music requested: ${query}`);
      return { success: true, query, status: 'Started in the APEX music player in the user’s browser. Tell the user briefly what is playing.' };
    }
    case 'list_devices': return { devices: listDevices() };
    case 'calculate': return { expression: args.expression, result: safeArithmetic(args.expression) };
    case 'web_search': {
      const result = await webSearch({ query: args.query, topic: args.topic, timeRange: args.time_range });
      logActivity('search', `Web search (${result.topic}): ${String(args.query || '').slice(0, 80)}`);
      return result;
    }
    case 'get_weather': {
      const result = await getWeather({ location: args.location });
      logActivity('search', `Weather lookup: ${result.location}`);
      return result;
    }
    case 'find_place': return await findPlace({ query: args.query });
    case 'get_my_location': return await getMyLocation();
    case 'create_task': {
      const title = String(args.title || '').trim().slice(0, 160);
      if (!title) throw new Error('A task needs a title.');
      const item = { id: createId(), title, description: String(args.description || '').slice(0, 1000), priority: ['low', 'medium', 'high'].includes(args.priority) ? args.priority : 'medium', status: 'todo', dueAt: null, sample: false, createdAt: now, updatedAt: now };
      await updateState((draft) => { draft.tasks.unshift(item); });
      logActivity('task', `Task created: ${item.title}`);
      return { success: true, task: item };
    }
    case 'list_tasks': {
      const tasks = getState().tasks.filter((item) => args.status === 'all' || item.status === args.status);
      return { count: tasks.length, tasks: tasks.map(({ id, title, description, priority, status, dueAt }) => ({ id, title, description, priority, status, dueAt })) };
    }
    case 'update_task_status': {
      let updated;
      await updateState((draft) => {
        updated = draft.tasks.find((item) => item.id === args.task_id);
        if (updated) { updated.status = args.status; updated.updatedAt = now; }
      });
      if (!updated) throw new Error('I could not find that task. Ask me to list your tasks first.');
      logActivity('task', `Task updated: ${updated.title} → ${updated.status}`);
      return { success: true, task: updated };
    }
    case 'create_reminder': {
      const dueDate = new Date(args.due_at);
      if (!String(args.due_at || '').includes('T') || Number.isNaN(dueDate.getTime())) throw new Error('Please provide a valid date and time.');
      if (dueDate.getTime() <= Date.now()) throw new Error('That time is in the past. Please choose a future time.');
      if (!/[+-]\d{2}:?\d{2}$|Z$/.test(args.due_at)) throw new Error('Please include a timezone offset, such as +05:30 for India.');
      const item = { id: createId(), title: String(args.title || 'Reminder').trim().slice(0, 160), dueAt: dueDate.toISOString(), notes: String(args.notes || '').slice(0, 1000), status: 'upcoming', notified: false, sample: false, createdAt: now, updatedAt: now };
      await updateState((draft) => { draft.reminders.unshift(item); });
      logActivity('reminder', `Reminder created: ${item.title}`);
      return { success: true, reminder: item };
    }
    case 'list_reminders': {
      const reminders = getState().reminders.filter((item) => args.include_completed || item.status !== 'complete');
      return { count: reminders.length, reminders };
    }
    case 'complete_reminder': {
      let updated;
      await updateState((draft) => {
        updated = draft.reminders.find((item) => item.id === args.reminder_id);
        if (updated) { updated.status = 'complete'; updated.updatedAt = now; }
      });
      if (!updated) throw new Error('I could not find that reminder.');
      logActivity('reminder', `Reminder completed: ${updated.title}`);
      return { success: true, reminder: updated };
    }
    case 'create_note': {
      const title = String(args.title || '').trim().slice(0, 160);
      const content = String(args.content || '').trim().slice(0, 10000);
      if (!title || !content) throw new Error('A note needs both a title and content.');
      const item = { id: createId(), title, content, tags: Array.isArray(args.tags) ? args.tags.map((tag) => String(tag).slice(0, 32)).slice(0, 8) : [], sample: false, createdAt: now, updatedAt: now };
      await updateState((draft) => { draft.notes.unshift(item); });
      logActivity('note', `Note created: ${item.title}`);
      return { success: true, note: item };
    }
    case 'search_notes': {
      const query = String(args.query || '').toLowerCase().trim();
      const notes = getState().notes.filter((item) => `${item.title} ${item.content} ${(item.tags || []).join(' ')}`.toLowerCase().includes(query));
      return { count: notes.length, notes: notes.slice(0, 10).map(({ id, title, content, tags }) => ({ id, title, content, tags })) };
    }
    case 'save_memory': {
      const state = getState();
      if (!state.settings.memoryEnabled) throw new Error('Memory is turned off. Open Settings and enable memory before saving a fact.');
      const content = String(args.content || '').trim().slice(0, 500);
      if (!content) throw new Error('Please provide a memory to save.');
      const item = { id: createId(), content, createdAt: now };
      await updateState((draft) => { draft.memories.unshift(item); });
      logActivity('memory', 'A memory was saved at the user’s request.');
      return { success: true, memory: item };
    }
    case 'list_memories': {
      const state = getState();
      if (!state.settings.memoryEnabled) throw new Error('Memory is turned off. Enable it in Settings first.');
      return { memories: state.memories };
    }
    case 'forget_memory': {
      const state = getState();
      if (!state.settings.memoryEnabled) throw new Error('Memory is turned off.');
      let removed = 0;
      await updateState((draft) => {
        const before = draft.memories.length;
        if (args.all) draft.memories = [];
        else if (args.memory_id) draft.memories = draft.memories.filter((item) => item.id !== args.memory_id);
        removed = before - draft.memories.length;
      });
      logActivity('memory', args.all ? 'All saved memories were removed.' : 'A saved memory was removed.');
      return { success: true, removed };
    }
    default: throw new Error(`Unknown tool: ${name}`);
  }
}

export function parseDemoCommand(rawText) {
  const text = String(rawText || '').trim();
  const lower = text.toLowerCase();
  const tasks = getState().tasks;
  const reminders = getState().reminders;
  const notes = getState().notes;

  if (/^(help|what can you do|show commands|capabilities)\b/.test(lower)) {
    return { text: 'In demo mode, try these commands:\n\n• “Add a task to test the microphone”\n• “Show my tasks”\n• “Mark the OLED task done”\n• “Calculate (12 + 8) / 4”\n• “Remind me to test audio in 10 minutes”\n• “Save a note called Wiring with content: check I2S pins”\n• “What time is it?”\n• “What’s the weather in Delhi?”\n• “Tell me the latest news about Nvidia”\n• “Today’s news”\n\nConnect an API key in `.env` to use the full AI assistant and natural-language tool selection.', actions: [] };
  }
  if (/\b(what time|current time|what day|today's date|current date)\b/.test(lower)) {
    return { text: `Current time in India: ${new Intl.DateTimeFormat('en-IN', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date())}.`, actions: [] };
  }
  const calcMatch = text.match(/^(?:calculate|compute|what is|what's)\s+(.+?)\??$/i);
  if (calcMatch && /^[0-9 .()+*/%^-]+$/.test(calcMatch[1]) && /[0-9]/.test(calcMatch[1]) && /[+*/%^-]/.test(calcMatch[1])) {
    try { return { text: `${calcMatch[1]} = ${safeArithmetic(calcMatch[1])}`, actions: [{ type: 'calculate' }] }; }
    catch (error) { return { text: error.message, actions: [] }; }
  }
  const addTask = text.match(/^(?:please\s+)?(?:add|create|make)\s+(?:a\s+)?task(?:\s+to|\s+called|\s+for|\s*:\s*)\s*(.+)$/i);
  if (addTask) {
    const title = addTask[1].trim().replace(/[.!?]+$/, '');
    return { text: `I added “${title}” to your task list.`, actions: [{ type: 'create_task', title, priority: 'medium' }] };
  }
  if (/\b(show|list|what are|display)\b/.test(lower) && /\b(tasks|to-dos|todo list)\b/.test(lower)) {
    const open = tasks.filter((task) => task.status !== 'done');
    return { text: open.length ? `You have ${open.length} open task${open.length === 1 ? '' : 's'}:\n\n${open.map((task, i) => `${i + 1}. ${task.title} · ${task.priority} priority`).join('\n')}\n\nOpen the Tasks page to update them.` : 'You have no open tasks. Your task list is clear.', actions: [] };
  }
  const completeMatch = text.match(/\b(?:mark|set|complete|finish)\b.*?\b(.+?)\s+(?:as\s+)?(?:done|complete|completed)$/i);
  if (completeMatch) {
    const query = completeMatch[1].replace(/^(?:the\s+)?(?:task\s+)?/i, '').toLowerCase();
    const task = tasks.find((item) => item.title.toLowerCase().includes(query) || query.includes(item.title.toLowerCase()));
    if (task) return { text: `Done — “${task.title}” is marked complete.`, actions: [{ type: 'update_task_status', taskId: task.id, status: 'done' }] };
    return { text: 'I could not match that to a task. Try “show my tasks” and use the task title.', actions: [] };
  }
  const reminderMatch = text.match(/^(?:please\s+)?remind me to\s+(.+?)\s+in\s+(\d+)\s+(minute|minutes|min|hour|hours|day|days)$/i);
  if (reminderMatch) {
    const title = reminderMatch[1].trim().replace(/[.!?]+$/, '');
    const amount = Number(reminderMatch[2]);
    const unit = reminderMatch[3].toLowerCase();
    const multiplier = unit.startsWith('min') ? 60000 : unit.startsWith('hour') ? 3600000 : 86400000;
    const dueAt = new Date(Date.now() + amount * multiplier).toISOString();
    return { text: `Reminder set: “${title}” for ${new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(dueAt))}. Keep APEX Studio open for in-app due alerts.`, actions: [{ type: 'create_reminder', title, dueAt, notes: '' }] };
  }
  const noteMatch = text.match(/^save a note(?: called| titled)?\s+(.+?)\s+with content:\s*(.+)$/i);
  if (noteMatch) {
    const title = noteMatch[1].trim(); const content = noteMatch[2].trim();
    return { text: `Saved the note “${title}”.`, actions: [{ type: 'create_note', title, content, tags: ['demo'] }] };
  }
  if (/\b(show|list|find|search)\b/.test(lower) && /\b(notes?)\b/.test(lower)) {
    return { text: notes.length ? `You have ${notes.length} note${notes.length === 1 ? '' : 's'}:\n\n${notes.map((note, i) => `${i + 1}. ${note.title}`).join('\n')}\n\nOpen Memory & Notes to read or edit them.` : 'There are no notes yet.', actions: [] };
  }
  return { text: 'I’m running in demo mode, so I can only understand a small set of starter commands. Type “help” to see them, or add your Groq API key in `.env` to enable the full assistant. Your data stays on this computer.', actions: [] };
}

export async function executeDemoCommand(parsed) {
  const results = [];
  for (const action of parsed.actions || []) {
    try {
      if (action.type === 'create_task') results.push(await executeTool('create_task', { title: action.title, description: null, priority: action.priority }));
      else if (action.type === 'update_task_status') results.push(await executeTool('update_task_status', { task_id: action.taskId, status: action.status }));
      else if (action.type === 'create_reminder') results.push(await executeTool('create_reminder', { title: action.title, due_at: action.dueAt, notes: action.notes }));
      else if (action.type === 'create_note') results.push(await executeTool('create_note', { title: action.title, content: action.content, tags: action.tags }));
    } catch (error) { results.push({ error: error.message }); }
  }
  return results;
}
