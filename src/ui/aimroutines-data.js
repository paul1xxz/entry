(function (root, factory) {
  const data = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = data;
  else root.ScoutAimRoutinesData = data;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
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
  // Entry: { player, team, country, kovaaks: [{ code, tag? }], aimlab?: [{ code, tag? }] }
  // tag: 'warmup' | 'flick' | 'micro' | a year, as the source gives it.

  const K = (code, tag) => (tag ? { code, tag } : { code });

  const ROUTINES = [
    { player: 'A1D', team: 'Free agent', country: 'United States', kovaaks: [K('KovaaKsNamedroppingMidnightblueSecret'), K('KovaaKsImpactingRockyFov')] },
    { player: 'Add3r', team: 'Free agent', country: 'United States', kovaaks: [K('KovaaKsChokingSeagreenUfo')] },
    { player: 'Aleksandar', team: 'Free agent', country: 'Russia', kovaaks: [K('KovaaKsUltingBaitedPrecision', '2025'), K('KovaaKsAfkingSunsetorangeSupport', '2024'), K('KovaaKsBuffingSepiaHero', '2023')] },
    { player: 'Alfajer', team: 'FNATIC', country: 'Türkiye', kovaaks: [K('KovaaKsJigglepeekingRedDoor'), K('KovaaKsTeleportingNastyPayload')] },
    { player: 'Anima', team: 'Free agent', country: 'Türkiye', kovaaks: [K('KovaaKsAdsingPeriwinkleMilestone')] },
    { player: 'aura', team: 'Free agent', country: 'Türkiye', kovaaks: [K('KovaaKsCampingJebaitedMount')] },
    { player: 'Avez', team: 'Free agent', country: 'Egypt', kovaaks: [K('KovaaKsCranking360Automatic')] },
    { player: 'AvovA', team: 'BONK', country: 'Denmark', kovaaks: [K('KovaaKsExitfraggingJebaitedSmg')] },
    { player: 'axeddy', team: 'Free agent', country: 'Brazil', kovaaks: [K('KovaaKsVibratingChestnutBomb')] },
    { player: 'b0nasera', team: '', country: 'Türkiye', kovaaks: [K('KovaaKsDashingMahoganyModifier')] },
    { player: 'bao', team: '', country: 'Vietnam', kovaaks: [K('KovaaKsFlankingRangedPopcorn')] },
    { player: 'bucher', team: 'Free agent', country: 'Germany', kovaaks: [K('KovaaKsVibratingMehController')] },
    { player: 'Chaza', team: 'Karmine Corp', country: 'United Kingdom', kovaaks: [K('KovaaKsBunnyhoppingBoxedChoke')] },
    { player: 'Chronicle', team: 'Team Vitality', country: 'Russia', kovaaks: [K('KovaaKsPoppingCopperShotgun'), K('KovaaKsRoamingAngelicKillstreak'), K('KovaaKsStrafingPulledPick')] },
    { player: 'Comeback', team: 'Free agent', country: 'Türkiye', kovaaks: [K('KovaaKsBunnyhoppingRandomFaq')] },
    { player: 'Cryo', team: '100 Thieves', country: 'United States', kovaaks: [K('KovaaKsPingingVibrantClear')] },
    { player: 'curry', team: 'Free agent', country: 'United States', kovaaks: [K('KovaaKsPoppingDenimTeleport', 'warmup'), K('KovaaKsBuyingPickedSecret')] },
    { player: 'd3mur', team: 'Free agent', country: 'Türkiye', kovaaks: [K('KovaaKsPingingVibrantClear', 'warmup'), K('KovaaKsUltingScarletScoutrifle', 'warmup'), K('KovaaKsTrollingScarletBlueberry'), K('KovaaKsVibratingChestnutBomb')] },
    { player: 'd3nZ', team: 'Free agent', country: 'Russia', kovaaks: [K('KovaaKsPatrollingScaredBot')] },
    { player: 'Demon1', team: 'Free agent', country: 'United States', kovaaks: [K('KovaaKsCheatingCopperFlashbang')] },
    { player: 'fred', team: 'Free agent', country: 'Türkiye', kovaaks: [K('KovaaKsDroppingCeruleanSeason')] },
    { player: 'gloomy', team: 'Free agent', country: 'Türkiye', kovaaks: [K('KovaaKsRocketingHardForcebuy')] },
    { player: 'Haeyoday', team: 'NRG AC', country: 'China', kovaaks: [K('KovaaKsCrossfiringVibrantStrike'), K('KovaaKsPingingSunsetorangeHip'), K('KovaaKsCrouchingCaffeinatedDoghouse'), K('KovaaKsPickingStaticSeason'), K('KovaaKsBobbingMahoganyBug')] },
    { player: 'Jingg', team: 'Paper Rex', country: 'Singapore', kovaaks: [K('KovaaKsAfkingSunsetorangeSupport')] },
    { player: 'JUNiOR', team: 'ZETA DIVISION', country: 'Japan', kovaaks: [K('KovaaKsRaidingSalmonBloom')] },
    { player: 'Jway', team: 'Free agent', country: 'Brazil', kovaaks: [K('KovaaKsTaggingAntiquebrassFlash')] },
    { player: 'kaajak', team: 'FNATIC', country: 'Poland', kovaaks: [K('KovaaKsRevolvingFlyDoor', 'warmup'), K('KovaaKsBindingThinPayload', 'warmup'), K('KovaaKsTimewarpingWetHero'), K('KovaaKsSneakingJumboGod'), K('KovaaKsSwitchingBrickredEgg'), K('KovaaKsSnipingRareGoat'), K('KovaaKsChokingBlackInfiltration'), K('KovaaKsCrossfiringFlawlessGunsmith')] },
    { player: 'Karon', team: 'Gen.G', country: 'South Korea', kovaaks: [K('KovaaKsQuestingBrightClient'), K('KovaaKsUltingBaitedPrecision')] },
    { player: 'Keiko', team: 'NRG', country: 'United Kingdom', kovaaks: [K('KovaaKsResettingSepiaXur'), K('KovaaKsWipingClutchClear'), K('KovaaKsStrafingCobaltKillstreak'), K('KovaaKsTimewarpingWetHero')] },
    { player: 'Kospa1n', team: 'MIR', country: 'Russia', kovaaks: [K('KovaaKsCrouchingTealNano')] },
    { player: 'kozzy', team: 'Enterprise Esports', country: 'Romania', kovaaks: [K('KovaaKsParachutingScaredBm')] },
    { player: 'Krejz', team: 'Galions', country: 'Poland', kovaaks: [K('KovaaKsCarryingDandelionStart')] },
    { player: 'Loita', team: 'BBL', country: 'Türkiye', kovaaks: [K('KovaaKsBouncingInvincibleCatalyst'), K('KovaaKsTrollingViscousTopfrag'), K('KovaaKsMountingSmoothPrism'), K('KovaaKsWipingHugeClan')] },
    { player: 'lukxo', team: 'LOUD', country: 'Brazil', kovaaks: [K('KovaaKsLosingMahoganyAce')] },
    { player: 'meL', team: 'Free agent', country: 'United States', kovaaks: [K('KovaaKsPlunderingOrange90s'), K('KovaaKsRoamingMiniJump'), K('KovaaKsDeathballingVibrantDoublepump')] },
    { player: 'mindfreak', team: 'Free agent', country: 'Indonesia', kovaaks: [K('KovaaKsRevolvingSalmonExitfrag'), K('KovaaKsCheatingFedClear')] },
    { player: 'Mober', team: 'Free agent', country: 'Spain', kovaaks: [K('KovaaKsLosingRangedBfg')] },
    { player: 'myoo', team: 'Free agent', country: 'Türkiye', kovaaks: [K('KovaaKsPatrollingJumpyOperator'), K('KovaaKsClearingSlowEngram'), K('KovaaKsBuyingFarEnrage')] },
    { player: 'Notexxd', team: 'Funhavers', country: 'Bermuda', kovaaks: [K('KovaaKsResettingNerfedTroll')] },
    { player: 'Oxy', team: 'Cloud9', country: 'United States', kovaaks: [K('KovaaKsTrollingDesertsandGasmask'), K('KovaaKsPullingShamrockFov'), K('KovaaKsVibratingChestnutBomb')] },
    { player: 'pa1ka', team: 'Free agent', country: 'Russia', kovaaks: [K('KovaaKsGriefingCloseRhombus'), K('KovaaKsEnragingRockyFaction')] },
    { player: 'Pa1nt', team: 'SaD Esports', country: 'United States', kovaaks: [K('KovaaKsFlickingClearedBinding'), K('KovaaKsPlunderingBuffedGhostpeeker'), K('KovaaKsEntryfraggingAntiquebrassStatus')] },
    { player: 'Purp0', team: 'Team Liquid', country: 'Russia', kovaaks: [K('KovaaKsCrouchingSlowHero')] },
    { player: 'Pyroll', team: 'Free agent', country: 'Estonia', kovaaks: [K('KovaaKsDodging10xSuper')] },
    { player: 'Saiz', team: 'Otakar Esports', country: 'Spain', kovaaks: [K('KovaaKsSneakingCrackedBomb'), K('KovaaKsVibratingSlowPharmercy')] },
    {
      player: 'Sato',
      team: 'LEVIATÁN',
      country: 'Brazil',
      kovaaks: [
        K('KovaaKsBottingCornflowerStart', 'warmup'), K('KovaaKsAdsingCamouflagedBuystation', 'warmup'), K('KovaaKsMountingBrickredBait'),
        K('KovaaKsBloomingSmoothDrop'), K('KovaaKsTrackingTwitchySentinel', 'flick'), K('KovaaKsTrollingVermilionIdentity', 'micro'),
        K('KovaaKsGriefingInvincibleCamo'), K('KovaaKsVibratingFlankedLurker'), K('KovaaKsQuestingFastCheater'), K('KovaaKsMainingRangedAntidive'),
        K('KovaaKsFlankingGreenPopcorn'), K('KovaaKsFlashingHardFragger'), K('KovaaKsFlickingHorizontalCheater'), K('KovaaKsGearingHorizontalXur'),
        K('KovaaKsGhostpeekingHugeOfftank'), K('KovaaKsGlidingIndigoFaq'), K('KovaaKsGriefingInvincibleCapture'),
      ],
    },
    { player: 'ScrewFace', team: 'FUSION', country: 'Peru', kovaaks: [K('KovaaKsImpactingMagentaBrush')] },
    { player: 'something', team: 'Paper Rex', country: 'Russia', kovaaks: [K('KovaaKsRoamingFedFlank', 'warmup'), K('KovaaKsDroppingMagentaOfficer'), K('KovaaKsGriefingBurntsiennaPatrol')] },
    { player: 'soulcas', team: 'Free agent', country: 'United Kingdom', kovaaks: [K('KovaaKsBloomingSkyblueAntidive'), K('KovaaKsUltingVermilionFalldamage')] },
    { player: 'Sylvan', team: 'Team Secret', country: 'South Korea', kovaaks: [K('KovaaKsBuyingMiniBrush')] },
    { player: 'Szalony', team: 'ACE GEAR TEMPEST', country: 'Poland', kovaaks: [K('KovaaKsScreamingStaticWeaponlevel')] },
    { player: 'troizyyy', team: 'Galions', country: 'Ukraine', kovaaks: [K('KovaaKsPlunderingEntryDoublepump')] },
    { player: 'Windett', team: 'Free agent', country: 'Türkiye', kovaaks: [K('KovaaKsClearingBoxedDodge')] },
    { player: 'xeus', team: 'FUT Esports', country: 'Türkiye', kovaaks: [K('KovaaKsPickingGoodBoundingbox', 'warmup'), K('KovaaKsFeedingLightvenetianredCinematic'), K('KovaaKsTeleportingRockySmg'), K('KovaaKsFlickingAttachedMap'), K('KovaaKsDeathballingTanGulag')] },
    { player: 'zekken', team: 'MIBR', country: 'United States', kovaaks: [K('KovaaKsStartingVividtangerineGasmask')] },
    { player: 'zerona', team: 'Evil Geniuses', country: 'United States', kovaaks: [K('KovaaKsBoomstickingIndigoChoke')] },
  ];

  // Two-letter country codes, shown as a small badge (Windows doesn't draw flag emoji).
  const COUNTRY_CODES = {
    'United States': 'US', Russia: 'RU', 'Türkiye': 'TR', Egypt: 'EG', Denmark: 'DK', Brazil: 'BR', Vietnam: 'VN', Germany: 'DE',
    'United Kingdom': 'GB', China: 'CN', Singapore: 'SG', Japan: 'JP', Poland: 'PL', 'South Korea': 'KR', Romania: 'RO', Indonesia: 'ID',
    Spain: 'ES', Bermuda: 'BM', Estonia: 'EE', Peru: 'PE', Ukraine: 'UA',
  };

  return { ROUTINES, COUNTRY_CODES };
});
