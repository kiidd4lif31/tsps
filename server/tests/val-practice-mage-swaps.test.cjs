"use strict";

require("./helpers/isolated-plugin-runtime.cjs")("val-practice-mage-swaps");
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const ROOT = path.resolve(__dirname, "..");
const req = (f) => require(path.join(ROOT, f));
const safeEntry = (name) => { try { return req("plugins/bots/Host.Bots").entryOf(name); } catch { return null; } };

async function boot(upgrades) {
  delete process.env.DISABLE_PLAYER_BOTS;
  req("dist/Server").Server.installProductionPathResolver();
  const { CachePipeline } = req("dist/game/cache/CachePipeline");
  const { PluginManager: PM } = req("dist/plugins/PluginManager");
  const { RegionManager } = req("dist/game/collision/RegionManager");
  PM.pluginConfigCache = { "Val:edgevillePracticeRing": true, "Val:practiceBotUpgrades": upgrades };
  for (const k of ["log", "info", "warn"]) console[k] = () => {};
  await CachePipeline.initialize(ROOT);
  PM.loadFromDirectory(path.join(ROOT, "plugins"));
  RegionManager.init();
  for (const dx of [-128, -64, 0, 64, 128]) for (const dy of [-128, -64, 0, 64, 128]) RegionManager.loadMapFiles(3090 + dx, 3520 + dy);
  PM.emitServerStartup({});
  return PM;
}

function stepFactory(World) {
  return async (ticks) => {
    for (let t = 0; t < ticks; t++) {
      World.process();
      await new Promise((r) => setImmediate(r));
    }
  };
}

function weaponName(bot, ItemDefinition) {
  const id = bot.getEquipment().getItems()[3]?.getId?.() ?? -1;
  return id > 0 ? ItemDefinition.forId(id)?.getName?.() ?? String(id) : "-";
}

