import type { Component } from 'vue'
import type { RouteRecordRaw } from 'vue-router'
import type { MenuGroup } from './meta'

export interface SidebarMenuItem extends MenuGroup {
  icon?: Component
  children?: SidebarMenuItem[]
}

export function buildSidebarMenu(
  routes: readonly RouteRecordRaw[],
  canAccessAdmin: boolean,
  parentPath = '',
): SidebarMenuItem[] {
  const items: SidebarMenuItem[] = []
  const groups = new Map<string, SidebarMenuItem & { children: SidebarMenuItem[] }>()

  for (const { path, meta, children } of routes) {
    if (meta?.requiresAdmin && !canAccessAdmin) continue

    const index = path.startsWith('/') ? path : `${parentPath.replace(/\/$/, '')}/${path}`
    const nestedItems = children && buildSidebarMenu(children, canAccessAdmin, index)
    const menu = meta?.menu
    const title = menu?.name ?? meta?.title

    if (!menu || !title) {
      if (nestedItems) items.push(...nestedItems)
      continue
    }
    if (nestedItems?.length === 0) continue

    const item = { index, title, order: menu.order, icon: menu.icon, children: nestedItems }
    if (menu.group) {
      let group = groups.get(menu.group.index)
      if (!group) {
        group = { ...menu.group, children: [] }
        groups.set(group.index, group)
        items.push(group)
      }
      group.children.push(item)
    } else {
      items.push(item)
    }
  }

  for (const group of groups.values()) group.children.sort((a, b) => a.order - b.order)
  return items.sort((a, b) => a.order - b.order)
}
