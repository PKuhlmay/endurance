<script setup lang="ts">
import { computed } from 'vue'
import type { LogRef } from '../../../../shared/git-log'
import { refText, refWord, refsHint, splitRefs } from '../../git/log-text'

/**
 * The refs at a commit as small labels, as `git log --decorate` shows them. A kind differs from
 * the others by colour and by icon (and a little by shape), so that colour is not the only
 * signal: a tag (price tag, amber), a branch (fork, blue), the branch HEAD is on (fork, filled),
 * a remote branch (cloud, outlined) and a detached HEAD (ring, dashed). With `limit`, further
 * labels are one "+N", and the tooltip lists all of them.
 */
const props = defineProps<{ refs: readonly LogRef[]; limit?: number }>()

const split = computed(() => splitRefs(props.refs, props.limit))
</script>

<template>
  <span v-if="refs.length > 0" class="refs" :title="refsHint(refs)" data-testid="git-log-refs">
    <span
      v-for="each in split.shown"
      :key="`${each.kind}:${each.name}`"
      class="ref"
      :class="[`ref--${each.kind}`, { 'ref--head': each.head && each.kind === 'branch' }]"
      :data-kind="each.kind"
      role="img"
      :aria-label="refWord(each)"
      data-ref
    >
      <svg
        class="icon"
        viewBox="0 0 16 16"
        width="10"
        height="10"
        fill="none"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <template v-if="each.kind === 'tag'">
          <path d="M2.5 2.5h5.6l5.4 5.4-5.6 5.6-5.4-5.4z" />
          <circle cx="5.6" cy="5.6" r="0.9" />
        </template>
        <template v-else-if="each.kind === 'remote'">
          <path d="M4.6 12.6a3.1 3.1 0 0 1-.5-6.1 4.2 4.2 0 0 1 7.9.6 3 3 0 0 1-.4 5.5z" />
        </template>
        <template v-else-if="each.kind === 'detached'">
          <circle cx="8" cy="8" r="3.6" />
        </template>
        <template v-else>
          <circle cx="4.5" cy="3.5" r="1.6" />
          <circle cx="4.5" cy="12.5" r="1.6" />
          <circle cx="11.5" cy="5.5" r="1.6" />
          <path d="M4.5 5.1v5.8M11.5 7.1c0 3.2-7 1.6-7 3.6" />
        </template>
      </svg>
      <span class="text" data-ref-text>{{ refText(each) }}</span>
    </span>
    <span v-if="split.hidden > 0" class="ref ref--more" data-ref-more>+{{ split.hidden }}</span>
  </span>
</template>

<style scoped>
.refs {
  display: inline-flex;
  flex: 0 1 auto;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
}

.ref {
  display: inline-flex;
  flex: 0 1 auto;
  align-items: center;
  gap: var(--space-1);
  box-sizing: border-box;
  min-width: 0;
  max-width: 160px;
  min-height: 18px;
  padding: 0 var(--space-15);
  border: 1px solid transparent;
  border-radius: var(--radius-large);
  font-size: var(--font-size-small);
  line-height: 16px;
  white-space: nowrap;
}

.icon {
  flex: none;
}

.text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* The colors are those of the Claude status and the Jira window, which have light and dark. */
.ref--tag {
  border-radius: var(--radius-small);
  background: var(--color-waiting-surface);
  color: var(--color-waiting);
}

.ref--branch {
  background: var(--color-jira-progress-surface);
  color: var(--color-jira-progress);
}

.ref--head {
  background: var(--color-accent);
  color: var(--color-on-accent);
  font-weight: 500;
}

.ref--remote {
  border-color: var(--color-line-strong);
  color: var(--color-text-muted);
}

.ref--detached {
  border-color: var(--color-text-muted);
  border-style: dashed;
  color: var(--color-text);
}

.ref--more {
  flex: none;
  padding: 0 var(--space-15);
  border-color: var(--color-line-strong);
  color: var(--color-text-muted);
}
</style>
