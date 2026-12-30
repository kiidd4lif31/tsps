"use strict";

/**
 * Shared casino currency, escrow, and full-inventory-safe payout helper for Kirk Scape Gamba Update.
 *
 * - Accepts Coins (995) and Platinum tokens (13204, 1,000 GP each).
 * - Strictly enforces 500,000 GP min / 1,000,000,000 GP max per bet.
 * - Payouts never overflow 32-bit signed int (2,147,483,647): large wins automatically pay in Platinum tokens.
 * - Full-inventory safe: if inventory cannot hold the payout, overflows to Bank; if Bank is unavailable or full,
 *   holds safely in player attribute "val:casinoPendingGp" claimable via ::casino claim.
 */

const COINS = 995;
const PLATINUM_TOKEN = 13204;
const GP_PER_TOKEN = 1000;
const MAX_STACK = 2_147_483_647;

const MIN_BET = 500_000;
const MAX_BET = 1_000_000_000;
const PENDING_ATTR = "val:casinoPendingGp";

// Fallback store for mock players without persistent attributes
const pendingFallback = new Map(); // playerKey -> gp

function fmtGp(n) {
  const v = Math.floor(Number(n) || 0);
  if (v >= 1_000_000_000) return (v / 1_000_000_000).toFixed(v % 1_000_000_000 === 0 ? 0 : 2) + "B";
  if (v >= 1_000_000) return (v / 1_000_000).toFixed(v % 1_000_000 === 0 ? 0 : 2) + "M";
  if (v >= 1_000) return (v / 1_000).toFixed(v % 1_000 === 0 ? 0 : 1) + "K";
  return v.toLocaleString("en-US");
}

function playerKey(player) {
  const name = player?.getUsername?.() ?? player?.getName?.();
  if (name) return String(name).toLowerCase();
  return player;
}

function getPendingGp(player) {
  if (!player) return 0;
  if (typeof player.getAttribute === "function") {
    const v = Number(player.getAttribute(PENDING_ATTR));
    if (Number.isFinite(v) && v > 0) return Math.floor(v);
  }
  const key = playerKey(player);
  return Math.max(0, Math.floor(Number(pendingFallback.get(key)) || 0));
}

function setPendingGp(player, amount) {
  const clean = Math.max(0, Math.floor(Number(amount) || 0));
  if (typeof player?.setAttribute === "function") {
    player.setAttribute(PENDING_ATTR, clean);
  }
  const key = playerKey(player);
  if (clean > 0) pendingFallback.set(key, clean);
  else pendingFallback.delete(key);
}

function addPendingGp(player, amount) {
  const add = Math.max(0, Math.floor(Number(amount) || 0));
  if (add <= 0) return getPendingGp(player);
  const next = getPendingGp(player) + add;
  setPendingGp(player, next);
  return next;
}

function getFreeSlots(inv) {
  if (typeof inv?.getFreeSlots === "function") return inv.getFreeSlots();
  return 28;
}

function addItemToInv(inv, id, amount) {
  if (!inv || !(amount > 0)) return false;
  if (typeof inv.adds === "function") {
    inv.adds(id, amount);
    return true;
  }
  return false;
}

function canFitItemInInv(inv, id, amount) {
  if (!inv || !(amount > 0)) return false;
  const cur = Math.max(0, Math.floor(Number(inv.getAmount?.(id)) || 0));
  if (cur + amount > MAX_STACK) return false;
  if (cur > 0) return true;
  return getFreeSlots(inv) >= 1;
}

function getBalance(player) {
  const inv = player?.getInventory?.();
  if (!inv) return { coins: 0, platinum: 0, totalGp: 0, pendingGp: getPendingGp(player) };
  const coins = Math.max(0, Math.floor(Number(inv.getAmount?.(COINS)) || 0));
  const platinum = Math.max(0, Math.floor(Number(inv.getAmount?.(PLATINUM_TOKEN)) || 0));
  return {
    coins,
    platinum,
    totalGp: coins + platinum * GP_PER_TOKEN,
    pendingGp: getPendingGp(player),
  };
}

