import type { QuestionItem, MatrixSlotSpec } from './types';

/** Descriptive statistics from the displayed code, not an empirical difficulty score.
 * Missing metadata remains unknown; do not infer a bank skill from a generic stem. */
export function summarizeExamCoverage(questions: readonly QuestionItem[], slots: readonly MatrixSlotSpec[] = []) {
  const groups = [
    { key: 'natural', label: 'Số tự nhiên và phép tính', count: 0, points: 0, written: 0 },
    { key: 'fraction', label: 'Phân số', count: 0, points: 0, written: 0 },
    { key: 'geometry', label: 'Hình học', count: 0, points: 0, written: 0 },
    { key: 'measurement', label: 'Đo lường', count: 0, points: 0, written: 0 },
    { key: 'data', label: 'Thống kê và xác suất', count: 0, points: 0, written: 0 },
    { key: 'unknown', label: 'Chưa phân loại chi tiết', count: 0, points: 0, written: 0 },
  ];
  const types = new Map<string, number>();
  const skills = new Map<string, number>();
  const slotById = new Map(slots.map(s => [s.slotId, s]));
  const skillsKnown = new Set<string>();
  let images = 0, totalPoints = 0;
  for (const q of questions) {
    const slot = q.matrixSlotId ? slotById.get(q.matrixSlotId) : undefined;
    const facet = q.v6KnowledgeFacet || '';
    const key = facet.split('.')[0];
    const group = groups.find(g => g.key === key) || groups[groups.length - 1];
    const points = Number.isFinite(q.score) ? q.score : 0;
    group.count++; group.points += points; totalPoints += points;
    if (q.section === 'TL' || ['essay', 'vertical_calc', 'word_problem'].includes(q.type)) group.written++;
    types.set(q.type, (types.get(q.type) || 0) + 1);
    if (q.diagramSvg || q.svgDiagram?.svgMarkup || q.customImageUrl) images++;
    // A bank-linked question may be matched to its own approved specification.
    // Do not count stale slot skills for a manually edited/imported item.
    if (q.v6BankFingerprint && slot?.assessmentSkill) {
      skillsKnown.add(q.id);
      skills.set(slot.assessmentSkill, (skills.get(slot.assessmentSkill) || 0) + 1);
    }
  }
  return {
    groups: groups.filter(g => g.count > 0), totalPoints, images,
    types: [...types].map(([type, count]) => ({ type, count })),
    distinctKnownSkills: skills.size, skillMetadataCount: skillsKnown.size,
    repeatedSkills: [...skills].filter(([, count]) => count > 1).map(([skill, count]) => ({ skill, count })),
  };
}
