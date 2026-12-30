/**
 * Val: restart woodcutting and fishing on the tick a busy modal closes, instead of on the
 * next gathering task tick.
 *
 * Switch Val:skillingModalRestart: unset, ON outside node --test, OFF under node --test.
 * An explicit boolean in plugin config wins.
 */
"use strict";

const SWITCH = "Val:skillingModalRestart";

let api = null;

function isTestProcess() {
  return process.execArgv.includes("--test") || Boolean(process.env.NODE_TEST_CONTEXT);
}

function isEnabled() {
  const explicit = api?.getConfig?.(SWITCH);
  if (typeof explicit === "boolean") return explicit;
  return !isTestProcess();
}

module.exports = {
  name: "ValSkillingModalRestart",
  description: "Woodcutting and fishing restart on the tick a busy modal closes, matching live's busy-0 tick.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Skilling restart on busy-modal close",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "When a busy modal (diary journal, CA overview, equipment stats) closes after the gathering task has run, woodcutting and fishing start over on that same tick.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
  },
  SWITCH,
  isEnabled,
};
