import { GradingItem, MatrixSlotSpec, QuestionItem } from './types';

/**
 * Danh mục kỹ năng lõi Toán lớp 4 theo Chương trình GDPT 2018 (Ban hành kèm Thông tư 32/2018/TT-BGDĐT)
 * và định chuẩn 3 mức nhận thức theo Thông tư 27/2020/TT-BGDĐT.
 */
export type Grade4MathSkillId =
  | 'natural_read_write'
  | 'natural_even_odd'
  | 'natural_rounding'
  | 'natural_compare_order'
  | 'natural_add_sub'
  | 'natural_mul_div'
  | 'natural_expression_letter'
  | 'natural_word_problem_multistep'
  | 'natural_sum_diff'
  | 'natural_average'
  | 'natural_unitary_method'
  | 'fraction_concept'
  | 'fraction_simplify'
  | 'fraction_common_denom'
  | 'fraction_compare_order'
  | 'fraction_add_sub'
  | 'fraction_mul_div'
  | 'fraction_of_number'
  | 'geometry_angle'
  | 'geometry_perpendicular_parallel'
  | 'geometry_parallelogram_rhombus'
  | 'geometry_perimeter_area'
  | 'measurement_mass'
  | 'measurement_area_units'
  | 'measurement_time'
  | 'stats_data_chart'
  | 'stats_probability'
  | 'general';

export interface WordProblemAnalysis {
  isWordProblem: boolean;
  confidence: number;
  hasActorsOrSetting: boolean;
  hasQuantityWithUnits: boolean;
  hasQuantitativeRelation: boolean;
  hasTargetQuestion: boolean;
  isBareCalculationOrConversion: boolean;
  reasons: string[];
}

export interface YccdSkillAuditResult {
  isAligned: boolean;
  questionSkill: Grade4MathSkillId;
  objectiveSkill: Grade4MathSkillId;
  reason?: string;
}

export interface CognitiveDemandAuditResult {
  isAligned: boolean;
  inferredLevel: 1 | 2 | 3;
  isTooSimple?: boolean;
  reason?: string;
}

const UNICODE_BOUNDARY_START = '(?<![\\p{L}\\p{N}])';
const UNICODE_BOUNDARY_END = '(?![\\p{L}\\p{N}])';

function uWordRegex(pattern: string, flags = 'iu'): RegExp {
  return new RegExp(`${UNICODE_BOUNDARY_START}(?:${pattern})${UNICODE_BOUNDARY_END}`, flags);
}

/**
 * Item 13: Phân tích cấu trúc bài toán có lời văn (structural detection),
 * KHÔNG phụ thuộc danh sách từ khóa cố định kiểu "cửa hàng/thư viện".
 * Nhận diện được bối cảnh mới (bể cá, vòi nước, sân khấu, khu bảo tồn, xưởng mộc, trạm khí tượng...)
 * và loại bỏ câu đặt tính, đổi đơn vị, nhận diện khái niệm thuần túy.
 */
