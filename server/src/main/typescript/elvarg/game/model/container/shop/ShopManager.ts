import { Sound } from "../../../Sound";
import { Sounds } from "../../../Sounds";
import { ItemDefinition } from "../../../definition/ItemDefinition";
import { ShopCurrency, ShopDefinition, ShopSalesPolicy } from "../../../definition/ShopDefinition";
import { Item } from "../../Item";
import { PlayerStatus } from "../../PlayerStatus";
import { Task } from "../../../task/Task";
import { TaskManager } from "../../../task/TaskManager";
import { PluginManager } from "../../../../plugins/PluginManager";
import { ItemIdentifiers } from "../../../../util/ItemIdentifiers";
import { Misc } from "../../../../util/Misc";
import { ShopIdentifiers } from "../../../../util/ShopIdentifiers";
import { encodeShopClose, encodeShopOpen } from "../../../../net/protocol/ClientProtocol";
import { PlayerSave } from "../../../entity/impl/player/persistence/PlayerSave";
import { Inventory } from "../impl/Inventory";
import { examineItem } from "../../../content/ExaminePrice";
import { UNLIMITED_STOCK, hasUnlimitedStock, notedDelivery } from "./ShopStockRules";
import { CacheDefinitions } from "../../../cache/CacheDefinitions";
import { GameConstants } from "../../../GameConstants";
import * as fs from "fs";

export interface ShopItemContainerAction {
    kind: "value" | "buy_sell" | "x";
    containerId: number;
    slot: number;
    itemId: number;
    amount: number;
}

export interface ShopCurrencyHandler {
    amount(player: any): number;
    add(player: any, amount: number): void;
    remove(player: any, amount: number): void;
    name: string;
    /** The inventory item the currency is paid in, if it is one. */
    itemId?: number;
    /**
     * How live shop messages name an amount of it ("trade sticks"). When set, price checks and
     * refusals use OSRS's wording: "Red topaz: currently costs 240 trade sticks.", "... shop will
     * buy for 120 trade sticks.", "You don't have enough trade sticks.".
     */
    unit?: string;
}

interface RuntimeShop {
    definition: ShopDefinition;
    originalAmounts: Map<number, number>;
    itemRestockTicks: Map<number, number>;
    itemPrices: Map<number, number>;
    stock: Map<number, number>;
    order: number[];
    originalSlotCount: number;
    changeTimers: Map<number, number>;
    /** The shop whose stock this one shows and trades (see shareStock), or null when it keeps its own. */
    stockOwner: number | null;
}

/** Names the shop version whose stock another version shares, or null (see ShopManager.shareStock). */
export type ShopStockSource = (definition: ShopDefinition) => string | null | undefined;

interface DisplayEntry {
    itemId: number;
    amount: number;
}

class ShopRestockTask extends Task {
    constructor() {
        super(1);
    }

    public execute(): void {
        if (!ShopManager.restockAll()) {
            this.stop();
        }
    }
}

export class ShopManager {
    public static readonly SHOP_INTERFACE_ID = 3824;
    public static readonly INVENTORY_INTERFACE_ID = 3823;
    public static readonly ITEMS_INTERFACE_ID = 3900;
    public static readonly MAIN_INTERFACE_ID = 300;
    public static readonly SIDE_INTERFACE_ID = 301;

    private static readonly NAME_INTERFACE_ID = 3901;
    private static readonly SCROLL_INTERFACE_ID = 29995;
    private static readonly MAX_SHOP_ITEMS = 1000;
    private static readonly MAX_ACTION_AMOUNT = 5000;
    private static readonly MAX_BUY_AMOUNT = 0x7fffffff;
    /** What a shop without the Wiki's rates pays, of the item's price (the legacy core shops). */
    private static readonly SALES_TAX = 0.85;
    private static readonly BLOOD_MONEY_SHOP_IDS = [13, 14, 27];
    /**
     * The quantity row (Value, Buy-1/5/10/50) sets varbit 6348, which the
     * cache scripts read to make an item's left-click "Value" or "Buy N".
     */
    private static readonly QUANTITY_VARBIT = 6348;
    private static readonly QUANTITY_MODE_BY_BUTTON = new Map([[5, 0], [8, 1], [10, 2], [12, 3], [14, 4]]);
    /** The shared inventory the shop wire shows every shop's stock under (cache gameval looting_bag). */
    private static readonly SHOP_WIRE_INVENTORY = 516;
    /** Shop id -> its live inventory's gameval, from data/definitions/shop-inventories.json (loaded once). */
    private static liveInventories: Map<number, string> | null = null;
    /**
     * Enums script 5022 (shop_hide_quantity) reads: an inventory marked in either has infinite
     * stock, drawn with no counts. Such a shop also has no "Buy 50" (script 1074's boolean).
     */
    private static readonly INFINITE_STOCK_INVENTORY_ENUMS = [4824, 5412];
    private static readonly QUANTITY_BY_MODE = [0, 1, 5, 10, 50];
    private static readonly QUANTITY_MODE_ATTRIBUTE = "shop:quantity-mode";
    private static readonly POINTS_ATTRIBUTE = "shop:points";
    private static readonly shopsById = new Map<number, RuntimeShop>();
    private static readonly activeShopByPlayer = new WeakMap<object, number>();
    private static readonly activeTargetByPlayer = new WeakMap<object, number>();
    private static readonly viewersByShopId = new Map<number, Set<any>>();
    private static restockTaskRunning = false;
    private static readonly currencyHandlers = new Map<string, ShopCurrencyHandler>();
    private static readonly stockSources: ShopStockSource[] = [];
    /** Val:shopSellX: the shop opening a pending Sell X prompt belongs to. Refreshes keep it. */
    private static readonly sellXSessions = new WeakMap<object, object>();
    private static readonly SELL_X_OP = 6;

    private static sellXEnabled(): boolean {
        const request = { enabled: false };
        PluginManager.emitCustomEvent("val:shop-sell-x", request);
        return request.enabled === true;
    }

    private static offersSellX(shop: RuntimeShop): boolean {
        if (!this.sellXEnabled()) return false;
        if (shop.definition.getSalesPolicy().buysNothing === true && !this.buysNothingBuyback(shop, -1)) return false;
        if (this.BUYBACK_CURRENCIES.has(String(shop.definition.getCurrency()).toUpperCase())) {
            return this.isGeneralStore(shop) || shop.originalAmounts.size > 0;
        }
        if (this.specialistBuyback(shop) > 0 && shop.originalAmounts.size > 0) return true;
        return [...shop.originalAmounts.keys()].some((itemId) => this.buysItem(shop, itemId));
    }

    public static registerCurrency(name: string, handler: ShopCurrencyHandler): void {
        if (!name || !handler || typeof handler.amount !== "function" || typeof handler.add !== "function" || typeof handler.remove !== "function") {
            throw new Error(`Invalid shop currency registration: ${name}`);
        }
        this.currencyHandlers.set(name, handler);
    }

    public static registerItemCurrency(
        itemId: number,
        options?: { name?: string; aliases?: string[]; unit?: string }
    ): void {
        if (!Number.isInteger(itemId) || itemId <= 0) {
            throw new Error(`Invalid item shop currency: ${itemId}`);
        }
        const name =
            options?.name ??
            ItemDefinition.forId(itemId)?.getName?.() ??
            `Item ${itemId}`;
        const handler: ShopCurrencyHandler = {
            name,
            itemId,
            unit: options?.unit,
            amount: (player) =>
                Number(player?.getInventory?.()?.getAmount?.(itemId) ?? 0),
            add: (player, amount) => player?.getInventory?.()?.adds?.(itemId, amount),
            remove: (player, amount) =>
                player?.getInventory?.()?.deleteNumber?.(itemId, amount),
        };
        for (const key of [name, ...(options?.aliases ?? [])]) {
            if (typeof key === "string" && key.trim()) {
                this.registerCurrency(key.trim().toUpperCase(), handler);
            }
        }
    }

    public static initialize(): void {
        PlayerSave.persistAttribute(this.QUANTITY_MODE_ATTRIBUTE);
        this.reload();
    }

    public static reload(): number {
        this.lowestUnlimitedPrices = null;
        this.shopsById.clear();
        for (const definition of ShopDefinition.all()) {
            this.shopsById.set(definition.getId(), this.createRuntimeShop(definition));
        }
        this.linkStock();

        for (const shopId of Array.from(this.viewersByShopId.keys())) {
            if (!this.shopsById.has(shopId)) {
                for (const player of Array.from(this.viewersByShopId.get(shopId) ?? [])) {
                    this.close(player);
                }
                continue;
            }
            this.refresh(shopId);
        }
        return this.shopsById.size;
    }

    /**
     * Adds a shop a plugin owns, such as Rogue Trader's rune caskets for one player, without touching the stock of the
     * others (reload() would reset them all). Remove it with removeShop when its owner is done.
     */
    public static registerShop(definition: ShopDefinition): void {
        ShopDefinition.register(definition);
        this.lowestUnlimitedPrices = null;
        this.shopsById.set(definition.getId(), this.createRuntimeShop(definition));
        this.linkStock();
    }

