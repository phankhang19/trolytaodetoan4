(function () {
  if (typeof window === 'undefined' || window.__extErrorGuardInstalled) return;
  window.__extErrorGuardInstalled = true;

  function isExtensionSource(text) {
    if (!text) return false;
    var s = String(text);
    return (
      s.indexOf('chrome-extension://') !== -1 ||
      s.indexOf('moz-extension://') !== -1 ||
      s.indexOf('safari-extension://') !== -1 ||
      s.indexOf('edge-extension://') !== -1 ||
      s.indexOf('Failed to connect to MetaMask') !== -1 ||
      s.indexOf('ejbalbakoplchlghecdalmeeeajnimhm') !== -1 ||
      s.indexOf('scripts/inpage.js') !== -1
    );
  }

  function extractReasonText(val, depth) {
    if (!val) return '';
    if (depth === undefined) depth = 0;
    if (depth >= 3) return '';
    if (typeof val === 'string') return val;
    var parts = [];
    if (typeof val.name === 'string') parts.push(val.name);
    if (typeof val.message === 'string') parts.push(val.message);
    if (typeof val.stack === 'string') parts.push(val.stack);
    if (val.cause && val.cause !== val) parts.push(extractReasonText(val.cause, depth + 1));
    try {
      parts.push(String(val));
    } catch (_) {}
    return parts.join('\n');
  }

  window.addEventListener(
    'error',
    function (event) {
      if (
        isExtensionSource(event && event.filename) ||
        isExtensionSource(event && event.message) ||
        isExtensionSource(extractReasonText(event && event.error))
      ) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
      }
    },
    true
  );

  window.addEventListener(
    'unhandledrejection',
    function (event) {
      if (isExtensionSource(extractReasonText(event && event.reason))) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
      }
    },
    true
  );
})();
