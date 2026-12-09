/**
 * Question understanding: turns what the user actually typed ("bro what r the techs used here",
 * "explain the first one") into a retrieval plan, deterministically and without an extra model call
 * (every Gemini request counts against the user's quota, so we do not spend one on rewriting).
 *
 * Steps:
 * 1. normalise   expand chat shorthand (r → are, db → database), drop filler words, fix typos against
 *                a vocabulary that includes the repository's own words (paths, dependencies, tech names)
 * 2. interpret   what kind of answer is wanted (overview, stack, counts/structure, architecture/flow,
 *                locate, explain, evaluate, rationale), and how broad it is; multi-part questions are split
 * 3. contextualise
 *                follow-ups ("what about the backend?", "which files handle that?") inherit the topic of
 *                the previous question; references ("that file", "the first one") are resolved to the
 *                files the previous answer cited, in the order it cited them
 *
 * The plan only steers retrieval and adds notes to the prompt; the model still reads the user's
 * original words, so a wrong guess here narrows nothing it cannot recover from.
 */

// ── Vocabulary ─────────────────────────────────────────────────────

/** Chat shorthand → standard form. Applied to whole tokens only. */
const SHORTHAND = {
  r: 'are', u: 'you', ur: 'your', y: 'why', n: 'and', pls: 'please', plz: 'please', abt: 'about', bout: 'about',
  wat: 'what', wht: 'what', wut: 'what', whats: 'what is', wats: 'what is', hw: 'how', hows: 'how is', whr: 'where', wher: 'where',
  wheres: 'where is', b4: 'before', bc: 'because', bcz: 'because', cuz: 'because', coz: 'because', cus: 'because',
  idk: 'i do not know', dunno: 'do not know', gimme: 'give me', lemme: 'let me', wanna: 'want to', gonna: 'going to', gotta: 'have to',
  thru: 'through', tho: 'though', w: 'with', wo: 'without', smth: 'something', sth: 'something', ppl: 'people', diff: 'difference',
  db: 'database', dbs: 'databases', repo: 'repository', repos: 'repositories', proj: 'project', config: 'configuration',
  configs: 'configurations', cfg: 'configuration', deps: 'dependencies', dep: 'dependency', env: 'environment', envs: 'environments',
  fn: 'function', fns: 'functions', func: 'function', funcs: 'functions', impl: 'implementation', req: 'request', reqs: 'requests',
  res: 'response', resp: 'response', msg: 'message', msgs: 'messages', tech: 'technology', techs: 'technologies', info: 'information',
  fe: 'frontend', ui: 'user interface', auth: 'authentication', authn: 'authentication', authz: 'authorization', arch: 'architecture',
  infra: 'infrastructure', dir: 'directory', dirs: 'directories', lib: 'library', libs: 'libraries', pkg: 'package', pkgs: 'packages',
  perf: 'performance', prod: 'production', dev: 'development', doc: 'documentation', docs: 'documentation', js: 'javascript',
  ts: 'typescript', py: 'python', api: 'api', apis: 'apis', btn: 'button', pwd: 'password', pw: 'password', creds: 'credentials',
  ml: 'machine learning', ai: 'ai', llm: 'language model', vars: 'variables', var: 'variable', param: 'parameter', params: 'parameters',
  arg: 'argument', args: 'arguments', ok: '', okay: '', k: '',
  // Common contractions written without apostrophes
  dont: 'do not', doesnt: 'does not', isnt: 'is not', cant: 'cannot', wont: 'will not', didnt: 'did not', arent: 'are not', im: 'i am',
  thats: 'that is', theres: 'there is', whos: 'who is',
};