    /** Whether a shop is registered under this id (a plugin's per-player shop, see registerShop). */
    public static hasShop(shopId: number): boolean {
        return this.shopsById.has(shopId);
    }

    /** Puts more of an item into a shop's stock; anything above its original amount falls back with the shop's restock timer. */
    public static addShopStock(shopId: number, itemId: number, amount: number): boolean {
        const shop = this.shopsById.get(shopId);
        if (!shop || !this.addStock(shop, itemId, amount)) {
            return false;
        }
        this.refresh(shopId);
        this.ensureRestockTask();
        return true;
    }

    /**
     * Lets versions of one store share a single stock: `source` names, for a shop definition, the version whose
     * stock it shows and trades (null for none). Each version keeps its own name, currency and prices, so a
     * player's trade at either version moves the stock both show. Applies now and after every reload.
     */
    public static shareStock(source: ShopStockSource): void {
        this.stockSources.push(source);
        this.linkStock();
        for (const shopId of Array.from(this.viewersByShopId.keys())) this.refresh(shopId);
    }

    private static linkStock(): void {
        if (this.stockSources.length === 0) return;
        const byName = new Map<string, RuntimeShop>();
        for (const shop of this.shopsById.values()) byName.set(shop.definition.getName(), shop);
        for (const shop of this.shopsById.values()) {
            if (shop.stockOwner !== null) continue;
            for (const source of this.stockSources) {
                const owner = byName.get(source(shop.definition) ?? "");
                if (!owner || owner === shop || owner.stockOwner !== null) continue;
                shop.originalAmounts = owner.originalAmounts;
                shop.itemRestockTicks = owner.itemRestockTicks;
                shop.stock = owner.stock;
                shop.order = owner.order;
                shop.originalSlotCount = owner.originalSlotCount;
                shop.changeTimers = owner.changeTimers;
                shop.stockOwner = owner.definition.getId();
                break;
            }
        }
    }

    public static removeShop(shopId: number): void {
        for (const player of Array.from(this.viewersByShopId.get(shopId) ?? [])) {
            this.close(player);
        }
        this.shopsById.delete(shopId);
        this.viewersByShopId.delete(shopId);
        ShopDefinition.unregister(shopId);
    }

    public static open(
        player: any,
        shopId: number,
        resetScroll = true,
        targetUid = (161 << 16) | 16
    ): boolean {
        const shop = this.shopsById.get(shopId);
        if (!player || !shop) {
            return false;
        }
        if (PluginManager.emitCanShop(player, shopId) === false) {
            return true;
        }

        this.setActiveShop(player, shopId, targetUid);
        const opened = this.openInterface(player, shop, resetScroll, targetUid);
        if (opened) {
            PluginManager.emitCustomEvent("shop:opened", {
                player,
                shopId,
                shopName: shop.definition.getName(),
            });
        }
        return opened;
    }

    public static close(player: any): void {
        if (!player) {
            return;
        }
        const shopId = this.activeShopByPlayer.get(player);
        if (!Number.isInteger(shopId)) {
            return;
        }
        const viewers = this.viewersByShopId.get(shopId!);
        viewers?.delete(player);
        if (viewers?.size === 0) {
            this.viewersByShopId.delete(shopId!);
        }
        this.activeShopByPlayer.delete(player);
        this.activeTargetByPlayer.delete(player);
        this.sellXSessions.delete(player);
        player.getSession?.().sendClientPacket?.(encodeShopClose());
    }

    public static processPlayer(player: any): void {
        if (
            (player?.isUnwatchedBot?.() ?? player?.isPlayerBot?.()) ||
            !this.activeShopByPlayer.has(player)
        ) {
            return;
        }
        if (
            !this.isOpen(player)
        ) {
            this.close(player);
        }
    }

    public static handleItemContainerAction(
        player: any,
        action: ShopItemContainerAction
    ): boolean {
        const shop = this.currentShop(player);
        if (!shop) {
            return false;
        }

        const fromShop = action.containerId === this.ITEMS_INTERFACE_ID;
        const fromInventory = action.containerId === this.INVENTORY_INTERFACE_ID;
        if (!fromShop && !fromInventory) {
            return false;
        }

        if (fromShop) {
            const entry = this.itemAtDisplaySlot(player, shop, action.slot);
            if (!entry) {
                return true;
            }
            const packetItemId = this.toUnsignedShort(action.itemId);
            const itemId = packetItemId > 0 && packetItemId === entry.itemId
                ? packetItemId
                : entry.itemId;
            if (action.kind === "value") {
                this.priceCheck(player, shop, itemId, true);
            } else if (action.kind === "x") {
                player.setEnteredAmountAction({
                    execute: (amount: number) => this.buyItem(player, shop, itemId, amount),
                });
                player.getPacketSender().sendEnterAmountPrompt(
                    "How many would you like to buy?"
                );
            } else {
                this.buyItem(player, shop, itemId, action.amount);
            }
            return true;
        }

        const inventory = player.getInventory();
        if (
            !Number.isInteger(action.slot) ||
            action.slot < 0 ||
            action.slot >= inventory.capacity()
        ) {
            return true;
        }
        const inventoryItem = inventory.getItems()?.[action.slot];
        if (!inventoryItem || inventoryItem.getId() <= 0) {
            return true;
        }
        const itemId = inventoryItem.getId();
        if (action.kind === "value") {
            this.priceCheck(player, shop, itemId, false, inventoryItem);
        } else if (action.kind === "x" && this.sellXEnabled()) {
            this.promptSellX(player, shop, action.slot, inventoryItem);
        } else if (action.kind === "x") {
            player.setEnteredAmountAction({
                execute: (amount: number) => this.sellItem(player, shop, inventoryItem, amount),
            });
            player.getPacketSender().sendEnterAmountPrompt(
                "How many would you like to sell?"
            );
        } else {
            this.sellItem(player, shop, inventoryItem, action.amount);
        }
        return true;
    }

    public static handleWidgetAction(player: any, packet: {
        groupId: number;
        childId: number;
        buttonNum: number;
        option?: string;
        slot?: number;
        itemId?: number;
    }): boolean {
        if (!this.isOpen(player)) return false;
        const mode = this.QUANTITY_MODE_BY_BUTTON.get(packet.childId);
        if (packet.groupId === this.MAIN_INTERFACE_ID && mode !== undefined) {
            // Script 2231 (shop_quantity_op) ignores the Buy-50 button in a shop without it.
            const shop = this.currentShop(player);
            if (mode === 4 && shop && !this.offersBuyFifty(shop.definition.getId())) return true;
            this.setQuantityMode(player, mode);
            return true;
        }
        if (packet.slot == null) return false;
        const option = packet.option?.trim().toLowerCase() ?? "";
        const selected = this.QUANTITY_BY_MODE[this.quantityMode(player)];
        const amount = this.actionAmount(packet.buttonNum, option) ??
            (packet.groupId === this.MAIN_INTERFACE_ID && packet.buttonNum === 1 && !option && selected > 0 ? selected : null);
        const examine = packet.buttonNum === 10 || option === "examine";
        // "Buy X" / "Sell X": op 9 on shop stock is our client-injected "Buy X";
        // op 6 only asks for an amount when explicitly labelled Buy X / Sell X (otherwise it's the cache's second Value).
        const enterAmount = !examine && (
            /^(buy|sell)[ -]x$/i.test(option) ||
            (packet.groupId === this.MAIN_INTERFACE_ID && packet.childId === 16 && packet.buttonNum === 9 && !option)
        );

        if (packet.groupId === this.MAIN_INTERFACE_ID && packet.childId === 16) {
            const slot = packet.slot - 1;
            const shop = this.currentShop(player);
            const item = shop ? this.itemAtDisplaySlot(player, shop, slot) : null;
            // The stock can shift (sold-in items leave), so the clicked slot
            // must still hold the item the client showed there.
            if (!item || (packet.itemId != null && packet.itemId > 0 && packet.itemId !== item.itemId)) return true;
            if (examine) {
                examineItem(player, item.itemId, item.amount);
            } else {
                this.handleItemContainerAction(player, {
                    kind: enterAmount ? "x" : amount != null ? "buy_sell" : "value",
                    containerId: this.ITEMS_INTERFACE_ID,
                    slot,
                    itemId: item.itemId,
                    amount: amount ?? 0,
                });
            }
            return true;
        }

        if (packet.groupId === this.SIDE_INTERFACE_ID && packet.childId === 0) {
            const item = player.getInventory().getItems()[packet.slot];
            if (!item || item.getId() < 0) return true;
            const sellX = !examine && this.sellXEnabled() &&
                (/^sell[ -]x$/i.test(option) || (packet.buttonNum === this.SELL_X_OP && !option));
            if (sellX) {
                const shop = this.currentShop(player);
                if (!shop) return true;
                // Native item ids are 16 bits on the wire.
                if (packet.itemId != null && packet.itemId > 0 &&
                    (packet.itemId & 0xffff) !== (item.getId() & 0xffff)) return true;
                this.promptSellX(player, shop, packet.slot, item);
            } else if (examine) {
                examineItem(player, item.getId(), item.getAmount());
            } else {
                this.handleItemContainerAction(player, {
                    kind: amount != null ? "buy_sell" : "value",
                    containerId: this.INVENTORY_INTERFACE_ID,
                    slot: packet.slot,
                    itemId: item.getId(),
                    amount: amount ?? 0,
                });
            }
            return true;
        }
        return false;
    }

