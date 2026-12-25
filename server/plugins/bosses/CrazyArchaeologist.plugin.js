const QUOTES = [
  "You belong in a museum!",
  "I'm Bellock - respect me!",
  "Get off my site!",
  "These ruins are mine!",
  "Taste my knowledge!",
  "No-one messes with Bellock's dig!",
];

/** His transcript lines (data/definitions/npc-dialogues.json): the special's shout and his death. */
const SPECIAL_SHOUT = "Rain of knowledge!";
const DEATH_LINE = "Ow!";
/**
 * Set on him to the world tick a Rain of Knowledge book last landed on a player (a roll of 0 included:
 * it is still a hit). Combat Achievement "I'd Rather Not Learn" ("without anyone being hit by his
 * Rain of Knowledge attack") reads it: the books' damage is queued straight onto the player, so the
 * fight log never sees it.
 */
const RAIN_HIT_ATTRIBUTE = "crazy-archaeologist:rain-hit-tick";

const Attack = {
  SPECIAL_ATTACK: 0,
  DEFAULT_RANGED_ATTACK: 1,
  DEFAULT_MELEE_ATTACK: 2,
};

/** The books explode four ticks after the shout (the spell's own delay). */
const SPECIAL_IMPACT_TICKS = 4;
/** One book splits and its two books explode "after a delay" (Wiki); the length is an approximation. */
const BURST_IMPACT_TICKS = 2;
/** Do not start another attack until the split books have exploded. */
const SPECIAL_SEQUENCE_TICKS = SPECIAL_IMPACT_TICKS + BURST_IMPACT_TICKS;
/** The two other books land beside the player's tile (the Wiki gives no radius). */
const SPECIAL_SCATTER_RADIUS = 1;
/** "24 (special)" (Wiki infobox); the standard attack's 14 comes from the NPC's definition. */
const SPECIAL_MAX_HIT = 24;
/** The Wiki lists a 15-tick (9-second) respawn. */
const RESPAWN_TICKS = 15;
/** Client cycles (20ms each) in one 600ms game tick. */
const CLIENT_CYCLES_PER_TICK = 30;
/**
 * A modest cooldown on Rain of Knowledge so it cannot come back-to-back: once thrown, he may not
 * roll it again for 18 ticks (about 6 attacks at his 3-tick speed). Kept on the NPC like the
 * Deranged archaeologist's 25-tick cooldown, because the combat method is rebuilt every attack.
 */
const SPECIAL_COOLDOWN_TICKS = 18;
const SPECIAL_READY_ATTRIBUTE = "crazy-archaeologist:special-ready-cycle";
/**
 * Bumped each time he dies, so books still in the air from that life never explode afterwards
 * (even if he has already respawned, which reuses the same NPC).
 */
const LIFE_ATTRIBUTE = "crazy-archaeologist:life";

let TaskManager;
let core;

const tileKey = (tile) => `${tile.x},${tile.y}`;

/**
 * Distinct tiles within the 3x3 around `centre`, never reusing `taken` or the centre.
 * `random(n)` returns 0..n like Misc.getRandom, so tests can pass a stub.
 */
function scatterTiles(centre, count, taken, random) {
  const seen = new Set(taken.map(tileKey));
  seen.add(tileKey(centre));
  const tiles = [];
  for (let guard = 0; tiles.length < count && guard < 50; guard++) {
    const tile = {
      x: centre.x + random(SPECIAL_SCATTER_RADIUS * 2) - SPECIAL_SCATTER_RADIUS,
      y: centre.y + random(SPECIAL_SCATTER_RADIUS * 2) - SPECIAL_SCATTER_RADIUS,
    };
    if (seen.has(tileKey(tile))) continue;
    seen.add(tileKey(tile));
    tiles.push(tile);
  }
  return tiles;
}

