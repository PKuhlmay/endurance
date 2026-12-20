import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
import { syncLocale } from './locale-sync'
import { listenToMenu } from './menu-commands'
import { currentPlatform } from './platform'
import { applyRowHeights } from './row-heights'
import './style.css'

// The style sheet tells the systems apart by this: a Mac draws its window buttons over the page.
document.documentElement.dataset.platform = currentPlatform()
// The height of list rows is a number of the script too, see row-heights.ts.
applyRowHeights(document.documentElement)

// What the menu asks for is done by the page, as if the key had been pressed (IDE-170).
listenToMenu(window.endurance.menu)

// The language first, so that the first render is already in it.
void syncLocale(window.endurance.app).then(() => {
  createApp(App).use(createPinia()).mount('#app')
})
