<script lang="ts">
  const paths = {
    counter: 'M4 14h3v6H4zM10.5 9h3v11h-3zM17 4h3v16h-3z',
    plus: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z',
    minus: 'M5 11h14v2H5z',
    clear: 'M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12 19 17.6 17.6 19 12 13.4 6.4 19 5 17.6 10.6 12 5 6.4z',
  } as const

  let { name = 'counter', size = 24 }: { name?: keyof typeof paths; size?: number } = $props()
</script>

<svg
  viewBox="0 0 24 24"
  width={size}
  height={size}
  fill="currentColor"
  aria-hidden="true"
  focusable="false"
>
  <path d={paths[name]} />
</svg>
