import assert from "node:assert/strict";
import { test } from "node:test";
import {
    LOGIN_SCENE_HOLD_MAX_MS,
    LOGIN_SCENE_HOLD_NO_LOC_MS,
    LOGIN_SCENE_HOLD_QUIET_MS,
    LoginSceneHold,
} from "../render/render/loginSceneHold";

test("fresh login holds the first draw until the login loc updates go quiet", () => {
    const hold = new LoginSceneHold();
    assert.equal(hold.shouldHold(1000, true, false), true);
    // Custom objects arrive while the first squares are still building.
    hold.noteLocUpdate(1040);
    hold.noteLocUpdate(1060);
    assert.equal(hold.shouldHold(1060 + LOGIN_SCENE_HOLD_QUIET_MS - 1, true, false), true);
    assert.equal(hold.shouldHold(1060 + LOGIN_SCENE_HOLD_QUIET_MS, true, false), false, "released once quiet");
    assert.equal(hold.shouldHold(5000, true, false), false, "never holds again this login");
});

test("a login with no runtime loc updates draws after a short grace, not the full cap", () => {
    const hold = new LoginSceneHold();
    assert.equal(hold.shouldHold(0, true, false), true);
    assert.equal(hold.shouldHold(LOGIN_SCENE_HOLD_NO_LOC_MS - 1, true, false), true);
    assert.equal(hold.shouldHold(LOGIN_SCENE_HOLD_NO_LOC_MS, true, false), false);
});

test("the hold is capped even if loc updates keep arriving", () => {
    const hold = new LoginSceneHold();
    hold.shouldHold(0, true, false);
    for (let t = 0; t < LOGIN_SCENE_HOLD_MAX_MS; t += 50) {
        hold.noteLocUpdate(t);
        hold.shouldHold(t, true, false);
    }
    hold.noteLocUpdate(LOGIN_SCENE_HOLD_MAX_MS);
    assert.equal(hold.shouldHold(LOGIN_SCENE_HOLD_MAX_MS, true, false), false);
});

test("no hold outside LOADING_GAME, after the scene is drawn, or after leaving loading", () => {
    const later = new LoginSceneHold();
    assert.equal(later.shouldHold(0, false, false), false, "region change while logged in");
    assert.equal(later.shouldHold(10, true, false), false);

    const drawn = new LoginSceneHold();
    assert.equal(drawn.shouldHold(0, true, true), false, "squares already drawn");

    const left = new LoginSceneHold();
    assert.equal(left.shouldHold(0, true, false), true);
    assert.equal(left.shouldHold(20, false, false), false, "left LOADING_GAME");
});

test("clearing maps for the next login starts a fresh hold", () => {
    const hold = new LoginSceneHold();
    hold.shouldHold(0, true, false);
    hold.noteLocUpdate(10);
    assert.equal(hold.shouldHold(10 + LOGIN_SCENE_HOLD_QUIET_MS, true, false), false);
    hold.reset();
    assert.equal(hold.shouldHold(10000, true, false), true);
});
