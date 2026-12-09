import { describe, expect, it } from 'vitest';
import { normalizeQuestion, understandQuestion, interpretationOf } from '../src/modules/ai/query.js';
import { buildProfile, parseManifest, renderProfile, roleOf, scanImports, profileVocabulary } from '../src/modules/repositories/profile.js';
import { coverageFiles } from '../src/modules/ai/retrieval.js';
import { buildPrompt } from '../src/modules/ai/prompt.js';
import { redactSecrets, REDACTED } from '../src/modules/indexing/filter.js';

// These tests check general behaviour (shorthand, typos, intent families, references), using varied
// wordings, so the interpreter is not tuned to a fixed list of example questions.

describe('question normalisation', () => {
  it('expands chat shorthand and fixes typos against known words', () => {
    expect(normalizeQuestion('how many files r there n what languages').text).toBe('how many files are there and what languages');
    const n = normalizeQuestion('wat tech stak is used in this projct');
    expect(n.text).toBe('what technology stack is used in this project');
    expect(n.corrections).toEqual([
      { from: 'stak', to: 'stack' },
      { from: 'projct', to: 'project' },
    ]);
    expect(n.changed).toBe(true);
  });

  it('does not "correct" real words, paths or identifiers', () => {
    const n = normalizeQuestion('is this production ready? see src/authMiddleware.js and readyState');
    expect(n.text).toContain('ready');
    expect(n.text).toContain('src/authmiddleware.js');
    expect(n.corrections).toEqual([]);
    expect(normalizeQuestion('Where is the login handled?').changed).toBe(false);
  });

  it('uses repository words for correction', () => {
    const vocab = new Set(['trademind', 'backtest']);
    expect(normalizeQuestion('how does the bactest work', { vocabulary: vocab }).text).toBe('how does the backtest work');
  });

  it('detects the requested style', () => {
    expect(normalizeQuestion('explain auth in simple terms').style).toBe('simple');
    expect(normalizeQuestion('explain auth step by step in detail').style).toBe('detailed');
  });
});

