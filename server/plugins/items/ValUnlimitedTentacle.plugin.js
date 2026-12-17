/**
 * Val: the Abyssal tentacle (12006) and Abyssal tentacle (or) never use charges. Every melee attack asks
 * "combat:consume-charge" (AbyssalTentacle.useCharge); answering skip leaves the charge count as it was, so a
 * tentacle never runs out and never reverts to a kraken tentacle. Same pattern as ValUnlimitedTridents.
 */
const TENTACLES = new Set([12006, 26484]); // Abyssal tentacle, Abyssal tentacle (or)

function neverUseCharge(event) {
  if (event && TENTACLES.has(Number(event.itemId))) event.skip = true;
}

module.exports = {
  name: "ValUnlimitedTentacle",
  description: "Abyssal tentacles never use charges and never revert to a kraken tentacle.",
  _test: { neverUseCharge, TENTACLES },
  register(api) {
    api.onCustomEvent("combat:consume-charge", neverUseCharge);
  },
};
