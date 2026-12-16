# Edgeville home hub

This world's home is Edgeville. Everything here is world data or a world setting, so it can be
changed without code.

## Spawn
`world.json` `spawn` is (3089, 3502, 0): new players finish Tutorial Island there, `::home`
goes there and it is the default respawn.

## NPCs and objects (`npc-spawns-custom.json`, `object-spawns.json`)
| What | Tile | Does |
| --- | --- | --- |
| Wizard (4399) | 3086, 3501 | Talk-to opens `::teleports` (HomeHub) |
| Vannaka (403) | 3088, 3504 | Trade: melee shop (40). Assignment/Rewards: the level-scaled Slayer master |
| Wizard Akutha (3247) | 3094, 3504 | Trade: magic shop (41) |
| Lowe (2883) | 3097, 3503 | Trade: ranged shop (42) |
| Fishmonger (775) | 3100, 3503 | Trade: food, potions and supplies, slayer tools (43) |
| Mac (1053) | 3092, 3498 | Max cape and hood for `max.price` (2,270,000), every skill at 99 |
| Wise Old Man (2108) | 3086, 3498 | Talk-to: any skillcape the player has 99 in, 99,000 coins (HomeHub) |
| Ornate pool of Rejuvenation | 3101, 3495 | Restores everything, free |
| Altar | 3086, 3496 | Prayer |
| Altar of the Occult | 3101, 3497 | Spellbook switch (its unlocks still apply) |
| Bank booth | 3099, 3494 | Bank |

Shop bindings are by NPC id, so the same NPCs elsewhere (Lowe in Varrock, the dungeon Vannaka)
open the home shops too. The Wizard and Wise Old Man only act as home services within
`HomeHub:radius` tiles of the spawn. `::shops` (CustomShops) is off in this world because its
shops sell boss and raid drops.

## Settings (`pluginConfig`)
- `Slayer:levelScaledMasters` `["Vannaka"]`: Vannaka gives Turael's tasks below 20 combat,
  Mazchna's from 20, his own from 40, Chaeldar's from 70, Nieve's from 85 and Duradel's from 100
  combat with 50 Slayer.
- `TrainingCashDrops:enabled` / `:chance` (45): training monsters
  (`plugins/npcs/data/training-cash-drops.json`) can drop 10,000-75,000 coins by tier.
- `DropAnnouncements:enabled` / `:rarity` (128): rare drops (1/128 or rarer) and pets go to
  everyone's chatbox.
- `DoubleXp:enabled` / `:multiplier`: admins use `::doublexp on|off`; Realism accounts keep
  their own rate.
- `TutorialIsland:starterKit` and `TutorialIsland:ironmanStarterKit` (the same with 10,000
  coins instead of 25,000).

## Commands
`::home`, `::teleports` (Training tab: 64 spots by monster level), `::kc` (Boss Kill Log) and
`::kc <boss>`, `::players`, and the admin `::doublexp on|off`.
