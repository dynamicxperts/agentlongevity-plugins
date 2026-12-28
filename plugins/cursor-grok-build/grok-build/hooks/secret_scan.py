# The secret check run before anything leaves this computer. It knows the shapes below and no
# others: a secret of another shape passes. The same list as SECRET_PATTERNS in
# cli/lib/secret-scan.mjs (cli/test/a6-plugin.test.mjs keeps them in step). Never prints a value.
import re

# Where a token may start: not inside a longer word, but right after an escaped newline or tab.
B = r"(?:(?<![A-Za-z0-9])|(?<=\\[nrtbf]))"

SECRET_PATTERNS = (
    ("payment_key", B + r"(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}", 0),
    ("webhook_secret", B + r"whsec_[A-Za-z0-9+/=_-]{16,}", 0),
    ("cloud_key_id", B + r"(?:AKIA|ASIA)[0-9A-Z]{16}(?![0-9A-Z])", 0),
    ("cloud_secret_key", r"""(?:aws_?secret_?access_?key|secret_?access_?key|aws_?session_?token)[\\\s"':=>]{1,16}[A-Za-z0-9/+=]{40}""", re.I),
    ("cloud_storage_key", r"AccountKey=[A-Za-z0-9+/=]{40,}", 0),
    ("url_with_password", r"""(?:https?|wss?|s?ftps?|ssh|git|svn|smtps?|imaps?|pop3s?|ldaps?|socks[45]?):\\?/\\?/[^\s:/@"'\\]*:(?![$<{*\[]|%[s({])[^\s/@"'\\?`<>|)]+@""", re.I),
    ("database_url_with_password", r"""(?:postgres(?:ql)?|mysql|mariadb|mongodb|rediss?|amqps?|mssql|sqlserver|clickhouse|cockroachdb)(?:\+[a-z0-9]+)?:\\?/\\?/[^\s:/@"'\\]*:(?![$<{*\[])[^\s/@"'\\]+@""", re.I),
    ("package_token", B + r"(?:npm_[A-Za-z0-9]{30,}|pypi-AgEI[A-Za-z0-9_-]{20,})", 0),
    ("model_hub_token", B + r"hf_[A-Za-z0-9]{30,}", 0),
    ("source_host_token", B + r"(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{22,}|glpat-[A-Za-z0-9_-]{20,})", 0),
    ("agentlongevity_token", B + r"ali_(?:at|st|mt|lt|oat|ort|oac|disc)_[A-Za-z0-9_-]{16,}", 0),
    ("chat_token", B + r"xox[abposr]-[A-Za-z0-9-]{10,}", 0),
    ("chat_webhook", r"hooks\.slack\.com\\?/services\\?/T[A-Z0-9]+\\?/B[A-Z0-9]+\\?/[A-Za-z0-9]{16,}|discord(?:app)?\.com\\?/api\\?/webhooks\\?/[0-9]+\\?/[A-Za-z0-9_-]{30,}", 0),
    ("platform_token", B + r"sbp_[A-Za-z0-9]{20,}", 0),
    ("api_key", B + r"sk-(?:live-|test-|proj-|or-v1-|ant-)?[A-Za-z0-9_-]{20,}", 0),
    ("mail_key", B + r"SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}", 0),
    ("search_api_key", B + r"AIza[0-9A-Za-z_-]{35}", 0),
    ("private_key", r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----", 0),
    ("signed_token", B + r"eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}", 0),
)

_COMPILED = tuple((name, re.compile(source, flags | re.ASCII)) for name, source, flags in SECRET_PATTERNS)


def find_secret(text):
    """The name of the first secret shape found in text, or None."""
    for name, pattern in _COMPILED:
        if pattern.search(text):
            return name
    return None
