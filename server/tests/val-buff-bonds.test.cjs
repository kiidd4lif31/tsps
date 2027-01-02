"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

require("../dist/Server").Server.installProductionPathResolver();
const Bonds = require("../plugins/items/ValBuffBonds.plugin");
const Wheel = require("../plugins/world/ValWheelOfFortune.plugin");
const ShorterClues = require("../plugins/treasuretrails/ValShorterStackableClues.plugin");
const SlayerQol = require("../plugins/world/ValSlayerQol.plugin");
const { PluginManager } = require("../dist/plugins/PluginManager");

// --- Lightweight mock helpers ---

function makeInventory(capacity = 28) {
  const slots = new Array(capacity).fill(null);
  return {
    slots,
    getItems() { return slots; },
    getFreeSlots() { return slots.filter((s) => s === null).length; },
    getAddableAmount(item) {
      const free = this.getFreeSlots();
      return Math.min(item.amount ?? item.getAmount?.() ?? 1, free);
    },
    addItem(item) {
      const idx = slots.indexOf(null);
      if (idx < 0) return false;
      const id = item.id ?? item.getId();
      const amount = item.amount ?? item.getAmount?.() ?? 1;
      slots[idx] = { id, amount, getId: () => id, getAmount: () => amount };
      return true;
    },
    add(item) { return this.addItem(item); },
    getAmount(id) {
      return slots.reduce((sum, s) => sum + (s && s.getId() === id ? s.getAmount() : 0), 0);
    },
    deleteAtSlot(slot, amount = 1) {
      const s = slots[slot];
      if (!s) return false;
      if (s.getAmount() <= amount) slots[slot] = null;
      else {
        const next = s.getAmount() - amount;
        slots[slot] = { id: s.getId(), amount: next, getId: () => s.getId(), getAmount: () => next };
      }
      return true;
    },
  };
}

function makeBank(capacity = 100) {
  const items = [];
  return {
    items,
    getAddableAmount(item) {
      return items.length < capacity ? (item.amount ?? item.getAmount?.() ?? 1) : 0;
    },
    addItem(item) {
      if (items.length >= capacity) return false;
      const id = item.id ?? item.getId();
      const amount = item.amount ?? item.getAmount?.() ?? 1;
      items.push({ id, amount, getId: () => id, getAmount: () => amount });
      return true;
    },
    getAmount(id) {
      return items.reduce((sum, s) => sum + (s.getId() === id ? s.getAmount() : 0), 0);
    },
  };
}

function makePlayer(name = "Val", { bot = false, invCap = 28, bankCap = 100, totalLevel = 2000, rights = 0 } = {}) {
  const attrs = new Map();
  const messages = [];
  const sentStrings = [];
  const sentScripts = [];
  const subInterfaces = [];
  const inv = makeInventory(invCap);
  const bank = makeBank(bankCap);
  const skills = {
    getTotalLevel: () => totalLevel,
    getMaxLevel: () => 99,
    getExperience: () => 13_034_431,
  };
  return {
    messages,
    sentStrings,
    sentScripts,
    subInterfaces,
    attrs,
    getUsername: () => name,
    isBot: () => bot,
    getRights: () => rights,
    getInventory: () => inv,
    getBank: () => bank,
    getSkillManager: () => skills,
    getAttribute: (k) => attrs.get(k),
    setAttribute: (k, v) => attrs.set(k, v),
    sendMessage: (m) => messages.push(String(m)),
    getFrameUpdater: () => ({ clear() {} }),
    getPacketSender: () => ({
      sendConfig() {},
      sendSubInterface: (p, g, t) => subInterfaces.push({ p, g, t }),
      sendInterfaceFlagsRange() {},
      sendInterfaceScript: (id, args) => sentScripts.push({ id, args }),
      sendInterfaceDisplayState() {},
      sendString: (text, uid) => sentStrings.push({ text, uid }),
    }),
  };
}

