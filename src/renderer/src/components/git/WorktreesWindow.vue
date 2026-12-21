<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useTemplateRef,
  watch,
  type CSSProperties,
} from 'vue'
import type { BranchListing } from '../../../../shared/git-branches'
import type { Worktree } from '../../../../shared/git-worktrees'
import { keepFocus } from '../../a11y/focus'
import { useBranchSwitch } from '../../git/use-branch-switch'
import type { LocalizedText } from '../../../../shared/i18n'
import { show, t } from '../../i18n'
import {
  ageText,
  barFraction,
  largestOf,
  sizeOfRow,
  totalSize,
  totalText,
  type SizeCell,
} from '../../git/size-text'
import {
  copiesText,
  sessionIndicator,
  shownWorktrees,
  worktreeActions,
  worktreeRows,
  type WorktreeActionState,
  type WorktreeUsers,
} from '../../git/worktree-list'
import AppNotice from '../app/AppNotice.vue'
import { useClaudeStore } from '../../stores/claude'
import { useGitBranchesStore } from '../../stores/git-branches'
import { useGitWorktreeSizesStore } from '../../stores/git-worktree-sizes'
import { useGitWorktreesStore, type ActionNote } from '../../stores/git-worktrees'
import { useProjectsStore } from '../../stores/projects'
import { everyWhileVisible, refreshOnFocus } from '../../while-visible'
import ContextMenu from '../app/ContextMenu.vue'
import FloatingWindow from '../layout/FloatingWindow.vue'
import BranchQuestion from './BranchQuestion.vue'
import WorktreeBranches from './WorktreeBranches.vue'
import WorktreeFooter from './WorktreeFooter.vue'
import WorktreeRow from './WorktreeRow.vue'
import { fileManagerName } from '../../platform'

/**
 * All worktrees of the project's repository, and below them its branches: where each one is, and
 * what it holds. Opens from the foot of the tool rail, as a floating window that can be pinned.
 * Following the repository: the list is read again while the window is open.
 */
defineProps<{ anchor: CSSProperties }>()
const emit = defineEmits<{ close: [] }>()

/** How often the lists are read again while the window is open. */
const refreshMs = 3000
/** How often the changed files of the worktrees in view are counted again. */
const countMs = 10_000
/** How often the age of the measurement is worked out again. */
const clockMs = 15_000

const projects = useProjectsStore()
const worktrees = useGitWorktreesStore()
const branches = useGitBranchesStore()
const claude = useClaudeStore()

const project = computed(() => projects.active)
const projectId = computed(() => projects.activeId)

const body = useTemplateRef<HTMLElement>('body')

// --- The worktrees --------------------------------------------------------------------------

const state = computed(() => (projectId.value ? worktrees.stateOf(projectId.value) : undefined))
const list = computed<Worktree[]>(() => {
  const listing = state.value?.listing
  return listing?.kind === 'worktrees' ? listing.worktrees : []
})
/** The folders of strangers that are shown one by one. */
const expanded = ref(new Set<string>())
const rows = computed(() => worktreeRows(list.value, expanded.value))
const shown = computed(() => shownWorktrees(rows.value))

// --- The disk space -------------------------------------------------------------------------

const sizeStore = useGitWorktreeSizesStore()
const snapshot = computed(() => (projectId.value ? sizeStore.snapshotOf(projectId.value) : undefined))
const sizes = computed(() => snapshot.value?.sizes ?? {})
const cells = computed(() => rows.value.map((row) => sizeOfRow(row, sizes.value)))
const largest = computed(() => largestOf(cells.value))
const total = computed(() => totalSize(list.value, sizes.value))
/** Moves on, so that "vor 2 Min." stays true while the window is open. */
const now = ref(Date.now())
const measuredText = computed(() => {
  const at = snapshot.value?.measuredAt
  return at === null || at === undefined
    ? null
    : t('git.worktree.measuredAt', { age: ageText(at, now.value) })
})

