# Boss-only raids

`Raids:bossOnly` (`pluginConfig`, declared by `server/plugins/minigames/Raids.plugin.js`, default
`true`) makes the raids just their bosses. This is this server's option, not OSRS: set it to `false`
for the OSRS raids. It applies to raids started after the change.

| Raid | With `Raids:bossOnly` |
| --- | --- |
| Tombs of Amascut | Each path door takes the party straight to the path's boss: Scabaras to Kephri, Het to Akkha, Crondis to Zebak, Apmeken to Ba-Ba, then the Wardens as usual. Scabaras' puzzles, Het's light and mirror room, Crondis' water room and Apmeken's sight room are skipped. The raid summary shows "-" for the skipped puzzle times. |
| Chambers of Xeric | The layout keeps each floor's start, the combat rooms it drew (Tekton, Vasa, Guardians, Mystics, Shamans, Muttadiles, Vanguards, Vespula) and its end, then the Great Olm. The puzzle rooms (Ice Demon, Thieving, Tightrope, Crabs) and the scavenger and farming rooms are left out. The rooms are laid as a snake in the usual 4x2-room grid. Challenge Mode keeps its eight combat rooms. Without the farming rooms there are no raid herbs, so no overloads or raid brews unless brought in another way. |
| Theatre of Blood | Unchanged: every room is a boss. |
| The Fractured Archive | Unchanged: its rooms are the Archive Guardian and the bosses, joined by the Nexus; the Ascension rocks are in the lobby and optional. |

## Points and loot

The world's boss rare multiplier (`NpcDrops:bossRareMultiplier`, 1.5 in this server's world.json) does not reach raid chests: CoX, ToB and ToA purples stay at the OSRS rate for their points (Realism accounts still get their own drop bonus there).

A skipped room still pays what a party usually earns there, so the unique chance keeps up:

- **Tombs of Amascut**, when the path is chosen, every player gets the puzzle's completion points
  (Scabaras 300, Apmeken 450, Crondis 400) plus an equal share of its room points: Het's seal
  (its hitpoints for the party size x 2.5) and Crondis' palm (175 water + 125 per extra player, a
  point each). Scabaras' scarabs and Apmeken's baboons are left at their completion points.
- **Chambers of Xeric**, when the raid starts, the skipped puzzles' points are shared equally:
  Ice Demon 6,050 (6,480 in Challenge Mode, the kindling cap), Thieving 4,500 (the trough's least
  cap), Tightrope 2,000 (the barrier), Crabs 1,600 (four crystals at 400). Scavenger and farming rooms
  pay no points of their own.
