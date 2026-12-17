'use strict';
// Word list for Hangman and the trivia questions. Written for Scoutboard: generic game
// knowledge only (agent names, map names, roles, rules), nothing copied from anywhere.
(function () {
  const DATA = {};
  DATA.WORDS = [
    // agents
    'BRIMSTONE', 'PHOENIX', 'SAGE', 'SOVA', 'VIPER', 'CYPHER', 'REYNA', 'KILLJOY', 'BREACH', 'OMEN',
    'JETT', 'RAZE', 'SKYE', 'YORU', 'ASTRA', 'KAYO', 'CHAMBER', 'NEON', 'FADE', 'HARBOR', 'GEKKO',
    'DEADLOCK', 'ISO', 'CLOVE', 'VYSE', 'TEJO', 'WAYLAY',
    // maps
    'BIND', 'HAVEN', 'SPLIT', 'ASCENT', 'ICEBOX', 'BREEZE', 'FRACTURE', 'PEARL', 'LOTUS', 'SUNSET',
    'ABYSS', 'CORRODE',
  ];
  // { q, a: [4 answers], c: index of the right one }
  DATA.TRIVIA = [
    { q: 'How many rounds does a team need to win a standard competitive match?', a: ['11', '12', '13', '16'], c: 2 },
    { q: 'How many players are on each team?', a: ['4', '5', '6', '3'], c: 1 },
    { q: 'Which role is meant to take space first and open sites?', a: ['Sentinel', 'Controller', 'Initiator', 'Duelist'], c: 3 },
    { q: 'Which agent is a Sentinel?', a: ['Killjoy', 'Jett', 'Omen', 'Sova'], c: 0 },
    { q: 'Which agent is a Controller?', a: ['Raze', 'Brimstone', 'Skye', 'Cypher'], c: 1 },
    { q: 'Which agent is an Initiator?', a: ['Sage', 'Viper', 'Sova', 'Reyna'], c: 2 },
    { q: 'Which map has three bomb sites?', a: ['Bind', 'Haven', 'Ascent', 'Pearl'], c: 1 },
    { q: 'Which map has teleporters instead of mid?', a: ['Bind', 'Split', 'Icebox', 'Sunset'], c: 0 },
    { q: 'What is the attacking team trying to plant?', a: ['The orb', 'The spike', 'The core', 'The flag'], c: 1 },
    { q: 'What happens at 12-12 in competitive?', a: ['Draw', 'Overtime', 'Sudden death knife', 'Coin flip'], c: 1 },
    { q: 'Which weapon is the classic one-shot sniper?', a: ['Marshal', 'Outlaw', 'Operator', 'Guardian'], c: 2 },
    { q: 'Which pistol is free every round?', a: ['Ghost', 'Sheriff', 'Classic', 'Frenzy'], c: 2 },
    { q: 'Which rifle costs 2900 credits?', a: ['Phantom', 'Bulldog', 'Guardian', 'Spectre'], c: 0 },
    { q: 'Which rifle is the Phantom\'s louder, no-silencer rival?', a: ['Ares', 'Vandal', 'Odin', 'Judge'], c: 1 },
    { q: 'Which agent can revive a teammate?', a: ['Sage', 'Phoenix', 'Fade', 'Neon'], c: 0 },
    { q: 'Which agent dashes with Tailwind?', a: ['Neon', 'Yoru', 'Jett', 'Raze'], c: 2 },
    { q: 'Which agent\'s ultimate is Showstopper?', a: ['Raze', 'Breach', 'KAY/O', 'Phoenix'], c: 0 },
    { q: 'Which agent uses a recon bolt to reveal enemies?', a: ['Fade', 'Sova', 'Cypher', 'Gekko'], c: 1 },
    { q: 'Which agent places a spycam?', a: ['Killjoy', 'Chamber', 'Cypher', 'Deadlock'], c: 2 },
    { q: 'Which map is set high in a snowy arctic base?', a: ['Breeze', 'Icebox', 'Lotus', 'Abyss'], c: 1 },
    { q: 'Which map has no walls at the edges, so you can fall off?', a: ['Abyss', 'Fracture', 'Haven', 'Pearl'], c: 0 },
    { q: 'How long is the spike timer after a plant?', a: ['30 s', '35 s', '45 s', '60 s'], c: 2 },
    { q: 'How long does a full defuse take?', a: ['5 s', '7 s', '10 s', '12 s'], c: 1 },
    { q: 'What is the most credits a player can hold?', a: ['6000', '9000', '12000', '15000'], c: 1 },
    { q: 'Which shotgun is the cheapest?', a: ['Judge', 'Bucky', 'Shorty', 'Stinger'], c: 2 },
    { q: 'Which machine gun has the biggest magazine?', a: ['Ares', 'Odin', 'Spectre', 'Stinger'], c: 1 },
    { q: 'How many rounds are in one half of competitive?', a: ['10', '12', '13', '15'], c: 1 },
    { q: 'Which agent turns invisible with her ultimate?', a: ['Reyna', 'Neon', 'Viper', 'Clove'], c: 0 },
    { q: 'Which agent fights in a cloud of toxic poison?', a: ['Viper', 'Astra', 'Harbor', 'Omen'], c: 0 },
    { q: 'Which agent places stars on a cosmic map?', a: ['Astra', 'Omen', 'Skye', 'Sage'], c: 0 },
  ];
  if (typeof module !== 'undefined' && module.exports) module.exports = DATA;
  else self.MGDATA = DATA;
})();