    private static promptSellX(player: any, shop: RuntimeShop, slot: number, item: Item): void {
        const inventory = player.getInventory();
        if (!Number.isInteger(slot) || slot < 0 || slot >= inventory.capacity() ||
            inventory.getItems()[slot] !== item || !item || item.getId() <= 0 || item.getAmount() <= 0) return;
        const itemId = item.getId();
        const stockId = ItemDefinition.forId(itemId).unNote();
        // An item this shop refuses gets the same message as the fixed sell options, without a prompt.
        if ((shop.definition.getCurrency() === "COINS" && this.isBloodMoneyShopItem(stockId)) ||
            !this.buysItem(shop, stockId) || !this.canSell(shop, item, player)) {
            this.sellItem(player, shop, item, 0);
            return;
        }

        let session = this.sellXSessions.get(player);
        if (!session) {
            session = {};
            this.sellXSessions.set(player, session);
        }
        const opened = session;
        let answered = false;
        player.setEnteredAmountAction({
            acceptsZero: true,
            acceptsNegative: true,
            execute: (amount: number) => {
                if (answered) return;
                answered = true;
                if (!this.sellXEnabled()) return;
                if (!this.isOpen(player) || this.currentShop(player) !== shop ||
                    this.sellXSessions.get(player) !== opened || player.isDyingReturn?.() === true) {
                    player.sendMessage("The shop has closed. Nothing was sold.");
                    return;
                }
                if (typeof amount !== "number" || !Number.isInteger(amount) || amount <= 0) {
                    player.sendMessage("Enter a whole number greater than 0.");
                    return;
                }
                const held = player.getInventory().getItems()[slot];
                if (held !== item || held.getId() !== itemId || held.getAmount() <= 0) {
                    player.sendMessage("That item is no longer in your inventory slot. Nothing was sold.");
                    return;
                }
                this.sellItem(player, shop, held, Math.min(amount, 0x7fffffff), true);
            },
            cancel: () => { answered = true; },
        });
        player.getPacketSender().sendEnterAmountPrompt("How many would you like to sell?");
    }

    /** The player's open shop; `stock` is in display order, so an entry's index is its display slot. */
    public static getOpenShop(player: any): {
        name: string; currency: string; stock: Array<{ itemId: number; amount: number; price: number }>;
    } | null {
        const shop = this.currentShop(player);
        if (!shop) return null;
        return {
            name: shop.definition.getName(),
            currency: this.currencyName(shop.definition.getCurrency()),
            stock: this.displayEntries(shop, player).map((entry) => ({
                ...entry, price: this.buyPrice(player, shop, ItemDefinition.forId(entry.itemId)),
            })),
        };
    }

    private static quantityMode(player: any): number {
        const mode = Number(player.getAttribute?.(this.QUANTITY_MODE_ATTRIBUTE) ?? 0);
        return Number.isInteger(mode) && mode >= 0 && mode < this.QUANTITY_BY_MODE.length ? mode : 0;
    }

    private static setQuantityMode(player: any, mode: number): void {
        player.setAttribute?.(this.QUANTITY_MODE_ATTRIBUTE, mode);
        const shop = this.currentShop(player);
        if (shop) {
            // Reopening rebuilds the stock, and with it each item's left-click op.
            this.openInterface(player, shop, false, this.activeTargetByPlayer.get(player) ?? ((161 << 16) | 16));
        }
    }

    public static actionAmount(button: number, option?: string): number | null {
        const named = /(?:buy|sell)[ -](1|5|10|50)$/i.exec(option?.trim() ?? "");
        if (named) return Number(named[1]);
        return ({ 2: 1, 3: 5, 4: 10, 5: 50 } as Record<number, number>)[button] ?? null;
    }

    public static restockAll(): boolean {
        let pending = false;
        for (const shop of this.shopsById.values()) {
            // A shared stock restocks once, with its owner.
            if (shop.stockOwner === null && this.restockShop(shop)) {
                pending = true;
            }
        }
        if (!pending) {
            this.restockTaskRunning = false;
        }
        return pending;
    }

    private static createRuntimeShop(definition: ShopDefinition): RuntimeShop {
        const originalAmounts = new Map<number, number>();
        const itemRestockTicks = new Map<number, number>();
        const itemPrices = new Map<number, number>();
        const stock = new Map<number, number>();
        const order: number[] = [];
        const seen = new Set<number>();

        for (const entry of definition.getOriginalStock()) {
            // Unlimited stock (ShopStockRules): the shop's own stock is raised once, so it never runs down.
            const amount = entry.amount > 0 && entry.amount < UNLIMITED_STOCK
                && hasUnlimitedStock(definition.getId(), entry.id) ? UNLIMITED_STOCK : entry.amount;
            originalAmounts.set(
                entry.id,
                (originalAmounts.get(entry.id) ?? 0) + amount
            );
            stock.set(entry.id, (stock.get(entry.id) ?? 0) + amount);
            if (entry.restockTicks != null) {
                itemRestockTicks.set(entry.id, entry.restockTicks);
            }
            if (entry.price != null) {
                itemPrices.set(entry.id, entry.price);
            }
            if (!seen.has(entry.id)) {
                seen.add(entry.id);
                order.push(entry.id);
            }
        }

        return {
            definition,
            originalAmounts,
            itemRestockTicks,
            itemPrices,
            stock,
            order,
            originalSlotCount: definition.getOriginalStock().length,
            changeTimers: new Map(),
            stockOwner: null,
        };
    }

    private static currentShop(player: any): RuntimeShop | null {
        if (!this.isOpen(player)) {
            this.close(player);
            return null;
        }
        const shopId = this.activeShopByPlayer.get(player);
        return Number.isInteger(shopId)
            ? this.shopsById.get(shopId!) ?? null
            : null;
    }

    private static isOpen(player: any): boolean {
        return player?.getStatus?.() === PlayerStatus.SHOPPING &&
            (player?.getInterfaceId?.() === this.SHOP_INTERFACE_ID ||
                player?.getInterfaceId?.() === this.MAIN_INTERFACE_ID);
    }

    private static setActiveShop(player: any, shopId: number, targetUid: number): void {
        this.close(player);
        this.activeShopByPlayer.set(player, shopId);
        this.sellXSessions.set(player, {});
        this.activeTargetByPlayer.set(player, targetUid);
        const viewers = this.viewersByShopId.get(shopId) ?? new Set<any>();
        viewers.add(player);
        this.viewersByShopId.set(shopId, viewers);
    }

    private static openInterface(
        player: any,
        shop: RuntimeShop,
        _resetScroll: boolean,
        targetUid = (161 << 16) | 16
    ): boolean {
        const sender = player.getPacketSender();
        const opening =
            !this.isOpen(player);

        const stock = this.displayEntries(shop, player).map((entry, slot) => {
            const definition = ItemDefinition.forId(entry.itemId);
            const price = definition ? this.buyPrice(player, shop, definition) : 0;
            return {
                slot, itemId: entry.itemId, quantity: entry.amount,
                defaultQuantity: shop.originalAmounts.get(entry.itemId) ?? 0,
                priceEach: price, sellPrice: definition ? this.sellPrice(shop, definition, player) : 0,
            };
        });
        const inventoryId = this.inventoryId(shop.definition.getId());
        player.setInterfaceId(this.MAIN_INTERFACE_ID);
        player.setStatus(PlayerStatus.SHOPPING);
        sender.sendVarbit(this.QUANTITY_VARBIT, this.quantityMode(player));
        // The sell inventory is a side modal, like the bank's, not the inventory tab's content
        // (rsprox 235/03438 t79, a normal world: 300 on 164:16 and 301 on 164:71 = 161:74, both
        // type 0, and t96 closes both).
        sender.sendSubInterface(targetUid, this.MAIN_INTERFACE_ID, 0)
            .sendSubInterface((161 << 16) | 74, this.SIDE_INTERFACE_ID, 0)
            // shop_main_init(inv, title, obj, int, boolean): every recorded call passes obj -1 and
            // int 0 (no highlighted item, no extra "Buy N"); the boolean adds "Buy 50", which
            // only the infinite-stock shops leave out (Farming Supplies, The Pandemonium).
            .sendInterfaceScript(1074, [inventoryId, this.title(shop.definition.getName()), -1, 0, this.offersBuyFifty(shop.definition.getId()) ? 1 : 0])
            .sendInterfaceFlagsRange((this.MAIN_INTERFACE_ID << 16) | 16, 0, 299, 1662)
            .sendInterfaceScript(149, [this.SIDE_INTERFACE_ID << 16, 93, 4, 7, 0, -1, "Value", "Sell 1", "Sell 5", "Sell 10", "Sell 50"])
            // Bit 6 enables op 6, which the client labels "Sell X" (Val:shopSellX).
            .sendInterfaceFlagsRange(this.SIDE_INTERFACE_ID << 16, 0, 27,
                this.offersSellX(shop) ? 1086 | (1 << this.SELL_X_OP) : 1086)
            .sendItemContainer(player.getInventory(), this.INVENTORY_INTERFACE_ID);
        player.getSession().sendClientPacket(encodeShopOpen(
            String(shop.definition.getId()), this.title(shop.definition.getName()),
            this.currencyItemId(shop.definition.getCurrency()), this.isGeneralStore(shop), 1, 1, stock, inventoryId
        ));
        if (opening) Sounds.sendSound(player, Sound.CONTAINER_OPEN);
        return true;
    }

