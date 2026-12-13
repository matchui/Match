import { readFileSync } from 'node:fs';
import { loadMatchConfig } from '../config/index.mjs';
import { writeFacts } from './facts.mjs';

const { schema, codegen } = loadMatchConfig();
if (process.argv.slice(2).some(arg => arg !== '--check')) throw new Error('Usage: match facts [--check]');
writeFacts(JSON.parse(readFileSync(schema, 'utf8')), codegen.factsTypes, codegen.extraFacts, process.argv.includes('--check'));
