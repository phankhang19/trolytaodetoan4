import * as XLSX from 'xlsx';

export type SampleTemplateKind = 'matrix' | 'specification' | 'question_bank';

export interface SampleTemplateSpec {
  kind: SampleTemplateKind;
  fileName: string;
  sheetName: string;
  title: string;
  headers: string[];
  rows: Array<Array<string | number>>;
}

export const SAMPLE_TEMPLATE_SPECS: Record<SampleTemplateKind, SampleTemplateSpec> = {
  matrix: {
    kind: 'matrix',
    fileName: 'Mau_Ma_Tran_Toan_4.xlsx',
    sheetName: 'MaTranToan4',
    title: 'Mẫu Ma trận đề kiểm tra Toán lớp 4 (Chuẩn GDPT 2018 & TT 27/2020)',
    headers: [
      'Mạch kiến thức',
      'Đơn vị kiến thức',
      'Yêu cầu cần đạt',
      'M1_TN',
      'M1_TL',
      'M2_TN',
      'M2_TL',
      'M3_TN',
      'M3_TL',
      'Tổng điểm'
    ],
    rows: [
      [
        'Số và phép tính',
        'Số có nhiều chữ số (Bài 10–16)',
        'Đọc, viết, so sánh và làm tròn các số trong phạm vi lớp triệu.',
        2,
        0,
        1,
        0,
        0,
        0,
        2.5
      ],
      [
        'Số và phép tính',
        'Phép cộng, trừ và bài toán có lời văn (Bài 22–26)',
        'Thực hiện phép cộng, phép trừ số có nhiều chữ số và giải bài toán tìm hai số khi biết tổng và hiệu.',
        1,
        0,
        0,
        1,
        0,
        1,
        4.5
      ],
      [
        'Hình học và Đo lường',
        'Góc và đơn vị đo khối lượng, diện tích (Bài 7–9, 17–19)',
        'Nhận biết góc nhọn, góc vuông, góc tù, góc bẹt; chuyển đổi yến, tạ, tấn, m², dm².',
        1,
        0,
        1,
        1,
        0,
        0,
        3
      ]
    ]
  },
  specification: {
    kind: 'specification',
    fileName: 'Mau_Bang_Dac_Ta_Toan_4.xlsx',
    sheetName: 'BangDacTaToan4',
    title: 'Mẫu Bảng đặc tả đề kiểm tra Toán lớp 4',
    headers: [
      'Câu/Vị trí',
      'Mạch kiến thức',
      'Đơn vị kiến thức',
      'Yêu cầu cần đạt',
      'Mức độ',
      'Dạng câu',
      'Điểm'
    ],
    rows: [
      [
        'Câu 1',
        'Số và phép tính',
        'Số có nhiều chữ số (Bài 11)',
        'Nhận biết giá trị theo vị trí của chữ số trong số có nhiều chữ số.',
        'Mức 1',
        'Trắc nghiệm',
        1
      ],
      [
        'Câu 2',
        'Hình học và Đo lường',
        'Góc nhọn, góc tù, góc bẹt (Bài 8)',
        'Nhận biết góc nhọn, góc vuông, góc tù, góc bẹt qua số đo hoặc hình vẽ.',
        'Mức 1',
        'Trắc nghiệm',
        1
      ],
      [
        'Câu 3',
        'Số và phép tính',
        'Làm tròn số đến hàng trăm nghìn (Bài 13)',
        'Làm tròn được số đến hàng trăm nghìn.',
        'Mức 2',
        'Trắc nghiệm',
        1
      ],
      [
        'Câu 4',
        'Hình học và Đo lường',
        'Yến, tạ, tấn (Bài 17)',
        'Chuyển đổi được giữa các đơn vị đo khối lượng yến, tạ, tấn và ki-lô-gam.',
        'Mức 2',
        'Trắc nghiệm',
        1
      ],
      [
        'Câu 5',
        'Số và phép tính',
        'Phép cộng, trừ số có nhiều chữ số (Bài 22–23)',
        'Đặt tính và thực hiện đúng phép cộng, phép trừ các số có nhiều chữ số.',
        'Mức 2',
        'Tự luận',
        2
      ],
      [
        'Câu 6',
        'Số và phép tính',
        'Tìm hai số khi biết tổng và hiệu (Bài 25)',
        'Giải được bài toán thực tế tìm hai số khi biết tổng và hiệu của hai số đó.',
        'Mức 3',
        'Tự luận',
        4
      ]
    ]
  },
  question_bank: {
    kind: 'question_bank',
    fileName: 'Mau_Ngan_Hang_Cau_Hoi_Toan_4.xlsx',
    sheetName: 'NganHangToan4',
    title: 'Mẫu Ngân hàng câu hỏi Toán lớp 4',
    headers: [
      'STT',
      'Mạch kiến thức',
      'Bài học',
      'Mức độ',
      'Dạng câu',
      'Điểm',
      'Nội dung câu hỏi',
      'Phương án A',
      'Phương án B',
      'Phương án C',
      'Phương án D',
      'Đáp án đúng',
      'Lời giải / Hướng dẫn chấm'
    ],
    rows: [
      [
        1,
        'Số và phép tính',
        'Bài 11',
        'Mức 1',
        'Trắc nghiệm',
        1,
        'Giá trị của chữ số 7 trong số 472 518 là:',
        '70 000',
        '7 000',
        '700 000',
        '700',
        'A',
        'Chữ số 7 nằm ở hàng chục nghìn nên có giá trị là 70 000.'
      ],
      [
        2,
        'Hình học và Đo lường',
        'Bài 8',
        'Mức 1',
        'Trắc nghiệm',
        1,
        'Góc có số đo 120° là loại góc nào?',
        'Góc nhọn',
        'Góc vuông',
        'Góc tù',
        'Góc bẹt',
        'C',
        'Vì 90° < 120° < 180° nên góc có số đo 120° là góc tù.'
      ],
      [
        3,
        'Số và phép tính',
        'Bài 25',
        'Mức 3',
        'Tự luận',
        2,
        'Hai lớp 4A và 4B quyên góp được tất cả 140 quyển vở. Lớp 4A quyên góp nhiều hơn lớp 4B là 18 quyển vở. Hỏi mỗi lớp quyên góp được bao nhiêu quyển vở?',
        '',
        '',
        '',
        '',
        '4A: 79 quyển; 4B: 61 quyển',
        'Số quyển vở lớp 4A quyên góp là: (140 + 18) : 2 = 79 (quyển). Số quyển vở lớp 4B quyên góp là: 140 - 79 = 61 (quyển).'
      ]
    ]
  }
};

export function buildSampleTemplateWorkbookBuffer(kind: SampleTemplateKind): Uint8Array {
  const spec = SAMPLE_TEMPLATE_SPECS[kind];
  const aoa: Array<Array<string | number>> = [spec.headers, ...spec.rows];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = spec.headers.map((h) => ({ wch: Math.max(14, Math.min(42, h.length + 8)) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, spec.sheetName);
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return new Uint8Array(out as ArrayBuffer);
}

export function downloadSampleTemplateXlsx(kind: SampleTemplateKind): void {
  if (typeof window === 'undefined') return;
  const spec = SAMPLE_TEMPLATE_SPECS[kind];
  const bytes = buildSampleTemplateWorkbookBuffer(kind);
  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = spec.fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
