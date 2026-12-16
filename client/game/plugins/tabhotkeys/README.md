# Tab Hotkeys

Side-panel tab hotkeys on any key, on by default, in the plugin list as **Tab Hotkeys**.

- One keybind per tab (Combat, Skills, Quest List, Inventory, Worn Equipment, Prayer, Magic, Clan
  Chat, Account Management, Friends List, Logout, Settings, Emotes, Music). Click a keybind, then
  press any key, with Ctrl, Alt or Shift if you like. Escape can be bound too; clicking away
  cancels. Backspace or Delete unbinds a tab.
- Until a tab is bound here it follows its All Settings > Controls keybinding (F-keys and Esc), so
  the defaults are the current ones: Combat F1, Skills F2, Quest List F3, Inventory Esc, Worn
  Equipment F4, Prayer F5, Magic F6, Clan Chat F7, Friends F8, Account F9, Settings F10, Emotes F11,
  Music F12, Logout unbound. A tab bound here uses only its own key.
- A bound key that types (letter, digit, symbol, Space) opens its tab and types nothing. While such
  a key is bound and **Press Enter to Chat** is on, the chat line reads "Press Enter to Chat...":
  Enter opens it, keys type (hotkeys included), Enter sends or Escape leaves and locks it again.
- No hotkey fires on the login screen, in a page text field, or while typing a message. A key that
  types is left to a prompt, a search (bank, All Settings, world map), the bank PIN or a dialogue.
- Bindings are kept in `rl.config.tabhotkeys.*`, like the other plugin settings.
- If two tabs share a key, the first in side-panel order wins.
