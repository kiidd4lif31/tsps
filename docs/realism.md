# Realism accounts

A Realism account is a regular (non-Ironman) account with its own low XP rate and a small bonus to
rare drops. It is this server's mode, not an OSRS one. Plugin: `server/plugins/modes/Realism.plugin.js`
(units in `server/plugins/modes/realism/`). Turn the whole mode off with `"plugins": { "Realism": false }`.

## Settings

In `world.json` / `world.local.json` `pluginConfig` (or `"plugins": { "Realism": { ... } }`):

| Key | Default | What it does |
| --- | --- | --- |
| `Realism:experienceRate` | `1` | An extra scale on Realism's XP rates, used **instead of** the world's `experienceMultiplier`: Realism ignores the world rate. The rates themselves are the `XpRates:realism*` keys below. |
| `XpRates:realismCombat` | `3` | Realism's XP multiplier for Attack, Strength, Defence, Hitpoints, Ranged and Magic. |
| `XpRates:realismSkilling` | `3` | Realism's XP multiplier for every other skill, Prayer included. |
| `Realism:dropRateBonus` | `15` | Percent. Drops rarer than 1 in 10 on NPC drop tables are this much likelier (15 makes 1/1000 into 1.15/1000). Raid chests, Barrows, Wintertodt and the other rollers that ask `drops:chance` apply it to their collection log items; minigame rare finds (`minigame:chance`) to their own multiplier. 0 turns it off. |

On this server the shipped world.json also sets `NpcDrops:bossRareMultiplier` to 1.5 (bosses' uniques 1.5x likelier for everyone). The two multiply: a Realism player's boss unique is 1.5 x 1.15 = 1.725x its OSRS rate (1/512 becomes about 1/297), capped at a certain drop. Raid chests ignore the boss multiplier (they roll their own loot), so a Realism player's raid purples get only the 1.15x bonus and everyone else's stay at the OSRS rate.

## Choosing it

Realism is picked where the Ironman modes are: on the Ironman setup screen (the Ironman tutor on
Tutorial Island, or the first-login choice on a world without the island). The setup screen is the
cache's own interface, which has no Realism button, so the **None (standard)** button asks
"Normal" or "Realism" while any mode may still be chosen. Choosing an Ironman mode makes the account
Normal again. After the island, as with the Ironman modes, Adam only lets an account step down: a
Realism account may become Normal there (the None button), never the other way.

Administrators can show or set it with `::realism [on|off] [player]`; `on` takes an Ironman out of
their mode first.

A Realism account is reminded of its rates when it logs in. The cache has no Realism chat icon, so
the mode has a label (the login line, `::realism`) but no icon.

## How it hooks in

- XP: `XpRates` (`server/plugins/modes/XpRates.plugin.js`) applies each mode's combat or skilling rate.
  Val's world: Normal and every Ironman mode (Ironman, Hardcore, Ultimate, Group, including Hardcore and
  Unranked Group) 60x combat / 15x skilling (`XpRates:normalCombat` 60, `XpRates:normalSkilling` 15, and the
  same for `ironman`, `hardcore`, `ultimate` and `group`); Realism 3x combat / 3x skilling.
  Outside Realism, once a skill reaches 99 that skill alone drops to `XpRates:combatPost99` (10) for a combat
  skill or `XpRates:skillingPost99` (10) for a skilling skill, Prayer included. Realism has no post-99 change.
  Realism's own `onCanGainExperience` multiplies by `experienceRate / experienceMultiplier`, so
  `SkillManager`'s world rate times the hook's rate leaves Realism at its `XpRates:realism*` rate times
  `Realism:experienceRate` (1). `::doublexp` doubles the non-Realism modes only. A league's own rate
  still stacks. Messages that print a reward's XP from the world rate (Wintertodt, Guardians of the
  Rift) still show the world's amount; the XP actually gained is Realism's.
- Drops: one chance rule per roll. NpcDrops rules may carry `rarerThan` (a chance): such a rule only
  reaches rows rarer than it, never a "Nothing" row.
- Choice: Setup.Ironman asks `ironman:standard-chosen` `{ player, upgrades, initial, handled, close }`
  before handling the None button on an account with no Ironman mode.
