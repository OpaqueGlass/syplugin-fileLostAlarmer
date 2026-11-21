import { debugPush, errorPush, getPluginInstance } from "siyuan-plugin-uni-helper/core";
import { CONSTANTS } from "@/constants";

/**
 * 已忽略提示的指纹集合，持久化到独立状态文件，重启后仍生效。
 * 指纹由检查器生成：正常情况为参与对比的快照对 ID，快照不足时降级为缺失资源路径集合。
 */
interface AlertState {
    ignored: string[];
}

let cachedState: AlertState | null = null;

/**
 * 读取状态文件。loadData 在不同内核版本下可能返回对象或 JSON 字符串，这里兼容两种。
 */
async function loadState(): Promise<AlertState> {
    if (cachedState !== null) {
        return cachedState;
    }
    try {
        const raw = await getPluginInstance().loadData(CONSTANTS.ALERT_STATE_FILE);
        if (raw && typeof raw === "object" && Array.isArray((raw as AlertState).ignored)) {
            cachedState = raw as AlertState;
        } else if (typeof raw === "string" && raw) {
            const parsed = JSON.parse(raw);
            cachedState = Array.isArray(parsed?.ignored) ? parsed : { ignored: [] };
        } else {
            cachedState = { ignored: [] };
        }
    } catch (e) {
        errorPush("读取已忽略提示状态失败", e);
        cachedState = { ignored: [] };
    }
    return cachedState as AlertState;
}

/**
 * 判断指纹是否已被忽略。
 */
export async function isIgnored(fingerprint: string): Promise<boolean> {
    const state = await loadState();
    return state.ignored.includes(fingerprint);
}

/**
 * 将指纹加入忽略集合并落盘。
 */
export async function addIgnored(fingerprint: string): Promise<void> {
    const state = await loadState();
    if (!state.ignored.includes(fingerprint)) {
        state.ignored.push(fingerprint);
    }
    try {
        await getPluginInstance().saveData(CONSTANTS.ALERT_STATE_FILE, JSON.stringify(state));
        debugPush("已忽略指纹", fingerprint, "当前忽略数", state.ignored.length);
    } catch (e) {
        errorPush("保存已忽略提示状态失败", e);
    }
}