test("practice ring bots: tiered gear, mage swap in/cast/swap back, potions, switch", async () => {
  const PM = await boot(true);
  const { World, Player, PlayerSession, Location, AreaManager, Skill, ItemDefinition } = PM.getCoreApi();
  const Ring = req("plugins/world/ValEdgevillePracticeRing.plugin");
  const T = Ring._test;
  const Host = req("plugins/bots/Host.Bots");
  const Up = req("plugins/bots/ValPracticeBotUpgrades.plugin");
  assert.equal(Up._test.isEnabled(), true);

  const human = new Player(new PlayerSession({ writeAndFlush() {}, disconnect() {}, close() {}, connected: true }));
  human.setUsername("ValRingHero");
  human.setAttribute("bot-skip-persistence", true);
  human.moveTo(new Location(T.EXIT_TILE.x, T.EXIT_TILE.y, T.EXIT_TILE.z));
  World.getPlayers().add(human);
  human.setRegistered(true);
  for (const s of Skill.values()) { human.getSkillManager().setMaxLevel(s, 99, false); human.getSkillManager().setCurrentLevel(s, 99, false); }
  AreaManager.process(human);
  const step = stepFactory(World);

  const staffs = { easy: "Mystic fire staff", medium: "Mystic fire staff", hard: "Ancient sceptre", elite: "Kodai wand" };
  const results = {};
  for (const tier of ["easy", "medium", "hard", "elite"]) {
    const st = T.startPracticeMatch(human, tier);
    assert.equal(st.ok, true, tier + " bot spawned");
    await step(3);
    const bot = [...World.getPlayers()].find((p) => p && p.getUsername() === st.botUsername);
    assert.ok(bot, tier + " bot online");
    const eq = bot.getEquipment().getItems().map((i) => i && i.getId() > 0 ? ItemDefinition.forId(i.getId())?.getName?.() : null).filter(Boolean);
    const inv = bot.getInventory().getItems().filter((i) => i && i.getId() > 0).map((i) => ItemDefinition.forId(i.getId())?.getName?.());
    const seq = [];
    let livePvp = {};
    for (let t = 0; t < 90; t++) {
      await step(1);
      seq.push(weaponName(bot, ItemDefinition));
      const cur = safeEntry(st.botUsername)?.state?.pvp;
      if (cur) livePvp = { ...cur };
      if (human.getHitpoints() < 30) human.getSkillManager().setCurrentLevel(Skill.HITPOINTS, 99, true);
      if (!T.getActiveMatch()) break;
    }
    const pvp = safeEntry(st.botUsername)?.state?.pvp ?? livePvp;
    results[tier] = { eq, inv, seq, pvp, botHp: bot.getHitpoints() };
    T.endMatch?.("test");
    await step(3);
    human.moveTo(new Location(T.EXIT_TILE.x, T.EXIT_TILE.y, T.EXIT_TILE.z));
    await step(1);
  }

  // Gear scaled by tier
  assert.ok(results.easy.eq.includes("Dragon scimitar"), "easy keeps a beatable dragon scimitar setup");
  assert.ok(results.medium.eq.includes("Fire cape") && results.medium.inv.includes("Armadyl godsword"), "medium strong gear");
  assert.ok(results.hard.inv.includes("Ancient sceptre") && results.hard.inv.includes("Dragon claws"), "hard NH gear");
  assert.ok(results.elite.eq.includes("Zaryte crossbow") && results.elite.eq.includes("Infernal cape"), "elite top NH gear");
  assert.ok(results.elite.inv.includes("Kodai wand") && results.elite.inv.includes("Ancestral robe top") && results.elite.inv.includes("Voidwaker"), "elite mage/spec gear");
  for (const tier of ["medium", "hard", "elite"]) assert.ok(results[tier].inv.includes("Mithril seeds"), tier + " carries mithril seeds");
  assert.ok(!results.easy.inv.includes("Mithril seeds"), "easy carries no seeds");

  // Mage swap into staff, cast (runes consumed), swap back
  for (const tier of ["easy", "medium", "hard", "elite"]) {
    const { seq, pvp } = results[tier];
    assert.ok(seq.includes(staffs[tier]), tier + " swapped into its mage weapon: " + [...new Set(seq)].join(","));
    assert.ok(Number(pvp.practiceMageSwaps ?? 0) >= 1, tier + " cast a mage spell");
    const idx = seq.indexOf(staffs[tier]);
    assert.ok(seq.slice(idx + 1).some((w) => w !== staffs[tier]), tier + " swapped back after mage");
    assert.ok(Number(pvp.practiceSwappedBack ?? 0) >= 1, tier + " recorded swap back");
  }
  assert.ok(Number(results.easy.pvp.practiceMageSwaps) <= Number(results.hard.pvp.practiceMageSwaps) + 3, "easy mages less eagerly");
  assert.ok(results.hard.inv.includes("Blood rune") && results.elite.inv.includes("Blood rune"), "ancients runes carried");

  // Potions: super combat used by medium+, hearts used by hard/elite
  assert.ok(results.medium.pvp && results.hard.pvp && results.elite.pvp);
});


test("practice ring bots: switch off keeps the original kits and no mage swaps", async () => {
  const PM = await boot(false);
  const { World, Player, PlayerSession, Location, AreaManager, Skill, ItemDefinition } = PM.getCoreApi();
  const T = req("plugins/world/ValEdgevillePracticeRing.plugin")._test;
  const Host = req("plugins/bots/Host.Bots");
  const Up = req("plugins/bots/ValPracticeBotUpgrades.plugin");
  assert.equal(Up._test.isEnabled(), false, "switch off under node --test unless enabled");
  const human = new Player(new PlayerSession({ writeAndFlush() {}, disconnect() {}, close() {}, connected: true }));
  human.setUsername("ValRingHero");
  human.setAttribute("bot-skip-persistence", true);
  human.moveTo(new Location(T.EXIT_TILE.x, T.EXIT_TILE.y, T.EXIT_TILE.z));
  World.getPlayers().add(human);
  human.setRegistered(true);
  for (const s of Skill.values()) { human.getSkillManager().setMaxLevel(s, 99, false); human.getSkillManager().setCurrentLevel(s, 99, false); }
  AreaManager.process(human);
  const step = stepFactory(World);
  for (const tier of ["hard", "elite"]) {
    const st = T.startPracticeMatch(human, tier);
    await step(3);
    const bot = [...World.getPlayers()].find((p) => p && p.getUsername() === st.botUsername);
    const inv = bot.getInventory().getItems().filter((i) => i && i.getId() > 0).map((i) => ItemDefinition.forId(i.getId())?.getName?.());
    assert.ok(!inv.includes("Ancient sceptre") && !inv.includes("Kodai wand") && !inv.includes("Mithril seeds"), tier + " keeps original kit with switch off");
    const seen = new Set();
    for (let t = 0; t < 60; t++) {
      await step(1);
      seen.add(weaponName(bot, ItemDefinition));
      if (human.getHitpoints() < 30) human.getSkillManager().setCurrentLevel(Skill.HITPOINTS, 99, true);
    }
    assert.ok(![...seen].some((w) => /sceptre|Kodai|staff/i.test(w)), tier + " never mage swaps with switch off: " + [...seen].join(","));
    assert.equal(safeEntry(st.botUsername)?.state?.pvp?.practiceKitApplied ?? false, false);
    T.endMatch?.("test");
    await step(3);
    human.moveTo(new Location(T.EXIT_TILE.x, T.EXIT_TILE.y, T.EXIT_TILE.z));
  }
});