/** The opening volley: the player's tile plus two scattered books, all distinct. */
function initialSpecialTiles(centre, random) {
  return [{ x: centre.x, y: centre.y }, ...scatterTiles(centre, 2, [], random)];
}

/** The two books the centre one splits into on impact. */
function burstSpecialTiles(centre, opened, random) {
  return scatterTiles(centre, 2, opened, random);
}

/** A book's explosion covers the 3x3 centred on where it lands (Wiki). */
function coversTile(book, tile) {
  return Math.max(Math.abs(book.x - tile.x), Math.abs(book.y - tile.y)) <= 1;
}

/** The combat method, built on api.core's classes. */
function combatClass(api) {
  TaskManager = api.getTaskManager();
  core = api.core;
  const { Animation, CombatMethod, CombatType, Graphic, GraphicHeight, HitDamage, HitMask, Location, Misc, PendingHit, Projectile, Task } = api.core;
  const RANGED_END_GFX = new Graphic(305, GraphicHeight.HIGH);
  const RAIN_START_GFX = new Graphic(157, GraphicHeight.MIDDLE);
  const MELEE_ATTACK_ANIM = new Animation(423);
  const RANGED_ATTACK_ANIM = new Animation(3353);

  class CrazyTask extends Task {
    constructor(delay, execFunc, target, registered) {
      super(delay, target, registered);
      this.execFunc = execFunc;
    }

    execute() {
      this.execFunc();
      this.stop();
    }
  }

  class CrazyArchaeologistCombatMethod extends CombatMethod {
    constructor() {
      super();
      this.attack = Attack.DEFAULT_RANGED_ATTACK;
    }

    hits(character, target) {
      if (this.attack === Attack.SPECIAL_ATTACK) {
        return [];
      }
      const delay = this.attack === Attack.DEFAULT_MELEE_ATTACK ? 0 : this.landing ?? 2;
      return [new PendingHit(character, target, this, delay)];
    }

    start(character, target) {
      if (!character || !target) {
        return;
      }
      this.attack = Attack.DEFAULT_RANGED_ATTACK;
      if (
        target.getLocation().getDistance(character.getLocation()) < 2 &&
        Misc.getRandom(1) === 0
      ) {
        this.attack = Attack.DEFAULT_MELEE_ATTACK;
      }
      const npc = character.isNpc?.() ? character.getAsNpc() : character;
      const specialReady =
        core.World.getProcessCycle() >= (npc.getAttribute?.(SPECIAL_READY_ATTRIBUTE) ?? 0);
      if (specialReady && Misc.getRandom(10) < 3) {
        this.attack = Attack.SPECIAL_ATTACK;
        npc.setAttribute?.(SPECIAL_READY_ATTRIBUTE, core.World.getProcessCycle() + SPECIAL_COOLDOWN_TICKS);
      }
      character.forceChat(
        QUOTES[Misc.getRandom(QUOTES.length - 1)]
      );

      if (this.attack === Attack.DEFAULT_RANGED_ATTACK) {
        character.performAnimation(RANGED_ATTACK_ANIM);
        // A thrown book: 5 cycles a tile instead of a flat 65, with the impact and the
        // hit on the tick it lands (#1862).
        const end = Projectile.arrivalCycles(character, target, 45, 5);
        this.landing = Projectile.ticksToLand(end);
        const projectile = Projectile.createProjectile(
          character,
          target,
          1259,
          40,
          end,
          31,
          43
        );
        projectile.sendProjectile();
        TaskManager.submit(
          new CrazyTask(
            this.landing,
            () => {
              target.performGraphic(RANGED_END_GFX);
            },
            target,
            false
          )
        );
      } else if (this.attack === Attack.SPECIAL_ATTACK) {
        this.rainOfKnowledge(character, target);
      } else if (this.attack === Attack.DEFAULT_MELEE_ATTACK) {
        character.performAnimation(MELEE_ATTACK_ANIM);
      }
    }

    /**
     * Three books: the player's tile, which one always targets, and two around it. Each explodes
     * over a 3x3 area (Wiki); the centre one then splits into two more books "after a delay".
     */
    rainOfKnowledge(character, target) {
      character.performAnimation(RANGED_ATTACK_ANIM);
      character.forceChat(SPECIAL_SHOUT);
      const tile = target.getLocation();
      const centre = { x: tile.getX(), y: tile.getY() };
      const z = tile.getZ();
      const opened = initialSpecialTiles(centre, (max) => Misc.getRandom(max));
      this.throwBooks(character, opened, z);
      // Keyed to him, not the target: if the targeted player logs out, the books still land and
      // explode for everyone else nearby. Each step checks he is still alive in the same life.
      const npc = character.getAsNpc();
      const life = npc.getAttribute?.(LIFE_ATTRIBUTE) ?? 0;
      TaskManager.submit(
        new CrazyTask(
          SPECIAL_IMPACT_TICKS,
          () => {
            if (!stillFighting(npc, life)) {
              return;
            }
            this.explodeBooks(character, target, opened, z);
            const burst = burstSpecialTiles(centre, opened, (max) => Misc.getRandom(max));
            // The split books fly until they explode, BURST_IMPACT_TICKS later, and show from launch.
            this.throwBooks(
              character,
              burst,
              z,
              new Location(centre.x, centre.y, z),
              0,
              BURST_IMPACT_TICKS * CLIENT_CYCLES_PER_TICK
            );
            TaskManager.submit(
              new CrazyTask(
                BURST_IMPACT_TICKS,
                () => {
                  if (stillFighting(npc, life)) {
                    this.explodeBooks(character, target, burst, z);
                  }
                },
                npc,
                false
              )
            );
          },
          npc,
          false
        )
      );
      character.getCombat().setAttackDelay(SPECIAL_SEQUENCE_TICKS);
    }

    // Books show as soon as they are thrown (delay 0) and land on the tick they explode: the
    // opening volley after SPECIAL_IMPACT_TICKS unless the caller passes the split books' timing.
    throwBooks(
      character,
      tiles,
      z,
      start = character.getLocation(),
      delay = 0,
      endCycle = SPECIAL_IMPACT_TICKS * CLIENT_CYCLES_PER_TICK
    ) {
      for (const book of tiles) {
        new Projectile(
          start,
          new Location(book.x, book.y, z),
          null,
          1260,
          delay,
          endCycle,
          31,
          43,
          character.getPrivateArea()
        ).sendProjectile();
      }
    }

    /** One roll per book, taken by everyone standing in its 3x3 (the Wiki gives no falloff). */
    // `target` is kept for callers (the Combat Achievement tests) but no longer used: graphics go
    // to viewers in his own instance, not through the target's packet sender.
    explodeBooks(character, target, tiles, z) {
      const npc = character.getAsNpc();
      const players = npc.getPlayersWithinDistance(10).filter(isPresent);
      // Everyone in his own instance who can see the tile, as sendGlobalGraphic did, but keyed
      // to his private area rather than the (possibly logged-out) target's.
      const worldPlayers = core.World.getPlayers?.();
      const area = npc.getPrivateArea?.() ?? null;
      const viewers = (worldPlayers ? [...worldPlayers] : players).filter(
        (viewer) => isPresent(viewer) && (viewer.getPrivateArea?.() ?? null) == area
      );
      for (const book of tiles) {
        // Sent to each viewer directly, so the blast still shows for everyone nearby even when
        // the targeted player has logged out.
        const at = new Location(book.x, book.y, z);
        for (const viewer of viewers) {
          if (typeof at.isViewableFrom !== "function" || at.isViewableFrom(viewer.getLocation())) {
            const sender = viewer.getPacketSender();
            if (typeof sender.sendGraphic === "function") {
              sender.sendGraphic(RAIN_START_GFX, at);
            } else {
              sender.sendGlobalGraphic(RAIN_START_GFX, at);
            }
          }
        }
        const damage = Misc.getRandom(SPECIAL_MAX_HIT);
        for (const player of players) {
          if (canBeHit(player) && coversTile(book, player.getLocation())) {
            npc.setAttribute(RAIN_HIT_ATTRIBUTE, core.World.getProcessCycle());
            player
              .getCombat()
              .getHitQueue()
              .addPendingDamage([new HitDamage(damage, HitMask.RED)]);
          }
        }
      }
    }

    attackSpeed(character) {
      if (this.attack === Attack.DEFAULT_MELEE_ATTACK) {
        return 3;
      }
      return super.attackSpeed(character);
    }

    attackDistance() {
      if (this.attack === Attack.DEFAULT_MELEE_ATTACK) {
        return 1;
      }
      if (this.attack === Attack.SPECIAL_ATTACK) {
        return 8;
      }
      return 6;
    }

    type() {
      if (this.attack === Attack.DEFAULT_MELEE_ATTACK) {
        return CombatType.MELEE;
      }
      return CombatType.RANGED;
    }
  }

  return CrazyArchaeologistCombatMethod;
}