function makeHarness(configOverrides = {}) {
  const customHooks = new Map();
  const itemActions = new Map();
  const commands = new Map();
  const loginHandlers = [];
  const xpGates = [];
  const persistedAttrs = [];
  let lastPrompt = null;

  const origGetConfig = PluginManager.getPluginConfig;
  const origHooks = PluginManager.customEventHooks;
  PluginManager.getPluginConfig = (key, def) => (key in configOverrides ? configOverrides[key] : def);
  PluginManager.customEventHooks = customHooks;

  const api = {
    core: {
      Skill: {
        ATTACK: { index: 0, name: "ATTACK" },
        WOODCUTTING: { index: 8, name: "WOODCUTTING" },
        MINING: { index: 14, name: "MINING" },
        RUNECRAFTING: { index: 20, name: "RUNECRAFTING" },
      },
      Item: class MockItem {
        constructor(id, amount = 1) { this.id = id; this.amount = amount; }
        getId() { return this.id; }
        getAmount() { return this.amount; }
      },
      World: { getPlayerByName: () => null },
    },
    getPluginConfig: (key, def) => (key in configOverrides ? configOverrides[key] : def),
    onItemAction: (name, actions) => itemActions.set(name, actions),
    registerCommand: (cmd, fn) => commands.set(cmd, fn),
    persistAttribute: (attr, def) => persistedAttrs.push({ attr, def }),
    onPlayerLogin: (fn) => loginHandlers.push(fn),
    onPlayerLogout: () => {},
    onCustomPacket: () => {},
    onNpcAction: () => {},
    onObjectAction: () => {},
    onCanGainExperience: (fn) => xpGates.push(fn),
    onServerStartup: () => {},
    onCustomEvent(name, handler) {
      if (!customHooks.has(name)) customHooks.set(name, []);
      customHooks.get(name).push({ handler });
    },
    emitCustomEvent(name, payload) {
      for (const h of customHooks.get(name) ?? []) h.handler(payload);
    },
    sendMultiChatboxPrompt(player, title, opt1, fn1, opt2, fn2) {
      lastPrompt = { player, title, opt1, fn1, opt2, fn2 };
      return true;
    },
    getLastPrompt: () => lastPrompt,
    commands,
    itemActions,
    loginHandlers,
    xpGates,
    persistedAttrs,
    restore() {
      PluginManager.getPluginConfig = origGetConfig;
      PluginManager.customEventHooks = origHooks;
      Bonds._test.resetState();
    },
  };
  return api;
}

// --- Tests ---

test("custom-items.json defines all 7 tradeable Buff Bonds (50055-50061) based on Old school bond 13190", () => {
  const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../data/definitions/custom-items.json"), "utf8"));
  const ids = raw.map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length, "custom item IDs must be unique");

  for (const bond of Bonds.BONDS) {
    const entry = raw.find((i) => i.id === bond.id);
    assert.ok(entry, "Missing custom item " + bond.id + " (" + bond.name + ")");
    assert.equal(entry.baseItemId, 13190);
    assert.equal(entry.objType.name, bond.name);
    assert.equal(entry.objType.isTradable, true);
    assert.equal(entry.objType.isUntradable, false);
    assert.equal(entry.itemDef.tradeable, true);
    assert.equal(entry.objType.inventoryActions[0], "Redeem");
  }
});

test("Val:buffBonds switch defaults OFF under node --test, explicit boolean wins, config has label and defaultText", () => {
  assert.equal(Bonds.SWITCH, "Val:buffBonds");
  const cfg = Bonds.config[Bonds.SWITCH];
  assert.equal(cfg.type, "boolean");
  assert.ok(cfg.label && cfg.label.length > 0);
  assert.equal(Boolean(cfg.defaultText), true);
  assert.equal("default" in cfg, false);

  const offHarness = makeHarness({});
  try {
    Bonds.register(offHarness);
    assert.equal(Bonds.isEnabled(), false);
  } finally {
    offHarness.restore();
  }

  const onHarness = makeHarness({ [Bonds.SWITCH]: true });
  try {
    Bonds.register(onHarness);
    assert.equal(Bonds.isEnabled(), true);
  } finally {
    onHarness.restore();
  }

  const explicitFalse = makeHarness({ [Bonds.SWITCH]: false });
  try {
    Bonds.register(explicitFalse);
    assert.equal(Bonds.isEnabled(), false);
  } finally {
    explicitFalse.restore();
  }
});

