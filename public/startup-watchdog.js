/* A dependency-free fallback for failed JS/module loading in embedded previews. */
(function () {
  'use strict';
  var ready = false;
  var timeout;
  window.__TOAN4_APP_READY__ = function () {
    ready = true;
    if (timeout) clearTimeout(timeout);
  };
  function showFallback() {
    if (ready) return;
    var root = document.getElementById('root');
    if (!root || root.firstElementChild) return; // React already rendered something.
    var main = document.createElement('main');
    main.setAttribute('role', 'alert');
    main.style.cssText = 'box-sizing:border-box;max-width:560px;margin:10vh auto;padding:24px;border:1px solid #cbd5e1;border-radius:16px;background:white;font:16px/1.6 system-ui,sans-serif;color:#0f172a';
    var title = document.createElement('h1');
    title.textContent = 'Không thể tải giao diện Toán 4';
    title.style.fontSize = '22px';
    var text = document.createElement('p');
    text.textContent = 'Tệp JavaScript hoặc thư viện của ứng dụng chưa tải xong. Hãy tải lại trang; nếu lỗi tiếp diễn, kiểm tra npm install, máy chủ và Console.';
    var button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Thử tải lại';
    button.style.cssText = 'padding:10px 16px;background:#4338ca;color:white;border:0;border-radius:8px;cursor:pointer';
    button.onclick = function () { window.location.reload(); };
    main.appendChild(title); main.appendChild(text); main.appendChild(button);
    root.appendChild(main);
  }
  timeout = setTimeout(showFallback, 15000);
})();
