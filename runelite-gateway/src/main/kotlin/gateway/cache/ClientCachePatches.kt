package gateway.cache

import java.nio.ByteBuffer

/** Where the cache the official client gets differs from the one tsps runs on, and why. */
object ClientCachePatches {
    private const val GROUPING_WORLDS_ENUM = 850
    private const val NO_WORLD = -1
    private const val CLIENTSCRIPT_ARCHIVE = 12
    private const val SPELL_MEETS_QUEST_REQUIREMENT = 4128
    // Unused in revision 242, shared with PacketSender and the browser script patch.
    private const val VARP_BYPASS_SPELL_QUEST_REQUIREMENTS = 6244

    /**
     * Enum 850: the world the Grouping tab (interface 76) suggests for each activity. Script 435
     * shows it as "Suggested world" and, unless it is -1, adds a "Switch <world>" button that
     * hops there. A tsps server is one world, so no activity suggests one: the tab shows "---"
     * and no button. Script 435 still suggests world 383 for Castle Wars to a non-member
     * (varc 103, which script 828 sets at login), so that one stays on free worlds.
     */
    private val groupingWorlds =
        FilePatch.of(EnumTypes.CONFIG_ARCHIVE, EnumTypes.ENUM_GROUP, GROUPING_WORLDS_ENUM) { EnumTypes.withIntValues(it, NO_WORLD) }

    private val spellQuestBypass = FilePatch.of(CLIENTSCRIPT_ARCHIVE, SPELL_MEETS_QUEST_REQUIREMENT, 0) { script ->
        // CS2 function name (NUL in this cache), then iload 0; iconst 1189; oc_param.
        val input = ByteBuffer.wrap(script)
        if (input.get(0).toInt() != 0 || input.getShort(1).toInt() != 33 || input.getInt(3) != 0
            || input.getShort(7).toInt() != 0 || input.getInt(9) != 1189 || input.getShort(13).toInt() != 6515) {
            script
        } else {
            // get_varp; iconst 0; if_icmpeq +2; iconst 1; return.
            // Existing branches are relative, so none of their offsets change.
            val prefix = ByteBuffer.allocate(27)
                .putShort(1).putInt(VARP_BYPASS_SPELL_QUEST_REQUIREMENTS)
                .putShort(0).putInt(0)
                .putShort(8).putInt(2)
                .putShort(0).putInt(1)
                .putShort(21).put(0)
                .array()
            val switchLength = input.getShort(script.size - 2).toInt() and 0xffff
            val footer = script.size - 2 - switchLength - 16 // revision 242 has long counts
            val patched = script.copyOfRange(0, 1) + prefix + script.copyOfRange(1, script.size)
            ByteBuffer.wrap(patched).putInt(footer + prefix.size, input.getInt(footer) + 5)
            patched
        }
    }

    // Val: Wilderness starts at 7. Cache script 384 returns the level used by the displayed
    // level and combat range. The server's varp 6249 turns the offset on; default is unchanged.
    private val wildernessLevelOffset = FilePatch.of(CLIENTSCRIPT_ARCHIVE, 384, 0) { script ->
        val hash = java.security.MessageDigest.getInstance("SHA-256").digest(script)
            .joinToString("") { "%02x".format(it.toInt() and 0xff) }
        if (hash != "011978875eb79dd659d61eb905227fab0142180154cad0ed2f0febdfc737c007") {
            script
        } else {
            // Before return at instruction 156: only a positive level is raised by 6 when varp 6249 is nonzero.
            val at = 829
            val extra = ByteBuffer.allocate(45)
                .putShort(33).putInt(0)
                .putShort(0).putInt(0)
                .putShort(31).putInt(5)
                .putShort(1).putInt(6249)
                .putShort(0).putInt(0)
                .putShort(8).putInt(2)
                .putShort(0).putInt(6)
                .putShort(4000).put(0)
                .array()
            val input = ByteBuffer.wrap(script)
            val switchLength = input.getShort(script.size - 2).toInt() and 0xffff
            val footer = script.size - 2 - switchLength - 16
            val patched = script.copyOfRange(0, at) + extra + script.copyOfRange(at, script.size)
            ByteBuffer.wrap(patched).putInt(footer + extra.size, input.getInt(footer) + 8)
            patched
        }
    }

    /** Every world's patches; a league world's content data comes on top ([ServedCache]). */
    val ALL: List<FilePatch> = listOf(groupingWorlds, spellQuestBypass, wildernessLevelOffset)
}
