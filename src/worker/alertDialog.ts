import { Dialog, showMessage } from "siyuan";
import { debugPush, infoPush, warnPush, errorPush, lang } from "siyuan-plugin-uni-helper/core";
import { isMobile } from "siyuan-plugin-uni-helper/api";
import { getReadOnlyGSettings } from "@/manager/settingManager";
import { CONSTANTS } from "@/constants";
import { addIgnored, isIgnored } from "@/worker/alertState";
import type { CheckResult, RemovedFileItem } from "@/worker/checker";

/** 表格最多展示的行数，超出部分折叠 */
const TABLE_MAX_ROWS = 30;

/** 结果各项的告警级别，沿用旧版图标取值 */
interface CheckIcons {
    assets: string;
    fileCount: string;
    deleteFileCount: string;
    delete3rdFileCount: string;
    contentChange: string;
    deleteFileIdCount: string;
}

/** 当前打开的对话框实例，保证同一时刻只有一个对比提示 */
let activeDialog: Dialog | null = null;

/**
 * 展示对比结果对话框。
 * @param data 检查结果
 * @param forceShow 顶栏手动触发，为 true 时跳过去重且强制展示
 */
export async function showCompareDialog(data: CheckResult, forceShow: boolean): Promise<void> {
    // 去重：非手动触发时，已忽略的指纹直接跳过，不打扰用户
    if (!forceShow && await isIgnored(data.fingerprint)) {
        infoPush("指纹已忽略，跳过本次提示", data.fingerprint);
        return;
    }
    if (activeDialog != null) {
        debugPush("已有对比对话框打开，跳过重复弹窗");
        return;
    }

    const icons = buildIcons(data);
    const despMsg = buildDescription(data, icons);
    const type = pickOverallIcon(icons);

    const dialog = new Dialog({
        title: lang("file_compare_result_title").replace("%%", type),
        content: [
            '<div class="b3-dialog__content">',
            despMsg,
            '</div>',
            '<div class="b3-dialog__action fn__flex">',
            `  <button class="b3-button b3-button--cancel" data-fla-act="ignore">${lang("alert_action_ignore")}</button>`,
            '  <div class="fn__space"></div>',
            `  <button class="b3-button b3-button--text" data-fla-act="next">${lang("alert_action_next_time")}</button>`,
            '  <div class="fn__space"></div>',
            `  <button class="b3-button b3-button--text" data-fla-act="history">${lang("alert_action_open_history")}</button>`,
            '</div>',
        ].join("\n"),
        width: isMobile() ? "92vw" : "760px",
        height: "auto",
        destroyCallback: () => {
            activeDialog = null;
        },
    });
    activeDialog = dialog;

    const actionRoot = dialog.element.querySelector(".b3-dialog__action");
    actionRoot?.addEventListener("click", async (event) => {
        const target = event.target as HTMLElement;
        const button = target.closest<HTMLElement>("[data-fla-act]");
        if (button == null) {
            return;
        }
        const action = button.dataset.flaAct;
        try {
            if (action === "ignore") {
                // 永久忽略：写入指纹，之后同一快照对不再提示
                await addIgnored(data.fingerprint);
                infoPush("已忽略本次提示指纹", data.fingerprint);
            } else if (action === "next") {
                // 下次提示：不记录指纹，下次 sync-end 命中同一条件会再次弹出
                debugPush("下次提示，未记录指纹");
            } else if (action === "history") {
                // 打开文件历史：打开对比界面，不记录指纹，用户可继续查看后续提示
                openRepoHistory();
            }
        } catch (e) {
            errorPush("处理提示操作失败", e);
        }
        dialog.destroy();
    });

    if (type === CONSTANTS.ICON_WARN) {
        showMessage(lang("file_lost_warning"));
    }
}

/**
 * 计算各项告警图标。
 */
