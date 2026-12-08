param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('migrate', 'seed')]
  [string]$Action
)

$databaseUrl = $env:DATABASE_URL
if ([string]::IsNullOrWhiteSpace($databaseUrl)) {
  throw 'Set DATABASE_URL to a disposable local VMMS verification database.'
}

$target = [Uri]$databaseUrl
$databaseName = [Uri]::UnescapeDataString($target.AbsolutePath.TrimStart('/'))
if (
  $target.DnsSafeHost -notin @('localhost', '127.0.0.1', '::1', 'vmms-db') -or
  $databaseName -notmatch '^welinc_vmms_verify_[a-z0-9_]+$'
) {
  throw 'Local verification accepts only localhost and databases named welinc_vmms_verify_*.'
}

$dotenvFile = New-TemporaryFile
$previousDotenvPath = $env:DOTENV_CONFIG_PATH
try {
  # The seed imports dotenv/config. Point it at an empty file so this local
  # workflow never loads the repository's developer .env.
  $env:DOTENV_CONFIG_PATH = $dotenvFile.FullName

  if ($Action -eq 'migrate') {
    npx prisma migrate deploy --config prisma.local-verify.config.ts
  } else {
    npm run seed
  }

  if ($LASTEXITCODE -ne 0) {
    throw "Local VMMS $Action failed with exit code $LASTEXITCODE."
  }
} finally {
  if ($null -eq $previousDotenvPath) {
    Remove-Item Env:DOTENV_CONFIG_PATH -ErrorAction SilentlyContinue
  } else {
    $env:DOTENV_CONFIG_PATH = $previousDotenvPath
  }
  Remove-Item -LiteralPath $dotenvFile.FullName -Force
}
