<!-- The sign-in panel's own texture: a repeating tile of small drawings about shouting, faint enough to
     read over. It takes its color from the text and sits behind it (the parent needs `relative isolate`). -->
<template>
  <svg class="pointer-events-none absolute inset-0 -z-10 h-full w-full" aria-hidden="true" data-texture>
    <defs>
      <pattern id="shout-doodles" width="190" height="190" patternUnits="userSpaceOnUse">
        <g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <!-- megaphone -->
          <g transform="translate(14 18) rotate(-14 14 12)">
            <path d="M9 8 22 1v22L9 16H3V8z" />
            <path d="m6 16 2 9M26 8a6 6 0 0 1 0 8" />
          </g>
          <!-- speech bubble -->
          <g transform="translate(108 12) rotate(9 16 12)">
            <path d="M6 1h20a5 5 0 0 1 5 5v9a5 5 0 0 1-5 5H13l-7 6v-6a5 5 0 0 1-5-5V6a5 5 0 0 1 5-5z" />
            <path d="M9 10.5h.1M16 10.5h.1M23 10.5h.1" stroke-width="3" />
          </g>
          <!-- sound waves -->
          <path transform="translate(66 68) rotate(-8)" d="M2 8q5 7 0 14M10 3q9 12 0 24M18-2q13 17 0 34" />
          <!-- bell -->
          <g transform="translate(20 116) rotate(13 12 13)">
            <path d="M3 19c3-3 3-6 3-9a6.5 6.5 0 0 1 13 0c0 3 0 6 3 9z" />
            <path d="M10 23a3 3 0 0 0 5 0M12.500 3.500V1" />
          </g>
          <!-- paper plane -->
          <path transform="translate(112 130) rotate(-6 16 14)" d="M1 12 31 1 21 28l-7-10zM14 18 31 1" />
          <!-- exclamation mark -->
          <path transform="translate(158 74) rotate(14)" d="M5 2v15M5 25h.1" stroke-width="3" />
          <!-- little bursts and dots -->
          <path d="M84 24v10M79 29h10M162 162v8M158 166h8M76 160v8M72 164h8" />
          <path d="M48 84h.1M140 98h.1M96 112h.1M176 40h.1M10 176h.1M58 46h.1" stroke-width="4" />
        </g>
      </pattern>
    </defs>
    <rect width="100%" height="100%" fill="url(#shout-doodles)" opacity="0.11" />
  </svg>
</template>
