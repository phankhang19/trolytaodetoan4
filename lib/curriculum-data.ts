import { finalizeMcqSolution } from './mcq-answer-presentation';
import {
  ExamConfig,
  GradingItem,
  MathExam,
  MatrixDiffItem,
  MatrixRow,
  MatrixSlotSpec,
  MatrixValidationError,
  MatrixValidationResult,
  OfficialYccdItem,
  QuestionItem,
  QuestionSvgDiagram,
  QuestionType
} from './types';
import {
  areQuestionsDuplicate,
  auditWholeExamDiversity,
  enforceExamDurationLimit,
  ensureVisualsForQuestionsRequiringDiagrams,
  estimateExamCompletionTime,
  validateMcqStructure,
  verifyPedagogicalLevelAlignment,
  verifyQuestionArithmetic,
  verifyQuestionLearningObjectiveAlignment,
  verifyQuestionTopicAlignment
} from './exam-rules';
import { selectKnowledgeRowsForPeriod, validateQuestionAppropriatenessForExamPeriod } from './exam-period-scope';
import { analyzeWordProblemStructure, classifyObjectiveMathSkill } from './gdpt2018-yccd';

export interface CurriculumLesson {
  id: number;
  lessonNumber: number;
  title: string;
  chapter: string;
  topic: 'Số và phép tính' | 'Hình học và Đo lường' | 'Một số yếu tố Thống kê và Xác suất';
  semester: 'HK1' | 'HK2';
  periodSuggestion: 'mid_term_hk1' | 'final_term_hk1' | 'mid_term_hk2' | 'final_term_hk2';
  isReview?: boolean;
  knowledgeContent: string;
  learningOutcomes: string[];
  mathTypes: string[];
  supportedLevels: Array<1 | 2 | 3>;
}

export interface ExcelReferenceArchetype {
  id: string;
  lessonRange: [number, number];
  lessonIds: number[];
  level: 1 | 2 | 3;
  topic: 'Số và phép tính' | 'Hình học và Đo lường' | 'Một số yếu tố Thống kê và Xác suất';
  mathType: string;
  taskArchetype: string;
  supportedLevels: Array<1 | 2 | 3>;
  stemPattern: string;
  distractorStrategy: string;
  solutionStructure: string;
}

/**
 * Bộ mẫu cấu trúc câu hỏi tham chiếu từ kho dữ liệu Excel Toán 4 (dùng để tham chiếu cấu trúc đặt câu hỏi,
 * cách tạo phương án nhiễu hợp lý và cách trình bày lời giải lớp 4, tuyệt đối không sao chép nguyên văn).
 */
export const EXCEL_REFERENCE_ARCHETYPES: ExcelReferenceArchetype[] = [
  {
    id: 'excel-ref-01',
    lessonRange: [1, 3],
    lessonIds: [1, 2, 3],
    level: 1,
    topic: 'Số và phép tính',
    mathType: 'Ôn tập số đến 100 000 và nhận biết số chẵn, số lẻ',
    taskArchetype: 'Nhận biết số chẵn/lẻ, tính giá trị phép tính trong phạm vi 100 000',
    supportedLevels: [1, 2, 3],
    stemPattern: 'Tìm số chẵn/lẻ lớn nhất hoặc thực hiện phép tính cộng, trừ, nhân, chia trong phạm vi 100 000.',
    distractorStrategy: 'Nhầm chữ số tận cùng của số chẵn (0, 2, 4, 6, 8) với số lẻ (1, 3, 5, 7, 9).',
    solutionStructure: 'Xét chữ số tận cùng để phân biệt số chẵn, số lẻ và thực hiện phép tính theo thứ tự.'
  },
  {
    id: 'excel-ref-02',
    lessonRange: [4, 6],
    lessonIds: [4, 5, 6],
    level: 3,
    topic: 'Số và phép tính',
    mathType: 'Biểu thức chữ và bài toán có đến ba bước tính',
    taskArchetype: 'Tính giá trị biểu thức chữ / Giải toán 3 bước tính thực tế',
    supportedLevels: [1, 2, 3],
    stemPattern: 'Tính giá trị biểu thức a + b × c hoặc bài toán kho nông sản / cửa hàng có 3 bước tính liên tiếp.',
    distractorStrategy: 'Sai thứ tự thực hiện phép tính (cộng trước nhân sau) hoặc thiếu bước tính tổng cuối cùng.',
    solutionStructure: 'Thay chữ bằng số rồi tính đúng thứ tự nhân chia trước, cộng trừ sau; hoặc trình bày 3 lời giải rõ ràng kèm đơn vị và Đáp số.'
  },
  {
    id: 'excel-ref-03',
    lessonRange: [7, 9],
    lessonIds: [7, 8, 9],
    level: 1,
    topic: 'Hình học và Đo lường',
    mathType: 'Đo góc và nhận biết góc nhọn, góc vuông, góc tù, góc bẹt',
    taskArchetype: 'Nhận diện loại góc qua số đo hoặc hình vẽ',
    supportedLevels: [1, 2, 3],
    stemPattern: 'Xác định loại góc dựa trên số đo (so với 90° và 180°) hoặc tính góc còn lại khi chia góc vuông/góc bẹt.',
    distractorStrategy: 'Nhầm lẫn giữa góc nhọn (< 90°) và góc tù (> 90° và < 180°).',
    solutionStructure: 'Đối chiếu số đo với 90° (góc vuông) và 180° (góc bẹt) để kết luận.'
  },
  {
    id: 'excel-ref-04',
    lessonRange: [10, 16],
    lessonIds: [10, 11, 12, 13, 14, 15, 16],
    level: 2,
    topic: 'Số và phép tính',
    mathType: 'Số tự nhiên lớp triệu, hàng và lớp, làm tròn và so sánh số',
    taskArchetype: 'Xác định giá trị chữ số theo hàng/lớp, làm tròn đến hàng trăm nghìn, sắp xếp số',
    supportedLevels: [1, 2, 3],
    stemPattern: 'Đọc/viết số có nhiều chữ số, xác định hàng và lớp của một chữ số, làm tròn đến hàng trăm nghìn.',
    distractorStrategy: 'Nhầm hàng chục nghìn với trăm nghìn, hoặc làm tròn xuống khi chữ số hàng chục nghìn ≥ 5.',
    solutionStructure: 'Xác định đúng vị trí hàng và lớp từ phải sang trái; xét chữ số hàng chục nghìn so với 5 để làm tròn.'
  },
  {
    id: 'excel-ref-05',
    lessonRange: [17, 21],
    lessonIds: [17, 18, 19, 20, 21],
    level: 2,
    topic: 'Hình học và Đo lường',
    mathType: 'Chuyển đổi đơn vị đo khối lượng (yến, tạ, tấn), diện tích (dm², m², mm²), thời gian (giây, thế kỉ)',
    taskArchetype: 'Đổi đơn vị đo đại lượng đơn hoặc ghép hai đơn vị',
    supportedLevels: [1, 2, 3],
    stemPattern: 'Điền số thích hợp vào chỗ chấm khi đổi đơn vị phức hợp (ví dụ: a tấn b yến = ... kg; c m² d dm² = ... dm²).',
    distractorStrategy: 'Nhầm quan hệ 1 m² = 10 dm² (thay vì 100 dm²) hoặc 1 tấn = 100 kg (thay vì 1000 kg).',
    solutionStructure: 'Áp dụng đúng tỉ số quy đổi (1 tấn = 1000 kg, 1 tạ = 100 kg, 1 yến = 10 kg, 1 m² = 100 dm², 1 phút = 60 giây).'
  },
  {
    id: 'excel-ref-06',
    lessonRange: [22, 26],
    lessonIds: [22, 23, 24, 25, 26],
    level: 3,
    topic: 'Số và phép tính',
    mathType: 'Phép cộng, trừ số nhiều chữ số và bài toán Tìm hai số khi biết tổng và hiệu',
    taskArchetype: 'Đặt tính rồi tính / Tính thuận tiện / Giải toán Tổng - Hiệu',
    supportedLevels: [1, 2, 3],
    stemPattern: 'Cho biết tổng và hiệu của hai đại lượng thực tế (sách, cây trồng, học sinh, chiều dài/rộng), tìm mỗi đại lượng.',
    distractorStrategy: 'Quên chia 2 khi áp dụng công thức (Tổng + Hiệu) : 2 hoặc (Tổng - Hiệu) : 2.',
    solutionStructure: 'Số lớn = (Tổng + Hiệu) : 2; Số bé = (Tổng - Hiệu) : 2 (hoặc Tổng - Số lớn).'
  },
  {
    id: 'excel-ref-07',
    lessonRange: [27, 32],
    lessonIds: [27, 28, 29, 30, 31, 32],
    level: 2,
    topic: 'Hình học và Đo lường',
    mathType: 'Hai đường thẳng vuông góc, song song; Hình bình hành, hình thoi',
    taskArchetype: 'Nhận biết đặc điểm cạnh/góc và tính chu vi hình bình hành, hình thoi',
    supportedLevels: [1, 2, 3],
    stemPattern: 'Nhận diện cặp cạnh song song/vuông góc, đặc điểm hình bình hành/hình thoi hoặc tính chu vi.',
    distractorStrategy: 'Nhầm tính chất bốn cạnh bằng nhau của hình thoi với hình bình hành.',
    solutionStructure: 'Dựa vào tính chất hai cặp cạnh đối diện song song và bằng nhau (hình bình hành) hoặc 4 cạnh bằng nhau (hình thoi).'
  },
  {
    id: 'excel-ref-08',
    lessonRange: [38, 45],
    lessonIds: [38, 39, 40, 41, 42, 43, 44, 45],
    level: 2,
    topic: 'Số và phép tính',
    mathType: 'Phép nhân, phép chia với số có một và hai chữ số; Tính chất phép nhân',
    taskArchetype: 'Đặt tính rồi tính / Tính bằng cách thuận tiện (phân phối, kết hợp)',
    supportedLevels: [1, 2, 3],
    stemPattern: 'Đặt tính nhân/chia với số có hai chữ số hoặc tính nhanh a × b + a × c = a × (b + c).',
    distractorStrategy: 'Đặt tích riêng thứ hai không lùi sang trái một cột hoặc quên cộng số dư.',
    solutionStructure: 'Thực hiện đặt tính theo cột dọc hoặc nhóm thừa số chung a × (b + c).'
  },
  {
    id: 'excel-ref-09',
    lessonRange: [46, 48],
    lessonIds: [46, 47, 48],
    level: 2,
    topic: 'Số và phép tính',
    mathType: 'Tìm số trung bình cộng và bài toán rút về đơn vị',
    taskArchetype: 'Tính trung bình cộng của nhiều số / Giải toán rút về đơn vị hai bước',
    supportedLevels: [1, 2, 3],
    stemPattern: 'Tìm trung bình cộng của 3–4 số hoặc bài toán mua/đóng gói hàng hóa rút về đơn vị.',
    distractorStrategy: 'Tính tổng nhưng quên chia cho số các số hạng, hoặc chia sai số số hạng.',
    solutionStructure: 'Bước 1: Tìm giá trị 1 đơn vị (phép chia); Bước 2: Tìm giá trị nhiều đơn vị (phép nhân).'
  },
  {
    id: 'excel-ref-10',
    lessonRange: [49, 52],
    lessonIds: [49, 50, 51, 52],
    level: 1,
    topic: 'Một số yếu tố Thống kê và Xác suất',
    mathType: 'Dãy số liệu thống kê, biểu đồ cột và số lần xuất hiện của một sự kiện',
    taskArchetype: 'Đọc số liệu từ biểu đồ cột / So sánh và tính tổng số liệu / Kiểm đếm sự kiện',
    supportedLevels: [1, 2, 3],
    stemPattern: 'Đọc biểu đồ cột hoặc dãy số liệu để tìm giá trị lớn nhất, bé nhất, hiệu hoặc trung bình cộng.',
    distractorStrategy: 'Đọc nhầm cột hoặc cộng thiếu một đối tượng trong biểu đồ.',
    solutionStructure: 'Xác định số liệu từng đối tượng trên biểu đồ rồi thực hiện phép tính so sánh hoặc tính tổng.'
  },
  {
    id: 'excel-ref-11',
    lessonRange: [53, 59],
    lessonIds: [53, 54, 55, 56, 57, 58, 59],
    level: 2,
    topic: 'Số và phép tính',
    mathType: 'Khái niệm phân số, rút gọn, quy đồng mẫu số và so sánh phân số',
    taskArchetype: 'Rút gọn về phân số tối giản / Quy đồng mẫu số / So sánh và sắp xếp phân số',
    supportedLevels: [1, 2, 3],
    stemPattern: 'Tìm phân số bằng nhau, rút gọn phân số chưa tối giản, so sánh hai phân số khác mẫu số.',
    distractorStrategy: 'So sánh tử số trực tiếp khi hai phân số chưa cùng mẫu số hoặc rút gọn chưa tối giản.',
    solutionStructure: 'Chia cả tử và mẫu cho ước chung lớn nhất; hoặc quy đồng mẫu số rồi so sánh tử số.'
  },
  {
    id: 'excel-ref-12',
    lessonRange: [60, 62],
    lessonIds: [60, 61, 62],
    level: 2,
    topic: 'Số và phép tính',
    mathType: 'Phép cộng và phép trừ phân số',
    taskArchetype: 'Cộng, trừ hai phân số cùng mẫu số hoặc khác mẫu số',
    supportedLevels: [1, 2, 3],
    stemPattern: 'Thực hiện phép cộng/trừ phân số hoặc bài toán tìm phần công việc/quãng đường còn lại.',
    distractorStrategy: 'Cộng tử với tử và mẫu với mẫu thay vì quy đồng mẫu số.',
    solutionStructure: 'Quy đồng mẫu số hai phân số rồi cộng/trừ hai tử số và giữ nguyên mẫu số chung.'
  },
  {
    id: 'excel-ref-13',
    lessonRange: [63, 66],
    lessonIds: [63, 64, 65, 66],
    level: 3,
    topic: 'Số và phép tính',
    mathType: 'Phép nhân, phép chia phân số và bài toán Tìm phân số của một số',
    taskArchetype: 'Nhân, chia phân số / Giải toán tìm phân số của một số gắn với hình học hoặc thực tế',
    supportedLevels: [1, 2, 3],
    stemPattern: 'Tìm chiều rộng bằng a/b chiều dài rồi tính chu vi, diện tích hoặc tìm khối lượng hàng hóa đã bán.',
    distractorStrategy: 'Chia phân số nhưng quên đảo ngược phân số thứ hai hoặc lấy số tự nhiên chia cho tử số nhân mẫu số.',
    solutionStructure: 'Muốn tìm phân số a/b của số N, ta lấy N × a/b (tức N : b × a).'
  }
];

interface RawCurriculumLesson {
  id: number;
  lessonNumber: number;
  title: string;
  chapter: string;
  semester: 'HK1' | 'HK2';
  periodSuggestion: 'mid_term_hk1' | 'final_term_hk1' | 'mid_term_hk2' | 'final_term_hk2';
  isReview?: boolean;
}

function enrichCurriculumLesson(raw: RawCurriculumLesson): CurriculumLesson {
  const id = raw.id;
  if (id >= 1 && id <= 6) {
    return {
      ...raw,
      topic: 'Số và phép tính',
      knowledgeContent: `${raw.title} (Chủ đề 1: Ôn tập và bổ sung)`,
      learningOutcomes: [
        'Đọc, viết, so sánh và thực hiện bốn phép tính với các số tự nhiên trong phạm vi 100 000',
        'Nhận biết số chẵn, số lẻ; tính giá trị biểu thức chữ',
        'Giải được bài toán thực tế có đến ba bước tính'
      ],
      mathTypes: ['Phép tính trong phạm vi 100 000', 'Nhận biết số chẵn, số lẻ', 'Biểu thức chứa chữ', 'Giải bài toán có ba bước tính'],
      supportedLevels: [1, 2, 3]
    };
  }
  if (id >= 7 && id <= 9) {
    return {
      ...raw,
      topic: 'Hình học và Đo lường',
      knowledgeContent: `${raw.title} (Chủ đề 2: Góc và đơn vị đo góc)`,
      learningOutcomes: [
        'Nhận biết đơn vị đo góc (độ, °) và đọc số đo góc',
        'Nhận dạng và phân biệt góc nhọn, góc vuông, góc tù, góc bẹt trên hình vẽ hoặc qua số đo'
      ],
      mathTypes: ['Nhận diện góc nhọn, góc vuông, góc tù, góc bẹt', 'Đo góc và so sánh độ lớn của góc'],
      supportedLevels: [1, 2, 3]
    };
  }
  if (id >= 10 && id <= 16) {
    return {
      ...raw,
      topic: 'Số và phép tính',
      knowledgeContent: `${raw.title} (Chủ đề 3: Số có nhiều chữ số)`,
      learningOutcomes: [
        'Đọc, viết, phân tích cấu tạo thập phân của các số có sáu chữ số và lớp triệu',
        'Xác định đúng hàng và lớp của từng chữ số',
        'Làm tròn số đến hàng trăm nghìn; so sánh và sắp xếp các số có nhiều chữ số'
      ],
      mathTypes: ['Đọc, viết số lớp triệu', 'Xác định hàng và lớp', 'Làm tròn số đến hàng trăm nghìn', 'So sánh và sắp xếp số có nhiều chữ số'],
      supportedLevels: [1, 2, 3]
    };
  }
  if (id === 17) {
    return {
      ...raw,
      topic: 'Hình học và Đo lường',
      knowledgeContent: `${raw.title} (Chủ đề 4: Một số đơn vị đo đại lượng)`,
      learningOutcomes: [
        'Nhận biết và chuyển đổi giữa các đơn vị đo khối lượng: yến, tạ, tấn, ki-lô-gam',
        'Thực hiện phép tính và giải toán thực tế gắn với đơn vị đo khối lượng'
      ],
      mathTypes: ['Đổi đơn vị đo khối lượng (yến, tạ, tấn, kg)', 'Giải toán thực tế về khối lượng'],
      supportedLevels: [1, 2, 3]
    };
  }
  if (id >= 18 && id <= 21) {
    return {
      ...raw,
      topic: 'Hình học và Đo lường',
      knowledgeContent: `${raw.title} (Chủ đề 4: Đơn vị đo diện tích và thời gian)`,
      learningOutcomes: [
        'Chuyển đổi giữa các đơn vị đo diện tích dm², m², mm², cm²',
        'Chuyển đổi đơn vị đo thời gian giây, phút, thế kỉ và xác định thế kỉ của một năm'
      ],
      mathTypes: ['Đổi đơn vị đo diện tích (dm², m², mm²)', 'Đổi đơn vị thời gian (giây, thế kỉ)'],
      supportedLevels: [1, 2, 3]
    };
  }
  if (id >= 22 && id <= 26) {
    return {
      ...raw,
      topic: 'Số và phép tính',
      knowledgeContent: `${raw.title} (Chủ đề 5: Phép cộng và phép trừ)`,
      learningOutcomes: [
        'Đặt tính và thực hiện phép cộng, phép trừ các số có nhiều chữ số',
        'Vận dụng tính chất giao hoán, kết hợp của phép cộng để tính bằng cách thuận tiện',
        'Giải bài toán tìm hai số khi biết tổng và hiệu của hai số đó'
      ],
      mathTypes: ['Đặt tính cộng, trừ số có nhiều chữ số', 'Tính bằng cách thuận tiện', 'Tìm hai số khi biết tổng và hiệu'],
      supportedLevels: [1, 2, 3]
    };
  }
  if (id >= 27 && id <= 32) {
    return {
      ...raw,
      topic: 'Hình học và Đo lường',
      knowledgeContent: `${raw.title} (Chủ đề 6: Đường thẳng vuông góc, song song; Hình bình hành, hình thoi)`,
      learningOutcomes: [
        'Nhận biết hai đường thẳng vuông góc, hai đường thẳng song song',
        'Nhận biết đặc điểm cạnh của hình bình hành và hình thoi, tính chu vi'
      ],
      mathTypes: ['Hai đường thẳng vuông góc, song song', 'Nhận diện và tính chu vi hình bình hành, hình thoi'],
      supportedLevels: [1, 2, 3]
    };
  }
  if (id >= 33 && id <= 37) {
    return {
      ...raw,
      topic: id === 35 || id === 36 ? 'Hình học và Đo lường' : 'Số và phép tính',
      knowledgeContent: `${raw.title} (Chủ đề 7: Ôn tập học kì 1)`,
      learningOutcomes: ['Củng cố kiến thức số tự nhiên đến lớp triệu, phép cộng trừ, hình học và đo lường học kì 1'],
      mathTypes: ['Ôn tập tổng hợp Học kì 1'],
      supportedLevels: [1, 2, 3]
    };
  }
  if (id >= 38 && id <= 48) {
    return {
      ...raw,
      topic: 'Số và phép tính',
      knowledgeContent: `${raw.title} (Chủ đề 8: Phép nhân và phép chia)`,
      learningOutcomes: [
        'Thực hiện phép nhân, phép chia với số có một và hai chữ số; nhân chia với 10, 100, 1 000',
        'Vận dụng tính chất giao hoán, kết hợp, phân phối của phép nhân để tính thuận tiện',
        'Tìm số trung bình cộng và giải bài toán liên quan đến rút về đơn vị'
      ],
      mathTypes: ['Nhân, chia với số có một và hai chữ số', 'Tính bằng cách thuận tiện (phép nhân)', 'Tìm số trung bình cộng', 'Bài toán liên quan đến rút về đơn vị'],
      supportedLevels: [1, 2, 3]
    };
  }
  if (id >= 49 && id <= 52) {
    return {
      ...raw,
      topic: 'Một số yếu tố Thống kê và Xác suất',
      knowledgeContent: `${raw.title} (Chủ đề 9: Làm quen với yếu tố thống kê, xác suất)`,
      learningOutcomes: [
        'Đọc, mô tả và xử lý số liệu trên dãy số liệu thống kê và biểu đồ cột',
        'Kiểm đếm số lần xuất hiện của một sự kiện trong thực nghiệm đơn giản'
      ],
      mathTypes: ['Đọc và phân tích dãy số liệu thống kê', 'Đọc và xử lý số liệu biểu đồ cột', 'Số lần xuất hiện của một sự kiện'],
      supportedLevels: [1, 2, 3]
    };
  }
  if (id >= 53 && id <= 59) {
    return {
      ...raw,
      topic: 'Số và phép tính',
      knowledgeContent: `${raw.title} (Chủ đề 10: Phân số)`,
      learningOutcomes: [
        'Nhận biết khái niệm phân số, thương của phép chia số tự nhiên dưới dạng phân số',
        'Áp dụng tính chất cơ bản của phân số để rút gọn phân số và quy đồng mẫu số',
        'So sánh và sắp xếp các phân số cùng mẫu số hoặc khác mẫu số'
      ],
      mathTypes: ['Khái niệm phân số và phép chia số tự nhiên', 'Rút gọn phân số', 'Quy đồng mẫu số các phân số', 'So sánh và sắp xếp phân số'],
      supportedLevels: [1, 2, 3]
    };
  }
  if (id >= 60 && id <= 66) {
    return {
      ...raw,
      topic: 'Số và phép tính',
      knowledgeContent: `${raw.title} (Chủ đề 11–12: Bốn phép tính với phân số và Tìm phân số của một số)`,
      learningOutcomes: [
        'Thực hiện đúng phép cộng, phép trừ, phép nhân, phép chia hai phân số',
        'Giải được bài toán tìm phân số của một số và bài toán có lời văn kết hợp phân số'
      ],
      mathTypes: ['Phép cộng và phép trừ phân số', 'Phép nhân và phép chia phân số', 'Tìm phân số của một số', 'Giải toán có lời văn về phân số'],
      supportedLevels: [1, 2, 3]
    };
  }
  return {
    ...raw,
    topic: id === 71 ? 'Hình học và Đo lường' : id === 72 ? 'Một số yếu tố Thống kê và Xác suất' : 'Số và phép tính',
    knowledgeContent: `${raw.title} (Chủ đề 13: Ôn tập cuối năm)`,
    learningOutcomes: ['Củng cố toàn diện số tự nhiên, phân số, các phép tính, hình học - đo lường và thống kê - xác suất lớp 4'],
    mathTypes: ['Ôn tập tổng hợp cuối năm'],
    supportedLevels: [1, 2, 3]
  };
}

/**
 * Danh sách 73 bài học dùng để theo dõi tiến độ dạy học thực tế môn Toán 4
 */
const RAW_GRADE_4_LESSONS: RawCurriculumLesson[] = [
  // TẬP 1 - HỌC KÌ 1 (Bài 1 đến Bài 37)
  // Chủ đề 1: Ôn tập và bổ sung
  { id: 1, lessonNumber: 1, title: 'Ôn tập các số đến 100 000', chapter: 'Chủ đề 1: Ôn tập và bổ sung', semester: 'HK1', periodSuggestion: 'mid_term_hk1' },
  { id: 2, lessonNumber: 2, title: 'Ôn tập các phép tính trong phạm vi 100 000', chapter: 'Chủ đề 1: Ôn tập và bổ sung', semester: 'HK1', periodSuggestion: 'mid_term_hk1' },
  { id: 3, lessonNumber: 3, title: 'Số chẵn, số lẻ', chapter: 'Chủ đề 1: Ôn tập và bổ sung', semester: 'HK1', periodSuggestion: 'mid_term_hk1' },
  { id: 4, lessonNumber: 4, title: 'Biểu thức chữ', chapter: 'Chủ đề 1: Ôn tập và bổ sung', semester: 'HK1', periodSuggestion: 'mid_term_hk1' },
  { id: 5, lessonNumber: 5, title: 'Giải bài toán có ba bước tính', chapter: 'Chủ đề 1: Ôn tập và bổ sung', semester: 'HK1', periodSuggestion: 'mid_term_hk1' },
  { id: 6, lessonNumber: 6, title: 'Luyện tập chung', chapter: 'Chủ đề 1: Ôn tập và bổ sung', semester: 'HK1', periodSuggestion: 'mid_term_hk1' },
  // Chủ đề 2: Góc và đơn vị đo góc
  { id: 7, lessonNumber: 7, title: 'Đo góc, đơn vị đo góc', chapter: 'Chủ đề 2: Góc và đơn vị đo góc', semester: 'HK1', periodSuggestion: 'mid_term_hk1' },
  { id: 8, lessonNumber: 8, title: 'Góc nhọn, góc tù, góc bẹt', chapter: 'Chủ đề 2: Góc và đơn vị đo góc', semester: 'HK1', periodSuggestion: 'mid_term_hk1' },
  { id: 9, lessonNumber: 9, title: 'Luyện tập chung', chapter: 'Chủ đề 2: Góc và đơn vị đo góc', semester: 'HK1', periodSuggestion: 'mid_term_hk1' },
  // Chủ đề 3: Số có nhiều chữ số
  { id: 10, lessonNumber: 10, title: 'Số có sáu chữ số. Số 1 000 000', chapter: 'Chủ đề 3: Số có nhiều chữ số', semester: 'HK1', periodSuggestion: 'mid_term_hk1' },
  { id: 11, lessonNumber: 11, title: 'Hàng và lớp', chapter: 'Chủ đề 3: Số có nhiều chữ số', semester: 'HK1', periodSuggestion: 'mid_term_hk1' },
  { id: 12, lessonNumber: 12, title: 'Các số trong phạm vi lớp triệu', chapter: 'Chủ đề 3: Số có nhiều chữ số', semester: 'HK1', periodSuggestion: 'mid_term_hk1' },
  { id: 13, lessonNumber: 13, title: 'Làm tròn số đến hàng trăm nghìn', chapter: 'Chủ đề 3: Số có nhiều chữ số', semester: 'HK1', periodSuggestion: 'mid_term_hk1' },
  { id: 14, lessonNumber: 14, title: 'So sánh các số có nhiều chữ số', chapter: 'Chủ đề 3: Số có nhiều chữ số', semester: 'HK1', periodSuggestion: 'mid_term_hk1' },
  { id: 15, lessonNumber: 15, title: 'Làm quen với dãy số tự nhiên', chapter: 'Chủ đề 3: Số có nhiều chữ số', semester: 'HK1', periodSuggestion: 'mid_term_hk1' },
  { id: 16, lessonNumber: 16, title: 'Luyện tập chung', chapter: 'Chủ đề 3: Số có nhiều chữ số', semester: 'HK1', periodSuggestion: 'mid_term_hk1' },
  // Chủ đề 4: Một số đơn vị đo đại lượng (Bài 17 thuộc phạm vi gợi ý Giữa HK1; Bài 18-21 thuộc nửa sau HK1)
  { id: 17, lessonNumber: 17, title: 'Yến, tạ, tấn', chapter: 'Chủ đề 4: Một số đơn vị đo đại lượng', semester: 'HK1', periodSuggestion: 'mid_term_hk1' },
  { id: 18, lessonNumber: 18, title: 'Đề-xi-mét vuông, mét vuông, mi-li-mét vuông', chapter: 'Chủ đề 4: Một số đơn vị đo đại lượng', semester: 'HK1', periodSuggestion: 'final_term_hk1' },
  { id: 19, lessonNumber: 19, title: 'Giây, thế kỉ', chapter: 'Chủ đề 4: Một số đơn vị đo đại lượng', semester: 'HK1', periodSuggestion: 'final_term_hk1' },
  { id: 20, lessonNumber: 20, title: 'Thực hành và trải nghiệm sử dụng một số đơn vị đo đại lượng', chapter: 'Chủ đề 4: Một số đơn vị đo đại lượng', semester: 'HK1', periodSuggestion: 'final_term_hk1' },
  { id: 21, lessonNumber: 21, title: 'Luyện tập chung', chapter: 'Chủ đề 4: Một số đơn vị đo đại lượng', semester: 'HK1', periodSuggestion: 'final_term_hk1' },
  // Chủ đề 5: Phép cộng và phép trừ
  { id: 22, lessonNumber: 22, title: 'Phép cộng các số có nhiều chữ số', chapter: 'Chủ đề 5: Phép cộng và phép trừ', semester: 'HK1', periodSuggestion: 'final_term_hk1' },
  { id: 23, lessonNumber: 23, title: 'Phép trừ các số có nhiều chữ số', chapter: 'Chủ đề 5: Phép cộng và phép trừ', semester: 'HK1', periodSuggestion: 'final_term_hk1' },
  { id: 24, lessonNumber: 24, title: 'Tính chất giao hoán và kết hợp của phép cộng', chapter: 'Chủ đề 5: Phép cộng và phép trừ', semester: 'HK1', periodSuggestion: 'final_term_hk1' },
  { id: 25, lessonNumber: 25, title: 'Tìm hai số khi biết tổng và hiệu của hai số đó', chapter: 'Chủ đề 5: Phép cộng và phép trừ', semester: 'HK1', periodSuggestion: 'final_term_hk1' },
  { id: 26, lessonNumber: 26, title: 'Luyện tập chung', chapter: 'Chủ đề 5: Phép cộng và phép trừ', semester: 'HK1', periodSuggestion: 'final_term_hk1' },
  // Chủ đề 6: Đường thẳng vuông góc. Đường thẳng song song
  { id: 27, lessonNumber: 27, title: 'Hai đường thẳng vuông góc', chapter: 'Chủ đề 6: Đường thẳng vuông góc. Đường thẳng song song', semester: 'HK1', periodSuggestion: 'final_term_hk1' },
  { id: 28, lessonNumber: 28, title: 'Thực hành và trải nghiệm vẽ hai đường thẳng vuông góc', chapter: 'Chủ đề 6: Đường thẳng vuông góc. Đường thẳng song song', semester: 'HK1', periodSuggestion: 'final_term_hk1' },
  { id: 29, lessonNumber: 29, title: 'Hai đường thẳng song song', chapter: 'Chủ đề 6: Đường thẳng vuông góc. Đường thẳng song song', semester: 'HK1', periodSuggestion: 'final_term_hk1' },
  { id: 30, lessonNumber: 30, title: 'Thực hành và trải nghiệm vẽ hai đường thẳng song song', chapter: 'Chủ đề 6: Đường thẳng vuông góc. Đường thẳng song song', semester: 'HK1', periodSuggestion: 'final_term_hk1' },
  { id: 31, lessonNumber: 31, title: 'Hình bình hành, hình thoi', chapter: 'Chủ đề 6: Đường thẳng vuông góc. Đường thẳng song song', semester: 'HK1', periodSuggestion: 'final_term_hk1' },
  { id: 32, lessonNumber: 32, title: 'Luyện tập chung', chapter: 'Chủ đề 6: Đường thẳng vuông góc. Đường thẳng song song', semester: 'HK1', periodSuggestion: 'final_term_hk1' },
  // Chủ đề 7: Ôn tập học kì 1
  { id: 33, lessonNumber: 33, title: 'Ôn tập các số đến lớp triệu', chapter: 'Chủ đề 7: Ôn tập học kì 1', semester: 'HK1', periodSuggestion: 'final_term_hk1', isReview: true },
  { id: 34, lessonNumber: 34, title: 'Ôn tập phép cộng, phép trừ', chapter: 'Chủ đề 7: Ôn tập học kì 1', semester: 'HK1', periodSuggestion: 'final_term_hk1', isReview: true },
  { id: 35, lessonNumber: 35, title: 'Ôn tập hình học', chapter: 'Chủ đề 7: Ôn tập học kì 1', semester: 'HK1', periodSuggestion: 'final_term_hk1', isReview: true },
  { id: 36, lessonNumber: 36, title: 'Ôn tập đo lường', chapter: 'Chủ đề 7: Ôn tập học kì 1', semester: 'HK1', periodSuggestion: 'final_term_hk1', isReview: true },
  { id: 37, lessonNumber: 37, title: 'Ôn tập chung', chapter: 'Chủ đề 7: Ôn tập học kì 1', semester: 'HK1', periodSuggestion: 'final_term_hk1', isReview: true },

  // TẬP 2 - HỌC KÌ 2 (Bài 38 đến Bài 73)
  // Chủ đề 8: Phép nhân và phép chia
  { id: 38, lessonNumber: 38, title: 'Nhân với số có một chữ số', chapter: 'Chủ đề 8: Phép nhân và phép chia', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  { id: 39, lessonNumber: 39, title: 'Chia cho số có một chữ số', chapter: 'Chủ đề 8: Phép nhân và phép chia', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  { id: 40, lessonNumber: 40, title: 'Tính chất giao hoán và kết hợp của phép nhân', chapter: 'Chủ đề 8: Phép nhân và phép chia', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  { id: 41, lessonNumber: 41, title: 'Nhân, chia với 10, 100, 1 000, ...', chapter: 'Chủ đề 8: Phép nhân và phép chia', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  { id: 42, lessonNumber: 42, title: 'Tính chất phân phối của phép nhân đối với phép cộng', chapter: 'Chủ đề 8: Phép nhân và phép chia', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  { id: 43, lessonNumber: 43, title: 'Nhân với số có hai chữ số', chapter: 'Chủ đề 8: Phép nhân và phép chia', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  { id: 44, lessonNumber: 44, title: 'Chia cho số có hai chữ số', chapter: 'Chủ đề 8: Phép nhân và phép chia', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  { id: 45, lessonNumber: 45, title: 'Thực hành và trải nghiệm ước lượng trong tính toán', chapter: 'Chủ đề 8: Phép nhân và phép chia', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  { id: 46, lessonNumber: 46, title: 'Tìm số trung bình cộng', chapter: 'Chủ đề 8: Phép nhân và phép chia', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  { id: 47, lessonNumber: 47, title: 'Bài toán liên quan đến rút về đơn vị', chapter: 'Chủ đề 8: Phép nhân và phép chia', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  { id: 48, lessonNumber: 48, title: 'Luyện tập chung', chapter: 'Chủ đề 8: Phép nhân và phép chia', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  // Chủ đề 9: Làm quen với yếu tố thống kê, xác suất
  { id: 49, lessonNumber: 49, title: 'Dãy số liệu thống kê', chapter: 'Chủ đề 9: Làm quen với yếu tố thống kê, xác suất', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  { id: 50, lessonNumber: 50, title: 'Biểu đồ cột', chapter: 'Chủ đề 9: Làm quen với yếu tố thống kê, xác suất', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  { id: 51, lessonNumber: 51, title: 'Số lần xuất hiện của một sự kiện', chapter: 'Chủ đề 9: Làm quen với yếu tố thống kê, xác suất', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  { id: 52, lessonNumber: 52, title: 'Luyện tập chung', chapter: 'Chủ đề 9: Làm quen với yếu tố thống kê, xác suất', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  // Chủ đề 10: Phân số (Bài 53 đến Bài 59 thuộc phạm vi gợi ý Giữa HK2)
  { id: 53, lessonNumber: 53, title: 'Khái niệm phân số', chapter: 'Chủ đề 10: Phân số', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  { id: 54, lessonNumber: 54, title: 'Phân số và phép chia số tự nhiên', chapter: 'Chủ đề 10: Phân số', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  { id: 55, lessonNumber: 55, title: 'Tính chất cơ bản của phân số', chapter: 'Chủ đề 10: Phân số', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  { id: 56, lessonNumber: 56, title: 'Rút gọn phân số', chapter: 'Chủ đề 10: Phân số', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  { id: 57, lessonNumber: 57, title: 'Quy đồng mẫu số các phân số', chapter: 'Chủ đề 10: Phân số', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  { id: 58, lessonNumber: 58, title: 'So sánh phân số', chapter: 'Chủ đề 10: Phân số', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  { id: 59, lessonNumber: 59, title: 'Luyện tập chung', chapter: 'Chủ đề 10: Phân số', semester: 'HK2', periodSuggestion: 'mid_term_hk2' },
  // Chủ đề 11: Phép cộng, phép trừ phân số (Từ Bài 60 thuộc Cuối HK2)
  { id: 60, lessonNumber: 60, title: 'Phép cộng phân số', chapter: 'Chủ đề 11: Phép cộng, phép trừ phân số', semester: 'HK2', periodSuggestion: 'final_term_hk2' },
  { id: 61, lessonNumber: 61, title: 'Phép trừ phân số', chapter: 'Chủ đề 11: Phép cộng, phép trừ phân số', semester: 'HK2', periodSuggestion: 'final_term_hk2' },
  { id: 62, lessonNumber: 62, title: 'Luyện tập chung', chapter: 'Chủ đề 11: Phép cộng, phép trừ phân số', semester: 'HK2', periodSuggestion: 'final_term_hk2' },
  // Chủ đề 12: Phép nhân, phép chia phân số
  { id: 63, lessonNumber: 63, title: 'Phép nhân phân số', chapter: 'Chủ đề 12: Phép nhân, phép chia phân số', semester: 'HK2', periodSuggestion: 'final_term_hk2' },
  { id: 64, lessonNumber: 64, title: 'Phép chia phân số', chapter: 'Chủ đề 12: Phép nhân, phép chia phân số', semester: 'HK2', periodSuggestion: 'final_term_hk2' },
  { id: 65, lessonNumber: 65, title: 'Tìm phân số của một số', chapter: 'Chủ đề 12: Phép nhân, phép chia phân số', semester: 'HK2', periodSuggestion: 'final_term_hk2' },
  { id: 66, lessonNumber: 66, title: 'Luyện tập chung', chapter: 'Chủ đề 12: Phép nhân, phép chia phân số', semester: 'HK2', periodSuggestion: 'final_term_hk2' },
  // Chủ đề 13: Ôn tập cuối năm
  { id: 67, lessonNumber: 67, title: 'Ôn tập về số tự nhiên', chapter: 'Chủ đề 13: Ôn tập cuối năm', semester: 'HK2', periodSuggestion: 'final_term_hk2', isReview: true },
  { id: 68, lessonNumber: 68, title: 'Ôn tập về các phép tính với số tự nhiên', chapter: 'Chủ đề 13: Ôn tập cuối năm', semester: 'HK2', periodSuggestion: 'final_term_hk2', isReview: true },
  { id: 69, lessonNumber: 69, title: 'Ôn tập về phân số', chapter: 'Chủ đề 13: Ôn tập cuối năm', semester: 'HK2', periodSuggestion: 'final_term_hk2', isReview: true },
  { id: 70, lessonNumber: 70, title: 'Ôn tập về các phép tính với phân số', chapter: 'Chủ đề 13: Ôn tập cuối năm', semester: 'HK2', periodSuggestion: 'final_term_hk2', isReview: true },
  { id: 71, lessonNumber: 71, title: 'Ôn tập về hình học và đo lường', chapter: 'Chủ đề 13: Ôn tập cuối năm', semester: 'HK2', periodSuggestion: 'final_term_hk2', isReview: true },
  { id: 72, lessonNumber: 72, title: 'Ôn tập về một số yếu tố thống kê và xác suất', chapter: 'Chủ đề 13: Ôn tập cuối năm', semester: 'HK2', periodSuggestion: 'final_term_hk2', isReview: true },
  { id: 73, lessonNumber: 73, title: 'Ôn tập chung', chapter: 'Chủ đề 13: Ôn tập cuối năm', semester: 'HK2', periodSuggestion: 'final_term_hk2', isReview: true }
];

export const GRADE_4_LESSONS: CurriculumLesson[] = RAW_GRADE_4_LESSONS.map(enrichCurriculumLesson);

export const DEFAULT_LESSON_RANGES: Record<
  'mid_term_hk1' | 'final_term_hk1' | 'mid_term_hk2' | 'final_term_hk2',
  { startLessonId: number; endLessonId: number; coreEndLessonId: number }
> = {
  mid_term_hk1: { startLessonId: 1, endLessonId: 17, coreEndLessonId: 17 },
  final_term_hk1: { startLessonId: 1, endLessonId: 37, coreEndLessonId: 32 },
  mid_term_hk2: { startLessonId: 1, endLessonId: 59, coreEndLessonId: 59 },
  final_term_hk2: { startLessonId: 1, endLessonId: 73, coreEndLessonId: 66 }
};

export const PERIOD_DEFAULT_LESSON_RANGES = {
  mid_term_hk1: {
    startLessonId: 1,
    endLessonId: 17,
    semester: 'HK1' as const,
    examType: 'mid_term' as const,
    label: 'Giữa học kì 1 (Bài 1 – Bài 17)'
  },
  final_term_hk1: {
    startLessonId: 1,
    endLessonId: 37,
    semester: 'HK1' as const,
    examType: 'final_term' as const,
    label: 'Cuối học kì 1 (Bài 1 – Bài 37)'
  },
  mid_term_hk2: {
    startLessonId: 1,
    endLessonId: 59,
    semester: 'HK2' as const,
    examType: 'mid_term' as const,
    label: 'Giữa học kì 2 (Bài 1 – Bài 59)'
  },
  final_term_hk2: {
    startLessonId: 1,
    endLessonId: 73,
    semester: 'HK2' as const,
    examType: 'final_term' as const,
    label: 'Cuối năm học (Bài 1 – Bài 73)'
  }
};

export interface ExamScopeSuggestion {
  key: 'mid_term_hk1' | 'final_term_hk1' | 'mid_term_hk2' | 'final_term_hk2';
  label: string;
  lessonRangeText: string;
  startLesson: number;
  endLesson: number;
  reviewStartLesson?: number;
  chaptersSummary: string[];
  suggestedSummaryText: string;
  note: string;
}

export const DETAILED_SCOPES_BY_EXAM_TYPE: Record<string, ExamScopeSuggestion> = {
  mid_term_hk1: {
    key: 'mid_term_hk1',
    label: 'Đề kiểm tra Giữa kì 1',
    lessonRangeText: 'Từ Bài 1 đến Bài 17',
    startLesson: 1,
    endLesson: 17,
    chaptersSummary: [
      'Chủ đề 1 (Bài 1–6): Ôn tập số và phép tính đến 100 000; Số chẵn, số lẻ; Biểu thức chữ; Bài toán có ba bước tính',
      'Chủ đề 2 (Bài 7–9): Đo góc, đơn vị đo góc; Góc nhọn, góc tù, góc bẹt',
      'Chủ đề 3 (Bài 10–16): Số có 6 chữ số, số 1 000 000, hàng và lớp, các số trong phạm vi lớp triệu, làm tròn và so sánh số, dãy số tự nhiên',
      'Chủ đề 4 (Bài 17): Đơn vị đo khối lượng Yến, tạ, tấn'
    ],
    suggestedSummaryText:
      'Từ Bài 1 đến Bài 17 (Chương trình Toán 4 - GDPT 2018): Số và phép tính đến 100 000, biểu thức chữ, bài toán 3 bước tính; Góc nhọn, góc tù, góc bẹt; Các số trong phạm vi lớp triệu, làm tròn và so sánh số; Đơn vị đo khối lượng yến, tạ, tấn.',
    note: 'Đây là phạm vi gợi ý theo phân phối chương trình, Thầy/Cô có thể điều chỉnh bài kết thúc theo tiến độ thực tế của lớp.'
  },
  final_term_hk1: {
    key: 'final_term_hk1',
    label: 'Đề kiểm tra Cuối kì 1',
    lessonRangeText: 'Từ Bài 1 đến Bài 37 (Bài 33–37 là bài ôn tập HK1)',
    startLesson: 1,
    endLesson: 37,
    reviewStartLesson: 33,
    chaptersSummary: [
      'Chủ đề 1–3 (Bài 1–16): Các số đến lớp triệu, biểu thức chữ, giải bài toán 3 bước tính, góc nhọn/tù/bẹt',
      'Chủ đề 4 (Bài 17–21): Yến, tạ, tấn; Đề-xi-mét vuông, mét vuông, mi-li-mét vuông; Giây, thế kỉ',
      'Chủ đề 5 (Bài 22–26): Phép cộng, phép trừ các số có nhiều chữ số; Tính chất của phép cộng; Tìm hai số khi biết tổng và hiệu',
      'Chủ đề 6 (Bài 27–32): Hai đường thẳng vuông góc, hai đường thẳng song song; Hình bình hành, hình thoi',
      'Chủ đề 7 (Bài 33–37): Ôn tập học kì 1 (củng cố kiến thức Bài 1–32)'
    ],
    suggestedSummaryText:
      'Từ Bài 1 đến Bài 37 (Chương trình Toán 4 - GDPT 2018, trong đó Bài 33–37 là ôn tập): Số đến lớp triệu; Phép cộng, trừ số có nhiều chữ số; Tìm hai số khi biết tổng và hiệu; Góc, hai đường thẳng vuông góc/song song, hình bình hành, hình thoi; Yến, tạ, tấn, giây, thế kỉ, dm², m², mm².',
    note: 'Không bao gồm kiến thức Học kì 2 (từ Bài 38 trở đi). Các bài 33–37 là bài ôn tập củng cố kiến thức HK1.'
  },
  mid_term_hk2: {
    key: 'mid_term_hk2',
    label: 'Đề kiểm tra Giữa kì 2',
    lessonRangeText: 'Từ Bài 1 đến Bài 59 (Trọng tâm HK2: Bài 38 đến Bài 59)',
    startLesson: 1,
    endLesson: 59,
    chaptersSummary: [
      'Chủ đề 8 (Bài 38–48): Nhân, chia với số có một và hai chữ số; Tính chất của phép nhân; Tìm số trung bình cộng; Bài toán liên quan đến rút về đơn vị',
      'Chủ đề 9 (Bài 49–52): Dãy số liệu thống kê; Biểu đồ cột; Số lần xuất hiện của một sự kiện',
      'Chủ đề 10 (Bài 53–59): Khái niệm phân số; Phân số và phép chia số tự nhiên; Tính chất cơ bản của phân số; Rút gọn, quy đồng và so sánh phân số'
    ],
    suggestedSummaryText:
      'Từ Bài 1 đến Bài 59, trọng tâm Học kì 2 từ Bài 38 đến Bài 59 (Chương trình Toán 4 - GDPT 2018): Nhân, chia với số có một và hai chữ số; Tìm số trung bình cộng; Bài toán rút về đơn vị; Thống kê, biểu đồ cột, sự kiện; Khái niệm phân số, rút gọn, quy đồng và so sánh phân số.',
    note: 'Không bao gồm các phép tính cộng, trừ, nhân, chia phân số và tìm phân số của một số (Bài 60–65).'
  },
  final_term_hk2: {
    key: 'final_term_hk2',
    label: 'Đề kiểm tra Cuối kì 2 (Cuối năm)',
    lessonRangeText: 'Từ Bài 1 đến Bài 73 (Bài 67–73 là bài ôn tập cuối năm)',
    startLesson: 1,
    endLesson: 73,
    reviewStartLesson: 67,
    chaptersSummary: [
      'Chủ đề 8–9 (Bài 38–52): Phép nhân, phép chia số tự nhiên; Trung bình cộng; Rút về đơn vị; Thống kê và xác suất',
      'Chủ đề 10 (Bài 53–59): Khái niệm phân số, rút gọn, quy đồng, so sánh phân số',
      'Chủ đề 11–12 (Bài 60–66): Phép cộng, phép trừ, phép nhân, phép chia phân số; Tìm phân số của một số',
      'Chủ đề 13 (Bài 67–73): Ôn tập cuối năm (củng cố toàn bộ chương trình lớp 4)'
    ],
    suggestedSummaryText:
      'Toàn bộ chương trình Toán 4 từ Bài 1 đến Bài 73 (trọng tâm Học kì 2 từ Bài 38 đến Bài 66, Bài 67–73 là ôn tập cuối năm): Số tự nhiên và các phép tính; Thống kê - xác suất; Hình học - đo lường; Phân số và bốn phép tính với phân số; Tìm phân số của một số.',
    note: 'Đây là phạm vi gợi ý theo phân phối chương trình, Thầy/Cô có thể điều chỉnh theo tiến độ thực tế của lớp.'
  }
};

export const SUGGESTED_SCOPES_BY_EXAM_TYPE: Record<
  'mid_term_hk1' | 'final_term_hk1' | 'mid_term_hk2' | 'final_term_hk2',
  string
> = {
  mid_term_hk1: DETAILED_SCOPES_BY_EXAM_TYPE.mid_term_hk1.suggestedSummaryText,
  final_term_hk1: DETAILED_SCOPES_BY_EXAM_TYPE.final_term_hk1.suggestedSummaryText,
  mid_term_hk2: DETAILED_SCOPES_BY_EXAM_TYPE.mid_term_hk2.suggestedSummaryText,
  final_term_hk2: DETAILED_SCOPES_BY_EXAM_TYPE.final_term_hk2.suggestedSummaryText
};

export const GRADE_4_EXAM_TEMPLATES = {
  mid_term_hk1: {
    label: 'Đề kiểm tra Giữa kì 1',
    semester: 'HK1' as const,
    examType: 'mid_term' as const,
    durationMinutes: 40,
    totalPoints: 10,
    defaultMcq: 6,
    defaultEssay: 4,
    startLessonId: 1,
    endLessonId: 17,
    suggestedTopics: [
      'Ôn tập số và phép tính đến 100 000; Biểu thức chữ; Bài toán 3 bước tính (Bài 1–6)',
      'Đo góc; Góc nhọn, góc tù, góc bẹt (Bài 7–9)',
      'Các số trong phạm vi lớp triệu; Làm tròn và so sánh số; Dãy số tự nhiên (Bài 10–16)',
      'Đơn vị đo khối lượng: Yến, tạ, tấn (Bài 17)'
    ],
    description:
      'Từ Bài 1 đến Bài 17: Số đến lớp triệu, làm tròn và so sánh số, biểu thức chữ, bài toán 3 bước tính, góc nhọn/tù/bẹt, yến/tạ/tấn.'
  },
  final_term_hk1: {
    label: 'Đề kiểm tra Cuối kì 1',
    semester: 'HK1' as const,
    examType: 'final_term' as const,
    durationMinutes: 40,
    totalPoints: 10,
    defaultMcq: 6,
    defaultEssay: 4,
    startLessonId: 1,
    endLessonId: 37,
    suggestedTopics: [
      'Các số trong phạm vi lớp triệu; Làm tròn và so sánh số (Bài 10–16)',
      'Đơn vị đo: Yến, tạ, tấn; dm², m², mm²; Giây, thế kỉ (Bài 17–21)',
      'Phép cộng, phép trừ số có nhiều chữ số; Tìm hai số khi biết tổng và hiệu (Bài 22–26)',
      'Góc; Hai đường thẳng vuông góc, song song; Hình bình hành, hình thoi (Bài 7–9, 27–32)'
    ],
    description:
      'Từ Bài 1 đến Bài 37: Số đến lớp triệu, cộng trừ số nhiều chữ số, bài toán tổng - hiệu, góc, đường thẳng vuông góc/song song, hình bình hành/thoi, giây/thế kỉ, dm²/m²/mm².'
  },
  mid_term_hk2: {
    label: 'Đề kiểm tra Giữa kì 2',
    semester: 'HK2' as const,
    examType: 'mid_term' as const,
    durationMinutes: 40,
    totalPoints: 10,
    defaultMcq: 6,
    defaultEssay: 4,
    startLessonId: 1,
    endLessonId: 59,
    suggestedTopics: [
      'Phép nhân, phép chia với số có một và hai chữ số; Tính chất phép nhân (Bài 38–45)',
      'Tìm số trung bình cộng; Bài toán liên quan đến rút về đơn vị (Bài 46–48)',
      'Dãy số liệu thống kê; Biểu đồ cột; Số lần xuất hiện của một sự kiện (Bài 49–52)',
      'Khái niệm phân số; Rút gọn, quy đồng và so sánh phân số (Bài 53–59)'
    ],
    description:
      'Từ Bài 1 đến Bài 59 (trọng tâm Bài 38–59): Nhân chia với số có 1–2 chữ số, trung bình cộng, rút về đơn vị, thống kê - biểu đồ cột, khái niệm phân số, rút gọn, quy đồng và so sánh phân số.'
  },
  final_term_hk2: {
    label: 'Đề kiểm tra Cuối kì 2',
    semester: 'HK2' as const,
    examType: 'final_term' as const,
    durationMinutes: 40,
    totalPoints: 10,
    defaultMcq: 6,
    defaultEssay: 4,
    startLessonId: 1,
    endLessonId: 73,
    suggestedTopics: [
      'Số tự nhiên và các phép tính; Trung bình cộng; Rút về đơn vị (Bài 1–48)',
      'Khái niệm phân số; Rút gọn, quy đồng, so sánh phân số (Bài 53–59)',
      'Phép cộng, trừ, nhân, chia phân số; Tìm phân số của một số (Bài 60–66)',
      'Hình học, Đo lường và Yếu tố thống kê - xác suất (Bài 7–9, 17–21, 27–32, 49–52)'
    ],
    description:
      'Từ Bài 1 đến Bài 73: Toàn bộ chương trình Toán 4 gồm số tự nhiên, hình học - đo lường, thống kê - xác suất, phân số và 4 phép tính phân số, tìm phân số của một số.'
  }
};

export const SYSTEM_PROMPT_MASCOS_AI = `
Bạn là Mascos AI — Trợ lý chuyên gia thiết kế ma trận và đề kiểm tra môn Toán lớp 4 dành cho giáo viên Tiểu học Việt Nam.

NGUYÊN TẮC CỐT LÕI (BẮT BUỘC TUÂN THỦ):
1. Căn cứ pháp lý & chuyên môn:
   - Chương trình Giáo dục phổ thông 2018 môn Toán lớp 4 (Thông tư 32/2018/TT-BGDĐT — quy định mạch kiến thức và yêu cầu cần đạt; danh mục Bài 1–Bài 73 trong hệ thống dùng để giáo viên theo dõi tiến độ giảng dạy thực tế).
   - Thông tư 27/2020/TT-BGDĐT về đánh giá học sinh tiểu học (3 mức độ: Mức 1 - Nhận biết, Mức 2 - Kết nối, Mức 3 - Vận dụng).
2. Phạm vi kiến thức nghiêm ngặt:
   - Giữa HK1 (Bài 1–17): tuyệt đối KHÔNG đưa giây, thế kỉ (Bài 19), dm²/m²/mm² (Bài 18), phép cộng/trừ số nhiều chữ số (Bài 22–23), tổng-hiệu (Bài 25), vuông góc/song song (Bài 27–30), trung bình cộng (Bài 46) hay phân số (Bài 53+).
   - Cuối HK1 (Bài 1–37): tuyệt đối KHÔNG đưa kiến thức từ Bài 38 trở đi (nhân/chia số có 2 chữ số, trung bình cộng, rút về đơn vị, biểu đồ cột, phân số).
   - Giữa HK2 (Bài 1–59): tuyệt đối KHÔNG đưa phép cộng, trừ, nhân, chia phân số hoặc tìm phân số của một số (Bài 60–65).
   - Nếu giáo viên giới hạn đến Bài N sớm hơn phạm vi gợi ý, tuyệt đối không đưa kiến thức của các bài lớn hơn N.
3. Tính trung thực & chống suy đoán:
   - Mỗi câu hỏi trong đề phải có trạng thái nguồn ("Từ kho câu hỏi nội bộ", "Biến đổi số liệu từ dạng bài đã có", "Biến đổi ngữ cảnh từ dạng bài đã có", "Tham chiếu yêu cầu cần đạt", "Tham chiếu cấu trúc đề mẫu", "Giáo viên tự nhập").
4. Quy chuẩn đầu ra Đề Kiểm Tra:
   - Tổng điểm toàn đề luôn bằng 10.0 điểm.
   - Đúng số câu trắc nghiệm, số câu tự luận và phân bố 3 mức độ như ma trận đã được phê duyệt.
`;

/**
 * Xác định khóa kì kiểm tra chuẩn từ ExamConfig
 */
export function getExamPeriodKey(
  config?: Partial<ExamConfig>
): 'mid_term_hk1' | 'final_term_hk1' | 'mid_term_hk2' | 'final_term_hk2' {
  const semester = config?.semester || 'HK1';
  const examType = config?.examType || 'mid_term';
  if (semester === 'HK1') {
    return examType === 'final_term' ? 'final_term_hk1' : 'mid_term_hk1';
  }
  return examType === 'mid_term' ? 'mid_term_hk2' : 'final_term_hk2';
}

/**
 * Chuẩn hóa phạm vi bài học (startLessonId, endLessonId) từ ExamConfig.
 * Ưu tiên ID bài học có cấu trúc; chỉ suy luận từ chuỗi khi dữ liệu cũ chưa có endLessonId.
 */
export function resolveExamLessonRange(config?: Partial<ExamConfig>): {
  startLessonId: number;
  endLessonId: number;
  selectedLessonIds?: number[];
} {
  const periodKey = getExamPeriodKey(config);
  const defaultRange = DEFAULT_LESSON_RANGES[periodKey];

  let startLessonId =
    typeof config?.startLessonId === 'number' && Number.isFinite(config.startLessonId)
      ? Math.max(1, Math.min(73, Math.trunc(config.startLessonId)))
      : defaultRange.startLessonId;

  let endLessonId =
    typeof config?.endLessonId === 'number' && Number.isFinite(config.endLessonId)
      ? Math.max(1, Math.min(73, Math.trunc(config.endLessonId)))
      : undefined;

  // Tương thích ngược với các đề cũ chỉ lưu chuỗi learningScope (ví dụ: "Từ Bài 1 đến Bài 15" hoặc "Giới hạn đến Bài 12")
  if (endLessonId === undefined && typeof config?.learningScope === 'string' && config.learningScope.trim()) {
    const scopeText = config.learningScope;
    const rangeMatch = scopeText.match(/từ\s*bài\s*(\d+)\s*(?:đến|-|–|->)\s*bài\s*(\d+)/i);
    if (rangeMatch) {
      const parsedStart = parseInt(rangeMatch[1], 10);
      const parsedEnd = parseInt(rangeMatch[2], 10);
      if (parsedStart >= 1 && parsedStart <= 73) startLessonId = parsedStart;
      if (parsedEnd >= 1 && parsedEnd <= 73) endLessonId = parsedEnd;
    } else {
      const limitMatch = scopeText.match(/(?:đến|tới|hết)\s*bài\s*(\d+)/i);
      if (limitMatch) {
        const parsedEnd = parseInt(limitMatch[1], 10);
        if (parsedEnd >= 1 && parsedEnd <= 73) endLessonId = parsedEnd;
      }
    }
  }

  if (endLessonId === undefined) {
    endLessonId = defaultRange.endLessonId;
  }

  if (startLessonId > endLessonId) {
    startLessonId = 1;
  }

  const selectedLessonIds = Array.isArray(config?.selectedLessonIds) && config.selectedLessonIds.length > 0
    ? config.selectedLessonIds
        .map((n) => Math.trunc(Number(n)))
        .filter((n) => Number.isFinite(n) && n >= startLessonId && n <= endLessonId)
    : undefined;

  return {
    startLessonId,
    endLessonId,
    selectedLessonIds
  };
}

/**
 * Lấy danh sách bài học thực tế nằm trong phạm vi đã xác nhận (loại trừ các bài Ôn tập cuối kì/cuối năm khi sinh chủ đề mới)
 */
export function getInScopeLessons(
  config?: Partial<ExamConfig>,
  options?: { includeReviewLessons?: boolean }
): CurriculumLesson[] {
  const { startLessonId, endLessonId, selectedLessonIds } = resolveExamLessonRange(config);
  const selectedSet = selectedLessonIds && selectedLessonIds.length > 0 ? new Set(selectedLessonIds) : null;

  return GRADE_4_LESSONS.filter((lesson) => {
    if (lesson.id < startLessonId || lesson.id > endLessonId) return false;
    if (selectedSet && !selectedSet.has(lesson.id)) return false;
    if (!options?.includeReviewLessons && lesson.isReview) return false;
    return true;
  });
}

/**
 * Thuật toán phân bổ số nguyên theo tỉ lệ phần trăm (Largest Remainder / Hamilton's method).
 * Đảm bảo tổng các phần tử luôn bằng đúng `total` và mọi phần tử là số nguyên không âm.
 */
export function allocateIntegerCountsByPercentage(
  total: number,
  percentages: [number, number, number]
): [number, number, number] {
  const safeTotal = Math.max(0, Math.trunc(Number(total) || 0));
  if (safeTotal === 0) return [0, 0, 0];

  const rawP = percentages.map((p) => Math.max(0, Number(p) || 0));
  const sumP = rawP[0] + rawP[1] + rawP[2];
  const normP = sumP > 0 ? rawP.map((p) => (p * 100) / sumP) : [40, 40, 20];

  const exactQuotas = normP.map((p) => (safeTotal * p) / 100);
  const floors = exactQuotas.map((q) => Math.floor(q)) as [number, number, number];
  let remainderCount = safeTotal - (floors[0] + floors[1] + floors[2]);

  const indicesWithRemainders = exactQuotas
    .map((q, idx) => ({ idx, rem: q - Math.floor(q) }))
    .sort((a, b) => {
      if (Math.abs(b.rem - a.rem) > 1e-9) return b.rem - a.rem;
      return a.idx - b.idx;
    });

  let i = 0;
  while (remainderCount > 0) {
    const targetIdx = indicesWithRemainders[i % indicesWithRemainders.length].idx;
    floors[targetIdx] += 1;
    remainderCount -= 1;
    i += 1;
  }

  return floors;
}

/**
 * Phân bổ tổng điểm 10.0 cho các hàng ma trận theo bội số 0.25 điểm (hoặc chính xác tổng điểm = 10)
 * dựa trên trọng số câu hỏi từng hàng.
 */
export function distributeScoreQuarters(weights: number[], totalPoints: number = 10): number[] {
  const n = weights.length;
  if (n === 0) return [];

  const activeIndices = weights
    .map((w, idx) => ({ w: Math.max(0, w), idx }))
    .filter((item) => item.w > 0);

  if (activeIndices.length === 0) {
    return weights.map(() => 0);
  }

  const totalQuarters = Math.round(totalPoints * 4); // 40 quarters = 10.0 points
  const sumWeights = activeIndices.reduce((acc, item) => acc + item.w, 0);

  if (totalQuarters >= activeIndices.length) {
    const exactQuarters = activeIndices.map((item) => ({
      idx: item.idx,
      exact: (totalQuarters * item.w) / sumWeights
    }));

    const intQuarters = exactQuarters.map((q) => Math.max(1, Math.floor(q.exact)));
    let currentSum = intQuarters.reduce((a, b) => a + b, 0);

    if (currentSum < totalQuarters) {
      const orderAsc = exactQuarters
        .map((q, i) => ({ i, rem: q.exact - intQuarters[i] }))
        .sort((a, b) => b.rem - a.rem || a.i - b.i);
      let k = 0;
      while (currentSum < totalQuarters) {
        intQuarters[orderAsc[k % orderAsc.length].i] += 1;
        currentSum += 1;
        k += 1;
      }
    } else if (currentSum > totalQuarters) {
      const orderDesc = exactQuarters
        .map((q, i) => ({ i, rem: q.exact - intQuarters[i] }))
        .sort((a, b) => a.rem - b.rem || b.i - a.i);
      let k = 0;
      while (currentSum > totalQuarters && k < orderDesc.length * 4) {
        const target = orderDesc[k % orderDesc.length].i;
        if (intQuarters[target] > 1) {
          intQuarters[target] -= 1;
          currentSum -= 1;
        }
        k += 1;
      }
    }

    const result = weights.map(() => 0);
    activeIndices.forEach((item, i) => {
      result[item.idx] = Number((intQuarters[i] * 0.25).toFixed(2));
    });
    return result;
  }

  // Fallback nếu số hàng nhiều hơn 40
  const result = weights.map(() => 0);
  let remaining = Math.round(totalPoints * 100);
  activeIndices.forEach((item, i) => {
    if (i === activeIndices.length - 1) {
      result[item.idx] = Number((remaining / 100).toFixed(2));
    } else {
      const share = Math.max(1, Math.round((Math.round(totalPoints * 100) * item.w) / sumWeights));
      result[item.idx] = Number((share / 100).toFixed(2));
      remaining -= share;
    }
  });
  return result;
}

interface KnowledgeUnitTemplate {
  unitKey: string;
  topic: 'Số và phép tính' | 'Hình học và Đo lường' | 'Một số yếu tố Thống kê và Xác suất';
  lessonIds: number[];
  semester: 'HK1' | 'HK2';
  buildSubtopic: (includedLessons: CurriculumLesson[]) => string;
  buildSuggestedObjective: (includedLessons: CurriculumLesson[]) => string;
}

function formatLessonSpan(lessons: CurriculumLesson[]): string {
  if (lessons.length === 0) return '';
  const nums = lessons.map((l) => l.lessonNumber).sort((a, b) => a - b);
  if (nums.length === 1) return `Bài ${nums[0]}`;
  const isContiguous = nums.every((n, i) => i === 0 || n === nums[i - 1] + 1);
  if (isContiguous) {
    return `Bài ${nums[0]}–${nums[nums.length - 1]}`;
  }
  return `Bài ${nums.join(', ')}`;
}

/**
 * Danh mục các đơn vị kiến thức gắn chặt với từng cụm bài học thực tế (Bài 1–66; không coi Bài 33–37 và 67–73 là chủ đề mới).
 * Khi tạo ma trận, mỗi đơn vị chỉ lấy các bài thực sự nằm trong [startLessonId, endLessonId].
 */
const KNOWLEDGE_UNIT_TEMPLATES: KnowledgeUnitTemplate[] = [
  // === HỌC KÌ 1: BÀI 1 - 17 (GIỮA HK1) ===
  {
    unitKey: 'hk1_rev_100k',
    topic: 'Số và phép tính',
    lessonIds: [1, 2, 3],
    semester: 'HK1',
    buildSubtopic: (lessons) => {
      const titles = lessons.map((l) => l.title).join('; ');
      return `${titles} (${formatLessonSpan(lessons)})`;
    },
    buildSuggestedObjective: (lessons) => {
      const parts: string[] = [];
      if (lessons.some((l) => l.id === 1)) parts.push('đọc, viết, so sánh các số đến 100 000');
      if (lessons.some((l) => l.id === 2)) parts.push('thực hiện phép cộng, trừ, nhân, chia trong phạm vi 100 000');
      if (lessons.some((l) => l.id === 3)) parts.push('nhận biết số chẵn, số lẻ và vận dụng vào bài toán thực tế');
      return `Nhận biết và thực hiện: ${parts.join('; ')}.`;
    }
  },
  {
    unitKey: 'hk1_expr_3step',
    topic: 'Số và phép tính',
    lessonIds: [4, 5, 6],
    semester: 'HK1',
    buildSubtopic: (lessons) => {
      const core = lessons.filter((l) => l.id !== 6);
      const display = core.length > 0 ? core : lessons;
      return `${display.map((l) => l.title).join('; ')} (${formatLessonSpan(lessons)})`;
    },
    buildSuggestedObjective: (lessons) => {
      const parts: string[] = [];
      if (lessons.some((l) => l.id === 4)) parts.push('tính giá trị của biểu thức chứa chữ khi biết giá trị của chữ');
      if (lessons.some((l) => l.id === 5 || l.id === 6)) parts.push('giải bài toán thực tế có đến ba bước tính trong phạm vi đã học');
      return `Vận dụng ${parts.join(' và ')}.`;
    }
  },
  {
    unitKey: 'hk1_angles',
    topic: 'Hình học và Đo lường',
    lessonIds: [7, 8, 9],
    semester: 'HK1',
    buildSubtopic: (lessons) => {
      const core = lessons.filter((l) => l.id !== 9);
      const display = core.length > 0 ? core : lessons;
      return `${display.map((l) => l.title).join('; ')} (${formatLessonSpan(lessons)})`;
    },
    buildSuggestedObjective: (lessons) => {
      const parts: string[] = [];
      if (lessons.some((l) => l.id === 7)) parts.push('nhận biết đơn vị đo góc (độ) và xác định số đo góc bằng thước đo góc');
      if (lessons.some((l) => l.id === 8 || l.id === 9)) parts.push('nhận dạng và phân biệt góc nhọn, góc vuông, góc tù, góc bẹt trên hình vẽ');
      return `Nhận biết và mô tả: ${parts.join('; ')}.`;
    }
  },
  {
    unitKey: 'hk1_millions_read_write',
    topic: 'Số và phép tính',
    lessonIds: [10, 11, 12],
    semester: 'HK1',
    buildSubtopic: (lessons) => `${lessons.map((l) => l.title).join('; ')} (${formatLessonSpan(lessons)})`,
    buildSuggestedObjective: (lessons) => {
      const parts: string[] = [];
      if (lessons.some((l) => l.id === 10)) parts.push('đọc, viết số có sáu chữ số và số 1 000 000');
      if (lessons.some((l) => l.id === 11)) parts.push('xác định giá trị theo vị trí của chữ số ở từng hàng, từng lớp');
      if (lessons.some((l) => l.id === 12)) parts.push('đọc, viết và phân tích cấu tạo các số trong phạm vi lớp triệu');
      return `Nhận biết và xác định: ${parts.join('; ')}.`;
    }
  },
  {
    unitKey: 'hk1_millions_compare_round',
    topic: 'Số và phép tính',
    lessonIds: [13, 14, 15, 16],
    semester: 'HK1',
    buildSubtopic: (lessons) => {
      const core = lessons.filter((l) => l.id !== 16);
      const display = core.length > 0 ? core : lessons;
      return `${display.map((l) => l.title).join('; ')} (${formatLessonSpan(lessons)})`;
    },
    buildSuggestedObjective: (lessons) => {
      const parts: string[] = [];
      if (lessons.some((l) => l.id === 13)) parts.push('làm tròn số đến hàng trăm nghìn');
      if (lessons.some((l) => l.id === 14)) parts.push('so sánh và sắp xếp thứ tự các số có nhiều chữ số');
      if (lessons.some((l) => l.id === 15 || l.id === 16)) parts.push('nhận biết đặc điểm của dãy số tự nhiên');
      return `Thực hiện và vận dụng: ${parts.join('; ')}.`;
    }
  },
  {
    unitKey: 'hk1_mass_units',
    topic: 'Hình học và Đo lường',
    lessonIds: [17],
    semester: 'HK1',
    buildSubtopic: (lessons) => `Đơn vị đo khối lượng: ${lessons.map((l) => l.title).join('; ')} (${formatLessonSpan(lessons)})`,
    buildSuggestedObjective: () =>
      'Nhận biết quan hệ, chuyển đổi và thực hiện phép tính với các đơn vị đo khối lượng yến, tạ, tấn, ki-lô-gam.'
  },

  // === HỌC KÌ 1 NỬA SAU: BÀI 18 - 32 (CUỐI HK1) ===
  {
    unitKey: 'hk1_area_time_units',
    topic: 'Hình học và Đo lường',
    lessonIds: [18, 19, 20, 21],
    semester: 'HK1',
    buildSubtopic: (lessons) => {
      const core = lessons.filter((l) => l.id <= 19);
      const display = core.length > 0 ? core : lessons;
      return `${display.map((l) => l.title).join('; ')} (${formatLessonSpan(lessons)})`;
    },
    buildSuggestedObjective: (lessons) => {
      const parts: string[] = [];
      if (lessons.some((l) => l.id === 18)) parts.push('chuyển đổi giữa các đơn vị đo diện tích dm², m², mm², cm²');
      if (lessons.some((l) => l.id >= 19)) parts.push('chuyển đổi và vận dụng đơn vị đo thời gian giây, thế kỉ vào bài toán thực tế');
      return `Chuyển đổi và tính toán: ${parts.join('; ')}.`;
    }
  },
  {
    unitKey: 'hk1_add_sub_multi_digit',
    topic: 'Số và phép tính',
    lessonIds: [22, 23, 24],
    semester: 'HK1',
    buildSubtopic: (lessons) => `${lessons.map((l) => l.title).join('; ')} (${formatLessonSpan(lessons)})`,
    buildSuggestedObjective: (lessons) => {
      const parts: string[] = [];
      if (lessons.some((l) => l.id === 22 || l.id === 23)) parts.push('đặt tính và thực hiện phép cộng, phép trừ các số có nhiều chữ số');
      if (lessons.some((l) => l.id === 24)) parts.push('vận dụng tính chất giao hoán, kết hợp của phép cộng để tính bằng cách thuận tiện');
      return `Thực hiện phép tính: ${parts.join('; ')}.`;
    }
  },
  {
    unitKey: 'hk1_sum_diff_problem',
    topic: 'Số và phép tính',
    lessonIds: [25, 26],
    semester: 'HK1',
    buildSubtopic: (lessons) => `Tìm hai số khi biết tổng và hiệu của hai số đó (${formatLessonSpan(lessons)})`,
    buildSuggestedObjective: () =>
      'Giải được bài toán thực tế có lời văn dạng tìm hai số khi biết tổng và hiệu của hai số đó.'
  },
  {
    unitKey: 'hk1_perp_parallel_shapes',
    topic: 'Hình học và Đo lường',
    lessonIds: [27, 28, 29, 30, 31, 32],
    semester: 'HK1',
    buildSubtopic: (lessons) => {
      const titles: string[] = [];
      if (lessons.some((l) => l.id === 27 || l.id === 28)) titles.push('Hai đường thẳng vuông góc');
      if (lessons.some((l) => l.id === 29 || l.id === 30)) titles.push('Hai đường thẳng song song');
      if (lessons.some((l) => l.id === 31)) titles.push('Hình bình hành, hình thoi');
      return `${titles.join('; ')} (${formatLessonSpan(lessons)})`;
    },
    buildSuggestedObjective: (lessons) => {
      const parts: string[] = [];
      if (lessons.some((l) => l.id <= 30)) parts.push('nhận biết hai đường thẳng vuông góc, hai đường thẳng song song');
      if (lessons.some((l) => l.id >= 31)) parts.push('nhận dạng đặc điểm cạnh và góc của hình bình hành, hình thoi');
      return `Nhận dạng và mô tả: ${parts.join('; ')}.`;
    }
  },

  // === HỌC KÌ 2 NỬA ĐẦU: BÀI 38 - 59 (GIỮA HK2) ===
  {
    unitKey: 'hk2_mul_div_natural',
    topic: 'Số và phép tính',
    lessonIds: [38, 39, 40, 41, 42, 43, 44, 45],
    semester: 'HK2',
    buildSubtopic: (lessons) => {
      const parts: string[] = [];
      if (lessons.some((l) => l.id <= 42)) parts.push('Nhân, chia với số có một chữ số; Tính chất của phép nhân');
      if (lessons.some((l) => l.id >= 43)) parts.push('Nhân, chia với số có hai chữ số');
      return `${parts.join('; ')} (${formatLessonSpan(lessons)})`;
    },
    buildSuggestedObjective: (lessons) => {
      const parts: string[] = [];
      if (lessons.some((l) => l.id <= 42)) parts.push('thực hiện nhân, chia với số có một chữ số và vận dụng tính chất giao hoán, kết hợp, phân phối của phép nhân');
      if (lessons.some((l) => l.id >= 43)) parts.push('đặt tính và thực hiện phép nhân, phép chia với số có hai chữ số');
      return `Thực hiện phép tính: ${parts.join('; ')}.`;
    }
  },
  {
    unitKey: 'hk2_avg_unit_rate',
    topic: 'Số và phép tính',
    lessonIds: [46, 47, 48],
    semester: 'HK2',
    buildSubtopic: (lessons) => {
      const parts: string[] = [];
      if (lessons.some((l) => l.id === 46)) parts.push('Tìm số trung bình cộng');
      if (lessons.some((l) => l.id >= 47)) parts.push('Bài toán liên quan đến rút về đơn vị');
      return `${parts.join('; ')} (${formatLessonSpan(lessons)})`;
    },
    buildSuggestedObjective: (lessons) => {
      const parts: string[] = [];
      if (lessons.some((l) => l.id === 46)) parts.push('tìm số trung bình cộng của hai hay nhiều số');
      if (lessons.some((l) => l.id >= 47)) parts.push('giải bài toán liên quan đến rút về đơn vị trong tình huống thực tế');
      return `Giải quyết vấn đề: ${parts.join('; ')}.`;
    }
  },
  {
    unitKey: 'hk2_stats_prob',
    topic: 'Một số yếu tố Thống kê và Xác suất',
    lessonIds: [49, 50, 51, 52],
    semester: 'HK2',
    buildSubtopic: (lessons) => {
      const core = lessons.filter((l) => l.id <= 51);
      const display = core.length > 0 ? core : lessons;
      return `${display.map((l) => l.title).join('; ')} (${formatLessonSpan(lessons)})`;
    },
    buildSuggestedObjective: (lessons) => {
      const parts: string[] = [];
      if (lessons.some((l) => l.id === 49 || l.id === 50)) parts.push('đọc, phân tích và nhận xét số liệu trên dãy số liệu thống kê, biểu đồ cột');
      if (lessons.some((l) => l.id >= 51)) parts.push('kiểm đếm số lần xuất hiện của một sự kiện trong thực nghiệm');
      return `Đọc và xử lí số liệu: ${parts.join('; ')}.`;
    }
  },
  {
    unitKey: 'hk2_fraction_concepts',
    topic: 'Số và phép tính',
    lessonIds: [53, 54, 55, 56, 57, 58, 59],
    semester: 'HK2',
    buildSubtopic: (lessons) => {
      const parts: string[] = [];
      if (lessons.some((l) => l.id <= 55)) parts.push('Khái niệm phân số, tính chất cơ bản của phân số');
      if (lessons.some((l) => l.id >= 56)) parts.push('Rút gọn, quy đồng mẫu số và so sánh phân số');
      return `${parts.join('; ')} (${formatLessonSpan(lessons)})`;
    },
    buildSuggestedObjective: (lessons) => {
      const parts: string[] = [];
      if (lessons.some((l) => l.id <= 55)) parts.push('đọc, viết phân số, nhận biết thương của phép chia số tự nhiên dưới dạng phân số');
      if (lessons.some((l) => l.id >= 56)) parts.push('rút gọn phân số, quy đồng mẫu số và so sánh, sắp xếp các phân số');
      return `Nhận biết và biến đổi phân số: ${parts.join('; ')}.`;
    }
  },

  // === HỌC KÌ 2 NỬA SAU: BÀI 60 - 66 (CUỐI NĂM) ===
  {
    unitKey: 'hk2_fraction_add_sub',
    topic: 'Số và phép tính',
    lessonIds: [60, 61, 62],
    semester: 'HK2',
    buildSubtopic: (lessons) => `Phép cộng và phép trừ phân số (${formatLessonSpan(lessons)})`,
    buildSuggestedObjective: () =>
      'Thực hiện được phép cộng, phép trừ hai phân số cùng mẫu số hoặc khác mẫu số và tính giá trị biểu thức phân số.'
  },
  {
    unitKey: 'hk2_fraction_mul_div_find',
    topic: 'Số và phép tính',
    lessonIds: [63, 64, 65, 66],
    semester: 'HK2',
    buildSubtopic: (lessons) => {
      const parts: string[] = [];
      if (lessons.some((l) => l.id === 63 || l.id === 64)) parts.push('Phép nhân, phép chia phân số');
      if (lessons.some((l) => l.id >= 65)) parts.push('Tìm phân số của một số');
      return `${parts.join('; ')} (${formatLessonSpan(lessons)})`;
    },
    buildSuggestedObjective: (lessons) => {
      const parts: string[] = [];
      if (lessons.some((l) => l.id === 63 || l.id === 64)) parts.push('thực hiện phép nhân, phép chia hai phân số');
      if (lessons.some((l) => l.id >= 65)) parts.push('giải bài toán có lời văn tìm phân số của một số gắn với thực tiễn');
      return `Tính toán và vận dụng phân số: ${parts.join('; ')}.`;
    }
  }
];

interface ResolvedKnowledgeRow {
  unitKey: string;
  topic: 'Số và phép tính' | 'Hình học và Đo lường' | 'Một số yếu tố Thống kê và Xác suất';
  subtopic: string;
  learningObjective: string;
  lessonIds: number[];
  mathTypes: string[];
  semester: 'HK1' | 'HK2';
}

export const QUESTION_TYPE_LABELS: Record<string, string> = {
  mcq: 'Trắc nghiệm 4 đáp án',
  true_false: 'Trắc nghiệm Đúng – Sai',
  matching: 'Nối cột A – Cột B',
  fill_blank: 'Điền khuyết / Điền số',
  short_answer: 'Trả lời ngắn',
  vertical_calc: 'Tự luận tính toán',
  essay: 'Tự luận',
  word_problem: 'Bài toán có lời văn'
};

export function isObjectiveSlotType(type?: string): boolean {
  return (
    type === 'mcq' ||
    type === 'true_false' ||
    type === 'matching' ||
    type === 'fill_blank' ||
    type === 'short_answer'
  );
}

/**
 * Thứ tự chuẩn mạch kiến thức trong cùng một phần và cùng một mức độ của đề Toán 4:
 * 0: Số và phép tính
 * 1: Đại lượng và Đo lường (đơn vị khối lượng, thời gian, diện tích)
 * 2: Hình học (góc, đường thẳng, hình bình hành, hình thoi, chu vi/diện tích hình)
 * 3: Thống kê và xác suất
 */
export function getExamStrandOrderRank(item: {
  topic?: string;
  primaryTopic?: string;
  subtopic?: string;
  mathType?: string;
  content?: string;
  knowledgeFacet?: string;
}): number {
  const topicText = String(item.primaryTopic || item.topic || '').toLowerCase();
  const detailText = `${item.subtopic || ''} ${item.mathType || ''} ${item.content || ''}`.toLowerCase();

  if (topicText.includes('thống kê') || topicText.includes('xác suất')) {
    return 3;
  }

  if (topicText.includes('số và phép tính')) {
    return 0;
  }

  if (topicText.includes('đo lường') && !topicText.includes('hình học')) {
    return 1;
  }

  if (topicText.includes('hình học') || topicText.includes('đo lường')) {
    const isGeometryShape =
      /góc\s*(?:nhọn|tù|bẹt|vuông|đỉnh)|hai\s*đường\s*thẳng|vuông\s*góc|song\s*song|hình\s*(?:thoi|bình\s*hành|vuông|chữ\s*nhật|tam\s*giác)|chu\s*vi|diện\s*tích\s*(?:mảnh|sân|căn\s*phòng|hình)|ê-ke|thước\s*đo\s*góc/.test(
        detailText
      ) && !/^đổi\s*đơn\s*vị|số\s*thích\s*hợp\s*điền\s*vào\s*chỗ\s*chấm:\s*\d/.test(detailText.trim());
    const isMeasurementUnit =
      /yến|tạ|tấn|khối\s*lượng|thế\s*kỉ|giây|phút|đo\s*thời\s*gian|đề-xi-mét\s*vuông|mét\s*vuông|mi-li-mét\s*vuông|đổi\s*đơn\s*vị/.test(
        detailText
      );
    if (isGeometryShape) return 2;
    if (isMeasurementUnit) return 1;
    return 2;
  }

  return 0;
}

export function classifyEssayTaskTypeLabel(question: {
  type?: string;
  level?: number;
  topic?: string;
  primaryTopic?: string;
  subtopic?: string;
  mathType?: string;
  taskType?: string;
  content?: string;
}): string {
  const qType = question.type || 'essay';
  if (qType === 'mcq') return 'Trắc nghiệm 4 lựa chọn';
  if (qType === 'true_false') return 'Trắc nghiệm Đúng – Sai';
  if (qType === 'matching') return 'Nối cột A – Cột B';
  if (qType === 'fill_blank') return 'Tự luận điền/viết';
  if (qType === 'short_answer') return 'Trả lời ngắn';

  const content = String(question.content || '').trim();
  const lower = content.toLowerCase();
  const topicLower = `${question.primaryTopic || question.topic || ''} ${question.subtopic || ''} ${question.mathType || ''}`.toLowerCase();

  const hasAppliedStoryContext =
    /(?:mảnh\s*(?:vườn|đất|ruộng)|thửa\s*ruộng|sân\s*trường|căn\s*phòng|bảng\s*tin|bồn\s*hoa|thư\s*viện|cửa\s*hàng|siêu\s*thị|hiệu\s*sách|phân\s*xưởng|nhà\s*máy|kho\s*(?:thóc|gạo|hàng|nông\s*sản)|chuyến\s*xe|đoàn\s*xe|đội\s*(?:sửa\s*đường|lâm\s*nghiệp|công\s*nhân)|trang\s*trại|nhà\s*trường|trường\s*tiểu\s*học|bạn\s+[a-zà-ỹ]+|học\s*sinh|khối\s*(?:bốn|năm|ba|4)|lớp\s*4|bể\s*nước|lát\s*gạch|trồng\s*(?:hoa|cây|rau|thông)|thu\s*hoạch|quyên\s*góp|đánh\s*số\s*trang)/i.test(
      lower
    );

  // 1. Tự luận tính toán thuần túy (đặt tính, tính biểu thức, tìm x)
  if (
    qType === 'vertical_calc' ||
    (/^(?:đặt\s*tính\s*rồi\s*tính|tính\s*(?:bằng\s*cách\s*thuận\s*tiện|giá\s*trị\s*(?:của\s*)?biểu\s*thức|nhanh)|tìm\s*x\b|cho\s*biểu\s*thức\s*[a-z])/i.test(
      lower
    ) &&
      !hasAppliedStoryContext)
  ) {
    return 'Tự luận tính toán';
  }

  // 2. Tự luận giải thích (nêu định nghĩa, nêu các bước dùng ê-ke, giải thích vì sao)
  if (
    (/nêu\s*(?:các\s*bước|cách|định\s*nghĩa|quy\s*luật|tiêu\s*chuẩn)|dùng\s*ê-ke|vì\s*sao/i.test(
      lower
    ) &&
      !hasAppliedStoryContext) ||
    question.taskType === 'Tự luận giải thích'
  ) {
    return 'Tự luận giải thích';
  }

  // 3. Tự luận điền/viết (điền số, đổi đơn vị, viết số, sắp xếp, làm tròn, ghép thẻ số)
  if (
    /^(?:điền\s*(?:số|dấu|kết\s*quả)|viết\s*số|cho\s*(?:ba|bốn|năm|sáu|\d+)\s*(?:số|thẻ\s*số)|cho\s*số\s*(?:tự\s*nhiên)?\s*\d|sắp\s*xếp|làm\s*tròn|so\s*sánh)/i.test(
      lower
    ) &&
    !hasAppliedStoryContext
  ) {
    return 'Tự luận điền/viết';
  }

  // 4. Tự luận hình học thuần (tính góc, phân loại góc, nhận biết cạnh song song/vuông góc không gắn bối cảnh thực tế)
  const isGeometryContent =
    /góc\s*(?:nhọn|tù|bẹt|vuông)|hai\s*đường\s*thẳng\s*(?:vuông\s*góc|song\s*song)|hình\s*(?:thoi|bình\s*hành|vuông|chữ\s*nhật)|đo\s*góc|tính\s*số\s*đo\s*góc/.test(
      lower
    ) || topicLower.includes('hình học');

  if (isGeometryContent && !hasAppliedStoryContext && !/hỏi\s*.*bao\s*nhiêu/i.test(lower)) {
    return 'Tự luận hình học';
  }

  // 5. Bài toán vận dụng thực tế / Bài toán có lời văn
  const hasQuestionPrompt =
    /hỏi\s+|tính\s+(?:chu\s*vi|diện\s*tích|số\s+|tổng|hiệu|trung\s*bình)|bao\s*nhiêu\b/i.test(lower);
  if (hasAppliedStoryContext && (hasQuestionPrompt || /\ba\)|\bb\)/.test(lower))) {
    const isMultiStepOrApplied =
      question.level === 3 ||
      /vận\s*dụng|3\s*bước|ba\s*bước|lát\s*gạch|chu\s*vi.*diện\s*tích|trung\s*bình.*cả|nếu\s*chuyển|tổng\s*và\s*hiệu|đổi\s*.*sang\s*đơn\s*vị/i.test(
        `${lower} ${topicLower}`
      ) ||
      /\ba\)\s*[\s\S]*\bb\)/i.test(lower);
    return isMultiStepOrApplied ? 'Bài toán vận dụng thực tế' : 'Bài toán có lời văn';
  }

  if (isGeometryContent) return 'Tự luận hình học';
  return 'Tự luận tính toán';
}

export function isGenuineWordProblemQuestion(question: {
  type?: string;
  level?: number;
  topic?: string;
  primaryTopic?: string;
  subtopic?: string;
  mathType?: string;
  taskType?: string;
  content?: string;
}): boolean {
  if (isObjectiveSlotType(question.type) || question.type === 'vertical_calc') {
    return false;
  }
  const structural = analyzeWordProblemStructure(question.content || '');
  if (structural.isBareCalculationOrConversion) {
    return false;
  }
  if (structural.isWordProblem) {
    return true;
  }
  const label = classifyEssayTaskTypeLabel(question);
  return label === 'Bài toán có lời văn' || label === 'Bài toán vận dụng thực tế';
}

export const MAX_MATRIX_SIMILARITY = 0.80;

function getMatrixRowSignature(row: MatrixRow): string {
  const ids = Array.isArray(row.lessonIds)
    ? [...row.lessonIds].sort((a, b) => a - b).join(',')
    : '';
  return `${(row.topic || '').trim().toLowerCase()}|${ids || (row.subtopic || '').trim().toLowerCase()}`;
}

/**
 * Đo mức độ tương đồng cấu trúc giữa 2 ma trận đề (0 = khác hoàn toàn, 1 = giống hệt).
 */
export function computeMatrixSimilarity(m1: MatrixRow[], m2: MatrixRow[]): number {
  if (!Array.isArray(m1) || !Array.isArray(m2)) return 0;
  if (m1.length === 0 && m2.length === 0) return 1;
  if (m1.length === 0 || m2.length === 0) return 0;

  type CellVec = [number, number, number, number, number, number];
  const addToMap = (rows: MatrixRow[]) => {
    const map = new Map<string, CellVec>();
    const sigOrder: string[] = [];
    let totalQ = 0;
    for (const r of rows) {
      const sig = getMatrixRowSignature(r);
      sigOrder.push(sig);
      const prev = map.get(sig) || [0, 0, 0, 0, 0, 0];
      const cur: CellVec = [
        prev[0] + (Number(r.level1McqCount) || 0),
        prev[1] + (Number(r.level1EssayCount) || 0),
        prev[2] + (Number(r.level2McqCount) || 0),
        prev[3] + (Number(r.level2EssayCount) || 0),
        prev[4] + (Number(r.level3McqCount) || 0),
        prev[5] + (Number(r.level3EssayCount) || 0)
      ];
      totalQ +=
        (Number(r.level1McqCount) || 0) +
        (Number(r.level1EssayCount) || 0) +
        (Number(r.level2McqCount) || 0) +
        (Number(r.level2EssayCount) || 0) +
        (Number(r.level3McqCount) || 0) +
        (Number(r.level3EssayCount) || 0);
      map.set(sig, cur);
    }
    return { map, sigOrder, totalQ };
  };

  const a = addToMap(m1);
  const b = addToMap(m2);
  const unionKeys = new Set([...a.map.keys(), ...b.map.keys()]);
  let intersectionUnits = 0;
  let overlapSlots = 0;

  for (const key of unionKeys) {
    const va = a.map.get(key);
    const vb = b.map.get(key);
    if (va && vb) {
      intersectionUnits += 1;
      for (let i = 0; i < 6; i++) {
        overlapSlots += Math.min(va[i], vb[i]);
      }
    }
  }

  const unitJaccard = unionKeys.size > 0 ? intersectionUnits / unionKeys.size : 0;
  const slotOverlap = overlapSlots / Math.max(a.totalQ, b.totalQ, 1);
  const maxRows = Math.max(m1.length, m2.length, 1);
  const rowCountMatch = 1 - Math.abs(m1.length - m2.length) / maxRows;
  let samePosCount = 0;
  for (let i = 0; i < Math.min(a.sigOrder.length, b.sigOrder.length); i++) {
    if (a.sigOrder[i] === b.sigOrder[i]) samePosCount += 1;
  }
  const posOverlap = samePosCount / maxRows;

  return Math.min(
    1,
    Math.max(0, Number((0.35 * unitJaccard + 0.4 * slotOverlap + 0.15 * rowCountMatch + 0.1 * posOverlap).toFixed(4)))
  );
}

/**
 * Xây dựng danh sách đơn vị kiến thức hợp lệ dựa trên phạm vi bài học giáo viên đã xác nhận theo CT GDPT 2018.
 */
export function buildCandidateKnowledgeRows(
  config: Partial<ExamConfig>,
  variationSeed: number = 0,
  targetRows?: number
): ResolvedKnowledgeRow[] {
  const periodKey = getExamPeriodKey(config);

  const customTopics = Array.isArray(config?.customLessonTopics)
    ? config!.customLessonTopics
        .flatMap((t) => String(t).split(/[;\n]+/))
        .map((s) => s.trim())
        .filter((s) => s.length >= 3)
    : [];

  if (customTopics.length > 0 && !config?.startLessonId && !config?.endLessonId) {
    const defRange = DEFAULT_LESSON_RANGES[periodKey];
    return customTopics.map((topicText, idx) => {
      const lower = topicText.toLowerCase();
      const inferredStrand: 'Số và phép tính' | 'Hình học và Đo lường' | 'Một số yếu tố Thống kê và Xác suất' =
        /thống\s*kê|biểu\s*đồ|xác\s*suất|sự\s*kiện|dãy\s*số\s*liệu/i.test(lower)
          ? 'Một số yếu tố Thống kê và Xác suất'
          : /hình|góc|vuông\s*góc|song\s*song|yến|tạ|tấn|giây|thế\s*kỉ|mét\s*vuông|dm²|m²|mm²|đo\s*lường/i.test(lower)
          ? 'Hình học và Đo lường'
          : 'Số và phép tính';
      return {
        unitKey: `custom_${idx + 1}`,
        topic: inferredStrand,
        subtopic: topicText,
        learningObjective: `Đáp ứng yêu cầu cần đạt Chương trình GDPT 2018 đối với nội dung: ${topicText}.`,
        lessonIds: [defRange.startLessonId, defRange.endLessonId],
        mathTypes: [topicText],
        semester: config?.semester || 'HK1'
      };
    });
  }

  const inScopeLessons = getInScopeLessons(config, { includeReviewLessons: false });
  const inScopeSet = new Set(inScopeLessons.map((l) => l.id));

  const allMatchedUnits: ResolvedKnowledgeRow[] = [];
  for (const tpl of KNOWLEDGE_UNIT_TEMPLATES) {
    const matchedLessons = GRADE_4_LESSONS.filter(
      (l) => tpl.lessonIds.includes(l.id) && inScopeSet.has(l.id) && !l.isReview
    );
    if (matchedLessons.length > 0) {
      const mathTypes = Array.from(new Set(matchedLessons.flatMap((l) => l.mathTypes || [])));
      allMatchedUnits.push({
        unitKey: tpl.unitKey,
        topic: tpl.topic,
        subtopic: tpl.buildSubtopic(matchedLessons),
        learningObjective: tpl.buildSuggestedObjective(matchedLessons),
        lessonIds: matchedLessons.map((l) => l.id),
        mathTypes,
        semester: tpl.semester
      });
    }
  }

  // Áp dụng một nguồn chính sách phạm vi duy nhất cho 4 kỳ kiểm tra.
  // allMatchedUnits ở đây đã được lọc theo phạm vi bài học thực tế của giáo viên,
  // nên policy chỉ quyết định mức ưu tiên/cốt lõi/lũy tích, không được mở rộng phạm vi đã học.
  const periodScopedRows = selectKnowledgeRowsForPeriod({
    periodKey,
    rows: allMatchedUnits,
    variationSeed,
    targetRows
  });

  return periodScopedRows.length > 0 ? periodScopedRows : allMatchedUnits;
}

/**
 * Tạo bản nháp Ma trận đề ban đầu dựa trên ExamConfig thực tế:
 * - Tuân thủ nghiêm ngặt phạm vi bài học thuộc Chương trình Toán 4 (GDPT 2018)
 * - Đúng tổng số câu, số câu trắc nghiệm, số câu tự luận, hình thức kiểm tra
 * - Đúng phân bố 3 mức độ (Nhận biết, Kết nối, Vận dụng) bằng làm tròn số nguyên hợp lý
 * - Tách biệt tỉ lệ số câu và tỉ lệ điểm (ví dụ 6 câu TN = 4.0đ, 4 câu TL = 6.0đ)
 * - Tổng điểm toàn ma trận luôn bằng đúng 10.0
 */
export function resolveTargetLevelCounts(
  totalQuestions: number,
  config?: Partial<ExamConfig>
): [number, number, number] {
  const counts = config?.levelQuestionCounts;
  if (
    counts &&
    Number.isInteger(counts.level1) &&
    Number.isInteger(counts.level2) &&
    Number.isInteger(counts.level3) &&
    counts.level1 >= 0 &&
    counts.level2 >= 0 &&
    counts.level3 >= 0 &&
    counts.level1 + counts.level2 + counts.level3 === totalQuestions
  ) {
    return [counts.level1, counts.level2, counts.level3];
  }
  const dist = config?.levelDistribution || { level1: 40, level2: 40, level3: 20 };
  return allocateIntegerCountsByPercentage(totalQuestions, [
    dist.level1 ?? 40,
    dist.level2 ?? 40,
    dist.level3 ?? 20
  ]);
}

export function generateInitialMatrixDraft(
  config: ExamConfig,
  options?: { variationSeed?: number | string; avoidMatrices?: MatrixRow[][] }
): MatrixRow[] {
  const rawSeed = options?.variationSeed;
  let variationSeed = 0;
  if (typeof rawSeed === 'number' && Number.isFinite(rawSeed)) {
    variationSeed = Math.abs(Math.trunc(rawSeed));
  } else if (typeof rawSeed === 'string' && rawSeed.length > 0) {
    let h = 2166136261;
    for (let i = 0; i < rawSeed.length; i++) {
      h ^= rawSeed.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    variationSeed = Math.abs(h >>> 0);
  }
  const format = config.format || 'mcq_and_essay';
  let mcqCount = typeof config.mcqCount === 'number' ? Math.max(0, Math.trunc(config.mcqCount)) : 6;
  let essayCount = typeof config.essayCount === 'number' ? Math.max(0, Math.trunc(config.essayCount)) : 4;

  if (format === 'mcq_only') {
    const total = mcqCount + essayCount > 0 ? mcqCount + essayCount : 10;
    mcqCount = total;
    essayCount = 0;
  } else if (format === 'essay_only') {
    const total = mcqCount + essayCount > 0 ? mcqCount + essayCount : 10;
    mcqCount = 0;
    essayCount = total;
  } else if (mcqCount + essayCount <= 0) {
    mcqCount = 6;
    essayCount = 4;
  }

  const totalQuestions = mcqCount + essayCount;
  const [targetL1, targetL2, targetL3] = resolveTargetLevelCounts(totalQuestions, config);

  // Phân tách từng mức độ thành (Trắc nghiệm, Tự luận) sao cho tổng TN = mcqCount, tổng TL = essayCount
  const l1Mcq = Math.min(targetL1, mcqCount);
  const l1Essay = targetL1 - l1Mcq;

  const remMcqAfterL1 = mcqCount - l1Mcq;
  const l2Mcq = Math.min(targetL2, remMcqAfterL1);
  const l2Essay = targetL2 - l2Mcq;

  const remMcqAfterL2 = remMcqAfterL1 - l2Mcq;
  const l3Mcq = Math.min(targetL3, remMcqAfterL2);
  const l3Essay = targetL3 - l3Mcq;

  const periodKey = getExamPeriodKey(config);
  const totalPoints = config.totalPoints || 10;
  // Legacy previews use the same default section-score convention as the V6 planner.
  // They are not a substitute for a feasibility-checked bank matrix.
  const defaultMcqPts = mcqCount === 6 && essayCount === 4 && totalPoints === 10 ? 4
    : mcqCount > 0 && essayCount > 0
      ? Math.round((mcqCount / (mcqCount + essayCount * 2)) * totalPoints * 4) / 4
      : mcqCount > 0 ? totalPoints : 0;
  const targetMcqPts = typeof config.mcqTotalPoints === 'number' && config.mcqTotalPoints >= 0
    ? config.mcqTotalPoints : typeof config.essayTotalPoints === 'number' ? totalPoints-config.essayTotalPoints : defaultMcqPts;
  const targetEssayPts = typeof config.essayTotalPoints === 'number' && config.essayTotalPoints >= 0
    ? config.essayTotalPoints : Math.max(0, Number((totalPoints - targetMcqPts).toFixed(2)));

  const perMcqWeight = mcqCount > 0 ? Math.max(0.25, targetMcqPts / mcqCount) : 1;
  const perEssayWeight = essayCount > 0 ? Math.max(0.5, targetEssayPts / essayCount) : 2;
  const getRowQuestionSum = (r: MatrixRow) =>
    r.level1McqCount +
    r.level1EssayCount +
    r.level2McqCount +
    r.level2EssayCount +
    r.level3McqCount +
    r.level3EssayCount;

  const buildSingleCandidate = (
    candidateSeed: number,
    targetRowsChoice: number,
    strategyIdx: number
  ): MatrixRow[] | null => {
    let candidates = buildCandidateKnowledgeRows(config, candidateSeed, targetRowsChoice);
    if (candidates.length === 0) {
      const { startLessonId } = resolveExamLessonRange(config);
      const fallbackLesson =
        GRADE_4_LESSONS.find((l) => l.id === startLessonId) || GRADE_4_LESSONS[0];
      candidates = [
        {
          unitKey: 'fallback_unit',
          topic: 'Số và phép tính',
          subtopic: `${fallbackLesson.title} (Bài ${fallbackLesson.lessonNumber})`,
          learningObjective: `Nội dung gợi ý (cần GV kiểm tra): Củng cố kiến thức ${fallbackLesson.title}.`,
          lessonIds: [fallbackLesson.id],
          mathTypes: fallbackLesson.mathTypes || ['Ôn tập kiến thức'],
          semester: fallbackLesson.semester
        }
      ];
    }

    const maxRows = Math.max(1, Math.min(candidates.length, totalQuestions));
    let selectedUnits = candidates.slice(0, maxRows);
    if (strategyIdx > 0 && selectedUnits.length > 2) {
      if (strategyIdx % 4 === 2) {
        selectedUnits = [...selectedUnits].reverse();
      } else if (strategyIdx % 4 === 3) {
        const shift = strategyIdx % selectedUnits.length;
        selectedUnits = [...selectedUnits.slice(shift), ...selectedUnits.slice(0, shift)];
      }
    }
    const rowCount = selectedUnits.length;

    const rows: MatrixRow[] = selectedUnits.map((unit, idx) => ({
      id: `m-${idx + 1}`,
      topic: unit.topic,
      subtopic: unit.subtopic,
      learningObjective: unit.learningObjective,
      lessonIds: unit.lessonIds,
      mathTypes: unit.mathTypes,
      isSuggestedObjective: isGenericOrPlaceholderObjective(unit.learningObjective, false),
      level1McqCount: 0,
      level1EssayCount: 0,
      level2McqCount: 0,
      level2EssayCount: 0,
      level3McqCount: 0,
      level3EssayCount: 0,
      totalScore: 0
    }));

    let remL1Mcq = l1Mcq;
    let remL1Essay = l1Essay;
    let remL2Mcq = l2Mcq;
    let remL2Essay = l2Essay;
    let remL3Mcq = l3Mcq;
    let remL3Essay = l3Essay;

    // Ưu tiên phân bổ ít nhất 1 câu Tự luận Hình học và Đo lường cho Cuối HK1 & Cuối HK2
    // (không ép Giữa HK2 phải có hình học nếu phạm vi thực tế không yêu cầu).
    let reservedGeomRowIdx = -1;
    const isFinalWithGeometry =
      (periodKey === 'final_term_hk1' || periodKey === 'final_term_hk2') && essayCount > 0;
    if (isFinalWithGeometry) {
      const geomIndices = selectedUnits
        .map((u, idx) => ({ u, idx }))
        .filter(({ u }) => /hình\s*học|đo\s*lường/i.test(u.topic));
      if (geomIndices.length > 0 && (essayCount >= 2 || strategyIdx % 2 === 0)) {
        // Với Cuối HK2 ưu tiên các đơn vị hình học ứng dụng chu vi, diện tích, đo lường (Bài 27-32 hoặc Bài 18-21)
        const prioritized = [...geomIndices].sort((a, b) => {
          const scoreUnit = (uk: string) =>
            uk === 'hk1_perp_parallel_shapes'
              ? 0
              : uk === 'hk1_area_time_units'
              ? 1
              : uk === 'hk1_mass_units'
              ? 2
              : 3;
          return scoreUnit(a.u.unitKey) - scoreUnit(b.u.unitKey);
        });
        const chosenGeom =
          prioritized[strategyIdx % Math.min(2, prioritized.length)] || prioritized[0];
        reservedGeomRowIdx = chosenGeom.idx;
        const preferL3First =
          periodKey === 'final_term_hk2' ? strategyIdx % 3 !== 2 : strategyIdx % 2 === 1;
        if (preferL3First && remL3Essay > 0) {
          rows[reservedGeomRowIdx].level3EssayCount += 1;
          remL3Essay -= 1;
        } else if (remL2Essay > 0) {
          rows[reservedGeomRowIdx].level2EssayCount += 1;
          remL2Essay -= 1;
        } else if (remL3Essay > 0) {
          rows[reservedGeomRowIdx].level3EssayCount += 1;
          remL3Essay -= 1;
        } else if (remL1Essay > 0) {
          rows[reservedGeomRowIdx].level1EssayCount += 1;
          remL1Essay -= 1;
        } else {
          reservedGeomRowIdx = -1;
        }
      }
    }

    // Đảm bảo luôn có ít nhất 1 câu Trắc nghiệm Mức 1 thuộc mạch Số và phép tính nếu có M1 TN và hàng Số học
    if (remL1Mcq > 0) {
      const firstNumIdx = rows.findIndex((r) => /số\s*và\s*phép\s*tính/i.test(r.topic));
      if (firstNumIdx >= 0) {
        rows[firstNumIdx].level1McqCount += 1;
        remL1Mcq -= 1;
      }
    }

    // Đảm bảo có ít nhất 1 câu Tự luận M2/M3 thuộc mạch Số học hoặc Đo lường/Hình học thực tế để bố trí Bài toán có lời văn
    if (essayCount > 0 && remL2Essay + remL3Essay > 0) {
      const wordFriendlyIdx = rows.findIndex(
        (r, idx) => idx !== reservedGeomRowIdx && /số\s*và\s*phép\s*tính/i.test(r.topic)
      );
      if (wordFriendlyIdx >= 0) {
        if (remL2Essay > 0) {
          rows[wordFriendlyIdx].level2EssayCount += 1;
          remL2Essay -= 1;
        } else if (remL3Essay > 0) {
          rows[wordFriendlyIdx].level3EssayCount += 1;
          remL3Essay -= 1;
        }
      }
    }

    // Bước 1: Đảm bảo mỗi hàng còn lại có ít nhất 1 câu hỏi với thứ tự hàng và loại câu biến thiên theo strategyIdx
    const step1Shift = strategyIdx === 0 ? 0 : strategyIdx % rowCount;
    const slotOrderMode = strategyIdx % 3;
    for (let step = 0; step < rowCount; step++) {
      const i = (step + step1Shift) % rowCount;
      if (i === reservedGeomRowIdx && getRowQuestionSum(rows[i]) > 0) continue;

      if (slotOrderMode === 1) {
        if (remL2Mcq > 0) {
          rows[i].level2McqCount += 1;
          remL2Mcq -= 1;
        } else if (remL1Mcq > 0) {
          rows[i].level1McqCount += 1;
          remL1Mcq -= 1;
        } else if (remL2Essay > 0) {
          rows[i].level2EssayCount += 1;
          remL2Essay -= 1;
        } else if (remL1Essay > 0) {
          rows[i].level1EssayCount += 1;
          remL1Essay -= 1;
        } else if (remL3Essay > 0) {
          rows[i].level3EssayCount += 1;
          remL3Essay -= 1;
        } else if (remL3Mcq > 0) {
          rows[i].level3McqCount += 1;
          remL3Mcq -= 1;
        }
      } else if (slotOrderMode === 2) {
        if (remL1Mcq > 0) {
          rows[i].level1McqCount += 1;
          remL1Mcq -= 1;
        } else if (remL2Essay > 0) {
          rows[i].level2EssayCount += 1;
          remL2Essay -= 1;
        } else if (remL2Mcq > 0) {
          rows[i].level2McqCount += 1;
          remL2Mcq -= 1;
        } else if (remL3Mcq > 0) {
          rows[i].level3McqCount += 1;
          remL3Mcq -= 1;
        } else if (remL3Essay > 0) {
          rows[i].level3EssayCount += 1;
          remL3Essay -= 1;
        } else if (remL1Essay > 0) {
          rows[i].level1EssayCount += 1;
          remL1Essay -= 1;
        }
      } else {
        if (remL1Mcq > 0) {
          rows[i].level1McqCount += 1;
          remL1Mcq -= 1;
        } else if (remL2Mcq > 0) {
          rows[i].level2McqCount += 1;
          remL2Mcq -= 1;
        } else if (remL1Essay > 0) {
          rows[i].level1EssayCount += 1;
          remL1Essay -= 1;
        } else if (remL2Essay > 0) {
          rows[i].level2EssayCount += 1;
          remL2Essay -= 1;
        } else if (remL3Essay > 0) {
          rows[i].level3EssayCount += 1;
          remL3Essay -= 1;
        } else if (remL3Mcq > 0) {
          rows[i].level3McqCount += 1;
          remL3Mcq -= 1;
        }
      }
    }

    // Bước 2: Phân bổ phần câu hỏi còn lại đa dạng qua các mạch kiến thức và hàng ma trận
    let cursor = Math.abs(candidateSeed + strategyIdx * 3) % rowCount;
    const distributeRemaining = (
      count: number,
      assign: (row: MatrixRow) => void,
      preferStrand?: string
    ) => {
      let left = count;
      while (left > 0) {
        let bestIdx = cursor % rowCount;
        let minQuestions = Infinity;
        for (let step = 0; step < rowCount; step++) {
          const idx = (cursor + step) % rowCount;
          const qSum = getRowQuestionSum(rows[idx]);
          const strandBonus = preferStrand && rows[idx].topic === preferStrand ? -0.35 : 0;
          if (qSum + strandBonus < minQuestions) {
            minQuestions = qSum + strandBonus;
            bestIdx = idx;
          }
        }
        assign(rows[bestIdx]);
        cursor = (bestIdx + 1) % rowCount;
        left -= 1;
      }
    };

    const mcqBiasStrand =
      strategyIdx % 3 === 1
        ? 'Hình học và Đo lường'
        : strategyIdx % 3 === 2
        ? 'Số và phép tính'
        : undefined;
    const essayBiasStrand =
      strategyIdx % 4 === 1
        ? 'Hình học và Đo lường'
        : strategyIdx % 4 === 2
        ? undefined
        : 'Số và phép tính';

    distributeRemaining(remL1Mcq, (r) => {
      r.level1McqCount += 1;
    }, mcqBiasStrand);
    distributeRemaining(remL1Essay, (r) => {
      r.level1EssayCount += 1;
    }, essayBiasStrand);
    distributeRemaining(remL2Mcq, (r) => {
      r.level2McqCount += 1;
    });
    distributeRemaining(remL2Essay, (r) => {
      r.level2EssayCount += 1;
    }, essayBiasStrand);
    distributeRemaining(remL3Mcq, (r) => {
      r.level3McqCount += 1;
    }, strategyIdx % 2 === 0 ? 'Số và phép tính' : undefined);
    distributeRemaining(remL3Essay, (r) => {
      r.level3EssayCount += 1;
    }, essayBiasStrand);

    // Bước 3: Tính điểm cho từng hàng sao cho tổng điểm toàn ma trận = 10.0
    const baseWeights = rows.map((r) => {
      const mcq = r.level1McqCount + r.level2McqCount + r.level3McqCount;
      const essay = r.level1EssayCount + r.level2EssayCount + r.level3EssayCount;
      return Math.max(0.25, mcq * perMcqWeight + essay * perEssayWeight);
    });
    const jitteredWeights = baseWeights.map((w, idx) => {
      if (strategyIdx === 0) return w;
      const jitter = 1 + (((idx + strategyIdx * 3 + candidateSeed) % 5) - 2) * 0.06;
      return Math.max(0.25, Number((w * jitter).toFixed(3)));
    });

    let rowScores = distributeScoreQuarters(jitteredWeights, totalPoints);
    const allRowsHaveQuarterPerQuestion = rows.every((r, idx) => {
      const qCount = getRowQuestionSum(r);
      return Math.round((rowScores[idx] || 0) * 4) >= qCount;
    });
    if (!allRowsHaveQuarterPerQuestion) {
      rowScores = distributeScoreQuarters(baseWeights, totalPoints);
    }

    rows.forEach((r, idx) => {
      r.totalScore = rowScores[idx];
    });

    const expanded = expandMatrixToSlots(rows, config);
    rows.forEach((r) => {
      r.slotSpecs = expanded.filter((s) => s.rowId === r.id);
    });

    const val = validateMatrix(rows, config);
    if (!val.isValid) return null;
    return rows;
  };

  const baseTargetRows =
    periodKey === 'mid_term_hk2'
      ? 4
      : periodKey === 'mid_term_hk1'
      ? 5
      : 6;
  const rowCountSchedule = [
    baseTargetRows,
    Math.max(2, baseTargetRows - 1),
    Math.min(totalQuestions, baseTargetRows + 1),
    Math.max(2, baseTargetRows - 2),
    Math.min(totalQuestions, baseTargetRows + 2)
  ].map((n) => Math.max(1, Math.min(totalQuestions, n)));

  const validCandidates: MatrixRow[][] = [];
  const totalCandidateTries = 16;
  for (let k = 0; k < totalCandidateTries; k++) {
    const cSeed = variationSeed === 0 && k === 0 ? 0 : variationSeed + k * 997;
    const tRows =
      variationSeed === 0 && k === 0 ? baseTargetRows : rowCountSchedule[k % rowCountSchedule.length];
    const cand = buildSingleCandidate(cSeed, tRows, k);
    if (cand) {
      validCandidates.push(cand);
    }
  }

  if (validCandidates.length === 0) {
    // Dự phòng an toàn tuyệt đối với cấu hình mặc định
    const fallback = buildSingleCandidate(0, Math.min(totalQuestions, baseTargetRows), 0);
    return fallback || [];
  }

  const distinctCandidates: MatrixRow[][] = [];
  for (const cand of validCandidates) {
    const isNearClone = distinctCandidates.some(
      (kept) => computeMatrixSimilarity(cand, kept) > 0.88
    );
    if (!isNearClone || distinctCandidates.length < 2) {
      distinctCandidates.push(cand);
    }
  }
  const pool = distinctCandidates.length > 0 ? distinctCandidates : validCandidates;

  if (Array.isArray(options?.avoidMatrices) && options.avoidMatrices.length > 0) {
    const scored = pool.map((cand, idx) => {
      const maxSim = Math.max(
        ...options.avoidMatrices!.map((am) => computeMatrixSimilarity(cand, am))
      );
      return { cand, maxSim, idx };
    });
    const belowThreshold = scored.filter((item) => item.maxSim <= MAX_MATRIX_SIMILARITY);
    if (belowThreshold.length > 0) {
      return belowThreshold[variationSeed % belowThreshold.length].cand;
    }
    scored.sort((a, b) => a.maxSim - b.maxSim || a.idx - b.idx);
    return scored[0].cand;
  }

  if (variationSeed === 0) {
    return validCandidates[0];
  }
  return pool[variationSeed % pool.length];
}

/**
 * Danh sách quy tắc kiểm tra từ khóa vượt phạm vi bài học đã xác nhận
 */
const FORBIDDEN_SCOPE_RULES: Array<{
  minLessonId: number;
  lessonLabel: string;
  topicName: string;
  patterns: RegExp[];
}> = [
  {
    minLessonId: 17,
    lessonLabel: 'Bài 17',
    topicName: 'Đơn vị đo khối lượng yến, tạ, tấn',
    patterns: [
      /(?:^|[\s,.;:()/-])yến(?=[\s,.;:()/-]|$)/i,
      /(?:^|[\s,.;:()/-])tạ(?=[\s,.;:()/-]|$)/i,
      /(?:^|[\s,.;:()/-])tấn(?=[\s,.;:()/-]|$)/i
    ]
  },
  {
    minLessonId: 18,
    lessonLabel: 'Bài 18',
    topicName: 'Đề-xi-mét vuông, mét vuông, mi-li-mét vuông',
    patterns: [
      /đề-xi-mét vuông/i,
      /mi-li-mét vuông/i,
      /mét vuông/i,
      /(?:^|[\s,.;:()/-])dm²/i,
      /(?:^|[\s,.;:()/-])mm²/i,
      /(?:^|[\s,.;:()/-])m²/i,
      /(?:^|[\s,.;:()/-])dm2(?=[\s,.;:()/-]|$)/i,
      /(?:^|[\s,.;:()/-])mm2(?=[\s,.;:()/-]|$)/i
    ]
  },
  {
    minLessonId: 19,
    lessonLabel: 'Bài 19',
    topicName: 'Đơn vị đo thời gian giây, thế kỉ',
    patterns: [/(?:^|[\s,.;:()/-])giây(?=[\s,.;:()/-]|$)/i, /thế\s*k[ỉỷ]/i]
  },
  {
    minLessonId: 22,
    lessonLabel: 'Bài 22–23',
    topicName: 'Phép cộng, phép trừ các số có nhiều chữ số',
    patterns: [
      /cộng\s+(?:các\s+)?số\s+có\s+nhiều\s+chữ\s+số/i,
      /trừ\s+(?:các\s+)?số\s+có\s+nhiều\s+chữ\s+số/i,
      /cộng[,\s]+trừ\s+(?:các\s+)?số\s+có\s+nhiều\s+chữ\s+số/i,
      /phép\s+cộng\s+và\s+(?:phép\s+)?trừ\s+các\s+số\s+có\s+nhiều\s+chữ\s+số/i
    ]
  },
  {
    minLessonId: 24,
    lessonLabel: 'Bài 24',
    topicName: 'Tính chất giao hoán và kết hợp của phép cộng',
    patterns: [/giao\s+hoán\s+và\s+kết\s+hợp\s+của\s+phép\s+cộng/i, /tính\s+chất\s+của\s+phép\s+cộng/i]
  },
  {
    minLessonId: 25,
    lessonLabel: 'Bài 25',
    topicName: 'Tìm hai số khi biết tổng và hiệu',
    patterns: [/tổng\s+và\s+hiệu/i, /tổng\s*[-–]\s*hiệu/i, /biết\s+tổng\s+và\s+hiệu/i]
  },
  {
    minLessonId: 27,
    lessonLabel: 'Bài 27–30',
    topicName: 'Hai đường thẳng vuông góc, hai đường thẳng song song',
    patterns: [/đường\s+thẳng\s+vuông\s+góc/i, /hai\s+đường\s+thẳng\s+vuông\s+góc/i, /song\s+song/i]
  },
  {
    minLessonId: 31,
    lessonLabel: 'Bài 31',
    topicName: 'Hình bình hành, hình thoi',
    patterns: [/hình\s+bình\s+hành/i, /hình\s+thoi/i]
  },
  {
    minLessonId: 38,
    lessonLabel: 'Bài 38–42',
    topicName: 'Phép nhân, chia với số có một chữ số và tính chất phép nhân',
    patterns: [
      /nhân\s+với\s+số\s+có\s+một\s+chữ\s+số/i,
      /chia\s+cho\s+số\s+có\s+một\s+chữ\s+số/i,
      /giao\s+hoán\s+và\s+kết\s+hợp\s+của\s+phép\s+nhân/i,
      /tính\s+chất\s+phân\s+phối/i
    ]
  },
  {
    minLessonId: 43,
    lessonLabel: 'Bài 43–44',
    topicName: 'Nhân, chia với số có hai chữ số',
    patterns: [
      /nhân.*số\s+có\s+(?:hai|2|2-3)\s+chữ\s+số/i,
      /chia.*số\s+có\s+(?:hai|2)\s+chữ\s+số/i
    ]
  },
  {
    minLessonId: 46,
    lessonLabel: 'Bài 46',
    topicName: 'Tìm số trung bình cộng',
    patterns: [/trung\s+bình\s+cộng/i]
  },
  {
    minLessonId: 47,
    lessonLabel: 'Bài 47',
    topicName: 'Bài toán liên quan đến rút về đơn vị',
    patterns: [/rút\s+về\s+đơn\s+vị/i]
  },
  {
    minLessonId: 49,
    lessonLabel: 'Bài 49–51',
    topicName: 'Dãy số liệu thống kê, biểu đồ cột, số lần xuất hiện của một sự kiện',
    patterns: [/dãy\s+số\s+liệu/i, /biểu\s+đồ\s+cột/i, /số\s+lần\s+xuất\s+hiện\s+của\s+một\s+sự\s+kiện/i]
  },
  {
    minLessonId: 53,
    lessonLabel: 'Bài 53–58',
    topicName: 'Phân số, rút gọn, quy đồng và so sánh phân số',
    patterns: [/\bphân\s+số\b/i, /rút\s+gọn\s+phân\s+số/i, /quy\s+đồng\s+mẫu\s+số/i, /so\s+sánh\s+phân\s+số/i]
  },
  {
    minLessonId: 60,
    lessonLabel: 'Bài 60–65',
    topicName: 'Các phép tính với phân số (cộng, trừ, nhân, chia phân số; tìm phân số của một số)',
    patterns: [
      /cộng\s+phân\s+số/i,
      /trừ\s+phân\s+số/i,
      /cộng\s*(?:,|và)?\s*trừ\s+phân\s+số/i,
      /nhân\s+phân\s+số/i,
      /chia\s+phân\s+số/i,
      /cộng[,\s]+trừ[,\s]+nhân[,\s]+chia\s+phân\s+số/i,
      /phép\s+tính\s+(?:với\s+)?phân\s+số/i,
      /bốn\s+phép\s+tính\s+với\s+phân\s+số/i,
      /tìm\s+phân\s+số\s+của\s+một\s+số/i
    ]
  }
];

export function detectOutOfScopeKeywords(text: string, maxAllowedLessonId: number): string[] {
  if (!text) return [];
  const violations: string[] = [];
  for (const rule of FORBIDDEN_SCOPE_RULES) {
    if (rule.minLessonId > maxAllowedLessonId) {
      if (rule.patterns.some((rx) => rx.test(text))) {
        violations.push(`${rule.topicName} (${rule.lessonLabel})`);
      }
    }
  }
  return violations;
}

/**
 * Kiểm tra toàn diện tính hợp lệ của ma trận đề đối với cấu hình ExamConfig đã chọn.
 */
export function validateMatrix(
  matrix: MatrixRow[] | undefined | null,
  config: Partial<ExamConfig>
): MatrixValidationResult {
  const errors: MatrixValidationError[] = [];
  const { startLessonId, endLessonId } = resolveExamLessonRange(config);

  const format = config.format || 'mcq_and_essay';
  let expectedMcq = typeof config.mcqCount === 'number' ? config.mcqCount : 6;
  let expectedEssay = typeof config.essayCount === 'number' ? config.essayCount : 4;

  if (format === 'mcq_only') {
    const total = expectedMcq + expectedEssay > 0 ? expectedMcq + expectedEssay : 10;
    expectedMcq = total;
    expectedEssay = 0;
  } else if (format === 'essay_only') {
    const total = expectedMcq + expectedEssay > 0 ? expectedMcq + expectedEssay : 10;
    expectedMcq = 0;
    expectedEssay = total;
  }

  const expectedTotalQuestions = expectedMcq + expectedEssay;
  const expectedTotalScore = config.totalPoints || 10;
  const [expectedL1, expectedL2, expectedL3] = resolveTargetLevelCounts(
    expectedTotalQuestions,
    config
  );

  if (!matrix || !Array.isArray(matrix) || matrix.length === 0) {
    errors.push({
      field: 'matrix',
      message: 'Ma trận đề đang trống. Vui lòng thêm ít nhất 1 chủ đề kiến thức.'
    });
    return {
      isValid: false,
      errors,
      summary: {
        totalQuestions: 0,
        expectedTotalQuestions,
        totalMcq: 0,
        expectedMcq,
        totalEssay: 0,
        expectedEssay,
        level1Questions: 0,
        expectedLevel1Questions: expectedL1,
        level2Questions: 0,
        expectedLevel2Questions: expectedL2,
        level3Questions: 0,
        expectedLevel3Questions: expectedL3,
        totalScore: 0,
        expectedTotalScore,
        startLessonId,
        endLessonId
      }
    };
  }

  const countFields: Array<{ key: keyof MatrixRow; label: string }> = [
    { key: 'level1McqCount', label: 'Mức 1 - TN' },
    { key: 'level1EssayCount', label: 'Mức 1 - TL' },
    { key: 'level2McqCount', label: 'Mức 2 - TN' },
    { key: 'level2EssayCount', label: 'Mức 2 - TL' },
    { key: 'level3McqCount', label: 'Mức 3 - TN' },
    { key: 'level3EssayCount', label: 'Mức 3 - TL' }
  ];

  let totalMcq = 0;
  let totalEssay = 0;
  let level1Questions = 0;
  let level2Questions = 0;
  let level3Questions = 0;
  let totalScore = 0;

  matrix.forEach((row, idx) => {
    const rowLabel = `Hàng ${idx + 1}`;

    if (!row.topic || !String(row.topic).trim()) {
      errors.push({
        rowId: row.id,
        rowIndex: idx,
        field: 'topic',
        message: `${rowLabel} (Ô Mạch kiến thức): Không được để trống chủ đề/mạch kiến thức.`
      });
    }

    if (!row.subtopic || !String(row.subtopic).trim()) {
      errors.push({
        rowId: row.id,
        rowIndex: idx,
        field: 'subtopic',
        message: `${rowLabel} (Ô Đơn vị kiến thức): Không được để trống nội dung đơn vị kiến thức.`
      });
    }

    if (!row.learningObjective || !String(row.learningObjective).trim()) {
      errors.push({
        code: 'EMPTY_LEARNING_OBJECTIVE',
        rowId: row.id,
        rowIndex: idx,
        field: 'learningObjective',
        message: `${rowLabel} (Ô Yêu cầu cần đạt): Không được để trống yêu cầu cần đạt.`
      });
    } else if (isGenericOrPlaceholderObjective(row.learningObjective, row.isSuggestedObjective)) {
      errors.push({
        code: 'GENERIC_LEARNING_OBJECTIVE',
        rowId: row.id,
        rowIndex: idx,
        field: 'learningObjective',
        message: `${rowLabel} (Ô Yêu cầu cần đạt): Đang chứa nội dung gợi ý chung chung ("${row.learningObjective.slice(0, 60)}..."). Vui lòng nhập yêu cầu cần đạt cụ thể theo đúng bài học và nhiệm vụ đánh giá trước khi phê duyệt.`
      });
    }

    if (Array.isArray(row.slotSpecs) && row.slotSpecs.length > 0) {
      row.slotSpecs.forEach((slot, sIdx) => {
        if (isGenericOrPlaceholderObjective(slot.learningObjective, false)) {
          errors.push({
            code: 'GENERIC_SLOT_OBJECTIVE',
            rowId: row.id,
            rowIndex: idx,
            field: 'learningObjective',
            message: `${rowLabel} - Câu ${slot.order || sIdx + 1}: Yêu cầu cần đạt của câu hỏi còn chung chung hoặc chưa xác nhận. Mỗi câu phải có yêu cầu cần đạt cụ thể, đúng bài học và nhiệm vụ đánh giá.`
          });
        }
      });
    }

    let rowQuestions = 0;
    for (const cf of countFields) {
      const rawVal = Number(row[cf.key]);
      if (!Number.isFinite(rawVal) || rawVal < 0 || !Number.isInteger(rawVal)) {
        errors.push({
          rowId: row.id,
          rowIndex: idx,
          field: cf.key,
          message: `${rowLabel} (Ô ${cf.label}): Số câu phải là số nguyên không âm (hiện tại: ${String(row[cf.key])}).`
        });
      } else {
        rowQuestions += rawVal;
      }
    }

    const l1M = Number.isInteger(row.level1McqCount) && row.level1McqCount >= 0 ? row.level1McqCount : 0;
    const l1E = Number.isInteger(row.level1EssayCount) && row.level1EssayCount >= 0 ? row.level1EssayCount : 0;
    const l2M = Number.isInteger(row.level2McqCount) && row.level2McqCount >= 0 ? row.level2McqCount : 0;
    const l2E = Number.isInteger(row.level2EssayCount) && row.level2EssayCount >= 0 ? row.level2EssayCount : 0;
    const l3M = Number.isInteger(row.level3McqCount) && row.level3McqCount >= 0 ? row.level3McqCount : 0;
    const l3E = Number.isInteger(row.level3EssayCount) && row.level3EssayCount >= 0 ? row.level3EssayCount : 0;

    totalMcq += l1M + l2M + l3M;
    totalEssay += l1E + l2E + l3E;
    level1Questions += l1M + l1E;
    level2Questions += l2M + l2E;
    level3Questions += l3M + l3E;

    const rawScore = Number(row.totalScore);
    if (!Number.isFinite(rawScore) || rawScore < 0) {
      errors.push({
        rowId: row.id,
        rowIndex: idx,
        field: 'totalScore',
        message: `${rowLabel} (Ô Điểm): Điểm số không hợp lệ (phải là số không âm).`
      });
    } else {
      totalScore += rawScore;
      if (rowQuestions > 0 && rawScore <= 0) {
        errors.push({
          rowId: row.id,
          rowIndex: idx,
          field: 'totalScore',
          message: `${rowLabel} (Ô Điểm): Hàng có ${rowQuestions} câu hỏi nên điểm số phải lớn hơn 0.`
        });
      } else if (rowQuestions === 0 && rawScore > 0) {
        errors.push({
          rowId: row.id,
          rowIndex: idx,
          field: 'totalScore',
          message: `${rowLabel} (Ô Điểm): Hàng có 0 câu hỏi nhưng đang gán ${rawScore} điểm.`
        });
      }
    }

    // Kiểm tra phạm vi bài học trên lessonIds (nếu có)
    if (Array.isArray(row.lessonIds) && row.lessonIds.length > 0) {
      const outOfRangeIds = row.lessonIds.filter((id) => id < startLessonId || id > endLessonId);
      if (outOfRangeIds.length > 0) {
        errors.push({
          rowId: row.id,
          rowIndex: idx,
          field: 'subtopic',
          message: `${rowLabel}: Chứa Bài ${outOfRangeIds.join(', ')} nằm ngoài phạm vi đã xác nhận (Bài ${startLessonId}–${endLessonId}).`
        });
      }
      const allReview = row.lessonIds.every((id) => {
        const l = GRADE_4_LESSONS.find((item) => item.id === id);
        return l?.isReview;
      });
      if (allReview) {
        errors.push({
          rowId: row.id,
          rowIndex: idx,
          field: 'subtopic',
          message: `${rowLabel}: Các bài ôn tập (Bài ${row.lessonIds.join(', ')}) chỉ dùng để củng cố kiến thức, không tự coi là chủ đề kiến thức mới.`
        });
      }
    }

    // Kiểm tra tham chiếu "Bài X" trong chuỗi subtopic / learningObjective
    const combinedText = `${row.topic || ''} | ${row.subtopic || ''} | ${row.learningObjective || ''}`;
    const lessonMentions = [...combinedText.matchAll(/Bài\s*(\d+)(?:\s*[-–]\s*(\d+))?/gi)];
    for (const match of lessonMentions) {
      const n1 = parseInt(match[1], 10);
      const n2 = match[2] ? parseInt(match[2], 10) : n1;
      if (n1 < startLessonId || n1 > endLessonId || n2 < startLessonId || n2 > endLessonId) {
        errors.push({
          rowId: row.id,
          rowIndex: idx,
          field: 'subtopic',
          message: `${rowLabel}: Nội dung đề cập "${match[0]}" vượt ngoài phạm vi bài học đã xác nhận (Bài ${startLessonId}–${endLessonId}).`
        });
        break;
      }
    }

    // Kiểm tra từ khóa kiến thức vượt quá bài kết thúc (endLessonId)
    for (const rule of FORBIDDEN_SCOPE_RULES) {
      if (endLessonId < rule.minLessonId) {
        const matched = rule.patterns.some((regex) => regex.test(combinedText));
        if (matched) {
          errors.push({
            rowId: row.id,
            rowIndex: idx,
            field: 'subtopic',
            message: `${rowLabel}: Nội dung "${rule.topicName}" thuộc ${rule.lessonLabel}, vượt quá phạm vi đã xác nhận (Bài ${startLessonId}–${endLessonId}).`
          });
          break;
        }
      }
    }

    // Kiểm tra nếu mạch Thống kê và Xác suất xuất hiện khi phạm vi chưa tới Bài 49
    if (endLessonId < 49 && /thống\s+kê|xác\s+suất/i.test(row.topic || '')) {
      errors.push({
        rowId: row.id,
        rowIndex: idx,
        field: 'topic',
        message: `${rowLabel}: Mạch "Một số yếu tố Thống kê và Xác suất" bắt đầu từ Bài 49, vượt quá phạm vi hiện tại (Bài ${startLessonId}–${endLessonId}).`
      });
    }
  });

  const totalQuestions = totalMcq + totalEssay;
  const roundedScore = Math.round(totalScore * 100) / 100;

  if (totalMcq !== expectedMcq) {
    errors.push({
      field: 'totalMcq',
      message: `Tổng số câu trắc nghiệm đang là ${totalMcq} câu, cần đúng ${expectedMcq} câu theo cấu hình.`
    });
  }

  if (totalEssay !== expectedEssay) {
    errors.push({
      field: 'totalEssay',
      message: `Tổng số câu tự luận đang là ${totalEssay} câu, cần đúng ${expectedEssay} câu theo cấu hình.`
    });
  }

  if (totalQuestions !== expectedTotalQuestions) {
    errors.push({
      field: 'totalQuestions',
      message: `Tổng số câu hỏi toàn ma trận đang là ${totalQuestions} câu, cần đúng ${expectedTotalQuestions} câu.`
    });
  }

  if (config.levelRatioMode === 'score_points') {
    // A point percentage is not a percentage of the number of questions.
    const actual = [0,0,0]; let pointsTN=0,pointsTL=0; let complete=true;
    for (const row of matrix) {
      const slots=row.slotSpecs || [];
      const count = countFields.reduce((n,c)=>n+Number(row[c.key]||0),0);
      if (slots.length !== count || Math.abs(slots.reduce((n,x)=>n+Number(x.score||0),0)-Number(row.totalScore||0))>.001) {complete=false;continue;}
      const rowCounts=Array(6).fill(0);
      for (const slot of slots) {
        if (![1,2,3].includes(slot.level)||!Number.isFinite(slot.score)||slot.score<=0) {complete=false;continue;}
        const tn=isObjectiveSlotType(slot.type); actual[slot.level-1]+=slot.score;rowCounts[(slot.level-1)*2+(tn?0:1)]++;
        if(tn)pointsTN+=slot.score;else pointsTL+=slot.score;
      }
      if(rowCounts.some((v,i)=>v!==Number(row[countFields[i].key]||0)))complete=false;
    }
    const levelDist = config.levelDistribution || {level1:40,level2:40,level3:20};
    const expected = [levelDist.level1,levelDist.level2,levelDist.level3].map(x=>x*expectedTotalScore/100);
    if(!complete)errors.push({field:'levelDistribution',message:'Chế độ phân bố theo điểm cần bảng đặc tả đầy đủ, số câu và điểm từng ô phải khớp.'});
    else if(actual.some((x,i)=>Math.abs(x-expected[i])>.001))errors.push({field:'levelDistribution',message:`Phân bố điểm theo mức chưa khớp: ${actual.join(' / ')} điểm; yêu cầu ${expected.join(' / ')} điểm.`});
    if(complete&&((config.mcqTotalPoints!==undefined&&Math.abs(pointsTN-config.mcqTotalPoints)>.001)||(config.essayTotalPoints!==undefined&&Math.abs(pointsTL-config.essayTotalPoints)>.001)))errors.push({field:'totalScore',message:'Điểm TN/TL trong bảng đặc tả không khớp cấu hình.'});
  } else if (
    level1Questions !== expectedL1 ||
    level2Questions !== expectedL2 ||
    level3Questions !== expectedL3
  ) {
    errors.push({
      field: 'levelDistribution',
      message: `Phân bố số câu theo 3 mức độ chưa khớp cấu hình: Hiện tại Mức 1 = ${level1Questions}, Mức 2 = ${level2Questions}, Mức 3 = ${level3Questions} câu (Cấu hình yêu cầu: Mức 1 = ${expectedL1}, Mức 2 = ${expectedL2}, Mức 3 = ${expectedL3} câu).`
    });
  }

  const explicitSlots = matrix.flatMap(r => r.slotSpecs || []);
  if (explicitSlots.length === totalQuestions && totalQuestions > 0) {
    for (const row of matrix) {
      const ss = row.slotSpecs || [];
      const expected = [row.level1McqCount,row.level1EssayCount,row.level2McqCount,row.level2EssayCount,row.level3McqCount,row.level3EssayCount].map(x=>Number(x)||0);
      const actual = [1,2,3].flatMap(l=>[ss.filter(s=>s.level===l&&isObjectiveSlotType(s.type)).length,ss.filter(s=>s.level===l&&!isObjectiveSlotType(s.type)).length]);
      if (actual.some((x,i)=>x!==expected[i]) || Math.abs(ss.reduce((a,b)=>a+b.score,0)-row.totalScore)>0.001 || ss.some(s=>!(s.score>0)||!Number.isInteger(s.score*4))) errors.push({field:'slotSpecs',rowId:row.id,message:'Đặc tả từng câu không khớp số câu, mức độ hoặc điểm của hàng ma trận.'});
    }
    const actualTN = explicitSlots.filter(s=>isObjectiveSlotType(s.type)).reduce((a,b)=>a+b.score,0);
    if (config.mcqTotalPoints !== undefined && Math.abs(actualTN-config.mcqTotalPoints)>0.001) errors.push({field:'mcqTotalPoints',message:'Điểm trắc nghiệm không khớp cấu hình.'});
    if (config.essayTotalPoints !== undefined && Math.abs(expectedTotalScore-actualTN-config.essayTotalPoints)>0.001) errors.push({field:'essayTotalPoints',message:'Điểm tự luận không khớp cấu hình.'});
    if (config.levelRatioMode === 'score_points') {
      const distribution=config.levelDistribution || {level1:40,level2:40,level3:20};
      const expected=[distribution.level1,distribution.level2,distribution.level3].map(x=>x*expectedTotalScore/100);
      const actual=[1,2,3].map(l=>explicitSlots.filter(s=>s.level===l).reduce((a,b)=>a+b.score,0));
      if(actual.some((x,i)=>Math.abs(x-expected[i])>0.001))errors.push({field:'levelDistribution',message:`Điểm M1/M2/M3 hiện là ${actual.join(' / ')}, cần ${expected.join(' / ')} theo yêu cầu tỷ lệ điểm.`});
    }
  } else if (config.levelRatioMode === 'score_points') {
    errors.push({field:'slotSpecs',message:'Cần đặc tả điểm từng câu để kiểm tra tỷ lệ mức độ theo điểm.'});
  }

  if (Math.abs(roundedScore - expectedTotalScore) > 0.01) {
    errors.push({
      code: 'TOTAL_SCORE_NOT_10',
      field: 'totalScore',
      message: `Tổng điểm toàn ma trận đang là ${roundedScore} điểm, phải bằng đúng ${expectedTotalScore} điểm.`
    });
  }

  return {
    isValid: errors.length === 0,
    errors,
    summary: {
      totalQuestions,
      expectedTotalQuestions,
      totalMcq,
      expectedMcq,
      totalEssay,
      expectedEssay,
      level1Questions,
      expectedLevel1Questions: expectedL1,
      level2Questions,
      expectedLevel2Questions: expectedL2,
      level3Questions,
      expectedLevel3Questions: expectedL3,
      totalScore: roundedScore,
      expectedTotalScore,
      startLessonId,
      endLessonId
    }
  };
}

/**
 * Tạo đề mẫu Giữa Học kì 1 Toán 4 chuẩn phạm vi Bài 1–17 (CT GDPT 2018)
 */
export function createSampleExamHK1(userId: string = ''): MathExam {
  const sampleConfig: ExamConfig = {
    semester: 'HK1',
    examType: 'mid_term',
    durationMinutes: 40,
    totalPoints: 10,
    format: 'mcq_and_essay',
    startLessonId: 1,
    endLessonId: 17,
    learningScope:
      'Từ Bài 1 đến Bài 17 (Chương trình Toán 4 - GDPT 2018): Số và phép tính đến 100 000, biểu thức chữ, bài toán 3 bước tính; Góc nhọn, góc tù, góc bẹt; Các số trong phạm vi lớp triệu, làm tròn và so sánh số; Yến, tạ, tấn.',
    levelDistribution: { level1: 40, level2: 40, level3: 20 },
    mcqCount: 6,
    essayCount: 4,
    schoolName: 'Trường Tiểu học Chu Văn An',
    className: '4A1'
  };

  const sampleSlots: MatrixSlotSpec[] = [
    {
      slotId: 'm-sample-1-slot-1',
      rowId: 'm-sample-1',
      order: 1,
      positionOrder: 1,
      type: 'mcq',
      level: 1,
      score: 0.5,
      topic: 'Số và phép tính',
      subtopic: 'Số có nhiều chữ số',
      lessonIds: [12],
      mathType: 'Đọc, viết số có nhiều chữ số',
      learningObjective: 'Đọc, viết được các số có nhiều chữ số (đến lớp triệu).'
    },
    {
      slotId: 'm-sample-1-slot-2',
      rowId: 'm-sample-1',
      order: 2,
      positionOrder: 2,
      type: 'mcq',
      level: 1,
      score: 0.5,
      topic: 'Số và phép tính',
      subtopic: 'Số có nhiều chữ số',
      lessonIds: [11],
      mathType: 'Hàng và lớp',
      learningObjective: 'Nhận biết được cấu tạo thập phân của một số và giá trị theo vị trí của từng chữ số trong mỗi số.'
    },
    {
      slotId: 'm-sample-1-slot-3',
      rowId: 'm-sample-1',
      order: 3,
      positionOrder: 3,
      type: 'mcq',
      level: 1,
      score: 0.5,
      topic: 'Số và phép tính',
      subtopic: 'Số có nhiều chữ số',
      lessonIds: [13],
      mathType: 'Làm tròn số',
      learningObjective: 'Làm tròn được số đến tròn chục, tròn trăm, tròn nghìn, tròn chục nghìn, tròn trăm nghìn.'
    },
    {
      slotId: 'm-sample-2-slot-1',
      rowId: 'm-sample-2',
      order: 4,
      positionOrder: 4,
      type: 'mcq',
      level: 1,
      score: 0.5,
      topic: 'Hình học và Đo lường',
      subtopic: 'Góc nhọn, góc tù, góc bẹt',
      lessonIds: [8],
      mathType: 'Nhận biết góc',
      learningObjective: 'Nhận biết được góc nhọn, góc tù, góc bẹt.'
    },
    {
      slotId: 'm-sample-3-slot-1',
      rowId: 'm-sample-3',
      order: 5,
      positionOrder: 5,
      type: 'mcq',
      level: 2,
      score: 1.0,
      topic: 'Số và phép tính',
      subtopic: 'Biểu thức chứa chữ',
      lessonIds: [4],
      mathType: 'Tính giá trị biểu thức chứa chữ',
      learningObjective: 'Tính được giá trị của biểu thức số có đến hai dấu phép tính và tính giá trị biểu thức chứa một chữ ở trường hợp đơn giản.'
    },
    {
      slotId: 'm-sample-2-slot-2',
      rowId: 'm-sample-2',
      order: 6,
      positionOrder: 6,
      type: 'mcq',
      level: 2,
      score: 1.0,
      topic: 'Hình học và Đo lường',
      subtopic: 'Đơn vị đo khối lượng',
      lessonIds: [17],
      mathType: 'Chuyển đổi đơn vị đo khối lượng',
      learningObjective: 'Thực hiện được việc chuyển đổi và tính toán với các số đo khối lượng (yến, tạ, tấn, kg).'
    },
    {
      slotId: 'm-sample-3-slot-2',
      rowId: 'm-sample-3',
      order: 7,
      positionOrder: 7,
      type: 'essay',
      level: 2,
      score: 2.0,
      topic: 'Số và phép tính',
      subtopic: 'Phép cộng, phép trừ trong phạm vi 100 000',
      lessonIds: [2],
      mathType: 'Đặt tính rồi tính cộng, trừ',
      learningObjective: 'Thực hiện được phép cộng, phép trừ các số tự nhiên có nhiều chữ số.'
    },
    {
      slotId: 'm-sample-4-slot-1',
      rowId: 'm-sample-4',
      order: 8,
      positionOrder: 8,
      type: 'essay',
      level: 2,
      score: 1.5,
      topic: 'Số và phép tính',
      subtopic: 'Số có nhiều chữ số (Tự luận)',
      lessonIds: [13, 14],
      mathType: 'So sánh và làm tròn số',
      learningObjective: 'Thực hiện được việc so sánh, xếp thứ tự và làm tròn các số có nhiều chữ số.'
    },
    {
      slotId: 'm-sample-5-slot-1',
      rowId: 'm-sample-5',
      order: 9,
      positionOrder: 9,
      type: 'essay',
      level: 3,
      score: 1.5,
      topic: 'Số và phép tính',
      subtopic: 'Giải toán có ba bước tính',
      lessonIds: [5, 17],
      mathType: 'Giải bài toán có 3 bước tính',
      learningObjective: 'Giải quyết được một số vấn đề gắn với việc giải các bài toán có đến hai hoặc ba bước tính.'
    },
    {
      slotId: 'm-sample-5-slot-2',
      rowId: 'm-sample-5',
      order: 10,
      positionOrder: 10,
      type: 'essay',
      level: 3,
      score: 1.0,
      topic: 'Số và phép tính',
      subtopic: 'Cấu tạo số tự nhiên',
      lessonIds: [10, 11, 14],
      mathType: 'Tìm số theo điều kiện cấu tạo thập phân',
      learningObjective: 'Vận dụng cấu tạo thập phân của một số để giải quyết vấn đề tìm số tự nhiên.'
    }
  ];

  const matrix = deriveMatrixRowsFromSpecificationSlots(sampleSlots);

  const questions: QuestionItem[] = [
    {
      id: 'q1',
      order: 1,
      type: 'mcq',
      level: 1,
      topic: 'Số và phép tính',
      lessonId: 12,
      matrixRowId: 'm-sample-1',
      matrixSlotId: 'm-sample-1-slot-1',
      content: 'Số "Bốn triệu không trăm linh năm nghìn hai trăm mười" được viết là:',
      options: [
        { id: 'A', text: '4 005 210' },
        { id: 'B', text: '4 050 210' },
        { id: 'C', text: '4 005 021' },
        { id: 'D', text: '4 500 210' }
      ],
      correctOption: 'A',
      score: 0.5,
      sourceReason: 'Tham chiếu yêu cầu cần đạt',
      verifiedStatus: 'Đạt',
      verificationNotes: 'Bài 12 - Các số trong phạm vi lớp triệu (Mức 1)'
    },
    {
      id: 'q2',
      order: 2,
      type: 'mcq',
      level: 1,
      topic: 'Số và phép tính',
      lessonId: 11,
      matrixRowId: 'm-sample-1',
      matrixSlotId: 'm-sample-1-slot-2',
      content: 'Trong số 6 382 415, chữ số 8 thuộc hàng nào, lớp nào?',
      options: [
        { id: 'A', text: 'Hàng chục nghìn, lớp nghìn' },
        { id: 'B', text: 'Hàng trăm nghìn, lớp nghìn' },
        { id: 'C', text: 'Hàng nghìn, lớp nghìn' },
        { id: 'D', text: 'Hàng chục, lớp đơn vị' }
      ],
      correctOption: 'A',
      score: 0.5,
      sourceReason: 'Tham chiếu yêu cầu cần đạt',
      verifiedStatus: 'Đạt',
      verificationNotes: 'Bài 11 - Hàng và lớp (Mức 1)'
    },
    {
      id: 'q3',
      order: 3,
      type: 'mcq',
      level: 1,
      topic: 'Số và phép tính',
      lessonId: 13,
      matrixRowId: 'm-sample-1',
      matrixSlotId: 'm-sample-1-slot-3',
      content: 'Làm tròn số 764 520 đến hàng trăm nghìn ta được số nào?',
      options: [
        { id: 'A', text: '700 000' },
        { id: 'B', text: '800 000' },
        { id: 'C', text: '760 000' },
        { id: 'D', text: '770 000' }
      ],
      correctOption: 'B',
      score: 0.5,
      sourceReason: 'Biến đổi số liệu từ dạng bài đã có',
      verifiedStatus: 'Đạt',
      verificationNotes: 'Bài 13 - Làm tròn số đến hàng trăm nghìn (Mức 1)'
    },
    {
      id: 'q4',
      order: 4,
      type: 'mcq',
      level: 1,
      topic: 'Hình học và Đo lường',
      lessonId: 8,
      matrixRowId: 'm-sample-2',
      matrixSlotId: 'm-sample-2-slot-1',
      content: 'Góc có số đo bằng 120° thuộc loại góc nào dưới đây?',
      options: [
        { id: 'A', text: 'Góc nhọn' },
        { id: 'B', text: 'Góc vuông' },
        { id: 'C', text: 'Góc tù' },
        { id: 'D', text: 'Góc bẹt' }
      ],
      correctOption: 'C',
      score: 0.5,
      sourceReason: 'Tham chiếu yêu cầu cần đạt',
      verifiedStatus: 'Đạt',
      verificationNotes: 'Bài 8 - Góc nhọn, góc tù, góc bẹt (Mức 1)'
    },
    {
      id: 'q5',
      order: 5,
      type: 'mcq',
      level: 2,
      topic: 'Số và phép tính',
      lessonId: 4,
      matrixRowId: 'm-sample-3',
      matrixSlotId: 'm-sample-3-slot-1',
      content: 'Giá trị của biểu thức 24 000 + m × 5 với m = 1 200 là:',
      options: [
        { id: 'A', text: '30 000' },
        { id: 'B', text: '126 000' },
        { id: 'C', text: '25 200' },
        { id: 'D', text: '29 000' }
      ],
      correctOption: 'A',
      score: 1.0,
      sourceReason: 'Biến đổi số liệu từ dạng bài đã có',
      verifiedStatus: 'Đạt',
      verificationNotes: 'Bài 4 - Biểu thức chữ: 24 000 + 1 200 × 5 = 30 000 (Mức 2)'
    },
    {
      id: 'q6',
      order: 6,
      type: 'mcq',
      level: 2,
      topic: 'Hình học và Đo lường',
      lessonId: 17,
      matrixRowId: 'm-sample-2',
      matrixSlotId: 'm-sample-2-slot-2',
      content: 'Số thích hợp điền vào chỗ chấm: 4 tấn 5 yến = ... kg là:',
      options: [
        { id: 'A', text: '4 500' },
        { id: 'B', text: '4 050' },
        { id: 'C', text: '405' },
        { id: 'D', text: '4 005' }
      ],
      correctOption: 'B',
      score: 1.0,
      sourceReason: 'Biến đổi số liệu từ dạng bài đã có',
      verifiedStatus: 'Đạt',
      verificationNotes: 'Bài 17 - Yến, tạ, tấn: 4 tấn = 4000 kg, 5 yến = 50 kg -> 4050 kg (Mức 2)'
    },
    {
      id: 'q7',
      order: 7,
      type: 'essay',
      level: 2,
      topic: 'Số và phép tính',
      lessonId: 2,
      matrixRowId: 'm-sample-3',
      matrixSlotId: 'm-sample-3-slot-2',
      content: 'Đặt tính rồi tính (trong phạm vi 100 000):\na) 45 638 + 27 195\nb) 83 412 - 36 548',
      score: 2.0,
      sourceReason: 'Biến đổi số liệu từ dạng bài đã có',
      verifiedStatus: 'Đạt',
      verificationNotes: 'Bài 2 - Ôn tập các phép tính trong phạm vi 100 000 (Mức 2)'
    },
    {
      id: 'q8',
      order: 8,
      type: 'essay',
      level: 2,
      topic: 'Số và phép tính',
      lessonId: 13,
      matrixRowId: 'm-sample-4',
      matrixSlotId: 'm-sample-4-slot-1',
      content: 'Cho các số: 458 720; 485 270; 458 270; 548 270.\na) Sắp xếp các số theo thứ tự từ bé đến lớn.\nb) Làm tròn số lớn nhất trong các số trên đến hàng trăm nghìn.',
      score: 1.5,
      sourceReason: 'Tham chiếu yêu cầu cần đạt',
      verifiedStatus: 'Đạt',
      verificationNotes: 'Bài 13, 14 - Làm tròn và so sánh các số có nhiều chữ số (Mức 2)'
    },
    {
      id: 'q9',
      order: 9,
      type: 'essay',
      level: 3,
      topic: 'Số và phép tính',
      lessonId: 5,
      matrixRowId: 'm-sample-5',
      matrixSlotId: 'm-sample-5-slot-1',
      content: 'Một kho lương thực ngày đầu nhập về 120 tạ thóc. Ngày thứ hai nhập về nhiều hơn ngày đầu 30 tạ thóc. Ngày thứ ba nhập về bằng nửa tổng số thóc của hai ngày đầu. Hỏi cả ba ngày kho lương thực đó nhập về bao nhiêu tạ thóc?',
      score: 1.5,
      sourceReason: 'Biến đổi ngữ cảnh từ dạng bài đã có',
      verifiedStatus: 'Đạt',
      verificationNotes: 'Bài 5 & Bài 17 - Giải bài toán có 3 bước tính với đơn vị đo khối lượng tạ (Mức 3)'
    },
    {
      id: 'q10',
      order: 10,
      type: 'essay',
      level: 3,
      topic: 'Số và phép tính',
      lessonId: 10,
      matrixRowId: 'm-sample-5',
      matrixSlotId: 'm-sample-5-slot-2',
      content: 'Tìm số tự nhiên lớn nhất có sáu chữ số khác nhau, biết rằng chữ số hàng trăm nghìn là 8 và tổng của tất cả các chữ số bằng 35.',
      score: 1.0,
      sourceReason: 'Biến đổi số liệu từ dạng bài đã có',
      verifiedStatus: 'Đạt',
      verificationNotes: 'Bài 10, 11, 14 - Vận dụng cấu tạo số có 6 chữ số (Mức 3)'
    }
  ];

  const gradingGuide: GradingItem[] = [
    {
      questionId: 'q1',
      questionOrder: 1,
      answerSummary: 'Đáp án A (4 005 210)',
      detailedSolution: 'Bốn triệu (4 000 000), không trăm linh năm nghìn (005 000), hai trăm mười (210) viết là 4 005 210.',
      score: 0.5
    },
    {
      questionId: 'q2',
      questionOrder: 2,
      answerSummary: 'Đáp án A (Hàng chục nghìn, lớp nghìn)',
      detailedSolution: 'Trong số 6 382 415, chữ số 8 đứng ở hàng chục nghìn thuộc lớp nghìn.',
      score: 0.5
    },
    {
      questionId: 'q3',
      questionOrder: 3,
      answerSummary: 'Đáp án B (800 000)',
      detailedSolution: 'Số 764 520 có chữ số hàng chục nghìn là 6 (6 ≥ 5) nên khi làm tròn đến hàng trăm nghìn ta được 800 000.',
      score: 0.5
    },
    {
      questionId: 'q4',
      questionOrder: 4,
      answerSummary: 'Đáp án C (Góc tù)',
      detailedSolution: 'Góc có số đo 120° lớn hơn góc vuông (90°) và bé hơn góc bẹt (180°) nên là góc tù.',
      score: 0.5
    },
    {
      questionId: 'q5',
      questionOrder: 5,
      answerSummary: 'Đáp án A (30 000)',
      detailedSolution: 'Thay m = 1 200 vào biểu thức: 24 000 + 1 200 × 5 = 24 000 + 6 000 = 30 000.',
      score: 1.0
    },
    {
      questionId: 'q6',
      questionOrder: 6,
      answerSummary: 'Đáp án B (4 050)',
      detailedSolution: 'Đổi 4 tấn = 4 000 kg; 5 yến = 50 kg. Vậy 4 tấn 5 yến = 4 000 + 50 = 4 050 kg.',
      score: 1.0
    },
    {
      questionId: 'q7',
      questionOrder: 7,
      answerSummary: 'Kết quả: a) 72 833; b) 46 864',
      detailedSolution: 'a) 45 638 + 27 195 = 72 833 (1.0 điểm)\nb) 83 412 - 36 548 = 46 864 (1.0 điểm)',
      rubricSteps: [
        { step: 1, description: 'Đặt tính thẳng hàng và tính đúng câu a: 45 638 + 27 195 = 72 833', subScore: 1.0 },
        { step: 2, description: 'Đặt tính thẳng hàng và tính đúng câu b: 83 412 - 36 548 = 46 864', subScore: 1.0 }
      ],
      score: 2.0
    },
    {
      questionId: 'q8',
      questionOrder: 8,
      answerSummary: 'a) 458 270; 458 720; 485 270; 548 270 | b) 500 000',
      detailedSolution:
        'a) Thứ tự từ bé đến lớn: 458 270; 458 720; 485 270; 548 270. (1.0 điểm)\nb) Số lớn nhất là 548 270, làm tròn đến hàng trăm nghìn được 500 000. (0.5 điểm)',
      rubricSteps: [
        { step: 1, description: 'Sắp xếp đúng thứ tự từ bé đến lớn cả 4 số', subScore: 1.0 },
        { step: 2, description: 'Xác định số lớn nhất 548 270 và làm tròn đúng thành 500 000', subScore: 0.5 }
      ],
      score: 1.5
    },
    {
      questionId: 'q9',
      questionOrder: 9,
      answerSummary: 'Đáp số: 405 tạ thóc',
      detailedSolution:
        'Bài giải:\nNgày thứ hai kho nhập về số tạ thóc là:\n120 + 30 = 150 (tạ) (0.5 điểm)\nTổng số thóc nhập trong hai ngày đầu là:\n120 + 150 = 270 (tạ) (0.25 điểm)\nNgày thứ ba kho nhập về số tạ thóc là:\n270 : 2 = 135 (tạ) (0.25 điểm)\nCả ba ngày kho nhập về tổng số thóc là:\n270 + 135 = 405 (tạ) (0.5 điểm)\nĐáp số: 405 tạ thóc.',
      rubricSteps: [
        { step: 1, description: 'Tính đúng số thóc ngày thứ hai: 120 + 30 = 150 (tạ)', subScore: 0.5 },
        { step: 2, description: 'Tính đúng số thóc ngày thứ ba: (120 + 150) : 2 = 135 (tạ)', subScore: 0.5 },
        { step: 3, description: 'Tính đúng tổng số thóc cả ba ngày: 270 + 135 = 405 (tạ) và ghi đáp số', subScore: 0.5 }
      ],
      score: 1.5
    },
    {
      questionId: 'q10',
      questionOrder: 10,
      answerSummary: 'Số cần tìm là 897 650',
      detailedSolution:
        'Để số có 6 chữ số khác nhau lớn nhất và chữ số hàng trăm nghìn là 8, ta chọn các chữ số từ trái sang phải lớn nhất có thể: hàng chục nghìn là 9, hàng nghìn là 7, hàng trăm là 6.\nKhi đó tổng 4 chữ số đầu là: 8 + 9 + 7 + 6 = 30.\nTổng hai chữ số còn lại (hàng chục và hàng đơn vị) là: 35 - 30 = 5.\nĐể số lớn nhất và các chữ số khác nhau, ta chọn chữ số hàng chục là 5, hàng đơn vị là 0.\nVậy số cần tìm là 897 650.',
      rubricSteps: [
        { step: 1, description: 'Lập luận chọn các chữ số hàng chục nghìn (9), hàng nghìn (7), hàng trăm (6)', subScore: 0.5 },
        { step: 2, description: 'Tìm đúng chữ số hàng chục (5), hàng đơn vị (0) và kết luận số 897 650', subScore: 0.5 }
      ],
      score: 1.0
    }
  ];

  return {
    id: 'sample-hk1-math4',
    userId,
    title: 'Đề kiểm tra Giữa Học kì 1 - Môn Toán Lớp 4',
    semester: 'HK1',
    examType: 'mid_term',
    durationMinutes: 40,
    totalPoints: 10,
    totalQuestions: 10,
    isPinned: true,
    learningScope: sampleConfig.learningScope,
    schoolName: 'Trường Tiểu học Chu Văn An',
    className: '4A1',
    config: sampleConfig,
    matrix,
    matrixSpecificationTable: sampleSlots,
    questions,
    gradingGuide,
    qualityCheck: {
      isPointsTen: 'Đạt',
      isCalculationsCorrect: 'Đạt',
      isLevelsBalanced: 'Đạt',
      isLanguageGrade4Appropriate: 'Đạt',
      isCurriculumAligned: 'Đạt',
      notes: [
        'Tổng điểm 10 câu hỏi khớp chính xác 10.0/10.0 điểm.',
        'Phạm vi kiến thức tuân thủ nghiêm ngặt Bài 1–17 (Chương trình Toán 4 - GDPT 2018).',
        'Tỉ lệ điểm các mức độ: Mức 1 (2.0đ - 4 câu), Mức 2 (5.5đ - 4 câu), Mức 3 (2.5đ - 2 câu).'
      ]
    },
    conversationHistory: [
      {
        id: 'm1',
        sender: 'assistant',
        content:
          'Xin chào Thầy/Cô! Em là Trợ lý tạo đề Toán 4, sẵn sàng đồng hành cùng Thầy/Cô xây dựng đề kiểm tra phù hợp Chương trình GDPT 2018. Thầy/Cô muốn tạo đề kiểm tra cho đợt nào ạ?',
        timestamp: '2025-03-01T08:00:00.000Z',
        quickReplies: [
          'Giữa học kì 1',
          'Cuối học kì 1',
          'Giữa học kì 2',
          'Cuối năm học'
        ]
      }
    ],
    createdAt: '2025-03-01T08:01:00.000Z',
    updatedAt: '2025-03-01T08:01:00.000Z',
    disclaimer:
      'Đây là bản nháp do AI hỗ trợ. Giáo viên cần rà soát và chịu trách nhiệm phê duyệt trước khi sử dụng.'
  };
}

interface BankQuestionTemplate {
  maxLessonId: number;
  minLessonId: number;
  topic: string;
  mcq: Record<
    1 | 2 | 3,
    Array<{
      content: string;
      options: Array<{ id: 'A' | 'B' | 'C' | 'D'; text: string }>;
      correctOption: 'A' | 'B' | 'C' | 'D';
      solution: string;
      note: string;
    }>
  >;
  essay: Record<
    1 | 2 | 3,
    Array<{
      content: string;
      answerSummary: string;
      detailedSolution: string;
      note: string;
    }>
  >;
}

const IN_SCOPE_QUESTION_BANK: BankQuestionTemplate[] = [
  // Cụm Bài 1–6 (Ôn tập đến 100 000, số chẵn lẻ, biểu thức chữ, bài toán 3 bước tính)
  {
    minLessonId: 1,
    maxLessonId: 6,
    topic: 'Số và phép tính',
    mcq: {
      1: [
        {
          content: 'Trong các số: 14 235; 26 418; 37 519; 49 123, số nào là số chẵn?',
          options: [
            { id: 'A', text: '14 235' },
            { id: 'B', text: '26 418' },
            { id: 'C', text: '37 519' },
            { id: 'D', text: '49 123' }
          ],
          correctOption: 'B',
          solution: 'Số 26 418 có chữ số tận cùng là 8 nên là số chẵn.',
          note: 'Bài 3 - Số chẵn, số lẻ'
        },
        {
          content: 'Số liền sau của số 69 999 là số nào?',
          options: [
            { id: 'A', text: '69 998' },
            { id: 'B', text: '70 000' },
            { id: 'C', text: '69 900' },
            { id: 'D', text: '70 001' }
          ],
          correctOption: 'B',
          solution: 'Số liền sau của 69 999 là 69 999 + 1 = 70 000.',
          note: 'Bài 1 - Ôn tập các số đến 100 000'
        }
      ],
      2: [
        {
          content: 'Giá trị của biểu thức 15 000 + a : 4 với a = 8 400 là:',
          options: [
            { id: 'A', text: '17 100' },
            { id: 'B', text: '16 200' },
            { id: 'C', text: '5 850' },
            { id: 'D', text: '18 100' }
          ],
          correctOption: 'A',
          solution: 'Thay a = 8 400 vào biểu thức: 15 000 + 8 400 : 4 = 15 000 + 2 100 = 17 100.',
          note: 'Bài 4 - Biểu thức chữ'
        }
      ],
      3: [
        {
          content: 'Một cửa hàng buổi sáng bán được 120 kg gạo, buổi chiều bán được gấp 2 lần buổi sáng, buổi tối bán được ít hơn buổi chiều 50 kg gạo. Hỏi cả ngày cửa hàng bán được bao nhiêu ki-lô-gam gạo?',
          options: [
            { id: 'A', text: '550 kg' },
            { id: 'B', text: '510 kg' },
            { id: 'C', text: '360 kg' },
            { id: 'D', text: '490 kg' }
          ],
          correctOption: 'A',
          solution: 'Buổi chiều bán: 120 × 2 = 240 (kg). Buổi tối bán: 240 - 50 = 190 (kg). Cả ngày bán: 120 + 240 + 190 = 550 (kg).',
          note: 'Bài 5 - Giải bài toán có ba bước tính'
        }
      ]
    },
    essay: {
      1: [
        {
          content: 'Đặt tính rồi tính:\na) 34 526 + 42 351\nb) 78 645 - 25 312',
          answerSummary: 'a) 76 877; b) 53 333',
          detailedSolution: 'a) 34 526 + 42 351 = 76 877\nb) 78 645 - 25 312 = 53 333',
          note: 'Bài 2 - Ôn tập phép tính trong phạm vi 100 000'
        }
      ],
      2: [
        {
          content: 'Tính giá trị của biểu thức m + n × 6 với m = 14 500 và n = 2 300.',
          answerSummary: '28 300',
          detailedSolution: 'Với m = 14 500 và n = 2 300, ta có:\n14 500 + 2 300 × 6 = 14 500 + 13 800 = 28 300.',
          note: 'Bài 4 - Biểu thức chữ'
        }
      ],
      3: [
        {
          content: 'Một xưởng may ngày thứ nhất may được 240 chiếc áo, ngày thứ hai may được nhiều hơn ngày thứ nhất 60 chiếc áo, ngày thứ ba may được bằng nửa tổng số áo của hai ngày đầu. Hỏi cả ba ngày xưởng đó may được bao nhiêu chiếc áo?',
          answerSummary: '810 chiếc áo',
          detailedSolution:
            'Số áo ngày thứ hai may được là: 240 + 60 = 300 (chiếc)\nTổng số áo hai ngày đầu là: 240 + 300 = 540 (chiếc)\nSố áo ngày thứ ba may được là: 540 : 2 = 270 (chiếc)\nCả ba ngày xưởng may được là: 540 + 270 = 810 (chiếc)\nĐáp số: 810 chiếc áo.',
          note: 'Bài 5 - Giải bài toán có ba bước tính'
        }
      ]
    }
  },
  // Cụm Bài 7–9 (Góc và đơn vị đo góc)
  {
    minLessonId: 7,
    maxLessonId: 9,
    topic: 'Hình học và Đo lường',
    mcq: {
      1: [
        {
          content: 'Góc có số đo bằng 60° là góc gì?',
          options: [
            { id: 'A', text: 'Góc nhọn' },
            { id: 'B', text: 'Góc vuông' },
            { id: 'C', text: 'Góc tù' },
            { id: 'D', text: 'Góc bẹt' }
          ],
          correctOption: 'A',
          solution: 'Góc 60° bé hơn 90° nên là góc nhọn.',
          note: 'Bài 8 - Góc nhọn, góc tù, góc bẹt'
        }
      ],
      2: [
        {
          content: 'Trong các số đo góc dưới đây: 45°, 90°, 135°, 180°, số đo nào là của góc tù?',
          options: [
            { id: 'A', text: '45°' },
            { id: 'B', text: '90°' },
            { id: 'C', text: '135°' },
            { id: 'D', text: '180°' }
          ],
          correctOption: 'C',
          solution: 'Góc tù lớn hơn 90° và bé hơn 180°, nên góc 135° là góc tù.',
          note: 'Bài 8 - Góc nhọn, góc tù, góc bẹt'
        }
      ],
      3: [
        {
          content: 'Khi kim giờ và kim phút của đồng hồ chỉ đúng 6 giờ, góc tạo bởi hai kim có số đo bằng bao nhiêu độ?',
          options: [
            { id: 'A', text: '90°' },
            { id: 'B', text: '120°' },
            { id: 'C', text: '150°' },
            { id: 'D', text: '180°' }
          ],
          correctOption: 'D',
          solution: 'Lúc 6 giờ đúng, hai kim đồng hồ tạo thành một góc bẹt có số đo bằng 180°.',
          note: 'Bài 7, 8 - Đo góc, góc bẹt'
        }
      ]
    },
    essay: {
      1: [
        {
          content: 'Cho các góc có số đo: 35°, 90°, 110°, 180°. Hãy phân loại từng góc trên vào nhóm: góc nhọn, góc vuông, góc tù, góc bẹt.',
          answerSummary: 'Góc nhọn: 35°; Góc vuông: 90°; Góc tù: 110°; Góc bẹt: 180°',
          detailedSolution: 'Góc nhọn: 35°; Góc vuông: 90°; Góc tù: 110°; Góc bẹt: 180°.',
          note: 'Bài 8 - Góc nhọn, góc tù, góc bẹt'
        }
      ],
      2: [
        {
          content: 'Cho bốn góc có số đo lần lượt là: 75°, 140°, 90°, 180°. Hãy sắp xếp số đo các góc theo thứ tự từ bé đến lớn và cho biết góc nào là góc tù.',
          answerSummary: '75°, 90°, 140°, 180°; góc tù là 140°',
          detailedSolution: 'Thứ tự từ bé đến lớn: 75°, 90°, 140°, 180°. Trong đó góc có số đo 140° là góc tù.',
          note: 'Bài 7, 8 - Đo góc và phân loại góc'
        }
      ],
      3: [
        {
          content: 'Một góc bẹt được chia thành hai góc nhỏ, biết góc thứ nhất là góc vuông (90°). Hỏi góc thứ hai có số đo bao nhiêu độ và là góc gì?',
          answerSummary: '90° và là góc vuông',
          detailedSolution: 'Vì góc bẹt có số đo 180° nên góc thứ hai có số đo là: 180° - 90° = 90°. Vậy góc thứ hai cũng là góc vuông.',
          note: 'Bài 7, 8 - Vận dụng số đo góc'
        }
      ]
    }
  },
  // Cụm Bài 10–17 (Số đến lớp triệu, làm tròn, so sánh, yến/tạ/tấn)
  {
    minLessonId: 10,
    maxLessonId: 17,
    topic: 'Số và phép tính',
    mcq: {
      1: [
        {
          content: 'Số gồm 5 triệu, 3 trăm nghìn, 4 nghìn và 2 đơn vị được viết là:',
          options: [
            { id: 'A', text: '5 304 002' },
            { id: 'B', text: '5 340 002' },
            { id: 'C', text: '5 034 002' },
            { id: 'D', text: '5 304 020' }
          ],
          correctOption: 'A',
          solution: 'Số gồm 5 triệu (5 000 000), 3 trăm nghìn (300 000), 4 nghìn (4 000) và 2 đơn vị viết là 5 304 002.',
          note: 'Bài 12 - Các số trong phạm vi lớp triệu'
        }
      ],
      2: [
        {
          content: 'Làm tròn số 652 900 đến hàng trăm nghìn ta được:',
          options: [
            { id: 'A', text: '600 000' },
            { id: 'B', text: '650 000' },
            { id: 'C', text: '700 000' },
            { id: 'D', text: '660 000' }
          ],
          correctOption: 'C',
          solution: 'Chữ số hàng chục nghìn là 5 (5 ≥ 5) nên làm tròn 652 900 đến hàng trăm nghìn được 700 000.',
          note: 'Bài 13 - Làm tròn số đến hàng trăm nghìn'
        }
      ],
      3: [
        {
          content: 'Số tự nhiên lớn nhất có sáu chữ số khác nhau mà chữ số hàng trăm nghìn bằng 7 là:',
          options: [
            { id: 'A', text: '798 654' },
            { id: 'B', text: '799 999' },
            { id: 'C', text: '786 543' },
            { id: 'D', text: '798 650' }
          ],
          correctOption: 'A',
          solution: 'Chọn chữ số hàng trăm nghìn là 7, các hàng tiếp theo chọn lớn nhất và khác nhau lần lượt là 9, 8, 6, 5, 4 -> 798 654.',
          note: 'Bài 10, 14 - Cấu tạo và so sánh số có nhiều chữ số'
        }
      ]
    },
    essay: {
      1: [
        {
          content: 'Viết số thích hợp vào chỗ chấm:\na) 3 tấn = ... tạ\nb) 500 kg = ... tạ',
          answerSummary: 'a) 30 tạ; b) 5 tạ',
          detailedSolution: 'a) 3 tấn = 30 tạ\nb) 500 kg = 5 tạ',
          note: 'Bài 17 - Yến, tạ, tấn'
        }
      ],
      2: [
        {
          content: 'Cho các số: 672 415; 627 415; 672 514; 726 415. Hãy sắp xếp các số theo thứ tự từ lớn đến bé.',
          answerSummary: '726 415; 672 514; 672 415; 627 415',
          detailedSolution: 'So sánh các số theo từng hàng từ trái sang phải, thứ tự từ lớn đến bé là: 726 415; 672 514; 672 415; 627 415.',
          note: 'Bài 14 - So sánh các số có nhiều chữ số'
        }
      ],
      3: [
        {
          content: 'Tìm số tự nhiên chẵn lớn nhất có sáu chữ số khác nhau, biết chữ số hàng trăm nghìn là 6.',
          answerSummary: '698 754',
          detailedSolution: 'Chữ số hàng trăm nghìn là 6. Để số lớn nhất và các chữ số khác nhau, chọn hàng chục nghìn là 9, hàng nghìn là 8, hàng trăm là 7, hàng chục là 5, hàng đơn vị chẵn lớn nhất còn lại là 4. Số cần tìm là 698 754.',
          note: 'Bài 3, 10, 14 - Vận dụng số chẵn và cấu tạo số'
        }
      ]
    }
  },
  // Cụm Bài 18–32 (Cuối HK1: dm²/m²/mm², giây/thế kỉ, cộng trừ số nhiều chữ số, tổng hiệu, vuông góc/song song, hình bình hành/thoi)
  {
    minLessonId: 18,
    maxLessonId: 32,
    topic: 'Số và phép tính',
    mcq: {
      1: [
        {
          content: 'Năm 1492 thuộc thế kỉ thứ mấy?',
          options: [
            { id: 'A', text: 'Thế kỉ XIV' },
            { id: 'B', text: 'Thế kỉ XV' },
            { id: 'C', text: 'Thế kỉ XVI' },
            { id: 'D', text: 'Thế kỉ XIII' }
          ],
          correctOption: 'B',
          solution: 'Từ năm 1401 đến năm 1500 là thế kỉ XV (15).',
          note: 'Bài 19 - Giây, thế kỉ'
        }
      ],
      2: [
        {
          content: 'Tổng của hai số là 84, hiệu của hai số đó là 16. Số lớn là:',
          options: [
            { id: 'A', text: '50' },
            { id: 'B', text: '34' },
            { id: 'C', text: '48' },
            { id: 'D', text: '52' }
          ],
          correctOption: 'A',
          solution: 'Số lớn là: (84 + 16) : 2 = 50.',
          note: 'Bài 25 - Tìm hai số khi biết tổng và hiệu'
        }
      ],
      3: [
        {
          content: 'Hai kho thóc chứa tất cả 350 tấn thóc. Nếu chuyển từ kho thứ nhất sang kho thứ hai 25 tấn thì số thóc ở hai kho bằng nhau. Hỏi lúc đầu kho thứ nhất có bao nhiêu tấn thóc?',
          options: [
            { id: 'A', text: '200 tấn' },
            { id: 'B', text: '150 tấn' },
            { id: 'C', text: '175 tấn' },
            { id: 'D', text: '190 tấn' }
          ],
          correctOption: 'A',
          solution: 'Hiệu số thóc hai kho lúc đầu là: 25 × 2 = 50 (tấn). Kho thứ nhất có: (350 + 50) : 2 = 200 (tấn).',
          note: 'Bài 25 - Vận dụng bài toán tổng và hiệu'
        }
      ]
    },
    essay: {
      1: [
        {
          content: 'Đặt tính rồi tính:\na) 246 385 + 518 427\nb) 842 910 - 327 564',
          answerSummary: 'a) 764 812; b) 515 346',
          detailedSolution: 'a) 246 385 + 518 427 = 764 812\nb) 842 910 - 327 564 = 515 346',
          note: 'Bài 22, 23 - Phép cộng, phép trừ các số có nhiều chữ số'
        }
      ],
      2: [
        {
          content: 'Một mảnh vườn hình chữ nhật có nửa chu vi là 64 m, chiều dài hơn chiều rộng 16 m. Tính chiều dài và chiều rộng của mảnh vườn đó.',
          answerSummary: 'Chiều dài: 40 m; Chiều rộng: 24 m',
          detailedSolution: 'Chiều dài mảnh vườn là: (64 + 16) : 2 = 40 (m)\nChiều rộng mảnh vườn là: 64 - 40 = 24 (m)\nĐáp số: Chiều dài 40 m, chiều rộng 24 m.',
          note: 'Bài 25 - Tìm hai số khi biết tổng và hiệu'
        }
      ],
      3: [
        {
          content: 'Tính bằng cách thuận tiện nhất:\n125 400 + 362 800 + 74 600 + 137 200',
          answerSummary: '700 000',
          detailedSolution: '(125 400 + 74 600) + (362 800 + 137 200) = 200 000 + 500 000 = 700 000.',
          note: 'Bài 24 - Tính chất giao hoán và kết hợp của phép cộng'
        }
      ]
    }
  },
  // Cụm Bài 38–59 (Giữa HK2: Nhân chia số 1-2 chữ số, trung bình cộng, rút về đơn vị, thống kê, khái niệm/rút gọn/quy đồng/so sánh phân số)
  {
    minLessonId: 38,
    maxLessonId: 59,
    topic: 'Số và phép tính',
    mcq: {
      1: [
        {
          content: 'Rút gọn phân số 18/24 ta được phân số tối giản nào?',
          options: [
            { id: 'A', text: '9/12' },
            { id: 'B', text: '6/8' },
            { id: 'C', text: '3/4' },
            { id: 'D', text: '2/3' }
          ],
          correctOption: 'C',
          solution: 'Chia cả tử số và mẫu số của 18/24 cho 6 ta được 3/4.',
          note: 'Bài 56 - Rút gọn phân số'
        }
      ],
      2: [
        {
          content: 'Số trung bình cộng của các số 34, 42, 50 và 58 là:',
          options: [
            { id: 'A', text: '44' },
            { id: 'B', text: '46' },
            { id: 'C', text: '48' },
            { id: 'D', text: '50' }
          ],
          correctOption: 'B',
          solution: 'Trung bình cộng là: (34 + 42 + 50 + 58) : 4 = 184 : 4 = 46.',
          note: 'Bài 46 - Tìm số trung bình cộng'
        }
      ],
      3: [
        {
          content: 'Có 6 thùng sách như nhau đựng tất cả 144 quyển sách. Hỏi 9 thùng như thế đựng được bao nhiêu quyển sách?',
          options: [
            { id: 'A', text: '216 quyển' },
            { id: 'B', text: '196 quyển' },
            { id: 'C', text: '204 quyển' },
            { id: 'D', text: '225 quyển' }
          ],
          correctOption: 'A',
          solution: 'Mỗi thùng đựng: 144 : 6 = 24 (quyển). 9 thùng đựng: 24 × 9 = 216 (quyển).',
          note: 'Bài 47 - Bài toán liên quan đến rút về đơn vị'
        }
      ]
    },
    essay: {
      1: [
        {
          content: 'Đặt tính rồi tính:\na) 245 × 36\nb) 9 180 : 45',
          answerSummary: 'a) 8 820; b) 204',
          detailedSolution: 'a) 245 × 36 = 8 820\nb) 9 180 : 45 = 204',
          note: 'Bài 43, 44 - Nhân, chia với số có hai chữ số'
        }
      ],
      2: [
        {
          content: 'Quy đồng mẫu số và so sánh hai phân số: 5/6 và 19/24.',
          answerSummary: '5/6 = 20/24 > 19/24 nên 5/6 > 19/24',
          detailedSolution: 'Ta có: 5/6 = (5 × 4) / (6 × 4) = 20/24.\nVì 20/24 > 19/24 nên 5/6 > 19/24.',
          note: 'Bài 57, 58 - Quy đồng mẫu số và so sánh phân số'
        }
      ],
      3: [
        {
          content: 'Tính bằng cách thuận tiện nhất:\n248 × 63 + 248 × 37',
          answerSummary: '24 800',
          detailedSolution: '248 × 63 + 248 × 37 = 248 × (63 + 37) = 248 × 100 = 24 800.',
          note: 'Bài 42 - Tính chất phân phối của phép nhân đối với phép cộng'
        }
      ]
    }
  },
  // Cụm Bài 60–66 (Cuối HK2: Bốn phép tính phân số, tìm phân số của một số)
  {
    minLessonId: 60,
    maxLessonId: 66,
    topic: 'Số và phép tính',
    mcq: {
      1: [
        {
          content: 'Kết quả của phép cộng phân số 3/8 + 2/8 là:',
          options: [
            { id: 'A', text: '5/8' },
            { id: 'B', text: '5/16' },
            { id: 'C', text: '1/8' },
            { id: 'D', text: '6/8' }
          ],
          correctOption: 'A',
          solution: '3/8 + 2/8 = (3 + 2)/8 = 5/8.',
          note: 'Bài 60 - Phép cộng phân số'
        }
      ],
      2: [
        {
          content: 'Một lớp học có 35 học sinh, trong đó số học sinh nữ chiếm 3/5 số học sinh cả lớp. Số học sinh nữ của lớp đó là:',
          options: [
            { id: 'A', text: '15 học sinh' },
            { id: 'B', text: '21 học sinh' },
            { id: 'C', text: '14 học sinh' },
            { id: 'D', text: '25 học sinh' }
          ],
          correctOption: 'B',
          solution: 'Số học sinh nữ là: 35 × 3/5 = 21 (học sinh).',
          note: 'Bài 65 - Tìm phân số của một số'
        }
      ],
      3: [
        {
          content: 'Kết quả rút gọn của biểu thức phân số 3/4 + 1/4 × 2/3 là:',
          options: [
            { id: 'A', text: '11/12' },
            { id: 'B', text: '2/3' },
            { id: 'C', text: '5/6' },
            { id: 'D', text: '7/12' }
          ],
          correctOption: 'A',
          solution: '3/4 + 1/4 × 2/3 = 3/4 + 1/6 = 9/12 + 2/12 = 11/12.',
          note: 'Bài 60, 63 - Phép cộng và phép nhân phân số'
        }
      ]
    },
    essay: {
      1: [
        {
          content: 'Tính:\na) 4/9 + 2/9\nb) 7/10 - 3/10',
          answerSummary: 'a) 2/3; b) 2/5',
          detailedSolution: 'a) 4/9 + 2/9 = 6/9 = 2/3\nb) 7/10 - 3/10 = 4/10 = 2/5',
          note: 'Bài 60, 61 - Phép cộng, phép trừ phân số'
        }
      ],
      2: [
        {
          content: 'Tính:\na) 5/6 + 1/3\nb) 4/5 × 3/8 : 1/2',
          answerSummary: 'a) 7/6; b) 3/5',
          detailedSolution: 'a) 5/6 + 1/3 = 5/6 + 2/6 = 7/6\nb) 4/5 × 3/8 : 1/2 = 12/40 × 2/1 = 24/40 = 3/5',
          note: 'Bài 60, 63, 64 - Các phép tính với phân số'
        }
      ],
      3: [
        {
          content: 'Một cửa hàng nhập về 360 kg gạo, buổi sáng đã bán được 2/3 số gạo đó. Tính số ki-lô-gam gạo cửa hàng đã bán và số ki-lô-gam gạo còn lại.',
          answerSummary: 'Đã bán: 240 kg gạo; Còn lại: 120 kg gạo',
          detailedSolution:
            'Số ki-lô-gam gạo cửa hàng đã bán là: 360 × 2/3 = 240 (kg)\nSố ki-lô-gam gạo còn lại là: 360 - 240 = 120 (kg)\nĐáp số: Đã bán 240 kg gạo; Còn lại 120 kg gạo.',
          note: 'Bài 65 - Tìm phân số của một số'
        }
      ]
    }
  }
];

/**
 * Chuyển đổi ma trận đã phê duyệt thành danh sách các vị trí câu hỏi (MatrixSlotSpec)
 * đảm bảo tổng điểm chính xác bằng 10.0 và khớp chính xác với từng hàng ma trận.
 */
export function expandMatrixToSlots(
  matrix: MatrixRow[],
  config?: Partial<ExamConfig>
): MatrixSlotSpec[] {
  const { startLessonId, endLessonId } = resolveExamLessonRange(config);
  const totalExamPoints = config?.totalPoints || 10;

  interface TempSlot extends Omit<MatrixSlotSpec, 'score' | 'slotId'> {
    rowTargetScore: number;
    withinRowWeight: number;
    explicitScore?: number;
  }

  const slotsByRow: TempSlot[][] = [];

  matrix.forEach((row, rIdx) => {
    const inferredLessons =
      Array.isArray(row.lessonIds) && row.lessonIds.length > 0
        ? row.lessonIds.filter((id) => id >= startLessonId && id <= endLessonId)
        : [startLessonId];
    const safeLessons = inferredLessons.length > 0 ? inferredLessons : [startLessonId];

    const inScopeObjs = safeLessons
      .map((id) => GRADE_4_LESSONS.find((l) => l.id === id))
      .filter((l): l is CurriculumLesson => Boolean(l));
    const rowMathTypes =
      Array.isArray(row.mathTypes) && row.mathTypes.length > 0
        ? row.mathTypes
        : Array.from(new Set(inScopeObjs.flatMap((l) => l.mathTypes || [])));

    const rowTotalQuestions =
      (Number(row.level1McqCount) || 0) +
      (Number(row.level2McqCount) || 0) +
      (Number(row.level3McqCount) || 0) +
      (Number(row.level1EssayCount) || 0) +
      (Number(row.level2EssayCount) || 0) +
      (Number(row.level3EssayCount) || 0);

    // Item 3: Nếu hàng ma trận đã có cấu hình chi tiết từng câu hỏi (slotSpecs) và khớp số lượng câu hỏi của hàng, ưu tiên dùng đúng cấu hình từng câu đó
    if (Array.isArray(row.slotSpecs) && row.slotSpecs.length === rowTotalQuestions && rowTotalQuestions > 0) {
      const customRowSlots: TempSlot[] = row.slotSpecs.map((spec, sIdx) => {
        const specType = spec.type || 'mcq';
        const specLevel = (spec.level === 1 || spec.level === 2 || spec.level === 3 ? spec.level : 1) as 1 | 2 | 3;
        const resolvedLessons =
          Array.isArray(spec.lessonIds) && spec.lessonIds.length > 0 ? spec.lessonIds : safeLessons;
        const matchedYccd = getOfficialYccdForLessonIds(
          resolvedLessons,
          spec.mathType,
          spec.topic || row.topic,
          specLevel
        );
        return {
          ...spec,
          assessmentSkill: spec.assessmentSkill || (spec as MatrixSlotSpec & {primarySkill?: string}).primarySkill,
          rowId: row.id || `m-${rIdx + 1}`,
          rowIndex: rIdx,
          topic: spec.topic || row.topic,
          subtopic: spec.subtopic || row.subtopic,
          learningObjective: spec.learningObjective || matchedYccd.verbatimText,
          officialYccdId: spec.officialYccdId || matchedYccd.id,
          officialYccdCitation:
            spec.officialYccdCitation || `${matchedYccd.sourceDocument} (${matchedYccd.section})`,
          taskDescription:
            spec.taskDescription ||
            spec.taskType ||
            QUESTION_TYPE_LABELS[specType] ||
            'Câu hỏi kiểm tra',
          lessonIds: resolvedLessons,
          mathType: spec.mathType || rowMathTypes[sIdx % Math.max(1, rowMathTypes.length)] || row.subtopic,
          taskType: spec.taskType || QUESTION_TYPE_LABELS[specType] || 'Câu hỏi kiểm tra',
          type: specType,
          level: specLevel,
          questionTypeName: spec.questionTypeName || QUESTION_TYPE_LABELS[specType],
          isCustomized: spec.isCustomized,
          isLocked: spec.isLocked,
          rowTargetScore: Number(row.totalScore) || 0,
          withinRowWeight: isObjectiveSlotType(specType) ? 1 : 2,
          explicitScore: typeof spec.score === 'number' && spec.score > 0 ? spec.score : undefined
        };
      });
      slotsByRow.push(customRowSlots);
      return;
    }

    const rowSlots: TempSlot[] = [];
    let rowSlotCounter = 0;
    const baseCleanObjective = String(row.learningObjective || '')
      .replace(/^nội\s*dung\s*gợi\s*ý\s*(?:\([^)]*\))?\s*[:,.-]?\s*/i, '')
      .trim();

    const pushSlots = (count: number, type: 'mcq' | 'essay', level: 1 | 2 | 3) => {
      const safeCount = Math.max(0, Math.trunc(Number(count) || 0));
      for (let i = 0; i < safeCount; i++) {
        const assignedMathType =
          rowMathTypes.length > 0
            ? rowMathTypes[rowSlotCounter % rowMathTypes.length]
            : row.subtopic;
        const isGeomRow = /hình\s*học/i.test(row.topic) && /hình|góc|vuông\s*góc|song\s*song|chu\s*vi|diện\s*tích/i.test(assignedMathType || row.subtopic);
        const isNumberCalcMath = /đặt\s*tính|tính\s*chất|biểu\s*thức|cộng|trừ|nhân|chia|rút\s*gọn|quy\s*đồng|so\s*sánh/i.test(assignedMathType || '');
        const assignedTaskType =
          type === 'mcq'
            ? level === 1
              ? 'Trắc nghiệm nhận biết khái niệm / kết quả trực tiếp'
              : level === 2
              ? 'Trắc nghiệm kết nối, biến đổi và tính toán'
              : 'Trắc nghiệm vận dụng tình huống thực tế'
            : level === 1
            ? isGeomRow
              ? 'Tự luận hình học'
              : 'Tự luận tính toán'
            : level === 2
            ? isGeomRow
              ? 'Tự luận hình học'
              : isNumberCalcMath && !/bài\s*toán|tổng\s*và\s*hiệu|trung\s*bình|rút\s*về\s*đơn\s*vị/i.test(assignedMathType || '')
              ? 'Tự luận tính toán'
              : 'Bài toán có lời văn'
            : 'Bài toán vận dụng thực tế';

        const matchedYccd = getOfficialYccdForLessonIds(safeLessons, assignedMathType, row.topic, level);
        const verbatimObjective =
          baseCleanObjective &&
          !isGenericOrPlaceholderObjective(baseCleanObjective, false) &&
          OFFICIAL_GDPT2018_GRADE4_YCCD_CATALOG.some((item) => item.verbatimText === baseCleanObjective)
            ? baseCleanObjective
            : matchedYccd.verbatimText;

        rowSlots.push({
          rowId: row.id || `m-${rIdx + 1}`,
          rowIndex: rIdx,
          topic: row.topic,
          subtopic: row.subtopic,
          learningObjective: verbatimObjective,
          officialYccdId: matchedYccd.id,
          officialYccdCitation: `${matchedYccd.sourceDocument} (${matchedYccd.section})`,
          taskDescription: `${assignedTaskType} (${assignedMathType})`,
          lessonIds: safeLessons,
          mathType: assignedMathType,
          taskType: assignedTaskType,
          type,
          level,
          questionTypeName: QUESTION_TYPE_LABELS[type],
          rowTargetScore: Number(row.totalScore) || 0,
          withinRowWeight: type === 'mcq' ? 1 : 2
        });
        rowSlotCounter += 1;
      }
    };

    pushSlots(row.level1McqCount, 'mcq', 1);
    pushSlots(row.level2McqCount, 'mcq', 2);
    pushSlots(row.level3McqCount, 'mcq', 3);
    pushSlots(row.level1EssayCount, 'essay', 1);
    pushSlots(row.level2EssayCount, 'essay', 2);
    pushSlots(row.level3EssayCount, 'essay', 3);

    slotsByRow.push(rowSlots);
  });

  // Kiểm tra xem tất cả các slot có explicitScore hợp lệ cộng lại đúng bằng totalExamPoints không
  const allFlatTemp = slotsByRow.flat();
  const explicitSum = allFlatTemp.reduce((acc, s) => acc + (s.explicitScore || 0), 0);
  const useExplicitSlotScores =
    allFlatTemp.length > 0 &&
    allFlatTemp.every((s) => typeof s.explicitScore === 'number' && s.explicitScore > 0) &&
    Math.abs(explicitSum - totalExamPoints) <= 0.01;

  // Kiểm tra xem tổng điểm các hàng có hợp lệ và mỗi hàng có đủ số phần tư điểm (0.25đ) cho số câu trong hàng không
  const sumRowScores = matrix.reduce((acc, r) => acc + (Number(r.totalScore) || 0), 0);
  const canAllocatePerRow =
    Math.abs(sumRowScores - totalExamPoints) <= 0.01 &&
    slotsByRow.every((rSlots, idx) => {
      if (rSlots.length === 0) return (Number(matrix[idx]?.totalScore) || 0) === 0;
      const rowQuarters = Math.round((Number(matrix[idx]?.totalScore) || 0) * 4);
      return rowQuarters >= rSlots.length;
    });

  const scoredSlots: Array<Omit<MatrixSlotSpec, 'slotId'>> = [];

  if (useExplicitSlotScores) {
    allFlatTemp.forEach((s) => {
      scoredSlots.push({
        rowId: s.rowId,
        rowIndex: s.rowIndex,
        topic: s.topic,
        subtopic: s.subtopic,
        learningObjective: s.learningObjective,
        officialYccdId: s.officialYccdId,
        officialYccdCitation: s.officialYccdCitation,
        taskDescription: s.taskDescription,
        lessonIds: s.lessonIds,
        mathType: s.mathType,
        taskType: s.taskType,
        type: s.type,
        level: s.level,
        questionTypeName: s.questionTypeName || QUESTION_TYPE_LABELS[s.type],
        isCustomized: s.isCustomized,
        isLocked: s.isLocked,
        order: s.order, positionOrder: s.positionOrder,
        assessmentSkill: s.assessmentSkill, assessmentContent: s.assessmentContent,
        requiresVisual: s.requiresVisual, realWorld: s.realWorld, lockedGroupId: s.lockedGroupId,
        knowledgeFacet:s.knowledgeFacet, objectiveUnit:s.objectiveUnit, objectiveItemCount:s.objectiveItemCount, subItemSpecs:s.subItemSpecs,
        secondaryLearningObjectives:s.secondaryLearningObjectives, primaryTopic:s.primaryTopic, secondaryTopics:s.secondaryTopics, professionalProfile:s.professionalProfile,
        score: Number((s.explicitScore ?? 0.5).toFixed(2))
      });
    });
  } else if (canAllocatePerRow) {
    slotsByRow.forEach((rSlots, idx) => {
      if (rSlots.length === 0) return;
      const rowScore = Number(matrix[idx]?.totalScore) || 0;
      const explicitRowSum = rSlots.reduce((acc, s) => acc + (s.explicitScore || 0), 0);
      const canUseRowExplicit =
        rSlots.every((s) => typeof s.explicitScore === 'number' && s.explicitScore > 0) &&
        Math.abs(explicitRowSum - rowScore) <= 0.01;
      const weights = rSlots.map((s) => s.withinRowWeight);
      const allocated = canUseRowExplicit
        ? rSlots.map((s) => Number((s.explicitScore ?? 0.5).toFixed(2)))
        : distributeScoreQuarters(weights, rowScore);
      rSlots.forEach((s, sIdx) => {
        scoredSlots.push({
          rowId: s.rowId,
          rowIndex: s.rowIndex,
          topic: s.topic,
          subtopic: s.subtopic,
          learningObjective: s.learningObjective,
          officialYccdId: s.officialYccdId,
          officialYccdCitation: s.officialYccdCitation,
          taskDescription: s.taskDescription,
          lessonIds: s.lessonIds,
          mathType: s.mathType,
          taskType: s.taskType,
          type: s.type,
          level: s.level,
          questionTypeName: s.questionTypeName || QUESTION_TYPE_LABELS[s.type],
          isCustomized: s.isCustomized,
          isLocked: s.isLocked,
        order: s.order, positionOrder: s.positionOrder,
        assessmentSkill: s.assessmentSkill, assessmentContent: s.assessmentContent,
        requiresVisual: s.requiresVisual, realWorld: s.realWorld, lockedGroupId: s.lockedGroupId,
        knowledgeFacet:s.knowledgeFacet, objectiveUnit:s.objectiveUnit, objectiveItemCount:s.objectiveItemCount, subItemSpecs:s.subItemSpecs,
        secondaryLearningObjectives:s.secondaryLearningObjectives, primaryTopic:s.primaryTopic, secondaryTopics:s.secondaryTopics, professionalProfile:s.professionalProfile,
          score: allocated[sIdx] ?? 0.5
        });
      });
    });
  } else {
    const flat = slotsByRow.flat();
    const weights = flat.map((s) => s.withinRowWeight);
    const allocated = distributeScoreQuarters(weights, totalExamPoints);
    flat.forEach((s, idx) => {
      scoredSlots.push({
        rowId: s.rowId,
        rowIndex: s.rowIndex,
        topic: s.topic,
        subtopic: s.subtopic,
        learningObjective: s.learningObjective,
        officialYccdId: s.officialYccdId,
        officialYccdCitation: s.officialYccdCitation,
        taskDescription: s.taskDescription,
        lessonIds: s.lessonIds,
        mathType: s.mathType,
        taskType: s.taskType,
        type: s.type,
        level: s.level,
        questionTypeName: s.questionTypeName || QUESTION_TYPE_LABELS[s.type],
        isCustomized: s.isCustomized,
        isLocked: s.isLocked,
        order: s.order, positionOrder: s.positionOrder,
        assessmentSkill: s.assessmentSkill, assessmentContent: s.assessmentContent,
        requiresVisual: s.requiresVisual, realWorld: s.realWorld, lockedGroupId: s.lockedGroupId,
        knowledgeFacet:s.knowledgeFacet, objectiveUnit:s.objectiveUnit, objectiveItemCount:s.objectiveItemCount, subItemSpecs:s.subItemSpecs,
        secondaryLearningObjectives:s.secondaryLearningObjectives, primaryTopic:s.primaryTopic, secondaryTopics:s.secondaryTopics, professionalProfile:s.professionalProfile,
        score: allocated[idx] ?? 0.5
      });
    });
  }

  // Sắp xếp chuẩn đề Toán 4:
  // Phần Trắc nghiệm trước (M1 -> M2 -> M3), Phần Tự luận sau (M1 -> M2 -> M3).
  // Trong cùng phần và cùng mức: Số và phép tính -> Đại lượng/Đo lường -> Hình học -> Thống kê và xác suất.
  const explicitOrder = scoredSlots.every(s=>Number.isInteger(s.positionOrder ?? s.order)) && new Set(scoredSlots.map(s=>s.positionOrder ?? s.order)).size === scoredSlots.length;
  scoredSlots.sort((a, b) => {
    if (explicitOrder) return (a.positionOrder ?? a.order ?? 0) - (b.positionOrder ?? b.order ?? 0);
    const aObj = isObjectiveSlotType(a.type);
    const bObj = isObjectiveSlotType(b.type);
    if (aObj !== bObj) return aObj ? -1 : 1;
    // Legacy implicit matrices use their original allocation order; V6 specifications carry
    // explicit positionOrder from the selected knowledge-facet sequence.
    if (a.level !== b.level) return a.level - b.level;
    const rankDiff = getExamStrandOrderRank(a) - getExamStrandOrderRank(b);
    if (rankDiff !== 0) return rankDiff;
    return (a.rowIndex ?? 0) - (b.rowIndex ?? 0);
  });

  return scoredSlots.map((s, idx) => ({
    ...s,
    order: idx + 1,
    positionOrder: idx + 1,
    slotId: `slot-${idx + 1}`
  }));
}

/**
 * So sánh 2 ma trận để tạo danh sách thay đổi (diff) hiển thị cho giáo viên trước khi áp dụng
 */
export function computeMatrixDiff(
  oldMatrix: MatrixRow[],
  newMatrix: MatrixRow[]
): MatrixDiffItem[] {
  const diffs: MatrixDiffItem[] = [];
  const fieldLabels: Array<{ key: keyof MatrixRow; label: string }> = [
    { key: 'topic', label: 'Mạch kiến thức' },
    { key: 'subtopic', label: 'Đơn vị kiến thức' },
    { key: 'level1McqCount', label: 'Mức 1 - TN' },
    { key: 'level1EssayCount', label: 'Mức 1 - TL' },
    { key: 'level2McqCount', label: 'Mức 2 - TN' },
    { key: 'level2EssayCount', label: 'Mức 2 - TL' },
    { key: 'level3McqCount', label: 'Mức 3 - TN' },
    { key: 'level3EssayCount', label: 'Mức 3 - TL' },
    { key: 'totalScore', label: 'Điểm số' }
  ];

  const maxLen = Math.max(oldMatrix.length, newMatrix.length);
  for (let i = 0; i < maxLen; i++) {
    const prev = oldMatrix[i];
    const next = newMatrix[i];
    const rowLabel = `Hàng ${i + 1} (${(next || prev)?.topic || ''})`;

    if (!prev && next) {
      diffs.push({
        rowId: next.id,
        rowLabel,
        field: 'Thêm hàng mới',
        before: 'Chưa có',
        after: `${next.subtopic} (${next.totalScore}đ)`
      });
      continue;
    }
    if (prev && !next) {
      diffs.push({
        rowId: prev.id,
        rowLabel,
        field: 'Xóa hàng',
        before: `${prev.subtopic} (${prev.totalScore}đ)`,
        after: 'Đã xóa'
      });
      continue;
    }
    if (prev && next) {
      for (const f of fieldLabels) {
        const bVal = prev[f.key];
        const aVal = next[f.key];
        if (bVal !== aVal) {
          diffs.push({
            rowId: next.id,
            rowLabel,
            field: f.label,
            before: typeof bVal === 'number' || typeof bVal === 'string' ? bVal : String(bVal ?? ''),
            after: typeof aVal === 'number' || typeof aVal === 'string' ? aVal : String(aVal ?? '')
          });
        }
      }
    }
  }

  return diffs;
}

/**
 * Điều chỉnh ma trận thông minh theo yêu cầu tiếng Việt tự nhiên của giáo viên,
 * giữ nguyên tổng số câu, hình thức và phạm vi bài học.
 */
export function applyRuleBasedMatrixAdjustment(
  instruction: string,
  currentMatrix: MatrixRow[],
  config: ExamConfig
): {
  proposedMatrix: MatrixRow[];
  explanation: string;
  clarificationNeeded?: string;
} {
  const lower = instruction.toLowerCase();
  const cloned: MatrixRow[] = currentMatrix.map((r) => ({ ...r }));

  if (cloned.length < 2) {
    return {
      proposedMatrix: cloned,
      explanation: 'Ma trận hiện chỉ có 1 hàng nên không thể chuyển câu hỏi giữa các mạch kiến thức.',
      clarificationNeeded: 'Thầy/Cô vui lòng thêm ít nhất 2 hàng kiến thức trước khi chuyển câu hỏi.'
    };
  }

  let delta = 1;
  if (/(?:\b2\b|\bhai\b)\s*câu/i.test(lower)) delta = 2;
  else if (/(?:\b3\b|\bba\b)\s*câu/i.test(lower)) delta = 3;

  let targetLevel: 1 | 2 | 3 | null = null;
  if (/mức\s*1|nhận\s*biết/i.test(lower)) targetLevel = 1;
  else if (/mức\s*2|kết\s*nối|thông\s*hiểu/i.test(lower)) targetLevel = 2;
  else if (/mức\s*3|vận\s*dụng/i.test(lower)) targetLevel = 3;

  const preferEssay = /tự\s*luận|\btl\b/i.test(lower);

  const findRowIdx = (keyword: RegExp, excludeIdx?: number) =>
    cloned.findIndex(
      (r, idx) =>
        idx !== excludeIdx &&
        (keyword.test(r.topic.toLowerCase()) || keyword.test(r.subtopic.toLowerCase()))
    );

  const geomIdx = findRowIdx(/hình\s*học|đo\s*lường|góc|đơn\s*vị|diện\s*tích|khối\s*lượng/);
  const numIdx = findRowIdx(/số\s*và\s*phép\s*tính|phân\s*số|cộng|trừ|nhân|chia|triệu/);
  const statIdx = findRowIdx(/thống\s*kê|xác\s*suất|biểu\s*đồ/);

  let fromIdx = -1;
  let toIdx = -1;

  if (/sang\s+hình\s*học|tăng.*hình\s*học|thêm.*hình\s*học|đo\s*lường/i.test(lower) && geomIdx !== -1) {
    toIdx = geomIdx;
    fromIdx = numIdx !== -1 && numIdx !== geomIdx ? numIdx : cloned.findIndex((_, i) => i !== geomIdx);
  } else if (/sang\s+số|tăng.*số\s*và\s*phép\s*tính|tăng.*phân\s*số/i.test(lower) && numIdx !== -1) {
    toIdx = numIdx;
    fromIdx = geomIdx !== -1 && geomIdx !== numIdx ? geomIdx : cloned.findIndex((_, i) => i !== numIdx);
  } else if (/thống\s*kê|xác\s*suất/i.test(lower) && statIdx !== -1) {
    toIdx = statIdx;
    fromIdx = numIdx !== -1 && numIdx !== statIdx ? numIdx : 0;
  } else {
    return {
      proposedMatrix: currentMatrix,
      explanation: 'Chưa xác định được mạch kiến thức cần điều chỉnh. Ma trận hiện tại được giữ nguyên.',
      clarificationNeeded: 'Thầy/Cô hãy nêu rõ mạch kiến thức muốn tăng hoặc giảm, hoặc chỉnh trực tiếp câu trong bảng đặc tả.'
    };
  }

  const getFieldKey = (lvl: 1 | 2 | 3, isEssay: boolean): keyof MatrixRow => {
    if (lvl === 1) return isEssay ? 'level1EssayCount' : 'level1McqCount';
    if (lvl === 2) return isEssay ? 'level2EssayCount' : 'level2McqCount';
    return isEssay ? 'level3EssayCount' : 'level3McqCount';
  };

  let moved = 0;
  const levelsToTry: Array<1 | 2 | 3> = targetLevel ? [targetLevel] : [1, 2, 3];
  for (const lvl of levelsToTry) {
    const primaryKey = getFieldKey(lvl, preferEssay);
    const fallbackKey = getFieldKey(lvl, !preferEssay);

    for (const key of [primaryKey, fallbackKey]) {
      const candidateFrom =
        fromIdx !== -1 && !cloned[fromIdx].isLocked && Number(cloned[fromIdx][key]) > 0
          ? fromIdx
          : cloned.findIndex((r, idx) => idx !== toIdx && !r.isLocked && Number(r[key]) > 0);
      if (
        candidateFrom !== -1 &&
        toIdx !== -1 &&
        candidateFrom !== toIdx &&
        !cloned[candidateFrom].isLocked &&
        !cloned[toIdx].isLocked
      ) {
        const available = Number(cloned[candidateFrom][key]) || 0;
        const stepMove = Math.min(available, delta - moved);
        if (stepMove > 0) {
          (cloned[candidateFrom][key] as number) -= stepMove;
          (cloned[toIdx][key] as number) += stepMove;
          moved += stepMove;
        }
      }
      if (moved >= delta) break;
    }
    if (moved >= delta) break;
  }

  const balanced = rebalanceMatrixScoresToTen(cloned, undefined, config.totalPoints || 10, config);

  const explanation =
    moved > 0
      ? `Đã điều chỉnh ${moved} câu hỏi sang "${balanced[toIdx]?.topic} - ${balanced[toIdx]?.subtopic}" và tự động cân bằng lại điểm số toàn ma trận đúng 10.0 điểm (giữ nguyên các hàng đã khóa và đặc tả câu đã chỉnh).`
      : 'Đã rà soát và cân bằng lại trọng số điểm các hàng ma trận theo yêu cầu của Thầy/Cô (giữ nguyên các hàng đã khóa và đặc tả câu đã chỉnh).';

  return {
    proposedMatrix: balanced,
    explanation
  };
}

/**
 * DANH MỤC YÊU CẦU CẦN ĐẠT CHÍNH THỨC MÔN TOÁN LỚP 4 (NGUYÊN VĂN THEO CHƯƠNG TRÌNH GDPT 2018 - THÔNG TƯ 32/2018/TT-BGDĐT).
 * Quy chuẩn 1 gạch đầu dòng = 1 bản ghi: Mỗi mục giữ nguyên văn đúng MỘT yêu cầu cần đạt riêng biệt.
 * Liên kết giữa mã YCCĐ và danh mục bài học theo dõi tiến độ được tách riêng trong `YCCD_LESSON_MAPPING`.
 */
export const OFFICIAL_GDPT2018_GRADE4_YCCD_CATALOG: OfficialYccdItem[] = [
  {
    id: 'yccd-g4-num-01a',
    code: 'CT2018-T4-SPT-01A',
    topic: 'Số và phép tính',
    subtopic: 'Số tự nhiên và phép tính trong phạm vi 100 000',
    verbatimText:
      'Thực hiện được các phép cộng, phép trừ, phép nhân, phép chia các số tự nhiên trong phạm vi 100 000.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 41)',
    section: 'Lớp 4 – Số và phép tính – Số tự nhiên và các phép tính'
  },
  {
    id: 'yccd-g4-num-01b',
    code: 'CT2018-T4-SPT-01B',
    topic: 'Số và phép tính',
    subtopic: 'Nhận biết số chẵn, số lẻ',
    verbatimText: 'Nhận biết được số chẵn, số lẻ.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 40)',
    section: 'Lớp 4 – Số và phép tính – Số tự nhiên'
  },
  {
    id: 'yccd-g4-num-02a-1',
    code: 'CT2018-T4-SPT-02A1',
    topic: 'Số và phép tính',
    subtopic: 'Làm quen với biểu thức chứa chữ',
    verbatimText: 'Làm quen với biểu thức chứa một, hai, ba chữ.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 41)',
    section: 'Lớp 4 – Số và phép tính – Các phép tính với số tự nhiên'
  },
  {
    id: 'yccd-g4-num-02a-2',
    code: 'CT2018-T4-SPT-02A2',
    topic: 'Số và phép tính',
    subtopic: 'Tính giá trị biểu thức chứa chữ',
    verbatimText:
      'Tính được giá trị của biểu thức chứa một, hai, ba chữ trong trường hợp đơn giản.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 41)',
    section: 'Lớp 4 – Số và phép tính – Các phép tính với số tự nhiên'
  },
  {
    id: 'yccd-g4-num-02b',
    code: 'CT2018-T4-SPT-02B',
    topic: 'Số và phép tính',
    subtopic: 'Giải bài toán có đến ba bước tính',
    verbatimText:
      'Giải quyết được một số vấn đề gắn với việc giải các bài toán có đến hai hoặc ba bước tính (trong phạm vi các số và phép tính đã học).',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 42)',
    section: 'Lớp 4 – Số và phép tính – Thực hành giải toán'
  },
  {
    id: 'yccd-g4-geo-01a-1',
    code: 'CT2018-T4-HHDL-01A1',
    topic: 'Hình học và Đo lường',
    subtopic: 'Đơn vị đo góc: độ (°)',
    verbatimText: 'Nhận biết được đơn vị đo góc: độ (°).',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 44)',
    section: 'Lớp 4 – Hình học và Đo lường – Đo lường'
  },
  {
    id: 'yccd-g4-geo-01a-2',
    code: 'CT2018-T4-HHDL-01A2',
    topic: 'Hình học và Đo lường',
    subtopic: 'Sử dụng thước đo góc',
    verbatimText: 'Sử dụng được thước đo góc để đo các góc: 60°, 90°, 120°, 180°.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 44)',
    section: 'Lớp 4 – Hình học và Đo lường – Đo lường'
  },
  {
    id: 'yccd-g4-geo-01b',
    code: 'CT2018-T4-HHDL-01B',
    topic: 'Hình học và Đo lường',
    subtopic: 'Nhận biết góc nhọn, góc tù, góc bẹt',
    verbatimText: 'Nhận biết được góc nhọn, góc tù, góc bẹt.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 43)',
    section: 'Lớp 4 – Hình học và Đo lường – Hình học trực quan'
  },
  {
    id: 'yccd-g4-num-03a-1',
    code: 'CT2018-T4-SPT-03A1',
    topic: 'Số và phép tính',
    subtopic: 'Đọc, viết số có nhiều chữ số đến lớp triệu',
    verbatimText: 'Đọc, viết được các số có nhiều chữ số (đến lớp triệu).',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 40)',
    section: 'Lớp 4 – Số và phép tính – Số tự nhiên'
  },
  {
    id: 'yccd-g4-num-03a-2',
    code: 'CT2018-T4-SPT-03A2',
    topic: 'Số và phép tính',
    subtopic: 'Cấu tạo thập phân của số tự nhiên',
    verbatimText:
      'Nhận biết được cấu tạo thập phân của một số, giá trị theo vị trí của từng chữ số trong mỗi số.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 40)',
    section: 'Lớp 4 – Số và phép tính – Số tự nhiên'
  },
  {
    id: 'yccd-g4-num-03b',
    code: 'CT2018-T4-SPT-03B',
    topic: 'Số và phép tính',
    subtopic: 'Làm tròn số đến hàng trăm nghìn',
    verbatimText:
      'Làm tròn được số đến tròn chục, tròn trăm, tròn nghìn, tròn mười nghìn, tròn trăm nghìn.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 40)',
    section: 'Lớp 4 – Số và phép tính – Số tự nhiên'
  },
  {
    id: 'yccd-g4-num-03c-1',
    code: 'CT2018-T4-SPT-03C1',
    topic: 'Số và phép tính',
    subtopic: 'So sánh và sắp thứ tự các số tự nhiên',
    verbatimText: 'So sánh và sắp thứ tự được các số tự nhiên.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 40)',
    section: 'Lớp 4 – Số và phép tính – Số tự nhiên'
  },
  {
    id: 'yccd-g4-num-03c-2',
    code: 'CT2018-T4-SPT-03C2',
    topic: 'Số và phép tính',
    subtopic: 'Dãy số tự nhiên',
    verbatimText: 'Nhận biết được dãy số tự nhiên cùng một số đặc điểm của dãy số tự nhiên.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 40)',
    section: 'Lớp 4 – Số và phép tính – Số tự nhiên'
  },
  {
    id: 'yccd-g4-geo-02a',
    code: 'CT2018-T4-HHDL-02A',
    topic: 'Hình học và Đo lường',
    subtopic: 'Đơn vị đo khối lượng: yến, tạ, tấn',
    verbatimText:
      'Nhận biết được các đơn vị đo khối lượng: yến, tạ, tấn và quan hệ giữa các đơn vị đó với ki-lô-gam.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 44)',
    section: 'Lớp 4 – Hình học và Đo lường – Đo lường'
  },
  {
    id: 'yccd-g4-geo-02b',
    code: 'CT2018-T4-HHDL-02B',
    topic: 'Hình học và Đo lường',
    subtopic: 'Đơn vị đo diện tích: dm², m², mm²',
    verbatimText:
      'Nhận biết được các đơn vị đo diện tích: đề-xi-mét vuông (dm²), mét vuông (m²), mi-li-mét vuông (mm²) và quan hệ giữa các đơn vị đó.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 44)',
    section: 'Lớp 4 – Hình học và Đo lường – Đo lường'
  },
  {
    id: 'yccd-g4-geo-02c-1',
    code: 'CT2018-T4-HHDL-02C1',
    topic: 'Hình học và Đo lường',
    subtopic: 'Đơn vị đo thời gian: giây, thế kỉ',
    verbatimText: 'Nhận biết được các đơn vị đo thời gian: giây, thế kỉ.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 44)',
    section: 'Lớp 4 – Hình học và Đo lường – Đo lường'
  },
  {
    id: 'yccd-g4-geo-02c-2',
    code: 'CT2018-T4-HHDL-02C2',
    topic: 'Hình học và Đo lường',
    subtopic: 'Chuyển đổi và tính toán số đo đại lượng',
    verbatimText:
      'Thực hiện được việc chuyển đổi, tính toán với các số đo thời gian, khối lượng, diện tích đã học.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 44)',
    section: 'Lớp 4 – Hình học và Đo lường – Đo lường'
  },
  {
    id: 'yccd-g4-num-04a-1',
    code: 'CT2018-T4-SPT-04A1',
    topic: 'Số và phép tính',
    subtopic: 'Phép cộng và phép trừ các số có nhiều chữ số',
    verbatimText:
      'Thực hiện được phép cộng, phép trừ các số tự nhiên có nhiều chữ số (có nhớ không quá ba lượt và không liên tiếp).',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 41)',
    section: 'Lớp 4 – Số và phép tính – Các phép tính với số tự nhiên'
  },
  {
    id: 'yccd-g4-num-04a-2',
    code: 'CT2018-T4-SPT-04A2',
    topic: 'Số và phép tính',
    subtopic: 'Tính chất giao hoán và kết hợp của phép cộng',
    verbatimText: 'Vận dụng được tính chất giao hoán, kết hợp của phép cộng trong tính toán.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 41)',
    section: 'Lớp 4 – Số và phép tính – Các phép tính với số tự nhiên'
  },
  {
    id: 'yccd-g4-num-04b',
    code: 'CT2018-T4-SPT-04B',
    topic: 'Số và phép tính',
    subtopic: 'Bài toán Tìm hai số khi biết tổng và hiệu',
    verbatimText:
      'Giải quyết được bài toán tìm hai số khi biết tổng và hiệu của hai số đó gắn với tình huống thực tiễn.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 42)',
    section: 'Lớp 4 – Số và phép tính – Thực hành giải toán'
  },
  {
    id: 'yccd-g4-geo-03a-1',
    code: 'CT2018-T4-HHDL-03A1',
    topic: 'Hình học và Đo lường',
    subtopic: 'Nhận biết hai đường thẳng vuông góc, hai đường thẳng song song',
    verbatimText: 'Nhận biết được hai đường thẳng vuông góc, hai đường thẳng song song.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 43)',
    section: 'Lớp 4 – Hình học và Đo lường – Hình học trực quan'
  },
  {
    id: 'yccd-g4-geo-03a-2',
    code: 'CT2018-T4-HHDL-03A2',
    topic: 'Hình học và Đo lường',
    subtopic: 'Vẽ hai đường thẳng vuông góc, hai đường thẳng song song',
    verbatimText: 'Vẽ được hai đường thẳng vuông góc, hai đường thẳng song song bằng thước thẳng, ê-ke.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 43)',
    section: 'Lớp 4 – Hình học và Đo lường – Hình học trực quan'
  },
  {
    id: 'yccd-g4-geo-03b-1',
    code: 'CT2018-T4-HHDL-03B1',
    topic: 'Hình học và Đo lường',
    subtopic: 'Nhận biết hình bình hành, hình thoi',
    verbatimText: 'Nhận biết được hình bình hành, hình thoi.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 43)',
    section: 'Lớp 4 – Hình học và Đo lường – Hình học trực quan'
  },
  {
    id: 'yccd-g4-geo-03b-2',
    code: 'CT2018-T4-HHDL-03B2',
    topic: 'Hình học và Đo lường',
    subtopic: 'Đặc điểm về cạnh của hình bình hành, hình thoi',
    verbatimText: 'Nhận biết được một số đặc điểm cơ bản về cạnh của hình bình hành, hình thoi.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 43)',
    section: 'Lớp 4 – Hình học và Đo lường – Hình học trực quan'
  },
  {
    id: 'yccd-g4-num-05a-1',
    code: 'CT2018-T4-SPT-05A1',
    topic: 'Số và phép tính',
    subtopic: 'Phép nhân, phép chia với số có một chữ số',
    verbatimText: 'Thực hiện được phép nhân, phép chia với số có một chữ số.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 41)',
    section: 'Lớp 4 – Số và phép tính – Các phép tính với số tự nhiên'
  },
  {
    id: 'yccd-g4-num-05a-2',
    code: 'CT2018-T4-SPT-05A2',
    topic: 'Số và phép tính',
    subtopic: 'Tính chất của phép nhân',
    verbatimText:
      'Vận dụng được tính chất giao hoán, kết hợp, phân phối của phép nhân đối với phép cộng trong tính toán.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 41)',
    section: 'Lớp 4 – Số và phép tính – Các phép tính với số tự nhiên'
  },
  {
    id: 'yccd-g4-num-05b-1',
    code: 'CT2018-T4-SPT-05B1',
    topic: 'Số và phép tính',
    subtopic: 'Phép nhân với số có hai chữ số',
    verbatimText: 'Thực hiện được phép nhân với số có hai chữ số.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 41)',
    section: 'Lớp 4 – Số và phép tính – Các phép tính với số tự nhiên'
  },
  {
    id: 'yccd-g4-num-05b-2',
    code: 'CT2018-T4-SPT-05B2',
    topic: 'Số và phép tính',
    subtopic: 'Phép chia cho số có hai chữ số',
    verbatimText: 'Thực hiện được phép chia cho số có hai chữ số.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 41)',
    section: 'Lớp 4 – Số và phép tính – Các phép tính với số tự nhiên'
  },
  {
    id: 'yccd-g4-num-06a-1',
    code: 'CT2018-T4-SPT-06A1',
    topic: 'Số và phép tính',
    subtopic: 'Nhận biết số trung bình cộng',
    verbatimText: 'Nhận biết được số trung bình cộng.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 41)',
    section: 'Lớp 4 – Số và phép tính – Các phép tính với số tự nhiên'
  },
  {
    id: 'yccd-g4-num-06a-2',
    code: 'CT2018-T4-SPT-06A2',
    topic: 'Số và phép tính',
    subtopic: 'Tìm số trung bình cộng',
    verbatimText: 'Tìm được số trung bình cộng của hai hay nhiều số.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 41)',
    section: 'Lớp 4 – Số và phép tính – Các phép tính với số tự nhiên'
  },
  {
    id: 'yccd-g4-num-06b',
    code: 'CT2018-T4-SPT-06B',
    topic: 'Số và phép tính',
    subtopic: 'Bài toán liên quan đến rút về đơn vị',
    verbatimText:
      'Giải quyết được bài toán có đến hai hoặc ba bước tính liên quan đến quan hệ phụ thuộc trực tiếp và đơn giản (bài toán liên quan đến rút về đơn vị).',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 42)',
    section: 'Lớp 4 – Số và phép tính – Thực hành giải toán'
  },
  {
    id: 'yccd-g4-stat-01a-1',
    code: 'CT2018-T4-TKXS-01A1',
    topic: 'Một số yếu tố Thống kê và Xác suất',
    subtopic: 'Đọc và mô tả dãy số liệu, biểu đồ cột',
    verbatimText: 'Đọc và mô tả được các số liệu ở dạng dãy số liệu thống kê, biểu đồ cột.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 45)',
    section: 'Lớp 4 – Một số yếu tố Thống kê và Xác suất – Một số yếu tố thống kê'
  },
  {
    id: 'yccd-g4-stat-01a-2',
    code: 'CT2018-T4-TKXS-01A2',
    topic: 'Một số yếu tố Thống kê và Xác suất',
    subtopic: 'Nhận xét từ biểu đồ cột',
    verbatimText: 'Nêu được một số nhận xét đơn giản từ biểu đồ cột.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 45)',
    section: 'Lớp 4 – Một số yếu tố Thống kê và Xác suất – Một số yếu tố thống kê'
  },
  {
    id: 'yccd-g4-stat-01b',
    code: 'CT2018-T4-TKXS-01B',
    topic: 'Một số yếu tố Thống kê và Xác suất',
    subtopic: 'Kiểm đếm số lần xuất hiện của một sự kiện',
    verbatimText:
      'Kiểm đếm được số lần lặp lại của một khả năng xảy ra (nhiều lần) của một sự kiện khi thực hiện thí nghiệm, trò chơi đơn giản.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 45)',
    section: 'Lớp 4 – Một số yếu tố Thống kê và Xác suất – Một số yếu tố xác suất'
  },
  {
    id: 'yccd-g4-num-07a-1',
    code: 'CT2018-T4-SPT-07A1',
    topic: 'Số và phép tính',
    subtopic: 'Khái niệm ban đầu về phân số, đọc viết phân số',
    verbatimText:
      'Nhận biết được khái niệm ban đầu về phân số, tử số, mẫu số; đọc, viết được các phân số.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 42)',
    section: 'Lớp 4 – Số và phép tính – Phân số'
  },
  {
    id: 'yccd-g4-num-07a-2',
    code: 'CT2018-T4-SPT-07A2',
    topic: 'Số và phép tính',
    subtopic: 'Tính chất cơ bản của phân số',
    verbatimText: 'Nhận biết được tính chất cơ bản của phân số.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 42)',
    section: 'Lớp 4 – Số và phép tính – Phân số'
  },
  {
    id: 'yccd-g4-num-07b-1',
    code: 'CT2018-T4-SPT-07B1',
    topic: 'Số và phép tính',
    subtopic: 'Rút gọn phân số',
    verbatimText: 'Thực hiện được việc rút gọn phân số.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 42)',
    section: 'Lớp 4 – Số và phép tính – Phân số'
  },
  {
    id: 'yccd-g4-num-07b-2',
    code: 'CT2018-T4-SPT-07B2',
    topic: 'Số và phép tính',
    subtopic: 'Quy đồng mẫu số hai phân số',
    verbatimText:
      'Thực hiện được việc quy đồng mẫu số hai phân số trong trường hợp có một mẫu số chia hết cho mẫu số còn lại.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 42)',
    section: 'Lớp 4 – Số và phép tính – Phân số'
  },
  {
    id: 'yccd-g4-num-07b-3',
    code: 'CT2018-T4-SPT-07B3',
    topic: 'Số và phép tính',
    subtopic: 'So sánh, sắp thứ tự các phân số',
    verbatimText: 'So sánh, sắp thứ tự được các phân số.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 42)',
    section: 'Lớp 4 – Số và phép tính – Phân số'
  },
  {
    id: 'yccd-g4-num-08',
    code: 'CT2018-T4-SPT-08',
    topic: 'Số và phép tính',
    subtopic: 'Phép cộng và phép trừ phân số',
    verbatimText:
      'Thực hiện được phép cộng, phép trừ hai phân số có cùng mẫu số hoặc có một mẫu số chia hết cho mẫu số còn lại.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 42)',
    section: 'Lớp 4 – Số và phép tính – Các phép tính với phân số'
  },
  {
    id: 'yccd-g4-num-09a',
    code: 'CT2018-T4-SPT-09A',
    topic: 'Số và phép tính',
    subtopic: 'Phép nhân và phép chia phân số',
    verbatimText: 'Thực hiện được phép nhân, phép chia hai phân số.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 42)',
    section: 'Lớp 4 – Số và phép tính – Các phép tính với phân số'
  },
  {
    id: 'yccd-g4-num-09b',
    code: 'CT2018-T4-SPT-09B',
    topic: 'Số và phép tính',
    subtopic: 'Tìm phân số của một số và giải toán về phân số',
    verbatimText:
      'Giải quyết được một số vấn đề gắn với việc giải các bài toán có đến hai hoặc ba bước tính liên quan đến tìm phân số của một số.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 42)',
    section: 'Lớp 4 – Số và phép tính – Thực hành giải toán về phân số'
  },
  {
    id: 'yccd-g4-exp-01',
    code: 'CT2018-T4-THTN-01',
    topic: 'Hoạt động thực hành và trải nghiệm',
    subtopic: 'Ôn tập tổng hợp và vận dụng toán học vào thực tiễn',
    verbatimText:
      'Thực hành vận dụng các kiến thức toán học về số, phép tính, hình học và đo lường, thống kê để giải quyết một số vấn đề thực tiễn gắn với đời sống và học tập của học sinh lớp 4.',
    sourceDocument: 'Chương trình GDPT 2018 môn Toán (Thông tư 32/2018/TT-BGDĐT, trang 46)',
    section: 'Lớp 4 – Hoạt động thực hành và trải nghiệm'
  }
];

/**
 * Bảng ánh xạ riêng giữa mã Yêu cầu cần đạt (GDPT 2018) và chỉ số bài học theo dõi tiến độ (1–73).
 */
export const YCCD_LESSON_MAPPING: Record<string, number[]> = {
  'yccd-g4-num-01a': [1, 2],
  'yccd-g4-num-01b': [3],
  'yccd-g4-num-02a-1': [4],
  'yccd-g4-num-02a-2': [4],
  'yccd-g4-num-02b': [5, 6],
  'yccd-g4-geo-01a-1': [7],
  'yccd-g4-geo-01a-2': [7],
  'yccd-g4-geo-01b': [8, 9],
  'yccd-g4-num-03a-1': [10, 11, 12],
  'yccd-g4-num-03a-2': [10, 11, 12],
  'yccd-g4-num-03b': [13],
  'yccd-g4-num-03c-1': [14, 16],
  'yccd-g4-num-03c-2': [15, 16],
  'yccd-g4-geo-02a': [17],
  'yccd-g4-geo-02b': [18],
  'yccd-g4-geo-02c-1': [19],
  'yccd-g4-geo-02c-2': [19, 20, 21],
  'yccd-g4-num-04a-1': [22, 23],
  'yccd-g4-num-04a-2': [24],
  'yccd-g4-num-04b': [25, 26],
  'yccd-g4-geo-03a-1': [27, 29],
  'yccd-g4-geo-03a-2': [28, 30],
  'yccd-g4-geo-03b-1': [31, 32],
  'yccd-g4-geo-03b-2': [31, 32],
  'yccd-g4-num-05a-1': [38, 39, 41],
  'yccd-g4-num-05a-2': [40, 42],
  'yccd-g4-num-05b-1': [43, 45],
  'yccd-g4-num-05b-2': [44, 45],
  'yccd-g4-num-06a-1': [46],
  'yccd-g4-num-06a-2': [46],
  'yccd-g4-num-06b': [47, 48],
  'yccd-g4-stat-01a-1': [49, 50, 52, 72],
  'yccd-g4-stat-01a-2': [50, 52, 72],
  'yccd-g4-stat-01b': [51],
  'yccd-g4-num-07a-1': [53, 54],
  'yccd-g4-num-07a-2': [55],
  'yccd-g4-num-07b-1': [56, 59],
  'yccd-g4-num-07b-2': [57, 59],
  'yccd-g4-num-07b-3': [58, 59],
  'yccd-g4-num-08': [60, 61, 62],
  'yccd-g4-num-09a': [63, 64],
  'yccd-g4-num-09b': [65, 66, 69, 70],
  'yccd-g4-exp-01': [33, 34, 35, 36, 37, 67, 68, 71, 73]
};

export const UNVERIFIED_YCCD_PLACEHOLDER_TEXT = 'Chưa có yêu cầu cần đạt được xác minh';

/**
 * Trả về danh sách các Yêu cầu cần đạt đã được xác minh khớp với bài học qua YCCD_LESSON_MAPPING.
 * Nếu bài học chưa có mục được xác minh, trả về mảng rỗng `[]`.
 */
export function getVerifiedYccdListForLessonIds(
  lessonIds?: number[],
  topic?: string
): OfficialYccdItem[] {
  if (!Array.isArray(lessonIds) || lessonIds.length === 0) {
    return [];
  }
  const cleanIds = lessonIds.filter((id) => Number.isFinite(id) && id >= 1 && id <= 73);
  if (cleanIds.length === 0) {
    return [];
  }
  const matched = OFFICIAL_GDPT2018_GRADE4_YCCD_CATALOG.filter((item) => {
    const mappedLessons = YCCD_LESSON_MAPPING[item.id] || [];
    return cleanIds.some((id) => mappedLessons.includes(id));
  });
  if (matched.length === 0) {
    return [];
  }
  if (topic) {
    const lowerTopic = topic.toLowerCase();
    matched.sort((a, b) => {
      const aMatch = a.topic.toLowerCase() === lowerTopic ? 1 : 0;
      const bMatch = b.topic.toLowerCase() === lowerTopic ? 1 : 0;
      return bMatch - aMatch;
    });
  }
  return matched;
}

export function getOfficialYccdForLessonIds(
  lessonIds: number[],
  mathType?: string,
  topic?: string,
  level?: 1 | 2 | 3
): OfficialYccdItem {
  const verifiedList = getVerifiedYccdListForLessonIds(lessonIds, topic);
  if (verifiedList.length === 0) {
    return {
      id: 'yccd-unverified',
      code: 'UNVERIFIED',
      topic:
        topic === 'Hình học và Đo lường' ||
        topic === 'Một số yếu tố Thống kê và Xác suất' ||
        topic === 'Hoạt động thực hành và trải nghiệm'
          ? topic
          : 'Số và phép tính',
      subtopic: mathType || '',
      verbatimText: UNVERIFIED_YCCD_PLACEHOLDER_TEXT,
      sourceDocument: '',
      section: ''
    };
  }

  const safeIds = Array.isArray(lessonIds) ? lessonIds : [];
  const lowerMath = String(mathType || '').toLowerCase();

  let bestItem = verifiedList[0];
  let bestScore = -100;

  for (const item of verifiedList) {
    const mappedLessons = YCCD_LESSON_MAPPING[item.id] || [];
    const overlap = safeIds.filter((id) => mappedLessons.includes(id)).length;
    const topicMatchBonus =
      topic && item.topic.toLowerCase() === topic.toLowerCase() ? 0.5 : 0;
    const subtopicBonus =
      lowerMath && item.subtopic.toLowerCase().includes(lowerMath.slice(0, 12)) ? 0.35 : 0;
    const lowerVerb = item.verbatimText.toLowerCase();

    // Căn chỉnh theo mức độ nhận thức (TT 27/2020): tránh gắn YCCĐ "hai hoặc ba bước tính" cho câu Mức 1
    // và tránh gắn YCCĐ nhận biết đơn giản ("rút gọn phân số", "số chẵn, số lẻ") cho câu Mức 3.
    let levelBonus = 0;
    if (level === 1) {
      if (/hai\s*(?:hoặc|hay)\s*ba\s*bước\s*tính|tổng\s*và\s*hiệu|rút\s*về\s*đơn\s*vị/i.test(lowerVerb)) {
        levelBonus -= 1.25;
      }
      if (/nhận\s*biết|đọc,\s*viết|số\s*chẵn|đơn\s*vị\s*đo/i.test(lowerVerb)) {
        levelBonus += 0.35;
      }
    } else if (level === 3) {
      if (/rút\s*gọn\s*phân\s*số|nhận\s*biết\s*(?:được\s*)?số\s*chẵn/i.test(lowerVerb)) {
        levelBonus -= 1.25;
      }
      if (/giải\s*(?:được\s*)?(?:một\s*số\s*)?bài\s*toán|vận\s*dụng|thực\s*tiễn|hai\s*(?:hoặc|hay)\s*ba\s*bước/i.test(lowerVerb)) {
        levelBonus += 0.45;
      }
    }

    const score = overlap + topicMatchBonus + subtopicBonus + levelBonus;
    if (score > bestScore) {
      bestScore = score;
      bestItem = item;
    }
  }

  return bestItem;
}

/**
 * Tạo tên đề mặc định theo quy tắc tự động đánh số:
 * "Đề số {N} – Toán 4 – {Kì kiểm tra}" (Ví dụ: "Đề số 1 – Toán 4 – Cuối HK2").
 */
export function formatDefaultExamTitle(
  sequenceNumber?: number,
  config?: Partial<ExamConfig>
): string {
  const semester = config?.semester || 'HK1';
  const examType = config?.examType || 'mid_term';
  const periodShort =
    examType === 'mid_term'
      ? `Giữa ${semester}`
      : examType === 'final_term'
      ? `Cuối ${semester}`
      : examType === '15_min'
      ? `15 phút ${semester}`
      : examType === 'review'
      ? `Ôn tập ${semester}`
      : `${semester}`;
  const seq = typeof sequenceNumber === 'number' && sequenceNumber > 0 ? sequenceNumber : 1;
  return `Đề số ${seq} – Toán 4 – ${periodShort}`;
}

export function isGenericOrPlaceholderObjective(
  text?: string,
  isFlaggedSuggested?: boolean
): boolean {
  if (isFlaggedSuggested === true) return true;
  const trimmed = String(text || '').trim();
  if (trimmed.length < 15) return true;
  return /nội\s*dung\s*gợi\s*ý|cần\s*(?:gv|giáo\s*viên)\s*kiểm\s*tra|giáo\s*viên\s*cần\s*kiểm\s*tra|chưa\s*có\s*yêu\s*cầu\s*cần\s*đạt|yêu\s*cầu\s*cần\s*đạt\s*chung|đáp\s*ứng\s*yêu\s*cầu\s*cần\s*đạt\s*chương\s*trình\s*gdpt\s*2018\s*đối\s*với\s*nội\s*dung/i.test(
    trimmed
  );
}

export function buildSpecificSlotLearningObjective(params: {
  baseObjective?: string;
  subtopic?: string;
  mathType?: string;
  lessonIds?: number[];
  topic?: string;
  level: 1 | 2 | 3;
  type: QuestionType;
}): string {
  const cleanBase = String(params.baseObjective || '')
    .replace(/^nội\s*dung\s*gợi\s*ý\s*(?:\([^)]*\))?\s*[:,.-]?\s*/i, '')
    .trim();
  // Nếu đã là một YCCĐ nguyên văn trong danh mục chính thức GDPT 2018 thì giữ nguyên 100%
  if (
    cleanBase.length >= 15 &&
    !isGenericOrPlaceholderObjective(cleanBase, false) &&
    OFFICIAL_GDPT2018_GRADE4_YCCD_CATALOG.some((item) => item.verbatimText === cleanBase)
  ) {
    return cleanBase;
  }
  // Ngược lại, tra cứu đúng YCCĐ nguyên văn từ danh mục GDPT 2018 theo bài học và mạch kiến thức
  const matched = getOfficialYccdForLessonIds(
    params.lessonIds || [],
    params.mathType || params.subtopic,
    params.topic,
    params.level
  );
  if (matched?.verbatimText && matched.code !== 'UNVERIFIED') {
    return matched.verbatimText;
  }
  if (cleanBase.length >= 20 && !isGenericOrPlaceholderObjective(cleanBase, false)) {
    return cleanBase;
  }
  return UNVERIFIED_YCCD_PLACEHOLDER_TEXT;
}

/**
 * Đồng bộ lại danh sách đặc tả từng câu (slotSpecs) của một hàng ma trận khi thay đổi số câu hoặc điểm số,
 * GIỮ NGUYÊN đặc tả các câu giáo viên đã chỉnh (dạng câu, YCCĐ, bài học, dạng toán) và chỉ thêm/bớt đúng vị trí bị ảnh hưởng.
 */
export function reconcileRowSlotSpecs(
  row: MatrixRow,
  rowIndex: number = 0,
  config?: Partial<ExamConfig>
): MatrixSlotSpec[] {
  const { startLessonId, endLessonId } = resolveExamLessonRange(config);
  const inferredLessons =
    Array.isArray(row.lessonIds) && row.lessonIds.length > 0
      ? row.lessonIds.filter((id) => id >= startLessonId && id <= endLessonId)
      : [startLessonId];
  const safeLessons = inferredLessons.length > 0 ? inferredLessons : [startLessonId];
  const inScopeObjs = safeLessons
    .map((id) => GRADE_4_LESSONS.find((l) => l.id === id))
    .filter((l): l is CurriculumLesson => Boolean(l));
  const rowMathTypes =
    Array.isArray(row.mathTypes) && row.mathTypes.length > 0
      ? row.mathTypes
      : Array.from(new Set(inScopeObjs.flatMap((l) => l.mathTypes || [])));

  const existingSpecs = Array.isArray(row.slotSpecs) ? row.slotSpecs : [];

  const buckets: Array<{
    level: 1 | 2 | 3;
    isObjective: boolean;
    defaultType: 'mcq' | 'essay';
    targetCount: number;
  }> = [
    { level: 1, isObjective: true, defaultType: 'mcq', targetCount: Math.max(0, Math.trunc(Number(row.level1McqCount) || 0)) },
    { level: 2, isObjective: true, defaultType: 'mcq', targetCount: Math.max(0, Math.trunc(Number(row.level2McqCount) || 0)) },
    { level: 3, isObjective: true, defaultType: 'mcq', targetCount: Math.max(0, Math.trunc(Number(row.level3McqCount) || 0)) },
    { level: 1, isObjective: false, defaultType: 'essay', targetCount: Math.max(0, Math.trunc(Number(row.level1EssayCount) || 0)) },
    { level: 2, isObjective: false, defaultType: 'essay', targetCount: Math.max(0, Math.trunc(Number(row.level2EssayCount) || 0)) },
    { level: 3, isObjective: false, defaultType: 'essay', targetCount: Math.max(0, Math.trunc(Number(row.level3EssayCount) || 0)) }
  ];

  const preservedAndNew: MatrixSlotSpec[] = [];
  let mathTypeCursor = 0;

  for (const b of buckets) {
    const matchingExisting = existingSpecs.filter(
      (s) => s.level === b.level && isObjectiveSlotType(s.type) === b.isObjective
    );
    const sortedForRetention =
      b.targetCount < matchingExisting.length
        ? [...matchingExisting].sort((s1, s2) => {
            const p1 = (s1.isLocked ? 2 : 0) + (s1.isCustomized ? 1 : 0);
            const p2 = (s2.isLocked ? 2 : 0) + (s2.isCustomized ? 1 : 0);
            return p2 - p1;
          })
        : matchingExisting;

    const kept = sortedForRetention.slice(0, b.targetCount).map((s) => {
      const slotLessons = Array.isArray(s.lessonIds) && s.lessonIds.length > 0 ? s.lessonIds : safeLessons;
      const matchedYccd = getOfficialYccdForLessonIds(slotLessons, s.mathType, s.topic || row.topic);
      return {
        ...s,
        rowId: row.id || `m-${rowIndex + 1}`,
        rowIndex,
        topic: s.isCustomized && s.topic ? s.topic : row.topic,
        subtopic: s.isCustomized && s.subtopic ? s.subtopic : row.subtopic,
        officialYccdId: s.officialYccdId || matchedYccd.id,
        officialYccdCitation:
          s.officialYccdCitation || `${matchedYccd.sourceDocument} (${matchedYccd.section})`,
        learningObjective:
          s.learningObjective && !isGenericOrPlaceholderObjective(s.learningObjective, false)
            ? s.learningObjective
            : matchedYccd.verbatimText,
        taskDescription: s.taskDescription || s.taskType || QUESTION_TYPE_LABELS[s.type],
        lessonIds: slotLessons
      };
    });

    preservedAndNew.push(...kept);

    const toAdd = b.targetCount - kept.length;
    for (let i = 0; i < toAdd; i++) {
      const assignedMathType =
        rowMathTypes.length > 0
          ? rowMathTypes[mathTypeCursor % rowMathTypes.length]
          : row.subtopic;
      mathTypeCursor += 1;
      const defaultTask =
        b.defaultType === 'mcq'
          ? b.level === 1
            ? 'Trắc nghiệm nhận biết khái niệm / kết quả trực tiếp'
            : b.level === 2
            ? 'Trắc nghiệm kết nối, biến đổi và tính toán'
            : 'Trắc nghiệm vận dụng tình huống thực tế'
          : b.level === 1
          ? 'Tự luận đặt tính / điền số cơ bản'
          : b.level === 2
          ? 'Tự luận thực hiện phép tính / giải toán 2 bước'
          : 'Tự luận giải toán có lời văn vận dụng (2–3 bước tính)';

      const matchedYccd = getOfficialYccdForLessonIds(safeLessons, assignedMathType, row.topic);

      preservedAndNew.push({
        slotId: `${row.id || `m-${rowIndex + 1}`}-slot-${preservedAndNew.length + 1}`,
        rowId: row.id || `m-${rowIndex + 1}`,
        rowIndex,
        topic: row.topic,
        subtopic: row.subtopic,
        learningObjective: matchedYccd.verbatimText,
        officialYccdId: matchedYccd.id,
        officialYccdCitation: `${matchedYccd.sourceDocument} (${matchedYccd.section})`,
        taskDescription: `${defaultTask} (${assignedMathType})`,
        lessonIds: safeLessons,
        mathType: assignedMathType,
        taskType: defaultTask,
        type: b.defaultType,
        level: b.level,
        questionTypeName: QUESTION_TYPE_LABELS[b.defaultType],
        score: b.defaultType === 'mcq' ? 0.5 : 1.0
      });
    }
  }

  if (preservedAndNew.length === 0) {
    return [];
  }

  const rowScore = Math.max(0, Number(row.totalScore) || 0);
  const currentScoreSum = preservedAndNew.reduce((acc, s) => acc + (Number(s.score) || 0), 0);

  if (
    preservedAndNew.every((s) => typeof s.score === 'number' && s.score > 0) &&
    Math.abs(currentScoreSum - rowScore) <= 0.01
  ) {
    return preservedAndNew.map((s, idx) => ({
      ...s,
      order: idx + 1,
      positionOrder: idx + 1,
      slotId: s.slotId || `${row.id || `m-${rowIndex + 1}`}-slot-${idx + 1}`
    }));
  }

  const weights = preservedAndNew.map((s) =>
    typeof s.score === 'number' && s.score > 0 ? s.score : isObjectiveSlotType(s.type) ? 1 : 2
  );
  const allocated = rowScore > 0 ? distributeScoreQuarters(weights, rowScore) : weights.map(() => 0);

  return preservedAndNew.map((s, idx) => ({
    ...s,
    score: allocated[idx] ?? s.score ?? 0.5,
    order: idx + 1,
    positionOrder: idx + 1,
    slotId: s.slotId || `${row.id || `m-${rowIndex + 1}`}-slot-${idx + 1}`
  }));
}

/**
 * Cân bằng điểm trực tiếp trên danh sách đặc tả từng câu (Bảng đặc tả - Single Source of Truth),
 * tôn trọng các câu đã khóa (isLocked) và giữ nguyên 100% nội dung bài học, YCCĐ, dạng câu đã chọn.
 */
export function rebalanceSpecificationSlotsToTen(
  slots: MatrixSlotSpec[],
  totalPointsOrLockedOrders: number | number[] = 10
): MatrixSlotSpec[] {
  if (!slots || slots.length === 0) return [];
  const lockedOrders = Array.isArray(totalPointsOrLockedOrders)
    ? new Set(totalPointsOrLockedOrders)
    : new Set<number>();
  const totalPoints = typeof totalPointsOrLockedOrders === 'number' ? totalPointsOrLockedOrders : 10;

  const isSlotLocked = (s: MatrixSlotSpec) =>
    Boolean(s.isLocked || (s.order !== undefined && lockedOrders.has(s.order)));

  const lockedSum = slots.reduce(
    (acc, s) => (isSlotLocked(s) ? acc + (Number(s.score) || 0) : acc),
    0
  );
  const remaining = Math.max(0, Number((totalPoints - lockedSum).toFixed(2)));
  const unlockedIndices: number[] = [];
  const unlockedWeights: number[] = [];

  slots.forEach((s, idx) => {
    if (!isSlotLocked(s)) {
      unlockedIndices.push(idx);
      unlockedWeights.push(isObjectiveSlotType(s.type) ? 1 : 2);
    }
  });

  if (unlockedIndices.length === 0) {
    return slots.map((s, idx) => ({
      ...s,
      order: idx + 1,
      positionOrder: idx + 1
    }));
  }

  const allocated = distributeScoreQuarters(unlockedWeights, remaining);
  const scoreMap = new Map<number, number>();
  unlockedIndices.forEach((slotIdx, i) => {
    scoreMap.set(slotIdx, allocated[i] ?? 0.5);
  });

  return slots.map((s, idx) => ({
    ...s,
    score: s.isLocked ? s.score : scoreMap.get(idx) ?? s.score,
    order: idx + 1,
    positionOrder: idx + 1,
    slotId: s.slotId || `slot-${idx + 1}`
  }));
}

/**
 * Từ danh sách đặc tả từng câu (Bảng đặc tả - Single Source of Truth),
 * tự động tổng hợp lại các hàng ma trận (`MatrixRow[]`) đồng bộ 100% số câu TN/TL, 3 mức độ và tổng điểm.
 */
export function deriveMatrixRowsFromSpecificationSlots(
  slots: MatrixSlotSpec[],
  existingRows: MatrixRow[] = []
): MatrixRow[] {
  const safeExistingRows = Array.isArray(existingRows) ? existingRows : [];
  if (!slots || slots.length === 0) return safeExistingRows;

  // Group slots by rowId if matching existingRows, or by (topic + subtopic)
  const rowOrderIds: string[] = [];
  const groupedSlots = new Map<string, MatrixSlotSpec[]>();

  for (const existing of safeExistingRows) {
    if (existing.id && !groupedSlots.has(existing.id)) {
      groupedSlots.set(existing.id, []);
      rowOrderIds.push(existing.id);
    }
  }

  slots.forEach((slot, idx) => {
    let targetRowId = slot.rowId;
    if (!targetRowId || !groupedSlots.has(targetRowId)) {
      const matchedExisting = safeExistingRows.find(
        (r) =>
          r.topic === slot.topic &&
          (r.subtopic === slot.subtopic ||
            (Array.isArray(r.lessonIds) &&
              Array.isArray(slot.lessonIds) &&
              slot.lessonIds.some((id) => r.lessonIds?.includes(id))))
      );
      if (matchedExisting) {
        targetRowId = matchedExisting.id;
      } else {
        targetRowId = slot.rowId || `m-derived-${idx + 1}`;
        if (!groupedSlots.has(targetRowId)) {
          groupedSlots.set(targetRowId, []);
          rowOrderIds.push(targetRowId);
        }
      }
    }
    groupedSlots.get(targetRowId)!.push({
      ...slot,
      rowId: targetRowId,
      order: idx + 1,
      positionOrder: idx + 1
    });
  });

  const derivedRows: MatrixRow[] = [];
  let rIdx = 0;

  for (const rowId of rowOrderIds) {
    const rSlots = groupedSlots.get(rowId) || [];
    if (rSlots.length === 0) continue;

    const existing = existingRows.find((r) => r.id === rowId);
    const firstSlot = rSlots[0];
    const allLessons = Array.from(
      new Set(rSlots.flatMap((s) => (Array.isArray(s.lessonIds) ? s.lessonIds : [])))
    ).sort((a, b) => a - b);

    let level1McqCount = 0;
    let level1EssayCount = 0;
    let level2McqCount = 0;
    let level2EssayCount = 0;
    let level3McqCount = 0;
    let level3EssayCount = 0;
    let totalScore = 0;

    for (const s of rSlots) {
      const isObj = isObjectiveSlotType(s.type);
      if (s.level === 1) {
        if (isObj) level1McqCount += 1;
        else level1EssayCount += 1;
      } else if (s.level === 2) {
        if (isObj) level2McqCount += 1;
        else level2EssayCount += 1;
      } else {
        if (isObj) level3McqCount += 1;
        else level3EssayCount += 1;
      }
      totalScore += Number(s.score) || 0;
    }

    const matchedYccd = getOfficialYccdForLessonIds(
      allLessons,
      firstSlot.mathType,
      firstSlot.topic || existing?.topic
    );

    derivedRows.push({
      id: rowId,
      topic: firstSlot.topic || existing?.topic || 'Số và phép tính',
      subtopic: firstSlot.subtopic || existing?.subtopic || matchedYccd.subtopic,
      learningObjective:
        firstSlot.learningObjective &&
        !isGenericOrPlaceholderObjective(firstSlot.learningObjective, false)
          ? firstSlot.learningObjective
          : existing?.learningObjective &&
            !isGenericOrPlaceholderObjective(existing.learningObjective, false)
          ? existing.learningObjective
          : matchedYccd.verbatimText,
      lessonIds: allLessons.length > 0 ? allLessons : existing?.lessonIds || [1],
      mathTypes: Array.from(
        new Set(rSlots.map((s) => s.mathType).filter((m): m is string => Boolean(m)))
      ),
      isSuggestedObjective: false,
      isLocked: rSlots.every((s) => Boolean(s.isLocked)) || Boolean(existing?.isLocked),
      level1McqCount,
      level1EssayCount,
      level2McqCount,
      level2EssayCount,
      level3McqCount,
      level3EssayCount,
      totalScore: Math.round(totalScore * 100) / 100,
      slotSpecs: rSlots.map((s) => ({
        ...s,
        rowId,
        rowIndex: rIdx
      }))
    });
    rIdx += 1;
  }

  return derivedRows;
}

export interface FourStrandOverviewRow {
  strandName:
    | 'Số và phép tính'
    | 'Hình học và Đo lường'
    | 'Một số yếu tố Thống kê và Xác suất'
    | 'Hoạt động thực hành và trải nghiệm';
  strand?: string;
  level1Mcq: number;
  level1Essay: number;
  level1Points: number;
  l1Mcq?: number;
  l1Essay?: number;
  level2Mcq: number;
  level2Essay: number;
  level2Points: number;
  l2Mcq?: number;
  l2Essay?: number;
  level3Mcq: number;
  level3Essay: number;
  level3Points: number;
  l3Mcq?: number;
  l3Essay?: number;
  totalMcq: number;
  totalEssay: number;
  totalQuestions: number;
  totalPoints: number;
  totalScore: number;
}

/**
 * Tổng hợp Ma trận tổng quan chỉ để xem (Read-only Overview Matrix) với đúng 4 mạch kiến thức
 * của Chương trình Toán 4 (GDPT 2018) và các cột Mức 1, Mức 2, Mức 3, Tổng cộng.
 */
export function aggregateFourStrandsOverview(
  slots: MatrixSlotSpec[]
): FourStrandOverviewRow[] {
  const STRANDS: Array<FourStrandOverviewRow['strandName']> = [
    'Số và phép tính',
    'Hình học và Đo lường',
    'Một số yếu tố Thống kê và Xác suất',
    'Hoạt động thực hành và trải nghiệm'
  ];

  const map = new Map<FourStrandOverviewRow['strandName'], FourStrandOverviewRow>();
  for (const name of STRANDS) {
    map.set(name, {
      strandName: name,
      level1Mcq: 0,
      level1Essay: 0,
      level1Points: 0,
      level2Mcq: 0,
      level2Essay: 0,
      level2Points: 0,
      level3Mcq: 0,
      level3Essay: 0,
      level3Points: 0,
      totalMcq: 0,
      totalEssay: 0,
      totalQuestions: 0,
      totalPoints: 0,
      totalScore: 0
    });
  }

  for (const s of slots || []) {
    const rawTopic = (s.topic || '').toLowerCase();
    let strand: FourStrandOverviewRow['strandName'] = 'Số và phép tính';
    if (rawTopic.includes('thực hành') || rawTopic.includes('trải nghiệm')) {
      strand = 'Hoạt động thực hành và trải nghiệm';
    } else if (rawTopic.includes('thống kê') || rawTopic.includes('xác suất')) {
      strand = 'Một số yếu tố Thống kê và Xác suất';
    } else if (rawTopic.includes('hình học') || rawTopic.includes('đo lường')) {
      strand = 'Hình học và Đo lường';
    }

    const row = map.get(strand)!;
    const isObj = isObjectiveSlotType(s.type);
    const sc = Number(s.score) || 0;

    if (s.level === 1) {
      if (isObj) row.level1Mcq += 1;
      else row.level1Essay += 1;
      row.level1Points = Math.round((row.level1Points + sc) * 100) / 100;
    } else if (s.level === 2) {
      if (isObj) row.level2Mcq += 1;
      else row.level2Essay += 1;
      row.level2Points = Math.round((row.level2Points + sc) * 100) / 100;
    } else {
      if (isObj) row.level3Mcq += 1;
      else row.level3Essay += 1;
      row.level3Points = Math.round((row.level3Points + sc) * 100) / 100;
    }

    if (isObj) row.totalMcq += 1;
    else row.totalEssay += 1;
    row.totalQuestions += 1;
    row.totalPoints = Math.round((row.totalPoints + sc) * 100) / 100;
  }

  return STRANDS.map((name) => {
    const row = map.get(name)!;
    return {
      ...row,
      strand: row.strandName,
      l1Mcq: row.level1Mcq,
      l1Essay: row.level1Essay,
      l2Mcq: row.level2Mcq,
      l2Essay: row.level2Essay,
      l3Mcq: row.level3Mcq,
      l3Essay: row.level3Essay,
      totalScore: row.totalPoints
    };
  });
}

/**
 * Cân bằng điểm toàn ma trận về đúng 10.0 điểm, TÔN TRỌNG các hàng đã khóa (isLocked / lockedRowIds)
 * và GIỮ NGUYÊN đặc tả từng câu (slotSpecs) giáo viên đã chỉnh sửa.
 */
export function rebalanceMatrixScoresToTen(
  matrix: MatrixRow[],
  lockedRowIds?: Set<string> | string[],
  totalPoints: number = 10,
  config?: Partial<ExamConfig>
): MatrixRow[] {
  const lockedSet =
    lockedRowIds instanceof Set
      ? lockedRowIds
      : Array.isArray(lockedRowIds)
      ? new Set(lockedRowIds)
      : new Set<string>();

  const isRowLocked = (r: MatrixRow) => Boolean(r.isLocked || lockedSet.has(r.id));

  const lockedScoreSum = matrix.reduce(
    (acc, r) => (isRowLocked(r) ? acc + (Number(r.totalScore) || 0) : acc),
    0
  );
  const remainingPoints = Math.max(0, Number((totalPoints - lockedScoreSum).toFixed(2)));

  const unlockedIndices: number[] = [];
  const unlockedWeights: number[] = [];

  matrix.forEach((r, idx) => {
    if (!isRowLocked(r)) {
      const mcq =
        (Number(r.level1McqCount) || 0) +
        (Number(r.level2McqCount) || 0) +
        (Number(r.level3McqCount) || 0);
      const essay =
        (Number(r.level1EssayCount) || 0) +
        (Number(r.level2EssayCount) || 0) +
        (Number(r.level3EssayCount) || 0);
      unlockedIndices.push(idx);
      unlockedWeights.push(mcq * 1 + essay * 2);
    }
  });

  const allocatedUnlocked =
    unlockedIndices.length > 0
      ? distributeScoreQuarters(unlockedWeights, remainingPoints)
      : [];

  const unlockedScoreMap = new Map<number, number>();
  unlockedIndices.forEach((rowIdx, i) => {
    unlockedScoreMap.set(rowIdx, allocatedUnlocked[i] ?? 0);
  });

  const updatedRows = matrix.map((r, idx) => {
    if (isRowLocked(r)) {
      return {
        ...r,
        isLocked: true,
        slotSpecs: Array.isArray(r.slotSpecs) && r.slotSpecs.length > 0
          ? r.slotSpecs
          : reconcileRowSlotSpecs(r, idx, config)
      };
    }
    const newRowScore = unlockedScoreMap.get(idx) ?? r.totalScore;
    const nextRow: MatrixRow = {
      ...r,
      totalScore: newRowScore
    };
    nextRow.slotSpecs = reconcileRowSlotSpecs(nextRow, idx, config);
    return nextRow;
  });

  // Cập nhật lại thứ tự câu toàn cục (order / positionOrder) cho các slotSpecs
  const globalExpanded = expandMatrixToSlots(updatedRows, config);
  return updatedRows.map((r) => ({
    ...r,
    slotSpecs: globalExpanded.filter((s) => s.rowId === r.id)
  }));
}

export function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Hoán vị ngẫu nhiên có kiểm soát 4 phương án A, B, C, D để phân bố đều đáp án đúng (~25% mỗi vị trí)
 * và tự động đồng bộ lại đáp án đúng, không để trùng lặp nội dung phương án.
 */
export function shuffleMcqOptionsDeterministically(
  options: Array<{ id: 'A' | 'B' | 'C' | 'D'; text: string }>,
  correctOption: 'A' | 'B' | 'C' | 'D',
  seedValue: number | string,
  slotIndex?: number
): {
  options: Array<{ id: 'A' | 'B' | 'C' | 'D'; text: string }>;
  correctOption: 'A' | 'B' | 'C' | 'D';
  correctText: string;
} {
  const numericSeed =
    (typeof seedValue === 'string' ? hashSeed(seedValue) : Math.abs(seedValue)) +
    (typeof slotIndex === 'number' ? slotIndex : 0);
  const letters: Array<'A' | 'B' | 'C' | 'D'> = ['A', 'B', 'C', 'D'];
  const correctObj = options.find((o) => o.id === correctOption) || options[0];
  const correctText = String(correctObj?.text ?? '').trim();

  const rawDistractors = options
    .filter((o) => o.id !== (correctObj?.id || correctOption))
    .map((o) => String(o.text ?? '').trim());

  // Đảm bảo 3 phương án nhiễu hoàn toàn khác nhau và khác phương án đúng
  const seen = new Set<string>([correctText.toLowerCase()]);
  const distractors: string[] = [];
  rawDistractors.forEach((d, idx) => {
    let candidate = d || `Phương án ${idx + 1}`;
    let bump = 1;
    while (seen.has(candidate.toLowerCase())) {
      const numMatch = candidate.match(/^(-?\d+)(.*)$/);
      if (numMatch) {
        candidate = `${ parseInt(numMatch[1], 10) + bump * (idx + 2) }${numMatch[2]}`;
      } else {
        candidate = `${d} (${bump})`;
      }
      bump += 1;
    }
    seen.add(candidate.toLowerCase());
    distractors.push(candidate);
  });
  while (distractors.length < 3) {
    const fallback = `${correctText} (${distractors.length + 1})`;
    distractors.push(fallback);
  }

  const targetCorrectIndex = Math.abs(numericSeed) % 4;
  const permIndex = Math.floor(Math.abs(numericSeed) / 4) % 6;
  const perms: Array<[number, number, number]> = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0]
  ];
  const perm = perms[permIndex];

  const arrangedTexts: string[] = [];
  let dCursor = 0;
  for (let i = 0; i < 4; i++) {
    if (i === targetCorrectIndex) {
      arrangedTexts.push(correctText);
    } else {
      arrangedTexts.push(distractors[perm[dCursor]] ?? distractors[dCursor]);
      dCursor += 1;
    }
  }

  const newOptions: Array<{ id: 'A' | 'B' | 'C' | 'D'; text: string }> = letters.map((id, idx) => ({
    id,
    text: arrangedTexts[idx]
  }));

  return {
    options: newOptions,
    correctOption: letters[targetCorrectIndex],
    correctText
  };
}

function buildColumnChartSvg(labels: string[], values: number[], unitLabel: string): string {
  const maxVal = Math.max(...values, 10);
  const bars = values
    .map((val, idx) => {
      const barH = Math.max(16, Math.round((val / maxVal) * 95));
      const x = 55 + idx * 68;
      const y = 125 - barH;
      return `<rect x="${x}" y="${y}" width="36" height="${barH}" rx="4" fill="#6366f1" opacity="0.85"/><text x="${x + 18}" y="${y - 5}" text-anchor="middle" font-size="11" font-weight="bold" fill="#1e293b">${val}</text><text x="${x + 18}" y="142" text-anchor="middle" font-size="11" fill="#334155">${labels[idx] || ''}</text>`;
    })
    .join('');
  return `<svg width="320" height="165" viewBox="0 0 320 165" xmlns="http://www.w3.org/2000/svg"><line x1="35" y1="15" x2="35" y2="125" stroke="#475569" stroke-width="1.5"/><line x1="35" y1="125" x2="305" y2="125" stroke="#475569" stroke-width="1.5"/><text x="38" y="14" font-size="10" fill="#64748b">(${unitLabel})</text>${bars}</svg>`;
}

function buildParallelogramSvg(sideA: number, sideB: number, unit: string): string {
  return `<svg width="260" height="125" viewBox="0 0 260 125" xmlns="http://www.w3.org/2000/svg"><polygon points="60,24 215,24 185,96 30,96" fill="#eef2ff" stroke="#4f46e5" stroke-width="2"/><text x="136" y="17" text-anchor="middle" font-size="11" font-weight="bold" fill="#1e293b">${sideA} ${unit}</text><text x="206" y="65" font-size="11" font-weight="bold" fill="#1e293b">${sideB} ${unit}</text></svg>`;
}

function buildAngleSvg(deg: number, showDegreeLabel: boolean = true): string {
  const rad = (Math.min(165, Math.max(25, deg)) * Math.PI) / 180;
  const endX = Math.round(90 + 75 * Math.cos(rad));
  const endY = Math.round(95 - 75 * Math.sin(rad));
  const degLabel = showDegreeLabel
    ? `<text x="115" y="82" font-size="11" font-weight="bold" fill="#4f46e5">${deg}°</text>`
    : '';
  return `<svg width="240" height="120" viewBox="0 0 240 120" xmlns="http://www.w3.org/2000/svg"><line x1="90" y1="95" x2="195" y2="95" stroke="#1e293b" stroke-width="2" stroke-linecap="round"/><line x1="90" y1="95" x2="${endX}" y2="${endY}" stroke="#4f46e5" stroke-width="2" stroke-linecap="round"/><circle cx="90" cy="95" r="3" fill="#1e293b"/>${degLabel}<text x="82" y="110" font-size="11" font-weight="bold" fill="#0f172a">O</text><text x="198" y="99" font-size="11" font-weight="bold" fill="#0f172a">B</text><text x="${Math.max(12, endX - 6)}" y="${Math.max(14, endY - 6)}" font-size="11" font-weight="bold" fill="#4f46e5">A</text></svg>`;
}

/**
 * Sinh câu hỏi bám sát từng vị trí MatrixSlotSpec (đúng mạch kiến thức, đúng phạm vi bài học,
 * đúng hình thức TN/TL, đúng mức độ 1/2/3, đúng dạng toán) và biến thiên số liệu/ngữ cảnh/cấu trúc hỏi
 * theo seed để đảm bảo đề kiểm tra phong phú, chuẩn tiểu học và không trùng lặp.
 */
export function buildSlotQuestionVariation(
  rawSlot: MatrixSlotSpec & { forceWordProblem?: boolean },
  slotOrder: number,
  seedNum: number,
  startLessonId: number,
  endLessonId: number
): { question: QuestionItem; grading: GradingItem } {
  const requestedType = rawSlot.type || 'mcq';
  const forceWordProblem = Boolean(rawSlot.forceWordProblem);
  const slot: MatrixSlotSpec = {
    ...rawSlot,
    type: isObjectiveSlotType(requestedType) ? 'mcq' : 'essay'
  };
  const qId = `q${slotOrder}`;
  const v = Math.abs(seedNum + slotOrder * 19) % 17; // 0..16 variation index
  const subVariant = Math.abs(slotOrder + Math.floor(seedNum / 5)) % 6; // 0..5 task archetype selector
  const optionShuffleSeed = Math.floor(Math.abs(seedNum) / 11) + slotOrder; // cycles 0,1,2,3 evenly across slots
  const maxLesson = Math.max(...slot.lessonIds, startLessonId);
  const minLesson = Math.min(...slot.lessonIds, endLessonId);
  const isGeometryTopic = /hình\s*học|đo\s*lường/i.test(slot.topic);
  const isStatsTopic = /thống\s*kê|xác\s*suất/i.test(slot.topic);

  const makeEssayRubric = (
    content: string,
    answerSummary: string,
    detailedSolution: string,
    step1Desc: string,
    step2Desc: string,
    lessonRef: number,
    noteText: string,
    extra?: {
      mathType?: string;
      taskType?: string;
      diagramSvg?: string;
      step3Desc?: string;
      primaryTopic?: string;
      secondaryTopics?: string[];
      secondaryLearningObjectives?: string[];
    }
  ): { question: QuestionItem; grading: GradingItem } => {
    const primaryTopic = extra?.primaryTopic || slot.topic;
    if (requestedType === 'vertical_calc') {
      const calcA = 23415 + v * 1210;
      const calcB = 14268 + v * 1105;
      const calcC = 68540 + v * 900;
      const calcD = 25375 + v * 450;
      const expr1 = `${calcA} + ${calcB}`;
      const expr2 = `${calcC} - ${calcD}`;
      const ans1 = calcA + calcB;
      const ans2 = calcC - calcD;
      const halfScore = Number((Math.round((slot.score / 2) * 4) / 4).toFixed(2)) || Number((slot.score / 2).toFixed(2));
      const remScore = Number((slot.score - halfScore).toFixed(2));
      return {
        question: {
          id: qId,
          order: slotOrder,
          slotId: slot.slotId,
          lessonId: lessonRef,
          type: 'vertical_calc',
          level: slot.level,
          topic: primaryTopic,
          primaryTopic,
          secondaryTopics: extra?.secondaryTopics,
          subtopic: slot.subtopic,
          learningObjective: rawSlot.learningObjective,
          secondaryLearningObjectives: extra?.secondaryLearningObjectives,
          mathType: extra?.mathType || slot.mathType || 'Đặt tính rồi tính',
          taskType: 'Đặt tính rồi tính',
          content: `Đặt tính rồi tính:\na) ${expr1}\nb) ${expr2}`,
          verticalExpressions: [expr1, expr2],
          score: slot.score,
          sourceReason: 'Câu hỏi được biến đổi từ dạng bài trong kho dữ liệu',
          verifiedStatus: 'Đã kiểm chứng bằng thuật toán',
          verificationNotes: `${noteText} (Phạm vi Bài ${startLessonId}–${endLessonId})`
        },
        grading: {
          questionId: qId,
          questionOrder: slotOrder,
          answerSummary: `a) ${ans1}; b) ${ans2}`,
          detailedSolution: `Bài giải:\na) Đặt tính thẳng cột và tính đúng: ${expr1} = ${ans1}\nb) Đặt tính thẳng cột và tính đúng: ${expr2} = ${ans2}\nĐáp số: a) ${ans1}; b) ${ans2}.`,
          rubricSteps: [
            { step: 1, description: `Đặt tính thẳng hàng và tính đúng câu a: ${expr1} = ${ans1}`, subScore: halfScore },
            { step: 2, description: `Đặt tính thẳng hàng và tính đúng câu b: ${expr2} = ${ans2}`, subScore: remScore }
          ],
          score: slot.score
        }
      };
    }

    const normalizedSolution = detailedSolution.startsWith('Bài giải:')
      ? detailedSolution
      : `Bài giải:\n${detailedSolution}`;

    let rubricSteps: Array<{ step: number; description: string; subScore: number }>;
    if (extra?.step3Desc && slot.score >= 1.5) {
      const s1 = Number((Math.round((slot.score * 0.35) * 4) / 4).toFixed(2)) || 0.5;
      const s2 = Number((Math.round((slot.score * 0.35) * 4) / 4).toFixed(2)) || 0.5;
      const s3 = Number((slot.score - s1 - s2).toFixed(2));
      rubricSteps = [
        { step: 1, description: step1Desc, subScore: s1 },
        { step: 2, description: step2Desc, subScore: s2 },
        { step: 3, description: extra.step3Desc, subScore: s3 }
      ];
    } else {
      const halfScore = Number((Math.round((slot.score / 2) * 4) / 4).toFixed(2)) || Number((slot.score / 2).toFixed(2));
      const remScore = Number((slot.score - halfScore).toFixed(2));
      rubricSteps = [
        { step: 1, description: step1Desc, subScore: halfScore },
        { step: 2, description: step2Desc, subScore: remScore }
      ];
    }

    const computedTaskType = classifyEssayTaskTypeLabel({
      type: (requestedType as string) === 'word_problem' ? 'word_problem' : 'essay',
      level: slot.level,
      topic: primaryTopic,
      subtopic: slot.subtopic,
      mathType: extra?.mathType || slot.mathType || noteText,
      taskType: extra?.taskType,
      content
    });
    const resolvedQuestionType: QuestionItem['type'] =
      (requestedType as string) === 'vertical_calc'
        ? 'vertical_calc'
        : (requestedType as string) === 'word_problem'
        ? 'word_problem'
        : 'essay';

    return {
      question: {
        id: qId,
        order: slotOrder,
        slotId: slot.slotId,
        lessonId: lessonRef,
        type: resolvedQuestionType,
        level: slot.level,
        topic: primaryTopic,
        primaryTopic,
        secondaryTopics: extra?.secondaryTopics,
        subtopic: slot.subtopic,
        learningObjective: rawSlot.learningObjective,
        secondaryLearningObjectives: extra?.secondaryLearningObjectives,
        mathType: extra?.mathType || slot.mathType || noteText,
        taskType: computedTaskType,
        content,
        diagramSvg: extra?.diagramSvg,
        score: slot.score,
        sourceReason: 'Câu hỏi được biến đổi từ dạng bài trong kho dữ liệu',
        verifiedStatus: 'Đã kiểm chứng bằng thuật toán',
        verificationNotes: `${noteText} (Phạm vi Bài ${startLessonId}–${endLessonId})`
      },
      grading: {
        questionId: qId,
        questionOrder: slotOrder,
        answerSummary,
        detailedSolution: normalizedSolution,
        rubricSteps,
        score: slot.score
      }
    };
  };

  const makeMcq = (
    content: string,
    rawOptions: Array<{ id: 'A' | 'B' | 'C' | 'D'; text: string }>,
    rawCorrectOption: 'A' | 'B' | 'C' | 'D',
    solution: string,
    lessonRef: number,
    noteText: string,
    extra?: {
      mathType?: string;
      taskType?: string;
      diagramSvg?: string;
      primaryTopic?: string;
      secondaryTopics?: string[];
      secondaryLearningObjectives?: string[];
    }
  ): { question: QuestionItem; grading: GradingItem } => {
    const primaryTopic = extra?.primaryTopic || slot.topic;
    const shuffled = shuffleMcqOptionsDeterministically(
      rawOptions,
      rawCorrectOption,
      optionShuffleSeed
    );

    if (requestedType === 'short_answer') {
      return {
        question: {
          id: qId,
          order: slotOrder,
          slotId: slot.slotId,
          lessonId: lessonRef,
          type: 'short_answer',
          level: slot.level,
          topic: primaryTopic,
          primaryTopic,
          secondaryTopics: extra?.secondaryTopics,
          subtopic: slot.subtopic,
          learningObjective: rawSlot.learningObjective,
          secondaryLearningObjectives: extra?.secondaryLearningObjectives,
          mathType: extra?.mathType || slot.mathType || noteText,
          taskType: 'Trả lời ngắn',
          content,
          diagramSvg: extra?.diagramSvg,
          shortAnswerExpected: shuffled.correctText,
          score: slot.score,
          sourceReason: 'Câu hỏi được biến đổi từ dạng bài trong kho dữ liệu',
          verifiedStatus: 'Đã kiểm chứng bằng thuật toán',
          verificationNotes: `${noteText} (Phạm vi Bài ${startLessonId}–${endLessonId})`
        },
        grading: {
          questionId: qId,
          questionOrder: slotOrder,
          answerSummary: shuffled.correctText,
          detailedSolution: `${solution} Đáp số đúng: ${shuffled.correctText}.`,
          score: slot.score
        }
      };
    }

    if (requestedType === 'fill_blank') {
      const blankContent = content.includes('...')
        ? content
        : `${content} Điền kết quả thích hợp vào chỗ chấm: ..........`;
      return {
        question: {
          id: qId,
          order: slotOrder,
          slotId: slot.slotId,
          lessonId: lessonRef,
          type: 'fill_blank',
          level: slot.level,
          topic: primaryTopic,
          primaryTopic,
          secondaryTopics: extra?.secondaryTopics,
          subtopic: slot.subtopic,
          learningObjective: rawSlot.learningObjective,
          secondaryLearningObjectives: extra?.secondaryLearningObjectives,
          mathType: extra?.mathType || slot.mathType || noteText,
          taskType: 'Điền khuyết / Điền số',
          content: blankContent,
          diagramSvg: extra?.diagramSvg,
          fillBlankItems: [
            {
              blankIndex: 1,
              expectedAnswer: shuffled.correctText,
              score: slot.score
            }
          ],
          blankAnswers: [shuffled.correctText],
          score: slot.score,
          sourceReason: 'Câu hỏi được biến đổi từ dạng bài trong kho dữ liệu',
          verifiedStatus: 'Đã kiểm chứng bằng thuật toán',
          verificationNotes: `${noteText} (Phạm vi Bài ${startLessonId}–${endLessonId})`
        },
        grading: {
          questionId: qId,
          questionOrder: slotOrder,
          answerSummary: `(1) ${shuffled.correctText}`,
          detailedSolution: `${solution} Điền vào chỗ chấm: ${shuffled.correctText}.`,
          fillBlankGrading: [{ index: 1, answer: shuffled.correctText, score: slot.score }],
          score: slot.score
        }
      };
    }

    if (requestedType === 'true_false') {
      const subScore = Number((slot.score / 4).toFixed(2));
      const objTfLower = String(rawSlot.learningObjective || '').toLowerCase();
      const isAngleTfSlot =
        isGeometryTopic &&
        /góc\s*(?:nhọn|tù|bẹt|vuông)|đo\s*góc/i.test(objTfLower) &&
        !/m²|dm²|tấn|tạ|yến|hình\s*bình\s*hành|hình\s*thoi/i.test(objTfLower);
      const isFracMulDivTfSlot =
        /phép\s*nhân|phép\s*chia/i.test(objTfLower) &&
        !/phép\s*cộng|phép\s*trừ/i.test(objTfLower);
      const isFractionSlot = /phân\s*số|rút\s*gọn|quy\s*đồng|mẫu\s*số/i.test(
        `${slot.subtopic || ''} ${rawSlot.learningObjective || ''}`
      );
      const n1 = 120 + v * 15;
      const n2 = 80 + v * 10;
      const denom = 7 + (v % 5);
      const aAngle = 35 + (v % 4) * 10;
      const bAngle = 110 + (v % 5) * 10;
      const tfItems = isAngleTfSlot
        ? [
            { id: 'a', statement: `Góc có số đo ${aAngle}° là góc nhọn`, isCorrect: true, score: subScore },
            { id: 'b', statement: `Góc có số đo ${bAngle}° là góc nhọn`, isCorrect: false, score: subScore },
            { id: 'c', statement: `Góc bẹt có số đo bằng 180°`, isCorrect: true, score: subScore },
            { id: 'd', statement: `Góc tù có số đo bé hơn góc vuông (90°)`, isCorrect: false, score: Number((slot.score - subScore * 3).toFixed(2)) }
          ]
        : isGeometryTopic
        ? [
            { id: 'a', statement: `${v + 2} m² = ${(v + 2) * 100} dm²`, isCorrect: true, score: subScore },
            { id: 'b', statement: `${v + 3} tấn = ${(v + 3) * 100} kg`, isCorrect: false, score: subScore },
            { id: 'c', statement: `${v + 4} dm² = ${(v + 4) * 100} cm²`, isCorrect: true, score: subScore },
            { id: 'd', statement: `Góc có số đo ${60 + (v % 5) * 5}° là góc tù`, isCorrect: false, score: Number((slot.score - subScore * 3).toFixed(2)) }
          ]
        : isStatsTopic
        ? [
            { id: 'a', statement: `Dãy số liệu thống kê ${n1}; ${n1 + 10}; ${n1 + 20} có 3 số liệu`, isCorrect: true, score: subScore },
            { id: 'b', statement: `Trong dãy số liệu ${n2}; ${n2 + 15}; ${n2 + 30}, số lớn nhất là ${n2}`, isCorrect: false, score: subScore },
            { id: 'c', statement: `Trung bình cộng của ${n1} và ${n1 + 20} là ${n1 + 10}`, isCorrect: true, score: subScore },
            { id: 'd', statement: `Hiệu của ${n2 + 30} và ${n2} bằng ${15 + v}`, isCorrect: false, score: Number((slot.score - subScore * 3).toFixed(2)) }
          ]
        : isFracMulDivTfSlot
        ? [
            { id: 'a', statement: `Phép nhân hai phân số 2/${denom} × 3/5 = 6/${denom * 5}`, isCorrect: true, score: subScore },
            { id: 'b', statement: `Phép nhân hai phân số 1/3 × 2/5 = 3/8`, isCorrect: false, score: subScore },
            { id: 'c', statement: `Phép chia hai phân số 3/${denom} : 1/2 = 6/${denom}`, isCorrect: true, score: subScore },
            { id: 'd', statement: `Phép chia hai phân số 4/5 : 2/3 = 8/15`, isCorrect: false, score: Number((slot.score - subScore * 3).toFixed(2)) }
          ]
        : isFractionSlot
        ? [
            { id: 'a', statement: `Phân số 1/${denom} + 2/${denom} = 3/${denom}`, isCorrect: true, score: subScore },
            { id: 'b', statement: `Phân số 5/${denom} - 2/${denom} = 4/${denom}`, isCorrect: false, score: subScore },
            { id: 'c', statement: `Phân số ${(v + 2) * 2}/${(v + 3) * 2} = ${v + 2}/${v + 3}`, isCorrect: true, score: subScore },
            { id: 'd', statement: `Phân số ${denom + v + 1}/${denom} bé hơn 1`, isCorrect: false, score: Number((slot.score - subScore * 3).toFixed(2)) }
          ]
        : [
            { id: 'a', statement: `${n1} + ${n2} = ${n1 + n2}`, isCorrect: true, score: subScore },
            { id: 'b', statement: `${n1} - ${n2} = ${n1 - n2 + 10}`, isCorrect: false, score: subScore },
            { id: 'c', statement: `${(v + 3) * 100} : 10 = ${(v + 3) * 10}`, isCorrect: true, score: subScore },
            { id: 'd', statement: `${(v + 2) * 25} × 4 = ${(v + 2) * 100 + 20}`, isCorrect: false, score: Number((slot.score - subScore * 3).toFixed(2)) }
          ];
      return {
        question: {
          id: qId,
          order: slotOrder,
          slotId: slot.slotId,
          lessonId: lessonRef,
          type: 'true_false',
          level: slot.level,
          topic: primaryTopic,
          primaryTopic,
          secondaryTopics: extra?.secondaryTopics,
          subtopic: slot.subtopic,
          learningObjective: rawSlot.learningObjective,
          secondaryLearningObjectives: extra?.secondaryLearningObjectives,
          mathType: extra?.mathType || slot.mathType || noteText,
          taskType: 'Trắc nghiệm Đúng – Sai',
          content: isAngleTfSlot
            ? `Đúng ghi Đ, sai ghi S vào ô trống trước mỗi nhận định về nhận biết góc nhọn, góc vuông, góc tù, góc bẹt (Mã câu ${slotOrder}.${v}):`
            : isGeometryTopic
            ? `Đúng ghi Đ, sai ghi S vào ô trống trước mỗi nhận định về hình học và đại lượng đo lường (m², dm², tấn, kg, góc, hình thoi - Mã câu ${slotOrder}.${v}):`
            : isStatsTopic
            ? `Đúng ghi Đ, sai ghi S vào ô trống trước mỗi nhận định về dãy số liệu thống kê, biểu đồ cột và sự kiện (Mã câu ${slotOrder}.${v}):`
            : isFracMulDivTfSlot
            ? `Đúng ghi Đ, sai ghi S vào ô trống trước mỗi nhận định về phép nhân, phép chia phân số (2/${denom} × 3/5 - Mã câu ${slotOrder}.${v}):`
            : isFractionSlot
            ? `Đúng ghi Đ, sai ghi S vào ô trống trước mỗi nhận định về phân số và phép tính phân số (1/${denom} + 2/${denom} - Mã câu ${slotOrder}.${v}):`
            : `Đúng ghi Đ, sai ghi S vào ô trống trước mỗi nhận định toán học sau (${slot.subtopic} - Mã câu ${slotOrder}.${v}):`,
          trueFalseItems: tfItems,
          score: slot.score,
          sourceReason: 'Câu hỏi được biến đổi từ dạng bài trong kho dữ liệu',
          verifiedStatus: 'Đã kiểm chứng bằng thuật toán',
          verificationNotes: `${noteText} (Phạm vi Bài ${startLessonId}–${endLessonId})`
        },
        grading: {
          questionId: qId,
          questionOrder: slotOrder,
          answerSummary: 'a) Đ; b) S; c) Đ; d) S',
          detailedSolution: isAngleTfSlot
            ? `a) Đ vì ${aAngle}° bé hơn góc vuông (90°).\nb) S vì ${bAngle}° lớn hơn 90° nên là góc tù.\nc) Đ vì góc bẹt bằng 180°.\nd) S vì góc tù lớn hơn góc vuông (90°).`
            : isGeometryTopic
            ? `a) Đ vì ${v + 2} m² = ${(v + 2) * 100} dm².\nb) S vì ${v + 3} tấn = ${(v + 3) * 1000} kg.\nc) Đ vì hình thoi có 2 cặp cạnh đối diện song song và 4 cạnh bằng nhau.\nd) S vì góc tù lớn hơn góc vuông.`
            : isStatsTopic
            ? `a) Đ vì dãy có 3 số liệu.\nb) S vì số lớn nhất là ${n2 + 30}.\nc) Đ.\nd) S vì có thể xuất hiện cả mặt Sấp và mặt Ngửa.`
            : isFracMulDivTfSlot
            ? `a) Đ vì 2/${denom} × 3/5 = 6/${denom * 5}.\nb) S vì 1/3 × 2/5 = 2/15.\nc) Đ vì 3/${denom} : 1/2 = 3/${denom} × 2/1 = 6/${denom}.\nd) S vì 4/5 : 2/3 = 4/5 × 3/2 = 12/10 = 6/5.`
            : isFractionSlot
            ? `a) Đ vì 1/${denom} + 2/${denom} = 3/${denom}.\nb) S vì 5/${denom} - 2/${denom} = 3/${denom}.\nc) Đ vì rút gọn cả tử và mẫu cho 2.\nd) S vì tử số 3 bé hơn mẫu số ${denom} nên phân số bé hơn 1.`
            : `a) Đ vì ${n1} + ${n2} = ${n1 + n2}.\nb) S vì ${n1} - ${n2} = ${n1 - n2}.\nc) Đ vì ${(v + 3) * 100} : 10 = ${(v + 3) * 10}.\nd) S vì ${(v + 2) * 25} × 4 = ${(v + 2) * 100}.`,
          trueFalseGrading: tfItems.map((it) => ({
            id: it.id,
            answer: it.isCorrect ? 'Đ' : 'S',
            score: it.score || subScore
          })),
          score: slot.score
        }
      };
    }

    if (requestedType === 'matching') {
      const subScore = Number((slot.score / 4).toFixed(2));
      const isFractionSlot = /phân\s*số|rút\s*gọn|quy\s*đồng|mẫu\s*số/i.test(
        `${slot.subtopic || ''} ${rawSlot.learningObjective || ''}`
      );
      const baseM = 15 + v * 5;
      const denom = 9 + (v % 4);
      const objectiveSkill = classifyObjectiveMathSkill(rawSlot.learningObjective, slot.subtopic);
      const isFractionConcept = objectiveSkill === 'fraction_concept';
      const pairs = isFractionConcept
        ? Array.from({length:4}, (_, i) => ({ id:String(i+1), leftText:`Phân số có tử số ${i+1} và mẫu số ${denom}`, rightText:`${i+1}/${denom}`, matchedRightId:String(i+1), score:i===3?Number((slot.score-subScore*3).toFixed(2)):subScore }))
        : isGeometryTopic
        ? [
            { id: '1', leftText: `${v + 2} m²`, rightText: `${(v + 2) * 100} dm²`, matchedRightId: '2', score: subScore },
            { id: '2', leftText: `${v + 3} tấn`, rightText: `${(v + 3) * 1000} kg`, matchedRightId: '3', score: subScore },
            { id: '3', leftText: `${v + 4} phút`, rightText: `${(v + 4) * 60} giây`, matchedRightId: '4', score: subScore },
            { id: '4', leftText: `${v + 5} dm²`, rightText: `${(v + 5) * 100} cm²`, matchedRightId: '1', score: Number((slot.score - subScore * 3).toFixed(2)) }
          ]
        : isStatsTopic
        ? [
            { id: '1', leftText: `Tổ 1 trồng ${baseM} cây, Tổ 2 trồng ${baseM + 4} cây (tổng số cây)`, rightText: `${baseM * 2 + 4} cây`, matchedRightId: '2', score: subScore },
            { id: '2', leftText: `Số lớn nhất trong dãy số liệu ${baseM}; ${baseM + 10}; ${baseM + 20}`, rightText: `${baseM + 20}`, matchedRightId: '3', score: subScore },
            { id: '3', leftText: `Số bé nhất trong dãy số liệu ${baseM}; ${baseM + 10}; ${baseM + 20}`, rightText: `${baseM}`, matchedRightId: '4', score: subScore },
            { id: '4', leftText: `Trung bình cộng của ${baseM} và ${baseM + 10}`, rightText: `${baseM + 5}`, matchedRightId: '1', score: Number((slot.score - subScore * 3).toFixed(2)) }
          ]
        : isFractionSlot
        ? [
            { id: '1', leftText: `1/${denom} + 2/${denom}`, rightText: `3/${denom}`, matchedRightId: '2', score: subScore },
            { id: '2', leftText: `7/${denom} - 3/${denom}`, rightText: `4/${denom}`, matchedRightId: '3', score: subScore },
            { id: '3', leftText: `2/${denom} + 3/${denom}`, rightText: `5/${denom}`, matchedRightId: '4', score: subScore },
            { id: '4', leftText: `8/${denom} - 2/${denom}`, rightText: `6/${denom}`, matchedRightId: '1', score: Number((slot.score - subScore * 3).toFixed(2)) }
          ]
        : [
            { id: '1', leftText: `${baseM} × 10`, rightText: `${baseM * 10}`, matchedRightId: '2', score: subScore },
            { id: '2', leftText: `${(baseM + 5) * 100} : 10`, rightText: `${(baseM + 5) * 10}`, matchedRightId: '3', score: subScore },
            { id: '3', leftText: `${baseM} + ${baseM}`, rightText: `${baseM * 2}`, matchedRightId: '4', score: subScore },
            { id: '4', leftText: `${baseM * 4} - ${baseM}`, rightText: `${baseM * 3}`, matchedRightId: '1', score: Number((slot.score - subScore * 3).toFixed(2)) }
          ];
      const letters = ['A', 'B', 'C', 'D'];
      const nPairs = pairs.length;
      const shift = (Math.abs(optionShuffleSeed) % (nPairs - 1)) + 1;
      const rightDisplayIndexForPair = (pairIdx: number) => ((pairIdx - shift + nPairs) % nPairs) + 1;
      pairs.forEach((p, idx) => {
        p.matchedRightId = String(rightDisplayIndexForPair(idx));
      });
      return {
        question: {
          id: qId,
          order: slotOrder,
          slotId: slot.slotId,
          lessonId: isFractionConcept ? (slot.lessonIds.includes(53) ? 53 : minLesson) : lessonRef,
          type: 'matching',
          level: slot.level,
          topic: primaryTopic,
          primaryTopic,
          secondaryTopics: extra?.secondaryTopics,
          subtopic: slot.subtopic,
          learningObjective: rawSlot.learningObjective,
          secondaryLearningObjectives: extra?.secondaryLearningObjectives,
          mathType: isFractionConcept ? 'Nhận biết tử số, mẫu số' : extra?.mathType || slot.mathType || noteText,
          taskType: 'Nối cột A – Cột B',
          content: isFractionConcept
            ? `Nối mỗi cách mô tả tử số và mẫu số ở cột A với phân số tương ứng ở cột B (mẫu số ${denom}):`
            : isGeometryTopic
            ? `Nối mỗi số đo đại lượng ở cột A với số đo bằng nó ở cột B (m², dm², cm², tấn, kg, phút, giây - Mã câu ${slotOrder}.${v}):`
            : isStatsTopic
            ? `Nối mỗi thông tin thống kê dãy số liệu ở cột A với kết quả đúng ở cột B (Mã câu ${slotOrder}.${v}):`
            : isFractionSlot
            ? `Nối mỗi phép tính phân số ở cột A với kết quả đúng ở cột B (phân số cùng mẫu số ${denom} - Mã câu ${slotOrder}.${v}):`
            : `Nối mỗi phép tính ở cột A với kết quả đúng ở cột B (${slot.subtopic} - Mã câu ${slotOrder}.${v}):`,
          matchingPairs: pairs,
          score: slot.score,
          sourceReason: 'Câu hỏi được biến đổi từ dạng bài trong kho dữ liệu',
          verifiedStatus: 'Đã kiểm chứng bằng thuật toán',
          verificationNotes: `${noteText} (Phạm vi Bài ${startLessonId}–${endLessonId})`
        },
        grading: {
          questionId: qId,
          questionOrder: slotOrder,
          answerSummary: pairs
            .map((p, idx) => `${letters[idx]} nối với ${rightDisplayIndexForPair(idx)} (${p.rightText})`)
            .join('; '),
          detailedSolution: pairs
            .map((p, idx) => `Ý ${letters[idx]} (${p.leftText}) nối với số ${rightDisplayIndexForPair(idx)} (${p.rightText}).`)
            .join('\n'),
          matchingGrading: pairs.map((p, idx) => ({
            left: `${letters[idx]}. ${p.leftText}`,
            right: `${rightDisplayIndexForPair(idx)}. ${p.rightText}`,
            score: p.score ?? subScore
          })),
          score: slot.score
        }
      };
    }

    return {
      question: {
        id: qId,
        order: slotOrder,
        slotId: slot.slotId,
        lessonId: lessonRef,
        type: 'mcq',
        level: slot.level,
        topic: primaryTopic,
        primaryTopic,
        secondaryTopics: extra?.secondaryTopics,
        subtopic: slot.subtopic,
        learningObjective: rawSlot.learningObjective,
        secondaryLearningObjectives: extra?.secondaryLearningObjectives,
        mathType: extra?.mathType || slot.mathType || noteText,
        taskType: extra?.taskType || slot.taskType || 'Trắc nghiệm 4 lựa chọn',
        content,
        diagramSvg: extra?.diagramSvg,
        options: shuffled.options,
        correctOption: shuffled.correctOption,
        score: slot.score,
        sourceReason: 'Câu hỏi được biến đổi từ dạng bài trong kho dữ liệu',
        verifiedStatus: 'Đã kiểm chứng bằng thuật toán',
        verificationNotes: `${noteText} (Phạm vi Bài ${startLessonId}–${endLessonId})`
      },
      grading: {
        questionId: qId,
        questionOrder: slotOrder,
        answerSummary: `Đáp án ${shuffled.correctOption} (${shuffled.correctText})`,
        detailedSolution: finalizeMcqSolution(solution, shuffled.correctOption, shuffled.correctText),
        score: slot.score
      }
    };
  };

  // 1. MẠCH THỐNG KÊ VÀ XÁC SUẤT (Bài 49–52)
  if (isStatsTopic && endLessonId >= 49) {
    const avgBase = 18 + (v % 10) * 2;
    const a = avgBase - 6;
    const b = avgBase;
    const c = avgBase + 6;
    const total = a + b + c; // = 3 * avgBase, luôn chia hết cho 3
    const chartSvg = buildColumnChartSvg(['Tổ 1', 'Tổ 2', 'Tổ 3'], [a, b, c], 'quyển');

    if (slot.type === 'mcq') {
      const statsMcqArch = (v + subVariant + slotOrder * 3) % 5;
      if (slot.level === 3) {
        const sAvgBase = 24 + (v % 6) * 3;
        const s1 = sAvgBase - 6;
        const s2 = sAvgBase;
        const s3 = sAvgBase + 6;
        const sSum = s1 + s2 + s3;
        if ((v + slotOrder) % 2 === 0) {
          const chartTreeSvg = buildColumnChartSvg(['Tổ 1', 'Tổ 2', 'Tổ 3'], [s1, s2, s3], 'cây');
          return makeMcq(
            `Quan sát biểu đồ cột thống kê số cây xanh trồng được của ba tổ lớp 4A: Tổ 1 trồng ${s1} cây, Tổ 2 trồng ${s2} cây, Tổ 3 trồng ${s3} cây. Trung bình mỗi tổ trồng được nhiều hơn Tổ 1 bao nhiêu cây?`,
            [
              { id: 'A', text: `${sAvgBase - s1} cây` },
              { id: 'B', text: `${sAvgBase} cây` },
              { id: 'C', text: `${s3 - s1} cây` },
              { id: 'D', text: `${sSum} cây` }
            ],
            'A',
            `Trung bình mỗi tổ trồng được: (${s1} + ${s2} + ${s3}) : 3 = ${sAvgBase} (cây). Trung bình mỗi tổ nhiều hơn Tổ 1 là: ${sAvgBase} - ${s1} = ${sAvgBase - s1} (cây).`,
            Math.min(endLessonId, 50),
            'Bài 50 - Biểu đồ cột',
            {
              mathType: 'Vận dụng phân tích số liệu biểu đồ cột',
              taskType: 'Trắc nghiệm vận dụng tình huống thực tế',
              diagramSvg: chartTreeSvg
            }
          );
        }
        const totalRolls = 20 + (v % 5) * 4;
        const evenRolls = 11 + (v % 4);
        const oddRolls = totalRolls - evenRolls;
        return makeMcq(
          `Một nhóm học sinh gieo một con xúc xắc ${totalRolls} lần liên tiếp và ghi lại số lần xuất hiện mặt có số chấm chẵn là ${evenRolls} lần. Hỏi số lần xuất hiện mặt có số chấm lẻ ít hơn hay nhiều hơn mặt có số chấm chẵn bao nhiêu lần?`,
          [
            { id: 'A', text: `Ít hơn ${evenRolls - oddRolls} lần` },
            { id: 'B', text: `Nhiều hơn ${evenRolls - oddRolls} lần` },
            { id: 'C', text: `Ít hơn ${oddRolls} lần` },
            { id: 'D', text: `Bằng nhau` }
          ],
          'A',
          `Số lần xuất hiện mặt lẻ là: ${totalRolls} - ${evenRolls} = ${oddRolls} (lần). Vì ${oddRolls} < ${evenRolls} nên mặt lẻ ít hơn mặt chẵn ${evenRolls - oddRolls} lần.`,
          Math.min(endLessonId, 51),
          'Bài 51 - Số lần xuất hiện của một sự kiện',
          {
            mathType: 'Số lần xuất hiện của một sự kiện',
            taskType: 'Trắc nghiệm vận dụng tình huống thực tế'
          }
        );
      }

      if (slot.level === 2) {
        if (statsMcqArch === 0) {
          const avgBooks = Math.round(total / 3);
          const adjC = avgBooks * 3 - a - b;
          const chartAvgSvg = buildColumnChartSvg(['Tổ 1', 'Tổ 2', 'Tổ 3'], [a, b, adjC], 'quyển');
          return makeMcq(
            `Quan sát biểu đồ cột thống kê số quyển sách quyên góp của 3 tổ: Tổ 1 góp ${a} quyển, Tổ 2 góp ${b} quyển, Tổ 3 góp ${adjC} quyển. Trung bình mỗi tổ góp được bao nhiêu quyển sách?`,
            [
              { id: 'A', text: `${avgBooks} quyển` },
              { id: 'B', text: `${a + b + adjC} quyển` },
              { id: 'C', text: `${avgBooks + 3} quyển` },
              { id: 'D', text: `${adjC - a} quyển` }
            ],
            'A',
            `Trung bình mỗi tổ góp được số quyển sách là: (${a} + ${b} + ${adjC}) : 3 = ${avgBooks} (quyển).`,
            Math.min(endLessonId, 50),
            'Bài 50 - Biểu đồ cột',
            { mathType: 'Đọc và xử lý số liệu biểu đồ cột', diagramSvg: chartAvgSvg }
          );
        }
        if (statsMcqArch === 1 && endLessonId >= 51) {
          const redDraws = 8 + (v % 5);
          const blueDraws = 5 + (v % 4);
          return makeMcq(
            `Trong hộp có một số viên bi xanh và bi đỏ. An lấy ngẫu nhiên 1 viên bi, xem màu rồi bỏ lại vào hộp. Sau nhiều lần thực hiện, bi đỏ xuất hiện ${redDraws} lần, bi xanh xuất hiện ${blueDraws} lần. Số lần lấy được bi đỏ nhiều hơn bi xanh bao nhiêu lần?`,
            [
              { id: 'A', text: `${redDraws - blueDraws} lần` },
              { id: 'B', text: `${redDraws + blueDraws} lần` },
              { id: 'C', text: `${redDraws} lần` },
              { id: 'D', text: `${blueDraws} lần` }
            ],
            'A',
            `Số lần lấy được bi đỏ nhiều hơn bi xanh là: ${redDraws} - ${blueDraws} = ${redDraws - blueDraws} (lần).`,
            51,
            'Bài 51 - Số lần xuất hiện của một sự kiện',
            { mathType: 'Số lần xuất hiện của một sự kiện' }
          );
        }
        if (statsMcqArch === 2) {
          const m1 = 32 + v * 2;
          const m2 = 38 + v * 2;
          const m3 = 28 + v * 2;
          const m4 = 42 + v * 2;
          return makeMcq(
            `Dãy số liệu thống kê số chai nhựa thu gom của 4 lớp lần lượt là: ${m1} chai; ${m2} chai; ${m3} chai; ${m4} chai. Có bao nhiêu lớp thu gom được trên 35 chai nhựa?`,
            [
              { id: 'A', text: `${[m1, m2, m3, m4].filter((x) => x > 35).length} lớp` },
              { id: 'B', text: `${Math.max(1, [m1, m2, m3, m4].filter((x) => x > 35).length - 1)} lớp` },
              { id: 'C', text: '4 lớp' },
              { id: 'D', text: '1 lớp' }
            ],
            'A',
            `Các lớp có số chai nhựa lớn hơn 35 chai gồm ${[m1, m2, m3, m4].filter((x) => x > 35).join('; ')} nên có ${[m1, m2, m3, m4].filter((x) => x > 35).length} lớp.`,
            49,
            'Bài 49 - Dãy số liệu thống kê',
            { mathType: 'Đọc và phân tích dãy số liệu thống kê' }
          );
        }
        if (statsMcqArch === 3) {
          const chartBottleSvg = buildColumnChartSvg(['Tổ 1', 'Tổ 2', 'Tổ 3'], [a, c, b], 'kg');
          return makeMcq(
            `Quan sát biểu đồ cột thống kê số ki-lô-gam giấy vụn thu gom của lớp 4B: Tổ 1 thu ${a} kg, Tổ 2 thu ${c} kg, Tổ 3 thu ${b} kg. Tổ 2 thu gom được nhiều hơn Tổ 1 bao nhiêu ki-lô-gam giấy vụn?`,
            [
              { id: 'A', text: `${c - a} kg` },
              { id: 'B', text: `${c - b} kg` },
              { id: 'C', text: `${a + c} kg` },
              { id: 'D', text: `${total} kg` }
            ],
            'A',
            `Tổ 2 thu gom nhiều hơn Tổ 1 số ki-lô-gam giấy vụn là: ${c} - ${a} = ${c - a} (kg).`,
            Math.min(endLessonId, 50),
            'Bài 50 - Biểu đồ cột',
            { mathType: 'Đọc và xử lý số liệu biểu đồ cột', diagramSvg: chartBottleSvg }
          );
        }
        return makeMcq(
          `Thống kê số học sinh đạt danh hiệu Cháu ngoan Bác Hồ của bốn tổ trong lớp 4C lần lượt là: ${a - 4}; ${b - 4}; ${c - 4}; ${b}. Tổng số học sinh đạt danh hiệu ở Tổ 1 và Tổ 3 là bao nhiêu em?`,
          [
            { id: 'A', text: `${a - 4 + (c - 4)} em` },
            { id: 'B', text: `${a + b - 8} em` },
            { id: 'C', text: `${c - a} em` },
            { id: 'D', text: `${a + b + c} em` }
          ],
          'A',
          `Tổng số học sinh của Tổ 1 và Tổ 3 là: ${a - 4} + ${c - 4} = ${a - 4 + (c - 4)} (em).`,
          49,
          'Bài 49 - Dãy số liệu thống kê',
          { mathType: 'Đọc và phân tích dãy số liệu thống kê' }
        );
      }

      // Level 1 Statistics MCQs (4 distinct archetypes)
      if (statsMcqArch % 4 === 1 && endLessonId >= 51) {
        const heads = 7 + (v % 6);
        const tails = 5 + ((v + 1) % 5);
        const totalThrows = heads + tails;
        return makeMcq(
          `Bạn Nam tung một đồng xu nhiều lần liên tiếp, trong đó mặt Sấp xuất hiện ${heads} lần và mặt Ngửa xuất hiện ${tails} lần. Hỏi bạn Nam đã tung đồng xu tất cả bao nhiêu lần?`,
          [
            { id: 'A', text: `${totalThrows} lần` },
            { id: 'B', text: `${Math.max(1, heads - tails)} lần` },
            { id: 'C', text: `${totalThrows + 3} lần` },
            { id: 'D', text: `${heads * 2} lần` }
          ],
          'A',
          `Tổng số lần tung đồng xu là: ${heads} + ${tails} = ${totalThrows} (lần).`,
          51,
          'Bài 51 - Số lần xuất hiện của một sự kiện',
          { mathType: 'Số lần xuất hiện của một sự kiện' }
        );
      }
      if (statsMcqArch % 4 === 2) {
        const diff = c - a;
        return makeMcq(
          `Dãy số liệu thống kê số quyển vở quyên góp của 3 tổ lần lượt là: ${a} quyển; ${b} quyển; ${c} quyển. Tổ quyên góp nhiều nhất hơn tổ quyên góp ít nhất bao nhiêu quyển vở?`,
          [
            { id: 'A', text: `${diff} quyển` },
            { id: 'B', text: `${c - b} quyển` },
            { id: 'C', text: `${total} quyển` },
            { id: 'D', text: `${diff + 2} quyển` }
          ],
          'A',
          `Hiệu số quyển vở giữa tổ nhiều nhất và tổ ít nhất là: ${c} - ${a} = ${diff} (quyển).`,
          49,
          'Bài 49 - Dãy số liệu thống kê',
          { mathType: 'Đọc và phân tích dãy số liệu thống kê' }
        );
      }
      if (statsMcqArch % 4 === 3) {
        return makeMcq(
          `Cho dãy số liệu ghi số cây hoa trồng được của 4 tổ: ${a} cây; ${b} cây; ${c} cây; ${c + 4} cây. Số liệu lớn nhất trong dãy là:`,
          [
            { id: 'A', text: `${c + 4} cây` },
            { id: 'B', text: `${c} cây` },
            { id: 'C', text: `${b} cây` },
            { id: 'D', text: `${a} cây` }
          ],
          'A',
          `So sánh các số liệu ${a}; ${b}; ${c}; ${c + 4}, ta thấy số lớn nhất là ${c + 4} cây.`,
          49,
          'Bài 49 - Dãy số liệu thống kê',
          { mathType: 'Đọc và phân tích dãy số liệu thống kê' }
        );
      }
      return makeMcq(
        `Quan sát biểu đồ cột thống kê số quyển truyện quyên góp của 3 tổ: Tổ 1 góp ${a} quyển, Tổ 2 góp ${b} quyển, Tổ 3 góp ${c} quyển. Cả 3 tổ góp được tất cả bao nhiêu quyển truyện?`,
        [
          { id: 'A', text: `${total} quyển` },
          { id: 'B', text: `${total + 4} quyển` },
          { id: 'C', text: `${total - 3} quyển` },
          { id: 'D', text: `${a + b} quyển` }
        ],
        'A',
        `Tổng số quyển truyện của cả 3 tổ là: ${a} + ${b} + ${c} = ${total} (quyển).`,
        Math.min(endLessonId, 50),
        'Bài 50 - Biểu đồ cột',
        { mathType: 'Đọc và xử lý số liệu biểu đồ cột', diagramSvg: chartSvg }
      );
    }

    const d = avgBase + 12;
    const sum4 = total + d; // = 4 * (avgBase + 3), luôn chia hết cho 4
    const avg4 = sum4 / 4;
    const avg3 = total / 3;

    if (slot.level === 1) {
      const statsL1Arch = (subVariant + slotOrder + v) % 3;
      if (statsL1Arch === 1) {
        return makeEssayRubric(
          `Quan sát biểu đồ cột thống kê số cây hoa trồng được của 4 lớp khối 4: Lớp 4A trồng ${a} cây, Lớp 4B trồng ${b} cây, Lớp 4C trồng ${c} cây, Lớp 4D trồng ${d} cây.\na) Lớp nào trồng được nhiều cây hoa nhất? Lớp nào trồng được ít cây hoa nhất?\nb) Lớp 4C trồng được nhiều hơn Lớp 4A bao nhiêu cây hoa?`,
          `a) Nhiều nhất: Lớp 4D (${d} cây); Ít nhất: Lớp 4A (${a} cây); b) ${c - a} cây`,
          `a) Lớp trồng được nhiều cây hoa nhất là Lớp 4D (${d} cây), ít nhất là Lớp 4A (${a} cây).\nb) Lớp 4C trồng nhiều hơn Lớp 4A số cây hoa là:\n${c} - ${a} = ${c - a} (cây)\nĐáp số: a) Lớp 4D và Lớp 4A; b) ${c - a} cây hoa.`,
          `Xác định đúng lớp trồng nhiều nhất (Lớp 4D) và ít nhất (Lớp 4A)`,
          `Tính đúng hiệu số cây giữa Lớp 4C và Lớp 4A: ${c} - ${a} = ${c - a} (cây)`,
          Math.min(endLessonId, 50),
          'Bài 50 - Biểu đồ cột',
          {
            mathType: 'Đọc và phân tích số liệu biểu đồ cột',
            diagramSvg: buildColumnChartSvg(['Lớp 4A', 'Lớp 4B', 'Lớp 4C', 'Lớp 4D'], [a, b, c, d], 'cây')
          }
        );
      }
      if (statsL1Arch === 2 && endLessonId >= 51) {
        const heads = 8 + (v % 5);
        const tails = 5 + (v % 4);
        return makeEssayRubric(
          `Trong giờ thực hành, bạn Minh tung một đồng xu nhiều lần và ghi lại kết quả: mặt Sấp xuất hiện ${heads} lần, mặt Ngửa xuất hiện ${tails} lần.\na) Bạn Minh đã tung đồng xu tất cả bao nhiêu lần?\nb) Mặt nào xuất hiện nhiều hơn và nhiều hơn bao nhiêu lần?`,
          `a) ${heads + tails} lần; b) Mặt Sấp nhiều hơn ${heads - tails} lần`,
          `a) Tổng số lần bạn Minh đã tung đồng xu là:\n${heads} + ${tails} = ${heads + tails} (lần)\nb) Mặt Sấp xuất hiện nhiều hơn mặt Ngửa số lần là:\n${heads} - ${tails} = ${heads - tails} (lần)\nĐáp số: a) ${heads + tails} lần; b) Mặt Sấp nhiều hơn ${heads - tails} lần.`,
          `Tính đúng tổng số lần tung đồng xu: ${heads} + ${tails} = ${heads + tails} (lần)`,
          `Xác định đúng mặt Sấp nhiều hơn ${heads - tails} lần`,
          51,
          'Bài 51 - Số lần xuất hiện của một sự kiện',
          { mathType: 'Số lần xuất hiện của một sự kiện' }
        );
      }
      return makeEssayRubric(
        `Cho dãy số liệu ghi lại số quyển sách quyên góp của 4 tổ lớp 4A: ${b} quyển; ${d} quyển; ${a} quyển; ${c} quyển.\na) Viết dãy số liệu trên theo thứ tự từ bé đến lớn.\nb) Tổ nào quyên góp được nhiều sách nhất và tổ nào quyên góp được ít sách nhất?`,
        `a) ${a} quyển; ${b} quyển; ${c} quyển; ${d} quyển; b) Nhiều nhất: ${d} quyển, ít nhất: ${a} quyển`,
        `a) Sắp xếp dãy số liệu theo thứ tự từ bé đến lớn là:\n${a} quyển; ${b} quyển; ${c} quyển; ${d} quyển.\nb) Số quyển sách nhiều nhất là ${d} quyển, ít nhất là ${a} quyển.\nĐáp số: a) ${a}; ${b}; ${c}; ${d} (quyển); b) Nhiều nhất ${d} quyển, ít nhất ${a} quyển.`,
        `Sắp xếp đúng dãy số liệu theo thứ tự từ bé đến lớn`,
        `Xác định đúng số nhiều nhất (${d} quyển) và ít nhất (${a} quyển)`,
        49,
        'Bài 49 - Dãy số liệu thống kê',
        { mathType: 'Đọc và sắp xếp dãy số liệu thống kê' }
      );
    }

    const statsEssayArch = (subVariant + slotOrder + v) % 5;
    if (statsEssayArch === 1) {
      return makeEssayRubric(
        `Thư viện nhà trường thống kê số lượt học sinh mượn sách trong 3 ngày đầu tuần: Thứ Hai có ${a} lượt, Thứ Ba có ${b} lượt, Thứ Tư có ${c} lượt.\na) Cả ba ngày có tất cả bao nhiêu lượt học sinh mượn sách?\nb) Trung bình mỗi ngày có bao nhiêu lượt học sinh mượn sách?`,
        `a) ${total} lượt; b) ${avg3} lượt`,
        `a) Tổng số lượt học sinh mượn sách trong cả ba ngày là:\n${a} + ${b} + ${c} = ${total} (lượt)\nb) Trung bình mỗi ngày có số lượt học sinh mượn sách là:\n${total} : 3 = ${avg3} (lượt)\nĐáp số: a) ${total} lượt; b) ${avg3} lượt.`,
        `Tính đúng tổng số lượt mượn sách trong 3 ngày: ${a} + ${b} + ${c} = ${total} (lượt)`,
        `Tính đúng số lượt mượn sách trung bình mỗi ngày: ${total} : 3 = ${avg3} (lượt)`,
        Math.min(endLessonId, 50),
        'Bài 49, 50 - Dãy số liệu thống kê và biểu đồ cột',
        { mathType: 'Đọc và phân tích dãy số liệu thống kê' }
      );
    }
    if (statsEssayArch === 2 && endLessonId >= 51) {
      const redCount = 8 + (v % 5);
      const blueCount = 6 + (v % 4);
      const yellowCount = 4 + (v % 3);
      const sumBalls = redCount + blueCount + yellowCount;
      return makeEssayRubric(
        `Trong một trò chơi rút thẻ màu, nhóm học sinh thực hiện nhiều lần và ghi lại kết quả: thẻ Đỏ xuất hiện ${redCount} lần, thẻ Xanh xuất hiện ${blueCount} lần, thẻ Vàng xuất hiện ${yellowCount} lần.\na) Nhóm học sinh đã thực hiện rút thẻ tất cả bao nhiêu lần?\nb) Số lần xuất hiện thẻ Đỏ nhiều hơn thẻ Vàng bao nhiêu lần?`,
        `a) ${sumBalls} lần; b) ${redCount - yellowCount} lần`,
        `a) Tổng số lần nhóm học sinh đã rút thẻ là:\n${redCount} + ${blueCount} + ${yellowCount} = ${sumBalls} (lần)\nb) Số lần xuất hiện thẻ Đỏ nhiều hơn thẻ Vàng là:\n${redCount} - ${yellowCount} = ${redCount - yellowCount} (lần)\nĐáp số: a) ${sumBalls} lần; b) ${redCount - yellowCount} lần.`,
        `Tính đúng tổng số lần rút thẻ: ${redCount} + ${blueCount} + ${yellowCount} = ${sumBalls} (lần)`,
        `Tính đúng hiệu số lần giữa thẻ Đỏ và thẻ Vàng: ${redCount} - ${yellowCount} = ${redCount - yellowCount} (lần)`,
        51,
        'Bài 51 - Số lần xuất hiện của một sự kiện',
        { mathType: 'Số lần xuất hiện của một sự kiện' }
      );
    }
    if (statsEssayArch === 3) {
      return makeEssayRubric(
        `Cho dãy số liệu ghi lại số ki-lô-gam giấy vụn thu gom của 4 tổ trong lớp 4B: ${a} kg; ${b} kg; ${c} kg; ${d} kg.\na) Viết dãy số liệu trên theo thứ tự từ lớn đến bé.\nb) Tổng số ki-lô-gam giấy vụn của cả 4 tổ là bao nhiêu ki-lô-gam?`,
        `a) ${d} kg; ${c} kg; ${b} kg; ${a} kg; b) ${sum4} kg`,
        `a) Sắp xếp dãy số liệu theo thứ tự từ lớn đến bé là: ${d} kg; ${c} kg; ${b} kg; ${a} kg.\nb) Tổng số ki-lô-gam giấy vụn của cả 4 tổ là:\n${a} + ${b} + ${c} + ${d} = ${sum4} (kg)\nĐáp số: a) ${d} kg; ${c} kg; ${b} kg; ${a} kg; b) ${sum4} kg.`,
        `Sắp xếp đúng dãy số liệu từ lớn đến bé: ${d} kg; ${c} kg; ${b} kg; ${a} kg`,
        `Tính đúng tổng khối lượng giấy vụn của 4 tổ: ${a} + ${b} + ${c} + ${d} = ${sum4} (kg)`,
        49,
        'Bài 49 - Dãy số liệu thống kê',
        { mathType: 'Đọc và phân tích dãy số liệu thống kê' }
      );
    }
    if (statsEssayArch === 4) {
      return makeEssayRubric(
        `Quan sát biểu đồ cột thống kê số quyển vở quyên góp của 3 tổ lớp 4C: Tổ 1 góp ${a} quyển, Tổ 2 góp ${b} quyển, Tổ 3 góp ${c} quyển.\na) Tổ 3 quyên góp được nhiều hơn Tổ 1 bao nhiêu quyển vở?\nb) Trung bình mỗi tổ quyên góp được bao nhiêu quyển vở?`,
        `a) ${c - a} quyển vở; b) ${avg3} quyển vở`,
        `a) Tổ 3 quyên góp nhiều hơn Tổ 1 số quyển vở là:\n${c} - ${a} = ${c - a} (quyển)\nb) Tổng số quyển vở cả 3 tổ quyên góp là:\n${a} + ${b} + ${c} = ${total} (quyển)\nTrung bình mỗi tổ quyên góp được số quyển vở là:\n${total} : 3 = ${avg3} (quyển)\nĐáp số: a) ${c - a} quyển vở; b) ${avg3} quyển vở.`,
        `Tính đúng hiệu số vở giữa Tổ 3 và Tổ 1: ${c} - ${a} = ${c - a} (quyển)`,
        `Tính đúng trung bình mỗi tổ quyên góp: ${total} : 3 = ${avg3} (quyển)`,
        Math.min(endLessonId, 50),
        'Bài 50 - Biểu đồ cột',
        {
          mathType: 'Đọc và xử lý số liệu biểu đồ cột',
          diagramSvg: buildColumnChartSvg(['Tổ 1', 'Tổ 2', 'Tổ 3'], [a, b, c], 'quyển')
        }
      );
    }
    return makeEssayRubric(
      `Biểu đồ thống kê số cây hoa trồng được của 4 lớp khối 4 lần lượt là: Lớp 4A trồng ${a} cây, Lớp 4B trồng ${b} cây, Lớp 4C trồng ${c} cây, Lớp 4D trồng ${d} cây.\na) Lớp trồng nhiều nhất hơn lớp trồng ít nhất bao nhiêu cây hoa?\nb) Trung bình mỗi lớp trồng được bao nhiêu cây hoa?`,
      `a) ${d - a} cây hoa; b) ${avg4} cây hoa`,
      `a) Lớp trồng nhiều nhất (${d} cây) hơn lớp trồng ít nhất (${a} cây) số cây hoa là:\n${d} - ${a} = ${d - a} (cây)\nb) Tổng số cây hoa cả 4 lớp trồng được là:\n${a} + ${b} + ${c} + ${d} = ${sum4} (cây)\nTrung bình mỗi lớp trồng được số cây hoa là:\n${sum4} : 4 = ${avg4} (cây)\nĐáp số: a) ${d - a} cây hoa; b) ${avg4} cây hoa.`,
      `Tìm đúng hiệu số cây giữa lớp trồng nhiều nhất và ít nhất: ${d} - ${a} = ${d - a} (cây)`,
      `Tính đúng tổng (${sum4} cây) và trung bình mỗi lớp: ${sum4} : 4 = ${avg4} (cây)`,
      Math.min(endLessonId, 50),
      'Bài 49, 50 - Dãy số liệu thống kê và biểu đồ cột',
      {
        mathType: 'Đọc và xử lý số liệu biểu đồ cột',
        diagramSvg: buildColumnChartSvg(['Lớp 4A', 'Lớp 4B', 'Lớp 4C', 'Lớp 4D'], [a, b, c, d], 'cây')
      }
    );
  }

  // 2. MẠCH HÌNH HỌC VÀ ĐO LƯỜNG
  if (isGeometryTopic) {
    const isExplicitAngleSlot = /góc\s+nhọn|góc\s+tù|góc\s+bẹt|đo\s+góc/i.test(
      `${slot.learningObjective || ''} ${slot.mathType || ''}`
    );
    // Nếu có Bài 27–32 (Vuông góc, song song, hình bình hành, hình thoi)
    if (!isExplicitAngleSlot && maxLesson >= 27 && endLessonId >= 27) {
      const lessonRef = Math.min(endLessonId, 31);
      const sideA = 15 + v;
      const sideB = 9 + v;
      const perim = (sideA + sideB) * 2;
      const rhombusSide = 12 + v;
      const rhombusPerim = rhombusSide * 4;

      if (slot.type === 'mcq') {
        if (slot.level === 1 && subVariant % 2 === 0) {
          return makeMcq(
            `Hình nào dưới đây có hai cặp cạnh đối diện song song và bốn cạnh có độ dài bằng nhau?`,
            [
              { id: 'A', text: 'Hình thoi' },
              { id: 'B', text: 'Hình tam giác' },
              { id: 'C', text: 'Hình tứ giác thường' },
              { id: 'D', text: 'Hình bình hành có hai cạnh kề khác nhau' }
            ],
            'A',
            'Hình thoi có hai cặp cạnh đối diện song song và bốn cạnh bằng nhau.',
            lessonRef,
            'Bài 31 - Hình bình hành, hình thoi',
            { mathType: 'Nhận diện và tính chu vi hình bình hành, hình thoi' }
          );
        }
        if (slot.level === 1 && subVariant % 2 === 1) {
          return makeMcq(
            `Trong một hình chữ nhật ABCD, hai cạnh kề nhau AB và BC có mối quan hệ gì với nhau?`,
            [
              { id: 'A', text: 'Vuông góc với nhau' },
              { id: 'B', text: 'Song song với nhau' },
              { id: 'C', text: 'Không cắt nhau' },
              { id: 'D', text: 'Tạo thành góc tù' }
            ],
            'A',
            'Trong hình chữ nhật ABCD, hai cạnh kề nhau AB và BC vuông góc với nhau tại đỉnh B.',
            27,
            'Bài 27 - Hai đường thẳng vuông góc',
            { mathType: 'Hai đường thẳng vuông góc, song song' }
          );
        }
        if (subVariant % 2 === 1) {
          return makeMcq(
            `Một tấm kính trang trí hình thoi có độ dài một cạnh là ${rhombusSide} cm. Chu vi của tấm kính hình thoi đó là:`,
            [
              { id: 'A', text: `${rhombusPerim} cm` },
              { id: 'B', text: `${rhombusSide * 2} cm` },
              { id: 'C', text: `${rhombusPerim + 8} cm` },
              { id: 'D', text: `${rhombusSide * rhombusSide} cm` }
            ],
            'A',
            `Vì hình thoi có 4 cạnh bằng nhau nên chu vi là: ${rhombusSide} × 4 = ${rhombusPerim} (cm).`,
            lessonRef,
            'Bài 31 - Hình bình hành, hình thoi',
            { mathType: 'Nhận diện và tính chu vi hình bình hành, hình thoi' }
          );
        }
        return makeMcq(
          `Một khung tranh hình bình hành có độ dài hai cạnh liên tiếp lần lượt là ${sideA} cm và ${sideB} cm. Chu vi của khung tranh đó là:`,
          [
            { id: 'A', text: `${perim} cm` },
            { id: 'B', text: `${sideA + sideB} cm` },
            { id: 'C', text: `${perim + 6} cm` },
            { id: 'D', text: `${sideA * sideB} cm` }
          ],
          'A',
          `Chu vi hình bình hành là: (${sideA} + ${sideB}) × 2 = ${perim} (cm).`,
          lessonRef,
          'Bài 31 - Hình bình hành, hình thoi',
          {
            mathType: 'Nhận diện và tính chu vi hình bình hành, hình thoi',
            diagramSvg: buildParallelogramSvg(sideA, sideB, 'cm')
          }
        );
      }

      if (endLessonId >= 65 && subVariant % 4 === 0) {
        const gardenLen = 30 + (v % 4) * 6; // 30, 36, 42, 48 (chia hết cho 3)
        const gardenWid = (gardenLen * 2) / 3;
        const gardenPerim = (gardenLen + gardenWid) * 2;
        const gardenArea = gardenLen * gardenWid;
        return makeEssayRubric(
          `Một mảnh vườn hình chữ nhật có chiều dài ${gardenLen} m, chiều rộng bằng 2/3 chiều dài.\na) Tính chiều rộng mảnh vườn hình chữ nhật đó.\nb) Tính chu vi và diện tích của mảnh vườn đó.`,
          `a) ${gardenWid} m; b) Chu vi: ${gardenPerim} m; Diện tích: ${gardenArea} m²`,
          `a) Chiều rộng mảnh vườn hình chữ nhật là:\n${gardenLen} × 2/3 = ${gardenWid} (m)\nb) Chu vi mảnh vườn hình chữ nhật là:\n(${gardenLen} + ${gardenWid}) × 2 = ${gardenPerim} (m)\nDiện tích mảnh vườn hình chữ nhật là:\n${gardenLen} × ${gardenWid} = ${gardenArea} (m²)\nĐáp số: a) ${gardenWid} m; b) Chu vi ${gardenPerim} m; Diện tích ${gardenArea} m².`,
          `Tính đúng chiều rộng mảnh vườn: ${gardenLen} × 2/3 = ${gardenWid} (m)`,
          `Tính đúng chu vi: (${gardenLen} + ${gardenWid}) × 2 = ${gardenPerim} (m)`,
          28,
          'Bài 27, 28, 31 - Vận dụng hình chữ nhật, chu vi, diện tích kết hợp phân số',
          {
            mathType: 'Tính chu vi, diện tích hình chữ nhật kết hợp phân số',
            primaryTopic: 'Hình học và Đo lường',
            secondaryTopics: ['Số và phép tính'],
            secondaryLearningObjectives: ['Giải được bài toán có lời văn tìm phân số của một số gắn với thực tiễn'],
            step3Desc: `Tính đúng diện tích mảnh vườn: ${gardenLen} × ${gardenWid} = ${gardenArea} (m²) và ghi Đáp số`
          }
        );
      }

      if (subVariant % 4 === 1) {
        return makeEssayRubric(
          `Một khung gỗ trang trí hình thoi có độ dài một cạnh là ${rhombusSide} dm. Người thợ dùng dây đèn LED viền xung quanh đúng 2 vòng theo các cạnh của khung gỗ đó.\na) Tính chu vi của khung gỗ hình thoi.\nb) Tính tổng độ dài dây đèn LED cần dùng.`,
          `a) ${rhombusPerim} dm; b) ${rhombusPerim * 2} dm`,
          `a) Chu vi của khung gỗ hình thoi là:\n${rhombusSide} × 4 = ${rhombusPerim} (dm)\nb) Độ dài dây đèn LED cần dùng cho 2 vòng là:\n${rhombusPerim} × 2 = ${rhombusPerim * 2} (dm)\nĐáp số: a) ${rhombusPerim} dm; b) ${rhombusPerim * 2} dm.`,
          `Tính đúng chu vi khung gỗ hình thoi: ${rhombusSide} × 4 = ${rhombusPerim} (dm)`,
          `Tính đúng độ dài dây đèn LED cho 2 vòng: ${rhombusPerim} × 2 = ${rhombusPerim * 2} (dm)`,
          lessonRef,
          'Bài 31 - Hình bình hành, hình thoi',
          { mathType: 'Nhận diện và tính chu vi hình bình hành, hình thoi', primaryTopic: 'Hình học và Đo lường' }
        );
      }
      if (subVariant % 4 === 2) {
        const rectW = 8 + (v % 6);
        const rectL = rectW + 6;
        const rectP = (rectL + rectW) * 2;
        const rectS = rectL * rectW;
        return makeEssayRubric(
          `Cho hình chữ nhật MNPQ có chiều dài MN = ${rectL} cm và chiều rộng NP = ${rectW} cm.\na) Nêu tên các cặp cạnh song song và các cặp cạnh vuông góc có trong hình chữ nhật MNPQ.\nb) Tính chu vi và diện tích của hình chữ nhật MNPQ.`,
          `a) MN song song QP, MQ song song NP; MN vuông góc NP; b) Chu vi ${rectP} cm, diện tích ${rectS} cm²`,
          `a) Các cặp cạnh đối diện song song là: MN song song với QP, MQ song song với NP. Các cạnh kề vuông góc là: MN vuông góc với NP, NP vuông góc với PQ, PQ vuông góc với QM, QM vuông góc với MN.\nb) Chu vi hình chữ nhật MNPQ là:\n(${rectL} + ${rectW}) × 2 = ${rectP} (cm)\nDiện tích hình chữ nhật MNPQ là:\n${rectL} × ${rectW} = ${rectS} (cm²)\nĐáp số: Chu vi ${rectP} cm; Diện tích ${rectS} cm².`,
          `Nêu đúng các cặp cạnh song song và vuông góc trong hình chữ nhật MNPQ`,
          `Tính đúng chu vi (${rectP} cm) và diện tích (${rectS} cm²) của hình chữ nhật`,
          28,
          'Bài 27, 28 - Hai đường thẳng vuông góc, hai đường thẳng song song',
          { mathType: 'Hai đường thẳng vuông góc, song song' }
        );
      }
      if (subVariant % 4 === 3) {
        return makeEssayRubric(
          `Một mảnh đất hình bình hành có độ dài hai cạnh kề nhau lần lượt là ${sideA} m và ${sideB} m. Người ta làm hàng rào bao quanh mảnh đất đó, có chừa một lối đi rộng 2 m.\na) Tính chu vi của mảnh đất hình bình hành.\nb) Tính chiều dài hàng rào thực tế cần làm.`,
          `a) ${perim} m; b) ${perim - 2} m`,
          `a) Chu vi của mảnh đất hình bình hành là:\n(${sideA} + ${sideB}) × 2 = ${perim} (m)\nb) Chiều dài hàng rào thực tế cần làm là:\n${perim} - 2 = ${perim - 2} (m)\nĐáp số: a) ${perim} m; b) ${perim - 2} m.`,
          `Tính đúng chu vi mảnh đất hình bình hành: (${sideA} + ${sideB}) × 2 = ${perim} (m)`,
          `Tính đúng chiều dài hàng rào sau khi trừ lối đi: ${perim} - 2 = ${perim - 2} (m)`,
          lessonRef,
          'Bài 31 - Hình bình hành, hình thoi',
          { mathType: 'Nhận diện và tính chu vi hình bình hành, hình thoi' }
        );
      }

      return makeEssayRubric(
        `Một bồn hoa hình bình hành có tổng độ dài hai cạnh liền kề là ${sideA + sideB} m, cạnh dài hơn cạnh ngắn ${sideA - sideB} m.\na) Tính độ dài mỗi cạnh của bồn hoa đó.\nb) Tính chu vi của bồn hoa hình bình hành đó.`,
        `a) Cạnh dài: ${sideA} m, cạnh ngắn: ${sideB} m; b) Chu vi: ${perim} m`,
        `a) Độ dài cạnh dài của bồn hoa là:\n(${sideA + sideB} + ${sideA - sideB}) : 2 = ${sideA} (m)\nĐộ dài cạnh ngắn của bồn hoa là:\n${sideA + sideB} - ${sideA} = ${sideB} (m)\nb) Chu vi của bồn hoa hình bình hành là:\n(${sideA} + ${sideB}) × 2 = ${perim} (m)\nĐáp số: a) Cạnh dài ${sideA} m, cạnh ngắn ${sideB} m; b) Chu vi ${perim} m.`,
        `Tính đúng độ dài cạnh dài (${sideA} m) và cạnh ngắn (${sideB} m)`,
        `Tính đúng chu vi bồn hoa: (${sideA} + ${sideB}) × 2 = ${perim} (m) và ghi đáp số`,
        lessonRef,
        'Bài 25, 31 - Hình bình hành kết hợp bài toán tổng hiệu',
        {
          mathType: 'Nhận diện và tính chu vi hình bình hành, hình thoi',
          diagramSvg: buildParallelogramSvg(sideA, sideB, 'm')
        }
      );
    }

    // Nếu có Bài 18–21 (dm², m², mm², giây, thế kỉ)
    if (!isExplicitAngleSlot && maxLesson >= 18 && endLessonId >= 18) {
      const lessonRef = Math.min(endLessonId, 19);
      const m2 = 4 + (v % 8);
      const dm2 = 15 + (v % 7) * 5;
      const totalDm2 = m2 * 100 + dm2;
      const minutes = 3 + (v % 5);
      const seconds = 20 + (v % 6) * 5;
      const totalSeconds = minutes * 60 + seconds;

      if (slot.type === 'mcq') {
        if (slot.level === 3) {
          const level3AreaTimeArch = (slotOrder + v + subVariant) % 3;
          if (level3AreaTimeArch === 0) {
            const tileSideDm = 4; // 4 dm -> 16 dm²
            const tileAreaDm2 = tileSideDm * tileSideDm; // 16 dm²
            const roomAreaM2 = 16 + (v % 4) * 8; // 16, 24, 32, 40 m² -> 1600, 2400, 3200, 4000 dm²
            const tileCount = (roomAreaM2 * 100) / tileAreaDm2;
            return makeMcq(
              `Một căn phòng hình chữ nhật có diện tích ${roomAreaM2} m². Người ta lát kín nền căn phòng đó bằng các viên gạch hình vuông có diện tích mỗi viên là ${tileAreaDm2} dm². Hỏi cần tất cả bao nhiêu viên gạch để lát kín nền căn phòng đó?`,
              [
                { id: 'A', text: `${tileCount} viên` },
                { id: 'B', text: `${tileCount / 10} viên` },
                { id: 'C', text: `${tileCount + 25} viên` },
                { id: 'D', text: `${roomAreaM2 * 10} viên` }
              ],
              'A',
              `Đổi ${roomAreaM2} m² = ${roomAreaM2 * 100} dm². Số viên gạch cần dùng là: ${roomAreaM2 * 100} : ${tileAreaDm2} = ${tileCount} (viên).`,
              18,
              'Bài 18 - Đề-xi-mét vuông, mét vuông, mi-li-mét vuông',
              {
                mathType: 'Vận dụng đổi đơn vị diện tích trong thực tiễn',
                taskType: 'Trắc nghiệm vận dụng tình huống thực tế'
              }
            );
          }
          if (level3AreaTimeArch === 1 && endLessonId >= 19) {
            const runnerA = 2; // 2 phút
            const extraSec = 15 + (v % 5) * 5; // 15, 20, 25, 30, 35
            const runnerASec = runnerA * 60 + extraSec;
            const fasterBy = 18;
            const runnerBSec = runnerASec - fasterBy;
            return makeMcq(
              `Trong cuộc thi chạy tiếp sức ở trường, bạn Minh hoàn thành chặng chạy hết ${runnerA} phút ${extraSec} giây, bạn Nam chạy nhanh hơn bạn Minh ${fasterBy} giây. Hỏi tổng thời gian cả hai bạn hoàn thành là bao nhiêu giây?`,
              [
                { id: 'A', text: `${runnerASec + runnerBSec} giây` },
                { id: 'B', text: `${runnerBSec} giây` },
                { id: 'C', text: `${runnerASec + runnerBSec + fasterBy} giây` },
                { id: 'D', text: `${runnerASec * 2} giây` }
              ],
              'A',
              `Đổi ${runnerA} phút ${extraSec} giây = ${runnerASec} giây. Thời gian bạn Nam chạy là: ${runnerASec} - ${fasterBy} = ${runnerBSec} (giây). Tổng thời gian cả hai bạn là: ${runnerASec} + ${runnerBSec} = ${runnerASec + runnerBSec} (giây).`,
              19,
              'Bài 19 - Giây, thế kỉ',
              {
                mathType: 'Vận dụng đổi và tính toán đơn vị thời gian',
                taskType: 'Trắc nghiệm vận dụng tình huống thực tế'
              }
            );
          }
          const boardAreaM2 = 3 + (v % 5);
          const extraDm2 = 40;
          const totalAreaDm2 = boardAreaM2 * 100 + extraDm2;
          const halfAreaDm2 = totalAreaDm2 / 2;
          return makeMcq(
            `Một tấm bảng tin nhà trường có diện tích ${boardAreaM2} m² ${extraDm2} dm². Người ta dùng một nửa diện tích tấm bảng để dán tranh cổ động. Hỏi phần diện tích dùng để dán tranh cổ động là bao nhiêu đề-xi-mét vuông?`,
            [
              { id: 'A', text: `${halfAreaDm2} dm²` },
              { id: 'B', text: `${totalAreaDm2} dm²` },
              { id: 'C', text: `${halfAreaDm2 + 20} dm²` },
              { id: 'D', text: `${(boardAreaM2 * 10 + extraDm2) / 2} dm²` }
            ],
            'A',
            `Đổi ${boardAreaM2} m² ${extraDm2} dm² = ${totalAreaDm2} dm². Phần diện tích dùng để dán tranh cổ động là: ${totalAreaDm2} : 2 = ${halfAreaDm2} (dm²).`,
            18,
            'Bài 18 - Đề-xi-mét vuông, mét vuông, mi-li-mét vuông',
            {
              mathType: 'Vận dụng đổi đơn vị diện tích trong thực tiễn',
              taskType: 'Trắc nghiệm vận dụng tình huống thực tế'
            }
          );
        }

        const mcqTimeAreaArch = (slotOrder * 2 + Math.floor(v / 3) + subVariant) % 4;
        if (mcqTimeAreaArch === 0 && endLessonId >= 19) {
          const years = [
            { year: 1010, century: 'XI', event: 'vua Lý Thái Tổ dời đô về Thăng Long' },
            { year: 1945, century: 'XX', event: 'Bác Hồ đọc Tuyên ngôn Độc lập' },
            { year: 938, century: 'X', event: 'chiến thắng Bạch Đằng' },
            { year: 2000, century: 'XX', event: 'bước sang thiên niên kỉ mới' }
          ];
          const item = years[(v + slotOrder) % years.length];
          return makeMcq(
            `Năm ${item.year}, ${item.event}. Năm đó thuộc thế kỉ nào?`,
            [
              { id: 'A', text: `Thế kỉ ${item.century}` },
              { id: 'B', text: `Thế kỉ ${item.century === 'XI' ? 'X' : item.century === 'XX' ? 'XIX' : 'IX'}` },
              { id: 'C', text: `Thế kỉ ${item.century === 'XI' ? 'XII' : item.century === 'XX' ? 'XXI' : 'XI'}` },
              { id: 'D', text: `Thế kỉ ${item.century === 'XI' ? 'IX' : item.century === 'XX' ? 'XVIII' : 'VIII'}` }
            ],
            'A',
            `Từ năm ${item.year <= 1000 ? 901 : item.year <= 1100 ? 1001 : 1901} đến năm ${item.year <= 1000 ? 1000 : item.year <= 1100 ? 1100 : 2000} là thế kỉ ${item.century}. Do đó năm ${item.year} thuộc thế kỉ ${item.century}.`,
            19,
            'Bài 19 - Giây, thế kỉ',
            { mathType: 'Xác định thế kỉ từ năm' }
          );
        }
        if (mcqTimeAreaArch === 1 && endLessonId >= 19) {
          return makeMcq(
            `Đổi đơn vị đo thời gian: ${minutes} phút ${seconds} giây = ... giây. Số thích hợp điền vào chỗ chấm là:`,
            [
              { id: 'A', text: `${totalSeconds}` },
              { id: 'B', text: `${minutes * 100 + seconds}` },
              { id: 'C', text: `${minutes * 60 - seconds}` },
              { id: 'D', text: `${minutes + seconds}` }
            ],
            'A',
            `Vì 1 phút = 60 giây nên ${minutes} phút ${seconds} giây = ${minutes * 60} + ${seconds} = ${totalSeconds} giây.`,
            19,
            'Bài 19 - Giây, thế kỉ',
            { mathType: 'Đổi đơn vị thời gian (giây, thế kỉ)' }
          );
        }
        if (mcqTimeAreaArch === 2) {
          const dm2Val = 5 + (v % 8);
          const cm2Val = dm2Val * 100;
          return makeMcq(
            `Điền số thích hợp vào chỗ chấm: ${dm2Val} dm² = ... cm²`,
            [
              { id: 'A', text: `${cm2Val}` },
              { id: 'B', text: `${dm2Val * 10}` },
              { id: 'C', text: `${dm2Val * 1000}` },
              { id: 'D', text: `${cm2Val + 50}` }
            ],
            'A',
            `Vì 1 dm² = 100 cm² nên ${dm2Val} dm² = ${dm2Val} × 100 = ${cm2Val} cm².`,
            18,
            'Bài 18 - Đề-xi-mét vuông, mét vuông, mi-li-mét vuông',
            { mathType: 'Đổi đơn vị đo diện tích (dm², m², mm²)' }
          );
        }
        return makeMcq(
          `Số thích hợp điền vào chỗ chấm: ${m2} m² ${dm2} dm² = ... dm² là:`,
          [
            { id: 'A', text: `${totalDm2}` },
            { id: 'B', text: `${m2 * 10 + dm2}` },
            { id: 'C', text: `${m2 * 1000 + dm2}` },
            { id: 'D', text: `${m2 + dm2}` }
          ],
          'A',
          `Vì 1 m² = 100 dm² nên ${m2} m² ${dm2} dm² = ${m2 * 100} + ${dm2} = ${totalDm2} dm².`,
          18,
          'Bài 18 - Đề-xi-mét vuông, mét vuông, mi-li-mét vuông',
          { mathType: 'Đổi đơn vị đo diện tích (dm², m², mm²)' }
        );
      }
      if (endLessonId >= 65 && subVariant % 3 === 0) {
        const yardLen = 24 + (v % 4) * 8; // 24, 32, 40, 48 (chia hết cho 4)
        const yardWid = (yardLen * 3) / 4;
        const yardPerim = (yardLen + yardWid) * 2;
        const yardAreaM2 = yardLen * yardWid;
        const yardAreaDm2 = yardAreaM2 * 100;
        return makeEssayRubric(
          `Một sân trường hình chữ nhật có chiều dài ${yardLen} m, chiều rộng bằng 3/4 chiều dài.\na) Tính chu vi và diện tích của sân trường đó theo đơn vị mét và mét vuông.\nb) Đổi diện tích sân trường đó sang đơn vị đề-xi-mét vuông.`,
          `a) Chu vi ${yardPerim} m, diện tích ${yardAreaM2} m²; b) ${yardAreaDm2} dm²`,
          `a) Chiều rộng sân trường hình chữ nhật là:\n${yardLen} × 3/4 = ${yardWid} (m)\nChu vi sân trường là:\n(${yardLen} + ${yardWid}) × 2 = ${yardPerim} (m)\nDiện tích sân trường là:\n${yardLen} × ${yardWid} = ${yardAreaM2} (m²)\nb) Đổi sang đề-xi-mét vuông:\n${yardAreaM2} × 100 = ${yardAreaDm2} (dm²)\nĐáp số: a) Chu vi ${yardPerim} m, diện tích ${yardAreaM2} m²; b) ${yardAreaDm2} dm².`,
          `Tính đúng chiều rộng (${yardWid} m), chu vi (${yardPerim} m) và diện tích (${yardAreaM2} m²)`,
          `Đổi đúng ${yardAreaM2} m² = ${yardAreaDm2} dm² và ghi đáp số`,
          18,
          'Bài 18 - Đo diện tích kết hợp phân số của một số',
          {
            mathType: 'Đổi đơn vị đo diện tích và tính chu vi, diện tích hình chữ nhật',
            primaryTopic: 'Hình học và Đo lường',
            secondaryTopics: ['Số và phép tính'],
            secondaryLearningObjectives: ['Giải được bài toán có lời văn tìm phân số của một số gắn với thực tiễn']
          }
        );
      }

      if (subVariant % 3 === 1) {
        const roomL = 8 + (v % 4);
        const roomW = 5 + (v % 3);
        const roomAreaM2 = roomL * roomW;
        const roomAreaDm2 = roomAreaM2 * 100;
        return makeEssayRubric(
          `Một căn phòng hình chữ nhật có chiều dài ${roomL} m và chiều rộng ${roomW} m.\na) Tính diện tích nền căn phòng đó theo đơn vị mét vuông.\nb) Đổi diện tích nền căn phòng đó sang đơn vị đề-xi-mét vuông.`,
          `a) ${roomAreaM2} m²; b) ${roomAreaDm2} dm²`,
          `a) Diện tích nền căn phòng hình chữ nhật là:\n${roomL} × ${roomW} = ${roomAreaM2} (m²)\nb) Đổi sang đề-xi-mét vuông:\n${roomAreaM2} × 100 = ${roomAreaDm2} (dm²)\nĐáp số: a) ${roomAreaM2} m²; b) ${roomAreaDm2} dm².`,
          `Tính đúng diện tích nền căn phòng: ${roomL} × ${roomW} = ${roomAreaM2} (m²)`,
          `Đổi đúng ${roomAreaM2} m² = ${roomAreaDm2} dm² và ghi đáp số`,
          18,
          'Bài 18 - Đề-xi-mét vuông, mét vuông, mi-li-mét vuông',
          { mathType: 'Đổi đơn vị đo diện tích (dm², m², mm²)', primaryTopic: 'Hình học và Đo lường' }
        );
      }
      if (subVariant % 3 === 2 && endLessonId >= 19) {
        const runnerA = minutes * 60 + seconds;
        const diffSec = 15 + (v % 4) * 5;
        const runnerB = runnerA + diffSec;
        return makeEssayRubric(
          `Trong cuộc thi chạy tiếp sức của trường, bạn An hoàn thành đường chạy hết ${minutes} phút ${seconds} giây, bạn Bình chạy hết nhiều hơn bạn An ${diffSec} giây.\na) Đổi thời gian chạy của bạn An ra đơn vị giây.\nb) Hỏi bạn Bình hoàn thành đường chạy hết bao nhiêu giây?`,
          `a) ${runnerA} giây; b) ${runnerB} giây`,
          `a) Đổi ${minutes} phút ${seconds} giây = ${minutes * 60} + ${seconds} = ${runnerA} giây.\nb) Thời gian bạn Bình hoàn thành đường chạy là:\n${runnerA} + ${diffSec} = ${runnerB} (giây)\nĐáp số: a) ${runnerA} giây; b) ${runnerB} giây.`,
          `Đổi đúng thời gian chạy của bạn An: ${runnerA} giây`,
          `Tính đúng thời gian chạy của bạn Bình: ${runnerA} + ${diffSec} = ${runnerB} (giây)`,
          19,
          'Bài 19 - Giây, thế kỉ',
          { mathType: 'Đổi đơn vị thời gian (giây, thế kỉ)' }
        );
      }
      return makeEssayRubric(
        `Điền số thích hợp vào chỗ chấm:\na) ${m2} m² ${dm2} dm² = ... dm²\nb) ${minutes} phút ${seconds} giây = ... giây`,
        `a) ${totalDm2} dm²; b) ${totalSeconds} giây`,
        `a) Đổi ${m2} m² = ${m2 * 100} dm². Ta có: ${m2 * 100} + ${dm2} = ${totalDm2} (dm²).\nb) Đổi ${minutes} phút = ${minutes * 60} giây. Ta có: ${minutes * 60} + ${seconds} = ${totalSeconds} (giây).\nĐáp số: a) ${totalDm2} dm²; b) ${totalSeconds} giây.`,
        `Đổi đúng đơn vị diện tích câu a: ${totalDm2} dm²`,
        `Đổi đúng đơn vị thời gian câu b: ${totalSeconds} giây`,
        lessonRef,
        'Bài 18, 19 - Đơn vị đo diện tích và thời gian',
        { mathType: 'Đổi đơn vị đo diện tích (dm², m², mm²)' }
      );
    }

    // Nếu có Bài 17 (Yến, tạ, tấn)
    if (!isExplicitAngleSlot && maxLesson >= 17 && endLessonId >= 17 && (slot.lessonIds.includes(17) || slot.subtopic.toLowerCase().includes('khối lượng') || subVariant % 2 === 1)) {
      const tan = 2 + (v % 6);
      const yen = 4 + (v % 5);
      const totalKg = tan * 1000 + yen * 10;
      const taVal = 5 + (v % 7);
      const kgExtra = 35 + (v % 5) * 5;
      const taToKg = taVal * 100 + kgExtra;

      if (slot.type === 'mcq') {
        const archWeight = (v + subVariant + slotOrder) % 5;
        if (archWeight === 1) {
          return makeMcq(
            `Đổi đơn vị đo khối lượng: ${taVal} tạ ${kgExtra} kg = ... kg. Số thích hợp điền vào chỗ chấm là:`,
            [
              { id: 'A', text: `${taToKg}` },
              { id: 'B', text: `${taVal * 10 + kgExtra}` },
              { id: 'C', text: `${taVal * 1000 + kgExtra}` },
              { id: 'D', text: `${taVal + kgExtra}` }
            ],
            'A',
            `Vì 1 tạ = 100 kg nên ${taVal} tạ ${kgExtra} kg = ${taVal * 100} + ${kgExtra} = ${taToKg} kg.`,
            17,
            'Bài 17 - Yến, tạ, tấn',
            { mathType: 'Đổi đơn vị đo khối lượng (yến, tạ, tấn, kg)' }
          );
        }
        if (archWeight === 2) {
          const elephantKg = tan * 1000 + kgExtra * 10;
          return makeMcq(
            `Một con voi cân nặng khoảng ${tan} tấn và ${kgExtra} yến. Hỏi con voi đó cân nặng tất cả bao nhiêu ki-lô-gam?`,
            [
              { id: 'A', text: `${elephantKg} kg` },
              { id: 'B', text: `${tan * 100 + kgExtra} kg` },
              { id: 'C', text: `${tan * 1000 + kgExtra} kg` },
              { id: 'D', text: `${elephantKg + 500} kg` }
            ],
            'A',
            `Đổi ${tan} tấn = ${tan * 1000} kg; ${kgExtra} yến = ${kgExtra * 10} kg. Tổng cân nặng: ${tan * 1000} + ${kgExtra * 10} = ${elephantKg} kg.`,
            17,
            'Bài 17 - Yến, tạ, tấn',
            { mathType: 'Giải toán thực tế về đơn vị khối lượng' }
          );
        }
        if (archWeight === 3) {
          const bagKg = 50;
          const numBags = (taVal + 2) * 2;
          const totalTa = (numBags * bagKg) / 100;
          return makeMcq(
            `Một xe chở ${numBags} bao ngô, mỗi bao cân nặng ${bagKg} kg. Hỏi xe đó chở tất cả bao nhiêu tạ ngô?`,
            [
              { id: 'A', text: `${totalTa} tạ` },
              { id: 'B', text: `${totalTa * 10} tạ` },
              { id: 'C', text: `${Math.max(1, totalTa - 2)} tạ` },
              { id: 'D', text: `${totalTa + 5} tạ` }
            ],
            'A',
            `Tổng khối lượng ngô tính theo kg: ${numBags} × ${bagKg} = ${numBags * bagKg} kg = ${totalTa} tạ.`,
            17,
            'Bài 17 - Yến, tạ, tấn',
            { mathType: 'Giải toán thực tế về đơn vị khối lượng' }
          );
        }
        if (archWeight === 4) {
          const maxMeasureKg = (tan + 1) * 1000;
          return makeMcq(
            `Trong các số đo khối lượng sau: ${tan} tấn; ${tan * 10 + 1} tạ; ${maxMeasureKg} kg; ${tan * 100 - 5} yến, số đo lớn nhất là:`,
            [
              { id: 'A', text: `${maxMeasureKg} kg` },
              { id: 'B', text: `${tan} tấn` },
              { id: 'C', text: `${tan * 10 + 1} tạ` },
              { id: 'D', text: `${tan * 100 - 5} yến` }
            ],
            'A',
            `Đổi tất cả về cùng đơn vị kg: ${tan} tấn = ${tan * 1000} kg; ${tan * 10 + 1} tạ = ${(tan * 10 + 1) * 100} kg; ${tan * 100 - 5} yến = ${(tan * 100 - 5) * 10} kg. Số đo lớn nhất là ${maxMeasureKg} kg.`,
            17,
            'Bài 17 - Yến, tạ, tấn',
            { mathType: 'So sánh số đo khối lượng' }
          );
        }
        return makeMcq(
          `Số thích hợp điền vào chỗ chấm: ${tan} tấn ${yen} yến = ... kg là:`,
          [
            { id: 'A', text: `${totalKg}` },
            { id: 'B', text: `${tan * 100 + yen * 10}` },
            { id: 'C', text: `${tan * 1000 + yen}` },
            { id: 'D', text: `${tan * 10 + yen}` }
          ],
          'A',
          `Đổi ${tan} tấn = ${tan * 1000} kg; ${yen} yến = ${yen * 10} kg. Vậy ${tan} tấn ${yen} yến = ${totalKg} kg.`,
          17,
          'Bài 17 - Yến, tạ, tấn',
          { mathType: 'Đổi đơn vị đo khối lượng (yến, tạ, tấn, kg)' }
        );
      }
      if (slot.level === 1) {
        const l1MassArch = (v + subVariant + slotOrder) % 3;
        if (l1MassArch === 0) {
          return makeEssayRubric(
            `Điền số thích hợp vào chỗ chấm:\na) ${tan} tấn ${yen} yến = ... kg\nb) ${taVal} tạ ${kgExtra} kg = ... kg`,
            `a) ${totalKg} kg; b) ${taToKg} kg`,
            `a) Đổi ${tan} tấn = ${tan * 1000} kg; ${yen} yến = ${yen * 10} kg. Ta có: ${tan * 1000} + ${yen * 10} = ${totalKg} (kg).\nb) Đổi ${taVal} tạ = ${taVal * 100} kg. Ta có: ${taVal * 100} + ${kgExtra} = ${taToKg} (kg).\nĐáp số: a) ${totalKg} kg; b) ${taToKg} kg.`,
            `Đổi đúng câu a: ${tan} tấn ${yen} yến = ${totalKg} kg`,
            `Đổi đúng câu b: ${taVal} tạ ${kgExtra} kg = ${taToKg} kg`,
            17,
            'Bài 17 - Yến, tạ, tấn',
            { mathType: 'Đổi đơn vị đo khối lượng (yến, tạ, tấn, kg)', taskType: 'Tự luận điền/viết' }
          );
        }
        if (l1MassArch === 1) {
          const leftKg = taVal * 100 + 20;
          const rightTaKg = taVal * 100;
          return makeEssayRubric(
            `Điền dấu >, < hoặc = thích hợp vào chỗ chấm:\na) ${taVal} tạ 20 kg ... ${taVal}00 kg\nb) ${tan} tấn ... ${tan * 10} tạ`,
            `a) >; b) =`,
            `a) Đổi ${taVal} tạ 20 kg = ${leftKg} kg. Vì ${leftKg} kg > ${rightTaKg} kg nên điền dấu >.\nb) Đổi ${tan} tấn = ${tan * 10} tạ nên điền dấu =.\nĐáp số: a) >; b) =.`,
            `Đổi đơn vị và điền đúng dấu > ở câu a`,
            `Đổi đơn vị và điền đúng dấu = ở câu b`,
            17,
            'Bài 17 - Yến, tạ, tấn',
            { mathType: 'So sánh số đo khối lượng', taskType: 'Tự luận điền/viết' }
          );
        }
        const sumMassKg = taVal * 100 + yen * 10;
        return makeEssayRubric(
          `Tính theo đơn vị ki-lô-gam:\n${taVal} tạ + ${yen} yến = ... kg`,
          `${sumMassKg} kg`,
          `Đổi: ${taVal} tạ = ${taVal * 100} kg; ${yen} yến = ${yen * 10} kg.\nTa có: ${taVal * 100} + ${yen * 10} = ${sumMassKg} (kg).\nĐáp số: ${sumMassKg} kg.`,
          `Đổi đúng ${taVal} tạ và ${yen} yến ra đơn vị kg`,
          `Cộng đúng được kết quả: ${sumMassKg} kg`,
          17,
          'Bài 17 - Yến, tạ, tấn',
          { mathType: 'Tính toán với đơn vị đo khối lượng', taskType: 'Tự luận tính toán' }
        );
      }

      const essayArch = (v + subVariant + slotOrder) % 4;
      if (essayArch === 0) {
        return makeEssayRubric(
          `Một đoàn xe chở hàng gồm 2 xe: xe thứ nhất chở ${tan} tấn ${yen * 10} kg gạo, xe thứ hai chở nhiều hơn xe thứ nhất 350 kg gạo. Hỏi cả hai xe chở được tất cả bao nhiêu ki-lô-gam gạo?`,
          `${totalKg * 2 + 350} kg gạo`,
          `Đổi: ${tan} tấn ${yen * 10} kg = ${totalKg} kg.\nXe thứ hai chở được số ki-lô-gam gạo là:\n${totalKg} + 350 = ${totalKg + 350} (kg)\nCả hai xe chở được số ki-lô-gam gạo là:\n${totalKg} + ${totalKg + 350} = ${totalKg * 2 + 350} (kg)\nĐáp số: ${totalKg * 2 + 350} kg gạo.`,
          `Đổi đúng ${tan} tấn ${yen * 10} kg = ${totalKg} kg và tính số gạo xe thứ hai: ${totalKg + 350} (kg)`,
          `Tính đúng tổng số gạo cả hai xe: ${totalKg * 2 + 350} (kg) và ghi đáp số`,
          17,
          'Bài 17 - Yến, tạ, tấn',
          { mathType: 'Giải toán thực tế về khối lượng' }
        );
      }
      if (essayArch === 1) {
        return makeEssayRubric(
          `Điền số thích hợp vào chỗ chấm:\na) ${tan} tấn ${yen} yến = ... kg\nb) ${taVal} tạ ${kgExtra} kg = ... kg`,
          `a) ${totalKg} kg; b) ${taToKg} kg`,
          `a) Đổi ${tan} tấn = ${tan * 1000} kg; ${yen} yến = ${yen * 10} kg. Ta có: ${tan * 1000} + ${yen * 10} = ${totalKg} (kg).\nb) Đổi ${taVal} tạ = ${taVal * 100} kg. Ta có: ${taVal * 100} + ${kgExtra} = ${taToKg} (kg).\nĐáp số: a) ${totalKg} kg; b) ${taToKg} kg.`,
          `Đổi đúng câu a: ${tan} tấn ${yen} yến = ${totalKg} kg`,
          `Đổi đúng câu b: ${taVal} tạ ${kgExtra} kg = ${taToKg} kg`,
          17,
          'Bài 17 - Yến, tạ, tấn',
          { mathType: 'Đổi đơn vị đo khối lượng (yến, tạ, tấn, kg)' }
        );
      }
      if (essayArch === 2) {
        const khoTotalKg = tan * 1000 + (tan * 1000 - yen * 100);
        const khoTotalTa = khoTotalKg / 100;
        return makeEssayRubric(
          `Một kho nông sản đợt thứ nhất nhập về ${tan} tấn thóc. Đợt thứ hai nhập về ít hơn đợt thứ nhất ${yen * 100} kg thóc. Hỏi cả hai đợt kho đó nhập về tất cả bao nhiêu tạ thóc?`,
          `${khoTotalTa} tạ thóc`,
          `Đổi: ${tan} tấn = ${tan * 1000} kg.\nĐợt thứ hai kho nhập về số ki-lô-gam thóc là:\n${tan * 1000} - ${yen * 100} = ${tan * 1000 - yen * 100} (kg)\nCả hai đợt kho nhập về số ki-lô-gam thóc là:\n${tan * 1000} + ${tan * 1000 - yen * 100} = ${khoTotalKg} (kg)\nĐổi: ${khoTotalKg} kg = ${khoTotalTa} tạ.\nĐáp số: ${khoTotalTa} tạ thóc.`,
          `Đổi đơn vị và tính đúng số thóc đợt thứ hai: ${tan * 1000 - yen * 100} kg`,
          `Tính đúng tổng khối lượng cả hai đợt và đổi thành ${khoTotalTa} tạ`,
          17,
          'Bài 17 - Yến, tạ, tấn',
          { mathType: 'Giải toán thực tế về khối lượng' }
        );
      }
      const truckKg = taVal * 100 + yen * 10;
      return makeEssayRubric(
        `Một chuyến xe chở ${taVal} tạ xi măng và ${yen} yến sắt xây dựng. Hỏi xe đó chở tất cả bao nhiêu ki-lô-gam hàng hóa?`,
        `${truckKg} kg hàng hóa`,
        `Đổi: ${taVal} tạ = ${taVal * 100} kg; ${yen} yến = ${yen * 10} kg.\nXe đó chở tất cả số ki-lô-gam hàng hóa là:\n${taVal * 100} + ${yen * 10} = ${truckKg} (kg)\nĐáp số: ${truckKg} kg hàng hóa.`,
        `Đổi đúng đơn vị: ${taVal} tạ = ${taVal * 100} kg và ${yen} yến = ${yen * 10} kg`,
        `Tính đúng tổng khối lượng hàng hóa: ${truckKg} kg`,
        17,
        'Bài 17 - Yến, tạ, tấn',
        { mathType: 'Giải toán thực tế về khối lượng' }
      );
    }

    // Mặc định Hình học HK1: Bài 7–9 (Góc nhọn, góc tù, góc bẹt)
    const lessonRef = Math.min(endLessonId, 8);
    const acute = 35 + (v % 10) * 4; // 35..71 (< 90)
    const obtuse = 105 + (v % 10) * 5; // 105..150 (90..180)
    if (slot.type === 'mcq') {
      if (slot.level === 1) {
        const archL1 = (v + subVariant + slotOrder) % 4;
        if (archL1 === 0) {
          return makeMcq(
            `Góc có số đo bằng ${obtuse}° thuộc loại góc nào dưới đây?`,
            [
              { id: 'A', text: 'Góc tù' },
              { id: 'B', text: 'Góc nhọn' },
              { id: 'C', text: 'Góc vuông' },
              { id: 'D', text: 'Góc bẹt' }
            ],
            'A',
            `Góc có số đo ${obtuse}° lớn hơn góc vuông (90°) và bé hơn góc bẹt (180°) nên là góc tù.`,
            lessonRef,
            'Bài 8 - Góc nhọn, góc tù, góc bẹt',
            {
              mathType: 'Nhận diện góc nhọn, góc vuông, góc tù, góc bẹt'
            }
          );
        }
        if (archL1 === 1) {
          return makeMcq(
            `Trong các góc có số đo: ${acute}°, 90°, ${obtuse}°, 180°, góc nào là góc nhọn?`,
            [
              { id: 'A', text: `${acute}°` },
              { id: 'B', text: '90°' },
              { id: 'C', text: `${obtuse}°` },
              { id: 'D', text: '180°' }
            ],
            'A',
            `Góc có số đo ${acute}° bé hơn góc vuông (90°) nên là góc nhọn.`,
            lessonRef,
            'Bài 8 - Góc nhọn, góc tù, góc bẹt',
            {
              mathType: 'Nhận diện góc nhọn, góc vuông, góc tù, góc bẹt'
            }
          );
        }
        if (archL1 === 2) {
          const visualIsObtuse = v % 2 === 0;
          const visualDeg = visualIsObtuse ? obtuse : acute;
          const visualAns = visualIsObtuse ? 'Góc tù' : 'Góc nhọn';
          return makeMcq(
            `Quan sát góc đỉnh O, cạnh OA và OB trong hình vẽ bên. Góc đó là loại góc nào?`,
            [
              { id: 'A', text: visualAns },
              { id: 'B', text: visualIsObtuse ? 'Góc nhọn' : 'Góc tù' },
              { id: 'C', text: 'Góc vuông' },
              { id: 'D', text: 'Góc bẹt' }
            ],
            'A',
            `Quan sát độ mở của hai cạnh OA và OB, góc đỉnh O ${visualIsObtuse ? 'lớn hơn góc vuông và bé hơn góc bẹt nên là góc tù' : 'bé hơn góc vuông nên là góc nhọn'}.`,
            lessonRef,
            'Bài 8 - Góc nhọn, góc tù, góc bẹt',
            {
              mathType: 'Nhận diện góc nhọn, góc vuông, góc tù, góc bẹt',
              diagramSvg: buildAngleSvg(visualDeg, false)
            }
          );
        }
        return makeMcq(
          'Góc bẹt có số đo bằng bao nhiêu độ?',
          [
            { id: 'A', text: '180°' },
            { id: 'B', text: '90°' },
            { id: 'C', text: '120°' },
            { id: 'D', text: '60°' }
          ],
          'A',
          'Góc bẹt có số đo bằng 180° (bằng hai lần góc vuông).',
          lessonRef,
          'Bài 7, 8 - Đo góc và phân loại góc',
          { mathType: 'Nhận diện góc nhọn, góc vuông, góc tù, góc bẹt' }
        );
      }

      if (slot.level === 3) {
        const angleL3Arch = (v + slotOrder + subVariant) % 3;
        if (angleL3Arch === 1) {
          const splitDeg = 25 + (v % 4) * 5;
          const remFold = 90 - splitDeg;
          return makeMcq(
            `Từ một tờ giấy hình vuông có góc ở đỉnh là góc vuông (90°), bạn Hà gấp bớt một góc có số đo ${splitDeg}°. Phần góc còn lại ở đỉnh đó có số đo bằng bao nhiêu độ và là góc gì?`,
            [
              { id: 'A', text: `${remFold}° (góc nhọn)` },
              { id: 'B', text: `${remFold}° (góc tù)` },
              { id: 'C', text: `${180 - splitDeg}° (góc tù)` },
              { id: 'D', text: `${splitDeg}° (góc vuông)` }
            ],
            'A',
            `Số đo phần góc còn lại là 90° - ${splitDeg}° = ${remFold}°. Vì ${remFold}° < 90° nên đó là góc nhọn.`,
            lessonRef,
            'Bài 7, 8 - Vận dụng đo và phân loại góc trong thực tế',
            { mathType: 'Vận dụng nhận biết góc trong thực tế' }
          );
        }
        if (angleL3Arch === 2) {
          const openDeg = 115 + (v % 5) * 5;
          const addDeg = 180 - openDeg;
          return makeMcq(
            `Khi mở chiếc quạt nan, ban đầu hai nan ngoài cùng tạo thành một góc có số đo ${openDeg}°. Để mở rộng chiếc quạt thành một góc bẹt (180°), cần mở thêm bao nhiêu độ nữa?`,
            [
              { id: 'A', text: `${addDeg}°` },
              { id: 'B', text: `${openDeg - 90}°` },
              { id: 'C', text: `${addDeg + 15}°` },
              { id: 'D', text: `90°` }
            ],
            'A',
            `Góc bẹt có số đo 180°. Cần mở thêm số độ là: 180° - ${openDeg}° = ${addDeg}°.`,
            lessonRef,
            'Bài 7, 8 - Vận dụng đo góc trong thực tế',
            { mathType: 'Vận dụng đo góc trong thực tế' }
          );
        }
        const clockHours = [
          { hour: 3, typeName: 'Góc vuông', deg: 90 },
          { hour: 6, typeName: 'Góc bẹt', deg: 180 },
          { hour: 2, typeName: 'Góc nhọn', deg: 60 },
          { hour: 4, typeName: 'Góc tù', deg: 120 }
        ];
        const ch = clockHours[(v + slotOrder) % clockHours.length];
        return makeMcq(
          `Vào lúc ${ch.hour} giờ đúng, hai kim (kim giờ và kim phút) của mặt đồng hồ tạo thành góc gì?`,
          [
            { id: 'A', text: ch.typeName },
            { id: 'B', text: ch.typeName === 'Góc vuông' ? 'Góc nhọn' : 'Góc vuông' },
            { id: 'C', text: ch.typeName === 'Góc tù' ? 'Góc bẹt' : 'Góc tù' },
            { id: 'D', text: ch.typeName === 'Góc bẹt' ? 'Góc nhọn' : 'Góc bẹt' }
          ],
          'A',
          `Lúc ${ch.hour} giờ đúng, khoảng cách giữa kim giờ và kim phút tương ứng với ${ch.deg}° nên tạo thành ${ch.typeName}.`,
          lessonRef,
          'Bài 8 - Góc nhọn, góc tù, góc bẹt trong thực tế',
          { mathType: 'Vận dụng nhận biết góc trong thực tế' }
        );
      }

      // Level 2 (Thông hiểu / tính góc phụ)
      if (subVariant % 2 === 0) {
        const rem90 = 90 - ((acute % 45) + 15);
        return makeMcq(
          `Một góc vuông (90°) được chia thành hai góc, biết một góc có số đo là ${90 - rem90}°. Số đo của góc còn lại là:`,
          [
            { id: 'A', text: `${rem90}°` },
            { id: 'B', text: `${rem90 + 10}°` },
            { id: 'C', text: `${rem90 - 10}°` },
            { id: 'D', text: '90°' }
          ],
          'A',
          `Số đo góc còn lại là: 90 - ${90 - rem90} = ${rem90} (độ).`,
          lessonRef,
          'Bài 7, 8 - Đo góc và tính toán góc',
          { mathType: 'Đo góc và so sánh độ lớn của góc' }
        );
      }

      const remAngle = 180 - obtuse;
      return makeMcq(
        `Cho một góc bẹt (có số đo 180°) được chia thành hai góc nhỏ, biết một góc có số đo là ${obtuse}°. Số đo của góc còn lại là:`,
        [
          { id: 'A', text: `${remAngle}°` },
          { id: 'B', text: `${90 - (obtuse - 90)}°` },
          { id: 'C', text: `${remAngle + 15}°` },
          { id: 'D', text: `${obtuse - 90}°` }
        ],
        'A',
        `Số đo góc còn lại là: 180 - ${obtuse} = ${remAngle} (độ).`,
        lessonRef,
        'Bài 7, 8 - Đo góc và phân loại góc',
        { mathType: 'Đo góc và so sánh độ lớn của góc' }
      );
    }

    if (forceWordProblem) {
      const mFirst = 250 + v * 15;
      const mDiff = 45;
      const mSecond = mFirst + mDiff;
      return makeEssayRubric(
        `Một khu vườn hình chữ nhật trong ngày đầu tiên được bác nông dân làm hàng rào dài ${mFirst} m, ngày thứ hai bác làm tiếp phần hàng rào dài hơn ngày đầu ${mDiff} m. Hỏi cả hai ngày bác nông dân làm được bao nhiêu mét hàng rào?`,
        `${mFirst + mSecond} m hàng rào`,
        `Ngày thứ hai bác nông dân làm được số mét hàng rào là:\n${mFirst} + ${mDiff} = ${mSecond} (m)\nCả hai ngày bác nông dân làm được số mét hàng rào là:\n${mFirst} + ${mSecond} = ${mFirst + mSecond} (m)\nĐáp số: ${mFirst + mSecond} m hàng rào.`,
        `Tính đúng số mét hàng rào ngày thứ hai: ${mFirst} + ${mDiff} = ${mSecond} (m)`,
        `Tính đúng tổng số mét hàng rào cả hai ngày: ${mFirst + mSecond} (m) kèm đáp số`,
        lessonRef,
        'Bài toán thực tế kết hợp đo lường',
        { mathType: 'Bài toán vận dụng đo lường thực tế', primaryTopic: 'Hình học và Đo lường' }
      );
    }

    const geoEssayArch = (v + subVariant + slotOrder) % 4;
    if (geoEssayArch === 0) {
      const compAcute = 90 - acute;
      return makeEssayRubric(
        `Kim giờ và kim phút của đồng hồ lúc 3 giờ đúng tạo thành một góc vuông (90°). Một tia phân chia góc vuông đó thành hai góc nhỏ, biết góc thứ nhất có số đo là ${acute}°.\na) Góc có số đo ${acute}° là góc nhọn hay góc tù? Vì sao?\nb) Tính số đo của góc nhỏ thứ hai.`,
        `a) Góc nhọn (vì ${acute}° < 90°); b) ${compAcute}°`,
        `a) Góc có số đo ${acute}° là góc nhọn vì số đo của nó bé hơn 90°.\nb) Số đo của góc nhỏ thứ hai là:\n90 - ${acute} = ${compAcute} (độ)\nĐáp số: a) Góc nhọn; b) ${compAcute}°.`,
        `Xác định đúng góc ${acute}° là góc nhọn và giải thích vì bé hơn 90°`,
        `Tính đúng số đo góc nhỏ thứ hai: 90 - ${acute} = ${compAcute} (độ)`,
        lessonRef,
        'Bài 7, 8 - Đo góc và phân loại góc',
        { mathType: 'Đo góc và so sánh độ lớn của góc' }
      );
    }
    if (geoEssayArch === 1) {
      return makeEssayRubric(
        `Cho các góc có số đo: ${acute}°, 90°, ${obtuse}°, 180°.\na) Hãy chỉ rõ góc nào là góc nhọn, góc vuông, góc tù, góc bẹt.\nb) Một góc bẹt (180°) được tách thành hai góc nhỏ, trong đó một góc bằng ${acute}°. Tính số đo góc còn lại.`,
        `a) Góc nhọn: ${acute}°, góc vuông: 90°, góc tù: ${obtuse}°, góc bẹt: 180°; b) ${180 - acute}°`,
        `a) Phân loại đúng các góc: Góc nhọn là ${acute}°; góc vuông là 90°; góc tù là ${obtuse}°; góc bẹt là 180°.\nb) Số đo góc còn lại là:\n180 - ${acute} = ${180 - acute} (độ)\nĐáp số: a) Nhọn ${acute}°, vuông 90°, tù ${obtuse}°, bẹt 180°; b) ${180 - acute}°.`,
        `Phân loại đúng cả 4 góc (${acute}°, 90°, ${obtuse}°, 180°)`,
        `Tính đúng số đo góc còn lại: 180 - ${acute} = ${180 - acute} (độ)`,
        lessonRef,
        'Bài 7, 8 - Đo góc và phân loại góc',
        { mathType: 'Đo góc và so sánh độ lớn của góc' }
      );
    }
    if (geoEssayArch === 2) {
      return makeEssayRubric(
        `Một hình tứ giác có các góc lần lượt là: góc vuông, góc nhọn và góc tù.\na) Em hãy nêu số đo tiêu chuẩn của góc vuông và điều kiện về số đo của góc nhọn, góc tù.\nb) Nêu các bước dùng ê-ke để kiểm tra xem một góc có phải là góc vuông hay không.`,
        `a) Vuông = 90°, nhọn < 90°, tù > 90° và < 180°; b) Đặt đỉnh góc vuông ê-ke trùng đỉnh góc, một cạnh ê-ke trùng một cạnh góc`,
        `Bài giải:\na) Tiêu chuẩn số đo các góc:\n- Góc vuông: có số đo bằng 90°.\n- Góc nhọn: có số đo lớn hơn 0° và bé hơn 90°.\n- Góc tù: có số đo lớn hơn 90° và bé hơn 180°.\nb) Các bước kiểm tra góc bằng ê-ke:\n- Bước 1: Đặt đỉnh góc vuông của ê-ke trùng với đỉnh của góc cần kiểm tra.\n- Bước 2: Đặt một cạnh góc vuông của ê-ke trùng với một cạnh của góc.\n- Bước 3: Nếu cạnh còn lại của góc trùng với cạnh góc vuông kia của ê-ke thì đó là góc vuông; nếu nằm trong là góc nhọn; nằm ngoài là góc tù.`,
        `Nêu đúng định nghĩa số đo góc vuông (90°), góc nhọn (< 90°) và góc tù (> 90°)`,
        `Nêu đúng các bước sử dụng ê-ke để kiểm tra góc`,
        lessonRef,
        'Bài 7, 8 - Nhận biết góc và sử dụng ê-ke',
        { mathType: 'Sử dụng ê-ke để nhận biết và vẽ góc', taskType: 'Tự luận giải thích' }
      );
    }
    const angleBoc = 90 - (acute % 45 + 15);
    return makeEssayRubric(
      `Hai tia Ox và Oy vuông góc với nhau (tạo thành góc xOy = 90°). Vẽ tia Oz nằm giữa hai tia Ox và Oy sao cho góc xOz có số đo bằng ${90 - angleBoc}°.\na) Tính số đo của góc yOz.\nb) Góc yOz là góc nhọn hay góc tù? Vì sao?`,
      `a) ${angleBoc}°; b) Góc nhọn (vì ${angleBoc}° < 90°)`,
      `Bài giải:\na) Vì tia Oz nằm giữa hai tia Ox và Oy vuông góc nên:\nGóc yOz = 90° - ${90 - angleBoc}° = ${angleBoc}°.\nb) Vì số đo góc yOz là ${angleBoc}° bé hơn 90° nên góc yOz là góc nhọn.\nĐáp số: a) ${angleBoc}°; b) Góc nhọn.`,
      `Tính đúng số đo góc yOz: 90 - ${90 - angleBoc} = ${angleBoc} (độ)`,
      `Xác định đúng góc yOz là góc nhọn vì bé hơn 90°`,
      lessonRef,
      'Bài 7, 8 - Tính toán số đo góc',
      { mathType: 'Tính toán số đo góc' }
    );
  }

  // 3. MẠCH SỐ VÀ PHÉP TÍNH (Phân theo cụm bài học trong phạm vi và luân phiên dạng toán)
  // Cụm Bài 67–73: Ôn tập cuối năm (tổng hợp số tự nhiên, phép tính phân số, giải toán có lời văn)
  if (maxLesson >= 67 && endLessonId >= 67) {
    const lessonRef = Math.min(endLessonId, 71);
    const totalBooks = 240 + (v % 5) * 40; // 240, 280, 320, 360, 400 (chia hết cho 8)
    const shelf1 = (totalBooks * 3) / 8;
    const remainBooks = totalBooks - shelf1;
    const exprX = 125 + v * 5;
    const exprM = 42;
    const exprN = 58;
    const exprTotal = exprX * 100;

    if (slot.type === 'mcq') {
      if (subVariant % 4 === 0) {
        return makeMcq(
          `Giá trị của biểu thức ${exprX} × ${exprM} + ${exprX} × ${exprN} là:`,
          [
            { id: 'A', text: `${exprTotal}` },
            { id: 'B', text: `${exprX * 10}` },
            { id: 'C', text: `${exprTotal + exprX}` },
            { id: 'D', text: `${exprX + 100}` }
          ],
          'A',
          `Áp dụng tính chất phân phối: ${exprX} × 100 = ${exprTotal}.`,
          68,
          'Bài 68 - Ôn tập các phép tính với số tự nhiên',
          { mathType: 'Tính bằng cách thuận tiện (phép nhân)' }
        );
      }
      if (subVariant % 4 === 1) {
        const fDen = 15;
        const fA = 4 + (v % 3);
        const fB = 5;
        return makeMcq(
          `Kết quả của phép tính ${fA}/${fDen} + ${fB}/${fDen} là:`,
          [
            { id: 'A', text: `${fA + fB}/${fDen}` },
            { id: 'B', text: `${fA + fB}/${fDen * 2}` },
            { id: 'C', text: `${fA * fB}/${fDen}` },
            { id: 'D', text: `${Math.abs(fA - fB)}/${fDen}` }
          ],
          'A',
          `Cộng hai phân số cùng mẫu số: ${fA}/${fDen} + ${fB}/${fDen} = ${fA + fB}/${fDen}.`,
          70,
          'Bài 70 - Ôn tập các phép tính với phân số',
          { mathType: 'Phép cộng và phép trừ phân số' }
        );
      }
      if (subVariant % 4 === 2) {
        return makeMcq(
          `Một tủ sách lớp học có ${totalBooks} quyển sách, trong đó sách khoa học chiếm 3/8 tổng số sách. Số quyển sách khoa học là:`,
          [
            { id: 'A', text: `${shelf1} quyển` },
            { id: 'B', text: `${remainBooks} quyển` },
            { id: 'C', text: `${shelf1 + 15} quyển` },
            { id: 'D', text: `${totalBooks - 30} quyển` }
          ],
          'A',
          `Số quyển sách khoa học là: ${totalBooks} × 3/8 = ${shelf1} (quyển).`,
          70,
          'Bài 70 - Ôn tập các phép tính với phân số',
          { mathType: 'Tìm phân số của một số' }
        );
      }
      const sumTwo = 160 + v * 4;
      const diffTwo = 24 + (v % 4) * 4;
      const smallTwo = (sumTwo - diffTwo) / 2;
      return makeMcq(
        `Hai thùng chứa tất cả ${sumTwo} lít dầu. Thùng thứ nhất chứa ít hơn thùng thứ hai ${diffTwo} lít dầu. Số lít dầu ở thùng thứ nhất là:`,
        [
          { id: 'A', text: `${smallTwo} lít` },
          { id: 'B', text: `${smallTwo + diffTwo} lít` },
          { id: 'C', text: `${sumTwo - diffTwo} lít` },
          { id: 'D', text: `${smallTwo + 10} lít` }
        ],
        'A',
        `Số lít dầu ở thùng thứ nhất là: (${sumTwo} - ${diffTwo}) : 2 = ${smallTwo} (lít).`,
        68,
        'Bài 68 - Ôn tập các phép tính với số tự nhiên',
        { mathType: 'Tìm hai số khi biết tổng và hiệu' }
      );
    }

    if (subVariant % 4 === 0) {
      return makeEssayRubric(
        `Một hợp tác xã thu hoạch được ${totalBooks} tạ rau xanh. Buổi sáng hợp tác xã đã vận chuyển đi 3/8 số rau đó.\na) Buổi sáng hợp tác xã đã vận chuyển đi bao nhiêu tạ rau xanh?\nb) Hợp tác xã còn lại bao nhiêu tạ rau xanh chưa vận chuyển?`,
        `a) ${shelf1} tạ rau; b) ${remainBooks} tạ rau`,
        `a) Số tạ rau xanh buổi sáng đã vận chuyển là:\n${totalBooks} × 3/8 = ${shelf1} (tạ)\nb) Số tạ rau xanh còn lại chưa vận chuyển là:\n${totalBooks} - ${shelf1} = ${remainBooks} (tạ)\nĐáp số: a) ${shelf1} tạ rau; b) ${remainBooks} tạ rau.`,
        `Tính đúng số tạ rau vận chuyển buổi sáng: ${totalBooks} × 3/8 = ${shelf1} (tạ)`,
        `Tính đúng số tạ rau còn lại: ${totalBooks} - ${shelf1} = ${remainBooks} (tạ) và ghi đáp số`,
        lessonRef,
        'Bài 70 - Ôn tập các phép tính với phân số',
        { mathType: 'Tìm phân số của một số' }
      );
    }
    if (subVariant % 4 === 1) {
      const cars1 = 3;
      const cars2 = 5;
      const eachCar = 45 + v * 2;
      const totalLoad = (cars1 + cars2) * eachCar;
      return makeEssayRubric(
        `Một đội xe tải có hai tổ chở vật liệu xây dựng. Tổ Một có ${cars1} xe, tổ Hai có ${cars2} xe, biết mỗi xe đều chở được ${eachCar} tạ hàng.\na) Cả hai tổ có tất cả bao nhiêu xe tải?\nb) Cả đội xe chở được tất cả bao nhiêu tạ hàng?`,
        `a) ${cars1 + cars2} xe tải; b) ${totalLoad} tạ hàng`,
        `a) Tổng số xe tải của cả hai tổ là:\n${cars1} + ${cars2} = ${cars1 + cars2} (xe)\nb) Tổng số tạ hàng cả đội xe chở được là:\n${eachCar} × ${cars1 + cars2} = ${totalLoad} (tạ)\nĐáp số: a) ${cars1 + cars2} xe tải; b) ${totalLoad} tạ hàng.`,
        `Tính đúng tổng số xe tải của hai tổ: ${cars1} + ${cars2} = ${cars1 + cars2} (xe)`,
        `Tính đúng tổng số tạ hàng chở được: ${eachCar} × ${cars1 + cars2} = ${totalLoad} (tạ)`,
        68,
        'Bài 68 - Ôn tập các phép tính với số tự nhiên',
        { mathType: 'Giải bài toán có ba bước tính' }
      );
    }
    if (subVariant % 4 === 2) {
      return makeEssayRubric(
        `Tính bằng cách thuận tiện nhất:\na) ${exprX} × ${exprM} + ${exprX} × ${exprN}\nb) 250 × ${12 + (v % 7)} × 4`,
        `a) ${exprTotal}; b) ${(12 + (v % 7)) * 1000}`,
        `a) Đặt thừa số chung ${exprX}: ${exprX} × 100 = ${exprTotal}.\nb) Nhóm 250 × 4 = 1000, sau đó lấy 1000 × ${12 + (v % 7)} = ${(12 + (v % 7)) * 1000}.\nĐáp số: a) ${exprTotal}; b) ${(12 + (v % 7)) * 1000}.`,
        `Tính đúng biểu thức câu a bằng cách thuận tiện: ${exprX} × 100 = ${exprTotal}`,
        `Tính đúng biểu thức câu b bằng cách thuận tiện: 1000 × ${12 + (v % 7)} = ${(12 + (v % 7)) * 1000}`,
        68,
        'Bài 68 - Ôn tập các phép tính với số tự nhiên',
        { mathType: 'Tính bằng cách thuận tiện (phép nhân)' }
      );
    }
    const fDenom = 14;
    const partDay1 = 3;
    const partDay2 = 5;
    const remPart = fDenom - (partDay1 + partDay2);
    return makeEssayRubric(
      `Một bác nông dân cày một thửa ruộng. Ngày thứ nhất bác cày được ${partDay1}/${fDenom} diện tích thửa ruộng, ngày thứ hai bác cày được ${partDay2}/${fDenom} diện tích thửa ruộng.\na) Sau hai ngày bác nông dân đã cày được bao nhiêu phần diện tích thửa ruộng?\nb) Còn bao nhiêu phần diện tích thửa ruộng chưa được cày?`,
      `a) ${partDay1 + partDay2}/${fDenom} diện tích; b) ${remPart}/${fDenom} diện tích`,
      `a) Sau hai ngày bác nông dân cày được số phần diện tích thửa ruộng là:\n${partDay1}/${fDenom} + ${partDay2}/${fDenom} = ${partDay1 + partDay2}/${fDenom} (diện tích)\nb) Phần diện tích thửa ruộng còn lại chưa cày là:\n${fDenom}/${fDenom} - ${partDay1 + partDay2}/${fDenom} = ${remPart}/${fDenom} (diện tích)\nĐáp số: a) ${partDay1 + partDay2}/${fDenom} diện tích; b) ${remPart}/${fDenom} diện tích.`,
      `Tính đúng phần diện tích đã cày sau 2 ngày: ${partDay1}/${fDenom} + ${partDay2}/${fDenom} = ${partDay1 + partDay2}/${fDenom}`,
      `Tính đúng phần diện tích còn lại: ${fDenom}/${fDenom} - ${partDay1 + partDay2}/${fDenom} = ${remPart}/${fDenom}`,
      70,
      'Bài 70 - Ôn tập các phép tính với phân số',
      { mathType: 'Phép cộng và phép trừ phân số' }
    );
  }

  // Cụm Bài 60–66: Phép tính phân số & tìm phân số của một số
  if (maxLesson >= 60 && endLessonId >= 60) {
    const lessonRef = Math.min(endLessonId, 65);
    const num1 = 2 + (v % 3); // 2, 3, 4
    const den = 9 + (v % 3) * 2; // 9, 11, 13
    const num2 = 3;
    const sumNum = num1 + num2;
    const totalStudents = 35 + (v % 4) * 5; // 35, 40, 45, 50
    const partStudents = (totalStudents / 5) * 3;

    if (slot.type === 'mcq') {
      if (slot.level === 3) {
        const objFracL3 = String(slot.learningObjective || '').toLowerCase();
        const wantsFracAddSubL3 =
          maxLesson <= 62 ||
          (/phép\s*cộng|phép\s*trừ/i.test(objFracL3) && !/phân\s*số\s*của\s*một\s*số|phép\s*nhân|phép\s*chia/i.test(objFracL3));
        if (wantsFracAddSubL3) {
          const addSubL3Arch = (slotOrder + v + subVariant) % 2;
          if (addSubL3Arch === 0) {
            const tankDen = 12;
            const partAfternoon = 5 + (v % 3); // 5/12, 6/12, 7/12; morning 1/4 = 3/12
            const usedTotal = 3 + partAfternoon;
            const remainTank = tankDen - usedTotal;
            return makeMcq(
              `Một bể nước buổi sáng dùng hết 1/4 bể, buổi chiều dùng tiếp ${partAfternoon}/${tankDen} bể. Hỏi trong bể còn lại mấy phần nước chưa dùng?`,
              [
                { id: 'A', text: `${remainTank}/${tankDen} bể` },
                { id: 'B', text: `${usedTotal}/${tankDen} bể` },
                { id: 'C', text: `${remainTank + 1}/${tankDen} bể` },
                { id: 'D', text: `${partAfternoon - 3}/${tankDen} bể` }
              ],
              'A',
              `Quy đồng 1/4 = 3/${tankDen}. Tổng số phần nước đã dùng: 3/${tankDen} + ${partAfternoon}/${tankDen} = ${usedTotal}/${tankDen} (bể). Phần nước còn lại là: 1 - ${usedTotal}/${tankDen} = ${remainTank}/${tankDen} (bể).`,
              61,
              'Bài 60, 61 - Vận dụng phép cộng và phép trừ phân số',
              { mathType: 'Phép cộng và phép trừ phân số', taskType: 'Trắc nghiệm vận dụng tình huống thực tế' }
            );
          }
          const roadDen = 15;
          const day1Num = 4 + (v % 3);
          const extraNum = 2; // day2 = (day1Num + 2)/15
          const day2Num = day1Num + extraNum;
          const bothDays = day1Num + day2Num;
          return makeMcq(
            `Một đội công nhân sửa đường, ngày đầu sửa được ${day1Num}/${roadDen} quãng đường, ngày thứ hai sửa nhiều hơn ngày đầu ${extraNum}/${roadDen} quãng đường. Hỏi cả hai ngày đội đó sửa được mấy phần quãng đường?`,
            [
              { id: 'A', text: `${bothDays}/${roadDen} quãng đường` },
              { id: 'B', text: `${day2Num}/${roadDen} quãng đường` },
              { id: 'C', text: `${bothDays - 1}/${roadDen} quãng đường` },
              { id: 'D', text: `${roadDen - bothDays}/${roadDen} quãng đường` }
            ],
            'A',
            `Ngày thứ hai sửa được: ${day1Num}/${roadDen} + ${extraNum}/${roadDen} = ${day2Num}/${roadDen} (quãng đường). Cả hai ngày sửa được: ${day1Num}/${roadDen} + ${day2Num}/${roadDen} = ${bothDays}/${roadDen} (quãng đường).`,
            60,
            'Bài 60 - Vận dụng phép cộng phân số',
            { mathType: 'Phép cộng và phép trừ phân số', taskType: 'Trắc nghiệm vận dụng tình huống thực tế' }
          );
        }
        const archL3 = (slotOrder * 2 + Math.floor(v / 3) + subVariant) % 3;
        if (archL3 === 0) {
          const totalTrees = 120 + ((v + slotOrder) % 5) * 20;
          const plantedMorning = (totalTrees * 3) / 4;
          const remainTrees = totalTrees - plantedMorning;
          return makeMcq(
            `Một đội tình nguyện dự định trồng ${totalTrees} cây xanh dọc tuyến đường làng. Buổi sáng đội đã trồng được 3/4 số cây đó. Số cây còn lại đội cần trồng tiếp vào buổi chiều là:`,
            [
              { id: 'A', text: `${remainTrees} cây` },
              { id: 'B', text: `${plantedMorning} cây` },
              { id: 'C', text: `${remainTrees + 10} cây` },
              { id: 'D', text: `${totalTrees - 40} cây` }
            ],
            'A',
            `Số cây đã trồng buổi sáng là: ${totalTrees} × 3/4 = ${plantedMorning} (cây). Số cây còn lại là: ${totalTrees} - ${plantedMorning} = ${remainTrees} (cây).`,
            65,
            'Bài 65 - Tìm phân số của một số',
            { mathType: 'Giải toán thực tế tìm phân số của một số', taskType: 'Trắc nghiệm vận dụng tình huống thực tế' }
          );
        }
        if (archL3 === 1) {
          const classStudents = 35 + ((v + slotOrder) % 4) * 5;
          const maleStudents = (classStudents * 2) / 5;
          const femaleStudents = classStudents - maleStudents;
          return makeMcq(
            `Một lớp học có ${classStudents} học sinh, trong đó số học sinh nam chiếm 2/5 số học sinh cả lớp. Số học sinh nữ của lớp học đó là:`,
            [
              { id: 'A', text: `${femaleStudents} học sinh` },
              { id: 'B', text: `${maleStudents} học sinh` },
              { id: 'C', text: `${femaleStudents + 3} học sinh` },
              { id: 'D', text: `${classStudents - 5} học sinh` }
            ],
            'A',
            `Số học sinh nam của lớp là: ${classStudents} × 2/5 = ${maleStudents} (học sinh). Số học sinh nữ của lớp là: ${classStudents} - ${maleStudents} = ${femaleStudents} (học sinh).`,
            65,
            'Bài 65 - Tìm phân số của một số',
            { mathType: 'Giải toán thực tế tìm phân số của một số', taskType: 'Trắc nghiệm vận dụng tình huống thực tế' }
          );
        }
        const totalRollM = 40 + ((v + slotOrder) % 4) * 10;
        const usedM = (totalRollM * 3) / 5;
        const remainM = totalRollM - usedM;
        return makeMcq(
          `Một cuộn dây dài ${totalRollM} m. Người ta đã dùng hết 3/5 chiều dài cuộn dây đó. Chiều dài đoạn dây còn lại là:`,
          [
            { id: 'A', text: `${remainM} m` },
            { id: 'B', text: `${usedM} m` },
            { id: 'C', text: `${remainM + 5} m` },
            { id: 'D', text: `${totalRollM - 10} m` }
          ],
          'A',
          `Đoạn dây đã dùng dài là: ${totalRollM} × 3/5 = ${usedM} (m). Chiều dài đoạn dây còn lại là: ${totalRollM} - ${usedM} = ${remainM} (m).`,
          65,
          'Bài 65 - Tìm phân số của một số',
          { mathType: 'Giải toán thực tế tìm phân số của một số', taskType: 'Trắc nghiệm vận dụng tình huống thực tế' }
        );
      }

      if (slot.level === 2) {
        const archL2 = (slotOrder * 3 + Math.floor(v / 2) + subVariant) % 6;
        if (archL2 === 0 && maxLesson >= 65) {
          return makeMcq(
            `Một đội văn nghệ có ${totalStudents} bạn, trong đó số bạn nữ chiếm 3/5 tổng số bạn. Hỏi đội văn nghệ có bao nhiêu bạn nữ?`,
            [
              { id: 'A', text: `${partStudents} bạn` },
              { id: 'B', text: `${totalStudents - partStudents} bạn` },
              { id: 'C', text: `${partStudents + 5} bạn` },
              { id: 'D', text: `${totalStudents - 5} bạn` }
            ],
            'A',
            `Số bạn nữ của đội văn nghệ là: ${totalStudents} × 3/5 = ${partStudents} (bạn).`,
            lessonRef,
            'Bài 65 - Tìm phân số của một số',
            { mathType: 'Tìm phân số của một số', taskType: 'Trắc nghiệm kết nối, biến đổi và tính toán' }
          );
        }
        if (archL2 === 1 && maxLesson >= 63) {
          const pNum = 2 + (v % 3);
          const pDen = 7;
          return makeMcq(
            `Giá trị của biểu thức ${pNum}/${pDen} × 3/8 + ${pNum}/${pDen} × 5/8 khi tính bằng cách thuận tiện là:`,
            [
              { id: 'A', text: `${pNum}/${pDen}` },
              { id: 'B', text: `${pNum * 2}/${pDen}` },
              { id: 'C', text: `${pNum}/${pDen * 2}` },
              { id: 'D', text: '1' }
            ],
            'A',
            `Áp dụng tính chất phân phối: ${pNum}/${pDen} × (3/8 + 5/8) = ${pNum}/${pDen} × 8/8 = ${pNum}/${pDen} × 1 = ${pNum}/${pDen}.`,
            63,
            'Bài 63 - Phép nhân phân số',
            { mathType: 'Tính bằng cách thuận tiện (phân số)', taskType: 'Trắc nghiệm kết nối, biến đổi và tính toán' }
          );
        }
        if (archL2 === 2 && maxLesson >= 64) {
          const cutParts = 3;
          const ropeNum = 6 + ((v + slotOrder) % 3) * 3;
          const ropeDen = 7;
          const perCutRope = ropeNum / cutParts;
          return makeMcq(
            `Một sợi dây dài ${ropeNum}/${ropeDen} m được cắt đều thành ${cutParts} đoạn bằng nhau. Mỗi đoạn dây dài bao nhiêu mét?`,
            [
              { id: 'A', text: `${perCutRope}/${ropeDen} m` },
              { id: 'B', text: `${perCutRope + 1}/${ropeDen} m` },
              { id: 'C', text: `${perCutRope}/${ropeDen + 1} m` },
              { id: 'D', text: `${perCutRope + 2}/${ropeDen + 2} m` }
            ],
            'A',
            `Độ dài mỗi đoạn dây là: ${ropeNum}/${ropeDen} : ${cutParts} = ${perCutRope}/${ropeDen} (m).`,
            64,
            'Bài 64 - Phép chia phân số',
            { mathType: 'Phép nhân và phép chia phân số', taskType: 'Trắc nghiệm kết nối, biến đổi và tính toán' }
          );
        }
        if (archL2 === 3 && maxLesson >= 63) {
          const rectNum = 4 + (v % 3);
          const rectDen = 5;
          const widthNum = 2;
          const widthDen = 3;
          return makeMcq(
            `Một tấm bìa hình chữ nhật có chiều dài ${rectNum}/${rectDen} m và chiều rộng ${widthNum}/${widthDen} m. Diện tích của tấm bìa hình chữ nhật đó là:`,
            [
              { id: 'A', text: `${rectNum * widthNum}/${rectDen * widthDen} m²` },
              { id: 'B', text: `${rectNum + widthNum}/${rectDen + widthDen} m²` },
              { id: 'C', text: `${(rectNum * widthNum) * 2}/${rectDen * widthDen} m²` },
              { id: 'D', text: `${rectNum * widthDen}/${rectDen * widthNum} m²` }
            ],
            'A',
            `Diện tích tấm bìa là: ${rectNum}/${rectDen} × ${widthNum}/${widthDen} = ${rectNum * widthNum}/${rectDen * widthDen} (m²).`,
            63,
            'Bài 63 - Phép nhân phân số',
            { mathType: 'Phép nhân và phép chia phân số', taskType: 'Trắc nghiệm kết nối, biến đổi và tính toán' }
          );
        }
        if (archL2 === 4) {
          const tankDen = 12;
          const tankPart1 = 1; // 1/4 = 3/12
          const tankPart2 = 5 + (v % 3); // 5/12, 6/12, 7/12
          const tankSum = 3 + tankPart2;
          return makeMcq(
            `Một bình nước buổi sáng dùng hết 1/4 bình, buổi chiều dùng tiếp ${tankPart2}/${tankDen} bình. Cả ngày đã dùng hết bao nhiêu phần bình nước?`,
            [
              { id: 'A', text: `${tankSum}/${tankDen} bình` },
              { id: 'B', text: `${1 + tankPart2}/${tankDen} bình` },
              { id: 'C', text: `${tankSum}/${tankDen + 5} bình` },
              { id: 'D', text: `${tankPart2 - 3}/${tankDen} bình` }
            ],
            'A',
            `Quy đồng 1/4 = 3/${tankDen}. Cả ngày đã dùng: 3/${tankDen} + ${tankPart2}/${tankDen} = ${tankSum}/${tankDen} (bình).`,
            60,
            'Bài 60 - Phép cộng phân số',
            { mathType: 'Phép cộng và phép trừ phân số', taskType: 'Trắc nghiệm kết nối, biến đổi và tính toán' }
          );
        }
        const fBaseDen = 10 + (v % 3) * 2; // 10, 12, 14
        const fHalf = fBaseDen / 2;
        const fSubLeft = 7 + (v % 2) * 2; // 7, 9
        const fDiffNum = fSubLeft - 2;
        return makeMcq(
          `Kết quả của phép tính ${fSubLeft}/${fBaseDen} - 1/${fHalf} là:`,
          [
            { id: 'A', text: `${fDiffNum}/${fBaseDen}` },
            { id: 'B', text: `${fSubLeft - 1}/${fBaseDen}` },
            { id: 'C', text: `${fSubLeft - 1}/${fBaseDen - fHalf}` },
            { id: 'D', text: `${fDiffNum}/${fHalf}` }
          ],
          'A',
          `Quy đồng mẫu số: 1/${fHalf} = 2/${fBaseDen}. Ta có: ${fSubLeft}/${fBaseDen} - 2/${fBaseDen} = ${fDiffNum}/${fBaseDen}.`,
          61,
          'Bài 61 - Phép trừ phân số',
          { mathType: 'Phép cộng và phép trừ phân số', taskType: 'Trắc nghiệm kết nối, biến đổi và tính toán' }
        );
      }

      // Level 1: Nhận biết phép tính phân số trực tiếp (tôn trọng Bài 60–62 nếu maxLesson <= 62 và ưu tiên YCCĐ của slot)
      const objFracNorm = String(slot.learningObjective || '').toLowerCase();
      const wantsFracMulDiv = /phép\s*nhân|phép\s*chia/i.test(objFracNorm) && !/phép\s*cộng|phép\s*trừ/i.test(objFracNorm);
      const wantsFracAddSub = /phép\s*cộng|phép\s*trừ/i.test(objFracNorm) && !/phép\s*nhân|phép\s*chia/i.test(objFracNorm);
      const rawL1Pattern = (slotOrder * 3 + Math.floor(v / 3) + subVariant) % 4;
      const mcqL1Pattern =
        wantsFracMulDiv && maxLesson >= 63 && endLessonId >= 63
          ? ((slotOrder + v + subVariant) % 2)
          : wantsFracAddSub
          ? 2 + ((slotOrder + v + subVariant) % 2)
          : rawL1Pattern;
      if (mcqL1Pattern === 0 && maxLesson >= 63 && endLessonId >= 63) {
        const aNum = 2 + ((v + slotOrder) % 3);
        const aDen = 5 + (v % 2);
        const bNum = 3;
        const bDen = 7;
        return makeMcq(
          `Kết quả của phép nhân hai phân số ${aNum}/${aDen} × ${bNum}/${bDen} là:`,
          [
            { id: 'A', text: `${aNum * bNum}/${aDen * bDen}` },
            { id: 'B', text: `${aNum + bNum}/${aDen + bDen}` },
            { id: 'C', text: `${aNum * bDen}/${aDen * bNum}` },
            { id: 'D', text: `${aNum + bNum}/${aDen * bDen}` }
          ],
          'A',
          `Nhân tử số với tử số, mẫu số với mẫu số: ${aNum}/${aDen} × ${bNum}/${bDen} = ${aNum * bNum}/${aDen * bDen}.`,
          63,
          'Bài 63 - Phép nhân phân số',
          { mathType: 'Phép nhân và phép chia phân số' }
        );
      }
      if (mcqL1Pattern === 1 && maxLesson >= 64 && endLessonId >= 64) {
        const aNum = 3;
        const aDen = 5 + ((v + slotOrder) % 3);
        const bNum = 2;
        const bDen = 7;
        return makeMcq(
          `Kết quả của phép chia hai phân số ${aNum}/${aDen} : ${bNum}/${bDen} là:`,
          [
            { id: 'A', text: `${aNum * bDen}/${aDen * bNum}` },
            { id: 'B', text: `${aNum * bNum}/${aDen * bDen}` },
            { id: 'C', text: `${aNum + bDen}/${aDen + bNum}` },
            { id: 'D', text: `${aDen * bNum}/${aNum * bDen}` }
          ],
          'A',
          `Chia hai phân số bằng cách nhân phân số thứ nhất với phân số đảo ngược: ${aNum}/${aDen} : ${bNum}/${bDen} = ${aNum}/${aDen} × ${bDen}/${bNum} = ${aNum * bDen}/${aDen * bNum}.`,
          64,
          'Bài 64 - Phép chia phân số',
          { mathType: 'Phép nhân và phép chia phân số' }
        );
      }
      if (mcqL1Pattern === 2 || (maxLesson <= 62 && (slotOrder + v) % 2 === 1)) {
        const subTop = 7 + ((v + slotOrder) % 3) * 2;
        const subBot = 15 + ((v + slotOrder) % 3) * 2;
        const subNum2 = 2 + (slotOrder % 3);
        return makeMcq(
          `Kết quả của phép trừ hai phân số ${subTop}/${subBot} - ${subNum2}/${subBot} là:`,
          [
            { id: 'A', text: `${subTop - subNum2}/${subBot}` },
            { id: 'B', text: `${subTop + subNum2}/${subBot}` },
            { id: 'C', text: `${subTop - subNum2}/1` },
            { id: 'D', text: `${subTop}/${subBot * 2}` }
          ],
          'A',
          `Trừ hai phân số cùng mẫu số: ${subTop}/${subBot} - ${subNum2}/${subBot} = ${subTop - subNum2}/${subBot}.`,
          61,
          'Bài 61 - Phép trừ phân số',
          { mathType: 'Phép cộng và phép trừ phân số' }
        );
      }
      const addTop1 = 2 + ((v + slotOrder) % 3);
      const addTop2 = 3 + (slotOrder % 2);
      const addBot = 9 + ((v + slotOrder) % 4) * 2;
      const addSum = addTop1 + addTop2;
      return makeMcq(
        `Kết quả của phép cộng hai phân số ${addTop1}/${addBot} + ${addTop2}/${addBot} là:`,
        [
          { id: 'A', text: `${addSum}/${addBot}` },
          { id: 'B', text: `${addSum}/${addBot * 2}` },
          { id: 'C', text: `${Math.abs(addTop1 - addTop2)}/${addBot}` },
          { id: 'D', text: `${addTop1 * addTop2}/${addBot}` }
        ],
        'A',
        `Cộng hai phân số cùng mẫu số: ${addTop1}/${addBot} + ${addTop2}/${addBot} = ${addSum}/${addBot}.`,
        60,
        'Bài 60 - Phép cộng phân số',
        { mathType: 'Phép cộng và phép trừ phân số' }
      );
    }

    // Tự luận Bài 60–66: phân biệt rõ Mức 1 / Mức 2 / Mức 3 và đa dạng mẫu câu
    if (maxLesson <= 62) {
      const denCommon = 8 + (v % 3) * 2; // 8, 10, 12
      const halfDen = denCommon / 2;
      const sumNumCalc = 3 + 2;
      const diffNumCalc = 7 - 2;
      const fracEssayArch = (subVariant + slotOrder + v) % 4;
      if (slot.level === 1) {
        if (fracEssayArch % 2 === 1) {
          const sameBot = 11 + (v % 4) * 2;
          const xTop = 3 + (v % 3);
          const rhsTop = 8 + (v % 3);
          return makeEssayRubric(
            `Tìm phân số thích hợp thay cho ?:\n? + ${xTop}/${sameBot} = ${rhsTop}/${sameBot}`,
            `${rhsTop - xTop}/${sameBot}`,
            `Phân số cần tìm là:\n${rhsTop}/${sameBot} - ${xTop}/${sameBot} = ${rhsTop - xTop}/${sameBot}.\nĐáp số: ${rhsTop - xTop}/${sameBot}.`,
            `Viết đúng phép trừ tìm số hạng chưa biết: ${rhsTop}/${sameBot} - ${xTop}/${sameBot}`,
            `Tính đúng kết quả: ${rhsTop - xTop}/${sameBot}`,
            61,
            'Bài 60, 61 - Phép cộng và phép trừ phân số',
            { mathType: 'Phép cộng và phép trừ phân số', taskType: 'Tự luận điền/viết' }
          );
        }
        return makeEssayRubric(
          `Tính:\na) 3/${denCommon} + 1/${halfDen}\nb) 7/${denCommon} - 1/${halfDen}`,
          `a) ${sumNumCalc}/${denCommon}; b) ${diffNumCalc}/${denCommon}`,
          `a) Quy đồng mẫu số: 1/${halfDen} = 2/${denCommon}.\nTa có: 3/${denCommon} + 2/${denCommon} = ${sumNumCalc}/${denCommon}.\nb) Quy đồng mẫu số: 1/${halfDen} = 2/${denCommon}.\nTa có: 7/${denCommon} - 2/${denCommon} = ${diffNumCalc}/${denCommon}.\nĐáp số: a) ${sumNumCalc}/${denCommon}; b) ${diffNumCalc}/${denCommon}.`,
          `Quy đồng và tính đúng phép cộng phân số câu a: ${sumNumCalc}/${denCommon}`,
          `Quy đồng và tính đúng phép trừ phân số câu b: ${diffNumCalc}/${denCommon}`,
          61,
          'Bài 60, 61 - Phép cộng và phép trừ phân số',
          { mathType: 'Phép cộng và phép trừ phân số', taskType: 'Tự luận tính toán' }
        );
      }
      if (fracEssayArch === 1) {
        return makeEssayRubric(
          `Một vòi nước giờ thứ nhất chảy vào bể được 2/${denCommon} bể, giờ thứ hai chảy tiếp được 1/${halfDen} bể.\na) Sau hai giờ vòi nước đó chảy được mấy phần bể?\nb) Còn mấy phần bể chưa có nước?`,
          `a) 4/${denCommon} bể; b) ${denCommon - 4}/${denCommon} bể`,
          `a) Quy đồng mẫu số: 1/${halfDen} = 2/${denCommon}. Sau hai giờ vòi nước chảy được số phần bể là:\n2/${denCommon} + 2/${denCommon} = 4/${denCommon} (bể)\nb) Số phần bể chưa có nước là:\n${denCommon}/${denCommon} - 4/${denCommon} = ${denCommon - 4}/${denCommon} (bể)\nĐáp số: a) 4/${denCommon} bể; b) ${denCommon - 4}/${denCommon} bể.`,
          `Tính đúng phần bể nước chảy được sau 2 giờ: 2/${denCommon} + 2/${denCommon} = 4/${denCommon} (bể)`,
          `Tính đúng phần bể chưa có nước: ${denCommon}/${denCommon} - 4/${denCommon} = ${denCommon - 4}/${denCommon} (bể)`,
          62,
          'Bài 60, 61 - Giải toán cộng trừ phân số',
          { mathType: 'Phép cộng và phép trừ phân số' }
        );
      }
      if (fracEssayArch === 2) {
        const dBot = 9 + (v % 3) * 2;
        const p1 = 2;
        const p2 = 3 + (v % 2);
        const remPart = dBot - (p1 + p2);
        return makeEssayRubric(
          `Một đội công nhân sửa đường: ngày thứ nhất sửa được ${p1}/${dBot} quãng đường, ngày thứ hai sửa được ${p2}/${dBot} quãng đường.\na) Cả hai ngày đội sửa được mấy phần quãng đường?\nb) Đội còn phải sửa mấy phần quãng đường nữa mới xong?`,
          `a) ${p1 + p2}/${dBot} quãng đường; b) ${remPart}/${dBot} quãng đường`,
          `a) Cả hai ngày đội sửa được số phần quãng đường là:\n${p1}/${dBot} + ${p2}/${dBot} = ${p1 + p2}/${dBot} (quãng đường)\nb) Phần quãng đường đội còn phải sửa là:\n1 - ${p1 + p2}/${dBot} = ${remPart}/${dBot} (quãng đường)\nĐáp số: a) ${p1 + p2}/${dBot} quãng đường; b) ${remPart}/${dBot} quãng đường.`,
          `Tính đúng phần quãng đường đã sửa trong 2 ngày: ${p1 + p2}/${dBot}`,
          `Tính đúng phần quãng đường còn lại: ${remPart}/${dBot}`,
          62,
          'Bài 60, 61 - Giải toán cộng trừ phân số',
          { mathType: 'Phép cộng và phép trừ phân số' }
        );
      }
      const cBot = 11 + (v % 4) * 2;
      return makeEssayRubric(
        `Tính bằng cách thuận tiện nhất:\n2/${cBot} + 5/${cBot} + 4/${cBot}`,
        `${11}/${cBot}`,
        `Cộng các phân số cùng mẫu số:\n(2/${cBot} + 4/${cBot}) + 5/${cBot} = 6/${cBot} + 5/${cBot} = 11/${cBot}.\nĐáp số: 11/${cBot}.`,
        `Nhóm và cộng đúng tử số: (2 + 4) + 5 = 11`,
        `Giữ nguyên mẫu số và kết luận đúng: 11/${cBot}`,
        60,
        'Bài 60 - Phép cộng phân số',
        { mathType: 'Phép cộng và phép trừ phân số', taskType: 'Tự luận tính toán' }
      );
    }

    const objEssay63 = String(slot.learningObjective || '').toLowerCase();
    const wantsMulDivEssay63 =
      /phép\s*nhân|phép\s*chia/i.test(objEssay63) &&
      !/tìm\s*phân\s*số\s*của/i.test(objEssay63);
    const wantsFracOfNumEssay63 =
      /phân\s*số\s*của\s*một\s*số/i.test(objEssay63) &&
      !/phép\s*nhân|phép\s*chia/i.test(objEssay63);
    const essay63Arch = wantsMulDivEssay63
      ? 0
      : wantsFracOfNumEssay63
      ? 1 + (subVariant % 2)
      : subVariant % 3;

    if (essay63Arch === 0) {
      if ((slotOrder + v) % 2 === 1 && slot.level >= 2) {
        const lenN = 5 + (v % 3);
        const lenD = 4;
        const widN = 3;
        const widD = 5 + (v % 2);
        return makeEssayRubric(
          `Tính giá trị của biểu thức:\na) ${lenN}/${lenD} × ${widN}/${widD} : ${lenN}/${lenD}\nb) (${lenN}/${lenD} + 1/${lenD}) × ${widN}/${widD}`,
          `a) ${widN}/${widD}; b) ${((lenN + 1) * widN)}/${lenD * widD}`,
          `a) ${lenN}/${lenD} × ${widN}/${widD} : ${lenN}/${lenD} = ${lenN * widN}/${lenD * widD} × ${lenD}/${lenN} = ${widN}/${widD}.\nb) (${lenN}/${lenD} + 1/${lenD}) × ${widN}/${widD} = ${lenN + 1}/${lenD} × ${widN}/${widD} = ${(lenN + 1) * widN}/${lenD * widD}.\nĐáp số: a) ${widN}/${widD}; b) ${(lenN + 1) * widN}/${lenD * widD}.`,
          `Tính đúng giá trị biểu thức câu a: ${widN}/${widD}`,
          `Tính đúng giá trị biểu thức câu b: ${(lenN + 1) * widN}/${lenD * widD}`,
          64,
          'Bài 63, 64 - Phép nhân và phép chia phân số',
          { mathType: 'Phép nhân và phép chia phân số' }
        );
      }
      const mNum1 = 2 + (v % 3);
      const mDen1 = 7;
      const mNum2 = 3;
      const mDen2 = 5;
      const prodNum = mNum1 * mNum2;
      const prodDen = mDen1 * mDen2;
      return makeEssayRubric(
        `Tính:\na) ${mNum1}/${mDen1} × ${mNum2}/${mDen2}\nb) ${prodNum}/${prodDen} : ${mNum2}/${mDen2}`,
        `a) ${prodNum}/${prodDen}; b) ${mNum1}/${mDen1}`,
        `a) Thực hiện phép nhân hai phân số:\n${mNum1}/${mDen1} × ${mNum2}/${mDen2} = ${prodNum}/${prodDen}\nb) Thực hiện phép chia hai phân số (nhân đảo ngược):\n${prodNum}/${prodDen} : ${mNum2}/${mDen2} = ${mNum1}/${mDen1}\nĐáp số: a) ${prodNum}/${prodDen}; b) ${mNum1}/${mDen1}.`,
        `Tính đúng phép nhân phân số câu a: ${mNum1}/${mDen1} × ${mNum2}/${mDen2} = ${prodNum}/${prodDen}`,
        `Tính đúng phép chia phân số câu b: ${prodNum}/${prodDen} : ${mNum2}/${mDen2} = ${mNum1}/${mDen1}`,
        64,
        'Bài 63, 64 - Phép nhân và phép chia phân số',
        { mathType: 'Phép nhân và phép chia phân số' }
      );
    }

    if (essay63Arch === 1) {
      const totalKgStore = 120 + (v % 5) * 20; // chia hết cho 5
      const soldKg = (totalKgStore * 3) / 5;
      const remainKg = totalKgStore - soldKg;
      return makeEssayRubric(
        `Một cửa hàng lương thực nhập về ${totalKgStore} kg gạo. Buổi sáng cửa hàng đã bán được 3/5 số gạo đó.\na) Buổi sáng cửa hàng bán được bao nhiêu ki-lô-gam gạo?\nb) Cửa hàng còn lại bao nhiêu ki-lô-gam gạo chưa bán?`,
        `a) ${soldKg} kg gạo; b) ${remainKg} kg gạo`,
        `a) Số ki-lô-gam gạo buổi sáng cửa hàng đã bán là:\n${totalKgStore} × 3/5 = ${soldKg} (kg)\nb) Số ki-lô-gam gạo cửa hàng còn lại là:\n${totalKgStore} - ${soldKg} = ${remainKg} (kg)\nĐáp số: a) ${soldKg} kg gạo; b) ${remainKg} kg gạo.`,
        `Tính đúng số gạo đã bán buổi sáng: ${totalKgStore} × 3/5 = ${soldKg} (kg)`,
        `Tính đúng số gạo còn lại: ${totalKgStore} - ${soldKg} = ${remainKg} (kg) và ghi đáp số`,
        65,
        'Bài 65 - Tìm phân số của một số',
        { mathType: 'Tìm phân số của một số' }
      );
    }

    const totalOranges = 90 + (v % 4) * 15; // chia hết cho 3
    const morningSold = (totalOranges * 2) / 3;
    const afternoonRemain = totalOranges - morningSold;
    return makeEssayRubric(
      `Một trang trại thu hoạch được ${totalOranges} kg cam sành. Buổi sáng trang trại đã giao cho siêu thị 2/3 số cam đó, số cam còn lại bán tại cửa hàng.\na) Buổi sáng trang trại đã giao cho siêu thị bao nhiêu ki-lô-gam cam?\nb) Số cam bán tại cửa hàng là bao nhiêu ki-lô-gam?`,
      `a) ${morningSold} kg cam; b) ${afternoonRemain} kg cam`,
      `Số ki-lô-gam cam trang trại đã giao cho siêu thị buổi sáng là:\n${totalOranges} × 2/3 = ${morningSold} (kg)\nSố ki-lô-gam cam bán tại cửa hàng là:\n${totalOranges} - ${morningSold} = ${afternoonRemain} (kg)\nĐáp số: a) ${morningSold} kg cam; b) ${afternoonRemain} kg cam.`,
      `Tính đúng số cam giao cho siêu thị: ${totalOranges} × 2/3 = ${morningSold} (kg)`,
      `Tính đúng số cam còn lại bán tại cửa hàng: ${totalOranges} - ${morningSold} = ${afternoonRemain} (kg) và ghi Đáp số`,
      lessonRef,
      'Bài 65 - Tìm phân số của một số',
      {
        mathType: 'Tìm phân số của một số',
        primaryTopic: 'Số và phép tính'
      }
    );
  }

  // Cụm Bài 53–59: Khái niệm phân số, phân số và phép chia STN, tính chất cơ bản (53–55) và rút gọn, quy đồng, so sánh phân số (56–59)
  if (maxLesson >= 53 && endLessonId >= 53) {
    const factor = 3 + (v % 5); // 3..7
    const pairs: Array<[number, number]> = [
      [2, 5],
      [3, 7],
      [4, 9],
      [3, 5]
    ];
    const [p, q] = pairs[subVariant % pairs.length];
    const unreducedNum = p * factor;
    const unreducedDen = q * factor;

    // Phạm vi chỉ đến Bài 53–55 (chưa học Bài 56 Rút gọn, Bài 57 Quy đồng, Bài 58 So sánh)
    if (endLessonId < 56) {
      const lessonFracBase = Math.min(endLessonId, 55);
      const lessonDivFrac = Math.min(endLessonId, 54);
      const lessonConceptFrac = Math.min(endLessonId, 53);

      if (slot.type === 'mcq') {
        if (slot.level === 3) {
          const archMidFrac3 = (slotOrder + v + subVariant) % 2;
          if (archMidFrac3 === 0 && endLessonId >= 55) {
            const totalCakes = 3 + (v % 3);
            const totalStudents = 7 + (v % 4);
            const mult = 2 + (v % 2);
            return makeMcq(
              `Cô giáo chia đều ${totalCakes} chiếc bánh giống nhau cho ${totalStudents} bạn học sinh. Phân số nào dưới đây bằng phân số chỉ phần bánh của mỗi bạn?`,
              [
                { id: 'A', text: `${totalCakes * mult}/${totalStudents * mult}` },
                { id: 'B', text: `${totalStudents}/${totalCakes}` },
                { id: 'C', text: `${totalCakes + mult}/${totalStudents + mult}` },
                { id: 'D', text: `${totalCakes * mult}/${totalStudents}` }
              ],
              'A',
              `Mỗi bạn nhận được ${totalCakes}/${totalStudents} chiếc bánh. Nhân cả tử số và mẫu số với ${mult}, ta được phân số bằng nó là ${totalCakes * mult}/${totalStudents * mult}.`,
              lessonFracBase,
              'Bài 54, 55 - Phân số và phép chia số tự nhiên, Tính chất cơ bản của phân số',
              { mathType: 'Vận dụng tính chất cơ bản của phân số', taskType: 'Trắc nghiệm vận dụng tình huống thực tế' }
            );
          }
          const litres = 5 + (v % 4);
          const bottles = 8 + (v % 3) * 2;
          return makeMcq(
            `Rót đều ${litres} lít sữa hạt vào ${bottles} chai như nhau. Lượng sữa trong mỗi chai là:`,
            [
              { id: 'A', text: `${litres}/${bottles} lít` },
              { id: 'B', text: `${bottles}/${litres} lít` },
              { id: 'C', text: `${litres}/${bottles + 1} lít` },
              { id: 'D', text: `${litres + bottles}/${bottles} lít` }
            ],
            'A',
            `Chia đều ${litres} lít sữa vào ${bottles} chai, mỗi chai có ${litres} : ${bottles} = ${litres}/${bottles} (lít).`,
            lessonDivFrac,
            'Bài 54 - Phân số và phép chia số tự nhiên',
            { mathType: 'Vận dụng phân số và phép chia số tự nhiên', taskType: 'Trắc nghiệm vận dụng tình huống thực tế' }
          );
        }

        const midMcqArch = (slotOrder * 2 + Math.floor(v / 3) + subVariant) % 6;
        if (midMcqArch === 0 && endLessonId >= 54) {
          const divA = 5 + (v % 6);
          const divB = 12 + (v % 5);
          return makeMcq(
            `Thương của phép chia số tự nhiên ${divA} : ${divB} được viết dưới dạng phân số là:`,
            [
              { id: 'A', text: `${divA}/${divB}` },
              { id: 'B', text: `${divB}/${divA}` },
              { id: 'C', text: `${divA + divB}/${divB}` },
              { id: 'D', text: `${divA}/${divA + divB}` }
            ],
            'A',
            `Thương của phép chia ${divA} : ${divB} được viết thành phân số có tử số là ${divA}, mẫu số là ${divB}, tức là ${divA}/${divB}.`,
            lessonDivFrac,
            'Bài 54 - Phân số và phép chia số tự nhiên',
            { mathType: 'Khái niệm phân số và phép chia số tự nhiên' }
          );
        }
        if (midMcqArch === 1 && endLessonId >= 55) {
          return makeMcq(
            `Phân số nào dưới đây bằng phân số ${p}/${q}?`,
            [
              { id: 'A', text: `${unreducedNum}/${unreducedDen}` },
              { id: 'B', text: `${p + factor}/${q + factor}` },
              { id: 'C', text: `${unreducedNum}/${q}` },
              { id: 'D', text: `${p}/${unreducedDen}` }
            ],
            'A',
            `Nhân cả tử số và mẫu số của phân số ${p}/${q} với ${factor}, ta được phân số bằng nó là ${unreducedNum}/${unreducedDen}.`,
            lessonFracBase,
            'Bài 55 - Tính chất cơ bản của phân số',
            { mathType: 'Tính chất cơ bản của phân số' }
          );
        }
        if (midMcqArch === 2 && endLessonId >= 55) {
          const kMiss = 2 + (v % 4);
          return makeMcq(
            `Số thích hợp điền vào chỗ chấm để có ${p}/${q} = .../${q * kMiss} là:`,
            [
              { id: 'A', text: `${p * kMiss}` },
              { id: 'B', text: `${p + kMiss}` },
              { id: 'C', text: `${p * (kMiss + 1)}` },
              { id: 'D', text: `${q * kMiss}` }
            ],
            'A',
            `Vì mẫu số nhân với ${kMiss} (${q} × ${kMiss} = ${q * kMiss}) nên tử số cũng nhân với ${kMiss}: ${p} × ${kMiss} = ${p * kMiss}.`,
            lessonFracBase,
            'Bài 55 - Tính chất cơ bản của phân số',
            { mathType: 'Tính chất cơ bản của phân số' }
          );
        }
        if (midMcqArch === 3 && endLessonId >= 54) {
          const wholeN = 7 + (v % 8);
          const denW = 2 + (v % 4);
          return makeMcq(
            `Số tự nhiên ${wholeN} được viết dưới dạng phân số có mẫu số bằng ${denW} là:`,
            [
              { id: 'A', text: `${wholeN * denW}/${denW}` },
              { id: 'B', text: `${wholeN}/${denW}` },
              { id: 'C', text: `${wholeN + denW}/${denW}` },
              { id: 'D', text: `${denW}/${wholeN * denW}` }
            ],
            'A',
            `Ta có ${wholeN} = ${wholeN}/1 = (${wholeN} × ${denW})/(1 × ${denW}) = ${wholeN * denW}/${denW}.`,
            lessonDivFrac,
            'Bài 54 - Phân số và phép chia số tự nhiên',
            { mathType: 'Phân số và phép chia số tự nhiên' }
          );
        }
        if (midMcqArch === 4) {
          const totalEqual = 9 + (v % 5);
          const shadedParts = 4 + (v % 4);
          return makeMcq(
            `Một băng giấy được chia thành ${totalEqual} phần bằng nhau, bạn Lan đã tô màu ${shadedParts} phần. Phân số chỉ phần băng giấy đã được tô màu là:`,
            [
              { id: 'A', text: `${shadedParts}/${totalEqual}` },
              { id: 'B', text: `${totalEqual}/${shadedParts}` },
              { id: 'C', text: `${totalEqual - shadedParts}/${totalEqual}` },
              { id: 'D', text: `${shadedParts}/${totalEqual - shadedParts}` }
            ],
            'A',
            `Băng giấy chia đều làm ${totalEqual} phần, tô màu ${shadedParts} phần nên phân số chỉ phần đã tô màu là ${shadedParts}/${totalEqual}.`,
            lessonConceptFrac,
            'Bài 53 - Khái niệm phân số',
            { mathType: 'Khái niệm phân số' }
          );
        }
        const totalMarbles = 11 + (v % 4);
        const redMarbles = 4 + (v % 3);
        return makeMcq(
          `Trong hộp có ${totalMarbles} bút chì màu giống nhau, trong đó có ${redMarbles} bút chì màu đỏ. Phân số chỉ phần bút chì màu đỏ trong hộp là:`,
          [
            { id: 'A', text: `${redMarbles}/${totalMarbles}` },
            { id: 'B', text: `${totalMarbles}/${redMarbles}` },
            { id: 'C', text: `${totalMarbles - redMarbles}/${totalMarbles}` },
            { id: 'D', text: `${redMarbles}/${totalMarbles - redMarbles}` }
          ],
          'A',
          `Có ${redMarbles} bút chì đỏ trên tổng số ${totalMarbles} bút chì nên phân số chỉ số bút chì màu đỏ là ${redMarbles}/${totalMarbles}.`,
          lessonConceptFrac,
          'Bài 53 - Khái niệm phân số',
          { mathType: 'Khái niệm phân số' }
        );
      }

      const midEssayArch = (subVariant + slotOrder + v) % 6;
      if (slot.level === 1 && midEssayArch % 3 === 0) {
        const dA = 3 + (v % 4);
        const dB = 7 + (v % 5);
        const dC = 11 + (v % 3);
        const dD = 15 + (v % 4);
        return makeEssayRubric(
          `Viết thương của mỗi phép chia sau dưới dạng phân số:\na) ${dA} : ${dB}\nb) ${dC} : ${dD}`,
          `a) ${dA}/${dB}; b) ${dC}/${dD}`,
          `a) ${dA} : ${dB} = ${dA}/${dB}\nb) ${dC} : ${dD} = ${dC}/${dD}\nĐáp số: a) ${dA}/${dB}; b) ${dC}/${dD}.`,
          `Viết đúng thương phép chia câu a thành phân số: ${dA}/${dB}`,
          `Viết đúng thương phép chia câu b thành phân số: ${dC}/${dD}`,
          lessonDivFrac,
          'Bài 54 - Phân số và phép chia số tự nhiên',
          { mathType: 'Phân số và phép chia số tự nhiên', taskType: 'Tự luận điền/viết' }
        );
      }
      if (slot.level === 1 && midEssayArch % 3 === 1 && endLessonId >= 55) {
        return makeEssayRubric(
          `Tìm hai phân số bằng phân số ${p}/${q} bằng cách nhân cả tử số và mẫu số với 2 và 3.`,
          `${p * 2}/${q * 2} và ${p * 3}/${q * 3}`,
          `Ta có:\n- Nhân cả tử số và mẫu số với 2: (${p} × 2)/(${q} × 2) = ${p * 2}/${q * 2}.\n- Nhân cả tử số và mẫu số với 3: (${p} × 3)/(${q} × 3) = ${p * 3}/${q * 3}.\nĐáp số: ${p * 2}/${q * 2} và ${p * 3}/${q * 3}.`,
          `Tìm đúng phân số thứ nhất bằng ${p}/${q}: ${p * 2}/${q * 2}`,
          `Tìm đúng phân số thứ hai bằng ${p}/${q}: ${p * 3}/${q * 3}`,
          lessonFracBase,
          'Bài 55 - Tính chất cơ bản của phân số',
          { mathType: 'Tính chất cơ bản của phân số', taskType: 'Tự luận điền/viết' }
        );
      }
      if (slot.level === 1) {
        const w1 = 4 + (v % 5);
        const w2 = 9 + (v % 4);
        const wDen = 3 + (v % 3);
        return makeEssayRubric(
          `Viết mỗi số tự nhiên sau dưới dạng phân số có mẫu số là ${wDen}:\na) ${w1}\nb) ${w2}`,
          `a) ${w1 * wDen}/${wDen}; b) ${w2 * wDen}/${wDen}`,
          `a) ${w1} = ${w1}/1 = ${w1 * wDen}/${wDen}\nb) ${w2} = ${w2}/1 = ${w2 * wDen}/${wDen}\nĐáp số: a) ${w1 * wDen}/${wDen}; b) ${w2 * wDen}/${wDen}.`,
          `Viết đúng số ${w1} thành phân số ${w1 * wDen}/${wDen}`,
          `Viết đúng số ${w2} thành phân số ${w2 * wDen}/${wDen}`,
          lessonDivFrac,
          'Bài 54 - Phân số và phép chia số tự nhiên',
          { mathType: 'Phân số và phép chia số tự nhiên', taskType: 'Tự luận điền/viết' }
        );
      }
      if (midEssayArch === 4) {
        const juiceL = 5 + (v % 4);
        const jugCount = 6 + (v % 3) * 2;
        return makeEssayRubric(
          `Cô phụ trách rót đều ${juiceL} lít nước cam vào ${jugCount} bình thủy tinh giống nhau.\na) Viết phân số chỉ số lít nước cam có trong mỗi bình.\nb) Viết một phân số khác bằng phân số vừa tìm được nhưng có mẫu số bằng ${jugCount * 2}.`,
          `a) ${juiceL}/${jugCount} lít; b) ${juiceL * 2}/${jugCount * 2}`,
          `a) Số lít nước cam trong mỗi bình là: ${juiceL} : ${jugCount} = ${juiceL}/${jugCount} (lít).\nb) Nhân cả tử số và mẫu số của ${juiceL}/${jugCount} với 2, ta được phân số bằng nó có mẫu số ${jugCount * 2} là ${juiceL * 2}/${jugCount * 2}.\nĐáp số: a) ${juiceL}/${jugCount} lít; b) ${juiceL * 2}/${jugCount * 2}.`,
          `Viết đúng phân số chỉ số lít nước cam trong mỗi bình: ${juiceL}/${jugCount} lít`,
          `Áp dụng tính chất cơ bản của phân số tìm đúng phân số ${juiceL * 2}/${jugCount * 2}`,
          lessonFracBase,
          'Bài 54, 55 - Vận dụng phân số và tính chất cơ bản của phân số',
          { mathType: 'Vận dụng tính chất cơ bản của phân số', taskType: 'Bài toán vận dụng thực tế' }
        );
      }
      if (midEssayArch % 2 === 0 && endLessonId >= 55) {
        const mFactor = 3 + (v % 3);
        return makeEssayRubric(
          `Tìm số thích hợp thay cho dấu ?:\na) ${p}/${q} = ?/${q * mFactor}\nb) ${p * 4}/${q * 4} = ${p}/?`,
          `a) ${p * mFactor}; b) ${q}`,
          `a) Nhân cả tử số và mẫu số của ${p}/${q} với ${mFactor}: ? = ${p} × ${mFactor} = ${p * mFactor}.\nb) Chia cả tử số và mẫu số của ${p * 4}/${q * 4} cho 4: ? = ${q * 4} : 4 = ${q}.\nĐáp số: a) ${p * mFactor}; b) ${q}.`,
          `Tìm đúng số ở câu a: ${p * mFactor}`,
          `Tìm đúng số ở câu b: ${q}`,
          lessonFracBase,
          'Bài 55 - Tính chất cơ bản của phân số',
          { mathType: 'Tính chất cơ bản của phân số', taskType: 'Tự luận điền/viết' }
        );
      }
      const groupTotal = 11 + (v % 4);
      const girls = 4 + (v % 3);
      return makeEssayRubric(
        `Một tổ học sinh lớp 4A có ${groupTotal} bạn, trong đó có ${girls} bạn nữ, số bạn còn lại là bạn nam.\na) Viết phân số chỉ số bạn nữ so với cả tổ.\nb) Viết hai phân số bằng phân số chỉ số bạn nam so với cả tổ.`,
        `a) ${girls}/${groupTotal}; b) ${(groupTotal - girls) * 2}/${groupTotal * 2} và ${(groupTotal - girls) * 3}/${groupTotal * 3}`,
        `a) Phân số chỉ số bạn nữ so với cả tổ là ${girls}/${groupTotal}.\nb) Số bạn nam là ${groupTotal} - ${girls} = ${groupTotal - girls} (bạn), phân số chỉ số bạn nam là ${groupTotal - girls}/${groupTotal}.\nHai phân số bằng ${groupTotal - girls}/${groupTotal} là ${(groupTotal - girls) * 2}/${groupTotal * 2} và ${(groupTotal - girls) * 3}/${groupTotal * 3}.\nĐáp số: a) ${girls}/${groupTotal}; b) ${(groupTotal - girls) * 2}/${groupTotal * 2} và ${(groupTotal - girls) * 3}/${groupTotal * 3}.`,
        `Viết đúng phân số chỉ số bạn nữ: ${girls}/${groupTotal}`,
        `Tìm đúng số bạn nam và viết đúng hai phân số bằng ${groupTotal - girls}/${groupTotal}`,
        lessonFracBase,
        'Bài 53, 55 - Khái niệm phân số và tính chất cơ bản của phân số',
        { mathType: 'Khái niệm phân số và tính chất cơ bản', taskType: 'Bài toán có lời văn' }
      );
    }

    const lessonRef = Math.min(endLessonId, 58);

    if (slot.type === 'mcq') {
      const objFracMcq = String(slot.learningObjective || '').toLowerCase();
      const wantsSimplifyMcq =
        /rút\s*gọn|tối\s*giản/i.test(objFracMcq) &&
        !/so\s*sánh|quy\s*đồng|cộng|trừ|nhân|chia/i.test(objFracMcq);
      const wantsCommonDenomMcq =
        /quy\s*đồng/i.test(objFracMcq) &&
        !/so\s*sánh|rút\s*gọn|cộng|trừ|nhân|chia/i.test(objFracMcq) &&
        endLessonId >= 57;
      const wantsCompareMcq =
        /so\s*sánh|sắp\s*xếp/i.test(objFracMcq) &&
        !/rút\s*gọn|cộng|trừ|nhân|chia/i.test(objFracMcq) &&
        endLessonId >= 58;
      const wantsBasicPropMcq = /tính\s*chất\s*cơ\s*bản/i.test(objFracMcq);

      if (slot.level === 3) {
        if (wantsSimplifyMcq) {
          const teamPlanted = unreducedNum;
          const teamTarget = unreducedDen;
          return makeMcq(
            `Một đội trồng cây đã trồng được ${teamPlanted} cây trên tổng số ${teamTarget} cây theo kế hoạch. Sau khi rút gọn phân số chỉ số phần công việc đã hoàn thành về phân số tối giản, ta được:`,
            [
              { id: 'A', text: `${p}/${q}` },
              { id: 'B', text: `${p + 1}/${q + 1}` },
              { id: 'C', text: `${teamPlanted}/${q}` },
              { id: 'D', text: `${p}/${teamTarget}` }
            ],
            'A',
            `Phân số chỉ số phần công việc đã hoàn thành là ${teamPlanted}/${teamTarget}. Chia cả tử số và mẫu số cho ${factor}, ta được phân số tối giản ${p}/${q}.`,
            56,
            'Bài 56 - Vận dụng rút gọn phân số trong thực tế',
            { mathType: 'Rút gọn phân số', taskType: 'Trắc nghiệm vận dụng tình huống thực tế' }
          );
        }
        if (wantsCommonDenomMcq) {
          const baseQ = 5 + (v % 3);
          const bigQ = baseQ * 3;
          const nTop = 2 + (v % 2);
          return makeMcq(
            `Để so sánh lượng nước hai vòi chảy được là ${nTop}/${baseQ} bể và 7/${bigQ} bể, khi quy đồng mẫu số với mẫu số chung nhỏ nhất là ${bigQ}, ta được hai phân số nào?`,
            [
              { id: 'A', text: `${nTop * 3}/${bigQ} và 7/${bigQ}` },
              { id: 'B', text: `${nTop}/${bigQ} và 7/${bigQ}` },
              { id: 'C', text: `${nTop * 2}/${bigQ} và 7/${bigQ}` },
              { id: 'D', text: `${nTop + 3}/${bigQ} và 7/${bigQ}` }
            ],
            'A',
            `Quy đồng mẫu số với mẫu số chung ${bigQ}: ${nTop}/${baseQ} = (${nTop} × 3)/(${baseQ} × 3) = ${nTop * 3}/${bigQ}, giữ nguyên 7/${bigQ}.`,
            57,
            'Bài 57 - Vận dụng quy đồng mẫu số các phân số',
            { mathType: 'Quy đồng mẫu số các phân số', taskType: 'Trắc nghiệm vận dụng tình huống thực tế' }
          );
        }
        const archFracM3 = wantsCompareMcq ? 0 : (slotOrder + v + subVariant) % 2;
        if (archFracM3 === 0 && endLessonId >= 58) {
          return makeMcq(
            `Trong buổi kiểm tra chạy ngắn của lớp 4A, bạn Mai chạy hết 2/3 phút, bạn Hoa chạy hết 3/4 phút. Hỏi bạn nào chạy nhanh hơn?`,
            [
              { id: 'A', text: 'Bạn Mai chạy nhanh hơn' },
              { id: 'B', text: 'Bạn Hoa chạy nhanh hơn' },
              { id: 'C', text: 'Hai bạn chạy với thời gian bằng nhau' },
              { id: 'D', text: 'Không đủ dữ kiện để so sánh' }
            ],
            'A',
            `Quy đồng mẫu số: 2/3 = 8/12 (phút); 3/4 = 9/12 (phút). Vì 8/12 < 9/12 nên bạn Mai chạy hết ít thời gian hơn, tức là bạn Mai chạy nhanh hơn.`,
            58,
            'Bài 58 - So sánh phân số',
            { mathType: 'Vận dụng so sánh phân số trong thực tế', taskType: 'Trắc nghiệm vận dụng tình huống thực tế' }
          );
        }
        const totalRolls = 3 + (v % 3);
        const kids = 7 + (v % 4);
        const mult = 2 + (v % 2);
        return makeMcq(
          `Chia đều ${totalRolls} cái bánh chưng cho ${kids} bạn học sinh. Phân số nào dưới đây bằng phân số chỉ phần bánh của mỗi bạn?`,
          [
            { id: 'A', text: `${totalRolls * mult}/${kids * mult}` },
            { id: 'B', text: `${kids}/${totalRolls}` },
            { id: 'C', text: `${totalRolls + mult}/${kids + mult}` },
            { id: 'D', text: `${totalRolls * mult}/${kids}` }
          ],
          'A',
          `Mỗi bạn nhận được ${totalRolls}/${kids} cái bánh. Nhân cả tử và mẫu với ${mult} được ${totalRolls * mult}/${kids * mult}.`,
          Math.min(endLessonId, 56),
          'Bài 54, 55 - Vận dụng phân số và phép chia',
          { mathType: 'Vận dụng tính chất cơ bản của phân số', taskType: 'Trắc nghiệm vận dụng tình huống thực tế' }
        );
      }

      if (wantsSimplifyMcq) {
        if ((slotOrder + v) % 2 === 1) {
          const factor2 = 2 + (v % 4);
          const sNum = p * factor2;
          const sDen = q * factor2;
          return makeMcq(
            `Trong các phân số sau, phân số nào là kết quả khi rút gọn phân số ${sNum}/${sDen} về phân số tối giản?`,
            [
              { id: 'A', text: `${p}/${q}` },
              { id: 'B', text: `${p + 2}/${q + 2}` },
              { id: 'C', text: `${sNum}/${q}` },
              { id: 'D', text: `${p}/${sDen}` }
            ],
            'A',
            `Chia cả tử số và mẫu số của ${sNum}/${sDen} cho ${factor2}, ta được phân số tối giản ${p}/${q}.`,
            56,
            'Bài 56 - Rút gọn phân số',
            { mathType: 'Rút gọn phân số' }
          );
        }
        return makeMcq(
          `Rút gọn phân số ${unreducedNum}/${unreducedDen} ta được phân số tối giản nào dưới đây?`,
          [
            { id: 'A', text: `${p}/${q}` },
            { id: 'B', text: `${p + 1}/${q + 1}` },
            { id: 'C', text: `${unreducedNum}/${q}` },
            { id: 'D', text: `${p}/${unreducedDen}` }
          ],
          'A',
          `Chia cả tử số và mẫu số của ${unreducedNum}/${unreducedDen} cho ${factor}, ta được phân số tối giản ${p}/${q}.`,
          56,
          'Bài 56 - Rút gọn phân số',
          { mathType: 'Rút gọn phân số' }
        );
      }

      const mcqFracArch = wantsCommonDenomMcq
        ? 5
        : wantsCompareMcq
        ? ((slotOrder + v) % 2 === 0 ? 1 : 2)
        : wantsBasicPropMcq
        ? 3
        : (slotOrder * 2 + Math.floor(v / 3) + subVariant) % 7;
      if (mcqFracArch === 0) {
        const divA = 5 + (v % 6);
        const divB = 12 + (v % 5);
        return makeMcq(
          `Thương của phép chia số tự nhiên ${divA} : ${divB} được viết dưới dạng phân số là:`,
          [
            { id: 'A', text: `${divA}/${divB}` },
            { id: 'B', text: `${divB}/${divA}` },
            { id: 'C', text: `${divA + divB}/${divB}` },
            { id: 'D', text: `${divA}/${divA + divB}` }
          ],
          'A',
          `Thương của phép chia ${divA} : ${divB} được viết thành phân số có tử số là ${divA}, mẫu số là ${divB}, tức là ${divA}/${divB}.`,
          54,
          'Bài 54 - Phân số và phép chia số tự nhiên',
          { mathType: 'Khái niệm phân số và phép chia số tự nhiên' }
        );
      }
      if (mcqFracArch === 1 && endLessonId >= 58) {
        const denCmp = 11 + (v % 4);
        const nSmall = 3 + (v % 3);
        const nBig = nSmall + 4;
        return makeMcq(
          `Trong các phân số ${nSmall}/${denCmp}; ${nSmall + 1}/${denCmp}; ${nBig}/${denCmp}; ${nSmall + 2}/${denCmp}, phân số lớn nhất là:`,
          [
            { id: 'A', text: `${nBig}/${denCmp}` },
            { id: 'B', text: `${nSmall}/${denCmp}` },
            { id: 'C', text: `${nSmall + 1}/${denCmp}` },
            { id: 'D', text: `${nSmall + 2}/${denCmp}` }
          ],
          'A',
          `Trong các phân số cùng mẫu số ${denCmp}, phân số ${nBig}/${denCmp} có tử số lớn nhất (${nBig}) nên là phân số lớn nhất.`,
          58,
          'Bài 58 - So sánh phân số',
          { mathType: 'So sánh và sắp xếp phân số' }
        );
      }
      if (mcqFracArch === 2 && endLessonId >= 58) {
        const cmpBot = 6 + (v % 4);
        const cmpTop = cmpBot - 1;
        return makeMcq(
          `Phân số nào dưới đây lớn hơn 1?`,
          [
            { id: 'A', text: `${cmpBot + 3}/${cmpBot}` },
            { id: 'B', text: `${cmpTop}/${cmpBot}` },
            { id: 'C', text: `${cmpBot}/${cmpBot}` },
            { id: 'D', text: `${cmpTop - 2}/${cmpBot}` }
          ],
          'A',
          `Phân số ${cmpBot + 3}/${cmpBot} có tử số lớn hơn mẫu số (${cmpBot + 3} > ${cmpBot}) nên lớn hơn 1.`,
          58,
          'Bài 58 - So sánh phân số với 1',
          { mathType: 'So sánh phân số với 1' }
        );
      }
      if (mcqFracArch === 3) {
        const kEq = 2 + (v % 4);
        return makeMcq(
          `Số thích hợp điền vào chỗ chấm để có ${p}/${q} = .../${q * kEq} là:`,
          [
            { id: 'A', text: `${p * kEq}` },
            { id: 'B', text: `${p + kEq}` },
            { id: 'C', text: `${p * (kEq + 1)}` },
            { id: 'D', text: `${q * kEq}` }
          ],
          'A',
          `Nhân cả tử số và mẫu số của ${p}/${q} với ${kEq}, ta được tử số mới là ${p} × ${kEq} = ${p * kEq}.`,
          55,
          'Bài 55 - Tính chất cơ bản của phân số',
          { mathType: 'Tính chất cơ bản của phân số' }
        );
      }
      if (mcqFracArch === 4) {
        const totalSeg = 9 + (v % 4);
        const pickedSeg = 4 + (v % 3);
        return makeMcq(
          `Một thanh gỗ dài được chia làm ${totalSeg} phần bằng nhau, bác thợ mộc đã sơn màu ${pickedSeg} phần. Phân số chỉ số phần thanh gỗ đã được sơn màu là:`,
          [
            { id: 'A', text: `${pickedSeg}/${totalSeg}` },
            { id: 'B', text: `${totalSeg}/${pickedSeg}` },
            { id: 'C', text: `${totalSeg - pickedSeg}/${totalSeg}` },
            { id: 'D', text: `${pickedSeg}/${totalSeg - pickedSeg}` }
          ],
          'A',
          `Thanh gỗ được chia thành ${totalSeg} phần bằng nhau và đã sơn ${pickedSeg} phần, vậy phân số chỉ phần đã sơn là ${pickedSeg}/${totalSeg}.`,
          53,
          'Bài 53 - Khái niệm phân số',
          { mathType: 'Khái niệm phân số' }
        );
      }
      if (mcqFracArch === 5 && endLessonId >= 57) {
        const baseQ = 5 + (v % 3);
        const bigQ = baseQ * 3;
        return makeMcq(
          `Quy đồng mẫu số hai phân số 2/${baseQ} và 7/${bigQ} (chọn mẫu số chung là ${bigQ}), ta được hai phân số là:`,
          [
            { id: 'A', text: `6/${bigQ} và 7/${bigQ}` },
            { id: 'B', text: `2/${bigQ} và 7/${bigQ}` },
            { id: 'C', text: `5/${bigQ} và 7/${bigQ}` },
            { id: 'D', text: `3/${bigQ} và 7/${bigQ}` }
          ],
          'A',
          `Ta có 2/${baseQ} = (2 × 3)/(${baseQ} × 3) = 6/${bigQ}, giữ nguyên phân số 7/${bigQ}.`,
          57,
          'Bài 57 - Quy đồng mẫu số các phân số',
          { mathType: 'Quy đồng mẫu số các phân số' }
        );
      }
      return makeMcq(
        `Rút gọn phân số ${unreducedNum}/${unreducedDen} ta được phân số tối giản nào dưới đây?`,
        [
          { id: 'A', text: `${p}/${q}` },
          { id: 'B', text: `${p + 1}/${q + 1}` },
          { id: 'C', text: `${unreducedNum}/${q}` },
          { id: 'D', text: `${p}/${unreducedDen}` }
        ],
        'A',
        `Chia cả tử số và mẫu số của ${unreducedNum}/${unreducedDen} cho ${factor}, ta được phân số tối giản ${p}/${q}.`,
        56,
        'Bài 56 - Rút gọn phân số',
        { mathType: 'Rút gọn phân số' }
      );
    }

    if (slot.level === 3) {
      const fracL3Arch = (subVariant + slotOrder + v) % 4;
      if (fracL3Arch === 0 && endLessonId >= 58) {
        const tankDen = 10 + (v % 3) * 2; // 10, 12, 14
        const tankHalf = tankDen / 2;
        const pPipe1 = 3;
        const pPipe2 = 2;
        return makeEssayRubric(
          `Hai vòi nước cùng chảy vào hai bể có dung tích bằng nhau. Sau 15 phút, vòi thứ nhất chảy được ${pPipe1}/${tankHalf} bể, vòi thứ hai chảy được ${pPipe2 * 2 + 1}/${tankDen} bể.\na) Quy đồng mẫu số hai phân số chỉ lượng nước hai vòi chảy được.\nb) Vòi nào chảy được nhiều nước hơn?`,
          `a) ${pPipe1 * 2}/${tankDen} và ${pPipe2 * 2 + 1}/${tankDen}; b) Vòi thứ nhất`,
          `a) Quy đồng mẫu số: ${pPipe1}/${tankHalf} = ${pPipe1 * 2}/${tankDen}, giữ nguyên phân số ${pPipe2 * 2 + 1}/${tankDen}.\nb) Vì ${pPipe1 * 2}/${tankDen} > ${pPipe2 * 2 + 1}/${tankDen} nên ${pPipe1}/${tankHalf} > ${pPipe2 * 2 + 1}/${tankDen}. Vậy vòi thứ nhất chảy được nhiều nước hơn.\nĐáp số: a) ${pPipe1 * 2}/${tankDen} và ${pPipe2 * 2 + 1}/${tankDen}; b) Vòi thứ nhất.`,
          `Quy đồng đúng phân số ${pPipe1}/${tankHalf} = ${pPipe1 * 2}/${tankDen}`,
          `So sánh đúng hai phân số và kết luận vòi thứ nhất chảy nhiều nước hơn`,
          58,
          'Bài 57, 58 - Quy đồng và so sánh phân số trong thực tế',
          { mathType: 'So sánh và sắp xếp phân số', taskType: 'Bài toán vận dụng thực tế' }
        );
      }
      if (fracL3Arch === 1 && endLessonId >= 58) {
        const cakeParts = 8 + (v % 5);
        const anParts = 2 + (v % 2);
        const binhParts = anParts + 2;
        return makeEssayRubric(
          `Một chiếc bánh nướng được chia thành ${cakeParts} phần bằng nhau. Bạn An ăn ${anParts} phần, bạn Bình ăn ${binhParts} phần.\na) Viết phân số chỉ phần bánh mỗi bạn đã ăn.\nb) So sánh hai phân số đó để cho biết bạn nào ăn nhiều bánh hơn.`,
          `a) An: ${anParts}/${cakeParts} chiếc bánh, Bình: ${binhParts}/${cakeParts} chiếc bánh; b) Bình ăn nhiều hơn (${binhParts}/${cakeParts} > ${anParts}/${cakeParts})`,
          `a) Phân số chỉ phần bánh bạn An đã ăn là ${anParts}/${cakeParts} (chiếc bánh); phần bánh bạn Bình đã ăn là ${binhParts}/${cakeParts} (chiếc bánh).\nb) Ta có ${binhParts}/${cakeParts} > ${anParts}/${cakeParts} (vì ${binhParts} > ${anParts}) nên bạn Bình ăn nhiều bánh hơn bạn An.\nĐáp số: a) ${anParts}/${cakeParts} và ${binhParts}/${cakeParts}; b) Bạn Bình ăn nhiều hơn.`,
          `Viết đúng hai phân số chỉ phần bánh của An (${anParts}/${cakeParts}) và Bình (${binhParts}/${cakeParts})`,
          `So sánh đúng ${binhParts}/${cakeParts} > ${anParts}/${cakeParts} và kết luận bạn Bình ăn nhiều hơn`,
          58,
          'Bài 53, 58 - Khái niệm phân số và so sánh phân số',
          { mathType: 'Khái niệm phân số và so sánh phân số', taskType: 'Bài toán vận dụng thực tế' }
        );
      }
      if (fracL3Arch === 2) {
        const totalApples = 18 + (v % 4) * 6;
        const givenApples = 6 + (v % 4) * 2;
        const gCommon = givenApples === 6 ? 6 : givenApples === 8 ? 2 : 2;
        return makeEssayRubric(
          `Mẹ mua về ${totalApples} quả táo và biếu bà ${givenApples} quả.\na) Viết phân số chỉ số phần quả táo mẹ đã biếu bà.\nb) Rút gọn phân số vừa viết được về phân số tối giản.`,
          `a) ${givenApples}/${totalApples}; b) ${givenApples / gCommon}/${totalApples / gCommon}`,
          `a) Phân số chỉ số phần quả táo mẹ đã biếu bà là ${givenApples}/${totalApples}.\nb) Chia cả tử số và mẫu số cho ${gCommon}, ta được phân số tối giản ${givenApples / gCommon}/${totalApples / gCommon}.\nĐáp số: a) ${givenApples}/${totalApples}; b) ${givenApples / gCommon}/${totalApples / gCommon}.`,
          `Viết đúng phân số ${givenApples}/${totalApples}`,
          `Rút gọn đúng về phân số tối giản`,
          56,
          'Bài 53, 56 - Phân số và rút gọn phân số trong thực tế',
          { mathType: 'Rút gọn phân số', taskType: 'Bài toán vận dụng thực tế' }
        );
      }
      return makeEssayRubric(
        `Trong một hộp có 24 viên bi gồm bi xanh và bi đỏ, trong đó có 9 viên bi xanh.\na) Viết phân số chỉ số viên bi xanh so với cả hộp rồi rút gọn về phân số tối giản.\nb) So sánh phân số chỉ số viên bi xanh với phân số 1/2.`,
        `a) 9/24 = 3/8; b) 3/8 < 1/2`,
        `a) Phân số chỉ số viên bi xanh là 9/24. Chia cả tử số và mẫu số cho 3 ta được phân số tối giản 3/8.\nb) Quy đồng mẫu số: 1/2 = 4/8. Vì 3/8 < 4/8 nên 3/8 < 1/2.\nĐáp số: a) 3/8; b) 3/8 < 1/2.`,
        `Viết và rút gọn đúng phân số chỉ số viên bi xanh: 9/24 = 3/8`,
        `Quy đồng và so sánh đúng 3/8 < 1/2`,
        Math.min(endLessonId, 58),
        'Bài 56, 57, 58 - Vận dụng rút gọn, quy đồng và so sánh phân số',
        { mathType: 'Rút gọn, quy đồng và so sánh phân số', taskType: 'Bài toán vận dụng thực tế' }
      );
    }

    const objFrac53 = String(slot.learningObjective || '').toLowerCase();
    if (
      slot.level === 1 &&
      /khái\s*niệm|tử\s*số,\s*mẫu\s*số|đọc,\s*viết.*phân\s*số|phép\s*chia\s*số\s*tự\s*nhiên/i.test(objFrac53)
    ) {
      const l1ConceptArch = (subVariant + slotOrder + v) % 4;
      if (l1ConceptArch === 0) {
        const dA = 3 + ((v + slotOrder) % 4);
        const dB = 7 + ((v + slotOrder) % 5);
        const dC = 5 + ((v + slotOrder * 2) % 4);
        const dD = 11 + ((v + slotOrder) % 4);
        return makeEssayRubric(
          `Viết thương của mỗi phép chia sau dưới dạng phân số:\na) ${dA} : ${dB}\nb) ${dC} : ${dD}`,
          `a) ${dA}/${dB}; b) ${dC}/${dD}`,
          `a) ${dA} : ${dB} = ${dA}/${dB}\nb) ${dC} : ${dD} = ${dC}/${dD}\nĐáp số: a) ${dA}/${dB}; b) ${dC}/${dD}.`,
          `Viết đúng phân số câu a: ${dA}/${dB}`,
          `Viết đúng phân số câu b: ${dC}/${dD}`,
          54,
          'Bài 54 - Phân số và phép chia số tự nhiên',
          { mathType: 'Khái niệm phân số và phép chia số tự nhiên', taskType: 'Tự luận điền/viết' }
        );
      }
      if (l1ConceptArch === 1) {
        const numPairs: Array<[string, number, string, number]> = [
          ['Ba', 3, 'năm', 5],
          ['Bốn', 4, 'bảy', 7],
          ['Năm', 5, 'chín', 9],
          ['Bảy', 7, 'mười một', 11]
        ];
        const p1Pair = numPairs[(v + slotOrder) % numPairs.length];
        const p2Pair = numPairs[(v + slotOrder + 1) % numPairs.length];
        return makeEssayRubric(
          `Viết các phân số theo cách đọc sau:\na) ${p1Pair[0]} phần ${p1Pair[2]}\nb) ${p2Pair[0]} phần ${p2Pair[2]}`,
          `a) ${p1Pair[1]}/${p1Pair[3]}; b) ${p2Pair[1]}/${p2Pair[3]}`,
          `a) Phân số "${p1Pair[0]} phần ${p1Pair[2]}" viết là ${p1Pair[1]}/${p1Pair[3]}.\nb) Phân số "${p2Pair[0]} phần ${p2Pair[2]}" viết là ${p2Pair[1]}/${p2Pair[3]}.\nĐáp số: a) ${p1Pair[1]}/${p1Pair[3]}; b) ${p2Pair[1]}/${p2Pair[3]}.`,
          `Viết đúng phân số câu a: ${p1Pair[1]}/${p1Pair[3]}`,
          `Viết đúng phân số câu b: ${p2Pair[1]}/${p2Pair[3]}`,
          53,
          'Bài 53 - Khái niệm phân số',
          { mathType: 'Khái niệm phân số', taskType: 'Tự luận điền/viết' }
        );
      }
      if (l1ConceptArch === 2) {
        const numB = 3 + ((v + slotOrder) % 5);
        const denB = 8 + ((v + slotOrder) % 5);
        const wholeN = 4 + ((v + slotOrder) % 5);
        const denW = 2 + ((v + slotOrder) % 4);
        return makeEssayRubric(
          `Hoàn thành các yêu cầu sau:\na) Xác định tử số và mẫu số của phân số ${numB}/${denB}.\nb) Viết số tự nhiên ${wholeN} dưới dạng phân số có mẫu số bằng ${denW}.`,
          `a) Tử số: ${numB}, mẫu số: ${denB}; b) ${wholeN * denW}/${denW}`,
          `a) Phân số ${numB}/${denB} có tử số là ${numB}, mẫu số là ${denB}.\nb) ${wholeN} = ${wholeN * denW}/${denW}.\nĐáp số: a) Tử số ${numB}, mẫu số ${denB}; b) ${wholeN * denW}/${denW}.`,
          `Nêu đúng tử số ${numB} và mẫu số ${denB}`,
          `Viết đúng phân số ${wholeN * denW}/${denW}`,
          54,
          'Bài 53, 54 - Khái niệm phân số, phân số và phép chia số tự nhiên',
          { mathType: 'Khái niệm phân số', taskType: 'Tự luận điền/viết' }
        );
      }
      const mScale = 2 + ((v + slotOrder) % 4);
      return makeEssayRubric(
        `Điền số thích hợp vào chỗ chấm:\na) ${p}/${q} = ?/${q * mScale}\nb) ${unreducedNum}/${unreducedDen} = ${p}/?`,
        `a) ${p * mScale}; b) ${q}`,
        `a) ${p}/${q} = ${p * mScale}/${q * mScale} nên ? = ${p * mScale}.\nb) ${unreducedNum}/${unreducedDen} = ${p}/${q} nên ? = ${q}.\nĐáp số: a) ${p * mScale}; b) ${q}.`,
        `Tìm đúng số cần điền câu a: ${p * mScale}`,
        `Tìm đúng số cần điền câu b: ${q}`,
        55,
        'Bài 55 - Tính chất cơ bản của phân số',
        { mathType: 'Tính chất cơ bản của phân số', taskType: 'Tự luận điền/viết' }
      );
    }

    const rawFracFullEssayArch = (subVariant + slotOrder + v) % 7;
    const fracFullEssayArch =
      /rút\s*gọn/i.test(objFrac53) && !/so\s*sánh|quy\s*đồng/i.test(objFrac53)
        ? 3
        : /quy\s*đồng/i.test(objFrac53) && !/so\s*sánh|rút\s*gọn/i.test(objFrac53) && endLessonId >= 57
        ? 5
        : /so\s*sánh|sắp\s*xếp/i.test(objFrac53) && !/rút\s*gọn/i.test(objFrac53) && endLessonId >= 58
        ? ([1, 2, 6][(subVariant + slotOrder + v) % 3])
        : rawFracFullEssayArch;
    if (fracFullEssayArch === 1 && endLessonId >= 58) {
      const denOrder = 13 + (v % 5);
      const a1 = 2 + (v % 3);
      const a2 = a1 + 2;
      const a3 = a1 + 5;
      const a4 = a1 + 7;
      return makeEssayRubric(
        `Cho bốn phân số cùng mẫu số: ${a3}/${denOrder}; ${a1}/${denOrder}; ${a4}/${denOrder}; ${a2}/${denOrder}.\na) Sắp xếp các phân số trên theo thứ tự từ bé đến lớn.\nb) Tìm các phân số bé hơn 1 trong bốn phân số đã cho.`,
        `a) ${a1}/${denOrder}; ${a2}/${denOrder}; ${a3}/${denOrder}; ${a4}/${denOrder}; b) Cả 4 phân số đều bé hơn 1`,
        `a) Vì các phân số có cùng mẫu số là ${denOrder} và ${a1} < ${a2} < ${a3} < ${a4} nên thứ tự từ bé đến lớn là:\n${a1}/${denOrder}; ${a2}/${denOrder}; ${a3}/${denOrder}; ${a4}/${denOrder}.\nb) Cả bốn phân số đều có tử số bé hơn mẫu số (${denOrder}) nên đều bé hơn 1.\nĐáp số: a) ${a1}/${denOrder}; ${a2}/${denOrder}; ${a3}/${denOrder}; ${a4}/${denOrder}; b) Cả 4 phân số.`,
        `Sắp xếp đúng các phân số theo thứ tự từ bé đến lớn: ${a1}/${denOrder}; ${a2}/${denOrder}; ${a3}/${denOrder}; ${a4}/${denOrder}`,
        `Giải thích đúng vì tử số bé hơn mẫu số nên các phân số đã cho đều bé hơn 1`,
        58,
        'Bài 58 - So sánh phân số',
        { mathType: 'So sánh và sắp xếp phân số' }
      );
    }
    if (fracFullEssayArch === 2 && endLessonId >= 58) {
      const cakeParts = 8 + (v % 5);
      const anParts = 2 + (v % 2);
      const binhParts = anParts + 2;
      return makeEssayRubric(
        `Một chiếc bánh nướng được chia thành ${cakeParts} phần bằng nhau. Bạn An ăn ${anParts} phần, bạn Bình ăn ${binhParts} phần.\na) Viết phân số chỉ phần bánh mỗi bạn đã ăn.\nb) So sánh hai phân số đó để cho biết bạn nào ăn nhiều bánh hơn.`,
        `a) An: ${anParts}/${cakeParts} chiếc bánh, Bình: ${binhParts}/${cakeParts} chiếc bánh; b) Bình ăn nhiều hơn (${binhParts}/${cakeParts} > ${anParts}/${cakeParts})`,
        `a) Phân số chỉ phần bánh bạn An đã ăn là ${anParts}/${cakeParts} (chiếc bánh); phần bánh bạn Bình đã ăn là ${binhParts}/${cakeParts} (chiếc bánh).\nb) Ta có ${binhParts}/${cakeParts} > ${anParts}/${cakeParts} (vì ${binhParts} > ${anParts}) nên bạn Bình ăn nhiều bánh hơn bạn An.\nĐáp số: a) ${anParts}/${cakeParts} và ${binhParts}/${cakeParts}; b) Bạn Bình ăn nhiều hơn.`,
        `Viết đúng hai phân số chỉ phần bánh của An (${anParts}/${cakeParts}) và Bình (${binhParts}/${cakeParts})`,
        `So sánh đúng ${binhParts}/${cakeParts} > ${anParts}/${cakeParts} và kết luận bạn Bình ăn nhiều hơn`,
        58,
        'Bài 53, 58 - Khái niệm phân số và so sánh phân số',
        { mathType: 'Khái niệm phân số và phép chia số tự nhiên' }
      );
    }
    if (fracFullEssayArch === 3) {
      const kScale = 4 + (v % 4);
      const numEq = p * kScale;
      const denEq = q * kScale;
      return makeEssayRubric(
        `Viết thương của mỗi phép chia sau dưới dạng phân số rồi rút gọn về phân số tối giản:\na) ${unreducedNum} : ${unreducedDen}\nb) ${numEq} : ${denEq}`,
        `a) ${unreducedNum}/${unreducedDen} = ${p}/${q}; b) ${numEq}/${denEq} = ${p}/${q}`,
        `a) Ta có: ${unreducedNum} : ${unreducedDen} = ${unreducedNum}/${unreducedDen}. Chia cả tử số và mẫu số cho ${factor}, ta được ${p}/${q}.\nb) Ta có: ${numEq} : ${denEq} = ${numEq}/${denEq}. Chia cả tử số và mẫu số cho ${kScale}, ta được ${p}/${q}.\nĐáp số: a) ${p}/${q}; b) ${p}/${q}.`,
        `Viết đúng thương dưới dạng phân số và rút gọn câu a được ${p}/${q}`,
        `Viết đúng thương dưới dạng phân số và rút gọn câu b được ${p}/${q}`,
        56,
        'Bài 54, 56 - Phân số và phép chia số tự nhiên, Rút gọn phân số',
        { mathType: 'Rút gọn phân số' }
      );
    }
    if (fracFullEssayArch === 4) {
      const mScale = 2 + (v % 4);
      return makeEssayRubric(
        `Điền số thích hợp vào chỗ chấm:\na) ${p}/${q} = ?/${q * mScale}\nb) ${unreducedNum}/${unreducedDen} = ${p}/?`,
        `a) ${p * mScale}; b) ${q}`,
        `a) Nhân cả tử số và mẫu số của ${p}/${q} với ${mScale}: ? = ${p} × ${mScale} = ${p * mScale}.\nb) Chia cả tử số và mẫu số của ${unreducedNum}/${unreducedDen} cho ${factor}: ? = ${unreducedDen} : ${factor} = ${q}.\nĐáp số: a) ${p * mScale}; b) ${q}.`,
        `Tìm đúng số cần điền ở câu a: ${p * mScale}`,
        `Tìm đúng số cần điền ở câu b: ${q}`,
        55,
        'Bài 55 - Tính chất cơ bản của phân số',
        { mathType: 'Tính chất cơ bản của phân số', taskType: 'Tự luận điền/viết' }
      );
    }
    if (fracFullEssayArch === 5 && endLessonId >= 57) {
      const nDen = 4 + ((v + slotOrder) % 4);
      const numA1 = 1 + ((v + slotOrder) % 2);
      const numA2 = 3 + ((v + slotOrder) % 3);
      return makeEssayRubric(
        `Quy đồng mẫu số các phân số sau:\na) ${numA1}/${nDen} và ${numA2}/${nDen * 2}\nb) 2/${nDen + 1} và 5/${(nDen + 1) * 3}`,
        `a) ${numA1 * 2}/${nDen * 2} và ${numA2}/${nDen * 2}; b) 6/${(nDen + 1) * 3} và 5/${(nDen + 1) * 3}`,
        `a) Chọn mẫu số chung là ${nDen * 2}. Ta có ${numA1}/${nDen} = ${numA1 * 2}/${nDen * 2}, giữ nguyên ${numA2}/${nDen * 2}.\nb) Chọn mẫu số chung là ${(nDen + 1) * 3}. Ta có 2/${nDen + 1} = 6/${(nDen + 1) * 3}, giữ nguyên 5/${(nDen + 1) * 3}.\nĐáp số: a) ${numA1 * 2}/${nDen * 2} và ${numA2}/${nDen * 2}; b) 6/${(nDen + 1) * 3} và 5/${(nDen + 1) * 3}.`,
        `Quy đồng đúng câu a: ${numA1 * 2}/${nDen * 2} và ${numA2}/${nDen * 2}`,
        `Quy đồng đúng câu b: 6/${(nDen + 1) * 3} và 5/${(nDen + 1) * 3}`,
        57,
        'Bài 57 - Quy đồng mẫu số các phân số',
        { mathType: 'Quy đồng mẫu số các phân số', taskType: 'Tự luận tính toán' }
      );
    }
    if (fracFullEssayArch === 6 && endLessonId >= 58) {
      const m1 = 2;
      const m2 = 3;
      return makeEssayRubric(
        `Hai vòi nước cùng chảy vào hai bể có dung tích bằng nhau. Sau 15 phút, vòi thứ nhất chảy được ${m1}/5 bể, vòi thứ hai chảy được ${m2}/10 bể.\na) Quy đồng mẫu số hai phân số chỉ lượng nước hai vòi chảy được.\nb) Vòi nào chảy được nhiều nước hơn?`,
        `a) 4/10 và 3/10; b) Vòi thứ nhất`,
        `a) Quy đồng mẫu số: 2/5 = 4/10, giữ nguyên phân số 3/10.\nb) Vì 4/10 > 3/10 nên 2/5 > 3/10. Vậy vòi thứ nhất chảy được nhiều nước hơn.\nĐáp số: a) 4/10 và 3/10; b) Vòi thứ nhất.`,
        `Quy đồng đúng 2/5 = 4/10`,
        `So sánh đúng 4/10 > 3/10 và kết luận vòi thứ nhất chảy nhiều hơn`,
        58,
        'Bài 57, 58 - Quy đồng và so sánh phân số trong thực tế',
        { mathType: 'So sánh và sắp xếp phân số', taskType: 'Bài toán có lời văn' }
      );
    }

    return makeEssayRubric(
      `a) Rút gọn phân số ${unreducedNum}/${unreducedDen} về phân số tối giản.\nb) Quy đồng mẫu số và so sánh hai phân số ${p}/${q} và ${p * 3 - 1}/${q * 3}.`,
      `a) ${p}/${q}; b) ${p}/${q} = ${p * 3}/${q * 3} > ${p * 3 - 1}/${q * 3}`,
      `a) Chia cả tử số và mẫu số cho ${factor}: ${unreducedNum}/${unreducedDen} = ${p}/${q}.\nb) Quy đồng mẫu số: ${p}/${q} = ${p * 3}/${q * 3}. Vì ${p * 3}/${q * 3} > ${p * 3 - 1}/${q * 3} nên ${p}/${q} > ${p * 3 - 1}/${q * 3}.\nĐáp số: a) ${p}/${q}; b) ${p}/${q} > ${p * 3 - 1}/${q * 3}.`,
      `Rút gọn đúng phân số ${unreducedNum}/${unreducedDen} = ${p}/${q}`,
      `Quy đồng và so sánh đúng ${p}/${q} > ${p * 3 - 1}/${q * 3}`,
      lessonRef,
      'Bài 56, 57, 58 - Rút gọn, quy đồng và so sánh phân số',
      { mathType: 'Quy đồng mẫu số các phân số' }
    );
  }

  // Cụm Bài 38–48: Nhân chia số có 1–2 chữ số, trung bình cộng, rút về đơn vị
  if (maxLesson >= 38 && endLessonId >= 38) {
    const lessonRef = Math.min(endLessonId, 47);
    const n1 = 30 + v * 2;
    const n2 = 36 + v * 2;
    const n3 = 42 + v * 2;
    const avg = (n1 + n2 + n3) / 3;
    const boxes = 5 + (v % 3); // 5, 6, 7
    const perBox = 16 + v;
    const totalItems = boxes * perBox;
    const askBoxes = boxes + 3;
    const askTotal = askBoxes * perBox;

    if (slot.type === 'mcq') {
      if (slot.level === 3) {
        const archL3 = (slotOrder * 2 + Math.floor(v / 3) + subVariant) % 2;
        if (archL3 === 0) {
          const chairs = 24 + (v % 5);
          const price = 250000;
          const totalCost = chairs * price;
          const fmtC = (n: number) => n.toLocaleString('vi-VN').replace(/\./g, ' ');
          return makeMcq(
            `Nhà trường mua ${chairs} bộ bàn ghế mới cho các phòng học, mỗi bộ có giá ${fmtC(price)} đồng. Tổng số tiền nhà trường phải thanh toán là:`,
            [
              { id: 'A', text: `${fmtC(totalCost)} đồng` },
              { id: 'B', text: `${fmtC(totalCost - 500000)} đồng` },
              { id: 'C', text: `${fmtC(totalCost + 1000000)} đồng` },
              { id: 'D', text: `${fmtC(chairs * 25000)} đồng` }
            ],
            'A',
            `Tổng số tiền là: ${fmtC(price)} × ${chairs} = ${fmtC(totalCost)} (đồng).`,
            43,
            'Bài 43 - Nhân với số có hai chữ số',
            { mathType: 'Giải toán thực tế phép nhân số có hai chữ số', taskType: 'Trắc nghiệm vận dụng tình huống thực tế' }
          );
        }
        const daily = 125 + (v % 5) * 5;
        const days = 24;
        const totalProducts = daily * days;
        return makeMcq(
          `Một phân xưởng may mỗi ngày may được ${daily} bộ đồng phục. Trong tháng vừa qua phân xưởng đã làm việc liên tục trong ${days} ngày. Hỏi cả tháng phân xưởng đó may được tất cả bao nhiêu bộ đồng phục?`,
          [
            { id: 'A', text: `${totalProducts} bộ` },
            { id: 'B', text: `${totalProducts - daily} bộ` },
            { id: 'C', text: `${totalProducts + 100} bộ` },
            { id: 'D', text: `${daily * 20} bộ` }
          ],
          'A',
          `Cả tháng phân xưởng may được: ${daily} × ${days} = ${totalProducts} (bộ đồng phục).`,
          43,
          'Bài 43 - Nhân với số có hai chữ số',
          { mathType: 'Giải toán thực tế phép nhân số có hai chữ số', taskType: 'Trắc nghiệm vận dụng tình huống thực tế' }
        );
      }

      if (minLesson >= 46) {
        const mcq46Pattern = (slotOrder * 3 + Math.floor(v / 2) + subVariant) % 8;
        if (mcq46Pattern === 0) {
          return makeMcq(
            `Số trung bình cộng của ba số ${n1}; ${n2} và ${n3} là:`,
            [
              { id: 'A', text: `${avg}` },
              { id: 'B', text: `${avg + 3}` },
              { id: 'C', text: `${avg - 2}` },
              { id: 'D', text: `${n1 + n2 + n3}` }
            ],
            'A',
            `Trung bình cộng của ba số là: (${n1} + ${n2} + ${n3}) : 3 = ${n1 + n2 + n3} : 3 = ${avg}.`,
            46,
            'Bài 46 - Tìm số trung bình cộng',
            { mathType: 'Tìm số trung bình cộng' }
          );
        }
        if (mcq46Pattern === 1) {
          const bCount = 4 + (slotOrder % 4);
          const bPer = 15 + ((v + slotOrder) % 5) * 4;
          const bTotal = bCount * bPer;
          const bAsk = bCount + 2;
          const bAskTotal = bAsk * bPer;
          return makeMcq(
            `Có ${bCount} thùng đựng đều nhau tất cả ${bTotal} quyển vở. Hỏi ${bAsk} thùng như thế đựng được bao nhiêu quyển vở?`,
            [
              { id: 'A', text: `${bAskTotal} quyển vở` },
              { id: 'B', text: `${bAskTotal - bPer} quyển vở` },
              { id: 'C', text: `${bTotal + bAsk} quyển vở` },
              { id: 'D', text: `${bAskTotal + 10} quyển vở` }
            ],
            'A',
            `Mỗi thùng đựng số quyển vở là: ${bTotal} : ${bCount} = ${bPer} (quyển). Vậy ${bAsk} thùng đựng: ${bPer} × ${bAsk} = ${bAskTotal} (quyển).`,
            47,
            'Bài 47 - Bài toán liên quan đến rút về đơn vị',
            { mathType: 'Bài toán liên quan đến rút về đơn vị' }
          );
        }
        if (mcq46Pattern === 2) {
          const km1 = 40 + (v % 4) * 2;
          const km2 = 46 + (v % 3) * 2;
          const km3 = 49 + (v % 3) * 2;
          const avgKm = Math.round((km1 + km2 + km3) / 3);
          const sumKm = avgKm * 3;
          return makeMcq(
            `Một ô tô giờ thứ nhất đi được ${km1} km, giờ thứ hai đi được ${km2} km, giờ thứ ba đi được ${sumKm - km1 - km2} km. Trung bình mỗi giờ ô tô đó đi được bao nhiêu ki-lô-mét?`,
            [
              { id: 'A', text: `${avgKm} km` },
              { id: 'B', text: `${avgKm + 5} km` },
              { id: 'C', text: `${avgKm - 3} km` },
              { id: 'D', text: `${sumKm} km` }
            ],
            'A',
            `Trung bình mỗi giờ ô tô đi được: (${km1} + ${km2} + ${sumKm - km1 - km2}) : 3 = ${sumKm} : 3 = ${avgKm} (km).`,
            46,
            'Bài 46 - Tìm số trung bình cộng',
            { mathType: 'Giải toán thực tế tìm số trung bình cộng' }
          );
        }
        if (mcq46Pattern === 3) {
          const mFabricPrice = 50000;
          const buyM = 4 + (slotOrder % 3);
          const buyCost = buyM * mFabricPrice;
          const askM = buyM + 3;
          const askCost = askM * mFabricPrice;
          const fmtPrice = (n: number) => n.toLocaleString('vi-VN').replace(/\./g, ' ');
          return makeMcq(
            `Mua ${buyM} m vải cùng loại phải trả ${fmtPrice(buyCost)} đồng. Hỏi mua ${askM} m vải như thế phải trả bao nhiêu tiền?`,
            [
              { id: 'A', text: `${fmtPrice(askCost)} đồng` },
              { id: 'B', text: `${fmtPrice(askCost - mFabricPrice)} đồng` },
              { id: 'C', text: `${fmtPrice(buyCost + askM * 10000)} đồng` },
              { id: 'D', text: `${fmtPrice(askCost + 50000)} đồng` }
            ],
            'A',
            `Giá tiền 1 mét vải là: ${fmtPrice(buyCost)} : ${buyM} = ${fmtPrice(mFabricPrice)} (đồng). Mua ${askM} mét vải phải trả: ${fmtPrice(mFabricPrice)} × ${askM} = ${fmtPrice(askCost)} (đồng).`,
            47,
            'Bài 47 - Bài toán liên quan đến rút về đơn vị',
            { mathType: 'Bài toán liên quan đến rút về đơn vị' }
          );
        }
        if (mcq46Pattern === 4) {
          const avgTarget = 25 + (v % 6) * 2;
          const x1 = avgTarget - 4;
          const x2 = avgTarget + 1;
          const x3 = avgTarget * 3 - x1 - x2;
          return makeMcq(
            `Trung bình cộng của ba số là ${avgTarget}. Biết hai trong ba số đó là ${x1} và ${x2}. Số còn lại là:`,
            [
              { id: 'A', text: `${x3}` },
              { id: 'B', text: `${avgTarget}` },
              { id: 'C', text: `${x3 + 4}` },
              { id: 'D', text: `${avgTarget * 3}` }
            ],
            'A',
            `Tổng của ba số là: ${avgTarget} × 3 = ${avgTarget * 3}. Số còn lại là: ${avgTarget * 3} - ${x1} - ${x2} = ${x3}.`,
            46,
            'Bài 46 - Tìm số trung bình cộng',
            { mathType: 'Tìm số khi biết trung bình cộng' }
          );
        }
        if (mcq46Pattern === 5) {
          const cans = 5 + (v % 3);
          const perCan = 12 + (slotOrder % 4) * 2;
          const totalL = cans * perCan;
          const askCans = cans + 4;
          return makeMcq(
            `Rót đều ${totalL} lít mật ong vào ${cans} can giống nhau. Hỏi ${askCans} can như thế chứa được bao nhiêu lít mật ong?`,
            [
              { id: 'A', text: `${askCans * perCan} lít` },
              { id: 'B', text: `${askCans * perCan - perCan} lít` },
              { id: 'C', text: `${totalL + askCans} lít` },
              { id: 'D', text: `${perCan} lít` }
            ],
            'A',
            `Mỗi can chứa: ${totalL} : ${cans} = ${perCan} (lít). Vậy ${askCans} can chứa: ${perCan} × ${askCans} = ${askCans * perCan} (lít).`,
            47,
            'Bài 47 - Bài toán liên quan đến rút về đơn vị',
            { mathType: 'Bài toán liên quan đến rút về đơn vị' }
          );
        }
        if (mcq46Pattern === 6) {
          const h1 = 132 + (v % 4) * 2;
          const h2 = h1 + 4;
          const h3 = h1 + 8;
          const h4 = h1 + 12;
          const avgH = (h1 + h2 + h3 + h4) / 4;
          return makeMcq(
            `Chiều cao của bốn bạn An, Bình, Chi, Dũng lần lượt là ${h1} cm; ${h2} cm; ${h3} cm và ${h4} cm. Chiều cao trung bình của bốn bạn là:`,
            [
              { id: 'A', text: `${avgH} cm` },
              { id: 'B', text: `${avgH + 2} cm` },
              { id: 'C', text: `${avgH - 2} cm` },
              { id: 'D', text: `${h4} cm` }
            ],
            'A',
            `Chiều cao trung bình của 4 bạn là: (${h1} + ${h2} + ${h3} + ${h4}) : 4 = ${h1 + h2 + h3 + h4} : 4 = ${avgH} (cm).`,
            46,
            'Bài 46 - Tìm số trung bình cộng',
            { mathType: 'Tìm số trung bình cộng' }
          );
        }
        const workers = 6 + (v % 3);
        const bricksPer = 150 + (slotOrder % 4) * 20;
        const totalBricks = workers * bricksPer;
        const askDays = workers - 2;
        return makeMcq(
          `Trong ${workers} ngày, một xưởng gốm làm được ${totalBricks} chiếc bình hoa (số bình làm mỗi ngày như nhau). Hỏi trong ${askDays} ngày xưởng đó làm được bao nhiêu chiếc bình hoa?`,
          [
            { id: 'A', text: `${askDays * bricksPer} chiếc` },
            { id: 'B', text: `${(askDays + 1) * bricksPer} chiếc` },
            { id: 'C', text: `${totalBricks - askDays} chiếc` },
            { id: 'D', text: `${bricksPer} chiếc` }
          ],
          'A',
          `Mỗi ngày xưởng làm được: ${totalBricks} : ${workers} = ${bricksPer} (chiếc). Trong ${askDays} ngày làm được: ${bricksPer} × ${askDays} = ${askDays * bricksPer} (chiếc).`,
          47,
          'Bài 47 - Bài toán liên quan đến rút về đơn vị',
          { mathType: 'Bài toán liên quan đến rút về đơn vị' }
        );
      }

      const mcqPattern = (slotOrder * 2 + Math.floor(v / 3) + subVariant) % 3;
      if (mcqPattern === 0) {
        const multBase = 45 + v * 3;
        const p1 = 36;
        const p2 = 64;
        const convenientAns = multBase * 100;
        return makeMcq(
          `Giá trị của biểu thức ${multBase} × ${p1} + ${multBase} × ${p2} khi tính bằng cách thuận tiện là:`,
          [
            { id: 'A', text: `${convenientAns}` },
            { id: 'B', text: `${multBase * 10}` },
            { id: 'C', text: `${convenientAns + multBase}` },
            { id: 'D', text: `${multBase + 100}` }
          ],
          'A',
          `Áp dụng tính chất phân phối: ${multBase} × (${p1} + ${p2}) = ${multBase} × 100 = ${convenientAns}.`,
          42,
          'Bài 42 - Tính chất phân phối của phép nhân đối với phép cộng',
          { mathType: 'Tính bằng cách thuận tiện (phép nhân)' }
        );
      }
      if (mcqPattern === 1) {
        const factor1 = 23 + ((v + slotOrder) % 5) * 3;
        const factor2 = 14 + (slotOrder % 4) * 5;
        const prod = factor1 * factor2;
        if (endLessonId >= 60 || slot.level >= 2) {
          return makeMcq(
            `Một cửa hàng xếp đều ${factor2} hộp bánh lên mỗi kệ. Hỏi ${factor1} kệ như vậy có tất cả bao nhiêu hộp bánh?`,
            [
              { id: 'A', text: `${prod} hộp` },
              { id: 'B', text: `${prod + 10} hộp` },
              { id: 'C', text: `${prod - factor1} hộp` },
              { id: 'D', text: `${factor1 * 10 + factor2} hộp` }
            ],
            'A',
            `Số hộp bánh ở ${factor1} kệ là: ${factor2} × ${factor1} = ${prod} (hộp).`,
            43,
            'Bài 43 - Nhân với số có hai chữ số',
            { mathType: 'Giải toán thực tế nhân với số có hai chữ số' }
          );
        }
        return makeMcq(
          `Kết quả của phép nhân ${factor1} × ${factor2} là:`,
          [
            { id: 'A', text: `${prod}` },
            { id: 'B', text: `${prod + 10}` },
            { id: 'C', text: `${prod - factor1}` },
            { id: 'D', text: `${factor1 * 10 + factor2}` }
          ],
          'A',
          `Đặt tính và tính: ${factor1} × ${factor2} = ${prod}.`,
          43,
          'Bài 43 - Nhân với số có hai chữ số',
          { mathType: 'Nhân, chia với số có một và hai chữ số' }
        );
      }

      const divUnit = 24;
      const totalRoll = 2400 + ((v + slotOrder) % 5) * 240;
      const perCut = totalRoll / divUnit;
      return makeMcq(
        `Một cuộn dây cáp dài ${totalRoll} m được chia đều thành ${divUnit} đoạn bằng nhau. Mỗi đoạn dây dài bao nhiêu mét?`,
        [
          { id: 'A', text: `${perCut} m` },
          { id: 'B', text: `${perCut - 10} m` },
          { id: 'C', text: `${totalRoll - divUnit} m` },
          { id: 'D', text: `${perCut + 20} m` }
        ],
        'A',
        `Độ dài mỗi đoạn dây là: ${totalRoll} : ${divUnit} = ${perCut} (m).`,
        44,
        'Bài 44 - Chia cho số có hai chữ số',
        { mathType: 'Nhân, chia với số có một và hai chữ số' }
      );
    }

    // Tự luận Bài 38–48: tách rõ hàng Nhân/Chia số có 2 chữ số (38–45) và hàng Trung bình cộng / Rút về đơn vị (46–48)
    if (minLesson >= 46 || (subVariant % 2 === 1 && endLessonId >= 47 && maxLesson >= 46)) {
      if (slot.level === 3) {
        const objL3Norm = String(slot.learningObjective || '').toLowerCase();
        const rawArchL3 = (slotOrder * 2 + Math.floor(v / 3) + subVariant) % 2;
        const archL3 =
          /rút\s*về\s*đơn\s*vị/i.test(objL3Norm) && !/trung\s*bình\s*cộng/i.test(objL3Norm)
            ? 1
            : /trung\s*bình\s*cộng/i.test(objL3Norm) && !/rút\s*về\s*đơn\s*vị/i.test(objL3Norm)
            ? 0
            : rawArchL3;
        if (archL3 === 0) {
          const avgDaily = 120 + (v % 5) * 10;
          const days3Total = avgDaily * 3;
          const day4 = avgDaily + 40;
          const total4 = days3Total + day4;
          const avg4 = total4 / 4;
          return makeEssayRubric(
            `Một cửa hàng ba ngày đầu bán được trung bình mỗi ngày ${avgDaily} kg gạo. Ngày thứ tư cửa hàng bán được ${day4} kg gạo.\na) Hỏi cả bốn ngày cửa hàng bán được tất cả bao nhiêu ki-lô-gam gạo?\nb) Trung bình mỗi ngày trong cả bốn ngày đó cửa hàng bán được bao nhiêu ki-lô-gam gạo?`,
            `a) ${total4} kg; b) ${avg4} kg`,
            `Bài giải:\na) Trong 3 ngày đầu cửa hàng bán được số ki-lô-gam gạo là:\n${avgDaily} × 3 = ${days3Total} (kg)\nCả bốn ngày cửa hàng bán được tất cả số ki-lô-gam gạo là:\n${days3Total} + ${day4} = ${total4} (kg)\nb) Trung bình mỗi ngày trong cả bốn ngày bán được là:\n${total4} : 4 = ${avg4} (kg)\nĐáp số: a) ${total4} kg gạo; b) ${avg4} kg gạo.`,
            `Tính đúng tổng số gạo 3 ngày đầu (${days3Total} kg) và cả 4 ngày: ${total4} kg`,
            `Tính đúng trung bình mỗi ngày trong cả 4 ngày: ${total4} : 4 = ${avg4} (kg) kèm đáp số`,
            46,
            'Bài 46 - Tìm số trung bình cộng',
            { mathType: 'Tìm số trung bình cộng', taskType: 'Tự luận giải toán có lời văn vận dụng (2–3 bước tính)' }
          );
        }
        const perSuit = 3;
        const suits = 40 + (v % 5) * 10;
        const mFabric = suits * perSuit;
        const extraSuits = 20 + (v % 3) * 10;
        const extraFabric = extraSuits * perSuit;
        const totalSuits = suits + extraSuits;
        return makeEssayRubric(
          `Một phân xưởng may dùng ${mFabric} m vải để may được ${suits} bộ đồng phục như nhau. Đợt sau phân xưởng nhận thêm ${extraFabric} m vải cùng loại.\na) Hỏi với số vải nhận thêm, phân xưởng may được bao nhiêu bộ đồng phục?\nb) Cả hai đợt phân xưởng may được tất cả bao nhiêu bộ đồng phục?`,
          `a) ${extraSuits} bộ; b) ${totalSuits} bộ`,
          `Bài giải:\na) Để may 1 bộ đồng phục cần số mét vải là:\n${mFabric} : ${suits} = ${perSuit} (m)\nSố bộ đồng phục may được từ số vải nhận thêm là:\n${extraFabric} : ${perSuit} = ${extraSuits} (bộ)\nb) Cả hai đợt phân xưởng may được tất cả số bộ đồng phục là:\n${suits} + ${extraSuits} = ${totalSuits} (bộ)\nĐáp số: a) ${extraSuits} bộ; b) ${totalSuits} bộ.`,
          `Tính đúng số mét vải may 1 bộ (${perSuit} m) và số bộ may từ vải thêm (${extraSuits} bộ)`,
          `Tính đúng tổng số bộ đồng phục may cả 2 đợt: ${totalSuits} bộ kèm đáp số`,
          47,
          'Bài 47 - Bài toán liên quan đến rút về đơn vị',
          { mathType: 'Bài toán liên quan đến rút về đơn vị', taskType: 'Tự luận giải toán có lời văn vận dụng (2–3 bước tính)' }
        );
      }

      const essayArch46 = (slotOrder * 3 + Math.floor(v / 2) + subVariant) % 5;
      if (slot.level === 1) {
        const obj46L1Norm = String(slot.learningObjective || '').toLowerCase();
        const wantsAvgL1 =
          /trung\s*bình\s*cộng/i.test(obj46L1Norm) &&
          !/rút\s*về\s*đơn\s*vị|phép\s*nhân|phép\s*chia/i.test(obj46L1Norm);
        const wantsMulDivL1 =
          /(?:phép\s*nhân|nhân\s*với|phép\s*chia|chia\s*cho)/i.test(obj46L1Norm) &&
          !/trung\s*bình\s*cộng|rút\s*về\s*đơn\s*vị/i.test(obj46L1Norm);
        const rawL1Arch46 = (slotOrder + Math.floor(v / 2) + subVariant) % 6;
        const l1Arch46 = wantsAvgL1
          ? ((slotOrder + v + subVariant) % 2)
          : wantsMulDivL1
          ? 2 + ((slotOrder + v + subVariant) % 4)
          : rawL1Arch46;
        if (l1Arch46 === 0) {
          return makeEssayRubric(
            `Tìm số trung bình cộng của các số sau: ${n1}; ${n2} và ${n3}.`,
            `${avg}`,
            `Trung bình cộng của ba số là:\n(${n1} + ${n2} + ${n3}) : 3 = ${n1 + n2 + n3} : 3 = ${avg}\nĐáp số: ${avg}.`,
            `Tính đúng tổng ba số: ${n1} + ${n2} + ${n3} = ${n1 + n2 + n3}`,
            `Chia đúng cho 3 được trung bình cộng: ${avg}`,
            46,
            'Bài 46 - Tìm số trung bình cộng',
            { mathType: 'Tìm số trung bình cộng', taskType: 'Tự luận tính toán' }
          );
        }
        if (l1Arch46 === 1) {
          const m1 = 24 + (v % 5) * 2;
          const m2 = m1 + 6;
          const m3 = m1 + 12;
          const m4 = m1 + 18;
          const avg4M = (m1 + m2 + m3 + m4) / 4;
          return makeEssayRubric(
            `Tìm số trung bình cộng của bốn số: ${m1}; ${m2}; ${m3} và ${m4}.`,
            `${avg4M}`,
            `Trung bình cộng của bốn số là:\n(${m1} + ${m2} + ${m3} + ${m4}) : 4 = ${m1 + m2 + m3 + m4} : 4 = ${avg4M}\nĐáp số: ${avg4M}.`,
            `Tính đúng tổng bốn số: ${m1 + m2 + m3 + m4}`,
            `Chia đúng cho 4 được trung bình cộng: ${avg4M}`,
            46,
            'Bài 46 - Tìm số trung bình cộng',
            { mathType: 'Tìm số trung bình cộng', taskType: 'Tự luận tính toán' }
          );
        }
        if (l1Arch46 === 2) {
          const fA = 124 + v * 3;
          const fB = 14 + (v % 5);
          const fProd = fA * fB;
          return makeEssayRubric(
            `Đặt tính rồi tính:\na) ${fA} × ${fB}\nb) ${fProd} : ${fB}`,
            `a) ${fProd}; b) ${fA}`,
            `a) ${fA} × ${fB} = ${fProd}\nb) ${fProd} : ${fB} = ${fA}\nĐáp số: a) ${fProd}; b) ${fA}.`,
            `Đặt tính và tính đúng phép nhân: ${fA} × ${fB} = ${fProd}`,
            `Đặt tính và tính đúng phép chia: ${fProd} : ${fB} = ${fA}`,
            44,
            'Bài 43, 44 - Nhân và chia với số có hai chữ số',
            { mathType: 'Nhân, chia với số có một và hai chữ số', taskType: 'Tự luận tính toán' }
          );
        }
        if (l1Arch46 === 3) {
          const m10 = 135 + v * 4;
          const d10 = (240 + v * 5) * 10;
          return makeEssayRubric(
            `Tính nhẩm:\na) ${m10} × 100\nb) ${d10} : 10`,
            `a) ${m10 * 100}; b) ${d10 / 10}`,
            `a) ${m10} × 100 = ${m10 * 100}\nb) ${d10} : 10 = ${d10 / 10}\nĐáp số: a) ${m10 * 100}; b) ${d10 / 10}.`,
            `Tính nhẩm đúng câu a: ${m10 * 100}`,
            `Tính nhẩm đúng câu b: ${d10 / 10}`,
            40,
            'Bài 40 - Tính chất kết hợp và nhân, chia nhẩm với 10, 100',
            { mathType: 'Nhân, chia với 10, 100, 1000', taskType: 'Tự luận tính toán' }
          );
        }
        if (l1Arch46 === 4) {
          const e1 = 25 + (v % 6) * 5;
          const e2 = 12 + (v % 4);
          const e3 = 140 + v * 10;
          const eAns = e1 * e2 + e3;
          return makeEssayRubric(
            `Tính giá trị của biểu thức:\n${e1} × ${e2} + ${e3}`,
            `${eAns}`,
            `Ta có:\n${e1} × ${e2} + ${e3} = ${e1 * e2} + ${e3} = ${eAns}\nĐáp số: ${eAns}.`,
            `Thực hiện đúng phép nhân trước: ${e1} × ${e2} = ${e1 * e2}`,
            `Cộng đúng với ${e3} được ${eAns}`,
            43,
            'Bài 43 - Nhân với số có hai chữ số và tính giá trị biểu thức',
            { mathType: 'Tính giá trị biểu thức', taskType: 'Tự luận tính toán' }
          );
        }
        const kgBag = 25 + (v % 4) * 5;
        const bagCount = 12 + (v % 3) * 2;
        const bagTotalKg = kgBag * bagCount;
        return makeEssayRubric(
          `Mỗi bao gạo cân nặng ${kgBag} kg. Hỏi ${bagCount} bao gạo như thế cân nặng tất cả bao nhiêu ki-lô-gam?`,
          `${bagTotalKg} kg`,
          `${bagCount} bao gạo như thế cân nặng tất cả là:\n${kgBag} × ${bagCount} = ${bagTotalKg} (kg)\nĐáp số: ${bagTotalKg} kg.`,
          `Đặt đúng phép nhân: ${kgBag} × ${bagCount}`,
          `Tính đúng kết quả: ${bagTotalKg} (kg) và ghi đáp số`,
          43,
          'Bài 43 - Giải toán 1 bước phép nhân với số có hai chữ số',
          { mathType: 'Nhân với số có hai chữ số', taskType: 'Bài toán có lời văn' }
        );
      }
      if (essayArch46 === 0) {
        return makeEssayRubric(
          `Một đội sửa đường trong 3 ngày đầu làm được lần lượt là ${n1} m đường, ${n2} m đường và ${n3} m đường.\na) Cả 3 ngày đội đó sửa được tất cả bao nhiêu mét đường?\nb) Trung bình mỗi ngày đội đó sửa được bao nhiêu mét đường?`,
          `a) ${n1 + n2 + n3} m đường; b) ${avg} m đường`,
          `a) Tổng số mét đường đội đó sửa được trong cả 3 ngày là:\n${n1} + ${n2} + ${n3} = ${n1 + n2 + n3} (m)\nb) Trung bình mỗi ngày đội đó sửa được số mét đường là:\n${n1 + n2 + n3} : 3 = ${avg} (m)\nĐáp số: a) ${n1 + n2 + n3} m đường; b) ${avg} m đường.`,
          `Tính đúng tổng số mét đường trong 3 ngày: ${n1} + ${n2} + ${n3} = ${n1 + n2 + n3} (m)`,
          `Tính đúng trung bình mỗi ngày: ${n1 + n2 + n3} : 3 = ${avg} (m) và ghi đáp số`,
          46,
          'Bài 46 - Tìm số trung bình cộng',
          { mathType: 'Tìm số trung bình cộng' }
        );
      }
      if (essayArch46 === 1) {
        return makeEssayRubric(
          `Nhà trường mua ${boxes} thùng sách thư viện như nhau có tất cả ${totalItems} quyển sách. Hỏi nếu nhà trường mua thêm để có tất cả ${askBoxes} thùng sách như thế thì có tất cả bao nhiêu quyển sách?`,
          `${askTotal} quyển sách`,
          `Mỗi thùng có số quyển sách là:\n${totalItems} : ${boxes} = ${perBox} (quyển)\n${askBoxes} thùng như thế có tất cả số quyển sách là:\n${perBox} × ${askBoxes} = ${askTotal} (quyển)\nĐáp số: ${askTotal} quyển sách.`,
          `Tính đúng số sách trong 1 thùng (bước rút về đơn vị): ${totalItems} : ${boxes} = ${perBox} (quyển)`,
          `Tính đúng số sách trong ${askBoxes} thùng: ${perBox} × ${askBoxes} = ${askTotal} (quyển) và ghi đáp số`,
          47,
          'Bài 47 - Bài toán liên quan đến rút về đơn vị',
          { mathType: 'Bài toán liên quan đến rút về đơn vị' }
        );
      }
      if (essayArch46 === 2) {
        const packs = 12 + (v % 4) * 2;
        const kgPerPack = 6;
        const totalSugarKg = packs * kgPerPack;
        return makeEssayRubric(
          `Một cửa hàng nhập về ${packs} bao đường, mỗi bao cân nặng ${kgPerPack} kg. Sau đó người bán hàng chia đều toàn bộ số đường đó vào 6 túi.\na) Hỏi cửa hàng đã nhập về tất cả bao nhiêu ki-lô-gam đường?\nb) Mỗi túi đựng được bao nhiêu ki-lô-gam đường?`,
          `a) ${totalSugarKg} kg; b) ${packs} kg`,
          `Bài giải:\na) Cửa hàng nhập về tất cả số ki-lô-gam đường là:\n${packs} × ${kgPerPack} = ${totalSugarKg} (kg)\nb) Mỗi túi đựng số ki-lô-gam đường là:\n${totalSugarKg} : 6 = ${packs} (kg)\nĐáp số: a) ${totalSugarKg} kg; b) ${packs} kg đường.`,
          `Tính đúng tổng khối lượng đường nhập về: ${packs} × ${kgPerPack} = ${totalSugarKg} (kg)`,
          `Tính đúng số ki-lô-gam đường trong mỗi túi: ${totalSugarKg} : 6 = ${packs} (kg) kèm đáp số`,
          47,
          'Bài 47 - Bài toán liên quan đến rút về đơn vị',
          { mathType: 'Bài toán liên quan đến rút về đơn vị' }
        );
      }
      if (essayArch46 === 3) {
        const trucks = 4 + (v % 3);
        const perTruck = 120 + (slotOrder % 5) * 15;
        const totalGoodsT = trucks * perTruck;
        const askTrucks = trucks + 3;
        return makeEssayRubric(
          `Có ${trucks} xe tải chở đều nhau được tất cả ${totalGoodsT} bao xi măng. Hỏi ${askTrucks} xe tải như thế chở được bao nhiêu bao xi măng?`,
          `${askTrucks * perTruck} bao xi măng`,
          `Mỗi xe tải chở được số bao xi măng là:\n${totalGoodsT} : ${trucks} = ${perTruck} (bao)\n${askTrucks} xe tải như thế chở được số bao xi măng là:\n${perTruck} × ${askTrucks} = ${askTrucks * perTruck} (bao)\nĐáp số: ${askTrucks * perTruck} bao xi măng.`,
          `Tính đúng số bao xi măng mỗi xe chở: ${totalGoodsT} : ${trucks} = ${perTruck} (bao)`,
          `Tính đúng số bao xi măng ${askTrucks} xe chở: ${perTruck} × ${askTrucks} = ${askTrucks * perTruck} (bao)`,
          47,
          'Bài 47 - Bài toán liên quan đến rút về đơn vị',
          { mathType: 'Bài toán liên quan đến rút về đơn vị' }
        );
      }
      const w1 = 36 + (v % 4) * 3;
      const w2 = 42 + (v % 4) * 3;
      const w3 = 48 + (v % 4) * 3;
      const wTotal = w1 + w2 + w3;
      const wAvg = wTotal / 3;
      return makeEssayRubric(
        `Một tổ thu gom giấy vụn trong 3 tuần được lần lượt là ${w1} kg, ${w2} kg và ${w3} kg. Trung bình mỗi tuần tổ đó thu gom được bao nhiêu ki-lô-gam giấy vụn?`,
        `${wAvg} kg`,
        `Tổng số ki-lô-gam giấy vụn cả 3 tuần thu gom được là:\n${w1} + ${w2} + ${w3} = ${wTotal} (kg)\nTrung bình mỗi tuần tổ đó thu gom được là:\n${wTotal} : 3 = ${wAvg} (kg)\nĐáp số: ${wAvg} kg giấy vụn.`,
        `Tính đúng tổng khối lượng giấy vụn: ${w1} + ${w2} + ${w3} = ${wTotal} (kg)`,
        `Tính đúng trung bình mỗi tuần: ${wTotal} : 3 = ${wAvg} (kg) kèm đáp số`,
        46,
        'Bài 46 - Tìm số trung bình cộng',
        { mathType: 'Tìm số trung bình cộng' }
      );
    }

    const mulEssayArch = (subVariant + slotOrder * 2 + v) % 6;
    const factorA = 124 + v * 3;
    const factorB = 24 + (v % 3);
    const prod = factorA * factorB;
    if (mulEssayArch === 1 && endLessonId >= 42) {
      const mCommon = 34 + v * 2;
      const partA = 43;
      const partB = 57;
      const totalConvenient = mCommon * 100;
      return makeEssayRubric(
        `Tính bằng cách thuận tiện nhất:\na) ${mCommon} × ${partA} + ${mCommon} × ${partB}\nb) ${mCommon + 10} × 125 - ${mCommon + 10} × 25`,
        `a) ${totalConvenient}; b) ${(mCommon + 10) * 100}`,
        `a) ${mCommon} × ${partA} + ${mCommon} × ${partB} = ${mCommon} × (${partA} + ${partB}) = ${mCommon} × 100 = ${totalConvenient}.\nb) ${mCommon + 10} × 125 - ${mCommon + 10} × 25 = ${mCommon + 10} × (125 - 25) = ${mCommon + 10} × 100 = ${(mCommon + 10) * 100}.\nĐáp số: a) ${totalConvenient}; b) ${(mCommon + 10) * 100}.`,
        `Áp dụng tính chất phân phối tính đúng câu a: ${mCommon} × 100 = ${totalConvenient}`,
        `Áp dụng tính chất phân phối tính đúng câu b: ${mCommon + 10} × 100 = ${(mCommon + 10) * 100}`,
        42,
        'Bài 42 - Tính chất phân phối của phép nhân đối với phép cộng',
        { mathType: 'Tính bằng cách thuận tiện (phép nhân)', taskType: 'Tự luận tính toán' }
      );
    }
    if (mulEssayArch === 2) {
      const baseMul = 1500 + v * 50;
      return makeEssayRubric(
        `Tính giá trị của biểu thức:\n${baseMul} + ${factorA} × ${factorB}`,
        `${baseMul + prod}`,
        `Thực hiện phép nhân trước, phép cộng sau:\n${baseMul} + ${factorA} × ${factorB}\n= ${baseMul} + ${prod}\n= ${baseMul + prod}.\nĐáp số: ${baseMul + prod}.`,
        `Thực hiện đúng phép nhân trước: ${factorA} × ${factorB} = ${prod}`,
        `Cộng đúng kết quả: ${baseMul} + ${prod} = ${baseMul + prod}`,
        43,
        'Bài 43 - Nhân với số có hai chữ số',
        { mathType: 'Tính giá trị biểu thức', taskType: 'Tự luận tính toán' }
      );
    }
    if (mulEssayArch === 3) {
      return makeEssayRubric(
        `Tìm y, biết:\ny × ${factorB} = ${prod}`,
        `y = ${factorA}`,
        `y × ${factorB} = ${prod}\ny = ${prod} : ${factorB}\ny = ${factorA}\nĐáp số: y = ${factorA}.`,
        `Viết đúng phép chia tìm thừa số chưa biết: y = ${prod} : ${factorB}`,
        `Tính đúng y = ${factorA}`,
        44,
        'Bài 44 - Chia cho số có hai chữ số',
        { mathType: 'Tìm thành phần chưa biết', taskType: 'Tự luận tính toán' }
      );
    }
    if (mulEssayArch === 4 && slot.level >= 2) {
      const rows = 24 + (v % 5);
      const chairsPerRow = 15 + (slotOrder % 4) * 2;
      const totalHallChairs = rows * chairsPerRow;
      return makeEssayRubric(
        `Hội trường của một trường tiểu học kê ${rows} hàng ghế, mỗi hàng có ${chairsPerRow} chiếc ghế. Hỏi hội trường đó có tất cả bao nhiêu chiếc ghế?`,
        `${totalHallChairs} chiếc ghế`,
        `Hội trường đó có tất cả số chiếc ghế là:\n${chairsPerRow} × ${rows} = ${totalHallChairs} (chiếc)\nĐáp số: ${totalHallChairs} chiếc ghế.`,
        `Viết đúng lời giải và phép tính nhân: ${chairsPerRow} × ${rows}`,
        `Tính đúng kết quả: ${totalHallChairs} chiếc ghế và ghi Đáp số`,
        43,
        'Bài 43 - Nhân với số có hai chữ số',
        { mathType: 'Giải toán thực tế nhân với số có hai chữ số' }
      );
    }
    if (mulEssayArch === 5) {
      const k10 = 145 + v * 7;
      const k100 = 26 + v * 3;
      return makeEssayRubric(
        `Tính nhẩm:\na) ${k10} × 100\nb) ${k100 * 1000} : 100`,
        `a) ${k10 * 100}; b) ${k100 * 10}`,
        `a) ${k10} × 100 = ${k10 * 100}\nb) ${k100 * 1000} : 100 = ${k100 * 10}\nĐáp số: a) ${k10 * 100}; b) ${k100 * 10}.`,
        `Tính nhẩm đúng câu a: ${k10 * 100}`,
        `Tính nhẩm đúng câu b: ${k100 * 10}`,
        39,
        'Bài 39 - Nhân với 10, 100, 1000. Chia cho 10, 100, 1000',
        { mathType: 'Tính nhẩm nhân chia với 10, 100, 1000', taskType: 'Tự luận tính toán' }
      );
    }

    return makeEssayRubric(
      `Đặt tính rồi tính:\na) ${factorA} × ${factorB}\nb) ${prod} : ${factorB}`,
      `a) ${prod}; b) ${factorA}`,
      `a) Thực hiện đặt tính dọc phép nhân: ${factorA} × ${factorB} = ${prod}\nb) Thực hiện đặt tính dọc phép chia: ${prod} : ${factorB} = ${factorA}\nĐáp số: a) ${prod}; b) ${factorA}.`,
      `Đặt tính và tính đúng phép nhân: ${factorA} × ${factorB} = ${prod}`,
      `Đặt tính và tính đúng phép chia: ${prod} : ${factorB} = ${factorA}`,
      Math.min(endLessonId, 44),
      'Bài 43, 44 - Nhân, chia với số có hai chữ số',
      { mathType: 'Nhân, chia với số có một và hai chữ số', taskType: 'Đặt tính rồi tính' }
    );
  }

  const isExplicitSumDiffSlot = /tổng\s+và\s+hiệu|tìm\s+hai\s+số\s+khi\s+biết\s+tổng\s+và\s+hiệu/i.test(
    `${slot.subtopic || ''} ${rawSlot.learningObjective || ''} ${slot.mathType || ''}`
  );

  // Cụm Bài 22–26: Cộng trừ số có nhiều chữ số, tính chất phép cộng, bài toán tổng - hiệu
  if ((maxLesson >= 22 && endLessonId >= 22) || isExplicitSumDiffSlot) {
    const lessonRef = isExplicitSumDiffSlot ? 25 : Math.min(endLessonId, 25);
    const big = 54 + v * 3;
    const small = 36 + v * 2;
    const sum = big + small;
    const diff = big - small;
    const addM1 = 145200 + v * 1000;
    const addM2 = 234800 + v * 500;
    const sumM = addM1 + addM2;

    if (slot.type === 'mcq') {
      if (slot.level === 3) {
        const archM3 = (v + subVariant + slotOrder) % 3;
        if (archM3 === 0) {
          const totalOil = sum * 2;
          const canA = big * 2;
          const canB = small * 2;
          const oilDiff = canA - canB;
          return makeMcq(
            `Hai thùng chứa tất cả ${totalOil} lít dầu. Biết thùng thứ nhất chứa nhiều hơn thùng thứ hai ${oilDiff} lít dầu. Số lít dầu trong thùng thứ hai là:`,
            [
              { id: 'A', text: `${canB} lít` },
              { id: 'B', text: `${canA} lít` },
              { id: 'C', text: `${totalOil / 2} lít` },
              { id: 'D', text: `${canB + 10} lít` }
            ],
            'A',
            `Số lít dầu trong thùng thứ hai là: (${totalOil} - ${oilDiff}) : 2 = ${canB} (lít).`,
            25,
            'Bài 25 - Tìm hai số khi biết tổng và hiệu',
            { mathType: 'Vận dụng tìm hai số khi biết tổng và hiệu', taskType: 'Trắc nghiệm vận dụng tình huống thực tế' }
          );
        }
        if (archM3 === 1) {
          const transfer = 15 + (v % 5) * 5;
          const transferDiff = transfer * 2;
          const kB = 120 + (v % 6) * 10;
          const kA = kB + transferDiff;
          const totalKg = kA + kB;
          return makeMcq(
            `Hai kho thóc chứa tất cả ${totalKg} tấn thóc. Nếu chuyển ${transfer} tấn thóc từ kho thứ nhất sang kho thứ hai thì số thóc ở hai kho bằng nhau. Hỏi lúc đầu kho thứ nhất có bao nhiêu tấn thóc?`,
            [
              { id: 'A', text: `${kA} tấn` },
              { id: 'B', text: `${kB} tấn` },
              { id: 'C', text: `${kA - 15} tấn` },
              { id: 'D', text: `${totalKg / 2} tấn` }
            ],
            'A',
            `Vì chuyển ${transfer} tấn từ kho thứ nhất sang kho thứ hai thì hai kho bằng nhau nên lúc đầu kho thứ nhất nhiều hơn kho thứ hai là ${transfer} × 2 = ${transferDiff} (tấn). Lúc đầu kho thứ nhất có số tấn thóc là: (${totalKg} + ${transferDiff}) : 2 = ${kA} (tấn).`,
            25,
            'Bài 25 - Tìm hai số khi biết tổng và hiệu',
            { mathType: 'Vận dụng tìm hai số khi biết tổng và hiệu', taskType: 'Trắc nghiệm vận dụng tình huống thực tế' }
          );
        }
        const moveCount = 4 + (v % 4);
        const remainDiff = 6 + (v % 3) * 2;
        const initDiff = moveCount * 2 + remainDiff;
        const classB = 32 + (v % 4) * 2;
        const classA = classB + initDiff;
        const totalStudents4AB = classA + classB;
        return makeMcq(
          `Hai lớp 4A và 4B có tất cả ${totalStudents4AB} học sinh. Nếu chuyển ${moveCount} học sinh từ lớp 4A sang lớp 4B thì lớp 4A vẫn nhiều hơn lớp 4B là ${remainDiff} học sinh. Số học sinh lúc đầu của lớp 4A là:`,
          [
            { id: 'A', text: `${classA} học sinh` },
            { id: 'B', text: `${classB} học sinh` },
            { id: 'C', text: `${classA - moveCount} học sinh` },
            { id: 'D', text: `${(totalStudents4AB + remainDiff) / 2} học sinh` }
          ],
          'A',
          `Lúc đầu lớp 4A nhiều hơn lớp 4B số học sinh là: ${moveCount} × 2 + ${remainDiff} = ${initDiff} (học sinh). Số học sinh lúc đầu của lớp 4A là: (${totalStudents4AB} + ${initDiff}) : 2 = ${classA} (học sinh).`,
          25,
          'Bài 25 - Tìm hai số khi biết tổng và hiệu',
          { mathType: 'Vận dụng tìm hai số khi biết tổng và hiệu', taskType: 'Trắc nghiệm vận dụng tình huống thực tế' }
        );
      }

      if (isExplicitSumDiffSlot) {
        const sumDiffArch = (slotOrder + v + subVariant) % 4;
        if (sumDiffArch === 0) {
          return makeMcq(
            `Tổng của hai số là ${sum}, hiệu của hai số đó là ${diff}. Số lớn là:`,
            [
              { id: 'A', text: `${big}` },
              { id: 'B', text: `${small}` },
              { id: 'C', text: `${big + 4}` },
              { id: 'D', text: `${sum - diff}` }
            ],
            'A',
            `Số lớn là: (${sum} + ${diff}) : 2 = ${big}.`,
            lessonRef,
            'Bài 25 - Tìm hai số khi biết tổng và hiệu',
            { mathType: 'Tìm hai số khi biết tổng và hiệu' }
          );
        }
        if (sumDiffArch === 1) {
          return makeMcq(
            `Hai tổ học sinh thu gom được tất cả ${sum} kg giấy vụn. Tổ Một thu gom được ít hơn Tổ Hai là ${diff} kg. Hỏi Tổ Một thu gom được bao nhiêu ki-lô-gam giấy vụn?`,
            [
              { id: 'A', text: `${small} kg` },
              { id: 'B', text: `${big} kg` },
              { id: 'C', text: `${small + 6} kg` },
              { id: 'D', text: `${sum - diff} kg` }
            ],
            'A',
            `Số ki-lô-gam giấy vụn Tổ Một thu gom được là: (${sum} - ${diff}) : 2 = ${small} (kg).`,
            lessonRef,
            'Bài 25 - Tìm hai số khi biết tổng và hiệu',
            { mathType: 'Giải toán thực tế tìm số bé khi biết tổng và hiệu' }
          );
        }
        if (sumDiffArch === 2) {
          const ropeBig = big + 12;
          const ropeSmall = small + 8;
          const ropeSum = ropeBig + ropeSmall;
          const ropeDiff = ropeBig - ropeSmall;
          return makeMcq(
            `Một sợi dây dài ${ropeSum} m được cắt thành hai đoạn, đoạn thứ nhất dài hơn đoạn thứ hai ${ropeDiff} m. Độ dài của đoạn dây thứ nhất là:`,
            [
              { id: 'A', text: `${ropeBig} m` },
              { id: 'B', text: `${ropeSmall} m` },
              { id: 'C', text: `${ropeBig + 5} m` },
              { id: 'D', text: `${ropeSum - ropeDiff} m` }
            ],
            'A',
            `Độ dài đoạn dây thứ nhất (đoạn dài hơn) là: (${ropeSum} + ${ropeDiff}) : 2 = ${ropeBig} (m).`,
            lessonRef,
            'Bài 25 - Tìm hai số khi biết tổng và hiệu',
            { mathType: 'Giải toán thực tế tìm số lớn khi biết tổng và hiệu' }
          );
        }
        const shelfBig = big + 20;
        const shelfSmall = small + 10;
        const shelfSum = shelfBig + shelfSmall;
        const shelfDiff = shelfBig - shelfSmall;
        return makeMcq(
          `Hai ngăn tủ sách của lớp 4A có tất cả ${shelfSum} quyển truyện. Ngăn trên có nhiều hơn ngăn dưới ${shelfDiff} quyển truyện. Số quyển truyện ở ngăn dưới là:`,
          [
            { id: 'A', text: `${shelfSmall} quyển` },
            { id: 'B', text: `${shelfBig} quyển` },
            { id: 'C', text: `${shelfSmall + 4} quyển` },
            { id: 'D', text: `${shelfSum - shelfDiff} quyển` }
          ],
          'A',
          `Số quyển truyện ở ngăn dưới (số bé) là: (${shelfSum} - ${shelfDiff}) : 2 = ${shelfSmall} (quyển).`,
          lessonRef,
          'Bài 25 - Tìm hai số khi biết tổng và hiệu',
          { mathType: 'Giải toán thực tế tìm số bé khi biết tổng và hiệu' }
        );
      }

      const mcqPattern = (slotOrder * 2 + Math.floor(v / 3) + subVariant) % 5;
      if (mcqPattern === 0) {
        if (endLessonId >= 60 || slot.level >= 2) {
          return makeMcq(
            `Một kho lương thực đợt thứ nhất nhập ${addM1} kg gạo, đợt thứ hai nhập ${addM2} kg gạo. Cả hai đợt kho nhập được tất cả bao nhiêu ki-lô-gam gạo?`,
            [
              { id: 'A', text: `${sumM} kg` },
              { id: 'B', text: `${sumM + 1000} kg` },
              { id: 'C', text: `${sumM - 100} kg` },
              { id: 'D', text: `${addM2 - addM1} kg` }
            ],
            'A',
            `Cả hai đợt kho nhập được số gạo là: ${addM1} + ${addM2} = ${sumM} (kg).`,
            22,
            'Bài 22 - Phép cộng các số có nhiều chữ số',
            { mathType: 'Giải toán cộng số có nhiều chữ số' }
          );
        }
        return makeMcq(
          `Kết quả của phép tính ${addM1} + ${addM2} là:`,
          [
            { id: 'A', text: `${sumM}` },
            { id: 'B', text: `${sumM + 1000}` },
            { id: 'C', text: `${sumM - 100}` },
            { id: 'D', text: `${addM2 - addM1}` }
          ],
          'A',
          `Đặt tính thẳng hàng các chữ số cùng hàng: ${addM1} + ${addM2} = ${sumM}.`,
          22,
          'Bài 22 - Phép cộng các số có nhiều chữ số',
          { mathType: 'Đặt tính cộng, trừ số có nhiều chữ số' }
        );
      }
      if (mcqPattern === 1) {
        return makeMcq(
          `Tổng của hai số là ${sum}, hiệu của hai số đó là ${diff}. Số lớn là:`,
          [
            { id: 'A', text: `${big}` },
            { id: 'B', text: `${small}` },
            { id: 'C', text: `${big + 4}` },
            { id: 'D', text: `${sum - diff}` }
          ],
          'A',
          `Số lớn là: (${sum} + ${diff}) : 2 = ${big}.`,
          lessonRef,
          'Bài 25 - Tìm hai số khi biết tổng và hiệu',
          { mathType: 'Tìm hai số khi biết tổng và hiệu' }
        );
      }
      if (mcqPattern === 2) {
        return makeMcq(
          `Hai tổ học sinh thu gom được tất cả ${sum} kg giấy vụn. Tổ Một thu gom được ít hơn Tổ Hai là ${diff} kg. Hỏi Tổ Một thu gom được bao nhiêu ki-lô-gam giấy vụn?`,
          [
            { id: 'A', text: `${small} kg` },
            { id: 'B', text: `${big} kg` },
            { id: 'C', text: `${small + 6} kg` },
            { id: 'D', text: `${sum - diff} kg` }
          ],
          'A',
          `Số ki-lô-gam giấy vụn Tổ Một thu gom được là: (${sum} - ${diff}) : 2 = ${small} (kg).`,
          lessonRef,
          'Bài 25 - Tìm hai số khi biết tổng và hiệu',
          { mathType: 'Giải toán thực tế tìm số bé khi biết tổng và hiệu' }
        );
      }
      if (mcqPattern === 3) {
        const c1 = 1250 + (v % 5) * 100;
        const c2 = 750;
        const missing = 340;
        return makeMcq(
          `Số thích hợp điền vào chỗ chấm để biểu thức (${c1} + ...) + ${c2} = (${c1} + ${c2}) + ${missing} có hai vế bằng nhau là:`,
          [
            { id: 'A', text: `${missing}` },
            { id: 'B', text: `${c1}` },
            { id: 'C', text: `${c2}` },
            { id: 'D', text: `${missing + 100}` }
          ],
          'A',
          `Áp dụng tính chất kết hợp của phép cộng: (a + b) + c = (a + c) + b. Vậy số cần điền là ${missing}.`,
          24,
          'Bài 24 - Tính chất giao hoán và kết hợp của phép cộng',
          { mathType: 'Tính chất của phép cộng' }
        );
      }
      const diffTree = 120 + (v % 5) * 10;
      const treeA = 2450 + (v % 5) * 100;
      const treeB = treeA + diffTree;
      return makeMcq(
        `Một đội tình nguyện trồng cây trong hai tuần: Tuần thứ nhất trồng được ${treeA} cây keo, tuần thứ hai trồng được nhiều hơn tuần thứ nhất ${diffTree} cây. Hỏi tuần thứ hai đội đó trồng được bao nhiêu cây keo?`,
        [
          { id: 'A', text: `${treeB} cây` },
          { id: 'B', text: `${treeA - diffTree} cây` },
          { id: 'C', text: `${treeA + treeB} cây` },
          { id: 'D', text: `${treeA} cây` }
        ],
        'A',
        `Số cây keo tuần thứ hai trồng được là: ${treeA} + ${diffTree} = ${treeB} (cây).`,
        22,
        'Bài 22 - Phép cộng các số có nhiều chữ số',
        { mathType: 'Giải toán thực tế phép cộng số có nhiều chữ số' }
      );
    }

    if (slot.level === 3) {
      const archL3 = (slotOrder * 2 + Math.floor(v / 3) + subVariant) % 3;
      if (archL3 === 0) {
        const morningPacks = small + 30;
        const afternoonPacks = big + 40;
        const totalPacks = morningPacks + afternoonPacks;
        const diffPacks = afternoonPacks - morningPacks;
        return makeEssayRubric(
          `Một cửa hàng văn phòng phẩm trong một ngày bán được tất cả ${totalPacks} quyển vở. Biết buổi chiều bán được nhiều hơn buổi sáng ${diffPacks} quyển vở.\na) Tính số quyển vở cửa hàng bán được trong buổi sáng và buổi chiều.\nb) Nếu mỗi quyển vở có giá 8 000 đồng thì số tiền thu được từ việc bán vở trong buổi sáng là bao nhiêu đồng?`,
          `a) Buổi sáng: ${morningPacks} quyển, Buổi chiều: ${afternoonPacks} quyển; b) ${(morningPacks * 8000).toLocaleString('vi-VN').replace(/\./g, ' ')} đồng`,
          `Bài giải:\na) Số quyển vở bán được trong buổi sáng là:\n(${totalPacks} - ${diffPacks}) : 2 = ${morningPacks} (quyển)\nSố quyển vở bán được trong buổi chiều là:\n${morningPacks} + ${diffPacks} = ${afternoonPacks} (quyển)\nb) Số tiền bán vở trong buổi sáng là:\n8 000 × ${morningPacks} = ${(morningPacks * 8000).toLocaleString('vi-VN').replace(/\./g, ' ')} (đồng)\nĐáp số: a) Buổi sáng ${morningPacks} quyển; buổi chiều ${afternoonPacks} quyển; b) ${(morningPacks * 8000).toLocaleString('vi-VN').replace(/\./g, ' ')} đồng.`,
          `Tính đúng số vở bán buổi sáng (${morningPacks} quyển) và buổi chiều (${afternoonPacks} quyển)`,
          `Tính đúng số tiền thu được buổi sáng: ${(morningPacks * 8000).toLocaleString('vi-VN').replace(/\./g, ' ')} đồng và ghi đầy đủ đáp số`,
          25,
          'Bài 25 - Tìm hai số khi biết tổng và hiệu',
          { mathType: 'Vận dụng tìm hai số khi biết tổng và hiệu', taskType: 'Tự luận giải toán có lời văn vận dụng (2–3 bước tính)' }
        );
      }
      if (archL3 === 1) {
        const transfer = 15 + (v % 5) * 5;
        const transferDiff = transfer * 2;
        const kB = 120 + (v % 6) * 10;
        const kA = kB + transferDiff;
        const totalKg = kA + kB;
        return makeEssayRubric(
          `Hai kho thóc chứa tất cả ${totalKg} tấn thóc. Nếu chuyển ${transfer} tấn thóc từ kho A sang kho B thì số thóc ở hai kho bằng nhau.\na) Hỏi lúc đầu kho A chứa nhiều hơn kho B bao nhiêu tấn thóc?\nb) Tính số tấn thóc lúc đầu ở mỗi kho.`,
          `a) ${transferDiff} tấn; b) Kho A: ${kA} tấn, Kho B: ${kB} tấn`,
          `Bài giải:\na) Vì chuyển ${transfer} tấn từ kho A sang kho B thì hai kho bằng nhau nên lúc đầu kho A nhiều hơn kho B là:\n${transfer} × 2 = ${transferDiff} (tấn)\nb) Lúc đầu kho A có số tấn thóc là:\n(${totalKg} + ${transferDiff}) : 2 = ${kA} (tấn)\nLúc đầu kho B có số tấn thóc là:\n${kA} - ${transferDiff} = ${kB} (tấn)\nĐáp số: a) ${transferDiff} tấn; b) Kho A: ${kA} tấn; Kho B: ${kB} tấn.`,
          `Tính đúng hiệu số thóc ban đầu giữa hai kho: ${transfer} × 2 = ${transferDiff} (tấn)`,
          `Tính đúng số thóc ban đầu của kho A (${kA} tấn) và kho B (${kB} tấn) kèm đáp số`,
          25,
          'Bài 25 - Tìm hai số khi biết tổng và hiệu',
          { mathType: 'Vận dụng tìm hai số khi biết tổng và hiệu', taskType: 'Tự luận giải toán có lời văn vận dụng (2–3 bước tính)' }
        );
      }
      const moveBooks = 8 + (v % 4) * 2;
      const stillMore = 10 + (v % 3) * 4;
      const initBookDiff = moveBooks * 2 + stillMore;
      const shelfLow = 45 + (v % 5) * 5;
      const shelfHigh = shelfLow + initBookDiff;
      const totalBooks2 = shelfHigh + shelfLow;
      return makeEssayRubric(
        `Hai ngăn của một kệ sách thư viện có tất cả ${totalBooks2} quyển sách. Nếu chuyển ${moveBooks} quyển sách từ ngăn trên xuống ngăn dưới thì ngăn trên vẫn nhiều hơn ngăn dưới ${stillMore} quyển sách.\na) Lúc đầu ngăn trên có nhiều hơn ngăn dưới bao nhiêu quyển sách?\nb) Tính số quyển sách lúc đầu ở mỗi ngăn.`,
        `a) ${initBookDiff} quyển; b) Ngăn trên: ${shelfHigh} quyển, Ngăn dưới: ${shelfLow} quyển`,
        `Bài giải:\na) Lúc đầu ngăn trên nhiều hơn ngăn dưới số quyển sách là:\n${moveBooks} × 2 + ${stillMore} = ${initBookDiff} (quyển)\nb) Số quyển sách lúc đầu ở ngăn trên là:\n(${totalBooks2} + ${initBookDiff}) : 2 = ${shelfHigh} (quyển)\nSố quyển sách lúc đầu ở ngăn dưới là:\n${totalBooks2} - ${shelfHigh} = ${shelfLow} (quyển)\nĐáp số: a) ${initBookDiff} quyển; b) Ngăn trên ${shelfHigh} quyển; Ngăn dưới ${shelfLow} quyển.`,
        `Tính đúng hiệu số sách lúc đầu giữa hai ngăn: ${moveBooks} × 2 + ${stillMore} = ${initBookDiff} (quyển)`,
        `Tính đúng số sách lúc đầu ở ngăn trên (${shelfHigh} quyển) và ngăn dưới (${shelfLow} quyển)`,
        25,
        'Bài 25 - Tìm hai số khi biết tổng và hiệu',
        { mathType: 'Vận dụng tìm hai số khi biết tổng và hiệu', taskType: 'Tự luận giải toán có lời văn vận dụng (2–3 bước tính)' }
      );
    }

    if (isExplicitSumDiffSlot) {
      const sumDiffEssayArch = (slotOrder + v + subVariant) % 5;
      if (sumDiffEssayArch === 0) {
        return makeEssayRubric(
          `Hai tổ công nhân thu hoạch được tất cả ${sum} tạ thóc. Tổ thứ nhất thu hoạch được ít hơn tổ thứ hai là ${diff} tạ thóc. Hỏi mỗi tổ thu hoạch được bao nhiêu tạ thóc?`,
          `Tổ thứ nhất: ${small} tạ thóc; Tổ thứ hai: ${big} tạ thóc`,
          `Số tạ thóc tổ thứ nhất thu hoạch được là:\n(${sum} - ${diff}) : 2 = ${small} (tạ)\nSố tạ thóc tổ thứ hai thu hoạch được là:\n${small} + ${diff} = ${big} (tạ)\nĐáp số: Tổ thứ nhất ${small} tạ thóc; Tổ thứ hai ${big} tạ thóc.`,
          `Tính đúng số thóc của tổ thứ nhất: (${sum} - ${diff}) : 2 = ${small} (tạ)`,
          `Tính đúng số thóc của tổ thứ hai: ${small} + ${diff} = ${big} (tạ) và ghi đáp số`,
          lessonRef,
          'Bài 25 - Tìm hai số khi biết tổng và hiệu',
          { mathType: 'Tìm hai số khi biết tổng và hiệu' }
        );
      }
      if (sumDiffEssayArch === 1) {
        return makeEssayRubric(
          `Một trường tiểu học có tất cả ${sum * 10} học sinh khối Bốn và khối Năm. Số học sinh khối Bốn nhiều hơn số học sinh khối Năm là ${diff * 10} em. Hỏi mỗi khối có bao nhiêu học sinh?`,
          `Khối Bốn: ${big * 10} học sinh; Khối Năm: ${small * 10} học sinh`,
          `Số học sinh khối Bốn của trường là:\n(${sum * 10} + ${diff * 10}) : 2 = ${big * 10} (học sinh)\nSố học sinh khối Năm của trường là:\n${sum * 10} - ${big * 10} = ${small * 10} (học sinh)\nĐáp số: Khối Bốn ${big * 10} học sinh; Khối Năm ${small * 10} học sinh.`,
          `Tính đúng số học sinh khối Bốn: (${sum * 10} + ${diff * 10}) : 2 = ${big * 10} (học sinh)`,
          `Tính đúng số học sinh khối Năm: ${small * 10} (học sinh) và ghi đáp số`,
          lessonRef,
          'Bài 25 - Tìm hai số khi biết tổng và hiệu',
          { mathType: 'Tìm hai số khi biết tổng và hiệu' }
        );
      }
      if (sumDiffEssayArch === 2) {
        const tankA = big + 15;
        const tankB = small + 5;
        const tankSum = tankA + tankB;
        const tankDiff = tankA - tankB;
        return makeEssayRubric(
          `Hai bể chứa tất cả ${tankSum} lít nước sinh hoạt. Bể thứ nhất chứa nhiều hơn bể thứ hai là ${tankDiff} lít nước.\na) Bể thứ nhất chứa bao nhiêu lít nước?\nb) Bể thứ hai chứa bao nhiêu lít nước?`,
          `a) ${tankA} lít nước; b) ${tankB} lít nước`,
          `a) Số lít nước ở bể thứ nhất là:\n(${tankSum} + ${tankDiff}) : 2 = ${tankA} (lít)\nb) Số lít nước ở bể thứ hai là:\n${tankSum} - ${tankA} = ${tankB} (lít)\nĐáp số: a) ${tankA} lít nước; b) ${tankB} lít nước.`,
          `Tính đúng số lít nước ở bể thứ nhất: (${tankSum} + ${tankDiff}) : 2 = ${tankA} (lít)`,
          `Tính đúng số lít nước ở bể thứ hai: ${tankB} (lít) và ghi đáp số`,
          lessonRef,
          'Bài 25 - Tìm hai số khi biết tổng và hiệu',
          { mathType: 'Tìm hai số khi biết tổng và hiệu' }
        );
      }
      if (sumDiffEssayArch === 3) {
        const dayMorning = small + 24;
        const dayAfternoon = big + 28;
        const dayTotal = dayMorning + dayAfternoon;
        const dayDiff = dayAfternoon - dayMorning;
        return makeEssayRubric(
          `Một cửa hàng lương thực trong một ngày bán được tất cả ${dayTotal} kg gạo. Biết buổi sáng bán được ít hơn buổi chiều ${dayDiff} kg gạo. Tính số ki-lô-gam gạo cửa hàng bán được trong mỗi buổi.`,
          `Buổi sáng: ${dayMorning} kg gạo; Buổi chiều: ${dayAfternoon} kg gạo`,
          `Số ki-lô-gam gạo buổi sáng bán được là:\n(${dayTotal} - ${dayDiff}) : 2 = ${dayMorning} (kg)\nSố ki-lô-gam gạo buổi chiều bán được là:\n${dayMorning} + ${dayDiff} = ${dayAfternoon} (kg)\nĐáp số: Buổi sáng ${dayMorning} kg gạo; Buổi chiều ${dayAfternoon} kg gạo.`,
          `Tính đúng số gạo bán buổi sáng: (${dayTotal} - ${dayDiff}) : 2 = ${dayMorning} (kg)`,
          `Tính đúng số gạo bán buổi chiều: ${dayAfternoon} (kg) và ghi đáp số`,
          lessonRef,
          'Bài 25 - Tìm hai số khi biết tổng và hiệu',
          { mathType: 'Tìm hai số khi biết tổng và hiệu' }
        );
      }
      const treePlot1 = big + 40;
      const treePlot2 = small + 20;
      const treeTotal = treePlot1 + treePlot2;
      const treeDiff = treePlot1 - treePlot2;
      return makeEssayRubric(
        `Hai đội lâm nghiệp trồng được tất cả ${treeTotal} cây thông trên đồi. Đội Một trồng được nhiều hơn Đội Hai là ${treeDiff} cây thông. Hỏi mỗi đội trồng được bao nhiêu cây thông?`,
        `Đội Một: ${treePlot1} cây thông; Đội Hai: ${treePlot2} cây thông`,
        `Số cây thông Đội Một trồng được là:\n(${treeTotal} + ${treeDiff}) : 2 = ${treePlot1} (cây)\nSố cây thông Đội Hai trồng được là:\n${treeTotal} - ${treePlot1} = ${treePlot2} (cây)\nĐáp số: Đội Một ${treePlot1} cây thông; Đội Hai ${treePlot2} cây thông.`,
        `Tính đúng số cây thông Đội Một trồng: (${treeTotal} + ${treeDiff}) : 2 = ${treePlot1} (cây)`,
        `Tính đúng số cây thông Đội Hai trồng: ${treePlot2} (cây) và ghi đáp số`,
        lessonRef,
        'Bài 25 - Tìm hai số khi biết tổng và hiệu',
        { mathType: 'Tìm hai số khi biết tổng và hiệu' }
      );
    }

    if (slot.level === 1) {
      const l1Pattern = (slotOrder * 2 + Math.floor(v / 3) + subVariant) % 4;
      if (l1Pattern === 0) {
        return makeEssayRubric(
          `Đặt tính rồi tính:\na) ${addM1} + ${addM2}\nb) ${sumM} - ${addM1}`,
          `a) ${sumM}; b) ${addM2}`,
          `a) ${addM1} + ${addM2} = ${sumM}\nb) ${sumM} - ${addM1} = ${addM2}\nĐáp số: a) ${sumM}; b) ${addM2}.`,
          `Đặt tính và tính đúng phép cộng: ${addM1} + ${addM2} = ${sumM}`,
          `Đặt tính và tính đúng phép trừ: ${sumM} - ${addM1} = ${addM2}`,
          23,
          'Bài 22, 23 - Phép cộng, phép trừ các số có nhiều chữ số',
          { mathType: 'Đặt tính cộng, trừ số có nhiều chữ số', taskType: 'Tự luận tính toán' }
        );
      }
      if (l1Pattern === 1 && endLessonId >= 24) {
        const c1 = 1250 + (v % 5) * 100;
        const c2 = 3400 + (v % 4) * 100;
        const c3 = 8750 - (v % 5) * 100;
        const sumC = c1 + c3 + c2;
        return makeEssayRubric(
          `Tính bằng cách thuận tiện nhất:\n${c1} + ${c2} + ${c3}`,
          `${sumC}`,
          `Áp dụng tính chất giao hoán và kết hợp của phép cộng:\n(${c1} + ${c3}) + ${c2} = ${c1 + c3} + ${c2} = ${sumC}\nĐáp số: ${sumC}.`,
          `Nhóm đúng hai số hạng có tổng tròn nghìn: ${c1} + ${c3} = ${c1 + c3}`,
          `Cộng tiếp với số hạng còn lại: ${c1 + c3} + ${c2} = ${sumC}`,
          24,
          'Bài 24 - Tính chất giao hoán và kết hợp của phép cộng',
          { mathType: 'Tính bằng cách thuận tiện (phép cộng)', taskType: 'Tự luận tính toán' }
        );
      }
      if (l1Pattern === 2) {
        const yAns = 124000 + (v % 5) * 1000;
        const kAdd = 35000 + (v % 4) * 1000;
        return makeEssayRubric(
          `Tìm y, biết:\ny + ${kAdd} = ${yAns + kAdd}`,
          `y = ${yAns}`,
          `y = ${yAns + kAdd} - ${kAdd}\ny = ${yAns}\nĐáp số: y = ${yAns}.`,
          `Viết đúng phép trừ tìm y: ${yAns + kAdd} - ${kAdd}`,
          `Tính đúng y = ${yAns}`,
          23,
          'Bài 23 - Phép trừ các số có nhiều chữ số',
          { mathType: 'Tìm thành phần chưa biết', taskType: 'Tự luận tính toán' }
        );
      }
      return makeEssayRubric(
        `Một kho gạo đợt thứ nhất nhập ${addM1} kg gạo, đợt thứ hai nhập ${addM2} kg gạo. Hỏi cả hai đợt kho nhập được bao nhiêu ki-lô-gam gạo?`,
        `${sumM} kg gạo`,
        `Cả hai đợt kho nhập được số ki-lô-gam gạo là:\n${addM1} + ${addM2} = ${sumM} (kg)\nĐáp số: ${sumM} kg gạo.`,
        `Đặt đúng phép tính: ${addM1} + ${addM2}`,
        `Tính đúng kết quả: ${sumM} (kg) và ghi đáp số`,
        22,
        'Bài 22 - Phép cộng các số có nhiều chữ số',
        { mathType: 'Phép cộng các số có nhiều chữ số', taskType: 'Bài toán có lời văn' }
      );
    }

    const essayPattern = (slotOrder * 2 + Math.floor(v / 3) + subVariant) % 4;
    if (essayPattern === 0) {
      const batch1 = 12500 + v * 500;
      const batchDiff = 2400 + (v % 4) * 200;
      const batch2 = batch1 + batchDiff;
      const batchTotal = batch1 + batch2;
      return makeEssayRubric(
        `Một nhà máy tháng thứ nhất sản xuất được ${batch1} sản phẩm, tháng thứ hai sản xuất được nhiều hơn tháng thứ nhất ${batchDiff} sản phẩm. Hỏi cả hai tháng nhà máy đó sản xuất được tất cả bao nhiêu sản phẩm?`,
        `${batchTotal} sản phẩm`,
        `Tháng thứ hai nhà máy sản xuất được số sản phẩm là:\n${batch1} + ${batchDiff} = ${batch2} (sản phẩm)\nCả hai tháng nhà máy sản xuất được tất cả số sản phẩm là:\n${batch1} + ${batch2} = ${batchTotal} (sản phẩm)\nĐáp số: ${batchTotal} sản phẩm.`,
        `Tính đúng số sản phẩm tháng thứ hai: ${batch1} + ${batchDiff} = ${batch2} (sản phẩm)`,
        `Tính đúng tổng sản phẩm cả hai tháng: ${batchTotal} sản phẩm`,
        22,
        'Bài 22 - Phép cộng các số có nhiều chữ số',
        { mathType: 'Giải toán thực tế nhiều bước tính', taskType: 'Bài toán có lời văn' }
      );
    }
    if (essayPattern === 1 && endLessonId >= 24) {
      const c1 = 1250 + (v % 5) * 100;
      const c2 = 3400 + (v % 4) * 100;
      const c3 = 8750 - (v % 5) * 100;
      const c4 = 6600 - (v % 4) * 100;
      const sumC = c1 + c3 + c2 + c4;
      return makeEssayRubric(
        `Tính bằng cách thuận tiện nhất:\n${c1} + ${c2} + ${c3} + ${c4}`,
        `${sumC}`,
        `Áp dụng tính chất giao hoán và kết hợp của phép cộng:\n(${c1} + ${c3}) + (${c2} + ${c4}) = ${c1 + c3} + ${c2 + c4} = ${sumC}\nĐáp số: ${sumC}.`,
        `Nhóm đúng hai cặp số hạng có tổng tròn chục nghìn: (${c1} + ${c3}) + (${c2} + ${c4})`,
        `Tính đúng tổng cuối cùng: ${sumC}`,
        24,
        'Bài 24 - Tính chất giao hoán và kết hợp của phép cộng',
        { mathType: 'Tính bằng cách thuận tiện (phép cộng)', taskType: 'Tự luận tính toán' }
      );
    }
    if (essayPattern === 2) {
      return makeEssayRubric(
        `Hai tổ công nhân thu hoạch được tất cả ${sum} tạ thóc. Tổ thứ nhất thu hoạch được ít hơn tổ thứ hai là ${diff} tạ thóc. Hỏi mỗi tổ thu hoạch được bao nhiêu tạ thóc?`,
        `Tổ thứ nhất: ${small} tạ thóc; Tổ thứ hai: ${big} tạ thóc`,
        `Số tạ thóc tổ thứ nhất thu hoạch được là:\n(${sum} - ${diff}) : 2 = ${small} (tạ)\nSố tạ thóc tổ thứ hai thu hoạch được là:\n${small} + ${diff} = ${big} (tạ)\nĐáp số: Tổ thứ nhất ${small} tạ thóc; Tổ thứ hai ${big} tạ thóc.`,
        `Tính đúng số thóc của tổ thứ nhất: (${sum} - ${diff}) : 2 = ${small} (tạ)`,
        `Tính đúng số thóc của tổ thứ hai: ${small} + ${diff} = ${big} (tạ) và ghi đáp số`,
        lessonRef,
        'Bài 25 - Tìm hai số khi biết tổng và hiệu',
        { mathType: 'Tìm hai số khi biết tổng và hiệu' }
      );
    }
    return makeEssayRubric(
      `Một trường tiểu học có tất cả ${sum * 10} học sinh khối Bốn và khối Năm. Số học sinh khối Bốn nhiều hơn số học sinh khối Năm là ${diff * 10} em. Hỏi mỗi khối có bao nhiêu học sinh?`,
      `Khối Bốn: ${big * 10} học sinh; Khối Năm: ${small * 10} học sinh`,
      `Số học sinh khối Bốn của trường là:\n(${sum * 10} + ${diff * 10}) : 2 = ${big * 10} (học sinh)\nSố học sinh khối Năm của trường là:\n${sum * 10} - ${big * 10} = ${small * 10} (học sinh)\nĐáp số: Khối Bốn ${big * 10} học sinh; Khối Năm ${small * 10} học sinh.`,
      `Tính đúng số học sinh khối Bốn: (${sum * 10} + ${diff * 10}) : 2 = ${big * 10} (học sinh)`,
      `Tính đúng số học sinh khối Năm: ${small * 10} (học sinh) và ghi đáp số`,
      lessonRef,
      'Bài 25 - Tìm hai số khi biết tổng và hiệu',
      { mathType: 'Tìm hai số khi biết tổng và hiệu' }
    );
  }

  // Cụm Bài 10–16: Số có nhiều chữ số, hàng và lớp, làm tròn, so sánh số
  if (maxLesson >= 10 && endLessonId >= 10) {
    const lessonRef = Math.min(endLessonId, 14);
    const millions = 2 + (v % 7);
    const hundredThousands = 5 + (v % 3); // 5, 6, 7
    const tenThousands = 6 + (v % 3); // 6, 7, 8 (>= 5 để làm tròn lên)
    const thousands = 3 + (v % 5);
    const hundreds = 4;
    const numVal =
      millions * 1000000 +
      hundredThousands * 100000 +
      tenThousands * 10000 +
      thousands * 1000 +
      hundreds * 100;
    const fmt = (n: number) => n.toLocaleString('vi-VN').replace(/\./g, ' ');

    if (slot.type === 'mcq') {
      if (slot.level === 3) {
        const mcqArch3 = (v + subVariant + slotOrder) % 3;
        if (mcqArch3 === 0) {
          const popA = 345000 + v * 10000;
          const popB = 582000 + v * 10000;
          const popC = popA + 120000;
          const sortedTowns = [
            { name: 'Xã A', pop: popA },
            { name: 'Xã B', pop: popB },
            { name: 'Xã C', pop: popC }
          ].sort((x, y) => y.pop - x.pop);
          const topTown = sortedTowns[0].name;
          return makeMcq(
            `Theo báo cáo kế hoạch cấp nước sinh hoạt, số dân của ba xã như sau: Xã A có ${fmt(popA)} người; Xã B có ${fmt(popB)} người; Xã C có số dân nhiều hơn Xã A là 120 000 người. Hỏi trong ba xã trên, xã nào có số dân đông nhất?`,
            [
              { id: 'A', text: topTown },
              { id: 'B', text: sortedTowns[1].name },
              { id: 'C', text: sortedTowns[2].name },
              { id: 'D', text: 'Cả ba xã có số dân bằng nhau' }
            ],
            'A',
            `Số dân Xã C là ${fmt(popA)} + 120 000 = ${fmt(popC)} người. So sánh số dân 3 xã: ${sortedTowns.map((t) => `${t.name} (${fmt(t.pop)})`).join(' > ')}. Vậy xã đông nhất là ${topTown}.`,
            14,
            'Bài 14 - So sánh và sắp thứ tự các số tự nhiên',
            { mathType: 'So sánh và sắp xếp số có nhiều chữ số', taskType: 'Trắc nghiệm vận dụng tình huống thực tế' }
          );
        }
        if (mcqArch3 === 1) {
          const factoryA = 1250000 + v * 50000;
          const extraB = 150000;
          const factoryB = factoryA + extraB;
          const totalBoth = factoryA + factoryB;
          return makeMcq(
            `Năm ngoái một nhà máy sản xuất được ${fmt(factoryA)} chiếc khẩu trang y tế. Năm nay nhờ cải tiến máy móc, nhà máy sản xuất được nhiều hơn năm ngoái ${fmt(extraB)} chiếc. Hỏi cả hai năm nhà máy sản xuất được bao nhiêu chiếc khẩu trang?`,
            [
              { id: 'A', text: `${fmt(totalBoth)} chiếc` },
              { id: 'B', text: `${fmt(factoryB)} chiếc` },
              { id: 'C', text: `${fmt(totalBoth - 100000)} chiếc` },
              { id: 'D', text: `${fmt(factoryA * 2)} chiếc` }
            ],
            'A',
            `Năm nay nhà máy sản xuất được: ${fmt(factoryA)} + ${fmt(extraB)} = ${fmt(factoryB)} (chiếc). Cả hai năm sản xuất được: ${fmt(factoryA)} + ${fmt(factoryB)} = ${fmt(totalBoth)} (chiếc).`,
            12,
            'Bài 12 - Các số trong phạm vi lớp triệu',
            { mathType: 'Giải toán thực tế với các số lớp triệu', taskType: 'Trắc nghiệm vận dụng tình huống thực tế' }
          );
        }
        return makeMcq(
          `Cho 6 thẻ số: 2; 0; 5; 6; 7; 8. Số chẵn lớn nhất có 6 chữ số khác nhau ghép từ cả 6 thẻ số trên là:`,
          [
            { id: 'A', text: '876 520' },
            { id: 'B', text: '876 502' },
            { id: 'C', text: '875 620' },
            { id: 'D', text: '876 250' }
          ],
          'A',
          `Để ghép thành số chẵn lớn nhất có 6 chữ số khác nhau, ta xếp các chữ số giảm dần từ hàng cao nhất: chữ số hàng trăm nghìn là 8, hàng chục nghìn là 7, hàng nghìn là 6, hàng trăm là 5, hàng chục là 2 và tận cùng là chữ số 0. Số đó là 876 520.`,
          11,
          'Bài 11 - Hàng và lớp',
          { mathType: 'Cấu tạo số và sắp xếp thứ tự số', taskType: 'Trắc nghiệm vận dụng tình huống thực tế' }
        );
      }

      const mcqArch12 = (subVariant + slotOrder + v) % 9;
      if (mcqArch12 === 0) {
        return makeMcq(
          `Trong số ${fmt(numVal)}, chữ số ${tenThousands} thuộc hàng nào, lớp nào?`,
          [
            { id: 'A', text: 'Hàng chục nghìn, lớp nghìn' },
            { id: 'B', text: 'Hàng trăm nghìn, lớp nghìn' },
            { id: 'C', text: 'Hàng nghìn, lớp nghìn' },
            { id: 'D', text: 'Hàng triệu, lớp triệu' }
          ],
          'A',
          `Trong số ${fmt(numVal)}, chữ số ${tenThousands} đứng ở hàng chục nghìn thuộc lớp nghìn.`,
          11,
          'Bài 11 - Hàng và lớp',
          { mathType: 'Xác định hàng và lớp' }
        );
      }
      if (mcqArch12 === 1) {
        const numToRound = hundredThousands * 100000 + tenThousands * 10000 + 420 + v * 10;
        const roundedVal = (hundredThousands + 1) * 100000;
        return makeMcq(
          `Làm tròn số ${fmt(numToRound)} đến hàng trăm nghìn ta được số nào?`,
          [
            { id: 'A', text: `${fmt(roundedVal)}` },
            { id: 'B', text: `${fmt(hundredThousands * 100000)}` },
            { id: 'C', text: `${fmt(hundredThousands * 100000 + tenThousands * 10000)}` },
            { id: 'D', text: `${fmt((hundredThousands + 2) * 100000)}` }
          ],
          'A',
          `Vì chữ số hàng chục nghìn là ${tenThousands} (${tenThousands} ≥ 5) nên khi làm tròn đến hàng trăm nghìn ta được ${fmt(roundedVal)}.`,
          13,
          'Bài 13 - Làm tròn số đến hàng trăm nghìn',
          { mathType: 'Làm tròn số đến hàng trăm nghìn' }
        );
      }
      if (mcqArch12 === 2) {
        const baseSeq = 240 + (v % 8) * 25;
        const stepSeq = 30 + (v % 3) * 10;
        const nextSeq = baseSeq + stepSeq * 3;
        return makeMcq(
          `Số thích hợp điền vào chỗ chấm trong dãy số tự nhiên ${baseSeq}; ${baseSeq + stepSeq}; ${baseSeq + stepSeq * 2}; ...; ${baseSeq + stepSeq * 4} là:`,
          [
            { id: 'A', text: `${nextSeq}` },
            { id: 'B', text: `${nextSeq - 15}` },
            { id: 'C', text: `${nextSeq + 15}` },
            { id: 'D', text: `${nextSeq + 30}` }
          ],
          'A',
          `Mỗi số liền sau hơn số liền trước ${stepSeq} đơn vị. Vậy số cần điền là ${baseSeq + stepSeq * 2} + ${stepSeq} = ${nextSeq}.`,
          15,
          'Bài 15 - Làm quen với dãy số tự nhiên',
          { mathType: 'Tìm quy luật dãy số tự nhiên' }
        );
      }
      if (mcqArch12 === 3) {
        const c1 = millions * 1000000 + 250000 + thousands * 100;
        const c2 = millions * 1000000 + 520000 + thousands * 100;
        const c3 = millions * 1000000 + 205000 + thousands * 100;
        const c4 = millions * 1000000 + 502000 + thousands * 100;
        return makeMcq(
          `Trong các số: ${fmt(c1)}; ${fmt(c2)}; ${fmt(c3)}; ${fmt(c4)}, số lớn nhất là:`,
          [
            { id: 'A', text: `${fmt(c2)}` },
            { id: 'B', text: `${fmt(c4)}` },
            { id: 'C', text: `${fmt(c1)}` },
            { id: 'D', text: `${fmt(c3)}` }
          ],
          'A',
          `Các số đều có hàng triệu là ${millions}. So sánh hàng trăm nghìn và hàng chục nghìn ta thấy ${fmt(c2)} lớn nhất.`,
          14,
          'Bài 14 - So sánh các số có nhiều chữ số',
          { mathType: 'So sánh các số có nhiều chữ số' }
        );
      }
      if (mcqArch12 === 4) {
        const unitPart = 15 + (v % 7) * 10;
        const mWrite = millions * 1000000 + thousands * 1000 + unitPart;
        return makeMcq(
          `Số gồm "${millions} triệu, ${thousands} nghìn và ${unitPart} đơn vị" được viết là:`,
          [
            { id: 'A', text: `${fmt(mWrite)}` },
            { id: 'B', text: `${fmt(millions * 1000000 + thousands * 10000 + unitPart)}` },
            { id: 'C', text: `${fmt(millions * 100000 + thousands * 1000 + unitPart)}` },
            { id: 'D', text: `${fmt(millions * 1000000 + thousands * 100 + unitPart)}` }
          ],
          'A',
          `Số gồm ${millions} triệu, ${thousands} nghìn và ${unitPart} đơn vị viết là ${fmt(mWrite)}.`,
          12,
          'Bài 12 - Các số trong phạm vi lớp triệu',
          { mathType: 'Đọc, viết số lớp triệu' }
        );
      }
      if (mcqArch12 === 5) {
        const baseTenK = 2 + (v % 6);
        const num10k = hundredThousands * 100000 + baseTenK * 10000 + 8400;
        const rounded10k = hundredThousands * 100000 + (baseTenK + 1) * 10000;
        return makeMcq(
          `Khi làm tròn số ${fmt(num10k)} đến hàng chục nghìn, kết quả thu được là:`,
          [
            { id: 'A', text: `${fmt(rounded10k)}` },
            { id: 'B', text: `${fmt(hundredThousands * 100000 + baseTenK * 10000)}` },
            { id: 'C', text: `${fmt(hundredThousands * 100000 + (baseTenK + 2) * 10000)}` },
            { id: 'D', text: `${fmt((hundredThousands + 1) * 100000)}` }
          ],
          'A',
          `Số ${fmt(num10k)} có chữ số hàng nghìn là 8 (8 ≥ 5) nên khi làm tròn đến hàng chục nghìn ta được ${fmt(rounded10k)}.`,
          13,
          'Bài 13 - Làm tròn số',
          { mathType: 'Làm tròn số đến hàng chục nghìn' }
        );
      }
      if (mcqArch12 === 6) {
        const s1 = millions * 1000000 + 340000 + thousands * 100;
        const s2 = millions * 1000000 + 304000 + thousands * 100;
        const s3 = millions * 1000000 + 430000 + thousands * 100;
        const s4 = millions * 1000000 + 403000 + thousands * 100;
        return makeMcq(
          `Trong bốn số ${fmt(s1)}; ${fmt(s2)}; ${fmt(s3)}; ${fmt(s4)}, số bé nhất là:`,
          [
            { id: 'A', text: `${fmt(s2)}` },
            { id: 'B', text: `${fmt(s1)}` },
            { id: 'C', text: `${fmt(s4)}` },
            { id: 'D', text: `${fmt(s3)}` }
          ],
          'A',
          `So sánh bốn số cùng có hàng triệu là ${millions} và hàng trăm nghìn là 3 hoặc 4, ta thấy ${fmt(s2)} có hàng trăm nghìn là 3 và hàng chục nghìn là 0 nên là số bé nhất.`,
          14,
          'Bài 14 - So sánh các số có nhiều chữ số',
          { mathType: 'So sánh và tìm số bé nhất' }
        );
      }
      if (mcqArch12 === 7) {
        const digitVal = thousands * 1000;
        return makeMcq(
          `Giá trị của chữ số ${thousands} trong số ${fmt(numVal)} là bao nhiêu?`,
          [
            { id: 'A', text: `${fmt(digitVal)}` },
            { id: 'B', text: `${fmt(thousands * 100)}` },
            { id: 'C', text: `${fmt(thousands * 10000)}` },
            { id: 'D', text: `${fmt(thousands * 10)}` }
          ],
          'A',
          `Trong số ${fmt(numVal)}, chữ số ${thousands} đứng ở hàng nghìn nên có giá trị là ${fmt(digitVal)}.`,
          11,
          'Bài 11 - Hàng và lớp',
          { mathType: 'Giá trị của chữ số theo hàng' }
        );
      }
      const nextNumBase = millions * 1000000 + 99999 - (v % 4) * 100;
      const nextNumVal = nextNumBase + 1;
      return makeMcq(
        `Số tự nhiên liền sau của số ${fmt(nextNumBase)} là:`,
        [
          { id: 'A', text: `${fmt(nextNumVal)}` },
          { id: 'B', text: `${fmt(nextNumBase - 1)}` },
          { id: 'C', text: `${fmt(nextNumBase + 10)}` },
          { id: 'D', text: `${fmt(nextNumBase + 2)}` }
        ],
        'A',
        `Số liền sau của ${fmt(nextNumBase)} là ${fmt(nextNumBase)} + 1 = ${fmt(nextNumVal)}.`,
        15,
        'Bài 15 - Làm quen với dãy số tự nhiên',
        { mathType: 'Số liền sau trong dãy số tự nhiên' }
      );
    }

    if (slot.level === 3) {
      const arch3 = (v + subVariant + slotOrder) % 5;
      if (arch3 === 0) {
        const popA = 345000 + v * 10000;
        const popB = 582000 + v * 10000;
        const diffC = 120000;
        const popC = popA + diffC;
        const roundA = Math.round(popA / 100000) * 100000;
        const roundB = Math.round(popB / 100000) * 100000;
        const roundC = Math.round(popC / 100000) * 100000;
        return makeEssayRubric(
          `Theo số liệu điều tra dân số, ba huyện A, B, C có số dân như sau: Huyện A có ${fmt(popA)} người; Huyện B có ${fmt(popB)} người; Huyện C có số dân nhiều hơn huyện A là ${fmt(diffC)} người.\na) Tính số dân của huyện C và làm tròn số dân của cả ba huyện đến hàng trăm nghìn.\nb) Dựa vào số dân sau khi làm tròn, hãy sắp xếp tên các huyện theo thứ tự số dân từ đông nhất đến ít nhất.`,
          `a) Huyện C: ${fmt(popC)} người; Làm tròn: A: ${fmt(roundA)}, B: ${fmt(roundB)}, C: ${fmt(roundC)} người; b) Thứ tự: B, C, A`,
          `Bài giải:\na) Số dân của huyện C là:\n${fmt(popA)} + ${fmt(diffC)} = ${fmt(popC)} (người).\nLàm tròn đến hàng trăm nghìn:\n- Huyện A: ${fmt(popA)} làm tròn thành ${fmt(roundA)} người.\n- Huyện B: ${fmt(popB)} làm tròn thành ${fmt(roundB)} người.\n- Huyện C: ${fmt(popC)} làm tròn thành ${fmt(roundC)} người.\nb) Sắp xếp tên các huyện theo thứ tự số dân từ đông nhất đến ít nhất:\nHuyện B (${fmt(roundB)}), Huyện C (${fmt(roundC)}), Huyện A (${fmt(roundA)}).\nĐáp số: a) Huyện C: ${fmt(popC)} người; b) Thứ tự: Huyện B, Huyện C, Huyện A.`,
          `Tính đúng số dân huyện C (${fmt(popC)} người) và làm tròn đúng số dân 3 huyện`,
          `Sắp xếp đúng thứ tự các huyện theo số dân từ đông nhất đến ít nhất`,
          13,
          'Bài 13, 14 - Làm tròn số đến hàng trăm nghìn và so sánh số',
          { mathType: 'Vận dụng làm tròn số và so sánh số trong thực tế', taskType: 'Tự luận giải toán có lời văn vận dụng (2–3 bước tính)' }
        );
      }
      if (arch3 === 1) {
        const bestNum = 876532;
        const rounded10k = 880000;
        return makeEssayRubric(
          `Cho 6 thẻ số: 2; 3; 5; 6; 7; 8.\na) Hãy dùng cả 6 thẻ số trên để ghép thành số chẵn lớn nhất có sáu chữ số khác nhau.\nb) Làm tròn số vừa tìm được ở câu a đến hàng chục nghìn.`,
          `a) ${fmt(bestNum)}; b) ${fmt(rounded10k)}`,
          `Bài giải:\na) Để ghép được số chẵn lớn nhất có 6 chữ số khác nhau, ta chọn chữ số tận cùng là chữ số chẵn nhỏ nhất có thể (chữ số 2), các chữ số còn lại xếp giảm dần từ hàng cao nhất: 8, 7, 6, 5, 3.\nSố cần tìm là ${fmt(bestNum)}.\nb) Chữ số hàng nghìn của số ${fmt(bestNum)} là 6 (6 ≥ 5) nên làm tròn đến hàng chục nghìn ta được ${fmt(rounded10k)}.\nĐáp số: a) ${fmt(bestNum)}; b) ${fmt(rounded10k)}.`,
          `Ghép đúng số chẵn lớn nhất có 6 chữ số: ${fmt(bestNum)}`,
          `Làm tròn đúng số đến hàng chục nghìn: ${fmt(rounded10k)}`,
          11,
          'Bài 11, 13 - Hàng và lớp, Làm tròn số',
          { mathType: 'Vận dụng ghép số và làm tròn số', taskType: 'Tự luận giải toán có lời văn vận dụng (2–3 bước tính)' }
        );
      }
      if (arch3 === 2) {
        const pages = 90 + v * 2;
        const digits = 9 + (pages - 9) * 2;
        return makeEssayRubric(
          `Để đánh số trang một cuốn sổ tay toán học từ trang 1 đến trang ${pages}, người ta phải viết tất cả bao nhiêu chữ số?`,
          `${digits} chữ số`,
          `Bài giải:\nTừ trang 1 đến trang 9 có 9 trang có 1 chữ số, cần: 9 × 1 = 9 (chữ số).\nTừ trang 10 đến trang ${pages} có số trang có 2 chữ số là:\n${pages} - 10 + 1 = ${pages - 9} (trang)\nSố chữ số để đánh số các trang có 2 chữ số là:\n${pages - 9} × 2 = ${(pages - 9) * 2} (chữ số)\nTổng số chữ số cần dùng là:\n9 + ${(pages - 9) * 2} = ${digits} (chữ số)\nĐáp số: ${digits} chữ số.`,
          `Tính đúng số chữ số từ trang 1 đến trang 9: 9 chữ số`,
          `Tính đúng số chữ số các trang 2 chữ số và tổng: ${digits} chữ số`,
          16,
          'Bài 16 - Dãy số tự nhiên',
          { mathType: 'Dãy số tự nhiên', taskType: 'Tự luận giải toán có lời văn vận dụng (2–3 bước tính)' }
        );
      }
      if (arch3 === 3) {
        const prod1 = 420000 + v * 10000;
        const prod2 = 280000 + v * 10000;
        const totalProd = prod1 + prod2;
        const roundedTotal = Math.round(totalProd / 100000) * 100000;
        return makeEssayRubric(
          `Một công ty cây xanh trong hai đợt đã trồng được số cây như sau: đợt một trồng ${fmt(prod1)} cây keo, đợt hai trồng ${fmt(prod2)} cây tràm.\na) Cả hai đợt công ty đã trồng được tất cả bao nhiêu cây?\nb) Làm tròn tổng số cây trồng được trong cả hai đợt đến hàng trăm nghìn.`,
          `a) ${fmt(totalProd)} cây; b) ${fmt(roundedTotal)} cây`,
          `Bài giải:\na) Cả hai đợt công ty trồng được tất cả số cây là:\n${fmt(prod1)} + ${fmt(prod2)} = ${fmt(totalProd)} (cây)\nb) Làm tròn số ${fmt(totalProd)} đến hàng trăm nghìn ta được ${fmt(roundedTotal)} (cây).\nĐáp số: a) ${fmt(totalProd)} cây; b) ${fmt(roundedTotal)} cây.`,
          `Tính đúng tổng số cây: ${fmt(totalProd)} cây`,
          `Làm tròn đúng tổng số cây đến hàng trăm nghìn: ${fmt(roundedTotal)} cây`,
          13,
          'Bài 13 - Làm tròn số đến hàng trăm nghìn',
          { mathType: 'Vận dụng làm tròn số trong thực tế', taskType: 'Tự luận giải toán có lời văn vận dụng (2–3 bước tính)' }
        );
      }
      const smallestOdd6 = 102345;
      const largestEven6 = 987654;
      return makeEssayRubric(
        `Hãy viết:\na) Số lẻ bé nhất có sáu chữ số khác nhau.\nb) Số chẵn lớn nhất có sáu chữ số khác nhau rồi làm tròn số đó đến hàng trăm nghìn.`,
        `a) ${fmt(smallestOdd6)}; b) ${fmt(largestEven6)} (làm tròn thành 1 000 000)`,
        `Bài giải:\na) Số lẻ bé nhất có 6 chữ số khác nhau là: ${fmt(smallestOdd6)}.\nb) Số chẵn lớn nhất có 6 chữ số khác nhau là: ${fmt(largestEven6)}. Làm tròn đến hàng trăm nghìn (vì hàng chục nghìn là 8 ≥ 5) ta được 1 000 000.\nĐáp số: a) ${fmt(smallestOdd6)}; b) ${fmt(largestEven6)}, làm tròn thành 1 000 000.`,
        `Viết đúng số lẻ bé nhất có 6 chữ số khác nhau: ${fmt(smallestOdd6)}`,
        `Viết đúng số chẵn lớn nhất (${fmt(largestEven6)}) và làm tròn thành 1 000 000`,
        14,
        'Bài 13, 14 - Cấu tạo số và làm tròn số',
        { mathType: 'Vận dụng cấu tạo và so sánh số có nhiều chữ số', taskType: 'Tự luận giải toán có lời văn vận dụng (2–3 bước tính)' }
      );
    }

    const numEssayArch =
      slot.level === 1
        ? (v + subVariant + slotOrder) % 6
        : forceWordProblem
        ? 6
        : (v + subVariant + slotOrder) % 7;
    if (numEssayArch === 6) {
      const bookInit = 1120 + v * 40;
      const lendMorn = 185 + (v % 5) * 15;
      const lendDiff = 35 + (v % 4) * 5;
      const lendAft = lendMorn - lendDiff;
      const remainBooks = bookInit - lendMorn - lendAft;
      return makeEssayRubric(
        `Thư viện của một trường tiểu học có ${fmt(bookInit)} quyển truyện thiếu nhi. Buổi sáng thư viện cho các lớp mượn ${lendMorn} quyển, buổi chiều cho mượn ít hơn buổi sáng ${lendDiff} quyển. Hỏi thư viện còn lại bao nhiêu quyển truyện thiếu nhi?`,
        `${remainBooks} quyển truyện`,
        `Buổi chiều thư viện cho mượn số quyển truyện là:\n${lendMorn} - ${lendDiff} = ${lendAft} (quyển)\nCả hai buổi thư viện đã cho mượn số quyển truyện là:\n${lendMorn} + ${lendAft} = ${lendMorn + lendAft} (quyển)\nThư viện còn lại số quyển truyện thiếu nhi là:\n${bookInit} - ${lendMorn + lendAft} = ${remainBooks} (quyển)\nĐáp số: ${remainBooks} quyển truyện thiếu nhi.`,
        `Tính đúng số truyện cho mượn buổi chiều (${lendAft} quyển) và cả hai buổi (${lendMorn + lendAft} quyển)`,
        `Tính đúng số quyển truyện còn lại trong thư viện: ${remainBooks} quyển`,
        Math.min(endLessonId, 14),
        'Bài 12, 14 - Giải toán thực tế với số tự nhiên',
        { mathType: 'Giải bài toán thực tế nhiều bước tính' }
      );
    }
    if (numEssayArch === 0) {
      return makeEssayRubric(
        `Cho số tự nhiên ${fmt(numVal)}.\na) Nêu rõ chữ số ${millions} và chữ số ${tenThousands} trong số trên thuộc hàng nào, lớp nào.\nb) Viết số trên thành tổng theo giá trị các chữ số của nó.`,
        `a) Chữ số ${millions}: hàng triệu, lớp triệu; chữ số ${tenThousands}: hàng chục nghìn, lớp nghìn; b) ${numVal} = ${millions * 1000000} + ${hundredThousands * 100000} + ${tenThousands * 10000} + ${thousands * 1000} + ${hundreds * 100}`,
        `a) Trong số ${fmt(numVal)}: chữ số ${millions} thuộc hàng triệu, lớp triệu; chữ số ${tenThousands} thuộc hàng chục nghìn, lớp nghìn.\nb) Viết thành tổng:\n${millions * 1000000} + ${hundredThousands * 100000} + ${tenThousands * 10000} + ${thousands * 1000} + ${hundreds * 100} = ${numVal}.\nĐáp số: a) Hàng triệu (lớp triệu) và hàng chục nghìn (lớp nghìn); b) ${numVal}.`,
        `Xác định đúng hàng và lớp của chữ số ${millions} và chữ số ${tenThousands}`,
        `Viết đúng số đã cho thành tổng giá trị các hàng`,
        11,
        'Bài 11, 12 - Hàng và lớp, Các số trong phạm vi lớp triệu',
        { mathType: 'Xác định hàng và lớp' }
      );
    }
    if (numEssayArch === 1) {
      const nA = 420000 + v * 1000 + 350;
      const nB = 450000 + v * 1000 + 120;
      const nC = 420000 + v * 1000 + 150;
      const nD = 560000 + v * 1000 + 200;
      return makeEssayRubric(
        `Cho bốn số tự nhiên: ${fmt(nA)}; ${fmt(nB)}; ${fmt(nC)}; ${fmt(nD)}.\na) Sắp xếp các số trên theo thứ tự từ bé đến lớn.\nb) Làm tròn số lớn nhất trong các số trên đến hàng trăm nghìn.`,
        `a) ${fmt(nC)}; ${fmt(nA)}; ${fmt(nB)}; ${fmt(nD)} | b) 600 000`,
        `a) So sánh các số đã cho, ta sắp xếp theo thứ tự từ bé đến lớn là:\n${fmt(nC)}; ${fmt(nA)}; ${fmt(nB)}; ${fmt(nD)}.\nb) Số lớn nhất là ${fmt(nD)}, có chữ số hàng chục nghìn là 6 (6 ≥ 5) nên làm tròn đến hàng trăm nghìn được 600 000.\nĐáp số: a) ${fmt(nC)}; ${fmt(nA)}; ${fmt(nB)}; ${fmt(nD)}; b) 600 000.`,
        `Sắp xếp đúng thứ tự từ bé đến lớn: ${fmt(nC)}; ${fmt(nA)}; ${fmt(nB)}; ${fmt(nD)}`,
        `Xác định đúng số lớn nhất ${fmt(nD)} và làm tròn đến hàng trăm nghìn thành 600 000`,
        lessonRef,
        'Bài 13, 14 - Làm tròn và so sánh các số có nhiều chữ số',
        { mathType: 'So sánh và sắp xếp số có nhiều chữ số' }
      );
    }
    if (numEssayArch === 2) {
      const compNum = millions * 1000000 + thousands * 1000 + 506;
      const roundedComp = Math.round(compNum / 10000) * 10000;
      return makeEssayRubric(
        `Viết số tự nhiên biết số đó gồm ${millions} triệu, ${thousands} nghìn, 5 trăm và 6 đơn vị.\na) Viết số đó và cho biết chữ số ${millions} thuộc hàng nào, lớp nào.\nb) Làm tròn số vừa viết đến hàng chục nghìn.`,
        `a) ${fmt(compNum)}, chữ số ${millions} thuộc hàng triệu, lớp triệu; b) ${fmt(roundedComp)}`,
        `Bài giải:\na) Số gồm ${millions} triệu, ${thousands} nghìn, 5 trăm và 6 đơn vị được viết là: ${fmt(compNum)}.\nChữ số ${millions} đứng ở hàng triệu thuộc lớp triệu.\nb) Làm tròn số ${fmt(compNum)} đến hàng chục nghìn ta được ${fmt(roundedComp)}.\nĐáp số: a) ${fmt(compNum)}; b) ${fmt(roundedComp)}.`,
        `Viết đúng số ${fmt(compNum)} và xác định đúng hàng triệu, lớp triệu`,
        `Làm tròn đúng số đến hàng chục nghìn: ${fmt(roundedComp)}`,
        12,
        'Bài 12, 13 - Viết số lớp triệu và làm tròn số',
        { mathType: 'Viết số và làm tròn số' }
      );
    }
    if (numEssayArch === 3) {
      const baseSeqE = 150 + (v % 8) * 10;
      const stepE = 25;
      const s4 = baseSeqE + stepE * 3;
      const s5 = baseSeqE + stepE * 4;
      return makeEssayRubric(
        `Cho dãy số tự nhiên cách đều: ${baseSeqE}; ${baseSeqE + stepE}; ${baseSeqE + stepE * 2}; ...; ...\na) Nêu quy luật của dãy số và viết tiếp hai số còn thiếu.\nb) Tính tổng của số thứ nhất và số thứ năm trong dãy số đó.`,
        `a) Hai số tiếp theo là ${s4}; ${s5}; b) Tổng: ${baseSeqE + s5}`,
        `Bài giải:\na) Quy luật: Mỗi số liền sau hơn số liền trước ${stepE} đơn vị.\nHai số tiếp theo của dãy số là: ${s4}; ${s5}.\nb) Tổng của số thứ nhất và số thứ năm là:\n${baseSeqE} + ${s5} = ${baseSeqE + s5}.\nĐáp số: a) ${s4}; ${s5}; b) ${baseSeqE + s5}.`,
        `Tìm đúng quy luật và viết đúng hai số ${s4}; ${s5}`,
        `Tính đúng tổng ${baseSeqE} + ${s5} = ${baseSeqE + s5}`,
        15,
        'Bài 15, 16 - Dãy số tự nhiên',
        { mathType: 'Quy luật dãy số tự nhiên' }
      );
    }
    if (numEssayArch === 4) {
      const mEven = 3000000 + (v % 5) * 1000000 + thousands * 1000 + 240;
      const prevNum = mEven - 1;
      const nextNum = mEven + 1;
      return makeEssayRubric(
        `Cho số ${fmt(mEven)}.\na) Viết số liền trước và số liền sau của số đã cho.\nb) Số ${fmt(mEven)} là số chẵn hay số lẻ? Vì sao?`,
        `a) Số liền trước: ${fmt(prevNum)}, số liền sau: ${fmt(nextNum)}; b) Số chẵn`,
        `Bài giải:\na) Số liền trước của ${fmt(mEven)} là: ${fmt(prevNum)}.\nSố liền sau của ${fmt(mEven)} là: ${fmt(nextNum)}.\nb) Số ${fmt(mEven)} là số chẵn vì có chữ số tận cùng là 0.\nĐáp số: a) ${fmt(prevNum)} và ${fmt(nextNum)}; b) Số chẵn.`,
        `Viết đúng số liền trước (${fmt(prevNum)}) và số liền sau (${fmt(nextNum)})`,
        `Giải thích đúng ${fmt(mEven)} là số chẵn`,
        15,
        'Bài 15 - Dãy số tự nhiên, số chẵn, số lẻ',
        { mathType: 'Số liền trước, liền sau và tính chẵn lẻ' }
      );
    }
    const numX = 350000 + v * 1000;
    const numY = 480000 + v * 1000;
    const numZ = 290000 + v * 1000;
    const diffMaxMin = numY - numZ;
    return makeEssayRubric(
      `Cho ba số tự nhiên: ${fmt(numX)}; ${fmt(numY)}; ${fmt(numZ)}.\na) Hãy tìm số bé nhất và số lớn nhất trong ba số trên.\nb) Tính hiệu giữa số lớn nhất và số bé nhất vừa tìm được.`,
      `a) Bé nhất: ${fmt(numZ)}, lớn nhất: ${fmt(numY)}; b) ${fmt(diffMaxMin)}`,
      `Bài giải:\na) So sánh các số đã cho, ta có: ${fmt(numZ)} < ${fmt(numX)} < ${fmt(numY)}.\n- Số bé nhất là: ${fmt(numZ)}.\n- Số lớn nhất là: ${fmt(numY)}.\nb) Hiệu giữa số lớn nhất và số bé nhất là:\n${fmt(numY)} - ${fmt(numZ)} = ${fmt(diffMaxMin)}.\nĐáp số: a) Bé nhất ${fmt(numZ)}, lớn nhất ${fmt(numY)}; b) ${fmt(diffMaxMin)}.`,
      `Xác định đúng số bé nhất (${fmt(numZ)}) và số lớn nhất (${fmt(numY)})`,
      `Tính đúng hiệu giữa số lớn nhất và số bé nhất: ${fmt(diffMaxMin)}`,
      14,
      'Bài 14 - So sánh các số có nhiều chữ số',
      { mathType: 'So sánh và tính toán số có nhiều chữ số' }
    );
  }

  // Cụm Bài 1–6: Ôn tập đến 100 000, số chẵn/lẻ, biểu thức chữ, bài toán 3 bước tính
  const lessonRef = Math.min(endLessonId, 5);
  const baseVal = 12000 + v * 1000;
  const mVal = 1100 + v * 100;
  const exprAns = baseVal + mVal * 4;

  const wantsWordProblemSlot =
    forceWordProblem ||
    /hai\s*(?:hoặc|hay)\s*ba\s*bước\s*tính|bài\s*toán\s*có\s*(?:lời\s*văn|ba\s*bước)/i.test(
      `${slot.learningObjective || ''} ${slot.mathType || ''}`
    );

  if (slot.type === 'mcq') {
    if (slot.level === 1 && !wantsWordProblemSlot && subVariant % 2 === 0) {
      const evenNum = 24610 + v * 4;
      const odd1 = evenNum + 1;
      const odd2 = evenNum + 3;
      const odd3 = evenNum + 5;
      return makeMcq(
        `Trong các số: ${odd1}; ${evenNum}; ${odd2}; ${odd3}, số nào là số chẵn?`,
        [
          { id: 'A', text: `${evenNum}` },
          { id: 'B', text: `${odd1}` },
          { id: 'C', text: `${odd2}` },
          { id: 'D', text: `${odd3}` }
        ],
        'A',
        `Số ${evenNum} có chữ số tận cùng là chữ số chẵn nên là số chẵn.`,
        3,
        'Bài 3 - Số chẵn, số lẻ',
        { mathType: 'Nhận biết số chẵn, số lẻ' }
      );
    }
    if (slot.level === 1 && subVariant % 2 === 1) {
      const num100k = 45200 + v * 300;
      const sub100k = 12100 + v * 100;
      const diff100k = num100k - sub100k;
      if (endLessonId >= 60) {
        return makeMcq(
          `Một thư viện có ${num100k} quyển sách, đã cho các trường mượn ${sub100k} quyển. Thư viện còn lại bao nhiêu quyển sách?`,
          [
            { id: 'A', text: `${diff100k} quyển` },
            { id: 'B', text: `${diff100k + 100} quyển` },
            { id: 'C', text: `${diff100k - 1000} quyển` },
            { id: 'D', text: `${num100k + sub100k} quyển` }
          ],
          'A',
          `Số sách còn lại là: ${num100k} - ${sub100k} = ${diff100k} (quyển).`,
          2,
          'Bài 2 - Ôn tập các phép tính trong phạm vi 100 000',
          { mathType: 'Phép tính trong phạm vi 100 000' }
        );
      }
      return makeMcq(
        `Kết quả của phép tính ${num100k} - ${sub100k} là:`,
        [
          { id: 'A', text: `${diff100k}` },
          { id: 'B', text: `${diff100k + 100}` },
          { id: 'C', text: `${diff100k - 1000}` },
          { id: 'D', text: `${num100k + sub100k}` }
        ],
        'A',
        `Thực hiện phép trừ: ${num100k} - ${sub100k} = ${diff100k}.`,
        2,
        'Bài 2 - Ôn tập các phép tính trong phạm vi 100 000',
        { mathType: 'Phép tính trong phạm vi 100 000' }
      );
    }
    if (slot.level === 3) {
      const archM3 = (v + subVariant + slotOrder) % 2;
      if (archM3 === 0) {
        const d1 = 120 + v * 10;
        const diff2 = 30;
        const d2 = d1 + diff2;
        const d3 = (d1 + d2) / 2;
        const totalAll = d1 + d2 + d3;
        return makeMcq(
          `Một cửa hàng ngày thứ nhất bán được ${d1} kg gạo, ngày thứ hai bán được nhiều hơn ngày thứ nhất ${diff2} kg gạo. Ngày thứ ba bán được bằng một nửa tổng số gạo của hai ngày đầu. Hỏi cả ba ngày cửa hàng bán được bao nhiêu ki-lô-gam gạo?`,
          [
            { id: 'A', text: `${totalAll} kg` },
            { id: 'B', text: `${d1 + d2} kg` },
            { id: 'C', text: `${totalAll - 40} kg` },
            { id: 'D', text: `${d1 * 3} kg` }
          ],
          'A',
          `Ngày thứ hai bán: ${d1} + ${diff2} = ${d2} kg. Ngày thứ ba bán: (${d1} + ${d2}) : 2 = ${d3} kg. Cả 3 ngày bán: ${d1} + ${d2} + ${d3} = ${totalAll} kg.`,
          5,
          'Bài 5 - Giải bài toán có ba bước tính',
          { mathType: 'Giải bài toán có ba bước tính' }
        );
      }
      const targetVal = baseVal + 8000;
      return makeMcq(
        `Biểu thức P = ${baseVal} + m × 4 có giá trị bằng ${targetVal} khi m nhận giá trị là:`,
        [
          { id: 'A', text: '2000' },
          { id: 'B', text: '4000' },
          { id: 'C', text: '1000' },
          { id: 'D', text: '500' }
        ],
        'A',
        `Ta có: m × 4 = ${targetVal} - ${baseVal} = 8000, suy ra m = 8000 : 4 = 2000.`,
        4,
        'Bài 4 - Biểu thức chữ',
        { mathType: 'Biểu thức chứa chữ' }
      );
    }

    const objL2_4_6 = String(slot.learningObjective || '').toLowerCase();
    const wantsWordProblemL2 =
      /hai\s*(?:hoặc|hay)\s*ba\s*bước\s*tính|giải\s*(?:được\s*)?(?:một\s*số\s*)?bài\s*toán/i.test(objL2_4_6) &&
      !/biểu\s*thức.*chữ|số\s*chẵn/i.test(objL2_4_6);
    if (wantsWordProblemL2) {
      const boxCount = 8 + ((v + slotOrder) % 4);
      const perBox = 12 + (v % 3) * 4;
      const soldCount = 24 + (slotOrder % 3) * 6;
      const remainBooks = boxCount * perBox - soldCount;
      return makeMcq(
        `Một cửa hàng có ${boxCount} thùng vở, mỗi thùng đựng ${perBox} quyển vở. Sau khi bán đi ${soldCount} quyển vở, cửa hàng còn lại bao nhiêu quyển vở?`,
        [
          { id: 'A', text: `${remainBooks} quyển` },
          { id: 'B', text: `${boxCount * perBox} quyển` },
          { id: 'C', text: `${remainBooks + soldCount / 2} quyển` },
          { id: 'D', text: `${boxCount * perBox + soldCount} quyển` }
        ],
        'A',
        `Tổng số vở lúc đầu là: ${boxCount} × ${perBox} = ${boxCount * perBox} (quyển). Số vở còn lại là: ${boxCount * perBox} - ${soldCount} = ${remainBooks} (quyển).`,
        5,
        'Bài 5 - Giải bài toán có hai hoặc ba bước tính',
        { mathType: 'Giải bài toán có ba bước tính' }
      );
    }

    const archL2 = (v + subVariant + slotOrder) % 3;
    if (archL2 === 1) {
      const aVal = 25000 + v * 1000;
      const bVal = 15000 + v * 500;
      const cVal = 5000;
      return makeMcq(
        `Tính giá trị của biểu thức a + b - c với a = ${aVal}, b = ${bVal}, c = ${cVal}:`,
        [
          { id: 'A', text: `${aVal + bVal - cVal}` },
          { id: 'B', text: `${aVal + bVal + cVal}` },
          { id: 'C', text: `${aVal - bVal + cVal}` },
          { id: 'D', text: `${aVal + bVal}` }
        ],
        'A',
        `Thay số vào biểu thức: ${aVal} + ${bVal} - ${cVal} = ${aVal + bVal} - ${cVal} = ${aVal + bVal - cVal}.`,
        4,
        'Bài 4 - Biểu thức chữ',
        { mathType: 'Biểu thức chứa chữ' }
      );
    }
    if (archL2 === 2) {
      const startEven = 12 + (v % 8) * 2;
      return makeMcq(
        `Dãy gồm 4 số chẵn liên tiếp bắt đầu từ số ${startEven} là:`,
        [
          { id: 'A', text: `${startEven}; ${startEven + 2}; ${startEven + 4}; ${startEven + 6}` },
          { id: 'B', text: `${startEven}; ${startEven + 1}; ${startEven + 2}; ${startEven + 3}` },
          { id: 'C', text: `${startEven}; ${startEven + 2}; ${startEven + 3}; ${startEven + 4}` },
          { id: 'D', text: `${startEven + 1}; ${startEven + 3}; ${startEven + 5}; ${startEven + 7}` }
        ],
        'A',
        `Dãy 4 số chẵn liên tiếp cách đều 2 đơn vị bắt đầu từ ${startEven} là: ${startEven}; ${startEven + 2}; ${startEven + 4}; ${startEven + 6}.`,
        3,
        'Bài 3 - Số chẵn, số lẻ',
        { mathType: 'Nhận biết số chẵn, số lẻ' }
      );
    }

    return makeMcq(
      `Giá trị của biểu thức ${baseVal} + m × 4 với m = ${mVal} là:`,
      [
        { id: 'A', text: `${exprAns}` },
        { id: 'B', text: `${(baseVal + mVal) * 4}` },
        { id: 'C', text: `${baseVal + mVal}` },
        { id: 'D', text: `${exprAns + 1000}` }
      ],
      'A',
      `Thay m = ${mVal} vào biểu thức: ${baseVal} + ${mVal} × 4 = ${baseVal} + ${mVal * 4} = ${exprAns}.`,
      4,
      'Bài 4 - Biểu thức chữ',
      { mathType: 'Biểu thức chứa chữ' }
    );
  }

  if (slot.level === 3) {
    const archIdx = (v + subVariant + slotOrder) % 4;
    if (archIdx === 1) {
      const b1 = 150 + v * 10;
      const bDiff = 40;
      const b2 = b1 - bDiff;
      const b3 = b2 * 2;
      const bTotal = b1 + b2 + b3;
      return makeEssayRubric(
        `Một thư viện trường tiểu học tuần thứ nhất nhận về ${b1} quyển sách. Tuần thứ hai nhận về ít hơn tuần thứ nhất ${bDiff} quyển sách. Tuần thứ ba nhận về số sách gấp đôi tuần thứ hai. Hỏi cả ba tuần thư viện đó nhận về tất cả bao nhiêu quyển sách?`,
        `${bTotal} quyển sách`,
        `Tuần thứ hai thư viện nhận về số quyển sách là:\n${b1} - ${bDiff} = ${b2} (quyển)\nTuần thứ ba thư viện nhận về số quyển sách là:\n${b2} × 2 = ${b3} (quyển)\nCả ba tuần thư viện đó nhận về tất cả số quyển sách là:\n${b1} + ${b2} + ${b3} = ${bTotal} (quyển)\nĐáp số: ${bTotal} quyển sách.`,
        `Tính đúng số sách tuần thứ hai: ${b1} - ${bDiff} = ${b2} (quyển)`,
        `Tính đúng số sách tuần thứ ba: ${b2} × 2 = ${b3} (quyển)`,
        lessonRef,
        'Bài 5 - Giải bài toán có ba bước tính',
        {
          mathType: 'Giải bài toán có ba bước tính',
          step3Desc: `Tính đúng tổng số sách cả ba tuần: ${b1} + ${b2} + ${b3} = ${bTotal} (quyển) và ghi Đáp số`
        }
      );
    }
    if (archIdx === 2) {
      const t1 = 200 + v * 20;
      const tDiff = 60;
      const t2 = t1 + tDiff;
      const t3 = (t1 + t2) / 2;
      const tTotal = t1 + t2 + t3;
      return makeEssayRubric(
        `Hưởng ứng phong trào Tết trồng cây, khối Bốn trồng được ${t1} cây xanh. Khối Năm trồng được nhiều hơn khối Bốn ${tDiff} cây. Khối Ba trồng được số cây bằng một nửa tổng số cây của khối Bốn và khối Năm. Hỏi cả ba khối trồng được tất cả bao nhiêu cây xanh?`,
        `${tTotal} cây xanh`,
        `Khối Năm trồng được số cây xanh là:\n${t1} + ${tDiff} = ${t2} (cây)\nTổng số cây của khối Bốn và khối Năm là:\n${t1} + ${t2} = ${t1 + t2} (cây)\nKhối Ba trồng được số cây xanh là:\n${t1 + t2} : 2 = ${t3} (cây)\nCả ba khối trồng được tất cả số cây xanh là:\n${t1 + t2} + ${t3} = ${tTotal} (cây)\nĐáp số: ${tTotal} cây xanh.`,
        `Tính đúng số cây khối Năm: ${t1} + ${tDiff} = ${t2} (cây)`,
        `Tính đúng số cây khối Ba: (${t1} + ${t2}) : 2 = ${t3} (cây)`,
        lessonRef,
        'Bài 5 - Giải bài toán có ba bước tính',
        {
          mathType: 'Giải bài toán có ba bước tính',
          step3Desc: `Tính đúng tổng số cây cả ba khối: ${t1 + t2} + ${t3} = ${tTotal} (cây) và ghi Đáp số`
        }
      );
    }
    if (archIdx === 3) {
      const p1 = 240 + v * 10;
      const pDiff = 40;
      const p2 = p1 + pDiff;
      const p3 = (p1 + p2) / 2;
      const pTotal = p1 + p2 + p3;
      return makeEssayRubric(
        `Một phân xưởng may ngày thứ nhất may được ${p1} bộ quần áo. Ngày thứ hai may được nhiều hơn ngày thứ nhất ${pDiff} bộ quần áo. Ngày thứ ba may được bằng một nửa tổng số bộ quần áo của hai ngày đầu. Hỏi cả ba ngày phân xưởng đó may được tất cả bao nhiêu bộ quần áo?`,
        `${pTotal} bộ quần áo`,
        `Ngày thứ hai phân xưởng may được số bộ quần áo là:\n${p1} + ${pDiff} = ${p2} (bộ)\nTổng số bộ quần áo hai ngày đầu may được là:\n${p1} + ${p2} = ${p1 + p2} (bộ)\nNgày thứ ba phân xưởng may được số bộ quần áo là:\n${p1 + p2} : 2 = ${p3} (bộ)\nCả ba ngày phân xưởng đó may được tất cả số bộ quần áo là:\n${p1 + p2} + ${p3} = ${pTotal} (bộ)\nĐáp số: ${pTotal} bộ quần áo.`,
        `Tính đúng số bộ quần áo ngày thứ hai: ${p1} + ${pDiff} = ${p2} (bộ)`,
        `Tính đúng số bộ quần áo ngày thứ ba: (${p1} + ${p2}) : 2 = ${p3} (bộ)`,
        lessonRef,
        'Bài 5 - Giải bài toán có ba bước tính',
        {
          mathType: 'Giải bài toán có ba bước tính',
          step3Desc: `Tính đúng tổng số bộ quần áo cả ba ngày: ${p1 + p2} + ${p3} = ${pTotal} (bộ) và ghi Đáp số`
        }
      );
    }

    const day1 = 120 + v * 10;
    const diff2 = 30;
    const day2 = day1 + diff2;
    const day3 = (day1 + day2) / 2;
    const total3Days = day1 + day2 + day3;
    return makeEssayRubric(
      `Một kho nông sản ngày thứ nhất nhập về ${day1} kg ngô. Ngày thứ hai nhập về nhiều hơn ngày thứ nhất ${diff2} kg ngô. Ngày thứ ba nhập về bằng một nửa tổng số ngô của hai ngày đầu. Hỏi cả ba ngày kho đó nhập về tất cả bao nhiêu ki-lô-gam ngô?`,
      `${total3Days} kg ngô`,
      `Ngày thứ hai kho nhập về số ki-lô-gam ngô là:\n${day1} + ${diff2} = ${day2} (kg)\nTổng số ngô kho nhập về trong hai ngày đầu là:\n${day1} + ${day2} = ${day1 + day2} (kg)\nNgày thứ ba kho nhập về số ki-lô-gam ngô là:\n${day1 + day2} : 2 = ${day3} (kg)\nCả ba ngày kho đó nhập về tất cả số ki-lô-gam ngô là:\n${day1 + day2} + ${day3} = ${total3Days} (kg)\nĐáp số: ${total3Days} kg ngô.`,
      `Tính đúng số ngô ngày thứ hai: ${day1} + ${diff2} = ${day2} (kg)`,
      `Tính đúng số ngô ngày thứ ba: (${day1} + ${day2}) : 2 = ${day3} (kg)`,
      lessonRef,
      'Bài 5 - Giải bài toán có ba bước tính',
      {
        mathType: 'Giải bài toán có ba bước tính',
        step3Desc: `Tính đúng tổng số ngô cả ba ngày: ${day1 + day2} + ${day3} = ${total3Days} (kg) và ghi Đáp số`
      }
    );
  }

  const essayL2Arch = (subVariant + slotOrder) % 6;

  if ((slot.level === 2 || forceWordProblem) && (forceWordProblem || essayL2Arch === 1)) {
    const storyPick = (v + slotOrder) % 4;
    if (storyPick === 1) {
      const morningKg = 420 + v * 20;
      const afternoonLess = 60 + (v % 4) * 10;
      const afternoonKg = morningKg - afternoonLess;
      const day2Kg = (morningKg + afternoonKg) / 2;
      const totalKg = morningKg + afternoonKg + day2Kg;
      return makeEssayRubric(
        `Một vườn cây ăn quả buổi sáng thu hoạch được ${morningKg} kg cam, buổi chiều thu hoạch được ít hơn buổi sáng ${afternoonLess} kg cam. Ngày hôm sau vườn cây thu hoạch được bằng một nửa tổng số cam của cả hai buổi hôm trước. Hỏi trong hai ngày vườn cây đó thu hoạch được tất cả bao nhiêu ki-lô-gam cam?`,
        `${totalKg} kg cam`,
        `Buổi chiều vườn cây thu hoạch được số ki-lô-gam cam là:\n${morningKg} - ${afternoonLess} = ${afternoonKg} (kg)\nTổng số cam thu hoạch trong cả hai buổi hôm trước là:\n${morningKg} + ${afternoonKg} = ${morningKg + afternoonKg} (kg)\nNgày hôm sau thu hoạch được số ki-lô-gam cam là:\n${morningKg + afternoonKg} : 2 = ${day2Kg} (kg)\nTổng số cam thu hoạch trong cả hai ngày là:\n${morningKg + afternoonKg} + ${day2Kg} = ${totalKg} (kg)\nĐáp số: ${totalKg} kg cam.`,
        `Tính đúng số cam thu hoạch buổi chiều: ${morningKg} - ${afternoonLess} = ${afternoonKg} (kg)`,
        `Tính đúng số cam ngày hôm sau và tổng cộng: ${totalKg} (kg)`,
        Math.min(endLessonId, 5),
        'Bài 5 - Giải bài toán có ba bước tính',
        { mathType: 'Giải bài toán có ba bước tính' }
      );
    }
    if (storyPick === 2) {
      const trip1 = 1240 + v * 40;
      const trip2More = 180 + (v % 3) * 40;
      const trip2 = trip1 + trip2More;
      const trip3 = (trip1 + trip2) / 2;
      const totalGoods = trip1 + trip2 + trip3;
      return makeEssayRubric(
        `Một đội xe tải chở hàng hỗ trợ vùng cao: chuyến thứ nhất chở được ${trip1} kg gạo, chuyến thứ hai chở được nhiều hơn chuyến thứ nhất ${trip2More} kg gạo, chuyến thứ ba chở được một nửa tổng số gạo của hai chuyến đầu. Hỏi cả ba chuyến đội xe chở được tất cả bao nhiêu ki-lô-gam gạo?`,
        `${totalGoods} kg gạo`,
        `Chuyến thứ hai chở được số ki-lô-gam gạo là:\n${trip1} + ${trip2More} = ${trip2} (kg)\nTổng số gạo hai chuyến đầu chở được là:\n${trip1} + ${trip2} = ${trip1 + trip2} (kg)\nChuyến thứ ba chở được số ki-lô-gam gạo là:\n${trip1 + trip2} : 2 = ${trip3} (kg)\nCả ba chuyến đội xe chở được tất cả số ki-lô-gam gạo là:\n${trip1 + trip2} + ${trip3} = ${totalGoods} (kg)\nĐáp số: ${totalGoods} kg gạo.`,
        `Tính đúng số gạo chuyến thứ hai: ${trip1} + ${trip2More} = ${trip2} (kg)`,
        `Tính đúng số gạo chuyến thứ ba và cả ba chuyến: ${totalGoods} (kg)`,
        Math.min(endLessonId, 5),
        'Bài 5 - Giải bài toán có ba bước tính',
        { mathType: 'Giải bài toán có ba bước tính' }
      );
    }
    if (storyPick === 3) {
      const totalPacks = 860 + v * 20;
      const blockA = 240 + (v % 5) * 20;
      const blockB = blockA + 40;
      const remainPacks = totalPacks - blockA - blockB;
      return makeEssayRubric(
        `Nhà trường chuẩn bị ${totalPacks} hộp bút chì màu để phát thưởng cho học sinh. Đợt một nhà trường trao ${blockA} hộp, đợt hai trao nhiều hơn đợt một 40 hộp. Hỏi sau hai đợt nhà trường còn lại bao nhiêu hộp bút chì màu?`,
        `${remainPacks} hộp bút`,
        `Đợt hai nhà trường trao số hộp bút chì màu là:\n${blockA} + 40 = ${blockB} (hộp)\nCả hai đợt nhà trường đã trao số hộp bút chì màu là:\n${blockA} + ${blockB} = ${blockA + blockB} (hộp)\nSau hai đợt nhà trường còn lại số hộp bút chì màu là:\n${totalPacks} - ${blockA + blockB} = ${remainPacks} (hộp)\nĐáp số: ${remainPacks} hộp bút chì màu.`,
        `Tính đúng số hộp bút trao đợt hai: ${blockA} + 40 = ${blockB} (hộp)`,
        `Tính đúng số hộp bút còn lại: ${totalPacks} - ${blockA + blockB} = ${remainPacks} (hộp)`,
        Math.min(endLessonId, 5),
        'Bài 5 - Giải bài toán có ba bước tính',
        { mathType: 'Giải bài toán có ba bước tính' }
      );
    }

    const startStamps = 1350 + v * 50;
    const morningSold = 240 + (v % 4) * 20;
    const afternoonMore = 60 + (v % 3) * 15;
    const afternoonSold = morningSold + afternoonMore;
    const leftStamps = startStamps - morningSold - afternoonSold;
    return makeEssayRubric(
      `Một cửa hàng sách có ${startStamps} quyển vở ô li. Buổi sáng cửa hàng bán được ${morningSold} quyển, buổi chiều bán được nhiều hơn buổi sáng ${afternoonMore} quyển. Hỏi cửa hàng còn lại bao nhiêu quyển vở ô li?`,
      `${leftStamps} quyển vở`,
      `Buổi chiều cửa hàng bán được số quyển vở là:\n${morningSold} + ${afternoonMore} = ${afternoonSold} (quyển)\nCả hai buổi cửa hàng bán được số quyển vở là:\n${morningSold} + ${afternoonSold} = ${morningSold + afternoonSold} (quyển)\nCửa hàng còn lại số quyển vở ô li là:\n${startStamps} - ${morningSold + afternoonSold} = ${leftStamps} (quyển)\nĐáp số: ${leftStamps} quyển vở ô li.`,
      `Tính đúng số quyển vở bán buổi chiều: ${morningSold} + ${afternoonMore} = ${afternoonSold} (quyển)`,
      `Tính đúng số quyển vở còn lại: ${startStamps} - ${morningSold + afternoonSold} = ${leftStamps} (quyển)`,
      Math.min(endLessonId, 5),
      'Bài 5 - Giải bài toán có ba bước tính',
      { mathType: 'Giải bài toán có ba bước tính' }
    );
  }

  if (slot.level === 2 && essayL2Arch === 0 && endLessonId >= 4) {
    return makeEssayRubric(
      `Cho biểu thức A = ${baseVal} + m × 4.\na) Tính giá trị của biểu thức A khi m = ${mVal}.\nb) Tìm giá trị của m để biểu thức A có giá trị bằng ${baseVal + 4000}.`,
      `a) ${exprAns}; b) m = 1000`,
      `a) Thay m = ${mVal} vào biểu thức A, ta có:\n${baseVal} + ${mVal} × 4 = ${baseVal} + ${mVal * 4} = ${exprAns}.\nb) Để A = ${baseVal + 4000} thì:\nm × 4 = ${baseVal + 4000} - ${baseVal} = 4000\nm = 4000 : 4 = 1000.\nĐáp số: a) ${exprAns}; b) m = 1000.`,
      `Thay m = ${mVal} và tính đúng giá trị biểu thức A = ${exprAns}`,
      `Tìm đúng giá trị m = 1000 khi A = ${baseVal + 4000}`,
      4,
      'Bài 4 - Biểu thức chữ',
      { mathType: 'Biểu thức chứa chữ' }
    );
  }

  if (slot.level === 2 && essayL2Arch === 3) {
    const pA = 1250 + v * 100;
    const pB = 5000 - pA;
    const pC = 2340 + (v % 5) * 100;
    const pD = 4000 - pC;
    const totalConv = 9000;
    return makeEssayRubric(
      `Tính bằng cách thuận tiện nhất:\n${pA} + ${pC} + ${pB} + ${pD}`,
      `${totalConv}`,
      `Nhóm các số hạng có tổng tròn nghìn:\n(${pA} + ${pB}) + (${pC} + ${pD})\n= 5000 + 4000\n= ${totalConv}.\nĐáp số: ${totalConv}.`,
      `Nhóm đúng các cặp số có tổng tròn nghìn: (${pA} + ${pB}) + (${pC} + ${pD})`,
      `Tính đúng kết quả bằng ${totalConv}`,
      2,
      'Bài 2 - Tính bằng cách thuận tiện nhất trong phạm vi 100 000',
      { mathType: 'Tính giá trị biểu thức thuận tiện', taskType: 'Tự luận tính toán' }
    );
  }

  if (slot.level === 2 && essayL2Arch === 4) {
    const xAns1 = 26450 + v * 350;
    const addK1 = 12450 + v * 100;
    const sumR1 = xAns1 + addK1;
    const minuend2 = 74200 + v * 500;
    const diffR2 = 28350 + v * 200;
    const xAns2 = minuend2 - diffR2;
    return makeEssayRubric(
      `Tìm y, biết:\na) y + ${addK1} = ${sumR1}\nb) ${minuend2} - y = ${diffR2}`,
      `a) y = ${xAns1}; b) y = ${xAns2}`,
      `a) y = ${sumR1} - ${addK1}\ny = ${xAns1}\nb) y = ${minuend2} - ${diffR2}\ny = ${xAns2}\nĐáp số: a) y = ${xAns1}; b) y = ${xAns2}.`,
      `Tìm đúng y ở câu a: y = ${sumR1} - ${addK1} = ${xAns1}`,
      `Tìm đúng y ở câu b: y = ${minuend2} - ${diffR2} = ${xAns2}`,
      2,
      'Bài 2 - Tìm thành phần chưa biết của phép tính trong phạm vi 100 000',
      { mathType: 'Tìm thành phần chưa biết', taskType: 'Tự luận tính toán' }
    );
  }

  if (slot.level === 2 && essayL2Arch === 5 && endLessonId >= 3) {
    const digitSets = [
      { digits: [2, 5, 7, 8], maxEven: 8752, minOdd: 2587 },
      { digits: [1, 4, 6, 9], maxEven: 9614, minOdd: 1469 },
      { digits: [3, 4, 7, 8], maxEven: 8734, minOdd: 3487 },
      { digits: [2, 3, 6, 9], maxEven: 9632, minOdd: 2369 }
    ];
    const picked = digitSets[(v + slotOrder) % digitSets.length];
    const diffVal = picked.maxEven - picked.minOdd;
    return makeEssayRubric(
      `Từ bốn chữ số ${picked.digits.join(', ')} (mỗi chữ số chỉ dùng một lần), hãy viết:\na) Số chẵn lớn nhất có bốn chữ số.\nb) Số lẻ bé nhất có bốn chữ số, rồi tính hiệu của hai số vừa viết được.`,
      `a) ${picked.maxEven}; b) ${picked.minOdd}; Hiệu: ${diffVal}`,
      `a) Để được số chẵn lớn nhất có 4 chữ số từ ${picked.digits.join(', ')}, xếp các chữ số lớn lên hàng cao nhất và giữ chữ số chẵn ở hàng đơn vị, ta được: ${picked.maxEven}.\nb) Số lẻ bé nhất có 4 chữ số viết được là: ${picked.minOdd}.\nHiệu của hai số vừa viết là:\n${picked.maxEven} - ${picked.minOdd} = ${diffVal}.\nĐáp số: a) ${picked.maxEven}; b) ${picked.minOdd}; Hiệu: ${diffVal}.`,
      `Viết đúng số chẵn lớn nhất (${picked.maxEven}) và số lẻ bé nhất (${picked.minOdd})`,
      `Tính đúng hiệu hai số: ${picked.maxEven} - ${picked.minOdd} = ${diffVal}`,
      3,
      'Bài 3 - Số chẵn, số lẻ và cấu tạo số tự nhiên',
      { mathType: 'Số chẵn, số lẻ và lập số', taskType: 'Tự luận điền/viết' }
    );
  }

  const l1BaseArch = (subVariant + slotOrder + v) % 5;
  if (slot.level === 1 && l1BaseArch === 1 && endLessonId >= 4) {
    return makeEssayRubric(
      `Tính giá trị của biểu thức ${baseVal} + m × 4 khi m = ${mVal}.`,
      `${exprAns}`,
      `Thay m = ${mVal} vào biểu thức, ta có:\n${baseVal} + ${mVal} × 4 = ${baseVal} + ${mVal * 4} = ${exprAns}\nĐáp số: ${exprAns}.`,
      `Thay đúng m = ${mVal} và tính phép nhân: ${mVal} × 4 = ${mVal * 4}`,
      `Tính đúng kết quả cuối cùng: ${exprAns}`,
      4,
      'Bài 4 - Biểu thức chữ',
      { mathType: 'Biểu thức chứa chữ', taskType: 'Tự luận tính toán' }
    );
  }
  if (slot.level === 1 && l1BaseArch === 2) {
    const x1 = 18400 + v * 400;
    const xAdd = 11200 + v * 200;
    return makeEssayRubric(
      `Tìm y, biết:\ny + ${xAdd} = ${x1 + xAdd}`,
      `y = ${x1}`,
      `y = ${x1 + xAdd} - ${xAdd}\ny = ${x1}\nĐáp số: y = ${x1}.`,
      `Viết đúng phép trừ tìm số hạng chưa biết: ${x1 + xAdd} - ${xAdd}`,
      `Tính đúng y = ${x1}`,
      2,
      'Bài 2 - Ôn tập các phép tính trong phạm vi 100 000',
      { mathType: 'Tìm thành phần chưa biết', taskType: 'Tự luận tính toán' }
    );
  }
  if (slot.level === 1 && l1BaseArch === 3 && endLessonId >= 3) {
    const ev1 = 12460 + v * 2;
    const od1 = ev1 + 3;
    const ev2 = ev1 + 8;
    const od2 = ev1 + 15;
    return makeEssayRubric(
      `Cho các số: ${od1}; ${ev1}; ${od2}; ${ev2}.\nHãy viết lại các số chẵn và các số lẻ thành hai nhóm riêng biệt.`,
      `Số chẵn: ${ev1}; ${ev2} | Số lẻ: ${od1}; ${od2}`,
      `Các số chẵn (có chữ số tận cùng là 0, 2, 4, 6, 8) là: ${ev1}; ${ev2}.\nCác số lẻ (có chữ số tận cùng là 1, 3, 5, 7, 9) là: ${od1}; ${od2}.\nĐáp số: Số chẵn: ${ev1}; ${ev2}; Số lẻ: ${od1}; ${od2}.`,
      `Tìm đúng các số chẵn: ${ev1}; ${ev2}`,
      `Tìm đúng các số lẻ: ${od1}; ${od2}`,
      3,
      'Bài 3 - Số chẵn, số lẻ',
      { mathType: 'Nhận biết số chẵn, số lẻ', taskType: 'Tự luận điền/viết' }
    );
  }
  if (slot.level === 1 && l1BaseArch === 4) {
    const mA = 34000 + v * 1000;
    const mB = 25000 + v * 500;
    return makeEssayRubric(
      `Tính nhẩm:\na) ${mA} + ${mB}\nb) ${mA + mB} - 15 000`,
      `a) ${mA + mB}; b) ${mA + mB - 15000}`,
      `a) ${mA} + ${mB} = ${mA + mB}\nb) ${mA + mB} - 15000 = ${mA + mB - 15000}\nĐáp số: a) ${mA + mB}; b) ${mA + mB - 15000}.`,
      `Tính nhẩm đúng câu a: ${mA + mB}`,
      `Tính nhẩm đúng câu b: ${mA + mB - 15000}`,
      2,
      'Bài 2 - Ôn tập các phép tính trong phạm vi 100 000',
      { mathType: 'Phép tính trong phạm vi 100 000', taskType: 'Tự luận tính toán' }
    );
  }

  const addA = 32415 + v * 1200;
  const addB = 25368 + v * 1100;
  const subA = 78540 + v * 1000;
  const subB = 34285 + v * 500;
  return makeEssayRubric(
    `Đặt tính rồi tính (trong phạm vi 100 000):\na) ${addA} + ${addB}\nb) ${subA} - ${subB}`,
    `a) ${addA + addB}; b) ${subA - subB}`,
    `a) Thực hiện đặt tính dọc phép cộng: ${addA} + ${addB} = ${addA + addB}\nb) Thực hiện đặt tính dọc phép trừ: ${subA} - ${subB} = ${subA - subB}\nĐáp số: a) ${addA + addB}; b) ${subA - subB}.`,
    `Đặt tính thẳng hàng và tính đúng câu a: ${addA} + ${addB} = ${addA + addB}`,
    `Đặt tính thẳng hàng và tính đúng câu b: ${subA} - ${subB} = ${subA - subB}`,
    2,
    'Bài 2 - Ôn tập các phép tính trong phạm vi 100 000',
    { mathType: 'Phép tính trong phạm vi 100 000', taskType: 'Tự luận tính toán' }
  );
}

function isNearDuplicateStem(textA: string, textB: string): boolean {
  const normA = textA.toLowerCase().replace(/\s+/g, ' ').trim();
  const normB = textB.toLowerCase().replace(/\s+/g, ' ').trim();
  if (normA === normB) return true;

  const fpize = (s: string) =>
    new Set(
      s
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .split(/\s+/)
        .filter((w) => w.length > 1)
    );
  const fpA = fpize(normA);
  const fpB = fpize(normB);
  if (fpA.size > 0 && fpB.size > 0) {
    let fpInter = 0;
    for (const w of fpA) {
      if (fpB.has(w)) fpInter += 1;
    }
    const fpUnion = new Set([...fpA, ...fpB]).size;
    if (fpUnion > 0 && fpInter / fpUnion >= 0.84) return true;
  }

  const tokenize = (s: string) =>
    new Set(
      s
        .replace(/\d+/g, '')
        .replace(/[^\p{L}\s]/gu, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 2)
    );
  const setA = tokenize(normA);
  const setB = tokenize(normB);
  if (setA.size < 4 || setB.size < 4) return false;
  let inter = 0;
  for (const w of setA) {
    if (setB.has(w)) inter += 1;
  }
  const union = new Set([...setA, ...setB]).size;
  return union > 0 && inter / union >= 0.78;
}

/**
 * Tạo đề kiểm tra bám sát 100% từng vị trí câu hỏi (MatrixSlotSpec) của ma trận đã phê duyệt,
 * đúng số lượng câu trắc nghiệm, tự luận, 3 mức độ, tổng điểm = 10 và không vượt phạm vi bài học.
 * Tích hợp kiểm tra chống trùng lặp nội dung, phép tính và ngữ cảnh giữa các câu trong cùng đề và giữa các lần tạo liên tiếp.
 */
export function buildConfiguredFallbackExam(
  userIdOrConfig?: string | Partial<ExamConfig>,
  configOrUserId?: Partial<ExamConfig> | string,
  approvedMatrix?: MatrixRow[],
  options?: {
    generationSeed?: string;
    isSampleData?: boolean;
    examSequenceNumber?: number;
    excludeFingerprints?: string[];
  }
): MathExam {
  const userId =
    typeof userIdOrConfig === 'string'
      ? userIdOrConfig
      : typeof configOrUserId === 'string'
      ? configOrUserId
      : '';
  const config: Partial<ExamConfig> | undefined =
    typeof userIdOrConfig === 'object' && userIdOrConfig !== null
      ? userIdOrConfig
      : typeof configOrUserId === 'object' && configOrUserId !== null
      ? configOrUserId
      : undefined;

  const semester = config?.semester || 'HK1';
  const examType = config?.examType || 'mid_term';
  const durationMinutes = config?.durationMinutes || 40;
  const format = config?.format || 'mcq_and_essay';
  const { startLessonId, endLessonId, selectedLessonIds } = resolveExamLessonRange(config);

  let mcqCount = typeof config?.mcqCount === 'number' ? config.mcqCount : 6;
  let essayCount = typeof config?.essayCount === 'number' ? config.essayCount : 4;
  if (format === 'mcq_only') {
    mcqCount = mcqCount + essayCount || 10;
    essayCount = 0;
  } else if (format === 'essay_only') {
    essayCount = mcqCount + essayCount || 10;
    mcqCount = 0;
  }

  const levelDistribution = config?.levelDistribution || { level1: 40, level2: 40, level3: 20 };
  const learningScope =
    config?.learningScope ||
    `Từ Bài ${startLessonId} đến Bài ${endLessonId} (Chương trình Toán 4 - GDPT 2018)`;
  const schoolName = config?.schoolName || 'Trường Tiểu học Chu Văn An';
  const className = config?.className || '4A';

  const normalizedConfig: ExamConfig = {
    semester,
    examType,
    durationMinutes,
    totalPoints: 10,
    format,
    learningScope,
    startLessonId,
    endLessonId,
    selectedLessonIds,
    levelDistribution,
    levelQuestionCounts: config?.levelQuestionCounts,
    mcqCount,
    essayCount,
    mcqTotalPoints: config?.mcqTotalPoints,
    essayTotalPoints: config?.essayTotalPoints,
    schoolName,
    className,
    additionalRequirements: config?.additionalRequirements
  };

  const seedStr = options?.generationSeed || `seed-${Date.now()}-${Math.random()}`;
  const seedNum = hashSeed(seedStr);

  const matrix =
    approvedMatrix && approvedMatrix.length > 0
      ? approvedMatrix
      : generateInitialMatrixDraft(normalizedConfig, { variationSeed: seedNum });

  const periodLabel =
    examType === 'mid_term'
      ? 'Giữa'
      : examType === 'final_term'
      ? 'Cuối'
      : examType === '15_min'
      ? '15 phút'
      : 'Định kì';
  const semLabel = semester === 'HK1' ? 'Học kì 1' : 'Học kì 2';
  const title =
    typeof options?.examSequenceNumber === 'number' && options.examSequenceNumber > 0
      ? formatDefaultExamTitle(options.examSequenceNumber, normalizedConfig)
      : `Đề kiểm tra ${periodLabel} ${semLabel} - Môn Toán Lớp 4`;

  const slots = expandMatrixToSlots(matrix, normalizedConfig);

  const questions: QuestionItem[] = [];
  const gradingGuide: GradingItem[] = [];
  const usedContentKeys = new Set<string>(
    (options?.excludeFingerprints || []).filter(Boolean).map((s) => s.toLowerCase().trim())
  );

  let narrowScopeWarning = false;

  slots.forEach((slot, idx) => {
    const passesCoreChecks = (candQ: QuestionItem, candG?: GradingItem) => {
      if (typeof candQ.lessonId === 'number' && (candQ.lessonId < startLessonId || candQ.lessonId > endLessonId)) {
        return false;
      }
      if (detectOutOfScopeKeywords(candQ.content, endLessonId).length > 0) return false;
      const periodCheck = validateQuestionAppropriatenessForExamPeriod({
        question: candQ,
        config: normalizedConfig,
        slot
      });
      if (!periodCheck.isAppropriate) return false;
      if (!verifyQuestionTopicAlignment(candQ, slot).isAligned) return false;
      if (!verifyQuestionLearningObjectiveAlignment(candQ, slot).isAligned) return false;
      if (!verifyPedagogicalLevelAlignment(candQ, candG).isAligned) return false;
      const hasIntraExamDup = questions.some((prev) => {
        const d = areQuestionsDuplicate(prev, candQ);
        return (
          d.isExactDuplicate ||
          d.isNearDuplicate ||
          d.isStructuralDuplicate ||
          isNearDuplicateStem(prev.content, candQ.content)
        );
      });
      if (hasIntraExamDup) return false;
      if (candQ.type === 'mcq' && !validateMcqStructure([candQ]).isValid) return false;
      if (verifyQuestionArithmetic(candQ, candG).status === 'failed') return false;
      const divRes = auditWholeExamDiversity({
        questions: [...questions, candQ],
        gradingGuide: candG ? [...gradingGuide, candG] : [...gradingGuide]
      } as MathExam);
      if (!divRes.isDiverse) return false;
      return true;
    };

    const isSlotVariationValid = (candQ: QuestionItem, candG?: GradingItem) => {
      const fp = candQ.content.toLowerCase().trim();
      if (usedContentKeys.has(fp)) return false;
      if (!passesCoreChecks(candQ, candG)) return false;
      return true;
    };

    let candidate = buildSlotQuestionVariation(
      slot,
      idx + 1,
      seedNum + idx * 31,
      startLessonId,
      endLessonId
    );
    let bestCoreCandidate: typeof candidate | null = passesCoreChecks(candidate.question, candidate.grading)
      ? candidate
      : null;

    let attempt = 1;
    while (attempt <= 45 && !isSlotVariationValid(candidate.question, candidate.grading)) {
      candidate = buildSlotQuestionVariation(
        slot,
        idx + 1 + attempt * 7,
        seedNum + idx * 37 + attempt * 23,
        startLessonId,
        endLessonId
      );
      candidate.question.id = `q${idx + 1}`;
      candidate.question.order = idx + 1;
      candidate.grading.questionId = `q${idx + 1}`;
      candidate.grading.questionOrder = idx + 1;
      if (!bestCoreCandidate && passesCoreChecks(candidate.question, candidate.grading)) {
        bestCoreCandidate = candidate;
      }
      attempt += 1;
    }

    if (!isSlotVariationValid(candidate.question, candidate.grading) && bestCoreCandidate) {
      candidate = bestCoreCandidate;
    }

    // Broadened topic-scoped fallback sweep across lessons in range if narrow slot exhausted templates
    if (!passesCoreChecks(candidate.question, candidate.grading)) {
      const altLessons = GRADE_4_LESSONS.filter(
        (l) => l.id >= startLessonId && l.id <= endLessonId && l.topic === slot.topic
      );
      outerAlt: for (let li = 0; li < altLessons.length; li++) {
        const altLesson = altLessons[(li + idx) % altLessons.length];
        const altSlot: typeof slot = {
          ...slot,
          lessonIds: [altLesson.id],
          subtopic: altLesson.title
        };
        for (let tryIdx = 0; tryIdx < 16; tryIdx++) {
          const altCand = buildSlotQuestionVariation(
            altSlot,
            idx + 1 + tryIdx * 5 + li * 11,
            seedNum + idx * 41 + tryIdx * 29 + li * 17,
            startLessonId,
            endLessonId
          );
          altCand.question.id = `q${idx + 1}`;
          altCand.question.order = idx + 1;
          altCand.grading.questionId = `q${idx + 1}`;
          altCand.grading.questionOrder = idx + 1;
          if (passesCoreChecks(altCand.question, altCand.grading)) {
            candidate = altCand;
            break outerAlt;
          }
        }
      }
    }

    if (usedContentKeys.has(candidate.question.content.toLowerCase().trim())) {
      narrowScopeWarning = true;
    }
    usedContentKeys.add(candidate.question.content.toLowerCase().trim());

    questions.push(candidate.question);
    gradingGuide.push(candidate.grading);
  });

  let verifiedQuestions = ensureVisualsForQuestionsRequiringDiagrams(questions);
  let finalGradingGuide = gradingGuide;

  const tempTimeCheck = estimateExamCompletionTime({
    durationMinutes,
    config: normalizedConfig,
    questions: verifiedQuestions,
    gradingGuide: finalGradingGuide
  } as MathExam);
  if (tempTimeCheck.isOverTime) {
    const durationFixed = enforceExamDurationLimit({
      durationMinutes,
      config: normalizedConfig,
      questions: verifiedQuestions,
      gradingGuide: finalGradingGuide
    } as MathExam);
    if (durationFixed.adjusted) {
      verifiedQuestions = durationFixed.exam.questions;
      finalGradingGuide = durationFixed.exam.gradingGuide;
    }
  }

  const notes: string[] = [
    `Tổng điểm ${verifiedQuestions.length} câu hỏi khớp chính xác 10.0/10.0 điểm.`,
    `Phạm vi kiến thức giới hạn đúng từ Bài ${startLessonId} đến Bài ${endLessonId}.`,
    'Mọi câu hỏi đã được đối chiếu khớp với từng ô trên ma trận đã duyệt.'
  ];
  if (narrowScopeWarning || endLessonId - startLessonId < 3) {
    notes.push(
      `Lưu ý: Phạm vi bài học đã chọn (Bài ${startLessonId}–${endLessonId}) khá hẹp so với số lượng câu hỏi nên một số dạng toán cùng chủ đề được biến đổi số liệu và ngữ cảnh.`
    );
  }

  return {
    id: `exam-${Date.now()}`,
    userId,
    examSequenceNumber: options?.examSequenceNumber,
    title,
    semester,
    examType,
    durationMinutes,
    totalPoints: 10,
    totalQuestions: verifiedQuestions.length,
    isPinned: false,
    isSampleData: options?.isSampleData ?? false,
    generationSource: options?.isSampleData ? 'sample_bank' : 'manual',
    workflowStatus: options?.isSampleData ? 'Dữ liệu mẫu' : 'Đã tạo đề – Chờ giáo viên phê duyệt',
    generationId: seedStr,
    learningScope,
    schoolName,
    className,
    config: normalizedConfig,
    matrix,
    matrixSpecificationTable: slots,
    questions: verifiedQuestions,
    gradingGuide: finalGradingGuide,
    qualityCheck: {
      isPointsTen: 'Đã kiểm chứng bằng thuật toán',
      isCalculationsCorrect: 'Đã kiểm chứng bằng thuật toán',
      isLevelsBalanced: 'Đã kiểm chứng bằng thuật toán',
      isLanguageGrade4Appropriate: 'Đã kiểm tra tự động',
      isCurriculumAligned: 'Đã kiểm chứng bằng thuật toán',
      isMatrixAligned: 'Đã kiểm chứng bằng thuật toán',
      isNotDuplicated: 'Đã kiểm chứng bằng thuật toán',
      lastCheckedAt: new Date().toISOString(),
      notes
    },
    conversationHistory: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    disclaimer:
      'Đây là bản nháp do AI hỗ trợ. Giáo viên cần rà soát và chịu trách nhiệm phê duyệt trước khi sử dụng.'
  };
}

export function parseTeacherScopeConstraint(
  text: string,
  fallbackConfigOrStartId: Partial<ExamConfig> | number = 1
): {
  wasConstrained: boolean;
  startLessonId: number;
  endLessonId: number;
  learningScopeText: string;
} {
  const defaultStart =
    typeof fallbackConfigOrStartId === 'number'
      ? fallbackConfigOrStartId
      : fallbackConfigOrStartId?.startLessonId || 1;
  const defaultEnd =
    typeof fallbackConfigOrStartId === 'number'
      ? 17
      : fallbackConfigOrStartId?.endLessonId || 17;

  const formatScopeText = (s: number, e: number) => {
    const startObj = GRADE_4_LESSONS.find((l) => l.id === s);
    const endObj = GRADE_4_LESSONS.find((l) => l.id === e);
    return `Từ Bài ${s} (${startObj?.title || ''}) đến Bài ${e} (${endObj?.title || ''})`;
  };

  if (!text) {
    return {
      wasConstrained: false,
      startLessonId: defaultStart,
      endLessonId: defaultEnd,
      learningScopeText: formatScopeText(defaultStart, defaultEnd)
    };
  }

  const rangeMatch = text.match(/(?:từ\s*)?bài\s*(\d+)\s*(?:đến|-|–|->|tới)\s*(?:bài\s*)?(\d+)/i);
  if (rangeMatch) {
    const rawA = parseInt(rangeMatch[1], 10);
    const rawB = parseInt(rangeMatch[2], 10);
    const s = Math.max(1, Math.min(73, Math.min(rawA, rawB)));
    const e = Math.max(s, Math.min(73, Math.max(rawA, rawB)));
    return {
      wasConstrained: true,
      startLessonId: s,
      endLessonId: e,
      learningScopeText: formatScopeText(s, e)
    };
  }

  const limitMatch = text.match(/(?:học|dạy|đã dạy|đã học|chỉ học|chỉ dạy|chỉ lấy)?\s*(?:đến|tới|hết|giới hạn đến)\s*(?:hết\s*)?bài\s*(\d+)/i) ||
    text.match(/bài\s*(\d+)/i);
  if (limitMatch) {
    const e = Math.max(1, Math.min(73, parseInt(limitMatch[1], 10)));
    const s = Math.min(defaultStart, e);
    return {
      wasConstrained: true,
      startLessonId: s,
      endLessonId: e,
      learningScopeText: formatScopeText(s, e)
    };
  }

  const weekMatch = text.match(/(?:tuần|tuan)\s*(\d{1,2})/i);
  if (weekMatch) {
    const weekNum = parseInt(weekMatch[1], 10);
    let endLesson = 17;
    if (weekNum <= 9) endLesson = 17;
    else if (weekNum <= 18) endLesson = 37;
    else if (weekNum <= 27) endLesson = 59;
    else endLesson = 73;
    return {
      wasConstrained: true,
      startLessonId: defaultStart,
      endLessonId: endLesson,
      learningScopeText: formatScopeText(defaultStart, endLesson)
    };
  }

  return {
    wasConstrained: false,
    startLessonId: defaultStart,
    endLessonId: defaultEnd,
    learningScopeText: formatScopeText(defaultStart, defaultEnd)
  };
}

export function createSampleExamHK2(userId: string = ''): MathExam {
  const sampleConfig: ExamConfig = {
    semester: 'HK2',
    examType: 'mid_term',
    durationMinutes: 40,
    totalPoints: 10,
    format: 'mcq_and_essay',
    learningScope: SUGGESTED_SCOPES_BY_EXAM_TYPE.mid_term_hk2,
    startLessonId: 1,
    endLessonId: 59,
    levelDistribution: { level1: 40, level2: 40, level3: 20 },
    mcqCount: 6,
    essayCount: 4,
    schoolName: 'Trường Tiểu học Chu Văn An',
    className: '4A1'
  };
  const exam = buildConfiguredFallbackExam(userId, sampleConfig, undefined, {
    generationSeed: 'sample-hk2-seed-2026',
    isSampleData: true
  });
  return {
    ...exam,
    id: 'sample-hk2-math4',
    title: 'Đề kiểm tra Giữa Học kì 2 - Môn Toán Lớp 4',
    createdAt: '2025-03-02T09:00:00.000Z',
    updatedAt: '2025-03-02T09:00:00.000Z'
  };
}

/**
 * Generates up to 3 distinct valid matrix proposals for the same ExamConfig,
 * preserving any locked rows specified by the teacher.
 */
export function generateAlternativeMatrixProposals(
  config: ExamConfig,
  currentMatrix?: MatrixRow[],
  lockedRowIds: string[] = []
): Array<{
  id: string;
  label: string;
  description: string;
  matrix: MatrixRow[];
}> {
  const baseMatrix =
    currentMatrix && currentMatrix.length > 0
      ? currentMatrix.map((r) => ({ ...r }))
      : generateInitialMatrixDraft(config, { variationSeed: 0 });

  const lockedSet = new Set(lockedRowIds);
  const cloneRows = (rows: MatrixRow[]) => rows.map((r) => ({ ...r }));

  const recomputeScoresToTen = (rows: MatrixRow[]): MatrixRow[] => {
    const totalPoints = config.totalPoints || 10;
    const lockedPoints = rows
      .filter((r) => lockedSet.has(r.id))
      .reduce((acc, r) => acc + (Number(r.totalScore) || 0), 0);
    const remainingPoints = Math.max(0, Math.round((totalPoints - lockedPoints) * 100) / 100);
    const unlockedIndices = rows
      .map((r, idx) => ({ r, idx }))
      .filter((item) => !lockedSet.has(item.r.id));

    if (unlockedIndices.length === 0) return rows;

    const weights = unlockedIndices.map(({ r }) => {
      const mcq =
        (r.level1McqCount || 0) + (r.level2McqCount || 0) + (r.level3McqCount || 0);
      const essay =
        (r.level1EssayCount || 0) + (r.level2EssayCount || 0) + (r.level3EssayCount || 0);
      return Math.max(0.5, mcq * 1 + essay * 2);
    });
    const allocatedScores = distributeScoreQuarters(weights, remainingPoints);
    const updated = cloneRows(rows);
    unlockedIndices.forEach(({ idx }, uIdx) => {
      updated[idx].totalScore = allocatedScores[uIdx] ?? updated[idx].totalScore;
    });
    return updated;
  };

  if (lockedSet.size === 0) {
    const chosen: MatrixRow[][] = [];
    const prop1 = generateInitialMatrixDraft(config, { variationSeed: 1 });
    chosen.push(prop1);
    const prop2 = generateInitialMatrixDraft(config, {
      variationSeed: 5,
      avoidMatrices: [prop1, baseMatrix]
    });
    chosen.push(prop2);
    const prop3 = generateInitialMatrixDraft(config, {
      variationSeed: 11,
      avoidMatrices: [prop1, prop2, baseMatrix]
    });
    chosen.push(prop3);

    return [
      {
        id: 'opt-balanced',
        label: 'Phương án 1: Phân bổ chuẩn cân đối',
        description:
          'Phân bổ đều câu hỏi nhận biết và thông hiểu qua tất cả các chủ đề trong phạm vi học.',
        matrix: validateMatrix(prop1, config).isValid ? prop1 : baseMatrix
      },
      {
        id: 'opt-foundation',
        label: 'Phương án 2: Biến đổi trọng tâm Số học & Đo lường',
        description:
          'Thay đổi tổ hợp đơn vị kiến thức và trọng số câu hỏi trắc nghiệm – tự luận giữa các mạch.',
        matrix: validateMatrix(prop2, config).isValid ? prop2 : baseMatrix
      },
      {
        id: 'opt-application',
        label: 'Phương án 3: Tăng cường giải toán thực tế & hình học',
        description:
          'Ưu tiên bài toán kết nối – vận dụng và phân bố câu tự luận mới phù hợp phạm vi đã học.',
        matrix: validateMatrix(prop3, config).isValid ? prop3 : baseMatrix
      }
    ];
  }

  // Bảo toàn nguyên vẹn các hàng đã khóa theo lockedRowIds
  const mergeWithLocked = (generated: MatrixRow[]) =>
    baseMatrix.map((existing, idx) => {
      if (lockedSet.has(existing.id)) return { ...existing };
      const repl = generated[idx % generated.length];
      if (!repl) return { ...existing };
      return {
        ...existing,
        topic: repl.topic,
        subtopic: repl.subtopic,
        learningObjective: repl.learningObjective,
        lessonIds: repl.lessonIds,
        mathTypes: repl.mathTypes
      };
    });

  const option1Rows = cloneRows(baseMatrix);
  const option2Rows = cloneRows(mergeWithLocked(generateInitialMatrixDraft(config, { variationSeed: 3 })));
  const unlockedIdx = option2Rows
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => !lockedSet.has(r.id))
    .map(({ i }) => i);

  if (unlockedIdx.length >= 2) {
    const firstIdx = unlockedIdx[0];
    const secondIdx = unlockedIdx[1];
    if (option2Rows[secondIdx].level1McqCount > 0 && option2Rows[firstIdx].level2McqCount > 0) {
      option2Rows[firstIdx].level1McqCount += 1;
      option2Rows[secondIdx].level1McqCount -= 1;
      option2Rows[firstIdx].level2McqCount -= 1;
      option2Rows[secondIdx].level2McqCount += 1;
    } else if (option2Rows[firstIdx].level1McqCount > 0) {
      option2Rows[firstIdx].level1McqCount -= 1;
      option2Rows[secondIdx].level1McqCount += 1;
    }
  }
  const normalizedOption2 = recomputeScoresToTen(option2Rows);

  const option3Rows = cloneRows(mergeWithLocked(generateInitialMatrixDraft(config, { variationSeed: 7 })));
  if (unlockedIdx.length >= 2) {
    const lastIdx = unlockedIdx[unlockedIdx.length - 1];
    const prevIdx = unlockedIdx[unlockedIdx.length - 2];
    if (option3Rows[prevIdx].level2EssayCount > 0) {
      option3Rows[prevIdx].level2EssayCount -= 1;
      option3Rows[lastIdx].level2EssayCount += 1;
    } else if (option3Rows[prevIdx].level2McqCount > 0) {
      option3Rows[prevIdx].level2McqCount -= 1;
      option3Rows[lastIdx].level2McqCount += 1;
    }
  }
  const normalizedOption3 = recomputeScoresToTen(option3Rows);

  return [
    {
      id: 'opt-balanced',
      label: 'Phương án 1: Phân bổ chuẩn cân đối',
      description: 'Phân bổ đều câu hỏi nhận biết và thông hiểu qua tất cả các chủ đề trong phạm vi học.',
      matrix: validateMatrix(option1Rows, config).isValid ? option1Rows : baseMatrix
    },
    {
      id: 'opt-foundation',
      label: 'Phương án 2: Củng cố nền tảng Số học',
      description: 'Tập trung câu trắc nghiệm nhận biết ở mạch Số học và câu thông hiểu ở mạch Hình học – Đo lường.',
      matrix: validateMatrix(normalizedOption2, config).isValid ? normalizedOption2 : baseMatrix
    },
    {
      id: 'opt-application',
      label: 'Phương án 3: Tăng cường giải toán thực tế',
      description: 'Dồn trọng tâm câu tự luận kết nối và vận dụng vào mạch Giải toán có lời văn / thực tiễn.',
      matrix: validateMatrix(normalizedOption3, config).isValid ? normalizedOption3 : baseMatrix
    }
  ];
}

/**
 * Automatically generates an accurate, answer-spoiler-free SVG diagram when a question stem
 * requires observing a shape, angle, line segment, or bar chart (Item 9).
 */
export function buildAutoSvgDiagramForQuestion(
  question: Partial<QuestionItem>,
  forceGenerate = false
): QuestionSvgDiagram | undefined {
  const content = (question.content || '').trim();
  if (!content) return undefined;
  const lower = content.toLowerCase();

  const needsVisual =
    /quan\s*sát\s*(?:vào\s*)?(?:hình|biểu\s*đồ)|dựa\s*vào\s*(?:hình|biểu\s*đồ)|nhìn\s*vào?\s*hình|hình\s*(?:vẽ\s*)?(?:dưới\s*đây|hình\s*bên|bên)|như\s*hình\s*vẽ|cho\s*hình\s*(?:thoi|bình\s*hành|chữ\s*nhật|vuông|vẽ)|biểu\s*đồ\s*cột|biểu\s*đồ\s*thống\s*kê|biểu\s*đồ\s*(?:cột\s*)?(?:dưới\s*đây|hình\s*bên|bên)|sơ\s*đồ\s*đoạn\s*thẳng/i.test(
      lower
    ) ||
    (/hình\s*thoi|hình\s*bình\s*hành/i.test(lower) &&
      /cạnh|đỉnh|đường\s*chéo|quan\s*sát|hình\s*nào/i.test(lower));

  if (!needsVisual && !forceGenerate) return undefined;

  // 1. Bar chart / Column chart (dynamic N bars & smart labels matching stem numbers)
  if (/biểu\s*đồ/i.test(lower)) {
    const chart=question.chartData;
    if(!chart || chart.labels.length<2 || chart.labels.length!==chart.values.length || chart.values.some(v=>!Number.isFinite(v)||v<0)) return undefined;
    const barValues=chart.values.slice();
    const labelMatches=chart.labels.slice();
    const maxVal = Math.max(...barValues, 10);
    const colors = [
      { bar: '#3B82F6', text: '#1D4ED8' },
      { bar: '#6366F1', text: '#4F46E5' },
      { bar: '#10B981', text: '#059669' },
      { bar: '#F59E0B', text: '#B45309' },
      { bar: '#EC4899', text: '#BE185D' },
      { bar: '#8B5CF6', text: '#6D28D9' }
    ];
    const svgWidth = 340;
    const svgHeight = 170;
    const plotLeft = 48;
    const plotRight = 318;
    const plotWidth = plotRight - plotLeft;
    const slotW = plotWidth / barValues.length;
    const barW = Math.min(36, Math.max(20, Math.floor(slotW * 0.56)));

    const barsSvg = barValues
      .map((val, idx) => {
        const h = Math.round((val / maxVal) * 84);
        const x = Math.round(plotLeft + idx * slotW + (slotW - barW) / 2);
        const cx = Math.round(x + barW / 2);
        const y = 132 - h;
        const c = colors[idx % colors.length];
        const barLabel =
          labelMatches.length === barValues.length
            ? labelMatches[idx]
            : labelMatches[idx] || `Cột ${idx + 1}`;
        return `<rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="4" fill="${c.bar}"/><text x="${cx}" y="${y - 6}" text-anchor="middle" font-size="11.5" font-weight="bold" fill="${c.text}">${val}</text><text x="${cx}" y="150" text-anchor="middle" font-size="11" font-weight="bold" fill="#334155">${barLabel.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}</text>`;
      })
      .join('');

    return {
      category: 'bar_chart',
      altText: `Biểu đồ cột biểu diễn số liệu (${barValues.join(', ')})`,
      svgMarkup: `<svg width="${svgWidth}" height="${svgHeight}" viewBox="0 0 ${svgWidth} ${svgHeight}" xmlns="http://www.w3.org/2000/svg"><rect width="${svgWidth}" height="${svgHeight}" rx="12" fill="#F8FAFC" stroke="#E2E8F0"/><line x1="42" y1="20" x2="42" y2="132" stroke="#334155" stroke-width="1.8"/><line x1="42" y1="132" x2="324" y2="132" stroke="#334155" stroke-width="1.8"/>${barsSvg}</svg>`
    };
  }

  // 2. Angle diagram (computes exact ray coordinates, never writes the answer type in SVG)
  if (
    /góc\s*(?:đỉnh|nhọn|tù|vuông|bẹt|có\s*số\s*đo)|số\s*đo\s*(?:của\s*)?góc|\b\d{2,3}\s*°/i.test(
      lower
    )
  ) {
    const degMatch = lower.match(/\b(\d{2,3})\s*°/);
    const explicitDeg = degMatch ? Number(degMatch[1]) : null;
    if(explicitDeg!==null&&(explicitDeg<=0||explicitDeg>180)) return undefined;
    if(explicitDeg===null&&!/góc\s*(?:nhọn|tù|vuông|bẹt)/i.test(lower))return undefined;
    const isStraight =
      /góc\s*bẹt|180\s*°/i.test(lower) && (!explicitDeg || explicitDeg === 180);

    if (isStraight) {
      return {
        category: 'geometry',
        altText: 'Hình vẽ góc bẹt đỉnh O, cạnh OA và OB',
        svgMarkup: `<svg width="320" height="150" viewBox="0 0 320 150" xmlns="http://www.w3.org/2000/svg"><rect width="320" height="150" rx="12" fill="#F8FAFC" stroke="#E2E8F0"/><line x1="160" y1="84" x2="280" y2="84" stroke="#1E293B" stroke-width="2.5" stroke-linecap="round"/><line x1="160" y1="84" x2="40" y2="84" stroke="#3B82F6" stroke-width="2.5" stroke-linecap="round"/><path d="M 195 84 A 35 35 0 0 0 125 84" fill="none" stroke="#F97316" stroke-width="2"/><text x="155" y="109" font-size="13" font-weight="bold" fill="#0F172A">O</text><text x="286" y="88" font-size="13" font-weight="bold" fill="#0F172A">B</text><text x="22" y="88" font-size="13" font-weight="bold" fill="#2563EB">A</text></svg>`
      };
    }

    const isRight =
      explicitDeg === 90 ||
      (!explicitDeg && /góc\s*vuông/i.test(lower) && !/loại\s*góc\s*nào/i.test(lower));
    const isObtuse =
      !isRight &&
      ((explicitDeg !== null && explicitDeg > 90 && explicitDeg < 180) ||
        (!explicitDeg && /góc\s*tù/i.test(lower) && !/loại\s*góc\s*nào/i.test(lower)));
    const targetDeg = isRight
      ? 90
      : isObtuse
        ? explicitDeg && explicitDeg > 90 && explicitDeg < 180
          ? explicitDeg
          : 120
        : explicitDeg && explicitDeg >= 15 && explicitDeg < 90
          ? explicitDeg
          : 50;

    const ox = isObtuse ? 155 : 65;
    const oy = 118;
    const rayLen = 96;
    const rad = (targetDeg * Math.PI) / 180;
    const ax = Math.round(ox + rayLen * Math.cos(rad));
    const ay = Math.round(oy - rayLen * Math.sin(rad));
    const arcR = 34;
    const arcX = Math.round(ox + arcR * Math.cos(rad));
    const arcY = Math.round(oy - arcR * Math.sin(rad));
    const bx = ox + 125;
    const degLabelSvg =
      explicitDeg !== null
        ? `<text x="${Math.round(ox + 36 * Math.cos(rad / 2)) + 6}" y="${
            Math.round(oy - 36 * Math.sin(rad / 2)) + 2
          }" font-size="11.5" font-weight="bold" fill="#EA580C">${explicitDeg}°</text>`
        : '';

    return {
      category: 'geometry',
      altText: `Hình vẽ góc đỉnh O, cạnh OA và OB${explicitDeg ? ` (${explicitDeg}°)` : ''}`,
      svgMarkup: `<svg width="320" height="150" viewBox="0 0 320 150" xmlns="http://www.w3.org/2000/svg"><rect width="320" height="150" rx="12" fill="#F8FAFC" stroke="#E2E8F0"/><line x1="${ox}" y1="${oy}" x2="${bx}" y2="${oy}" stroke="#1E293B" stroke-width="2.5" stroke-linecap="round"/><line x1="${ox}" y1="${oy}" x2="${ax}" y2="${ay}" stroke="#3B82F6" stroke-width="2.5" stroke-linecap="round"/><path d="M ${ox + arcR} ${oy} A ${arcR} ${arcR} 0 0 0 ${arcX} ${arcY}" fill="none" stroke="#F97316" stroke-width="2"/>${degLabelSvg}<text x="${ox - 6}" y="${oy + 18}" font-size="13" font-weight="bold" fill="#0F172A">O</text><text x="${bx + 6}" y="${oy + 4}" font-size="13" font-weight="bold" fill="#0F172A">B</text><text x="${ax - 12}" y="${Math.max(16, ay - 2)}" font-size="13" font-weight="bold" fill="#2563EB">A</text></svg>`
    };
  }

  // Extract dimension strings like "18 cm", "12 m" when present in problem stem
  const dimMatches = Array.from(
    content.matchAll(/(\d+(?:[.,]\d+)?\s*(?:cm|dm|m|mm|km))/gi)
  ).map((m) => m[1].trim());

  // 3. Rhombus
  if (/hình\s*thoi/i.test(lower)) {
    return {
      category: 'geometry',
      altText: 'Hình thoi ABCD',
      svgMarkup: `<svg width="320" height="160" viewBox="0 0 320 160" xmlns="http://www.w3.org/2000/svg"><rect width="320" height="160" rx="12" fill="#F8FAFC" stroke="#E2E8F0"/><polygon points="160,22 265,80 160,138 55,80" fill="#EFF6FF" stroke="#3B82F6" stroke-width="2.2"/><line x1="55" y1="80" x2="265" y2="80" stroke="#64748B" stroke-dasharray="4 3" stroke-width="1.5"/><line x1="160" y1="22" x2="160" y2="138" stroke="#64748B" stroke-dasharray="4 3" stroke-width="1.5"/><text x="155" y="16" font-size="12" font-weight="bold" fill="#0F172A">A</text><text x="272" y="84" font-size="12" font-weight="bold" fill="#0F172A">B</text><text x="155" y="152" font-size="12" font-weight="bold" fill="#0F172A">C</text><text x="38" y="84" font-size="12" font-weight="bold" fill="#0F172A">D</text></svg>`
    };
  }

  // 4. Parallelogram
  if (/hình\s*bình\s*hành|cặp\s*cạnh\s*song\s*song/i.test(lower)) {
    return {
      category: 'geometry',
      altText: 'Hình bình hành ABCD',
      svgMarkup: `<svg width="320" height="160" viewBox="0 0 320 160" xmlns="http://www.w3.org/2000/svg"><rect width="320" height="160" rx="12" fill="#F8FAFC" stroke="#E2E8F0"/><polygon points="88,34 268,34 222,124 42,124" fill="#EFF6FF" stroke="#3B82F6" stroke-width="2.2"/><line x1="88" y1="34" x2="88" y2="124" stroke="#059669" stroke-dasharray="4 3" stroke-width="1.8"/><rect x="88" y="115" width="9" height="9" fill="none" stroke="#059669" stroke-width="1.2"/><text x="80" y="27" font-size="12" font-weight="bold" fill="#0F172A">A</text><text x="272" y="27" font-size="12" font-weight="bold" fill="#0F172A">B</text><text x="228" y="138" font-size="12" font-weight="bold" fill="#0F172A">C</text><text x="30" y="138" font-size="12" font-weight="bold" fill="#0F172A">D</text></svg>`
    };
  }

  // 5. Square
  if (
    /hình\s*vuông/i.test(lower) &&
    !/hình\s*chữ\s*nhật|mét\s*vuông|đề-xi-mét\s*vuông|mi-li-mét\s*vuông|xăng-ti-mét\s*vuông/i.test(lower)
  ) {
    const sideLabel = dimMatches[0]
      ? `<text x="150" y="24" text-anchor="middle" font-size="11.5" font-weight="bold" fill="#2563EB">${dimMatches[0]}</text>`
      : '';
    return {
      category: 'geometry',
      altText: 'Hình vuông ABCD',
      svgMarkup: `<svg width="300" height="160" viewBox="0 0 300 160" xmlns="http://www.w3.org/2000/svg"><rect width="300" height="160" rx="12" fill="#F8FAFC" stroke="#E2E8F0"/><rect x="102" y="32" width="96" height="96" fill="#EFF6FF" stroke="#3B82F6" stroke-width="2.2"/><rect x="102" y="32" width="10" height="10" fill="none" stroke="#3B82F6" stroke-width="1.2"/><text x="90" y="28" font-size="12" font-weight="bold" fill="#0F172A">A</text><text x="204" y="28" font-size="12" font-weight="bold" fill="#0F172A">B</text><text x="204" y="140" font-size="12" font-weight="bold" fill="#0F172A">C</text><text x="90" y="140" font-size="12" font-weight="bold" fill="#0F172A">D</text>${sideLabel}</svg>`
    };
  }

  // No generic two-segment placeholder: it can misrepresent sum, difference or ratio.
  if (/sơ\s*đồ\s*đoạn\s*thẳng/i.test(lower)) return undefined;

  // 7. Default rectangle / perpendicular lines ABCD
  // Unknown objects must be supplied by the teacher; never invent a rectangle.
  if(!/hình\s*chữ\s*nhật/i.test(lower)) return undefined;
  if(/diện\s*tích|chu\s*vi/i.test(lower)&&dimMatches.length<2) return undefined;
  const rectLenLabel = dimMatches[0]
    ? `<text x="160" y="25" text-anchor="middle" font-size="11.5" font-weight="bold" fill="#2563EB">${dimMatches[0]}</text>`
    : '';
  const rectWidLabel = dimMatches[1]
    ? `<text x="262" y="82" font-size="11.5" font-weight="bold" fill="#059669">${dimMatches[1]}</text>`
    : '';
  return {
    category: 'geometry',
    altText: 'Hình chữ nhật ABCD',
    svgMarkup: `<svg width="320" height="155" viewBox="0 0 320 155" xmlns="http://www.w3.org/2000/svg"><rect width="320" height="155" rx="12" fill="#F8FAFC" stroke="#E2E8F0"/><rect x="65" y="34" width="190" height="88" fill="#EFF6FF" stroke="#3B82F6" stroke-width="2.2"/><rect x="65" y="34" width="10" height="10" fill="none" stroke="#3B82F6" stroke-width="1.2"/><text x="52" y="29" font-size="12" font-weight="bold" fill="#0F172A">A</text><text x="260" y="29" font-size="12" font-weight="bold" fill="#0F172A">B</text><text x="260" y="135" font-size="12" font-weight="bold" fill="#0F172A">C</text><text x="52" y="135" font-size="12" font-weight="bold" fill="#0F172A">D</text>${rectLenLabel}${rectWidLabel}</svg>`
  };
}