function validateBet(rawBet, { min = MIN_BET, max = MAX_BET } = {}) {
  const bet = Math.floor(Number(rawBet));
  if (!Number.isSafeInteger(bet) || bet !== Number(rawBet) || bet <= 0) {
    return { ok: false, error: "Invalid bet amount." };
  }
  if (bet < min) {
    return { ok: false, error: `Minimum bet is ${min.toLocaleString("en-US")} GP (${fmtGp(min)}).` };
  }
  if (bet > max) {
    return { ok: false, error: `Maximum bet is ${max.toLocaleString("en-US")} GP (${fmtGp(max)}).` };
  }
  return { ok: true, bet };
}

function deductBet(player, amount, { allowFullInv = true } = {}) {
  const inv = player?.getInventory?.();
  if (!inv) return { ok: false, error: "Inventory unavailable." };
  const amt = Math.floor(Number(amount));
  if (!Number.isSafeInteger(amt) || amt <= 0) return { ok: false, error: "Invalid bet amount." };

  const bal = getBalance(player);
  if (bal.totalGp < amt) {
    return {
      ok: false,
      error: `Insufficient funds. You need ${amt.toLocaleString("en-US")} GP (you have ${bal.totalGp.toLocaleString("en-US")} GP).`,
    };
  }

  const coinsToTake = Math.min(bal.coins, amt);
  const remaining = amt - coinsToTake;
  const tokensToTake = remaining > 0 ? Math.ceil(remaining / GP_PER_TOKEN) : 0;
  const changeCoins = tokensToTake * GP_PER_TOKEN - remaining;

  if (tokensToTake > bal.platinum) {
    return { ok: false, error: "Insufficient funds." };
  }

  // If we need to give coin change and player will have 0 coins after deduction, check slot room
  const coinsAfterTake = bal.coins - coinsToTake;
  const platAfterTake = bal.platinum - tokensToTake;
  const freeAfterTake = getFreeSlots(inv)
    + (coinsToTake > 0 && coinsAfterTake === 0 ? 1 : 0)
    + (tokensToTake > 0 && platAfterTake === 0 ? 1 : 0);

  if (changeCoins > 0 && coinsAfterTake === 0 && freeAfterTake < 1) {
    if (!allowFullInv) {
      return { ok: false, error: "Free one inventory slot for change before betting." };
    }
    // We can still deduct cleanly and put changeCoins into bank/pending if needed
  }

  if (coinsToTake > 0) inv.delete(COINS, coinsToTake);
  if (tokensToTake > 0) inv.delete(PLATINUM_TOKEN, tokensToTake);
  if (changeCoins > 0) {
    if (canFitItemInInv(inv, COINS, changeCoins)) {
      addItemToInv(inv, COINS, changeCoins);
    } else {
      payoutGpSafe(player, changeCoins);
    }
  }

  return { ok: true, coinsTaken: coinsToTake, tokensTaken: tokensToTake, changeCoins };
}

function tryDepositToBank(player, itemId, amount) {
  if (!player || !(amount > 0)) return false;
  try {
    let bank = null;
    if (typeof player.getBank === "function") {
      // Check existing tab first if getBanks() exists
      const banks = typeof player.getBanks === "function" ? player.getBanks() : null;
      if (Array.isArray(banks)) {
        for (const b of banks) {
          if (b && typeof b.contains === "function" && b.contains(itemId)) {
            bank = b;
            break;
          }
        }
      }
      if (!bank) bank = player.getBank(0);
    }
    if (!bank) return false;
    const cur = Math.max(0, Math.floor(Number(bank.getAmount?.(itemId)) || 0));
    if (cur + amount > MAX_STACK) return false;
    const free = typeof bank.getFreeSlots === "function" ? bank.getFreeSlots() : 100;
    if (cur === 0 && free < 1) return false;
    if (typeof bank.adds === "function") {
      bank.adds(itemId, amount);
      return true;
    }
    if (typeof bank.add === "function") {
      let ItemCtor = null;
      try { ItemCtor = require("../../../dist/game/model/Item").Item; } catch {}
      if (ItemCtor) {
        bank.add(new ItemCtor(itemId, amount), false);
        return true;
      }
    }
  } catch {
    // Bank unavailable on mock player
  }
  return false;
}

/**
 * Pays out GP safely:
 * 1) Inventory Coins (if <= MAX_STACK and fits)
 * 2) Inventory Platinum tokens + remainder Coins (if fits without overflow)
 * 3) Bank (Platinum tokens + remainder Coins) if inventory is full
 * 4) Persistent pending claim vault (::casino claim) if both inventory and bank cannot hold it
 */