const subtitle = computed(() => {
  if (list.value.length === 0) return ''
  const copies = copiesText(list.value)
  return total.value
    ? t('git.worktree.subtitle', { copies, total: totalText(total.value) })
    : copies
})
/** The row that the click or the focus chose; null until one did. */
const selectedFolder = ref<string | null>(null)

const tabs = computed(() => (projectId.value ? claude.stateOf(projectId.value)?.tabs : undefined) ?? [])
const sessionCopies = computed(() =>
  projectId.value ? (claude.stateOf(projectId.value)?.copies.sessions ?? {}) : {},
)
const indicatorOf = (worktree: Worktree) =>
  sessionIndicator(worktree.folder, tabs.value, sessionCopies.value)

type ListRow = (typeof rows.value)[number]

const rowKey = (row: ListRow): string =>
  row.kind === 'group' ? `group:${row.id}` : row.worktree.folder

function toggleGroup(id: string): void {
  const next = new Set(expanded.value)
  if (!next.delete(id)) next.add(id)
  expanded.value = next
}

/** What the rows get while nothing is known yet; one object, so that a redraw does not make a new one. */
const noChanges: Readonly<Record<string, number | null | undefined>> = {}
const pendingSize: SizeCell = { kind: 'pending' }
const sizeAt = (index: number): SizeCell => cells.value[index] ?? pendingSize

// --- What can be done with a worktree -------------------------------------------------------

type ActionKind = 'open' | 'reveal' | 'remove'

const users = computed<WorktreeUsers>(() => ({
  projectRoots: projects.projects.map(({ root }) => root),
  sessionFolders: Object.values(sessionCopies.value).map(({ folder }) => folder),
}))
const actionsOf = (worktree: Worktree): WorktreeActionState =>
  worktreeActions(worktree, users.value)

/** What the last action has to tell the user: why it did nothing, or what is left to know. */
const actionMessage = ref<ActionNote | null>(null)

/** The folders that have an action under way: a second click on one is not sent again. */
const acting = new Set<string>()

async function act(kind: ActionKind, worktree: Worktree): Promise<void> {
  const asked = projectId.value
  if (!asked || acting.has(worktree.folder)) return
  acting.add(worktree.folder)
  try {
    actionMessage.value = null
    const problem = (text: LocalizedText | null): ActionNote | null =>
      text === null ? null : { text, problem: true }
    const note =
      kind === 'open'
        ? problem(await worktrees.openAsProject(asked, worktree.folder))
        : kind === 'reveal'
          ? problem(await worktrees.reveal(asked, worktree.folder))
          : worktree.copy
            ? await worktrees.removeCopy(asked, worktree.copy.name)
            : problem(t('git.worktree.onlyCopies'))
    if (asked === projectId.value) actionMessage.value = note
    if (kind === 'remove') {
      void loadBranches()
      // The row with the button that was pressed is gone: the focus goes to the list (IDE-171).
      keepFocus(() => firstStop() ?? null)
    }
    // A modal window would stay over the project it has just opened.
    if (kind === 'open' && note === null && !worktrees.windowPinned) emit('close')
  } finally {
    acting.delete(worktree.folder)
  }
}

/** The menu knows its worktree by the folder: the object itself is replaced by every re-read. */
const menu = ref<{ folder: string; x: number; y: number } | null>(null)
const menuWorktree = computed(() =>
  menu.value ? (list.value.find(({ folder }) => folder === menu.value?.folder) ?? null) : null,
)
// A worktree that is gone takes its menu with it: the menu must not act on what is not there.
watch(menuWorktree, (found) => {
  if (found === null && menu.value !== null) menu.value = null
})
const menuItems = computed(() => {
  if (!menuWorktree.value) return []
  const state = actionsOf(menuWorktree.value)
  const items: { action: ActionKind; label: string; disabled?: boolean; title?: string }[] = []
  if (state.open) items.push({ action: 'open', label: t('git.worktree.openAsProject') })
  if (state.reveal) {
    items.push({
      action: 'reveal',
      label: t('git.worktree.reveal', { fileManager: fileManagerName() }),
    })
  }
  if (state.remove.kind === 'ready') items.push({ action: 'remove', label: t('git.worktree.remove') })
  if (state.remove.kind === 'blocked') {
    items.push({
      action: 'remove',
      label: t('git.worktree.remove'),
      disabled: true,
      title: state.remove.reason,
    })
  }
  return items
})