/** Words that carry tone but no meaning for retrieval. */
const FILLERS = new Set(
  `bro bruh brah dude man mate yo hey hi hello hii heya pls please plz lol lmao haha hmm hm um uh uhh umm kinda sorta literally basically
  actually really honestly tbh ngl even just like exactly pretty quite super very simply simple quick quickly briefly so yeah yea ya
  thanks thank thx ty sir boss buddy guys`.split(/\s+/),
);
// "simply"/"simple"/"briefly" are dropped from search text but still detected as a style preference.
const STYLE_SIMPLE = /\b(simpl[ey]|simply|eli5|layman|beginner|non[- ]?technical|easy|in short|tl;?dr|briefly|short)\b/;
const STYLE_DETAILED = /\b(in detail|detailed|deep dive|thorough(ly)?|everything|complete|full|step by step|all the details)\b/;

/** General programming/question vocabulary for typo correction (the repository adds its own words). */
const BASE_VOCAB = `
about access account action actually added after again agent algorithm all also analysis analytics and answer api app application apply architecture
argument async authentication authorization auto available backend bad based because before behind best between bug bugs build built business
button cache call called calls change changes chart check class classes clean click client code codebase command commit communicate communicates
communication component components config configuration connect connected connection connects container context controller controllers create
created credentials data database databases debug default define defined deploy deployed deployment describe design detail details different
directory directories docker document documentation does doing done each easy endpoint endpoints entry environment error errors every everything
example explain export feature features fetch file files find first flow folder folders following frontend function functions generate get github
good handle handled handler handles happen happens hash help helper how implement implementation implemented import important index indexing
input install installed integration interface into javascript json just key language languages last layer layers library libraries line lines
list load logic login logout main make many message messages method methods middleware model models module modules need network number object
order overall overview package packages page pages password path pattern performance pipeline please point process project projects purpose
python query question react read redis request requests response responsible return route router routes run running schema script scripts search
second security send server service services session sessions setup should simple source stack start state status storage store stored structure
style summary support system table tables technologies technology test testing tests that the their them then there these they thing things
third this those through token tokens tool tools total trace type typescript understand upload used user users using validation value variable
version view what when where which while why work workflow works write written useful quality good better worse improve improvements secure
security scalable scale maintainable readable clean messy count counts size big small lines total number many much exist exists used`
  .split(/\s+/)
  .filter(Boolean);

const BASE_VOCAB_SET = new Set(BASE_VOCAB);

/** Damerau-Levenshtein distance with an early exit above `max`. */
export function editDistance(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}

const COMMON_WORDS = new Set(
  `a an the is are was were be been am do does did done have has had i you we they he she it its this that these those there here
  what which who whom whose when where why how and or but if then else for of to in on at by with from into onto about as up down out
  over under again all any both each few more most other some such no not only own same so than too very can will would should could
  may might must shall our your my me us them their his her get got make made use used using one two three first last next new old
  ready really real many much need needs needed want wants work works worked run runs running ran good better best bad worse worst
  well just like also still even ever never always often sure fine okay right wrong true false easy hard simple simply fast slow
  safe secure clean main part parts whole every thing things stuff kind sort type types way ways place places time times
  happen happens happened start starts started stop stops end ends ended call calls called show shows shown tell give help
  look looks find found see seen know think mean means meant said say says same different other others another`.split(/\s+/),
);

// "ready" is not a typo of "read", nor "users" of "user": one extra trailing letter is usually an
// inflection or a different word, so such a near-match is not treated as a misspelling.
const isInflection = (token, word) => token.length === word.length + 1 && token.startsWith(word);

/**
 * Corrects a misspelt token to the closest vocabulary word, or returns null.
 * Only tokens of 4+ letters that are not known words are corrected, and only when the best match is unique.
 */
function correctToken(token, vocab) {
  if (token.length < 4 || /\d/.test(token) || COMMON_WORDS.has(token) || vocab.has(token)) return null;
  const max = token.length >= 8 ? 2 : 1;
  let best = null;
  let bestDist = max + 1;
  let tie = false;
  for (const word of vocab) {
    if (Math.abs(word.length - token.length) > max || word[0] !== token[0]) continue; // first letter is rarely wrong
    if (isInflection(token, word)) continue;
    const dist = editDistance(token, word, max);
    if (dist < bestDist) {
      best = word;
      bestDist = dist;
      tie = false;
    } else if (dist === bestDist && word !== best) tie = true;
  }
  return best && !tie && bestDist <= max ? best : null;
}

