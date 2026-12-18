/** In-memory store for verified static V6 bank payloads loaded into browser/Worker runtime. */
let activeStaticData = null;

export function setV6StaticData(payload) {
  if (!payload || typeof payload.bankText !== 'string' || !payload.bankSha256) {
    throw new Error('Dữ liệu ngân hàng V6 tĩnh không hợp lệ.');
  }
  activeStaticData = {
    bankText: payload.bankText,
    bankParsed: false,
    bankSha256: payload.bankSha256,
    preverifiedBankSha256: payload.preverifiedBankSha256 === true,
    profilesJson: payload.profilesJson,
    officialSourcesJson: payload.officialSourcesJson,
    lessonCatalogJson: payload.lessonCatalogJson
  };
  return activeStaticData;
}

export function releaseStaticBankText() {
  if (activeStaticData) {
    activeStaticData.bankText = null;
    activeStaticData.bankParsed = true;
  }
}

export function hasV6StaticData() {
  return Boolean(
    activeStaticData &&
      (typeof activeStaticData.bankText === 'string' || activeStaticData.bankParsed === true)
  );
}

export function getV6StaticData() {
  if (!activeStaticData) {
    throw new Error('Ngân hàng V6 trên trình duyệt chưa được nạp. Vui lòng chờ khởi tạo dữ liệu tĩnh.');
  }
  return activeStaticData;
}

export function clearV6StaticData() {
  activeStaticData = null;
}
