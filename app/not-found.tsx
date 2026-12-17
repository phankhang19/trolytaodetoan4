export default function NotFound() {
  return (
    <main className="min-h-screen flex items-center justify-center bg-[#F7F9FF] px-6 py-12 text-[#0F172A]">
      <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-8 shadow-sm text-center space-y-4">
        <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-blue-50 text-blue-700 font-bold text-lg">
          404
        </div>
        <h1 className="text-xl font-bold text-slate-900">
          Không tìm thấy trang yêu cầu
        </h1>
        <p className="text-sm text-slate-600 leading-relaxed">
          Đường dẫn bạn truy cập không tồn tại hoặc đã được chuyển sang mục khác trong Trợ lý tạo đề Toán 4.
        </p>
        <div className="pt-2">
          <a
            href={import.meta.env.BASE_URL || '/'}
            className="inline-flex items-center justify-center px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition-colors"
          >
            Quay về trang chủ
          </a>
        </div>
      </div>
    </main>
  );
}