function openMenu(worktree: Worktree, x: number, y: number): void {
  menu.value = { folder: worktree.folder, x, y }
}

// What a row reports, as a function each: only a worktree row has actions, only a group row folds.
function selectRow(row: ListRow): void {
  selectedFolder.value = row.kind === 'worktree' ? row.worktree.folder : null
}
function toggleRow(row: ListRow): void {
  if (row.kind === 'group') toggleGroup(row.id)
}
function actOn(kind: ActionKind, row: ListRow): void {
  if (row.kind === 'worktree') void act(kind, row.worktree)
}
function menuOn(row: ListRow, x: number, y: number): void {
  if (row.kind === 'worktree') openMenu(row.worktree, x, y)
}

function closeMenu(back: boolean): void {
  const folder = menu.value?.folder
  menu.value = null
  if (!back || folder === undefined) return
  void nextTick(() => {
    const rowsInView = [...(body.value?.querySelectorAll<HTMLElement>('[data-folder]') ?? [])]
    rowsInView.find((row) => row.dataset.folder === folder)?.focus()
  })
}

function chooseFromMenu(action: ActionKind): void {
  const worktree = menuWorktree.value
  closeMenu(true)
  if (worktree) void act(action, worktree)
}

const copying = ref(false)

function copyCreated(): void {
  copying.value = false
  void refreshAll()
}

/** Counts the changed files of every worktree in view again. */
function countChanges(): void {
  if (!projectId.value) return
  const folders = shown.value.filter(({ missing }) => !missing).map(({ folder }) => folder)
  void worktrees.loadChanges(projectId.value, folders)
}

// --- The branches ---------------------------------------------------------------------------

const listing = ref<BranchListing | null>(null)
const newName = ref('')
const creating = ref(false)
/** Counts up when the field of the new branch is to have the focus again. */
const nameFocusRequests = ref(0)

async function loadBranches(): Promise<void> {
  if (!projectId.value) return
  const asked = projectId.value
  const read = await branches.list(asked)
  if (asked !== projectId.value) return
  // The same list again must not make the rows redraw.
  if (JSON.stringify(listing.value) !== JSON.stringify(read)) listing.value = read
  if (!read.ok) failure.value = read.detail
}

const { failure, busy, pending, pick, confirm, dismissQuestion, create } = useBranchSwitch(
  () => projectId.value ?? '',
  {
    // The window stays: it is meant to be left open beside the work.
    done: () => {
      creating.value = false
      newName.value = ''
      void refreshAll()
    },
    refresh: () => void refreshAll(),
    current: () => {},
    backToList: () => void nextTick(() => firstStop()?.focus()),
    backToNewName: () => nameFocusRequests.value++,
  },
)

function createBranch(): Promise<void> {
  if (busy.value) return Promise.resolve()
  const taken = (name: string): boolean =>
    listing.value?.ok === true && listing.value.local.some((branch) => branch.name === name)
  return create(newName.value.trim(), taken)
}

function closeCreating(): void {
  creating.value = false
  newName.value = ''
}

// --- Keeping up with the repository ---------------------------------------------------------

async function refreshAll(): Promise<void> {
  if (!projectId.value) return
  await Promise.all([worktrees.refresh(projectId.value, true), loadBranches()])
}

function refreshQuietly(): void {
  if (projectId.value) {
    void worktrees.refresh(projectId.value)
    // A measurement that another project of this repository started is not announced here.
    if (snapshot.value?.measuring) void sizeStore.read(projectId.value)
  }
  void loadBranches()
}

function measureAgain(): void {
  if (projectId.value && snapshot.value?.measuring !== true) void sizeStore.measure(projectId.value)
}

