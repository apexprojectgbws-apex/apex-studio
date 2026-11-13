import { config } from './config.js';
import { logActivity } from './store.js';
import { TOOL_DEFINITIONS, executeTool, parseDemoCommand, executeDemoCommand } from './tools.js';

const SYSTEM_INSTRUCTIONS = `You are APEX, a helpful assistant inside APEX Studio. Use plain, friendly language and keep spoken-style answers concise unless the user asks for depth. The user is building a school science-exhibition assistant. Be honest about what you have and have not done. Use available tools when they genuinely help; never claim a task, note, reminder, calculation, or memory was saved unless the tool succeeded. If the time for a reminder is unclear, ask one brief question instead of guessing. The current local timezone for the user is Asia/Kolkata (UTC+05:30). Convert reminder times to ISO 8601 with the correct offset. Save a memory only when the user explicitly asks you to remember something; do not store credentials or sensitive secrets. For money transfers, purchases, phone calls, or other external high-impact actions, do not pretend they are implemented. This starter app can manage local tasks, reminders, notes, and opt-in memories only. When a tool errors, explain the issue simply and suggest a safe next step.`;

// Groq uses the OpenAI-compatible Chat Completions tool schema.
const GROQ_TOOLS = TOOL_DEFINITIONS.map(({ name, description, parameters }) => ({
  type: 'function',
  function: { name, description, parameters },
}));

function extractMessageText(message) {
  if (typeof message?.content === 'string') return message.content.trim();
  if (Array.isArray(message?.content)) {
    return message.content.map((part) => typeof part?.text === 'string' ? part.text : '').join('\n').trim();
  }
  return '';
}

function parsePayload(raw) {
  try { return JSON.parse(raw); }
  catch { return { error: { message: raw.slice(0, 500) } }; }
}

function publicError(message) {
  if (/fetch failed|ENOTFOUND|ECONNRESET|ETIMEDOUT|networkerror|failed to fetch/i.test(message)) return 'APEX could not reach Groq. Check that this computer has internet access, then use Connections → Test connection again.';
  if (/incorrect api key|invalid api key|authentication|unauthorized|invalid_api_key/i.test(message)) return 'Groq rejected the API key. Check GROQ_API_KEY in your private .env file; do not paste the key into chat or browser code.';
  if (/quota|billing|insufficient_quota|payment required/i.test(message)) return 'Your Groq account may have reached a usage or billing limit. Check the Groq console and account limits.';
  if (/model.*not found|does not exist|decommissioned/i.test(message)) return 'That model is not available on Groq. Open Settings and choose an active model, such as openai/gpt-oss-120b.';
  if (/rate limit|too many requests/i.test(message)) return 'Groq rate limit reached. Wait briefly and try again.';
  if (/tool|function/i.test(message) && /invalid|unsupported|schema/i.test(message)) return `Groq rejected a tool definition: ${message.slice(0, 180)}`;
  return `The Groq AI request failed: ${message.slice(0, 250)}`;
}