test("Redeem asks confirmation, rolls 3-7 whole days, stacks days on top, allows multiple active, and persists real time", () => {
  const api = makeHarness({ [Bonds.SWITCH]: true });
  try {
    Bonds.register(api);
    const t0 = Date.UTC(2027, 0, 2, 12, 0, 0);
    Bonds._test.setClock(t0);

    const player = makePlayer("Val");
    // Give 2 Clue Hunter bonds and 1 Boss Hunter bond
    Bonds.deliverBond(player, Bonds.BOND_BY_KEY.get("clue"));
    Bonds.deliverBond(player, Bonds.BOND_BY_KEY.get("clue"));
    Bonds.deliverBond(player, Bonds.BOND_BY_KEY.get("boss"));
    assert.equal(player.getInventory().getAmount(50055), 2);
    assert.equal(player.getInventory().getAmount(50056), 1);

    // Random roll 0.0 -> 3 days
    Bonds._test.setRandom(() => 0.0);
    api.itemActions.get("Bond of the Clue Hunter").Redeem({ player, itemId: 50055, slot: 0 });
    const prompt1 = api.getLastPrompt();
    assert.ok(prompt1 && prompt1.title.includes("Bond of the Clue Hunter"));
    // Cancel keeps bond
    prompt1.fn2();
    assert.equal(player.getInventory().getAmount(50055), 2);
    assert.equal(Bonds.hasActiveBond(player, "clue"), false);

    // Confirm consumes 1 bond and grants 3 days
    prompt1.fn1();
    assert.equal(player.getInventory().getAmount(50055), 1);
    assert.equal(Bonds.hasActiveBond(player, "clue"), true);
    assert.equal(Bonds.getRemainingMs(player, "clue"), 3 * Bonds._test.DAY_MS);

    // Redeem second Clue bond with roll 0.999 -> 7 days, stacked on top -> 10 days total
    Bonds._test.setRandom(() => 0.999);
    api.itemActions.get("Bond of the Clue Hunter").Redeem({ player, itemId: 50055, slot: 1 });
    api.getLastPrompt().fn1();
    assert.equal(player.getInventory().getAmount(50055), 0);
    assert.equal(Bonds.getRemainingMs(player, "clue"), 10 * Bonds._test.DAY_MS);

    // Redeem Boss Hunter bond alongside Clue Hunter -> both active simultaneously
    Bonds._test.setRandom(() => 0.4); // 3 + floor(0.4*5) = 5 days
    api.itemActions.get("Bond of the Boss Hunter").Redeem({ player, itemId: 50056, slot: 2 });
    api.getLastPrompt().fn1();
    assert.equal(Bonds.hasActiveBond(player, "clue"), true);
    assert.equal(Bonds.hasActiveBond(player, "boss"), true);
    assert.equal(Bonds.getRemainingMs(player, "boss"), 5 * Bonds._test.DAY_MS);

    // Advance 6 real days -> boss expired, clue still has 4 days left
    Bonds._test.setClock(t0 + 6 * Bonds._test.DAY_MS);
    assert.equal(Bonds.hasActiveBond(player, "boss"), false);
    assert.equal(Bonds.hasActiveBond(player, "clue"), true);
    assert.equal(Bonds.getRemainingMs(player, "clue"), 4 * Bonds._test.DAY_MS);
    assert.ok(api.persistedAttrs.some((p) => p.attr === Bonds._test.ACTIVE_ATTRIBUTE), "active attribute must be registered via persistAttribute");
    assert.ok(api.persistedAttrs.some((p) => p.attr === Bonds._test.PENDING_ATTRIBUTE), "pending attribute must be registered via persistAttribute");
  } finally {
    api.restore();
  }
});

test("Full inventory sends bond to bank; full inventory & bank holds safely in pending until login / ::bonds claim; bots never get bonds", () => {
  const api = makeHarness({ [Bonds.SWITCH]: true });
  try {
    Bonds.register(api);

    // Bot gets nothing
    const bot = makePlayer("PKBot", { bot: true });
    Bonds._test.setRandom(() => 0.0);
    api.emitCustomEvent("treasure-trails:casket-opened", { player: bot, tier: "master" });
    assert.equal(bot.getInventory().getAmount(50055), 0);

    // Full inventory -> bank
    const p1 = makePlayer("FullInv", { invCap: 0, bankCap: 5 });
    Bonds.deliverBond(p1, Bonds.BOND_BY_KEY.get("boss"), "Vorkath");
    assert.equal(p1.getBank().getAmount(50056), 1);

    // Full inventory & full bank -> pending queue -> claimed on ::bonds claim
    const p2 = makePlayer("AllFull", { invCap: 0, bankCap: 0 });
    Bonds.deliverBond(p2, Bonds.BOND_BY_KEY.get("pet"), "Zulrah");
    assert.equal(p2.getAttribute(Bonds._test.PENDING_ATTRIBUTE).length, 1);

    // Free up inventory space and run ::bonds claim
    p2.getInventory().slots.push(null);
    api.commands.get("bonds")({ player: p2, parts: ["bonds", "claim"] });
    assert.equal(p2.getInventory().getAmount(50061), 1);
    assert.equal(p2.getAttribute(Bonds._test.PENDING_ATTRIBUTE).length, 0);
  } finally {
    api.restore();
  }
});

test("::bonds opens styled interface 119 journal and ::givebond requires admin rights", () => {
  const api = makeHarness({ [Bonds.SWITCH]: true });
  try {
    Bonds.register(api);
    const t0 = Date.UTC(2027, 0, 2, 12, 0, 0);
    Bonds._test.setClock(t0);

    const player = makePlayer("Val", { rights: 0 });
    Bonds.activateBond(player, "raider", 4);
    api.commands.get("bonds")({ player, parts: ["bonds"] });
    assert.equal(player.subInterfaces.length, 1);
    assert.equal(player.subInterfaces[0].g, 119);
    assert.ok(player.sentStrings.some((s) => s.text.includes("Buff Bonds")));
    assert.ok(player.sentStrings.some((s) => s.text.includes("Bond of the Raider") && s.text.includes("4d")));

    // Non-admin blocked from ::givebond
    api.commands.get("givebond")({ player, parts: ["givebond", "clue"] });
    assert.equal(player.getInventory().getAmount(50055), 0);

    // Admin can ::givebond
    const owner = makePlayer("OwnerVal", { rights: 3 });
    api.commands.get("givebond")({ player: owner, parts: ["givebond", "clue"] });
    assert.equal(owner.getInventory().getAmount(50055), 1);
  } finally {
    api.restore();
  }
});