const stopTimers: (() => void)[] = []

watch(projectId, () => {
  listing.value = null
  selectedFolder.value = null
  expanded.value = new Set()
  void refreshAll()
  if (projectId.value) void sizeStore.open(projectId.value)
})
// What comes into view is counted; what is already counted waits for the timer.
watch(
  () => shown.value.map(({ folder }) => folder).join('\0'),
  () => {
    const known = state.value?.changes ?? {}
    const fresh = shown.value.filter(({ folder, missing }) => !missing && !(folder in known))
    if (projectId.value && fresh.length > 0) {
      void worktrees.loadChanges(
        projectId.value,
        fresh.map(({ folder }) => folder),
      )
    }
  },
  { immediate: true },
)
/** The row in the tab order: the chosen one, else the first (a roving tabindex). */
const tabStopIndex = computed(() => {
  const chosen = rows.value.findIndex(
    (row) => row.kind === 'worktree' && row.worktree.folder === selectedFolder.value,
  )
  return Math.max(chosen, 0)
})

// A worktree that is gone cannot stay chosen.
watch(rows, (now) => {
  if (selectedFolder.value === null) return
  const folders = new Set(now.flatMap((row) => (row.kind === 'worktree' ? [row.worktree.folder] : [])))
  if (!folders.has(selectedFolder.value)) selectedFolder.value = null
})

// --- The keyboard ---------------------------------------------------------------------------

const stops = (): HTMLElement[] => [...(body.value?.querySelectorAll<HTMLElement>('[data-nav]') ?? [])]
const firstStop = (): HTMLElement | undefined => stops()[0]

/** The × of a notice goes with it; the focus goes to the list (IDE-171). */
function dismissAction(): void {
  actionMessage.value = null
  keepFocus(() => firstStop() ?? null)
}
function dismissFailure(): void {
  failure.value = null
  keepFocus(() => firstStop() ?? null)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return
  if (event.key === 'Escape' && (pending.value || creating.value)) {
    // Answers the question with "Abbrechen", or gives up the new branch; the window stays.
    event.preventDefault()
    event.stopPropagation()
    if (pending.value) dismissQuestion()
    else closeCreating()
    return
  }
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
  const stop = target.closest<HTMLElement>('[data-nav]')
  if (step !== 0 && stop !== null) {
    event.preventDefault()
    const all = stops()
    all[all.indexOf(stop) + step]?.focus()
    return
  }
}

onMounted(() => {
  void refreshAll()
  // Old or no sizes: measure now, in the background.
  if (projectId.value) void sizeStore.open(projectId.value)
  // Not while the window is hidden; the focus catches up (IDE-181).
  stopTimers.push(
    everyWhileVisible(refreshQuietly, refreshMs),
    everyWhileVisible(countChanges, countMs),
    everyWhileVisible(() => (now.value = Date.now()), clockMs),
    refreshOnFocus(refreshQuietly),
  )
})
onBeforeUnmount(() => {
  for (const stop of stopTimers) stop()
})

// The focus goes into the window, onto the first row, as soon as there is one. Not if the user
// has put it somewhere inside meanwhile.
let focusedFirstRow = false
watch(
  () => rows.value.length > 0,
  async (has) => {
    if (!has || focusedFirstRow) return
    focusedFirstRow = true
    await nextTick()
    const active = document.activeElement
    if (!active || !body.value?.contains(active)) firstStop()?.focus()
  },
  { immediate: true },
)
</script>

