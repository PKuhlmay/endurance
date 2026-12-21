/**
 * The ids that tie the session tabs of a project to the place where its sessions are shown
 * (IDE-176). All sessions show in one place, so there is one panel; a tab is named by its index
 * because a session id is not made for the page.
 */
export const sessionPanelId = (projectId: string): string => `claude-panel-${projectId}`
export const sessionTabId = (projectId: string, index: number): string =>
  `claude-tab-${projectId}-${index}`
