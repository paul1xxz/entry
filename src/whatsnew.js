'use strict';
// "What's new": shown once, the first time a new version opens. Newest version first.

const WHATSNEW = Object.freeze([
  {
    version: '1.3.7',
    items: [
      'Fixed: Past names could miss a name that was only used for a short time. It now checks every day the account played before it says it’s done.',
      'Names still show within seconds, but the whole search takes longer: a few minutes for most accounts, more for one that plays every day. You can press Stop once you see the name you’re after.',
    ],
  },
  {
    version: '1.3.6',
    items: [
      'A new look for the whole app: plain greys, a clearer font, and no more pills, glows or gradients. Everything is still where it was.',
      'Live match puts ranks, K/D and the last 10 games first, and players in the same party sit together with a line down the side.',
      'Agent select has the lock timer and the Dodge button side by side. Wide windows also show headshot % and win rate.',
      'The lobby shows your party’s player cards, how long you’ve been in the queue and which servers it searches.',
      'The Dodge log is rebuilt: only your own dodges, for the account you’re on, with the RR and queue time each one cost and what another would cost you.',
      'New on Live match: five quick games to play in the queue. Drone dash and Tower are new; Snake, Block breaker and Blockfall are rebuilt with new art and answer your keys at once. The other games are gone. A game pauses when a match is found.',
      'Past names is much faster. Names show within seconds, exact dates follow, and a one-year account usually finishes without waiting for HenrikDev. You can stop a search, or start the next one without waiting for the first.',
      'Live match shows everyone’s last games sooner and no longer runs into Riot’s limit, which used to pause everything for a minute. One slow answer from Riot is asked for again at once.',
      'Replays look and play far better: a bigger map with place names, both teams with their guns and scores as the round goes on, and every kill in a list you can click. Players now walk round walls between kills instead of sliding through them, and you can zoom in.',
      'The Strategy board fills its space, keeps place names readable, zooms with the mouse wheel and holds up to ten steps. When you play a plan, agents walk round walls.',
      'The Accounts tab is gone. Logins you saved there stay encrypted on your PC in accounts.json, but Entry no longer opens them.',
      'A match shows up faster: Entry now follows the Riot Client on your PC instead of asking Riot every few seconds.',
      'With VALORANT closed, your last rank, Career and store stay on screen.',
      'Career shows the RR for your newest ranked games and updates by itself after a match.',
      'Friends puts people in a match, agent select or the queue first, and servers use the same names as the game.',
      'Fixed: Last 10 could miss the game you just finished, and K/D, ADR and ACS stayed the same until Entry restarted.',
      'Fixed: with Entry closed to the tray, Auto-pause, Discord status and “Bring Entry to the front when a match is found” stopped working.',
      'Fixed: a dodge by closing VALORANT was never saved, and one just before switching accounts could land on the wrong account.',
      'Fixed: a queue delay timer could show when someone else dodged. Only your own penalties count now.',
      'Fixed: a damaged settings file no longer resets everything.',
    ],
  },
  {
    version: '1.3.5',
    items: [
      'New Tools → Past names: type a name#tag and see every Riot ID that account has gone by, with how many games and the date and act each was last seen. Names show up while it searches, oldest first, and every name change is pinned to the exact game.',
      'Past names uses HenrikDev: add your free HenrikDev API key on the page. It’s encrypted on this PC and only sent to HenrikDev.',
      'Live match → Last 10 is easier to read: a W or L for each game, newest first, with the RR total at the end. Hover a box for that game’s RR.',
      'Account worth now counts only skins sold in the store: battle pass, agent contract and event pass skins count 0.',
    ],
  },
  {
    version: '1.3.4',
    items: [
      'Fixed: Entry could stop finding VALORANT while the game was open (“Waiting for VALORANT”). It now finds the game more reliably and reads your sign-in again, with a second way to get it.',
      'When Riot limits requests, Entry waits it out instead of asking again and again, and every page says “Riot is limiting requests. Retrying in …s”.',
      'Live match, Career and Store now show why they couldn’t load, with a Reconnect button, instead of staying empty.',
      'New Settings → Troubleshooting: connection state, region, game version and the last error per page, with Reconnect, Open log folder and Copy diagnostics (no passwords, tokens or account IDs).',
      'Every page is now in your language, in all 17 languages (from 1.3.3, which wasn’t released on its own).',
    ],
  },
  {
    version: '1.3.3',
    items: [
      'Every page is now in your language: Live match, Career, Store, Dodge log, Accounts, Friends, Reaction test and Neon Rush, Crosshair, Aim routines, Replays, Strategy board, Settings sync, Auto-pause and the games, in all 17 languages.',
      'Ranks, game modes, round results and dates follow the language too; changing the language redraws the page straight away.',
    ],
  },
  {
    version: '1.3.2',
    items: ['Account worth works again: if Riot doesn’t send the store’s price list, each skin is priced at the usual price for its tier (battle pass, contract and free skins still count as 0).'],
  },
  {
    version: '1.3.1',
    items: ['The Settings button now says “Settings” next to the gear, so it’s easier to find.'],
  },
  {
    version: '1.3.0',
    items: [
      'Entry now has an installer, Entry-Setup.exe (no admin needed), and the installed version updates itself: new versions download in the background and install when you restart Entry.',
      'While an update downloads, the pink card at the top right shows its progress; when it’s ready, press Restart (or just quit Entry later and it installs then).',
      'The portable Entry.exe is still there: it shows a note with a Download button when a new version is out. Both share the same settings.',
      'Settings → Updates says whether this copy is Installed or Portable.',
    ],
  },
  {
    version: '1.2.3',
    items: [
      'A game opened from a Live match player is always split into its two teams, with rounds, like Career.',
      'Games stay open through agent select by default, and you can always play them during a match.',
      'Clearer Game mode description on Live match.',
      'The update check is on by default: Entry asks GitHub once when it opens (Settings → Updates to turn it off).',
      'A new version now shows as a pink card with a Download button at the top right, instead of a small pill.',
      'Play the Live match games during a match too: an open game stays open when the match loads (Settings → Live match → Play games during a match).',
      'Neon Rush gets much harder over time: from 2:00 it steps up every 30 seconds. Neon Rush is now last in the games picker.',
      'A game opened from a player in Live match now shows the same scoreboard as Career, from that player’s side.',
    ],
  },
  {
    version: '1.2.2',
    items: ['Career scoreboards and Replays now fill in every player’s name, even when the match data leaves it out.', 'Bullet dodge, Lanes and the other mouse games no longer steer toward where your pointer was resting: the mouse takes over only once you move it.'],
  },
  {
    version: '1.2.1',
    items: [
      'Career and Replays now show every player’s name after the match. Names stay hidden in Live match.',
      'Live match stats come from each player’s games of the mode you’re playing (e.g. “Team Deathmatch · last 10”), with only the numbers that make sense there.',
      'Both teams fit the default window without scrolling.',
      'The Dodge button is on by default again (Settings → Live match), in every mode with agent select.',
    ],
  },
  {
    version: '1.2.0',
    items: [
      'New Live match games: Block breaker, Blockfall (falling blocks) and five survival games: Bullet dodge, Drifter, Runner, Lanes and Orbit. Survival games show your time at the top.',
      'Anagram rush, Paper toss, Merge, Flap, Stack and Echo have been removed. Neon Rush and Snake stay.',
      'Games pause when you click away from Entry, and finished runs show a small results card.',
      'Feedback has been removed for now; it will come back as a one-click Send inside the app.',
    ],
  },
  {
    version: '1.1.0',
    items: [
      'Live match games: Snake, Anagram rush, Paper toss, Merge, Flap, Stack and Echo join Neon Rush, with a picker and best scores. Same rules: they close when the match loads.',
      'Neon Rush is faster from the start. Kill popups are small and stay at the edge, and the gorilla now punches the screen. Noodle is gone.',
      'Aim routines now lists only tier-1 pros (plus one big aim creator), with their current teams.',
      'Nine more languages: Russian, Polish, Italian, Vietnamese, Thai, Indonesian, Traditional and Simplified Chinese, and Arabic (right to left).',
      'Matches is now Career: click your rank in the top bar to open it on the Competitive tab. Ranked history has been removed.',
      'The sidebar is now Play, Account, Practice, Review, Tools.',
    ],
  },
  {
    version: '1.0.0',
    items: [
      'Scoutboard is now Entry. Your settings, accounts, replays and results came along from the old folder.',
      'Neon Rush: every mode is endless and your time is the score, big at the top. No obstacles. Noodle dances after every kill, and watch out for the gorilla.',
      'Neon Rush in Live match: play while you queue. It closes when the match loads (Settings → Live match).',
      'Replays no longer list deathmatch games. Account worth counts only skins sold in the store.',
      'The Dodge button is off by default (Settings → Agent select). The sidebar is back to its plain colours.',
    ],
  },
  {
    version: '0.9.0',
    items: [
      'New Aim routines tab: KovaaK\'s playlists from VALORANT pros, with copy buttons.',
      'Neon Rush is now endless, with a Switch mode, obstacles from 1:00, milestones, frenzy and a dancing robot.',
      'Small map pictures on Matches and Ranked history.',
      'Closing the window now sends Entry to the tray (Settings → Close to tray).',
      'The suspicious-account warning has been removed for now.',
    ],
  },
  {
    version: '0.8.0',
    items: [
      'Replays now play every round to its real end: defuse, detonation, time-out or the last kill.',
      'The Range in the Reaction test is now Neon Rush: three quick games, infinite ammo, combos and a results screen.',
      'More colour across the app, and the sidebar is grouped into Play, Review, Practice, Account and Tools.',
      'Languages: Spanish, Portuguese, French, German, Japanese, Korean and Turkish (Settings → Language).',
    ],
  },
  {
    version: '0.7.0',
    items: [
      'Live match: the lobby shows your queue and party, agent select has a lock-in countdown, and a Game mode switch (on by default) pauses background work while you play.',
      'Matches: a tab per game mode, agent and map filters, and stats coloured by how good they are.',
      'Ranked history and the top bar were redesigned; the top bar shows your session, VP and the store reset.',
      'Store: pictures fit their tiles, plus your wallet, the Kingdom Credits store and an estimate of your account’s worth.',
      'Dodge log: per account, kept 30 days, with your last dodge’s RR loss; remakes are read from your match history.',
      'Strategy board, Replays, Crosshair and Reaction test improvements; a Feedback tab.',
      'Removed: Appear offline, Range in queue, remembered players and Player search, Friends favourites and the Free to play filter.',
    ],
  },
]);

/** The card to show for `version` when `seen` (the last version the card was shown for) is older, or null. */
function whatsNewFor(version, seen) {
  if (typeof version !== 'string' || !version) return null;
  if (seen === version) return null;
  const entry = WHATSNEW.find((e) => e.version === version);
  return entry ? { version: entry.version, items: entry.items.slice() } : null;
}

module.exports = { WHATSNEW, whatsNewFor };
