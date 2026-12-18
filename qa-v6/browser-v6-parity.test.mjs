import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { sha256BytesHex, sha256Utf8Hex, sha256HexAsync } from '../lib/v6-engine/sha256.mjs';
import {
  initBrowserV6Runtime,
  isBrowserV6RuntimeReady,
  resetRuntimeBank,
  planForApp as browserPlanForApp,
  generateForApp as browserGenerateForApp,
  reviseForApp as browserReviseForApp,
  questionRevisionCandidates as browserQuestionRevisionCandidates
} from '../lib/v6-engine/app-bridge.mjs';
import { loadVerifiedV6StaticData, resolveStaticV6AssetUrl } from '../lib/v6-static-loader.ts';
import {
  preflightV6Core,
  generateV6DraftCore,
  reviseV6MatrixCore,
  listV6QuestionRevisionOptionsCore,
  previewV6QuestionRevisionCore
} from '../lib/v6-core-operations.ts';
import { expandMatrixToSlots } from '../lib/curriculum-data.ts';
import { computeMatrixIntegrityHash } from '../lib/exam-rules.ts';
import { generateExamDocxBytesAsync } from '../lib/docx-export.ts';
import { compactExamHistory } from '../lib/v6-history.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const staticDir = path.join(rootDir, 'public', 'v6-bank');

function createStaticDiskFetch(expectedOriginPrefix, overrides = {}) {
  return async (url) => {
    if (overrides[url]) {
      return overrides[url](url);
    }
    if (!url.startsWith(expectedOriginPrefix)) {
      return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
    }
    const rel = url.slice(expectedOriginPrefix.length);
    const fullPath = path.join(staticDir, rel);
    if (!fs.existsSync(fullPath)) {
      return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
    }
    const bytes = fs.readFileSync(fullPath);
    return new Response(bytes, {
      status: 200,
      headers: {
        'content-type': rel.endsWith('.json') ? 'application/json' : 'text/plain; charset=utf-8'
      }
    });
  };
}

function makePeriodicConfig(semester, examType, endLessonId) {
  return {
    semester,
    examType,
    durationMinutes: 40,
    totalPoints: 10,
    format: 'mcq_and_essay',
    mcqCount: 6,
    essayCount: 4,
    mcqTotalPoints: 4,
    essayTotalPoints: 6,
    levelRatioMode: 'question_count',
    startLessonId: 1,
    endLessonId,
    selectedLessonIds: Array.from({ length: endLessonId }, (_, i) => i + 1),
    learningScope: `Bài 1 – Bài ${endLessonId}`,
    levelDistribution: { level1: 40, level2: 40, level3: 20 },
    levelQuestionCounts: { level1: 4, level2: 4, level3: 2 }
  };
}

const browserDeps = {
  bridge: {
    planForApp: browserPlanForApp,
    generateForApp: browserGenerateForApp,
    reviseForApp: browserReviseForApp,
    questionRevisionCandidates: browserQuestionRevisionCandidates
  },
  randomUuid: () => crypto.randomUUID()
};

test('1. Pure-JS SHA-256 matches Node crypto across ASCII, Vietnamese UTF-8, and empty payloads', async () => {
  const inputs = [
    '',
    'Toan 4 V6',
    'Kiểm tra cuối học kì 2 – Phân số, diện tích hình bình hành, hình thoi ½ ¾',
    JSON.stringify({ exam: 'Toán 4', notes: ['Đặt tính rồi tính', 'Tổng hiệu'] })
  ];
  for (const s of inputs) {
    const expected = crypto.createHash('sha256').update(s, 'utf8').digest('hex');
    assert.equal(sha256Utf8Hex(s), expected, `sha256Utf8Hex mismatch for: ${s}`);
    const bytes = new TextEncoder().encode(s);
    assert.equal(sha256BytesHex(bytes), expected);
    assert.equal(await sha256HexAsync(s), expected);
    assert.equal(await sha256HexAsync(bytes), expected);
  }
});

