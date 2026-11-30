import { kem } from '../package.json'

export const pluginId = kem.id
export const pluginLabel = kem.client.label

/** Settings keys are namespaced by plugin ID; the manifest declares them. */
export const settingKey = (name: string) => `${pluginId}.${name}`
