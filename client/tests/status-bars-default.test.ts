import assert from "node:assert/strict";

import { StatusBarsPlugin } from "../game/plugins/statusbars/StatusBarsPlugin";

// Status Bars is on by default on TSPS (Val, Dec 2026); RuneLite has it off. A saved choice is
// kept either way.
assert.equal(StatusBarsPlugin.descriptor.enabledByDefault, true, "on by default on TSPS");

console.log("status-bars-default: ok");
