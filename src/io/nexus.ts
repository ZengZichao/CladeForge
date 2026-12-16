// AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md.
// NEXUS support. Reads EVERY `TREE` statement from the TREES block (honouring an
// optional TRANSLATE table) and writes a TAXA + TREES block, plus optional
// CHARACTERS / ASSUMPTIONS / MrBayes / BEAST blocks.
//
// Parsing is defensive but NOT lossy where it matters: comments are masked
// rather than deleted, so a `[&NHX:…]` / `[&date=…]` node annotation inside the
// TREES block survives into the ordered array `node.meta.comments` — every
// comment on the node, oldest first, never just the last one (the single-string
// `node.meta.comment` is read only for legacy documents) — exactly as it does on the plain
// Newick path. The masking keeps the string length identical, so
// statement boundaries (`;`, `BEGIN … END;`) are located on the masked copy —
// immune to a `;` or `,` inside a comment or a quoted label — while the text
// handed to the Newick parser is sliced from the raw input.

import { newParseBudget, parseNewickTrees, serializeNewick } from './newick';
import { costOf } from '../model/parsimony';
import { MISSING_STATE_CODES, newCharacterState, stateColorFor } from '../model/characters';
import { newId } from '../model/treeOps';
import { tr } from '../ui/strings';
import { assertTreeCount, assertTreeInput } from './limits';
import type { Character, NodeId, Project, SupportScale, TreeNode } from '../model/types';

/** Options controlling NEXUS export output. */
export interface NexusExportOptions {
  includeCharacters?: boolean;
  includeHypothesis?: boolean;
  includeMrBayes?: boolean;
  includeBeast?: boolean;
}

export const DEFAULT_NEXUS_OPTIONS: NexusExportOptions = {
  includeCharacters: false,
  includeHypothesis: false,
  includeMrBayes: false,
  includeBeast: false,
};

/**
 * Return a same-length copy of `s` whose `[...]` comment bodies and `'...'`
 * quoted-span bodies are replaced by spaces (the brackets / quotes stay). The
 * masked text is used only to locate structure — block headers and statement
 * terminators — so a `;` or `,` hidden inside a comment or a quoted label can
 * never split a statement in the wrong place, while every piece of *content* is
 * sliced from the raw string (which is what keeps NHX / FigTree annotations).
 */
function maskNexus(s: string): { masked: string; unterminatedComment: boolean } {
  const out = s.split('');
  let i = 0;
  let unterminatedComment = false;
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k += 1) {
      if (out[k] !== '\n') out[k] = ' ';
    }
  };
  while (i < s.length) {
    const c = s[i];
    if (c === '[') {
      const end = s.indexOf(']', i);
      if (end === -1) {
        // Unterminated comment. The tail IS blanked (the parser still sees the
        // structure before it), but the caller must report the root cause: the
        // old silent swallow masked everything after the stray "[" — including
        // the TREES block — and surfaced as a misleading "No TREES block found".
        unterminatedComment = true;
        blank(i + 1, s.length);
        break;
      }
      blank(i + 1, end);
      i = end + 1;
      continue;
    }
    if (c === "'" || c === '"') {
      // Both quote styles. `escapeName` in newick.ts writes DOUBLE quotes, so
      // without this a `;` inside a taxon name ended the statement mid-tree and
      // CladeForge could not read back its own NEXUS export;
      // an odd number of apostrophes likewise blanked the rest of the file.
      let k = i + 1;
      while (k < s.length) {
        if (s[k] === c) {
          if (s[k + 1] === c) {
            k += 2; // doubled quote = an escaped literal quote
            continue;
          }
          break;
        }
        k += 1;
      }
      blank(i + 1, Math.min(k, s.length));
      i = k + 1;
      continue;
    }
    i += 1;
  }
  return { masked: out.join(''), unterminatedComment };
}

/** Split on `sep` only when outside single-quoted spans ('' is an escaped quote). */
function splitOutsideQuotes(s: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (c === "'") {
      quoted = !quoted;
      cur += c;
    } else if (c === sep && !quoted) {
      out.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out;
}

function unquote(label: string): string {
  const t = label.trim();
  if (t.startsWith("'") && t.endsWith("'") && t.length >= 2) {
    return t.slice(1, -1).replace(/''/g, "'");
  }
  return t;
}

/**
 * A `TRANSLATE` table maps the short tokens used inside the TREE string to real
 * taxon names. `raw` / `masked` are the same TREES-block region; the table body
 * is delimited on the masked copy so a `;` inside a quoted name cannot cut it
 * short, and read from the raw copy so the names themselves survive.
 */
function parseTranslateTable(raw: string, masked: string): Map<string, string> {
  const map = new Map<string, string>();
  const m = /\btranslate\b/i.exec(masked);
  if (!m) return map;
  const from = m.index + m[0].length;
  const semi = masked.indexOf(';', from);
  const body = raw.slice(from, semi === -1 ? raw.length : semi);
  for (const entry of splitOutsideQuotes(body, ',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    // "key label" — key is the first whitespace-delimited token, label the rest.
    const km = /^(\S+)\s+([\s\S]+)$/.exec(trimmed);
    if (km) map.set(km[1], unquote(km[2]));
  }
  return map;
}

/** One `TREE name = …;` statement, with the rootedness flag it declared. */
interface NexusTreeStatement {
  newick: string;
  /** true = `[&R]`, false = `[&U]`, undefined = the file said nothing. */
  rooted?: boolean;
}

/**
 * Consume the statement-level `[&R]` / `[&U]` marker. It must be taken off the
 * Newick text: it describes the whole tree, and leaving it in place would make
 * the Newick parser store it as a *node* annotation and re-emit it on export.
 * Tolerates the MrBayes shape `TREE 1 = 1234.5 [&R] (…)`.
 */
function takeRootedMarker(body: string): NexusTreeStatement {
  const m = /^\s*(?:[-+.\d]+\s+)?\[\s*&?\s*([RUru])\s*\]/.exec(body);
  if (!m) return { newick: body.trim() };
  return {
    newick: body.slice(m[0].length).trim(),
    rooted: m[1].toUpperCase() === 'R',
  };
}

/** Every `TREE` statement of one `BEGIN TREES; … END;` region. */
function findTreeStatements(raw: string, masked: string): NexusTreeStatement[] {
  const out: NexusTreeStatement[] = [];
  const re = /\btree\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked))) {
    const eq = masked.indexOf('=', m.index);
    const semi = masked.indexOf(';', m.index);
    if (eq === -1 || (semi !== -1 && eq > semi)) continue; // not a TREE statement
    const end = semi === -1 ? masked.length : semi;
    const body = raw.slice(eq + 1, end);
    if (body.trim()) out.push(takeRootedMarker(body));
    re.lastIndex = end;
  }
  return out;
}

/** Raw + masked text of every `BEGIN TREES; … END;` block in the file. */
function treesBlocks(input: string): { raw: string; masked: string }[] {
  const maskedAll = maskNexus(input).masked;
  const blocks: { raw: string; masked: string }[] = [];
  const re = /begin\s+trees\s*;/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(maskedAll))) {
    const from = m.index + m[0].length;
    const endM = /end\s*;/gi.exec(maskedAll.slice(from));
    const to = endM ? from + endM.index : maskedAll.length;
    blocks.push({ raw: input.slice(from, to), masked: maskedAll.slice(from, to) });
    if (endM) re.lastIndex = to + endM[0].length;
  }
  return blocks;
}