function payoutGpSafe(player, amount) {
  const gp = Math.floor(Number(amount) || 0);
  if (gp <= 0) {
    return { coinsAdded: 0, platinumAdded: 0, bankedGp: 0, pendingGp: 0, totalGp: 0, destination: "none" };
  }

  const inv = player?.getInventory?.();
  if (inv) {
    const curCoins = Math.max(0, Math.floor(Number(inv.getAmount?.(COINS)) || 0));
    const curPlat = Math.max(0, Math.floor(Number(inv.getAmount?.(PLATINUM_TOKEN)) || 0));

    // Fast path: fits directly in inventory Coins
    if (curCoins + gp <= MAX_STACK && canFitItemInInv(inv, COINS, gp)) {
      addItemToInv(inv, COINS, gp);
      return { coinsAdded: gp, platinumAdded: 0, bankedGp: 0, pendingGp: 0, totalGp: gp, destination: "inventory" };
    }

    // Split into Platinum tokens + remainder coins
    let tokens = Math.floor(gp / GP_PER_TOKEN);
    let remCoins = gp - tokens * GP_PER_TOKEN;

    // Check if both fit in inventory
    const needsPlatSlot = tokens > 0 && curPlat === 0 ? 1 : 0;
    const needsCoinSlot = remCoins > 0 && curCoins === 0 ? 1 : 0;
    const platFitsStack = curPlat + tokens <= MAX_STACK;
    const coinFitsStack = curCoins + remCoins <= MAX_STACK;

    if (platFitsStack && coinFitsStack && getFreeSlots(inv) >= needsPlatSlot + needsCoinSlot) {
      if (tokens > 0) addItemToInv(inv, PLATINUM_TOKEN, tokens);
      if (remCoins > 0) addItemToInv(inv, COINS, remCoins);
      return {
        coinsAdded: remCoins,
        platinumAdded: tokens,
        bankedGp: 0,
        pendingGp: 0,
        totalGp: tokens * GP_PER_TOKEN + remCoins,
        destination: "inventory",
      };
    }

    // Partial inventory fit: put whatever fits in inventory, send the rest to Bank / Pending
    let invCoins = 0;
    let invPlat = 0;
    let leftGp = gp;

    if (tokens > 0 && canFitItemInInv(inv, PLATINUM_TOKEN, tokens)) {
      addItemToInv(inv, PLATINUM_TOKEN, tokens);
      invPlat = tokens;
      leftGp -= tokens * GP_PER_TOKEN;
    }
    if (leftGp > 0 && leftGp <= MAX_STACK && canFitItemInInv(inv, COINS, leftGp)) {
      addItemToInv(inv, COINS, leftGp);
      invCoins = leftGp;
      leftGp = 0;
    }

    if (leftGp === 0) {
      return {
        coinsAdded: invCoins,
        platinumAdded: invPlat,
        bankedGp: 0,
        pendingGp: 0,
        totalGp: invPlat * GP_PER_TOKEN + invCoins,
        destination: "inventory",
      };
    }

    // Overflow remainder to Bank
    let bankedGp = 0;
    const bankTokens = Math.floor(leftGp / GP_PER_TOKEN);
    const bankRemCoins = leftGp - bankTokens * GP_PER_TOKEN;
    if (bankTokens > 0 && tryDepositToBank(player, PLATINUM_TOKEN, bankTokens)) {
      bankedGp += bankTokens * GP_PER_TOKEN;
      leftGp -= bankTokens * GP_PER_TOKEN;
    }
    if (bankRemCoins > 0 && tryDepositToBank(player, COINS, bankRemCoins)) {
      bankedGp += bankRemCoins;
      leftGp -= bankRemCoins;
    }

    if (bankedGp > 0) {
      player?.sendMessage?.(
        `<col=b8860b>[Casino]</col> Inventory full — ${fmtGp(bankedGp)} GP was deposited safely into your bank.`
      );
    }

    let pendingAdded = 0;
    if (leftGp > 0) {
      addPendingGp(player, leftGp);
      pendingAdded = leftGp;
      player?.sendMessage?.(
        `<col=ff7000>[Casino]</col> Inventory & bank full — ${fmtGp(leftGp)} GP is held safely for you. Free a slot and type ::casino claim.`
      );
    }

    return {
      coinsAdded: invCoins,
      platinumAdded: invPlat,
      bankedGp,
      pendingGp: pendingAdded,
      totalGp: gp,
      destination: pendingAdded > 0 ? "pending" : (bankedGp > 0 ? "bank" : "inventory"),
    };
  }

  // No inventory available (e.g. offline/disconnected) -> try bank, then pending vault
  let leftGp = gp;
  let bankedGp = 0;
  const bankTokens = Math.floor(leftGp / GP_PER_TOKEN);
  const bankRemCoins = leftGp - bankTokens * GP_PER_TOKEN;
  if (bankTokens > 0 && tryDepositToBank(player, PLATINUM_TOKEN, bankTokens)) {
    bankedGp += bankTokens * GP_PER_TOKEN;
    leftGp -= bankTokens * GP_PER_TOKEN;
  }
  if (bankRemCoins > 0 && tryDepositToBank(player, COINS, bankRemCoins)) {
    bankedGp += bankRemCoins;
    leftGp -= bankRemCoins;
  }
  if (leftGp > 0) {
    addPendingGp(player, leftGp);
  }
  return {
    coinsAdded: 0,
    platinumAdded: 0,
    bankedGp,
    pendingGp: leftGp,
    totalGp: gp,
    destination: leftGp > 0 ? "pending" : "bank",
  };
}

