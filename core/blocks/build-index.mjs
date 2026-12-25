#!/usr/bin/env node
// core/blocks/build-index.mjs — writes templates/blocks/index.json from the BLOCK.md headers; a test keeps the committed file in step.
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BLOCKS_SOURCE, INDEX_FILE, indexText, readBlocks } from './blocks.mjs';

const templates = resolve(import.meta.dirname, '..', '..', 'templates');
writeFileSync(join(templates, BLOCKS_SOURCE, INDEX_FILE), indexText(readBlocks(templates)));
