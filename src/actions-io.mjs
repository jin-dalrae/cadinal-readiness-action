import fs from 'node:fs';
import crypto from 'node:crypto';

export function getInput(name, env = process.env) {
  const key = `INPUT_${name.replace(/ /g, '_').toUpperCase()}`;
  const raw = env[key];
  return typeof raw === 'string' ? raw.trim() : '';
}

export function getBooleanInput(name, defaultValue = false, env = process.env) {
  const raw = getInput(name, env).toLowerCase();
  if (!raw) return defaultValue;
  if (raw === 'true' || raw === '1' || raw === 'yes') return true;
  if (raw === 'false' || raw === '0' || raw === 'no') return false;
  throw new Error(`Invalid boolean value for input "${name}": "${raw}". Expected true or false.`);
}

export function getNumberInput(name, env = process.env) {
  const raw = getInput(name, env);
  if (!raw) return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    throw new Error(`Invalid numeric value for input "${name}": "${raw}". Expected a number between 0 and 100.`);
  }
  return num;
}

export function setOutput(name, value, env = process.env) {
  if (value === undefined || value === null) return;
  const str = String(value);
  const outputFile = env.GITHUB_OUTPUT;
  if (!outputFile) return;

  if (str.includes('\n') || str.includes('\r')) {
    const delimiter = `ghadelimiter_${crypto.randomBytes(8).toString('hex')}`;
    fs.appendFileSync(outputFile, `${name}<<${delimiter}\n${str}\n${delimiter}\n`, 'utf8');
  } else {
    fs.appendFileSync(outputFile, `${name}=${str}\n`, 'utf8');
  }
}

export function appendSummary(markdown, env = process.env) {
  const summaryFile = env.GITHUB_STEP_SUMMARY;
  if (!summaryFile || !markdown) return;
  fs.appendFileSync(summaryFile, `${markdown}\n`, 'utf8');
}

function escapeCommandValue(val) {
  return String(val ?? '')
    .replace(/%/g, '%25')
    .replace(/\r/g, '%0D')
    .replace(/\n/g, '%0A');
}

export function logInfo(message) {
  console.log(String(message));
}

export function logNotice(message) {
  console.log(`::notice::${escapeCommandValue(message)}`);
}

export function logWarning(message) {
  console.log(`::warning::${escapeCommandValue(message)}`);
}

export function logError(message) {
  console.log(`::error::${escapeCommandValue(message)}`);
}

export function readEventPayload(env = process.env) {
  const eventPath = env.GITHUB_EVENT_PATH;
  if (!eventPath) return null;
  try {
    return JSON.parse(fs.readFileSync(eventPath, 'utf8'));
  } catch {
    return null;
  }
}