function buildIcons(data: CheckResult): CheckIcons {
    const setting = getReadOnlyGSettings();
    return {
        assets: getWarningEmoji(data.assetsLostCount, 0),
        fileCount: getWarningEmoji(Math.max(data.repoSYFileLostCount, data.repoPNGFileLostCount, data.repoJPGFileLostCount), setting.checkRepoSnapshotSingleTypeCount),
        deleteFileCount: getWarningEmoji(data.repoLastSnapshotRemoveList.length, setting.checkLastSnapshotRemoveThreshold),
        delete3rdFileCount: getWarningEmoji(data.repoLastSnapshotRemove3rdFileList.length, setting.checkLastSnapshot3rdFileLostThreshold),
        contentChange: buildContentChangeIcon(data, setting),
        deleteFileIdCount: CONSTANTS.ICON_SUCCESS,
    };
}

/**
 * 内容变更的整体图标：任一文档超阈值即告警，有明细但未超阈值用问号，无明细视为正常。
 */
function buildContentChangeIcon(data: CheckResult, setting: ReturnType<typeof getReadOnlyGSettings>): string {
    if (data.contentChangeList.length === 0) {
        return CONSTANTS.ICON_SUCCESS;
    }
    const overThreshold = data.contentChangeList.some((item) =>
        item.deleted > setting.checkDocDeleteBlockThreshold
        || item.modified > setting.checkDocModifyBlockThreshold);
    return overThreshold ? CONSTANTS.ICON_WARN : CONSTANTS.ICON_QUESTION;
}

/**
 * 生成对话框正文 HTML，结构对齐旧版，仅补充去重指纹说明。
 */
function buildDescription(data: CheckResult, icons: CheckIcons): string {
    let snapshotMsg = `
    ${icons.deleteFileCount}${lang("critical_lost_warning").replace("%%", String(data.repoLastSnapshotRemoveList.length))}
    (${lang("file_type_sy").replace("%%", String(data.repoSYFileLostCount))}, ${lang("file_type_png").replace("%%", String(data.repoPNGFileLostCount))}, ${lang("file_type_jpg").replace("%%", String(data.repoJPGFileLostCount))})<br/>
    ${icons.delete3rdFileCount}${lang("3rd_lost_warning").replace("%%", String(data.repoLastSnapshotRemove3rdFileList.length))}<br/>
    ${buildFileTable(lang("critical_lost_detail"), data.repoLastSnapshotRemoveList)}
    ${buildFileTable(lang("3rd_lost_detail"), data.repoLastSnapshotRemove3rdFileList)}
    `;
    if (data.snapshotNotEnough) {
        snapshotMsg = `${lang("snapshot_not_enough")}<br/>`;
    }

    const syncDesp = lang("snapshot_sync_desp")
        .replace("%0%", data.isMergeSync ? lang("merge_sync") : "")
        .replace("%1%", data.currentSyncTimeStr)
        .replace("%2%", data.previousSyncTimeStr);

    return `
    <div style="overflow: auto; max-height: 60vh">
        ${syncDesp}${lang("file_lost_warning_desp")}<br/>
        ${icons.assets}${lang("assets_lost_warning").replace("%%", String(data.assetsLostCount))} <br/>
        ${snapshotMsg}
        ${buildContentChangeSection(data, icons)}
        <div class="b3-label__text" style="margin-top: 8px;">${lang("alert_fingerprint_hint")} <code class="fn__code">${escapeHtml(data.fingerprint)}</code></div>
    </div>
    `;
}

/**
 * 渲染被移除文件的表格：列 = 标题 / 类型 / 路径，超长折叠。
 * 所有单元格文本均转义，避免文件名里的 HTML 破坏对话框结构。
 */