/** Result of reading a NEXUS file: all trees it declares + what was lossy. */
export interface NexusParseResult {
  projects: Project[];
  issues: string[];
}

/** Same option surface the Newick path takes (see NewickParseOptions). */
export interface NexusParseOptions {
  supportConvention?: 'auto' | SupportScale;
}

/**
 * Read every tree of a NEXUS file. Multi-tree files — posteriors, bootstrap
 * replicates, MCCTREE sets — yield the whole list plus the lossiness notes, never
 * just the first tree; callers are expected to route them through the same tree
 * chooser the Newick path uses. `options.supportConvention` (when given) is
 * forwarded to the Newick reader so a NEXUS file can declare 0–1 / 0–100 the
 * same way a Newick file can.
 */
export function parseNexusTrees(
  input: string,
  name = 'Imported tree',
  options: NexusParseOptions = {},
): NexusParseResult {
  assertTreeInput(input);
  const { unterminatedComment } = maskNexus(input);
  if (unterminatedComment) {
    throw new Error(
      tr(
        `NEXUS 解析错误：文件中有一个未闭合的「[」注释——从它到文件尾的全部内容都被当作注释忽略了（因此找不到 BEGIN TREES）。请补上对应的「]」或删掉这个「[」。`,
        `NEXUS parse error: the file contains an unclosed "[" comment — everything from it to the end of the file was ignored as a comment (so no BEGIN TREES can be found). Close it with "]" or remove the "[".`,
      ),
    );
  }
  const blocks = treesBlocks(input);
  if (blocks.length === 0) {
    throw new Error(
      tr(
        'NEXUS 文件中没有 TREES 块（需要 BEGIN TREES; ... END; 语句）',
        'No TREES block found in the NEXUS file (expected BEGIN TREES; ... END;)',
      ),
    );
  }

  // Each statement carries the TRANSLATE table of the block it came from: a single
  // hoisted table would let a later BEGIN TREES block rename the trees declared by
  // an earlier one and silently mis-label the first tree.
  const statements: Array<{ stmt: NexusTreeStatement; translate: Map<string, string> }> = [];
  for (const b of blocks) {
    const translate = parseTranslateTable(b.raw, b.masked);
    for (const stmt of findTreeStatements(b.raw, b.masked)) statements.push({ stmt, translate });
  }
  if (statements.length === 0) {
    throw new Error(
      tr(
        'NEXUS 文件的 TREES 块中没有 TREE 语句（需要 Tree tree_name = ...; 形式）',
        'No TREE statement found in the NEXUS TREES block (expected "Tree <name> = ...;")',
      ),
    );
  }
  // A NEXUS file may hold thousands of TREE statements; if each got its own node
  // budget the document-level ceilings would not bind, so one budget is shared.
  assertTreeCount(statements.length);
  const budget = newParseBudget();

  const issues: string[] = [];
  const projects: Project[] = [];
  statements.forEach(({ stmt, translate }, idx) => {
    const label = statements.length > 1 ? `${name} (${idx + 1})` : name;
    const { projects: parsed, issues: nwkIssues } = parseNewickTrees(
      stmt.newick.endsWith(';') ? stmt.newick : `${stmt.newick};`,
      label,
      budget,
      {
        supportConvention: options.supportConvention,
        // The statement-level marker was stripped before parsing, so the Newick
        // layer would otherwise infer "unrooted" from a trifurcate shape and
        // contradict the file's own [&R].
        ...(stmt.rooted !== undefined ? { declaredRooted: stmt.rooted } : {}),
      },
    );
    issues.push(...nwkIssues);
    const project = parsed[0];
    if (!project) return;

    // `parseNewickTrees` already recorded the declared rootedness on the root.
    // Only the "unrooted loaded into a rooted model" note is NEXUS-specific.
    if (stmt.rooted === false) {
      issues.push(
        tr(
          '文件声明该树为无根树（[&U]）：CladeForge 内部按有根邻接表存储，重新定根/极性请显式指定外群；导出 NEXUS 时将原样保留 [&U] 标记',
          'The file declares this tree unrooted ([&U]): CladeForge stores an adjacency rooted at its root node, so set an outgroup explicitly before trusting polarity; the [&U] marker is kept on export',
        ),
      );
    }

    if (translate.size > 0) {
      for (const id of Object.keys(project.nodes) as NodeId[]) {
        const node = project.nodes[id];
        if (node.childrenIds.length === 0 && translate.has(node.label)) {
          // NEXUS treats an unquoted underscore in a taxon name as a blank, the
          // same rule the inline Newick reader applies. Leaving it literal made
          // `TRANSLATE 1 Homo_sapiens` disagree with `(Homo_sapiens,…)` in the
          // same file — and broke joins with tables normalised to spaces.
          node.label = (translate.get(node.label) as string).replace(/_/g, ' ');
        }
      }
    }
    projects.push(project);
  });
  if (projects.length === 0) {
    throw new Error(
      tr(
        'NEXUS 文件的 TREE 语句未能解析出任何树',
        'The TREE statements of the NEXUS file produced no parsable tree',
      ),
    );
  }

  // A file that carries BOTH trees and a character matrix gets the matrix
  // attached to EVERY tree, joined by label — the "trees + traits travel
  // together" shape of the MrBayes / Mesquite world. Attaching it only to the
  // first tree meant that picking any other tree from the multi-tree dialog
  // produced a tree with no characters and no explanation. A partial join is
  // reported, never hidden.
  try {
    const matrix = parseNexusMatrix(input);
    issues.push(...matrix.issues, ...matrix.unsupported);
    if (matrix.characters.length > 0) {
      let attached = 0;
      let firstMatched = 0;
      let firstUnmatched: string[] = [];
      projects.forEach((target, i) => {
        // `applyMatrixToProject` consumes the transient per-label buckets, so
        // the second tree needs a fresh read of the same blocks.
        const fresh = i === 0 ? matrix : parseNexusMatrix(input);
        const join = applyMatrixToProject(target, fresh);
        if (join.matched === 0) return;
        target.characters = [...target.characters, ...fresh.characters];
        if (attached === 0) {
          firstMatched = join.matched;
          firstUnmatched = join.unmatchedLabels;
        }
        attached += 1;
      });
      if (attached > 0) {
        issues.push(
          projects.length === 1
            ? tr(
                `已从 DATA/CHARACTERS 块导入 ${matrix.characters.length} 个性状，${firstMatched} 个末端匹配成功${firstUnmatched.length > 0 ? `；${firstUnmatched.length} 个矩阵行未匹配到树上的末端（${firstUnmatched.slice(0, 3).join('、')}）` : ''}`,
                `Imported ${matrix.characters.length} character${matrix.characters.length === 1 ? '' : 's'} from the DATA/CHARACTERS block; ${firstMatched} tip${firstMatched === 1 ? '' : 's'} matched${firstUnmatched.length > 0 ? `; ${firstUnmatched.length} matrix row${firstUnmatched.length === 1 ? '' : 's'} matched no tip (${firstUnmatched.slice(0, 3).join(', ')})` : ''}`,
              )
            : tr(
                `已从 DATA/CHARACTERS 块导入 ${matrix.characters.length} 个性状，并附加到 ${attached}/${projects.length} 棵树（每棵树按末端名分别匹配）`,
                `Imported ${matrix.characters.length} character${matrix.characters.length === 1 ? '' : 's'} from the DATA/CHARACTERS block and attached them to ${attached}/${projects.length} tree${projects.length === 1 ? '' : 's'} (each tree matched by tip label)`,
              ),
        );
      }
    }
  } catch {
    // matrix reading is best-effort; the trees remain valid on its failure
  }
  return { projects, issues };
}

