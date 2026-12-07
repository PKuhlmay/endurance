import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
import { currentPlatform } from './platform'
import './style.css'

// The style sheet tells the systems apart by this: a Mac draws its window buttons over the page.
document.documentElement.dataset.platform = currentPlatform()

createApp(App).use(createPinia()).mount('#app')
