import type { Component } from 'vue'

export interface MenuGroup {
  index: string
  title: string
  order: number
}

declare module 'vue-router' {
  interface RouteMeta {
    title?: string
    keepAlive?: boolean
    componentName?: string
    public?: boolean
    requiresAdmin?: boolean
    menu?: {
      order: number
      name?: string
      icon?: Component
      group?: MenuGroup
    }
  }
}