/**
 * Read a NEXUS file that may contain trees, a character matrix, or both.
 * This is the single entry the import dialog should use: a matrix-only file
 * (the usual MrBayes / PAUP morphology input) is no longer an error — it
 * returns the characters so the caller can offer "import as character matrix".
 */
export function parseNexusFile(
  input: string,
  name = 'Imported tree',
  options: NexusParseOptions = {},
): { projects: Project[]; matrix: NexusMatrixResult | null; issues: string[] } {
  const issues: string[] = [];
  let projects: Project[] = [];
  try {
    const parsed = parseNexusTrees(input, name, options);
    projects = parsed.projects;
    issues.push(...parsed.issues);
  } catch (e) {
    issues.push(
      tr(
        `未找到可解析的 TREES 块（${e instanceof Error ? e.message : String(e)}）；尝试按性状矩阵导入`,
        `No parsable TREES block (${e instanceof Error ? e.message : String(e)}); trying to read a character matrix`,
      ),
    );
  }
  let matrix: NexusMatrixResult | null = null;
  try {
    const m = parseNexusMatrix(input);
    if (m.characters.length > 0 || m.unsupported.length > 0) matrix = m;
    if (projects.length === 0) {
      // With no tree to fall back on, the matrix diagnostics ARE the answer:
      // a DNA-only alignment must say "sequence matrices are not supported",
      // not "no TREES block". Prepending keeps issues[0] — the text the caller
      // shows — pointing at the real cause.
      issues.unshift(...m.unsupported, ...m.issues);
    }
  } catch (e) {
    // A matrix that fails to read is not "no matrix": swallowing the error (and
    // the issues it had already accumulated) made a malformed DATA block
    // indistinguishable from an absent one. Report the reason and carry on.
    matrix = null;
    const message = tr(
      `性状矩阵读取失败：${e instanceof Error ? e.message : String(e)}`,
      `Reading the character matrix failed: ${e instanceof Error ? e.message : String(e)}`,
    );
    if (projects.length === 0) issues.unshift(message);
    else issues.push(message);
  }
  if (projects.length === 0 && !matrix) {
    throw new Error(
      issues[0] ||
        tr(
          'NEXUS 文件中没有可解析的树或性状矩阵（需要 BEGIN TREES 或 BEGIN DATA/CHARACTERS 块）',
          'No parsable trees or character matrix in the NEXUS file (expected a BEGIN TREES or BEGIN DATA/CHARACTERS block)',
        ),
    );
  }
  return { projects, matrix, issues };
}

/** Read the FIRST tree of a NEXUS file (see `parseNexusTrees` for all of them). */
export function parseNexus(input: string, name = 'Imported tree'): Project {
  return parseNexusTrees(input, name).projects[0];
}

// --- export ------------------------------------------------------------------

// Cell symbols for a STANDARD matrix: 1-based digits, then letters. 1-based
// because NEXUS state numbering starts at 1 (a 0-based matrix is read with an
// off-by-one by every downstream tool) — and because each character gets its own
// symbol set, a character may declare up to
// STATE_SYMBOLS.length states without another character stealing a symbol.
const STATE_SYMBOLS = '123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

function leafNodes(project: Project): TreeNode[] {
  return Object.values(project.nodes).filter((n) => n.childrenIds.length === 0);
}

/** Discrete characters written to a STANDARD matrix (≥1 declared state). */
function discreteCharacters(project: Project): Character[] {
  return project.characters.filter((c) => c.type === 'discrete' && c.states.length > 0);
}

/** Continuous characters: they can never share a block with a STANDARD matrix. */
function continuousCharacters(project: Project): Character[] {
  return project.characters.filter((c) => c.type === 'continuous');
}

/** A NEXUS name: bare when it is already a safe identifier, else quoted. */
function nexusName(label: string): string {
  const l = (label || '').trim() || 'unnamed';
  return /^[A-Za-z0-9_.\-+]+$/.test(l) ? l : `'${l.replace(/'/g, "''")}'`;
}

/** Comment text: brackets would close the comment early, so they are removed. */
function nexusComment(text: string): string {
  return `[${text.replace(/[[\]\n]/g, ' ')}]`;
}

/**
 * Tip names used consistently by TAXLABELS, every CHARACTERS matrix and the
 * TREE string. A blank label falls back to the node id and duplicates get a
 * numeric suffix: a TAXA block with repeated or empty labels is rejected outright
 * by PAUP, and TAXLABELS disagreeing with the tree is worse.
 *
 * Exported because the R-script exporter needs the SAME mapping: its `tips`
 * vector is keyed on the tip label, so two tips called `Taxon_A` collapse
 * into one entry there too, and the second one's states are silently lost.
 *
 * The renaming is reported rather than hidden: `tipNameNotices` lists every tip
 * whose exported name differs from what the user typed, and the export actions
 * surface it, so a file is never written under names the user did not choose
 * without saying so.
 */
export function tipNamesWithNotices(project: Project): { names: Map<NodeId, string>; notices: string[] } {
  const used = new Set<string>();
  const names = new Map<NodeId, string>();
  const notices: string[] = [];
  for (const n of leafNodes(project)) {
    const base = (n.label || '').trim() || n.id;
    let name = base;
    for (let k = 2; used.has(name); k += 1) name = `${base}_${k}`;
    used.add(name);
    names.set(n.id, name);
    if (name !== (n.label || '')) notices.push(name);
  }
  return { names, notices };
}

export function tipNameNotices(project: Project): string[] {
  return tipNamesWithNotices(project).notices;
}

export function tipNames(project: Project): Map<NodeId, string> {
  return tipNamesWithNotices(project).names;
}

/** Shallow copy of `project` whose tips carry the names from `names`. */
function projectWithTipNames(project: Project, names: Map<NodeId, string>): Project {
  const nodes = { ...project.nodes };
  for (const [id, name] of names) {
    const n = nodes[id];
    if (n) nodes[id] = { ...n, label: name };
  }
  return { ...project, nodes };
}

/**
 * CHARACTERS blocks. One block per discrete character, so each block can
 * declare its own SYMBOLS / CHARLABELS / STATELABELS and the symbol→state
 * mapping is unambiguous (a single shared block cannot express per-character
 * state names once characters disagree). Continuous characters go to their own
 * `DATATYPE=CONTINUOUS` block instead of being written as `?` while still being
 * counted in NCHAR, which would make the export read as all-missing data.
 */
