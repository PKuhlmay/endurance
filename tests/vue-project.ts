// A small Vue project that the tests of the Vue server (IDE-40) use, from the unit tests of the
// hub to the app. It follows the sample of the stage-0 editor probe, which had the same checks.
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export const appVue = [
  '<script setup lang="ts">',
  "import CounterDisplay from './components/CounterDisplay.vue'",
  "import { formatCount, useCounter } from './composables/useCounter'",
  '',
  'const { counter, increment } = useCounter(0)',
  '',
  'function describe(): string {',
  '  return formatCount(counter.value.total)',
  '}',
  '</script>',
  '',
  '<template>',
  '  <CounterDisplay :headline="counter.label" :amount="counter.total" />',
  '  <button type="button" @click="increment(1)">{{ describe() }}</button>',
  '  <footer>{{ formatCount(counter.total) }}</footer>',
  '</template>',
  '',
].join('\n')

export const counterDisplayVue = [
  '<script setup lang="ts">',
  'defineProps<{',
  '  headline: string',
  '  amount: number',
  '}>()',
  '</script>',
  '',
  '<template>',
  '  <section>',
  '    <h2>{{ headline }}</h2>',
  '    <p>{{ amount }}</p>',
  '  </section>',
  '</template>',
  '',
].join('\n')

export const useCounterTs = [
  "import { ref } from 'vue'",
  '',
  'export interface Counter {',
  '  total: number',
  '  label: string',
  '}',
  '',
  'export function useCounter(start: number) {',
  "  const counter = ref<Counter>({ total: start, label: 'Klicks' })",
  '',
  '  function increment(step: number): void {',
  '    counter.value.total += step',
  '  }',
  '',
  '  return { counter, increment }',
  '}',
  '',
  'export function formatCount(count: number): string {',
  '  return `${count} mal`',
  '}',
  '',
].join('\n')

export const vueProjectFiles: Record<string, string> = {
  'tsconfig.json': JSON.stringify(
    {
      compilerOptions: {
        target: 'ESNext',
        module: 'ESNext',
        moduleResolution: 'bundler',
        strict: true,
        noEmit: true,
        jsx: 'preserve',
        lib: ['ESNext', 'DOM'],
        types: [],
      },
      include: ['src/**/*.ts', 'src/**/*.vue'],
    },
    null,
    2,
  ),
  'src/App.vue': appVue,
  'src/components/CounterDisplay.vue': counterDisplayVue,
  'src/composables/useCounter.ts': useCounterTs,
}

/**
 * Writes the project into `root`. It finds `vue` through a link to the `node_modules` of this
 * checkout, as a project that has installed it would.
 */
export function writeVueProject(root: string, files: Record<string, string> = {}): void {
  for (const [file, content] of Object.entries({ ...vueProjectFiles, ...files })) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), content)
  }
  symlinkSync(resolve(__dirname, '../node_modules'), join(root, 'node_modules'), 'dir')
}
