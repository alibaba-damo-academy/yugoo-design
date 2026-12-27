/** Local reading order. Canonical records and business order stay in Design Files. */
export interface NavigationOrderPreferences {
  read(section: string): readonly string[] | undefined
  write(section: string, ids: readonly string[]): void
}

export function preferredNavigationIds(options: { navigationOrder?: NavigationOrderPreferences } | undefined,
  section: string, ids: readonly string[]): string[] {
  const present = new Set(ids)
  return [...new Set([...(options?.navigationOrder?.read(section) ?? []).filter(id => present.has(id)), ...ids])]
}

export function preferredNavigationEntries<T extends readonly [string, unknown]>(
  options: { navigationOrder?: NavigationOrderPreferences } | undefined, section: string, entries: readonly T[]): T[] {
  const byId = new Map(entries.map(entry => [entry[0], entry]))
  return preferredNavigationIds(options, section, entries.map(entry => entry[0])).map(id => byId.get(id)!)
}

export function createNavigationOrderPreferences(scope: string | undefined, changed: () => void): NavigationOrderPreferences {
  const orders = new Map<string, readonly string[]>()
  const key = (section: string) => `dsh-design-navigation-order-v1:${JSON.stringify([scope, section])}`
  return {
    read(section) {
      if (!orders.has(section) && scope) {
        try {
          const value: unknown = JSON.parse(localStorage.getItem(key(section)) ?? 'null')
          if (Array.isArray(value) && value.every(id => typeof id === 'string' && id.length > 0)) orders.set(section, [...new Set(value)])
        } catch { /* Unavailable preference storage does not block ordinary local work. */ }
      }
      return orders.get(section)
    },
    write(section, ids) {
      orders.set(section, [...ids])
      if (scope) { try { localStorage.setItem(key(section), JSON.stringify(ids)) } catch { /* Keep the current reading order in memory. */ } }
      changed()
    },
  }
}