function buildFileTable(caption: string, items: RemovedFileItem[]): string {
    const header = `
        <div class="og-fla-table-caption">${escapeHtml(caption)}</div>
        <table class="og-fla-table">
            <thead><tr>
                <th>${escapeHtml(lang("table_col_title"))}</th>
                <th>${escapeHtml(lang("table_col_type"))}</th>
                <th>${escapeHtml(lang("table_col_path"))}</th>
            </tr></thead>
            <tbody>`;
    if (items.length === 0) {
        return `${header}
            <tr><td colspan="3" class="og-fla-table-empty">${escapeHtml(lang("table_empty"))}</td></tr>
            </tbody></table>`;
    }
    const shown = items.slice(0, TABLE_MAX_ROWS);
    const rows = shown.map((item) => {
        const lower = item.path.toLowerCase();
        const ext = lower.split(".").pop() || "-";
        const typeLabel = lower.startsWith("/assets") ? "assets" : `.${ext}`;
        return `<tr>
                <td title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</td>
                <td>${escapeHtml(typeLabel)}</td>
                <td title="${escapeHtml(item.path)}">${escapeHtml(item.path)}</td>
            </tr>`;
    }).join("");
    const more = items.length > TABLE_MAX_ROWS
        ? `<tr><td colspan="3" class="og-fla-table-empty">${escapeHtml(lang("table_more").replace("%%", String(items.length - TABLE_MAX_ROWS)))}</td></tr>`
        : "";
    return `${header}${rows}${more}</tbody></table>`;
}

/**
 * 渲染内容变更段：仅在手动检查时可能有数据。
 * 内核不支持 diffDocVersions 时给出说明；有明细时渲染块级变更统计表。
 */
function buildContentChangeSection(data: CheckResult, icons: CheckIcons): string {
    if (data.contentChangeUnsupported) {
        return `<div class="b3-label__text" style="margin-top: 8px;">${escapeHtml(lang("content_change_unsupported"))}</div>`;
    }
    if (data.contentChangeList.length === 0) {
        return "";
    }
    const header = `
        <div class="og-fla-table-caption">${icons.contentChange}${escapeHtml(lang("content_change_detail"))}</div>
        <table class="og-fla-table og-fla-table-cc">
            <thead><tr>
                <th>${escapeHtml(lang("table_col_title"))}</th>
                <th>${escapeHtml(lang("table_col_path"))}</th>
                <th>${escapeHtml(lang("cc_col_deleted"))}</th>
                <th>${escapeHtml(lang("cc_col_modified"))}</th>
                <th>${escapeHtml(lang("cc_col_moved"))}</th>
            </tr></thead>
            <tbody>`;
    const shown = data.contentChangeList.slice(0, TABLE_MAX_ROWS);
    const rows = shown.map((item) => `<tr>
                <td title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</td>
                <td title="${escapeHtml(item.path)}">${escapeHtml(item.path)}</td>
                <td>${item.deleted}</td>
                <td>${item.modified}</td>
                <td>${item.moved}</td>
            </tr>`).join("");
    const more = data.contentChangeList.length > TABLE_MAX_ROWS
        ? `<tr><td colspan="5" class="og-fla-table-empty">${escapeHtml(lang("table_more").replace("%%", String(data.contentChangeList.length - TABLE_MAX_ROWS)))}</td></tr>`
        : "";
    return `${header}${rows}${more}</tbody></table>`;
}

/**
 * 打开思源的数据历史对话框，并切到数据快照页签。
 * 旧版通过派发 dataHistory 快捷键实现，最新版内核该入口与页签选择器仍然有效
 * （fork-siyuan: constants.ts DIALOG_HISTORY / history.ts data-type=repo）。
 */
function openRepoHistory(): void {
    try {
        dispatchKeyEvent("dataHistory");
        setTimeout(() => {
            (window.document.querySelector("div[data-key='dialog-history'] .layout-tab-bar [data-type=repo]") as HTMLElement | null)?.click();
        }, 400);
    } catch (e) {
        warnPush("打开文件历史失败", e);
        showMessage(lang("alert_open_history_failed"));
    }
}

