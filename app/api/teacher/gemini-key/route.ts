import {
  deletePersonalGeminiKeyOnServer,
  getPersonalGeminiKeyStatusOnServer,
  getPersonalPlainApiKeyForUser,
  probeGeminiApiKeyCapabilities,
  redactSecretsFromText,
  savePersonalGeminiKeyOnServer,
  verifyFirebaseAuthHeaderAsync,
  type GeminiApiKeyCapabilityReport,
  type GeminiCapabilityCheckItem
} from '@/lib/gemini-server';

export async function GET(req: Request) {
  try {
    const authInfo = await verifyFirebaseAuthHeaderAsync(req);
    if (!authInfo.authenticated || !authInfo.uid || authInfo.uid === 'guest-local' || !authInfo.idToken) {
      return Response.json(
        { error: 'Vui lòng đăng nhập bằng tài khoản Google để kiểm tra kết nối Gemini AI.' },
        { status: 401 }
      );
    }

    const status = await getPersonalGeminiKeyStatusOnServer(authInfo.uid, authInfo.idToken);
    return Response.json({
      connected: status.connected,
      last4: status.last4,
      maskedKey: status.maskedKey,
      updatedAt: status.updatedAt || null,
      cachedDuringOutage: Boolean(status.cachedDuringOutage)
    });
  } catch (err) {
    console.warn(
      '[GET /api/teacher/gemini-key]',
      redactSecretsFromText(err instanceof Error ? err.message : String(err))
    );
    return Response.json(
      { error: 'Không thể kiểm tra trạng thái kết nối Gemini AI.' },
      { status: 500 }
    );
  }
}

function mapServiceStatusToUi(status: GeminiCapabilityCheckItem['status']) {
  if (status === 'ready') return 'available' as const;
  if (status === 'unsupported_model') return 'model_unsupported' as const;
  if (status === 'network_error') return 'error' as const;
  return status;
}

function buildCapabilitiesMatrix(probe: GeminiApiKeyCapabilityReport) {
  const pick = (svc: GeminiCapabilityCheckItem['service'], fallbackMsg: string) => {
    const found = probe.services.find((s) => s.service === svc);
    if (!found) {
      return { status: 'not_tested' as const, message: fallbackMsg };
    }
    return {
      status: mapServiceStatusToUi(found.status),
      message: found.message,
      fallbackNote: found.fallbackLabel
    };
  };
  return {
    text: pick('text', 'Chưa kiểm tra AI văn bản.'),
    vision: pick('vision', 'Chưa kiểm tra phân tích ảnh.'),
    imageGen: pick('image_gen', 'Chưa kiểm tra tạo ảnh để tránh phát sinh phí.'),
    embedding: pick('embedding', 'Chưa kiểm tra tìm kiếm ngữ nghĩa.'),
    live: pick('live', 'Chưa kiểm tra giọng nói tiếng Việt.')
  };
}

export async function POST(req: Request) {
  try {
    const authInfo = await verifyFirebaseAuthHeaderAsync(req);
    if (!authInfo.authenticated || !authInfo.uid || authInfo.uid === 'guest-local' || !authInfo.idToken) {
      return Response.json(
        { error: 'Vui lòng đăng nhập bằng tài khoản Google để kết nối Gemini API Key.' },
        { status: 401 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      apiKey?: string;
      action?: 'save' | 'test_stored';
      testImageGen?: boolean;
    };

    // Mặc định KHÔNG chạy gọi tạo ảnh trả phí trừ khi giáo viên chủ động bấm nút thử tạo ảnh
    const allowBillableImageProbe = Boolean(body.testImageGen);

    if (body.action === 'test_stored') {
      const plainKey = await getPersonalPlainApiKeyForUser(authInfo);
      if (!plainKey) {
        return Response.json(
          {
            ok: false,
            connected: false,
            error: 'Chưa có Gemini API Key được lưu cho tài khoản này.'
          },
          { status: 404 }
        );
      }

      const probe = await probeGeminiApiKeyCapabilities(plainKey, {
        testImageGen: allowBillableImageProbe
      });
      const capabilities = buildCapabilitiesMatrix(probe);
      const status = await getPersonalGeminiKeyStatusOnServer(authInfo.uid, authInfo.idToken);

      if (!probe.overallValid) {
        const isQuota = capabilities.text.status === 'quota_exceeded';
        return Response.json(
          {
            ok: false,
            connected: isQuota,
            last4: status.last4,
            maskedKey: status.maskedKey,
            capabilities,
            services: probe.services,
            error: probe.summary
          },
          { status: isQuota ? 429 : 400 }
        );
      }

      return Response.json({
        ok: true,
        connected: true,
        last4: status.last4,
        maskedKey: status.maskedKey,
        capabilities,
        services: probe.services,
        message: probe.summary
      });
    }

    const plainKey = String(body.apiKey || '').trim();
    if (!plainKey) {
      return Response.json(
        { error: 'Thầy/Cô vui lòng dán Gemini API Key trước khi kiểm tra.' },
        { status: 400 }
      );
    }

    const probe = await probeGeminiApiKeyCapabilities(plainKey, {
      testImageGen: allowBillableImageProbe
    });
    const capabilities = buildCapabilitiesMatrix(probe);

    if (!probe.overallValid) {
      const isQuota = capabilities.text.status === 'quota_exceeded';
      return Response.json(
        {
          ok: false,
          connected: false,
          code: isQuota ? 'QUOTA_EXCEEDED' : 'INVALID_KEY',
          capabilities,
          services: probe.services,
          error: probe.summary
        },
        { status: isQuota ? 429 : 400 }
      );
    }

    const saved = await savePersonalGeminiKeyOnServer({
      uid: authInfo.uid,
      idToken: authInfo.idToken,
      plainApiKey: plainKey
    });

    if (!saved.ok) {
      return Response.json(
        {
          ok: false,
          connected: false,
          capabilities,
          services: probe.services,
          error: saved.error || 'Không thể lưu API Key đã mã hóa.'
        },
        { status: 500 }
      );
    }

    return Response.json({
      ok: true,
      connected: true,
      last4: saved.last4,
      maskedKey: saved.maskedKey,
      updatedAt: saved.updatedAt,
      capabilities,
      services: probe.services,
      message: probe.summary
    });
  } catch (err) {
    console.warn(
      '[POST /api/teacher/gemini-key]',
      redactSecretsFromText(err instanceof Error ? err.message : String(err))
    );
    return Response.json(
      { error: 'Lỗi hệ thống khi xác thực Gemini API Key.' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: Request) {
  try {
    const authInfo = await verifyFirebaseAuthHeaderAsync(req);
    if (!authInfo.authenticated || !authInfo.uid || authInfo.uid === 'guest-local' || !authInfo.idToken) {
      return Response.json(
        { error: 'Phiên đăng nhập không hợp lệ.' },
        { status: 401 }
      );
    }

    const res = await deletePersonalGeminiKeyOnServer(authInfo.uid, authInfo.idToken);
    if (!res.ok) {
      return Response.json(
        { error: res.error || 'Không thể xóa API Key.' },
        { status: 500 }
      );
    }

    return Response.json({
      ok: true,
      connected: false,
      last4: null,
      maskedKey: null
    });
  } catch (err) {
    console.warn(
      '[DELETE /api/teacher/gemini-key]',
      redactSecretsFromText(err instanceof Error ? err.message : String(err))
    );
    return Response.json(
      { error: 'Không thể xóa API Key lúc này.' },
      { status: 500 }
    );
  }
}
