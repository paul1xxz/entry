'use strict';
// Main-process part of Duo minigames (copy into src/ when restoring; see README.md).
// The renderer never sees the party id: it only gets the room id, a salted SHA-256 of it.
// Both duo players compute the same room id because the salt is the same in every copy of
// the app; the relay only ever sees the hash.
const crypto = require('node:crypto');

const ROOM_SALT = 'scoutboard/duo-minigames/v1';
// Paste the workers.dev address of your deployed relay here (README: "Going live").
// Empty = relay off; only the local test mode works. No key or token is stored in the app.
const RELAY_URL = '';

/** Salted SHA-256 (hex) of a party id, or null if there is none. */
function roomIdFor(partyId, salt = ROOM_SALT) {
  if (typeof partyId !== 'string' || !partyId.trim()) return null;
  return crypto.createHash('sha256').update(`${salt}\n${partyId.trim().toLowerCase()}`).digest('hex');
}

/**
 * What the renderer may know about a duo: the room id and the partner's display name, nothing else.
 * `party` is the parsed GET parties/v1/parties/{id} the app already reads ({ ID, Members: [...] }).
 */
function duoInfo(party, selfId, nameOf) {
  if (!party || !party.ID || !Array.isArray(party.Members)) return { duo: false };
  const others = party.Members.filter((m) => m && m.Subject !== selfId);
  if (party.Members.length !== 2 || others.length !== 1) return { duo: false, size: party.Members.length };
  return { duo: true, room: roomIdFor(party.ID), partner: (nameOf && nameOf(others[0].Subject)) || 'your duo', relay: RELAY_URL || null };
}

/** ipcMain.handle('minigames:duo') → duoInfo of the current party. */
function registerMinigamesIpc(ipcMain, getDuo) {
  ipcMain.handle('minigames:duo', async () => {
    try { return await getDuo(); } catch (e) { return { duo: false }; }
  });
}

module.exports = { roomIdFor, duoInfo, registerMinigamesIpc, ROOM_SALT, RELAY_URL };