function buildCharactersBlock(project: Project): string {
  const leaves = leafNodes(project);
  const names = tipNames(project);
  if (leaves.length === 0) return '';
  const blocks: string[] = [];

  for (const c of discreteCharacters(project)) {
    const symbolCount = Math.min(c.states.length, STATE_SYMBOLS.length);
    const symbols = STATE_SYMBOLS.slice(0, symbolCount);
    const lines = [
      'BEGIN CHARACTERS;',
      nexusComment(
        `CladeForge character "${c.name}" — one character per block so STATELABELS ` +
          `bind to SYMBOLS; state ${symbolCount < c.states.length ? `indices beyond ${symbolCount} ` : ''}` +
          `and uncoded / undeclared cells are written as MISSING (?)`,
      ),
      `  DIMENSIONS NTAX=${leaves.length} NCHAR=1;`,
      `  FORMAT DATATYPE=STANDARD MISSING=? GAP=- SYMBOLS="${symbols}";`,
      `  CHARLABELS ${nexusName(c.name)};`,
      // STATELABELS takes the character NUMBER first — `STATELABELS s0 s1;` is
      // not a valid statement and readers would misparse it.
      `  STATELABELS 1 ${c.states.slice(0, symbolCount).map((s) => nexusName(s.label)).join(' ')};`,
      '  MATRIX',
    ];
    for (const n of leaves) {
      const v = n.charStates?.[c.id];
      let cell = '?';
      if (Array.isArray(v)) {
        // A polymorphic / partially-resolved observation is written as the
        // NEXUS polymorphism group — exporting `?` claimed the cell was
        // MISSING and lost the observation.
        const syms = v
          .map((id) => c.states.findIndex((s) => s.id === id))
          .filter((i) => i >= 0 && i < symbolCount)
          .map((i) => STATE_SYMBOLS[i]);
        if (syms.length === v.length && syms.length === 1) cell = syms[0];
        else if (syms.length === v.length && syms.length > 1) cell = `(${syms.join('')})`;
      } else if (typeof v === 'string') {
        const idx = c.states.findIndex((s) => s.id === v);
        cell = idx >= 0 && idx < symbolCount ? STATE_SYMBOLS[idx] : '?';
      }
      lines.push(`    ${nexusName(names.get(n.id) ?? n.id)}  ${cell}`);
    }
    lines.push('  ;', 'END;', '');
    blocks.push(lines.join('\n'));
  }

  const cont = continuousCharacters(project);
  if (cont.length) {
    const lines = [
      'BEGIN CHARACTERS;',
      nexusComment(
        'CladeForge continuous characters — DATATYPE=CONTINUOUS, one column per character; ' +
          'nodes without a numeric value are MISSING (?)',
      ),
      `  DIMENSIONS NTAX=${leaves.length} NCHAR=${cont.length} NEXTRA=${cont.length};`,
      '  FORMAT DATATYPE=CONTINUOUS MISSING=?;',
      `  CHARLABELS ${cont.map((c, i) => `${i + 1} ${nexusName(c.name)}`).join(' ')};`,
      '  MATRIX',
    ];
    for (const n of leaves) {
      const cells = cont.map((c) => {
        const v = n.charStates?.[c.id];
        return typeof v === 'number' && Number.isFinite(v) ? String(v) : '?';
      });
      lines.push(`    ${nexusName(names.get(n.id) ?? n.id)}  ${cells.join(' ')}`);
    }
    lines.push('  ;', 'END;', '');
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n');
}

/**
 * The step matrix the parsimony pass actually applies. `costOf` is imported
 * straight from model/parsimony.ts so this block is the *same* function the
 * analysis uses — a matrix that merely looks like the project's would contradict
 * it (`costOf` falls back cell-wise to 0 on the diagonal / 1 off it when a cell
 * is absent or unusable).
 */
function appliedCostMatrix(c: Character): number[][] {
  const k = c.states.length;
  return Array.from({ length: k }, (_, i) =>
    Array.from({ length: k }, (_, j) => costOf(c.costMatrix, i, j)),
  );
}

/** DEFTYPE that matches a cost matrix, so the block cannot contradict it.
 *  `CUSTOM` covers everything a single keyword cannot express — weighted,
 *  non-metric or asymmetric (irreversible) matrices — where COSTMATRIX below is
 *  the authoritative statement of the model. */
function defTypeOf(matrix: number[][]): 'ADDITIVE' | 'NONADDITIVE' | 'CUSTOM' {
  // Uniform first: for a 2-state character |i−j| and the Fitch matrix coincide,
  // and the model actually applied is unordered change (Fitch), not a ladder.
  if (matrix.every((row, i) => row.every((v, j) => v === (i === j ? 0 : 1)))) return 'NONADDITIVE';
  if (matrix.every((row, i) => row.every((v, j) => v === Math.abs(i - j)))) return 'ADDITIVE';
  return 'CUSTOM';
}

/**
 * ASSUMPTIONS block: the real cost matrices. The old block claimed
 * `DEFTYPE = UNORD` for every character while `scriptExport` embedded a weighted
 * Sankoff matrix, i.e. the two exports of one project stated mutually exclusive
 * models, and its `CHARSET <name> = <state labels…>` lines listed state NAMES in
 * a character-number set, which no NEXUS reader parses.
 *
 * Written per character, in the order the CHARACTERS blocks appear (that order
 * is what `APPLYTO=(n)` / `CHARSET = n` number), with
 * `OPTIONS DEFTYPE=… / OPTIONS COSTMATRIX=(…) APPLYTO=(n)` — the row-major
 * matrix the parsimony pass actually applies.
 */
function buildAssumptionsBlock(project: Project): string {
  const chars = discreteCharacters(project);
  if (chars.length === 0) return '';
  const lines = [
    'BEGIN ASSUMPTIONS;',
    nexusComment(
      'CladeForge hypothesis/step-matrix block. DEFTYPE and COSTMATRIX are read back from the ' +
        'matrices the Sankoff pass actually applies (uniform when a character declares none), so ' +
        'this block can never disagree with the analysis. Rows are row-major; state order is the ' +
        'STATELABELS order of the matching CHARACTERS block; APPLYTO / CHARSET numbers follow the ' +
        'order the CHARACTERS blocks are written in.',
    ),
  ];
  chars.forEach((c, i) => {
    const n = i + 1;
    const matrix = appliedCostMatrix(c);
    const flat = matrix.map((row) => row.join(' ')).join(' ');
    lines.push(`  ${nexusComment(`character ${n}: ${c.name}`)}`);
    lines.push(`  CHARSET ${nexusName(c.name)} = ${n};`);
    lines.push(`  OPTIONS DEFTYPE=${defTypeOf(matrix)} APPLYTO=(${n});`);
    lines.push(`  OPTIONS COSTMATRIX=(${flat}) APPLYTO=(${n}) STATES=(${c.states.map((_, k) => k + 1).join(' ')});`);
  });
  lines.push('END;', '');
  return lines.join('\n');
}

/**
 * MrBayes instruction block. It is a *template*: the command spellings are not
 * validated against a real `mb` run, so the block says so in-file instead of
 * pretending to be executable. Character numbering matches the discrete
 * CHARACTERS blocks written by `buildCharactersBlock`.
 */
function buildMrBayesBlock(project: Project): string {
  const chars = discreteCharacters(project);
  const lines = [
    'BEGIN MRBAYES;',
    '  [ CladeForge template — check every command against your MrBayes version before running. ]',
    '  lset nst=1;',
  ];
  if (chars.length > 0) {
    lines.push(`  charset chars = 1-${chars.length};`);
    lines.push('  lset applyto=(all) coding=all;');
  }
  lines.push('  prset statefreqpr=equal;');
  // Fossil calibrations use the MrBayes `calibrate` command with a uniform
  // prior spanning the documented min/max age.
  for (const cal of project.calibrationPoints) {
    const node = project.nodes[cal.nodeId];
    const label = node?.label || cal.nodeId.slice(0, 6);
    const safe = /^[A-Za-z0-9_.\-+]+$/.test(label) ? label : `'${label.replace(/'/g, "''")}'`;
    lines.push(`  calibrate ${safe} = uniform(${cal.minAge}, ${cal.maxAge});`);
  }
  lines.push('  mcmc ngen=10000 samplefreq=100 printfreq=100;');
  // burnin is a *number of samples*, so it must be derived from samplefreq —
  // 10000/100 = 100 samples, of which the first quarter is discarded.
  lines.push('  sumt burnin=25;');
  lines.push('  sump burnin=25;');
  lines.push('END;', '');
  return lines.join('\n');
}

/**
 * Informational BEAST block. BEAST itself is driven by XML rather than NEXUS,
 * so calibrations are emitted as NEXUS comments (`[ ... ]`) documenting the
 * priors to translate — emitting pseudo-syntax as executable statements would
 * break real NEXUS parsers.
 */
function buildBeastBlock(project: Project): string {
  // A NEXUS comment ends at the first `]`, so a calibration label is run through
  // the same `nexusComment()` the rest of the writer uses rather than being
  // interpolated raw.
  const lines = ['BEGIN BEAST;'];
  lines.push('  [ BEAST is configured via XML; translate the priors below by hand. ]');
  if (project.calibrationPoints.length === 0) {
    lines.push('  [ No calibration points defined; add fossil calibrations for a dated analysis. ]');
  } else {
    for (const cal of project.calibrationPoints) {
      const node = project.nodes[cal.nodeId];
      const label = node?.label || cal.nodeId.slice(0, 6);
      const lo = Number.isFinite(cal.minAge) ? cal.minAge : 'NA';
      const hi = Number.isFinite(cal.maxAge) ? cal.maxAge : 'NA';
      lines.push(`  ${nexusComment(`calibrate ${label}: lognormal prior, min ${lo}, max ${hi}`)}`);
    }
  }
  lines.push('  [ clock: strict, uniform branch-length prior suggested for first runs ]');
  lines.push('END;', '');
  return lines.join('\n');
}

export function serializeNexus(project: Project, options: NexusExportOptions = DEFAULT_NEXUS_OPTIONS): string {
  const names = tipNames(project);
  const leaves = leafNodes(project);
  const taxLabels = leaves.map((n) => nexusName(names.get(n.id) ?? n.id)).join(' ');
  // A TRANSLATE table (index → name) rides along, and the TREE statements
  // reference the indices. Two reasons this is no longer optional:
  //  1. the module itself recommends "read the exported node table or a NEXUS
  //     TRANSLATE block" for names ape 5.8.1 mangles (quoted labels) — a
  //     recommendation the file has to make true;
  //  2. MrBayes / PAUP consumers key the translate table, not the literal names.
  const translateRows = leaves
    .map((n, i) => `    ${i + 1} ${nexusName(names.get(n.id) ?? n.id)}`)
    .join(',\n');
  const numbered = new Map(leaves.map((n, i) => [n.id, String(i + 1)] as const));
  const newick = serializeNewick(projectWithTipNames(project, numbered));
  // Honour what the document says about its root instead of always claiming
  // [&R]: an [&U] import re-exported as rooted would let PAUP / MrBayes / RASP
  // polarise the characters on a wrong root. A document that never
  // said anything keeps the CladeForge convention (rooted).
  const rooted = project.nodes[project.rootId]?.meta?.rooted;
  const rootFlag = rooted === false ? '[&U]' : '[&R]';
  const blocks = [
    '#NEXUS',
    '',
    'BEGIN TAXA;',
    `  DIMENSIONS NTAX=${leaves.length};`,
    `  TAXLABELS ${taxLabels};`,
    'END;',
    '',
    'BEGIN TREES;',
    '  TRANSLATE',
    `${translateRows};`,
    `  TREE tree1 = ${rootFlag} ${newick}`,
    'END;',
    '',
  ];
  if (options.includeCharacters) {
    const block = buildCharactersBlock(project);
    if (block) blocks.push(block);
  }
  if (options.includeHypothesis) {
    const block = buildAssumptionsBlock(project);
    if (block) blocks.push(block);
  }
  if (options.includeMrBayes) {
    blocks.push(buildMrBayesBlock(project));
  }
  if (options.includeBeast) {
    blocks.push(buildBeastBlock(project));
  }
  return blocks.join('\n');
}

// --- DATA / CHARACTERS block reading -------------------------------------------
// NEXUS used to be a one-way door: the writer emitted DATA/CHARACTERS/
// ASSUMPTIONS blocks the reader never touched, so a matrix exported from this
// app (or from Mesquite / PAUP / MrBayes) could not come back in — the "import"
// silently kept only the topology. The parser below closes the loop.

export interface NexusMatrixResult {
  characters: Character[];
  issues: string[];
  /** TAXA the matrix carries (in declaration order). */
  tipLabels: string[];
  /** DATATYPEs found but not imported (e.g. DNA), with the reason. */
  unsupported: string[];
}

interface MatrixBlock {
  datatype: string;
  symbols: string;
  /** Declared taxon labels (from TAXLABELS), when the block declares them. */
  declaredTaxa: string[];
  /** taxon → one cell per column (interleaved rows concatenated, cells expanded). */
  rows: Map<string, string[]>;
  stateLabels: Map<number, string[]>;
  /** Character number (1-based) → declared CHARSTATELABELS name. */
  charNames: Map<number, string>;
  /** Declared MISSING/GAP codes on top of the built-in `?` / `-`. */
  missingCodes: string[];
  costMatrices: { applyTo: number[]; matrix: number[][] }[];
  columns: number;
}

/**
 * Expand a STANDARD row's whitespace tokens into one cell per column. A
 * compact (unspaced) token like `01` is TWO columns — reading it as one cell
 * used to reinterpret whole columns as a single polymorphic state. `(`/`{`
 * group their contents into ONE cell: that is the NEXUS polymorphism /
 * uncertainty syntax and must survive as a single cell.
 */
function expandStandardCells(tokens: string[]): string[] {
  const cells: string[] = [];
  for (const tok of tokens) {
    let cur = '';
    let depth = 0;
    for (const ch of tok) {
      if (depth > 0) {
        cur += ch;
        if (ch === ')' || ch === '}') {
          depth -= 1;
          cells.push(cur);
          cur = '';
        }
        continue;
      }
      if (ch === '(' || ch === '{') {
        cur = ch;
        depth = 1;
        continue;
      }
      cells.push(ch);
    }
    if (cur) cells.push(cur); // unterminated group: keep it whole
  }
  return cells;
}

function blocksOf(input: string, kinds: string[]): { raw: string; masked: string }[] {
  const maskedAll = maskNexus(input).masked;
  const out: { raw: string; masked: string }[] = [];
  const re = new RegExp(`begin\\s+(${kinds.join('|')})\\s*;`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(maskedAll))) {
    const from = m.index + m[0].length;
    const endM = /end\s*;/gi.exec(maskedAll.slice(from));
    const to = endM ? from + endM.index : maskedAll.length;
    out.push({ raw: input.slice(from, to), masked: maskedAll.slice(from, to) });
    if (endM) re.lastIndex = to + endM[0].length;
  }
  return out;
}

