// Run after build: node --test tests/val-bingo.test.cjs
// Val (MAR-106): Monthly PvM / Slayer / Skilling Bingo mini-game & 5x5 square tile grid UI.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, before } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { World } = require("../dist/game/World");
const { Skill } = require("../dist/game/model/Skill");

const Bingo = require("../plugins/achievements/ValBingo.plugin");

const ROOT = path.resolve(__dirname, "..");
const readConfig = PluginManager.getPluginConfig.bind(PluginManager);

function mockSwitch(t, value) {
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) =>
    key === Bingo._test.SWITCH ? value : readConfig(key, fallback)
  );
}

function makeMockPlayer(username) {
  const messages = [];
  const interfacesOpened = [];
  const stringsSent = new Map();
  const displayStates = new Map();
  const items = new Map();
  const attrs = new Map();
  let currentInterfaceId = -1;

  const sender = {
    sendMessage: (m) => { messages.push(String(m)); return sender; },
    sendSubInterface: (_parent, groupId) => { interfacesOpened.push(groupId); currentInterfaceId = groupId; return sender; },
    sendInterface: (id) => { interfacesOpened.push(id); currentInterfaceId = id; return sender; },
    sendInterfaceRemoval: () => { currentInterfaceId = -1; return sender; },
    sendString: (text, uid) => { stringsSent.set(uid, String(text)); return sender; },
    sendInterfaceDisplayState: (uid, hidden) => { displayStates.set(uid, Boolean(hidden)); return sender; },
    sendConfig: () => sender,
    sendVarbit: () => sender,
  };

  const inventory = {
    getFreeSlots: () => 28,
    containsNumber: (id) => items.has(id),
    addItem: (item) => {
      const id = item.getId();
      const amt = item.getAmount();
      items.set(id, (items.get(id) || 0) + amt);
      return true;
    },
    refreshItems: () => {},
    forceAdd: (_p, item) => {
      const id = item.getId();
      const amt = item.getAmount();
      items.set(id, (items.get(id) || 0) + amt);
    },
  };

  return {
    isPlayer: () => true,
    isRegistered: () => true,
    getUsername: () => username,
    getRights: () => "PLAYER",
    sendMessage: (m) => messages.push(String(m)),
    getPacketSender: () => sender,
    getInventory: () => inventory,
    getAttribute: (k) => attrs.get(k),
    setAttribute: (k, v) => attrs.set(k, v),
    getInterfaceId: () => currentInterfaceId,
    setInterfaceId: (id) => { currentInterfaceId = id; },
    _messages: messages,
    _interfacesOpened: interfacesOpened,
    _strings: stringsSent,
    _hidden: displayStates,
    _items: items,
  };
}

function runCmd(player, raw) {
  const parts = raw.trim().split(/\s+/);
  return PluginManager.emitCommand({
    player,
    raw,
    base: parts[0].toLowerCase(),
    parts,
    handled: false,
  });
}

function withTempState(t, players, initialTimeMs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "val-bingo-test-"));
  const file = path.join(dir, "val-bingo-state.json");
  Bingo._test.setStateFile(file);
  Bingo._test.resetState();
  let now = initialTimeMs;
  Bingo._test.setNow(() => now);
  const origGetPlayers = World.getPlayers;
  World.getPlayers = () => players;
  t.after(() => {
    World.getPlayers = origGetPlayers;
    Bingo._test.setNow(() => Date.now());
    Bingo._test.resetState();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    file,
    advanceMs: (delta) => { now += delta; },
    setTime: (ms) => { now = ms; },
  };
}

before(async () => {
  await CachePipeline.initialize(ROOT);
  PluginManager.loadFromDirectory(path.join(ROOT, "plugins"));
});

test("Val:bingo switch defaults OFF under node --test and official monthly mode alternates FFA (even months) <-> 2v2 (odd months)", (t) => {
  assert.equal(Bingo._test.isEnabled(), false, "OFF by default under node --test");
  assert.equal(Bingo._test.officialModeForMonth("2026-12"), "ffa", "Dec 2026 (month 12, even) = Free-for-All");
  assert.equal(Bingo._test.officialModeForMonth("2027-01"), "2v2", "Jan 2027 (month 1, odd) = 2v2 Teams");
  assert.equal(Bingo._test.officialModeForMonth("2027-02"), "ffa", "Feb 2027 (month 2, even) = Free-for-All");
  assert.equal(Bingo._test.officialModeForMonth("2027-03"), "2v2", "Mar 2027 (month 3, odd) = 2v2 Teams");

  // Mixed board check: 5x5 and 3x3 both contain PvM, Slayer, and Skilling tiles + center FREE
  const board5 = Bingo._test.generateBoard(5, false);
  assert.equal(board5.length, 25);
  assert.equal(board5[12].kind, "free");
  for (const cat of ["pvm", "slayer", "skilling"]) {
    assert.ok(board5.some((tile) => tile.category === cat), "5x5 board has " + cat + " tiles");
  }

  const board3 = Bingo._test.generateBoard(3, true);
  assert.equal(board3.length, 9);
  assert.equal(board3[4].kind, "free");
  for (const cat of ["pvm", "slayer", "skilling"]) {
    assert.ok(board3.some((tile) => tile.category === cat), "3x3 board has " + cat + " tiles");
  }
});

