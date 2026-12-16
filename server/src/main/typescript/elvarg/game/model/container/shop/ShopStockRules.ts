import { CacheDefinitions } from "../../../cache/CacheDefinitions";
import { ItemDefinition } from "../../../definition/ItemDefinition";

/**
 * Val's shop rules for every NPC shop:
 * - food, potions, drinks, arrows, runes, ammo and thrown ammo: unlimited stock, and an unstackable
 *   one bought more than one at a time is handed over as notes;
 * - armour (head, cape, body, shield, legs, hands and feet slots): unlimited stock, always unnoted;
 * - the Amulet of accuracy in the Edgeville Ranged Shop (42): unlimited stock, unnoted.
 * Items are sorted by their cache definition (inventory options, equipment slot, stackability),
 * not by hand-kept lists.
 */
export type ShopStockCategory = "food" | "potion" | "drink" | "ammo" | "rune" | "thrown" | "cannonball" | "armour";

export interface ShopStockRule {
    category: ShopStockCategory;
    /** Unlimited stock: the shop's own stock of it never runs down. */
    unlimited: boolean;
    /** May be handed over as notes (never armour or jewellery). */
    noted: boolean;
}

/** What an unlimited stock is raised to: the amount this server's own unlimited shops already use. */
export const UNLIMITED_STOCK = 2_000_000_000;

const HEAD = 0, CAPE = 1, AMULET = 2, WEAPON = 3, BODY = 4, SHIELD = 5, LEGS = 7, HANDS = 9, FEET = 10, AMMO = 13;
const ARMOUR_SLOTS = new Set([HEAD, CAPE, BODY, SHIELD, LEGS, HANDS, FEET]);

/** Jewellery worn in the hands slot. */
const BRACELETS = /bracelet/i;
/** Shield-slot items that are not shields, books, tomes, lanterns, plushes, presents and the like. */
const SHIELD_NAMES = /shield|defender|ward|ket-xil/i;
const THROWN_NAMES = /(^| )(dart|knife|thrownaxe|throwing axe|javelin)(\(|$)/i;
const POTION_NAMES = /\(\d\)|potion|brew|serum|restore|overload|antipoison|antidote/i;

/** Unlimited, unnoted extras, by shop id: the Amulet of accuracy in the Edgeville Ranged Shop. */
const SHOP_EXTRAS = new Map<number, Set<number>>([[42, new Set([1478])]]);

const rules = new Map<number, ShopStockRule | null>();

function actionsOf(itemId: number): string[] {
    try {
        const cached = CacheDefinitions.getItem(itemId);
        return (cached?.inventoryActions ?? []).filter((action): action is string => typeof action === "string");
    } catch {
        return [];
    }
}

function classify(itemId: number): ShopStockRule | null {
    const definition = ItemDefinition.forId(itemId);
    if (!definition || definition.isNoted()) return null;
    const name = definition.getName() ?? "";
    if (!name || name.toLowerCase() === "null") return null;
    const actions = actionsOf(itemId);
    const slot = definition.getEquipmentType()?.getSlot() ?? -1;
    const stackable = definition.isStackable();
    const consumable = (category: ShopStockCategory): ShopStockRule => ({ category, unlimited: true, noted: true });

    if (actions.includes("Eat")) return consumable("food");
    if (actions.includes("Drink")) {
        return consumable(actions.includes("Empty") || POTION_NAMES.test(name) ? "potion" : "drink");
    }
    if (slot === AMMO) return consumable("ammo");
    if (stackable && / rune$/i.test(name)) return consumable("rune");
    if (stackable && slot === WEAPON && THROWN_NAMES.test(name)) return consumable("thrown");
    if (stackable && /cannonball/i.test(name)) return consumable("cannonball");
    if (ARMOUR_SLOTS.has(slot) && actions.some((action) => action === "Wear" || action === "Wield" || action === "Equip")) {
        if (slot === HANDS && BRACELETS.test(name)) return null;
        if (slot === SHIELD && !SHIELD_NAMES.test(name)) return null;
        return { category: "armour", unlimited: true, noted: false };
    }
    return null;
}

/** The rule for an item (a note counts as the item it stands for), or null when none applies. */
export function shopStockRule(itemId: number): ShopStockRule | null {
    const definition = ItemDefinition.forId(itemId);
    const id = definition ? definition.unNote() : itemId;
    if (!rules.has(id)) {
        let rule: ShopStockRule | null = null;
        try {
            rule = classify(id);
        } catch {
            rule = null;
        }
        rules.set(id, rule);
    }
    return rules.get(id) ?? null;
}

/** Whether a shop's own stock of this item never runs down. */
export function hasUnlimitedStock(shopId: number, itemId: number): boolean {
    if (SHOP_EXTRAS.get(shopId)?.has(itemId)) return true;
    return shopStockRule(itemId)?.unlimited === true;
}

/** The note an unstackable consumable is handed over as, or -1 when it is delivered as it is. */
export function notedDelivery(itemId: number): number {
    const rule = shopStockRule(itemId);
    if (!rule?.noted) return -1;
    const definition = ItemDefinition.forId(itemId);
    if (!definition || definition.isStackable() || definition.isNoted()) return -1;
    const noteId = definition.getNoteId();
    if (!Number.isInteger(noteId) || noteId <= 0) return -1;
    const note = ItemDefinition.forId(noteId);
    return note && note.isNoted() && note.unNote() === itemId ? noteId : -1;
}