function parseMatrixBlock(raw: string, masked: string): MatrixBlock | null {
  const datatypeM = /datatype\s*=\s*([A-Za-z]+)/i.exec(masked);
  const datatype = (datatypeM?.[1] ?? 'STANDARD').toUpperCase();
  // SYMBOLS is a QUOTED span, so the masked copy blanks its content; the value
  // must be sliced from the RAW text at the same coordinates (masking preserves
  // length). Reading it off the masked copy made `symbols` whitespace and
  // silently broke every symbol-order decision downstream.
  const symbolsM = /symbols\s*=\s*"([^"]*)"/i.exec(masked);
  const symbols = symbolsM
    ? raw.slice(
        symbolsM.index + symbolsM[0].length - symbolsM[1].length - 1,
        symbolsM.index + symbolsM[0].length - 1,
      )
    : '01';
  const ncharM = /nchar\s*=\s*(\d+)/i.exec(masked);
  const columns = ncharM ? Number(ncharM[1]) : 0;

  /**
   * Read a `KEY=value` flag from the FORMAT line, slicing the value from the
   * RAW text so a quoted value (`MISSING="?"`) survives the masking.
   */
  const formatFlag = (key: string): string => {
    const m = new RegExp(`${key}\\s*=\\s*("[^"]*"|'[^']*'|[^\\s;]+)`, 'i').exec(masked);
    if (!m) return '';
    const from = m.index + m[0].length - m[1].length;
    return raw.slice(from, from + m[1].length).replace(/^["']|["']$/g, '');
  };
  // Declared missing / gap codes join the built-in `?` / `-`: a file that says
  // MISSING=X means X is unobserved, not a third character state.
  const extraMissing = [...(formatFlag('missing') || ''), ...(formatFlag('gap') || '')];

  const declaredTaxa: string[] = [];
  {
    // The word boundary must not match the TAIL of CHARSTATELABELS, and the
    // labels must be read from the RAW region: the masked copy blanks quoted
    // names, which used to turn `'Taxon A'` into spaces and silently drop the
    // row that used it.
    const taxM = /(?:^|[^A-Za-z])taxlabels\s+([^;]*);/i.exec(masked);
    if (taxM) {
      const bodyStart = taxM.index + taxM[0].length - (taxM[1].length + 1);
      const bodyRaw = raw.slice(bodyStart, bodyStart + taxM[1].length);
      for (const tok of splitOutsideQuotes(bodyRaw, ' ')) {
        const t = unquote(tok.trim());
        if (t) declaredTaxa.push(t);
      }
    }
  }

  const stateLabels = new Map<number, string[]>();
  const charNames = new Map<number, string>();
  {
    // CHARLABELS <name> [<name> …]; lists the character names in column order.
    // CladeForge's own continuous export writes explicit index/name pairs
    // (`1 'body size' 2 'leg length'`), so both shapes are accepted; a numeric
    // token is only read as an index when the pairs are exactly 1..n.
    // CHARSTATELABELS below overrides this when a file carries both.
    {
      const chl = /(?:^|[^A-Za-z])charlabels\s+([^;]*);/i.exec(masked);
      if (chl) {
        const bodyStart = chl.index + chl[0].length - (chl[1].length + 1);
        const bodyRaw = raw.slice(bodyStart, bodyStart + chl[1].length);
        const toks = splitOutsideQuotes(bodyRaw, ' ')
          .map((t) => unquote(t.trim()))
          .filter(Boolean);
        const numbered =
          toks.length > 0 &&
          toks.length % 2 === 0 &&
          toks.every((t, i) => (i % 2 === 1 ? true : /^\d+$/.test(t))) &&
          toks.filter((_, i) => i % 2 === 0).every((t, i) => Number(t) === i + 1);
        if (numbered) {
          for (let i = 0; i < toks.length; i += 2) charNames.set(Number(toks[i]), toks[i + 1]);
        } else {
          toks.forEach((name, i) => charNames.set(i + 1, name));
        }
      }
    }
    // `(?:^|[^A-Za-z])` keeps CHARSTATELABELS from being read as STATELABELS —
    // a bare `\b`-style match used to fire inside the longer keyword and its
    // body then overwrote the real state labels.
    const re = /(?:^|[^A-Za-z])statelabels\s+([^;]*);/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(masked))) {
      const bodyStart = m.index + m[0].length - (m[1].length + 1);
      const bodyRaw = raw.slice(bodyStart, bodyStart + m[1].length);
      const parts = splitOutsideQuotes(bodyRaw, ' ')
        .map((t) => unquote(t.trim()))
        .filter(Boolean);
      const charIdx = Number(parts[0]);
      if (Number.isFinite(charIdx)) stateLabels.set(charIdx, parts.slice(1));
    }
    // CHARSTATELABELS <char> <name> / <state labels>; (comma-separated entries).
    const cre = /(?:^|[^A-Za-z])charstatelabels\s+([^;]*);/gi;
    while ((m = cre.exec(masked))) {
      const bodyStart = m.index + m[0].length - (m[1].length + 1);
      const bodyRaw = raw.slice(bodyStart, bodyStart + m[1].length);
      for (const entry of splitOutsideQuotes(bodyRaw, ',')) {
        const seg = entry.trim();
        if (!seg) continue;
        const slash = seg.indexOf('/');
        const head = slash === -1 ? seg : seg.slice(0, slash);
        const rest = slash === -1 ? '' : seg.slice(slash + 1);
        const headToks = splitOutsideQuotes(head, ' ')
          .map((t) => unquote(t.trim()))
          .filter(Boolean);
        const charIdx = Number(headToks[0]);
        if (!Number.isFinite(charIdx)) continue;
        if (headToks.length > 1) charNames.set(charIdx, headToks.slice(1).join(' '));
        if (rest.trim()) {
          const labels = splitOutsideQuotes(rest, ' ')
            .map((t) => unquote(t.trim()))
            .filter(Boolean);
          if (labels.length > 0) stateLabels.set(charIdx, labels);
        }
      }
    }
  }

  // MATRIX (or CHARACTERS) body. Row starts are decided by the DECLARED taxa
  // when the block has TAXLABELS (the reliable rule for interleaved files).
  // Without declared TAXLABELS every line names its own taxon — the old rule
  // ("first undeclared line starts a row, the rest continue it") merged rows
  // B and C into A's row and lost two taxa per matrix. A repeated taxon name
  // APPENDS to its row: that is how INTERLEAVED files deliver the later
  // columns, and overwriting them silently dropped every earlier chunk.
  const rows = new Map<string, string[]>();
  {
    // Word boundaries are load-bearing: without the leading `\b` a
    // `OPTIONS … COSTMATRIX = (…)` line matched at `matrix` INSIDE
    // `costmatrix`, and the OPTIONS body was parsed as the MATRIX body — the
    // real matrix below was silently dropped.
    const m = /\b(?:matrix|characters)\b\s+([\s\S]*?)(?:;|$)/i.exec(masked);
    if (m) {
      const bodyMaskedLines = m[1].split(/\r?\n/);
      const startRaw = masked.indexOf(m[1]);
      const rawBody = raw.slice(startRaw, startRaw + m[1].length);
      const rawLines = rawBody.split(/\r?\n/);
      const declared = new Set(declaredTaxa.map((t) => t.toLowerCase()));
      let current: string | null = null;
      for (let li = 0; li < bodyMaskedLines.length; li += 1) {
        const lineMasked = bodyMaskedLines[li].trim();
        if (!lineMasked || lineMasked.startsWith('[')) continue;
        const lineRaw = (rawLines[li] ?? '').trim() || lineMasked;
        const toksM = splitOutsideQuotes(lineMasked, ' ').filter(Boolean);
        const toksR = splitOutsideQuotes(lineRaw, ' ').filter(Boolean);
        if (toksM.length === 0) continue;
        const firstRaw = unquote(toksR[0] ?? toksM[0]);
        const isTaxonStart =
          declared.has(firstRaw.toLowerCase()) || declaredTaxa.length === 0;
        if (isTaxonStart) {
          current = firstRaw;
          const existing = rows.get(current);
          rows.set(current, existing ? [...existing, ...toksM.slice(1)] : [...toksM.slice(1)]);
        } else if (current) {
          rows.set(current, [...(rows.get(current) as string[]), ...toksM]);
        }
      }
    }
  }

  // STANDARD cells are single characters: a compact (unspaced) row token like
  // `01` is TWO columns, and reading it as one cell reinterpreted whole columns
  // as a single polymorphic state. `(`/`{` groups stay ONE cell — that is the
  // NEXUS polymorphism / uncertainty syntax.
  if (datatype === 'STANDARD') {
    for (const [taxon, toks] of rows) rows.set(taxon, expandStandardCells(toks));
  }

  // ASSUMPTIONS-style cost matrices can also ride inside a DATA block header
  // (OPTIONS line) — parse the masked text for COSTMATRIX=(...) here; the
  // separate ASSUMPTIONS block is handled by the caller.
  const costMatrices: MatrixBlock['costMatrices'] = [];
  {
    const re = /costmatrix\s*=\s*\(([^;]*?)\)/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(masked))) {
      const matrix = parseCostMatrixBody(m[1]);
      if (matrix.length > 0) costMatrices.push({ applyTo: [], matrix });
    }
    const applyM = /applyto\s*=\s*([0-9(\s,]+)/i.exec(masked);
    if (applyM && costMatrices.length > 0) {
      const ids = applyM[1]
        .split(/[\s,()]+/)
        .map((v) => Number(v))
        .filter((v) => Number.isFinite(v) && v > 0);
      if (ids.length > 0) costMatrices[0].applyTo = ids;
    }
  }

  if (rows.size === 0) return null;
  return { datatype, symbols, declaredTaxa, rows, stateLabels, charNames, missingCodes: extraMissing, costMatrices, columns };
}

