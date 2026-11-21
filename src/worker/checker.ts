import { postRequest } from "siyuan-plugin-uni-helper/api";
import { debugPush, warnPush } from "siyuan-plugin-uni-helper/core";
import { getReadOnlyGSettings } from "@/manager/settingManager";
import { showCompareDialog } from "@/worker/alertDialog";

/**
 * 一次检查的结果快照。字段命名沿用旧版单文件插件，便于人工比对迁移前后的行为。
 */
export interface CheckResult {
    assetsLostCount: number;
    repoSYFileLostCount: number;
    repoPNGFileLostCount: number;
    repoJPGFileLostCount: number;
    repoLastSnapshotRemoveList: string[];
    repoLastSnapshotRemove3rdFileList: string[];
    currentSyncTimeStr: string;
    previousSyncTimeStr: string;
    isMergeSync: boolean;
    snapshotNotEnough: boolean;
    needAlert: boolean;
    /** 去重指纹：参与对比的快照对 ID，快照不足时降级为资源缺失路径的拼接 */
    fingerprint: string;
}

interface SnapshotItem {
    id: string;
    memo: string;
    hCreated: string;
}

interface DiffRemovedFile {
    path: string;
    title: string;
}

/**
 * 执行一次检查。forceShow 为顶栏手动点击，跳过去重直接弹窗。
 */
export async function runCheck(forceShow: boolean = false): Promise<void> {
    const data = await collectData();
    debugPush("needAlert", data.needAlert, "forceShow", forceShow, "fingerprint", data.fingerprint);
    if (data.needAlert || getReadOnlyGSettings().alwaysShowSummaryDialog || forceShow) {
        await showCompareDialog(data, forceShow);
    }
}

/**
 * 采集资源缺失与快照对比数据。
 */
async function collectData(): Promise<CheckResult> {
    const data: CheckResult = {
        assetsLostCount: 0,
        repoSYFileLostCount: 0,
        repoPNGFileLostCount: 0,
        repoJPGFileLostCount: 0,
        repoLastSnapshotRemoveList: [],
        repoLastSnapshotRemove3rdFileList: [],
        currentSyncTimeStr: "N/A",
        previousSyncTimeStr: "N/A",
        isMergeSync: false,
        snapshotNotEnough: false,
        needAlert: false,
        fingerprint: "",
    };

    let needAlert = false;

    data.assetsLostCount = await checkAssets();
    if (data.assetsLostCount > 0) {
        needAlert = true;
    }

    const snapshotResult = await checkRepoSnapshot(data);
    if (snapshotResult) {
        needAlert = true;
    }

    data.needAlert = needAlert;
    return data;
}

/**
 * 资源缺失检查。接口在最新内核仍存在，返回数组或 { missingAssets: [] } 两种形态均兼容。
 */
async function checkAssets(): Promise<number> {
    let response: any;
    try {
        response = await postRequest({}, "/api/asset/getMissingAssets");
    } catch (e) {
        warnPush("资源缺失检查请求失败", e);
        return 0;
    }
    if (response?.code !== 0) {
        warnPush("资源缺失检查返回异常", response?.msg);
        return 0;
    }
    const payload = response.data;
    const list = Array.isArray(payload) ? payload : (payload?.missingAssets ?? []);
    debugPush("missingAssets", list);
    return Array.isArray(list) ? list.length : 0;
}

/**
 * 快照对比检查：比对最近两个快照的移除文件，按类型与阈值决定是否告警。
 * 返回是否需要告警；同时把指纹写入 data。
 */
