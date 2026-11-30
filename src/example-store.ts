import { get, writable } from 'svelte/store'

export const count = writable(0)

export function increment(step = 1) {
  count.update((value) => value + step)
}

export function decrement(step = 1) {
  count.update((value) => value - step)
}

export function reset() {
  count.set(0)
}

export function readCount() {
  return get(count)
}
