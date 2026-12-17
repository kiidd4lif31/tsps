/** Consecutive low-reuse invalidations before treating a block as continuously animated. */
const CHURN_THRESHOLD = 2;
/** Stable frames required before re-bundling a churning animated block (~270 ms at 60 FPS). */
const CHURN_BACKOFF_FRAMES = 16;

/** Re-record only after a draw list repeats; continuously changing lists stay direct. */
export class SceneryDrawBundle {
    readonly commands: number[] = [];
    private previous: number[] = [];
    private pipeline?: GPURenderPipeline;
    private bindings: GPUBindGroup[] = [];
    private bundle?: GPURenderBundle;
    private stableFrames = 0;
    private bundleUses = 0;
    private churnStreak = 0;

    draw(
        device: GPUDevice,
        pass: GPURenderPassEncoder,
        pipeline: GPURenderPipeline,
        bindings: GPUBindGroup[],
        descriptor: GPURenderBundleEncoderDescriptor,
        encode: (encoder: GPURenderPassEncoder | GPURenderBundleEncoder) => void,
    ): void {
        const commands = this.commands;
        const sameResources = pipeline === this.pipeline &&
            bindings.length === this.bindings.length && bindings.every((binding, i) => binding === this.bindings[i]);
        const same = sameResources &&
            commands.length === this.previous.length && commands.every((value, i) => value === this.previous[i]);
        if (!same) {
            if (sameResources && this.previous.length > 0 && this.bundleUses <= 2) {
                this.churnStreak = Math.min(this.churnStreak + 1, CHURN_THRESHOLD);
            } else if (!sameResources) {
                this.churnStreak = 0;
            }
            this.bundle = undefined;
            this.bundleUses = 0;
            this.stableFrames = 0;
            this.pipeline = pipeline;
            this.bindings = bindings;
            this.previous.length = commands.length;
            for (let i = 0; i < commands.length; i++) this.previous[i] = commands[i];
        } else {
            this.stableFrames++;
        }
        const requiredStable = this.churnStreak >= CHURN_THRESHOLD ? CHURN_BACKOFF_FRAMES : 1;
        if (same && this.stableFrames >= requiredStable && commands.length > 4 && device.createRenderBundleEncoder) {
            if (!this.bundle) {
                const encoder = device.createRenderBundleEncoder(descriptor);
                encode(encoder);
                this.bundle = encoder.finish();
            }
            this.bundleUses++;
            if (this.bundleUses > 2) this.churnStreak = 0;
            pass.executeBundles([this.bundle]);
        } else encode(pass);
    }
}
