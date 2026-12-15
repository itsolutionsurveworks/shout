<!-- Our own megaphone, the one in the logo (brand/shout-icon.svg), in one color for the small places.
     Takes its color from the text, like the other icons. -->
<script setup lang="ts">
import { useId } from "vue";
// The mouth of the horn is cut out, and each copy on screen needs its own cut.
const mouth = useId();
</script>

<template>
  <svg viewBox="-116 -167 328 328" fill="currentColor" data-megaphone>
    <mask :id="mouth" maskUnits="userSpaceOnUse" x="-200" y="-200" width="420" height="400">
      <rect x="-200" y="-200" width="420" height="400" fill="#fff" />
      <ellipse cx="99" cy="0" rx="19" ry="82" fill="#000" />
    </mask>
    <g transform="rotate(-13)">
      <g :mask="`url(#${mouth})`">
        <path d="M-62-34C-14-40 40-66 84-106C90-112 98-110 98-100V100C98 110 90 112 84 106C40 66-14 40-62 34Z" />
        <ellipse cx="96" cy="0" rx="34" ry="112" />
      </g>
      <rect x="-108" y="-38" width="34" height="76" rx="17" />
      <path d="M-52 26H-2C-5 70-14 100-30 116C-44 130-66 118-60 100C-52 80-50 60-52 26Z" />
      <path d="M146-8 196-17 196 17 146 8ZM132-70 170-108 190-84 143-60ZM132 70 170 108 190 84 143 60Z" stroke="currentColor" stroke-width="12" stroke-linejoin="round" />
    </g>
  </svg>
</template>