test("Official monthly XP tiles are 1m-3m XP, practice XP tiles stay 250k-750k, and official PvM/Slayer tiles are tougher than practice", () => {
  const pool = Bingo._test.TILE_POOL;
  const xpTiles = pool.filter((t) => t.kind === "skill-xp");
  assert.ok(xpTiles.length >= 14, "pool has the XP tiles");
  for (const t of xpTiles) {
    assert.ok(t.target >= 1_000_000 && t.target <= 3_000_000, t.id + " official XP target " + t.target + " within 1,000,000-3,000,000");
    assert.ok(t.practiceTarget >= 250_000 && t.practiceTarget <= 750_000, t.id + " practice XP target " + t.practiceTarget + " within 250,000-750,000");
    assert.ok(/\d/.test(t.title) && t.title.length <= 16, t.id + " title short for the grid: " + t.title);
  }
  // Generated official 5x5 boards carry the tuned monthly targets
  for (let i = 0; i < 20; i++) {
    for (const tile of Bingo._test.generateBoard(5, false)) {
      if (tile.kind !== "skill-xp") continue;
      assert.ok(tile.target >= 1_000_000 && tile.target <= 3_000_000, "board XP tile " + tile.id + " = " + tile.target);
    }
  }
  const byId = new Map(pool.map((t) => [t.id, t]));
  const tougher = {
    "pvm-boss-15": 40, "pvm-gwd-10": 25, "pvm-zulrah-vorkath-10": 30, "pvm-wildy-10": 25, "pvm-dragons-40": 100,
    "pvm-clog-2": 4, "slayer-tasks-3": 8, "slayer-kills-100": 300, "slayer-superior-1": 3, "slayer-casket-1": 2,
    "slayer-boss-10": 30, "slayer-unique-1": 2, "pvm-gwd-unique": 2,
  };
  for (const [id, want] of Object.entries(tougher)) {
    const t = byId.get(id);
    assert.ok(t, id + " still in pool (stable id for saved boards)");
    assert.equal(t.target, want, id + " official monthly target");
    assert.ok(t.target > t.practiceTarget, id + " monthly tougher than practice");
  }
});