<template>
  <FloatingWindow
    :title="t('git.worktree.title')"
    :subtitle="subtitle"
    testid="worktrees-window"
    :anchor="anchor"
    :width="worktrees.windowSize.width"
    :height="worktrees.windowSize.height"
    resizable
    pinnable
    :pinned="worktrees.windowPinned"
    @pin="worktrees.setWindowPinned"
    @close="emit('close')"
    @resized="worktrees.setWindowSize"
  >
    <div ref="body" class="content" data-stops @keydown="onKeydown">
      <BranchQuestion
        v-if="pending && project"
        :entry="pending.entry"
        :warning="pending.warning"
        :root="project.root"
        @abort="dismissQuestion"
        @confirm="confirm"
      />

      <div v-show="!pending">
        <h3 id="worktrees-heading">{{ t('git.worktree.heading') }}</h3>
        <!-- The live regions of this window are always there, only their text comes (IDE-172). -->
        <div role="status">
          <p v-if="state?.listing === null || state === undefined" class="note">
            {{ t('git.worktree.loading') }}
          </p>
        </div>
        <AppNotice
          v-if="state?.listing?.kind === 'error'"
          :text="t('git.worktree.listFailed')"
          :details="show(state.listing.detail)"
          kind="error"
          :dismissible="false"
          data-testid="worktrees-list-failed"
        />
        <div
          v-if="state?.listing && state.listing.kind !== 'error'"
          role="grid"
          class="rows"
          aria-labelledby="worktrees-heading"
          data-testid="worktree-list"
        >
          <WorktreeRow
            v-for="(row, index) in rows"
            :key="rowKey(row)"
            :row="row"
            :selected="row.kind === 'worktree' && row.worktree.folder === selectedFolder"
            :tab-stop="index === tabStopIndex"
            :indicator="row.kind === 'worktree' ? indicatorOf(row.worktree) : null"
            :changes="state?.changes ?? noChanges"
            :size="sizeAt(index)"
            :fraction="barFraction(sizeAt(index), largest)"
            :actions="row.kind === 'worktree' ? actionsOf(row.worktree) : null"
            @select="selectRow(row)"
            @toggle="toggleRow(row)"
            @open="actOn('open', row)"
            @reveal="actOn('reveal', row)"
            @remove="actOn('remove', row)"
            @menu="(x, y) => menuOn(row, x, y)"
          />
        </div>
        <!-- What an action did is said either way; it is red only if it did not work. -->
        <AppNotice
          v-if="actionMessage"
          :text="show(actionMessage.text)"
          :kind="actionMessage.problem ? 'error' : 'information'"
          data-testid="worktree-action-message"
          @dismiss="dismissAction"
        />

        <WorktreeBranches :listing="listing" :worktrees="list" @pick="pick" />

        <div role="status">
          <p v-if="busy" class="note">{{ t('git.branch.working') }}</p>
        </div>
        <AppNotice
          v-if="failure"
          :text="show(failure)"
          kind="error"
          data-testid="worktrees-failure"
          @dismiss="dismissFailure"
        />
      </div>
      <ContextMenu
        v-if="menu && menuWorktree"
        :label="t('git.menuLabel', { name: menuWorktree.name })"
        :x="menu.x"
        :y="menu.y"
        :items="menuItems"
        @choose="chooseFromMenu"
        @close="closeMenu"
      />
    </div>

    <template v-if="!pending" #footer>
      <WorktreeFooter
        v-model:new-name="newName"
        :project="project ?? null"
        :creating="creating"
        :copying="copying"
        :busy="busy"
        :measured-text="measuredText"
        :measuring="snapshot?.measuring === true"
        :name-focus-requests="nameFocusRequests"
        @open-creating="creating = true"
        @close-creating="closeCreating"
        @create="createBranch"
        @toggle-copy="copying = !copying"
        @copy-created="copyCreated"
        @cancel-copy="copying = false"
        @measure-again="measureAgain"
      />
    </template>
  </FloatingWindow>
</template>

<style scoped>
.content {
  /* The rows reach the window's edges: the body's own side padding (`--space-4`) is taken back. */
  margin: 0 calc(-1 * var(--space-4));
}

h3 {
  margin: 0;
  padding: 10px 14px var(--space-1);
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
  font-weight: 600;
}

ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.rows {
  border-top: 1px solid var(--color-line);
}

.note {
  margin: 0;
  padding: var(--space-15) 14px var(--space-2);
  color: var(--color-text-muted);
}
</style>
