// Devices signed in to APEX Studio (browsers), as one list. Used by the assistant's list_devices tool and the MCP server.
import { getState } from './store.js';

const fresh = (item) => !item.expiresAt || new Date(item.expiresAt).getTime() > Date.now();

export function listDevices() {
  const state = getState();
  return (state.devices || []).filter(fresh).map((device) => ({
    id: device.id, name: device.name || 'Browser', kind: `browser (${device.type || 'desktop'})`, lastSeenAt: device.lastSeenAt || null,
  }));
}