    /**
     * The inventory the cache's shop scripts are given for a shop: its live one when
     * shop-inventories.json names it (an infinite shop's, which they draw with no counts),
     * otherwise the shop wire's shared 516.
     */
    public static inventoryId(shopId: number): number {
        if (!this.liveInventories) {
            const file = GameConstants.DEFINITIONS_DIRECTORY + "shop-inventories.json";
            const data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
            this.liveInventories = new Map(Object.entries(data.inventories ?? {}).map(([id, name]) => [Number(id), String(name)]));
        }
        const name = this.liveInventories.get(shopId);
        return (name ? CacheDefinitions.getInventoryId(name) : null) ?? this.SHOP_WIRE_INVENTORY;
    }

    /**
     * Whether a shop's items offer "Buy 50": not when its inventory is an infinite-stock one
     * (script 5022's enums), as in the recorded Farming Supplies and The Pandemonium calls.
     */
    public static offersBuyFifty(shopId: number): boolean {
        const inventoryId = this.inventoryId(shopId);
        if (inventoryId === this.SHOP_WIRE_INVENTORY) return true;
        return !this.INFINITE_STOCK_INVENTORY_ENUMS.some((id) => CacheDefinitions.getEnumValues(id).get(inventoryId) === 1);
    }

    /**
     * The title a shop shows: its name without the Wiki's " (shop)" disambiguation ("Slayer
     * Equipment", "Oziach"), which the shop data keeps to tell the shop from its owner.
     */
    private static title(name: string): string {
        return name.replace(/ \(shop\)$/, "");
    }

    private static refresh(shopId: number): void {
        const changed = this.shopsById.get(shopId);
        if (!changed) return;
        if (this.stockSources.length === 0) {
            this.refreshViewers(shopId);
            return;
        }
        for (const [id, shop] of this.shopsById) {
            if (id === shopId || shop.stock === changed.stock) this.refreshViewers(id);
        }
    }

    private static refreshViewers(shopId: number): void {
        const shop = this.shopsById.get(shopId);
        const viewers = this.viewersByShopId.get(shopId);
        if (!shop || !viewers) {
            return;
        }
        for (const player of Array.from(viewers)) {
            if (
                !this.isOpen(player) ||
                this.activeShopByPlayer.get(player) !== shopId
            ) {
                this.close(player);
                continue;
            }
            this.openInterface(
                player,
                shop,
                false,
                this.activeTargetByPlayer.get(player) ?? ((161 << 16) | 16)
            );
        }
    }

    /**
     * The stock this player sees, in slot order. An item the shop stocks keeps its slot at 0
     * when sold out, as in OSRS; items players sold in leave when gone.
     */
    private static displayEntries(shop: RuntimeShop, player: any): DisplayEntry[] {
        const entries: DisplayEntry[] = [];
        for (const itemId of shop.order) {
            const amount = shop.stock.get(itemId) ?? 0;
            if ((amount > 0 || shop.originalAmounts.has(itemId)) && this.stockVisible(player, shop, itemId)) {
                entries.push({ itemId, amount });
            }
        }
        return entries;
    }

    /**
     * "shop:stock-visible": content may hide stock from one player (the Lost Property shop
     * lists only what the player has unlocked; some stock waits for a quest). Hidden stock
     * takes no slot, so it can't be bought either.
     */
    private static stockVisible(player: any, shop: RuntimeShop, itemId: number): boolean {
        const request = { player, shopId: shop.definition.getId(), shopName: shop.definition.getName(), itemId, amount: shop.stock.get(itemId) ?? 0, visible: true };
        PluginManager.emitCustomEvent("shop:stock-visible", request);
        return request.visible !== false;
    }

    private static itemAtDisplaySlot(
        player: any,
        shop: RuntimeShop,
        slot: number
    ): DisplayEntry | null {
        return Number.isInteger(slot) && slot >= 0
            ? this.displayEntries(shop, player)[slot] ?? null
            : null;
    }

    private static priceCheck(
        player: any,
        shop: RuntimeShop,
        itemId: number,
        fromShop: boolean,
        item?: any
    ): void {
        if (!fromShop) {
            // A note sells as the item it stands for.
            itemId = ItemDefinition.forId(itemId).unNote();
        }
        if (!fromShop && shop.definition.getCurrency() === "COINS" && this.isBloodMoneyShopItem(itemId)) {
            player.sendMessage("PK shop items cannot be sold for coins.");
            return;
        }
        if (!fromShop && !this.buysItem(shop, itemId)) {
            player.sendMessage(this.sellRefusal(shop));
            return;
        }
        const definition = ItemDefinition.forId(itemId);
        if (!fromShop && !this.canSell(shop, item, player)) {
            player.sendMessage(
                "This item cannot be sold to a shop."
            );
            return;
        }
        const price = fromShop ? this.buyPrice(player, shop, definition) : this.sellPrice(shop, definition, player);
        if ((!fromShop && this.isOwnCurrency(shop, itemId))
            || (price <= 0 && !((fromShop || this.stockPriced(shop)) && this.itemPrice(shop, definition) > 0))) {
            player.sendMessage("This item has no value.");
            return;
        }
        const unit = this.currencyUnit(shop.definition.getCurrency());
        if (unit) {
            const named = unit === "coins" && price === 1 ? "coin" : unit;
            player.sendMessage(
                `${definition.getName()}: ${fromShop ? "currently costs" : "shop will buy for"} ` +
                `${Misc.insertCommasToNumber(String(price))} ${named}.`
            );
            return;
        }
        player.sendMessage(
            `${definition.getName()}${fromShop ? " currently costs " : ": shop will buy for "}` +
            `${Misc.insertCommasToNumber(String(price))} x ` +
            `${this.currencyName(shop.definition.getCurrency())}.`
        );
    }

