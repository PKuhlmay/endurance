<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue'
import { keepFocus } from './a11y/focus'
import FocusTip from './a11y/FocusTip.vue'
import LiveRegions from './a11y/LiveRegions.vue'
import { focusTarget } from './components/layout/area-focus'
import KeyboardOverview from './components/app/KeyboardOverview.vue'
import UpdateDialog from './components/app/UpdateDialog.vue'
import UsageIndicator from './components/app/UsageIndicator.vue'
import ClaudePane from './components/claude/ClaudePane.vue'
import CopyStatus from './components/claude/CopyStatus.vue'
import StatusSummary from './components/claude/StatusSummary.vue'
import EditorPane from './components/editor/EditorPane.vue'
import EditorStatus from './components/editor/EditorStatus.vue'
import UnsavedDialog from './components/editor/UnsavedDialog.vue'
import PathCopy from './components/files/PathCopy.vue'
import BranchName from './components/git/BranchName.vue'
import ChangeCount from './components/git/ChangeCount.vue'
import ChangesPane from './components/git/ChangesPane.vue'
import GitLogPane from './components/git/GitLogPane.vue'
import SyncControls from './components/git/SyncControls.vue'
import LeftColumn from './components/layout/LeftColumn.vue'
import ToolRail from './components/layout/ToolRail.vue'
import WorkbenchLayout from './components/layout/WorkbenchLayout.vue'
import ProblemCount from './components/problems/ProblemCount.vue'
import ProcessIndicator from './components/processes/ProcessIndicator.vue'
import ProjectError from './components/projects/ProjectError.vue'
import ProjectTabs from './components/projects/ProjectTabs.vue'
import ProjectTrust from './components/projects/ProjectTrust.vue'
import ProjectViews from './components/projects/ProjectViews.vue'
import QuickOpen from './components/search/QuickOpen.vue'
import StartScreen from './components/start/StartScreen.vue'
import StateNotice from './components/state/StateNotice.vue'
import LinkNotice from './components/terminal/LinkNotice.vue'
import TerminalPane from './components/terminal/TerminalPane.vue'
import { t } from './i18n'
import { useClosingStore } from './stores/closing'
import { useEditorStore } from './stores/editor'
import { useProjectsStore } from './stores/projects'
import { useStateStore } from './stores/state'
import { useWindowTitle } from './window-title'

const projects = useProjectsStore()
useWindowTitle()
// Opens the projects, those of the last run among them.
const state = useStateStore()
onMounted(() => state.start())

// The editor listens to the main process and guards the page against unloading with unsaved
// text; it is the window that connects it, not a dialog (IDE-197).
const editor = useEditorStore()
let stopEditor: (() => void) | undefined
onMounted(() => (stopEditor = editor.connect()))
onBeforeUnmount(() => stopEditor?.())

// The question before a project, the window or the app closes (IDE-192).
const closing = useClosingStore()
let stopClosing: (() => void) | undefined
onMounted(() => (stopClosing = closing.connect()))
onBeforeUnmount(() => stopClosing?.())

// The window shows the workbench for the first time, or the first project opens: the start screen
// with what had the focus is gone, and the focus has fallen to the page (IDE-171). The active
// project tab takes it, and the file tree if the tab bar is not there.
watch(
  () => state.ready && projects.projects.length > 0,
  (workbench) => {
    if (workbench) keepFocus(() => focusTarget('project-tabs') ?? focusTarget('files'))
  },
  { immediate: true },
)
</script>

<template>
  <!-- Neither screen until the open projects are known, so the start screen does not flash up;
       a line says what the window waits for (IDE-195). -->
  <p v-if="!state.ready" class="app-loading loading-line" data-testid="app-loading">
    {{ t('common.loading') }}
  </p>
  <template v-else>
    <StartScreen v-if="projects.projects.length === 0" />
    <WorkbenchLayout v-else>
      <template #project-tabs><ProjectTabs /></template>
      <template #title-search><ProcessIndicator /><QuickOpen /></template>
      <template #tool-rail><ToolRail /></template>
      <template #files>
        <ProjectViews area="files" v-slot="{ project, active }">
          <LeftColumn :project="project" :active="active" />
        </ProjectViews>
      </template>
      <template #changes><ChangesPane /></template>
      <template #editor>
        <ProjectViews area="editor" v-slot="{ project, active }">
          <EditorPane :project="project" :active="active" />
        </ProjectViews>
      </template>
      <template #terminal>
        <ProjectViews area="terminal" v-slot="{ project, active }">
          <TerminalPane :project="project" :active="active" />
        </ProjectViews>
      </template>
      <template #git-log><GitLogPane /></template>
      <template #claude>
        <ProjectViews area="claude" v-slot="{ project, active }">
          <ClaudePane :project="project" :active="active" />
        </ProjectViews>
      </template>
      <template #status-start>
        <ProjectTrust /><CopyStatus /><ProjectError compact /><StateNotice compact /><LinkNotice /><BranchName /><ChangeCount /><SyncControls />
        <StatusSummary />
      </template>
      <template #status-end>
        <ProblemCount /><EditorStatus /><UsageIndicator />
      </template>
    </WorkbenchLayout>
  </template>
  <UnsavedDialog />
  <UpdateDialog />
  <KeyboardOverview />
  <PathCopy />
  <!-- Mounted for good: a region that appears together with its text is often not read out. -->
  <LiveRegions />
  <!-- The title of a button or a path, shown where the keyboard has the focus (IDE-176). -->
  <FocusTip />
</template>

<style scoped>
.app-loading {
  margin: 0;
  padding: var(--space-8);
  color: var(--color-text-muted);
}
</style>
