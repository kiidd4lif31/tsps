import { ConfigGroup, ConfigItem, ConfigSection } from "@runelite/client/config/ConfigItem";

export enum HealthLabel {
    OFF = "off",
    PERCENT = "percent",
    RATIO = "ratio",
}

const SIZE = "size";
const COLOURS = "colours";
const ANIMATION = "animation";
const ACTORS = "actors";

/** HD Health Bars settings. */
export const HdHealthBarsConfig = ConfigGroup(
    "hdhealthbars",
    {
        replaceStock: ConfigItem({
            name: "Replace stock bar",
            description: "Hide the game's own health bar on actors this plugin draws a bar for.",
            position: 0,
            default: true,
        }),
        width: ConfigItem({
            name: "Width",
            description: "Bar width in pixels (the stock bar is about 30).",
            position: 1,
            section: SIZE,
            units: " px",
            range: { min: 8, max: 200 },
            default: 40,
        }),
        thickness: ConfigItem({
            name: "Thickness",
            description: "Bar thickness in pixels (the stock bar is about 5).",
            position: 2,
            section: SIZE,
            units: " px",
            range: { min: 1, max: 30 },
            default: 6,
        }),
        borderThickness: ConfigItem({
            name: "Border thickness",
            description: "Border around the bar in pixels; 0 for none.",
            position: 3,
            section: SIZE,
            units: " px",
            range: { min: 0, max: 6 },
            default: 1,
        }),
        fullColor: ConfigItem({
            name: "Full colour",
            description: "Colour of the filled part (unused while colour shift is on).",
            position: 4,
            section: COLOURS,
            color: true,
            alpha: true,
            default: 0xff00c000,
        }),
        emptyColor: ConfigItem({
            name: "Empty colour",
            description: "Colour of the empty part behind the fill.",
            position: 5,
            section: COLOURS,
            color: true,
            alpha: true,
            default: 0xff400000,
        }),
        borderColor: ConfigItem({
            name: "Border colour",
            description: "Colour of the border around the bar.",
            position: 6,
            section: COLOURS,
            color: true,
            alpha: true,
            default: 0xff000000,
        }),
        colorShift: ConfigItem({
            name: "Colour shift",
            description: "Shift the fill colour from green through yellow to red as health drops.",
            position: 7,
            section: COLOURS,
            default: true,
        }),
        smoothDrain: ConfigItem({
            name: "Smooth draining",
            description: "Animate the fill toward its new value instead of jumping.",
            position: 8,
            section: ANIMATION,
            default: true,
        }),
        drainDuration: ConfigItem({
            name: "Drain duration",
            description: "Time for the fill to travel the whole bar; smaller changes take proportionally less.",
            position: 9,
            section: ANIMATION,
            units: " ms",
            range: { min: 0, max: 3000 },
            default: 350,
        }),
        damageTrail: ConfigItem({
            name: "Recent damage trail",
            description: "Leave a trailing segment where the health was, which catches up after a short delay.",
            position: 10,
            section: ANIMATION,
            default: true,
        }),
        trailColor: ConfigItem({
            name: "Trail colour",
            description: "Colour of the recent damage trail.",
            position: 11,
            section: ANIMATION,
            color: true,
            alpha: true,
            default: 0xffffe080,
        }),
        trailDelay: ConfigItem({
            name: "Trail delay",
            description: "How long the trail holds before it starts catching up.",
            position: 12,
            section: ANIMATION,
            units: " ms",
            range: { min: 0, max: 5000 },
            default: 500,
        }),
        trailDuration: ConfigItem({
            name: "Trail duration",
            description: "Time for the trail to travel the whole bar once it starts catching up.",
            position: 13,
            section: ANIMATION,
            units: " ms",
            range: { min: 0, max: 5000 },
            default: 600,
        }),
        label: ConfigItem<HealthLabel>({
            name: "Health text",
            description:
                "Text above the bar: none, the health percentage, or the bar value out of its width (the server sends health as a share, not hitpoints).",
            position: 14,
            enum: { None: HealthLabel.OFF, Percent: HealthLabel.PERCENT, "Bar value": HealthLabel.RATIO },
            default: HealthLabel.OFF,
        }),
        showSelf: ConfigItem({
            name: "Show on self",
            description: "Draw the bar over your own character.",
            position: 15,
            section: ACTORS,
            default: true,
        }),
        showOtherPlayers: ConfigItem({
            name: "Show on other players",
            description: "Draw the bar over other players.",
            position: 16,
            section: ACTORS,
            default: true,
        }),
        showNpcs: ConfigItem({
            name: "Show on NPCs",
            description: "Draw the bar over NPCs.",
            position: 17,
            section: ACTORS,
            default: true,
        }),
    },
    {
        sections: {
            [SIZE]: ConfigSection({ name: "Size", position: 1 }),
            [COLOURS]: ConfigSection({ name: "Colours", position: 2 }),
            [ANIMATION]: ConfigSection({ name: "Animation", position: 3 }),
            [ACTORS]: ConfigSection({ name: "Actors", position: 4 }),
        },
    },
);