    private static buyItem(
        player: any,
        shop: RuntimeShop,
        itemId: number,
        amount: number
    ): void {
        const definition = ItemDefinition.forId(itemId);
        // An item with no price of its own is never sold; content may still make a priced one free ("shop:buy-price").
        if (this.itemPrice(shop, definition) <= 0 || !this.stockVisible(player, shop, itemId)) {
            return;
        }
        const price = this.buyPrice(player, shop, definition);

        if (typeof amount !== "number" || !Number.isInteger(amount) || amount <= 0) {
            return;
        }
        let quantity = Math.min(amount, this.MAX_BUY_AMOUNT);
        if (quantity <= 0) {
            return;
        }
        let available = shop.stock.get(itemId) ?? 0;
        if (available <= 0) {
            player.sendMessage(
                "This item is currently out of stock. Come back later."
            );
            return;
        }
        // "shop:buy-limit": a plugin may lower how many of the stock this player can buy (an
        // Ironman buys only the shop's own stock, not what players sold it).
        const limit = {
            player, shopId: shop.definition.getId(), itemId, available,
            original: shop.originalAmounts.get(itemId) ?? 0, limit: available, message: null as string | null,
        };
        PluginManager.emitCustomEvent("shop:buy-limit", limit);
        if (limit.limit < available) {
            available = Math.max(0, limit.limit);
            if (available <= 0) {
                if (limit.message) player.sendMessage(limit.message);
                return;
            }
        }
        quantity = Math.min(quantity, available);
        const purchase = this.affordablePurchase(player, shop, definition, price, quantity);
        quantity = purchase.count;
        if (quantity <= 0) {
            const unit = this.currencyUnit(shop.definition.getCurrency());
            player.sendMessage(unit ? `You don't have enough ${unit}.` : "You can't afford that.");
            return;
        }

        // Content may change the delivered item or bundle size; capacity upgrades opt into a delivery receipt.
        const delivery = { player, shopId: shop.definition.getId(), currency: shop.definition.getCurrency(), itemId, deliverId: itemId, amount: 1, captureDelivery: false, quantity };
        PluginManager.emitCustomEvent("shop:delivery", delivery);
        // Food, potions and unstackable ammo bought more than one at a time come as notes (ShopStockRules).
        if (delivery.deliverId === itemId && quantity > 1) {
            const noteId = notedDelivery(itemId);
            if (noteId > 0) delivery.deliverId = noteId;
        }
        const deliverId = Number.isInteger(delivery.deliverId) && delivery.deliverId > 0 ? delivery.deliverId : itemId;
        const perPurchase = Number.isInteger(delivery.amount) && delivery.amount > 0 ? delivery.amount : 1;
        const delivered = ItemDefinition.forId(deliverId);
        const inventory = player.getInventory();
        if (delivered.isStackable?.()) {
            const maxByInt = Math.floor(this.MAX_BUY_AMOUNT / perPurchase);
            const clampedReq = Math.min(quantity, maxByInt);
            const addable = inventory.getAddableAmount(new Item(deliverId, clampedReq * perPurchase));
            quantity = Math.min(clampedReq, Math.floor(addable / perPurchase));
            if (quantity <= 0) {
                inventory.full();
                return;
            }
        } else {
            quantity = Math.min(quantity, Math.floor(inventory.getFreeSlots() / perPurchase));
            if (quantity <= 0) {
                inventory.full();
                return;
            }
        }

        const removed = this.takeStock(player, shop, itemId, quantity);
        if (removed <= 0) {
            return;
        }
        const due = purchase.totalFor(removed);
        const payment = {
            player, shopId: shop.definition.getId(), shopName: shop.definition.getName(),
            currency: shop.definition.getCurrency(), amount: due, handled: false,
        };
        PluginManager.emitCustomEvent("shop:pay", payment);
        if (payment.handled !== true) this.removeCurrency(player, shop.definition.getCurrency(), due);
        // Opt-in receipt for one nonstackable item: retain the actual newly filled slot and object.
        const deliveredSlot = delivery.captureDelivery && removed === 1 && perPurchase === 1 && !delivered.isStackable?.()
            ? inventory.getEmptySlot() : -1;
        inventory.adds(deliverId, removed * perPurchase);
        const deliveredItem = deliveredSlot >= 0 ? inventory.getItems()[deliveredSlot] : null;
        PluginManager.emitCustomEvent("shop:purchase", {
            player, shopId: shop.definition.getId(), shopName: shop.definition.getName(),
            itemId, amount: removed, originalStock: (shop.originalAmounts.get(itemId) ?? 0) > 0,
            currency: shop.definition.getCurrency(),
            ...(delivery.captureDelivery ? { deliverId, deliveredSlot, deliveredItem } : {}),
        });
        Sounds.sendSound(player, Sound.PICK_UP_ITEM);
        this.refresh(shop.definition.getId());
        this.ensureRestockTask();
    }

    /**
     * The price of each of up to `quantity` the player can pay for, in order. A shop whose price follows its
     * stock charges each one at the stock it is taken from, so a large purchase costs more per item.
     */
    private static affordablePurchase(
        player: any,
        shop: RuntimeShop,
        definition: ItemDefinition,
        first: number,
        quantity: number
    ): { count: number; totalFor: (n: number) => number } {
        const rawFunds = this.currencyAmount(player, shop.definition.getCurrency()) + this.extraFunds(player, shop);
        const funds = Math.min(rawFunds, this.MAX_BUY_AMOUNT);
        const varies = this.ratedBuyPrice(shop, definition, 0) !== null
            && (shop.definition.getSalesPolicy().changePer ?? 0) > 0;
        if (!varies) {
            const count = first > 0
                ? Math.min(quantity, Math.floor(funds / first))
                : quantity;
            return {
                count: Math.max(0, count),
                totalFor: (n: number) => n * first,
            };
        }
        const prefix: number[] = [0];
        let total = 0;
        for (let bought = 0; bought < quantity; bought++) {
            const each = bought === 0 ? first : this.buyPrice(player, shop, definition, bought);
            if (total + each > funds || total + each > this.MAX_BUY_AMOUNT) break;
            total += each;
            prefix.push(total);
        }
        return {
            count: prefix.length - 1,
            totalFor: (n: number) => prefix[Math.min(n, prefix.length - 1)] ?? 0,
        };
    }

    private static sellItem(
        player: any,
        shop: RuntimeShop,
        item: any,
        amount: number,
        customAmount = false
    ): void {
        const itemId = item?.getId?.();
        if (!Number.isInteger(itemId)) {
            return;
        }
        // A note sells as the item it stands for.
        const stockId = ItemDefinition.forId(itemId).unNote();
        if (shop.definition.getCurrency() === "COINS" && this.isBloodMoneyShopItem(stockId)) {
            player.sendMessage("PK shop items cannot be sold for coins.");
            return;
        }
        if (!this.buysItem(shop, stockId)) {
            player.sendMessage(this.sellRefusal(shop));
            return;
        }
        const definition = ItemDefinition.forId(stockId);
        if (!this.canSell(shop, item, player)) {
            player.sendMessage("This item cannot be sold.");
            return;
        }

        const inventory = player.getInventory();
        const slot = inventory.getItems().indexOf(item);
        if (slot < 0) {
            return;
        }
        // A stack sells from its own slot; unstackable items (one per slot)
        // start at the clicked slot and continue through the others.
        const slots = item.getDefinition().isStackable()
            ? [slot]
            : [slot, ...inventory.getItems().map((_, index) => index).filter((index) => index !== slot)];
        const sellable = slots.filter((index) => {
            const held = inventory.getItems()[index];
            return held?.getId() === itemId && this.canSell(shop, held, player);
        });
        const held = sellable.reduce((total, index) => total + inventory.getItems()[index].getAmount(), 0);
        const maxAmount = customAmount ? 0x7fffffff : this.MAX_ACTION_AMOUNT;
        let quantity = Math.min(this.normalizeAmount(amount), maxAmount, held);
        if (quantity <= 0) {
            return;
        }
        const price = this.sellPrice(shop, definition, player);
        // Wiki (Lumbridge General Store, Bandit Duty Free): a stocked pot, jug or chisel is "bought at" 0 coins. A
        // stock-priced shop refuses only an item of no value, not one its formula rounds down to 0.
        if (this.isOwnCurrency(shop, stockId) || (this.stockPriced(shop) ? this.itemPrice(shop, definition) <= 0 : price <= 0)) {
            player.sendMessage("This item has no value.");
            return;
        }
        if ((shop.stock.get(stockId) ?? 0) <= 0 && shop.order.length >= this.MAX_SHOP_ITEMS) {
            player.sendMessage("The shop is currently full.");
            return;
        }

        // A multi-item sale changes the price after each unit, even when content
        // restores stock after the transaction (the league keep-stock hook).
        let payment = quantity * price;
        if (this.stockPriced(shop)) {
            if (customAmount && quantity > this.MAX_ACTION_AMOUNT) {
                payment = this.bulkSellPayment(shop, definition, player, price, quantity);
            } else {
                payment = 0;
                for (let offset = 0; offset < quantity; offset++) {
                    payment += this.sellPrice(shop, definition, player, offset);
                }
            }
        }
        if (customAmount && !this.sellXPaymentFits(player, shop, payment)) {
            player.sendMessage("You don't have enough inventory space.");
            return;
        }
        if (!this.canReceivePayment(player, shop.definition.getCurrency(), sellable, quantity, payment)) {
            player.sendMessage("You don't have enough inventory space.");
            return;
        }

        let remaining = quantity;
        for (const index of sellable) {
            if (remaining <= 0) break;
            const taken = Math.min(remaining, inventory.getItems()[index].getAmount());
            inventory.deleteAtSlot(index, taken, false);
            remaining -= taken;
        }
        inventory.refreshItems();
        this.addCurrency(
            player,
            shop.definition.getCurrency(),
            payment
        );
        // Content may keep the stock as it was on a sale too ("shop:keep-stock" with `selling`, a
        // league's shops whose stock never changes): the item is paid for and not added.
        const keep = { player, shopId: shop.definition.getId(), itemId: stockId, amount: quantity, keep: false, selling: true };
        PluginManager.emitCustomEvent("shop:keep-stock", keep);
        if (!keep.keep) this.addStock(shop, stockId, quantity);
        PluginManager.emitCustomEvent("shop:sale", { player, shopId: shop.definition.getId(), shopName: shop.definition.getName(), itemId: stockId, amount: quantity });
        Sounds.sendSound(player, Sound.DROP_ITEM);
        this.refresh(shop.definition.getId());
        this.ensureRestockTask();
    }

