(function (root, factory) {
  const data = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = data;
  else root.ScoutAimRoutinesData = data;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const tr = (k, v, fb) => { const L = typeof window !== 'undefined' && window.ScoutI18n; return L ? L.t(k, v, fb) : fb == null ? k : v ? String(fb).replace(/\{(\w+)\}/g, (m, x) => (v[x] != null ? String(v[x]) : m)) : fb; };
  // Aim-trainer playlists that VALORANT pros are reported to use. Static data: nothing
  // here goes to the network. The page (aimroutines.js) never shows where an entry came
  // from; that is kept here, in comments, for our own reference only.
  //
  // Source (all entries below unless noted):
  //   CONTINIUM, "Pro player KovaaK's playlists", https://continium.gg/blog/pro-player-kovaaks-playlists
  //   published and last modified 7 Nov 2026; seen 17 Dec 2026. Community-submitted (it links a
  //   community Google Sheet), so these are hearsay, not confirmed by the players. Teams are as the
  //   page lists them in Nov 2026 ("Free agent" where it says so, '' where it lists none).
  //   Some codes appear under more than one player on the page (e.g. KovaaKsVibratingChestnutBomb
  //   under axeddy, d3mur and Oxy; KovaaKsPingingVibrantClear under Cryo and d3mur;
  //   KovaaKsAfkingSunsetorangeSupport under Aleksandar and Jingg; KovaaKsUltingBaitedPrecision under
  //   Aleksandar and Karon; KovaaKsTimewarpingWetHero under kaajak and Keiko). Kept as listed: players
  //   often share a teammate's or a popular playlist.
  //   Year tags on Aleksandar's codes are the page's own.
  //
  // Twitch chat commands checked on 17 Dec 2026 via StreamElements' public command lists
  // (api.streamelements.com/kappa/v2/bot/commands/<channel>/public) for tenz, demon1, zekken,
  // oxy and cryocells: none had a !routine / !kovaaks / !playlist command with a 2026 aim playlist
  // (TenZ's !aimlabs is disabled and dates from 2022-23, so it is left out). Nightbot's lists
  // need a request header the research tools could not send. Aim Lab: no 2026 pro playlist found
  // (Aim Lab's own 2026 articles feature workshop creators, not pros), so there are no Aim Lab
  // entries yet; the page supports them (field `aimlab`) and shows Aim Lab help only when one exists.
  //
  // 1.1.0 (17 Dec 2026): only tier-1 pros are kept (players on a VCT partnered / international-league
  // team in 2026 who are still on one, or signed by one for 2027), plus Demon1 as a big aim creator
  // (about 720k Twitch followers; ENVY in VCT Americas 2026). Free agents, tier-2 players and
  // non-pros were removed (40 of 56). Teams are as of Dec 2026, checked against Sheep Esports' 2026
  // roster articles (Americas kickoff, EMEA, Fnatic, Paper Rex, Karmine Corp 2026/2027), THESPIKE's
  // VCT 2027 rostermania tracker, esports.gg's 2026 teams and 2027 partner lists and Streams Charts.
  // Moves for 2027: Oxy and Keiko to Sentinels, zekken to NRG, lukxo to LEVIATÁN, Sato to G2 Esports,
  // Alfajer to Gentle Mates, Jinggg to All Gamers (VCT China), ComeBack to BBL Esports.
  // Removed because they're off tier-1 rosters now: Purp0 (to Barça eSports), xeus (released by FUT),
  // Sylvan (left Team Secret), zerona (not on Evil Geniuses in 2026); JUNiOR, Chaza and Haeyoday could
  // not be found on a 2026 tier-1 roster. The playlists themselves are still hearsay (see above).
  //
  // Entry: { player, team, country, kovaaks: [{ code, tag? }], aimlab?: [{ code, tag? }] }
  // tag: 'warmup' | 'flick' | 'micro' | a year, as the source gives it.

  const K = (code, tag) => (tag ? { code, tag } : { code });

  const ROUTINES = [
    { player: 'Alfajer', team: 'Gentle Mates', country: 'Türkiye', kovaaks: [K('KovaaKsJigglepeekingRedDoor'), K('KovaaKsTeleportingNastyPayload')] },
    { player: 'avez', team: 'Karmine Corp', country: 'Egypt', kovaaks: [K('KovaaKsCranking360Automatic')] },
    { player: 'Chronicle', team: 'Team Vitality', country: 'Russia', kovaaks: [K('KovaaKsPoppingCopperShotgun'), K('KovaaKsRoamingAngelicKillstreak'), K('KovaaKsStrafingPulledPick')] },
    { player: 'ComeBack', team: 'BBL Esports', country: 'Türkiye', kovaaks: [K('KovaaKsBunnyhoppingRandomFaq')] },
    { player: 'Cryo', team: '100 Thieves', country: 'United States', kovaaks: [K('KovaaKsPingingVibrantClear')] },
    { player: 'Demon1', team: 'ENVY', country: 'United States', kovaaks: [K('KovaaKsCheatingCopperFlashbang')] },
    { player: 'Jingg', team: 'All Gamers', country: 'Singapore', kovaaks: [K('KovaaKsAfkingSunsetorangeSupport')] },
    { player: 'kaajak', team: 'FNATIC', country: 'Poland', kovaaks: [K('KovaaKsRevolvingFlyDoor', 'warmup'), K('KovaaKsBindingThinPayload', 'warmup'), K('KovaaKsTimewarpingWetHero'), K('KovaaKsSneakingJumboGod'), K('KovaaKsSwitchingBrickredEgg'), K('KovaaKsSnipingRareGoat'), K('KovaaKsChokingBlackInfiltration'), K('KovaaKsCrossfiringFlawlessGunsmith')] },
    { player: 'Karon', team: 'Gen.G', country: 'South Korea', kovaaks: [K('KovaaKsQuestingBrightClient'), K('KovaaKsUltingBaitedPrecision')] },
    { player: 'Keiko', team: 'Sentinels', country: 'United Kingdom', kovaaks: [K('KovaaKsResettingSepiaXur'), K('KovaaKsWipingClutchClear'), K('KovaaKsStrafingCobaltKillstreak'), K('KovaaKsTimewarpingWetHero')] },
    { player: 'Loita', team: 'BBL Esports', country: 'Türkiye', kovaaks: [K('KovaaKsBouncingInvincibleCatalyst'), K('KovaaKsTrollingViscousTopfrag'), K('KovaaKsMountingSmoothPrism'), K('KovaaKsWipingHugeClan')] },
    { player: 'lukxo', team: 'LEVIATÁN', country: 'Brazil', kovaaks: [K('KovaaKsLosingMahoganyAce')] },
    { player: 'Oxy', team: 'Sentinels', country: 'United States', kovaaks: [K('KovaaKsTrollingDesertsandGasmask'), K('KovaaKsPullingShamrockFov'), K('KovaaKsVibratingChestnutBomb')] },
    {
      player: 'Sato',
      team: 'G2 Esports',
      country: 'Brazil',
      kovaaks: [
        K('KovaaKsBottingCornflowerStart', 'warmup'), K('KovaaKsAdsingCamouflagedBuystation', 'warmup'), K('KovaaKsMountingBrickredBait'),
        K('KovaaKsBloomingSmoothDrop'), K('KovaaKsTrackingTwitchySentinel', 'flick'), K('KovaaKsTrollingVermilionIdentity', 'micro'),
        K('KovaaKsGriefingInvincibleCamo'), K('KovaaKsVibratingFlankedLurker'), K('KovaaKsQuestingFastCheater'), K('KovaaKsMainingRangedAntidive'),
        K('KovaaKsFlankingGreenPopcorn'), K('KovaaKsFlashingHardFragger'), K('KovaaKsFlickingHorizontalCheater'), K('KovaaKsGearingHorizontalXur'),
        K('KovaaKsGhostpeekingHugeOfftank'), K('KovaaKsGlidingIndigoFaq'), K('KovaaKsGriefingInvincibleCapture'),
      ],
    },
    { player: 'something', team: 'Paper Rex', country: 'Russia', kovaaks: [K('KovaaKsRoamingFedFlank', 'warmup'), K('KovaaKsDroppingMagentaOfficer'), K('KovaaKsGriefingBurntsiennaPatrol')] },
    { player: 'zekken', team: 'NRG', country: 'United States', kovaaks: [K('KovaaKsStartingVividtangerineGasmask')] },
  ];

  // Two-letter country codes, shown as a small badge (Windows doesn't draw flag emoji).
  const COUNTRY_CODES = {
    'United States': 'US', Russia: 'RU', 'Türkiye': 'TR', Egypt: 'EG', Brazil: 'BR', 'United Kingdom': 'GB', Singapore: 'SG', Poland: 'PL', 'South Korea': 'KR',
  };

  return { ROUTINES, COUNTRY_CODES };
});
