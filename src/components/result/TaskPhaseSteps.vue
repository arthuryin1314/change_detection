<script setup lang="ts">
defineProps<{
  steps: readonly string[]
  active: number
  failed?: boolean
  compact?: boolean
}>()
</script>

<template>
  <span
    v-if="compact"
    class="phase-track"
    aria-hidden="true"
  >
    <span
      v-for="(step, index) in steps"
      :key="step"
      :class="{ 'phase-complete': index < active, 'phase-current': index === active }"
    />
  </span>
  <ElSteps
    v-else
    :active="active"
    finish-status="success"
    align-center
  >
    <ElStep
      v-for="(step, index) in steps"
      :key="step"
      :title="step"
      :status="failed && index === active ? 'error' : undefined"
    />
  </ElSteps>
</template>

<style scoped>
.phase-track {
  display: flex;
  gap: 3px;
  margin-block: 8px;
}

.phase-track span {
  flex: 1;
  height: 5px;
  border-radius: 5px;
  background: #e6edf5;
  transition: background-color .18s ease;
}

.phase-track .phase-complete {
  background: #3a80d4;
}

.phase-track .phase-current {
  background: #86b2ea;
}

</style>
