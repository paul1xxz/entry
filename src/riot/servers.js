'use strict';
// Which game server a match is played on, from Riot's "game pod" ID.
//
// The pre-game match, the core-game match and match details all carry a pod
// ID such as "aresriot.aws-rclusterprod-use1-1.na-gp-ashburn-1": the part
// after "-gp-" names the server city ("ashburn"), with a trailing number and
// sometimes "-awsedge" for a second server group in the same city.
//
// The city tokens below come from two independent public pod-name tables that
// agree: valorant-rank-yoinker-js (src/api/helpers/gamepods.ts) and Assist
// (Assist/Helpers/ValorantHelper.cs), both built from the game's own
// localised pod names. The odd tokens "na1"/"na2" (N. California), "eu1"
// (Frankfurt) and "kr1" (Tokyo) are named the same way in both. Pure; no
// requests.

const CITIES = {
  // North America: the names the game's server list uses
  ashburn: 'US East (N. Virginia)',
  norcal: 'US West (N. California)',
  na1: 'US West (N. California)',
  na2: 'US West (N. California)',
  oregon: 'US West (Oregon)',
  dallas: 'US Central (Texas)',
  atlanta: 'US Central (Georgia)',
  chicago: 'US Central (Illinois)',
  // Latin America and Brazil
  miami: 'Miami',
  mexico: 'Mexico City',
  mexicocity: 'Mexico City',
  bogota: 'Bogotá',
  santiago: 'Santiago',
  saopaulo: 'São Paulo',
  // Europe, Middle East, Africa
  frankfurt: 'Frankfurt',
  eu1: 'Frankfurt',
  london: 'London',
  paris: 'Paris',
  madrid: 'Madrid',
  stockholm: 'Stockholm',
  warsaw: 'Warsaw',
  istanbul: 'Istanbul',
  bahrain: 'Bahrain',
  dubai: 'Dubai',
  riyadh: 'Riyadh',
  capetown: 'Cape Town',
  // Asia-Pacific and Korea
  mumbai: 'Mumbai',
  singapore: 'Singapore',
  hongkong: 'Hong Kong',
  tokyo: 'Tokyo',
  kr1: 'Tokyo',
  seoul: 'Seoul',
  sydney: 'Sydney',
};

/**
 * The city token of a pod ID ("ashburn"), lower case, or null.
 * Accepts the full ID or just its last part ("na-gp-ashburn-1").
 */
function podCity(podId) {
  if (typeof podId !== 'string') return null;
  const s = podId.trim().toLowerCase();
  if (!s || s.length > 200) return null;
  const last = s.split('.').pop();
  const at = last.lastIndexOf('gp-');
  if (at < 0 || (at > 0 && last[at - 1] !== '-')) return null;
  let rest = last.slice(at + 3); // "ashburn-awsedge-1", "eu1", "mexicocity-1"
  rest = rest.replace(/-\d+$/, '').replace(/-awsedge$/, '').replace(/-\d+$/, '');
  if (!/^[a-z][a-z0-9]{1,30}$/.test(rest)) return null;
  // Tokens like "eu1" are names in their own right; only drop digits for unknown ones.
  return rest;
}

/**
 * The server name the game shows for a pod ID: "US East (N. Virginia)". Unknown cities
 * fall back to the capitalised token ("Lagos"); no usable ID gives null.
 */
function serverName(podId) {
  const city = podCity(podId);
  if (!city) return null;
  if (Object.prototype.hasOwnProperty.call(CITIES, city)) return CITIES[city];
  const word = city.replace(/\d+$/, '');
  if (!word) return null;
  return word.charAt(0).toUpperCase() + word.slice(1);
}

module.exports = { serverName, podCity, CITIES };