    /** Custom Sell X amounts must not take any currency past the 32-bit maximum. */
    private static sellXPaymentFits(player: any, shop: RuntimeShop, payment: number): boolean {
        const max = 0x7fffffff;
        if (!Number.isFinite(payment) || payment < 0 || payment > max) return false;
        const currency = shop.definition.getCurrency();
        const handler = this.currencyHandlers.get(currency);
        const currencyItem = handler ? handler.itemId : this.currencyItemId(currency);
        if (currencyItem > 0) return true; // canReceivePayment checks inventory and inventory space
        let balance: number;
        if (handler) balance = Math.max(0, Number(handler.amount(player)) || 0);
        else if (currency === "POINTS") balance = this.currencyAmount(player, currency);
        else return true;
        return balance + payment <= max;
    }

    /**
     * The exact sum of a large Sell X sale. The Wiki price only moves one way as the shop's stock
     * rises, so runs of units with the same price are found by binary search and added at once.
     */
    private static bulkSellPayment(shop: RuntimeShop, definition: ItemDefinition, player: any, first: number, quantity: number): number {
        const last = quantity - 1;
        const rawLast = this.ratedSellPrice(shop, definition, last);
        if (this.ratedSellPrice(shop, definition, 0) === rawLast) {
            return quantity * first;
        }

        let total = 0;
        let offset = 0;
        let previousRaw: number | null = null;
        let previousPrice = 0;
        while (offset < quantity) {
            const raw = this.ratedSellPrice(shop, definition, offset);
            const each = offset === 0 ? first
                : raw === previousRaw ? previousPrice
                : this.sellPrice(shop, definition, player, offset);
            let end = last;
            if (rawLast !== raw) {
                let good = offset;
                let bad = last;
                let step = 1;
                while (good + 1 < bad) {
                    const probe = Math.min(bad, good + step);
                    if (this.ratedSellPrice(shop, definition, probe) !== raw) {
                        bad = probe;
                        break;
                    }
                    good = probe;
                    step *= 2;
                }
                while (bad - good > 1) {
                    const mid = good + Math.floor((bad - good) / 2);
                    if (this.ratedSellPrice(shop, definition, mid) === raw) good = mid;
                    else bad = mid;
                }
                end = good;
            }
            total += each * (end - offset + 1);
            if (total > 0x7fffffff) return 0x7fffffff + 1;
            offset = end + 1;
            previousRaw = raw;
            previousPrice = each;
        }
        return total;
    }

    private static restockShop(shop: RuntimeShop): boolean {
        const itemIds = new Set([...shop.order, ...shop.originalAmounts.keys()]);
        let changed = false;
        let pending = false;
        for (const itemId of itemIds) {
            const original = shop.originalAmounts.get(itemId) ?? 0;
            const current = shop.stock.get(itemId) ?? 0;
            const decrease = current > original;
            const increase = current < original;
            if (!decrease && !increase) {
                shop.changeTimers.delete(itemId);
                continue;
            }

            pending = true;
            const interval = this.stockChangeIntervalTicks(shop, itemId, decrease);
            let timer = Number(shop.changeTimers.get(itemId) ?? interval);
            if (!Number.isFinite(timer) || timer <= 0) {
                timer = interval;
            }
            timer--;
            if (timer <= 0) {
                changed = decrease
                    ? this.removeStock(shop, itemId, 1) > 0 || changed
                    : this.addStock(shop, itemId, 1) || changed;
                timer = interval;
            }

            const next = shop.stock.get(itemId) ?? 0;
            if ((decrease && next > original) || (increase && next < original)) {
                shop.changeTimers.set(itemId, timer);
            } else {
                shop.changeTimers.delete(itemId);
            }
        }
        if (changed) {
            this.refresh(shop.definition.getId());
        }
        return pending;
    }

    private static stockChangeIntervalTicks(
        shop: RuntimeShop,
        itemId: number,
        decrease: boolean
    ): number {
        if (
            decrease &&
            this.deletesItems(shop) &&
            !shop.originalAmounts.has(itemId)
        ) {
            return Math.max(1, shop.definition.getSoldItemDestockTicks());
        }
        const configured = decrease
            ? shop.itemRestockTicks.get(itemId) ??
              shop.definition.getDefaultDestockTicks()
            : shop.itemRestockTicks.get(itemId) ??
              shop.definition.getDefaultRestockTicks();
        return Math.max(1, Number(configured));
    }

    private static addStock(shop: RuntimeShop, itemId: number, amount: number): boolean {
        const quantity = this.normalizeAmount(amount);
        if (quantity <= 0) {
            return false;
        }
        const current = shop.stock.get(itemId) ?? 0;
        if (current <= 0 && shop.order.length >= this.MAX_SHOP_ITEMS) {
            return false;
        }
        if (!shop.order.includes(itemId)) {
            shop.order.push(itemId);
        }
        shop.stock.set(
            itemId,
            Math.min(Number.MAX_SAFE_INTEGER, current + quantity)
        );
        return true;
    }

    /**
     * Takes a purchase out of the stock: what was bought. Content may keep the shop's own stock
     * ("shop:keep-stock" { player, shopId, itemId, amount, keep }, a league's shops that never
     * deplete): then only stock above the shop's own amount (what players sold it) goes. A sale
     * asks the same event with `selling: true` (sellItem).
     */
    private static takeStock(player: any, shop: RuntimeShop, itemId: number, amount: number): number {
        const request = { player, shopId: shop.definition.getId(), itemId, amount, keep: false };
        PluginManager.emitCustomEvent("shop:keep-stock", request);
        if (!request.keep && this.unlimitedOwnStock(shop, itemId)) {
            // Unlimited stock: the shop's own stock stays; only what players sold it goes.
            const current = shop.stock.get(itemId) ?? 0;
            const taken = Math.min(current, this.normalizeAmount(amount));
            const surplus = Math.max(0, current - (shop.originalAmounts.get(itemId) ?? 0));
            if (Math.min(taken, surplus) > 0) this.removeStock(shop, itemId, Math.min(taken, surplus));
            return taken;
        }
        if (!request.keep) return this.removeStock(shop, itemId, amount);
        const current = shop.stock.get(itemId) ?? 0;
        const taken = Math.min(current, this.normalizeAmount(amount));
        const surplus = Math.max(0, current - (shop.originalAmounts.get(itemId) ?? 0));
        if (Math.min(taken, surplus) > 0) this.removeStock(shop, itemId, Math.min(taken, surplus));
        return taken;
    }

    /** Whether this item is part of the shop's own stock and stocked without limit (ShopStockRules). */
    private static unlimitedOwnStock(shop: RuntimeShop, itemId: number): boolean {
        const original = shop.originalAmounts.get(itemId) ?? 0;
        return original >= UNLIMITED_STOCK && hasUnlimitedStock(shop.definition.getId(), itemId);
    }

    private static removeStock(shop: RuntimeShop, itemId: number, amount: number): number {
        const quantity = this.normalizeAmount(amount);
        const current = shop.stock.get(itemId) ?? 0;
        const removed = Math.min(current, quantity);
        if (removed <= 0) {
            return 0;
        }
        const remaining = current - removed;
        if (remaining <= 0) {
            shop.stock.delete(itemId);
            if (!shop.originalAmounts.has(itemId)) {
                // In place: versions sharing a stock (shareStock) hold this same array.
                const slot = shop.order.indexOf(itemId);
                if (slot >= 0) shop.order.splice(slot, 1);
            }
        } else {
            shop.stock.set(itemId, remaining);
        }
        return removed;
    }

    /**
     * Shops that sell for a currency other than coins and still buy items for it: the TzHaar shops (tokkul) and
     * Tai Bwo Wannai's cooperative (trading sticks). Other reward shops (minigame points, tickets) buy nothing back,
     * unless the Wiki gives the shop a buy percentage (`specialistBuyback`) or their plugin says the shop does
     * ("shop:buys-back" { shopId, shopName, currency, itemId, buys }).
     */
    private static readonly BUYBACK_CURRENCIES = new Set(["COINS", "TOKKUL", "TRADING STICKS", "BLOOD_MONEY"]);

    /**
     * A shop buys what it lists, including items it lists at 0 (Gerrant's raw fish). A reward shop doesn't: it paid
     * 85% of an item's coin value in its own currency, so coal sold to Petrified Pete minted Volcanic Mine points,
     * and arrows sold at the Ranging Guild turned coins into archery tickets.
     */
    private static buysItem(shop: RuntimeShop, itemId: number): boolean {
        // Wiki StoreLines all "buy=N/A": Farming Supplies, the inns and pubs refuse every sale.
        if (shop.definition.getSalesPolicy().buysNothing === true && !this.buysNothingBuyback(shop, itemId)) return false;
        if (!this.BUYBACK_CURRENCIES.has(String(shop.definition.getCurrency()).toUpperCase())) {
            const request = {
                shopId: shop.definition.getId(), shopName: shop.definition.getName(),
                currency: shop.definition.getCurrency(), itemId, buys: this.specialistBuyback(shop) > 0,
            };
            PluginManager.emitCustomEvent("shop:buys-back", request);
            if (request.buys !== true) return false;
        }
        return this.isGeneralStore(shop) || shop.originalAmounts.has(itemId);
    }