/**
 * Read a COSTMATRIX=(…) body. Rows are `/`-separated when the file spells them
 * out, but CladeForge (and much NEXUS software) writes the ROW-MAJOR FLAT form
 * — `(0 2 3 0)` for a 2×2 matrix — and a k-state cost matrix must be k×k, so a
 * single row whose length is a perfect square n² is reshaped into n rows.
 * Without the reshape the app could not read back its own export: the flat
 * body parsed as one 1×4 row and the `rows === states` check silently dropped
 * it.
 */
function parseCostMatrixBody(body: string): number[][] {
  const rows = body
    .split('/')
    .map((r) => splitOutsideQuotes(r.trim(), ' ').map((v) => Number(v.trim())))
    .filter((row) => row.length > 0 && row.every((v) => Number.isFinite(v)));
  if (rows.length === 1) {
    const n = Math.sqrt(rows[0].length);
    if (n > 1 && Number.isInteger(n)) {
      const flat = rows[0];
      const shaped: number[][] = [];
      for (let r = 0; r < n; r += 1) shaped.push(flat.slice(r * n, (r + 1) * n));
      return shaped;
    }
  }
  return rows;
}

/** ASSUMPTIONS blocks: OPTIONS DEFTYPE=… COSTMATRIX=(…) APPLYTO=…. */
function parseAssumptions(input: string): { applyTo: number[]; matrix: number[][] }[] {
  const out: { applyTo: number[]; matrix: number[][] }[] = [];
  for (const b of blocksOf(input, ['assumptions'])) {
    const re = /costmatrix\s*=\s*\(([^;]*?)\)/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(b.masked))) {
      const matrix = parseCostMatrixBody(m[1]);
      if (matrix.length === 0) continue;
      const applyM = /applyto\s*=\s*([0-9(\s,]+)/i.exec(b.masked.slice(m.index));
      const applyTo = applyM
        ? applyM[1]
            .split(/[\s,()]+/)
            .map((v) => Number(v))
            .filter((v) => Number.isFinite(v) && v > 0)
        : [];
      out.push({ applyTo, matrix });
    }
  }
  return out;
}

