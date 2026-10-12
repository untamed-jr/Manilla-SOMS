export type PhoneView = { steps: string[]; image: string | null; note: string; isBusy: boolean }

declare module 'claude-code' {
  interface PluginState {
    'manila-phone': { view: PhoneView }
  }
}
