/**
 * The secret check run before anything leaves this computer. It knows the shapes below and no
 * others: a secret of another shape passes. Zero dependencies.
 *
 * The same list is in the plugins' hooks/secret_scan.py and in the integration packages'
 * lib/secret-scan.mjs (each ships alone); cli/test/secret-scan.test.mjs keeps them in step.
 */

// Where a token may start: not inside a longer word — but right after an escaped newline or tab
// (raw JSON transcripts write "\nnpm_…") it does start.
const B = String.raw`(?:(?<![A-Za-z0-9])|(?<=\\[nrtbf]))`;

export const SECRET_PATTERNS = [
  ['payment_key', `${B}(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}`],
  ['webhook_secret', `${B}whsec_[A-Za-z0-9+/=_-]{16,}`],
  ['cloud_key_id', `${B}(?:AKIA|ASIA)[0-9A-Z]{16}(?![0-9A-Z])`],
  ['cloud_secret_key', String.raw`(?:aws_?secret_?access_?key|secret_?access_?key|aws_?session_?token)[\\\s"':=>]{1,16}[A-Za-z0-9/+=]{40}`, 'i'],
  ['cloud_storage_key', String.raw`AccountKey=[A-Za-z0-9+/=]{40,}`],
  ['database_url_with_password', String.raw`(?:postgres(?:ql)?|mysql|mariadb|mongodb|rediss?|amqps?|mssql|sqlserver|clickhouse|cockroachdb)(?:\+[a-z0-9]+)?:\\?/\\?/[^\s:/@"'\\]*:(?![$<{*\[])[^\s/@"'\\]+@`, 'i'],
  ['package_token', `${B}(?:npm_[A-Za-z0-9]{30,}|pypi-AgEI[A-Za-z0-9_-]{20,})`],
  ['model_hub_token', `${B}hf_[A-Za-z0-9]{30,}`],
  ['source_host_token', `${B}(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{22,}|glpat-[A-Za-z0-9_-]{20,})`],
  ['agentlongevity_token', `${B}ali_(?:at|st|mt)_[A-Za-z0-9_-]{16,}`],
  ['chat_token', `${B}xox[abposr]-[A-Za-z0-9-]{10,}`],
  ['api_key', `${B}sk-(?:live-|test-|proj-|or-v1-|ant-)?[A-Za-z0-9_-]{20,}`],
  ['mail_key', `${B}SG\\.[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{16,}`],
  ['search_api_key', `${B}AIza[0-9A-Za-z_-]{35}`],
  ['private_key', String.raw`-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----`],
  ['signed_token', `${B}eyJ[A-Za-z0-9_-]{10,}\\.eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}`],
];

const COMPILED = SECRET_PATTERNS.map(([name, source, flags]) => [name, new RegExp(source, flags ?? '')]);

/** The first secret in `text`, {name, index} (lowest index wins), or null. Never returns the value. */
export function findSecret(text) {
  let first = null;
  const s = String(text ?? '');
  for (const [name, re] of COMPILED) {
    const m = re.exec(s);
    if (m && (first === null || m.index < first.index)) first = { name, index: m.index };
  }
  return first;
}

/** findSecret over every string inside a request body (keys included), and over its JSON form. */
export function findSecretIn(value) {
  if (typeof value === 'string') return findSecret(value);
  if (value === null || typeof value !== 'object') return null;
  for (const [k, v] of Object.entries(value)) {
    const hit = findSecret(k) ?? findSecretIn(v);
    if (hit) return hit;
  }
  return findSecret(JSON.stringify(value));
}

export const secretRefusal = (name, what = 'This') =>
  `${what} contains something that looks like a secret (${name}), so nothing was sent. Remove it and try again.`;