/**
   * Read the DATA / CHARACTERS / ASSUMPTIONS blocks of a NEXUS file into
   * CladeForge characters. STANDARD (morphology) matrices — the common
   * Mesquite / PAUP / MrBayes exchange — are fully supported, including
   * SYMBOLS, STATELABELS, polymorphic `(xy)` / uncertain `{xy}` cells,
   * `?`/`-` missing codes and
   * cost matrices; continuous matrices become continuous characters; sequence
 * datatypes (DNA/AA) are refused with a reason (there is no sequence layer).
 */
export function parseNexusMatrix(input: string): NexusMatrixResult {
  const issues: string[] = [];
  const unsupported: string[] = [];
  const characters: Character[] = [];
  const blocks = blocksOf(input, ['data', 'characters']);
  const assumptionMatrices = parseAssumptions(input);
  if (blocks.length === 0) return { characters, issues, tipLabels: [], unsupported };

  const tipLabels: string[] = [];
  for (const b of blocks) {
    const block = parseMatrixBlock(b.raw, b.masked);
    if (!block) continue;
    if (['DNA', 'NUCLEOTIDE', 'AA', 'AMINOACID', 'PROTEIN', 'RNA'].includes(block.datatype)) {
      unsupported.push(
        tr(
          `数据类型 ${block.datatype}（序列矩阵）不可导入：本软件不做序列演化推断，请使用比对/建树工具处理序列`,
          `Datatype ${block.datatype} (a sequence matrix) cannot be imported: this software does not model sequence evolution; process the alignment with a dedicated tool`,
        ),
      );
      continue;
    }
    const taxa = [...block.rows.keys()];
    if (tipLabels.length === 0) tipLabels.push(...taxa);
    // A single parsed row whose first token is NOT one of the declared taxa
    // usually means the MATRIX body was mis-scoped (a header keyword swallowed
    // the real data) — flag it instead of failing silently.
    if (
      block.declaredTaxa.length > 0 &&
      taxa.length === 1 &&
      !block.declaredTaxa.some((t) => t.toLowerCase() === taxa[0].toLowerCase())
    ) {
      issues.push(
        tr(
          `MATRIX 体疑似未正确解析：仅识别到 1 行，且行首「${taxa[0]}」不在 TAXLABELS 声明中`,
          `MATRIX body looks mis-parsed: only one row was found and its first token "${taxa[0]}" is not a declared TAXLABELS entry`,
        ),
      );
    }
    const columnCount = Math.max(block.columns, ...taxa.map((t) => (block.rows.get(t) as string[]).length));
    if (columnCount === 0) continue;

    if (block.datatype === 'CONTINUOUS') {
      // One continuous character per column; values attach by label below.
      for (let col = 0; col < columnCount; col += 1) {
        const ch: Character = {
          id: newId(),
          name:
            block.charNames.get(col + 1) ??
            tr(`连续性状 ${col + 1}`, `Continuous ${col + 1}`),
          type: 'continuous',
          states: [],
          lowColor: '#0090ff',
          highColor: '#f76b15',
        };
        const values: Record<string, number> = {};
        for (const taxon of taxa) {
          const v = Number((block.rows.get(taxon) as string[])[col]);
          if (Number.isFinite(v)) values[taxon] = v;
        }
        if (Object.keys(values).length >= 3) {
          (ch as Character & { __values?: Record<string, number> }).__values = values;
          characters.push(ch);
        } else if (Object.keys(values).length > 0) {
          // A column with usable numbers but fewer than three was silently
          // dropped — say so, or the user loses data without a trace.
          issues.push(
            tr(
              `连续列 ${col + 1} 仅有 ${Object.keys(values).length} 个有效数值（少于 3 个），未导入`,
              `Continuous column ${col + 1} has only ${Object.keys(values).length} usable value(s) (fewer than 3) and was not imported`,
            ),
          );
        }
      }
      continue;
    }

    for (let col = 0; col < columnCount; col += 1) {
      const isMissing = (s: string): boolean =>
        MISSING_STATE_CODES.includes(s) || block.missingCodes.includes(s);
      const usedSymbols = new Set<string>();
      for (const taxon of taxa) {
        const tok = (block.rows.get(taxon) as string[])[col] ?? '?';
        // `{…}` (uncertainty) and `(…)` (polymorphism) both wrap a STATE SET —
        // leaving the braces in place used to split `{01}` into the four
        // pseudo-states `{`, `0`, `1`, `}`.
        const poly = /^[({](.*)[)}]$/.exec(tok);
        for (const s of (poly ? poly[1] : tok).split('')) {
          if (isMissing(s)) continue;
          usedSymbols.add(s);
        }
      }
      const ordered = [...usedSymbols].sort(
        (a, b) => block.symbols.indexOf(a) - block.symbols.indexOf(b),
      );
      if (ordered.length < 2) {
        // a column with one observed state has no signal — but the drop must
        // not be silent
        if (ordered.length === 1) {
          issues.push(
            tr(
              `列 ${col + 1} 仅观测到一种状态（${ordered[0]}），无变异信息，未导入`,
              `Column ${col + 1} shows a single observed state (${ordered[0]}) — no variation, not imported`,
            ),
          );
        }
        continue;
      }
      const declaredLabels = block.stateLabels.get(col + 1) ?? [];
      // STATELABELS order follows the DECLARED SYMBOLS order (s0 ↔ symbols[0]),
      // NOT the order states happen to appear in the column: binding labels by
      // observed order labelled a B=2 cell `s1` whenever state 1 was unobserved.
      const labelFor = (s: string): string => {
        const pos = block.symbols.indexOf(s);
        return (pos >= 0 ? declaredLabels[pos] : undefined) ?? s;
      };
      const ch: Character = {
        id: newId(),
        name: block.charNames.get(col + 1) ?? tr(`性状 ${col + 1}`, `Character ${col + 1}`),
        type: 'discrete',
        states: ordered.map((s, i) => ({
          ...newCharacterState(labelFor(s), i),
          color: stateColorFor(i),
        })),
      };
      const assignments: Record<string, string | string[]> = {};
      for (const taxon of taxa) {
        const tok = (block.rows.get(taxon) as string[])[col] ?? '?';
        // Same `{…}` / `(…)` equivalence as the usedSymbols pass above.
        const poly = /^[({](.*)[)}]$/.exec(tok);
        const cellSymbols = (poly ? poly[1] : tok).split('');
        const ids: string[] = [];
        for (const s of cellSymbols) {
          if (isMissing(s)) continue;
          const idx = ordered.indexOf(s);
          const st = ch.states[idx];
          if (st) ids.push(st.id);
        }
        if (ids.length === 0) continue;
        assignments[taxon] = ids.length === 1 ? ids[0] : ids;
      }
      const cm =
        assumptionMatrices.find((m) => m.applyTo.includes(col + 1)) ??
        block.costMatrices.find((m) => m.applyTo.length === 0 || m.applyTo.includes(col + 1));
      if (cm && cm.matrix.length === ch.states.length) {
        ch.costMatrix = cm.matrix;
        ch.model = 'custom';
      }
      (ch as Character & { __assignments?: Record<string, string | string[]> }).__assignments =
        assignments;
      characters.push(ch);
    }
  }
  if (characters.length === 0 && blocks.length > 0) {
    issues.push(
      tr(
        '文件含 DATA/CHARACTERS 块，但没有可导入的列（每列需至少两个可观测状态）',
        'The file has a DATA/CHARACTERS block but no importable column (each needs at least two observed states)',
      ),
    );
  }
  return { characters, issues, tipLabels, unsupported };
}