async function checkRepoSnapshot(data: CheckResult): Promise<boolean> {
    const setting = getReadOnlyGSettings();
    let snapshots: SnapshotItem[];
    try {
        const response = await postRequest({ page: 1 }, "/api/repo/getRepoSnapshots");
        if (response?.code !== 0) {
            warnPush("快照列表请求异常", response?.msg);
            return false;
        }
        snapshots = response.data?.snapshots ?? [];
    } catch (e) {
        warnPush("快照列表请求失败", e);
        return false;
    }

    if (!snapshots || snapshots.length < 3) {
        data.snapshotNotEnough = true;
        data.fingerprint = `insufficient:${snapshots?.length ?? 0}`;
        debugPush("快照数量不足，无法检测文件丢失情况");
        return false;
    }

    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
        ids.push(snapshots[i].id);
    }

    // 旧版依据 "[Sync] Cloud sync merge" 判断合并同步；最新内核（fork-siyuan repository.go）
    // 只产生 "[Sync] Cloud sync" 与 "[Sync] Cloud sync, completed in X.XXs" 两种 memo，
    // merge 变体已不存在。这里放宽为匹配同步快照前缀，避免判断恒为 false。
    data.isMergeSync = typeof snapshots[0].memo === "string"
        && snapshots[0].memo.includes("[Sync] Cloud sync");

    data.currentSyncTimeStr = snapshots[0].hCreated;
    data.previousSyncTimeStr = snapshots[1].hCreated;
    if (data.isMergeSync) {
        data.previousSyncTimeStr = snapshots[2].hCreated;
    }

    // 指纹取参与 diff 的快照对：同一对快照的重复检查视为同一条提示。
    data.fingerprint = `${ids[1]}|${ids[0]}`;

    let removeJPGFileCount = 0;
    let removePNGFileCount = 0;
    let removeSYFileCount = 0;
    const repoLastSnapshotRemoveList: string[] = [];
    const repoLastSnapshotRemove3rdFileList: string[] = [];

    let diff: any;
    try {
        diff = await postRequest({ left: ids[1], right: ids[0] }, "/api/repo/diffRepoSnapshots");
    } catch (e) {
        warnPush("快照对比请求失败", e);
        return false;
    }
    if (diff?.code !== 0) {
        warnPush("快照对比返回异常", diff?.msg);
        return false;
    }

    const removesRight: DiffRemovedFile[] = diff.data?.removesRight ?? [];
    for (const remove of removesRight) {
        const lowerCasePath = (remove.path ?? "").toLowerCase();
        const title = remove.title ?? "";
        if (lowerCasePath.startsWith("/assets") || (lowerCasePath.endsWith(".sy") && !title.includes("conflict"))) {
            repoLastSnapshotRemoveList.push(title);
            switch (lowerCasePath.split(".").pop()) {
                case "jpg": { removeJPGFileCount++; break; }
                case "png": { removePNGFileCount++; break; }
                case "sy": { removeSYFileCount++; break; }
            }
            continue;
        }
        repoLastSnapshotRemove3rdFileList.push(title);
    }

    data.repoSYFileLostCount = removeSYFileCount;
    data.repoPNGFileLostCount = removePNGFileCount;
    data.repoJPGFileLostCount = removeJPGFileCount;
    data.repoLastSnapshotRemoveList = repoLastSnapshotRemoveList;
    data.repoLastSnapshotRemove3rdFileList = repoLastSnapshotRemove3rdFileList;

    debugPush("data_list", removeSYFileCount, removePNGFileCount, removeJPGFileCount, repoLastSnapshotRemoveList);

    let needAlert = false;
    if (removeJPGFileCount > setting.checkRepoSnapshotSingleTypeCount
        || removePNGFileCount > setting.checkRepoSnapshotSingleTypeCount
        || removeSYFileCount > setting.checkRepoSnapshotSingleTypeCount) {
        needAlert = true;
    }
    if (repoLastSnapshotRemoveList.length > setting.checkLastSnapshotRemoveThreshold) {
        needAlert = true;
    }
    // 旧版此处为空分支，第三方文件删除数从未参与告警判定，这里补齐。
    if (repoLastSnapshotRemove3rdFileList.length > 0
        && repoLastSnapshotRemove3rdFileList.length > setting.checkLastSnapshot3rdFileLostThreshold) {
        needAlert = true;
    }
    return needAlert;
}
