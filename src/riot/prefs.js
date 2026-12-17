'use strict';
// VALORANT game settings as Riot stores them for each account (pure helpers).
//
// The game keeps most of its Settings menu (sensitivity, crosshairs, keybinds,
// HUD, minimap, audio, ...) on Riot's servers as the player preference
// "Ares.PlayerSettings". On the wire the settings are JSON, raw-deflated
// (no zlib header) and then base64-encoded:
//   GET  {prefs host}/playerPref/v3/getPreference/Ares.PlayerSettings
//        -> { type: 'Ares.PlayerSettings', data: '<base64>', modified }
//   PUT  {prefs host}/playerPref/v3/savePreference
//        <- { type: 'Ares.PlayerSettings', data: '<base64>' }
// The decoded JSON looks like:
//   { actionMappings: [{ name, key, bindIndex, characterName, alt, cmd, ctrl, shift }],
//     axisMappings: [], boolSettings / intSettings / floatSettings / stringSettings:
//     [{ settingEnum: 'EAresFloatSettingName::MouseSensitivity', value }],
//     roamingSetttingsVersion, settingsProfiles }
// (Sources: weedeej/ValorantCC src/Processor.cs + Utils.cs, techchrism
// valorant-api-docs local Settings endpoint, and several open-source
// settings-copy tools that agree on the format.)
//
// Graphics / video settings are NOT in here: they live in files on each PC.

const zlib = require('node:zlib');

const TYPE = 'Ares.PlayerSettings';
const ARRAYS = ['boolSettings', 'intSettings', 'floatSettings', 'stringSettings'];
const MAX_BYTES = 2 * 1024 * 1024; // a real settings document is a few tens of KB

class PrefsError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PrefsError';
    this.code = code;
  }
}

const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * True for something shaped like a settings document. Every known list must be
 * a list of objects; an empty object is allowed (an account that never changed
 * a setting has nothing stored, which means "all defaults").
 */
function isSettings(obj) {
  if (!isPlain(obj)) return false;
  for (const key of ARRAYS.concat(['actionMappings', 'axisMappings'])) {
    if (obj[key] === undefined || obj[key] === null) continue;
    if (!Array.isArray(obj[key])) return false;
    if (key !== 'axisMappings' && !obj[key].every(isPlain)) return false;
  }
  for (const key of ARRAYS) {
    for (const s of obj[key] || []) if (typeof s.settingEnum !== 'string') return false;
  }
  return true;
}

function fromBase64(text) {
  if (typeof text !== 'string' || !text.trim()) throw new PrefsError('BAD_DATA', 'No settings data');
  const s = text.trim();
  if (!/^[A-Za-z0-9+/]+=*$/.test(s)) throw new PrefsError('BAD_DATA', 'Settings data is not base64');
  let json;
  try {
    json = zlib.inflateRawSync(Buffer.from(s, 'base64'), { maxOutputLength: MAX_BYTES }).toString('utf8');
  } catch {
    throw new PrefsError('BAD_DATA', 'Settings data could not be unpacked');
  }
  let obj;
  try {
    obj = JSON.parse(json);
  } catch {
    throw new PrefsError('BAD_DATA', 'Settings data is not JSON');
  }
  if (!isSettings(obj)) throw new PrefsError('BAD_DATA', 'Settings data has an unexpected shape');
  return obj;
}

/**
 * Settings object from any of the shapes Riot hands out:
 *  - the base64 string itself,
 *  - the server envelope { type, data: '<base64>' },
 *  - the local Riot Client's { data: {...}, type } (already plain JSON),
 *  - a plain settings object.
 * Throws PrefsError('BAD_DATA') for anything else.
 */
function decode(raw) {
  if (typeof raw === 'string') return fromBase64(raw);
  if (!isPlain(raw)) throw new PrefsError('BAD_DATA', 'No settings data');
  if (typeof raw.data === 'string') return fromBase64(raw.data);
  if (isPlain(raw.data)) {
    if (!isSettings(raw.data)) throw new PrefsError('BAD_DATA', 'Settings data has an unexpected shape');
    return raw.data;
  }
  if (raw.type !== undefined || raw.data !== undefined) throw new PrefsError('BAD_DATA', 'Settings data has an unexpected shape');
  if (!isSettings(raw)) throw new PrefsError('BAD_DATA', 'Settings data has an unexpected shape');
  return raw;
}

/** base64(raw-deflate(JSON)), the server's format. */
function encode(obj) {
  if (!isSettings(obj)) throw new PrefsError('BAD_DATA', 'Not a settings document');
  const json = JSON.stringify(obj);
  if (Buffer.byteLength(json) > MAX_BYTES) throw new PrefsError('BAD_DATA', 'Settings document is too large');
  return zlib.deflateRawSync(Buffer.from(json, 'utf8')).toString('base64');
}

/** The short name of a setting: 'EAresFloatSettingName::MouseSensitivity' -> 'MouseSensitivity'. */
function shortName(settingEnum) {
  const s = String(settingEnum || '');
  const i = s.lastIndexOf('::');
  return i >= 0 ? s.slice(i + 2) : s;
}

function findValue(settings, list, name) {
  const arr = settings && Array.isArray(settings[list]) ? settings[list] : [];
  const hit = arr.find((s) => s && shortName(s.settingEnum) === name);
  return hit ? hit.value : undefined;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10000) / 10000 : null);

