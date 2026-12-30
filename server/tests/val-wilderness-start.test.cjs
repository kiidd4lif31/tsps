"use strict";

require("./helpers/isolated-plugin-runtime.cjs")("val-wilderness-start");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { before, after, test } = require("node:test");

const ROOT = path.resolve(__dirname, "..");
const req = (f) => require(path.join(ROOT, f));
req("dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = req("dist/game/cache/CachePipeline");
const { PluginManager: PM } = req("dist/plugins/PluginManager");
const { Player } = req("dist/game/entity/impl/player/Player");
const { PlayerSession } = req("dist/net/PlayerSession");
const { Wilderness } = req("dist/game/content/wilderness/Wilderness");
const Start = req("plugins/areas/ValWildernessStart.plugin");
const Rules = req("plugins/areas/Wilderness.plugin");

let config = {};
let login;
const tasks = [];
let core;

function register() {
  Start.register({
    core,
    getPluginConfig: (key, fallback) => (key in config ? config[key] : fallback),
    onPlayerLogin: (fn) => { login = fn; },
    getTaskManager: () => ({ submit: (task) => tasks.push(task) }),
  });
}

let next = 9900;
function player(name, x, y, level = 3) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(next++);
  p.setUsername(name);
  p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(x, y, 0));
  p.setWildernessLevel(Wilderness.levelAt(x, y));
  p.getSkillManager().getCombatLevel = () => level;
  p.configs = [];
  const sender = p.getPacketSender();
  sender.sendConfig = (id, value) => { p.configs.push([id, value]); return sender; };
  sender.sendMessage = () => sender;
  return p;
}

before(async () => {
  await CachePipeline.initialize(ROOT);
  core = PM.getCoreApi();
});
after(() => Wilderness.setLevelOffset(0));

test("Wilderness starts at 7 only with Val's switch; attack and teleport rules follow it", () => {
  config = { "Val:wildernessStartsAt7": false };
  register();
  assert.equal(Wilderness.getLevelOffset(), 0);
  assert.equal(Wilderness.levelAt(3090, 3525), 1);
  assert.equal(Rules.canAttackByWildernessLevel(player("wilda", 3090, 3525, 120), player("wildb", 3091, 3525, 126)), false);
  const off = player("wildoff", 3090, 3502);
  login({ player: off });
  assert.deepEqual(off.configs, [[6249, 0]]);

  config = { "Val:wildernessStartsAt7": true };
  register();
  assert.equal(Wilderness.getLevelOffset(), 6);
  assert.equal(Wilderness.levelAt(3090, 3519), 0);
  assert.equal(Wilderness.levelAt(3222, 3218), 0);
  assert.equal(Wilderness.levelAt(3090, 3520), 7);
  assert.equal(Wilderness.levelAt(3090, 3525), 7);
  assert.equal(Wilderness.levelAt(3090, 9920), 7);
  assert.equal(Rules.canAttackByWildernessLevel(player("wildc", 3090, 3525, 120), player("wildd", 3091, 3525, 126)), true);
  assert.equal(Rules.canAttackByWildernessLevel(player("wilde", 3090, 3525, 118), player("wildf", 3091, 3525, 126)), false);
  assert.equal(Rules.canAttackByWildernessLevel(player("wildg", 3090, 3525, 126), player("wildh", 3091, 3624, 118)), false);

  Wilderness.setLevelSource("test-cave", (x, y) => (x === 3000 && y === 10000 ? 31 : null));
  assert.equal(Wilderness.levelAt(3000, 10000), 37);
  Wilderness.setLevelSource("test-cave", () => null);

  const check = (y, limit) => {
    const p = player("wildtp" + next, 3090, y);
    return req("dist/game/model/teleportation/TeleportHandler").TeleportHandler.playerReqs(p, limit);
  };
  assert.equal(check(3631, 20), true);
  assert.equal(check(3632, 20), false);
  assert.equal(check(3711, 30), true);
  assert.equal(check(3712, 30), false);

  const on = player("wildon", 3090, 3502);
  login({ player: on });
  tasks.at(-1).execute();
  assert.deepEqual(on.configs, [[6249, 1], [6249, 1]]);

  config = {};
  register();
  assert.equal(Wilderness.getLevelOffset(), process.env.NODE_TEST_CONTEXT === undefined ? 6 : 0);
});

test("browser client adjusts the cached Wilderness script without changing zero levels", () => {
  const ts = req("node_modules/typescript");
  const load = (file, imports = {}) => {
    const source = fs.readFileSync(path.join(ROOT, "..", file), "utf8");
    const out = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
    const m = { exports: {} };
    vm.runInNewContext(out, { module: m, exports: m.exports, require: (n) => imports[n], Int32Array, BigInt64Array, Map, Math });
    return m.exports;
  };
  const opcodes = load("client/rs/cs2/Opcodes.ts");
  const O = opcodes.Opcodes;
  const patch = load("client/rs/cs2/wildernessLevelOffset.ts", { "./Opcodes": opcodes });
  const { CacheIndexDat2 } = req("dist/game/cache/codec/rs/cache/CacheIndex");
  const f = CacheIndexDat2.fromStore(12, CachePipeline.getStore()).getFileSmart(384);
  const b = Buffer.from(f.data.buffer, f.data.byteOffset, f.data.byteLength);
  const end = b.length - 2 - b.readUInt16BE(b.length - 2) - 16;
  const script = { id: 384, instructions: [], intOperands: [], stringOperands: [], longOperands: [], switches: null };
  for (let o = b.indexOf(0) + 1; o < end;) {
    const op = b.readUInt16BE(o); o += 2;
    let arg = 0;
    if (op === 3) o = b.indexOf(0, o) + 1;
    else if (op === 61) o += 8;
    else if ([21, 38, 39, 62, 63].includes(op) || op >= 100) { arg = b.readUInt8(o); o++; }
    else { arg = b.readInt32BE(o); o += 4; }
    script.instructions.push(op); script.intOperands.push(arg); script.stringOperands.push(null); script.longOperands.push(0n);
  }
  patch.applyWildernessLevelOffset(script);
  assert.equal(script.instructions.length, 167);
  patch.applyWildernessLevelOffset(script);
  assert.equal(script.instructions.length, 167, "patch is not applied twice");

  const result = (level, enabled) => {
    const stack = [level];
    for (let pc = 156; pc < script.instructions.length;) {
      const op = script.instructions[pc++], arg = script.intOperands[pc - 1];
      if (op === O.ILOAD) stack.push(level);
      else if (op === O.ICONST) stack.push(arg);
      else if (op === O.GET_VARP) { assert.equal(arg, 6249); stack.push(enabled ? 1 : 0); }
      else if (op === O.IF_ICMPLE || op === O.IF_ICMPEQ) {
        const y = stack.pop(), x = stack.pop();
        if (op === O.IF_ICMPLE ? x <= y : x === y) pc += arg;
      } else if (op === O.ADD) { const y = stack.pop(); stack.push(stack.pop() + y); }
      else if (op === O.RETURN) { assert.equal(stack.length, 1); return stack[0]; }
      else throw new Error("unexpected opcode " + op);
    }
    throw new Error("no return");
  };
  for (const level of [0, 1, 2, 20, 30, 56]) {
    assert.equal(result(level, false), level);
    assert.equal(result(level, true), level > 0 ? level + 6 : 0);
  }
  const lines = load("client/game/plugins/multilines/multiLines.ts", {});
  assert.equal(lines.wildernessLineY(20), 3672);
  assert.equal(lines.wildernessLineY(20, 6), 3624);
  assert.equal(lines.wildernessLineY(30, 6), 3704);
});