test("1. Clue Hunter drops (1/150 hard, 1/75 elite, 1/40 master) and buffs (-1 step min 1, +10% clue drops)", () => {
  const api = makeHarness({ [Bonds.SWITCH]: true, "Val:shorterStackableClues": true });
  try {
    ShorterClues.register(api);
    Bonds.register(api);
    Bonds._test.orderHooks();

    const player = makePlayer("Cluer");
    // Drop rate boundaries: easy/medium never drop
    Bonds._test.setRandom(() => 0.0);
    api.emitCustomEvent("treasure-trails:casket-opened", { player, tier: "medium" });
    assert.equal(player.getInventory().getAmount(50055), 0);

    // Hard 1/150: 0.006 < 1/150 hits, 0.007 misses
    Bonds._test.setRandom(() => 1 / 150 - 0.0001);
    api.emitCustomEvent("treasure-trails:casket-opened", { player, tier: "hard" });
    assert.equal(player.getInventory().getAmount(50055), 1);
    Bonds._test.setRandom(() => 1 / 150 + 0.0001);
    api.emitCustomEvent("treasure-trails:casket-opened", { player, tier: "hard" });
    assert.equal(player.getInventory().getAmount(50055), 1);

    // Elite 1/75, Master 1/40
    Bonds._test.setRandom(() => 1 / 75 - 0.0001);
    api.emitCustomEvent("treasure-trails:casket-opened", { player, tier: "elite" });
    assert.equal(player.getInventory().getAmount(50055), 2);
    Bonds._test.setRandom(() => 1 / 40 - 0.0001);
    api.emitCustomEvent("treasure-trails:casket-opened", { player, tier: "master" });
    assert.equal(player.getInventory().getAmount(50055), 3);

    // Buff: -1 clue step (min 1), running after ValShorterStackableClues (master 5 -> 4, easy 1 -> 1)
    Bonds.activateBond(player, "clue", 5);
    const masterReq = { player, tier: "master", length: 8, minAllowed: 6, cap: 8 };
    api.emitCustomEvent("treasure-trails:trail-length", masterReq);
    assert.equal(masterReq.length, 4);

    const easyReq = { player, tier: "easy", length: 4, minAllowed: 2, cap: 4 };
    api.emitCustomEvent("treasure-trails:trail-length", easyReq);
    assert.equal(easyReq.length, 1);

    // Buff: +10% clue drop chance on npc-drops:chance and drops:chance
    const dropReq = { player, npc: null, npcId: 100, rules: [] };
    api.emitCustomEvent("npc-drops:chance", dropReq);
    assert.ok(dropReq.rules.some((r) => r.multiplier === 1.1 && r.pattern.test("Clue scroll (hard)")));
  } finally {
    api.restore();
  }
});