export function analyzeWordProblemStructure(content: string): WordProblemAnalysis {
  const raw = String(content || '').trim();
  const lower = raw.toLowerCase().replace(/−/g, '-');
  const reasons: string[] = [];

  if (!raw || raw.length < 25) {
    return {
      isWordProblem: false,
      confidence: 0,
      hasActorsOrSetting: false,
      hasQuantityWithUnits: false,
      hasQuantitativeRelation: false,
      hasTargetQuestion: false,
      isBareCalculationOrConversion: true,
      reasons: ['Nội dung quá ngắn để là một bài toán có lời văn lớp 4.']
    };
  }

  // 1. Nhận diện câu đặt tính / tính giá trị biểu thức / đổi đơn vị / nhận diện khái niệm thuần túy
  const isBareVerticalOrCalc =
    /^(?:đặt\s*tính\s*rồi\s*tính|tính\s*(?:bằng\s*cách\s*thuận\s*tiện|giá\s*trị\s*(?:của\s*)?biểu\s*thức|nhanh|nhẩm)?\s*:|rút\s*gọn\s*(?:các\s*)?phân\s*số|quy\s*đồng\s*mẫu\s*số|so\s*sánh\s*(?:các\s*|hai\s*)?(?:phân\s*số|số)|sắp\s*xếp\s*(?:các\s*)?(?:phân\s*số|số)|viết\s*(?:các\s*)?số|đọc\s*số|làm\s*tròn\s*số|tìm\s*x\b|điền\s*(?:dấu|số\s*thích\s*hợp)|đổi\s*đơn\s*vị|số\s*thích\s*hợp\s*điền\s*vào\s*chỗ\s*chấm|trong\s*các\s*(?:số|phân\s*số|góc|hình)\s*(?:sau|dưới\s*đây))/iu.test(
      lower
    );

  const isBareUnitConversion =
    /(?:=\s*(?:\.{2,}|…|\?)\s*(?:kg|g|yến|tạ|tấn|mm²|cm²|dm²|m²|km²|giây|phút|giờ|thế\s*kỉ|cm|dm|m|km)|đổi\s*đơn\s*vị\s*đo)/iu.test(
      lower
    ) && !/hỏi|bao\s*nhiêu|còn\s*lại|tất\s*cả|trung\s*bình|mỗi/iu.test(lower);

  const isPureConceptMcq =
    /(?:chữ\s*số\s*\d+\s*(?:trong\s*số|thuộc\s*hàng)|số\s*nào\s*(?:dưới\s*đây\s*)?là\s*số\s*(?:chẵn|lẻ)|thuộc\s*loại\s*góc\s*nào|phân\s*số\s*nào\s*(?:bằng|lớn\s*hơn|bé\s*hơn|tối\s*giản)|kết\s*quả\s*(?:của\s*)?phép\s*(?:tính|cộng|trừ|nhân|chia))/iu.test(
      lower
    );

  const isBareCalculationOrConversion =
    isBareVerticalOrCalc || isBareUnitConversion || isPureConceptMcq;

  // 2. Cấu trúc chủ thể / bối cảnh thực tiễn (đại từ, danh từ chỉ đối tượng/địa điểm + động từ hành động/sở hữu)
  const hasBudgetChoice = /mua\s+hai\s+món|chọn\s+hai\s+món/iu.test(lower) && /tổng\s+giá\s+tiền|tổng\s+số\s+tiền/iu.test(lower) && /không\s+vượt|không\s+quá/iu.test(lower) && /(?:giá|nghìn\s+đồng|đồng)/iu.test(lower);
  const hasActorsOrSetting = hasBudgetChoice || (
    uWordRegex(
      'một|hai|ba|bốn|năm|sáng|chiều|ngày|tuần|tháng|năm\\s+ngoái|buổi|bể|vòi|hồ|sông|ao|đoàn|đội|tổ|nhóm|lớp|trường|xưởng|trạm|khu|vườn|ruộng|đồng|sân|phòng|nhà|kho|xe|tàu|thuyền|bạn|em|anh|chị|cô|chú|bác|ông|bà|người|công\\s+nhân|nông\\s+dân|học\\s+sinh|cửa\\s+hàng|siêu\\s+thị|thư\\s+viện|trang\\s+trại|công\\s+ti|công\\s+ty|cơ\\s+sở|mảnh|thửa|tấm|cuộn|thùng|can|chai|bình|bao|hộp|gói|túi|chiếc|quyển'
    ).test(lower) &&
    uWordRegex(
      'có|chảy|đổ|bơm|chứa|đựng|trồng|thu\\s+hoạch|mua|bán|nhập|xuất|chở|đi|chạy|làm|sản\\s+xuất|đóng|xếp|chia|phát|tặng|biếu|ăn|uống|quyên\\s+góp|mượn|đọc|viết|dùng|cắt|lát|rào|sơn|nuôi|thả|bắt|góp|tiết\\s+kiệm|chi\\s+tiêu|lấy|rót|cân|đo'
    ).test(lower));

  // 3. Đại lượng số gắn kèm danh từ/đơn vị đo (ví dụ: "120 lít", "3/5 bể", "45 con cá", "18 m", "2 tấn 5 tạ")
  const hasQuantityWithUnits =
    /(?:\d+(?:[.,]\d+)?|\d+\s*\/\s*\d+)\s*(?:lít|l\b|ml|kg|g|yến|tạ|tấn|m²|dm²|cm²|mm²|km|m|dm|cm|mm|giờ|phút|giây|ngày|tuần|tháng|năm|đồng|nghìn\s*đồng|con|cây|quả|bông|quyển|cuốn|chiếc|cái|bộ|hộp|gói|thùng|bao|túi|can|chai|bình|tấm|viên|bể|vòi|phần|học\s*sinh|bạn|người|xe|chuyến|lần|tổ|đội|hàng|luống|sản\s*phẩm|bông\s*hoa|viên\s*gạch|mét|ki-lô-gam)/iu.test(
      lower
    ) ||
    // Hoặc có ít nhất 2 số/phân số khác nhau trong cùng một câu văn kể
    (raw.match(/\d+(?:\s*\/\s*\d+)?/g) || []).length >= 2;

  // 4. Quan hệ định lượng giữa các đại lượng trong ngữ cảnh
  const hasQuantitativeRelation =
    uWordRegex(
      'nhiều\\s+hơn|ít\\s+hơn|lớn\\s+hơn|bé\\s+hơn|dài\\s+hơn|ngắn\\s+hơn|nặng\\s+hơn|nhẹ\\s+hơn|gấp|bằng|kém|tổng|hiệu|cả\\s+hai|cả\\s+ba|tất\\s+cả|còn\\s+lại|sau\\s+đó|tiếp\\s+theo|lần\\s+thứ|ngày\\s+thứ|buổi\\s+sáng|buổi\\s+chiều|vòi\\s+thứ|tổ\\s+thứ|mỗi|trung\\s+bình|chia\\s+đều|đựng\\s+được|chảy\\s+vào|chảy\\s+ra|chiếm|so\\s+với|chu\\s+vi|diện\\s+tích|nửa\\s+chu\\s+vi|trong\\s+đó|phần\\s+bằng\\s+nhau'
    ).test(lower);

  // 5. Câu hỏi tìm ẩn số mục tiêu
  const hasTargetQuestion = (hasBudgetChoice && /(?:nên\s+mua|chọn)\s+(?:những\s+)?món\s+nào/iu.test(lower)) ||
    /(?:hỏi\b|bao\s*nhiêu|cho\s*biết|(?:bạn|vòi|người|lớp|xe|bể|xã)\s*nào|viết\s*phân\s*số|rút\s*gọn\s*phân\s*số|tính\s*(?:số|lượng|khối\s*lượng|chiều|diện\s*tích|chu\s*vi|quãng\s*đường|thời\s*gian|giá\s*tiền|số\s*tiền|số\s*lít|số\s*con|phần\s*bể|tổng|trung\s*bình)|tìm\s*(?:số|chiều|khối\s*lượng|lượng|phần|mỗi)|cần\s*(?:ít\s*nhất\s*)?bao\s*nhiêu|mất\s*bao\s*nhiêu|đủ\s*không|được\s*mấy|còn\s*mấy|còn\s*lại\s*bao\s*nhiêu|nhiều\s*hơn\s*bao\s*nhiêu|ít\s*hơn\s*bao\s*nhiêu)/iu.test(
      lower
    );

  if (hasActorsOrSetting) reasons.push('Có bối cảnh/chủ thể gắn với hoạt động thực tiễn.');
  if (hasQuantityWithUnits) reasons.push('Có đại lượng số kèm đơn vị/đối tượng cụ thể.');
  if (hasQuantitativeRelation) reasons.push('Có quan hệ định lượng giữa các đại lượng.');
  if (hasTargetQuestion) reasons.push('Có câu hỏi yêu cầu tìm đại lượng chưa biết.');
  if (isBareCalculationOrConversion) reasons.push('Dạng lệnh tính toán/đổi đơn vị/nhận diện thuần túy.');

  const score =
    (hasActorsOrSetting ? 0.3 : 0) +
    (hasQuantityWithUnits ? 0.25 : 0) +
    (hasQuantitativeRelation ? 0.25 : 0) +
    (hasTargetQuestion ? 0.2 : 0) -
    (isBareCalculationOrConversion ? 0.75 : 0);

  const isWordProblem =
    !isBareCalculationOrConversion &&
    hasTargetQuestion &&
    hasQuantityWithUnits &&
    (hasActorsOrSetting || hasQuantitativeRelation) &&
    score >= 0.65;

  return {
    isWordProblem,
    confidence: Math.max(0, Math.min(1, Number(score.toFixed(2)))),
    hasActorsOrSetting,
    hasQuantityWithUnits,
    hasQuantitativeRelation,
    hasTargetQuestion,
    isBareCalculationOrConversion,
    reasons
  };
}

/**
 * Phân loại kỹ năng toán học thực tế của một câu hỏi Toán 4.
 * Lưu ý: KHÔNG khớp ký tự `:` hay chữ `x` trong từ tiếng Việt ("Đặt tính rồi tính:", "xếp", "xã").
 */
