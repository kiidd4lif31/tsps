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
| Vannaka (403) | 3093, 3506 | Trade: melee shop (40). Assignment/Rewards: the level-scaled Slayer master |
| Wizard Akutha (3247) | 3095, 3506 | Trade: magic shop (41) |
| Lowe (2883) | 3097, 3506 | Trade: ranged shop (42) |
| Fishmonger (775) | 3098, 3506 | Trade: food, potions and supplies, slayer tools (43) |
| Farmer Bea (3218) | 3099, 3506 | Trade: skilling supplies shop (44), only on this home copy |
| Mac (1053) | 3092, 3498 | Max cape and hood for `max.price` (2,270,000), every skill at 99 |
| Wise Old Man (2108) | 3086, 3498 | Talk-to: any skillcape the player has 99 in, 99,000 coins (HomeHub) |
| Ornate pool of Rejuvenation | 3083, 3505 (outside, against the general store's south wall) | Restores everything, free |
| Altar | 3081, 3506 (outside, against the general store's south wall) | Prayer |
| Altar of the Occult | 3097, 3512 (barn, north wall) | Spellbook switch (its unlocks still apply) |

The pool and both altars were moved from the open plaza into the barn north of the bank (the
building with the Men and hay bales, inside walls x 3091-3100, y 3507-3513). To fit them against the
walls, these cache objects were removed with `remove` entries: hay bales 298 at (3091, 3510), barrels
362 at (3091, 3513) and (3092, 3513), shelves 1015 at (3096, 3513) and 1016 at (3097, 3513), and crates
356 at (3098, 3513) and 357 at (3099, 3513). The extra bank booth used to stand at (3099, 3494), on the
wall tile just outside the bank's east wall and on the plant there. Val later asked for that extra booth to go ("this shouldn't be here as well"), so the hub no longer
spawns it; the bank keeps its original booths.

Later the pool (29241) and the prayer altar (409) were moved back outside, side by side against the
south wall of the general store (west of the bank), east of its door and west of the Wilderness sign
(3085, 3506). The Altar of the Occult stays in the barn. The shop-row NPCs (Vannaka, Elven Crystal
Merchant, Akutha, Untradeables, Lowe, Fishmonger, Farmer Bea) stand on y 3506, one tile south of the
barn's south wall. Since Val asked for them shoulder to shoulder, they stand one per tile on consecutive tiles
x 3093-3099 (Vannaka, Elven Crystal Merchant, Akutha, Untradeables, Lowe, Fishmonger, Farmer Bea), facing south. The five thieving stalls east of the bank (x 3099) moved 4 tiles south, same order,
so the fruit stall no longer stands in front of the bank's east door (3098, 3496-3497).

### Skilling supplies shop (44)
Farmer Bea (3218) at (3099, 3506), next to the Fishmonger. Her id is not bound in
`custom-shops.json`, because the Farmer Bea at her farm opens "Bea's Hunting Gear" with Trade after
The Birds and the Wasps. Instead `homehub/SkillingShop.HomeHub.js` opens shop 44 on Trade only when
she stands within `HomeHub:radius` of the spawn.

132 items, each priced at its TSPS GE guide price (`item-guide-prices.json`), stock 10 for tools,
100 for farming tools and basics, 1,000 for bait, seeds and herbs:
- Axes and pickaxes: iron, steel, mithril, adamant, rune, dragon (dragon axe 67,025; dragon pickaxe 558,473).
- Fishing: small net, big net, fishing rod, fly fishing rod, harpoon, lobster pot, karambwan vessel, bait, feathers, sandworms.
- Farming: rake, seed dibber, spade, secateurs, watering can, gardening trowel, empty plant pot, bucket,
  compost, supercompost, basket, empty sack. No ultracompost and no bottomless compost bucket (a Hespori drop).
- Seeds: allotment (potato to snape grass and potato cactus), herb (guam to torstol), tree (acorn to magic,
  teak, mahogany, celastrus, redwood), fruit tree (apple to palm, calquat, dragonfruit), hops, flower, bush.
- Herbs, grimy and clean, guam to torstol.
- Basics: tinderbox, hammer, chisel, needle, thread, knife, saw, glassblowing pipe.
Prices run from 2 (empty sack) to 558,473 (dragon pickaxe).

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

## Thieving stalls pay coins
`ThievingStalls:coins` (true) makes every thieveable stall give coins instead of its item loot.
`ThievingStalls:coinAmounts` sets the average coins per steal; each steal varies by up to 15% either way.
Thieving XP, guards, stuns, the owner/merchant waits and stall respawns are unchanged, and so is
pickpocketing. The Ardougne cake diary still needs a cake roll at the baker's stall.

| Stall | Thieving level | Average coins |
| --- | --- | --- |
| Veg stall | 2 | 1,200 |
| Baker's / bakery stall | 5 | 1,500 |
| Crafting stall (Keldagrim, Ape Atoll) | 5 | 1,500 |
| Food Stall, General Stall (Ape Atoll) | 5 | 1,500 |
| Tea stall | 5 | 3,000 |
| Silk stall | 20 | 3,000 |
| Market stall (wine, Draynor) | 22 | 3,200 |
| Fruit Stall (Hosidius) | 25 | 3,500 |
| Seed Stall | 27 | 3,800 |
| Fur stall | 35 | 5,000 |
| Fish stall | 42 | 6,400 |
| Crossbow stall | 49 | 7,800 |
| Silver stall | 50 | 8,000 |
| Spice stall | 65 | 12,000 |
| Magic Stall, Scimitar Stall (Ape Atoll) | 65 | 12,000 |
| Gem stall, Mor Ul Rek gem counter | 75 | 18,000 |
| Port Roberts ore stall, Mor Ul Rek ore counter | 82 | 22,200 |
| Port Roberts cannonball stall | 87 | 25,200 |

Port Roberts' other stalls use their mainland kind's amount. Setting the switch to false brings back
the OSRS item loot.

## Commands
`::home`, `::teleports` (Training tab: 64 spots by monster level), `::kc` (Boss Kill Log) and
`::kc <boss>`, `::players`, and the admin `::doublexp on|off`.
