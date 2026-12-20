import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
import { syncLocale } from './locale-sync'
import { currentPlatform } from './platform'
import './style.css'

// The style sheet tells the systems apart by this: a Mac draws its window buttons over the page.
document.documentElement.dataset.platform = currentPlatform()

// The language first, so that the first render is already in it.
void syncLocale(window.endurance.app).then(() => {
  createApp(App).use(createPinia()).mount('#app')
})