test("2. Boss Hunter & 7. Pet Hunter boss drops (1/400 reg, 1/200 endgame, Nex/Phosani via combat-achievements:kill) and buffs", () => {
  const api = makeHarness({ [Bonds.SWITCH]: true });
  try {
    Bonds.register(api);
    const player = makePlayer("Bosser");

    // Regular boss (KBD id 239): 1/400 boss bond, 1/1000 pet bond
    const kbd = { getId: () => 239, getName: () => "King Black Dragon" };
    Bonds._test.setRandom(() => 1 / 400 - 0.0001); // hits boss (1/400), misses pet (1/1000)
    api.emitCustomEvent("npc-drops:roll", { player, npc: kbd, npcId: 239 });
    assert.equal(player.getInventory().getAmount(50056), 1);
    assert.equal(player.getInventory().getAmount(50061), 0);

    // Endgame boss (Vorkath id 8061): 1/200 boss bond
    const vorkath = { getId: () => 8061, getName: () => "Vorkath" };
    Bonds._test.setRandom(() => 1 / 200 - 0.0001);
    api.emitCustomEvent("npc-drops:roll", { player, npc: vorkath, npcId: 8061 });
    assert.equal(player.getInventory().getAmount(50056), 2);

    // Phosani's Nightmare on npc-drops:roll is SKIPPED (not a counted kill)
    const phosani = { getId: () => 9416, getName: () => "Phosani's Nightmare" };
    Bonds._test.setRandom(() => 0.0);
    api.emitCustomEvent("npc-drops:roll", { player, npc: phosani, npcId: 9416 });
    assert.equal(player.getInventory().getAmount(50056), 2);
    assert.equal(player.getInventory().getAmount(50061), 0);

    // Phosani's Nightmare on combat-achievements:kill DOES roll (1/200 boss + 1/1000 pet)
    Bonds._test.setRandom(() => 0.0);
    api.emitCustomEvent("combat-achievements:kill", { player, monster: "Phosani's Nightmare" });
    assert.equal(player.getInventory().getAmount(50056), 3);
    assert.equal(player.getInventory().getAmount(50061), 1);

    // Boss Hunter buff: +5% boss unique chance
    Bonds.activateBond(player, "boss", 4);
    const bossChance = { player, npc: kbd, npcId: 239, rules: [] };
    api.emitCustomEvent("npc-drops:chance", bossChance);
    assert.ok(bossChance.rules.some((r) => r.rarerThan === 0.1 && r.pattern instanceof RegExp && r.multiplier === 1.05));

    const raidChance = { player, source: "Chambers of Xeric", rules: [] };
    api.emitCustomEvent("drops:chance", raidChance);
    assert.ok(raidChance.rules.some((r) => r.multiplier === 1.05));

    // Pet Hunter buff: +15% boss pet chance and +15% skilling pet chance
    Bonds.activateBond(player, "pet", 4);
    const petDropReq = { player, npc: kbd, npcId: 239, rules: [] };
    api.emitCustomEvent("npc-drops:chance", petDropReq);
    assert.ok(petDropReq.rules.some((r) => r.multiplier === 1.15 && r.pattern.test("Prince black dragon")));

    const skillPetEv = { player, skill: api.core.Skill.WOODCUTTING, petChance: 1150 };
    api.emitCustomEvent("woodcutting:success", skillPetEv);
    assert.equal(Math.round(skillPetEv.petChance), 1000);
  } finally {
    api.restore();
  }
});

test("3. Slayer drops (1/100 tasks, 1/150 superiors) and buffs (+10% points, +20% superior chance)", () => {
  const api = makeHarness({ [Bonds.SWITCH]: true, "Val:slayerQol": true });
  try {
    SlayerQol.register(api);
    Bonds.register(api);
    Bonds._test.orderHooks();

    const player = makePlayer("Slayer");
    Bonds._test.setRandom(() => 1 / 100 - 0.0001);
    api.emitCustomEvent("slayer:task-completed", { player });
    assert.equal(player.getInventory().getAmount(50057), 1);

    Bonds._test.setRandom(() => 1 / 150 - 0.0001);
    api.emitCustomEvent("slayer:superior-rewards", { player });
    assert.equal(player.getInventory().getAmount(50057), 2);

    Bonds.activateBond(player, "slayer", 3);
    const rewardEv = { player, multiplier: 2 };
    api.emitCustomEvent("slayer:task-reward", rewardEv);
    assert.ok(Math.abs(rewardEv.multiplier - 2.2) < 1e-9);

    const supEv = { player, unlocked: true, chance: 200 };
    api.emitCustomEvent("slayer:superior-spawn", supEv);
    // ValSlayerQol sets 200 -> 50, then Slayer bond divides by 1.2 -> 41.666...
    assert.ok(Math.abs(supEv.chance - (50 / 1.2)) < 1e-6);
  } finally {
    api.restore();
  }
});

test("4. Raider drops (1/60 CoX/ToB/ToA + 1/1000 pet) and buffs (ToB +10% unique, 50% cheaper ToB/ToA retrieval fee)", () => {
  const api = makeHarness({ [Bonds.SWITCH]: true });
  try {
    Bonds.register(api);
    const player = makePlayer("Raider");

    // ToB, ToA, CoX completion drops
    Bonds._test.setRandom(() => 1 / 60 - 0.0001);
    api.emitCustomEvent("tob:completed", { player });
    api.emitCustomEvent("toa:raid-won", { players: [player] });
    api.emitCustomEvent("diary:task", { player, task: "complete-a-raid-in-the-chambers-of-xeric" });
    assert.equal(player.getInventory().getAmount(50058), 3);

    // Buff: ToB +10% unique chance
    Bonds.activateBond(player, "raider", 5);
    const tobDrops = { player, source: "Theatre of Blood", rules: [] };
    api.emitCustomEvent("drops:chance", tobDrops);
    assert.ok(tobDrops.rules.some((r) => r.multiplier === 1.1));

    // Buff: 50% cheaper raid retrieval fees (ToB & ToA only, not Vorkath)
    // The retrieval chest must be open for the discount (a stale __retrievalOwner must not count)
    const baseSender = player.getPacketSender();
    player.getPacketSender = () => ({ ...baseSender, isSubInterfaceOpen: (id) => id === 602 });
    player.__retrievalOwner = "tob";
    const tobFee = { player, amount: 100_000, office: false };
    api.emitCustomEvent("gravestones:pay-fee", tobFee);
    assert.equal(tobFee.amount, 50_000);

    player.__retrievalOwner = "tombs-of-amascut"; // real owner set by Retrieval.TombsOfAmascut.js
    const toaFee = { player, amount: 500_000, office: false };
    api.emitCustomEvent("gravestones:pay-fee", toaFee);
    assert.equal(toaFee.amount, 250_000);

    player.__retrievalOwner = "vorkath";
    const vorkFee = { player, amount: 100_000, office: false };
    api.emitCustomEvent("gravestones:pay-fee", vorkFee);
    assert.equal(vorkFee.amount, 100_000);
  } finally {
    api.restore();
  }
});

