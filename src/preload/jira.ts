import { ipcRenderer } from 'electron'
import { jiraChannels, type JiraApi } from '../shared/jira'

export const jiraBridge: JiraApi = {
  status: () => ipcRenderer.invoke(jiraChannels.status),
  signIn: (site, email, token) => ipcRenderer.invoke(jiraChannels.signIn, site, email, token),
  signOut: () => ipcRenderer.invoke(jiraChannels.signOut),
  projectKey: (projectId) => ipcRenderer.invoke(jiraChannels.projectKey, projectId),
  setProjectKey: (projectId, key) => ipcRenderer.invoke(jiraChannels.setProjectKey, projectId, key),
  issues: (projectId) => ipcRenderer.invoke(jiraChannels.issues, projectId),
  statuses: (projectId) => ipcRenderer.invoke(jiraChannels.statuses, projectId),
  openIssue: (projectId, key) => ipcRenderer.invoke(jiraChannels.openIssue, projectId, key),
  view: (projectId) => ipcRenderer.invoke(jiraChannels.view, projectId),
  setView: (projectId, view) => ipcRenderer.invoke(jiraChannels.setView, projectId, view),
}
