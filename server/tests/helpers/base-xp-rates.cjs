// Val's world sets XP rates per mode (XpRates: 60x combat, 15x skilling, 10x after 99). Tests that
// check content's own base XP (OSRS's amounts, as the Wiki and captures give them), or whose recorded
// flow assumes base XP (no extra level-ups), pin every XpRates rate to 1 here and keep every other
// world setting as configured. The rates themselves are tested in val-xp-rates.test.cjs.
// Require this before PluginManager reads plugin config (before PluginManager.loadFromDirectory).
const WorldDefinition = require("../../dist/game/definition/WorldDefinition");

const KEYS = [
  "normal", "realism", "ironman", "hardcore", "ultimate", "group",
].flatMap((mode) => [`XpRates:${mode}Combat`, `XpRates:${mode}Skilling`])
  .concat(["XpRates:combatPost99", "XpRates:skillingPost99"]);

const pinned = Object.fromEntries(KEYS.map((key) => [key, 1]));
const readWorldConfig = WorldDefinition.readWorldConfig;
// Only the server's own world file is pinned: a test reading a fixture world from another directory
// gets that file exactly as written.
const serverRoot = process.cwd();
if (!readWorldConfig.__baseXpRates) {
  WorldDefinition.readWorldConfig = function readWorldConfigWithBaseXpRates(...args) {
    const config = readWorldConfig(...args);
    if (process.cwd() !== serverRoot) return config;
    const plugins = config.plugins ?? {};
    const scoped = plugins.XpRates;
    return {
      ...config,
      pluginConfig: { ...(config.pluginConfig ?? {}), ...pinned },
      plugins: scoped && typeof scoped === "object"
        ? { ...plugins, XpRates: Object.fromEntries(Object.keys(scoped).map((k) => [k, 1])) }
        : plugins,
    };
  };
  WorldDefinition.readWorldConfig.__baseXpRates = true;
}

// For a test that must first see the world file as written (it compares readWorldConfig to the file),
// pin the rates afterwards in PluginManager's loaded plugin config instead.
module.exports.pinLoadedPluginConfig = function pinLoadedPluginConfig(PluginManager) {
  PluginManager.getPluginConfig("XpRates:normalCombat");
  Object.assign(PluginManager.pluginConfigCache, pinned);
};
