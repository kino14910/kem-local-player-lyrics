import type { PluginSettingValue, RuntimeSnapshot } from '../shared/protocol.ts'

/** Declared settings reach the client through the Host snapshot, not an RPC. */
export function readSetting<T extends PluginSettingValue>(
  snapshot: RuntimeSnapshot | null,
  id: string,
  key: string,
  fallback: T,
): T {
  const value = snapshot?.plugins.find((plugin) => plugin.id === id)?.settings?.[key]
  return typeof value === typeof fallback ? (value as T) : fallback
}

interface SettingsWindow extends Window {
  kemDesktop: {
    setPluginSetting(key: string, value: PluginSettingValue): Promise<void>
  }
}

/** Persist one declared setting; the Host re-reads it and publishes a new snapshot. */
export function writeSetting(key: string, value: PluginSettingValue) {
  return (window as unknown as SettingsWindow).kemDesktop.setPluginSetting(key, value)
}
