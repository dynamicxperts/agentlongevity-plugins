/**
 * The secret check run before anything leaves this computer. It knows the shapes below and no
 * others: a secret of another shape passes. Zero dependencies.
 *
 * One list: the site runs this same file over the files it is sent. SECRET_PATTERNS is also in
 * the plugins' hooks/secret_scan.py, and the whole file in the integration packages'
 * lib/secret-scan.mjs (each ships alone); cli/test/a6-plugin.test.mjs keeps them in step.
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
  ['url_with_password', String.raw`(?:https?|wss?|s?ftps?|ssh|git|svn|smtps?|imaps?|pop3s?|ldaps?|socks[45]?):\\?/\\?/[^\s:/@"'\\]*:(?![$<{*\[]|%[s({])[^\s/@"'\\?${'`'}<>|)]+@`, 'i'],
  ['database_url_with_password', String.raw`(?:postgres(?:ql)?|mysql|mariadb|mongodb|rediss?|amqps?|mssql|sqlserver|clickhouse|cockroachdb)(?:\+[a-z0-9]+)?:\\?/\\?/[^\s:/@"'\\]*:(?![$<{*\[])[^\s/@"'\\]+@`, 'i'],
  ['package_token', `${B}(?:npm_[A-Za-z0-9]{30,}|pypi-AgEI[A-Za-z0-9_-]{20,})`],
  ['model_hub_token', `${B}hf_[A-Za-z0-9]{30,}`],
  ['source_host_token', `${B}(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{22,}|glpat-[A-Za-z0-9_-]{20,})`],
  ['agentlongevity_token', `${B}ali_(?:at|st|mt|lt|oat|ort|oac|disc)_[A-Za-z0-9_-]{16,}`],
  ['chat_token', `${B}xox[abposr]-[A-Za-z0-9-]{10,}`],
  ['chat_webhook', String.raw`hooks\.slack\.com\\?/services\\?/T[A-Z0-9]+\\?/B[A-Z0-9]+\\?/[A-Za-z0-9]{16,}|discord(?:app)?\.com\\?/api\\?/webhooks\\?/[0-9]+\\?/[A-Za-z0-9_-]{30,}`],
  ['platform_token', `${B}sbp_[A-Za-z0-9]{20,}`],
  ['api_key', `${B}sk-(?:live-|test-|proj-|or-v1-|ant-)?[A-Za-z0-9_-]{20,}`],
  ['mail_key', `${B}SG\\.[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{16,}`],
  ['search_api_key', `${B}AIza[0-9A-Za-z_-]{35}`],
  ['private_key', String.raw`-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----`],
  ['signed_token', `${B}eyJ[A-Za-z0-9_-]{10,}\\.eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}`],
];

// What people write down in notes and settings has no shape of its own, only a name in front of it.
// A value counts when it is no placeholder ($X, <x>, {x}, your-x, process.env.x) and looks chosen:
// letters with a digit or a sign, or one very long word. Every repeat is bounded: the site runs these
// on text from anybody.
const NOT_REAL = String.raw`(?![$<{*%(\[\\]|your[-_ ]|x{3}|change[-_]?me|redacted|(?:process|os|env|import|config|settings|secrets?|vault|self|this|req(?:uest)?|args|opts|options|params|props|body|data|user)[.\[(])`;
const CHOSEN = String.raw`${NOT_REAL}(?=[^\s"'\\${'`'}<>,;|]{0,99}[A-Za-z])(?:(?=[^\s"'\\${'`'}<>,;|]{0,99}[0-9!@#%^&*?~+])[^\s"'\\${'`'}<>,;|()]{6,}|[A-Za-z]{16,})`;
const LONG = String.raw`${NOT_REAL}(?=[A-Za-z0-9_+/.=~-]{0,99}[0-9])(?=[A-Za-z0-9_+/.=~-]{0,99}[A-Za-z])[A-Za-z0-9_+/.=~-]{16,}`;
const PASS = String.raw`pass(?:word|wd|phrase|code)|pwd`;
const KEY = String.raw`(?:api|access|private|secret|signing|encryption|master|service|x[a-z0-9-]{0,40})[-_ ]?key|secret|token|credentials?|x-[a-z0-9-]{0,40}(?:auth|token|secret)`;
const IS = String.raw`\\?["'${'`'}*]{0,3}[ \t]*(?::|=|=>|:=)[*_ \t]*\\?["'${'`'}]?`;

/**
 * For files that a person sends on purpose (the lifecycle command, a skill, the GitHub Action) and
 * for the site that receives them: findSecret(text, { written: true }). Not for running sessions:
 * one example password in a test would stop a session's backup for good.
 */