export function classifyQuestionMathSkill(
  question: Pick<QuestionItem, 'content' | 'type' | 'topic' | 'subtopic' | 'mathType' | 'options' | 'trueFalseItems' | 'matchingPairs'>
): Grade4MathSkillId {
  const raw = String(question.content || '').trim();
  const lower = raw.toLowerCase().replace(/−/g, '-');
  const wp = analyzeWordProblemStructure(raw);
  const fullText = [
    lower,
    ...(question.options || []).map((o) => String(o.text || '').toLowerCase()),
    ...(question.trueFalseItems || []).map((t) => String(t.statement || '').toLowerCase()),
    ...(question.matchingPairs || []).map((p) => `${p.leftText} ${p.rightText}`.toLowerCase())
  ].join(' ');

  // 1. Thống kê & Xác suất
  if (
    /xúc\s*xắc|tung\s*đồng\s*xu|mặt\s*sấp|mặt\s*ngửa|sự\s*kiện|khả\s*năng\s*xảy\s*ra|rút\s*(?:thẻ|(?:một\s*)?viên\s*bi)|lấy\s*ngẫu\s*nhiên|số\s*lần\s*xuất\s*hiện/iu.test(
      lower
    )
  ) {
    return 'stats_probability';
  }
  if (
    /biểu\s*đồ(?:\s*cột)?|dãy\s*số\s*liệu|bảng\s*số\s*liệu\s*thống\s*kê/iu.test(lower) ||
    (/thống\s*kê/iu.test(lower) && !/xã\s*nào|số\s*dân|lớn\s*nhất|bé\s*nhất/iu.test(lower))
  ) {
    return 'stats_data_chart';
  }

  // 2. Hình học & Đo lường
  if (
    /góc\s*(?:nhọn|tù|bẹt|vuông)|thước\s*đo\s*góc|số\s*đo\s*góc|góc\s*đỉnh\s*[a-z]|đơn\s*vị\s*đo\s*góc|\d+\s*°/iu.test(
      lower
    )
  ) {
    return 'geometry_angle';
  }
  if (/hai\s*đường\s*thẳng\s*(?:vuông\s*góc|song\s*song)|cạnh\s*(?:vuông\s*góc|song\s*song)/iu.test(lower)) {
    return 'geometry_perpendicular_parallel';
  }
  if (/hình\s*bình\s*hành|hình\s*thoi/iu.test(lower)) {
    return 'geometry_parallelogram_rhombus';
  }
  if (/chu\s*vi|diện\s*tích/iu.test(lower) && !/đổi\s*đơn\s*vị|=\s*\.{2,}/iu.test(lower)) {
    return 'geometry_perimeter_area';
  }
  if (
    (uWordRegex('yến|tạ|tấn').test(lower) || /đổi\s*đơn\s*vị\s*đo\s*khối\s*lượng|khối\s*lượng.*(?:yến|tạ|tấn|kg)/iu.test(lower)) &&
    (!wp.isWordProblem || /bao\s*nhiêu\s*ki-lô-gam|bao\s*nhiêu\s*kg|(?:còn\s*lại|chuyển\s*đi).*kg/iu.test(lower) ||
      new RegExp(
        `đổi|chuyển\\s*đổi|(?:yến|tạ|tấn).*${UNICODE_BOUNDARY_START}(?:kg|g)${UNICODE_BOUNDARY_END}|${UNICODE_BOUNDARY_START}(?:kg|g)${UNICODE_BOUNDARY_END}.*(?:yến|tạ|tấn)`,
        'iu'
      ).test(lower)) &&
    !/\d+\s*\/\s*\d+|phân\s*số/iu.test(lower)
  ) {
    return 'measurement_mass';
  }
  if (/dm²|m²|mm²|cm²|đề-xi-mét\s*vuông|mét\s*vuông|mi-li-mét\s*vuông/iu.test(lower)) {
    return 'measurement_area_units';
  }
  if (/thế\s*kỉ|giây|phút.*giây|năm\s+\d{3,4}\s+thuộc\s+thế\s+kỉ/iu.test(lower)) {
    return 'measurement_time';
  }

  const matchingMath = (question.matchingPairs || []).map(p => p.leftText).join(' ').replace(/−/g,'-');
  if (question.type === 'matching' && /\d+\s*\/\s*\d+\s*[+\-]/.test(matchingMath)) return 'fraction_add_sub';
  if (question.type === 'matching' && /\d+\s*\/\s*\d+\s*[×*:÷]/.test(matchingMath)) return 'fraction_mul_div';
  if (question.type === 'matching' && /(?:kg|yến|tạ|tấn)/i.test(matchingMath)) return 'measurement_mass';
  // 3. Phân số (ưu tiên phân biệt rõ các kỹ năng phân số con)
  const hasFractionCue = /\d+\s*\/\s*\d+|phân\s*số|tử\s*số|mẫu\s*số/iu.test(fullText);
  if (hasFractionCue) {
    // Comparison with an answer sign is not a fraction concept task. Require two fractions and explicit comparison signs.
    if (/điền\s*dấu/iu.test(lower) && /[<>]/.test(lower) && (lower.match(/\d+\s*\/\s*\d+/g)||[]).length>=2) return 'fraction_compare_order';
    // Lưu ý: KHÔNG gắn `fraction_simplify` hoặc `fraction_common_denom` cho bài toán có lời văn (vd: Hai vòi nước so sánh phân số)
    if (!wp.isWordProblem && /rút\s*gọn|tối\s*giản/iu.test(lower)) {
      return 'fraction_simplify';
    }
    if (/quy\s*đồng(?:\s*mẫu\s*số)?|mẫu\s*số\s*chung/iu.test(lower) && (!wp.isWordProblem || /một\s*bạn\s*quy\s*đồng/.test(lower))) {
      return 'fraction_common_denom';
    }
    if (/chọn\s+một\s+trong\s+các\s+phân\s+số/.test(lower) && /số\s+bạn/.test(lower) && /\d+\s*\/\s*\d+/.test(lower)) return 'fraction_of_number';
    if (/tính\s+tích\s+và\s+thương/iu.test(lower) && (lower.match(/\d+\s*\/\s*\d+/g)||[]).length>=2) return 'fraction_mul_div';
    if (/mua\s+\d+\s*\/\s*\d+\s*số/iu.test(lower) && /còn\s*lại\s*bao\s*nhiêu/iu.test(lower) && (lower.match(/\d+\s*\/\s*\d+/g)||[]).length>=2 && /ban\s*đầu/iu.test(lower)) return 'fraction_of_number';
    // Fraction of a known quantity, including distributing/receiving/cutting a part.
    if (/(?:cắt\s+đi|nhận|phát|là)\s+\d+\s*\/\s*\d+\s*(?:số|chiều|khối|lượng|diện|quãng|tổng)/iu.test(lower) && /bao\s+nhiêu|còn\s+lại|hỏi/iu.test(lower) && (lower.match(/\d+/g)||[]).length>=3) return 'fraction_of_number';
    const hasFracAddSub =
      /(?:\d+|\?|\.{3})\s*[+\-]\s*\d+\s*\/\s*\d+|\d+\s*\/\s*\d+\s*[+\-]\s*(?:\d+|\?|\.{3})|phép\s*(?:cộng|trừ)\s*phân\s*số|tổng\s*(?:của\s*)?hai\s*phân\s*số|hiệu\s*(?:của\s*)?hai\s*phân\s*số|(?:cả\s*hai|sau\s*hai|cộng\s*thêm|bớt\s*đi|còn\s*lại).*(?:mấy|bao\s*nhiêu)\s*phần/iu.test(
        lower
      );
    if (
      /so\s*sánh|lớn\s*nhất|bé\s*nhất|nhỏ\s*nhất|lớn\s*hơn|bé\s*hơn|nhỏ\s*hơn|sắp\s*xếp.*(?:tăng|giảm|bé\s*đến\s*lớn|lớn\s*đến\s*bé)|nhiều\s*hơn|ít\s*hơn|nhanh\s*hơn/iu.test(
        lower
      ) &&
      !hasFracAddSub &&
      !/tìm\s*phân\s*số\s*của|còn\s*lại\s*bao\s*nhiêu\s*(?:kg|m|lít|quyển|cây|con)/iu.test(lower)
    ) {
      return 'fraction_compare_order';
    }
    if (
      /phân\s*số\s*của\s*một\s*số|(?:bằng|chiếm|bán|giao|chuyển|phát|dùng|lấy|đọc|mượn|cho|tặng|sử\s*dụng|trồng|thu\s*hoạch|nhập)(?:\s+(?:được|hết|thêm|về|cho\s+\S+)){0,3}\s+\d+\s*\/\s*\d+\s*(?:số|chiều|khối|lượng|diện|quãng|tổng|sản)|\d+\s*\/\s*\d+\s*(?:số\s+\S+\s+đó|của\s*\d+)/iu.test(
        lower
      )
    ) {
      return 'fraction_of_number';
    }
    const hasFracMulDiv =
      /\d+\s*\/\s*\d+\s*(?:[×*÷]|\s*[x:]\s*)\s*\d+|\d+\s*(?:[×*÷]|\s*[x:]\s*)\s*\d+\s*\/\s*\d+|phép\s*(?:nhân|chia)\s*phân\s*số/iu.test(
        lower
      );
    if (hasFracMulDiv) {
      return 'fraction_mul_div';
    }
    if (hasFracAddSub) {
      return 'fraction_add_sub';
    }
    return 'fraction_concept';
  }

  // 4. Số tự nhiên & Bài toán có lời văn
  if (wp.isWordProblem && /(?:mua|chọn)\s+hai\s+món/iu.test(lower) && /tổng\s+(?:giá|số)\s+tiền/iu.test(lower) && /không\s+vượt|không\s+quá/iu.test(lower)) return 'natural_word_problem_multistep';
  if (/\d+\s*(?:hộp|thùng|bao|túi|kiện|gói|giỏ)\s+(?:giống\s*nhau|như\s*nhau|như\s*thế|chứa|đựng)/iu.test(lower) && /\d+\s*(?:hộp|thùng|bao|túi|kiện|gói|giỏ)\s+như\s*thế/iu.test(lower)) return 'natural_unitary_method';
  // Tổng - Hiệu
  if (
    /tổng\s*và\s*hiệu|tìm\s*hai\s*số.*tổng.*hiệu/iu.test(lower) ||
    (wp.isWordProblem &&
      (/tổng|cả\s*hai|tất\s*cả|nửa\s*chu\s*vi/iu.test(lower) ||
        (/(?:^|[.!?]\s*)hai\s+(?:lớp|tổ|nhóm|đội)\s+(?:quyên\s*góp|góp|thu\s*gom|trồng|có|làm\s*được|đọc|bán)\s+\d[\d\s]*\s/iu.test(lower) && /mỗi\s+(?:lớp|tổ|nhóm|đội)/iu.test(lower))) &&
      /nhiều\s*hơn|ít\s*hơn|hơn|kém|hiệu|dài\s*hơn|ngắn\s*hơn/iu.test(lower) &&
      !/trung\s*bình\s*cộng|gấp\s+\d+\s+lần/iu.test(lower))
  ) {
    return 'natural_sum_diff';
  }

  // Trung bình cộng
  if (/trung\s*bình\s*cộng|trung\s*bình\s*mỗi|trung\s*bình\s*(?:hai|ba|bốn|năm|\d+)\s*ngày/iu.test(lower)) {
    return 'natural_average';
  }

  // Rút về đơn vị
  if (
    wp.isWordProblem &&
    /(?:xếp\s*đều|chia\s*đều|đóng\s*đều|đựng\s*đều|mua\s+\d+\s+\S+\s+hết|chạy\s+\d+\s+giờ\s+được|đi\s+\d+\s+giờ\s+được).*(?:hỏi\s+\d+|nếu\s+có\s+\d+|mua\s+\d+|trong\s+\d+|cần\s+bao\s*nhiêu)/iu.test(
      lower
    )
  ) {
    return 'natural_unitary_method';
  }

  // Biểu thức chứa chữ
  if (
    /biểu\s*thức.*(?:chứa\s*chữ|với\s*[a-z]\s*=)|với\s+[a-z]\s*=\s*\d+/iu.test(lower)
  ) {
    return 'natural_expression_letter';
  }

  // Số chẵn / số lẻ (KHÔNG gán cho bài toán ghép số từ thẻ chữ số / làm tròn / so sánh / sắp xếp)
  if (
    /số\s*chẵn|số\s*lẻ/iu.test(lower) &&
    !/ghép\s*thành|lớn\s*nhất|bé\s*nhất|làm\s*tròn|so\s*sánh|sắp\s*xếp/iu.test(lower) &&
    !wp.isWordProblem
  ) {
    return 'natural_even_odd';
  }

  // Ước lượng một phép nhân là kỹ năng nhân kết hợp làm tròn.
  if (/ước\s*lượng/.test(lower) && /\d\s*×\s*\d/.test(lower)) return 'natural_mul_div';
  // Làm tròn số
  if (/làm\s*tròn/iu.test(lower) && !wp.isWordProblem) {
    return 'natural_rounding';
  }

  // Bài toán có lời văn (nhiều bước hoặc ngữ cảnh thực tế)
  if (wp.isWordProblem || question.type === 'word_problem') {
    return 'natural_word_problem_multistep';
  }

  // So sánh, sắp xếp số tự nhiên
  if (/so\s*sánh|sắp\s*xếp|lớn\s*nhất|bé\s*nhất|số\s*liền\s*(?:trước|sau)|ghép\s*thành/iu.test(lower)) {
    return 'natural_compare_order';
  }

  // Đọc, viết, hàng và lớp
  if (
    /được\s*viết\s*là|được\s*đọc\s*là|thuộc\s*hàng|thuộc\s*lớp|giá\s*trị\s*của\s*chữ\s*số|lớp\s*triệu|hàng\s*trăm\s*nghìn|cấu\s*tạo\s*thập\s*phân/iu.test(
      lower
    )
  ) {
    return 'natural_read_write';
  }

  // Phép nhân / chia số tự nhiên (chỉ khớp toán tử có số bao quanh, tránh khớp dấu `:` hoặc chữ `x`)
  const hasDigitMulDiv =
    /\d\s*(?:[×*÷]|\s*[x:]\s*)\s*\d|phép\s*(?:nhân|chia)|tích\s*của|thương\s*của|chia\s*cho|nhân\s*với/iu.test(
      lower
    );
  const hasDigitAddSub =
    /\d\s*[+\-]\s*\d|phép\s*(?:cộng|trừ)|tổng\s*của|hiệu\s*của/iu.test(lower);

  if (hasDigitMulDiv) {
    return 'natural_mul_div';
  }
  if (hasDigitAddSub || question.type === 'vertical_calc') {
    return 'natural_add_sub';
  }

  return 'general';
}