test("5. Skiller drops (~1/10h via 60s active bucket) & Pet Hunter skilling drop (~1/20h) and +10% skilling XP buff", () => {
  const api = makeHarness({ [Bonds.SWITCH]: true });
  try {
    Bonds.register(api);
    const t0 = Date.UTC(2027, 0, 2, 12, 0, 0);
    Bonds._test.setClock(t0);

    const player = makePlayer("Skiller");
    // Combat skill ignored
    Bonds._test.setRandom(() => 0.0);
    api.emitCustomEvent("skills:experience-gained", { player, skill: api.core.Skill.ATTACK, experience: 100 });
    assert.equal(player.getInventory().getAmount(50059), 0);
    assert.equal(player.getInventory().getAmount(50061), 0);

    // Skilling skill triggers 1 roll per 60s bucket
    api.emitCustomEvent("skills:experience-gained", { player, skill: api.core.Skill.WOODCUTTING, experience: 100 });
    assert.equal(player.getInventory().getAmount(50059), 1);
    assert.equal(player.getInventory().getAmount(50061), 1);

    // Second XP drop within 60s does NOT roll again (prevents 1-tick spam)
    Bonds._test.setClock(t0 + 30_000);
    api.emitCustomEvent("skills:experience-gained", { player, skill: api.core.Skill.WOODCUTTING, experience: 100 });
    assert.equal(player.getInventory().getAmount(50059), 1);

    // After 60s, rolls again
    Bonds._test.setClock(t0 + 60_000);
    api.emitCustomEvent("skills:experience-gained", { player, skill: api.core.Skill.MINING, experience: 100 });
    assert.equal(player.getInventory().getAmount(50059), 2);

    // Buff: +10% skilling XP via onCanGainExperience, combat untouched
    Bonds.activateBond(player, "skiller", 4);
    const skillGate = { player, skill: api.core.Skill.MINING, multiplier: 1 };
    for (const fn of api.xpGates) fn(skillGate);
    assert.ok(Math.abs(skillGate.multiplier - 1.1) < 1e-9);

    const combatGate = { player, skill: api.core.Skill.ATTACK, multiplier: 1 };
    for (const fn of api.xpGates) fn(combatGate);
    assert.equal(combatGate.multiplier, 1);
  } finally {
    api.restore();
  }
});

test("6. Gambler Wheel of Fortune integration: 1/250 drop on spin + 3 bonus free spins/day (anti-farming capped & 1200 total level)", () => {
  const api = makeHarness({ [Bonds.SWITCH]: true, [Wheel.SWITCH]: true });
  try {
    Wheel.register(api);
    Bonds.register(api);

    const player = makePlayer("Spinner", { totalLevel: 1500 });
    // Base free spins = 1
    let state = Wheel._test.getAndSyncState(player);
    assert.equal(state.freeSpins, 1);

    // Activate Gambler bond -> +3 free spins/day (total 4)
    Bonds.activateBond(player, "gambler", 5);
    state = Wheel._test.getAndSyncState(player);
    assert.equal(state.freeSpins, 4);
    assert.equal(state.bonusFreeGranted, 3);

    // Calling sync again or redeeming another Gambler bond same day does NOT grant more than +3/day
    Bonds.activateBond(player, "gambler", 5);
    state = Wheel._test.getAndSyncState(player);
    assert.equal(state.freeSpins, 4);
    assert.equal(state.bonusFreeGranted, 3);

    // Low-level alt (< 1200 total) gets 0 bonus free spins (anti-farming)
    const lowAlt = makePlayer("AltLevel3", { totalLevel: 32 });
    Bonds.activateBond(lowAlt, "gambler", 5);
    const altState = Wheel._test.getAndSyncState(lowAlt);
    assert.equal(altState.bonusFreeGranted, 0);

    // Spin triggers 1/250 Gambler bond drop via val-wheel:spun
    Bonds._test.setRandom(() => 1 / 250 - 0.0001);
    api.emitCustomEvent("val-wheel:spun", { player, usedFree: true, tier: "common" });
    assert.equal(player.getInventory().getAmount(50060), 1);
  } finally {
    api.restore();
  }
});

