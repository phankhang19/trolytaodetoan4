import {
  interactWithCommunityExamOnFirestoreServer,
  verifyFirebaseAuthHeaderAsync
} from '@/lib/gemini-server';

export async function POST(req: Request) {
  try {
    const verifiedUser = await verifyFirebaseAuthHeaderAsync(req);
    if (!verifiedUser.authenticated || !verifiedUser.idToken || verifiedUser.uid === 'guest-local') {
      return Response.json(
        { error: 'Thầy/Cô cần đăng nhập tài khoản hợp lệ để thực hiện tương tác trên thư viện cộng đồng.' },
        { status: 401 }
      );
    }
    const idToken = verifiedUser.idToken;

    const body = (await req.json()) as {
      examId?: string;
      action?: 'like' | 'comment' | 'save' | 'report';
      authorName?: string;
      commentText?: string;
      commentId?: string;
    };

    const examId = String(body.examId || '').trim();
    const action = body.action;

    if (!examId || !action || !['like', 'comment', 'save', 'report'].includes(action)) {
      return Response.json(
        { error: 'Thông tin yêu cầu tương tác không hợp lệ.' },
        { status: 400 }
      );
    }

    const result = await interactWithCommunityExamOnFirestoreServer({
      examId,
      action,
      userId: verifiedUser.uid,
      authorName: body.authorName,
      commentText: body.commentText,
      commentId: body.commentId,
      idToken
    });

    if (!result.ok) {
      return Response.json(
        { error: result.error || 'Không thể thực hiện tương tác.' },
        { status: 403 }
      );
    }

    return Response.json({
      ok: true,
      exam: result.updatedExam
    });
  } catch (err) {
    return Response.json(
      {
        error: err instanceof Error ? err.message : 'Lỗi máy chủ khi xử lý tương tác cộng đồng.'
      },
      { status: 500 }
    );
  }
}
