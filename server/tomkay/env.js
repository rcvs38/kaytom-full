// Tomkay rölesi için hafif .env yükleyici (harici bağımlılık yok).
// Yalnızca tanımlı olmayan anahtarları doldurur; komut satırı ortamı önceliklidir.
const fs = require('fs');
const path = require('path');

function applyFile(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return;
  }
  for (const line of raw.split(/\r?\n/)) {
    const text = line.trim();
    if (!text || text.startsWith('#')) continue;
    const index = text.indexOf('=');
    if (index <= 0) continue;
    const key = text.slice(0, index).trim();
    let value = text.slice(index + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

function loadRuntimeEnv(extraPaths = []) {
  const candidates = [
    ...extraPaths,
    process.env.KAYTOM_ENV_FILE,
    path.join(process.cwd(), '.env'),
    path.join(__dirname, '..', '..', '.env'),
  ];
  for (const file of candidates) {
    if (file) applyFile(file);
  }
}

module.exports = { loadRuntimeEnv };