/** The crosshair profile currently in use, if the settings say. */
function currentCrosshair(settings) {
  const raw = findValue(settings, 'stringSettings', 'SavedCrosshairProfileData');
  if (typeof raw !== 'string' || raw.length > 200000) return null;
  let data;
  try {
    data = JSON.parse(raw);
    if (typeof data === 'string') data = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isPlain(data)) return null;
  const list = Array.isArray(data.Profiles) ? data.Profiles : Array.isArray(data.profiles) ? data.profiles : [];
  const idx = Number.isInteger(data.CurrentProfile) ? data.CurrentProfile : Number.isInteger(data.currentProfile) ? data.currentProfile : 0;
  const p = list[idx];
  return isPlain(p) ? p : null;
}

const CODE_RE = /^0;[A-Za-z0-9.;-]{1,400}$/;

/**
 * A crosshair code, only when the settings themselves carry one (stored next
 * to the profile). Codes are never made up here: a wrong code would import a
 * different crosshair, so unknown means null.
 */
function crosshairCode(settings) {
  const p = currentCrosshair(settings);
  if (p) {
    for (const [k, v] of Object.entries(p)) {
      if (/code/i.test(k) && typeof v === 'string' && CODE_RE.test(v.trim())) return v.trim();
    }
  }
  const s = findValue(settings, 'stringSettings', 'CrosshairCode');
  return typeof s === 'string' && CODE_RE.test(s.trim()) ? s.trim() : null;
}

/**
 * Best-effort summary for the window. Unknown values are null.
 * sensitivity: in-game "Sensitivity: Aim"; adsSensitivity / scopedSensitivity:
 * the ADS and scoped multipliers (null when never changed from the default).
 */
function summarize(settings) {
  const ok = isPlain(settings);
  const s = ok ? settings : {};
  const p = ok ? currentCrosshair(s) : null;
  const name = p && (typeof p.ProfileName === 'string' ? p.ProfileName : typeof p.profileName === 'string' ? p.profileName : null);
  return {
    sensitivity: num(findValue(s, 'floatSettings', 'MouseSensitivity')),
    adsSensitivity: num(findValue(s, 'floatSettings', 'MouseSensitivityADS')),
    scopedSensitivity: num(findValue(s, 'floatSettings', 'MouseSensitivityZoomed')),
    crosshairCode: ok ? crosshairCode(s) : null,
    crosshairName: name ? name.slice(0, 60) : null,
    keybindCount: Array.isArray(s.actionMappings) ? s.actionMappings.length : 0,
    settingCount: ARRAYS.reduce((n, k) => n + (Array.isArray(s[k]) ? s[k].length : 0), 0),
  };
}

// Settings that belong to a PC or to an account's own history, not to "how I
// like to play": audio devices, monitors, preferred servers, and "have seen /
// have accepted" flags. When copying, the target account keeps its own.
const MACHINE_EXACT = new Set(['VoiceDeviceCaptureHandle', 'VoiceDeviceRenderHandle', 'DefaultMonitorDeviceID', 'PreferredMonitorDeviceID', 'PreferredGamePods']);
const MACHINE_PREFIX = ['HasSeen', 'HasAccepted', 'HasEver', 'LastSeen'];

function isMachineSpecific(settingEnum) {
  const n = shortName(settingEnum);
  return MACHINE_EXACT.has(n) || MACHINE_PREFIX.some((p) => n.startsWith(p));
}

/**
 * What to write when copying `profile` onto an account whose settings are
 * `target`: the profile's settings, except that the target keeps its own
 * machine- and account-specific entries. Neither input is changed.
 */
function mergeForApply(profile, target) {
  if (!isSettings(profile)) throw new PrefsError('BAD_DATA', 'Not a settings document');
  const out = JSON.parse(JSON.stringify(profile));
  const t = isSettings(target) ? target : {};
  for (const key of ARRAYS) {
    const mine = Array.isArray(out[key]) ? out[key].filter((s) => !isMachineSpecific(s.settingEnum)) : null;
    const keep = Array.isArray(t[key]) ? t[key].filter((s) => isMachineSpecific(s.settingEnum)).map((s) => Object.assign({}, s)) : [];
    if (mine === null && !keep.length) continue;
    out[key] = (mine || []).concat(keep);
  }
  return out;
}

/** Same settings, ignoring the order of the lists and of keys. */
function sameSettings(a, b) {
  const sortKeys = (v) => {
    if (Array.isArray(v)) return v.map(sortKeys);
    if (!isPlain(v)) return v;
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = sortKeys(v[k]);
    return out;
  };
  const canon = (o) => {
    if (!isPlain(o)) return null;
    const out = {};
    for (const key of Object.keys(o).sort()) {
      const v = o[key];
      out[key] = Array.isArray(v) ? v.map((x) => JSON.stringify(sortKeys(x))).sort() : sortKeys(v);
    }
    return JSON.stringify(out);
  };
  const ca = canon(a);
  return ca !== null && ca === canon(b);
}

module.exports = { TYPE, PrefsError, decode, encode, summarize, isSettings, mergeForApply, isMachineSpecific, sameSettings, shortName };
