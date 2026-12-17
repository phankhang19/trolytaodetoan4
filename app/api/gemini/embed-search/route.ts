import {
  getGeminiClientForUser,
  redactSecretsFromText,
  verifyFirebaseAuthHeaderAsync
} from '@/lib/gemini-server';

export interface EmbedSearchCandidate {
  id: string;
  text: string;
  topic?: string;
  level?: 1 | 2 | 3;
  lessonId?: number;
  type?: string;
  metadata?: Record<string, unknown>;
}

export interface EmbedSearchFilters {
  topic?: string;
  level?: 1 | 2 | 3;
  startLessonId?: number;
  endLessonId?: number;
  type?: string;
}

const MAX_EMBED_CACHE = 500;
const embeddingLruCache = new Map<string, number[]>();

function getCachedEmbedding(key: string): number[] | undefined {
  const hit = embeddingLruCache.get(key);
  if (!hit) return undefined;
  embeddingLruCache.delete(key);
  embeddingLruCache.set(key, hit);
  return hit;
}

function setCachedEmbedding(key: string, vec: number[]): void {
  if (embeddingLruCache.has(key)) {
    embeddingLruCache.delete(key);
  }
  embeddingLruCache.set(key, vec);
  if (embeddingLruCache.size > MAX_EMBED_CACHE) {
    const oldestKey = embeddingLruCache.keys().next().value;
    if (oldestKey !== undefined) {
      embeddingLruCache.delete(oldestKey);
    }
  }
}

function normalizeLexical(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function lexicalSimilarityScore(a: string, b: string): number {
  const tokA = new Set(normalizeLexical(a));
  const tokB = new Set(normalizeLexical(b));
  if (tokA.size === 0 || tokB.size === 0) return 0;
  let inter = 0;
  for (const t of tokA) {
    if (tokB.has(t)) inter += 1;
  }
  const union = tokA.size + tokB.size - inter;
  return union > 0 ? inter / union : 0;
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

/**
 * Item 14: Lọc cứng sư phạm TRƯỚC KHI xếp hạng tương đồng ngữ nghĩa.
 * Không bao giờ để câu sai mạch, sai mức độ hoặc ngoài phạm vi bài học lọt vào top kết quả.
 */
function applyHardPedagogicalPreFilter(
  candidates: EmbedSearchCandidate[],
  filters?: EmbedSearchFilters
): EmbedSearchCandidate[] {
  if (!filters) return candidates;
  return candidates.filter((cand) => {
    if (filters.topic && cand.topic) {
      if (cand.topic.trim().toLowerCase() !== filters.topic.trim().toLowerCase()) {
        return false;
      }
    }
    if (filters.level && cand.level && cand.level !== filters.level) {
      return false;
    }
    if (typeof cand.lessonId === 'number') {
      if (typeof filters.startLessonId === 'number' && cand.lessonId < filters.startLessonId) {
        return false;
      }
      if (typeof filters.endLessonId === 'number' && cand.lessonId > filters.endLessonId) {
        return false;
      }
    }
    if (filters.type && cand.type && cand.type !== filters.type) {
      return false;
    }
    return true;
  });
}

export async function POST(req: Request) {
  try {
    const authCheck = await verifyFirebaseAuthHeaderAsync(req);
    if (!authCheck.authenticated) {
      return Response.json(
        { error: authCheck.authError || 'Yêu cầu xác thực tài khoản giáo viên.' },
        { status: 401 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      query?: string;
      candidates?: EmbedSearchCandidate[];
      filters?: EmbedSearchFilters;
      topK?: number;
      dedupThreshold?: number;
    };

    const query = String(body.query || '').trim();
    const rawCandidates = Array.isArray(body.candidates) ? body.candidates.slice(0, 120) : [];
    const topK = Math.max(1, Math.min(50, Number(body.topK) || 12));
    const dedupThreshold = Number(body.dedupThreshold) || 0.88;

    if (!query || rawCandidates.length === 0) {
      return Response.json({
        mode: 'lexical_fallback',
        filteredCount: 0,
        results: []
      });
    }

    // Bước 1: Lọc cứng theo mạch, mức độ, phạm vi bài học trước khi chấm điểm ngữ nghĩa
    const preFiltered = applyHardPedagogicalPreFilter(rawCandidates, body.filters);
    if (preFiltered.length === 0) {
      return Response.json({
        mode: 'hard_filtered_empty',
        filteredCount: 0,
        results: []
      });
    }

    // Bước 2: Thử gọi Gemini Embedding (`gemini-embedding-2` / `gemini-embedding-001`) nếu giáo viên có API Key
    const client = await getGeminiClientForUser(authCheck);
    if (client) {
      try {
        const embedText = async (text: string): Promise<number[] | null> => {
          const cacheKey = text.slice(0, 400);
          const cached = getCachedEmbedding(cacheKey);
          if (cached) return cached;

          const modelsToTry = ['gemini-embedding-2', 'gemini-embedding-001', 'text-embedding-004'];
          for (const modelName of modelsToTry) {
            try {
              const res = await client.models.embedContent({
                model: modelName,
                contents: text.slice(0, 1000)
              });
              const values = res.embeddings?.[0]?.values;
              if (Array.isArray(values) && values.length > 0) {
                setCachedEmbedding(cacheKey, values);
                return values;
              }
            } catch {
              // Thử model embedding tiếp theo
            }
          }
          return null;
        };

        const queryVec = await embedText(query);
        if (queryVec) {
          const scored = [];
          for (const cand of preFiltered) {
            const vec = await embedText(cand.text);
            const semanticScore = vec ? cosineSimilarity(queryVec, vec) : lexicalSimilarityScore(query, cand.text);
            scored.push({
              ...cand,
              score: Number(semanticScore.toFixed(4)),
              isLikelyDuplicate: semanticScore >= dedupThreshold
            });
          }
          scored.sort((a, b) => b.score - a.score);
          return Response.json({
            mode: 'gemini_embedding',
            filteredCount: preFiltered.length,
            results: scored.slice(0, topK)
          });
        }
      } catch (err) {
        console.warn(
          '[embed-search] fallback to lexical:',
          redactSecretsFromText(err instanceof Error ? err.message : String(err))
        );
      }
    }

    // Bước 3: Dự phòng so khớp từ vựng tiếng Việt không dấu (luôn hoạt động khi không có/hết quota Embedding)
    const lexicalResults = preFiltered
      .map((cand) => {
        const score = lexicalSimilarityScore(query, cand.text);
        return {
          ...cand,
          score: Number(score.toFixed(4)),
          isLikelyDuplicate: score >= Math.min(0.85, dedupThreshold)
        };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);

    return Response.json({
      mode: 'lexical_fallback',
      filteredCount: preFiltered.length,
      results: lexicalResults
    });
  } catch (err) {
    console.warn(
      '[POST /api/gemini/embed-search]',
      redactSecretsFromText(err instanceof Error ? err.message : String(err))
    );
    return Response.json(
      { error: 'Không thể thực hiện tìm kiếm ngữ nghĩa lúc này.' },
      { status: 500 }
    );
  }
}
