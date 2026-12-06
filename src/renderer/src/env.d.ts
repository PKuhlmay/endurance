/// <reference types="vite/client" />
import type { EnduranceApi } from '../../shared/bridge'

declare global {
  interface Window {
    readonly endurance: EnduranceApi
  }
}
