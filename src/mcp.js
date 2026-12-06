// APEX Studio as an MCP server (Model Context Protocol), so Claude Desktop, Cursor, Claude Code or any other
// MCP client can use APEX's tools: tasks, reminders, notes, memory, weather, web search, time, and signed-in devices.
//
// Transport: "Streamable HTTP", POST /mcp with JSON-RPC 2.0 (one JSON answer per request, no streaming needed).
// For clients that only speak stdio, scripts/mcp-stdio.js forwards to this endpoint.
import crypto from 'node:crypto';
import { config } from './config.js';
import { TOOL_DEFINITIONS, executeTool } from './tools.js';

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'apex-studio', title: 'APEX Studio', version: '1.0.0' };

// The assistant's tool schemas list every field as required (a rule of its own API). MCP clients are happier when
// optional fields (the ones that may be null) are really optional, so those are dropped from "required".
function toMcpTool({ name, description, parameters }) {
  const schema = JSON.parse(JSON.stringify(parameters || { type: 'object', properties: {} }));
  const nullable = (property) => Array.isArray(property?.type) && property.type.includes('null');
  schema.required = (schema.required || []).filter((key) => !nullable(schema.properties?.[key]));
  for (const property of Object.values(schema.properties || {})) {
    if (nullable(property)) property.type = property.type.filter((type) => type !== 'null')[0] || 'string';
  }
  delete schema.additionalProperties;
  return { name, description, inputSchema: schema };
}
// Tools that only work inside the APEX web page (such as starting a song in its player, or sending email) are not offered to MCP clients.
const mcpDefinitions = () => TOOL_DEFINITIONS.filter((tool) => !tool.clientOnly && !tool.noMcp);
export const mcpTools = () => mcpDefinitions().map(toMcpTool);

const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

// Handles ONE JSON-RPC message. Returns the response object, or null for notifications (which get no answer).
export async function handleMcpMessage(message) {
  if (!message || typeof message !== 'object' || Array.isArray(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return fail(message?.id, -32600, 'Invalid request.');
  }
  const { id, method, params = {} } = message;
  const isNotification = id === undefined || id === null;
  if (isNotification) return null; // notifications/initialized, notifications/cancelled, ...
  switch (method) {
    case 'initialize': {
      const wanted = String(params.protocolVersion || '');
      return ok(id, {
        protocolVersion: PROTOCOLS.includes(wanted) ? wanted : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: 'APEX Studio tools: tasks, reminders, notes, saved memories, weather, web search, time, and signed-in devices (list_devices).',
      });
    }
    case 'ping': return ok(id, {});
    case 'tools/list': return ok(id, { tools: mcpTools() });
    case 'tools/call': {
      const name = String(params.name || '');
      if (!mcpDefinitions().some((tool) => tool.name === name)) return fail(id, -32602, `Unknown tool: ${name}`);
      const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments : {};
      try {
        const output = await executeTool(name, args);
        return ok(id, { content: [{ type: 'text', text: JSON.stringify(output, null, 2) }], isError: false });
      } catch (error) {
        // Tool problems are reported inside the result so the model can read them and react.
        return ok(id, { content: [{ type: 'text', text: String(error?.message || 'The tool failed.') }], isError: true });
      }
    }
    default: return fail(id, -32601, `Method not found: ${method}`);
  }
}

function safeEqual(a, b) {
  return crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());
}
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// Who may use /mcp: with APEX_MCP_TOKEN set, only callers that send it ("Authorization: Bearer <token>").
// Without a token, only programs on this same computer (and never through a proxy or hosting platform).
export function mcpAuthorized(request) {
  const header = String(request.headers.authorization || '');
  if (config.mcpToken) return header.startsWith('Bearer ') && safeEqual(header.slice(7).trim(), config.mcpToken);
  return LOOPBACK.has(request.socket.remoteAddress || '') && !request.headers['x-forwarded-for'] && !request.headers.forwarded;
}

// Full HTTP handler. `readBody` and `send` come from server.js so limits and headers stay in one place.
export async function handleMcpRequest(request, response, { readBody, send }) {
  if (request.method === 'GET' || request.method === 'DELETE') { response.setHeader('Allow', 'POST'); return send(405, { error: 'This MCP endpoint answers POST requests only.' }); }
  if (request.method !== 'POST') return send(405, { error: 'Method not allowed.' });
  if (!mcpAuthorized(request)) {
    response.setHeader('WWW-Authenticate', 'Bearer realm="apex-mcp"');
    return send(401, { error: config.mcpToken ? 'A valid MCP token is required (Authorization: Bearer <APEX_MCP_TOKEN>).' : 'Set APEX_MCP_TOKEN in .env to use MCP from another computer.' });
  }
  let body;
  try { body = await readBody(request); } catch (error) { return send(error.status || 400, fail(null, -32700, 'Could not read the request.')); }
  if (Array.isArray(body)) {
    const answers = (await Promise.all(body.map(handleMcpMessage))).filter(Boolean);
    if (!answers.length) { response.writeHead(202); return response.end(); }
    return send(200, answers);
  }
  const answer = await handleMcpMessage(body);
  if (!answer) { response.writeHead(202); return response.end(); }
  return send(200, answer);
}
