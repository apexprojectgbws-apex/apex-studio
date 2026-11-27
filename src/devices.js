// Connected devices, as one list, plus the command queue for XiaoZhi devices.
// Used by the assistant's device tools, the MCP server and the /api/xiaozhi/commands endpoint.
import { config } from './config.js';
import { getState, updateState, createId, logActivity } from './store.js';

const COMMAND_LIFETIME_MS = 5 * 60 * 1000;
const clean = (value, max) => String(value ?? '').trim().slice(0, max);
const fresh = (item) => !item.expiresAt || new Date(item.expiresAt).getTime() > Date.now();

// Every device APEX knows about. Only XiaoZhi devices can be sent commands (they pick them up from the server).
export function listDevices() {
  const state = getState();
  const found = new Map();
  for (const device of state.xiaozhiDevices || []) {
    found.set(device.id, { id: device.id, name: device.name || device.id, kind: 'xiaozhi', canReceiveCommands: false, lastSeenAt: device.lastSeenAt || null });
  }
  for (const { deviceId } of config.xiaozhiDeviceTokens) {
    const entry = found.get(deviceId) || { id: deviceId, name: deviceId, kind: 'xiaozhi', lastSeenAt: null };
    entry.canReceiveCommands = true; // it has its own token, so it can poll for commands
    found.set(deviceId, entry);
  }
  const list = [...found.values()];
  for (const device of (state.devices || []).filter(fresh)) {
    list.push({ id: device.id, name: device.name || 'Browser', kind: `browser (${device.type || 'desktop'})`, canReceiveCommands: false, lastSeenAt: device.lastSeenAt || null });
  }
  return list;
}

// Find a command target by id or by (part of) its name. With no hint, the only command-ready device is used.
export function resolveTarget(hint = '') {
  const targets = listDevices().filter((device) => device.canReceiveCommands);
  if (!targets.length) throw new Error('No device can receive commands yet. A XiaoZhi device needs its own token in APEX_VOICE_DEVICE_TOKENS (see docs/MCP.md).');
  const wanted = clean(hint, 120).toLowerCase();
  if (!wanted) {
    if (targets.length === 1) return targets[0];
    throw new Error(`Several devices are available, so say which one: ${targets.map((device) => `${device.name} (${device.id})`).join(', ')}.`);
  }
  const exact = targets.find((device) => device.id.toLowerCase() === wanted || device.name.toLowerCase() === wanted);
  const partial = targets.filter((device) => device.id.toLowerCase().includes(wanted) || device.name.toLowerCase().includes(wanted));
  const match = exact || (partial.length === 1 ? partial[0] : null);
  if (!match) throw new Error(`No command-ready device matches "${hint}". Available: ${targets.map((device) => `${device.name} (${device.id})`).join(', ')}.`);
  return match;
}

export async function queueDeviceCommand(deviceId, text) {
  const id = clean(deviceId, 120);
  const body = clean(text, 1000);
  if (!id) throw new Error('A device id is required.');
  if (!body) throw new Error('Command text is required.');
  const command = { id: createId(), deviceId: id, text: body, status: 'queued', createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + COMMAND_LIFETIME_MS).toISOString() };
  await updateState((draft) => {
    draft.xiaozhiCommands ||= [];
    draft.xiaozhiCommands = draft.xiaozhiCommands.filter((item) => item.status === 'queued' && new Date(item.expiresAt).getTime() > Date.now()).slice(-99);
    draft.xiaozhiCommands.push(command);
  });
  return command;
}

export async function sendDeviceCommand(hint, text) {
  const target = resolveTarget(hint);
  const command = await queueDeviceCommand(target.id, text);
  logActivity('device', `Command sent to ${target.name}: ${command.text.slice(0, 80)}`);
  return { success: true, device: { id: target.id, name: target.name }, command: { id: command.id, text: command.text, status: command.status, expiresAt: command.expiresAt }, note: 'Queued. The device runs it the next time it checks in (within a few seconds, for up to 5 minutes).' };
}
