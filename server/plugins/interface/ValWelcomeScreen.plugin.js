/**
 * Val's welcome screen (MAR-148): interface 378 after login.
 * - Right panel (welcome_screen membership box, 378:66) shows "Val's TSPS Patch Notes".
 * - Top banner (378:76, script1207) rotates through verified OSRS banner sprites each login,
 *   never the same sprite twice in a row.
 * - "Click here to play" is answered as soon as it arrives (NetworkBuilder, same switch).
 * Switch Val:welcomeScreen: unset in world.json, on live outside node --test, off under node --test,
 * explicit boolean wins. Off: tsps's own welcome screen (message of the week, rsps.app banner).
 */
const SWITCH = "Val:welcomeScreen";
const GROUP = 378;
const uid = (child) => (GROUP << 16) | child;
const RIGHT_PANEL_TEXT = uid(66);
const RIGHT_PANEL_ICON = uid(65);
const BANNER_UID = uid(76);
const BANNER_STRUCT = 781;
const BANNER_SCRIPT = 1207;

/**
 * Banner sprites, checked in cache 243 (sprite index 8):
 * 1104 = 699x191, the banner slot's own size (live's fallback welcome banner, "Welcome to Gielinor").
 * 3583-3591, 8804 = 506x129 membership banners ("Become a member ..."), drawn stretched into the slot.
 */
const BANNER_SPRITES = [1104, 3583, 3584, 3585, 3586, 3587, 3588, 3589, 3590, 3591, 8804];

// The right panel text is 132x82, font 495, 14px lines: 5 lines, about 20 characters each.
const PATCH_NOTES_TITLE = [
  "<col=ff981f>Val's TSPS</col>",
  "<col=ff981f>Patch Notes</col>",
  "<col=ffff00>Wednesday</col>",
  "<col=ffff00>Dec 23, 2026</col>",
  "See the scroll below",
].join("<br>");

// The bottom scroll (378:6) is 448x68, font 497, 15px lines: 4 lines, about 70 characters each.
const MOTW_UID = uid(6);
const PATCH_NOTES = [
  "<col=ff981f>Val's TSPS Patch Notes - Wednesday, Dec 23</col>",
  "Edgeville hub rework; Safe Death Chest (::deathchest)",
  "Bigger shops, 85% buyback; boosted lamps; instant home teles",
  "Quests/diaries done; no-degrade gear; faster bosses; DT2/ToA",
].join("<br>");

let api;
let lastSprite = -1;
let rotation = 0;

function isEnabled() {
  try {
    const configured = api?.getPluginConfig ? api.getPluginConfig(SWITCH, undefined) : undefined;
    if (typeof configured === "boolean") return configured;
  } catch {}
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function nextBannerSprite() {
  // Step through the list from a rotating start; skip the sprite shown last login.
  const n = BANNER_SPRITES.length;
  let sprite = BANNER_SPRITES[rotation % n];
  rotation = (rotation + 1) % n;
  if (sprite === lastSprite) {
    sprite = BANNER_SPRITES[rotation % n];
    rotation = (rotation + 1) % n;
  }
  lastSprite = sprite;
  return sprite;
}

function shown({ player }) {
  if (!isEnabled() || !player) return;
  const sender = player.getPacketSender();
  sender.sendInterfaceDisplayState(RIGHT_PANEL_ICON, true);
  sender.sendString(PATCH_NOTES_TITLE, RIGHT_PANEL_TEXT);
  sender.sendString(PATCH_NOTES, MOTW_UID);
  const sprite = nextBannerSprite();
  sender.sendClientScript(BANNER_SCRIPT, BANNER_STRUCT, sprite, "Visit rsps.app", 0, 0);
}

module.exports = {
  name: "ValWelcomeScreen",
  description: "Val's welcome screen: patch notes in the right panel, rotating OSRS banner, instant Click here to play.",
  register(pluginApi) {
    api = pluginApi;
    api.onCustomEvent("welcome-screen:shown", shown);
    api.log("registered");
  },
  __test: { isEnabled, nextBannerSprite, BANNER_SPRITES, PATCH_NOTES, PATCH_NOTES_TITLE, reset() { lastSprite = -1; rotation = 0; } },
};
