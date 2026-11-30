<script lang="ts">
  let { size = 24 }: { size?: number } = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.7"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  <path d="M4 6h9M4 11h6M4 16h7" />
  <path d="M17.5 4.5v8.2" />
  <circle cx="15.2" cy="15.3" r="2.4" />
  <path d="M17.5 4.5c1.4.3 2.3.9 2.5 2" />
</svg>