/**
 * Phân loại kỹ năng mục tiêu từ chuỗi YCCĐ nguyên văn (GDPT 2018) và mạch/chủ đề.
 */
export function classifyObjectiveMathSkill(
  objective?: string,
  subtopic?: string
): Grade4MathSkillId {
  const obj = String(objective || '').toLowerCase().trim();
  const sub = String(subtopic || '').toLowerCase().trim();
  const combined = `${obj} ${sub}`.trim();

  if (!combined) return 'general';
  // YCCĐ trải nghiệm tích hợp nhiều mạch không đồng nghĩa với bài thống kê.
  if (/thực\s*hành\s*vận\s*dụng\s*các\s*kiến\s*thức\s*toán\s*học/iu.test(obj) && /giải\s*quyết.*vấn\s*đề\s*thực\s*tiễn/iu.test(obj) && /số.*phép\s*tính.*hình\s*học.*thống\s*kê/iu.test(obj)) return 'general';


  // Thống kê & Xác suất
  if (/sự\s*kiện|số\s*lần\s*xuất\s*hiện|xác\s*suất/iu.test(obj)) return 'stats_probability';
  if (/biểu\s*đồ\s*cột|dãy\s*số\s*liệu|thống\s*kê/iu.test(obj)) return 'stats_data_chart';

  // Hình học & Đo lường
  if (
    /góc\s*(?:nhọn|tù|bẹt|vuông)|đo\s*góc|đơn\s*vị\s*đo\s*góc/iu.test(obj) &&
    !/hai\s*đường\s*thẳng|hình\s*bình\s*hành|hình\s*thoi|yến|tạ|tấn/iu.test(obj)
  ) {
    return 'geometry_angle';
  }
  if (/hai\s*đường\s*thẳng\s*(?:vuông\s*góc|song\s*song)/iu.test(obj)) {
    return 'geometry_perpendicular_parallel';
  }
  if (/hình\s*bình\s*hành|hình\s*thoi/iu.test(obj)) {
    return 'geometry_parallelogram_rhombus';
  }
  if (
    (uWordRegex('yến|tạ|tấn').test(obj) || /đơn\s*vị\s*đo\s*khối\s*lượng/iu.test(obj)) &&
    !/dm²|m²|mm²|giây|thế\s*kỉ|góc|hình/iu.test(obj)
  ) {
    return 'measurement_mass';
  }
  if (
    /dm²|m²|mm²|đề-xi-mét\s*vuông|mét\s*vuông|mi-li-mét\s*vuông|đơn\s*vị\s*đo\s*diện\s*tích/iu.test(obj) &&
    !/giây|thế\s*kỉ|yến|tạ|tấn/iu.test(obj)
  ) {
    return 'measurement_area_units';
  }
  if (/giây|thế\s*kỉ|đơn\s*vị\s*đo\s*thời\s*gian/iu.test(obj) && !/dm²|m²|mm²|yến|tạ|tấn/iu.test(obj)) {
    return 'measurement_time';
  }

  // Phân số (tách bạch cụ thể từng YCCĐ phân số)
  if (/phân\s*số|mẫu\s*số|tử\s*số/iu.test(obj)) {
    const hasSimplify = /rút\s*gọn/iu.test(obj);
    const hasCommonDenom = /quy\s*đồng/iu.test(obj);
    const hasCompare = /so\s*sánh|sắp\s*xếp/iu.test(obj);
    const hasAddSub = /cộng.*trừ|phép\s*cộng|phép\s*trừ/iu.test(obj);
    const hasMulDiv = /nhân.*chia|phép\s*nhân|phép\s*chia/iu.test(obj);
    const hasFracOfNum = /phân\s*số\s*của\s*một\s*số/iu.test(obj);

    if (hasSimplify && !hasCompare && !hasAddSub && !hasMulDiv) return 'fraction_simplify';
    if (hasCommonDenom && !hasCompare && !hasAddSub && !hasMulDiv) return 'fraction_common_denom';
    if (hasCompare && !hasAddSub && !hasMulDiv) return 'fraction_compare_order';
    if (hasFracOfNum && !hasAddSub) return 'fraction_of_number';
    if (hasMulDiv && !hasAddSub) return 'fraction_mul_div';
    if (hasAddSub && !hasMulDiv) return 'fraction_add_sub';
    if (/khái\s*niệm\s*phân\s*số|thương\s*của\s*phép\s*chia/iu.test(obj)) return 'fraction_concept';
    return 'fraction_concept';
  }

  // Số tự nhiên & Giải toán
  if (/tổng\s*và\s*hiệu/iu.test(obj)) return 'natural_sum_diff';
  if (/trung\s*bình\s*cộng/iu.test(obj)) return 'natural_average';
  if (/rút\s*về\s*đơn\s*vị/iu.test(obj)) return 'natural_unitary_method';
  if (/hai\s*(?:hoặc|hay)\s*ba\s*bước\s*tính|ba\s*bước\s*tính|giải\s*(?:được\s*)?(?:một\s*số\s*)?bài\s*toán/iu.test(obj)) {
    return 'natural_word_problem_multistep';
  }
  if (/số\s*chẵn.*số\s*lẻ|nhận\s*biết\s*(?:được\s*)?số\s*chẵn/iu.test(obj)) {
    return 'natural_even_odd';
  }
  if (/biểu\s*thức\s*(?:chứa\s*)?chữ/iu.test(obj)) return 'natural_expression_letter';
  if (/làm\s*tròn\s*số/iu.test(obj) && !/đọc,\s*viết|so\s*sánh/iu.test(obj)) return 'natural_rounding';
  if (/so\s*sánh.*sắp\s*(?:xếp|thứ\s*tự)|so\s*sánh\s*các\s*số/iu.test(obj) && !/đọc,\s*viết/iu.test(obj)) {
    return 'natural_compare_order';
  }
  if (/đọc,\s*viết|hàng\s*và\s*lớp|lớp\s*triệu/iu.test(obj)) return 'natural_read_write';
  if (/tính\s*chất.*của\s*phép\s*nhân|phân\s*phối\s*của\s*phép\s*nhân/iu.test(obj)) return 'natural_mul_div';
  if (/phép\s*nhân|nhân\s*với|phép\s*chia|chia\s*cho/iu.test(obj) && !/phép\s*cộng|phép\s*trừ/iu.test(obj)) {
    return 'natural_mul_div';
  }
  if (/phép\s*cộng|phép\s*trừ|tính\s*chất\s*giao\s*hoán.*cộng/iu.test(obj)) {
    return 'natural_add_sub';
  }

  return 'general';
}

