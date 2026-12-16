/**
 * Daily login rewards (Val): the first login of each UTC calendar day pays coins by streak day:
 * day 1 100k, 2 150k, 3 200k, 4 300k, 5 400k, 6 500k, and 1m on day 7 and every day after.
 * Logging in again the next UTC day continues the streak; missing a whole day resets it to day 1.
 * The state ({ lastDay, streak }) is a persisted player attribute, so it lives in the player save.
 * Ironmen get the coins too, like boss coin drops (which pay ironmen the same as anyone).
 * Coins go to the inventory, then the bank, then the ground at the player's feet.
 */
const COINS = 995;
const ATTRIBUTE = "daily-login-rewards:state";
const ENABLED_CONFIG = "DailyLoginRewards:enabled";
const REWARDS = [50000, 100000, 150000, 200000, 300000, 400000, 500000];

let api = null;
let now = () => Date.now();

const enabled = () => api?.getPluginConfig?.(ENABLED_CONFIG, true) !== false;
const utcDay = (ms) => Math.floor(ms / 86400000);
const rewardFor = (streak) => REWARDS[Math.min(Math.max(1, streak), REWARDS.length) - 1];
const format = (n) => n.toLocaleString("en-US");

/** Next streak for a login on `today`, given the saved state. Null if already claimed today. */
function nextStreak(state, today) {
  const lastDay = Number(state?.lastDay);
  const streak = Math.max(0, Math.floor(Number(state?.streak) || 0));
  if (Number.isFinite(lastDay) && lastDay === today) return null;
  if (Number.isFinite(lastDay) && lastDay === today - 1 && streak > 0) return streak + 1;
  return 1;
}

function banksOf(player) {
  try {
    const banks = player.getBanks?.() ?? (player.getBank ? [player.getBank(0)] : []);
    return (banks ?? []).filter(Boolean);
  } catch {
    return [];
  }
}

/** Gives coins to the inventory, else a bank tab, else the ground. Returns where they went. */
function giveCoins(player, amount) {
  const inv = player.getInventory?.();
  const before = inv?.getAmount?.(COINS) ?? 0;
  inv?.adds?.(COINS, amount);
  let left = amount - Math.max(0, (inv?.getAmount?.(COINS) ?? 0) - before);
  if (left <= 0) return "inventory";
  for (const bank of banksOf(player)) {
    const had = bank.getAmount?.(COINS) ?? 0;
    bank.adds?.(COINS, left);
    left -= Math.max(0, (bank.getAmount?.(COINS) ?? 0) - had);
    if (left <= 0) return "bank";
  }
  try {
    const Item = api?.core?.Item;
    if (Item && player.getLocation?.() && left > 0) {
      api.core.ItemOnGroundManager.registerLocation(player, new Item(COINS, left), player.getLocation());
      return "ground";
    }
  } catch {
    // fall through
  }
  return "none";
}

function claim(player) {
  if (!enabled() || !player) return null;
  const today = utcDay(now());
  const state = player.getAttribute?.(ATTRIBUTE);
  const streak = nextStreak(state, today);
  if (streak === null) return null;
  player.setAttribute?.(ATTRIBUTE, { lastDay: today, streak });
  const amount = rewardFor(streak);
  const where = giveCoins(player, amount);
  const place = where === "bank" ? " They went to your bank." : where === "ground" ? " They are on the ground at your feet." : "";
  player.sendMessage?.(`<col=ef1020>Daily login reward: ${format(amount)} coins (day ${streak} streak).</col>${place}`);
  return { streak, amount, where };
}

function login({ player } = {}) {
  try {
    claim(player);
  } catch (error) {
    console.error("[DailyLoginRewards] claim failed", error);
  }
}

module.exports = {
  name: "DailyLoginRewards",
  description: "Pays coins on the first login of each UTC day, growing with the daily login streak (50k on day 1 up to 500k from day 7).",
  config: {
    [ENABLED_CONFIG]: {
      type: "boolean", label: "Daily login rewards", default: true,
      help: "First login each UTC day pays coins by streak day: 50k, 100k, 150k, 200k, 300k, 400k, then 500k from day 7.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    api.persistAttribute?.(ATTRIBUTE, undefined);
    api.onPlayerLogin(login);
  },
  _test: { init: (a) => { api = a; }, setNow: (fn) => { now = fn; }, claim, login, nextStreak, rewardFor, utcDay, ATTRIBUTE, REWARDS },
};