test("Official 2v2 monthly match (odd month Jan 2027): shared team board, real hooks, live UI refresh, 100m split 50m/50m, monthly cap persisted", (t) => {
  mockSwitch(t, true);
  const val = makeMockPlayer("Val");
  const buddy = makeMockPlayer("Buddy");
  const rival1 = makeMockPlayer("Rival1");
  const rival2 = makeMockPlayer("Rival2");
  const env = withTempState(t, [val, buddy, rival1, rival2], Date.UTC(2027, 0, 5, 12, 0, 0)); // 2027-01 (odd -> 2v2)

  // Start monthly lobby -> enforces 2v2 in Jan 2027
  assert.equal(runCmd(val, "bingo start monthly"), true);
  assert.equal(Bingo._test.getState().match.mode, "2v2");
  assert.equal(Bingo._test.getState().match.gridSize, 5);
  assert.equal(Bingo._test.getState().match.isOfficial, true);

  // Join teams & begin
  assert.equal(runCmd(buddy, "bingo join teamA"), true);
  assert.equal(runCmd(rival1, "bingo join teamB"), true);
  assert.equal(runCmd(rival2, "bingo join teamB"), true);
  assert.equal(runCmd(val, "bingo begin"), true);
  assert.equal(Bingo._test.getState().match.status, "active");

  // Deterministic row 0 tiles (slots 0..4) covering PvM, Slayer, and Skilling so we can test all real hooks
  const match = Bingo._test.getState().match;
  match.board[0] = { index: 0, id: "pvm-gwd-unique", category: "pvm", title: "Any GWD Unique", kind: "npc-drop", target: 1 };
  match.board[1] = { index: 1, id: "slayer-tasks-3", category: "slayer", title: "3 Slayer Tasks", kind: "slayer-task", target: 3 };
  match.board[2] = { index: 2, id: "skill-wc-250k", category: "skilling", title: "250k WC XP", kind: "skill-xp", target: 250_000 };
  match.board[3] = { index: 3, id: "pvm-clog-2", category: "pvm", title: "2 C-Log Slots", kind: "clog-slot", target: 2 };
  match.board[4] = { index: 4, id: "slayer-superior-1", category: "slayer", title: "1 Superior Kill", kind: "npc-kill", target: 1 };
  // Keep row 0 tile ids unique: progress is keyed by tile id, so a duplicate of one of these ids elsewhere on the
  // randomly generated board would share (and steal) progress increments and make this test flaky.
  const rowIds = new Set(match.board.slice(0, 5).map((t) => t.id));
  const spare = Bingo._test.TILE_POOL.filter((t) => !match.board.some((b) => b.id === t.id));
  for (let i = 5; i < match.board.length; i++) {
    if (rowIds.has(match.board[i].id)) {
      const rep = spare.shift();
      match.board[i] = { index: i, id: rep.id, category: rep.category, title: rep.title, kind: rep.kind, target: 999_999_999 };
    }
  }

  // Val opens ::bingo -> real 5x5 square tile grid UI opens
  assert.equal(runCmd(val, "bingo"), true);
  assert.ok(val._interfacesOpened.includes(Bingo._test.GROUP_ID), "::bingo opened square grid interface 30031");
  assert.equal(val._hidden.get(Bingo._test.uid(Bingo._test.cellComponent(0, Bingo._test.CELL_OFFSET.OWNED))), true, "Cell 0 green highlight starts hidden");
  assert.equal(val._hidden.get(Bingo._test.uid(Bingo._test.cellComponent(12, Bingo._test.CELL_OFFSET.OWNED))), false, "Center FREE cell green highlight is visible");

  // 1. Val gets Bandos chestplate (11832) via real npc-drops:roll -> stamps slot 0 & live-refreshes Val's open board!
  PluginManager.emitCustomEvent("npc-drops:roll", { player: val, npcId: 2215, drops: [{ itemId: 11832, amount: 1 }] });
  assert.ok(match.teams.teamA.stamped.includes(0), "Team A stamped slot 0 (GWD Unique)");
  assert.equal(val._hidden.get(Bingo._test.uid(Bingo._test.cellComponent(0, Bingo._test.CELL_OFFSET.OWNED))), false, "Live UI refresh unhid green highlight on slot 0!");

  // 2. Buddy (2v2 teammate!) completes 3 Slayer tasks via real slayer:task-completed -> stamps slot 1 on SHARED Team A board!
  for (let i = 0; i < 3; i++) PluginManager.emitCustomEvent("slayer:task-completed", { player: buddy, master: 1 });
  assert.ok(match.teams.teamA.stamped.includes(1), "Teammate Buddy stamped slot 1 on shared Team A board");
  assert.equal(val._hidden.get(Bingo._test.uid(Bingo._test.cellComponent(1, Bingo._test.CELL_OFFSET.OWNED))), false, "Val's open board live-updated from Buddy's stamp!");

  // 3. Buddy gains 250k Woodcutting XP via real PluginManager.emitExperienceGained -> stamps slot 2!
  PluginManager.emitExperienceGained({ player: buddy, skill: Skill.WOODCUTTING, experience: 250_000 });
  assert.ok(match.teams.teamA.stamped.includes(2), "Woodcutting XP stamped slot 2 via real emitExperienceGained");

  // 4. Val unlocks 2 Collection Log slots via real collection-log:slot-filled -> stamps slot 3!
  PluginManager.emitCustomEvent("collection-log:slot-filled", { player: val, itemId: 11832 });
  PluginManager.emitCustomEvent("collection-log:slot-filled", { player: val, itemId: 11834 });
  assert.ok(match.teams.teamA.stamped.includes(3), "Collection Log unlocks stamped slot 3");

  // 5. Buddy kills a Superior Slayer monster (Marble gargoyle) via real PluginManager.emitNpcDeath -> completes row 0 BINGO!
  PluginManager.emitNpcDeath({ killer: buddy, npc: { getName: () => "Marble gargoyle" }, npcName: "Marble gargoyle" });
  assert.equal(match.status, "finished", "Row 0 5-in-a-row finished the match!");
  assert.equal(match.winnerTeamId, "teamA");
  assert.equal(val._items.get(995), 50_000_000, "Val received 50,000,000 gp (half of 100m game-spawned prize)");
  assert.equal(buddy._items.get(995), 50_000_000, "Buddy received 50,000,000 gp (half of 100m game-spawned prize)");
  assert.equal(rival1._items.get(995) ?? 0, 0, "Losing team received 0 gp");

  // Reload state from disk to verify persistence of monthly cap
  Bingo._test.resetState();
  Bingo._test.loadState();
  assert.ok(Bingo._test.getState().paidMonths["2027-01"], "2027-01 monthly payout persisted to disk");
  Bingo._test.getState().match = null;

  // Attempt a second monthly match in 2027-01 -> blocked!
  assert.equal(runCmd(val, "bingo start monthly"), true);
  assert.equal(Bingo._test.getState().match, null, "Second monthly match in same calendar month refused");
  assert.ok(val._messages.some((m) => m.includes("already awarded")), "Tells player monthly prize was already awarded");

  // Casual 3x3 practice match works anytime even after monthly cap is hit, and spawns 0 GP!
  assert.equal(runCmd(val, "bingo start 1v1 practice"), true);
  const pMatch = Bingo._test.getState().match;
  assert.equal(pMatch.isOfficial, false);
  assert.equal(pMatch.gridSize, 3);
  assert.equal(runCmd(rival1, "bingo join"), true);
  assert.equal(runCmd(val, "bingo begin"), true);

  // Verify 3x3 UI hides outer cells (e.g. slot 0) and shows center 3x3 cells (e.g. slot 6 = row 1 col 1)
  assert.equal(runCmd(val, "bingo"), true);
  assert.equal(val._hidden.get(Bingo._test.uid(Bingo._test.cellComponent(0, Bingo._test.CELL_OFFSET.BG))), true, "Outer cell 0 hidden in 3x3 practice");
  assert.equal(val._hidden.get(Bingo._test.uid(Bingo._test.cellComponent(6, Bingo._test.CELL_OFFSET.BG))), false, "Inner 3x3 cell visible in practice");

  // Complete row 0 of 3x3 practice (indices 0, 1, 2) -> wins with 0 GP spawned
  pMatch.board[0] = { index: 0, id: "slayer-tasks-3", category: "slayer", title: "1 Task", kind: "slayer-task", target: 1 };
  pMatch.board[1] = { index: 1, id: "pvm-clog-2", category: "pvm", title: "1 C-Log", kind: "clog-slot", target: 1 };
  pMatch.board[2] = { index: 2, id: "slayer-superior-1", category: "slayer", title: "1 Superior", kind: "npc-kill", target: 1 };
  const gpBefore = val._items.get(995);
  PluginManager.emitCustomEvent("slayer:task-completed", { player: val, master: 1 });
  PluginManager.emitCustomEvent("collection-log:slot-filled", { player: val, itemId: 4151 });
  PluginManager.emitNpcDeath({ killer: val, npc: { getName: () => "Night beast" }, npcName: "Night beast" });
  assert.equal(pMatch.status, "finished", "Practice 3x3 finished on 3-in-a-row");
  assert.equal(val._items.get(995), gpBefore, "Practice match spawns 0 GP");
});

