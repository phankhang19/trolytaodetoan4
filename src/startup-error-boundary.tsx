import { Component, type ErrorInfo, type ReactNode } from 'react';

type Props = { children: ReactNode };
type State = { hasError: boolean };

/** A visible recovery screen if a UI provider throws during React render. */
export class StartupErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State { return { hasError: true }; }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Avoid logging form contents, auth tokens, or full provider state.
    console.error('[ui:startup] Unhandled React component error:', error.name, info.componentStack?.slice(0, 1000));
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <main role="alert" className="min-h-screen flex items-center justify-center bg-[#F7F9FF] p-5 text-[#0F172A]">
        <section className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-xl font-bold">Giao diện chưa thể hiển thị</h1>
          <p className="mt-3 text-sm leading-6 text-slate-700">Một thành phần đã gặp lỗi khởi tạo. Vui lòng tải lại trang. Nếu lỗi tiếp tục, kiểm tra thông báo trong Console và cấu hình dịch vụ của dự án.</p>
          <button type="button" onClick={() => window.location.reload()} className="mt-5 rounded-xl bg-indigo-600 px-5 py-3 font-semibold text-white">Tải lại giao diện</button>
        </section>
      </main>
    );
  }
}
