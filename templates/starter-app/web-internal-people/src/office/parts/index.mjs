// Every part of the office (T103a, #1203). A new one = its file and one line here.
import { ai } from './ai.mjs';
import { appJobsPart } from './app-jobs.mjs';
import { askPart } from './ask.mjs';
import { backups } from './backups.mjs';
import { library } from './library.mjs';
import { links } from './links.mjs';
import { outside } from './outside.mjs';
import { owners } from './owners.mjs';
import { papers } from './papers.mjs';
import { record } from './record.mjs';
import { sites } from './sites.mjs';
import { usage } from './usage.mjs';
import { watch } from './watch.mjs';

export const PARTS = Object.freeze([owners, watch, library, links, ai, sites, backups, usage, papers, outside, record, appJobsPart, askPart]); // the copies of data come before counting: the jobs run in this order