test("Official FFA monthly match (even month Dec 2026): timer expiry awards full 100m gp to leader with most tiles", (t) => {
  mockSwitch(t, true);
  const val = makeMockPlayer("Val");
  const friend = makeMockPlayer("Friend");
  const env = withTempState(t, [val, friend], Date.UTC(2026, 11, 17, 18, 0, 0)); // 2026-12 (even -> FFA)

  assert.equal(runCmd(val, "bingo start monthly"), true);
  assert.equal(Bingo._test.getState().match.mode, "ffa", "Dec 2026 enforces Free-for-All");
  assert.equal(runCmd(friend, "bingo join"), true);
  assert.equal(runCmd(val, "bingo begin"), true);

  // Give Val 1 extra tile over Friend via real slayer:on-task-kill
  const match = Bingo._test.getState().match;
  match.board[0] = { index: 0, id: "slayer-kills-100", category: "slayer", title: "1 Task Kill", kind: "slayer-kill", target: 1 };
  PluginManager.emitCustomEvent("slayer:on-task-kill", { player: val, npcName: "Abyssal demon" });
  assert.ok(match.teams.val.stamped.includes(0));

  // Advance timer past 7 days -> timer expiry crowns Val with full 100m gp!
  env.advanceMs(Bingo._test.MONTHLY_DURATION_MS + 1000);
  assert.equal(Bingo._test.checkExpiry(), true);
  assert.equal(match.status, "finished");
  assert.equal(match.winnerTeamId, "val");
  assert.equal(val._items.get(995), 100_000_000, "FFA winner received full 100,000,000 gp game-spawned prize");
  assert.equal(friend._items.get(995) ?? 0, 0);
});
