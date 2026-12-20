# Product decisions

What a user of an IDE may expect and what Endurance does about it (IDE-196). "Built" is in the
app and has a test. "Not built so far" is a decision for now, with the reason; the maintainer
may reverse it, and a row says what that would take. The behaviour that is built is described in
[architecture.md](architecture.md).

| Point | Status | Reason, or what it would take |
|---|---|---|
| Unfolded folders and the left view (files or search) after a restart, ⌘R, and closing and opening the project again | Built | Saved per project in `state.json` and restored level by level; folders that are gone are dropped without a message. Closed projects keep it in memory only, until the app quits. |
| The text of the search and the scroll position of the file tree after a restart | Not built so far | A search text is a throwaway query, and a scroll position of a tree that is restored in batches is not reliable; both would be small additions to the saved view. |
| Reload (⌘R) in the normal View menu | Not built so far | The page keeps what matters across a reload now, so the item does no harm; moving it into a developer menu is a question of taste. |
| Preview tabs (a single click opens a tab that the next click replaces) | Not built so far | Every click opens a permanent tab, which is simple and predictable; preview tabs change when a tab is closed and need a visible state, so they are worth an own ticket. |
| Telling tabs of the same name apart | Built | The end of the folder is written after the name, only for names that occur twice. |
| The tab bar shows that more tabs exist than fit | Built | A faded arrow marks the edge with tabs behind it; the strip still scrolls with the wheel and keeps the active tab in sight. |
| Right click and the menu key in text fields and in the editor | Built | Ausschneiden, Kopieren, Einfügen, Alles auswählen from the system; the terminal has no such menu on purpose, as it would cut text out of a shell. |
| "Back" after "Go to Definition" | Built | The last 50 places that a jump left, per project, kept in memory; ⌥⌘← on a Mac, Alt+← elsewhere. Forward and a history of all cursor places are not built. |
| A page for settings | Not built so far | The few settings live where they are used (appearance menu, trust dialog); a page is the right home once there are more than a handful, and then needs its own ticket. |
| Moving files (drag and drop in the tree, a move command) | Not built so far | Renaming and moving to the trash exist; a move has to update imports to be useful, which is a language-server feature of its own. |
| The history of projects behind "+" | Not built so far | "+" opens the system folder dialog; a list of recent projects needs a store and a place to show it, which the start screen already has. |
| "Parken" is explained | Built | The entry in the menu of a project tab says what it does and what stays running, and so does "Wieder aufnehmen". |
| The empty editor names the keys | Built | It lists "Datei suchen", "Im Projekt suchen" and "Nächster Bereich" with the keys of the platform, read from the list of shortcuts. |
| Search options (case, whole word, regular expression) and replace | Not built so far | The search is plain and quick; options and replace across files need a preview and an undo to be safe, so they are an own ticket. |
| Reordering file tabs | Not built so far | Project tabs can be dragged; for files, the order is the order of opening, which stays easy to reason about. |
| "Ablage" on Windows and Linux | Built | The first menu is "Datei" there; a Mac keeps "Ablage". |