async function requestCompletion(messages, settings, signal, { useTools = true, maxTokens = 1200 } = {}) {
  const model = settings.model || config.model;
  const effort = ['low', 'medium', 'high'].includes(settings.reasoningEffort) ? settings.reasoningEffort : config.reasoningEffort;
  const response = await fetch(`${config.apiBaseUrl}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages,
      ...(useTools ? { tools: GROQ_TOOLS, tool_choice: 'auto' } : {}),
      max_completion_tokens: maxTokens,
      reasoning_effort: effort,
    }),
    signal,
  });
  const payload = parsePayload(await response.text());
  if (!response.ok) {
    const error = new Error(payload?.error?.message || `Groq returned HTTP ${response.status}.`);
    error.status = response.status;
    throw error;
  }
  const message = payload?.choices?.[0]?.message;
  if (!message) throw new Error('Groq returned an empty completion. Try a shorter prompt or another model.');
  return { message, model };
}

export async function chat({ messages, settings = {} }) {
  const cleaned = (Array.isArray(messages) ? messages : []).slice(-16).map((message) => ({
    role: message.role === 'assistant' ? 'assistant' : 'user',
    content: String(message.content || '').slice(0, 12000),
  })).filter((message) => message.content.trim());
  if (!cleaned.length || cleaned.at(-1).role !== 'user') throw new Error('Send a message to start a chat.');

  if (!config.apiKey) {
    if (!config.demoMode) throw new Error('No Groq API key is configured. Add GROQ_API_KEY to .env, then restart APEX Studio.');
    const parsed = parseDemoCommand(cleaned.at(-1).content);
    const results = await executeDemoCommand(parsed);
    const failed = results.find((item) => item?.error);
    const responseText = failed ? `${failed.error}\n\nPlease check the task or reminder time and try again.` : parsed.text;
    logActivity('chat', 'A demo-mode conversation turn completed.');
    return { text: responseText, mode: 'demo', toolsUsed: (parsed.actions || []).map((item) => item.type), settings: { model: settings.model || config.model } };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.requestTimeoutMs);
  try {
    const conversation = [{ role: 'system', content: SYSTEM_INSTRUCTIONS }, ...cleaned];
    const toolsUsed = [];
    let finalText = '';
    let usedModel = settings.model || config.model;

    // Run a bounded tool-call loop so a model cannot trigger an endless action chain.
    for (let round = 0; round < 5; round += 1) {
      const result = await requestCompletion(conversation, settings, controller.signal);
      const assistantMessage = result.message;
      usedModel = result.model;
      const calls = Array.isArray(assistantMessage.tool_calls) ? assistantMessage.tool_calls : [];
      if (!calls.length) {
        finalText = extractMessageText(assistantMessage);
        break;
      }

      // The assistant tool-call message must be included before its tool results.
      conversation.push({
        role: 'assistant',
        content: assistantMessage.content ?? null,
        tool_calls: calls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.function?.name || '', arguments: call.function?.arguments || '{}' },
        })),
      });

      for (const call of calls) {
        const name = String(call.function?.name || '');
        let output;
        try {
          const args = typeof call.function?.arguments === 'string'
            ? JSON.parse(call.function.arguments || '{}')
            : (call.function?.arguments || {});
          output = await executeTool(name, args);
          toolsUsed.push(name);
        } catch (error) {
          output = { error: error.message || 'Tool execution failed.' };
        }
        conversation.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(output) });
      }
    }

    if (!finalText) throw new Error('Groq did not return a final text response after tool use. Try a shorter request.');
    logActivity('chat', `Groq AI conversation turn completed${toolsUsed.length ? ` (tools: ${toolsUsed.join(', ')})` : ''}.`);
    return { text: finalText, mode: 'live', toolsUsed, settings: { model: usedModel } };
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('The AI request took too long. Try a shorter message or a faster model.');
    throw new Error(publicError(error.message || 'Unknown Groq API error'));
  } finally {
    clearTimeout(timer);
  }
}

export async function testConnection(settings = {}) {
  if (!config.apiKey) throw new Error('No Groq API key is configured. Add GROQ_API_KEY to .env, save the file, and restart APEX Studio.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const result = await requestCompletion([
      { role: 'system', content: 'You are testing a connection. Reply with exactly: APEX Groq connection successful.' },
      { role: 'user', content: 'APEX API connection test' },
    ], settings, controller.signal);
    const text = extractMessageText(result.message);
    logActivity('system', `Groq API connection test succeeded with ${result.model}.`);
    return { success: true, model: result.model, text: text || 'Connected' };
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('The Groq API connection test timed out after 20 seconds.');
    throw new Error(publicError(error.message || 'Unknown Groq API error'));
  } finally {
    clearTimeout(timer);
  }
}

// One plain completion (no tools), used for the daily summary.
export async function summarizeText(prompt, settings = {}) {
  if (!config.apiKey) throw new Error('No Groq API key is configured.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const result = await requestCompletion([
      { role: 'system', content: 'You write short, friendly daily summaries for a school science-exhibition team building the APEX voice assistant. Use plain language, 4 to 7 short lines, no markdown headings. Only use facts given to you.' },
      { role: 'user', content: prompt },
    ], settings, controller.signal, { useTools: false, maxTokens: 700 });
    const text = extractMessageText(result.message);
    if (!text) throw new Error('The model returned an empty summary.');
    return text;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('The summary request took too long.');
    throw new Error(publicError(error.message || 'Unknown Groq API error'));
  } finally {
    clearTimeout(timer);
  }
}
