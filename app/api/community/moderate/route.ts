import {
  verifyFirebaseAuthHeaderAsync,
  verifyAdminRoleOnFirestoreServer,
  moderateCommunityExamOnFirestoreServer
} from '@/lib/gemini-server';

export async function POST(req: Request) {
  try {
    const authInfo = await verifyFirebaseAuthHeaderAsync(req);
    if (!authInfo.authenticated || !authInfo.idToken) {
      return Response.json(
        { error: 'Vui lòng đăng nhập bằng tài khoản Quản trị viên để thực hiện kiểm duyệt.' },
        { status: 401 }
      );
    }

    const isAdmin = await verifyAdminRoleOnFirestoreServer(authInfo.uid, authInfo.idToken);
    if (!isAdmin) {
      return Response.json(
        {
          error:
            'Tài khoản của bạn không có quyền Quản trị viên kiểm duyệt đề cộng đồng. Chỉ Quản trị viên hệ thống mới được phép duyệt hoặc từ chối đề.'
        },
        { status: 403 }
      );
    }

    const body = await req.json();
    const {
      examId,
      status,
      moderationNote
    }: {
      examId?: string;
      status?: 'approved' | 'rejected';
      moderationNote?: string;
    } = body;

    if (!examId || (status !== 'approved' && status !== 'rejected')) {
      return Response.json(
        { error: 'Thiếu mã đề (examId) hoặc trạng thái kiểm duyệt hợp lệ (approved / rejected).' },
        { status: 400 }
      );
    }

    const result = await moderateCommunityExamOnFirestoreServer({
      examId,
      status,
      moderationNote,
      adminUid: authInfo.uid,
      adminEmail: authInfo.email || '',
      idToken: authInfo.idToken
    });

    if (!result.ok) {
      return Response.json(
        { error: result.error || 'Không thể cập nhật trạng thái kiểm duyệt trên Firestore.' },
        { status: 500 }
      );
    }

    return Response.json({
      ok: true,
      examId,
      moderationStatus: status,
      moderatedBy: authInfo.uid,
      moderatedAt: new Date().toISOString()
    });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Lỗi máy chủ khi xử lý kiểm duyệt.' },
      { status: 500 }
    );
  }
}
