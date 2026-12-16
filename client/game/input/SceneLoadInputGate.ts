/**
 * Scene input while the map loads. OSRS draws "Loading - please wait." over its last frame while
 * it builds a new map (a teleport, any rebuild) and takes no game-world input until it is done:
 * no walking, no clicks on the world, the minimap or the world map. This client builds the scene
 * in workers, and a click on the minimap or the world during the load used to go through, so the
 * player walked off before the screen showed where they were (player report, Dec 2026).
 *
 * The renderer registers whether the player's map square is still being built (the same test the
 * loading box draws from); world, minimap and walk actions ask {@link isSceneInputBlocked}.
 */
import { MenuOpcode } from "../../ui/menu/MenuState";

type SceneLoadingProbe = () => boolean;

let probe: SceneLoadingProbe | undefined;

/** The renderer's test for "the player's map square is still being built". */
export function setSceneLoadingProbe(next: SceneLoadingProbe | undefined): void {
    probe = next;
}

/** Whether game-world input is ignored now: the scene around the player is still loading. */
export function isSceneInputBlocked(): boolean {
    if (!probe) return false;
    try {
        return probe() === true;
    } catch {
        return false;
    }
}

/**
 * Menu actions on the game world: walking (Walk here, which the minimap's click-to-walk also
 * sends), and every option on a loc, NPC, player or ground item, used or cast on it or not.
 * Examine needs no scene and widget options are not the world's, so those still go through.
 */
const SCENE_OPCODES: ReadonlySet<number> = new Set<number>([
    MenuOpcode.ItemUseOnGameObject, MenuOpcode.WidgetTargetOnGameObject,
    MenuOpcode.GameObjectFirstOption, MenuOpcode.GameObjectSecondOption, MenuOpcode.GameObjectThirdOption,
    MenuOpcode.GameObjectFourthOption, MenuOpcode.GameObjectFifthOption,
    MenuOpcode.ItemUseOnNpc, MenuOpcode.WidgetTargetOnNpc,
    MenuOpcode.NpcFirstOption, MenuOpcode.NpcSecondOption, MenuOpcode.NpcThirdOption,
    MenuOpcode.NpcFourthOption, MenuOpcode.NpcFifthOption,
    MenuOpcode.ItemUseOnPlayer, MenuOpcode.WidgetTargetOnPlayer,
    MenuOpcode.PlayerFirstOption, MenuOpcode.PlayerSecondOption, MenuOpcode.PlayerThirdOption,
    MenuOpcode.PlayerFourthOption, MenuOpcode.PlayerFifthOption, MenuOpcode.PlayerSixthOption,
    MenuOpcode.PlayerSeventhOption, MenuOpcode.PlayerEighthOption,
    MenuOpcode.ItemUseOnGroundItem, MenuOpcode.WidgetTargetOnGroundItem,
    MenuOpcode.GroundItemFirstOption, MenuOpcode.GroundItemSecondOption, MenuOpcode.GroundItemThirdOption,
    MenuOpcode.GroundItemFourthOption, MenuOpcode.GroundItemFifthOption,
    MenuOpcode.WalkHere,
]);

/** Whether a menu opcode (deprioritized or not) acts on the game world. */
export function isSceneMenuOpcode(opcode: number): boolean {
    return SCENE_OPCODES.has(opcode >= 2000 ? opcode - 2000 : opcode);
}