test("CoX & ToA raid point/death wrappers (+10% points, CoX 50% less death point loss) and ::drops custom rows", () => {
  const api = makeHarness({ [Bonds.SWITCH]: true });
  try {
    Bonds.register(api);
    const player = makePlayer("Raider2");
    Bonds.activateBond(player, "raider", 5);

    // CoX wrapper check
    const CoxState = require("../plugins/minigames/cox/RaidState.ChambersOfXeric");
    const CoxRaid = CoxState.CoxRaid || CoxState.Raid;
    if (CoxRaid && CoxRaid.prototype) {
      const fakeRaid = Object.create(CoxRaid.prototype);
      fakeRaid.original = new Set(["Raider2"]);
      fakeRaid.points = new Map([["Raider2", 10000]]);
      fakeRaid.totalPoints = 10000;
      fakeRaid.players = new Set();
      fakeRaid.refreshPoints = () => {};
      fakeRaid.addPoints(player, 1000);
      assert.equal(fakeRaid.points.get("Raider2"), 11100); // +10% on 1000 = 1100
    }

    // ToA wrapper check (skip if TS-only dependency isn't loaded under plain CJS node --test)
    try {
      const ToaState = require("../plugins/minigames/toa/RaidState.TombsOfAmascut");
      const ToaRaid = ToaState.ToaRaid || ToaState.Raid;
      if (ToaRaid && ToaRaid.prototype) {
        const member = { roomPoints: 0 };
        const fakeToa = Object.create(ToaRaid.prototype);
        fakeToa.members = new Map([[player, member]]);
        fakeToa.addPoints(player, 1000);
        assert.equal(member.roomPoints, 1100);
      }
    } catch { /* ExaminePrice TS import requires ts-node/server runtime */ }

    // ::drops custom rows check via ValDropTableViewer
    const DropViewer = require("../plugins/commands/ValDropTableViewer.plugin");
    if (DropViewer._test && DropViewer._test.customRows) {
      const kbdRows = DropViewer._test.customRows({ name: "King Black Dragon", ids: [239] }, player);
      assert.ok(kbdRows.some((r) => r.itemId === 50056 && r.exact === "1/400"), "KBD should show 1/400 Boss Hunter bond");
      assert.ok(kbdRows.some((r) => r.itemId === 50061 && r.exact === "1/1000"), "KBD should show 1/1000 Pet Hunter bond");

      const vorkRows = DropViewer._test.customRows({ name: "Vorkath", ids: [8061] }, player);
      assert.ok(vorkRows.some((r) => r.itemId === 50056 && r.exact === "1/200"), "Vorkath should show 1/200 Boss Hunter bond");
    }
  } finally {
    api.restore();
  }
});

// --- Audit fixes (real emitters / real rule fields) ---

test("audit: Boss Hunter unique rule uses pattern + rarerThan that NpcDrops actually reads", () => {
  const api = makeHarness({ [Bonds.SWITCH]: true });
  try {
    Bonds.register(api);
    const player = makePlayer("Bosser");
    Bonds.activateBond(player, "boss", 4);
    const kbd = { getId: () => 239, getName: () => "King Black Dragon" };
    const req = { player, npc: kbd, npcId: 239, rules: [] };
    api.emitCustomEvent("npc-drops:chance", req);
    const rule = req.rules.find((r) => r.multiplier === 1.05);
    assert.ok(rule, "boss unique rule pushed");
    assert.equal(typeof rule.pattern?.test, "function", "NpcDrops calls rule.pattern.test");
    assert.equal(rule.rarerThan, 0.1, "NpcDrops limits rare rows via rarerThan");
    const src = fs.readFileSync(path.resolve(__dirname, "../plugins/npcs/NpcDrops.plugin.js"), "utf8");
    assert.ok(src.includes("rule.rarerThan"), "NpcDrops still reads rarerThan");
  } finally {
    api.restore();
  }
});

test("audit: ToA completion { raid } payload rolls Raider/Pet bonds for raid.players", () => {
  const api = makeHarness({ [Bonds.SWITCH]: true });
  try {
    Bonds.register(api);
    const a = makePlayer("ToaA");
    const b = makePlayer("ToaB");
    Bonds._test.setRandom(() => 0.0);
    api.emitCustomEvent("toa:raid-won", { raid: { players: [a, b] } });
    assert.equal(a.getInventory().getAmount(50058), 1);
    assert.equal(b.getInventory().getAmount(50058), 1);
    assert.equal(a.getInventory().getAmount(50061), 1);
    const src = fs.readFileSync(path.resolve(__dirname, "../plugins/minigames/toa/RaidState.TombsOfAmascut.js"), "utf8");
    assert.ok(src.includes('emitCustomEvent("toa:raid-won", { raid })'), "ToA still emits { raid }");
  } finally {
    api.restore();
  }
});