describe('question understanding', () => {
  const plan = (q, history) => understandQuestion(q, { history });

  it.each([
    ['what is this project about', 'overview'],
    ['whats the main purpos of this app', 'overview'],
    ['which librarys does the frontnd use', 'stack'],
    ['what is it built with', 'stack'],
    ['how is the code organised', 'structure'],
    ['how many lines of code', 'structure'],
    ['explain the architechture', 'architecture'],
    ['how does the frontend talk to the backend', 'architecture'],
    ['is the code good or nah', 'evaluate'],
    ['is this production ready?', 'evaluate'],
    ['why did they pick postgres instead of mongo', 'rationale'],
  ])('%s → %s (broad)', (q, intent) => {
    const p = plan(q);
    expect(p.intents).toContain(intent);
    expect(p.scope).toBe('broad');
  });

  it('treats flows as cross-file questions', () => {
    expect(plan('what happens after a user logs in').intents).toContain('flow');
    expect(plan('walk me through the checkout pipeline').intents).toContain('flow');
  });

  it.each([
    ['Where is the login handled?', 'locate'],
    ['hw do users login', null],
    ['what does registerUser do', 'explain'],
  ])('%s is a specific question', (q, intent) => {
    const p = plan(q);
    expect(p.scope).toBe('specific');
    if (intent) expect(p.intents).toContain(intent);
  });

  it('captures mentioned files and identifiers, which make a question specific', () => {
    const p = plan('what does registerUser do in src/auth/register.js, is it good?');
    expect(p.mentionedPaths).toEqual(['src/auth/register.js']);
    expect(p.mentionedIdentifiers).toEqual(['registerUser']);
    expect(p.scope).toBe('specific');
  });

  it('splits multi-part questions and searches each part', () => {
    const p = plan('can u explain how authentcation works and where tokens r stored');
    expect(p.parts).toEqual(['can you explain how authentication works', 'where tokens are stored']);
    expect(p.searchTexts).toEqual(expect.arrayContaining(['where tokens are stored']));
    expect(p.searchTexts.length).toBeLessThanOrEqual(5);
  });

  const history = [
    { role: 'USER', content: 'Explain the architecture' },
    {
      role: 'ASSISTANT',
      status: 'COMPLETE',
      content: 'It has an API and a client.',
      citations: [
        { fileId: 'f1', filePath: 'server/src/app.js', startLine: 1, endLine: 20 },
        { fileId: 'f2', filePath: 'client/src/main.jsx', startLine: 1, endLine: 9 },
        { fileId: 'f1', filePath: 'server/src/app.js', startLine: 30, endLine: 40 },
      ],
      metadata: { interpretation: { intents: ['architecture'], areas: [], scope: 'broad' } },
    },
  ];

  it('continues the previous intent for "what about X" follow-ups, with the new area', () => {
    const p = plan('What about the backend?', history);
    expect(p).toMatchObject({ followUp: true, intents: ['architecture'], inheritedIntents: true, scope: 'broad', areas: ['backend'] });
    expect(p.searchTexts[0]).toBe('explain the architecture\nwhat about the backend');
  });

  it('resolves ordinal references to the files the previous answer cited, in citation order', () => {
    const first = plan('Explain the first one.', history);
    expect(first.referencedFiles.map((f) => f.filePath)).toEqual(['server/src/app.js']);
    expect(first.referencedFiles[0].ranges).toHaveLength(2);
    expect(first.referenceNote).toContain('server/src/app.js');
    expect(plan('ok and the second one?', history).referencedFiles.map((f) => f.filePath)).toEqual(['client/src/main.jsx']);
    expect(plan('explain those files', history).referencedFiles).toHaveLength(2);
  });

  it('does not treat a self-contained question as a follow-up', () => {
    for (const q of ['Where is the session created?', 'which files handle authentication', 'what does this project use for testing']) {
      const p = plan(q, history);
      expect(p.followUp, q).toBe(false);
      expect(p.referencedFiles, q).toEqual([]);
      expect(p.searchTexts[0], q).not.toContain('architecture');
    }
  });

  // Regressions found in the live evaluation on a real repository.
  it('does not treat file questions or questions about the authors as follow-ups', () => {
    const dbHistory = [
      { role: 'USER', content: 'which database does it use' },
      { role: 'ASSISTANT', status: 'COMPLETE', content: 'PostgreSQL.', citations: [], metadata: { interpretation: { intents: ['stack'], areas: ['database'], scope: 'broad' } } },
    ];
    const file = plan('what does backend/app/main.py do', dbHistory);
    expect(file.followUp).toBe(false);
    expect(file.searchTexts[0]).not.toContain('database');

    const why = plan('why did they use fastapi', dbHistory);
    expect(why.followUp).toBe(false);
    expect(why.intents).toContain('rationale');
    expect(why.areas).toEqual([]);
  });

  it('reads "how does the X integration work" as a question about X, not the architecture', () => {
    const p = plan('how does the stripe payment integration work');
    expect(p.intents).not.toContain('architecture');
    expect(p.scope).toBe('specific');
  });

  it('never anchors a follow-up on a question whose answer failed', () => {
    const failed = [
      { role: 'USER', content: 'How does login work?' },
      { role: 'ASSISTANT', status: 'ERROR', content: '', citations: [] },
    ];
    const p = plan('and registration?', failed);
    expect(p.followUp).toBe(false);
    expect(p.searchTexts.join(' ')).not.toContain('login');
  });

  it('stores a compact interpretation for the next turn', () => {
    expect(interpretationOf(plan('Explain the first one.', history))).toEqual({
      normalized: 'explain the first one.',
      intents: ['explain'],
      scope: 'specific',
      areas: [],
      followUp: true,
      corrections: [],
      parts: [],
      referencedFiles: ['server/src/app.js'],
    });
  });
});

// ── Repository profile ───────────────────────────────────────────────

const file = (path, language, content) => ({ path, language, content, lineCount: content.split('\n').length, sizeBytes: Buffer.byteLength(content) });
const SAMPLE = [
  file('README.md', 'Markdown', '# Shop\nA small store.'),
  file('server/package.json', 'JSON', JSON.stringify({ name: 'api', dependencies: { express: '^5', '@prisma/client': '^7', zod: '^3', 'left-pad': '1' }, devDependencies: { vitest: '^5' }, scripts: { dev: 'node src/index.js' } })),
  file('server/src/index.js', 'JavaScript', "import express from 'express';\nimport { z } from 'zod';\nimport fs from 'node:fs';\nconst app = express();"),
  file('server/src/routes/users.js', 'JavaScript', "import { Router } from 'express';\nexport const users = Router();"),
  file('server/prisma/schema.prisma', 'Prisma', 'model User {\n  id Int @id\n}'),
  file('client/package.json', 'JSON', JSON.stringify({ dependencies: { react: '^19', 'react-dom': '^19' }, devDependencies: { vite: '^7' } })),
  file('client/src/main.jsx', 'JavaScript', "import React from 'react';\nimport axios from 'axios';"),
  file('ml/requirements.txt', 'Requirements', 'numpy==2.0\npandas>=2\n# comment\nscikit-learn'),
  file('ml/train.py', 'Python', 'import numpy as np\nimport os\nfrom sklearn.linear_model import LinearRegression'),
  file('Dockerfile', 'Dockerfile', 'FROM node:22'),
];