/** A player still in the world (logged-out players are skipped). */
function isPresent(player) {
  return !!player && (typeof player.isRegistered !== "function" || player.isRegistered());
}

/** A present player who is alive and not dying. */
function canBeHit(player) {
  if (!isPresent(player)) return false;
  if (typeof player.getHitpoints === "function" && player.getHitpoints() <= 0) return false;
  if (typeof player.isDyingFunction === "function" && player.isDyingFunction()) return false;
  return true;
}

/** He is still registered, alive and in the life that threw the books. */
function stillFighting(npc, life) {
  if (!npc) return false;
  if (typeof npc.isRegistered === "function" && !npc.isRegistered()) return false;
  if (typeof npc.isDyingFunction === "function" && npc.isDyingFunction()) return false;
  if (typeof npc.getHitpoints === "function" && npc.getHitpoints() <= 0) return false;
  return (npc.getAttribute?.(LIFE_ATTRIBUTE) ?? 0) === life;
}

/** His death line (the Wiki's transcript: "Ow!"). */
function crazyDeath({ npc }) {
  if (!npc || typeof npc.getId !== "function") return;
  if (npc.getId() !== core.NpcIdentifiers.CRAZY_ARCHAEOLOGIST) return;
  npc.forceChat(DEATH_LINE);
  // Books still in the air from this life must not explode after he dies.
  npc.setAttribute?.(LIFE_ATTRIBUTE, (npc.getAttribute?.(LIFE_ATTRIBUTE) ?? 0) + 1);
}

function setRespawn({ NpcDefinition, NpcIdentifiers }) {
  NpcDefinition.forId(NpcIdentifiers.CRAZY_ARCHAEOLOGIST).setRespawn(RESPAWN_TICKS);
}

function attachCombat(api) {
  core = api.core;
  api.registerNpcCombatMethodProvider(
    [core.NpcIdentifiers.CRAZY_ARCHAEOLOGIST],
    combatClass(api),
    { singleton: false }
  );
}

module.exports = {
  name: "CrazyArchaeologist",
  description: "The Crazy archaeologist's ranged and exploding-book attacks, with his shouted quotes and death lines.",
  members: true,
  register(api) {
    attachCombat(api);
    api.onServerStartup(setRespawn.bind(null, api.core));
    api.onNpcBeforeDeath(crazyDeath);
  },
  _test: {
    Attack, combatClass, scatterTiles, initialSpecialTiles, burstSpecialTiles, coversTile,
    SPECIAL_MAX_HIT, SPECIAL_SHOUT, DEATH_LINE, SPECIAL_COOLDOWN_TICKS, SPECIAL_READY_ATTRIBUTE,
    LIFE_ATTRIBUTE,
  },
  RAIN_HIT_ATTRIBUTE,
};