test("audit: raid retrieval discount uses real ToA owner, needs the chest open, never Death's Office", () => {
  const api = makeHarness({ [Bonds.SWITCH]: true });
  try {
    Bonds.register(api);
    const toaSrc = fs.readFileSync(path.resolve(__dirname, "../plugins/minigames/toa/Retrieval.TombsOfAmascut.js"), "utf8");
    const tobSrc = fs.readFileSync(path.resolve(__dirname, "../plugins/minigames/tob/Retrieval.TheatreOfBlood.js"), "utf8");
    const toaOwner = toaSrc.match(/const OWNER = "([^"]+)"/)[1];
    const tobOwner = tobSrc.match(/const OWNER = "([^"]+)"/)[1];
    assert.equal(toaOwner, "tombs-of-amascut");

    const player = makePlayer("Raider");
    Bonds.activateBond(player, "raider", 5);
    let open = true;
    const base = player.getPacketSender();
    player.getPacketSender = () => ({ ...base, isSubInterfaceOpen: () => open });
    const fee = (extra = {}) => { const r = { player, amount: 100_000, office: false, ...extra }; api.emitCustomEvent("gravestones:pay-fee", r); return r.amount; };

    player.__retrievalOwner = toaOwner;
    assert.equal(fee(), 50_000, "ToA retrieval fee halved while chest open");
    player.__retrievalOwner = tobOwner;
    assert.equal(fee(), 50_000, "ToB retrieval fee halved while chest open");

    // Stale owner after closing the chest: later fees are not discounted
    open = false;
    assert.equal(fee(), 100_000, "stale ToB owner with chest closed");
    open = true;
    assert.equal(fee({ office: true }), 100_000, "Death's Office fee never discounted");
    player.__retrievalOwner = "vorkath";
    assert.equal(fee(), 100_000);
    player.__retrievalOwner = "toa";
    assert.equal(fee(), 100_000, "old fake owner no longer matches");
  } finally {
    api.restore();
  }
});

test("audit: raid +10% points is not floored away on small awards (CoX and ToA)", () => {
  const api = makeHarness({ [Bonds.SWITCH]: true });
  try {
    Bonds.register(api);
    const player = makePlayer("Raider3");
    Bonds.activateBond(player, "raider", 5);

    const CoxState = require("../plugins/minigames/cox/RaidState.ChambersOfXeric");
    const CoxRaid = CoxState.CoxRaid || CoxState.Raid;
    const fakeRaid = Object.create(CoxRaid.prototype);
    fakeRaid.original = new Set(["Raider3"]);
    fakeRaid.points = new Map([["Raider3", 0]]);
    fakeRaid.totalPoints = 0;
    fakeRaid.players = new Set();
    fakeRaid.refreshPoints = () => {};
    for (let i = 0; i < 10; i++) fakeRaid.addPoints(player, 1);
    assert.equal(fakeRaid.points.get("Raider3"), 11, "ten 1-point awards become 11");

    try {
      const ToaState = require("../plugins/minigames/toa/RaidState.TombsOfAmascut");
      const ToaRaid = ToaState.ToaRaid || ToaState.Raid;
      const member = { roomPoints: 0 };
      const fakeToa = Object.create(ToaRaid.prototype);
      fakeToa.members = new Map([[player, member]]);
      for (let i = 0; i < 10; i++) fakeToa.addPoints(player, 5);
      assert.equal(member.roomPoints, 55, "ten 5-point awards become 55");
    } catch (e) {
      if (e instanceof assert.AssertionError) throw e;
    }

    // Without the bond nothing changes
    const plain = makePlayer("Plain");
    const r2 = Object.create(CoxRaid.prototype);
    r2.original = new Set(["Plain"]);
    r2.points = new Map([["Plain", 0]]);
    r2.totalPoints = 0;
    r2.players = new Set();
    r2.refreshPoints = () => {};
    for (let i = 0; i < 10; i++) r2.addPoints(plain, 1);
    assert.equal(r2.points.get("Plain"), 10);
  } finally {
    api.restore();
  }
});

test("audit: full bank tab 0 sends the bond to another bank tab before holding it", () => {
  const api = makeHarness({ [Bonds.SWITCH]: true });
  try {
    Bonds.register(api);
    const player = makePlayer("Tabs", { invCap: 0 });
    const tab0 = makeBank(0);
    const tab1 = makeBank(5);
    player.getBanks = () => [tab0, tab1];
    player.getBank = (i = 0) => [tab0, tab1][i];
    Bonds.deliverBond(player, Bonds.BOND_BY_KEY.get("boss"), "Vorkath");
    assert.equal(tab1.getAmount(50056), 1);
    assert.equal(player.getAttribute(Bonds._test.PENDING_ATTRIBUTE), undefined);
  } finally {
    api.restore();
  }
});
