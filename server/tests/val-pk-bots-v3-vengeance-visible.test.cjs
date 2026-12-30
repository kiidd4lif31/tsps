"use strict";

// Regression: a human's Vengeance cast must be visible to PK bots.
// Real tick order (World.process): bot turns run first (TaskManager), then each player's input is processed
// (Player.process -> processPackets), the update frames are built, and resetUpdating() clears the tick's
// animation/graphic. So the bot can only ever look on a later tick, after the cast was cleared.

const assert = require("node:assert/strict");
const { test } = require("node:test");

require("./helpers/sdk-core.cjs");

const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { Animation } = require("../dist/game/model/Animation");
const { Graphic } = require("../dist/game/model/Graphic");
const { World } = require("../dist/game/World");
const ServerFacts = require("../plugins/player-sdk/Server.PlayerSdk");
const { worldView } = require("../plugins/player-sdk/Handles.PlayerSdk");
const Game = require("../plugins/bots/bot-scripts/pvp/Game.BotScripts");
const {
  observeOpponentVengeance,
  isObservedOpponentVengeanceActive,
} = require("../plugins/bots/bot-scripts/pvp/PvpCombatExecutionNode.BotScripts");
const { CLIENT_READS, OWN_ONLY } = require("../plugins/player-sdk/Reads.PlayerSdk");

let nextIndex = 21000;
function realPlayer(name) {
  return new Player(new PlayerSession({ kind: "test", isOpen: () => true, send: () => true }))
    .setUsername(name)
    .setIndex(nextIndex++);
}

/** The Vengeance cast as EffectSpells performs it (animation 8316, graphic 726). */
function castVengeance(player) {
  player.setHasVengeance?.(true);
  player.performAnimation(new Animation(8316));
  player.performGraphic(new Graphic(726));
}

test("v3 regression: bot sees a human Vengeance cast made later in the tick, after resetUpdating cleared it", () => {
  const view = worldView();
  Game.bindServer(view);
  try {
    const human = realPlayer("HumanVenger");
    const state = { pvp: {} };

    // Tick 70, start: bot turn. Nothing cast yet.
    World.processCycle = 70;
    assert.equal(view.vengeanceCastCycle(human), -1);
    observeOpponentVengeance(state, human, "HumanVenger", 70, 3);
    assert.equal(isObservedOpponentVengeanceActive(state, "HumanVenger", 70), false);

    // Tick 70, input phase: the human casts Vengeance; it is on screen this tick...
    castVengeance(human);
    assert.equal(human.getAnimation()?.getId(), 8316);
    assert.equal(human.getGraphic()?.getId(), 726);
    // ...and the end-of-tick reset clears it.
    human.resetUpdating();
    assert.equal(human.getAnimation() ?? null, null);
    assert.equal(human.getGraphic() ?? null, null);

    // Tick 71, start: bot turn. The raw animation/graphic are gone, but the visible cast was remembered.
    World.processCycle = 71;
    assert.equal(view.vengeanceCastCycle(human), 70);
    observeOpponentVengeance(state, human, "HumanVenger", 71, 3);
    assert.equal(isObservedOpponentVengeanceActive(state, "HumanVenger", 71), true);

    // Remembering the same cast again does not re-arm it after it was cleared by damage.
    state.pvp.observedTargetVeng = null;
    observeOpponentVengeance(state, human, "HumanVenger", 72, 3);
    assert.equal(isObservedOpponentVengeanceActive(state, "HumanVenger", 72), false);

    // A later cast is a new observation.
    World.processCycle = 90;
    castVengeance(human);
    human.resetUpdating();
    World.processCycle = 91;
    observeOpponentVengeance(state, human, "HumanVenger", 91, 4);
    assert.equal(isObservedOpponentVengeanceActive(state, "HumanVenger", 91), true);
    assert.equal(state.pvp.observedTargetVeng.castCycle, 90);
  } finally {
    Game.bindServer(null);
  }
});

test("v3 regression: a cast whose animation was replaced before the update is not recorded; graphic alone still counts", () => {
  const view = worldView();
  const replaced = realPlayer("ReplacedAnim");
  World.processCycle = 100;
  castVengeance(replaced);
  replaced.performGraphic(new Graphic(-1));
  replaced.performAnimation(new Animation(829)); // e.g. another animation wins before the frame is sent
  assert.equal(replaced.getAnimation()?.getId(), 829, "the later animation replaced the cast before the frame");
  replaced.resetUpdating();
  assert.equal(view.vengeanceCastCycle(replaced), -1);

  const gfxOnly = realPlayer("GfxOnly");
  World.processCycle = 101;
  gfxOnly.performGraphic(new Graphic(726));
  gfxOnly.resetUpdating();
  assert.equal(view.vengeanceCastCycle(gfxOnly), 101);

  const other = realPlayer("OtherAnim");
  World.processCycle = 102;
  other.performAnimation(new Animation(829));
  other.resetUpdating();
  assert.equal(view.vengeanceCastCycle(other), -1);
});

test("v3 regression: vengeanceCastCycle is client-visible, hasVengeance stays own-only", () => {
  assert.ok(CLIENT_READS.includes("vengeanceCastCycle"));
  assert.equal(OWN_ONLY.has("vengeanceCastCycle"), false);
  assert.equal(OWN_ONLY.has("hasVengeance"), true);
  assert.equal(typeof ServerFacts.worldServer().animation, "undefined");
  assert.equal(typeof ServerFacts.worldServer().graphic, "undefined");
});
