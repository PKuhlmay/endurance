/*
 * ⌘W comes from the application menu and means "close the tab I am in". Areas with tabs of
 * their own listen for this event on their root element and cancel it; if none does, the
 * editor closes its file tab.
 */
export const closeTabEvent = 'endurance:close-tab'

/** Asks what has the focus to close its tab. True if something took that on. */
export function closeFocusedTab(): boolean {
  const event = new CustomEvent(closeTabEvent, { bubbles: true, cancelable: true })
  // `dispatchEvent` returns false if a listener cancelled the event.
  return document.activeElement?.dispatchEvent(event) === false
}
