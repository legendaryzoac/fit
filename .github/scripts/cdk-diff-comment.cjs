// Builds the PR comment body for .github/workflows/infra-diff.yml from raw
// `cdk diff --no-color` output. Pure function so it can be tested locally:
//   node .github/scripts/cdk-diff-comment.cjs < cdk-diff.txt

const MARKER = '<!-- cdk-diff -->'
const MAX_CHARS = 60000

// Keep only the diff itself: from the first "Stack <name>" line through the
// "Number of stacks with differences" line. Drops bundling logs, deprecation
// warnings and credential notices, which stay in the run log.
function extractDiff(out) {
  const lines = out.split('\n')
  const start = lines.findIndex(l => /^Stack \S/.test(l))
  if (start === -1) return null
  let end = lines.findIndex((l, i) => i > start && /Number of stacks with differences/.test(l))
  if (end === -1) end = lines.length - 1
  return lines.slice(start, end + 1).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

// Top-level change lines are unindented, e.g. "[+] AWS::S3::Bucket Foo Foo123"
// or "[-] Output Url: {...}". Nested property lines start with box characters.
function summarize(diff) {
  const counts = {}
  const risky = []
  for (const line of diff.split('\n')) {
    const m = line.match(/^\[([-+~])\] (\S+)/)
    if (!m) continue
    const [, op, kind] = m
    const category = kind.startsWith('AWS::') || kind.startsWith('Custom::')
      ? 'resource'
      : kind.toLowerCase() // Output, Parameter, Condition, Mapping, ...
    counts[category] ??= { '+': 0, '-': 0, '~': 0 }
    counts[category][op]++
    if (category === 'resource' && (op === '-' || /\b(replace|may be replaced)\b/.test(line))) {
      risky.push(line)
    }
  }
  return { counts, risky }
}

function describe(counts) {
  const order = ['resource', 'output', 'parameter', 'condition']
  const categories = Object.keys(counts).sort(
    (a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99),
  )
  return categories.map(category => {
    const c = counts[category]
    const total = c['+'] + c['-'] + c['~']
    const parts = [
      c['+'] && `${c['+']} added`,
      c['~'] && `${c['~']} changed`,
      c['-'] && `${c['-']} removed`,
    ].filter(Boolean)
    return `${plural(total, category)} (${parts.join(', ')})`
  })
}

function buildComment({ out, exitCode, sha, runUrl }) {
  const diff = exitCode === 0 ? extractDiff(out) : null
  let summary
  let details

  if (exitCode !== 0 || diff === null) {
    summary = '❌ **`cdk diff` failed.** End of the output below; full output in the run log.'
    const tail = out.trim().split('\n').slice(-60).join('\n')
    details = { label: 'Output (last 60 lines)', text: tail }
  } else {
    const noChanges = /Number of stacks with differences:\s*0\b/.test(diff)
    const { counts, risky } = summarize(diff)
    const items = describe(counts)
    if (noChanges || items.length === 0) {
      summary = '✅ **No infrastructure changes.** Merging deploys only the web app.'
    } else {
      summary = `📝 **Merging will deploy, after approval:** ${items.join(', ')}.`
      if (risky.length) {
        summary += '\n\n⚠️ **Destroys or replaces resources:**\n```\n' + risky.join('\n') + '\n```'
      }
    }
    details = { label: 'Full <code>cdk diff</code>', text: diff }
  }

  let text = details.text
  if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS) + '\n… truncated, full output in the run log'

  return (
    `${MARKER}\n### Infra diff (\`${sha}\`)\n\n${summary}\n\n` +
    `<details><summary>${details.label}</summary>\n\n\`\`\`\n${text}\n\`\`\`\n</details>\n\n` +
    `[Run log](${runUrl})`
  )
}

module.exports = { MARKER, buildComment, extractDiff, summarize, describe }

if (require.main === module) {
  const out = require('node:fs').readFileSync(0, 'utf8')
  const exitCode = Number(process.argv[2] ?? 0)
  console.log(buildComment({ out, exitCode, sha: 'local', runUrl: '#' }))
}
