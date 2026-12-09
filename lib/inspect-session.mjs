/** Inspect whether a session log recorded real turns (dev aid). */
import { readFileSync, readdirSync } from 'node:fs'
import { createZstdDecompress } from 'node:zlib'
import { join } from 'node:path'

const ids = process.argv.slice(2)

/** Walk a directory tree collecting file paths. */
function walk(dir, out = []) {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) walk(path, out)
    else out.push(path)
  }
  return out
}

/** Decompress a concatenated-frame zstd file. */
function decompress(buffer) {
  return new Promise((resolve, reject) => {
    const stream = createZstdDecompress()
    const chunks = []
    stream.on('data', (chunk) => chunks.push(chunk))
    stream.on('end', () => resolve(Buffer.concat(chunks)))
    stream.on('error', reject)
    stream.end(buffer)
  })
}

const root = 'C:/Users/YANG/.dsh/sessions'
const files = walk(root).filter((file) => file.endsWith('session.v4.jsonl.zstd'))

for (const id of ids) {
  const file = files.find((candidate) => candidate.includes(id))
  if (file === undefined) {
    console.log(`${id} -> NOT FOUND`)
    continue
  }
  let text
  try {
    text = (await decompress(readFileSync(file))).toString('utf8')
  } catch (error) {
    console.log(`${id} -> decompress failed: ${error.message}`)
    continue
  }
  const counts = {}
  let lines = 0
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    lines += 1
    try {
      const event = JSON.parse(line)
      counts[event.type] = (counts[event.type] ?? 0) + 1
    } catch {
      // A partial trailing frame is expected while the session is live.
    }
  }
  console.log(`${id.slice(0, 24)} lines=${lines}`)
  console.log(`  turn/start=${counts['turn/start'] ?? 0} user/message=${counts['user/message'] ?? 0} tool/call=${counts['tool/call'] ?? 0} tool/result=${counts['tool/result'] ?? 0}`)
}