// ── Normalisation ──────────────────────────────────────────────────

/**
 * @returns {{ text: string, tokens: string[], corrections: {from,to}[], style: 'simple'|'detailed'|null }}
 *   `text` is lower-case, shorthand expanded, fillers removed, typos fixed.
 */
export function normalizeQuestion(raw, { vocabulary } = {}) {
  const vocab = new Set([...BASE_VOCAB_SET, ...(vocabulary ?? [])]);
  const lowered = String(raw ?? '')
    .replace(/[’‘]/g, "'")
    .replace(/\bw\/o\b/gi, ' without ')
    .replace(/\bw\//gi, ' with ')
    .replace(/(\w)'(s|re|ve|ll|d|t|m)\b/gi, '$1$2') // what's → whats (then expanded)
    .toLowerCase();
  const style = STYLE_SIMPLE.test(lowered) ? 'simple' : STYLE_DETAILED.test(lowered) ? 'detailed' : null;
  const corrections = [];
  const out = [];
  let expanded = false;
  // Keep file paths and identifiers intact: split on whitespace, then strip surrounding punctuation only.
  for (const rawTok of lowered.split(/\s+/)) {
    const tok = rawTok.replace(/^[^\w./@-]+|[^\w./@-]+$/g, '').replace(/[?!,]+$/g, '');
    if (!tok) continue;
    if (/[./]/.test(tok) && /\w[./]\w/.test(tok)) {
      out.push(tok); // path or dotted identifier: never rewrite
      continue;
    }
    if (FILLERS.has(tok)) continue;
    if (Object.hasOwn(SHORTHAND, tok)) {
      if (SHORTHAND[tok]) out.push(...SHORTHAND[tok].split(' '));
      if (SHORTHAND[tok] !== tok) expanded = true;
      continue;
    }
    const fixed = /^[a-z]+$/.test(tok) ? correctToken(tok, vocab) : null;
    if (fixed) {
      corrections.push({ from: tok, to: fixed });
      out.push(fixed);
    } else out.push(tok);
  }
  // "what all tech" → "what tech"
  const text = out.join(' ').replace(/\bwhat all\b/g, 'what').replace(/\s+/g, ' ').trim();
  // `changed`: words were rewritten (typos, shorthand), not just punctuation or filler removed.
  return { text, tokens: text.split(' ').filter(Boolean), corrections, style, changed: expanded || corrections.length > 0 };
}

// ── Interpretation ─────────────────────────────────────────────────

/**
 * Intent signals. Each is a set of patterns over the normalised text; patterns describe the
 * *kind* of request (any wording that asks for counts, for the stack, …), not specific sentences.
 */
const INTENTS = {
  overview: [
    /\bwhat (is|does) (this|the|it|that|our)( whole| entire)? (project|repository|app|application|codebase|code|thing|tool|system|software|platform)( (do|about|for|even))?\s*$/,
    /\bwhat (is|does|was) (it|this|that|project)( all| even)? (do|about|for)\b/, /\b(is|was) (it|this|project) about\b/,
    /\b(tell me|talk|know) about (the |this |our )?(project|repository|app|application|codebase|it)\b/,
    /\bwhat (have|did) (we|you|i|they) (build|built|make|made|create|created)\b/, /\bwhat (we|you|i) (have )?(built|made|created)\b/,
    /\b(purpose|overview|summary|summari[sz]e|introduction|intro|big picture|high level|rundown|gist|tl;?dr|eli5|elevator pitch)\b/,
    /\bexplain (the )?(whole|entire|complete|overall)? ?(project|repository|app|application|codebase|everything|system)\b/,
    /\b(what|which) problem\b/, /\bwho (is|would) (it|this) for\b/, /\bwhat (can|does) (it|this) do\b/, /\bexplain everything\b/,
  ],
  stack: [
    /\b(tech|technology|technologies|stack|frameworks?|librar(y|ies)|dependenc(y|ies)|packages?|modules installed|tools?|toolchain)\b/,
    /\b(languages?|written in|built (with|using|on)|made (with|using)|powered by|runs on)\b/,
    /\bwhat (do|does|did) (we|it|this|they) use\b/, /\bwhich (database|db|orm|framework|library|cloud|api|model)s?\b/,
  ],
  structure: [
    /\bhow many\b/, /\b(count|number of|total|size|lines of code|loc)\b/,
    /\b(folders?|directories|directory|structure|layout|organi[sz]ed|organi[sz]ation|file tree|tree)\b/, /\bwhich files (are there|exist)\b/,
    /\b(entry ?points?|main file|starting point|where does (it|the app|execution) start)\b/,
  ],
  architecture: [
    /\b(architecture|design|layers?|components? interact|high[- ]level design|system design|structure of the code|modules?)\b/,
    /\b(connect|connects|connected|connection|communicate|communicates|communication|talk|talks|interact|interacts)\b/, // "how does the X integration work" is about X, not the architecture
    /\b(frontend|client).{0,40}\b(backend|server|api)\b|\b(backend|server|api).{0,40}\b(frontend|client)\b/, /\bend[- ]to[- ]end\b/,
    /\bhow (does|do) (everything|it all|all|the (whole )?(app|system|project)) (work|fit|connect|tie)/,
  ],
  flow: [
    /\bwhat happens (when|after|if|before)\b/, /\b(flow|workflow|lifecycle|life cycle|sequence|step by step|steps|pipeline|trace|walk ?through)\b/,
    /\bafter (clicking|i click|submit|login|logging|sign)/, /\bhow (is|are|does|do) .{0,40} (processed|handled|sent|stored|saved|fetched|loaded|work|works)\b/,
  ],
  locate: [/\bwhere\b/, /\bwhich (file|files|folder|module|class|function|component|part)\b/, /\b(located|defined|declared|implemented|handled|lives?)\b/, /\bfind\b/],
  explain: [/\b(explain|describe|walk me through|what does|how does|what is the (role|purpose|job))\b/, /\bmeaning of\b/],
  evaluate: [
    /\b(good|bad|quality|clean|messy|useful|worth|well (written|designed|structured)|production[- ]ready|secure|security|scalable|maintainable|robust|readable)\b/,
    /\b(issues?|problems?|bugs?|flaws?|weak(ness|nesses)?|strengths?|improve|improvements?|better|review|rate|rating|critique|opinion|verdict|pros|cons|risks?)\b/,
  ],
  rationale: [/\bwhy (do|does|did|was|were|is|are)? ?(we|they|it|you|this)? ?(use|used|using|choose|chose|chosen|pick|picked|go with|went with|need)\b/, /\bwhy\b.{0,40}\binstead of\b/, /\b(reason|reasons|rationale|advantage|benefit)s? (of|for)\b/],
};

/** Broad intents need the whole-project picture rather than the single best-matching chunk. */
const BROAD = new Set(['overview', 'stack', 'structure', 'architecture', 'evaluate', 'rationale']);

/** Areas of an application a question can be scoped to; matched against paths and component roles. */
export const AREAS = {
  frontend: /\b(frontend|front end|client|ui|user interface|react|page|pages|component|components|browser|css|styles?|screen|view)\b/,
  backend: /\b(backend|back end|server|api|endpoint|endpoints|route|routes|controller|express|service|services)\b/,
  database: /\b(database|databases|db|sql|schema|tables?|models?|orm|prisma|migration|migrations|query|queries|postgres|mysql|mongo|sqlite|persist|stored?)\b/,
  auth: /\b(authentication|authorization|auth|login|log in|logout|sign ?in|sign ?up|register|registration|password|session|token|jwt|oauth|cookie|permissions?)\b/,
  tests: /\b(tests?|testing|spec|specs|unit tests?|e2e|coverage)\b/,
  deployment: /\b(deploy|deployment|docker|container|ci|cd|pipeline|hosting|production|kubernetes|build)\b/,
  configuration: /\b(configuration|config|settings|environment|env|variables)\b/,
};

const REFERENCE = /\b(it|this|that|these|those|them|they|its|same|above|previous|earlier|last one|former|latter)\b/;
const ORDINALS = { first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, fifth: 5, '5th': 5, last: -1 };
// "the first one", "the 2nd file", "explain the last" (but not "the first time", "the first step").
const ORDINAL_RE = /\bthe (first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|last)(?:\s+(?:one|file|item|thing|point|module|function|component|class|link|source))?(?=\s*(?:$|[?.!,;]|please\b|in\b|more\b|again\b|for\b|and\b|then\b))/;
// "that file", "those two files", "this function": a demonstrative pointing at something already shown.
const DEMONSTRATIVE_FILE = /\b(that|this|those|these|the same|the above|both)\s+(?:\w+\s+)?(file|files|function|functions|class|classes|module|modules|component|components|method|methods|ones)\b/;
// The repository itself is often called "this project"; that is not a reference to an earlier answer.
const SELF_REFERENCE = /\b(this|that|the|our|my|your|their)\s+(whole\s+|entire\s+|complete\s+)?(project|repository|repo|app|application|codebase|code ?base|system|platform|tool|website|site|software|program)\b/g;
const AUTHORS = /\b(?:they|you|we|u)\s+(use|used|choose|chose|chosen|pick|picked|build|built|write|wrote|make|made|decide|decided|go|went|select|selected|prefer|preferred)\b/g;
const FOLLOW_UP_START = /^(and|also|what about|how about|and what about|what else|then|so|ok so|but|more|tell me more|go on|continue|elaborate|expand)\b/;

const CONTENT_STOP = new Set([...COMMON_WORDS, 'explain', 'tell', 'show', 'give', 'please', 'more', 'about', 'detail', 'details', 'everything', 'thing', 'things', 'one', 'part', 'also', 'else', 'want', 'know', 'like']);

/** Words that say *what* the question is about (used to judge whether a follow-up stands on its own). */
const contentWords = (tokens) => tokens.filter((t) => t.length >= 3 && !CONTENT_STOP.has(t) && !REFERENCE.test(t));

function detectIntents(text) {
  const scores = [];
  for (const [intent, patterns] of Object.entries(INTENTS)) {
    const hits = patterns.filter((re) => re.test(text)).length;
    if (hits) scores.push({ intent, hits });
  }
  // "explain" alone is weak: it only counts when nothing more specific was found.
  const specific = scores.filter((s) => s.intent !== 'explain' && s.intent !== 'locate');
  const ordered = scores.sort((a, b) => b.hits - a.hits).map((s) => s.intent);
  if (specific.length && ordered[0] === 'explain') ordered.push(ordered.shift());
  return ordered;
}

/** Splits "how many files r there and what tech stack is used" into separate questions. */
function splitParts(text) {
  const pieces = text
    .split(/\?\s+|\s*;\s*|\s+(?:and also|also|and then|plus|as well as|and)\s+(?=(?:what|how|which|where|why|who|is|are|do|does|can|list|show|explain|tell|give)\b)/)
    .map((p) => p.trim())
    .filter((p) => p.split(' ').length >= 2);
  return pieces.length > 1 ? pieces : [text];
}

function areasOf(text) {
  return Object.entries(AREAS).filter(([, re]) => re.test(text)).map(([a]) => a);
}

/** Files cited by an assistant message, in the order the answer first cited them. */
export function citedFilesOf(message) {
  const seen = new Map();
  for (const c of message?.citations ?? []) {
    if (!seen.has(c.fileId)) seen.set(c.fileId, { fileId: c.fileId, filePath: c.filePath, ranges: [] });
    seen.get(c.fileId).ranges.push({ startLine: c.startLine, endLine: c.endLine });
  }
  if (!seen.size) for (const f of message?.metadata?.relatedFiles ?? []) if (f.cited) seen.set(f.fileId, { fileId: f.fileId, filePath: f.filePath, ranges: [] });
  return [...seen.values()];
}

/** File paths / names and code identifiers mentioned in the question. */
function mentions(raw) {
  const paths = [...String(raw).matchAll(/(?:^|[\s`'"(])((?:[\w.@-]+\/)*[\w@-]+\.[A-Za-z0-9]{1,6})(?=$|[\s`'"),?:;!])/g)].map((m) => m[1]);
  const identifiers = [...String(raw).matchAll(/`([^`]{2,80})`|\b([a-z]+[A-Z][A-Za-z0-9]+|[A-Z][a-z]+[A-Z][A-Za-z0-9]*|[a-z0-9]+_[a-z0-9_]+)\b/g)]
    .map((m) => m[1] ?? m[2])
    .filter((s) => !s.includes(' ') && !paths.includes(s));
  return { paths: [...new Set(paths)].slice(0, 6), identifiers: [...new Set(identifiers)].slice(0, 6) };
}

/**
 * Builds the retrieval plan for one question.
 * @param question  what the user typed
 * @param history   earlier messages of this conversation, oldest first ({ role, content, citations, metadata })
 * @param vocabulary repository words for typo correction (see profileVocabulary)
 */
export function understandQuestion(question, { history = [], vocabulary } = {}) {
  const norm = normalizeQuestion(question, { vocabulary });
  const text = norm.text;
  const parts = splitParts(text);
  let intents = detectIntents(text);
  let areas = areasOf(text);
  const { paths, identifiers } = mentions(question);

  // The last exchange that was actually answered. A question whose answer failed is not something
  // to follow up on (the user retries it instead), so it never becomes the anchor.
  let prevUser = null;
  let prevAssistant = null;
  for (let i = history.length - 1; i > 0 && !prevAssistant; i--) {
    const m = history[i];
    if (m.role !== 'ASSISTANT' || (m.status && m.status !== 'COMPLETE')) continue;
    const q = history.slice(0, i).reverse().find((x) => x.role === 'USER');
    if (q) {
      prevAssistant = m;
      prevUser = q;
    }
  }
  const prevPlan = prevAssistant?.metadata?.interpretation ?? null;
  const content = contentWords(norm.tokens);

  // Follow-up: refers back ("that", "the first one"), starts like a continuation ("what about …"),
  // or is too short to stand alone — and there is something to follow up on.
  const ordinalMatch = ORDINAL_RE.exec(text);
  // "this project" is the repository, and "they" in "why did they use X" are its authors: neither refers back.
  const withoutSelf = text.replace(SELF_REFERENCE, ' project ').replace(AUTHORS, ' authors $1');
  const hasReference = REFERENCE.test(withoutSelf) || Boolean(ordinalMatch);
  // Too short to stand alone ("and the db?", "why?"), unless it clearly asks something by itself.
  const fragment = content.length <= 1 && !paths.length && !identifiers.length && !intents.some((i) => i !== 'explain' && i !== 'locate');
  const followUp = Boolean(prevUser) && (hasReference || FOLLOW_UP_START.test(text) || fragment);

  // References to files the previous answer cited.
  let referencedFiles = [];
  let referenceNote = null;
  if (followUp && prevAssistant) {
    const cited = citedFilesOf(prevAssistant);
    if (ordinalMatch && cited.length) {
      const n = ORDINALS[ordinalMatch[1]];
      const pick = n === -1 ? cited.at(-1) : cited[n - 1];
      if (pick) {
        referencedFiles = [pick];
        referenceNote = `"${ordinalMatch[0]}" most likely means \`${pick.filePath}\`, the ${ordinalMatch[1]} file cited in the previous answer.`;
      }
    } else {
      // "explain that file" / "those files" point at files already shown; "which files handle that"
      // does not (it asks to search for the earlier topic), so the demonstrative must precede the noun.
      const demo = DEMONSTRATIVE_FILE.exec(withoutSelf);
      const pronounOnly = !content.length && /\b(explain|describe|show|open|review|document|improve)\b.*\b(it|that|this|them)\b/.test(withoutSelf);
      if ((demo || pronounOnly) && cited.length) {
        const plural = demo ? /s$|ones|both/.test(demo[0]) : /\bthem\b/.test(withoutSelf);
        referencedFiles = plural ? cited.slice(0, 4) : cited.slice(0, 1);
        referenceNote = `"${demo ? demo[0] : 'it'}" most likely refers to ${referencedFiles.map((f) => `\`${f.filePath}\``).join(', ')} from the previous answer.`;
      }
    }
  }

  // A follow-up without an intent of its own continues the previous one ("what about the backend?"
  // after "explain the architecture" is still an architecture question, now about the backend).
  let inherited = false;
  if (followUp && prevPlan?.intents?.length) {
    const own = intents.filter((i) => i !== 'explain' && i !== 'locate');
    if (!own.length && !referencedFiles.length) {
      intents = [...new Set([...prevPlan.intents.filter((i) => i !== 'locate'), ...intents])];
      inherited = true;
    }
  }
  if (!intents.length) intents = referencedFiles.length ? ['explain'] : [];
  // Only a follow-up that continues the previous question also continues its area.
  if (followUp && !areas.length && (inherited || referencedFiles.length || fragment) && prevPlan?.areas?.length) areas = prevPlan.areas;

  // Specific mentions (a file, a function) make the question specific even if it also sounds broad.
  const broad = !paths.length && !identifiers.length && !referencedFiles.length && intents.some((i) => BROAD.has(i));
  const scope = broad ? 'broad' : 'specific';

  // Search text: the normalised question; follow-ups add the previous question (so "where is it
  // called" keeps its subject), but a question that stands on its own does not.
  const searchTexts = [];
  const anchor = followUp && prevUser ? normalizeQuestion(prevUser.content, { vocabulary }).text.slice(0, 600) : null;
  searchTexts.push(anchor ? `${anchor}\n${text}` : text);
  if (parts.length > 1) for (const p of parts.slice(0, 3)) searchTexts.push(anchor && contentWords(p.split(' ')).length <= 1 ? `${anchor}\n${p}` : p);
  if (referencedFiles.length) searchTexts.push(`${text}\n${referencedFiles.map((f) => f.filePath).join('\n')}`);
  // The user's own wording too, in case a "correction" was wrong.
  if (norm.changed && searchTexts.length < 5) searchTexts.push(String(question).slice(0, 600));

  return {
    original: String(question),
    normalized: text,
    corrections: norm.corrections,
    style: norm.style,
    intents,
    inheritedIntents: inherited,
    scope,
    areas,
    parts: parts.length > 1 ? parts : [],
    followUp,
    previousQuestion: followUp ? prevUser?.content ?? null : null,
    referencedFiles,
    referenceNote,
    mentionedPaths: paths,
    mentionedIdentifiers: identifiers,
    searchTexts: [...new Set(searchTexts)].slice(0, 5),
    // Keyword search: the user's own tokens (identifiers stay intact) plus the normalised words.
    keywordText: `${question} ${text}`,
  };
}

/** What is stored with the answer (and read back by the next follow-up). */
export const interpretationOf = (plan) => ({
  normalized: plan.normalized,
  intents: plan.intents,
  scope: plan.scope,
  areas: plan.areas,
  followUp: plan.followUp,
  corrections: plan.corrections,
  parts: plan.parts,
  referencedFiles: plan.referencedFiles.map((f) => f.filePath),
});