function claimPendingGp(player) {
  const pending = getPendingGp(player);
  if (pending <= 0) {
    return { ok: false, claimed: 0, error: "You have no pending casino winnings to claim." };
  }
  setPendingGp(player, 0);
  const res = payoutGpSafe(player, pending);
  const stillPending = getPendingGp(player);
  const claimed = pending - stillPending;
  if (claimed <= 0) {
    return { ok: false, claimed: 0, remaining: stillPending, error: "Free an inventory or bank slot first, then try ::casino claim again." };
  }
  return { ok: true, claimed, remaining: stillPending, payout: res };
}

function exchangeCoinsToTokens(player) {
  const inv = player?.getInventory?.();
  if (!inv) return { ok: false, error: "Inventory unavailable." };
  const coins = Math.max(0, Math.floor(Number(inv.getAmount?.(COINS)) || 0));
  const tokens = Math.floor(coins / GP_PER_TOKEN);
  if (tokens <= 0) return { ok: false, error: "You need at least 1,000 GP in coins to exchange for Platinum tokens." };
  if (!canFitItemInInv(inv, PLATINUM_TOKEN, tokens)) {
    return { ok: false, error: "You need a free inventory slot for Platinum tokens." };
  }
  inv.delete(COINS, tokens * GP_PER_TOKEN);
  addItemToInv(inv, PLATINUM_TOKEN, tokens);
  return { ok: true, tokens, gpExchanged: tokens * GP_PER_TOKEN };
}

function exchangeTokensToCoins(player) {
  const inv = player?.getInventory?.();
  if (!inv) return { ok: false, error: "Inventory unavailable." };
  const plat = Math.max(0, Math.floor(Number(inv.getAmount?.(PLATINUM_TOKEN)) || 0));
  if (plat <= 0) return { ok: false, error: "You have no Platinum tokens to exchange." };
  const curCoins = Math.max(0, Math.floor(Number(inv.getAmount?.(COINS)) || 0));
  const maxAddableCoins = Math.max(0, MAX_STACK - curCoins);
  const maxTokens = Math.min(plat, Math.floor(maxAddableCoins / GP_PER_TOKEN));
  if (maxTokens <= 0) return { ok: false, error: "Your coin stack is too full to exchange Platinum tokens." };
  const gp = maxTokens * GP_PER_TOKEN;
  if (!canFitItemInInv(inv, COINS, gp)) {
    return { ok: false, error: "You need a free inventory slot for Coins." };
  }
  inv.delete(PLATINUM_TOKEN, maxTokens);
  addItemToInv(inv, COINS, gp);
  return { ok: true, tokens: maxTokens, gpReceived: gp };
}

function clearPendingFallback() {
  pendingFallback.clear();
}

module.exports = {
  COINS,
  PLATINUM_TOKEN,
  GP_PER_TOKEN,
  MAX_STACK,
  MIN_BET,
  MAX_BET,
  PENDING_ATTR,
  fmtGp,
  playerKey,
  getBalance,
  getPendingGp,
  setPendingGp,
  addPendingGp,
  validateBet,
  deductBet,
  payoutGpSafe,
  claimPendingGp,
  exchangeCoinsToTokens,
  exchangeTokensToCoins,
  clearPendingFallback,
  tryDepositToBank,
};
