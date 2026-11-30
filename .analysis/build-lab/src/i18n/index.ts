// 该文件未出现在 sourcemap 中：它是纯重导出模块，被 esbuild 内联消除。
// 依据 client.ts / settings-page.ts / client-fold.ts 的 import 说明符重建：
//   import { installI18n, onUiLocaleChange, t, getUiLocale, UI_KEYS, type UiKey } from './i18n/index.js'
export {
  installI18n,
  getUiLocale,
  onUiLocaleChange,
  setUiLocaleForTest,
  setLocaleRetryForTest,
  t,
  NS,
  SUPPORTED_UI_LOCALES,
  type UiLocale,
  type UiLocaleId,
  type Translate,
  type LocaleSnapshotLike,
  type LocaleServiceLike,
  type LocaleHostContext,
} from './core.js'
export { UI_KEYS, missingKeys, extraKeys, type UiKey } from './keys.js'
