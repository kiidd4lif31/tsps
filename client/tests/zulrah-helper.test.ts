import { strict as assert } from "node:assert";
import { OPENING, ZulrahTracker, formLabel, placeOf, type Observation } from "../game/plugins/zulrahhelper/ZulrahRotations";
import { ZulrahHelperPlugin } from "../game/plugins/zulrahhelper/ZulrahHelperPlugin";

const M = (form: Observation["form"]): Observation => ({ at: "middle", form });
const S = (form: Observation["form"]): Observation => ({ at: "south", form });
const W = (form: Observation["form"]): Observation => ({ at: "west", form });
const E = (form: Observation["form"]): Observation => ({ at: "east", form });

const rotations: Observation[][] = [
    [M("green"), M("red"), M("blue"), S("green"), M("red"), W("blue"), S("green"), S("blue"), W("green"), M("red"), M("green")],
    [M("green"), M("red"), M("blue"), W("green"), S("blue"), M("red"), E("green"), S("blue"), W("green"), M("red"), M("green")],
    [M("green"), E("green"), M("red"), W("blue"), S("green"), E("blue"), M("green"), W("green"), M("blue"), E("green"), M("blue"), M("green")],
    [M("green"), E("blue"), S("green"), W("blue"), M("red"), E("green"), S("green"), W("blue"), M("green"), M("blue"), E("green"), M("blue"), M("green")],
];

assert.equal(ZulrahHelperPlugin.descriptor.enabledByDefault, true, "on by default");

// Place from the first (middle) position, in any coordinate frame.
const ref = { x: 100, y: 50 };
assert.equal(placeOf(100, 50, ref), "middle");
assert.equal(placeOf(100, 39, ref), "south");
assert.equal(placeOf(90, 48, ref), "west");
assert.equal(placeOf(110, 48, ref), "east");
assert.equal(placeOf(111, 49, ref), "east", "one tile of slack");
assert.equal(placeOf(105, 44, ref), null, "between places");

// Each rotation, followed from the opening.
rotations.forEach((phases, r) => {
    const t = new ZulrahTracker();
    phases.forEach((obs, i) => {
        t.observe(obs);
        t.observe(obs); // repeats don't advance
        const a = t.advice()!;
        if (i === 0) assert.equal(a.rotation, "Unknown yet");
    });
    const a = t.advice()!;
    assert.equal(a.rotation, "End of rotation", `rotation ${r + 1} closes`);
    assert.equal(a.next, ["Red (melee), middle", "Green (ranged), east", "Blue (magic), east"].join(" or "), "next rotation unknown");
});

// Rotations 1 and 2 stay ambiguous until phase 4.
{
    const t = new ZulrahTracker();
    t.observe(M("green"));
    assert.equal(t.advice()!.next, "Red (melee), middle or Green (ranged), east or Blue (magic), east");
    t.observe(M("red"));
    assert.equal(t.advice()!.rotation, "1 (Crimson A) or 2 (Crimson B)");
    assert.equal(t.advice()!.prayer, "None (move from the tail)");
    assert.equal(t.advice()!.next, "Blue (magic), middle");
    t.observe(M("blue"));
    assert.equal(t.advice()!.rotation, "1 (Crimson A) or 2 (Crimson B)");
    assert.equal(t.advice()!.next, "Green (ranged), south or Green (ranged), west");
    assert.equal(t.advice()!.stand, "Start tile (east arm)");
    t.observe(W("green"));
    assert.equal(t.advice()!.rotation, "2 (Crimson B)");
    t.observe(S("blue"));
    t.observe(M("red"));
    t.observe(E("green"));
    t.observe(S("blue"));
    t.observe(W("green"));
    const jad = t.advice()!;
    assert.equal(jad.current, "Jad phase (west, starts with ranged)");
    assert.equal(jad.prayer, "Missiles first, then alternate");
}

// Rotation 3 and 4 are known from phase 2; jad starts with magic.
{
    const t = new ZulrahTracker();
    rotations[2].slice(0, 10).forEach((o) => t.observe(o));
    assert.equal(t.advice()!.rotation, "3 (Serp)");
    assert.equal(t.advice()!.current, "Jad phase (east, starts with magic)");
    assert.equal(t.advice()!.next, "Blue (magic), middle");
    const u = new ZulrahTracker();
    u.observe(M("green"));
    u.observe(E("blue"));
    assert.equal(u.advice()!.rotation, "4 (Tanz)");
    assert.equal(u.advice()!.stand, "Start tile (east arm)");
}

// After the closing phase a new rotation starts, and it can be a different one.
{
    const t = new ZulrahTracker();
    rotations[0].forEach((o) => t.observe(o));
    t.observe(E("green"));
    assert.equal(t.advice()!.rotation, "3 (Serp)");
    t.observe(M("red"));
    assert.equal(t.advice()!.current, "Red (melee), middle");
}

// A phase that fits nothing starts tracking again from that phase.
{
    const t = new ZulrahTracker();
    t.observe(M("green"));
    t.observe(E("green"));
    t.observe(S("blue")); // not rotation 3's phase 3
    assert.ok(t.advice()!.rotation.includes("2 (Crimson B)"), "south blue is in rotation 2");
}

assert.equal(formLabel(OPENING), "Green (ranged), middle");
console.log("zulrah-helper: ok");