test('2. Static V6 loader resolves root and subpath URLs, verifies integrity, and rejects 404/HTML/tampered chunks', async () => {
  assert.equal(
    resolveStaticV6AssetUrl('manifest.json', 'http://localhost:3000/'),
    'http://localhost:3000/v6-bank/manifest.json'
  );
  assert.equal(
    resolveStaticV6AssetUrl('bank-000.txt', 'https://phankhang19.github.io/trolytaodetoan4/'),
    'https://phankhang19.github.io/trolytaodetoan4/v6-bank/bank-000.txt'
  );

  const rootPayload = await loadVerifiedV6StaticData({
    baseOriginUrl: 'http://localhost:3000/',
    skipIndexedDb: true,
    fetchFn: createStaticDiskFetch('http://localhost:3000/v6-bank/')
  });
  assert.equal(rootPayload.preverifiedBankSha256, true);
  assert.equal(rootPayload.profilesJson.entries.length, 472);

  const ghPayload = await loadVerifiedV6StaticData({
    baseOriginUrl: 'https://phankhang19.github.io/trolytaodetoan4/',
    skipIndexedDb: true,
    fetchFn: createStaticDiskFetch('https://phankhang19.github.io/trolytaodetoan4/v6-bank/')
  });
  assert.equal(ghPayload.bankSha256, rootPayload.bankSha256);

  // Reject 404
  await assert.rejects(
    loadVerifiedV6StaticData({
      baseOriginUrl: 'http://localhost:3000/',
      skipIndexedDb: true,
      fetchFn: createStaticDiskFetch('http://localhost:3000/v6-bank/', {
        'http://localhost:3000/v6-bank/manifest.json': async () => new Response('Missing', { status: 404 })
      })
    }),
    (err) => err?.code === 'API_ENDPOINT_NOT_FOUND'
  );

  // Reject HTML 200 fallback
  await assert.rejects(
    loadVerifiedV6StaticData({
      baseOriginUrl: 'http://localhost:3000/',
      skipIndexedDb: true,
      fetchFn: createStaticDiskFetch('http://localhost:3000/v6-bank/', {
        'http://localhost:3000/v6-bank/manifest.json': async () =>
          new Response('<!doctype html><html><body>SPA</body></html>', {
            status: 200,
            headers: { 'content-type': 'text/html' }
          })
      })
    }),
    (err) => err?.code === 'INVALID_API_RESPONSE'
  );

  // Reject tampered chunk bytes
  await assert.rejects(
    loadVerifiedV6StaticData({
      baseOriginUrl: 'http://localhost:3000/',
      skipIndexedDb: true,
      fetchFn: createStaticDiskFetch('http://localhost:3000/v6-bank/', {
        'http://localhost:3000/v6-bank/bank-000.txt': async () => {
          const buf = Buffer.from(fs.readFileSync(path.join(staticDir, 'bank-000.txt')));
          buf[10] = buf[10] ^ 0x01;
          return new Response(buf, { status: 200, headers: { 'content-type': 'text/plain' } });
        }
      })
    }),
    (err) => err?.code === 'BANK_NOT_READY'
  );
});

