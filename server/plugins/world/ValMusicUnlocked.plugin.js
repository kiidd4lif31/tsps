/**
 * Val: every music track is unlocked for every player. The switch "Music:unlockAll" (unset: on for the live
 * server, off under node --test; an explicit world.json / world.local.json value wins) is read by
 * plugins/world/Music.plugin.js: on login it sends every unlock varp set, and any track can be played, added to a
 * playlist or picked by Shuffle from the Music tab. Saved unlock progress is left alone, so the music cape
 * still needs the tracks unlocked the OSRS way and switching this off restores the OSRS unlocks.
 */
module.exports = {
  name: "ValMusicUnlocked",
  description: "Declares Val's Music:unlockAll switch: every music track is unlocked for every player.",
  config: {
    "Music:unlockAll": {
      type: "boolean", label: "Unlock all music tracks",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Every player has every music track unlocked on login and can play any track from the Music tab without visiting its region.",
    },
  },
  register() {},
};
