export function relatedFixture() {
  const parent = { version: 1, panel_kind: 'document', sections: [
    { id: 'topics', title: 'Topics', records_path: 'body.topics', fields_path: 'facts', order: 'topic_order', add_mode: 'none' },
  ], fields: [{ key: 'title', label: 'Topic', control: 'text', applies_to: ['topics'] }],
  ui: { id: 'topics', component: 'record_workspace', sources: ['topics'], children: [
    { id: 'info', component: 'record_inspector', children: [{ id: 'associated', component: 'related_record_workspace', title: 'Candidate Materials', source: 'topics', related: {
      panel_type: 'materials', section_id: 'candidates', reference_field: 'topic', media_field: 'file', editable_fields: ['decision', 'observation'],
    } }] },
  ] } }
  const target = { version: 1, panel_kind: 'document', sections: [
    { id: 'candidates', title: 'Materials', records_path: 'body.materials', fields_path: 'facts', order: 'material_order', add_mode: 'none', create: { id_field: 'id' } },
    { id: 'receipts', title: 'Receipts', add_mode: 'none' },
  ], fields: [
    { key: 'id', label: 'ID', control: 'text', readonly: true, applies_to: ['candidates'] },
    { key: 'title', label: 'Name', control: 'text', applies_to: ['candidates'] },
    { key: 'topic', label: 'Topic', control: 'record_select', readonly: true, options_from_panel: { panel_type: 'topics', section_id: 'topics' }, applies_to: ['candidates'] },
    { key: 'file', label: 'Media', control: 'text', applies_to: ['candidates'] },
    { key: 'decision', label: 'Decision', control: 'select', options: [{ value: 'review', label: 'Review' }, { value: 'keep', label: 'Keep' }], applies_to: ['candidates'] },
    { key: 'observation', label: 'Observation', control: 'textarea', applies_to: ['candidates'] },
    { key: 'note', label: 'Note', control: 'text', applies_to: ['receipts'] },
  ], ui: { id: 'materials', component: 'record_form', source: 'candidates' } }
  const sourceData = { topic_order: ['b', 'a'], body: { topics: { a: { facts: { title: 'Alpha' } }, b: { facts: { title: 'Beta' } } } } }
  const targetData = { material_order: ['10', '2', 'other', 'broken', 'audio'], body: { materials: {
    '2': { facts: { id: 'human-2', title: 'First video', topic: 'b', file: 'one.mp4', decision: 'review', observation: 'Initial review' }, provider: { exact: true } },
    '10': { facts: { id: 'human-10', title: 'Alternative video', topic: 'b', file: 'two.mp4', decision: 'review', observation: 'Second review' } },
    other: { facts: { title: 'Other parent candidate', topic: 'a', file: 'one.mp4' } },
    broken: { facts: { title: 'Missing media', topic: 'b', file: 'missing.mp4', observation: 'Preserve on failure' } },
    audio: { facts: { title: 'Voice candidate', topic: 'b', file: 'voice.mp3', observation: 'Audio review' } },
    orphan: { facts: { title: 'Unlinked', topic: 'unknown' } },
  } }, receipts: { exact: { note: 'Original technical receipt' } }, transport: { preserved: true } }
  return { parent, target, sourceData, targetData }
}
