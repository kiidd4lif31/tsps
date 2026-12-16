import { useEffect, useState } from "react";

import { GameState } from "./login/GameState";

/**
 * A small "Hiscores" link on the web page around the game, shown on the login screen only (hidden
 * once the player is logged in, while the cache downloads, or in ?hideUi / embedded views). It
 * opens the standalone hiscores page (/hiscores/, served by scripts/serve-build.mjs) in a new tab
 * and never touches the game canvas or its rendering.
 */
export function HiscoresLink({ osrsClient }: { osrsClient: any }) {
    const [visible, setVisible] = useState(false);

    useEffect(() => {
        let hidden = false;
        try {
            const params = new URLSearchParams(window.location.search);
            hidden = params.has("hideUi") || params.get("cache") === "1" || window.self !== window.top;
        } catch {}
        if (hidden) return;

        const update = () => {
            let loggedIn = false;
            let onLoginScreen = false;
            try {
                loggedIn = !!osrsClient?.isLoggedIn?.();
                const state = osrsClient?.gameState;
                onLoginScreen = state === GameState.LOGIN_SCREEN || state === GameState.SPECIAL_LOGIN;
            } catch {}
            setVisible(!loggedIn && onLoginScreen);
        };
        update();
        const timer = window.setInterval(update, 1000);
        return () => window.clearInterval(timer);
    }, [osrsClient]);

    if (!visible) return null;
    return (
        <a
            className="hiscores-link"
            href="/hiscores/"
            target="_blank"
            rel="noopener noreferrer"
            title="Hiscores (opens in a new tab)"
        >
            Hiscores
        </a>
    );
}

export default HiscoresLink;
