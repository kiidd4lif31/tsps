import { useEffect, useState } from "react";

import { FULLSCREEN_CHANGE_EVENT, exitHtmlFullscreen, isHtmlFullscreen } from "./settings/fullscreenExit";

/**
 * A small "Exit fullscreen" pill at the top centre of the screen, shown only while the page is in
 * HTML fullscreen (All Settings -> Full screen, or the browser's F11). Escape and F11 also leave
 * fullscreen; the button is there for touch screens and for anyone who does not know those keys.
 * Leaving fullscreen fires fullscreenchange, which turns the Full screen row off.
 */
export function FullscreenExitButton() {
    const [fullscreen, setFullscreen] = useState(() => isHtmlFullscreen());

    useEffect(() => {
        const update = () => setFullscreen(isHtmlFullscreen());
        update();
        document.addEventListener(FULLSCREEN_CHANGE_EVENT, update);
        return () => {
        document.removeEventListener(FULLSCREEN_CHANGE_EVENT, update);
        };
    }, []);

    if (!fullscreen) return null;
    return (
        <button
            type="button"
            className="fullscreen-exit-button"
            aria-label="Exit fullscreen"
            title="Exit fullscreen (Esc)"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
                event.stopPropagation();
                exitHtmlFullscreen();
                // A mouse click leaves no focus ring over the game; the canvas keeps the keys.
                event.currentTarget.blur();
            }}
        >
            Exit fullscreen <span className="fullscreen-exit-hint">Esc</span>
        </button>
    );
}

export default FullscreenExitButton;
