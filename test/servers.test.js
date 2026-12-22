'use strict';
// node test/servers.test.js
const assert = require('node:assert/strict');
const { serverName, podCity, CITIES } = require('../src/riot/servers');

let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok ' + name);
  } catch (e) {
    console.error('FAILED ' + name + '\n' + (e && e.stack ? e.stack : e));
    process.exit(1);
  }
}

check('known pod IDs in every shape Riot has used give the city and area', () => {
  const cases = [
    ['aresriot.aws-rclusterprod-use1-1.na-gp-ashburn-1', 'US East (N. Virginia)'],
    ['aresriot.aws-use1-prod.na-gp-ashburn-1', 'US East (N. Virginia)'],
    ['aresriot.aws-rclusterprod-use1-1.na-gp-ashburn-awsedge-1', 'US East (N. Virginia)'],
    ['aresriot.aws-usw2-prod.na-gp-oregon-1', 'US West (Oregon)'],
    ['aresriot.aws-usw1-prod.na-gp-norcal-1', 'US West (N. California)'],
    ['aresriot.aws-usw1-prod.ext1-gp-na2', 'US West (N. California)'],
    ['aresriot.aws-dfw2-prod.na-gp-dallas-2', 'US Central (Texas)'],
    ['aresriot.aws-atl1-prod.na-gp-atlanta-1', 'US Central (Georgia)'],
    ['aresriot.aws-chi1-prod.latam-gp-chicago-1', 'US Central (Illinois)'],
    ['aresriot.mtl-tmx-mex1-1.ext1-gp-mexicocity-1', 'Mexico City'],
    ['aresriot.aws-qro1-prod.ext1-gp-mexico-1', 'Mexico City'],
    ['aresriot.aws-bog1-prod.latam-gp-bogota-1', 'Bogotá'],
    ['aresriot.aws-sae1-prod.br-gp-saopaulo-1', 'São Paulo'],
    ['aresriot.aws-euc1-prod.eu-gp-frankfurt-1', 'Frankfurt'],
    ['aresriot.aws-euc1-prod.ext1-gp-eu1', 'Frankfurt'],
    ['aresriot.aws-euw2-prod.eu-gp-london-1', 'London'],
    ['aresriot.aws-euw3-prod.eu-gp-paris-awsedge-1', 'Paris'],
    ['aresriot.aws-eus2-prod.eu-gp-madrid-2', 'Madrid'],
    ['aresriot.aws-ist1-prod.eu-gp-istanbul-1', 'Istanbul'],
    ['aresriot.aws-mes1-prod.eu-gp-bahrain-awsedge-1', 'Bahrain'],
    ['aresriot.aws-afs1-prod.eu-gp-capetown-1', 'Cape Town'],
    ['aresriot.aws-aps1-prod.ap-gp-mumbai-1', 'Mumbai'],
    ['aresriot.aws-apse1-prod.ap-gp-singapore-1', 'Singapore'],
    ['aresriot.aws-ape1-prod.ap-gp-hongkong-1', 'Hong Kong'],
    ['aresriot.aws-apne1-prod.ap-gp-tokyo-1', 'Tokyo'],
    ['aresriot.aws-apne1-prod.ext1-gp-kr1', 'Tokyo'],
    ['aresriot.aws-apne2-prod.kr-gp-seoul-1', 'Seoul'],
    ['aresriot.aws-apse2-prod.ap-gp-sydney-1', 'Sydney'],
    ['na-gp-ashburn-1', 'US East (N. Virginia)'], // just the last part
    ['  ARESRIOT.AWS-USE1-PROD.NA-GP-ASHBURN-1 ', 'US East (N. Virginia)'], // case and spaces
  ];
  for (const [id, want] of cases) assert.equal(serverName(id), want, id);
});

check('unknown cities fall back to the capitalised city token', () => {
  assert.equal(serverName('aresriot.aws-xyz1-prod.eu-gp-lagos-1'), 'Lagos');
  assert.equal(serverName('aresriot.aws-xyz1-prod.eu-gp-reykjavik-awsedge-3'), 'Reykjavik');
  assert.equal(serverName('aresriot.aws-x.tournament-gp-offline-12'), 'Offline');
  assert.equal(podCity('aresriot.aws-x.na-gp-newcity-2'), 'newcity');
});

check('nothing usable gives null', () => {
  for (const bad of [null, undefined, '', '   ', 42, {}, [], 'aresriot.aws-use1-prod', 'no pod here', 'gp-', 'x.na-gp--1', 'a'.repeat(300), 'aresriot.aws.na-gp-ash/../x']) {
    assert.equal(serverName(bad), null, JSON.stringify(bad));
  }
});

check('every table entry is a plain display name', () => {
  for (const [k, v] of Object.entries(CITIES)) {
    assert.match(k, /^[a-z][a-z0-9]+$/);
    assert.ok(typeof v === 'string' && v.length > 2 && v.length < 40, k);
  }
});

console.log(`\nservers tests passed (${passed})`);
