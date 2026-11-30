import { defineStore } from "pinia";
import { ref } from "vue";
import { invoke } from "@tauri-apps/api/core";

export type ExtensionSource = "edge" | "chrome" | "local";

/** Rust 侧 InstalledExtension 的镜像(camelCase 由 serde 输出) */
export interface BrowserExtension {
  id: string;
  name: string;
  version: string;
  description?: string;
  source: ExtensionSource;
  sourceUrl?: string;
  enabled: boolean;
  /** epoch ms */
  installedAt: number;
}

const STORAGE_KEY = "moyu-extensions-v1";

function loadPersisted(): BrowserExtension[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as BrowserExtension[]) : [];
  } catch {
    return [];
  }
}

export const useExtensionsStore = defineStore("extensions", () => {
  const extensions = ref<BrowserExtension[]>(loadPersisted());
  /** 安装/卸载进行中,禁用按钮防重复提交 */
  const busy = ref(false);
  /** 平台是否支持(macOS 等 Rust stub 返回 Err 时置 false,UI 隐藏整个分组) */
  const supported = ref(true);

  function persist() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(extensions.value));
  }

  function upsert(ext: BrowserExtension) {
    const idx = extensions.value.findIndex((x) => x.id === ext.id);
    if (idx >= 0) extensions.value.splice(idx, 1, ext);
    else extensions.value.push(ext);
    persist();
  }

  /** 以 Rust 磁盘扫描为可信源对账(冷启动/覆盖安装后);不支持的平台静默保留缓存 */
  async function refresh() {
    try {
      const remote = await invoke<BrowserExtension[]>("list_extensions");
      extensions.value = remote;
      supported.value = true;
      persist();
    } catch {
      // 非 Windows 等不支持环境:Rust stub 返回 Err
      supported.value = false;
    }
  }

  /** 商店页面 URL 安装(Edge/Chrome),失败时抛出 Rust 侧中文错误供 UI 展示 */
  async function installFromUrl(url: string): Promise<void> {
    busy.value = true;
    try {
      const ext = await invoke<BrowserExtension>("install_extension_from_url", { url });
      upsert(ext);
    } finally {
      busy.value = false;
    }
  }

  /** 本地 .crx/.zip 导入,前端读为字节数组传入 */
  async function installFromFile(file: File): Promise<void> {
    const data = Array.from(new Uint8Array(await file.arrayBuffer()));
    busy.value = true;
    try {
      const ext = await invoke<BrowserExtension>("install_extension_from_file", {
        fileName: file.name,
        data,
      });
      upsert(ext);
    } finally {
      busy.value = false;
    }
  }

  async function uninstall(id: string): Promise<void> {
    await invoke("uninstall_extension", { id });
    const idx = extensions.value.findIndex((x) => x.id === id);
    if (idx >= 0) {
      extensions.value.splice(idx, 1);
      persist();
    }
  }

  async function setEnabled(id: string, enabled: boolean): Promise<void> {
    await invoke("set_extension_enabled", { id, enabled });
    const ext = extensions.value.find((x) => x.id === id);
    if (ext) {
      ext.enabled = enabled;
      persist();
    }
  }

  return {
    extensions,
    busy,
    supported,
    refresh,
    installFromUrl,
    installFromFile,
    uninstall,
    setEnabled,
  };
});
