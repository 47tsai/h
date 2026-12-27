# CHI Design System assets

- Version: **v2.1.0**（按鈕小圓角 6px，齊 2026-12-27 定案 E）
- Source repository: https://github.com/47tsai/chi-system
- Pinned source commit: `96588668370639e6aac188c56e1ac86e94da2f2f`

Vendored generated assets (copied verbatim from the CHI `dist/` directory at the
pinned commit; do not edit them in this repository):

- `tokens.css`
- `theme.js`

`components.css` / `sidebar.js` / `tabs.js` / `dialog.js` 未 vendor：h 不用任何
chi-system 元件 class（`.chi-*`），側邊欄與手機版底部導覽維持本站現有做法，
只換殼／token／主題。

Logo is referenced pinned, not vendored: the logo files are
`logo/h-b.png` / `logo/h-w.png` via
`https://raw.githubusercontent.com/47tsai/chi-system/96588668370639e6aac188c56e1ac86e94da2f2f/logo/h-*.png`
(no floating `main` branch). They are not copied into this repository because
the GitHub connector cannot push binary files.

Upgrade by copying a new pinned release and reviewing the h integration
before deployment.
