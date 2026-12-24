/**
 * Leaving fullscreen (All Settings -> Display -> Full screen, device option 17, or the browser's
 * own F11 fullscreen).
 *
 * A page cannot stay in fullscreen across a reload, and the browser only enters it from a click or
 * key press, so a saved "on" never matches the window after a reload. The saved choice is dropped
 * at startup instead of being re-applied on the next click, which used to put the player straight
 * back into fullscreen after they had left it.
 *
 * While the page is in fullscreen, Escape leaves it and does nothing else: the key stops there, so
 * it does not also close a side panel, a dialog or the chat line. The next Escape does that.
 */

export const FULLSCREEN_CHANGE_EVENT = "fullscreenchange";


/** Whether the page is in HTML fullscreen (the Full screen row or the browser's F11). */
export function isHtmlFullscreen(doc: Document | undefined = typeof document === "undefined" ? undefined : document): boolean {
    return doc != null && doc.fullscreenElement != null;
}

/** Leaves HTML fullscreen. Does nothing, and never throws, when the page is not in it. */
export function exitHtmlFullscreen(doc: Document | undefined = typeof document === "undefined" ? undefined : document): void {
    if (!doc || !isHtmlFullscreen(doc)) return;
    if (typeof doc.exitFullscreen !== "function") return;
    try {
        const result = doc.exitFullscreen();
        if (result && typeof (result as Promise<void>).catch === "function") {
            (result as Promise<void>).catch(() => {});
        }
    } catch {
        // Fullscreen already gone.
    }
}

/**
 * The Full screen option to start with. A saved "on" only holds while the page really is in
 * fullscreen; otherwise the row would read "on" in a window and the next click would re-enter.
 */
export function startupFullscreenOption(saved: number, active: boolean): 0 | 1 {
    return (saved | 0) === 1 && active ? 1 : 0;
}

function isEscape(event: KeyboardEvent): boolean {
    return event.key === "Escape" || event.code === "Escape" || event.keyCode === 27;
}

/**
 * Escape while the page is in fullscreen leaves it. Returns true when it did, after stopping the
 * key so the game does not also act on it. Never calls preventDefault, so the browser's own
 * Escape handling is left alone.
 */
export function handleFullscreenEscape(
    event: KeyboardEvent,
    doc: Document | undefined = typeof document === "undefined" ? undefined : document,
): boolean {
    if (!isEscape(event) || !isHtmlFullscreen(doc)) return false;
    exitHtmlFullscreen(doc);
    event.stopImmediatePropagation();
    event.stopPropagation();
    return true;
}

/** F11 with no modifier: the browser's own fullscreen key, which the client leaves alone. */
export function isPlainF11(event: {
    key: string;
    code?: string;
    ctrlKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    metaKey: boolean;
}): boolean {
    if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return false;
    return event.key === "F11" || event.code === "F11";
}