describe('repository profile', () => {
  it('parses manifests of several ecosystems', () => {
    expect(parseManifest('requirements.txt', 'flask==3.0\n# c\nrequests>=2 ; python_version>"3"\n-r other.txt\n').dependencies.map((d) => d.name)).toEqual(['flask', 'requests']);
    expect(parseManifest('pyproject.toml', '[project]\nname = "x"\ndependencies = ["fastapi>=0.1", "uvicorn[standard]"]\n').dependencies.map((d) => d.name)).toEqual(
      expect.arrayContaining(['fastapi', 'uvicorn']),
    );
    expect(parseManifest('go.mod', 'module x\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.0\n)\n').dependencies.map((d) => d.name)).toEqual(['github.com/gin-gonic/gin']);
    const broken = parseManifest('package.json', '{ not json');
    expect(broken.dependencies).toEqual([]);
    expect(broken.error).toBeTruthy();
  });

  it('finds third-party imports and ignores builtins / the standard library', () => {
    expect(scanImports('JavaScript', "import fs from 'node:fs';\nimport path from 'path';\nimport x from '@scope/pkg/sub';\nconst y = require('lodash');\nimport './local.js';")).toEqual(
      expect.arrayContaining(['@scope/pkg', 'lodash']),
    );
    expect(scanImports('JavaScript', "import fs from 'node:fs';")).toEqual([]);
    expect(scanImports('Python', 'import os\nimport numpy as np\nfrom sklearn.svm import SVC\nfrom . import local')).toEqual(['numpy', 'sklearn']);
  });

  it('assigns roles by path convention', () => {
    expect(roleOf('README.md')).toBe('readme');
    expect(roleOf('server/package.json')).toBe('manifest');
    expect(roleOf('server/src/routes/users.js')).toBe('API route / controller');
    expect(roleOf('server/prisma/schema.prisma')).toBe('database schema / migration');
    expect(roleOf('Dockerfile')).toBe('infrastructure');
  });

  it('computes exact counts, languages, technologies with evidence, components and entry points', () => {
    const p = buildProfile({ files: SAMPLE, tree: { files: 13, directories: 7, skipReasons: { unsupported: 3 } }, commitSha: 'abc', branch: 'main', chunkCount: 21 });
    expect(p.totals).toMatchObject({ indexedFiles: 10, indexedLines: SAMPLE.reduce((n, f) => n + f.lineCount, 0), treeFiles: 13, notIndexed: 3, chunks: 21 });
    expect(p.languages.find((l) => l.language === 'JavaScript')).toMatchObject({ files: 3, kind: 'code' });
    expect(p.languages.find((l) => l.language === 'JSON')).toMatchObject({ files: 2, kind: 'format' });

    const tech = Object.fromEntries(p.technologies.map((t) => [`${t.category}|${t.name}`, t]));
    expect(tech['Backend framework|Express']).toMatchObject({ declaredIn: ['server/package.json'], importCount: 2 });
    expect(tech['Frontend framework|React'].declaredIn).toEqual(['client/package.json']);
    expect(tech['HTTP and API clients|Axios']).toMatchObject({ declaredIn: [], importCount: 1 }); // imported, never declared
    expect(Object.keys(tech)).toEqual(expect.arrayContaining(['ORM and database client|Prisma', 'Deployment and infrastructure|Docker', 'AI and machine learning|scikit-learn']));
    // Languages: programming languages only, never file formats.
    expect(p.technologies.filter((t) => t.category === 'Languages and runtimes').map((t) => t.name).sort()).toEqual(['JavaScript', 'Python']);
    expect(p.otherDependencies.map((d) => d.name)).toContain('left-pad');

    expect(p.components.find((c) => c.path === 'server')).toMatchObject({ role: 'backend', files: 4 });
    expect(p.components.find((c) => c.path === 'client')).toMatchObject({ role: 'frontend' });
    expect(p.entryPoints.map((e) => e.path)).toEqual(expect.arrayContaining(['server/src/index.js', 'client/src/main.jsx']));
    expect(profileVocabulary(p).has('prisma')).toBe(true);

    const text = renderProfile(p);
    expect(text).toContain('Indexed: 10 files');
    expect(text).toContain('13 files in 7 directories. 3 files were not indexed (reasons: unsupported: 3)');
    expect(text).toContain('Programming languages (indexed files): JavaScript 3 files');
    expect(text).toContain('Axios (imported in 1 file e.g. client/src/main.jsx; not declared in any indexed manifest)');
    expect(renderProfile(p, { maxChars: 200 })).toMatch(/\[profile truncated\]$/);
  });

  it('says when whole-repository counts were not recorded instead of guessing', () => {
    const text = renderProfile(buildProfile({ files: SAMPLE, commitSha: 'abc', branch: 'main' }));
    expect(text).toContain('not recorded for this snapshot');
  });

  it('chooses representative files for broad questions by intent and area', () => {
    const p = buildProfile({ files: SAMPLE, commitSha: 'abc', branch: 'main' });
    const arch = coverageFiles(p, { intents: ['architecture'], areas: [] }).map((f) => f.path);
    expect(arch[0]).toBe('README.md');
    expect(arch).toEqual(expect.arrayContaining(['server/src/index.js', 'server/src/routes/users.js', 'server/prisma/schema.prisma', 'Dockerfile']));
    const backend = coverageFiles(p, { intents: ['architecture'], areas: ['backend'] }).map((f) => f.path);
    expect(backend).not.toContain('client/src/main.jsx');
    expect(coverageFiles(p, { intents: ['stack'], areas: [] }).map((f) => f.path)).toEqual(
      expect.arrayContaining(['server/package.json', 'client/package.json', 'ml/requirements.txt']),
    );
    expect(coverageFiles(p, { intents: ['locate'], areas: [] })).toEqual([]);
  });
});

