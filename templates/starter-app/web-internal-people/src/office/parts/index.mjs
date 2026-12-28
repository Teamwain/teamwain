// Every part of the office (T103a, #1203). A new one = its file and one line here.
import { ai } from './ai.mjs';
import { backups } from './backups.mjs';
import { library } from './library.mjs';
import { links } from './links.mjs';
import { papers } from './papers.mjs';
import { sites } from './sites.mjs';
import { watch } from './watch.mjs';

export const PARTS = Object.freeze([watch, library, links, ai, sites, backups, papers]);
