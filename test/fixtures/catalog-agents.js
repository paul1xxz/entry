'use strict';
// Test fixture: a small /v1/agents answer in valorant-api.com's shape.
// Real agent names, ids, roles and ability names; no pictures (test runs show
// the board's initials fallback). Descriptions are left out; role ids other than
// Duelist's are placeholders (Scoutboard never reads them).

const ROLE = {
  Duelist: { uuid: 'dbe8757e-9e92-4ed4-b39f-9dfc589691d4', displayName: 'Duelist', displayIcon: null },
  Initiator: { uuid: '1b47567f-8f7b-444b-aae3-b0c634622d10', displayName: 'Initiator', displayIcon: null },
  Controller: { uuid: '4ee40330-ecdd-4f2f-98a8-eb1243428373', displayName: 'Controller', displayIcon: null },
  Sentinel: { uuid: '5fc02f99-4091-4486-a531-98459a3e95e9', displayName: 'Sentinel', displayIcon: null },
};

function agent(uuid, displayName, role, color, [c, q, e, x, passive]) {
  const abilities = [
    { slot: 'Ability1', displayName: q, description: '', displayIcon: null },
    { slot: 'Ability2', displayName: e, description: '', displayIcon: null },
    { slot: 'Grenade', displayName: c, description: '', displayIcon: null },
    { slot: 'Ultimate', displayName: x, description: '', displayIcon: null },
  ];
  if (passive) abilities.push({ slot: 'Passive', displayName: passive, description: '', displayIcon: null });
  return {
    uuid,
    displayName,
    description: '',
    displayIcon: null,
    displayIconSmall: null,
    backgroundGradientColors: [color + 'ff', 'ffffffff'],
    isPlayableCharacter: true,
    role: ROLE[role],
    abilities,
  };
}

module.exports = {
  status: 200,
  data: [
    agent('add6443a-41bd-e414-f6ad-e58d267f4e95', 'Jett', 'Duelist', '9fd2ea', ['Cloudburst', 'Updraft', 'Tailwind', 'Blade Storm', 'Drift']),
    agent('f94c3b30-42be-e959-889c-5aa313dba261', 'Raze', 'Duelist', 'f0a35e', ['Boom Bot', 'Blast Pack', 'Paint Shells', 'Showstopper']),
    agent('a3bfb853-43b2-7238-a4f1-ad90e9e46bcc', 'Reyna', 'Duelist', 'b26be0', ['Leer', 'Devour', 'Dismiss', 'Empress', 'Vitality']),
    agent('320b2a48-4d9b-a075-30f1-1f93a9b638fa', 'Sova', 'Initiator', '4f7fd9', ['Owl Drone', 'Shock Bolt', 'Recon Bolt', "Hunter's Fury"]),
    agent('dade69b4-4f5a-8528-247b-219e5a1facd6', 'Fade', 'Initiator', '6b6d82', ['Prowler', 'Seize', 'Haunt', 'Nightfall', 'Terror Trails']),
    agent('601dbbe7-43ce-be57-2a40-4abd24953621', 'KAY/O', 'Initiator', '7fa6d4', ['FRAG/ment', 'FLASH/drive', 'ZERO/point', 'NULL/cmd']),
    agent('8e253930-4c05-31dd-1b6c-968525494517', 'Omen', 'Controller', '6c6fa8', ['Shrouded Step', 'Paranoia', 'Dark Cover', 'From the Shadows']),
    agent('9f0d8ba9-4140-b941-57d3-a7ad57c6b417', 'Brimstone', 'Controller', 'd98f4a', ['Stim Beacon', 'Incendiary', 'Sky Smoke', 'Orbital Strike']),
    agent('707eab51-4836-f488-046a-cda6bf494859', 'Viper', 'Controller', '5bbf6f', ['Snake Bite', 'Poison Cloud', 'Toxic Screen', "Viper's Pit", 'Toxin']),
    agent('1e58de9c-4950-5125-93e9-a0aee9f98746', 'Killjoy', 'Sentinel', 'e8d35b', ['Nanoswarm', 'ALARMBOT', 'TURRET', 'Lockdown']),
    agent('117ed9e3-49f3-6512-3ccf-0cada7e3823b', 'Cypher', 'Sentinel', 'c9c4b5', ['Trapwire', 'Cyber Cage', 'Spycam', 'Neural Theft']),
    agent('569fdd95-4d10-43ab-ca70-79becc718b46', 'Sage', 'Sentinel', '5fd8c6', ['Barrier Orb', 'Slow Orb', 'Healing Orb', 'Resurrection']),
  ],
};
