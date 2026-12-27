export const contextManifest = () => ({ version: 1, panel_kind: 'evidence_workbook', sections: [
  { id: 'owners', title: 'Projects', item_name: 'Project', add_mode: 'none', form: { header: { variant: 'detail', title: { field: 'title', editable: true } }, body: [{ kind: 'field', field: 'purpose' }] } },
  { id: 'items', title: 'Chapters', item_name: 'Chapter', navigation: 'contextual', add_mode: 'context', order: 'item_order',
    create: { id_field: 'id', defaults: { title: 'New chapter' } },
    form: { header: { variant: 'detail', title: { field: 'title', editable: true } }, body: [{ kind: 'field', field: 'body' }, { kind: 'field', field: 'owner' }] } },
], fields: [
  { key: 'title', label: 'Title', control: 'text', applies_to: ['owners', 'items'] },
  { key: 'purpose', label: 'Purpose', control: 'text', applies_to: ['owners'] },
  { key: 'body', label: 'Body', control: 'text', applies_to: ['items'] },
  { key: 'owner', label: 'Owner', control: 'record_select', options_from_section: 'owners', applies_to: ['items'] },
], ui: { component: 'record_workspace', id: 'workspace', title: 'Story', sources: ['owners', 'items'],
  singleton_parent: { source: 'owners', children: [{ section: 'items', reference: 'owner' }] },
  children: [{ component: 'record_inspector', id: 'inspector' }],
} })
export const contextData = () => ({ owners: { actual: { title: 'Real project', purpose: 'Shared goal' } },
  items: { '2': { title: 'Two', owner: 'actual', body: 'Second' }, '10': { title: 'Ten', owner: 'actual', body: 'First' },
    extra: { title: 'Extra', owner: 'actual', body: 'Remainder' }, orphan: { title: 'Unlinked', owner: 'absent', body: 'Keep this' } },
  item_order: ['10', '2'], unrelated: { retained: true } })