function pickOverallIcon(icons: CheckIcons): string {
    const values = Object.values(icons);
    if (values.includes(CONSTANTS.ICON_WARN)) {
        return CONSTANTS.ICON_WARN;
    }
    if (values.includes(CONSTANTS.ICON_QUESTION)) {
        return CONSTANTS.ICON_QUESTION;
    }
    return CONSTANTS.ICON_SUCCESS;
}

function getWarningEmoji(test: number, threshold: number): string {
    if (test > threshold) {
        return CONSTANTS.ICON_WARN;
    }
    if (test <= 0) {
        return CONSTANTS.ICON_SUCCESS;
    }
    return CONSTANTS.ICON_QUESTION;
}

function escapeHtml(str: string): string {
    return str
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

/** 派发思源快捷键事件，用于打开数据历史对话框 */
function dispatchKeyEvent(functionName: string): void {
    const keyInit: any = parseHotKeyStr(window.top.siyuan.config.keymap.general[functionName].custom);
    keyInit["bubbles"] = true;
    document.getElementsByTagName("body")[0].dispatchEvent(new KeyboardEvent("keydown", keyInit));
    document.getElementsByTagName("body")[0].dispatchEvent(new KeyboardEvent("keyup", keyInit));
}

/** 解析思源快捷键字符串为 KeyboardEventInit */
function parseHotKeyStr(hotkeyStr: string): any {
    const result: any = {
        ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, key: "A", keyCode: 0,
    };
    if (!hotkeyStr) {
        errorPush("解析快捷键设置失败", hotkeyStr);
        throw new Error("解析快捷键设置失败");
    }
    let onlyKey = hotkeyStr;
    if (onlyKey.indexOf("⌘") !== -1) { result.ctrlKey = true; onlyKey = onlyKey.replace("⌘", ""); }
    if (onlyKey.indexOf("⌥") !== -1) { result.altKey = true; onlyKey = onlyKey.replace("⌥", ""); }
    if (onlyKey.indexOf("⇧") !== -1) { result.shiftKey = true; onlyKey = onlyKey.replace("⇧", ""); }
    result.key = onlyKey;
    result.keyCode = keyCodeList[result.key];
    const arrowKeys: Record<string, string> = {
        "→": "ArrowRight", "←": "ArrowLeft", "↑": "ArrowUp", "↓": "ArrowDown",
        "⌦": "Delete", "⌫": "Backspace", "↩": "Enter",
    };
    if (arrowKeys[result.key]) {
        result.key = arrowKeys[result.key];
    }
    return result;
}

const keyCodeList: Record<string, number> = {
    "⌫": 8, "⇥": 9, "↩": 13, "⇧": 16, "⌘": 91, "⌥": 18, "Escape": 27, " ": 32,
    "PageUp": 33, "PageDown": 34, "End": 35, "Home": 36,
    "←": 37, "↑": 38, "→": 39, "↓": 40, "Insert": 45, "⌦": 46,
    "0": 48, "1": 49, "2": 50, "3": 51, "4": 52, "5": 53, "6": 54, "7": 55, "8": 56, "9": 57,
    "A": 65, "B": 66, "C": 67, "D": 68, "E": 69, "F": 70, "G": 71, "H": 72, "I": 73,
    "J": 74, "K": 75, "L": 76, "M": 77, "N": 78, "O": 79, "P": 80, "Q": 81, "R": 82,
    "S": 83, "T": 84, "U": 85, "V": 86, "W": 87, "X": 88, "Y": 89, "Z": 90,
    ";": 186, "=": 187, ",": 188, "-": 189, ".": 190, "/": 191, "`": 192,
    "[": 219, "\\": 220, "]": 221, "'": 222,
    "F1": 112, "F2": 113, "F3": 114, "F4": 115, "F5": 116, "F6": 117,
    "F7": 118, "F8": 119, "F9": 120, "F10": 121, "F11": 122, "F12": 123,
};