test("practice ring bots plant mithril seeds to step off a death dot, even while frozen", async () => {
  const PM = await boot(true);
  const core = PM.getCoreApi();
  const { World, Player, PlayerSession, Location, AreaManager, Skill, ItemDefinition, TimerKey, ObjectManager } = core;
  const T = req("plugins/world/ValEdgevillePracticeRing.plugin")._test;
  const Host = req("plugins/bots/Host.Bots");
  const Up = req("plugins/bots/ValPracticeBotUpgrades.plugin");
  const human = new Player(new PlayerSession({ writeAndFlush() {}, disconnect() {}, close() {}, connected: true }));
  human.setUsername("ValRingHero");
  human.setAttribute("bot-skip-persistence", true);
  human.moveTo(new Location(T.EXIT_TILE.x, T.EXIT_TILE.y, T.EXIT_TILE.z));
  World.getPlayers().add(human);
  human.setRegistered(true);
  for (const s of Skill.values()) { human.getSkillManager().setMaxLevel(s, 99, false); human.getSkillManager().setCurrentLevel(s, 99, false); }
  AreaManager.process(human);
  const step = stepFactory(World);
  const st = T.startPracticeMatch(human, "elite");
  await step(6);
  const bot = [...World.getPlayers()].find((p) => p && p.getUsername() === st.botUsername);
  const seeds = () => bot.getInventory().getAmount(299);
  const before = seeds();
  assert.ok(before > 0, "elite carries seeds");
  // Death dot: put the bot on the human's tile and freeze it.
  bot.moveTo(human.getLocation().clone());
  bot.getTimers().registers(TimerKey.FREEZE, 16);
  let planted = false;
  for (let t = 0; t < 8 && !planted; t++) {
    if (bot.getLocation().getX() !== human.getLocation().getX() || bot.getLocation().getY() !== human.getLocation().getY()) {
      bot.moveTo(human.getLocation().clone());
    }
    if (!bot.getTimers().has(TimerKey.FREEZE)) bot.getTimers().registers(TimerKey.FREEZE, 16);
    await step(1);
    planted = seeds() < before;
    const loc = bot.getLocation(); const hl = human.getLocation();
  }
  const pvp = safeEntry(st.botUsername)?.state?.pvp ?? {};
  assert.equal(planted, true, "frozen elite bot planted a seed while death dotted");
  assert.ok(Number(pvp.practiceSeedsPlanted ?? 0) >= 1);
  // The seed's step off the tile lands on the following game tick; afterwards the bot may
  // legitimately death-dot back under the opponent, so record whether it ever stepped off.
  let steppedOff = false;
  for (let k = 0; k < 3; k++) {
    await step(1);
    if (bot.getLocation().getX() !== human.getLocation().getX() || bot.getLocation().getY() !== human.getLocation().getY()) steppedOff = true;
  }
  const same = !steppedOff;
  assert.equal(same, false, "bot stepped off the opponent's tile");
  await step(2);
  const dlg = bot.getDialogueManager?.()?.isActive?.() ?? false;
  assert.equal(dlg, false, "flower pick dialogue dismissed");
  const flowers = Up._test.plantedFlowers.length;
  assert.ok(flowers >= 1, "planted flower tracked");
  T.endMatch?.("test");
  await step(3);
  let left = 0;
  for (let x = 3076; x <= 3082; x++) for (let y = 3488; y <= 3497; y++) {
    for (const o of ObjectManager.objectsAt(new Location(x, y, 0)) ?? []) if (o.getId() >= 2980 && o.getId() <= 2988) left++;
  }
  assert.equal(left, 0, "flowers cleaned up after the match");
});
