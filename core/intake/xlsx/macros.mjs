// core/intake/xlsx/macros.mjs — what a macro touches, recognised from its text (T73a). A hint for a description, not a proof; nothing is run.
import { LIMITS } from './limits.mjs';

export const CAPABILITIES = Object.freeze({
  write: /\.(Value2?|Formula\w{0,6})\s{0,5}=|\.(ClearContents|PasteSpecial|Insert|Delete|AutoFill|Sort|FillDown)\b|\b(Range|Cells)\([^)]{0,80}\)\s{0,5}=|\.Copy\s{1,5}Destination/i,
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
const does = (text) => Object.entries(CAPABILITIES).filter(([, re]) => re.test(text)).map(([k]) => k);

export function analyzeModule(source) {
  const all = [], procedures = [];
  let current = null;
  for (const raw of source.split(/\r\n?|\n/)) {
    const line = code(raw.slice(0, 2000));
    if (/^\s{0,40}Attribute /.test(line)) continue;
    const start = START.exec(line);
    if (start) current = { name: start[1], lines: [] };
    all.push(line);
    current?.lines.push(line);
    if (current && /^\s{0,40}End\s{1,5}(Sub|Function)\b/i.test(line)) {
      procedures.push({ name: current.name, event: EVENT.test(current.name), does: does(current.lines.join('\n')) });
      current = null;
    }
  }
  return { empty: !all.some((l) => l.trim() && !/^\s*Option /i.test(l)), does: does(all.join('\n')), procedures: procedures.slice(0, LIMITS.procedures), cut: procedures.length > LIMITS.procedures };
}
