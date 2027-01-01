"use strict";

require("./helpers/isolated-plugin-runtime.cjs")("val-practice-bot-vs-bot");
const path = require("node:path");
const { test } = require("node:test");

const ROOT = path.resolve(__dirname, "..");
const req = (f) => require(path.join(ROOT, f));
const TIERS = {
  easy: { profile: "novice", kit: "initiate_dscim_dds" },
  medium: { profile: "standard", kit: "mid_tank_whip_ags" },
  hard: { profile: "veteran", kit: "tribrid_main" },
  elite: { profile: "elite", kit: "elite_nh_ags" },
};

async function boot() {
  delete process.env.DISABLE_PLAYER_BOTS;
  req("dist/Server").Server.installProductionPathResolver();
  const { CachePipeline } = req("dist/game/cache/CachePipeline");
  const { PluginManager: PM } = req("dist/plugins/PluginManager");
  const { RegionManager } = req("dist/game/collision/RegionManager");
  PM.pluginConfigCache = { "Val:edgevillePracticeRing": true, "Val:practiceBotUpgrades": true };
  for (const k of ["log", "info", "warn"]) console[k] = () => {};
  await CachePipeline.initialize(ROOT);
  PM.loadFromDirectory(path.join(ROOT, "plugins"));
  RegionManager.init();
  for (const dx of [-128, -64, 0, 64, 128]) for (const dy of [-128, -64, 0, 64, 128]) RegionManager.loadMapFiles(3090 + dx, 3520 + dy);
  PM.emitServerStartup({});
  return PM;
}

