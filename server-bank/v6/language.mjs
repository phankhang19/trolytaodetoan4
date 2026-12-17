/** Narrow semantic/grammar guard for known V6 regressions. Not a substitute for teacher review. */
import {fail} from './common.mjs';
export function languageIssues(r){const s=r.question?.content??'';const out=[];const check=(bad,id)=>{if(bad)out.push(id)};
 check(!s.trim()||s.length<8,'empty_prompt');
 const q=r.question??{};
 check(/(?:\bundefined\b|\bNaN\b|\[object Object\]|\uFFFD)/u.test(s),'invalid_placeholder');
 check(/(?:quan sát (?:hình|biểu đồ|sơ đồ)|hình (?:bên|dưới|sau) đây|biểu đồ (?:bên|dưới|sau) đây)/iu.test(s)&&!q.diagramSvg&&!q.svgDiagram?.svgMarkup,'missing_required_visual');
 check(r.type==='mcq'&&(!Array.isArray(q.options)||q.options.length!==4),'invalid_mcq_options');
 check(r.type==='true_false'&&(!Array.isArray(q.trueFalseItems)||!q.trueFalseItems.length),'missing_true_false_items');
 check(r.type==='matching'&&(!Array.isArray(q.matchingPairs)||!q.matchingPairs.length),'missing_matching_items');
 check(r.type==='fill_blank'&&!/\.{2,}|…|_{2,}|\[\s*\]/u.test(s)&&!q.fillBlankItems?.length,'missing_blank');
 check(/Một bạn quy đồng .*Kết quả đúng là:/u.test(s),'unclear_common_denominator');
 check(/\b(?:hộp|túi|bao) giống nhau(?: tại [^,.]+)? (?:đựng|chứa|có)/u.test(s)&&!/chia đều|xếp đều|bằng nhau\./u.test(s),'missing_equal_quantity');
 check(/chia (?!đều ).+ vào \d+ hộp bằng nhau/u.test(s),'missing_equal_distribution');
 check(/thanh sô-cô-la.*tô màu|tô màu.*thanh sô-cô-la/u.test(s),'incompatible_chocolate_coloring');
 check(/tô màu \d+\/\d+ phần của mình/u.test(s),'unclear_fraction_object');
 check(/Nhóm Một sử dụng \d+\/\d+ số ban đầu|đã sử dụng \d+\/\d+ số đó/u.test(s),'missing_fraction_referent');
 check(/hộp nhỏ có đủ, mỗi hộp/u.test(s),'awkward_capacity_grammar');
 check(/quyên góp được hơn hoặc kém tổng số sách/u.test(s),'unclear_chart_question');
 check(/Quan sát hình chữ nhật [A-Z]{4}\. Cạnh [A-Z]{2} vuông góc với cạnh nào\?/u.test(s),'ambiguous_perpendicular_options');
 check(/Trong một đợt chuẩn bị tại .+?, tổ Một/u.test(s),'unnecessary_three_group_filler');
 check(/Ba ngày liên tiếp tại .+?, số .+? được chuẩn bị lần lượt là/u.test(s),'awkward_average_context');
 check(/Quan sát biểu đồ cột\. Cả bốn lớp có tổng cộng/u.test(s),'missing_chart_object');
 check(/có hai .+? có cùng kích thước\./u.test(s),'repeated_size_verb');
 if(r.v6?.origin?.templateId==='mean_pair')check(!s.includes('mỗi tổ trong hai tổ'),'ambiguous_mean_pair');
 if(r.v6?.origin?.templateId==='fraction_equal_groups')check(!s.includes('mỗi nhóm chọn phân số nào và chọn bao nhiêu bạn'),'ambiguous_group_count');
 if(r.v6?.origin?.templateId==='unit_rate')check(!s.includes('mỗi hộp có số bút chì bằng nhau'),'missing_unit_rate_assumption');
 return out;
}
export function verifyLanguage(r){const issues=languageIssues(r);if(issues.length)fail('Câu hỏi chưa qua cổng kiểm tra ngôn ngữ/giả thiết',{id:r.id,issues});return true;}