    /**
     * Content may let a shop marked buysNothing buy back specific items anyway ("shop:buys-nothing-buyback"
     * { shopId, shopName, currency, itemId, buys }, e.g. Val's Endgame Armour Shop buying its own stock back).
     * The shop still only buys what it lists (or, for a general store, anything), so it never becomes a general store.
     */
    private static buysNothingBuyback(shop: RuntimeShop, itemId: number): boolean {
        const request = {
            shopId: shop.definition.getId(), shopName: shop.definition.getName(),
            currency: shop.definition.getCurrency(), itemId, buys: false,
        };
        PluginManager.emitCustomEvent("shop:buys-nothing-buyback", request);
        return request.buys === true;
    }

    /**
     * The Wiki's "Buys at" (per mille) for a shop paying in its own reward currency, 0 where it has none. Wiki
     * StoreTableHead: Grace's Graceful Clothing, Prospector Percy's Nugget Shop, the Mining Guild Mineral Exchange
     * and Dusuri's Star Shop buy their stock back at 80% (a graceful hood bought for 35 marks sells for 28); Petrified
     * Pete's Ore Shop buys at 0%. The TzHaar and Tai Bwo Wannai shops are priced by value (`valueRates`).
     */
    private static specialistBuyback(shop: RuntimeShop): number {
        if (this.BUYBACK_CURRENCIES.has(String(shop.definition.getCurrency()).toUpperCase())) return 0;
        const multiplier = shop.definition.getSalesPolicy().buysAt;
        return Number.isSafeInteger(multiplier) && Number(multiplier) > 0 ? Number(multiplier) : 0;
    }

    /**
     * Why a sale is refused: a shop that buys nothing, "You cannot sell to this shop." (rsprox 227/01840 Temple
     * Supplies, 234/03299 Mairin's Market, both on Value and Sell); one that buys only some items, "You can't sell this
     * item to this shop." (cache script9714's wording; no recording).
     */
    private static sellRefusal(shop: RuntimeShop): string {
        if (shop.definition.getSalesPolicy().buysNothing === true && !this.buysNothingBuyback(shop, -1)) {
            return "You cannot sell to this shop.";
        }
        const buysAnything = this.BUYBACK_CURRENCIES.has(String(shop.definition.getCurrency()).toUpperCase())
            || [...shop.originalAmounts.keys()].some((stocked) => this.buysItem(shop, stocked));
        return buysAnything ? "You can't sell this item to this shop." : "You cannot sell to this shop.";
    }

    private static isBloodMoneyShopItem(itemId: number): boolean {
        return this.BLOOD_MONEY_SHOP_IDS.some((shopId) =>
            ShopDefinition.forId(shopId)?.getCurrency() === "BLOOD_MONEY" &&
            ShopDefinition.forId(shopId)?.getOriginalStock().some((stock) => stock.id === itemId)
        );
    }

    private static deletesItems(shop: RuntimeShop): boolean {
        return this.isGeneralStore(shop);
    }

    /** General stores buy any item; the shop data only marks them by name. */
    private static isGeneralStore(shop: RuntimeShop): boolean {
        const configured = shop.definition.getSalesPolicy().generalStore;
        if (configured != null) return configured;
        return shop.definition.getId() === ShopIdentifiers.GENERAL_STORE ||
            /general store/i.test(shop.definition.getName());
    }

    /** `player` (when known) and `currency` let content refuse a sale for one player (a league relic's shops that buy nothing for gold). */
    private static canSell(shop: RuntimeShop, item: Item, player: any = null): boolean {
        if (!item || item.isUntradeable()) return false;
        // Wiki (Amylase pack): untradeable stock "can only be sold back to Grace's Graceful Clothing". A shop that
        // buys its stock back for its own currency takes the items it lists, though no other shop would.
        const ownStock = this.specialistBuyback(shop) > 0
            && shop.originalAmounts.has(ItemDefinition.forId(item.getId()).unNote());
        const request = {
            player, shopId: shop.definition.getId(), shopName: shop.definition.getName(), currency: shop.definition.getCurrency(),
            itemId: item.getId(), sellable: ownStock || item.isSellable(),
        };
        PluginManager.emitCustomEvent("shop:can-sell", request);
        return request.sellable === true;
    }

    /**
     * What this player pays for one: the item's price, as content may change it ("shop:buy-price",
     * a league relic's free coin shops). Never below 0. `bought` is how many of it this purchase has
     * already taken, for a shop whose price follows its stock.
     */
    private static buyPrice(player: any, shop: RuntimeShop, definition: ItemDefinition, bought = 0): number {
        const price = this.ratedBuyPrice(shop, definition, bought) ?? this.itemPrice(shop, definition);
        const request = {
            player, shopId: shop.definition.getId(), shopName: shop.definition.getName(), currency: shop.definition.getCurrency(),
            itemId: definition.getId(), price,
        };
        PluginManager.emitCustomEvent("shop:buy-price", request);
        return Number.isSafeInteger(request.price) && request.price >= 0 ? request.price : price;
    }

    /** The shop's own currency item (coins to a coin shop): never bought, even where the price formula would allow 0. */
    private static isOwnCurrency(shop: RuntimeShop, itemId: number): boolean {
        const currencyId = this.currencyHandlers.get(shop.definition.getCurrency())?.itemId
            ?? this.currencyItemId(shop.definition.getCurrency());
        return currencyId > 0 && ItemDefinition.forId(itemId).unNote() === currencyId;
    }

    /**
     * Currencies a shop prices from the item's value: coins, the TzHaar shops' tokkul and Tai Bwo Wannai's
     * trading sticks. Their Wiki rates set both prices. Reward currencies are priced per item instead.
     */
    private static readonly VALUE_PRICED_CURRENCIES = new Set(["COINS", "TOKKUL", "TRADING STICKS"]);

    /** The Wiki rates that price this shop, or null where it has none (the legacy core shops, reward currencies). */
    private static valueRates(shop: RuntimeShop): Readonly<ShopSalesPolicy> | null {
        return this.VALUE_PRICED_CURRENCIES.has(String(shop.definition.getCurrency()).toUpperCase())
            ? shop.definition.getSalesPolicy()
            : null;
    }

    /** How far the shop's stock of an item is above (positive) or below (negative) its normal stock, 0 for items it doesn't list. */
    private static stockOffset(shop: RuntimeShop, itemId: number, change: number): number {
        return (shop.stock.get(itemId) ?? 0) + change - (shop.originalAmounts.get(itemId) ?? 0);
    }

    /**
     * Wiki (Shop § Pricing, Shop calculator): buying one costs value × (sells at − change per × items above the
     * normal stock), rising the same way for each item below it, rounded down. It never costs more than
     * value × (sells at + 500%), nor less than 1 coin, 10% of value, or value × (sells at − 100%).
     * A per-item price is the price as it stands. Null where the shop's rates don't price it.
     */
    private static ratedBuyPrice(shop: RuntimeShop, definition: ItemDefinition, bought: number): number | null {
        const sellsAt = this.valueRates(shop)?.sellsAt;
        if (sellsAt == null || (shop.itemPrices.get(definition.getId()) ?? 0) > 0) return null;
        const value = Number(definition.getValue?.() ?? 0);
        if (!(value > 0)) return 0;
        const changePer = shop.definition.getSalesPolicy().changePer ?? 0;
        const rate = sellsAt - changePer * this.stockOffset(shop, definition.getId(), -bought);
        const highest = Math.floor(value * (sellsAt + 5000) / 1000);
        const lowest = Math.max(1, Math.floor(value / 10), Math.floor(value * (sellsAt - 1000) / 1000));
        return Math.min(highest, Math.max(lowest, Math.floor(value * rate / 1000)));
    }

    /**
     * Wiki (Shop § Pricing, Shop calculator): selling one pays value × (buys at − change per × items above the
     * normal stock), rising the same way for each item below it, rounded down. Never more than value plus the buy
     * rate, nor less than 10% of value. Null where the shop's rates don't price it.
     */
    private static ratedSellPrice(shop: RuntimeShop, definition: ItemDefinition, sold: number): number | null {
        const buysAt = this.valueRates(shop)?.buysAt;
        if (buysAt == null) return null;
        const value = Number(definition.getValue?.() ?? 0);
        if (!(value > 0)) return 0;
        const changePer = shop.definition.getSalesPolicy().changePer ?? 0;
        const rate = buysAt - changePer * this.stockOffset(shop, definition.getId(), sold);
        const highest = Math.floor(value * (1000 + buysAt) / 1000);
        return Math.max(Math.floor(value / 10), Math.min(highest, Math.floor(value * rate / 1000)));
    }

