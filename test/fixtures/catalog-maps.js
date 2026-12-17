'use strict';
// Test fixture: a small /v1/maps answer in valorant-api.com's shape.
// Map names, ids and minimap transforms are the public ones; the callouts are
// made up (placed where they read sensibly on a blank grid), and there are no
// pictures, so the board's no-image fallback is what test runs show.

/** A made-up callout at minimap position (u, v), turned back into game coordinates. */
function callout(t, superRegionName, regionName, u, v) {
  return {
    regionName,
    superRegionName,
    location: { x: (v - t.yScalarToAdd) / t.yMultiplier, y: (u - t.xScalarToAdd) / t.xMultiplier, z: 0 },
  };
}

function map(uuid, displayName, mapUrl, tacticalDescription, t, spots) {
  return {
    uuid,
    displayName,
    tacticalDescription,
    coordinates: null,
    displayIcon: null,
    listViewIcon: null,
    splash: null,
    mapUrl,
    xMultiplier: t ? t.xMultiplier : 0,
    yMultiplier: t ? t.yMultiplier : 0,
    xScalarToAdd: t ? t.xScalarToAdd : 0,
    yScalarToAdd: t ? t.yScalarToAdd : 0,
    callouts: t ? spots.map(([s, r, u, v]) => callout(t, s, r, u, v)) : null,
  };
}

const ASCENT = { xMultiplier: 7e-5, yMultiplier: -7e-5, xScalarToAdd: 0.813895, yScalarToAdd: 0.573242 };
const BIND = { xMultiplier: 5.9e-5, yMultiplier: -5.9e-5, xScalarToAdd: 0.576941, yScalarToAdd: 0.967566 };
const HAVEN = { xMultiplier: 7.5e-5, yMultiplier: -7.5e-5, xScalarToAdd: 1.09345, yScalarToAdd: 0.642728 };

module.exports = {
  status: 200,
  data: [
    map('7eaecc1b-4337-bbf6-6ab9-04b8f06b3319', 'Ascent', '/Game/Maps/Ascent/Ascent', 'A/B Sites', ASCENT, [
      ['A', 'Site', 0.27, 0.3],
      ['A', 'Main', 0.2, 0.55],
      ['A', 'Tree', 0.42, 0.24],
      ['A', 'Heaven', 0.22, 0.17],
      ['Mid', 'Courtyard', 0.5, 0.5],
      ['Mid', 'Market', 0.6, 0.38],
      ['Mid', 'Bottom', 0.48, 0.74],
      ['B', 'Site', 0.75, 0.32],
      ['B', 'Main', 0.8, 0.58],
      ['B', 'Boathouse', 0.88, 0.22],
      ['Attacker Side', 'Spawn', 0.5, 0.92],
      ['Defender Side', 'Spawn', 0.5, 0.08],
    ]),
    map('2c9d57ec-4431-9c5e-2939-8f9ef6dd5cba', 'Bind', '/Game/Maps/Duality/Duality', 'A/B Sites', BIND, [
      ['A', 'Site', 0.28, 0.3],
      ['A', 'Short', 0.36, 0.5],
      ['A', 'Lamps', 0.2, 0.46],
      ['B', 'Site', 0.72, 0.32],
      ['B', 'Long', 0.85, 0.55],
      ['B', 'Garden', 0.62, 0.5],
      ['Attacker Side', 'Spawn', 0.5, 0.9],
      ['Defender Side', 'Spawn', 0.5, 0.1],
    ]),
    map('2bee0dc9-4ffe-519b-1cbd-7fbe763a6047', 'Haven', '/Game/Maps/Triad/Triad', 'A/B/C Sites', HAVEN, [
      ['A', 'Site', 0.2, 0.3],
      ['A', 'Long', 0.12, 0.55],
      ['B', 'Site', 0.5, 0.32],
      ['Mid', 'Window', 0.5, 0.55],
      ['C', 'Site', 0.8, 0.3],
      ['C', 'Long', 0.88, 0.58],
      // left/right spawns, as on the real map: the board turns this one a quarter
      ['Attacker Side', 'Spawn', 0.9, 0.5],
      ['Defender Side', 'Spawn', 0.1, 0.45],
    ]),
    // Not a standard map: no transform, so no callouts (the board doesn't list it).
    map('ee613ee9-28b7-4beb-9666-08db13bb2244', 'The Range', '/Game/Maps/Poveglia/Range', null, null, []),
  ],
};
