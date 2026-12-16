/**
 * Val: sand crabs and rock crabs (and their crab variants) stay aggressive forever. Their 10-minute
 * aggression tolerance is ignored, so players never need to reset aggro. Every other NPC keeps the
 * normal tolerance.
 */
const CRAB_IDS = new Set([
  // Rock Crab (dormant 101/103, awake 100/102)
  100, 101, 102, 103,
  // Giant Rock Crab
  2261, 2262, 5940, 5941, 14424,
  // Sand Crab
  5935, 5936, 7206, 7207,
  // King Sand Crab
  7266, 7267,
  // Ammonite Crab
  7799, 7800,
  // Swamp Crab
  8297, 8298, 8299,
  // Frost Crab
  13789, 13790, 13791, 13792,
]);

function keepCrabsAggressive(event) {
  if (event.override !== null || !event.npc) return;
  const id = Number(event.npc.getId?.());
  const original = Number(event.npc.getOriginalId?.() ?? id);
  if (CRAB_IDS.has(id) || CRAB_IDS.has(original)) event.override = true;
}

module.exports = {
  name: "CrabsAlwaysAggressive",
  description: "Sand crabs, rock crabs and their variants never become tolerant of a player (Val).",
  _test: { keepCrabsAggressive, CRAB_IDS },
  register(api) {
    api.onNpcAggressionTolerance(keepCrabsAggressive);
  },
};