test('3. Browser V6 engine matches server-bank parity and supports all 4 periodic plans, multi-code generation, anti-duplication, single-question revision, matrix revision, and DOCX export', { timeout: 120_000 }, async () => {
  const staticData = await loadVerifiedV6StaticData({
    baseOriginUrl: 'https://phankhang19.github.io/trolytaodetoan4/',
    skipIndexedDb: true,
    fetchFn: createStaticDiskFetch('https://phankhang19.github.io/trolytaodetoan4/v6-bank/')
  });

  resetRuntimeBank();
  assert.equal(isBrowserV6RuntimeReady(), false);
  const runtimeInfo = initBrowserV6Runtime({
    bankText: staticData.bankText,
    bankSha256: staticData.bankSha256,
    preverifiedBankSha256: staticData.preverifiedBankSha256,
    profilesJson: staticData.profilesJson,
    officialSourcesJson: staticData.officialSourcesJson,
    lessonCatalogJson: staticData.lessonCatalogJson
  });
  assert.equal(isBrowserV6RuntimeReady(), true);
  assert.ok(Array.isArray(runtimeInfo.coreQuestions));
  assert.ok(runtimeInfo.coreQuestions.length > 30000);
  assert.equal(staticData.profilesJson.entries.length, 472);

  // Server parity on identical fixed seed
  const serverBridge = await import('../server-bank/v6/app-bridge.mjs');
  const parityConfig = makePeriodicConfig('HK2', 'final_term', 73);
  const browserParityPlan = browserPlanForApp({ config: parityConfig, seed: 'parity-seed-1' }, { solve: true });
  const serverParityPlan = serverBridge.planForApp({ config: parityConfig, seed: 'parity-seed-1' }, { solve: true });
  assert.equal(browserParityPlan.status, 'feasible');
  assert.equal(serverParityPlan.status, 'feasible');
  assert.deepEqual(
    browserParityPlan.matrixSpecificationTable.map((s) => `${s.order}:${s.type}:${s.level}:${s.score}:${s.officialYccdId}`),
    serverParityPlan.matrixSpecificationTable.map((s) => `${s.order}:${s.type}:${s.level}:${s.score}:${s.officialYccdId}`)
  );

  // All 4 periodic exams pass preflightV6Core
  const periods = [
    ['HK1', 'mid_term', 17],
    ['HK1', 'final_term', 37],
    ['HK2', 'mid_term', 59],
    ['HK2', 'final_term', 73]
  ];
  let ck2Plan = null;
  for (const [sem, type, end] of periods) {
    const cfg = makePeriodicConfig(sem, type, end);
    const plan = preflightV6Core(browserDeps, cfg, undefined, true, [], [], { repairDraft: true });
    assert.equal(plan.status, 'feasible', `${sem} ${type} must be feasible`);
    assert.ok(Array.isArray(plan.matrix) && plan.matrix.length > 0);
    if (sem === 'HK2' && type === 'final_term') {
      ck2Plan = plan;
    }
  }

  // Generate CK2 full exam with 2 codes (101 & 102)
  assert.ok(ck2Plan);
  const ck2Version = 1;
  const approvedAt = new Date().toISOString();
  const ck2Config = {
    ...ck2Plan.config,
    matrixApproved: true,
    approvedMatrixVersion: ck2Version,
    approvedAt,
    approvedByUid: 'guest:parity'
  };
  const ck2Hash = computeMatrixIntegrityHash(ck2Plan.matrix, ck2Config, ck2Version);
  ck2Config.approvedMatrixHash = ck2Hash;
  const ck2Slots = expandMatrixToSlots(ck2Plan.matrix, ck2Config);

  const generated1 = generateV6DraftCore(browserDeps, {
    config: ck2Config,
    matrix: ck2Plan.matrix,
    slots: ck2Slots,
    userId: 'guest:parity',
    examId: 'exam-parity-1',
    sequence: 1,
    seed: 'browser-v6-gen-1',
    hash: ck2Hash,
    version: ck2Version,
    codeCount: 2,
    history: []
  });

  const exam1 = generated1.exam;
  assert.equal(exam1.generationSource, 'v6_bank');
  assert.equal(exam1.questions.length, 10);
  assert.equal(exam1.examCodes.length, 2);
  const code101 = exam1.examCodes[0];
  const code102 = exam1.examCodes[1];
  assert.equal(code101.code, '101');
  assert.equal(code102.code, '102');
  assert.notDeepEqual(
    code101.questions.map((q) => q.content),
    code102.questions.map((q) => q.content),
    'Code 101 and 102 must have distinct question contents'
  );

  // Sequential generation avoids repeating questions from historyExams
  const generated2 = generateV6DraftCore(browserDeps, {
    config: ck2Config,
    matrix: ck2Plan.matrix,
    slots: ck2Slots,
    userId: 'guest:parity',
    examId: 'exam-parity-2',
    sequence: 2,
    seed: 'browser-v6-gen-2',
    hash: ck2Hash,
    version: ck2Version,
    codeCount: 1,
    history: [],
    historyExams: [compactExamHistory(exam1)]
  });
  const overlapCount = generated2.exam.questions.filter((q) =>
    exam1.questions.some((prev) => prev.content.trim() === q.content.trim())
  ).length;
  assert.equal(overlapCount, 0, 'Sequential run with historyExams should avoid repeating questions');

  // Single-question revision options + preview preserve all non-target slots cleanly
  const targetSlot = exam1.matrixSpecificationTable.find((s) => !s.isLocked && s.type === 'mcq');
  assert.ok(targetSlot);
  const revOptions = listV6QuestionRevisionOptionsCore(browserDeps, {
    exam: exam1,
    userId: 'guest:parity',
    slotId: targetSlot.slotId
  });
  assert.ok(revOptions.yccds.length > 0);
  const candidateYccd = revOptions.yccds.find((y) => y.types[targetSlot.type]?.includes(targetSlot.level)) || revOptions.yccds[0];
  const candidateType = targetSlot.type in candidateYccd.types ? targetSlot.type : Object.keys(candidateYccd.types)[0];
  const candidateLevel = candidateYccd.types[candidateType][0];

  const previewRev = await previewV6QuestionRevisionCore(browserDeps, {
    exam: exam1,
    userId: 'guest:parity',
    change: {
      slotId: targetSlot.slotId,
      yccdId: candidateYccd.id,
      type: candidateType,
      level: candidateLevel,
      variantIndex: 1
    },
    historyExams: [compactExamHistory(exam1)]
  });
  assert.equal(previewRev.originalOrder, targetSlot.order);
  assert.equal(previewRev.retainedOrders.length, exam1.questions.length - 1);

  // Matrix revision via reviseV6MatrixCore
  const matrixRevised = await reviseV6MatrixCore(browserDeps, {
    exam: exam1,
    matrix: exam1.matrix,
    userId: 'guest:parity',
    historyExams: [compactExamHistory(exam1)],
    forceReplaceSlotId: targetSlot.slotId
  });
  assert.equal(matrixRevised.exam.questions.length, 10);
  assert.equal(matrixRevised.retainedOrders.length, 9);

  // DOCX export emits valid PKZIP bytes
  const docxBytes = await generateExamDocxBytesAsync(exam1, 'full_pack', { exportApprovalMode: 'draft' });
  assert.ok(docxBytes instanceof Uint8Array);
  assert.ok(docxBytes.byteLength > 4000);
  assert.equal(docxBytes[0], 0x50); // 'P'
  assert.equal(docxBytes[1], 0x4b); // 'K'
});
