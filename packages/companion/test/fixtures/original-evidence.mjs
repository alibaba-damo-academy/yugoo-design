import { createHash } from 'node:crypto'

// Invented text for transport contracts only: no real project or reviewer data.
const sourceCheckpoint = '1111111111111111111111111111111111111111'
const checkpoint = '2222222222222222222222222222222222222222'
const literal = '"引用\\路径"\n中文 evidence 😀\n'
const range = (path, count) => {
  const content = literal.repeat(count)
  const bytes = Buffer.from(content)
  const oid = createHash('sha1').update(Buffer.concat([
    Buffer.from(`blob ${bytes.length}\0`), bytes,
  ])).digest('hex')
  return {
    path, content, contentUtf8Bytes: bytes.length, length: content.length,
    contentSha256: createHash('sha256').update(bytes).digest('hex'),
    sourceProjectId: 'portable-project', sourceCheckpoint,
    captureReceipt: { path, oid, offset: 0, length: content.length,
      offsetUnit: 'utf16-code-units', totalCharacters: content.length },
    c2Comparison: { checkpoint, sameBytesAndBlob: true },
  }
}

export const originalEvidenceFixture = {
  classification: 'CONSTRUCTED_CONTRACT_FIXTURE',
  ranges: [
    range('design_files/role_access/role_access.json', 200),
    range('design_files/flow_design/flow_design.json', 450),
    range('design_files/flow_design/P-004.bpmn', 300),
  ],
}
