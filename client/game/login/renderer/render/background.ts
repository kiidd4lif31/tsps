import type { LoginRendererHost, RenderContext } from "../host";
import { getTitleBackgroundLayout, isBrandedTitleBackground } from "../layout/geometry";

export function drawTitleBackgroundToCtx(host: LoginRendererHost, ctx: RenderContext) {

        const image = host.customTitleBackgroundImage ?? host.titleBackgroundImage;
        if (!image) return;

        const bg = getTitleBackgroundLayout(host);
        // The login screen draws with smoothing off (sharp pixel art). Kirk Scape's 4K photo is
        // scaled down on smaller screens, where that would drop pixels and look jagged.
        const smooth = isBrandedTitleBackground(host);
        const priorSmoothing = ctx.imageSmoothingEnabled;
        const priorQuality = ctx.imageSmoothingQuality;
        if (smooth) {
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";
        }
        ctx.drawImage(
            image,
            bg.drawX,
            bg.drawY,
            bg.drawW,
            bg.drawH,
        );
        if (smooth) {
            ctx.imageSmoothingEnabled = priorSmoothing;
            ctx.imageSmoothingQuality = priorQuality;
        }
    
}
