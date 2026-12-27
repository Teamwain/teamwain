// core/intake/xlsx/macros.mjs — what a macro touches, recognised from its text (T73a). A hint for a description, not a proof; nothing is run.
import { LIMITS } from './limits.mjs';

export const CAPABILITIES = Object.freeze({
  write: /\.(ClearContents|PasteSpecial|Insert|Delete|AutoFill|Sort|FillDown)\b|\.Copy\s{1,5}Destination/i, // and an assignment into a cell: writes()
  print: /\.(PrintOut|PrintPreview|ExportAsFixedFormat)\b/i,
  email: /Outlook\.Application|\bCreateItem\b|\.SendMail\b|CDO\.Message|MailItem|mailto:/i,
  files: /\bOpen\b[^\n]{0,200}\bFor\s{1,5}(Input|Output|Append|Binary)\b|\.(SaveAs|SaveCopyAs)\b|\bWorkbooks\.Open\b|\b(Kill|FileCopy|MkDir|RmDir)\b|FileSystemObject|GetOpenFilename|GetSaveAsFilename/i,
  web: /XMLHTTP|WinHttp|URLDownloadToFile|InternetExplorer|https?:\/\/|FollowHyperlink|WEBSERVICE/i,
  database: /\bADODB\b|\bDAO\.|Provider\s{0,3}=|QueryTables|ODBC|OLEDB|\.OpenRecordset\b/i,
  program: /\bShell\b|WScript\.Shell|ShellExecute|\bDeclare\s{1,5}(PtrSafe\s{1,5})?(Sub|Function)\b|SendKeys/i,
});
const EVENT = /^(Auto_?Open|Auto_?Close|Workbook_\w+|Worksheet_\w+|\w+_(Click|Change|Initialize))$/i;
const START = /^\s{0,40}(?:(?:Public|Private|Friend|Static)\s{1,5}){0,2}(?:Sub|Function)\s{1,5}([^\s(]{1,255})/i;

/** A line without its comment (a `'` inside a "string" stays). */
function code(line) {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === "'" && !quoted) return line.slice(0, i);
  }
  return /^\s{0,40}Rem\b/i.test(line) ? '' : line;
}
const noStrings = (text) => text.replace(/"[^"\n]*"/g, '""');

/** After these a dot belongs to `With`, not to the word before it: `If _` + `.Value = 1`. */
const KEYWORD = /\b(?:If|ElseIf|While|Until|Case|And|Or|Not|Xor|Then|Else|Let|Set|Call|With)$/i;
/** The lines as VBA reads them: one that ends with ` _` goes on in the next one, `.Value` there belongs to what stands before it. */
function statementLines(lines) {
  const out = [];
  let open = false;
  for (const line of lines) {
    const goesOn = /\s_$/.test(line.trimEnd()), text = goesOn ? line.trimEnd().slice(0, -1) : line;
    if (open) out.at(-1).push(text); else out.push([text]);
    open = goesOn;
  }
  return out.map((parts) => parts.map((part, i) => {
    if (i === 0) return part.trimEnd();
    return (/^\s*\./.test(part) && !KEYWORD.test(parts[i - 1].trimEnd()) ? '' : ' ') + part.trim();
  }).join(''));
}

/** What stands in (brackets) or [brackets] goes, the brackets stay: `ws.Cells(r, 2).Value` -> `ws.Cells().Value`, `[Tab[Cena celkem]].Value` -> `[].Value`. */
function noArguments(line) {
  let depth = 0, out = '';
  for (const part of line.split(/([()[\]])/)) {
    if (part === ')' || part === ']') depth = Math.max(0, depth - 1);
    if (depth === 0) out += part;
    if (part === '(' || part === '[') depth++;
  }
  return out.replace(/(?<=[)\]])\s+(?=\.)|(?<=\.)\s+/g, ''); // no space around a dot; `If .Value` keeps its own
}

/** The whole left side, without a space: a condition starts with its word (`If ws.Cells().Value`), so it never matches. */
const CELL = /^\S*(?:\.(?:Value2?|Formula\w{0,12})|\b(?:Range|Cells)\(\))$/i;
/** Is a cell on the left of an assignment? Only the first `=` of a statement assigns, and none in a condition does; what follows Then or Else is a statement of its own. */
const writes = (lines) => statementLines(lines).some((line) => noArguments(noStrings(line)).split(/:(?!=)|\b(?:Then|Else)\b/i).some((part) => {
  const statement = part.trim().replace(/^\d+\s+/, '').replace(/^Let\s+/i, ''), at = statement.indexOf('=');
  return at > 0 && CELL.test(statement.slice(0, at).trimEnd());
}));
function does(lines) {
  const text = lines.join('\n');
  return Object.entries(CAPABILITIES).filter(([k, re]) => re.test(text) || (k === 'write' && writes(lines))).map(([k]) => k);
}

const DECIDES = /\b(?:If|IIf|While|Until|Switch|Select\s{1,5}Case)\b/i;
const ADDRESS = /\b(?:Cells|Range|Offset|Resize|Columns|Rows|Worksheets|Sheets)\([^()]{0,200}\)/gi;
/** A number other than 0 and 1 that is not only the address of a cell. */
const hasNumber = (text) => (text.replace(ADDRESS, '').match(/(?<![\w.#])\d+(?:\.\d+)?/g) ?? []).some((n) => Number(n) > 1 || !Number.isInteger(Number(n)));
/** What a person would lose without the text of a macro: `rules` = decisions and numbers, `decides`, `numbers`, `other`. */
function holds(lines) {
  const text = noStrings(lines.join('\n')), decides = DECIDES.test(text), numbers = hasNumber(text);
  return decides && numbers ? 'rules' : decides ? 'decides' : numbers ? 'numbers' : 'other';
}

/** `texts` = for each of `procedures` its text as written, the number of its lines and what it `holds`; for private.mjs only, never a part of the result (raw.mjs). */
export function analyzeModule(source) {
  const all = [], procedures = [], texts = [];
  let current = null;
  for (const raw of source.split(/\r\n?|\n/)) {
    const line = code(raw.slice(0, 2000));
    if (/^\s{0,40}Attribute /.test(line)) continue;
    const start = START.exec(line);
    if (start) current = { name: start[1], lines: [], written: [] };
    all.push(line);
    current?.lines.push(line);
    if (raw.trim()) current?.written.push(raw);
    if (current && /^\s{0,40}End\s{1,5}(Sub|Function)\b/i.test(line)) {
      procedures.push({ name: current.name, event: EVENT.test(current.name), does: does(current.lines) });
      if (texts.length < LIMITS.procedures) texts.push({ text: current.written.join('\n'), lines: current.written.length, holds: holds(current.lines) });
      current = null;
    }
  }
  return { empty: !all.some((l) => l.trim() && !/^\s*Option /i.test(l)), does: does(all), procedures: procedures.slice(0, LIMITS.procedures), texts, cut: procedures.length > LIMITS.procedures };
}
