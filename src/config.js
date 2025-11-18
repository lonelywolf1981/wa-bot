// src/config.js
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CONFIG_PATH = path.resolve(__dirname, '..', 'config', 'config.json');

// Всегда читаем с диска — без кэша, чтобы /api/status видел актуальные данные
export async function readConfig() {
  const raw = await fs.readFile(CONFIG_PATH, 'utf-8');
  return JSON.parse(raw);
}

export async function writeConfig(newCfg) {
  const json = JSON.stringify(newCfg, null, 2);
  await fs.writeFile(CONFIG_PATH, json, 'utf-8');
  return newCfg;
}

export function getConfigPath() {
  return CONFIG_PATH;
}