const COMPATIBLE_SKILLS: Record<Grade4MathSkillId, Grade4MathSkillId[]> = {
  natural_read_write: ['natural_read_write', 'natural_compare_order', 'natural_rounding', 'natural_even_odd'],
  natural_even_odd: ['natural_even_odd'],
  natural_rounding: ['natural_rounding', 'natural_read_write', 'natural_compare_order'],
  natural_compare_order: ['natural_compare_order', 'natural_read_write', 'natural_rounding', 'natural_word_problem_multistep'],
  natural_add_sub: ['natural_add_sub', 'natural_word_problem_multistep', 'natural_sum_diff', 'natural_expression_letter'],
  natural_mul_div: ['natural_mul_div', 'natural_word_problem_multistep', 'natural_average', 'natural_unitary_method', 'natural_expression_letter'],
  natural_expression_letter: ['natural_expression_letter', 'natural_add_sub', 'natural_mul_div'],
  natural_word_problem_multistep: ['natural_word_problem_multistep', 'natural_sum_diff', 'natural_average', 'natural_unitary_method', 'natural_add_sub', 'natural_mul_div', 'geometry_perimeter_area'],
  natural_sum_diff: ['natural_sum_diff'],
  natural_average: ['natural_average', 'stats_data_chart'],
  natural_unitary_method: ['natural_unitary_method', 'natural_word_problem_multistep'],
  fraction_concept: ['fraction_concept', 'fraction_simplify', 'fraction_common_denom', 'fraction_compare_order'],
  fraction_simplify: ['fraction_simplify'],
  fraction_common_denom: ['fraction_common_denom', 'fraction_compare_order'],
  fraction_compare_order: ['fraction_compare_order', 'fraction_common_denom'],
  fraction_add_sub: ['fraction_add_sub', 'fraction_of_number'],
  fraction_mul_div: ['fraction_mul_div', 'fraction_of_number'],
  fraction_of_number: ['fraction_of_number', 'fraction_mul_div', 'fraction_add_sub'],
  geometry_angle: ['geometry_angle'],
  geometry_perpendicular_parallel: ['geometry_perpendicular_parallel', 'geometry_parallelogram_rhombus'],
  geometry_parallelogram_rhombus: ['geometry_parallelogram_rhombus', 'geometry_perpendicular_parallel', 'geometry_perimeter_area'],
  geometry_perimeter_area: ['geometry_perimeter_area', 'geometry_parallelogram_rhombus', 'measurement_area_units'],
  measurement_mass: ['measurement_mass'],
  measurement_area_units: ['measurement_area_units', 'geometry_perimeter_area'],
  measurement_time: ['measurement_time'],
  stats_data_chart: ['stats_data_chart', 'natural_average'],
  stats_probability: ['stats_probability'],
  general: []
};