test("practice bots spar: tier ladder win rates", async () => {
  const PM = await boot();
  const core = PM.getCoreApi(); const { World, Location, GroundItemManager } = core;
  const Ring = req("plugins/world/ValEdgevillePracticeRing.plugin");
  const Host = req("plugins/bots/Host.Bots");
  const step = async (n) => { for (let t = 0; t < n; t++) { World.process(); await new Promise((r) => setImmediate(r)); } };
  const find = (name) => [...World.getPlayers()].find((p) => p && p.getUsername() === name);
  const bounds = { id: "edgeville_practice_ring", minX: 3077, maxX: 3081, minY: 3489, maxY: 3496, z: 0 };
  const N = Number(process.env.SPAR_N ?? 12);
  const pairs = (process.env.SPAR_PAIRS ?? "elite:medium,medium:easy,hard:medium,elite:easy").split(",");
  const summary = {};
  for (const pair of pairs) {
    const [ta, tb] = pair.split(":");
    let winsA = 0, winsB = 0, draws = 0;
    const stats = { mageA: 0, specA: 0, mageB: 0, specB: 0 };
    for (let g = 0; g < N; g++) {
      const names = [];
      const bots = [];
      for (const [i, tier] of [ta, tb].entries()) {
        const ev = { action: "deploy", script: "pvp_fighter", params: { profile: TIERS[tier].profile, kit: TIERS[tier].kit, hotspot: "roaming", until: "forever" }, count: 1, location: i === 0 ? { x: 3079, y: 3490, z: 0 } : { x: 3079, y: 3495, z: 0 }, prefix: "Practice_" + tier + "_", source: "practice-ring" };
        PM.emitCustomEvent("bots:control", ev);
        names.push(ev.result.spawned[0]);
      }
      await step(3);
      for (const n of names) bots.push(find(n));
      Ring._test.setSparPair(names[0], names[1]);
      const sync = () => {
        for (const [i, n] of names.entries()) {
          const state = Host.entryOf(n)?.state;
          if (!state?.pvp) continue;
          const opp = bots[1 - i];
          state.mode = "pvp";
          state.pvp.targetUsername = names[1 - i];
          try { const { handleOf } = req("plugins/player-sdk/Handles.PlayerSdk"); state.pvp.targetPlayer = handleOf(opp); } catch {}
          state.pvp.phase = "combat";
          state.pvp.retreat = null;
          state.pvp.endsAt = Math.max(Number(state.pvp.endsAt ?? 0), Date.now() + 600000);
          state.roaming = state.roaming ?? {};
          state.roaming.roamBounds = bounds;
        }
      };
      let winner = null;
      const minHp = [999, 999];
      const foodCount = (b) => b.getInventory().getItems().filter((i) => i && [385, 3144, 13441, 6685, 6687, 6689, 6691].includes(i.getId())).length;
      let prevFood = bots.map(foodCount);
      const respawned = [false, false];
      for (let t = 0; t < Number(process.env.SPAR_TICKS ?? 700) && !winner; t++) {
        sync();
        await step(1);
        if (process.env.SPAR_TRACE && t % 10 === 0) {
          const info = bots.map((b, i) => { const pvp = Host.entryOf(names[i])?.state?.pvp ?? {}; const w = b.getEquipment().getItems()[3]?.getId?.(); return b.getHitpoints() + " hp w=" + w + " mage=" + (pvp.practiceMageSwaps ?? 0) + " spec=" + (pvp.practiceFreezeSpecs ?? 0) + " inv=" + b.getUsername() + ":" + b.getInventory().getItems().filter((i) => i && [385, 3144, 13441, 6685, 6687, 6689, 6691, 3024, 3026, 3028, 3030].includes(i.getId())).map((i) => i.getId()).join("."); });
          process.stdout.write("  t" + t + " " + info.join(" | ") + "\n");
        }
        const hp = bots.map((b) => b.getHitpoints());
        for (let i = 0; i < 2; i++) minHp[i] = Math.min(minHp[i], hp[i]);
        const food = bots.map(foodCount);
        for (let i = 0; i < 2; i++) if (food[i] >= prevFood[i] + 6) respawned[i] = true;
        prevFood = food;
        if (!winner && (respawned[0] || respawned[1])) {
          winner = respawned[0] && respawned[1] ? "draw" : respawned[0] ? "b" : "a";
          process.stdout.write("  first-death respawn detected t" + t + " " + JSON.stringify(respawned) + "\n");
        }
        const applied = names.map((n) => Host.entryOf(n)?.state?.pvp?.practiceKitApplied === true);
        if (t > 5 && (!applied[0] || !applied[1])) process.stdout.write("  RESET t" + t + " applied=" + applied + " hp=" + hp + "\n");
        if (process.env.SPAR_TRACE && t % 4 === 0) process.stdout.write("  t" + t + " " + bots.map((b, i) => { const pvp = Host.entryOf(names[i])?.state?.pvp ?? {}; return b.getHitpoints() + " w=" + b.getEquipment().getItems()[3]?.getId?.() + " spec=" + (pvp.practiceFreezeSpecs ?? 0) + " en=" + b.getSpecialPercentage?.() + " frozen=" + b.getTimers().has(core.TimerKey.FREEZE) + " pos=" + b.getLocation().getX() + "," + b.getLocation().getY(); }).join(" | ") + "\n");
        if (hp[0] <= 0 && hp[1] <= 0) winner = "draw";
        else if (hp[1] <= 0) winner = "a";
        else if (hp[0] <= 0) winner = "b";
      }
      for (const [i, n] of names.entries()) {
        const pvp = Host.entryOf(n)?.state?.pvp ?? {};
        stats[i === 0 ? "mageA" : "mageB"] += Number(pvp.practiceMageSwaps ?? 0);
        stats[i === 0 ? "specA" : "specB"] += Number(pvp.practiceFreezeSpecs ?? 0);
      }
      if (winner === "a") winsA++; else if (winner === "b") winsB++; else draws++;
      let drops = 0;
      try { drops = GroundItemManager.getGroundItems?.()?.length ?? 0; } catch {}
      process.stdout.write("SPAR " + pair + " game " + g + " winner=" + winner + " hp=" + bots.map((b) => b.getHitpoints()).join("/") + " drops=" + drops + " minHp=" + minHp.join("/") + "\n");
      Ring._test.setSparPair(null, null);
      for (const n of names) PM.emitCustomEvent("bots:control", { action: "remove", username: n });
      await step(4);
    }
    summary[pair] = { winsA, winsB, draws, ...stats };
    process.stdout.write("SPARRESULT " + pair + " " + JSON.stringify(summary[pair]) + "\n");
  }
});
