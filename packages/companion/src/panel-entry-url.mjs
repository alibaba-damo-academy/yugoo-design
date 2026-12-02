/** Host Panel entry composition. A query belongs before the token fragment, never inside it. */

export function panelEntryUrl(url, view = 'panel-only') {
  const entry = new URL(url)
  entry.searchParams.set('view', view)
  return entry.href
}

export function openPanelTarget({ url, host, codexDesktop }) {
  if (!(codexDesktop || host === 'qoder')) return undefined
  return { target: { type: 'browser', url: panelEntryUrl(url) }, placement: 'right' }
}