    /** A shop whose sale price follows its stock: it refuses only an item of no value, not one its formula rounds down to 0. */
    private static stockPriced(shop: RuntimeShop): boolean {
        return this.valueRates(shop)?.buysAt != null;
    }

    /** What this player is paid for one; `additionalStock` is how many of it this sale has already handed over. */
    private static sellPrice(shop: RuntimeShop, definition: ItemDefinition, player: any = null, additionalStock = 0): number {
        const price = this.uncappedSellPrice(shop, definition, player, additionalStock);
        const capped = this.capUnlimitedResale(shop, definition, price);
        // Content may set a final sale price after the unlimited-resale cap ("shop:sell-price-final",
        // e.g. Val's Endgame Armour Shop paying exactly its own buy price). Unchanged when nobody answers.
        const request = {
            player, shopId: shop.definition.getId(), shopName: shop.definition.getName(), currency: shop.definition.getCurrency(),
            itemId: definition.getId(), price: capped,
        };
        PluginManager.emitCustomEvent("shop:sell-price-final", request);
        return Number.isSafeInteger(request.price) && request.price >= 0 ? request.price : capped;
    }

    /** The lowest price, in each currency, any shop charges for an item it stocks without limit (built on first use). */
    private static lowestUnlimitedPrices: Map<string, Map<number, number>> | null = null;

    /**
     * Unlimited stock would make a cheaper shop an endless source: an item bought there for less than another
     * shop pays for it could be sold on forever. A coin shop therefore pays no more for an item than the
     * lowest price any coin shop charges for it without limit, less one coin. Items no shop stocks without
     * limit keep their price.
     */
    private static capUnlimitedResale(shop: RuntimeShop, definition: ItemDefinition, price: number): number {
        if (price <= 0 || String(shop.definition.getCurrency()).toUpperCase() !== "COINS") return price;
        if (!this.lowestUnlimitedPrices) {
            const lowest = new Map<string, Map<number, number>>();
            for (const other of this.shopsById.values()) {
                const currency = String(other.definition.getCurrency()).toUpperCase();
                for (const [itemId, original] of other.originalAmounts) {
                    if (original < UNLIMITED_STOCK || !hasUnlimitedStock(other.definition.getId(), itemId)) continue;
                    const charged = this.shopCharge(other, ItemDefinition.forId(itemId));
                    if (!(charged > 0)) continue;
                    const byItem = lowest.get(currency) ?? new Map<number, number>();
                    byItem.set(itemId, Math.min(byItem.get(itemId) ?? Number.MAX_SAFE_INTEGER, charged));
                    lowest.set(currency, byItem);
                }
            }
            this.lowestUnlimitedPrices = lowest;
        }
        const lowest = this.lowestUnlimitedPrices.get("COINS")?.get(definition.unNote());
        return lowest === undefined ? price : Math.min(price, Math.max(0, lowest - 1));
    }

    /** What a shop charges for one of its stock at its normal stock, before per-player price hooks. */
    private static shopCharge(shop: RuntimeShop, definition: ItemDefinition): number {
        return this.ratedBuyPrice(shop, definition, 0) ?? this.itemPrice(shop, definition);
    }


    private static uncappedSellPrice(shop: RuntimeShop, definition: ItemDefinition, player: any = null, additionalStock = 0): number {
        const buyPrice = this.itemPrice(shop, definition);
        const buyback = this.specialistBuyback(shop);
        const price = this.ratedSellPrice(shop, definition, additionalStock) ?? (buyback > 0
            ? Math.floor(buyPrice * buyback / 1000)
            : buyPrice > 1 ? Math.floor(buyPrice * this.SALES_TAX) : buyPrice);
        const request = {
            player, shopId: shop.definition.getId(), shopName: shop.definition.getName(), currency: shop.definition.getCurrency(),
            itemId: definition.getId(), buyPrice, price,
        };
        PluginManager.emitCustomEvent("shop:sell-price", request);
        return Number.isSafeInteger(request.price) && request.price >= 0 ? request.price : price;
    }

    private static itemPrice(shop: RuntimeShop, definition: ItemDefinition): number {
        const override = shop.itemPrices.get(definition.getId());
        if (override != null && override > 0) {
            return override;
        }
        return shop.definition.getCurrency() === "BLOOD_MONEY"
            ? Number(definition.getBloodMoneyValue?.() ?? 0)
            : Number(definition.getValue?.() ?? 0);
    }

    /**
     * Coins have a unit too (rsprox: "Blood rune: currently costs 400 coins.", "Empty plant pot: currently costs 1
     * coin.", "Raw chicken: shop will buy for 0 coins.", "You don't have enough coins.").
     */
    private static currencyUnit(currency: ShopCurrency): string | null {
        return this.currencyHandlers.get(currency)?.unit ?? (currency === "COINS" ? "coins" : null);
    }

    /** `shop:extra-funds` { extra }: coins a plugin will take from somewhere other than the inventory. */
    private static extraFunds(player: any, shop: RuntimeShop): number {
        const request = {
            player, shopId: shop.definition.getId(), shopName: shop.definition.getName(),
            currency: shop.definition.getCurrency(), extra: 0,
        };
        PluginManager.emitCustomEvent("shop:extra-funds", request);
        const extra = Number(request.extra);
        return Number.isFinite(extra) && extra > 0 ? Math.floor(extra) : 0;
    }

    private static currencyAmount(player: any, currency: ShopCurrency): number {
        const handler = this.currencyHandlers.get(currency);
        if (handler) return Math.max(0, handler.amount(player) | 0);
        if (currency === "POINTS") {
            return Number(player.getAttribute(this.POINTS_ATTRIBUTE) ?? 0);
        }
        const itemId = this.currencyItemId(currency);
        return itemId > 0
            ? Number(player.getInventory()?.getAmount?.(itemId) ?? 0)
            : 0;
    }

    private static addCurrency(
        player: any,
        currency: ShopCurrency,
        amount: number
    ): void {
        const quantity = this.normalizeAmount(amount);
        if (quantity <= 0) {
            return;
        }
        const handler = this.currencyHandlers.get(currency);
        if (handler) {
            handler.add(player, quantity);
            return;
        }
        if (currency === "POINTS") {
            player.setAttribute(this.POINTS_ATTRIBUTE, this.currencyAmount(player, currency) + quantity);
            return;
        }
        const itemId = this.currencyItemId(currency);
        if (itemId > 0) {
            player.getInventory().adds(itemId, quantity);
        }
    }

    private static removeCurrency(
        player: any,
        currency: ShopCurrency,
        amount: number
    ): void {
        const quantity = this.normalizeAmount(amount);
        if (quantity <= 0) {
            return;
        }
        const handler = this.currencyHandlers.get(currency);
        if (handler) {
            handler.remove(player, quantity);
            return;
        }
        if (currency === "POINTS") {
            player.setAttribute(this.POINTS_ATTRIBUTE, Math.max(0, this.currencyAmount(player, currency) - quantity));
            return;
        }
        const itemId = this.currencyItemId(currency);
        if (itemId > 0) {
            player.getInventory().deleteNumber(itemId, quantity);
        }
    }

    /**
     * Preview the same slot deletions as the sale, then ask the actual container
     * whether its complete payment fits, including metadata and stack limits.
     */
    private static canReceivePayment(player: any, currency: ShopCurrency, slots: number[], quantity: number, payment: number): boolean {
        const itemId = this.currencyHandlers.get(currency)?.itemId ?? this.currencyItemId(currency);
        if (!(itemId > 0)) return true;
        const inventory = player.getInventory();
        const preview = new Inventory(player).setItems(inventory.getCopiedItems());
        let remaining = quantity;
        for (const slot of slots) {
            if (remaining <= 0) break;
            const taken = Math.min(remaining, preview.getItems()[slot].getAmount());
            preview.deleteAtSlot(slot, taken, false);
            remaining -= taken;
        }
        return remaining === 0 && preview.getAddableAmount(new Item(itemId, payment)) === payment;
    }

    private static currencyItemId(currency: ShopCurrency): number {
        if (currency === "COINS") {
            return ItemIdentifiers.COINS;
        }
        if (currency === "BLOOD_MONEY") {
            return ItemIdentifiers.BLOOD_MONEY;
        }
        return -1;
    }

    private static currencyName(currency: ShopCurrency): string {
        const handler = this.currencyHandlers.get(currency);
        if (handler) return handler.name;
        if (currency === "COINS") {
            return "Coins";
        }
        if (currency === "BLOOD_MONEY") {
            return "Blood money";
        }
        if (currency === "POINTS") {
            return "Points";
        }
        return "Currency";
    }

    private static ensureRestockTask(): void {
        if (this.restockTaskRunning) {
            return;
        }
        this.restockTaskRunning = true;
        TaskManager.submit(new ShopRestockTask());
    }

    private static normalizeAmount(value: number): number {
        return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
    }

    private static toUnsignedShort(value: number): number {
        return Number.isInteger(value) ? value & 0xffff : -1;
    }
}