export const WRITTEN_PATTERNS = [
  ['password', `(?:${PASS})${IS}${CHOSEN}`, 'i'],
  ['password', String.raw`(?:${PASS})\b[^\n:=]{0,40}?[ \t](?:is|are)[ \t]+\\?["'${'`'}*]{0,3}(?!(?:sha|md|utf|aes|rsa|base|argon|bcrypt|oauth)-?[0-9])${CHOSEN}`, 'i'],
  ['password', String.raw`\blogin\s+\S+\s+password\s+${NOT_REAL}\S{4,}`, 'i'],
  ['key_or_token', `(?:${KEY})${IS}${LONG}`, 'i'],
  ['key_in_command', String.raw`(?:^|[\s"'${'`'}(\[,=])--?(?:${PASS}|pass|token|secret|(?:api|access|auth|private|secret|client)[-_]?(?:key|token|secret))(?:=|[ \t]+|\\?["']\s*,\s*)\\?["']?${CHOSEN}`, 'i'],
  ['login_in_command', String.raw`\b(?:curl|wget|http)\b[^\n]{0,300}\s(?:-u|--user)[ =]?\\?["']?[^\s:"'$<{\\]{1,99}:${NOT_REAL}[^\s"'\\]{4,}`],
  ['authorization_header', String.raw`\b(?:bearer|authorization["']?\s*[:=]\s*["']?(?:basic|token|digest))[ \t]+${LONG}`, 'i'],
  ['key_in_address', String.raw`[?&](?:[a-z_-]{0,40}(?:key|token|secret|password|signature)|auth|sig)=${LONG}`, 'i'],
  ['wallet_phrase', String.raw`(?:seed|recovery|mnemonic|wallet)[-_ ]*(?:phrase|words)?${IS}(?:[a-z]{3,8}[ \t]+){11,23}[a-z]{3,8}\b`, 'i'],
];

const compile = (patterns) => patterns.map(([name, source, flags]) => [name, new RegExp(source, flags ?? '')]);
const COMPILED = compile(SECRET_PATTERNS);
const COMPILED_WRITTEN = [...COMPILED, ...compile(WRITTEN_PATTERNS)];

/** The first secret in `text`, {name, index} (lowest index wins), or null. Never returns the value. */
export function findSecret(text, { written = false } = {}) {
  let first = null;
  const s = String(text ?? '');
  for (const [name, re] of written ? COMPILED_WRITTEN : COMPILED) {
    const m = re.exec(s);
    if (m && (first === null || m.index < first.index)) first = { name, index: m.index };
  }
  return first;
}

/** findSecret over every string inside a request body (keys included), and over its JSON form. */
export function findSecretIn(value, opts) {
  if (typeof value === 'string') return findSecret(value, opts);
  if (value === null || typeof value !== 'object') return null;
  for (const [k, v] of Object.entries(value)) {
    const hit = findSecret(k, opts) ?? findSecretIn(v, opts);
    if (hit) return hit;
  }
  return findSecret(JSON.stringify(value), opts);
}

export const secretRefusal = (name, what = 'This') =>
  `${what} contains something that looks like a secret (${name}), so nothing was sent. Remove it and try again.`;