/**
 * Attach a parsed matrix onto a tree document, matching matrix rows to tips by
 * label (exact, then normalized case/underscore — the same tolerance the
 * Newick reader applies). Returns how many tips matched and which labels did
 * not, so the caller can report a partial join instead of hiding it.
 */
export function applyMatrixToProject(
  project: Project,
  matrix: NexusMatrixResult,
): { matched: number; unmatchedLabels: string[] } {
  const byLabel = new Map<string, NodeId>();
  const byNorm = new Map<string, NodeId>();
  for (const n of Object.values(project.nodes)) {
    if (n.childrenIds.length > 0) continue;
    byLabel.set(n.label, n.id);
    byNorm.set(n.label.trim().toLowerCase().replace(/_/g, ' '), n.id);
  }
  let matched = 0;
  const unmatched: string[] = [];
  const norm = (s: string): string => s.trim().toLowerCase().replace(/_/g, ' ');
  for (const label of matrix.tipLabels) {
    const nodeId = byLabel.get(label) ?? byNorm.get(norm(label));
    if (!nodeId) {
      unmatched.push(label);
      continue;
    }
    const node = project.nodes[nodeId];
    matched += 1;
    for (const ch of matrix.characters) {
      const bag = ch as Character & {
        __assignments?: Record<string, string | string[]>;
        __values?: Record<string, number>;
      };
      const assignment = bag.__assignments?.[label];
      const value = bag.__values?.[label];
      const assigned = assignment ?? value;
      if (assigned === undefined) continue;
      if (!node.charStates) node.charStates = {};
      node.charStates[ch.id] = assigned;
    }
  }
  // The transient assignment buckets never belong in the document.
  for (const ch of matrix.characters) {
    delete (ch as Character & { __assignments?: unknown }).__assignments;
    delete (ch as Character & { __values?: unknown }).__values;
  }
  return { matched, unmatchedLabels: unmatched };
}