describe('prompt with profile and interpretation', () => {
  const retrieval = { repository: { fullName: 'octo/app' }, commitSha: 'a'.repeat(40), branch: 'main', insufficientEvidence: false, sources: [] };

  it('adds the profile as delimited data and explains how the question was read', () => {
    const p = understandQuestion('how many files r there n what languages');
    const { system, contents, nonce } = buildPrompt({ retrieval, question: p.original, plan: p, profile: 'Indexed: 10 files' });
    const turn = contents.at(-1).parts[0].text;
    expect(turn).toContain(`<<<PROFILE ${nonce}>>>\nIndexed: 10 files\n<<<END PROFILE ${nonce}>>>`);
    expect(turn).toContain('ContextCode read the question as: "how many files are there and what languages"');
    expect(turn).toContain('The question has 2 parts');
    expect(system).toContain('Exact numbers may ONLY come from the profile');
    expect(system).toContain('Distinguish facts from inferences');

    const why = understandQuestion('why did they use fastapi');
    const whyTurn = buildPrompt({ retrieval, question: why.original, plan: why }).contents.at(-1).parts[0].text;
    expect(whyTurn).toContain('labelled as inference');
  });
});

describe('secret redaction in configuration files', () => {
  it('redacts unquoted secrets in YAML / Dockerfile / shell, keeps placeholders and ordinary values', () => {
    const yaml = 'db:\n  host: localhost\n  password: s3cr3tValue99\napi_key: ${API_KEY}\ntoken: changeme\nreplicas: 3\n';
    const { text: out, redactions } = redactSecrets(yaml, 'YAML');
    expect(redactions).toBe(1);
    expect(out).toContain(`password: ${REDACTED}`);
    expect(out).toContain('host: localhost');
    expect(out).toContain('api_key: ${API_KEY}');
    expect(out).toContain('token: changeme');
    expect(out).toContain('replicas: 3');
    expect(redactSecrets('ENV SECRET_KEY=abcd1234efgh\nENV PORT=3000\n', 'Dockerfile').text).toBe(`ENV SECRET_KEY=${REDACTED}\nENV PORT=3000\n`);
  });
});