/**
 * Item 11: Kiểm định sự khớp giữa tác vụ thực tế của câu hỏi và YCCĐ nguyên văn GDPT 2018.
 * Bắt trọn 5 lỗi gán sai phổ biến:
 * 1) Đặt tính rồi tính nhưng gán YCCĐ giải bài toán có lời văn 2–3 bước tính
 * 2) Nhận biết số chẵn/lẻ nhưng gán YCCĐ giải bài toán có lời văn
 * 3) So sánh phân số nhưng gán YCCĐ rút gọn phân số (và ngược lại)
 * 4) Đổi đơn vị khối lượng (yến, tạ, tấn) nhưng gán YCCĐ nhận diện/đo góc
 * 5) Phép tính số tự nhiên nhưng gán YCCĐ phân số
 */
export function auditQuestionYccdSkillAlignment(
  question: QuestionItem,
  slot?: Partial<MatrixSlotSpec>
): YccdSkillAuditResult {
  const objective = String(question.learningObjective || slot?.learningObjective || '').trim();
  const subtopic = String(question.subtopic || slot?.subtopic || '').trim();
  const questionSkill = classifyQuestionMathSkill(question);
  const objectiveSkill = classifyObjectiveMathSkill(objective, subtopic);

  if (!objective || objectiveSkill === 'general' || questionSkill === 'general') {
    return { isAligned: true, questionSkill, objectiveSkill };
  }

  // Multi-operation tasks have separate objectives for each operation, not one label for all.
  const rows = [...String(question.content || '').matchAll(/^[a-d]\)\s*\d+\s*\/\s*\d+\s*([+−\-×:])\s*\d+\s*\/\s*\d+/gm)];
  const additional = [...((question as any).secondaryLearningObjectives || []), ...((slot as any)?.secondaryLearningObjectives || [])].map((o:string)=>classifyObjectiveMathSkill(o));
  if (rows.length === 4 && new Set(rows.map(r=>r[1].replace('−','-'))).size === 4 && [objectiveSkill,...additional].includes('fraction_add_sub') && [objectiveSkill,...additional].includes('fraction_mul_div')) return {isAligned:true,questionSkill,objectiveSkill};
  const wp = analyzeWordProblemStructure(question.content || '');
  const lowerContent = String(question.content || '').toLowerCase();

  // Quy tắc 1: YCCĐ là giải bài toán 2–3 bước tính nhưng câu hỏi là đặt tính / tính trực tiếp / số chẵn lẻ
  if (objectiveSkill === 'natural_word_problem_multistep') {
    const isBareOrEvenOdd =
      question.type === 'vertical_calc' ||
      questionSkill === 'natural_even_odd' ||
      wp.isBareCalculationOrConversion ||
      !wp.isWordProblem;
    if (isBareOrEvenOdd) {
      return {
        isAligned: false,
        questionSkill,
        objectiveSkill,
        reason: `Câu ${question.order}: YCCĐ yêu cầu giải bài toán có lời văn nhiều bước tính, nhưng câu hỏi hiện tại là dạng tính toán/nhận biết thuần túy (chưa phải bài toán có lời văn).`
      };
    }
  }

  // Quy tắc 2: YCCĐ là số chẵn/số lẻ nhưng câu hỏi là bài toán có lời văn hoặc không hỏi về số chẵn/lẻ
  if (objectiveSkill === 'natural_even_odd' && questionSkill !== 'natural_even_odd') {
    if (!/số\s*chẵn|số\s*lẻ/iu.test(lowerContent)) {
      return {
        isAligned: false,
        questionSkill,
        objectiveSkill,
        reason: `Câu ${question.order}: YCCĐ yêu cầu nhận biết số chẵn, số lẻ nhưng câu hỏi chưa kiểm tra kiến thức số chẵn, số lẻ.`
      };
    }
  }

  // A compound digit task must explicitly constrain parity and compare extreme values; require the second objective.
  if (objectiveSkill === 'natural_even_odd' && questionSkill === 'natural_compare_order' && /lập\s*số\s*(?:chẵn|lẻ)/iu.test(lowerContent) && /lớn\s*nhất|bé\s*nhất/iu.test(lowerContent) && [...((question as any).secondaryLearningObjectives || []), ...((slot as any)?.secondaryLearningObjectives || [])].some((o:string)=>classifyObjectiveMathSkill(o)==='natural_compare_order')) return {isAligned:true,questionSkill,objectiveSkill};
  // Quy tắc 3: YCCĐ là rút gọn phân số nhưng câu hỏi chỉ so sánh/cộng trừ phân số
  if (objectiveSkill === 'fraction_simplify' && questionSkill !== 'fraction_simplify') {
    if (!/rút\s*gọn|tối\s*giản/iu.test(lowerContent)) {
      return {
        isAligned: false,
        questionSkill,
        objectiveSkill,
        reason: `Câu ${question.order}: YCCĐ là "Rút gọn phân số" nhưng câu hỏi hiện kiểm tra kỹ năng khác (${questionSkill}).`
      };
    }
  }

  // Quy tắc 4: YCCĐ là so sánh phân số nhưng câu hỏi là rút gọn phân số thuần túy
  if (objectiveSkill === 'fraction_compare_order' && questionSkill === 'fraction_simplify') {
    return {
      isAligned: false,
      questionSkill,
      objectiveSkill,
      reason: `Câu ${question.order}: YCCĐ là "So sánh phân số" nhưng câu hỏi hiện chỉ yêu cầu rút gọn phân số.`
    };
  }

  // Quy tắc 5: YCCĐ là góc nhưng câu hỏi là đơn vị đo khối lượng/diện tích/thời gian
  if (objectiveSkill === 'geometry_angle' && questionSkill !== 'geometry_angle') {
    return {
      isAligned: false,
      questionSkill,
      objectiveSkill,
      reason: `Câu ${question.order}: YCCĐ là đo góc / nhận biết góc nhọn, góc tù, góc bẹt nhưng câu hỏi hiện kiểm tra kiến thức khác (${questionSkill}).`
    };
  }

  // Quy tắc 6: YCCĐ phân số nhưng câu hỏi chỉ là số tự nhiên (không có phân số)
  if (objectiveSkill.startsWith('fraction_') && !questionSkill.startsWith('fraction_')) {
    const hasFractionAnywhere =
      /\d+\s*\/\s*\d+|phân\s*số|tử\s*số|mẫu\s*số/iu.test(lowerContent) ||
      (question.options || []).some((o) => /\d+\s*\/\s*\d+/iu.test(o.text || ''));
    if (!hasFractionAnywhere) {
      return {
        isAligned: false,
        questionSkill,
        objectiveSkill,
        reason: `Câu ${question.order}: YCCĐ thuộc chủ đề Phân số nhưng câu hỏi đang kiểm tra số tự nhiên.`
      };
    }
  }

  // Quy tắc 7: Ngoại lệ hợp lệ cho bài toán so sánh/đọc viết số có nhiều chữ số ở Mức 3 gắn ngữ cảnh thực tế
  if (
    objectiveSkill === 'natural_read_write' &&
    questionSkill === 'natural_word_problem_multistep' &&
    /(?:triệu|trăm\s*nghìn|làm\s*tròn|nhiều\s*hơn|lớn\s*nhất|bé\s*nhất|\d{3}\s\d{3})/iu.test(lowerContent)
  ) {
    return { isAligned: true, questionSkill, objectiveSkill };
  }

  if (question.type==='vertical_calc' && /phép\s*cộng.*phép\s*trừ.*phép\s*nhân.*phép\s*chia/iu.test([objective,...((question as any).secondaryLearningObjectives||[])].join(' ')) && /\d\s*\+\s*\d/.test(lowerContent) && /\d\s*[−-]\s*\d/.test(lowerContent) && /\d\s*×\s*\d/.test(lowerContent) && /\d\s*:\s*\d/.test(lowerContent)) return {isAligned:true,questionSkill,objectiveSkill};
  if (objectiveSkill==='fraction_of_number' && /chiều\s*rộng\s*bằng\s*\d+\s*\/\s*\d+\s*chiều\s*dài/iu.test(lowerContent) && /diện\s*tích/.test(lowerContent) && ((question as any).secondaryLearningObjectives||[]).some((x:string)=>/diện\s*tích/.test(x))) return {isAligned:true,questionSkill,objectiveSkill};
  // Compound area/fraction task: dimensions must be visible, and both curriculum objectives declared.
  if (objectiveSkill==='fraction_of_number' && (question as QuestionItem & {v5PrimarySkill?:string}).v5PrimarySkill==='frac.garden_area' && /dùng\s+1\/\d+\s+diện\s*tích/iu.test(lowerContent) && question.requiredLessonIds?.includes(18) && question.requiredLessonIds?.includes(65) && Boolean(question.diagramSvg||question.svgDiagram?.svgMarkup) && question.secondaryLearningObjectives?.some(x=>/diện\s*tích/iu.test(x))) return {isAligned:true,questionSkill,objectiveSkill};
  // A compound task is valid only when all observed operation families are covered by its declared objectives.
  const operationText = [lowerContent, ...(question.matchingPairs || []).map(p=>p.leftText)].join(' ').replace(/−/g,'-');
  const observed = new Set<Grade4MathSkillId>();
  if (/\d+\s*\/\s*\d+\s*[+\-]|\d+\s*[+\-]\s*\d+\s*\//.test(operationText)) observed.add('fraction_add_sub');
  if (/\d+\s*\/\s*\d+\s*[×*:÷]|\d+\s*[×*:÷]\s*\d+\s*\//.test(operationText)) observed.add('fraction_mul_div');
  if (observed.size === 2 && (question.type === 'matching' || /a\)[\s\S]*b\)/.test(lowerContent))) {
    const declared = new Set([objectiveSkill, ...((question as any).secondaryLearningObjectives || []).map((o:string)=>classifyObjectiveMathSkill(o)), ...((slot as any)?.secondaryLearningObjectives || []).map((o:string)=>classifyObjectiveMathSkill(o))]);
    return {isAligned:[...observed].every(x=>declared.has(x)),questionSkill,objectiveSkill, ...([...observed].every(x=>declared.has(x))?{}:{reason:`Câu ${question.order}: Cụm phép tính phân số thiếu YCCĐ tương ứng cho một nhóm phép tính.`})};
  }
  // Quy tắc 8: Kiểm tra bảng tương thích tổng quát
  const allowed = COMPATIBLE_SKILLS[objectiveSkill] || [];
  if (allowed.length > 0 && !allowed.includes(questionSkill)) {
    return {
      isAligned: false,
      questionSkill,
      objectiveSkill,
      reason: `Câu ${question.order}: Kỹ năng thực tế của câu hỏi (${questionSkill}) chưa khớp với YCCĐ mục tiêu (${objectiveSkill}).`
    };
  }

  return { isAligned: true, questionSkill, objectiveSkill };
}

