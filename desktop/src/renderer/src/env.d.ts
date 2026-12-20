/// <reference types="vite/client" />
import type { JazzApi } from '../../preload/api'

declare global {
  interface Window {
    readonly jazz: JazzApi
  }
}
