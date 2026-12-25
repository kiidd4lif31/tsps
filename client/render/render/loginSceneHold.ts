/**
 * Fresh login: the server sends the scene's runtime objects (LOC_ADD_CHANGE / LOC_CHANGE /
 * LOC_DEL: Edgeville stalls, Safe Death Chest, Well of Goodwill, casino tables, trees, ...) right
 * after the player sync that starts the first scene build. When the first squares finish building
 * before those packets are handled, Edgeville is drawn once without them and then rebuilt with
 * them. While the login scene is held, finished squares stay queued (not drawn), so the loc
 * updates land first and the first draw already includes every custom object.
 *
 * The hold ends as soon as the login loc updates have been quiet for QUIET_MS, after MAX_MS at
 * most, or when the client leaves LOADING_GAME, so the scene is never delayed permanently.
 */
export const LOGIN_SCENE_HOLD_MAX_MS = 750;
export const LOGIN_SCENE_HOLD_QUIET_MS = 100;
/** With no runtime loc update at all by then, draw anyway (a login with no custom objects). */
export const LOGIN_SCENE_HOLD_NO_LOC_MS = 250;

export class LoginSceneHold {
    private startedAt: number | undefined;
    private lastLocUpdateAt = 0;
    private sawLocUpdate = false;
    private finished = false;

    /** A new login (or logout) starts a fresh hold. */
    reset(): void {
        this.startedAt = undefined;
        this.lastLocUpdateAt = 0;
        this.sawLocUpdate = false;
        this.finished = false;
    }

    /** A runtime loc update arrived; it restarts the quiet period while the hold is open. */
    noteLocUpdate(now: number): void {
        if (this.finished) return;
        this.sawLocUpdate = true;
        this.lastLocUpdateAt = now;
    }

    /** True while finished login squares should stay queued instead of being drawn. */
    shouldHold(now: number, loadingGame: boolean, sceneAlreadyDrawn: boolean): boolean {
        if (this.finished) return false;
        if (this.startedAt === undefined) {
            // Only a fresh login holds: once anything is drawn, or outside LOADING_GAME, never.
            if (!loadingGame || sceneAlreadyDrawn) {
                this.finished = true;
                return false;
            }
            this.startedAt = now;
        }
        if (!loadingGame) {
            this.finished = true;
            return false;
        }
        if (now - this.startedAt >= LOGIN_SCENE_HOLD_MAX_MS) {
            this.finished = true;
            return false;
        }
        if (!this.sawLocUpdate && now - this.startedAt >= LOGIN_SCENE_HOLD_NO_LOC_MS) {
            this.finished = true;
            return false;
        }
        if (this.sawLocUpdate && now - Math.max(this.lastLocUpdateAt, this.startedAt) >= LOGIN_SCENE_HOLD_QUIET_MS) {
            this.finished = true;
            return false;
        }
        return true;
    }
}