/**
 * Item 12: Kiểm định nghiêm ngặt 3 mức nhận thức theo Thông tư 27/2020/TT-BGDĐT.
 * - Mức 1: Nhận biết, nhắc lại, mô tả hoặc áp dụng trực tiếp trong tình huống quen thuộc (1 bước).
 * - Mức 2: Kết nối, sắp xếp và vận dụng một số nội dung đã học để giải quyết vấn đề tương tự.
 * - Mức 3: Vận dụng kiến thức đã học để giải quyết vấn đề mới hoặc đưa ra phản hồi hợp lý trong học tập và cuộc sống.
 * TUYỆT ĐỐI KHÔNG cho phép gán Mức 3 cho câu đặt tính rồi tính, đổi đơn vị thuần túy, hoặc phép tính 1 bước thông thường.
 */
export function evaluateCognitiveLevelDemand(
  question: QuestionItem,
  grading?: GradingItem
): CognitiveDemandAuditResult {
  const raw = String(question.content || '').trim();
  const lower = raw.toLowerCase().replace(/−/g, '-');
  const wp = analyzeWordProblemStructure(raw);

  const hasMultipleSubParts =
    /(?:^|\n|\s)a\)\s*[\s\S]+(?:^|\n|\s)b\)/i.test(raw) ||
    (question.verticalExpressions && question.verticalExpressions.length >= 2);

  const isVerticalCalc =
    question.type === 'vertical_calc' ||
    /^(?:đặt\s*tính\s*rồi\s*tính|tính\s*:)/iu.test(lower);

  const isPureUnitConversion =
    /(?:đổi\s*đơn\s*vị|số\s*thích\s*hợp\s*(?:điền\s*)?vào\s*chỗ\s*chấm|viết\s*số\s*thích\s*hợp).*(?:=|kg|yến|tạ|tấn|dm²|m²|mm²|cm²|giây|phút|thế\s*kỉ)/iu.test(
      lower
    ) && !wp.isWordProblem;

  const isDirectRecognition =
    /^(?:số\s+.*được\s*(?:viết|đọc)\s*là|chữ\s*số\s*\d+\s*(?:trong\s*số|thuộc\s*hàng)|trong\s*các\s*(?:số|góc|hình|phân\s*số)\s*(?:sau|dưới\s*đây).*(?:số\s*chẵn|số\s*lẻ|góc\s*nhọn|góc\s*tù|góc\s*vuông|góc\s*bẹt|tối\s*giản)|kết\s*quả\s*(?:của\s*)?phép\s*(?:cộng|trừ|nhân|chia|tính)\s+\d)/iu.test(
      lower
    ) && !wp.isWordProblem;

  // Chặn phép tính quá đơn giản (1–2 chữ số không bối cảnh, không phân số/đo lường)
  const trivialTwoDigitArithMatch = lower.match(
    /(?:kết\s*quả\s*(?:của\s*)?phép\s*(?:tính|cộng|trừ|nhân|chia)|tính\s*nhẩm|tính\s*:|^)\s*(\d{1,2})\s*([+\-×x*:÷])\s*(\d{1,2})\s*(?:=\s*\?|\?|$)/i
  );
  if (
    trivialTwoDigitArithMatch &&
    !wp.isWordProblem &&
    !/\d+\s*\/\s*\d+|tấn|tạ|yến|dm²|m²|mm²|giây|thế\s*kỉ|góc|biểu\s*thức/iu.test(lower)
  ) {
    return {
      isAligned: false,
      inferredLevel: 1,
      isTooSimple: true,
      reason: `Câu ${question.order}: Phép tính quá đơn giản ("${trivialTwoDigitArithMatch[1]} ${trivialTwoDigitArithMatch[2]} ${trivialTwoDigitArithMatch[3]}"), chưa đạt độ sâu kiến thức Toán lớp 4.`
    };
  }

  // Số bước lập luận trong hướng dẫn chấm
  const rubricCalcSteps = (grading?.rubricSteps || []).filter(
    (st) =>
      !/^(?:đáp\s*số|ghi\s*đáp\s*số)/iu.test(String(st.description || '').trim()) &&
      /[+\-×x*:÷=]/i.test(String(st.description || ''))
  ).length;

  // Dấu hiệu tư duy vận dụng / kết nối thực tiễn Mức 3
  const hasM3CognitiveDemand =
    wp.isWordProblem ||
    /tính\s*(?:bằng\s*cách\s*)?thuận\s*tiện|tính\s*nhanh|tìm\s*hai\s*số.*tổng.*hiệu|rút\s*về\s*đơn\s*vị|lập\s*luận|giải\s*thích|đủ\s*không|có\s*đủ|phương\s*án|hợp\s*lí|hợp\s*lý|ít\s*nhất|nhiều\s*nhất|ghép\s*thành|từ\s*các\s*thẻ\s*số|biểu\s*đồ\s*cột|dãy\s*số\s*liệu|chu\s*vi\s*và\s*diện\s*tích|mặt\s*đồng\s*hồ|kim\s*giờ.*kim\s*phút|làm\s*tròn.*rồi|số\s*liền\s*trước.*vì\s*sao|phân\s*số\s*của\s*một\s*số|tìm\s*x\b|tìm\s*số\s*tự\s*nhiên|rút\s*gọn.*so\s*sánh|quy\s*đồng.*so\s*sánh|(?:bạn|vòi)\s*nào\s*(?:ăn|chảy|chạy|đọc)\s*nhiều/iu.test(
      lower
    ) ||
    rubricCalcSteps >= 3;

  // Kiểm tra Mức 3 nghiêm ngặt theo Thông tư 27/2020
  if (question.level === 3) {
    if (isVerticalCalc) {
      return {
        isAligned: false,
        inferredLevel: hasMultipleSubParts ? 2 : 1,
        reason: `Câu ${question.order} đang gán Mức 3 (Vận dụng) nhưng thực chất là câu đặt tính rồi tính thuần túy (phù hợp Mức ${hasMultipleSubParts ? 2 : 1} theo Thông tư 27/2020).`
      };
    }
    if (isPureUnitConversion) {
      return {
        isAligned: false,
        inferredLevel: hasMultipleSubParts ? 2 : 1,
        reason: `Câu ${question.order} đang gán Mức 3 (Vận dụng) nhưng chỉ yêu cầu đổi đơn vị đo quen thuộc không gắn tình huống giải quyết vấn đề.`
      };
    }
    if (isDirectRecognition) {
      return {
        isAligned: false,
        inferredLevel: 1,
        reason: `Câu ${question.order} đang gán Mức 3 (Vận dụng) nhưng chỉ kiểm tra nhận biết/tính trực tiếp ở Mức 1.`
      };
    }
    if (!hasM3CognitiveDemand) {
      return {
        isAligned: false,
        inferredLevel: hasMultipleSubParts || rubricCalcSteps >= 2 ? 2 : 1,
        reason: `Câu ${question.order} đang gán Mức 3 (Vận dụng) nhưng chưa thể hiện yêu cầu vận dụng giải quyết vấn đề mới, suy luận nhiều bước hoặc bài toán thực tế theo Thông tư 27/2020.`
      };
    }
  }

  // Kiểm tra Mức 1 bị gắn cho bài toán tự luận có lời văn nhiều bước
  if (
    question.level === 1 &&
    wp.isWordProblem &&
    (question.type === 'essay' || question.type === 'word_problem') &&
    (hasMultipleSubParts || rubricCalcSteps >= 2 || (grading?.rubricSteps?.length || 0) >= 3)
  ) {
    return {
      isAligned: false,
      inferredLevel: rubricCalcSteps >= 3 ? 3 : 2,
      reason: `Câu ${question.order} đang gán Mức 1 (Nhận biết) nhưng là bài toán tự luận có lời văn nhiều bước gắn thực tiễn (phù hợp Mức 2–3).`
    };
  }

  return {
    isAligned: true,
    inferredLevel: question.level
  };
}
